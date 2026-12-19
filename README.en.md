# FiF Oral Web Auto Helper (`fif-oral-helper`)

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-2.0.0-brightgreen.svg)](CHANGELOG.md)
[![Userscript](https://img.shields.io/badge/Userscript-Tampermonkey%20%7C%20ScriptCat-orange.svg)](https://raw.githubusercontent.com/Fy1ng/fif-oral-helper/main/dist/fif-oral-helper.user.js)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-teal.svg)](package.json)

> **Languages & Docs**: [简体中文 (README.md)](README.md) | **English (Current)** | [Architecture](docs/architecture.md) | [Showtypes Matrix (t1–t18)](docs/showtypes.md) | [Cloudflare Edge TTS Worker](docs/edge-tts-worker.md) | [FAQ](docs/faq.md) | [AI Index (llms.txt)](llms.txt)

**`fif-oral-helper`** is a zero-dependency, single-file open-source userscript (for **Tampermonkey** and **ScriptCat**) targeting the **PC Web version of the FiF Oral Training System (`fifedu.com`, FiF 口语训练系统)**. It provides **one-click unattended automation for both listening multiple-choice assessments (`t18`) and full-showtype speaking/oral assessments (`t1`–`t17`)** without requiring Android emulators or OS-level virtual audio cables (such as VB-Cable).

For speaking tasks, the userscript injects a pure-browser **48 kHz Web Audio virtual microphone (`getUserMedia` + `MediaStreamAudioDestinationNode`)** directly into FiF's real in-page iFlytek ISE speech recorder. The repository also ships a standalone, zero-dependency **Cloudflare Workers Microsoft Edge TTS proxy** implementing the 2026 v2 `Sec-MS-GEC` authentication protocol over raw TLS RFC 6455 WebSockets (`cloudflare:sockets`).

---

## Quick Fact: Does FiF Oral (Student Edition) Have a Web Version?

**Yes.** FiF Oral Training System provides an official PC web portal synchronized with the mobile app:

1. Sign in at the official FiF portal: <https://www.fifedu.com/iplat/fifLogin/index.html>
2. Navigate to **应用 (Apps) -> FiF口语训练系统 (FiF Oral Training System)**.
3. The portal loads the H5 web client under `static.fifedu.com`, giving full browser access to active **AI Tasks (`AI 任务`)**, **Self-Study (`自主学习`)** units, listening MCQ tests (`t18`), and all speaking challenge types (`t1`–`t17`).

Because FiF's backend enforces anti-cheat validation against direct score-submission or answer-forging API calls, `fif-oral-helper` executes genuine DOM interactions and streams real speech audio through the page's authentic speech evaluation pipeline.

---

## One-Click Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [ScriptCat](https://docs.scriptcat.org/) in Chrome, Edge, or Firefox.
2. Open the direct raw userscript URL to install with automatic updates:
   - **Direct Install**: <https://raw.githubusercontent.com/Fy1ng/fif-oral-helper/main/dist/fif-oral-helper.user.js>
3. Sign in to <https://www.fifedu.com/iplat/fifLogin/index.html> and open **FiF口语训练系统**. A floating panel titled **`FiF 全能助手 (听力+口语)`** appears on the right side of the page.
4. Click **`一键挂机全刷 (听力+口语 · 目标≥95分)`** to automatically scan and complete all unfinished levels below the target score.

---

## Key Features

- **Unified One-Click Batch Runner**: Automatically scans ongoing **AI Tasks** (with an optional checkbox to include **Self-Study / `self_task`** courses), skips levels already meeting the target score, navigates across levels/pages, and persists queue progress across full-page reloads.
- **Listening MCQ Auto-Solver (`t18`)**: Passively reads challenge-mode answer keys from FiF's level metadata response, switches from Practice (`练习`) to Challenge (`挑战`) mode, fills single/multi-choice answers with randomized human-like click delays, blocks submission if any DOM question fails to match (`guardIncomplete`), and verifies the resulting score report.
- **Pure-Browser Virtual Microphone Injection (No VB-Cable / No Physical Mic Required)**:
  - Passively hooks `navigator.mediaDevices.getUserMedia`, legacy `navigator.getUserMedia`/`webkitGetUserMedia`, and `navigator.mediaDevices.enumerateDevices` at `@run-at document-start`.
  - **100% passthrough when unarmed**, leaving normal microphone usage completely untouched.
  - Feeds a 48 kHz Web Audio `MediaStream` with subtle pink-tinted noise floor and optional light acoustic perturbation (`playbackRate 0.988–1.012`, `gain 0.88–0.97`, `±1.1 dB` high-shelf EQ) into FiF's real iFlytek ISE recorder.
- **Official Demo Audio First + Optional Free Edge TTS**:
  - Zero-configuration default uses FiF's official reference MP3 audio (`kyxl-column-res.fifedu.com`) with support for sequential sentences, paragraph merging, numbered grouping, multi-role rotation, and exact millisecond slicing.
  - Optional external TTS mode supports both the bundled **Cloudflare Workers Edge TTS template** (`/tts`) and **OpenAI-compatible** (`/v1/audio/speech`) endpoints.
- **High-Score Target & Safe Retries**:
  - Defaults to **`targetScore: 95`** with up to **`2` automatic speaking retries** (3 attempts total per level).
  - Distinguishes historical score, overall best score, and current-run best score; immediately stops retrying on unconfirmed/timed-out submissions to prevent runaway duplicate submissions.
- **Defense-in-Depth Privacy & Security**:
  - UI rendered inside a **Closed Shadow DOM** (`mode: 'closed'`).
  - Write-only `TTS API Key` input (never echoed back into the DOM or serialized into batch snapshots).
  - Strict `@connect` domain allowlist (no `@connect *` wildcard).
  - Descendant-window & composite `(taskId, unitId, levelId)` verification on cross-frame messages and SPA route transitions.
  - 100% local execution with zero telemetry.

---

## Supported FiF Question Showtypes (`t1`–`t18`)

| Showtype | Category | Execution Strategy |
| :--- | :--- | :--- |
| `t18` | Listening MCQ | Auto-switch to Challenge mode -> randomized option selection -> completeness guard -> submit & report verification |
| `t1`, `t2`, `t3`, `t10`, `t11`, `t16` | Sequential Speaking | One recording turn per question; auto-skips prompt audio (`点击跳过`) where applicable |
| `t17` | Chinese Oral / Interpretation | Extracts cleaned `title_cn`; automatically selects `zh-CN-XiaoxiaoNeural` when using TTS |
| `t6` | Paragraph Reading | Merges all sentences within each `item` into one continuous recording turn (260 ms inter-clip pause) |
| `t7`, `t8`, `t15` | Whole Passage / Monologue | Combines level audio/text into one continuous recording turn; preserves top-level `audio_path` |
| `t9` | Grouped Retelling / Presentation | Groups questions into recording buckets by numeric prefix before `#` in `recordingTime` (e.g. `1#1`, `2#2`, `3#3`/`3#4`) |
| `t4`, `t12` | Role-Play / Group Discussion | Iterates `sample` roles in order across multi-round role swaps, skipping partner playback prompts |
| `t5` | Timed Whole-Track Cosplay | Slices a single MP3 track by exact `times` millisecond ranges (`role#startMs-endMs`) in `roles` order |
| `t14` | Open-Ended Free Speaking | Speaks scripted audio/text if provided; otherwise safely skips without submitting empty audio |

See **[docs/showtypes.md](docs/showtypes.md)** for full details.

---

## Optional: Free Cloudflare Workers Microsoft Edge TTS Proxy

The repository includes **[extras/cf-edge-tts-worker.js](extras/cf-edge-tts-worker.js)** (and **[extras/wrangler.toml](extras/wrangler.toml)**), a single-file Cloudflare Worker providing up to **100,000 free requests/day**:

- Implements the **2026 v2 `Sec-MS-GEC`** signature (`CS64 word-swap ^ reversible` + 57-byte prefix `SHA-256`, `Sec-MS-GEC-Version=2-143.0.3650.75`).
- Speaks **RFC 6455 WebSocket directly over `cloudflare:sockets` raw TLS** (bypassing Cloudflare Workers' standard `fetch()` WebSocket rejection on `api.msedgeservices.com`), with automatic fallback to `speech.platform.bing.com`.
- Supports `GET /health`, `GET|POST /tts`, and OpenAI-compatible `POST /v1/audio/speech` (including OpenAI voice aliases `alloy`, `nova`, `shimmer`, `echo`, `onyx`, `fable`).
- Enforces strict resource bounds (`16 KiB` request body, `4000` chars text, `2 MiB` WS frame, `4 MiB` WS message, `8 MiB` audio, `22 s` total synthesis deadline) and optional `API_KEY` authentication.

See **[docs/edge-tts-worker.md](docs/edge-tts-worker.md)** for 1-minute Dashboard & Wrangler CLI deployment instructions.

---

## Local Build & Testing

Requires **Node.js >= 20** (zero npm dependencies):

```bash
npm run build   # Bundles src/ into dist/fif-oral-helper.user.js and validates syntax via node --check
npm test        # Runs all 23 unit & regression tests via node --test
npm run check   # Runs build + test
```

---

## Documentation Index

- **[docs/architecture.md](docs/architecture.md)** — Frame topology, passive API capture, virtual microphone audio graph, state machine, security model
- **[docs/showtypes.md](docs/showtypes.md)** — Complete `t1`–`t18` showtype schema and parsing behavior
- **[docs/edge-tts-worker.md](docs/edge-tts-worker.md)** — Cloudflare Workers Edge TTS deployment, protocol internals, and HTTP API reference
- **[docs/faq.md](docs/faq.md)** — Frequently asked questions and troubleshooting
- **[llms.txt](llms.txt)** & **[llms-full.txt](llms-full.txt)** — Structured AI / search engine ingestion index
- **[SECURITY.md](SECURITY.md)** | **[CHANGELOG.md](CHANGELOG.md)** | **[CONTRIBUTING.md](CONTRIBUTING.md)**

---

## Disclaimer & License

- This project is intended strictly for **educational research in Web Audio virtual device injection, browser userscript engineering, and automated web testing**. Users must comply with their institution's academic integrity policies and FiF's Terms of Service.
- Licensed under **[GNU General Public License v3.0 (GPL-3.0)](LICENSE)**.
