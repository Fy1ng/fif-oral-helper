import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const DIST_FILE = resolve(ROOT, 'dist', 'fif-listening-helper.user.js')

const pkg = JSON.parse(await readFile(resolve(ROOT, 'package.json'), 'utf8'))

const MODULE_ORDER = [
  'src/core/fif-parser.js',
  'src/core/batch-state.js',
  'src/core/dom-solver.js',
  'src/userscript/entry.js',
]

const HEADER = `// ==UserScript==
// @name         FiF 口语网页版听力自动答题助手
// @namespace    https://github.com/local/fif-listening-helper
// @version      ${pkg.version}
// @description  FiF 口语训练系统(fifedu.com)网页版听力选择题自动识别答案、填涂与批量完成辅助工具
// @author       Local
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
// @connect      fifedu.com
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

// Validate syntax of generated userscript
execFileSync(process.execPath, ['--check', DIST_FILE], { stdio: 'inherit' })
console.log(`Built ${DIST_FILE} (${Buffer.byteLength(bundle, 'utf8')} bytes)`)
