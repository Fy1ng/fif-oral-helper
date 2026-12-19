const VIRTUAL_MIC_SAMPLE_RATE = 48000

function micSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function clampRange(val, min, max) {
  return Math.min(max, Math.max(min, val))
}

function decodeBase64ToArrayBuffer(b64) {
  const raw = String(b64 || '')
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(raw, 'base64')
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  }
  const bin = atob(raw)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
  return out.buffer
}

export function computeSliceWindow(durationSec, startMs, endMs) {
  const dur = Math.max(0, Number(durationSec) || 0)
  const EPS = 0.0005
  const hasStart = startMs !== null && startMs !== undefined && Number.isFinite(Number(startMs))
  const hasEnd = endMs !== null && endMs !== undefined && Number.isFinite(Number(endMs))
  if (!hasStart && !hasEnd) {
    return { offsetSec: 0, durationSec: dur, invalid: dur + EPS < 0.05 }
  }
  const rawStartSec = hasStart ? Number(startMs) / 1000 : 0
  const rawEndSec = hasEnd ? Number(endMs) / 1000 : dur
  // Reject negative start, reversed range, or end overshooting actual audio duration (>50ms tolerance)
  if (rawStartSec < 0 || rawEndSec <= rawStartSec || rawStartSec > dur - 0.05 + EPS || rawEndSec > dur + 0.05 + EPS) {
    return { offsetSec: 0, durationSec: 0, invalid: true }
  }
  const startSec = clampRange(rawStartSec, 0, dur)
  const endSec = clampRange(rawEndSec, startSec, dur)
  const sliceDur = Math.max(0, endSec - startSec)
  return { offsetSec: startSec, durationSec: sliceDur, invalid: sliceDur + EPS < 0.05 }
}

export function computePerturbationParams(enabled, randFn = Math.random) {
  if (!enabled) {
    return { playbackRate: 1, gain: 0.94, noiseAmp: 0.00055, shelfGainDb: 0 }
  }
  const r1 = randFn()
  const r2 = randFn()
  const r3 = randFn()
  const r4 = randFn()
  return {
    playbackRate: Number((0.988 + r1 * 0.024).toFixed(4)),
    gain: Number((0.88 + r2 * 0.09).toFixed(3)),
    noiseAmp: Number((0.00055 + r3 * 0.00045).toFixed(6)),
    shelfGainDb: Number((-1.1 + r4 * 2.2).toFixed(2)),
  }
}

