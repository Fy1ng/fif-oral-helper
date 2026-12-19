# 贡献指南 / Contributing to FiF Oral Helper

欢迎提交 Issue 与 Pull Request 改进题型兼容、文档或测试覆盖！在提交变更前，请先阅读本指南。

## 开发环境要求

- **Node.js >= 20**（零第三方 npm 依赖，使用内置 `node:test` 与 `node:assert`）
- 浏览器测试环境：Chrome 或 Edge + Tampermonkey / ScriptCat

## 本地开发与验证流程

```bash
# 1. 克隆仓库
git clone https://github.com/Fy1ng/fif-oral-helper.git
cd fif-oral-helper

# 2. 修改 src/ 或 extras/ 后构建并运行全部单元测试
npm run check
```

构建脚本 `scripts/build.mjs` 会按固定依赖顺序将 `src/core/*.js` 与 `src/userscript/entry.js` 打包为单文件油猴脚本 `dist/fif-oral-helper.user.js`，并自动执行 `node --check` 语法校验。

## 模块职责说明

| 文件 | 职责 |
| :--- | :--- |
| `src/core/fif-parser.js` | FiF API 常量、URL/JWT 工具、听力答案提取、`t1`–`t18` 口语计划生成、成绩报告解析 |
| `src/core/batch-state.js` | 设置项规范化、统一批量队列构建、口语高分冲刺重试状态机 |
| `src/core/dom-solver.js` | iframe 角色检测、听力填涂与提交按钮、口语起止/跳过/重试按钮选择器 |
| `src/core/mic-inject.js` | Web Audio 48 kHz 虚拟麦克风控制器、`getUserMedia` / `enumerateDevices` 按需拦截与精准切片 |
| `src/core/tts-client.js` | 官方原音与外部 TTS 资产管理、音频魔数字节校验、LRU 缓存与 `AbortSignal` 中止 |
| `src/userscript/entry.js` | 顶层与子帧 RPC 调度、被动请求监听、Closed Shadow DOM 悬浮面板 |
| `extras/cf-edge-tts-worker.js` | 独立零依赖 Cloudflare Workers Edge TTS 转发模板 |
| `tests/core.test.mjs` | 核心单测与回归测试套件 |

## 提交规范与安全红线

1. **严禁引入外部恶意接口或绕过反作弊的伪造改分提交**：所有作答必须经由真实页面 UI 与真实录音评测流程完成。
2. **严禁放宽安全边界**：
   - 不得恢复 `@connect *` 通配符；
   - 不得将悬浮面板从 Closed Shadow DOM 降级为 Open Shadow DOM 或将 `ttsApiKey` 回显到 DOM / 持久化队列；
   - 未启动口语任务时，虚拟麦克风钩子必须保持 100% 透明直通。
3. **脱敏要求**：提交 Issue 截图、接口样例 JSON 或测试 fixture 时，务必彻底移除个人姓名、学号、手机号、学校名称、Cookie 与 JWT Token。
4. **必须附带测试与重新构建**：任何 `src/` 改动均须同步补充 `tests/core.test.mjs` 用例，并确保 `npm run check` 全部通过且更新 `dist/fif-oral-helper.user.js`。
5. **协议要求**：提交的所有代码与文档贡献均默认遵循本仓库的 **GNU General Public License v3.0 (GPL-3.0)** 协议。
