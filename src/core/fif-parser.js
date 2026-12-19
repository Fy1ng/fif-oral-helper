export const FIF_H5_BASE = 'https://static.fifedu.com/static/fiforal/kyxl-web-static/student-h5/index.html'
export const FIF_LOGIN_URL = 'https://www.fifedu.com/iplat/fifLogin/index.html'

export const FIF_API = {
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

export function isFifOrigin(origin, allowLocalhost = false) {
  if (typeof origin !== 'string' || !origin) return false
  if (FIF_ORIGIN_RE.test(origin)) return true
  if (allowLocalhost && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) return true
  return false
}

export function stripBearer(raw) {
  return String(raw || '')
    .trim()
    .replace(/^bearer\s+/i, '')
    .trim()
}

export function decodeJwtPayload(token) {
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

export function extractUserFromToken(token, nowMs = Date.now()) {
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

export function parseUrlQueryParams(href) {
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

export function buildTestUrl({ userId, taskId = 0, unitId, levelId, h5Base = FIF_H5_BASE }) {
  const params = new URLSearchParams({
    userId: String(userId || ''),
    taskId: String(taskId ?? 0),
    unitId: String(unitId || ''),
    gId: String(levelId || ''),
  })
  return `${h5Base}#/pages/webView/testWebView/testWebView?${params.toString()}`
}

export function normalizeAnswerKeys(rawAnswer) {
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

export function pickChallengeMode(body) {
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

export function classifyLevel(levelName = '', qcontent = null) {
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

export function answersFromLevelInfo(body, fallbackLevelId = '') {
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

export function parseReportText(rawText) {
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

export function normalizeTaskList(body) {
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

export function normalizeTaskUnits(body) {
  const list = body?.data?.ttdList || body?.data?.list || []
  if (!Array.isArray(list)) return []
  return list
    .map((u) => ({
      unitId: String(u?.unitid ?? u?.unitId ?? u?.id ?? '').trim(),
      unitName: String(u?.unitName || u?.name || u?.title || '未命名单元').trim(),
    }))
    .filter((u) => Boolean(u.unitId))
}

export function normalizeUnitLevels(body) {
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
