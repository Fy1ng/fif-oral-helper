# FiF 口语网页版全自动助手 (FiF Oral Helper)

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-2.0.0-brightgreen.svg)](CHANGELOG.md)
[![Userscript](https://img.shields.io/badge/Userscript-Tampermonkey%20%7C%20ScriptCat-orange.svg)](https://raw.githubusercontent.com/Fy1ng/fif-oral-helper/main/dist/fif-oral-helper.user.js)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-teal.svg)](package.json)

> **Language / 文档索引**: **简体中文 (当前)** | [English Documentation (README.en.md)](README.en.md) | [架构原理](docs/architecture.md) | [全题型支持表 (t1–t18)](docs/showtypes.md) | [Cloudflare Edge TTS 代理指南](docs/edge-tts-worker.md) | [常见问题 FAQ](docs/faq.md) | [AI / LLM 检索索引 (llms.txt)](llms.txt)

**FiF 口语网页版全自动助手 (`fif-oral-helper`)** 是一款面向 **FiF 口语训练系统 PC 网页版 (`fifedu.com`)** 的纯单文件开源油猴脚本（兼容 Tampermonkey 篡改猴与 ScriptCat 脚本猫），零第三方依赖，无需安卓模拟器、无需安装虚拟声卡（如 VB-Cable），即可实现 **听力选择题与全题型口语关卡的一键挂机全自动高分完成**。

项目同时附带一份零依赖单文件 **Cloudflare Workers 免费微软 Edge TTS 代理模板**（适配 2026 年新版 `Sec-MS-GEC` v2 鉴权与 `cloudflare:sockets` 原生 TLS WebSocket），可按需替代官方原音或为无示范音频的口语题提供高质量神经语音合成。

---

## 快速解答：FiF 口语（学生版）有网页版吗？

**有。** 许多同学以为 FiF 口语只能在手机 App 或安卓模拟器里完成，实际上 FiF 口语训练系统拥有完整的官方 PC 网页版入口：

1. 打开 FiF 智慧教学平台登录页：<https://www.fifedu.com/iplat/fifLogin/index.html>
2. 使用学校账号/手机号登录后，点击顶部导航中的 **应用 -> FiF口语训练系统**。
3. 系统会直接打开 `static.fifedu.com` 下的 H5/Web 口语训练门户，包含所有进行中的 **AI 任务**、**自主学习** 课程、听力测试 (`t18`) 与全部口语评测关卡 (`t1`–`t17`)，与手机端数据完全互通。

本脚本直接运行在该官方 PC 网页版上，通过 **真实页面交互 + 浏览器原生 Web Audio 虚拟麦克风注入** 完成挑战提交，不采用易被风控拦截的伪造改分接口。

---

## 一键安装（推荐）

### 方式 A：直接从 GitHub 一键安装（支持自动更新）

1. 在 Chrome / Edge / Firefox 中安装扩展：[Tampermonkey (篡改猴)](https://www.tampermonkey.net/) 或 [ScriptCat (脚本猫)](https://docs.scriptcat.org/)。
2. 点击下方直链，扩展会自动弹出安装确认页，点击 **安装** 即可：
   - **一键安装单文件脚本**：<https://raw.githubusercontent.com/Fy1ng/fif-oral-helper/main/dist/fif-oral-helper.user.js>
3. 打开 <https://www.fifedu.com/iplat/fifLogin/index.html> 登录并进入 **应用 -> FiF口语训练系统**，页面右侧会自动浮现 **`FiF 全能助手 (听力+口语)`** 控制面板。

### 方式 B：从 Release 下载或本地构建

- 前往 [GitHub Releases](https://github.com/Fy1ng/fif-oral-helper/releases) 下载 `fif-oral-helper.user.js`，拖拽或复制粘贴进 Tampermonkey / ScriptCat 新建脚本保存。
- 或本地克隆后使用 Node.js 20+ 零依赖构建：

```bash
git clone https://github.com/Fy1ng/fif-oral-helper.git
cd fif-oral-helper
npm run check
# 产物输出至 dist/fif-oral-helper.user.js
```

---

## 核心特性

| 模块 | 核心能力 |
| :--- | :--- |
| **一键挂机全刷** | 点击面板顶部 **`一键挂机全刷 (听力+口语 · 目标≥95分)`**，自动扫描当前进行中的 **AI 任务**（可选勾选同时包含 **自主学习** 课程），跳过已达标关卡，自动跨关跳转、等待页面加载与续跑，直到队列全部完成。 |
| **听力选择题自动作答 (`t18`)** | 仅被动复用 FiF 关卡接口返回的挑战模式标准答案；自动切换至 **挑战** 模式，按随机人工节奏填涂单选/多选题，内置缺题拦截保护（未全部匹配时拒绝自动提交），提交后自动解析成绩报告页。 |
| **全题型口语虚拟麦克风注入** | 在浏览器层通过 `document-start` 钩子按需接管 `getUserMedia` 与 `enumerateDevices`（未启动挂机时 **100% 透明直通**，不影响正常麦克风使用），由 48kHz Web Audio `MediaStreamAudioDestinationNode` 直接将音频流送入 FiF 页面真实科大讯飞 (iFlytek ISE) 录音器，**无物理麦克风的台式机也能正常运行**。 |
| **开箱即用官方原音 + 声学微调** | 默认优先拉取关卡自带官方示范 MP3 原音（`kyxl-column-res.fifedu.com`），自动按题型支持逐句跟读、段落合并朗读、编号分组陈述、双人/小组角色轮换以及整轨毫秒级精准切片；可选叠加极弱底噪与轻度语速/增益/高频均衡微调（`playbackRate 0.988–1.012`、`gain 0.88–0.97`、`±1.1 dB`）。 |
| **高分目标与自动冲刺重试** | 默认目标分数 **`95` 分**，口语单关得分未达目标时自动重刷（默认单关最多重试 `2` 次、共 3 轮），独立追踪历史最高分与本轮最优分；遇提交超时等未确认状态立即停跑防重复提交。 |
| **可选免费微软 Edge TTS** | 附带 [extras/cf-edge-tts-worker.js](extras/cf-edge-tts-worker.js) 零依赖 Cloudflare Workers 代理（免费额度 10 万次/天），若介意排行榜回听原声或遇无官方音频题目，可在设置切换为 `外部 TTS 优先 (原音兜底)`，同时兼容 OpenAI `/v1/audio/speech` 接口。 |
| **安全与隐私隔离** | 悬浮面板采用 **Closed Shadow DOM** 隔离宿主页面探测；`TTS API Key` 仅写入不回显 DOM 且不写入队列快照；严格限制 `@connect` 域名白名单（拒绝通配符 `*`）；跨 iframe 通信校验后代窗口归属与关卡上下文防漂移；全程本地浏览器运行，零遥测、零数据外传。 |

---

## 支持题型总览 (`t1`–`t18`)

> 完整题型机制、字段解析规则与边界情况请参阅 **[全题型支持参考 (docs/showtypes.md)](docs/showtypes.md)**。

| 题型编号 | 类型 | 典型名称 / 场景 | 自动化策略 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `t18` | 听力客观题 | 听力理解 / 单选 / 多选 | 自动切挑战 -> 随机节奏填涂 -> 防缺题校验 -> 提交并核验成绩 | 优先匹配挑战模式答案；仅练习模式时禁止自动提交 |
| `t1`, `t2`, `t3`, `t10`, `t11`, `t16` | 口语逐句 | 单词/句子跟读、听后跟读、问答 | 逐题依次注入官方原音或外部 TTS | 自动检测并跳过提示音 (`点击跳过`) |
| `t17` | 中文口译/朗读 | 口译/中文题干 (`title_cn`) | 逐题注入，TTS 自动选用中文语音 (`zh-CN-XiaoxiaoNeural`) | 自动清理特殊分隔符 |
| `t6` | 口语短文朗读 | 短文朗读 / 段落朗读 | 按 `item` 合并同段全部句子为单次连续录音（句间 260ms 停顿） | 空分组安全跳过防错位 |
| `t7`, `t8`, `t15` | 口语整篇/整段 | 整篇朗读 / 整段复述 / 主题陈述 | 全关合并为单次连续录音，兼容顶层整轨 `audio_path` 与分句文本 | 不做错误角色过滤 |
| `t9` | 口语分组复述 | 段落复述 / 演示陈述 | 按 `recordingTime` `#` 前数字前缀分桶合并录音 | 如 `1#1`、`2#2`、`3#3`/`3#4` 自动归组 |
| `t4`, `t12` | 角色扮演/小组讨论 | 双人对话 / 多人讨论 | 按 `sample` 角色顺序自动多轮切换扮演，跳过对方台词提示 | 自动选取完整干净台词文本 |
| `t5` | 整轨时间戳角色扮演 | 配音问答 / Cosplay | 整轨 MP3 经 `times` 毫秒级精确切片 (`startMs–endMs`) 按角色顺序播放 | 自动校验切片越界与缺失槽位 |
| `t14` | 开放式自由口语 | 无范文自由发挥题 | 有范文音频/文本时按整段作答；无范文时安全跳过并标注原因 | 不乱填低分内容 |

---

## 使用指南

### 1. 日常一键挂机（推荐流程）

1. 登录 FiF 网页版并进入 **FiF口语训练系统** 首页（或任意单元/关卡页面）。
2. 在右侧 **`FiF 全能助手 (听力+口语)`** 悬浮面板的 **`当前关卡`** 页签，直接点击顶部蓝色按钮 **`一键挂机全刷 (听力+口语 · 目标≥95分)`**。
3. 脚本会自动：
   - 扫描全部进行中的 **AI 任务**（若需顺带刷 **自主学习**，请先在 **`任务队列`** 或 **`设置`** 中勾选 `包含「自主学习」课程`）；
   - 过滤已达标关卡与暂不支持的开放题；
   - 逐关自动跳转、切到 **挑战** 模式、填涂听力或通过虚拟麦克风完成口语挑战、等待成绩报告（包括口语 `dubbingScene` AI 评分页）；
   - 口语单关若低于目标分且未达重试上限，自动重新进入该关冲刺高分。
4. 随时可点击红色 **`停止挂机 / 中止当前操作`** 立即终止全部网络请求、定时器与虚拟麦克风流。

### 2. 单关手动辅助

进入任意听力或口语关卡页面后，在 **`当前关卡`** 页签可按需操作：
- **听力关卡**：点击 **`识别当前关卡`** 查看全部题号与标准答案芯片 -> 选择 **`仅填涂`**（不提交，供自行核对）或 **`填涂并提交`**。
- **口语关卡**：点击 **`识别当前关卡`** 查看题型、分段数与音源来源 -> 点击 **`一键完成当前口语`** 单独完成本关。

### 3. 面板设置项说明

在悬浮面板切换到 **`设置`** 页签，所有修改自动本地持久化保存：

| 设置项 | 默认值 | 取值范围 / 选项 | 说明 |
| :--- | :--- | :--- | :--- |
| **目标达标分数 (1-101)** | `95` | `1` – `101` | 已有分数 ≥ 目标分的关卡会自动跳过；设为 `101` 可强制重刷满分听力题（口语冲刺有效上限自动封顶为 `100`） |
| **口语未达标重试次数** | `2` | `0` – `5` | 低于目标分时的额外重刷次数（`2` 表示单关最多共尝试 `3` 次） |
| **一键挂机包含「自主学习」课程** | 关闭 | 开关 | 默认仅扫描教师布置的 **AI 任务**，开启后同时纳入 `self_task` 自主学习课程 |
| **口语音源策略** | 官方原音优先 | `官方原音优先 (免配置 · 外部TTS兜底)` / `外部 TTS 优先 (原音兜底)` | 默认零配置直接用官方示范 MP3；配置外部 TTS 后可切换为 TTS 优先 |
| **官方原音叠加极弱底噪与轻度声学微调** | 开启 | 开关 | 为官方原音增加轻微语速/音量/高频微调与低噪底，贴近自然录音特征 |
| **外部 TTS 协议** | Cloudflare 微软转发 | `Cloudflare 微软转发` / `OpenAI 兼容接口` | 分别对应 `/tts` JSON 协议与 OpenAI `/v1/audio/speech` 协议 |
| **外部 TTS 接口地址** | 留空 | HTTP/HTTPS URL | 留空时仅使用官方原音；使用附带 Worker 时填入 `https://<你的域名>.workers.dev/tts` |
| **英文音色** | `en-US-AriaNeural` | Edge/OpenAI 音色名 | 英文口语合成音色（中文口语自动使用 `zh-CN-XiaoxiaoNeural`） |
| **TTS API Key** | 留空 | 密钥（可选） | 对应 Worker 的 `API_KEY` 或 OpenAI Bearer Token；仅写入保存，永不回显到页面 DOM |
| **语速** | `+0%` | 如 `+0%`、`-5%`、`+10%` | 传递给 Edge TTS（OpenAI 协议下自动换算为 `0.5–2.0` 倍速） |
| **听力最小 / 最大间隔 (ms)** | `350` / `800` | `50–10000` / `50–15000` | 听力每道题点击之间的随机间隔 |
| **提交前等待 (秒)** | `3` | `0` – `300` | 听力全部填涂完成后等待再点击「完成」提交 |
| **关卡间等待 (秒)** | `2` | `0` – `120` | 批量挂机切换下一关前的冷却等待 |
| **作答前自动切换到「挑战」模式** | 开启 | 开关 | 防止误刷不计分的「练习」模式 |
| **听力批量模式下自动点击「完成」提交** | 开启 | 开关 | 关闭后批量模式仅填涂不提交 |
| **听力存在未匹配题目时禁止自动提交** | 开启 | 开关 | DOM 题目匹配不完整时自动阻断提交，防止漏题扣分 |

---

## 可选：1 分钟部署免费 Cloudflare Workers 微软 Edge TTS 代理

默认使用官方原音已可零配置运行；如果你希望在排行榜回听中避免原声，或需要为无官方原音的口语题合成语音，可使用项目自带的零依赖 Worker 模板 **[extras/cf-edge-tts-worker.js](extras/cf-edge-tts-worker.js)**（Cloudflare 免费额度 **100,000 次请求/天**）：

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) -> 左侧 **Workers & Pages** -> **Create** -> **Create Worker** -> 先点击 **Deploy**。
2. 点击 **Edit Code**，将 [extras/cf-edge-tts-worker.js](extras/cf-edge-tts-worker.js) 完整复制覆盖原有代码，点击右上角 **Deploy**。
3. （可选，强烈建议公开部署时配置）进入该 Worker 的 **Settings -> Variables and Secrets**，新增 `API_KEY` 密钥变量。
4. 在 FiF 页面悬浮面板 **`设置`** 中：
   - **口语音源策略** 改为 `外部 TTS 优先 (原音兜底)`；
   - **外部 TTS 接口地址** 填入 `https://<你的Worker子域名>.workers.dev/tts`；
   - 若设置了 `API_KEY`，填入 **TTS API Key**。

> 详细原理（2026 `Sec-MS-GEC` v2 算法、为什么必须使用 `cloudflare:sockets` 原始 TLS WebSocket、Wrangler CLI 部署与全部接口文档）请参阅 **[Cloudflare Edge TTS 部署与技术手册 (docs/edge-tts-worker.md)](docs/edge-tts-worker.md)**。

---

## 项目结构与本地开发

本项目采用纯原生 ES Modules + Node.js 20+ 内置测试框架（`node:test`），**零第三方 npm 依赖**：

```text
fif-oral-helper/
├── src/
│   ├── core/
│   │   ├── fif-parser.js      # FiF 接口地址、JWT/URL 解析、答案提取、t1-t18 题型分类与口语计划生成、报告分数解析
│   │   ├── batch-state.js     # 统一队列状态机、高分冲刺重试逻辑、默认配置规范化
│   │   ├── dom-solver.js      # 帧角色识别、听力选项定位与填涂、口语起止/跳过/重试按钮定位
│   │   ├── mic-inject.js      # 48kHz Web Audio 虚拟麦克风注入、毫秒级切片、底噪与轻度声学微调
│   │   └── tts-client.js      # 官方原音与外部 TTS (CF Edge / OpenAI) 资产拉取、魔数校验、LRU 缓存与中止控制
│   └── userscript/
│       └── entry.js           # 多 iframe RPC 协调、fetch/XHR 被动捕获、Closed Shadow DOM 面板与跨关续跑
├── extras/
│   ├── cf-edge-tts-worker.js  # 零依赖 Cloudflare Workers Edge TTS 代理 (Sec-MS-GEC v2 + raw TLS WebSocket)
│   └── wrangler.toml          # Cloudflare Wrangler CLI 部署配置
├── scripts/
│   └── build.mjs              # 零依赖单文件打包器 + `node --check` 语法校验
├── tests/
│   └── core.test.mjs          # 23 项核心单元测试与回归测试
├── dist/
│   └── fif-oral-helper.user.js # 构建好的单文件油猴脚本发布产物
└── docs/                      # 深度架构、题型参考、Edge TTS 指南与 FAQ
```

常用命令（需要 Node.js >= 20）：

```bash
npm run build   # 打包生成 dist/fif-oral-helper.user.js 并执行语法校验
npm test        # 运行全部单元测试与回归测试
npm run check   # 依次执行 build 与 test
```

---

## 文档导航

- **[English README (README.en.md)](README.en.md)** — 完整英文文档
- **[架构与核心原理 (docs/architecture.md)](docs/architecture.md)** — 多 iframe 通信、虚拟麦克风信号链路、状态机与安全隔离设计
- **[全题型支持表 (docs/showtypes.md)](docs/showtypes.md)** — FiF `t1`–`t18` 题型数据结构、轮次映射与兼容边界
- **[Cloudflare Edge TTS 代理指南 (docs/edge-tts-worker.md)](docs/edge-tts-worker.md)** — 2026 v2 `Sec-MS-GEC` 协议、部署步骤与 API 规范
- **[常见问题与排障 (docs/faq.md)](docs/faq.md)** — 浏览器自动播放限制、无麦克风电脑、分值校验与排障清单
- **[AI 检索索引 (llms.txt)](llms.txt)** / **[全量知识摘要 (llms-full.txt)](llms-full.txt)** — 供 AI Agent、Exa、Tavily、Firecrawl 快速读取的结构化文档
- **[安全与隐私声明 (SECURITY.md)](SECURITY.md)** | **[更新日志 (CHANGELOG.md)](CHANGELOG.md)** | **[贡献指南 (CONTRIBUTING.md)](CONTRIBUTING.md)**

---

## 免责声明与开源协议

- 本项目仅供 **Web 音频注入技术、前端自动化测试、浏览器扩展工程架构及无障碍辅助学习研究** 使用。请遵守所在院校的学术诚信规定与 FiF 平台服务条款，使用本项目产生的一切后果由使用者自行承担。
- 本项目基于 **[GNU General Public License v3.0 (GPL-3.0)](LICENSE)** 开源协议发布。任何修改或二次分发均须同样遵循 GPL-3.0 协议并开源对应源代码。
