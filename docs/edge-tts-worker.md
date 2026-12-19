# Cloudflare Workers 免费微软 Edge TTS 代理指南 / Edge TTS Worker Guide

> 返回主文档：[README.md](../README.md) | [English README](../README.en.md) | [架构原理](architecture.md) | [常见问题 FAQ](faq.md)

本仓库附带一份 **零依赖单文件 Cloudflare Workers 代理模板**：
- 核心文件：[extras/cf-edge-tts-worker.js](../extras/cf-edge-tts-worker.js)
- Wrangler 配置：[extras/wrangler.toml](../extras/wrangler.toml)

它可以在 Cloudflare Workers 免费套餐（**100,000 次请求/天**）上直接运行，将标准 HTTP 请求转换为 **微软 Edge Read Aloud 神经语音合成 (Neural TTS)** MP3 音频流，同时兼容本脚本默认 `/tts` 协议与 **OpenAI `/v1/audio/speech` 协议**（也可独立供其他 AI/语音项目复用）。

---

## 1. 技术背景：2026 年微软 Edge TTS 协议变化

自 2026 年 10 月起，微软对 Edge Read Aloud TTS 接口进行了两项关键升级：

1. **新版 `Sec-MS-GEC` v2 签名**：旧版 `speech.platform.bing.com` 的 v1 SHA-256 令牌陆续被拒，新版主端点迁移至 `wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1`，需同时携带 `Ocp-Apim-Subscription-Key` 与 `Sec-MS-GEC-Version=2-143.0.3650.75`，签名格式为 `<16位大写十六进制 CS64>-<64位大写十六进制 SHA256>`（由 57 字节固定前缀 + 5 分钟对齐的 Windows FileTime Ticks + Token 经 `SHA-256`、`cs64WordSwap` 与 `cs64Reversible` 异或计算得出）。
2. **Cloudflare Workers `fetch()` WebSocket 握手兼容问题**：在 Workers 环境中直接用标准 `fetch()` 升级连接 `api.msedgeservices.com` 时，微软边缘节点常返回普通 HTTP `200` 导致升级失败。本模板改用 Cloudflare Workers 原生 **`cloudflare:sockets`** 建立原始 TLS 连接并自行实现 **RFC 6455 WebSocket 帧编解码**，彻底绕过该限制，并内置主端点失败时自动回退至 `speech.platform.bing.com` 的容灾逻辑。

---

## 2. 部署方式

### 方式 A：Cloudflare 网页控制台 1 分钟零代码部署（推荐）

1. 打开并登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)。
2. 左侧菜单进入 **Workers & Pages** -> 点击 **Create** -> 选择 **Create Worker**。
3. 为 Worker 命名（例如 `fif-edge-tts-worker`），先点击右下角 **Deploy** 创建占位实例。
4. 点击 **Edit Code** 进入在线编辑器，删除全部默认代码，将 **[extras/cf-edge-tts-worker.js](../extras/cf-edge-tts-worker.js)** 的完整内容粘贴进去。
5. 点击右上角 **Deploy** 发布生效。
6. **（强烈建议）配置访问密码**：返回该 Worker 详情页 -> **Settings** -> **Variables and Secrets** -> 点击 **Add** -> 选择 **Secret**，变量名填 `API_KEY`，值设为自定义随机密码，保存并部署。

### 方式 B：使用 Wrangler CLI 部署

```bash
cd extras
npx wrangler deploy
# 可选：写入访问密钥
npx wrangler secret put API_KEY
```

### 部署后健康检查

在浏览器或终端访问：

```bash
curl https://<你的Worker子域名>.workers.dev/health
# 预期返回: {"ok":true,"service":"fif-edge-tts-worker"}
```

---

## 3. 在 `fif-oral-helper` 脚本中配置

打开 FiF 网页版悬浮面板 -> 切换至 **`设置`** 页签：

