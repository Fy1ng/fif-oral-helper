import { isFifAssetUrl } from './fif-parser.js'

function normalizeTtsEndpoint(rawUrl) {
  const s = String(rawUrl || '').trim()
  if (!s) return ''
  try {
    const u = new URL(s)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return ''
    return u.href
  } catch {
    return ''
  }
}

function ratePercentToOpenAiSpeed(rateStr) {
  const m = String(rateStr || '').trim().match(/^([+-]?\d+(?:\.\d+)?)%$/)
  if (!m) return 1.0
  const pct = Number(m[1])
  if (!Number.isFinite(pct)) return 1.0
  return Math.min(2.0, Math.max(0.5, Number((1 + pct / 100).toFixed(2))))
}

export function isLikelyValidAudioPayload(buffer, contentType = '') {
  if (!buffer || buffer.byteLength < 12) return false
  const ct = String(contentType || '').toLowerCase()
  if (/(?:text\/|application\/json|application\/xml|application\/javascript|html)/i.test(ct)) {
    return false
  }
  const head = new Uint8Array(buffer, 0, Math.min(256, buffer.byteLength))
  let firstNonWs = 0
  while (firstNonWs < head.length && (head[firstNonWs] === 0x20 || head[firstNonWs] === 0x09 || head[firstNonWs] === 0x0a || head[firstNonWs] === 0x0d)) {
    firstNonWs += 1
  }
  if (firstNonWs < head.length) {
    const ch = head[firstNonWs]
    if (ch === 0x3c /* '<' */ || ch === 0x7b /* '{' */ || ch === 0x5b /* '[' */) {
      return false
    }
  }
  // Always require recognizable audio container/frame magic bytes (rejects all-zero or random garbage even with audio/* header)
  const b0 = head[0]
  const b1 = head[1]
  const b2 = head[2]
  const b3 = head[3]
  const isId3 = b0 === 0x49 && b1 === 0x44 && b2 === 0x33 // ID3
  const isWav =
    head.length >= 12 &&
    b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46 && // RIFF
    head[8] === 0x57 && head[9] === 0x41 && head[10] === 0x56 && head[11] === 0x45 // WAVE
  const isOgg = b0 === 0x4f && b1 === 0x67 && b2 === 0x67 && b3 === 0x53 // OggS
  const isFlac = b0 === 0x66 && b1 === 0x4c && b2 === 0x61 && b3 === 0x43 // fLaC
  const isMp4 = head.length >= 8 && head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70 // ftyp
  const isWebm = b0 === 0x1a && b1 === 0x45 && b2 === 0xdf && b3 === 0xa3 // EBML
  if (isId3 || isWav || isOgg || isFlac || isMp4 || isWebm) return true

  // Scan first 256 bytes for valid MPEG audio frame sync (11-bit sync, valid version != 01, valid layer != 00)
  for (let i = 0; i + 2 < head.length; i += 1) {
    if (head[i] === 0xff && (head[i + 1] & 0xe0) === 0xe0) {
      const mpegVer = (head[i + 1] >> 3) & 0x03
      const layer = (head[i + 1] >> 1) & 0x03
      const bitrateIdx = (head[i + 2] >> 4) & 0x0f
      if (mpegVer !== 0x01 && layer !== 0x00 && bitrateIdx !== 0x0f) {
        return true
      }
    }
  }
  return false
}

function gmFetchArrayBuffer({ url, method = 'GET', headers = {}, data = undefined, timeoutMs = 25000, signal = null }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('请求已中止'))
      return
    }
    let settled = false
    let gmHandle = null
    const onAbort = () => {
      if (settled) return
      settled = true
      try {
        gmHandle?.abort?.()
      } catch {
        /* ignore */
      }
      reject(new Error('请求已中止'))
    }
    signal?.addEventListener?.('abort', onAbort, { once: true })
    const cleanup = () => signal?.removeEventListener?.('abort', onAbort)

    gmHandle = GM_xmlhttpRequest({
      method,
      url,
      headers,
      data,
      responseType: 'arraybuffer',
      timeout: timeoutMs,
      onload: (r) => {
        if (settled) return
        settled = true
        cleanup()
        const contentType =
          String(r.responseHeaders || '')
            .match(/content-type:\s*([^\r\n;]+)/i)?.[1]
            ?.trim() || ''
        if (r.status >= 200 && r.status < 300 && r.response && isLikelyValidAudioPayload(r.response, contentType)) {
          resolve({ buffer: r.response, contentType: contentType || 'audio/mpeg' })
        } else {
          reject(new Error(`音频响应无效 (HTTP ${r.status || 0}, ${contentType || 'unknown'})`))
        }
      },
      onerror: () => {
        if (settled) return
        settled = true
        cleanup()
        reject(new Error('音频网络请求失败'))
      },
      ontimeout: () => {
        if (settled) return
        settled = true
        cleanup()
        reject(new Error('音频请求超时'))
      },
      onabort: () => {
        if (settled) return
        settled = true
        cleanup()
        reject(new Error('请求已中止'))
      },
    })
  })
}

