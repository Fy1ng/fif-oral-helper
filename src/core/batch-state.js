export const DEFAULT_SETTINGS = {
  minClickDelayMs: 350,
  maxClickDelayMs: 800,
  preSubmitDelaySec: 3,
  betweenLevelsDelaySec: 2,
  targetScore: 95,
  maxSpeakingRetries: 2,
  includeSelfStudy: false,
  autoSwitchChallenge: true,
  autoSubmit: true,
  guardIncomplete: true,
  audioSource: 'official',
  audioPerturb: true,
  ttsProtocol: 'cf-edge',
  ttsEndpoint: '',
  ttsApiKey: '',
  ttsVoice: 'en-US-AriaNeural',
  ttsVoiceZh: 'zh-CN-XiaoxiaoNeural',
  ttsRate: '+0%',
  ttsModel: 'tts-1',
}

export const BATCH_RUN_MAX_IDLE_MS = 45 * 60 * 1000

function clampInt(val, fallback, min, max) {
  const n = Number(val)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

function cleanStr(val, fallback = '') {
  const s = String(val ?? '').trim()
  return s || fallback
}

export function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const minClickDelayMs = clampInt(s.minClickDelayMs, DEFAULT_SETTINGS.minClickDelayMs, 50, 10000)
  const maxClickDelayMs = Math.max(
    minClickDelayMs,
    clampInt(s.maxClickDelayMs, DEFAULT_SETTINGS.maxClickDelayMs, 50, 15000),
  )
  return {
    minClickDelayMs,
    maxClickDelayMs,
    preSubmitDelaySec: clampInt(s.preSubmitDelaySec, DEFAULT_SETTINGS.preSubmitDelaySec, 0, 300),
    betweenLevelsDelaySec: clampInt(s.betweenLevelsDelaySec, DEFAULT_SETTINGS.betweenLevelsDelaySec, 0, 120),
    targetScore: clampInt(s.targetScore, DEFAULT_SETTINGS.targetScore, 1, 101),
    maxSpeakingRetries: clampInt(s.maxSpeakingRetries, DEFAULT_SETTINGS.maxSpeakingRetries, 0, 5),
    includeSelfStudy: Boolean(s.includeSelfStudy),
    autoSwitchChallenge: s.autoSwitchChallenge !== false,
    autoSubmit: s.autoSubmit !== false,
    guardIncomplete: s.guardIncomplete !== false,
    audioSource: s.audioSource === 'tts' ? 'tts' : 'official',
    audioPerturb: s.audioPerturb !== false,
    ttsProtocol: s.ttsProtocol === 'openai' ? 'openai' : 'cf-edge',
    ttsEndpoint: cleanStr(s.ttsEndpoint, ''),
    ttsApiKey: cleanStr(s.ttsApiKey, ''),
    ttsVoice: cleanStr(s.ttsVoice, DEFAULT_SETTINGS.ttsVoice),
    ttsVoiceZh: cleanStr(s.ttsVoiceZh, DEFAULT_SETTINGS.ttsVoiceZh),
    ttsRate: cleanStr(s.ttsRate, DEFAULT_SETTINGS.ttsRate),
    ttsModel: cleanStr(s.ttsModel, DEFAULT_SETTINGS.ttsModel),
  }
}

export function buildBatchItems(scannedLevels, targetScore = DEFAULT_SETTINGS.targetScore) {
  const threshold = clampInt(targetScore, DEFAULT_SETTINGS.targetScore, 1, 101)
  return (Array.isArray(scannedLevels) ? scannedLevels : []).map((lvl) => {
    const initialScore = typeof lvl.score === 'number' ? lvl.score : null
    const base = {
      sourceType: String(lvl.sourceType || (String(lvl.taskId) === '0' ? 'self' : 'ai')),
      taskId: String(lvl.taskId ?? 0),
      taskName: String(lvl.taskName || ''),
      unitId: String(lvl.unitId || ''),
      unitName: String(lvl.unitName || ''),
      levelId: String(lvl.levelId || ''),
      levelName: String(lvl.levelName || ''),
      kind: String(lvl.kind || 'other'),
      showtype: String(lvl.showtype || ''),
      initialScore,
      bestScore: initialScore,
      attemptBestScore: null,
      finalScore: null,
      rawScore: null,
      questionCount: Number(lvl.questionCount || 0),
      turnCount: Number(lvl.turnCount || 0),
      clipCount: Number(lvl.clipCount || 0),
      allHaveOfficialAudio: Boolean(lvl.allHaveOfficialAudio),
      attempts: 0,
      status: 'pending',
      submitAttempted: false,
      needsReload: false,
      reason: '',
    }

    if (base.kind === 'listening') {
      if (lvl.hasAnswers === false) {
        return { ...base, status: 'skipped', reason: '接口未返回挑战答案' }
      }
    } else if (base.kind === 'speaking') {
      if (lvl.hasSpeakingPlan === false) {
        return {
          ...base,
          status: 'skipped',
          reason: String(lvl.unsupportedReason || '暂不支持该口语题型'),
        }
      }
    } else {
      return { ...base, status: 'skipped', reason: '暂不支持该题型' }
    }

    if (base.initialScore !== null && base.initialScore >= threshold) {
      return { ...base, status: 'skipped', reason: `已达标(${base.initialScore}分)` }
    }
    return base
  })
}

