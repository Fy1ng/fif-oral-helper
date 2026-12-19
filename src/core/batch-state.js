export const DEFAULT_SETTINGS = {
  minClickDelayMs: 350,
  maxClickDelayMs: 800,
  preSubmitDelaySec: 3,
  betweenLevelsDelaySec: 2,
  targetScore: 60,
  autoSwitchChallenge: true,
  autoSubmit: true,
  guardIncomplete: true,
}

export const BATCH_RUN_MAX_IDLE_MS = 30 * 60 * 1000

function clampInt(val, fallback, min, max) {
  const n = Number(val)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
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
    autoSwitchChallenge: s.autoSwitchChallenge !== false,
    autoSubmit: s.autoSubmit !== false,
    guardIncomplete: s.guardIncomplete !== false,
  }
}

export function buildBatchItems(scannedLevels, targetScore = DEFAULT_SETTINGS.targetScore) {
  const threshold = clampInt(targetScore, DEFAULT_SETTINGS.targetScore, 1, 101)
  return (Array.isArray(scannedLevels) ? scannedLevels : []).map((lvl) => {
    const base = {
      taskId: String(lvl.taskId ?? 0),
      taskName: String(lvl.taskName || ''),
      unitId: String(lvl.unitId || ''),
      unitName: String(lvl.unitName || ''),
      levelId: String(lvl.levelId || ''),
      levelName: String(lvl.levelName || ''),
      kind: String(lvl.kind || 'other'),
      initialScore: typeof lvl.score === 'number' ? lvl.score : null,
      finalScore: null,
      rawScore: null,
      questionCount: Number(lvl.questionCount || 0),
      status: 'pending',
      submitAttempted: false,
      reason: '',
    }

    if (base.kind !== 'listening') {
      return { ...base, status: 'skipped', reason: '非听力选择题(暂跳过)' }
    }
    if (lvl.hasAnswers === false) {
      return { ...base, status: 'skipped', reason: '接口未返回答案' }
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
  const queue = Array.isArray(items) ? items.map((item) => ({ ...item })) : []
  const firstIdx = findNextPendingIndex(queue, 0)
  return {
    version: 1,
    runId: runId || `run_${now}_${Math.random().toString(36).slice(2, 8)}`,
    tabId: String(tabId || ''),
    userId: String(userId || ''),
    status: firstIdx >= 0 ? 'running' : 'done',
    createdAt: now,
    updatedAt: now,
    currentIndex: firstIdx,
    items: queue,
    settings: normalized,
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
    idx === run.currentIndex ? { ...item, status: 'running', reason: '' } : item,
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
    return {
      ...item,
      status,
      finalScore: typeof outcome?.score === 'number' ? outcome.score : item.finalScore,
      rawScore: outcome?.rawScore || item.rawScore,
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
