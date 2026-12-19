# 系统架构与核心原理 / Architecture & Technical Design

> 返回主文档：[README.md](../README.md) | [English README](../README.en.md) | [全题型参考](showtypes.md) | [Cloudflare Edge TTS 指南](edge-tts-worker.md)

本文档说明 **FiF 口语网页版全自动助手 (`fif-oral-helper`)** 的端到端运行架构、多 iframe 协同机制、Web Audio 虚拟麦克风注入链路、状态机与安全隔离边界。

---

## 1. 整体架构概览

FiF 口语训练系统 PC 网页版 (`static.fifedu.com/.../student-h5/index.html`) 并非单页 DOM，而是由 **顶层 H5 门户 + 多层嵌套评测 iframe** 组成。脚本通过 `@run-at document-start` 同时注入顶层窗口与所有匹配 `*://*.fifedu.com/*` 的子帧，按窗口角色分工协作：

```mermaid
flowchart TD
    Top["顶层窗口: student-h5 门户\n(Closed Shadow DOM 面板 + 任务队列 + 资产拉取)"]
    Assess["子帧: assessment 口语/挑战容器\n(虚拟麦克风钩子 + iFlytek ISE 录音器)"]
    Listen["子帧: 听力作答页 / t18 DOM\n(选项定位 + 随机节奏点击 + 提交)"]
    Report["成绩报告帧 / dubbingScene 页面\n(得分解析 + 对手分过滤)"]
    Api["FiF 官方接口\nmoral.fifedu.com / kyxl-column-res.fifedu.com"]
    TTS["可选外部 TTS\nCloudflare Workers Edge TTS / OpenAI"]

    Top <-->|"postMessage RPC\n(后代窗口校验 + 帧注册)"| Assess
    Top <-->|"postMessage RPC"| Listen
    Report -->|"REPORT_DETECTED"| Top
    Top -->|"只读拉取关卡数据 & 官方 MP3"| Api
    Top -.->|"可选合成 (AbortSignal)"| TTS
    Top -->|"ArrayBuffer Base64 预解码下发"| Assess
```

### 为什么不直接调用提交/改分接口？

在设计之初已对 FiF 平台接口进行核查：**FiF 后台对直接提交分数或绕过语音评测的伪造请求具备服务端校验与反作弊拦截**，无法像部分早期网课平台那样靠纯 HTTP 接口直传分数。因此本项目的核心设计原则是：

1. **听力题 (`t18`)**：仅被动解析官方关卡接口返回的标准答案，驱动页面真实 DOM 切到「挑战」模式并模拟人类节奏点击选项与「完成」提交。
2. **口语题 (`t1`–`t17`)**：在浏览器层提供 48 kHz 虚拟麦克风流，让页面原生的科大讯飞 (iFlytek ISE) 录音与 WebSocket 评测引擎完整录音、实时打分并由 FiF 官方前端完成提交与报告跳转。

---

## 2. 多帧角色识别与被动接口捕获

### 帧角色分类 (`src/core/dom-solver.js`)

每个注入脚本的窗口按 URL 与 DOM 特征自动归类：
- `top`：顶层 `student-h5` 主框架，负责渲染悬浮面板、调度批量队列、拉取官方音频/TTS 并通过 `postMessage` 指挥子帧。
- `assessment`：FiF 口语/挑战主评测容器，承载「练习 / 挑战」切换、「开始挑战 / 结束录音 / 点击跳过」按钮以及 iFlytek `iseRecorder`。
- `listen`：听力选择题 (`t18`) 作答页面（既可作为嵌套 iframe，也支持独立标签页模式）。
- `report`：听力成绩报告帧或口语完成后的 `dubbingScene` AI 评分页。

### 被动 `fetch` / `XMLHttpRequest` 捕获 (`src/userscript/entry.js`)

脚本在 `document-start` 阶段以只读方式旁路监听 `getLevelInfo` 响应：
- 在请求发起瞬间锁定 `reqLevelId`（而非响应返回后再读取当前 URL），避免用户快速切换关卡时产生跨关数据错配；
- 对每个 XHR 实例通过标志位单次注册 `load` 监听，防止框架复用同一个 `XMLHttpRequest` 对象导致重复触发或串关污染；
- 若被动缓存未命中，才回退使用当前已登录会话令牌主动请求 `https://moral.fifedu.com/kyxl-app/column/getLevelInfo`。

---

## 3. 纯浏览器 Web Audio 虚拟麦克风注入链路 (`src/core/mic-inject.js`)

FiF 评测页面内的 `iseRecorder` 在录音启动时会调用 `navigator.mediaDevices.getUserMedia({ audio: true, video: false })`（或兼容旧版 `navigator.getUserMedia` / `webkitGetUserMedia`），再通过 `ScriptProcessor` + `MediaRecorder` 将音频实时送往讯飞评测服务。

### 信号处理管线

```mermaid
flowchart LR
    Src["AudioBufferSourceNode\n(官方 MP3 或 TTS 解码 / 精确切片)"]
    EQ["BiquadFilterNode\n(highshelf 4.2kHz ±1.1 dB)"]
    Gain["GainNode\n(0.88 ~ 0.97)"]
    Noise["粉红化低噪底源\n(~ -64 ~ -59 dBFS)"]
    Dest["MediaStreamAudioDestinationNode\n(48 kHz 虚拟麦克风流)"]
    ISE["FiF 原生 iseRecorder\n(MediaRecorder + iFlytek ISE)"]

    Src --> EQ --> Gain --> Dest
    Noise --> Dest
    Dest -->|"getUserMedia 返回虚拟 MediaStream"| ISE
```

