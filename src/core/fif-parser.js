export const FIF_H5_BASE = 'https://static.fifedu.com/static/fiforal/kyxl-web-static/student-h5/index.html'
export const FIF_LOGIN_URL = 'https://www.fifedu.com/iplat/fifLogin/index.html'

export const FIF_API = {
  userInfo: 'https://www.fifedu.com/iplatform-zjzx/common/connect',
  taskList: 'https://moral.fifedu.com/kyxl-app/stu/task/teaTaskList',
  taskDetail: 'https://moral.fifedu.com/kyxl-app/task/stu/teaTaskDetail',
  selfTasks: 'https://moral.fifedu.com/kyxl-app/stu/index/selfTaskInfo',
  unitInfo: (unitId, taskId = 0) =>
    `https://moral.fifedu.com/kyxl-app/stu/column/stuUnitInfo?unitId=${encodeURIComponent(unitId)}&taskId=${encodeURIComponent(taskId)}`,
  levelInfo: 'https://moral.fifedu.com/kyxl-app/column/getLevelInfo',
}

const FIF_ORIGIN_RE = /^https?:\/\/([a-z0-9-]+\.)*fifedu\.com(:\d+)?$/i
const LISTENING_NAME_RE = /听力|听音|listen/i
const SPEAKING_NAME_RE = /朗读|跟读|read|review|interpret|presentation|口语|复述|扮演|对话|问答|陈述|讨论|互动|part\s*[i123]/i
const PASSAGE_NAME_RE = /短文朗读|全文朗读|篇章朗读|段落朗读/
const SPEAKING_SHOWTYPE_RE = /^t(?:1|2|3|4|5|6|7|8|9|10|11|12|14|15|16|17)$/i
const LISTENING_SHOWTYPE_RE = /^t18$/i
const CJK_RE = /[\u4e00-\u9fff]/

export function isFifOrigin(origin, allowLocalhost = false) {
  if (typeof origin !== 'string' || !origin) return false
  if (FIF_ORIGIN_RE.test(origin)) return true
  if (allowLocalhost && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) return true
  return false
}

export function isFifAssetUrl(rawUrl, allowLocalhost = false) {
  try {
    const u = new URL(String(rawUrl || '').trim())
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
    return isFifOrigin(u.origin, allowLocalhost)
  } catch {
    return false
  }
}

export function stripBearer(raw) {
  return String(raw || '')
    .trim()
    .replace(/^bearer\s+/i, '')
    .trim()
}

