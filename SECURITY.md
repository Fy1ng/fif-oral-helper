# 安全与隐私说明 / Security & Privacy Policy

## 隐私与安全设计原则

`fif-oral-helper` 遵循 **最小权限、本地运行、零数据外传** 原则：

1. **零遥测与本地运行**：脚本完全运行于用户本地浏览器中，不向作者或任何第三方统计服务器上报账号、成绩、Token 或行为日志。
2. **最小跨域白名单 (`@connect`)**：油猴脚本显式声明 `@connect` 允许域（仅限 FiF 官方子域名、`workers.dev`、`localhost`、`127.0.0.1`），禁用 `@connect *` 通配符。官方示范音频下载强制校验域名必须属于 `*.fifedu.com`。
3. **凭据与密钥隔离**：
   - 复用当前浏览器已登录的 FiF 会话，不采集账号密码，不将 JWT 发送至任何非 FiF 域名；
   - 悬浮面板使用 **Closed Shadow DOM (`mode: 'closed'`)**，阻止宿主页面脚本读取面板内的状态或输入控件；
   - `TTS API Key` 仅写入扩展私有存储 (`GM_setValue`)，永不回显至 DOM `<input value>`，亦不会复制到批量队列持久化状态中。
4. **按需激活与透明直通**：未主动启动口语挂机时，虚拟麦克风钩子对 `navigator.mediaDevices.getUserMedia`、`navigator.getUserMedia` 与 `enumerateDevices` 保持完全原生直通，不会静默劫持或拦截浏览器正常麦克风权限与报错行为。
5. **跨帧通信边界与防误交保护**：
   - 所有子 iframe 上报消息均校验发送窗口为当前顶层窗口的真实后代窗口 (`isDescendantWindow`)；
   - 成绩报告与被动接口捕获绑定当前关卡 `(taskId, unitId, levelId)` 上下文，防止切换页面或 XHR 复用引起串关污染；
   - 音频响应执行魔数字节校验（识别 ID3 / MPEG 帧同步 / RIFF WAVE / OggS / fLaC / MP4 / WebM），拒绝 HTML 错误页、JSON 或全零无效负载。
6. **Cloudflare Worker 模板防滥用限制**：
   - 支持配置 `API_KEY` 环境变量（Bearer Header 或 `?key=` 鉴权）；
   - 内置严格请求体上限 (`16 KiB`)、文本长度上限 (`4000` 字符)、WebSocket 单帧 (`2 MiB`) / 单消息 (`4 MiB`) / 总音频 (`8 MiB`) 上限，以及共享 `22 s` 合成总超时，防止内存耗尽或连接悬挂。

## 漏洞反馈

如发现任何安全隐患（例如跨帧消息伪造、密钥泄漏、SSRF 或 Worker 拒绝服务风险），请勿在公开评论中直接贴出可利用凭据，建议：

- 通过 GitHub Repository 的 **Security -> Advisories**（若已启用）私密提交，或
- 提交最小化脱敏复现步骤至 [GitHub Issues](https://github.com/Fy1ng/fif-oral-helper/issues)。

请确保提交前已移除一切个人 Cookie、Authorization Token、学号与私有 `API_KEY`。
