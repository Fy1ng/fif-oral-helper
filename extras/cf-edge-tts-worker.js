/**
 * Cloudflare Workers — 免费 Microsoft Edge TTS 转发模板 (2026 v2 Sec-MS-GEC + raw TLS WebSocket)
 *
 * 部署方式 (零依赖单文件, 免费额度 100,000 次/天):
 * 1. 登录 https://dash.cloudflare.com -> Workers & Pages -> Create Worker -> Deploy
 * 2. 点击 Edit Code，将本文件完整粘贴覆盖后点 Deploy
 * 3. (可选) Settings -> Variables and Secrets 中添加 API_KEY 作为访问密码
 * 4. 在油猴脚本「设置」中填入地址: https://<你的Worker域名>/tts
 */

const EDGE_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4'
const CHROMIUM_FULL_VERSION = '143.0.3650.75'
const CHROMIUM_MAJOR_VERSION = CHROMIUM_FULL_VERSION.split('.')[0]
const DEFAULT_VOICE = 'en-US-AriaNeural'
const DEFAULT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3'
const WIN_EPOCH_OFFSET = 11644473600
const GEC_PREFIX_LENGTH = 57
const GEC_PREFIX_WORDS = [
  0x79706f43, 0x68676972, 0x43282074, 0x694d2029, 0x736f7263, 0x2074666f, 0x70726f43, 0x7461726f,
  0x2e6e6f69, 0x6c6c4120, 0x67697220, 0x20737468, 0x65736572, 0x64657672, 0x0000002e,
]

// Defensive resource caps & timeouts (RFC 6455 & Workers memory bounds)
const MAX_REQ_BODY_BYTES = 16 * 1024
const MAX_HANDSHAKE_BYTES = 16 * 1024
const MAX_WS_FRAME_BYTES = 2 * 1024 * 1024
const MAX_WS_MESSAGE_BYTES = 4 * 1024 * 1024
const MAX_TOTAL_AUDIO_BYTES = 8 * 1024 * 1024
const HANDSHAKE_TIMEOUT_MS = 8000
const READ_IDLE_TIMEOUT_MS = 10000
const SYNTH_TOTAL_TIMEOUT_MS = 22000

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
}

function toHexUpper(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
}