export function createVirtualMicController(hostWin, { hasStopButtonFn = null, randFn = Math.random } = {}) {
  const state = {
    armed: false,
    ctx: null,
    queue: [],
    decodedCache: new Map(),
    playing: false,
    gumCalls: 0,
    plays: 0,
    segments: 0,
    lastError: '',
    lastProgressAt: 0,
    clipExpectedEndAt: 0,
    turnExpectedEndAt: 0,
    activeMaster: null,
    activeNoise: null,
    attachedStream: null,
    activeStreams: new Set(),
    activeSources: new Set(),
    pendingWaiters: new Set(),
    sessionToken: 0,
    leadWaitMs: 650,
    tailPadMs: 420,
    gestureHooked: false,
  }

  function ensureAudioContext() {
    if (!state.ctx) {
      const AC = hostWin.AudioContext || hostWin.webkitAudioContext
      if (!AC) throw new Error('当前浏览器不支持 Web Audio API')
      try {
        state.ctx = new AC({ sampleRate: VIRTUAL_MIC_SAMPLE_RATE })
      } catch {
        state.ctx = new AC()
      }
    }
    if (state.ctx.state === 'suspended' && typeof state.ctx.resume === 'function') {
      state.ctx.resume().catch(() => {})
    }
    if (!state.gestureHooked && hostWin.document?.addEventListener) {
      state.gestureHooked = true
      const resumeOnGesture = () => {
        if (state.ctx && state.ctx.state === 'suspended') {
          state.ctx.resume().catch(() => {})
        }
      }
      hostWin.document.addEventListener('pointerdown', resumeOnGesture, { capture: true, passive: true })
      hostWin.document.addEventListener('keydown', resumeOnGesture, { capture: true, passive: true })
    }
    return state.ctx
  }

  function stopNoiseNode() {
    if (state.activeNoise) {
      try {
        state.activeNoise.stop()
      } catch {
        /* ignore */
      }
      state.activeNoise = null
    }
  }

  function settleAllWaiters() {
    for (const waiter of [...state.pendingWaiters]) {
      state.pendingWaiters.delete(waiter)
      if (waiter.timer) clearTimeout(waiter.timer)
      try {
        waiter.settle()
      } catch {
        /* ignore */
      }
    }
  }

  function stopActiveSources() {
    for (const src of [...state.activeSources]) {
      try {
        src.onended = null
        src.stop()
      } catch {
        /* ignore */
      }
    }
    state.activeSources.clear()
    settleAllWaiters()
  }

  function isStreamLive(stream) {
    if (!stream) return false
    if (stream.active === false) return false
    if (typeof stream.getAudioTracks === 'function') {
      const tracks = stream.getAudioTracks()
      if (!tracks.length) return false
      if (!tracks.some((t) => t && t.readyState !== 'ended')) return false
    } else if (typeof stream.getTracks === 'function') {
      const tracks = stream.getTracks()
      if (tracks.length > 0 && !tracks.some((t) => t && t.readyState !== 'ended')) return false
    }
    return true
  }

  function hasLiveAttachedStream() {
    if (!state.armed || !state.activeMaster || !state.attachedStream) return false
    return isStreamLive(state.attachedStream)
  }

  function stopActiveStreams() {
    for (const stream of [...state.activeStreams]) {
      try {
        if (typeof stream?.getTracks === 'function') {
          for (const track of stream.getTracks()) {
            try {
              track.stop()
            } catch {
              /* ignore */
            }
          }
        }
      } catch {
        /* ignore */
      }
    }
    state.activeStreams.clear()
    state.attachedStream = null
  }

  function createChannel(noiseAmp = 0.0006, shelfGainDb = 0) {
    const ctx = ensureAudioContext()
    stopNoiseNode()
    const dest = ctx.createMediaStreamDestination()
    const master = ctx.createGain()
    master.gain.value = 0.94

    if (shelfGainDb && typeof ctx.createBiquadFilter === 'function') {
      const filter = ctx.createBiquadFilter()
      filter.type = 'highshelf'
      filter.frequency.value = 2800
      filter.gain.value = shelfGainDb
      master.connect(filter)
      filter.connect(dest)
    } else {
      master.connect(dest)
    }

    const len = Math.max(1024, Math.floor((ctx.sampleRate || VIRTUAL_MIC_SAMPLE_RATE) * 1.5))
    const noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate || VIRTUAL_MIC_SAMPLE_RATE)
    const ch = noiseBuf.getChannelData(0)
    let prev = 0
    for (let i = 0; i < len; i += 1) {
      const white = randFn() * 2 - 1
      prev = prev * 0.65 + white * 0.35
      ch[i] = prev * noiseAmp
    }
    const noise = ctx.createBufferSource()
    noise.buffer = noiseBuf
    noise.loop = true
    noise.connect(master)
    try {
      noise.start()
      state.activeNoise = noise
    } catch {
      /* ignore */
    }

    state.activeMaster = master
    if (dest.stream) state.activeStreams.add(dest.stream)
    return { dest, master }
  }

  async function decodeClipInput(clip) {
    const cacheKey = clip.cacheKey || ''
    if (cacheKey && state.decodedCache.has(cacheKey)) {
      return state.decodedCache.get(cacheKey)
    }
    const ctx = ensureAudioContext()
    let ab = null
    if (clip.buffer instanceof ArrayBuffer) {
      ab = clip.buffer.slice(0)
    } else if (ArrayBuffer.isView(clip.buffer)) {
      ab = clip.buffer.buffer.slice(clip.buffer.byteOffset, clip.buffer.byteOffset + clip.buffer.byteLength)
    } else if (clip.b64) {
      ab = decodeBase64ToArrayBuffer(clip.b64)
    }
    if (!ab || !ab.byteLength) {
      throw new Error('空音频缓冲区，无法解码')
    }
    const audioBuffer = await ctx.decodeAudioData(ab)
    if (cacheKey) {
      if (state.decodedCache.size > 40) {
        const firstKey = state.decodedCache.keys().next().value
        if (firstKey) state.decodedCache.delete(firstKey)
      }
      state.decodedCache.set(cacheKey, audioBuffer)
    }
    return audioBuffer
  }

  async function waitForRecordingReady(token) {
    const startAt = Date.now()
    const maxWaitMs = Math.max(state.leadWaitMs, 2200)
    let sawStopAt = 0
    while (Date.now() - startAt < maxWaitMs) {
      if (state.sessionToken !== token) return false
      if (typeof hasStopButtonFn === 'function') {
        let stopVisible = false
        try {
          stopVisible = Boolean(hasStopButtonFn())
        } catch {
          stopVisible = false
        }
        if (stopVisible) {
          if (!sawStopAt) sawStopAt = Date.now()
          if (Date.now() - sawStopAt >= 320 && Date.now() - startAt >= Math.min(450, state.leadWaitMs)) {
            return true
          }
        }
      } else if (Date.now() - startAt >= state.leadWaitMs) {
        return true
      }
      if (!sawStopAt && Date.now() - startAt >= Math.max(950, state.leadWaitMs)) {
        return true
      }
      await micSleep(Math.min(80, Math.max(15, state.leadWaitMs)))
    }
    return state.sessionToken === token
  }

  async function prepareTurns(turns, { leadWaitMs = 650, tailPadMs = 420 } = {}) {
    // Stage into a local queue & verify sessionToken after every async decode so reset() during decode can never re-arm or leak old clips
    const token = ++state.sessionToken
    stopActiveSources()
    stopNoiseNode()
    stopActiveStreams()
    state.queue = []
    state.armed = false
    state.playing = false
    state.lastError = ''
    state.clipExpectedEndAt = 0
    state.turnExpectedEndAt = 0
    state.leadWaitMs = clampRange(Number(leadWaitMs) || 650, 50, 4000)
    state.tailPadMs = clampRange(Number(tailPadMs) || 420, 0, 3000)

    const ctx = ensureAudioContext()
    const staged = []
    let totalDurationMs = 0

    try {
      for (const turn of Array.isArray(turns) ? turns : []) {
        if (state.sessionToken !== token) {
          return { ok: false, aborted: true, queuedTurns: 0, totalDurationMs: 0, ctxState: ctx.state || 'running' }
        }
        const decodedClips = []
        let turnDurationMs = 0
        for (const clip of Array.isArray(turn?.clips) ? turn.clips : []) {
          const audioBuffer = await decodeClipInput(clip)
          if (state.sessionToken !== token) {
            return { ok: false, aborted: true, queuedTurns: 0, totalDurationMs: 0, ctxState: ctx.state || 'running' }
          }
          const win = computeSliceWindow(audioBuffer.duration, clip.startMs, clip.endMs)
          if (win.invalid) {
            throw new Error('口语音频切片区间超出有效时长')
          }
          const perturb = computePerturbationParams(Boolean(turn.perturb && clip.isOfficial), randFn)
          const effDurationSec = win.durationSec / perturb.playbackRate
          turnDurationMs += Math.round(effDurationSec * 1000)
          decodedClips.push({
            audioBuffer,
            offsetSec: win.offsetSec,
            durationSec: win.durationSec,
            effDurationMs: Math.round(effDurationSec * 1000),
            perturb,
          })
        }
        if (decodedClips.length) {
          const gapMs = Number(turn.gapMs || 0)
          turnDurationMs += Math.max(0, decodedClips.length - 1) * gapMs
          totalDurationMs += turnDurationMs
          staged.push({
            clips: decodedClips,
            gapMs,
            durationMs: turnDurationMs,
          })
        }
      }
    } catch (err) {
      // Stale decode errors must NEVER destroy or reset a newer session (H2/H7)
      if (state.sessionToken !== token) {
        return { ok: false, aborted: true, queuedTurns: 0, totalDurationMs: 0, ctxState: ctx.state || 'running' }
      }
      reset({ disarm: true })
      throw err
    }

    if (state.sessionToken !== token) {
      return { ok: false, aborted: true, queuedTurns: 0, totalDurationMs: 0, ctxState: ctx.state || 'running' }
    }

    if (!staged.length) {
      return { ok: false, queuedTurns: 0, totalDurationMs: 0, ctxState: ctx.state || 'running' }
    }

    // Atomic commit
    state.queue = staged
    state.armed = true
    return {
      ok: true,
      queuedTurns: state.queue.length,
      totalDurationMs,
      turnDurationsMs: staged.map((t) => t.durationMs),
      ctxState: ctx.state || 'running',
    }
  }

  async function playNext({ waitReady = false, requireAttached = false } = {}) {
    const token = state.sessionToken
    const ctx = ensureAudioContext()
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        await ctx.resume()
      } catch {
        /* ignore */
      }
    }
    if (state.sessionToken !== token) {
      return { played: false, aborted: true, queued: state.queue.length }
    }
    const boundStream = state.attachedStream
    const master = state.activeMaster
    if (requireAttached && (!master || !boundStream || !isStreamLive(boundStream))) {
      state.lastError = '录音器未绑定有效虚拟麦克风通道'
      return { played: false, noAttachedStream: true, queued: state.queue.length, error: state.lastError }
    }
    const job = state.queue.shift()
    if (!job) return { played: false, queued: 0 }

    if (!master) {
      state.lastError = '缺少活动虚拟音频通道'
      return { played: false, noAttachedStream: true, queued: state.queue.length, error: state.lastError }
    }

    state.playing = true
    state.lastProgressAt = Date.now()
    state.turnExpectedEndAt = Date.now() + (waitReady ? state.leadWaitMs : 0) + (job.durationMs || 0) + state.tailPadMs

    try {
      if (waitReady) {
        const okReady = await waitForRecordingReady(token)
        if (!okReady || state.sessionToken !== token) {
          return { played: false, aborted: true, queued: state.queue.length }
        }
      }

      let played = 0
      for (let i = 0; i < job.clips.length; i += 1) {
        if (state.sessionToken !== token) {
          return { played: false, aborted: true, queued: state.queue.length }
        }
        if (i > 0 && job.gapMs > 0) {
          await micSleep(job.gapMs)
          if (state.sessionToken !== token) {
            return { played: false, aborted: true, queued: state.queue.length }
          }
        }

        const item = job.clips[i]
        const src = ctx.createBufferSource()
        src.buffer = item.audioBuffer
        if (src.playbackRate) {
          src.playbackRate.value = item.perturb.playbackRate
        }
        const clipGain = ctx.createGain()
        clipGain.gain.value = item.perturb.gain
        src.connect(clipGain)
        clipGain.connect(master)

        const expectedClipMs = Math.max(100, item.effDurationMs || Math.round((item.durationSec / item.perturb.playbackRate) * 1000))
        state.activeSources.add(src)
        state.lastProgressAt = Date.now()
        state.clipExpectedEndAt = Date.now() + expectedClipMs

        let timedOut = false
        await new Promise((resolve) => {
          let settled = false
          const waiter = {
            timer: null,
            settle: () => {
              if (settled) return
              settled = true
              state.activeSources.delete(src)
              state.pendingWaiters.delete(waiter)
              if (waiter.timer) clearTimeout(waiter.timer)
              resolve()
            },
          }
          state.pendingWaiters.add(waiter)
          const maxGuardMs = Math.max(15000, expectedClipMs + 15000)
          waiter.timer = setTimeout(() => {
            timedOut = true
            state.lastError = '单段音频播放超时'
            waiter.settle()
          }, maxGuardMs)
          src.onended = () => waiter.settle()
          try {
            if (item.offsetSec > 0 || item.durationSec < item.audioBuffer.duration - 0.02) {
              src.start(0, item.offsetSec, item.durationSec)
            } else {
              src.start(0)
            }
          } catch (err) {
            state.lastError = String(err?.message || err)
            waiter.settle()
          }
        })

        if (state.sessionToken !== token) {
          return { played: false, aborted: true, queued: state.queue.length }
        }
        if (timedOut) {
          return { played: false, timedOut: true, queued: state.queue.length }
        }

        played += 1
        state.segments += 1
        state.lastProgressAt = Date.now()
      }

      if (state.tailPadMs > 0 && state.sessionToken === token) {
        await micSleep(state.tailPadMs)
      }

      if (state.sessionToken !== token) {
        return { played: false, aborted: true, queued: state.queue.length }
      }
      // Verify the EXACT boundStream used by this playback remained live throughout (even if a newer stream was later attached)
      if (requireAttached && (!boundStream || !isStreamLive(boundStream))) {
        state.lastError = '虚拟麦克风音轨在播音期间已结束'
        return { played: false, trackEnded: true, queued: state.queue.length, error: state.lastError }
      }

      state.plays += 1
      state.lastProgressAt = Date.now()
      state.clipExpectedEndAt = 0
      state.turnExpectedEndAt = 0
      return { played: true, segments: played, queued: state.queue.length }
    } finally {
      if (state.sessionToken === token) {
        state.playing = false
      }
    }
  }

  function reset({ disarm = true } = {}) {
    state.sessionToken += 1
    stopActiveSources()
    stopNoiseNode()
    stopActiveStreams()
    state.queue = []
    state.playing = false
    state.activeMaster = null
    state.clipExpectedEndAt = 0
    state.turnExpectedEndAt = 0
    if (disarm) state.armed = false
  }

  function status() {
    return {
      armed: state.armed,
      hasAttachedStream: hasLiveAttachedStream(),
      queued: state.queue.length,
      playing: state.playing,
      plays: state.plays,
      segments: state.segments,
      gumCalls: state.gumCalls,
      ctxState: state.ctx ? state.ctx.state || 'running' : null,
      audioTimeSec: state.ctx && Number.isFinite(state.ctx.currentTime) ? state.ctx.currentTime : 0,
      clipExpectedEndAt: state.clipExpectedEndAt,
      turnExpectedEndAt: state.turnExpectedEndAt,
      lastError: state.lastError,
      lastProgressAt: state.lastProgressAt,
    }
  }

  function shouldInterceptConstraints(constraints) {
    // Strictly require armed=true; never intercept in passive mode
    if (!state.armed) return false
    if (!constraints) return true
    if (constraints.video) return false
    return constraints.audio !== false
  }

  function acquireVirtualStream() {
    const token = state.sessionToken
    state.gumCalls += 1
    const nextTurn = state.queue[0]
    const firstPerturb = nextTurn?.clips?.[0]?.perturb || computePerturbationParams(false, randFn)
    const channel = createChannel(firstPerturb.noiseAmp, firstPerturb.shelfGainDb)
    state.attachedStream = channel.dest.stream
    if (state.queue.length > 0 && !state.playing) {
      setTimeout(() => {
        if (state.sessionToken !== token || !state.armed || state.playing || !state.queue.length) return
        playNext({ waitReady: true, requireAttached: true }).catch((err) => {
          state.lastError = String(err?.message || err)
        })
      }, 40)
    }
    return channel.dest.stream
  }

  function patchNavigator() {
    const nav = hostWin.navigator
    if (!nav) return

    if (nav.mediaDevices) {
      if (typeof nav.mediaDevices.getUserMedia === 'function') {
        const origGum = nav.mediaDevices.getUserMedia.bind(nav.mediaDevices)
        nav.mediaDevices.getUserMedia = async function patchedGetUserMedia(constraints) {
          if (!shouldInterceptConstraints(constraints)) {
            return origGum(constraints)
          }
          return acquireVirtualStream()
        }
      }
      if (typeof nav.mediaDevices.enumerateDevices === 'function') {
        const origEnum = nav.mediaDevices.enumerateDevices.bind(nav.mediaDevices)
        nav.mediaDevices.enumerateDevices = async function patchedEnumerateDevices() {
          // Preserve exact native promise / error behavior when passive (unarmed)
          if (!state.armed) return origEnum()
          const list = await origEnum().catch(() => [])
          const hasAudioIn = Array.isArray(list) && list.some((d) => d?.kind === 'audioinput')
          if (hasAudioIn) return list
          return [
            ...(Array.isArray(list) ? list : []),
            {
              deviceId: 'fif-virtual-mic',
              groupId: 'fif-virtual-group',
              kind: 'audioinput',
              label: 'FiF Virtual Microphone',
              toJSON() {
                return {
                  deviceId: this.deviceId,
                  groupId: this.groupId,
                  kind: this.kind,
                  label: this.label,
                }
              },
            },
          ]
        }
      }
    }

    for (const legacyKey of ['getUserMedia', 'webkitGetUserMedia']) {
      if (typeof nav[legacyKey] === 'function') {
        const origLegacy = nav[legacyKey].bind(nav)
        nav[legacyKey] = function patchedLegacyGum(constraints, onSuccess, onError) {
          if (!shouldInterceptConstraints(constraints)) {
            return origLegacy(constraints, onSuccess, onError)
          }
          try {
            const stream = acquireVirtualStream()
            onSuccess?.(stream)
          } catch (err) {
            onError?.(err)
          }
          return undefined
        }
      }
    }
  }

  return {
    prepareTurns,
    playNext,
    reset,
    status,
    patchNavigator,
    acquireVirtualStream,
  }
}

export function installVirtualMic(hostWin, options = {}) {
  if (!hostWin) return null
  if (hostWin.__fifOralVirtualMic) return hostWin.__fifOralVirtualMic
  const ctrl = createVirtualMicController(hostWin, options)
  try {
    ctrl.patchNavigator()
  } catch {
    /* ignore restricted navigator environments */
  }
  hostWin.__fifOralVirtualMic = ctrl
  return ctrl
}