### 关键工程细节

1. **未激活 100% 透明直通**：仅当脚本进入口语作答阶段并将虚拟麦克风置为 `armed = true` 时才接管 `getUserMedia` 与 `enumerateDevices`；平时完全直通原生浏览器 API（包括保留原生拒绝与报错行为），不影响用户正常使用麦克风或开启在线会议。
2. **无物理麦克风台式机兼容**：在 `armed` 状态下，`enumerateDevices()` 会确保设备列表中至少存在一个虚拟 `audioinput` 设备，避免网页端前置硬件检测报错。
3. **录音就绪同步与尾音保护**：每次注入分段音频前先检查页面「停止录音」按钮状态与 `leadWaitMs`（默认 `650 ms`）缓冲，播放完成后追加 `tailPadMs`（默认 `420 ms`）自然低噪底尾音，确保首尾音节不被讯飞 VAD 截断。
4. **整轨毫秒级精确切片 (`computeSliceWindow`)**：面向 `t5` 等整轨角色扮演题，依据 `startMs` / `endMs` 精确裁切 `AudioBuffer`；强制校验最小时长 `>= 50 ms` 且末端不得超过实际音频长度（容差 `50 ms`），避免非法时间槽位导致静音提交。
5. **长音频进度与断流保护**：播放超过 30 秒的长篇朗读时，顶层使用 `AudioContext.currentTime`、`clipExpectedEndAt` 与 `turnExpectedEndAt` 联合追踪真实播放进度，不会误判为卡死；每次播音前后均校验绑定流 (`boundStream`) 与其音轨 `readyState !== 'ended'`。
6. **并发与取消安全**：预解码过程采用局部暂存队列与递增 `sessionToken` 校验；点击「停止挂机」或开始新一轮任务时立即释放全部 `AudioBufferSourceNode`、低噪底节点、挂起等待器与虚拟轨道，防止陈旧异步任务误伤新会话。

---

## 4. 音频资产管理与防脏数据校验 (`src/core/tts-client.js`)

- **双策略回退**：
  - `official`（默认）：优先拉取 FiF 官方示范 MP3（严格校验 URL 必须满足 `isFifAssetUrl` 属于 `*.fifedu.com`），若缺失且已配置外部 TTS 则自动降级合成。
  - `tts`：优先调用外部 TTS（Cloudflare Workers Edge TTS 或 OpenAI `/v1/audio/speech`），失败时自动回退官方原音。
- **魔数字节验证 (`isLikelyValidAudioPayload`)**：即使 HTTP 返回 `200` 且带 `audio/mpeg` 响应头，仍强制校验二进制头部魔数（ID3、MPEG 帧同步、RIFF WAVE、OggS、fLaC、MP4 `ftyp`、WebM EBML），拒绝 HTML 错误页、JSON 报错或全零空包，并自动剔除无效缓存键。
- **可取消网络栈**：`AbortSignal` 同时绑定原生 `fetch` 与油猴 `GM_xmlhttpRequest` 的 `abort()` 句柄，中止操作不会继续触发回退请求。

---

## 5. 统一批处理队列与口语高分冲刺状态机 (`src/core/batch-state.js`)

### 跨页续跑

FiF 切换关卡或口语提交跳转 `dubbingScene` 页面会触发完整路由变更甚至整页刷新。脚本将队列状态（排除 `ttsApiKey`）持久化到本地存储，并绑定当前标签页 `tabId`（45 分钟无活动自动过期），页面加载后自动校验上下文并无缝续跑。

### 口语评分追踪与重试规则 (`recordSpeakingAttempt`)

- **三层分数隔离**：独立记录 `initialScore`（进入前的历史分）、`bestScore`（历史与本轮综合最高分）与 `attemptBestScore`（本次执行内的最高有效分），绝不把陈旧历史高分误判为本次达标。
- **有效目标上限**：默认 `targetScore = 95`，可调 `1–101`；当设置为 `101` 时用于强制重刷已满分的听力题，而口语重试判定有效上限自动封顶为 `100`。
- **防重复提交安全阀**：若提交后超时未能确认结果（`unconfirmed` 或已提交但无分值），立即标记失败并停止重试，绝不盲目循环提交。
- **报告页对手分过滤 (`parseReportText`)**：在 `dubbingScene` 排行榜页面中，显式排除同行前缀为「对手 / 好友 / 同学 / 榜首 / 第一名 / 平均 / 最高分」的分值，同时正确放行「击败了 99% 的对手」之后的本人 AI 评分。

---

## 6. 安全与隔离边界

| 风险面 | 防护措施 |
| :--- | :--- |
| 宿主页面探测脚本 UI 或窃取密钥 | 使用 **Closed Shadow DOM (`mode: 'closed'`)**；`TTS API Key` 仅写入不回显 DOM，不写入队列快照 |
| 任意跨域请求 / SSRF | 移除 `@connect *`，采用显式域名白名单；官方音频仅允许 `*.fifedu.com` |
| 跨帧伪造消息或陈旧帧串扰 | 强制校验 `isDescendantWindow(event.source, window)`、已注册帧绑定与 `runToken` / `runId` |
| 批处理中途手动切换页面导致错交 | 实时检测 `(taskId, unitId, levelId)` 复合上下文漂移 (`hasContextDrifted`)，漂移立即中止当前关卡 |
| 听力 DOM 缺失选项导致漏题提交 | 默认开启 `guardIncomplete`，任一题未成功匹配选项即阻断点击「完成」 |