| 设置项 | 推荐填写值 |
| :--- | :--- |
| **口语音源策略** | `外部 TTS 优先 (原音兜底)`（或保留 `官方原音优先` 仅在无官方原音时使用 TTS） |
| **外部 TTS 协议** | `Cloudflare 微软转发`（也可使用 `OpenAI 兼容接口` 并指向 `/v1/audio/speech`） |
| **外部 TTS 接口地址** | `https://<你的Worker子域名>.workers.dev/tts` |
| **英文音色** | `en-US-AriaNeural`（其他常用：`en-US-AvaNeural`、`en-US-AndrewNeural`、`en-GB-SoniaNeural`、`en-GB-RyanNeural`） |
| **TTS API Key** | 填写上面设置的 `API_KEY`（未设置可留空；输入后自动加密式隐藏保存，不回显 DOM） |
| **语速** | `+0%`（可按需微调如 `-5%`、`+5%`） |

---

## 4. HTTP API 规范（可供第三方项目复用）

### 4.1 健康检查

```http
GET /health
```
返回 `200 OK` JSON：`{"ok": true, "service": "fif-edge-tts-worker"}`。

### 4.2 鉴权方式（配置 `API_KEY` 后生效）

支持以下任一方式（不区分大小写 `Bearer` 前缀）：
- Header: `Authorization: Bearer <API_KEY>`
- Query 参数: `?key=<API_KEY>`

鉴权失败返回 `401 Unauthorized`。

### 4.3 语音合成接口 (`POST /tts` 或 `POST /v1/audio/speech` 或 `GET /tts`)

#### `POST /tts` (原生 Edge TTS 参数)

```bash
curl -X POST "https://<你的Worker子域名>.workers.dev/tts" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <API_KEY>" \
  -d '{
    "text": "Good morning! How can I help you today?",
    "voice": "en-US-AriaNeural",
    "rate": "+0%",
    "format": "audio-24khz-48kbitrate-mono-mp3"
  }' \
  --output sample.mp3
```

#### `POST /v1/audio/speech` (OpenAI 兼容协议)

```bash
curl -X POST "https://<你的Worker子域名>.workers.dev/v1/audio/speech" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <API_KEY>" \
  -d '{
    "model": "tts-1",
    "input": "Artificial intelligence is reshaping modern education.",
    "voice": "alloy",
    "speed": 1.0
  }' \
  --output openai-sample.mp3
```

#### `GET /tts` (快捷测试)

```text
GET /tts?text=Hello+world&voice=en-US-AriaNeural&rate=%2B0%25&key=<API_KEY>
```

#### 内置 OpenAI 音色别名映射

| OpenAI 音色名 | 自动映射的微软神经音色 |
| :--- | :--- |
| `alloy` | `en-US-AriaNeural` |
| `nova` | `en-US-AvaNeural` |
| `shimmer` | `en-US-JennyNeural` |
| `echo` | `en-US-AndrewNeural` |
| `onyx` | `en-US-GuyNeural` |
| `fable` | `en-GB-SoniaNeural` |

> 亦支持直接传入任意完整的微软神经音色全名（如 `zh-CN-XiaoxiaoNeural`、`en-US-GuyNeural`、`en-GB-LibbyNeural` 等）。

---

## 5. 稳定性与资源防护边界

为防止上游异常或恶意大包导致 Cloudflare Worker 内存超限或挂起，模板内置以下硬性限制：

| 防护项 | 限值 / 行为 |
| :--- | :--- |
| 请求体大小上限 | `16 KiB`（超出返回 `413`） |
| 文本长度上限 | `4000` 字符（超出返回 `400`） |
| WebSocket 单帧 / 单消息上限 | 单帧 `2 MiB` / 单消息 `4 MiB`（为粘包帧预留 `64 KiB` 缓冲余量） |
| 合成音频总大小上限 | `8 MiB` |
| 超时预算 | 握手 `8 s` / 读空闲 `10 s` / 含回退与连接关闭在内的总截止时间 `22 s` |
| 完整性校验 | 严格检查文本控制帧头部 `Path: turn.end`（不匹配正文），拒绝因连接提前断开产生的截断音频 |
| 响应头 | 返回 `Content-Type: audio/mpeg`、`Cache-Control: public, max-age=3600` 及完整 CORS 头 |