export function findNextPendingIndex(items, fromIndex = 0) {
  const list = Array.isArray(items) ? items : []
  for (let i = Math.max(0, fromIndex); i < list.length; i += 1) {
    if (list[i]?.status === 'pending' || list[i]?.status === 'running') return i
  }
  return -1
}

export function createBatchRun({ tabId, userId, items, settings, now = Date.now(), runId = '' }) {
  const normalized = normalizeSettings(settings)
  // Do not duplicate secret ttsApiKey into batch persistence
  const batchSettings = { ...normalized, ttsApiKey: '' }
  const queue = Array.isArray(items) ? items.map((item) => ({ ...item })) : []
  const firstIdx = findNextPendingIndex(queue, 0)
  return {
    version: 2,
    runId: runId || `run_${now}_${Math.random().toString(36).slice(2, 8)}`,
    tabId: String(tabId || ''),
    userId: String(userId || ''),
    status: firstIdx >= 0 ? 'running' : 'done',
    createdAt: now,
    updatedAt: now,
    currentIndex: firstIdx,
    items: queue,
    settings: batchSettings,
  }
}

export function isBatchRunActiveForTab(run, tabId, now = Date.now(), maxIdleMs = BATCH_RUN_MAX_IDLE_MS) {
  if (!run || typeof run !== 'object') return false
  if (run.status !== 'running') return false
  if (!tabId || run.tabId !== String(tabId)) return false
  if (run.currentIndex < 0 || run.currentIndex >= (run.items || []).length) return false
  const updatedAt = Number(run.updatedAt || 0)
  if (!Number.isFinite(updatedAt) || now - updatedAt > maxIdleMs) return false
  return true
}

export function markCurrentItemRunning(run, now = Date.now()) {
  if (!run || run.currentIndex < 0 || run.currentIndex >= run.items.length) return run
  const items = run.items.map((item, idx) =>
    idx === run.currentIndex ? { ...item, status: 'running', needsReload: false, reason: '' } : item,
  )
  return { ...run, items, updatedAt: now }
}

export function markCurrentItemSubmitAttempted(run, now = Date.now()) {
  if (!run || run.currentIndex < 0 || run.currentIndex >= run.items.length) return run
  const items = run.items.map((item, idx) =>
    idx === run.currentIndex ? { ...item, submitAttempted: true } : item,
  )
  return { ...run, items, updatedAt: now }
}

export function completeCurrentBatchItem(run, outcome, now = Date.now()) {
  if (!run || run.currentIndex < 0 || run.currentIndex >= run.items.length) return run
  const status = outcome?.skipped ? 'skipped' : outcome?.ok ? 'done' : 'failed'
  const items = run.items.map((item, idx) => {
    if (idx !== run.currentIndex) return item
    const score = typeof outcome?.score === 'number' ? outcome.score : item.finalScore
    const bestScore =
      typeof score === 'number' && typeof item.bestScore === 'number'
        ? Math.max(score, item.bestScore)
        : typeof score === 'number'
          ? score
          : item.bestScore
    return {
      ...item,
      status,
      finalScore: score,
      bestScore,
      rawScore: outcome?.rawScore || item.rawScore,
      needsReload: false,
      reason: String(outcome?.reason || ''),
    }
  })
  const nextIndex = findNextPendingIndex(items, run.currentIndex + 1)
  return {
    ...run,
    items,
    currentIndex: nextIndex,
    status: nextIndex >= 0 ? 'running' : 'done',
    updatedAt: now,
  }
}