function randomHex(byteLen = 16) {
  const bytes = new Uint8Array(byteLen)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function rol16(x) {
  return ((x << 16) | (x >>> 16)) >>> 0
}

function toWordsLE(bytes) {
  const padded = new Uint8Array(Math.ceil(bytes.length / 8) * 8)
  padded.set(bytes)
  const view = new DataView(padded.buffer)
  return Array.from({ length: padded.length / 4 }, (_, i) => view.getUint32(i * 4, true))
}

function cs64WordSwap(words, a, b) {
  let acc = 0
  let last = 0
  for (let i = 0; i < words.length; i += 2) {
    const x = words[i]
    const y = words[i + 1]
    let t = rol16((Math.imul(rol16(x), 0xef0569fb) + Math.imul(x, a)) >>> 0)
    let q = Math.imul(t, 0x76f50f34) >>> 0
    acc = (acc + Math.imul(rol16(q), 0xc3efea97) + q) >>> 0
    t = rol16((Math.imul(rol16(y), 0xc31713db) + Math.imul(y, b)) >>> 0)
    q = Math.imul(t, 0x1881ce3c) >>> 0
    last = (Math.imul(rol16(q), 0x35bd1ec9) + q) >>> 0
    acc = (acc + last) >>> 0
  }
  return [last, acc]
}

function cs64Reversible(words, a, b) {
  let state = 0
  let acc = 0
  for (let i = 0; i < words.length; i += 2) {
    state = Math.imul(state + words[i], a) >>> 0
    for (const c of [0xcf98b111, 0x87085b9f, 0x12ceb96d, 0x257e1d83]) {
      state = Math.imul(rol16(state), c) >>> 0
    }
    let t = Math.imul(words[i + 1] + state, b) >>> 0
    t = Math.imul(rol16(t), 0xa27416f5) >>> 0
    t = rol16(Math.imul(rol16(t), 0xd38396ff) >>> 0)
    acc = (acc + state) >>> 0
    state = Math.imul(rol16(Math.imul(t, 0x7c932b89) >>> 0), 0xbfa49f69) >>> 0
    acc = (acc + state) >>> 0
  }
  return [state, acc]
}

export async function generateSecMsGecV2(nowMs = Date.now()) {
  let ticks = Math.floor(nowMs / 1000)
  ticks += WIN_EPOCH_OFFSET
  ticks -= ticks % 300
  ticks *= 1e7
  const suffix = new TextEncoder().encode(`${ticks.toFixed(0)}${EDGE_TOKEN}`)
  const data = new Uint8Array(GEC_PREFIX_LENGTH + suffix.length)
  const view = new DataView(data.buffer)
  GEC_PREFIX_WORDS.forEach((word, i) => {
    if (i * 4 + 4 <= data.length) view.setUint32(i * 4, word, true)
  })
  data.set(suffix, GEC_PREFIX_LENGTH)

  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  const words = toWordsLE(data)
  const [key0, key1] = toWordsLE(digest)
  const a = (key0 | 1) >>> 0
  const b = (key1 | 1) >>> 0
  const [s0, s1] = cs64WordSwap(words, a, b)
  const [r0, r1] = cs64Reversible(words, a, b)
  const cs64 = new DataView(new ArrayBuffer(8))
  cs64.setUint32(0, (s0 ^ r0) >>> 0, true)
  cs64.setUint32(4, (s1 ^ r1) >>> 0, true)
  return `${toHexUpper(new Uint8Array(cs64.buffer))}-${toHexUpper(digest)}`
}

export function escapeXml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export function normalizeRate(rate, speed) {
  if (typeof rate === 'string' && /^[+-]?\d{1,3}%$/.test(rate.trim())) {
    const t = rate.trim()
    return t.startsWith('+') || t.startsWith('-') ? t : `+${t}`
  }
  const sp = Number(speed)
  if (Number.isFinite(sp) && sp > 0) {
    const pct = Math.max(-50, Math.min(100, Math.round((sp - 1) * 100)))
    return `${pct >= 0 ? '+' : ''}${pct}%`
  }
  return '+0%'
}

export function buildSsml({ text, voice = DEFAULT_VOICE, rate = '+0%' }) {
  const cleanVoice = String(voice || DEFAULT_VOICE).trim() || DEFAULT_VOICE
  const langMatch = cleanVoice.match(/^([a-z]{2}-[A-Z]{2})/)
  const lang = langMatch ? langMatch[1] : 'en-US'
  return (
    `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${lang}'>` +
    `<voice name='${escapeXml(cleanVoice)}'>` +
    `<prosody pitch='+0Hz' rate='${escapeXml(rate)}' volume='+0%'>${escapeXml(text)}</prosody>` +
    `</voice></speak>`
  )
}

function concatBytes(a, b) {
  const out = new Uint8Array(a.byteLength + b.byteLength)
  out.set(a, 0)
  out.set(b, a.byteLength)
  return out
}

function withTimeout(promise, ms, label, onTimeout = null) {
  const waitMs = Math.max(0, Number(ms) || 0)
  let timer = null
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer)
    }),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        try {
          onTimeout?.()
        } catch {
          /* ignore */
        }
        reject(new Error(label))
      }, waitMs)
    }),
  ])
}

export function encodeWsFrame(opcode, payloadBytes, maskBytes = null) {
  const payload = payloadBytes instanceof Uint8Array ? payloadBytes : new Uint8Array(payloadBytes)
  const len = payload.byteLength
  const ext = len < 126 ? 0 : len < 65536 ? 2 : 8
  const frame = new Uint8Array(2 + ext + 4 + len)
  const view = new DataView(frame.buffer)
  frame[0] = 0x80 | (opcode & 0x0f)
  if (ext === 0) {
    frame[1] = 0x80 | len
  } else if (ext === 2) {
    frame[1] = 0x80 | 126
    view.setUint16(2, len, false)
  } else {
    frame[1] = 0x80 | 127
    view.setBigUint64(2, BigInt(len), false)
  }
  const mask = maskBytes || crypto.getRandomValues(new Uint8Array(4))
  frame.set(mask, 2 + ext)
  for (let i = 0; i < len; i += 1) {
    frame[2 + ext + 4 + i] = payload[i] ^ mask[i % 4]
  }
  return frame
}