async function fetchArrayBufferRaw({
  url,
  method = 'GET',
  headers = {},
  body = undefined,
  timeoutMs = 25000,
  preferGm = false,
  fetchFn = typeof fetch === 'function' ? fetch : null,
  signal = null,
}) {
  if (signal?.aborted) throw new Error('请求已中止')
  const canGm = typeof GM_xmlhttpRequest === 'function'
  if (preferGm && canGm) {
    return await gmFetchArrayBuffer({ url, method, headers, data: body, timeoutMs, signal })
  }
  if (fetchFn) {
    try {
      const controller = typeof AbortController === 'function' ? new AbortController() : null
      const onParentAbort = () => controller?.abort()
      if (signal && controller) {
        if (signal.aborted) controller.abort()
        else signal.addEventListener('abort', onParentAbort, { once: true })
      }
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
      try {
        const res = await fetchFn(url, {
          method,
          headers,
          body: method === 'GET' ? undefined : body,
          signal: controller ? controller.signal : undefined,
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const contentType = res.headers?.get?.('content-type') || ''
        const buf = await res.arrayBuffer()
        if (!isLikelyValidAudioPayload(buf, contentType)) {
          throw new Error(`返回内容不是有效音频 (${contentType || 'unknown'})`)
        }
        return { buffer: buf, contentType: contentType || 'audio/mpeg' }
      } finally {
        if (timer) clearTimeout(timer)
        signal?.removeEventListener?.('abort', onParentAbort)
      }
    } catch (err) {
      if (signal?.aborted) throw new Error('请求已中止')
      if (!canGm) throw err
      return await gmFetchArrayBuffer({ url, method, headers, data: body, timeoutMs, signal })
    }
  }
  if (canGm) {
    return await gmFetchArrayBuffer({ url, method, headers, data: body, timeoutMs, signal })
  }
  throw new Error('当前环境缺少网络请求能力')
}

export function createAudioAssetManager({ fetchFn = typeof fetch === 'function' ? fetch : null, allowLocalhost = false } = {}) {
  const cache = new Map()

  function putCache(key, entry) {
    if (cache.size >= 60) {
      const oldest = cache.keys().next().value
      if (oldest) cache.delete(oldest)
    }
    cache.set(key, entry)
  }

  async function fetchOfficialAudio(url, { signal = null } = {}) {
    const cleanUrl = String(url || '').trim()
    if (!cleanUrl) throw new Error('缺少官方音频地址')
    if (!isFifAssetUrl(cleanUrl, allowLocalhost)) {
      throw new Error('拒绝拉取非 FiF 官方域名的示范音频地址')
    }
    const key = `official:${cleanUrl}`
    if (cache.has(key)) return cache.get(key)
    const res = await fetchArrayBufferRaw({
      url: cleanUrl,
      method: 'GET',
      timeoutMs: 25000,
      preferGm: false,
      fetchFn,
      signal,
    })
    if (signal?.aborted) throw new Error('请求已中止')
    const entry = { buffer: res.buffer, mime: res.contentType || 'audio/mpeg', cacheKey: key, isOfficial: true }
    putCache(key, entry)
    return entry
  }

  async function synthesizeExternalTts(text, { lang = 'en-US', settings = {}, signal = null } = {}) {
    const cleanText = String(text || '').trim()
    if (!cleanText) throw new Error('TTS 文本为空')
    const endpoint = normalizeTtsEndpoint(settings.ttsEndpoint)
    if (!endpoint) throw new Error('未配置有效的外部 TTS 地址')

    const protocol = settings.ttsProtocol === 'openai' ? 'openai' : 'cf-edge'
    const voice =
      lang === 'zh-CN'
        ? String(settings.ttsVoiceZh || 'zh-CN-XiaoxiaoNeural').trim()
        : String(settings.ttsVoice || 'en-US-AriaNeural').trim()
    const rate = String(settings.ttsRate || '+0%').trim() || '+0%'
    const model = String(settings.ttsModel || 'tts-1').trim() || 'tts-1'
    const apiKey = String(settings.ttsApiKey || '').trim()

    const key = `tts:${protocol}:${endpoint}:${voice}:${rate}:${cleanText}`
    if (cache.has(key)) return cache.get(key)

    const headers = { 'Content-Type': 'application/json; charset=UTF-8' }
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`

    const payload =
      protocol === 'openai'
        ? {
            model,
            input: cleanText,
            voice,
            response_format: 'mp3',
            speed: ratePercentToOpenAiSpeed(rate),
          }
        : {
            text: cleanText,
            voice,
            rate,
            format: 'audio-24khz-48kbitrate-mono-mp3',
          }

    const res = await fetchArrayBufferRaw({
      url: endpoint,
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      timeoutMs: 30000,
      preferGm: !allowLocalhost && typeof GM_xmlhttpRequest === 'function',
      fetchFn,
      signal,
    })
    if (signal?.aborted) throw new Error('请求已中止')
    const entry = { buffer: res.buffer, mime: res.contentType || 'audio/mpeg', cacheKey: key, isOfficial: false }
    putCache(key, entry)
    return entry
  }

  async function resolvePlanAudioTurns(
    plan,
    settings = {},
    { onProgress = null, isAbortedFn = () => false, signal = null } = {},
  ) {
    const checkAborted = () => Boolean(signal?.aborted || isAbortedFn())
    const sourceMode = settings.audioSource === 'tts' ? 'tts' : 'official'
    const hasTts = Boolean(normalizeTtsEndpoint(settings.ttsEndpoint))
    const perturb = settings.audioPerturb !== false
    const preparedTurns = []
    let doneClips = 0
    const totalClips = plan.totalClips || 0

    for (const turn of plan.turns || []) {
      if (checkAborted()) return { aborted: true, turns: [] }
      const outClips = []
      for (const clip of turn.clips || []) {
        if (checkAborted()) return { aborted: true, turns: [] }
        let asset = null
        let firstErr = null

        if (sourceMode === 'tts' && hasTts && clip.text) {
          try {
            asset = await synthesizeExternalTts(clip.text, { lang: clip.lang, settings, signal })
          } catch (err) {
            if (checkAborted()) return { aborted: true, turns: [] }
            firstErr = err
            if (clip.url) {
              asset = await fetchOfficialAudio(clip.url, { signal })
            }
          }
        } else if (clip.url) {
          try {
            asset = await fetchOfficialAudio(clip.url, { signal })
          } catch (err) {
            if (checkAborted()) return { aborted: true, turns: [] }
            firstErr = err
            if (hasTts && clip.text) {
              asset = await synthesizeExternalTts(clip.text, { lang: clip.lang, settings, signal })
            }
          }
        } else if (hasTts && clip.text) {
          asset = await synthesizeExternalTts(clip.text, { lang: clip.lang, settings, signal })
        }

        if (checkAborted()) return { aborted: true, turns: [] }
        if (!asset) {
          throw firstErr || new Error('该口语句子既无官方原音也未配置外部 TTS 服务')
        }

        doneClips += 1
        onProgress?.(doneClips, totalClips, asset.isOfficial)

        outClips.push({
          buffer: asset.buffer,
          mime: asset.mime,
          cacheKey: asset.cacheKey,
          isOfficial: asset.isOfficial,
          startMs: asset.isOfficial ? clip.startMs : null,
          endMs: asset.isOfficial ? clip.endMs : null,
          durationHintMs: clip.durationHintMs || 0,
        })
      }

      preparedTurns.push({
        turnIndex: turn.turnIndex,
        gapMs: turn.gapMs || 0,
        perturb,
        clips: outClips,
      })
    }

    return { aborted: false, turns: preparedTurns }
  }

  return {
    fetchOfficialAudio,
    synthesizeExternalTts,
    resolvePlanAudioTurns,
    evictCacheKey: (key) => cache.delete(key),
    clearCache: () => cache.clear(),
  }
}