export function recordSpeakingAttempt(run, outcome, now = Date.now()) {
  if (!run || run.currentIndex < 0 || run.currentIndex >= run.items.length) return run
  const cur = run.items[run.currentIndex]
  if (!cur || cur.kind !== 'speaking') {
    return completeCurrentBatchItem(run, outcome, now)
  }

  const settings = normalizeSettings(run.settings)
  const effectiveTarget = Math.min(100, settings.targetScore)
  const maxAttempts = 1 + settings.maxSpeakingRetries
  const attempts = (Number(cur.attempts) || 0) + 1
  const score = typeof outcome?.score === 'number' ? outcome.score : null
  const attemptPassed = Boolean(outcome?.ok !== false && score !== null && score >= 60)

  const prevAttemptBest = typeof cur.attemptBestScore === 'number' ? cur.attemptBestScore : null
  const attemptBestScore =
    attemptPassed && prevAttemptBest !== null
      ? Math.max(score, prevAttemptBest)
      : attemptPassed
        ? score
        : prevAttemptBest

  const prevBest = typeof cur.bestScore === 'number' ? cur.bestScore : null
  const bestScore =
    score !== null && prevBest !== null
      ? Math.max(score, prevBest)
      : score !== null
        ? score
        : prevBest

  // Never retry or clear submitAttempted when submission status is unconfirmed (timeout / unknown result)
  if (outcome?.unconfirmed || (outcome?.submitted && score === null)) {
    const items = run.items.map((item, idx) =>
      idx === run.currentIndex
        ? {
            ...item,
            attempts,
            bestScore,
            attemptBestScore,
            finalScore: attemptBestScore,
            status: 'failed',
            submitAttempted: true,
            needsReload: false,
            reason: outcome?.reason || '已提交但未确认评分，为防重复作答已停止重试',
          }
        : item,
    )
    const nextIndex = findNextPendingIndex(items, run.currentIndex + 1)
    return {
      ...run,
      items,
      currentIndex: nextIndex,
      status: nextIndex >= 0 ? 'running' : 'done',
      updatedAt: now,
    }
  }

  // Confirmed passing attempt that reached target score -> complete and advance
  if (attemptPassed && score >= effectiveTarget) {
    const items = run.items.map((item, idx) =>
      idx === run.currentIndex
        ? {
            ...item,
            attempts,
            bestScore,
            attemptBestScore,
            finalScore: attemptBestScore,
            status: 'done',
            submitAttempted: false,
            needsReload: false,
            reason: `${score} 分 (第 ${attempts} 次达标)`,
          }
        : item,
    )
    const nextIndex = findNextPendingIndex(items, run.currentIndex + 1)
    return {
      ...run,
      items,
      currentIndex: nextIndex,
      status: nextIndex >= 0 ? 'running' : 'done',
      updatedAt: now,
    }
  }

  // Allow retry ONLY when non-fatal AND either:
  // (a) we received a confirmed score below target (or explicit fail verdict), OR
  // (b) failed cleanly before submitting (submitted === false)
  const canRetry = !outcome?.fatal && attempts < maxAttempts && (score !== null || outcome?.submitted === false)
  if (canRetry) {
    const retryReason =
      score !== null
        ? `第 ${attempts} 次 ${score} 分 (${outcome?.ok === false ? '未通过' : `<${effectiveTarget}`})，冲刺重刷`
        : `${outcome?.reason || '作答准备未就绪'}，第 ${attempts}/${maxAttempts} 次重试`
    const items = run.items.map((item, idx) =>
      idx === run.currentIndex
        ? {
            ...item,
            attempts,
            bestScore,
            attemptBestScore,
            finalScore: attemptBestScore,
            status: 'pending',
            submitAttempted: false,
            needsReload: true,
            reason: retryReason,
          }
        : item,
    )
    return {
      ...run,
      items,
      currentIndex: run.currentIndex,
      status: 'running',
      updatedAt: now,
    }
  }

  // Retries exhausted or fatal error: only count as done if THIS batch run actually achieved a confirmed passing score (>=60)
  const achievedPassingThisRun = !outcome?.fatal && attemptBestScore !== null && attemptBestScore >= 60
  const finalStatus = outcome?.skipped ? 'skipped' : achievedPassingThisRun ? 'done' : 'failed'
  const finalReason = achievedPassingThisRun
    ? `本次最高 ${attemptBestScore} 分 (共 ${attempts} 次，未达 ${effectiveTarget})`
    : outcome?.reason || (score !== null ? `本次得分 ${score} 分 (未通过)` : '口语作答失败')

  const items = run.items.map((item, idx) =>
    idx === run.currentIndex
      ? {
          ...item,
          attempts,
          bestScore,
          attemptBestScore,
          finalScore: achievedPassingThisRun ? attemptBestScore : score,
          status: finalStatus,
          submitAttempted: Boolean(outcome?.submitted && score === null),
          needsReload: false,
          reason: finalReason,
        }
      : item,
  )
  const nextIndex = findNextPendingIndex(items, run.currentIndex + 1)
  return {
    ...run,
    items,
    currentIndex: nextIndex,
    status: nextIndex >= 0 ? 'running' : 'done',
    updatedAt: now,
  }
}

export function stopBatchRun(run, now = Date.now()) {
  if (!run) return null
  const items = (run.items || []).map((item) =>
    item.status === 'running' ? { ...item, status: 'pending', reason: '已手动停止' } : item,
  )
  return { ...run, items, status: 'stopped', updatedAt: now }
}

export function summarizeBatchRun(run) {
  const items = Array.isArray(run?.items) ? run.items : []
  const counts = { total: items.length, pending: 0, running: 0, done: 0, failed: 0, skipped: 0 }
  const scores = []
  for (const item of items) {
    if (item.status in counts) counts[item.status] += 1
    if (item.status === 'done' && typeof item.finalScore === 'number') {
      scores.push(item.finalScore)
    }
  }
  const avgScore = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null
  return { ...counts, avgScore }
}
