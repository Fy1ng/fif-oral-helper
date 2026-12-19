// ==UserScript==
// @name         FiF 口语网页版听力自动答题助手
// @namespace    https://github.com/local/fif-listening-helper
// @version      1.0.0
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

;(function () {
  'use strict'

  // --- src/core/fif-parser.js ---
  const FIF_H5_BASE = 'https://static.fifedu.com/static/fiforal/kyxl-web-static/student-h5/index.html'
  const FIF_LOGIN_URL = 'https://www.fifedu.com/iplat/fifLogin/index.html'

  const FIF_API = {
    userInfo: 'https://www.fifedu.com/iplatform-zjzx/common/connect',
    taskList: 'https://moral.fifedu.com/kyxl-app/stu/task/teaTaskList',
    taskDetail: 'https://moral.fifedu.com/kyxl-app/task/stu/teaTaskDetail',
    unitInfo: (unitId, taskId = 0) =>
      `https://moral.fifedu.com/kyxl-app/stu/column/stuUnitInfo?unitId=${encodeURIComponent(unitId)}&taskId=${encodeURIComponent(taskId)}`,
    levelInfo: 'https://moral.fifedu.com/kyxl-app/column/getLevelInfo',
  }

  const FIF_ORIGIN_RE = /^https?:\/\/([a-z0-9-]+\.)*fifedu\.com(:\d+)?$/i
  const LISTENING_NAME_RE = /听力|听音|listen/i
  const SPEAKING_NAME_RE = /朗读|跟读|read|review|interpret|presentation|口语|复述|扮演|对话|问答|陈述/i

  function isFifOrigin(origin, allowLocalhost = false) {
    if (typeof origin !== 'string' || !origin) return false
    if (FIF_ORIGIN_RE.test(origin)) return true
    if (allowLocalhost && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) return true
    return false
  }

  function stripBearer(raw) {
    return String(raw || '')
      .trim()
      .replace(/^bearer\s+/i, '')
      .trim()
  }

  function decodeJwtPayload(token) {
    try {
      const raw = stripBearer(token)
      const parts = raw.split('.')
      if (parts.length < 2 || !parts[1]) return null
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
      const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
      let jsonText = ''
      if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
        jsonText = Buffer.from(padded, 'base64').toString('utf8')
      } else if (typeof atob === 'function') {
        const bin = atob(padded)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
        jsonText = new TextDecoder('utf-8').decode(bytes)
      } else {
        return null
      }
      const parsed = JSON.parse(jsonText)
      return parsed && typeof parsed === 'object' ? parsed : null
    } catch {
      return null
    }
  }

  function extractUserFromToken(token, nowMs = Date.now()) {
    const payload = decodeJwtPayload(token)
    if (!payload) return null
    const hasExp = payload.exp !== undefined && payload.exp !== null && payload.exp !== ''
    const expNum = hasExp ? Number(payload.exp) : NaN
    const expMs = Number.isFinite(expNum) ? expNum * 1000 : 0
    return {
      userId: String(payload.user_id || payload.userId || payload.uid || '').trim(),
      loginName: String(payload.login_name || payload.loginName || payload.userName || '').trim(),
      expMs,
      isExpired: hasExp ? (!Number.isFinite(expNum) || expMs <= nowMs) : false,
    }
  }

  function pickAlias(map, keys) {
    for (const k of keys) {
      if (map[k] !== undefined && map[k] !== '') return String(map[k]).trim()
    }
    return ''
  }

  function parseUrlQueryParams(href) {
    const hashMap = {}
    const searchMap = {}
    const str = String(href || '')
    let hashQuery = ''
    let searchQuery = ''
    try {
      const u = new URL(str)
      const hashQ = u.hash.indexOf('?')
      if (hashQ >= 0) hashQuery = u.hash.slice(hashQ + 1)
      if (u.search && u.search.length > 1) searchQuery = u.search.slice(1)
    } catch {
      const hashIdx = str.indexOf('#')
      const hashPart = hashIdx >= 0 ? str.slice(hashIdx) : ''
      const hashQ = hashPart.indexOf('?')
      if (hashQ >= 0) hashQuery = hashPart.slice(hashQ + 1)
      const searchBase = hashIdx >= 0 ? str.slice(0, hashIdx) : str
      const qIdx = searchBase.indexOf('?')
      if (qIdx >= 0) searchQuery = searchBase.slice(qIdx + 1)
    }
    if (hashQuery) {
      for (const [k, v] of new URLSearchParams(hashQuery).entries()) {
        if (v !== '' && !(k in hashMap)) hashMap[k] = v
      }
    }
    if (searchQuery) {
      for (const [k, v] of new URLSearchParams(searchQuery).entries()) {
        if (v !== '' && !(k in searchMap)) searchMap[k] = v
      }
    }
    const pick = (aliases) => pickAlias(hashMap, aliases) || pickAlias(searchMap, aliases)
    return {
      userId: pick(['userId', 'userid']),
      taskId: pick(['taskId', 'taskid']),
      unitId: pick(['unitId', 'unitid']),
      levelId: pick(['gId', 'gid', 'levelId', 'levelid']),
      raw: { ...searchMap, ...hashMap },
    }
  }

  function buildTestUrl({ userId, taskId = 0, unitId, levelId, h5Base = FIF_H5_BASE }) {
    const params = new URLSearchParams({
      userId: String(userId || ''),
      taskId: String(taskId ?? 0),
      unitId: String(unitId || ''),
      gId: String(levelId || ''),
    })
    return `${h5Base}#/pages/webView/testWebView/testWebView?${params.toString()}`
  }

  function normalizeAnswerKeys(rawAnswer) {
    const out = []
    const pushKey = (val) => {
      const s = String(val ?? '').trim().toUpperCase()
      if (!s) return
      if (/^[A-H]{2,}$/.test(s)) {
        for (const ch of s) {
          if (!out.includes(ch)) out.push(ch)
        }
        return
      }
      const tokens = s.split(/[,，;|#\s]+/).filter(Boolean)
      for (const tok of tokens) {
        if (/^[A-H]{2,}$/.test(tok)) {
          for (const ch of tok) {
            if (!out.includes(ch)) out.push(ch)
          }
        } else if (!out.includes(tok)) {
          out.push(tok)
        }
      }
    }

    if (Array.isArray(rawAnswer)) {
      for (const item of rawAnswer) pushKey(item)
    } else if (rawAnswer !== undefined && rawAnswer !== null) {
      pushKey(rawAnswer)
    }
    return out
  }

  function getChoiceList(q) {
    if (!q || typeof q !== 'object') return []
    const answers = Array.isArray(q.answer) ? q.answer : []
    for (const a of answers) {
      if (Array.isArray(a?.choise_list) && a.choise_list.length) return a.choise_list
      if (Array.isArray(a?.choice_list) && a.choice_list.length) return a.choice_list
    }
    if (Array.isArray(q.choise_list) && q.choise_list.length) return q.choise_list
    if (Array.isArray(q.choice_list) && q.choice_list.length) return q.choice_list
    return []
  }

  function getRawRightAnswer(q) {
    if (!q || typeof q !== 'object') return null
    if (q.right_answer !== undefined && q.right_answer !== null) return q.right_answer
    if (q.rightAnswer !== undefined && q.rightAnswer !== null) return q.rightAnswer
    if (q.correctAnswer !== undefined && q.correctAnswer !== null) return q.correctAnswer
    if (q.rightKeys !== undefined && q.rightKeys !== null) return q.rightKeys
    return null
  }

  function flattenQuestions(qcontent) {
    const items = Array.isArray(qcontent?.item) ? qcontent.item : []
    const rows = []
    items.forEach((item, groupIndex) => {
      const groupTitle = String(item?.title || item?.name || '').trim()
      const qs = Array.isArray(item?.questions) ? item.questions : []
      for (const q of qs) {
        rows.push({ groupIndex, groupTitle, question: q })
      }
    })
    return rows
  }

  function hasChoiceOrAnswer(qcontent) {
    const rows = flattenQuestions(qcontent)
    return rows.some(({ question }) => {
      const keys = normalizeAnswerKeys(getRawRightAnswer(question))
      const choices = getChoiceList(question)
      return keys.length > 0 || choices.length > 0
    })
  }

  function pickChallengeMode(body) {
    const content = body?.data?.content || body?.content || null
    const moshi = Array.isArray(content?.moshi) ? content.moshi : []
    if (!moshi.length) {
      if (body?.qcontent || body?.item) {
        return {
          modeName: '挑战',
          isChallengeMode: true,
          showtype: String(body?.showtype || ''),
          qcontent: body?.qcontent || body,
        }
      }
      return null
    }
    const exactChallenge = moshi.find((m) => String(m?.name || '').trim() === '挑战')
    const fuzzyChallenge = moshi.find((m) => /挑战/.test(String(m?.name || '')))
    const challengeEntry = exactChallenge || fuzzyChallenge
    // Never silently substitute practice-mode answers when a challenge mode exists
    if (challengeEntry) {
      return {
        modeName: String(challengeEntry.name || '挑战'),
        isChallengeMode: true,
        showtype: String(challengeEntry.showtype || ''),
        qcontent: challengeEntry?.question?.qcontent || null,
      }
    }
    const anyWithChoice = moshi.find((m) => m?.question?.qcontent && hasChoiceOrAnswer(m.question.qcontent))
    const picked = anyWithChoice || moshi[0]
    const pickedName = String(picked?.name || '')
    return {
      modeName: pickedName,
      isChallengeMode: false,
      isPracticeOnly: /练习/.test(pickedName),
      showtype: String(picked?.showtype || ''),
      qcontent: picked?.question?.qcontent || null,
    }
  }

  function classifyLevel(levelName = '', qcontent = null) {
    const name = String(levelName || '').trim()
    const rows = flattenQuestions(qcontent)
    const hasAnswer = rows.some(({ question }) => normalizeAnswerKeys(getRawRightAnswer(question)).length > 0)
    const hasChoices = rows.some(({ question }) => getChoiceList(question).length > 0)
    if (hasAnswer || hasChoices) return 'listening'
    const hasRecording = rows.some(({ question }) => question?.recordingTime !== undefined && question?.recordingTime !== null)
    if (hasRecording) return 'speaking'
    if (SPEAKING_NAME_RE.test(name)) return 'speaking'
    if (LISTENING_NAME_RE.test(name)) return 'listening'
    return 'other'
  }

  function answersFromLevelInfo(body, fallbackLevelId = '') {
    const picked = pickChallengeMode(body)
    if (!picked?.qcontent) return null
    const rows = flattenQuestions(picked.qcontent)
    if (!rows.length) return null

    const answers = []
    const missingIndices = []
    rows.forEach(({ groupIndex, groupTitle, question }, idx) => {
      const index = idx + 1
      const choiceList = getChoiceList(question)
      const keys = normalizeAnswerKeys(getRawRightAnswer(question))
      const options = choiceList.map((c) => ({
        key: String(c?.choise_name ?? c?.choice_name ?? c?.key ?? '').trim().toUpperCase(),
        text: String(c?.title ?? c?.text ?? '').trim(),
      }))
      const texts = keys
        .map((key) => options.find((o) => o.key === key)?.text || '')
        .filter(Boolean)

      if (!keys.length) {
        missingIndices.push(index)
      }
      answers.push({
        index,
        groupIndex,
        groupTitle: groupTitle.slice(0, 120),
        questionTitle: String(question?.title || '').trim().slice(0, 200),
        keys,
        texts,
        options,
        multi: keys.length > 1,
        analysis: String(question?.analysis || '').trim().slice(0, 300),
      })
    })

    if (missingIndices.length === answers.length) return null

    const data = body?.data || {}
    const levelId = String(
      data.levelId || data.levelid || data.id || data.content?.levelId || fallbackLevelId || '',
    ).trim()

    return {
      levelId,
      modeName: picked.modeName,
      isChallengeMode: Boolean(picked.isChallengeMode),
      isPracticeOnly: Boolean(picked.isPracticeOnly),
      showtype: picked.showtype,
      answers,
      totalQuestions: answers.length,
      missingIndices,
      complete: missingIndices.length === 0,
    }
  }

  function parseReportText(rawText) {
    const text = String(rawText || '')
    const pairs = []
    const pairRe = /(\d{1,3}(?:\.\d+)?)\s*分\s*\/\s*(\d{1,3}(?:\.\d+)?)\s*分/g
    let m
    while ((m = pairRe.exec(text)) !== null) {
      pairs.push({ got: Number(m[1]), full: Number(m[2]) })
    }
    const gotSum = pairs.reduce((s, p) => s + p.got, 0)
    const fullSum = pairs.reduce((s, p) => s + p.full, 0)

    let score = null
    if (fullSum > 0) {
      score = Math.round((gotSum / fullSum) * 100)
    } else {
      const aiBefore = text.match(/(?:^|\s)(\d{1,3}(?:\.\d+)?)\s*(?:分)?\s*AI\s*评分/i)
      const aiAfter = text.match(/AI\s*评分\s*[:：]?\s*(\d{1,3}(?:\.\d+)?)/i)
      const totalMatch = text.match(/总分\s*[:：]?\s*(\d{1,3}(?:\.\d+)?)/i)
      const hit = aiBefore || aiAfter || totalMatch
      if (hit) {
        const n = Number(hit[1])
        if (Number.isFinite(n) && n >= 0 && n <= 100) score = Math.round(n)
      }
    }

    const mine = []
    const mineRe = /我的答案\s*[:：]?\s*([A-H](?:[,，\s]*[A-H])*)/gi
    while ((m = mineRe.exec(text)) !== null) {
      mine.push(m[1].replace(/[,，\s]+/g, '').toUpperCase())
    }

    const right = []
    const rightRe = /正确答案\s*[:：]?\s*([A-H](?:[,，\s]*[A-H])*)/gi
    while ((m = rightRe.exec(text)) !== null) {
      right.push(m[1].replace(/[,，\s]+/g, '').toUpperCase())
    }

    const hasPassText = /挑战成功/.test(text)
    const hasFailText = /挑战失败/.test(text)
    // Require actual score, pass/fail verdict, or paired answer summary — bare "题目解析" heading is insufficient
    const hasReport = Boolean(
      pairs.length > 0 ||
        score !== null ||
        hasPassText ||
        hasFailText ||
        (mine.length > 0 && right.length > 0),
    )

    return {
      hasReport,
      score,
      rawScore: fullSum > 0 ? `${gotSum}/${fullSum}` : null,
      gotSum,
      fullSum,
      pairs,
      mine,
      right,
      passed: hasPassText ? true : hasFailText ? false : score !== null ? score >= 60 : null,
    }
  }

  function normalizeTaskList(body) {
    const list = body?.data?.ttiList || body?.data?.list || []
    if (!Array.isArray(list)) return []
    return list
      .map((t) => ({
        taskId: String(t?.id ?? t?.taskId ?? '').trim(),
        taskName: String(t?.taskName || t?.name || t?.title || '未命名任务').trim(),
        teacherName: String(t?.teaName || t?.teacherName || '').trim(),
        complete: t?.complete ?? t?.finishRate ?? null,
        endTime: String(t?.endTime || t?.endDate || '').trim(),
      }))
      .filter((t) => Boolean(t.taskId))
  }

  function normalizeTaskUnits(body) {
    const list = body?.data?.ttdList || body?.data?.list || []
    if (!Array.isArray(list)) return []
    return list
      .map((u) => ({
        unitId: String(u?.unitid ?? u?.unitId ?? u?.id ?? '').trim(),
        unitName: String(u?.unitName || u?.name || u?.title || '未命名单元').trim(),
      }))
      .filter((u) => Boolean(u.unitId))
  }

  function normalizeUnitLevels(body) {
    const data = body?.data || body || {}
    const list = Array.isArray(data.levelList) ? data.levelList : []
    return list
      .map((l) => {
        const rawScore = l?.levelScore ?? l?.score
        const numScore = rawScore === '' || rawScore === null || rawScore === undefined ? null : Number(rawScore)
        return {
          levelId: String(l?.levelId ?? l?.levelid ?? l?.id ?? '').trim(),
          levelName: String(l?.levelName || l?.name || '未命名关卡').trim(),
          score: Number.isFinite(numScore) ? numScore : null,
          lock: l?.lockStatus ?? l?.lock ?? null,
        }
      })
      .filter((l) => Boolean(l.levelId))
  }


  // --- src/core/batch-state.js ---
  const DEFAULT_SETTINGS = {
    minClickDelayMs: 350,
    maxClickDelayMs: 800,
    preSubmitDelaySec: 3,
    betweenLevelsDelaySec: 2,
    targetScore: 60,
    autoSwitchChallenge: true,
    autoSubmit: true,
    guardIncomplete: true,
  }

  const BATCH_RUN_MAX_IDLE_MS = 30 * 60 * 1000

  function clampInt(val, fallback, min, max) {
    const n = Number(val)
    if (!Number.isFinite(n)) return fallback
    return Math.min(max, Math.max(min, Math.round(n)))
  }

  function normalizeSettings(raw) {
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

  function buildBatchItems(scannedLevels, targetScore = DEFAULT_SETTINGS.targetScore) {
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

  function findNextPendingIndex(items, fromIndex = 0) {
    const list = Array.isArray(items) ? items : []
    for (let i = Math.max(0, fromIndex); i < list.length; i += 1) {
      if (list[i]?.status === 'pending' || list[i]?.status === 'running') return i
    }
    return -1
  }

  function createBatchRun({ tabId, userId, items, settings, now = Date.now(), runId = '' }) {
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

  function isBatchRunActiveForTab(run, tabId, now = Date.now(), maxIdleMs = BATCH_RUN_MAX_IDLE_MS) {
    if (!run || typeof run !== 'object') return false
    if (run.status !== 'running') return false
    if (!tabId || run.tabId !== String(tabId)) return false
    if (run.currentIndex < 0 || run.currentIndex >= (run.items || []).length) return false
    const updatedAt = Number(run.updatedAt || 0)
    if (!Number.isFinite(updatedAt) || now - updatedAt > maxIdleMs) return false
    return true
  }

  function markCurrentItemRunning(run, now = Date.now()) {
    if (!run || run.currentIndex < 0 || run.currentIndex >= run.items.length) return run
    const items = run.items.map((item, idx) =>
      idx === run.currentIndex ? { ...item, status: 'running', reason: '' } : item,
    )
    return { ...run, items, updatedAt: now }
  }

  function markCurrentItemSubmitAttempted(run, now = Date.now()) {
    if (!run || run.currentIndex < 0 || run.currentIndex >= run.items.length) return run
    const items = run.items.map((item, idx) =>
      idx === run.currentIndex ? { ...item, submitAttempted: true } : item,
    )
    return { ...run, items, updatedAt: now }
  }

  function completeCurrentBatchItem(run, outcome, now = Date.now()) {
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

  function stopBatchRun(run, now = Date.now()) {
    if (!run) return null
    const items = (run.items || []).map((item) =>
      item.status === 'running' ? { ...item, status: 'pending', reason: '已手动停止' } : item,
    )
    return { ...run, items, status: 'stopped', updatedAt: now }
  }

  function summarizeBatchRun(run) {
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


  // --- src/core/dom-solver.js ---
  const DOM_SELECTORS = {
    containers: ['.ti_container', '[class*="ti_container"]', '.question-item'],
    options: ['.van-radio', '.van-checkbox', '[role="radio"]', '[role="checkbox"]'],
    challengeTabs: ['.el-tabs__item', '[role="tab"]'],
    challengeTextLabels: ['挑战', '去挑战'],
    submitSelector: '#topWrap .top_control a',
    submitLabels: ['完成', '提交', '交卷'],
    confirmSelectors: [
      '.van-dialog__confirm',
      '.el-message-box__btns .el-button--primary',
      '.uni-modal__btn_primary',
    ],
    confirmLabels: ['确定', '确认', '确认提交', '提交', '交卷'],
  }

  function defaultSleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
  }

  function normalizeText(raw) {
    return String(raw || '')
      .replace(/\s+/g, ' ')
      .trim()
  }

  function isElementVisible(el) {
    if (!el) return false
    if (el.hidden) return false
    if (typeof el.getAttribute === 'function' && el.getAttribute('aria-hidden') === 'true') return false
    const style = el.style
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false
    if (typeof getComputedStyle === 'function' && el.ownerDocument?.defaultView) {
      try {
        const cs = el.ownerDocument.defaultView.getComputedStyle(el)
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity || '1') === 0) return false
      } catch {
        /* ignore detached element */
      }
    }
    if (typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect()
      if (rect && rect.width === 0 && rect.height === 0 && !el._mockVisible) return false
    }
    return true
  }

  function detectFrameRole(href, doc, isTop = false) {
    const url = String(href || '')
    if (/listen\/report\.html/i.test(url)) return 'report'
    if (/listen\/index\.html/i.test(url) || (/\/listen\//i.test(url) && !/report/i.test(url))) return 'listen'
    if (/assessment\//i.test(url)) return 'assessment'
    if (isTop && /student-h5/i.test(url)) return 'top'

    if (doc) {
      if (findQuestionContainers(doc).length > 0) return 'listen'
      const bodyText = normalizeText(doc.body?.innerText || doc.body?.textContent || '')
      if (/题目解析/.test(bodyText) && (/我的答案/.test(bodyText) || /正确答案/.test(bodyText))) {
        return 'report'
      }
      const tabs = [...(doc.querySelectorAll?.('.el-tabs__item, [role="tab"]') || [])]
      if (tabs.some((t) => normalizeText(t.textContent) === '挑战')) return 'assessment'
    }
    return isTop ? 'top' : 'other'
  }

  function findQuestionContainers(doc) {
    if (!doc?.querySelectorAll) return []
    for (const sel of DOM_SELECTORS.containers) {
      const nodes = [...doc.querySelectorAll(sel)]
      if (nodes.length > 0) return nodes
    }
    return []
  }

  function findOptionElements(containerEl) {
    if (!containerEl?.querySelectorAll) return []
    const primary = [...containerEl.querySelectorAll('.van-radio, .van-checkbox')]
    if (primary.length > 0) return primary
    return [...containerEl.querySelectorAll('[role="radio"], [role="checkbox"]')]
  }

  function extractOptionKey(optionEl) {
    if (!optionEl) return ''
    const em = optionEl.querySelector?.('em')
    if (em) {
      const k = normalizeText(em.textContent).toUpperCase()
      if (/^[A-H]$/.test(k)) return k
    }
    const text = normalizeText(optionEl.innerText || optionEl.textContent || '')
    const m = text.match(/^([A-H])(?:\s*[\.、:：\)]|\s+|$)/i)
    return m ? m[1].toUpperCase() : ''
  }

  function isOptionSelected(optionEl) {
    if (!optionEl) return false
    const cls = optionEl.classList
    if (cls && (cls.contains('checked') || cls.contains('is-checked'))) return true
    if (typeof optionEl.getAttribute === 'function' && optionEl.getAttribute('aria-checked') === 'true') return true
    if (
      optionEl.querySelector?.(
        '.van-radio__icon--checked, .van-checkbox__icon--checked, .checked, input:checked',
      )
    ) {
      return true
    }
    return false
  }

  function matchOptionInContainer(containerEl, targetKey, expectedText = '') {
    const options = findOptionElements(containerEl)
    if (!options.length) return null
    const wantKey = String(targetKey || '').trim().toUpperCase()
    if (wantKey) {
      const byKey = options.find((opt) => extractOptionKey(opt) === wantKey)
      if (byKey) return byKey
    }
    const wantText = normalizeText(expectedText).toLowerCase()
    if (wantText.length >= 4) {
      const snippet = wantText.slice(0, 32)
      const byText = options.find((opt) =>
        normalizeText(opt.innerText || opt.textContent || '').toLowerCase().includes(snippet),
      )
      if (byText) return byText
    }
    return null
  }

  function findChallengeSwitchTarget(doc) {
    if (!doc?.querySelectorAll) return { found: false, alreadyActive: false, element: null, label: '' }
    const tabs = [...doc.querySelectorAll('.el-tabs__item, [role="tab"]')]
    for (const label of DOM_SELECTORS.challengeTextLabels) {
      const tab = tabs.find((el) => normalizeText(el.textContent) === label)
      if (tab) {
        const active =
          tab.classList?.contains('is-active') ||
          tab.classList?.contains('active') ||
          tab.getAttribute?.('aria-selected') === 'true'
        return { found: true, alreadyActive: Boolean(active), element: tab, label }
      }
    }
    const buttons = [...doc.querySelectorAll('a, button, span, div')]
    const goChallenge = buttons.find(
      (el) => normalizeText(el.textContent) === '去挑战' && isElementVisible(el),
    )
    if (goChallenge) {
      return { found: true, alreadyActive: false, element: goChallenge, label: '去挑战' }
    }
    return { found: false, alreadyActive: false, element: null, label: '' }
  }

  function findNextGroupButton(doc) {
    if (!doc?.querySelectorAll) return null
    const candidates = [...doc.querySelectorAll('a, button, span, i, div')]
    for (const el of candidates) {
      const text = normalizeText(el.textContent)
      if (!text) continue
      if (text === '>' || text === '›' || text === '下一组' || text === '下一篇' || text === '下一页') {
        const cls = String(el.className || '')
        if (/disabled|forbid|ban/i.test(cls) || el.disabled) continue
        if (isElementVisible(el)) return el
      }
    }
    const byClass = [...doc.querySelectorAll('.next, .swiper-button-next, [class*="next-btn"], [class*="nextBtn"]')]
    for (const el of byClass) {
      const cls = String(el.className || '')
      if (/disabled|forbid|ban/i.test(cls) || el.disabled) continue
      if (isElementVisible(el)) return el
    }
    return null
  }

  function pageSignature(containers) {
    return containers
      .map((el) => {
        const text = normalizeText(el.innerText || el.textContent || '')
        const optCount = findOptionElements(el).length
        return `${optCount}:${text.length}:${text.slice(0, 240)}`
      })
      .join('||')
  }

  function randomDelayMs(minMs, maxMs, randFn = Math.random) {
    const lo = Math.max(0, Number(minMs) || 0)
    const hi = Math.max(lo, Number(maxMs) || lo)
    return Math.round(lo + (hi - lo) * randFn())
  }

  function clickOptionElement(optionEl) {
    if (typeof optionEl.click === 'function') {
      optionEl.click()
      return
    }
    const inner = optionEl.querySelector?.('.van-radio__icon, .van-checkbox__icon, input, .van-radio__label, .van-checkbox__label')
    if (inner && typeof inner.click === 'function') {
      inner.click()
    }
  }

  function isCheckboxOption(optionEl) {
    if (!optionEl) return false
    if (optionEl.classList?.contains('van-checkbox')) return true
    if (typeof optionEl.getAttribute === 'function' && optionEl.getAttribute('role') === 'checkbox') return true
    if (optionEl.querySelector?.('input[type="checkbox"]')) return true
    return false
  }

  function getSelectedStateInContainer(containerEl) {
    const options = findOptionElements(containerEl)
    const keys = []
    let unknownSelectedCount = 0
    for (const opt of options) {
      if (isOptionSelected(opt)) {
        const k = extractOptionKey(opt)
        if (k) {
          if (!keys.includes(k)) keys.push(k)
        } else {
          unknownSelectedCount += 1
        }
      }
    }
    return { keys, unknownSelectedCount }
  }

  function sameKeySet(a, b) {
    if (a.length !== b.length) return false
    const setB = new Set(b)
    return a.every((k) => setB.has(k))
  }
  function matchContainerByOptions(containers, ans, usedSet) {
    const texts = Array.isArray(ans?.options)
      ? ans.options.map((o) => normalizeText(o.text).toLowerCase()).filter((t) => t.length >= 6)
      : []
    if (!texts.length) return -1
    for (let i = 0; i < containers.length; i += 1) {
      if (usedSet.has(i)) continue
      const hay = normalizeText(containers[i].innerText || containers[i].textContent || '').toLowerCase()
      const hits = texts.filter((t) => hay.includes(t.slice(0, 28))).length
      if (hits >= Math.min(2, texts.length)) return i
    }
    return -1
  }

  async function fillListeningQuestions({
    doc,
    answers,
    minDelayMs = 350,
    maxDelayMs = 800,
    sleepFn = defaultSleep,
    isAbortedFn = () => false,
    randFn = Math.random,
    onProgress = null,
  }) {
    const list = Array.isArray(answers) ? answers : []
    if (!list.length) {
      return { totalExpected: 0, totalMatched: 0, results: [], aborted: false, complete: false }
    }

    const results = []
    let filledCursor = 0
    const maxPages = 12

    for (let pageGuard = 0; pageGuard < maxPages && filledCursor < list.length; pageGuard += 1) {
      if (isAbortedFn()) {
        return {
          totalExpected: list.length,
          totalMatched: results.filter((r) => r.ok).length,
          results,
          aborted: true,
          complete: false,
        }
      }

      const containers = findQuestionContainers(doc)
      if (!containers.length) break

      const allMounted = containers.length >= list.length && pageGuard === 0
      const batchCount = allMounted ? list.length : Math.min(containers.length, list.length - filledCursor)
      const usedOnPage = new Set()

      for (let localIdx = 0; localIdx < batchCount; localIdx += 1) {
        if (isAbortedFn()) {
          return {
            totalExpected: list.length,
            totalMatched: results.filter((r) => r.ok).length,
            results,
            aborted: true,
            complete: false,
          }
        }

        const ansIdx = filledCursor + localIdx
        const ans = list[ansIdx]
        let targetIdx =
          allMounted && containers.length === list.length
            ? ansIdx
            : matchContainerByOptions(containers, ans, usedOnPage)
        if (targetIdx < 0) targetIdx = allMounted ? ansIdx : localIdx
        usedOnPage.add(targetIdx)

        const container = containers[targetIdx]
        if (!container) {
          const rec = { index: ans.index, ok: false, keys: ans.keys, matchedKeys: [], error: '未找到题目容器' }
          results.push(rec)
          onProgress?.(rec, results.length, list.length)
          continue
        }

        const matchedKeys = []
        const keys = Array.isArray(ans.keys) ? ans.keys.map((k) => String(k).trim().toUpperCase()).filter(Boolean) : []
        const targetKeySet = new Set(keys)
        const allOptions = findOptionElements(container)
        const hasMultiSelection = keys.length > 1 || Boolean(ans.multi) || allOptions.some(isCheckboxOption)

        // Clear any extra pre-selected options on multi-choice/checkbox questions so final state matches targetKeys exactly
        if (hasMultiSelection) {
          for (const opt of allOptions) {
            const optKey = extractOptionKey(opt)
            if (isOptionSelected(opt) && (!optKey || !targetKeySet.has(optKey))) {
              clickOptionElement(opt)
            }
          }
        }

        for (let kIdx = 0; kIdx < keys.length; kIdx += 1) {
          const key = keys[kIdx]
          const textHint = Array.isArray(ans.texts) ? ans.texts[kIdx] || '' : ''
          const optEl = matchOptionInContainer(container, key, textHint)
          if (!optEl) continue
          if (!isOptionSelected(optEl)) {
            if (typeof optEl.scrollIntoView === 'function') {
              try {
                optEl.scrollIntoView({ block: 'center', behavior: 'instant' })
              } catch {
                /* ignore */
              }
            }
            clickOptionElement(optEl)
          }
          matchedKeys.push(key)
        }

        // Yield microtask/short tick for reactive frameworks (Vue/Vant) to flush DOM checked state, then verify
        await Promise.resolve()
        if (minDelayMs > 0) await sleepFn(Math.min(30, minDelayMs))
        const selectedState = getSelectedStateInContainer(container)
        const selectedKeys = selectedState.keys
        const selectionMismatch =
          selectedState.unknownSelectedCount > 0 || !sameKeySet(selectedKeys, keys)

        const ok = keys.length > 0 && matchedKeys.length === keys.length && !selectionMismatch
        const rec = {
          index: ans.index,
          ok,
          keys,
          matchedKeys,
          selectedKeys,
          error: ok
            ? ''
            : selectionMismatch
              ? `最终选中项与答案不符(已选:${selectedKeys.join(',')}${
                  selectedState.unknownSelectedCount ? `+${selectedState.unknownSelectedCount}未知` : ''
                }, 期望:${keys.join(',')})`
              : `选项匹配不全(${matchedKeys.join(',')}/${keys.join(',')})`,
        }
        results.push(rec)
        onProgress?.(rec, results.length, list.length)

        if (results.length < list.length) {
          const delay = randomDelayMs(minDelayMs, maxDelayMs, randFn)
          if (delay > 0) await sleepFn(delay)
        }
      }

      filledCursor += batchCount
      if (filledCursor >= list.length || allMounted) break

      const prevSig = pageSignature(containers)
      const nextBtn = findNextGroupButton(doc)
      if (!nextBtn) break
      nextBtn.click()

      // Poll up to 3000ms (abortable) for paginated DOM to advance
      let advanced = false
      for (let waitStep = 0; waitStep < 15; waitStep += 1) {
        if (isAbortedFn()) {
          return {
            totalExpected: list.length,
            totalMatched: results.filter((r) => r.ok).length,
            results,
            aborted: true,
            complete: false,
          }
        }
        await sleepFn(200)
        const afterContainers = findQuestionContainers(doc)
        if (afterContainers.length > 0 && pageSignature(afterContainers) !== prevSig) {
          advanced = true
          break
        }
      }
      if (!advanced) break
    }

    const totalMatched = results.filter((r) => r.ok).length
    return {
      totalExpected: list.length,
      totalMatched,
      results,
      aborted: false,
      complete: results.length === list.length && totalMatched === list.length,
    }
  }

  function findSubmitButton(doc) {
    if (!doc?.querySelector) return null
    const primary = doc.querySelector(DOM_SELECTORS.submitSelector)
    if (primary && isElementVisible(primary)) return primary
    const candidates = [...(doc.querySelectorAll?.('a, button') || [])]
    for (const label of DOM_SELECTORS.submitLabels) {
      const hit = candidates.find((el) => normalizeText(el.textContent) === label && isElementVisible(el))
      if (hit) return hit
    }
    return primary || null
  }

  function clickSubmitButton(doc) {
    const btn = findSubmitButton(doc)
    if (!btn) return { clicked: false, label: '' }
    btn.click()
    return { clicked: true, label: normalizeText(btn.textContent) || '完成' }
  }

  function clickConfirmDialogIfPresent(doc) {
    if (!doc?.querySelectorAll) return { clicked: false, label: '' }
    for (const sel of DOM_SELECTORS.confirmSelectors) {
      const nodes = [...doc.querySelectorAll(sel)]
      for (const el of nodes) {
        if (!isElementVisible(el)) continue
        const label = normalizeText(el.textContent)
        if (!label || DOM_SELECTORS.confirmLabels.includes(label)) {
          el.click()
          return { clicked: true, label: label || '确定' }
        }
      }
    }
    return { clicked: false, label: '' }
  }


  // --- src/userscript/entry.js ---

  const CHANNEL = 'FIF_LISTENING_HELPER_V1'
  const STORAGE_KEYS = {
    settings: 'fif_lh_settings_v1',
    answerCache: 'fif_lh_answer_cache_v1',
    panelPos: 'fif_lh_panel_pos_v1',
    panelCollapsed: 'fif_lh_panel_collapsed_v1',
    batchPrefix: 'fif_lh_batch_',
  }

  const HOST_WINDOW = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window
  const IS_TOP = window === window.top
  const ALLOW_LOCALHOST =
    window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost'
  const FRAME_ID = `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
  }

  function escapeHtml(raw) {
    return String(raw ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function storeGet(key, fallback = null) {
    try {
      if (typeof GM_getValue === 'function') {
        const val = GM_getValue(key, undefined)
        return val === undefined ? fallback : val
      }
      const raw = window.localStorage.getItem(key)
      return raw === null ? fallback : JSON.parse(raw)
    } catch {
      return fallback
    }
  }

  function storeSet(key, value) {
    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(key, value)
        return
      }
      window.localStorage.setItem(key, JSON.stringify(value))
    } catch {
      /* ignore quota/sandbox errors */
    }
  }

  function storeDelete(key) {
    try {
      if (typeof GM_deleteValue === 'function') {
        GM_deleteValue(key)
        return
      }
      window.localStorage.removeItem(key)
    } catch {
      /* ignore */
    }
  }

  function getTabId() {
    try {
      let id = window.sessionStorage.getItem('fif_lh_tab_id')
      if (!id) {
        id = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
        window.sessionStorage.setItem('fif_lh_tab_id', id)
      }
      return id
    } catch {
      return FRAME_ID
    }
  }

  function extractLevelIdFromBody(body) {
    try {
      if (!body) return ''
      if (typeof body === 'string') {
        const trimmed = body.trim()
        if (trimmed.startsWith('{')) {
          const obj = JSON.parse(trimmed)
          return String(obj?.levelId || obj?.levelid || obj?.gId || '').trim()
        }
        const sp = new URLSearchParams(trimmed)
        return String(sp.get('levelId') || sp.get('levelid') || sp.get('gId') || '').trim()
      }
      if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
        return String(body.get('levelId') || body.get('levelid') || body.get('gId') || '').trim()
      }
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        return String(body.get('levelId') || body.get('levelid') || body.get('gId') || '').trim()
      }
    } catch {
      /* ignore */
    }
    return ''
  }

  // ---- Passive getLevelInfo interceptor (installed immediately at document-start) ----
  const capturedLevelCallbacks = new Set()

  let verifiedTopOrigin = ''

  function getAllowedTopOrigins() {
    if (verifiedTopOrigin && isFifOrigin(verifiedTopOrigin, ALLOW_LOCALHOST)) {
      return [verifiedTopOrigin]
    }
    const list = []
    const pushValid = (origin) => {
      if (origin && isFifOrigin(origin, ALLOW_LOCALHOST) && !list.includes(origin)) {
        list.push(origin)
      }
    }
    try {
      if (document.referrer) pushValid(new URL(document.referrer).origin)
    } catch {
      /* ignore */
    }
    pushValid(window.location.origin)
    if (!ALLOW_LOCALHOST) {
      pushValid('https://static.fifedu.com')
      pushValid('https://www.fifedu.com')
    }
    return list
  }

  function postMessageToTopSafe(payload) {
    const origins = getAllowedTopOrigins()
    for (const origin of origins) {
      try {
        window.top.postMessage(payload, origin)
      } catch {
        /* ignore origin mismatch on non-matching fallback candidate */
      }
    }
  }

  function notifyLevelInfoCaptured(levelId, body) {
    const hintId = String(levelId || parseUrlQueryParams(window.location.href).levelId || '').trim()
    if (IS_TOP) {
      for (const cb of capturedLevelCallbacks) {
        try {
          cb(hintId, body)
        } catch {
          /* ignore */
        }
      }
    } else {
      postMessageToTopSafe({
        channel: CHANNEL,
        type: 'LEVEL_INFO_CAPTURED',
        frameId: FRAME_ID,
        levelId: hintId,
        body,
      })
    }
  }

  function installNetworkHook() {
    if (HOST_WINDOW.__fifListeningHookInstalled) return
    HOST_WINDOW.__fifListeningHookInstalled = true

    // Hook fetch
    try {
      const origFetch = HOST_WINDOW.fetch
      if (typeof origFetch === 'function') {
        HOST_WINDOW.fetch = function hookedFetch(input, init) {
          const url = typeof input === 'string' ? input : String(input?.url || '')
          const isLevelReq = /\/column\/getLevelInfo\b/i.test(url)
          const reqLevelId = isLevelReq ? extractLevelIdFromBody(init?.body) : ''
          const promise = origFetch.apply(this, arguments)
          if (isLevelReq && promise && typeof promise.then === 'function') {
            promise.then((res) => {
              try {
                if (!res || typeof res.clone !== 'function') return
                res
                  .clone()
                  .json()
                  .then((json) => {
                    if (json && typeof json === 'object') {
                      notifyLevelInfoCaptured(reqLevelId, json)
                    }
                  })
                  .catch(() => {})
              } catch {
                /* ignore */
              }
            }, () => {})
          }
          return promise
        }
      }
    } catch {
      /* ignore */
    }

    // Hook XMLHttpRequest
    try {
      const XHR = HOST_WINDOW.XMLHttpRequest
      if (XHR && XHR.prototype) {
        const origOpen = XHR.prototype.open
        const origSend = XHR.prototype.send
        XHR.prototype.open = function hookedOpen(method, url) {
          try {
            this.__fifUrl = String(url || '')
          } catch {
            /* ignore */
          }
          return origOpen.apply(this, arguments)
        }
        XHR.prototype.send = function hookedSend(body) {
          try {
            if (this.__fifUrl && /\/column\/getLevelInfo\b/i.test(this.__fifUrl)) {
              const reqLevelId = extractLevelIdFromBody(body)
              this.addEventListener('load', () => {
                try {
                  let json = null
                  if (this.responseType === 'json' && this.response && typeof this.response === 'object') {
                    json = this.response
                  } else if (
                    (this.responseType === '' || this.responseType === 'text') &&
                    typeof this.responseText === 'string' &&
                    this.responseText.trim().startsWith('{')
                  ) {
                    json = JSON.parse(this.responseText)
                  }
                  if (json && typeof json === 'object') {
                    notifyLevelInfoCaptured(reqLevelId, json)
                  }
                } catch {
                  /* ignore */
                }
              })
            }
          } catch {
            /* ignore */
          }
          return origSend.apply(this, arguments)
        }
      }
    } catch {
      /* ignore */
    }
  }

  installNetworkHook()

  // ---- Child Frame Runtime ----
  function startChildFrameRuntime() {
    let activeCommandId = ''
    let lastReportSent = ''

    function detectListenModeHint() {
      const href = String(window.location.href || '')
      if (/[?&#]mode=challenge\b/i.test(href)) return 'challenge'
      if (/[?&#]mode=practice\b/i.test(href)) return 'practice'
      const headerText = String(document.querySelector('#topWrap')?.innerText || '').trim()
      if (/挑战/.test(headerText) && !/去挑战/.test(headerText)) return 'challenge'
      if (/练习/.test(headerText)) return 'practice'
      return ''
    }

    function makeReportSignature(url, report) {
      if (!report?.hasReport) return ''
      return `${url}|${report.score}|${report.rawScore}|${report.passed}|${(report.mine || []).join(',')}|${(report.right || []).join(',')}`
    }

    function getFrameStatus() {
      const role = detectFrameRole(window.location.href, document, false)
      const urlParams = parseUrlQueryParams(window.location.href)
      const questionCount = role === 'listen' ? findQuestionContainers(document).length : 0
      const hasSubmit = role === 'listen' ? Boolean(findSubmitButton(document)) : false
      const challenge = role === 'assessment' || role === 'listen' ? findChallengeSwitchTarget(document) : null
      const modeHint = role === 'listen' ? detectListenModeHint() : ''
      let report = null
      let reportSig = ''
      if (role === 'report') {
        const parsed = parseReportText(document.body?.innerText || document.body?.textContent || '')
        if (parsed.hasReport) {
          report = parsed
          reportSig = makeReportSignature(window.location.href, parsed)
        }
      }
      return {
        role,
        url: window.location.href,
        levelId: urlParams.levelId || '',
        modeHint,
        questionCount,
        hasSubmit,
        hasChallengeSwitch: Boolean(challenge?.found),
        challengeActive: Boolean(challenge?.alreadyActive),
        report,
        reportSig,
      }
    }

    function postToTop(msg) {
      postMessageToTopSafe({ channel: CHANNEL, frameId: FRAME_ID, ...msg })
    }

    function sendHello() {
      const st = getFrameStatus()
      postToTop({ type: 'FRAME_HELLO', ...st })
      if (st.role === 'report' && st.report?.hasReport && st.reportSig) {
        if (st.reportSig !== lastReportSent) {
          lastReportSent = st.reportSig
          postToTop({
            type: 'REPORT_DETECTED',
            url: st.url,
            levelId: st.levelId,
            reportSig: st.reportSig,
            report: st.report,
          })
        }
      }
    }

    async function waitCancelable(ms, cmdId, onSecondTick) {
      const endAt = Date.now() + Math.max(0, ms)
      let lastSec = -1
      while (Date.now() < endAt) {
        if (activeCommandId !== cmdId) return false
        const remainSec = Math.ceil((endAt - Date.now()) / 1000)
        if (remainSec !== lastSec) {
          lastSec = remainSec
          onSecondTick?.(remainSec)
        }
        await sleep(Math.min(250, Math.max(20, endAt - Date.now())))
      }
      return activeCommandId === cmdId
    }

    window.addEventListener('message', async (event) => {
      if (event.source !== window.top) return
      if (!isFifOrigin(event.origin, ALLOW_LOCALHOST)) return
      const data = event.data
      if (!data || data.channel !== CHANNEL) return
      if (data.targetFrameId !== FRAME_ID) return
      verifiedTopOrigin = event.origin

      const reply = (payload) => {
        try {
          event.source?.postMessage(
            {
              channel: CHANNEL,
              type: 'CMD_REPLY',
              requestId: data.requestId,
              frameId: FRAME_ID,
              ...payload,
            },
            event.origin,
          )
        } catch {
          /* ignore */
        }
      }

      if (data.type === 'CMD_ABORT') {
        activeCommandId = ''
        return
      }

      if (data.type === 'CMD_PING') {
        reply({ ok: true, status: getFrameStatus() })
        return
      }

      if (data.type === 'CMD_SWITCH_CHALLENGE') {
        const target = findChallengeSwitchTarget(document)
        if (!target.found) {
          reply({ ok: false, found: false, alreadyActive: false, clicked: false })
          return
        }
        if (target.alreadyActive) {
          reply({ ok: true, found: true, alreadyActive: true, clicked: false, label: target.label })
          return
        }
        try {
          target.element.click()
          reply({ ok: true, found: true, alreadyActive: false, clicked: true, label: target.label })
        } catch (err) {
          reply({ ok: false, found: true, alreadyActive: false, clicked: false, error: String(err?.message || err) })
        }
        return
      }

      if (data.type === 'CMD_READ_REPORT') {
        const report = parseReportText(document.body?.innerText || document.body?.textContent || '')
        reply({ ok: report.hasReport, report })
        return
      }

      if (data.type === 'CMD_FILL') {
        const cmdId = data.requestId || `cmd_${Date.now()}`
        activeCommandId = cmdId
        const answers = Array.isArray(data.answers) ? data.answers : []
        const minDelayMs = Number(data.minDelayMs ?? 350)
        const maxDelayMs = Number(data.maxDelayMs ?? 800)

        const fillResult = await fillListeningQuestions({
          doc: document,
          answers,
          minDelayMs,
          maxDelayMs,
          sleepFn: sleep,
          isAbortedFn: () => activeCommandId !== cmdId,
          onProgress: (rec, doneCount, total) => {
            postToTop({
              type: 'FILL_PROGRESS',
              requestId: data.requestId,
              doneCount,
              total,
              lastIndex: rec.index,
              ok: rec.ok,
              keys: rec.keys,
            })
          },
        })

        if (fillResult.aborted || activeCommandId !== cmdId) {
          reply({ ok: false, aborted: true, fillResult })
          return
        }
        reply({ ok: fillResult.complete, fillResult })
        return
      }

      if (data.type === 'CMD_SUBMIT') {
        const cmdId = data.requestId || `cmd_${Date.now()}`
        activeCommandId = cmdId
        if (activeCommandId !== cmdId) {
          reply({ ok: false, aborted: true, submitted: false })
          return
        }

        const submitRes = clickSubmitButton(document)
        if (!submitRes.clicked) {
          reply({ ok: false, submitted: false, reason: '未找到「完成」提交按钮' })
          return
        }

        // Notify top synchronously before potential iframe unload
        postToTop({
          type: 'SUBMIT_CLICKED',
          requestId: data.requestId,
          submitLabel: submitRes.label,
        })

        if (activeCommandId !== cmdId) {
          reply({ ok: false, aborted: true, submitted: true })
          return
        }

        let confirmRes = clickConfirmDialogIfPresent(document)
        if (!confirmRes.clicked) {
          const stillActive = await waitCancelable(450, cmdId)
          if (!stillActive || activeCommandId !== cmdId) {
            reply({ ok: false, aborted: true, submitted: true })
            return
          }
          confirmRes = clickConfirmDialogIfPresent(document)
        }
        reply({
          ok: true,
          submitted: true,
          submitLabel: submitRes.label,
          confirmClicked: confirmRes.clicked,
        })
      }
    })

    const startHeartbeat = () => {
      sendHello()
      window.setInterval(sendHello, 1500)
      window.addEventListener('hashchange', () => setTimeout(sendHello, 300))
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startHeartbeat, { once: true })
    } else {
      startHeartbeat()
    }
  }

  // ---- Top Frame Runtime ----
  function startTopFrameRuntime() {
    const isOralAppUrl =
      /\/student-h5\//i.test(window.location.href) ||
      /\/fiforal\//i.test(window.location.href) ||
      /\/listen\//i.test(window.location.href) ||
      ALLOW_LOCALHOST

    if (!isOralAppUrl) return

    const tabId = getTabId()
    const batchStorageKey = `${STORAGE_KEYS.batchPrefix}${tabId}`

    const state = {
      settings: normalizeSettings(storeGet(STORAGE_KEYS.settings, DEFAULT_SETTINGS)),
      activeTab: 'current',
      collapsed: Boolean(storeGet(STORAGE_KEYS.panelCollapsed, false)),
      busy: false,
      aborted: false,
      statusText: '就绪',
      statusTone: 'idle',
      currentLevelId: '',
      currentAnswersInfo: null,
      lastReport: null,
      activeSubmit: null,
      user: null,
      tasks: [],
      scannedLevels: [],
      selectedTaskId: 'all',
      batchRun: storeGet(batchStorageKey, null),
      logs: [],
      childFrames: new Map(),
      pendingRpc: new Map(),
      rawLevelCache: new Map(),
      answerCache: storeGet(STORAGE_KEYS.answerCache, {}) || {},
      activeRunToken: 0,
      isDragging: false,
      renderDeferred: false,
    }

    // Test hook for local E2E mock API base (strictly localhost-only)
    function getApiUrls() {
      if (ALLOW_LOCALHOST && HOST_WINDOW.__FIF_HELPER_TEST_API__) {
        const base = String(HOST_WINDOW.__FIF_HELPER_TEST_API__).replace(/\/+$/, '')
        return {
          userInfo: `${base}/common/connect`,
          taskList: `${base}/stu/task/teaTaskList`,
          taskDetail: `${base}/task/stu/teaTaskDetail`,
          unitInfo: (unitId, taskId = 0) =>
            `${base}/stu/column/stuUnitInfo?unitId=${encodeURIComponent(unitId)}&taskId=${encodeURIComponent(taskId)}`,
          levelInfo: `${base}/column/getLevelInfo`,
        }
      }
      return FIF_API
    }

    function addLog(text, tone = 'info') {
      const now = new Date()
      const hh = String(now.getHours()).padStart(2, '0')
      const mm = String(now.getMinutes()).padStart(2, '0')
      const ss = String(now.getSeconds()).padStart(2, '0')
      state.logs.unshift({ time: `${hh}:${mm}:${ss}`, text: String(text || ''), tone })
      if (state.logs.length > 40) state.logs.length = 40
      render()
    }

    function setStatus(text, tone = 'info') {
      state.statusText = String(text || '')
      state.statusTone = tone
      render()
    }

    function saveSettings() {
      state.settings = normalizeSettings(state.settings)
      storeSet(STORAGE_KEYS.settings, state.settings)
    }

    function persistBatchRun(run) {
      state.batchRun = run
      if (run) storeSet(batchStorageKey, run)
      else storeDelete(batchStorageKey)
      render()
    }

    function saveAnswerCache(levelId, parsed) {
      if (!levelId || !parsed?.answers?.length) return
      const next = { ...(state.answerCache || {}) }
      next[levelId] = {
        at: Date.now(),
        levelId,
        modeName: parsed.modeName,
        isChallengeMode: parsed.isChallengeMode !== false,
        isPracticeOnly: Boolean(parsed.isPracticeOnly),
        totalQuestions: parsed.totalQuestions,
        complete: parsed.complete,
        missingIndices: parsed.missingIndices,
        answers: parsed.answers,
      }
      const keys = Object.keys(next)
      if (keys.length > 80) {
        keys
          .sort((a, b) => (next[a]?.at || 0) - (next[b]?.at || 0))
          .slice(0, keys.length - 80)
          .forEach((k) => delete next[k])
      }
      state.answerCache = next
      storeSet(STORAGE_KEYS.answerCache, next)
    }

    function readLocalAuth() {
      let token = ''
      let source = 'student'
      try {
        token = stripBearer(window.localStorage.getItem('Authorization') || '')
        source = String(window.localStorage.getItem('source') || 'student').trim() || 'student'
      } catch {
        /* ignore */
      }
      const jwtUser = token ? extractUserFromToken(token) : null
      const urlParams = parseUrlQueryParams(window.location.href)
      return {
        token,
        source,
        hasToken: Boolean(token),
        isExpired: Boolean(jwtUser?.isExpired),
        userId: jwtUser?.userId || urlParams.userId || state.user?.userId || '',
        loginName: jwtUser?.loginName || state.user?.loginName || '',
      }
    }

    async function apiRequest(url, { method = 'POST', form = null, json = null, timeoutMs = 20000, retries = 2 } = {}) {
      const auth = readLocalAuth()
      const headers = {
        source: auth.source || 'student',
      }
      if (auth.token) headers.Authorization = `Bearer ${auth.token}`
      let bodyData = undefined
      if (form) {
        const sp = new URLSearchParams()
        for (const [k, v] of Object.entries(form)) {
          if (v !== undefined && v !== null) sp.append(k, String(v))
        }
        bodyData = sp.toString()
        headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8'
      } else if (json) {
        bodyData = JSON.stringify(json)
        headers['Content-Type'] = 'application/json; charset=UTF-8'
      }

      let lastErr = null
      for (let attempt = 0; attempt <= retries; attempt += 1) {
        try {
          const res = await new Promise((resolve, reject) => {
            if (typeof GM_xmlhttpRequest === 'function' && !ALLOW_LOCALHOST) {
              GM_xmlhttpRequest({
                method,
                url,
                headers: {
                  ...headers,
                  Origin: 'https://static.fifedu.com',
                  Referer: 'https://static.fifedu.com/',
                },
                data: bodyData,
                timeout: timeoutMs,
                onload: (r) => resolve({ status: r.status, text: r.responseText || '' }),
                onerror: () => reject(new Error('网络请求失败')),
                ontimeout: () => reject(new Error('请求超时')),
              })
            } else {
              fetch(url, {
                method,
                headers,
                body: method === 'GET' ? undefined : bodyData,
                credentials: 'include',
              })
                .then(async (r) => resolve({ status: r.status, text: await r.text() }))
                .catch(reject)
            }
          })

          if (res.status === 401 || res.status === 403) {
            throw new Error(`登录态已失效 (HTTP ${res.status})，请重新登录 FiF`)
          }
          if (res.status !== 200) {
            throw new Error(`接口返回异常 HTTP ${res.status}`)
          }
          let parsed
          try {
            parsed = JSON.parse(res.text)
          } catch {
            throw new Error('接口返回非 JSON 内容，可能未登录或会话超时')
          }
          return parsed
        } catch (err) {
          lastErr = err
          const msg = String(err?.message || err)
          if (/HTTP 4\d\d|登录态已失效/.test(msg)) break
          if (attempt < retries) await sleep(600 * (attempt + 1))
        }
      }
      throw lastErr || new Error('接口请求失败')
    }

    async function resolveUserInfo() {
      const auth = readLocalAuth()
      if (!auth.hasToken) {
        throw new Error('未检测到登录凭证，请先在网页端登录 FiF 口语系统')
      }
      if (auth.isExpired) {
        throw new Error('登录凭证已过期，请刷新或重新登录 FiF')
      }
      const api = getApiUrls()
      try {
        const body = await apiRequest(api.userInfo, { method: 'GET', retries: 1 })
        const d = body?.data || {}
        if (d.userId) {
          state.user = {
            userId: String(d.userId),
            realName: String(d.realName || d.userName || auth.loginName || ''),
            schoolId: String(d.schoolId || d.schoolid || ''),
          }
          return state.user
        }
      } catch {
        /* fallback to JWT userId */
      }
      if (auth.userId) {
        state.user = {
          userId: auth.userId,
          realName: auth.loginName || auth.userId,
          schoolId: '',
        }
        return state.user
      }
      throw new Error('无法识别当前账号 ID，请刷新页面或重新登录后重试')
    }

    async function fetchLevelInfo(levelId, { forceRefresh = false } = {}) {
      const lid = String(levelId || '').trim()
      if (!lid) throw new Error('缺少关卡 ID')
      if (!forceRefresh && state.rawLevelCache.has(lid)) {
        return state.rawLevelCache.get(lid)
      }
      const api = getApiUrls()
      const body = await apiRequest(api.levelInfo, {
        method: 'POST',
        form: { levelId: lid },
      })
      if (body?.status !== 1 && !body?.data) {
        throw new Error(body?.msg || body?.message || '获取关卡信息失败')
      }
      state.rawLevelCache.set(lid, body)
      const parsed = answersFromLevelInfo(body, lid)
      if (parsed) saveAnswerCache(lid, parsed)
      return body
    }

    function handleCapturedLevelInfo(levelId, body) {
      const parsed = answersFromLevelInfo(body, levelId)
      const resolvedId = String(parsed?.levelId || levelId || parseUrlQueryParams(window.location.href).levelId || '').trim()
      if (resolvedId) {
        state.rawLevelCache.set(resolvedId, body)
      }
      if (parsed && resolvedId) {
        saveAnswerCache(resolvedId, parsed)
        const urlLevelId = parseUrlQueryParams(window.location.href).levelId
        const isStandaloneListen = detectFrameRole(window.location.href, document, true) === 'listen'
        // Only bind to active panel state when currently on that exact level (never resurrect after leaving)
        if ((urlLevelId && urlLevelId === resolvedId) || (!urlLevelId && isStandaloneListen)) {
          state.currentLevelId = resolvedId
          state.currentAnswersInfo = parsed
          addLog(`已自动捕获关卡答案 (${parsed.totalQuestions} 题)`, 'ok')
          render()
        }
      }
    }

    capturedLevelCallbacks.add(handleCapturedLevelInfo)

    // ---- Cross-frame RPC ----
    function pruneFrames() {
      const now = Date.now()
      for (const [id, info] of state.childFrames.entries()) {
        if (now - info.lastSeen > 8000 || !info.source || info.source.closed) {
          state.childFrames.delete(id)
        }
      }
    }

    function pickFrameByRole(role, { expectedLevelId = '', excludeFrameId = '' } = {}) {
      pruneFrames()
      const candidates = [...state.childFrames.values()]
        .filter((f) => f.role === role)
        .filter((f) => !excludeFrameId || f.frameId !== excludeFrameId)
        .filter((f) => !expectedLevelId || !f.levelId || f.levelId === expectedLevelId)
        .sort((a, b) => {
          const aExact = expectedLevelId && a.levelId === expectedLevelId ? 1 : 0
          const bExact = expectedLevelId && b.levelId === expectedLevelId ? 1 : 0
          if (aExact !== bExact) return bExact - aExact
          return b.lastSeen - a.lastSeen
        })
      return candidates[0] || null
    }

    function sendFrameCommand(frameEntry, type, payload = {}, timeoutMs = 15000) {
      return new Promise((resolve, reject) => {
        if (!frameEntry?.source || frameEntry.source.closed) {
          reject(new Error('目标页面帧已关闭'))
          return
        }
        const requestId = `rpc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
        const entry = {
          type,
          frameId: frameEntry.frameId,
          source: frameEntry.source,
          origin: frameEntry.origin,
          submitAck: null,
          timer: null,
          resolve: (val) => {
            window.clearTimeout(entry.timer)
            state.pendingRpc.delete(requestId)
            resolve(val)
          },
          reject: (err) => {
            window.clearTimeout(entry.timer)
            state.pendingRpc.delete(requestId)
            reject(err)
          },
        }
        entry.timer = window.setTimeout(() => {
          if (entry.submitAck) {
            entry.resolve(entry.submitAck)
          } else {
            entry.reject(new Error(`页面帧响应超时 (${type})`))
          }
        }, timeoutMs)

        state.pendingRpc.set(requestId, entry)

        try {
          frameEntry.source.postMessage(
            {
              channel: CHANNEL,
              targetFrameId: frameEntry.frameId,
              requestId,
              type,
              ...payload,
            },
            frameEntry.origin,
          )
        } catch (err) {
          entry.reject(err)
        }
      })
    }

    function resolvePendingSubmitFromReport() {
      for (const pending of [...state.pendingRpc.values()]) {
        if (pending.type === 'CMD_SUBMIT' && pending.submitAck) {
          pending.resolve(pending.submitAck)
        }
      }
    }

    function broadcastAbort() {
      pruneFrames()
      for (const pending of [...state.pendingRpc.values()]) {
        pending.resolve({ ok: false, aborted: true })
      }
      for (const f of state.childFrames.values()) {
        try {
          f.source.postMessage({ channel: CHANNEL, targetFrameId: f.frameId, type: 'CMD_ABORT' }, f.origin)
        } catch {
          /* ignore */
        }
      }
    }

    async function waitForCondition(checkFn, timeoutMs, isAbortedFn) {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (isAbortedFn()) return null
        const val = checkFn()
        if (val) return val
        await sleep(250)
      }
      return null
    }

    async function waitCancelable(ms, isAbortedFn, onTick) {
      const endAt = Date.now() + Math.max(0, ms)
      let lastSec = -1
      while (Date.now() < endAt) {
        if (isAbortedFn()) return false
        const sec = Math.ceil((endAt - Date.now()) / 1000)
        if (sec !== lastSec) {
          lastSec = sec
          onTick?.(sec)
        }
        await sleep(Math.min(250, Math.max(20, endAt - Date.now())))
      }
      return !isAbortedFn()
    }

    window.addEventListener('message', (event) => {
      if (!event.source || event.source === window) return
      if (!isFifOrigin(event.origin, ALLOW_LOCALHOST)) return
      const data = event.data
      if (!data || data.channel !== CHANNEL) return

      if (data.frameId && state.childFrames.has(data.frameId)) {
        const bound = state.childFrames.get(data.frameId)
        if (bound.source !== event.source || bound.origin !== event.origin) return
      }

      if (data.type === 'LEVEL_INFO_CAPTURED') {
        handleCapturedLevelInfo(data.levelId, data.body)
        return
      }

      if (data.type === 'FRAME_HELLO' && data.frameId) {
        const now = Date.now()
        const prev = state.childFrames.get(data.frameId)
        const nextReportSig = String(data.reportSig || '')
        const reportSigChanged = Boolean(
          data.role === 'report' && data.report?.hasReport && nextReportSig && prev?.reportSig !== nextReportSig,
        )
        const reportUpdatedAt = reportSigChanged
          ? now
          : prev && prev.reportSig === nextReportSig
            ? prev.reportUpdatedAt || 0
            : 0
        const next = {
          frameId: data.frameId,
          source: event.source,
          origin: event.origin,
          role: data.role,
          url: data.url,
          levelId: String(data.levelId || ''),
          modeHint: String(data.modeHint || ''),
          questionCount: Number(data.questionCount || 0),
          hasSubmit: Boolean(data.hasSubmit),
          hasChallengeSwitch: Boolean(data.hasChallengeSwitch),
          challengeActive: Boolean(data.challengeActive),
          report: data.report || null,
          reportSig: nextReportSig,
          reportUpdatedAt,
          lastSeen: now,
        }
        state.childFrames.set(data.frameId, next)
        let changed =
          !prev ||
          prev.role !== next.role ||
          prev.questionCount !== next.questionCount ||
          prev.challengeActive !== next.challengeActive ||
          prev.modeHint !== next.modeHint
        if (reportSigChanged) {
          state.lastReport = {
            reportUpdatedAt: now,
            frameId: data.frameId,
            url: data.url || '',
            levelId: next.levelId,
            reportSig: nextReportSig,
            ...data.report,
          }
          resolvePendingSubmitFromReport()
          changed = true
        }
        if (changed) render()
        return
      }

      if (data.type === 'REPORT_DETECTED' && data.frameId && data.report?.hasReport) {
        const now = Date.now()
        const sig = String(data.reportSig || '')
        const prev = state.childFrames.get(data.frameId)
        if (prev && prev.reportSig === sig && prev.reportUpdatedAt) {
          return
        }
        if (prev) {
          prev.report = data.report
          prev.reportSig = sig
          prev.reportUpdatedAt = now
        }
        state.lastReport = {
          reportUpdatedAt: now,
          frameId: data.frameId,
          url: data.url || '',
          levelId: String(data.levelId || parseUrlQueryParams(data.url || '').levelId || ''),
          reportSig: sig,
          ...data.report,
        }
        resolvePendingSubmitFromReport()
        render()
        return
      }

      if (data.type === 'SUBMIT_CLICKED' && data.requestId) {
        const pending = state.pendingRpc.get(data.requestId)
        if (!pending || pending.type !== 'CMD_SUBMIT') return
        if (pending.frameId !== data.frameId || pending.source !== event.source || pending.origin !== event.origin) {
          return
        }
        pending.submitAck = {
          ok: true,
          submitted: true,
          submitLabel: data.submitLabel || '完成',
          confirmClicked: false,
        }
        window.clearTimeout(pending.timer)
        pending.timer = window.setTimeout(() => {
          pending.resolve(pending.submitAck)
        }, 1200)
        return
      }

      if (data.type === 'FILL_PROGRESS' && data.requestId) {
        const pending = state.pendingRpc.get(data.requestId)
        if (!pending || pending.frameId !== data.frameId || pending.source !== event.source) return
        setStatus(`正在填涂第 ${data.doneCount}/${data.total} 题...`, 'running')
        return
      }

      if (data.type === 'CMD_REPLY' && data.requestId) {
        const pending = state.pendingRpc.get(data.requestId)
        if (!pending) return
        if (pending.frameId !== data.frameId || pending.source !== event.source || pending.origin !== event.origin) {
          return
        }
        pending.resolve(data)
      }
    })

    // ---- Core Solve Workflow (works for both iframe mode and standalone listen tab) ----
    async function loadCurrentLevelAnswers({ levelId = '', forceRefresh = false } = {}) {
      const urlParams = parseUrlQueryParams(window.location.href)
      const lid = String(levelId || urlParams.levelId || state.currentLevelId || '').trim()
      if (!lid) {
        throw new Error('未识别到当前关卡 ID，请先进入一个听力关卡页面')
      }
      state.currentLevelId = lid

      if (!forceRefresh && state.answerCache[lid]?.answers?.length) {
        state.currentAnswersInfo = state.answerCache[lid]
        render()
        return state.currentAnswersInfo
      }

      const body = await fetchLevelInfo(lid, { forceRefresh })
      const picked = pickChallengeMode(body)
      const kind = classifyLevel('', picked?.qcontent)
      const parsed = answersFromLevelInfo(body, lid)
      if (!parsed || !parsed.answers.length) {
        throw new Error(kind === 'speaking' ? '当前关卡是语音朗读/口语题，暂不支持自动填涂' : '该关卡接口未返回客观题答案')
      }
      state.currentAnswersInfo = parsed
      render()
      return parsed
    }

    function snapshotReportState() {
      pruneFrames()
      const sigs = new Map()
      for (const [fid, info] of state.childFrames.entries()) {
        if (info.role === 'report') {
          sigs.set(fid, info.reportSig || '')
        }
      }
      if (state.lastReport?.frameId) {
        sigs.set(state.lastReport.frameId, state.lastReport.reportSig || '')
      }
      return sigs
    }

    function makeStandaloneReportSig(report) {
      if (!report?.hasReport) return ''
      return `${window.location.href}|${report.score}|${report.rawScore}|${report.passed}|${(report.mine || []).join(',')}|${(report.right || []).join(',')}`
    }

    function isFreshReportForSubmit(candidate, submitCtx) {
      if (!candidate?.hasReport || !submitCtx) return false
      const expectedId = submitCtx.expectedLevelId
      if (expectedId && candidate.levelId && candidate.levelId !== expectedId) {
        return false
      }
      const fid = candidate.frameId || ''
      const prevSig = fid && submitCtx.preExistingReportSigs.has(fid) ? submitCtx.preExistingReportSigs.get(fid) : null
      if (prevSig !== null) {
        if (!candidate.reportSig || candidate.reportSig === prevSig) return false
      }
      const updatedAt = Number(candidate.reportUpdatedAt || 0)
      if (!updatedAt || updatedAt < submitCtx.submitAt) return false
      return true
    }

    async function solveCurrentLevel({ mode = 'submit', expectedLevelId = '', runToken, onBeforeSubmit = null }) {
      const isAborted = () => state.aborted || state.activeRunToken !== runToken
      const settings = state.settings
      const isSubmit = mode === 'submit'
      const standaloneRole = detectFrameRole(window.location.href, document, true)
      const isStandaloneListen = standaloneRole === 'listen'

      setStatus('正在获取关卡答案...', 'running')
      const ansInfo = await loadCurrentLevelAnswers({ levelId: expectedLevelId })
      if (isAborted()) return { ok: false, aborted: true, reason: '已手动停止' }

      if (isSubmit && settings.autoSwitchChallenge && ansInfo.isChallengeMode === false) {
        const reason = '接口仅返回练习模式答案，未返回挑战模式答案，已禁止自动提交'
        addLog(reason, 'warn')
        setStatus(reason, 'warn')
        return { ok: false, submitted: false, reason }
      }

      const resolvedLevelId = String(expectedLevelId || ansInfo.levelId || state.currentLevelId || '').trim()

      if (!ansInfo.complete) {
        addLog(`注意: 第 ${ansInfo.missingIndices.join(',')} 题未拿到标准答案`, 'warn')
      }

      // 1. Switch to 「挑战」 tab if needed and verify switch completion
      let prevPracticeListenFrameId = ''
      let switchedToChallenge = false
      let challengeTabConfirmed = false
      if (settings.autoSwitchChallenge || isSubmit) {
        if (isStandaloneListen) {
          const sw = findChallengeSwitchTarget(document)
          if (sw.found && !sw.alreadyActive) {
            sw.element.click()
            switchedToChallenge = true
            addLog(`已点击「${sw.label}」切换挑战模式`)
            const switchedOk = await waitForCondition(
              () => {
                const cur = findChallengeSwitchTarget(document)
                if (cur.found && cur.alreadyActive) return true
                if (!cur.found && findQuestionContainers(document).length > 0) return true
                return false
              },
              8000,
              isAborted,
            )
            if (isAborted()) return { ok: false, aborted: true, reason: '已手动停止' }
            if (isSubmit && !switchedOk) {
              return { ok: false, reason: '等待切换到「挑战」模式超时，已中止自动提交' }
            }
            challengeTabConfirmed = Boolean(switchedOk)
          } else if (sw.alreadyActive) {
            challengeTabConfirmed = true
          }
        } else {
          const switchFrame = await waitForCondition(
            () => {
              pruneFrames()
              const assess = pickFrameByRole('assessment', { expectedLevelId: resolvedLevelId })
              if (assess) return assess
              const listen = pickFrameByRole('listen', { expectedLevelId: resolvedLevelId })
              if (listen?.hasChallengeSwitch) return listen
              return null
            },
            6000,
            isAborted,
          )
          if (switchFrame?.challengeActive) {
            challengeTabConfirmed = true
          } else if (switchFrame && !switchFrame.challengeActive) {
            prevPracticeListenFrameId = pickFrameByRole('listen', { expectedLevelId: resolvedLevelId })?.frameId || ''
            let swRes = null
            try {
              swRes = await sendFrameCommand(switchFrame, 'CMD_SWITCH_CHALLENGE', {}, 5000)
            } catch (err) {
              if (isSubmit) {
                return { ok: false, reason: `切换到「挑战」模式失败: ${String(err?.message || err)}` }
              }
            }
            if (swRes?.clicked) {
              switchedToChallenge = true
              addLog(`已切换到「${swRes.label || '挑战'}」模式`)
              const switchedOk = await waitForCondition(
                () => {
                  const assess = pickFrameByRole('assessment', { expectedLevelId: resolvedLevelId })
                  const newListen = pickFrameByRole('listen', {
                    expectedLevelId: resolvedLevelId,
                    excludeFrameId: prevPracticeListenFrameId,
                  })
                  if (newListen && newListen.questionCount > 0 && newListen.modeHint !== 'practice') {
                    if (!assess || assess.challengeActive || newListen.modeHint === 'challenge') return true
                  }
                  if (assess?.challengeActive) {
                    const lf = pickFrameByRole('listen', { expectedLevelId: resolvedLevelId })
                    if (lf && lf.questionCount > 0 && lf.modeHint !== 'practice') return true
                  }
                  return false
                },
                10000,
                isAborted,
              )
              if (isAborted()) return { ok: false, aborted: true, reason: '已手动停止' }
              if (isSubmit && !switchedOk) {
                return { ok: false, reason: '等待切换到「挑战」模式超时，已中止自动提交' }
              }
              challengeTabConfirmed = Boolean(switchedOk)
            } else if (swRes?.alreadyActive) {
              challengeTabConfirmed = true
            } else if (isSubmit && swRes && !swRes.alreadyActive && swRes.found) {
              return { ok: false, reason: '未能成功切换到「挑战」模式，已中止自动提交' }
            }
          }
        }
      }

      if (isAborted()) return { ok: false, aborted: true, reason: '已手动停止' }

      // 2. Wait for listening question containers belonging to the right level & mode
      setStatus('等待听力题目加载...', 'running')
      let targetFrame = null
      if (isStandaloneListen) {
        const ready = await waitForCondition(
          () => findQuestionContainers(document).length > 0,
          30000,
          isAborted,
        )
        if (!ready) {
          return { ok: false, reason: isAborted() ? '已手动停止' : '等待听力题目加载超时' }
        }
      } else {
        targetFrame = await waitForCondition(
          () => {
            const assess = pickFrameByRole('assessment', { expectedLevelId: resolvedLevelId })
            // Allow in-place switched iframe once assessment confirms challengeActive
            const excludeId =
              switchedToChallenge && !(assess?.challengeActive || challengeTabConfirmed)
                ? prevPracticeListenFrameId
                : ''
            const lf = pickFrameByRole('listen', {
              expectedLevelId: resolvedLevelId,
              excludeFrameId: excludeId,
            })
            if (!lf || lf.questionCount <= 0) return null
            if (isSubmit && settings.autoSwitchChallenge && lf.modeHint === 'practice') return null
            return lf
          },
          35000,
          isAborted,
        )
        if (!targetFrame) {
          return {
            ok: false,
            reason: isAborted()
              ? '已手动停止'
              : '未检测到目标关卡的挑战听力页面(可能切换失败、非听力题或加载超时)',
          }
        }
      }

      // 3. Phase A: Fill questions (no submit yet, zero duplicate-submit risk)
      setStatus(`开始填涂 ${ansInfo.answers.length} 道听力题...`, 'running')
      let fillResult = null
      if (isStandaloneListen) {
        fillResult = await fillListeningQuestions({
          doc: document,
          answers: ansInfo.answers,
          minDelayMs: settings.minClickDelayMs,
          maxDelayMs: settings.maxClickDelayMs,
          sleepFn: sleep,
          isAbortedFn: isAborted,
          onProgress: (rec, doneCount, total) => {
            setStatus(`正在填涂第 ${doneCount}/${total} 题...`, 'running')
          },
        })
      } else {
        const fillTimeoutMs = Math.max(
          30000,
          ansInfo.answers.length * (settings.maxClickDelayMs + 500) + 20000,
        )
        const fillReply = await sendFrameCommand(
          targetFrame,
          'CMD_FILL',
          {
            answers: ansInfo.answers,
            minDelayMs: settings.minClickDelayMs,
            maxDelayMs: settings.maxClickDelayMs,
          },
          fillTimeoutMs,
        )
        if (fillReply?.aborted) {
          return { ok: false, aborted: true, reason: '已手动停止' }
        }
        fillResult = fillReply?.fillResult || null
      }

      if (fillResult?.aborted || isAborted()) {
        return { ok: false, aborted: true, reason: '已手动停止' }
      }

      const matched = fillResult?.totalMatched ?? 0
      const expected = fillResult?.totalExpected ?? ansInfo.answers.length
      const isComplete = Boolean(fillResult?.complete)

      if (!isSubmit) {
        const msg = isComplete ? `已完成填涂 (${matched}/${expected} 题，未提交)` : `填涂不完整 (${matched}/${expected} 题)`
        addLog(msg, isComplete ? 'ok' : 'warn')
        setStatus(msg, isComplete ? 'ok' : 'warn')
        return { ok: isComplete, submitted: false, reason: msg }
      }

      if (!isComplete && settings.guardIncomplete) {
        const reason = `仅匹配 ${matched}/${expected} 题，已按防缺题保护中止自动提交`
        addLog(reason, 'error')
        setStatus(reason, 'error')
        return { ok: false, submitted: false, blockedByGuard: true, reason }
      }

      // 4. Pre-submit countdown in top frame (immediately cancelable)
      if (settings.preSubmitDelaySec > 0) {
        const okWait = await waitCancelable(settings.preSubmitDelaySec * 1000, isAborted, (sec) => {
          setStatus(`已填涂完毕，${sec} 秒后自动提交...`, 'running')
        })
        if (!okWait || isAborted()) return { ok: false, aborted: true, reason: '已手动停止' }
      }
      if (isAborted()) return { ok: false, aborted: true, reason: '已手动停止' }

      // 5. Phase B: Persist submitAttempted & snapshot report baseline RIGHT BEFORE submitting
      const preStandaloneSig = isStandaloneListen
        ? makeStandaloneReportSig(parseReportText(document.body?.innerText || ''))
        : ''
      const submitCtx = {
        submitAt: Date.now(),
        expectedLevelId: resolvedLevelId,
        preExistingReportSigs: snapshotReportState(),
      }
      state.activeSubmit = submitCtx
      state.lastReport = null

      try {
        // Persist anti-duplicate-submit marker synchronously before triggering click
        onBeforeSubmit?.()

        let submitRes = null
        if (isStandaloneListen) {
          const sub = clickSubmitButton(document)
          if (!sub.clicked) {
            submitRes = { ok: false, submitted: false, reason: '未找到「完成」按钮' }
          } else {
            let conf = clickConfirmDialogIfPresent(document)
            if (!conf.clicked) {
              const stillRunning = await waitCancelable(500, isAborted)
              if (!stillRunning || isAborted()) {
                return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
              }
              conf = clickConfirmDialogIfPresent(document)
            }
            submitRes = { ok: true, submitted: true, confirmClicked: conf.clicked }
          }
        } else {
          submitRes = await sendFrameCommand(targetFrame, 'CMD_SUBMIT', {}, 12000)
        }

        if (submitRes?.aborted || isAborted()) {
          return { ok: false, aborted: true, submitted: Boolean(submitRes?.submitted), reason: '已手动停止' }
        }
        if (!submitRes?.submitted) {
          const reason = submitRes?.reason || '未找到「完成」提交按钮'
          addLog(reason, 'error')
          setStatus(reason, 'error')
          return { ok: false, submitted: false, reason }
        }

        // 6. Wait strictly for a NEW report created at or after submitCtx.submitAt
        addLog(`已提交 (${matched}/${expected} 题)，等待成绩报告...`)
        setStatus('已提交，等待成绩报告...', 'running')
        const report = await waitForCondition(
          () => {
            if (isFreshReportForSubmit(state.lastReport, submitCtx)) {
              return state.lastReport
            }
            const rf = pickFrameByRole('report', { expectedLevelId: resolvedLevelId })
            if (rf?.report?.hasReport) {
              const candidate = {
                reportUpdatedAt: rf.reportUpdatedAt,
                frameId: rf.frameId,
                url: rf.url,
                levelId: rf.levelId,
                reportSig: rf.reportSig,
                ...rf.report,
              }
              if (isFreshReportForSubmit(candidate, submitCtx)) return candidate
            }
            if (isStandaloneListen) {
              const parsed = parseReportText(document.body?.innerText || '')
              const sig = makeStandaloneReportSig(parsed)
              if (parsed.hasReport && sig && sig !== preStandaloneSig) return parsed
            }
            return null
          },
          45000,
          isAborted,
        )

        if (isAborted()) return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }

        if (!report) {
          const reason = '已提交但等待成绩报告超时，请人工核对分数'
          addLog(reason, 'warn')
          setStatus(reason, 'warn')
          return { ok: false, submitted: true, reason }
        }

        const scoreText = report.score !== null ? `${report.score} 分` : report.rawScore || '未解析到分值'
        if (report.passed === false) {
          const reason = `挑战未通过 (${scoreText})`
          addLog(reason, 'warn')
          setStatus(reason, 'warn')
          return {
            ok: false,
            submitted: true,
            score: report.score,
            rawScore: report.rawScore,
            reason,
          }
        }
        if (report.score === null && report.passed !== true) {
          const reason = '报告页未解析到有效成绩，请人工核对'
          addLog(reason, 'warn')
          setStatus(reason, 'warn')
          return { ok: false, submitted: true, score: null, rawScore: report.rawScore, reason }
        }

        addLog(`关卡完成，得分: ${scoreText}`, 'ok')
        setStatus(`提交成功 (${scoreText})`, 'ok')
        return {
          ok: true,
          submitted: true,
          score: report.score,
          rawScore: report.rawScore,
          reason: scoreText,
        }
      } finally {
        if (state.activeSubmit === submitCtx) state.activeSubmit = null
      }
    }

    // ---- AI Task Scanner ----
    async function mapWithConcurrency(list, limit, worker) {
      const out = new Array(list.length)
      let cursor = 0
      const runners = Array.from({ length: Math.min(limit, list.length) }, async () => {
        while (cursor < list.length) {
          const idx = cursor
          cursor += 1
          out[idx] = await worker(list[idx], idx)
        }
      })
      await Promise.all(runners)
      return out
    }

    async function scanAiTasks() {
      if (state.busy) return { ok: false, aborted: false }
      state.busy = true
      state.aborted = false
      const runToken = ++state.activeRunToken
      const isAborted = () => state.aborted || state.activeRunToken !== runToken
      setStatus('正在校验账号并扫描进行中的 AI 任务...', 'running')

      try {
        const user = await resolveUserInfo()
        const api = getApiUrls()
        const allTasks = []
        const seenTaskIds = new Set()

        for (let pageNo = 1; pageNo <= 5; pageNo += 1) {
          if (isAborted()) break
          const body = await apiRequest(api.taskList, {
            method: 'POST',
            form: { userId: user.userId, status: 1, page: pageNo },
          })
          const pageTasks = normalizeTaskList(body)
          if (!pageTasks.length) break
          let added = 0
          for (const t of pageTasks) {
            if (!seenTaskIds.has(t.taskId)) {
              seenTaskIds.add(t.taskId)
              allTasks.push(t)
              added += 1
            }
          }
          if (added === 0 || pageTasks.length < 10) break
        }

        if (isAborted()) {
          setStatus('已停止扫描', 'warn')
          return { ok: false, aborted: true }
        }

        state.tasks = allTasks
        if (!allTasks.length) {
          state.scannedLevels = []
          addLog('未发现进行中的 AI 任务', 'warn')
          setStatus('没有进行中的 AI 任务', 'warn')
          return { ok: true, aborted: false }
        }

        const rawLevels = []
        for (let i = 0; i < allTasks.length; i += 1) {
          if (isAborted()) break
          const task = allTasks[i]
          setStatus(`正在读取任务 (${i + 1}/${allTasks.length}): ${task.taskName}`, 'running')
          const detailBody = await apiRequest(api.taskDetail, {
            method: 'POST',
            form: { userId: user.userId, id: task.taskId },
          })
          const units = normalizeTaskUnits(detailBody)
          for (const unit of units) {
            if (isAborted()) break
            const unitBody = await apiRequest(api.unitInfo(unit.unitId, task.taskId), { method: 'GET' })
            const levels = normalizeUnitLevels(unitBody)
            for (const lvl of levels) {
              rawLevels.push({
                taskId: task.taskId,
                taskName: task.taskName,
                unitId: unit.unitId,
                unitName: unit.unitName,
                ...lvl,
              })
            }
          }
        }

        if (isAborted()) {
          setStatus('已停止扫描', 'warn')
          return { ok: false, aborted: true }
        }

        setStatus(`正在识别 ${rawLevels.length} 个关卡题型...`, 'running')
        let checked = 0
        const classified = await mapWithConcurrency(rawLevels, 4, async (lvl) => {
          if (isAborted()) return { ...lvl, kind: 'other', hasAnswers: false, questionCount: 0 }
          try {
            const infoBody = await fetchLevelInfo(lvl.levelId)
            const picked = pickChallengeMode(infoBody)
            const kind = classifyLevel(lvl.levelName, picked?.qcontent)
            const parsed = kind === 'listening' ? answersFromLevelInfo(infoBody, lvl.levelId) : null
            checked += 1
            if (checked % 4 === 0 || checked === rawLevels.length) {
              setStatus(`正在识别题型 (${checked}/${rawLevels.length})...`, 'running')
            }
            return {
              ...lvl,
              kind,
              hasAnswers: Boolean(parsed?.answers?.length && parsed.isChallengeMode !== false),
              questionCount: parsed?.totalQuestions || 0,
            }
          } catch {
            checked += 1
            return {
              ...lvl,
              kind: classifyLevel(lvl.levelName, null),
              hasAnswers: false,
              questionCount: 0,
            }
          }
        })

        if (isAborted()) {
          setStatus('已停止扫描', 'warn')
          return { ok: false, aborted: true }
        }

        state.scannedLevels = classified
        const listenCount = classified.filter((l) => l.kind === 'listening' && l.hasAnswers).length
        const otherCount = classified.length - listenCount
        addLog(`扫描完成: ${allTasks.length} 个任务，听力可答 ${listenCount} 关，其余 ${otherCount} 关`, 'ok')
        setStatus(`扫描完成: 听力可答 ${listenCount} 关`, 'ok')
        return { ok: true, aborted: false }
      } catch (err) {
        const msg = String(err?.message || err)
        addLog(`扫描失败: ${msg}`, 'error')
        setStatus(msg, 'error')
        return { ok: false, aborted: isAborted() }
      } finally {
        state.busy = false
        render()
      }
    }

    // ---- Batch Executor ----
    function navigateToLevel(userId, item) {
      const h5Base =
        ALLOW_LOCALHOST && HOST_WINDOW.__FIF_HELPER_TEST_H5_BASE__
          ? String(HOST_WINDOW.__FIF_HELPER_TEST_H5_BASE__)
          : FIF_H5_BASE
      const targetUrl = buildTestUrl({
        userId,
        taskId: item.taskId,
        unitId: item.unitId,
        levelId: item.levelId,
        h5Base,
      })
      const sameDoc = window.location.href.split('#')[0] === targetUrl.split('#')[0]
      window.location.href = targetUrl
      if (sameDoc) {
        window.setTimeout(() => {
          if (!state.aborted) window.location.reload()
        }, 120)
      }
    }

    async function executeBatchLoop(runToken) {
      const isAborted = () => state.aborted || state.activeRunToken !== runToken
      state.busy = true
      render()

      try {
        while (!isAborted()) {
          let run = state.batchRun
          if (!isBatchRunActiveForTab(run, tabId)) break
          const item = run.items[run.currentIndex]
          if (!item) break

          const currentParams = parseUrlQueryParams(window.location.href)
          if (currentParams.levelId !== item.levelId) {
            setStatus(`正在跳转到: ${item.levelName}...`, 'running')
            addLog(`跳转关卡: ${item.unitName} / ${item.levelName}`)
            run = { ...run, updatedAt: Date.now() }
            persistBatchRun(run)
            navigateToLevel(run.userId, item)
            return
          }

          // Guard against duplicate submission if the page reloaded after submit was already initiated
          if (item.submitAttempted) {
            addLog(`检测到关卡「${item.levelName}」此前已尝试提交，先核对服务器成绩...`, 'warn')
            let verifiedScore = null
            try {
              const api = getApiUrls()
              const unitBody = await apiRequest(api.unitInfo(item.unitId, item.taskId), { method: 'GET', retries: 1 })
              const lvls = normalizeUnitLevels(unitBody)
              const matchedLvl = lvls.find((l) => l.levelId === item.levelId)
              if (matchedLvl && typeof matchedLvl.score === 'number') verifiedScore = matchedLvl.score
            } catch {
              /* ignore */
            }
            if (isAborted() || state.batchRun?.status !== 'running') {
              return
            }
            const outcome =
              verifiedScore !== null && verifiedScore >= run.settings.targetScore
                ? { ok: true, score: verifiedScore, reason: `已确认达标 (${verifiedScore} 分)` }
                : {
                    ok: false,
                    score: verifiedScore,
                    reason: '提交期间页面刷新，未确认达标；为防重复扣次已跳过，请人工核对',
                  }
            run = completeCurrentBatchItem(state.batchRun, outcome, Date.now())
            persistBatchRun(run)
            addLog(`关卡「${item.levelName}」恢复核对: ${outcome.reason}`, outcome.ok ? 'ok' : 'warn')
            if (run.status !== 'running') {
              const sum = summarizeBatchRun(run)
              const doneMsg = `批量完成: 成功 ${sum.done} / 跳过 ${sum.skipped} / 失败 ${sum.failed}${
                sum.avgScore !== null ? ` (均分 ${sum.avgScore})` : ''
              }`
              addLog(doneMsg, sum.failed ? 'warn' : 'ok')
              setStatus(doneMsg, sum.failed ? 'warn' : 'ok')
              return
            }
            continue
          }

          run = markCurrentItemRunning(run, Date.now())
          persistBatchRun(run)
          addLog(`开始处理: ${item.unitName} / ${item.levelName}`)

          let outcome
          try {
            outcome = await solveCurrentLevel({
              mode: run.settings.autoSubmit ? 'submit' : 'fill',
              expectedLevelId: item.levelId,
              runToken,
              onBeforeSubmit: () => {
                if (state.batchRun) {
                  persistBatchRun(markCurrentItemSubmitAttempted(state.batchRun, Date.now()))
                }
              },
            })
          } catch (err) {
            outcome = { ok: false, reason: String(err?.message || err) }
          }

          if (outcome?.aborted || isAborted()) {
            persistBatchRun(stopBatchRun(state.batchRun, Date.now()))
            setStatus('批量任务已停止', 'warn')
            return
          }

          run = completeCurrentBatchItem(state.batchRun, outcome, Date.now())
          persistBatchRun(run)

          if (run.status !== 'running') {
            const sum = summarizeBatchRun(run)
            const doneMsg = `批量完成: 成功 ${sum.done} / 跳过 ${sum.skipped} / 失败 ${sum.failed}${
              sum.avgScore !== null ? ` (均分 ${sum.avgScore})` : ''
            }`
            addLog(doneMsg, sum.failed ? 'warn' : 'ok')
            setStatus(doneMsg, sum.failed ? 'warn' : 'ok')
            return
          }

          const gapSec = run.settings.betweenLevelsDelaySec
          if (gapSec > 0) {
            const okWait = await waitCancelable(gapSec * 1000, isAborted, (sec) => {
              setStatus(`本关已完成，${sec} 秒后进入下一关...`, 'running')
            })
            if (!okWait) {
              persistBatchRun(stopBatchRun(state.batchRun, Date.now()))
              setStatus('批量任务已停止', 'warn')
              return
            }
          }
        }
      } finally {
        state.busy = false
        render()
      }
    }

    async function startBatchForSelectedTask() {
      if (state.busy) return
      if (!state.scannedLevels.length) {
        const scanRes = await scanAiTasks()
        if (!scanRes?.ok || scanRes.aborted || state.aborted || !state.scannedLevels.length) return
      }
      if (state.busy) return
      state.busy = true
      state.aborted = false
      const runToken = ++state.activeRunToken
      const isAborted = () => state.aborted || state.activeRunToken !== runToken
      render()

      const filtered =
        state.selectedTaskId === 'all'
          ? state.scannedLevels
          : state.scannedLevels.filter((l) => l.taskId === state.selectedTaskId)

      const items = buildBatchItems(filtered, state.settings.targetScore)
      const pendingCount = items.filter((i) => i.status === 'pending').length
      if (!pendingCount) {
        state.busy = false
        const msg = '当前筛选下没有待执行的未达标听力关卡(可调高跳过分数阈值)'
        addLog(msg, 'warn')
        setStatus(msg, 'warn')
        return
      }

      let user
      try {
        user = await resolveUserInfo()
      } catch (err) {
        state.busy = false
        setStatus(String(err?.message || err), 'error')
        return
      }

      if (isAborted()) {
        state.busy = false
        setStatus('已停止', 'warn')
        return
      }

      const run = createBatchRun({
        tabId,
        userId: user.userId,
        items,
        settings: state.settings,
        now: Date.now(),
      })
      persistBatchRun(run)
      addLog(`已启动批量队列: 待处理 ${pendingCount} 关`)
      executeBatchLoop(runToken)
    }

    function handleStopAll() {
      state.aborted = true
      state.activeRunToken += 1
      broadcastAbort()
      if (state.batchRun && state.batchRun.status === 'running') {
        persistBatchRun(stopBatchRun(state.batchRun, Date.now()))
      }
      state.busy = false
      addLog('已发送停止指令', 'warn')
      setStatus('已停止', 'warn')
    }

    async function handleSingleAction(mode) {
      if (state.busy) return
      state.busy = true
      state.aborted = false
      const runToken = ++state.activeRunToken
      render()
      try {
        await solveCurrentLevel({ mode, runToken })
      } catch (err) {
        const msg = String(err?.message || err)
        addLog(msg, 'error')
        setStatus(msg, 'error')
      } finally {
        state.busy = false
        render()
      }
    }

    async function handleRefreshAnswers() {
      if (state.busy) return
      state.busy = true
      render()
      try {
        const info = await loadCurrentLevelAnswers({ forceRefresh: true })
        addLog(`已刷新答案 (${info.totalQuestions} 题)`, 'ok')
        setStatus(`已加载 ${info.totalQuestions} 道题答案`, 'ok')
      } catch (err) {
        const msg = String(err?.message || err)
        addLog(msg, 'error')
        setStatus(msg, 'error')
      } finally {
        state.busy = false
        render()
      }
    }

    // ---- Shadow DOM Floating Panel ----
    let shadowRoot = null
    let panelHost = null

    const PANEL_CSS = `
      :host { all: initial; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif; }
      * { box-sizing: border-box; }
      .pill {
        position: fixed; z-index: 2147483640;
        display: inline-flex; align-items: center; gap: 8px;
        padding: 8px 14px; border-radius: 999px;
        background: #ffffff; color: #0f172a;
        border: 1px solid #cbd5e1;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14);
        cursor: pointer; font-size: 13px; font-weight: 600; user-select: none;
      }
      .pill:hover { border-color: #2563eb; }
      .card {
        position: fixed; z-index: 2147483640;
        width: 348px; max-height: 82vh;
        display: flex; flex-direction: column;
        background: #ffffff; color: #0f172a;
        border: 1px solid #cbd5e1; border-radius: 14px;
        box-shadow: 0 14px 36px rgba(15, 23, 42, 0.18);
        overflow: hidden; font-size: 12.5px; line-height: 1.45;
      }
      .header {
        display: flex; align-items: center; justify-content: space-between;
        padding: 10px 12px; background: #f8fafc;
        border-bottom: 1px solid #e2e8f0; cursor: move; user-select: none;
      }
      .brand { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 13px; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: #94a3b8; flex-shrink: 0; }
      .dot.ok { background: #10b981; }
      .dot.running { background: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.2); }
      .dot.warn { background: #f59e0b; }
      .dot.error { background: #ef4444; }
      .icon-btn {
        border: 1px solid #e2e8f0; background: #fff; color: #475569;
        border-radius: 6px; padding: 2px 8px; cursor: pointer; font-size: 12px;
      }
      .icon-btn:hover { background: #f1f5f9; color: #0f172a; }
      .status-bar {
        padding: 7px 12px; font-size: 12px; background: #f8fafc;
        border-bottom: 1px solid #e2e8f0; color: #334155;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .status-bar.ok { background: #ecfdf5; color: #065f46; }
      .status-bar.running { background: #eff6ff; color: #1d4ed8; }
      .status-bar.warn { background: #fffbeb; color: #92400e; }
      .status-bar.error { background: #fef2f2; color: #b91c1c; }
      .tabs {
        display: grid; grid-template-columns: repeat(3, 1fr);
        border-bottom: 1px solid #e2e8f0; background: #fff;
      }
      .tab {
        padding: 8px 6px; text-align: center; cursor: pointer;
        font-size: 12.5px; color: #64748b; border: none; background: transparent;
        border-bottom: 2px solid transparent; font-weight: 500;
      }
      .tab.active { color: #2563eb; border-bottom-color: #2563eb; font-weight: 700; }
      .body { padding: 12px; overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 10px; }
      .meta-grid {
        display: grid; grid-template-columns: 1fr 1fr; gap: 6px;
        padding: 8px; background: #f8fafc; border-radius: 8px; border: 1px solid #e2e8f0;
      }
      .meta-item { display: flex; flex-direction: column; gap: 2px; }
      .meta-label { font-size: 11px; color: #64748b; }
      .meta-val { font-size: 12px; font-weight: 600; color: #0f172a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .btn-row { display: flex; gap: 6px; flex-wrap: wrap; }
      .btn {
        flex: 1; min-width: 88px; padding: 7px 10px; border-radius: 8px;
        border: 1px solid #cbd5e1; background: #fff; color: #0f172a;
        font-size: 12.5px; font-weight: 600; cursor: pointer; text-align: center;
      }
      .btn:hover:not(:disabled) { background: #f8fafc; border-color: #94a3b8; }
      .btn:disabled { opacity: 0.5; cursor: not-allowed; }
      .btn.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
      .btn.primary:hover:not(:disabled) { background: #1d4ed8; }
      .btn.danger { background: #ef4444; border-color: #ef4444; color: #fff; }
      .btn.danger:hover:not(:disabled) { background: #dc2626; }
      .answers-box {
        display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px;
        padding: 8px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px;
        max-height: 156px; overflow-y: auto;
      }
      .ans-chip {
        padding: 4px 6px; border-radius: 6px; background: #fff;
        border: 1px solid #dbeafe; text-align: center; font-size: 12px; font-weight: 600;
        color: #1e40af;
      }
      .ans-chip.miss { border-color: #fecaca; color: #b91c1c; background: #fef2f2; }
      .empty {
        padding: 12px; text-align: center; color: #64748b;
        background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 8px; font-size: 12px;
      }
      .select, .num-input {
        width: 100%; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px;
        font-size: 12px; background: #fff; color: #0f172a;
      }
      .queue {
        display: flex; flex-direction: column; gap: 5px;
        max-height: 220px; overflow-y: auto;
      }
      .q-row {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 6px 8px; border-radius: 8px; border: 1px solid #e2e8f0; background: #fff;
      }
      .q-info { min-width: 0; flex: 1; }
      .q-title { font-weight: 600; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .q-sub { font-size: 11px; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .badge {
        padding: 2px 6px; border-radius: 999px; font-size: 11px; font-weight: 600; flex-shrink: 0;
        background: #f1f5f9; color: #475569;
      }
      .badge.pending { background: #eff6ff; color: #1d4ed8; }
      .badge.running { background: #dbeafe; color: #1e40af; }
      .badge.done { background: #ecfdf5; color: #047857; }
      .badge.skipped { background: #fffbeb; color: #b45309; }
      .badge.failed { background: #fef2f2; color: #b91c1c; }
      .field { display: flex; flex-direction: column; gap: 4px; }
      .field label { font-size: 12px; color: #334155; font-weight: 600; }
      .field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .check-row { display: flex; align-items: center; gap: 8px; font-size: 12px; color: #1e293b; cursor: pointer; }
      .logs {
        border-top: 1px solid #e2e8f0; padding: 7px 12px; background: #f8fafc;
        max-height: 88px; overflow-y: auto; font-size: 11px; color: #475569;
        display: flex; flex-direction: column; gap: 2px;
      }
      .log-ok { color: #047857; }
      .log-warn { color: #b45309; }
      .log-error { color: #b91c1c; }
    `

    function getSavedPos() {
      const saved = storeGet(STORAGE_KEYS.panelPos, null)
      const maxX = Math.max(12, window.innerWidth - 360)
      const maxY = Math.max(12, window.innerHeight - 120)
      if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
        return {
          left: Math.min(maxX, Math.max(8, saved.left)),
          top: Math.min(maxY, Math.max(8, saved.top)),
        }
      }
      return { left: Math.max(12, window.innerWidth - 372), top: 72 }
    }

    function attachDrag(handleEl, targetEl) {
      if (!handleEl || !targetEl) return
      handleEl.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) return
        state.isDragging = true
        const rect = targetEl.getBoundingClientRect()
        const offsetX = e.clientX - rect.left
        const offsetY = e.clientY - rect.top
        const onMove = (ev) => {
          const left = Math.min(Math.max(8, window.innerWidth - 80), Math.max(8, ev.clientX - offsetX))
          const top = Math.min(Math.max(8, window.innerHeight - 50), Math.max(8, ev.clientY - offsetY))
          targetEl.style.left = `${left}px`
          targetEl.style.top = `${top}px`
        }
        const onUp = () => {
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
          state.isDragging = false
          const r = targetEl.getBoundingClientRect()
          storeSet(STORAGE_KEYS.panelPos, { left: Math.round(r.left), top: Math.round(r.top) })
          if (state.renderDeferred) {
            state.renderDeferred = false
            render()
          }
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
      })
    }

    function ensurePanelMounted() {
      if (shadowRoot) return
      if (!document.body) return
      panelHost = document.createElement('div')
      panelHost.id = 'fif-listening-helper-root'
      shadowRoot = panelHost.attachShadow({ mode: 'open' })
      document.body.appendChild(panelHost)
    }

    function renderCurrentTabHtml() {
      const auth = readLocalAuth()
      const urlParams = parseUrlQueryParams(window.location.href)
      const lid = urlParams.levelId || state.currentLevelId || ''
      const standaloneListen = detectFrameRole(window.location.href, document, true) === 'listen'
      const listenFrame = pickFrameByRole('listen')
      const qCount = standaloneListen ? findQuestionContainers(document).length : listenFrame?.questionCount || 0

      const authLabel = !auth.hasToken
        ? '未登录'
        : auth.isExpired
          ? '凭证已过期'
          : state.user?.realName || auth.loginName || '已登录'
      const frameLabel = qCount > 0 ? `已检测到答题页 (${qCount} 题)` : lid ? '等待进入答题界面' : '未进入关卡'

      const ansInfo = lid && state.currentAnswersInfo?.levelId === lid ? state.currentAnswersInfo : lid ? state.answerCache[lid] : null

      let answersHtml = '<div class="empty">进入任意听力关卡后会自动捕获答案，或点击「刷新答案」主动读取</div>'
      if (ansInfo?.answers?.length) {
        answersHtml = `<div class="answers-box">${ansInfo.answers
          .map((a) => {
            const val = a.keys.length ? a.keys.join('') : '?'
            const tip = escapeHtml(a.texts.join(' / ') || a.questionTitle || '')
            return `<div class="ans-chip${a.keys.length ? '' : ' miss'}" title="${tip}">${a.index}: ${escapeHtml(val)}</div>`
          })
          .join('')}</div>`
      }

      return `
        <div class="meta-grid">
          <div class="meta-item">
            <span class="meta-label">登录状态</span>
            <span class="meta-val">${escapeHtml(authLabel)}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">页面状态</span>
            <span class="meta-val">${escapeHtml(frameLabel)}</span>
          </div>
        </div>
        ${answersHtml}
        <div class="btn-row">
          <button class="btn" data-action="fill" ${state.busy ? 'disabled' : ''}>仅填涂(不提交)</button>
          <button class="btn primary" data-action="submit" ${state.busy ? 'disabled' : ''}>填涂并提交</button>
        </div>
        <div class="btn-row">
          <button class="btn" data-action="refresh" ${state.busy ? 'disabled' : ''}>刷新答案</button>
          ${state.busy ? '<button class="btn danger" data-action="stop">停止</button>' : ''}
        </div>
      `
    }

    function renderBatchTabHtml() {
      const run = state.batchRun
      const isRunning = Boolean(run && run.status === 'running')
      const taskOptions = [
        '<option value="all">全部进行中的 AI 任务</option>',
        ...state.tasks.map(
          (t) =>
            `<option value="${escapeHtml(t.taskId)}" ${state.selectedTaskId === t.taskId ? 'selected' : ''}>${escapeHtml(
              t.taskName,
            )}</option>`,
        ),
      ].join('')

      const displayItems = run?.items?.length
        ? run.items
        : buildBatchItems(
            state.selectedTaskId === 'all'
              ? state.scannedLevels
              : state.scannedLevels.filter((l) => l.taskId === state.selectedTaskId),
            state.settings.targetScore,
          )

      const summary = run?.items?.length ? summarizeBatchRun(run) : null
      const summaryHtml = summary
        ? `<div class="meta-grid">
            <div class="meta-item"><span class="meta-label">队列进度</span><span class="meta-val">完成 ${summary.done} / 待跑 ${summary.pending + summary.running} / 跳过 ${summary.skipped}</span></div>
            <div class="meta-item"><span class="meta-label">失败 / 均分</span><span class="meta-val">失败 ${summary.failed}${summary.avgScore !== null ? ` · 均分 ${summary.avgScore}` : ''}</span></div>
          </div>`
        : ''

      const queueHtml = displayItems.length
        ? `<div class="queue">${displayItems
            .map((item) => {
              const badgeText =
                item.status === 'done'
                  ? item.finalScore !== null
                    ? `已完成 ${item.finalScore}分`
                    : '已完成'
                  : item.status === 'running'
                    ? '进行中'
                    : item.status === 'skipped'
                      ? item.reason || '已跳过'
                      : item.status === 'failed'
                        ? '失败'
                        : `待跑 (${item.questionCount || '?'}题)`
              return `<div class="q-row" title="${escapeHtml(item.reason || '')}">
                <div class="q-info">
                  <div class="q-title">${escapeHtml(item.levelName)}</div>
                  <div class="q-sub">${escapeHtml(item.taskName)} · ${escapeHtml(item.unitName)}</div>
                </div>
                <span class="badge ${escapeHtml(item.status)}">${escapeHtml(badgeText)}</span>
              </div>`
            })
            .join('')}</div>`
        : '<div class="empty">点击「扫描 AI 任务」获取当前所有听力关卡</div>'

      return `
        <div class="btn-row">
          <button class="btn" data-action="scan" ${state.busy ? 'disabled' : ''}>扫描 AI 任务</button>
          ${
            state.busy || isRunning
              ? '<button class="btn danger" data-action="stop">停止批量</button>'
              : '<button class="btn primary" data-action="batch-start">批量完成听力</button>'
          }
        </div>
        ${state.tasks.length ? `<select class="select" data-bind="selectedTaskId">${taskOptions}</select>` : ''}
        ${summaryHtml}
        ${queueHtml}
        ${
          run
            ? `<div class="btn-row"><button class="btn" data-action="batch-clear" ${state.busy ? 'disabled' : ''}>清空本次队列记录</button></div>`
            : ''
        }
      `
    }

    function renderSettingsTabHtml() {
      const s = state.settings
      return `
        <div class="field-row">
          <div class="field">
            <label>每题最小间隔 (ms)</label>
            <input class="num-input" type="number" min="50" max="10000" data-setting="minClickDelayMs" value="${s.minClickDelayMs}" />
          </div>
          <div class="field">
            <label>每题最大间隔 (ms)</label>
            <input class="num-input" type="number" min="50" max="15000" data-setting="maxClickDelayMs" value="${s.maxClickDelayMs}" />
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label>填完后提交前等待 (秒)</label>
            <input class="num-input" type="number" min="0" max="300" data-setting="preSubmitDelaySec" value="${s.preSubmitDelaySec}" />
          </div>
          <div class="field">
            <label>关卡间等待 (秒)</label>
            <input class="num-input" type="number" min="0" max="120" data-setting="betweenLevelsDelaySec" value="${s.betweenLevelsDelaySec}" />
          </div>
        </div>
        <div class="field">
          <label>批量跳过已达标分数阈值 (填 101 可强制重刷满分以下)</label>
          <input class="num-input" type="number" min="1" max="101" data-setting="targetScore" value="${s.targetScore}" />
        </div>
        <label class="check-row">
          <input type="checkbox" data-setting="autoSwitchChallenge" ${s.autoSwitchChallenge ? 'checked' : ''} />
          <span>填涂/提交前自动切换到「挑战」模式</span>
        </label>
        <label class="check-row">
          <input type="checkbox" data-setting="autoSubmit" ${s.autoSubmit ? 'checked' : ''} />
          <span>批量模式下自动点击「完成」提交</span>
        </label>
        <label class="check-row">
          <input type="checkbox" data-setting="guardIncomplete" ${s.guardIncomplete ? 'checked' : ''} />
          <span>存在未匹配题目时禁止自动提交(安全保护)</span>
        </label>
      `
    }

    function isFormControlFocused() {
      if (!shadowRoot) return false
      const active = shadowRoot.activeElement
      if (!active) return false
      const tag = String(active.tagName || '').toUpperCase()
      return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA'
    }

    function updateStatusBarInPlace() {
      if (!shadowRoot) return
      const bar = shadowRoot.querySelector('.status-bar')
      if (bar) {
        bar.className = `status-bar ${state.statusTone}`
        bar.textContent = state.statusText
      }
      const dot = shadowRoot.querySelector('.dot')
      if (dot) {
        dot.className = `dot ${state.statusTone}`
      }
    }

    function render({ force = false } = {}) {
      ensurePanelMounted()
      if (!shadowRoot) return
      if (!force && (state.isDragging || isFormControlFocused())) {
        state.renderDeferred = true
        updateStatusBarInPlace()
        return
      }
      state.renderDeferred = false
      const scrollSnapshot = {
        body: shadowRoot.querySelector('.body')?.scrollTop || 0,
        queue: shadowRoot.querySelector('.queue')?.scrollTop || 0,
        answers: shadowRoot.querySelector('.answers-box')?.scrollTop || 0,
      }
      const pos = getSavedPos()

      if (state.collapsed) {
        shadowRoot.innerHTML = `
          <style>${PANEL_CSS}</style>
          <div class="pill" id="fif-pill" style="left:${pos.left}px;top:${pos.top}px;">
            <span class="dot ${escapeHtml(state.statusTone)}"></span>
            <span>FiF 听力助手</span>
          </div>
        `
        shadowRoot.getElementById('fif-pill')?.addEventListener('click', () => {
          state.collapsed = false
          storeSet(STORAGE_KEYS.panelCollapsed, false)
          render()
        })
        return
      }

      const bodyHtml =
        state.activeTab === 'batch'
          ? renderBatchTabHtml()
          : state.activeTab === 'settings'
            ? renderSettingsTabHtml()
            : renderCurrentTabHtml()

      const logsHtml = state.logs.length
        ? state.logs
            .slice(0, 5)
            .map(
              (l) =>
                `<div class="log-${escapeHtml(l.tone)}">[${escapeHtml(l.time)}] ${escapeHtml(l.text)}</div>`,
            )
            .join('')
        : '<div>暂无操作记录</div>'

      shadowRoot.innerHTML = `
        <style>${PANEL_CSS}</style>
        <div class="card" id="fif-card" style="left:${pos.left}px;top:${pos.top}px;">
          <div class="header" id="fif-drag-handle">
            <div class="brand">
              <span class="dot ${escapeHtml(state.statusTone)}"></span>
              <span>FiF 听力助手</span>
            </div>
            <button class="icon-btn" data-action="collapse">收起</button>
          </div>
          <div class="status-bar ${escapeHtml(state.statusTone)}">${escapeHtml(state.statusText)}</div>
          <div class="tabs">
            <button class="tab ${state.activeTab === 'current' ? 'active' : ''}" data-tab="current">当前关卡</button>
            <button class="tab ${state.activeTab === 'batch' ? 'active' : ''}" data-tab="batch">批量任务</button>
            <button class="tab ${state.activeTab === 'settings' ? 'active' : ''}" data-tab="settings">设置</button>
          </div>
          <div class="body">${bodyHtml}</div>
          <div class="logs">${logsHtml}</div>
        </div>
      `

      attachDrag(shadowRoot.getElementById('fif-drag-handle'), shadowRoot.getElementById('fif-card'))

      shadowRoot.querySelectorAll('[data-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.activeTab = btn.getAttribute('data-tab') || 'current'
          render()
        })
      })

      shadowRoot.querySelectorAll('[data-action]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.getAttribute('data-action')
          if (act === 'collapse') {
            state.collapsed = true
            storeSet(STORAGE_KEYS.panelCollapsed, true)
            render()
          } else if (act === 'fill') {
            handleSingleAction('fill')
          } else if (act === 'submit') {
            handleSingleAction('submit')
          } else if (act === 'refresh') {
            handleRefreshAnswers()
          } else if (act === 'stop') {
            handleStopAll()
          } else if (act === 'scan') {
            scanAiTasks()
          } else if (act === 'batch-start') {
            startBatchForSelectedTask()
          } else if (act === 'batch-clear') {
            persistBatchRun(null)
            addLog('已清空批量队列记录')
          }
        })
      })

      const taskSelect = shadowRoot.querySelector('[data-bind="selectedTaskId"]')
      if (taskSelect) {
        taskSelect.addEventListener('change', (e) => {
          state.selectedTaskId = e.target.value || 'all'
          render({ force: true })
        })
        taskSelect.addEventListener('blur', () => {
          if (state.renderDeferred) render({ force: true })
        })
      }

      shadowRoot.querySelectorAll('[data-setting]').forEach((input) => {
        input.addEventListener('change', (e) => {
          const key = input.getAttribute('data-setting')
          if (!key) return
          if (input.type === 'checkbox') {
            state.settings[key] = Boolean(e.target.checked)
          } else {
            state.settings[key] = Number(e.target.value)
          }
          saveSettings()
          if (input.type === 'checkbox') render({ force: true })
        })
        input.addEventListener('blur', () => {
          render({ force: true })
        })
      })

      const bodyEl = shadowRoot.querySelector('.body')
      if (bodyEl) bodyEl.scrollTop = scrollSnapshot.body
      const queueEl = shadowRoot.querySelector('.queue')
      if (queueEl) queueEl.scrollTop = scrollSnapshot.queue
      const answersEl = shadowRoot.querySelector('.answers-box')
      if (answersEl) answersEl.scrollTop = scrollSnapshot.answers
    }

    function syncUrlState() {
      const params = parseUrlQueryParams(window.location.href)
      if (params.levelId) {
        if (params.levelId !== state.currentLevelId) {
          state.currentLevelId = params.levelId
          state.currentAnswersInfo = state.answerCache[params.levelId] || null
        }
      } else if (detectFrameRole(window.location.href, document, true) !== 'listen') {
        state.currentLevelId = ''
        state.currentAnswersInfo = null
      }
      render()
    }

    function bootTop() {
      ensurePanelMounted()
      syncUrlState()
      window.addEventListener('hashchange', syncUrlState)

      // Resume an active batch run belonging strictly to THIS browser tab
      const saved = storeGet(batchStorageKey, null)
      if (isBatchRunActiveForTab(saved, tabId)) {
        state.batchRun = saved
        state.activeTab = 'batch'
        setStatus('检测到未完成的批量任务，即将继续...', 'running')
        window.setTimeout(() => {
          if (isBatchRunActiveForTab(state.batchRun, tabId) && !state.busy) {
            state.aborted = false
            const token = ++state.activeRunToken
            executeBatchLoop(token)
          }
        }, 1200)
      }
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bootTop, { once: true })
    } else {
      bootTop()
    }
  }

  if (IS_TOP) {
    startTopFrameRuntime()
  } else {
    startChildFrameRuntime()
  }

})()