export function decodeWsFrames(inputBuffer, { maxFrameBytes = MAX_WS_FRAME_BYTES } = {}) {
  let buffer = inputBuffer instanceof Uint8Array ? inputBuffer : new Uint8Array(inputBuffer)
  const frames = []
  while (buffer.byteLength >= 2) {
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    const fin = (buffer[0] & 0x80) !== 0
    const opcode = buffer[0] & 0x0f
    const masked = (buffer[1] & 0x80) !== 0
    let len = buffer[1] & 0x7f
    let offset = 2
    if (len === 126) {
      if (buffer.byteLength < 4) break
      len = view.getUint16(2, false)
      offset = 4
    } else if (len === 127) {
      if (buffer.byteLength < 10) break
      const bigLen = view.getBigUint64(2, false)
      if (bigLen > BigInt(maxFrameBytes)) {
        throw new Error(`WebSocket 单帧超过上限 (${bigLen.toString()} bytes)`)
      }
      len = Number(bigLen)
      offset = 10
    }
    if (len > maxFrameBytes) {
      throw new Error(`WebSocket 单帧超过上限 (${len} bytes)`)
    }
    const maskLen = masked ? 4 : 0
    if (buffer.byteLength < offset + maskLen + len) break
    let payload = buffer.slice(offset + maskLen, offset + maskLen + len)
    if (masked) {
      const mask = buffer.slice(offset, offset + 4)
      for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4]
    }
    buffer = buffer.slice(offset + maskLen + len)
    frames.push({ fin, opcode, payload })
  }
  return { frames, remaining: buffer }
}

function isTurnEndControlMessage(textMsg) {
  const s = String(textMsg || '')
  const sepIdx = s.indexOf('\r\n\r\n')
  const headerBlock = sepIdx >= 0 ? s.slice(0, sepIdx) : s
  const lines = headerBlock.split('\r\n')
  for (const line of lines) {
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const val = line.slice(colon + 1).trim().toLowerCase()
    if (key === 'path') {
      return val === 'turn.end'
    }
  }
  return false
}

