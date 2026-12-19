# FiF 口语网页版全自动助手 (听力 + 口语)

适用于 **FiF 口语训练系统**（`fifedu.com`）PC 网页版的纯单文件油猴脚本（Tampermonkey / ScriptCat），支持 **一键挂机全刷听力选择题与全题型口语关卡**，默认面向高分目标自动冲刺。

## 核心能力

- **一键挂机全刷**：点击面板主按钮自动扫描当前进行中的 `AI 任务`（可在面板勾选同时包含 `自主学习` 课程），按顺序自动完成听力选择题与口语朗读/跟读/问答/角色扮演关卡，跨关自动跳转刷新并续跑。
- **开箱免配置的口语高分方案**：默认直拉关卡自带官方示范 MP3 原音（自动支持多句跟读、短文朗读、个人陈述分组、双人/小组角色轮换以及整轨毫秒级精准切片），经极弱底噪与轻度声学微调后注入浏览器虚拟麦克风，不依赖本地软件或虚拟声卡。
- **高分目标与自动重试**：默认目标分数 `95` 分，口语关卡未达标时自动重刷（默认单关最多重试 2 次，最高取历次最优分）。
- **可选免费微软 Edge TTS**：项目附带零依赖 Cloudflare Workers 转发模板，若介意排行榜回听原声或遇到无原音口语题，可在 `设置` 中切换为外部 TTS（亦兼容 OpenAI `/v1/audio/speech` 接口）。

## 安装与使用

1. 在 Edge 或 Chrome 中安装 [Tampermonkey](https://www.tampermonkey.net/)（篡改猴）或 [ScriptCat](https://docs.scriptcat.org/)（脚本猫）。
2. 打开扩展管理界面 -> 新建脚本 -> 将构建好的 [dist/fif-oral-helper.user.js](dist/fif-oral-helper.user.js) 完整粘贴保存。
3. 打开 FiF 官网登录页（https://www.fifedu.com/iplat/fifLogin/index.html ）并进入 **应用 -> FiF口语训练系统**，页面右侧会出现 `FiF 全能助手` 悬浮面板。
4. 直接点击 **一键挂机全刷** 即可自动完成全部未达标关卡；如需随时暂停，点击 **停止挂机** 即可立即中止并释放虚拟麦克风。

## 可选：部署免费 Cloudflare Workers 微软语音代理

免费版 Cloudflare Workers 每天提供 10 万次请求额度，1 分钟即可零代码部署：

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) -> 左侧 **Workers & Pages** -> **Create** -> **Create Worker** -> 先点 **Deploy**。
2. 点击 **Edit Code**，将 [extras/cf-edge-tts-worker.js](extras/cf-edge-tts-worker.js) 完整粘贴进去替换原内容，点击右上角 **Deploy**。
3. （可选）进入该 Worker 的 **Settings -> Variables and Secrets**，新增 `API_KEY` 变量作为访问密码。
4. 在 FiF 页面悬浮面板的 **设置** 中：
   - **口语音源策略** 改为 `外部 TTS 优先 (原音兜底)`；
   - **外部 TTS 接口地址** 填入 `https://<你的Worker子域名>.workers.dev/tts`；
   - 若设置了 `API_KEY`，填入 **TTS API Key** 即可。

## 本地构建与测试

需要 Node.js 20+（零第三方依赖）：

```powershell
npm run check
```
