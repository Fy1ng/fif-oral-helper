# 更新日志 / Changelog

All notable changes to **FiF 口语网页版全自动助手 (`fif-oral-helper`)** are documented in this file.

## [2.0.0] - 2026-12-20

### Added / 新增
- **全题型口语自动化 (`t1`–`t17`)**：引入纯浏览器 48 kHz Web Audio 虚拟麦克风注入引擎 (`src/core/mic-inject.js`)，按需接管 `getUserMedia`（含旧版兼容）与 `enumerateDevices`，无需安卓模拟器或本地虚拟声卡。
- **官方示范原音直供 + 声学微调**：默认拉取 FiF 关卡官方示范 MP3 原音，支持逐句跟读 (`t1/t2/t3/t10/t11/t16/t17`)、短文合并朗读 (`t6`)、整篇陈述 (`t7/t8/t15`)、编号分组复述 (`t9`)、多角色轮换 (`t4/t12`) 以及整轨毫秒级精确切片 (`t5`)；默认叠加极弱底噪与轻度语速/增益/高频均衡微调。
- **高分冲刺与自动重试**：统一听力 + 口语一键挂机队列，默认目标分数 `95` 分，口语未达标单关自动重试（默认最多重试 `2` 次），独立追踪历史最高分与本轮成绩，遇未确认提交状态自动停跑防重复作答。
- **可选「自主学习」课程支持**：默认扫描教师布置的进行中 `AI 任务`，可在面板勾选同时包含 `自主学习` (`self_task`) 课程。
- **零依赖 Cloudflare Workers 免费 Edge TTS 代理模板**：新增 `extras/cf-edge-tts-worker.js` 与 `extras/wrangler.toml`，实现 2026 年新版 `Sec-MS-GEC` v2 签名与基于 `cloudflare:sockets` 的原始 TLS RFC 6455 WebSocket 通信，兼容 `/tts` 与 OpenAI `/v1/audio/speech` 协议。
- **安全与稳定性加固**：
  - 悬浮面板迁移至 **Closed Shadow DOM**，并将 `TTS API Key` 改为只写不回显输入且排除在队列持久化快照外；
  - 收紧油猴 `@connect` 白名单（移除通配符 `@connect *`），严格校验官方音频域名与音频魔数字节；
  - 跨 iframe 通信强制校验后代窗口归属、已注册帧绑定与 `(taskId, unitId, levelId)` 上下文防漂移；
  - 成绩报告解析器严格排除同行对手/排行榜干扰分数（同时保留 `击败了 X% 的对手` 后自身 AI 评分识别）。
- **开源文档与 AI 检索生态**：新增 GPL-3.0 协议、中英双语文档、深度架构与题型文档、Cloudflare Edge TTS 手册、FAQ、`llms.txt` 与 `llms-full.txt`。

### Changed / 变更
- 项目名称与构建产物从仅限听力的 `dist/fif-listening-helper.user.js` 升级为统一全能脚本 `dist/fif-oral-helper.user.js`。
- 单元测试套件扩展至 23 项核心逻辑与回归测试用例，覆盖解析、状态机、音频校验、虚拟麦克风切片、Worker 协议与安全边界。

## [1.0.0] - 2026-12-19

### Added / 新增
- 首个可用版本：支持 FiF 口语网页版听力选择题 (`t18`) 答案被动解析、自动切换「挑战」模式、随机延迟填涂、防缺题保护、批量队列扫描与跨页续跑。