async function openWorkersRawWebSocket(wsUrl, headers, overallDeadlineMs) {
  const modName = 'cloudflare:sockets'
  const { connect } = await import(modName)
  const u = new URL(wsUrl)
  const socket = connect({ hostname: u.hostname, port: 443 }, { secureTransport: 'on' })
  const reader = socket.readable.getReader()
  const writer = socket.writable.getWriter()

  const closeSocketQuietly = async () => {
    const rem = Math.max(0, overallDeadlineMs - Date.now())
    const cancelP = Promise.resolve().then(() => reader.cancel()).catch(() => {})
    const closeP = Promise.resolve().then(() => socket.close()).catch(() => {})
    if (rem <= 0) return
    await withTimeout(Promise.allSettled([cancelP, closeP]), Math.min(400, rem), 'socket close timeout').catch(() => {})
  }

  try {
    const remainBudget = () => Math.max(0, overallDeadlineMs - Date.now())
    if (remainBudget() <= 0) throw new Error('Edge TTS 合成总耗时超时')

    const wsKeyBytes = crypto.getRandomValues(new Uint8Array(16))
    const wsKey = btoa(String.fromCharCode(...wsKeyBytes))
    const reqLines = [
      `GET ${u.pathname}${u.search} HTTP/1.1`,
      `Host: ${u.hostname}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${wsKey}`,
      'Sec-WebSocket-Version: 13',
      ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
    ]
    await withTimeout(
      writer.write(new TextEncoder().encode(`${reqLines.join('\r\n')}\r\n\r\n`)),
      Math.min(HANDSHAKE_TIMEOUT_MS, remainBudget()),
      'WebSocket 握手写入超时',
      () => void closeSocketQuietly(),
    )

    let buffer = new Uint8Array(0)
    let headerEnd = -1
    const handshakeDeadline = Math.min(Date.now() + HANDSHAKE_TIMEOUT_MS, overallDeadlineMs)
    while (headerEnd < 0) {
      const remain = handshakeDeadline - Date.now()
      if (remain <= 0) throw new Error('WebSocket 握手响应超时')
      const { value, done } = await withTimeout(
        reader.read(),
        remain,
        'WebSocket 握手读取超时',
        () => void closeSocketQuietly(),
      )
      if (done) throw new Error('WebSocket 握手连接意外关闭')
      buffer = concatBytes(buffer, value)
      if (buffer.byteLength > MAX_HANDSHAKE_BYTES) {
        throw new Error('WebSocket 握手响应头超过大小限制')
      }
      headerEnd = new TextDecoder().decode(buffer).indexOf('\r\n\r\n')
    }

    const headText = new TextDecoder().decode(buffer.slice(0, headerEnd))
    const status = Number((headText.split('\r\n')[0] || '').split(' ')[1])
    if (status !== 101) {
      throw new Error(`WebSocket 升级失败 HTTP ${status}`)
    }
    buffer = buffer.slice(headerEnd + 4)

    return {
      socket,
      reader,
      writer,
      initialBuffer: buffer,
      sendText: (text) => {
        const rem = overallDeadlineMs - Date.now()
        if (rem <= 0) return Promise.reject(new Error('Edge TTS 合成总耗时超时'))
        return withTimeout(
          writer.write(encodeWsFrame(0x1, new TextEncoder().encode(text))),
          Math.min(READ_IDLE_TIMEOUT_MS, rem),
          'WebSocket 写入超时',
          () => void closeSocketQuietly(),
        )
      },
      sendPong: (payload) => {
        const rem = overallDeadlineMs - Date.now()
        if (rem <= 0) return Promise.reject(new Error('Edge TTS 合成总耗时超时'))
        return withTimeout(
          writer.write(encodeWsFrame(0xa, payload)),
          Math.min(READ_IDLE_TIMEOUT_MS, rem),
          'WebSocket Pong 写入超时',
          () => void closeSocketQuietly(),
        )
      },
      close: async () => {
        const rem = Math.max(0, overallDeadlineMs - Date.now())
        if (rem > 0) {
          const closeFrameP = Promise.resolve()
            .then(() => writer.write(encodeWsFrame(0x8, new Uint8Array(0))))
            .catch(() => {})
          await withTimeout(closeFrameP, Math.min(250, rem), 'close frame timeout').catch(() => {})
        }
        await closeSocketQuietly()
      },
    }
  } catch (err) {
    await closeSocketQuietly()
    throw err
  }
}