export function stripHtmlAndEntities(raw) {
  return String(raw ?? '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/&lt;br\s*\/?&gt;/gi, ' ')
    .replace(/<\/?(?:p|div|li|tr|td|th|h[1-6]|blockquote)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code)
      return Number.isFinite(n) && n > 0 && n < 65536 ? String.fromCharCode(n) : ' '
    })
    .replace(/\bbr\s*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function resolveResourceUrl(prefix, relPath) {
  const path = String(relPath || '').trim()
  if (!path) return ''
  if (/^https?:\/\//i.test(path)) return path
  const base = String(prefix || '').trim()
  if (!base) return ''
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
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
        isPracticeOnly: false,
        showtype: String(body?.showtype || ''),
        qcontent: body?.qcontent || body,
      }
    }
    return null
  }
  const exactChallenge = moshi.find((m) => String(m?.name || '').trim() === '挑战')
  const fuzzyChallenge = moshi.find((m) => /挑战/.test(String(m?.name || '')))
  const challengeEntry = exactChallenge || fuzzyChallenge
  if (challengeEntry) {
    return {
      modeName: String(challengeEntry.name || '挑战'),
      isChallengeMode: true,
      isPracticeOnly: false,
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

export function classifyLevel(levelName = '', qcontent = null, showtype = '') {
  const name = String(levelName || '').trim()
  const st = String(showtype || '').trim().toLowerCase()
  const rows = flattenQuestions(qcontent)
  const hasAnswer = rows.some(({ question }) => normalizeAnswerKeys(getRawRightAnswer(question)).length > 0)
  const hasChoices = rows.some(({ question }) => getChoiceList(question).length > 0)
  if (hasAnswer || hasChoices || LISTENING_SHOWTYPE_RE.test(st)) return 'listening'
  if (SPEAKING_SHOWTYPE_RE.test(st)) return 'speaking'
  if (qcontent?.audio_path && qcontent?.times) return 'speaking'
  const hasRecordingOrAudio = rows.some(
    ({ question }) =>
      (question?.recordingTime !== undefined && question?.recordingTime !== null) ||
      Boolean(question?.res_path),
  )
  if (hasRecordingOrAudio) return 'speaking'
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

// ---- Speaking Plan Extractor (covers t1..t12, t15..t17, and flags t14 / incomplete turns safely) ----

function normalizeRoleToken(raw) {
  return String(raw || '').trim().toLowerCase()
}

function splitHashTokens(raw) {
  return String(raw || '')
    .split('#')
    .map((s) => s.trim())
    .filter(Boolean)
}

function pickSpokenText(q, showtype = '') {
  const st = String(showtype || '').toLowerCase()
  if (st === 't17') {
    const cn = stripHtmlAndEntities(q?.title_cn || q?.text || q?.title || '')
      .replace(/@@@/g, ' ')
      .replace(/@#@/g, '，')
      .trim()
    return { text: cn, lang: 'zh-CN' }
  }
  const titleClean = stripHtmlAndEntities(q?.title || '')
  const textClean = stripHtmlAndEntities(q?.text || '')
  const cands = [titleClean, textClean].filter(Boolean)
  const nonCjk = cands.find((t) => !CJK_RE.test(t))
  const text = nonCjk || cands[0] || ''
  return { text, lang: CJK_RE.test(text) ? 'zh-CN' : 'en-US' }
}

function makeClipFromQuestion(q, prefix, showtype = '') {
  const { text, lang } = pickSpokenText(q, showtype)
  const url = resolveResourceUrl(prefix, q?.res_path || q?.audio_path || '')
  return {
    url,
    startMs: null,
    endMs: null,
    durationHintMs: 0,
    text,
    lang,
    photo: String(q?.photo || '').trim(),
    recordingTime: String(q?.recordingTime ?? '').trim(),
  }
}

export function parseTimedSlots(timesStr, textStr = '') {
  const rawSlots = String(timesStr || '')
    .split('!')
    .map((s) => s.trim())
  const rawTexts = String(textStr || '')
    .split('##')
    .map((s) => stripHtmlAndEntities(s))

  const slots = []
  rawSlots.forEach((entry, idx) => {
    const pairedText = rawTexts[idx] || ''
    if (!entry) {
      // Interior empty slot (e.g. "w3#0-500!!w3#900-1300") or empty slot with text indicates corrupted/missing timing
      if (pairedText || (idx > 0 && idx < rawSlots.length - 1)) {
        slots.push({ index: idx, role: '', startMs: NaN, endMs: NaN, durationHintMs: 0, text: pairedText, invalid: true })
      }
      return
    }
    const hashIdx = entry.indexOf('#')
    if (hashIdx <= 0) {
      slots.push({ index: idx, role: '', startMs: NaN, endMs: NaN, durationHintMs: 0, text: '', invalid: true })
      return
    }
    const role = entry.slice(0, hashIdx).trim()
    const range = entry.slice(hashIdx + 1).trim()
    const dashIdx = range.indexOf('-')
    const startMs = dashIdx > 0 ? Number(range.slice(0, dashIdx)) : NaN
    const endMs = dashIdx > 0 ? Number(range.slice(dashIdx + 1)) : NaN
    const invalid = !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs

    let text = ''
    const paired = rawTexts[idx] || ''
    if (paired) {
      const colonIdx = paired.indexOf(':')
      if (colonIdx > 0 && normalizeRoleToken(paired.slice(0, colonIdx)) === normalizeRoleToken(role)) {
        text = paired.slice(colonIdx + 1).trim()
      } else {
        text = paired
      }
    }
    slots.push({
      index: idx,
      role,
      startMs,
      endMs,
      durationHintMs: invalid ? 0 : endMs - startMs,
      text,
      invalid,
    })
  })
  return slots
}

export function speakingPlanFromLevelInfo(body, fallbackLevelId = '', fallbackLevelName = '') {
  const picked = pickChallengeMode(body)
  if (!picked?.qcontent) return null
  const qc = picked.qcontent
  const showtype = String(picked.showtype || '').trim().toLowerCase()
  const data = body?.data || {}
  const levelId = String(
    data.levelId || data.levelid || data.id || data.content?.levelId || fallbackLevelId || '',
  ).trim()
  const levelName = String(data.levelName || data.content?.name || fallbackLevelName || '').trim()

  if (classifyLevel(levelName, qc, showtype) !== 'speaking') return null

  const prefix = String(
    data.resourcePrefixPath ||
      data.resHeadPath ||
      data.content?.resourcePrefixPath ||
      data.content?.resHeadPath ||
      '',
  ).trim()

  const items = Array.isArray(qc.item) ? qc.item : []
  const allRows = flattenQuestions(qc)
  const turns = []
  let strategy = 'sequential'
  let missingTurnCount = 0

  const pushTurn = (clips, { role = '', gapMs = 0, strictRequired = true } = {}) => {
    const valid = clips.filter((c) => Boolean(c.url || c.text))
    if (!valid.length) {
      if (strictRequired && clips.length > 0) missingTurnCount += 1
      return
    }
    turns.push({
      turnIndex: turns.length + 1,
      role,
      gapMs: valid.length > 1 ? gapMs || 260 : 0,
      clips: valid,
    })
  }

  // Type A: Whole-track timestamped Q&A / Cosplay (t5, or t4 without item[])
  if ((showtype === 't5' || (showtype === 't4' && !allRows.length)) && qc.times && qc.audio_path) {
    strategy = 'timed-slice'
    const fullUrl = resolveResourceUrl(prefix, qc.audio_path)
    const slots = parseTimedSlots(qc.times, qc.text || '')
    let roleOrder = splitHashTokens(qc.roles || qc.sample || '')
    if (!roleOrder.length) {
      roleOrder = [...new Set(slots.map((s) => s.role).filter(Boolean))]
    }
    for (const role of roleOrder) {
      const targetNorm = normalizeRoleToken(role)
      for (const slot of slots) {
        if (slot.invalid && (!slot.role || normalizeRoleToken(slot.role) === targetNorm)) {
          missingTurnCount += 1
          continue
        }
        if (normalizeRoleToken(slot.role) !== targetNorm) continue
        pushTurn(
          [
            {
              url: fullUrl,
              startMs: slot.startMs,
              endMs: slot.endMs,
              durationHintMs: slot.durationHintMs,
              text: slot.text,
              lang: CJK_RE.test(slot.text) ? 'zh-CN' : 'en-US',
              photo: slot.role,
              recordingTime: '',
            },
          ],
          { role },
        )
      }
    }
  } else if (showtype === 't4' || showtype === 't12') {
    // Type B: Role-play / Group discussion (t4 / t12) with sample="m12#w12" role rounds
    strategy = 'roleplay'
    const allClips = allRows.map(({ question }) => makeClipFromQuestion(question, prefix, showtype))
    let roleOrder = splitHashTokens(qc.sample || qc.roles || '')
    if (!roleOrder.length) {
      roleOrder = [...new Set(allClips.map((c) => c.photo).filter(Boolean))]
    }
    const matchedAnyRole = roleOrder.some((r) =>
      allClips.some((c) => normalizeRoleToken(c.photo) === normalizeRoleToken(r)),
    )
    if (matchedAnyRole) {
      for (const role of roleOrder) {
        const targetNorm = normalizeRoleToken(role)
        for (const clip of allClips) {
          if (normalizeRoleToken(clip.photo) === targetNorm) {
            pushTurn([clip], { role })
          }
        }
      }
    } else {
      for (const clip of allClips) pushTurn([clip])
    }
  } else if (showtype === 't6') {
    // Type C: Paragraph reading (t6) — 1 recording per item; empty item group flags missingTurnCount
    strategy = 'paragraph'
    for (const item of items) {
      const qs = Array.isArray(item?.questions) ? item.questions : []
      if (!qs.length) {
        missingTurnCount += 1
        continue
      }
      const clips = qs.map((q) => makeClipFromQuestion(q, prefix, showtype))
      pushTurn(clips, { gapMs: 260 })
    }
  } else if (showtype === 't7' || showtype === 't8' || showtype === 't15') {
    // Type D: Single whole-answer recording (t7 / t8 / t15); preserve top-level audio_path even when sub-items only have text
    strategy = 'whole'
    const clips = allRows.map(({ question }) => makeClipFromQuestion(question, prefix, showtype))
    const hasSubAudio = clips.some((c) => Boolean(c.url))
    const topUrl = resolveResourceUrl(prefix, qc.audio_path || qc.res_path || '')
    const fallbackText = stripHtmlAndEntities(qc.text || qc.title || '')
    if (hasSubAudio) {
      pushTurn(clips, { gapMs: 260 })
    } else if (topUrl) {
      const mergedText = clips.map((c) => c.text).filter(Boolean).join(' ').trim() || fallbackText
      pushTurn([
        {
          url: topUrl,
          startMs: null,
          endMs: null,
          durationHintMs: 0,
          text: mergedText,
          lang: CJK_RE.test(mergedText) ? 'zh-CN' : 'en-US',
          photo: '',
          recordingTime: '',
        },
      ])
    } else if (clips.some((c) => Boolean(c.text))) {
      pushTurn(clips, { gapMs: 260 })
    } else if (fallbackText) {
      pushTurn([
        {
          url: '',
          startMs: null,
          endMs: null,
          durationHintMs: 0,
          text: fallbackText,
          lang: CJK_RE.test(fallbackText) ? 'zh-CN' : 'en-US',
          photo: '',
          recordingTime: '',
        },
      ])
    }
  } else if (showtype === 't9') {
    // Type E: Retelling / Presentation (t9) — grouped by numeric bucket prefix before '#' in recordingTime
    strategy = 'grouped'
    const buckets = new Map()
    for (const { question } of allRows) {
      const rawRt = String(question?.recordingTime || '').trim()
      const prefixToken = rawRt.includes('#') ? rawRt.split('#')[0].trim() : ''
      const parsedBucket = prefixToken !== '' && Number.isFinite(Number(prefixToken)) ? Number(prefixToken) : 0
      if (!buckets.has(parsedBucket)) buckets.set(parsedBucket, [])
      buckets.get(parsedBucket).push(makeClipFromQuestion(question, prefix, showtype))
    }
    const sortedKeys = [...buckets.keys()].sort((a, b) => a - b)
    for (const key of sortedKeys) {
      pushTurn(buckets.get(key), { gapMs: 260 })
    }
  } else if (showtype === 't14') {
    strategy = 'open'
    const clips = allRows.map(({ question }) => makeClipFromQuestion(question, prefix, showtype))
    if (clips.some((c) => c.url || c.text)) {
      pushTurn(clips, { gapMs: 260, strictRequired: false })
    }
  } else {
    // Type F: Standard sequential follow-reading (t1, t2, t3, t10, t11, t16, t17, or unknown speaking)
    const clips = allRows.map(({ question }) => makeClipFromQuestion(question, prefix, showtype))
    if (!showtype && PASSAGE_NAME_RE.test(levelName) && clips.length > 1) {
      strategy = 'whole'
      pushTurn(clips, { gapMs: 260 })
    } else {
      strategy = 'sequential'
      for (const clip of clips) pushTurn([clip])
    }
  }

  let totalClips = 0
  let officialAudioCount = 0
  let textCount = 0
  for (const turn of turns) {
    for (const clip of turn.clips) {
      totalClips += 1
      if (clip.url) officialAudioCount += 1
      if (clip.text) textCount += 1
    }
  }

  let unsupportedReason = ''
  if (!picked.isChallengeMode) {
    unsupportedReason = '接口仅返回练习模式，无挑战模式内容'
  } else if (missingTurnCount > 0) {
    unsupportedReason = `存在 ${missingTurnCount} 个缺失音频与文本的口语轮次，为防错位已跳过`
  } else if (showtype === 't14' && !totalClips) {
    unsupportedReason = '开放式自由口语题(无范文音频或文本)'
  } else if (!turns.length || !totalClips) {
    unsupportedReason = '未提取到可朗读的音频或文本'
  }

  return {
    levelId,
    levelName,
    modeName: picked.modeName,
    isChallengeMode: Boolean(picked.isChallengeMode),
    isPracticeOnly: Boolean(picked.isPracticeOnly),
    showtype,
    strategy,
    supported: Boolean(picked.isChallengeMode && missingTurnCount === 0 && turns.length > 0 && totalClips > 0),
    unsupportedReason,
    missingTurnCount,
    turns,
    totalTurns: turns.length,
    totalClips,
    officialAudioCount,
    textCount,
    allHaveOfficialAudio: totalClips > 0 && officialAudioCount === totalClips,
    needsSkipPromptAudio: ['t3', 't4', 't5', 't8', 't9', 't12', 't15', 't16', 't17'].includes(showtype),
  }
}

export function parseReportText(rawText) {
  const text = String(rawText || '')
  const OPPONENT_SAME_LINE_RE = /(?:对手|好友|同学|榜首|第一名|平均|最高分)\s*[:：]?\s*$/
  const BEAT_OPPONENT_LINE_RE = /击败了?\s*\d+(?:\.\d+)?%?\s*的对手\s*$/
  const isOpponentLinePrefix = (prefix) => {
    const trimmed = String(prefix || '').trimEnd()
    if (!trimmed) return false
    if (BEAT_OPPONENT_LINE_RE.test(trimmed)) return false
    return OPPONENT_SAME_LINE_RE.test(trimmed)
  }

  const pairs = []
  const pairRe = /(\d{1,3}(?:\.\d+)?)\s*分\s*\/\s*(\d{1,3}(?:\.\d+)?)\s*分/g
  let m
  while ((m = pairRe.exec(text)) !== null) {
    const lineStart = text.lastIndexOf('\n', m.index) + 1
    const sameLineBefore = text.slice(lineStart, m.index)
    if (isOpponentLinePrefix(sameLineBefore)) continue
    pairs.push({ got: Number(m[1]), full: Number(m[2]) })
  }
  const gotSum = pairs.reduce((s, p) => s + p.got, 0)
  const fullSum = pairs.reduce((s, p) => s + p.full, 0)

  let score = null
  if (fullSum > 0) {
    score = Math.round((gotSum / fullSum) * 100)
  } else {
    // Priority 1: Explicit rightward labels ("AI 评分: 42", "总分: 95"), skipping opponent-prefixed lines
    const rightPatterns = [
      /AI\s*评分\s*[:：]\s*(\d{1,3}(?:\.\d+)?)/gi,
      /(?:本次得分|最终得分|综合得分|挑战得分|总分)\s*[:：]?\s*(\d{1,3}(?:\.\d+)?)/gi,
      /AI\s*评分[ \t]+(\d{1,3}(?:\.\d+)?)/gi,
    ]
    for (const re of rightPatterns) {
      let rm
      while ((rm = re.exec(text)) !== null) {
        const lineStart = text.lastIndexOf('\n', rm.index) + 1
        const sameLineBefore = text.slice(lineStart, rm.index)
        if (isOpponentLinePrefix(sameLineBefore)) continue
        const n = Number(rm[1])
        if (Number.isFinite(n) && n >= 0 && n <= 100) {
          score = Math.round(n)
          break
        }
      }
      if (score !== null) break
    }
    // Priority 2: Score placed right before "AI评分" (e.g. "98 分\nAI评分"), rejecting same-line opponent labels
    if (score === null) {
      const beforeRe = /(?:^|[\s\n])(\d{1,3}(?:\.\d+)?)\s*(?:分)?[\s\n]+AI\s*评分(?!\s*[:：]\s*\d)/gi
      let bm
      while ((bm = beforeRe.exec(text)) !== null) {
        const numOffset = bm.index + bm[0].indexOf(bm[1])
        const lineStart = text.lastIndexOf('\n', numOffset) + 1
        const sameLineBefore = text.slice(lineStart, numOffset)
        if (isOpponentLinePrefix(sameLineBefore)) continue
        const n = Number(bm[1])
        if (Number.isFinite(n) && n >= 0 && n <= 100) {
          score = Math.round(n)
          break
        }
      }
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

export function normalizeSelfTaskUnits(body) {
  const list = body?.data?.self_task || body?.data?.selfTaskList || body?.data?.list || []
  if (!Array.isArray(list)) return []
  return list
    .map((u) => ({
      taskId: '0',
      taskName: '自主学习',
      unitId: String(u?.unitid ?? u?.unitId ?? u?.id ?? '').trim(),
      unitName: String(u?.unitname || u?.unitName || u?.name || '未命名课程').trim(),
      complete: u?.complete ?? null,
    }))
    .filter((u) => Boolean(u.unitId))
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
