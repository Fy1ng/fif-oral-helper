import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const DIST_FILE = resolve(ROOT, 'dist', 'fif-oral-helper.user.js')
const LEGACY_DIST_FILE = resolve(ROOT, 'dist', 'fif-listening-helper.user.js')

const pkg = JSON.parse(await readFile(resolve(ROOT, 'package.json'), 'utf8'))

const MODULE_ORDER = [
  'src/core/fif-parser.js',
  'src/core/batch-state.js',
  'src/core/dom-solver.js',
  'src/core/mic-inject.js',
  'src/core/tts-client.js',
  'src/userscript/entry.js',
]

const HEADER = `// ==UserScript==
// @name         FiF 口语网页版全自动助手 (听力+口语)
// @name:en      FiF Oral Web Auto Helper (Listening + Speaking)
// @namespace    https://github.com/Fy1ng/fif-oral-helper
// @version      ${pkg.version}
// @description  FiF 口语训练系统(fifedu.com)网页版一键挂机全刷助手：支持听力选择题自动作答、全题型口语虚拟麦克风注入(官方原音/外部TTS)与高分冲刺重试
// @description:en One-click web automation userscript for FiF Oral Training System (fifedu.com): listening MCQ auto-solver, browser virtual-microphone speaking injection (official audio / Cloudflare Edge TTS), and high-score auto-retry.
// @author       Fy1ng
// @license      GPL-3.0-or-later
// @homepageURL  https://github.com/Fy1ng/fif-oral-helper
// @supportURL   https://github.com/Fy1ng/fif-oral-helper/issues
// @updateURL    https://raw.githubusercontent.com/Fy1ng/fif-oral-helper/main/dist/fif-oral-helper.user.js
// @downloadURL  https://raw.githubusercontent.com/Fy1ng/fif-oral-helper/main/dist/fif-oral-helper.user.js
// @match        *://*.fifedu.com/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        unsafeWindow
// @connect      www.fifedu.com
// @connect      moral.fifedu.com
// @connect      static.fifedu.com
// @connect      oralenglish.fifedu.com
// @connect      kyxl-column-res.fifedu.com
// @connect      fifedu.com
// @connect      workers.dev
// @connect      localhost
// @connect      127.0.0.1
// ==/UserScript==
`

function stripModuleSyntax(source, relPath) {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const out = [`  // --- ${relPath} ---`]
  let skippingImport = false
  for (const line of lines) {
    if (skippingImport) {
      if (/from\s+['"][^'"]+['"]\s*;?\s*$/.test(line)) {
        skippingImport = false
      }
      continue
    }
    if (/^\s*import\s+/.test(line)) {
      if (!/from\s+['"][^'"]+['"]\s*;?\s*$/.test(line) && !/^\s*import\s+['"][^'"]+['"]\s*;?\s*$/.test(line)) {
        skippingImport = true
      }
      continue
    }
    const cleaned = line
      .replace(/^export\s+default\s+/, '')
      .replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)/, '')
    if (/^\s*export\s*\{[^}]*\}\s*;?\s*$/.test(cleaned)) {
      continue
    }
    out.push(cleaned ? `  ${cleaned}` : '')
  }
  return out.join('\n')
}

const chunks = []
for (const relPath of MODULE_ORDER) {
  const fullPath = resolve(ROOT, relPath)
  const raw = await readFile(fullPath, 'utf8')
  chunks.push(stripModuleSyntax(raw, relPath))
}

const bundle = `${HEADER}
;(function () {
  'use strict'

${chunks.join('\n\n')}
})()
`

await mkdir(dirname(DIST_FILE), { recursive: true })
await writeFile(DIST_FILE, bundle, 'utf8')
await unlink(LEGACY_DIST_FILE).catch(() => {})

// Validate syntax of generated userscript
execFileSync(process.execPath, ['--check', DIST_FILE], { stdio: 'inherit' })
console.log(`Built ${DIST_FILE} (${Buffer.byteLength(bundle, 'utf8')} bytes)`)