export async function consumeEdgeWsAudioStream({
  initialBuffer = new Uint8Array(0),
  readChunk,
  sendPong = async () => {},
  totalTimeoutMs = SYNTH_TOTAL_TIMEOUT_MS,
  deadlineMs = 0,
  readIdleTimeoutMs = READ_IDLE_TIMEOUT_MS,
  maxFrameBytes = MAX_WS_FRAME_BYTES,
  maxMessageBytes = MAX_WS_MESSAGE_BYTES,
  maxTotalAudioBytes = MAX_TOTAL_AUDIO_BYTES,
}) {
  const chunks = []
  let totalAudioBytes = 0
  let buffer = initialBuffer instanceof Uint8Array ? initialBuffer : new Uint8Array(initialBuffer)
  let frag = null
  let fragOpcode = 0
  let receivedTurnEnd = false
  let done = false
  const totalDeadline = deadlineMs > 0 ? deadlineMs : Date.now() + totalTimeoutMs
  const maxBufferedBytes = maxFrameBytes + 64 * 1024

  while (!done) {
    const parsed = decodeWsFrames(buffer, { maxFrameBytes })
    buffer = parsed.remaining
    for (const frame of parsed.frames) {
      if (frame.opcode === 0x8) {
        done = true
        break
      }
      if (frame.opcode === 0x9) {
        const remPong = totalDeadline - Date.now()
        if (remPong <= 0) throw new Error('Edge TTS 合成总耗时超时')
        await withTimeout(sendPong(frame.payload), Math.min(readIdleTimeoutMs, remPong), 'WebSocket Pong 超时')
        continue
      }
      if (frame.opcode === 0xa) continue
      if (frame.opcode !== 0) fragOpcode = frame.opcode
      const nextFragLen = (frag ? frag.byteLength : 0) + frame.payload.byteLength
      if (nextFragLen > maxMessageBytes) {
        throw new Error(`WebSocket 重组消息超过上限 (${nextFragLen} bytes)`)
      }
      frag = frag ? concatBytes(frag, frame.payload) : frame.payload
      if (!frame.fin) continue

      const msg = frag
      frag = null
      if (fragOpcode === 0x1) {
        const textMsg = new TextDecoder().decode(msg)
        if (isTurnEndControlMessage(textMsg)) {
          receivedTurnEnd = true
          done = true
          break
        }
      } else if (fragOpcode === 0x2 && msg.byteLength >= 2) {
        const view = new DataView(msg.buffer, msg.byteOffset, msg.byteLength)
        const hdrLen = view.getUint16(0, false)
        if (msg.byteLength > hdrLen + 2) {
          const audioPart = msg.slice(hdrLen + 2)
          totalAudioBytes += audioPart.byteLength
          if (totalAudioBytes > maxTotalAudioBytes) {
            throw new Error(`合成音频总大小超过上限 (${totalAudioBytes} bytes)`)
          }
          chunks.push(audioPart)
        }
      }
    }
    if (done) break

    const remainTotal = totalDeadline - Date.now()
    if (remainTotal <= 0) {
      throw new Error('Edge TTS 合成总耗时超时')
    }
    const next = await withTimeout(
      readChunk(),
      Math.min(readIdleTimeoutMs, remainTotal),
      'Edge TTS 读取超时',
    )
    if (next.done) break
    buffer = concatBytes(buffer, next.value)
    if (buffer.byteLength > maxBufferedBytes) {
      throw new Error('WebSocket 接收缓冲区超过上限')
    }
  }

  if (!receivedTurnEnd) {
    throw new Error('上游连接在收到 turn.end 前意外断开，已丢弃不完整音频')
  }
  if (!totalAudioBytes) {
    throw new Error('上游未返回有效音频数据')
  }
  const merged = new Uint8Array(totalAudioBytes)
  let offset = 0
  for (const c of chunks) {
    merged.set(c, offset)
    offset += c.byteLength
  }
  return merged
}

async function synthesizeViaEndpoint({ wsBase, tokenParam, text, voice, rate, format, overallDeadlineMs }) {
  const connId = randomHex(16)
  const gec = await generateSecMsGecV2()
  const params = new URLSearchParams({
    [tokenParam]: EDGE_TOKEN,
    'Sec-MS-GEC': gec,
    'Sec-MS-GEC-Version': `2-${CHROMIUM_FULL_VERSION}`,
    ConnectionId: connId,
  })
  const wsUrl = `${wsBase}?${params.toString()}`
  const headers = {
    'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR_VERSION}.0.0.0 Safari/537.36 Edg/${CHROMIUM_MAJOR_VERSION}.0.0.0`,
    'Accept-Language': 'en-US,en;q=0.9',
    Pragma: 'no-cache',
    'Cache-Control': 'no-cache',
    Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
    Cookie: `muid=${randomHex(16).toUpperCase()};`,
  }

  const ws = await openWorkersRawWebSocket(wsUrl, headers, overallDeadlineMs)
  const timestamp = new Date().toUTCString()
  const speechConfig =
    `X-Timestamp:${timestamp}\r\n` +
    `Content-Type:application/json; charset=utf-8\r\n` +
    `Path:speech.config\r\n\r\n` +
    JSON.stringify({
      context: {
        synthesis: {
          audio: {
            metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
            outputFormat: format || DEFAULT_FORMAT,
          },
        },
      },
    })
  const ssmlMsg =
    `X-RequestId:${connId}\r\n` +
    `Content-Type:application/ssml+xml\r\n` +
    `X-Timestamp:${timestamp}\r\n` +
    `Path:ssml\r\n\r\n` +
    buildSsml({ text, voice, rate })

  try {
    await ws.sendText(speechConfig)
    await ws.sendText(ssmlMsg)
    return await consumeEdgeWsAudioStream({
      initialBuffer: ws.initialBuffer,
      readChunk: () => ws.reader.read(),
      sendPong: (p) => ws.sendPong(p),
      deadlineMs: overallDeadlineMs,
    })
  } finally {
    await ws.close()
  }
}

async function synthesizeEdgeTts({ text, voice, rate, format }) {
  const overallDeadlineMs = Date.now() + SYNTH_TOTAL_TIMEOUT_MS
  const endpoints = [
    {
      wsBase: 'wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1',
      tokenParam: 'Ocp-Apim-Subscription-Key',
    },
    {
      wsBase: 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1',
      tokenParam: 'TrustedClientToken',
    },
  ]
  let lastErr = null
  for (const ep of endpoints) {
    if (Date.now() >= overallDeadlineMs) {
      throw lastErr || new Error('Edge TTS 合成总耗时超时')
    }
    try {
      return await synthesizeViaEndpoint({ ...ep, text, voice, rate, format, overallDeadlineMs })
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr || new Error('Edge TTS 合成失败')
}

async function readBoundedText(request, maxBytes = MAX_REQ_BODY_BYTES) {
  const contentLen = Number(request.headers.get('content-length') || 0)
  if (Number.isFinite(contentLen) && contentLen > maxBytes) {
    throw Object.assign(new Error('Payload Too Large'), { status: 413 })
  }
  if (!request.body || typeof request.body.getReader !== 'function') {
    const text = await request.text()
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw Object.assign(new Error('Payload Too Large'), { status: 413 })
    }
    return text
  }
  const reader = request.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw Object.assign(new Error('Payload Too Large'), { status: 413 })
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock?.()
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    merged.set(c, offset)
    offset += c.byteLength
  }
  return new TextDecoder().decode(merged)
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  })
}

export default {
  async fetch(request, env = {}) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    const url = new URL(request.url)
    if (url.pathname === '/health') {
      return jsonResponse({ ok: true, service: 'fif-edge-tts-worker' })
    }

    const expectedKey = String(env?.API_KEY || '').trim()
    if (expectedKey) {
      const auth = String(request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim()
      const qKey = String(url.searchParams.get('key') || '').trim()
      if (auth !== expectedKey && qKey !== expectedKey) {
        return jsonResponse({ error: 'Unauthorized' }, 401)
      }
    }

    let text = ''
    let voice = DEFAULT_VOICE
    let rate = '+0%'
    let format = DEFAULT_FORMAT

    try {
      if (request.method === 'GET') {
        text = String(url.searchParams.get('text') || '').trim()
        voice = String(url.searchParams.get('voice') || DEFAULT_VOICE).trim() || DEFAULT_VOICE
        rate = normalizeRate(url.searchParams.get('rate'), url.searchParams.get('speed'))
        format = String(url.searchParams.get('format') || DEFAULT_FORMAT).trim() || DEFAULT_FORMAT
      } else if (request.method === 'POST') {
        const rawBody = await readBoundedText(request, MAX_REQ_BODY_BYTES)
        const body = JSON.parse(rawBody)
        text = String(body?.text ?? body?.input ?? '').trim()
        const rawVoice = String(body?.voice || DEFAULT_VOICE).trim()
        const aliasMap = {
          alloy: 'en-US-AriaNeural',
          nova: 'en-US-AvaNeural',
          shimmer: 'en-US-JennyNeural',
          echo: 'en-US-AndrewNeural',
          onyx: 'en-US-GuyNeural',
          fable: 'en-GB-SoniaNeural',
        }
        voice = aliasMap[rawVoice.toLowerCase()] || rawVoice || DEFAULT_VOICE
        rate = normalizeRate(body?.rate, body?.speed)
        format = String(body?.format || DEFAULT_FORMAT).trim() || DEFAULT_FORMAT
      } else {
        return jsonResponse({ error: 'Method Not Allowed' }, 405)
      }
    } catch (err) {
      if (err?.status === 413) return jsonResponse({ error: 'Request body too large' }, 413)
      return jsonResponse({ error: 'Invalid JSON body' }, 400)
    }

    if (!text) return jsonResponse({ error: 'Missing text/input' }, 400)
    if (text.length > 4000) return jsonResponse({ error: 'Text too long (max 4000 chars)' }, 400)

    try {
      const audio = await synthesizeEdgeTts({ text, voice, rate, format })
      return new Response(audio, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'audio/mpeg',
          'Cache-Control': 'public, max-age=3600',
        },
      })
    } catch (err) {
      return jsonResponse({ error: String(err?.message || err) }, 502)
    }
  },
}
