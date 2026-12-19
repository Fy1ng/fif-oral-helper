// ==UserScript==
// @name         FiF 口语网页版全自动助手 (听力+口语)
// @name:en      FiF Oral Web Auto Helper (Listening + Speaking)
// @namespace    https://github.com/Fy1ng/fif-oral-helper
// @version      2.0.0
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

;(function () {
  'use strict'

  // --- src/core/fif-parser.js ---
  const FIF_H5_BASE = 'https://static.fifedu.com/static/fiforal/kyxl-web-static/student-h5/index.html'
  const FIF_LOGIN_URL = 'https://www.fifedu.com/iplat/fifLogin/index.html'

  const FIF_API = {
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

  function isFifOrigin(origin, allowLocalhost = false) {
    if (typeof origin !== 'string' || !origin) return false
    if (FIF_ORIGIN_RE.test(origin)) return true
    if (allowLocalhost && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) return true
    return false
  }

  function isFifAssetUrl(rawUrl, allowLocalhost = false) {
    try {
      const u = new URL(String(rawUrl || '').trim())
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
      return isFifOrigin(u.origin, allowLocalhost)
    } catch {
      return false
    }
  }

  function stripBearer(raw) {
    return String(raw || '')
      .trim()
      .replace(/^bearer\s+/i, '')
      .trim()
  }

  function stripHtmlAndEntities(raw) {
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

  function resolveResourceUrl(prefix, relPath) {
    const path = String(relPath || '').trim()
    if (!path) return ''
    if (/^https?:\/\//i.test(path)) return path
    const base = String(prefix || '').trim()
    if (!base) return ''
    return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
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

  function classifyLevel(levelName = '', qcontent = null, showtype = '') {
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

  function parseTimedSlots(timesStr, textStr = '') {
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

  function speakingPlanFromLevelInfo(body, fallbackLevelId = '', fallbackLevelName = '') {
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

  function parseReportText(rawText) {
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

  function normalizeSelfTaskUnits(body) {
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

  const BATCH_RUN_MAX_IDLE_MS = 45 * 60 * 1000

  function clampInt(val, fallback, min, max) {
    const n = Number(val)
    if (!Number.isFinite(n)) return fallback
    return Math.min(max, Math.max(min, Math.round(n)))
  }

  function cleanStr(val, fallback = '') {
    const s = String(val ?? '').trim()
    return s || fallback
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

  function buildBatchItems(scannedLevels, targetScore = DEFAULT_SETTINGS.targetScore) {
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

  function findNextPendingIndex(items, fromIndex = 0) {
    const list = Array.isArray(items) ? items : []
    for (let i = Math.max(0, fromIndex); i < list.length; i += 1) {
      if (list[i]?.status === 'pending' || list[i]?.status === 'running') return i
    }
    return -1
  }

  function createBatchRun({ tabId, userId, items, settings, now = Date.now(), runId = '' }) {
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
      idx === run.currentIndex ? { ...item, status: 'running', needsReload: false, reason: '' } : item,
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

  function recordSpeakingAttempt(run, outcome, now = Date.now()) {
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
    speakingStartLabels: ['开始挑战', '开始答题', '开始录音', '重新挑战'],
    speakingStopLabels: ['结束录音', '停止录音', '结束答题', '完成录音'],
    speakingSkipLabels: ['点击跳过'],
    speakingRetryLabels: ['重新挑战', '再挑战一次', '再试一次', '重新作答'],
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
    if (/listen\/report\.html/i.test(url) || /dubbingScene/i.test(url)) return 'report'
    if (/listen\/index\.html/i.test(url) || (/\/listen\//i.test(url) && !/report/i.test(url))) return 'listen'
    if (/assessment\//i.test(url)) return 'assessment'
    if (isTop && /student-h5/i.test(url)) return 'top'

    if (doc) {
      if (findQuestionContainers(doc).length > 0) return 'listen'
      const bodyText = normalizeText(doc.body?.innerText || doc.body?.textContent || '')
      if (/题目解析/.test(bodyText) && (/我的答案/.test(bodyText) || /正确答案/.test(bodyText))) {
        return 'report'
      }
      if (/AI\s*评分/i.test(bodyText) && (/挑战成功|挑战失败|重新挑战/.test(bodyText))) {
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

  // ---- Speaking UI Controls ----

  function findVisibleByExactLabels(doc, selector, labels) {
    if (!doc?.querySelectorAll) return null
    const nodes = [...doc.querySelectorAll(selector)]
    for (const label of labels) {
      const hit = nodes.find((el) => {
        if (!isElementVisible(el)) return false
        if (el.disabled || el.classList?.contains('is-disabled')) return false
        return normalizeText(el.textContent) === label
      })
      if (hit) return { element: hit, label }
    }
    return null
  }

  function findSpeakingStartButton(doc) {
    const exact = findVisibleByExactLabels(
      doc,
      'button, a, [role="button"], .startBtn button, .el-button',
      DOM_SELECTORS.speakingStartLabels,
    )
    if (exact) return exact
    if (!doc?.querySelectorAll) return null
    const primaryBtns = [...doc.querySelectorAll('.startBtn button, button.el-button--primary')]
    const fallback = primaryBtns.find((el) => {
      if (!isElementVisible(el) || el.disabled) return false
      const t = normalizeText(el.textContent)
      return /开始挑战|开始答题|开始录音/.test(t)
    })
    return fallback ? { element: fallback, label: normalizeText(fallback.textContent) } : null
  }

  function findSpeakingStopButton(doc) {
    return findVisibleByExactLabels(
      doc,
      'button, a, [role="button"], .taste-button, .el-button',
      DOM_SELECTORS.speakingStopLabels,
    )
  }

  function findSkipTipsTarget(doc) {
    if (!doc?.querySelectorAll) return null
    const nodes = [...doc.querySelectorAll('button, a, span, div, p, [role="button"]')]
    // Pick the most specific (innermost) visible node matching "点击跳过" so we don't click a container wrapper
    const hits = []
    for (const el of nodes) {
      if (!isElementVisible(el)) continue
      const t = normalizeText(el.textContent)
      if (!t || t.length > 24) continue
      if (DOM_SELECTORS.speakingSkipLabels.some((lbl) => t === lbl || t.includes(lbl))) {
        hits.push({ element: el, label: t, childCount: (el.querySelectorAll?.('*') || []).length })
      }
    }
    if (!hits.length) return null
    hits.sort((a, b) => a.childCount - b.childCount || a.label.length - b.label.length)
    return { element: hits[0].element, label: hits[0].label }
  }

  function findSpeakingRetryButton(doc) {
    return findVisibleByExactLabels(
      doc,
      'button, a, [role="button"], .el-button',
      DOM_SELECTORS.speakingRetryLabels,
    )
  }

  function clickSpeakingControl(doc, action) {
    let target = null
    if (action === 'start') target = findSpeakingStartButton(doc)
    else if (action === 'stop') target = findSpeakingStopButton(doc)
    else if (action === 'skip') target = findSkipTipsTarget(doc)
    else if (action === 'retry') target = findSpeakingRetryButton(doc)
    if (!target?.element) return { clicked: false, label: '' }
    try {
      target.element.click()
      return { clicked: true, label: target.label }
    } catch (err) {
      return { clicked: false, label: target.label, error: String(err?.message || err) }
    }
  }

  function inspectSpeakingDom(doc) {
    return {
      hasStartBtn: Boolean(findSpeakingStartButton(doc)),
      hasStopBtn: Boolean(findSpeakingStopButton(doc)),
      hasSkipBtn: Boolean(findSkipTipsTarget(doc)),
    }
  }

  // ---- Listening DOM Helpers ----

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


  // --- src/core/mic-inject.js ---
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

  function computeSliceWindow(durationSec, startMs, endMs) {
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

  function computePerturbationParams(enabled, randFn = Math.random) {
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

  function createVirtualMicController(hostWin, { hasStopButtonFn = null, randFn = Math.random } = {}) {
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

  function installVirtualMic(hostWin, options = {}) {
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


  // --- src/core/tts-client.js ---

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

  function isLikelyValidAudioPayload(buffer, contentType = '') {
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

  function createAudioAssetManager({ fetchFn = typeof fetch === 'function' ? fetch : null, allowLocalhost = false } = {}) {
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


  // --- src/userscript/entry.js ---

  const CHANNEL = 'FIF_ORAL_HELPER_V2'
  const STORAGE_KEYS = {
    settings: 'fif_oh_settings_v2',
    legacySettings: 'fif_lh_settings_v1',
    answerCache: 'fif_oh_answer_cache_v2',
    panelPos: 'fif_lh_panel_pos_v1',
    panelCollapsed: 'fif_lh_panel_collapsed_v1',
    batchPrefix: 'fif_oh_batch_',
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
      let id = window.sessionStorage.getItem('fif_oh_tab_id')
      if (!id) {
        id = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
        window.sessionStorage.setItem('fif_oh_tab_id', id)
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

  function isDescendantWindow(candidate, root = window, depth = 0) {
    if (!candidate || !root || depth > 6) return false
    try {
      const frames = root.frames
      const count = frames ? frames.length : 0
      for (let i = 0; i < count; i += 1) {
        const child = frames[i]
        if (!child) continue
        if (child === candidate) return true
        if (isDescendantWindow(candidate, child, depth + 1)) return true
      }
    } catch {
      /* ignore cross-origin access quirks */
    }
    return false
  }

  // ---- Passive hooks installed immediately at document-start ----
  const capturedLevelCallbacks = new Set()
  const virtualMic = installVirtualMic(HOST_WINDOW, {
    hasStopButtonFn: () => Boolean(findSpeakingStopButton(document)),
  })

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
    const hintId = String(levelId || '').trim()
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
    if (HOST_WINDOW.__fifOralHookInstalled) return
    HOST_WINDOW.__fifOralHookInstalled = true

    try {
      const origFetch = HOST_WINDOW.fetch
      if (typeof origFetch === 'function') {
        HOST_WINDOW.fetch = function hookedFetch(input, init) {
          const url = typeof input === 'string' ? input : String(input?.url || '')
          const isLevelReq = /\/column\/getLevelInfo\b/i.test(url)
          // Capture levelId at request initiation time (not at response arrival time after SPA navigation)
          const reqLevelId = isLevelReq
            ? extractLevelIdFromBody(init?.body) || parseUrlQueryParams(window.location.href).levelId
            : ''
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
              this.__fifReqLevelId = extractLevelIdFromBody(body) || parseUrlQueryParams(window.location.href).levelId
              // Register at most one load listener per XHR instance so reusing an XHR never fires stale captures (#7c)
              if (!this.__fifLoadHooked) {
                this.__fifLoadHooked = true
                this.addEventListener('load', () => {
                  try {
                    if (!this.__fifUrl || !/\/column\/getLevelInfo\b/i.test(this.__fifUrl)) return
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
                      notifyLevelInfoCaptured(this.__fifReqLevelId || '', json)
                    }
                  } catch {
                    /* ignore */
                  }
                })
              }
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
      const speakDom = role === 'assessment' ? inspectSpeakingDom(document) : { hasStartBtn: false, hasStopBtn: false, hasSkipBtn: false }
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
        hasSpeakingStart: speakDom.hasStartBtn,
        hasSpeakingStop: speakDom.hasStopBtn,
        hasSpeakingSkip: speakDom.hasSkipBtn,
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
        virtualMic?.reset({ disarm: true })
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
        reply({
          ok: report.hasReport,
          report,
          reportSig: makeReportSignature(window.location.href, report),
        })
        return
      }

      // ---- Speaking / Virtual Mic RPCs ----
      if (data.type === 'CMD_MIC_PREPARE') {
        if (!virtualMic) {
          reply({ ok: false, error: '当前页面帧不支持虚拟麦克风注入' })
          return
        }
        try {
          const res = await virtualMic.prepareTurns(data.turns || [], {
            leadWaitMs: data.leadWaitMs ?? 650,
            tailPadMs: data.tailPadMs ?? 420,
          })
          reply({ ...res })
        } catch (err) {
          // prepareTurns handles token-scoped cleanup internally; never unconditionally reset a newer session (H2/H7)
          reply({ ok: false, decodeFailed: true, error: String(err?.message || err) })
        }
        return
      }

      if (data.type === 'CMD_MIC_STATUS') {
        const report = parseReportText(document.body?.innerText || document.body?.textContent || '')
        reply({
          ok: Boolean(virtualMic),
          mic: virtualMic ? virtualMic.status() : null,
          dom: inspectSpeakingDom(document),
          report,
          reportSig: makeReportSignature(window.location.href, report),
        })
        return
      }

      if (data.type === 'CMD_MIC_PLAY_NEXT') {
        if (!virtualMic) {
          reply({ ok: false, error: '虚拟麦克风未就绪' })
          return
        }
        const st = virtualMic.status()
        if (!st.armed || !st.hasAttachedStream) {
          reply({ ok: false, noAttachedStream: true, error: '当前录音器未绑定虚拟麦克风通道' })
          return
        }
        virtualMic.playNext({ waitReady: false, requireAttached: true }).catch(() => {})
        reply({ ok: true, triggered: true })
        return
      }

      if (data.type === 'CMD_MIC_RESET') {
        virtualMic?.reset({ disarm: true })
        reply({ ok: true })
        return
      }

      if (data.type === 'CMD_SPEAKING_CLICK') {
        const res = clickSpeakingControl(document, data.action)
        reply({ ok: res.clicked, ...res })
        return
      }

      // ---- Listening Fill & Submit RPCs ----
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
    const audioManager = createAudioAssetManager({ allowLocalhost: ALLOW_LOCALHOST })

    function loadInitialSettings() {
      const v2 = storeGet(STORAGE_KEYS.settings, null)
      if (v2 && typeof v2 === 'object') return normalizeSettings(v2)
      const legacy = storeGet(STORAGE_KEYS.legacySettings, null)
      if (legacy && typeof legacy === 'object') {
        return normalizeSettings({
          ...DEFAULT_SETTINGS,
          ...legacy,
          targetScore: Number(legacy.targetScore) > 60 ? legacy.targetScore : DEFAULT_SETTINGS.targetScore,
        })
      }
      return normalizeSettings(DEFAULT_SETTINGS)
    }

    const state = {
      settings: loadInitialSettings(),
      activeTab: 'current',
      collapsed: Boolean(storeGet(STORAGE_KEYS.panelCollapsed, false)),
      busy: false,
      aborted: false,
      statusText: '就绪',
      statusTone: 'idle',
      currentLevelId: '',
      currentLevelKind: 'unknown',
      currentAnswersInfo: null,
      currentSpeakingPlan: null,
      lastReport: null,
      activeSubmit: null,
      activeAbortController: null,
      user: null,
      tasks: [],
      scannedLevels: [],
      selectedTaskId: 'all',
      batchRun: storeGet(batchStorageKey, null),
      logs: [],
      childFrames: new Map(),
      armedFrames: new Map(),
      pendingRpc: new Map(),
      rawLevelCache: new Map(),
      speakingPlanCache: new Map(),
      answerCache: storeGet(STORAGE_KEYS.answerCache, {}) || {},
      activeRunToken: 0,
      isDragging: false,
      renderDeferred: false,
    }

    function createRunAbortController() {
      try {
        state.activeAbortController?.abort()
      } catch {
        /* ignore */
      }
      const controller = typeof AbortController === 'function' ? new AbortController() : null
      state.activeAbortController = controller
      return controller
    }

    function getApiUrls() {
      if (ALLOW_LOCALHOST && HOST_WINDOW.__FIF_HELPER_TEST_API__) {
        const base = String(HOST_WINDOW.__FIF_HELPER_TEST_API__).replace(/\/+$/, '')
        return {
          userInfo: `${base}/common/connect`,
          taskList: `${base}/stu/task/teaTaskList`,
          taskDetail: `${base}/task/stu/teaTaskDetail`,
          selfTasks: `${base}/stu/index/selfTaskInfo`,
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
      if (state.logs.length > 50) state.logs.length = 50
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
      const parsedAns = answersFromLevelInfo(body, lid)
      if (parsedAns) saveAnswerCache(lid, parsedAns)
      const speakPlan = speakingPlanFromLevelInfo(body, lid)
      if (speakPlan) state.speakingPlanCache.set(lid, speakPlan)
      return body
    }

    async function fetchServerLevelScore(unitId, taskId, levelId) {
      if (!unitId || !levelId) return null
      try {
        const api = getApiUrls()
        const unitBody = await apiRequest(api.unitInfo(unitId, taskId ?? 0), { method: 'GET', retries: 1 })
        const lvls = normalizeUnitLevels(unitBody)
        const matched = lvls.find((l) => l.levelId === String(levelId))
        return matched && typeof matched.score === 'number' ? matched.score : null
      } catch {
        return null
      }
    }

    function handleCapturedLevelInfo(levelId, body) {
      if (!body || typeof body !== 'object' || !body.data || typeof body.data !== 'object') return
      const parsedAns = answersFromLevelInfo(body, levelId)
      const speakPlan = speakingPlanFromLevelInfo(body, levelId)
      // Never fall back to response-time URL levelId when both request and response lacked an explicit levelId
      const resolvedId = String(parsedAns?.levelId || speakPlan?.levelId || levelId || '').trim()
      const urlLevelId = parseUrlQueryParams(window.location.href).levelId
      const isStandaloneListen = detectFrameRole(window.location.href, document, true) === 'listen'
      if (!resolvedId) return
      if (urlLevelId && resolvedId !== urlLevelId) return
      if (!urlLevelId && !isStandaloneListen) return

      state.rawLevelCache.set(resolvedId, body)
      if (parsedAns) saveAnswerCache(resolvedId, parsedAns)
      if (speakPlan) state.speakingPlanCache.set(resolvedId, speakPlan)

      state.currentLevelId = resolvedId
      if (parsedAns) {
        state.currentLevelKind = 'listening'
        state.currentAnswersInfo = parsedAns
        state.currentSpeakingPlan = null
        addLog(`已自动捕获听力答案 (${parsedAns.totalQuestions} 题)`, 'ok')
      } else if (speakPlan) {
        state.currentLevelKind = 'speaking'
        state.currentSpeakingPlan = speakPlan
        state.currentAnswersInfo = null
        addLog(
          `已自动识别口语关卡 (${speakPlan.totalTurns} 段/${speakPlan.totalClips} 句${
            speakPlan.allHaveOfficialAudio ? '·含官方原音' : ''
          })`,
          'ok',
        )
      }
      render()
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
      try {
        state.activeAbortController?.abort()
      } catch {
        /* ignore */
      }
      virtualMic?.reset({ disarm: true })
      for (const pending of [...state.pendingRpc.values()]) {
        pending.resolve({ ok: false, aborted: true })
      }
      // Send CMD_ABORT to ALL known & armed frames BEFORE pruning so quiet (>8s) frames still disarm reliably
      const sent = new Set()
      const sendAbortTo = (f) => {
        if (!f?.source || f.source.closed || sent.has(f.frameId)) return
        sent.add(f.frameId)
        try {
          f.source.postMessage({ channel: CHANNEL, targetFrameId: f.frameId, type: 'CMD_ABORT' }, f.origin)
        } catch {
          /* ignore */
        }
      }
      for (const f of state.armedFrames.values()) sendAbortTo(f)
      for (const f of state.childFrames.values()) sendAbortTo(f)
      state.armedFrames.clear()
      pruneFrames()
    }

    async function waitForCondition(checkFn, timeoutMs, isAbortedFn) {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (isAbortedFn()) return null
        const val = await checkFn()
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
      // Strictly require event.source to be an actual descendant iframe of THIS window (reject popups / sibling tabs)
      if (!isDescendantWindow(event.source, window)) return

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
          hasSpeakingStart: Boolean(data.hasSpeakingStart),
          hasSpeakingStop: Boolean(data.hasSpeakingStop),
          hasSpeakingSkip: Boolean(data.hasSpeakingSkip),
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
          prev.hasSpeakingStart !== next.hasSpeakingStart ||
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
        const prev = state.childFrames.get(data.frameId)
        // Require registered descendant frame bound to this exact (source, origin)
        if (!prev || prev.source !== event.source || prev.origin !== event.origin) return
        const now = Date.now()
        const sig = String(data.reportSig || '')
        if (prev.reportSig === sig && prev.reportUpdatedAt) {
          return
        }
        prev.report = data.report
        prev.reportSig = sig
        prev.reportUpdatedAt = now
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

    // ---- Shared Report Helpers ----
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

    function checkAnyFreshReport(submitCtx, resolvedLevelId, preStandaloneSig, allowTopReport = false) {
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
      if (allowTopReport || /dubbingScene|report\.html/i.test(window.location.href)) {
        const topParams = parseUrlQueryParams(window.location.href)
        if (!resolvedLevelId || !topParams.levelId || topParams.levelId === resolvedLevelId) {
          const parsed = parseReportText(document.body?.innerText || '')
          const sig = makeStandaloneReportSig(parsed)
          if (parsed.hasReport && sig && sig !== preStandaloneSig) return parsed
        }
      }
      return null
    }

    // ---- Load Current Level Metadata (Listening OR Speaking) ----
    async function loadCurrentLevelData({ levelId = '', forceRefresh = false } = {}) {
      const urlParams = parseUrlQueryParams(window.location.href)
      const lid = String(levelId || urlParams.levelId || state.currentLevelId || '').trim()
      if (!lid) {
        throw new Error('未识别到当前关卡 ID，请先进入一个听力或口语关卡页面')
      }
      state.currentLevelId = lid

      if (!forceRefresh) {
        if (state.answerCache[lid]?.answers?.length) {
          state.currentLevelKind = 'listening'
          state.currentAnswersInfo = state.answerCache[lid]
          state.currentSpeakingPlan = null
          render()
          return { kind: 'listening', answersInfo: state.currentAnswersInfo, speakingPlan: null }
        }
        if (state.speakingPlanCache.has(lid)) {
          state.currentLevelKind = 'speaking'
          state.currentSpeakingPlan = state.speakingPlanCache.get(lid)
          state.currentAnswersInfo = null
          render()
          return { kind: 'speaking', answersInfo: null, speakingPlan: state.currentSpeakingPlan }
        }
      }

      const body = await fetchLevelInfo(lid, { forceRefresh })
      const picked = pickChallengeMode(body)
      const kind = classifyLevel(body?.data?.levelName || '', picked?.qcontent, picked?.showtype)
      const parsedAns = answersFromLevelInfo(body, lid)
      const speakPlan = speakingPlanFromLevelInfo(body, lid)

      if (kind === 'listening' && parsedAns?.answers?.length) {
        state.currentLevelKind = 'listening'
        state.currentAnswersInfo = parsedAns
        state.currentSpeakingPlan = null
        render()
        return { kind: 'listening', answersInfo: parsedAns, speakingPlan: null }
      }
      if (kind === 'speaking' && speakPlan) {
        state.currentLevelKind = 'speaking'
        state.currentSpeakingPlan = speakPlan
        state.currentAnswersInfo = null
        render()
        return { kind: 'speaking', answersInfo: null, speakingPlan: speakPlan }
      }
      throw new Error('该关卡暂不支持自动识别（未检测到客观题答案或口语内容）')
    }

    // ---- Listening Solver ----
    async function solveListeningLevel({ mode = 'submit', expectedLevelId = '', unitId = '', taskId = '', runToken, onBeforeSubmit = null }) {
      const startParams = parseUrlQueryParams(window.location.href)
      const standaloneRole = detectFrameRole(window.location.href, document, true)
      const isStandaloneListen = standaloneRole === 'listen'
      const lockedLevelId = String(expectedLevelId || startParams.levelId || '').trim()
      const resolvedUnitId = String(unitId || startParams.unitId || '').trim()
      const resolvedTaskId = String(taskId || startParams.taskId || '0').trim() || '0'
      const hasContextDrifted = () => {
        if (isStandaloneListen || !lockedLevelId) return false
        const cur = parseUrlQueryParams(window.location.href)
        if (!cur.levelId || cur.levelId !== lockedLevelId) return true
        if (resolvedUnitId && cur.unitId !== resolvedUnitId) return true
        if (String(cur.taskId || '0') !== resolvedTaskId) return true
        return false
      }
      const isAborted = () => state.aborted || state.activeRunToken !== runToken || hasContextDrifted()
      const settings = state.settings
      const isSubmit = mode === 'submit'

      setStatus('正在获取听力答案...', 'running')
      const loaded = await loadCurrentLevelData({ levelId: expectedLevelId })
      if (isAborted()) return { ok: false, aborted: true, reason: '已手动停止' }
      if (loaded.kind !== 'listening' || !loaded.answersInfo) {
        return { ok: false, reason: '当前关卡不是听力选择题' }
      }
      const ansInfo = loaded.answersInfo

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

      // 1. Switch to 「挑战」 tab ONLY when autoSwitchChallenge is enabled
      let prevPracticeListenFrameId = ''
      let switchedToChallenge = false
      let challengeTabConfirmed = false
      if (settings.autoSwitchChallenge) {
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
          if (isAborted()) return { ok: false, aborted: true, reason: '已手动停止' }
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
            if (isAborted() || swRes?.aborted) return { ok: false, aborted: true, reason: '已手动停止' }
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

      // 2. Wait for listening question containers
      setStatus('等待听力题目加载...', 'running')
      let targetFrame = null
      if (isStandaloneListen) {
        const ready = await waitForCondition(
          () => findQuestionContainers(document).length > 0,
          30000,
          isAborted,
        )
        if (!ready) {
          return { ok: false, aborted: isAborted(), reason: isAborted() ? '已手动停止' : '等待听力题目加载超时' }
        }
      } else {
        targetFrame = await waitForCondition(
          () => {
            const assess = pickFrameByRole('assessment', { expectedLevelId: resolvedLevelId })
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
            aborted: isAborted(),
            reason: isAborted()
              ? '已手动停止'
              : '未检测到目标关卡的挑战听力页面(可能切换失败、非听力题或加载超时)',
          }
        }
      }

      // 3. Phase A: Fill questions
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
        if (fillReply?.aborted || isAborted()) {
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

      // 4. Pre-submit countdown
      if (settings.preSubmitDelaySec > 0) {
        const okWait = await waitCancelable(settings.preSubmitDelaySec * 1000, isAborted, (sec) => {
          setStatus(`已填涂完毕，${sec} 秒后自动提交...`, 'running')
        })
        if (!okWait || isAborted()) return { ok: false, aborted: true, reason: '已手动停止' }
      }
      if (isAborted()) return { ok: false, aborted: true, reason: '已手动停止' }

      // 5. Phase B: Submit & await fresh report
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

        addLog(`已提交听力 (${matched}/${expected} 题)，等待成绩报告...`)
        setStatus('已提交，等待成绩报告...', 'running')
        const report = await waitForCondition(
          () => checkAnyFreshReport(submitCtx, resolvedLevelId, preStandaloneSig, isStandaloneListen),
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
          return { ok: false, submitted: true, score: report.score, rawScore: report.rawScore, reason }
        }
        if (report.score === null && report.passed !== true) {
          const reason = '报告页未解析到有效成绩，请人工核对'
          addLog(reason, 'warn')
          setStatus(reason, 'warn')
          return { ok: false, submitted: true, score: null, rawScore: report.rawScore, reason }
        }

        addLog(`听力关卡完成，得分: ${scoreText}`, 'ok')
        setStatus(`听力提交成功 (${scoreText})`, 'ok')
        return { ok: true, submitted: true, score: report.score, rawScore: report.rawScore, reason: scoreText }
      } finally {
        if (state.activeSubmit === submitCtx) state.activeSubmit = null
      }
    }

    // ---- Speaking Solver (Virtual Mic Injection across all verified showtypes) ----
    async function solveSpeakingLevel({
      expectedLevelId = '',
      unitId = '',
      taskId = '',
      initialScore = null,
      allowServerFallback = true,
      runToken,
      abortSignal = null,
      onBeforeSubmit = null,
    }) {
      const startParams = parseUrlQueryParams(window.location.href)
      const resolvedUnitId = String(unitId || startParams.unitId || '').trim()
      const resolvedTaskId = String(taskId || startParams.taskId || '0').trim() || '0'
      const lockedLevelId = String(expectedLevelId || startParams.levelId || '').trim()

      const hasContextDrifted = () => {
        if (!lockedLevelId) return false
        const cur = parseUrlQueryParams(window.location.href)
        const onDubbing = /dubbingScene/i.test(window.location.href)
        if (!cur.levelId || cur.levelId !== lockedLevelId) return true
        if (!onDubbing && resolvedUnitId && cur.unitId !== resolvedUnitId) return true
        if (onDubbing && resolvedUnitId && cur.unitId && cur.unitId !== resolvedUnitId) return true
        if (!onDubbing && String(cur.taskId || '0') !== resolvedTaskId) return true
        if (onDubbing && cur.taskId && String(cur.taskId) !== resolvedTaskId) return true
        return false
      }

      const isCurrentRun = () => state.activeRunToken === runToken
      const isAborted = () => state.aborted || !isCurrentRun() || Boolean(abortSignal?.aborted) || hasContextDrifted()
      const settings = state.settings

      setStatus('正在解析口语关卡内容...', 'running')
      const loaded = await loadCurrentLevelData({ levelId: expectedLevelId })
      if (isAborted()) return { ok: false, aborted: true, submitted: false, reason: '已手动停止' }
      if (loaded.kind !== 'speaking' || !loaded.speakingPlan) {
        return { ok: false, fatal: true, submitted: false, reason: '当前关卡不是口语题' }
      }
      const plan = loaded.speakingPlan
      if (!plan.isChallengeMode) {
        return { ok: false, fatal: true, submitted: false, reason: '该关卡无挑战模式口语内容，已跳过' }
      }
      if (!plan.supported) {
        return { ok: false, fatal: true, submitted: false, reason: plan.unsupportedReason || '暂不支持该口语题型' }
      }

      const resolvedLevelId = String(expectedLevelId || plan.levelId || state.currentLevelId || '').trim()

      // 1. Fetch official MP3s / synthesize external TTS in top frame with abort signal
      setStatus(`正在准备口语音频 (0/${plan.totalClips})...`, 'running')
      let resolvedAssets
      try {
        resolvedAssets = await audioManager.resolvePlanAudioTurns(plan, settings, {
          isAbortedFn: isAborted,
          signal: abortSignal,
          onProgress: (done, total, isOfficial) => {
            if (isCurrentRun()) {
              setStatus(`正在准备口语音频 (${done}/${total}${isOfficial ? '·原音' : '·TTS'})...`, 'running')
            }
          },
        })
      } catch (err) {
        if (isAborted()) return { ok: false, aborted: true, submitted: false, reason: '已手动停止' }
        const msg = `口语音频准备失败: ${String(err?.message || err)}`
        addLog(msg, 'error')
        setStatus(msg, 'error')
        return { ok: false, submitted: false, fatal: /未配置|既无官方原音|拒绝拉取/.test(msg), reason: msg }
      }
      if (resolvedAssets.aborted || isAborted()) {
        return { ok: false, aborted: true, submitted: false, reason: '已手动停止' }
      }

      // 2. Locate assessment frame & respect autoSwitchChallenge strictly (L1)
      setStatus('等待口语评测页加载...', 'running')
      let assessFrame = await waitForCondition(
        () => pickFrameByRole('assessment', { expectedLevelId: resolvedLevelId }),
        20000,
        isAborted,
      )
      if (isAborted()) return { ok: false, aborted: true, submitted: false, reason: '已手动停止' }
      if (!assessFrame) {
        return { ok: false, submitted: false, reason: '未检测到口语评测框架(页面可能加载超时)' }
      }

      if (!assessFrame.challengeActive) {
        if (!settings.autoSwitchChallenge) {
          return {
            ok: false,
            fatal: true,
            submitted: false,
            reason: '当前未处于「挑战」模式，请先手动切换或在设置中开启自动切换挑战模式',
          }
        }
        let swRes = null
        try {
          swRes = await sendFrameCommand(assessFrame, 'CMD_SWITCH_CHALLENGE', {}, 5000)
        } catch (err) {
          return { ok: false, submitted: false, reason: `切换到「挑战」标签失败: ${String(err?.message || err)}` }
        }
        if (isAborted() || swRes?.aborted) return { ok: false, aborted: true, submitted: false, reason: '已手动停止' }
        if (swRes?.clicked) {
          addLog(`已切换到「${swRes.label || '挑战'}」模式`)
          const switchedOk = await waitForCondition(
            () => {
              const af = pickFrameByRole('assessment', { expectedLevelId: resolvedLevelId })
              return af && (af.challengeActive || af.hasSpeakingStart) ? af : null
            },
            10000,
            isAborted,
          )
          if (isAborted()) return { ok: false, aborted: true, submitted: false, reason: '已手动停止' }
          if (!switchedOk) {
            return { ok: false, submitted: false, reason: '等待口语「挑战」界面加载超时' }
          }
          assessFrame = switchedOk
        } else if (swRes && swRes.found && !swRes.alreadyActive) {
          return { ok: false, submitted: false, reason: '未能切换到口语「挑战」标签' }
        }
      }

      const readyFrame = await waitForCondition(
        () => {
          const af = pickFrameByRole('assessment', { expectedLevelId: resolvedLevelId })
          if (!af) return null
          if (af.hasSpeakingStart || af.hasSpeakingStop) return af
          return null
        },
        15000,
        isAborted,
      )
      if (isAborted()) return { ok: false, aborted: true, submitted: false, reason: '已手动停止' }
      if (readyFrame) assessFrame = readyFrame

      // 3. Arm virtual microphone inside unified try/finally bound strictly to preparedFrame (M3/H1/H7)
      let submitCtx = null
      const preparedFrame = assessFrame
      state.armedFrames.set(preparedFrame.frameId, preparedFrame)
      try {
        setStatus(`正在装载 ${resolvedAssets.turns.length} 段口语虚拟音轨...`, 'running')
        let prepRes
        try {
          prepRes = await sendFrameCommand(
            preparedFrame,
            'CMD_MIC_PREPARE',
            {
              turns: resolvedAssets.turns,
              leadWaitMs: 650,
              tailPadMs: 420,
            },
            35000,
          )
        } catch (err) {
          if (isAborted()) return { ok: false, aborted: true, submitted: false, reason: '已手动停止' }
          return { ok: false, submitted: false, reason: `虚拟麦克风装载失败: ${String(err?.message || err)}` }
        }
        if (isAborted() || prepRes?.aborted) {
          return { ok: false, aborted: true, submitted: false, reason: '已手动停止' }
        }
        if (!prepRes?.ok || !prepRes.queuedTurns) {
          if (prepRes?.decodeFailed) {
            for (const turn of resolvedAssets.turns) {
              for (const clip of turn.clips || []) {
                if (clip.cacheKey) audioManager.evictCacheKey(clip.cacheKey)
              }
            }
          }
          return { ok: false, submitted: false, reason: prepRes?.error || '虚拟麦克风未能装载有效音轨' }
        }

        const expectedTurns = prepRes.queuedTurns
        const decodedTurnDurationsMs = Array.isArray(prepRes.turnDurationsMs) ? prepRes.turnDurationsMs : []
        addLog(
          `音轨就绪: ${expectedTurns} 段 (${Math.round((prepRes.totalDurationMs || 0) / 100) / 10}s${
            plan.showtype ? ` · ${plan.showtype}` : ''
          })`,
        )

        // 4. Snapshot baselines — require valid baseline response before clicking start (H1/H5/M1)
        let preStatusRes = null
        try {
          preStatusRes = await sendFrameCommand(preparedFrame, 'CMD_MIC_STATUS', {}, 5000)
        } catch {
          preStatusRes = null
        }
        if (isAborted() || preStatusRes?.aborted) {
          return { ok: false, aborted: true, submitted: false, reason: '已手动停止' }
        }
        if (!preStatusRes?.ok || !preStatusRes.mic) {
          return { ok: false, submitted: false, reason: '未能获取评测页基线状态，已中止以防误判旧成绩或误录真实麦克风' }
        }
        let lastGum = preStatusRes.mic.gumCalls || 0
        let lastPlays = preStatusRes.mic.plays || 0
        const preInlineReportSig = String(preStatusRes.reportSig || '')
        const preStandaloneSig = makeStandaloneReportSig(parseReportText(document.body?.innerText || ''))
        submitCtx = {
          submitAt: Date.now(),
          expectedLevelId: resolvedLevelId,
          preExistingReportSigs: snapshotReportState(),
        }
        state.activeSubmit = submitCtx
        state.lastReport = null

        if (isAborted()) return { ok: false, aborted: true, submitted: false, reason: '已手动停止' }

        if (preStatusRes.dom?.hasStopBtn && !preStatusRes.mic?.hasAttachedStream) {
          return {
            ok: false,
            fatal: true,
            submitted: false,
            reason: '页面已处于真实麦克风录音中，未绑定虚拟音轨，已中止以防误录',
          }
        }

        onBeforeSubmit?.()

        const startClick = await sendFrameCommand(preparedFrame, 'CMD_SPEAKING_CLICK', { action: 'start' }, 6000)
        if (isAborted() || startClick?.aborted) {
          return { ok: false, aborted: true, submitted: Boolean(startClick?.clicked), reason: '已手动停止' }
        }
        if (!startClick?.clicked && !preStatusRes.dom?.hasStopBtn) {
          return { ok: false, submitted: false, reason: '未找到「开始挑战」按钮' }
        }
        addLog(`已点击「${startClick?.label || '开始挑战'}」，进入口语作答`)

        let lastSkipAt = 0
        let earlyReport = null

        // 5. Execute each speaking turn
        for (let turnIdx = 0; turnIdx < expectedTurns; turnIdx += 1) {
          if (isAborted()) return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
          setStatus(`口语第 ${turnIdx + 1}/${expectedTurns} 段: 等待开麦...`, 'running')

          // 5a. Wait for recording start (getUserMedia call, active playback, or attached reused stream)
          const startTimeoutMs = turnIdx === 0 ? 75000 : 55000
          const startDeadline = Date.now() + startTimeoutMs
          let stopWithoutGumSince = 0
          let manualPlayTriggered = false
          let turnStarted = false
          let latestStatus = null

          while (Date.now() < startDeadline) {
            if (isAborted()) return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
            const fresh = checkAnyFreshReport(submitCtx, resolvedLevelId, preStandaloneSig, true)
            if (fresh && fresh.score !== null) {
              earlyReport = fresh
              break
            }

            const af = pickFrameByRole('assessment', { expectedLevelId: resolvedLevelId }) || assessFrame
            const stRes = await sendFrameCommand(af, 'CMD_MIC_STATUS', {}, 4000).catch(() => null)
            if (isAborted() || stRes?.aborted) {
              return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
            }
            if (!stRes?.ok) {
              await sleep(350)
              continue
            }
            assessFrame = af
            latestStatus = stRes
            const mic = stRes.mic || {}
            const dom = stRes.dom || {}

            if (dom.hasSkipBtn && Date.now() - lastSkipAt >= 900) {
              const sk = await sendFrameCommand(assessFrame, 'CMD_SPEAKING_CLICK', { action: 'skip' }, 3000).catch(() => null)
              if (isAborted() || sk?.aborted) return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
              if (sk?.clicked) {
                lastSkipAt = Date.now()
                addLog('已跳过提示/示范音频')
              }
            }

            if ((mic.plays || 0) > lastPlays || mic.playing || (mic.gumCalls || 0) > lastGum) {
              turnStarted = true
              break
            }

            if (dom.hasStopBtn && !mic.playing && (mic.queued || 0) > 0 && !manualPlayTriggered) {
              if (!stopWithoutGumSince) stopWithoutGumSince = Date.now()
              if (Date.now() - stopWithoutGumSince >= 2200) {
                // Only push into a stream actually attached to FiF's recorder; never fake playback on an unattached channel (H4)
                if (!mic.hasAttachedStream) {
                  return {
                    ok: false,
                    fatal: true,
                    submitted: true,
                    unconfirmed: true,
                    reason: '录音器复用了未接管的原生麦克风流，已中止以防录到环境噪音',
                  }
                }
                manualPlayTriggered = true
                addLog('检测到已接管的复用录音通道，主动推送当前段音频')
                const mpRes = await sendFrameCommand(assessFrame, 'CMD_MIC_PLAY_NEXT', {}, 4000).catch(() => null)
                if (isAborted() || mpRes?.aborted) {
                  return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
                }
                if (!mpRes?.ok) {
                  return {
                    ok: false,
                    fatal: true,
                    submitted: true,
                    unconfirmed: true,
                    reason: mpRes?.error || '无法向虚拟通道推送音频',
                  }
                }
                turnStarted = true
                break
              }
            } else {
              stopWithoutGumSince = 0
            }

            await sleep(300)
          }

          if (earlyReport) break
          if (isAborted()) return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
          if (!turnStarted) {
            addLog(`第 ${turnIdx + 1} 段等待开麦超时，中止当前作答并核对状态`, 'warn')
            return {
              ok: false,
              submitted: true,
              unconfirmed: true,
              reason: `口语第 ${turnIdx + 1}/${expectedTurns} 段等待开麦超时`,
            }
          }

          // 5b. Wait for current turn playback to finish using real decoded duration + AudioContext clock (H3)
          setStatus(`口语第 ${turnIdx + 1}/${expectedTurns} 段: 正在播音录制...`, 'running')
          const decodedDurMs = Number(decodedTurnDurationsMs[turnIdx] || 0)
          const turnClips = resolvedAssets.turns[turnIdx]?.clips || []
          const fallbackHintMs = turnClips.reduce((sum, c) => sum + (Number(c.durationHintMs) || 12000), 0)
          const expectedTurnMs = Math.max(decodedDurMs, fallbackHintMs, 3000)
          const playTimeoutMs = Math.max(55000, Math.round(expectedTurnMs * 1.6) + 30000)
          const playDeadline = Date.now() + playTimeoutMs
          let suspendedSince = 0
          let lastAudioTimeSec = latestStatus?.mic?.audioTimeSec || 0
          let lastAudioAdvanceAt = Date.now()
          let playCompleted = false

          while (Date.now() < playDeadline) {
            if (isAborted()) return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
            const fresh = checkAnyFreshReport(submitCtx, resolvedLevelId, preStandaloneSig, true)
            if (fresh && fresh.score !== null) {
              earlyReport = fresh
              playCompleted = true
              break
            }

            const af = pickFrameByRole('assessment', { expectedLevelId: resolvedLevelId }) || assessFrame
            const stRes = await sendFrameCommand(af, 'CMD_MIC_STATUS', {}, 4000).catch(() => null)
            if (isAborted() || stRes?.aborted) {
              return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
            }
            if (!stRes?.ok) {
              await sleep(350)
              continue
            }
            latestStatus = stRes
            const mic = stRes.mic || {}

            if ((mic.plays || 0) > lastPlays) {
              playCompleted = true
              break
            }
            if (mic.ctxState === 'suspended') {
              if (!suspendedSince) suspendedSince = Date.now()
              if (Date.now() - suspendedSince > 3500) {
                return {
                  ok: false,
                  submitted: true,
                  fatal: true,
                  unconfirmed: true,
                  reason: '浏览器暂停了音频播放(自动播放策略限制)，请先点击页面任意处后再试',
                }
              }
            } else {
              suspendedSince = 0
            }
            if (Number.isFinite(mic.audioTimeSec) && mic.audioTimeSec > lastAudioTimeSec + 0.01) {
              lastAudioTimeSec = mic.audioTimeSec
              lastAudioAdvanceAt = Date.now()
            }
            // Only consider playback stuck if we are past the clip's expected end AND AudioContext clock stopped advancing
            const pastExpectedEnd = mic.clipExpectedEndAt > 0 && Date.now() > mic.clipExpectedEndAt + 12000
            const clockStalled = mic.playing && Date.now() - lastAudioAdvanceAt > 20000
            if (pastExpectedEnd && clockStalled) {
              return {
                ok: false,
                submitted: true,
                unconfirmed: true,
                reason: `口语第 ${turnIdx + 1}/${expectedTurns} 段音频时钟停滞，已中止以防残缺提交`,
              }
            }
            await sleep(300)
          }

          if (earlyReport) break
          if (isAborted()) return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
          if (!playCompleted) {
            return {
              ok: false,
              submitted: true,
              unconfirmed: true,
              reason: `口语第 ${turnIdx + 1}/${expectedTurns} 段播音超时未完成`,
            }
          }

          // 5c. Click 「结束录音」 cleanly after tail padding
          const okTail = await waitCancelable(450, isAborted)
          if (!okTail) return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }

          const stopClick = await sendFrameCommand(assessFrame, 'CMD_SPEAKING_CLICK', { action: 'stop' }, 4000).catch(
            () => null,
          )
          if (isAborted() || stopClick?.aborted) {
            return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
          }
          const postSt = await sendFrameCommand(assessFrame, 'CMD_MIC_STATUS', {}, 3000).catch(() => latestStatus)
          if (isAborted() || postSt?.aborted) {
            return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
          }
          lastPlays = Math.max(lastPlays, postSt?.mic?.plays || 0)
          lastGum = Math.max(lastGum, postSt?.mic?.gumCalls || 0)
          addLog(
            `口语第 ${turnIdx + 1}/${expectedTurns} 段已完成${stopClick?.clicked ? ` (${stopClick.label})` : ''}`,
          )
        }

        if (isAborted()) return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }

        // 6. Wait for scoreboard (dubbingScene / report frame / fresh inline assessment result) or server fallback
        setStatus('口语录音已完成，等待 AI 评分...', 'running')
        let report = earlyReport
        const scoreStartAt = Date.now()
        const scoreDeadline = scoreStartAt + 48000
        let lastServerPollAt = 0
        let serverScore = null

        while (!report && Date.now() < scoreDeadline) {
          if (isAborted()) return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
          const candReport = checkAnyFreshReport(submitCtx, resolvedLevelId, preStandaloneSig, true)
          if (candReport && candReport.score !== null) {
            report = candReport
            break
          }

          // Check inline assessment dialog strictly against preInlineReportSig baseline (M1)
          const af = pickFrameByRole('assessment', { expectedLevelId: resolvedLevelId })
          if (af) {
            const inlineRes = await sendFrameCommand(af, 'CMD_READ_REPORT', {}, 3000).catch(() => null)
            if (isAborted() || inlineRes?.aborted) {
              return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
            }
            if (
              inlineRes?.ok &&
              inlineRes.report?.hasReport &&
              inlineRes.report.score !== null &&
              inlineRes.reportSig &&
              inlineRes.reportSig !== preInlineReportSig
            ) {
              report = inlineRes.report
              break
            }
          }

          const elapsed = Date.now() - scoreStartAt
          const onDubbingPage = /dubbingScene/i.test(window.location.href)
          if (allowServerFallback && resolvedUnitId && (onDubbingPage || elapsed >= 10000) && Date.now() - lastServerPollAt >= 3500) {
            lastServerPollAt = Date.now()
            const s = await fetchServerLevelScore(resolvedUnitId, resolvedTaskId, resolvedLevelId)
            if (isAborted()) return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }
            if (s !== null) {
              serverScore = s
              const scoreChanged = initialScore === null || s > initialScore || (initialScore === 0 && s > 0)
              if (scoreChanged) {
                report = {
                  hasReport: true,
                  score: s,
                  rawScore: null,
                  passed: s >= 60,
                }
                break
              }
            }
          }
          await sleep(350)
        }

        if (isAborted()) return { ok: false, aborted: true, submitted: true, reason: '已手动停止' }

        if (!report && allowServerFallback && serverScore !== null && (initialScore === null || serverScore > initialScore)) {
          report = { hasReport: true, score: serverScore, rawScore: null, passed: serverScore >= 60 }
        }
        if (!report || report.score === null) {
          const reason = '口语录音已提交但等待评分超时，为防重复作答已停止重试'
          addLog(reason, 'warn')
          setStatus(reason, 'warn')
          return { ok: false, submitted: true, unconfirmed: true, score: null, reason }
        }

        const finalScore = report.score
        const scoreText = `${finalScore} 分`
        const passed = report.passed !== false && finalScore >= 60
        addLog(`口语得分: ${scoreText}${passed ? '' : ' (未通过)'}`, passed ? 'ok' : 'warn')
        setStatus(`口语完成 (${scoreText})`, passed ? 'ok' : 'warn')
        return {
          ok: passed,
          submitted: true,
          score: finalScore,
          rawScore: report.rawScore || null,
          reason: scoreText,
        }
      } finally {
        // Always reset the exact preparedFrame when this run still owns it (never reset a newer frame instead, H1/H7/M3)
        if (isCurrentRun()) {
          sendFrameCommand(preparedFrame, 'CMD_MIC_RESET', {}, 2500).catch(() => {})
          state.armedFrames.delete(preparedFrame.frameId)
        }
        if (submitCtx && state.activeSubmit === submitCtx) state.activeSubmit = null
      }
    }

    // ---- Task Scanner (AI Tasks + optional 自主学习) ----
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

    async function scanAllTasks() {
      if (state.busy) return { ok: false, aborted: false }
      state.busy = true
      state.aborted = false
      const runToken = ++state.activeRunToken
      const isCurrentRun = () => state.activeRunToken === runToken
      const isAborted = () => state.aborted || !isCurrentRun()
      const includeSelf = Boolean(state.settings.includeSelfStudy)
      setStatus(includeSelf ? '正在扫描 AI 任务与自主学习课程...' : '正在扫描进行中的 AI 任务...', 'running')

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
          if (isCurrentRun()) setStatus('已停止扫描', 'warn')
          return { ok: false, aborted: true }
        }

        const rawLevels = []
        for (let i = 0; i < allTasks.length; i += 1) {
          if (isAborted()) break
          const task = allTasks[i]
          setStatus(`正在读取 AI 任务 (${i + 1}/${allTasks.length}): ${task.taskName}`, 'running')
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
                sourceType: 'ai',
                taskId: task.taskId,
                taskName: task.taskName,
                unitId: unit.unitId,
                unitName: unit.unitName,
                ...lvl,
              })
            }
          }
        }

        let hasSelfTasks = false
        if (includeSelf && !isAborted()) {
          setStatus('正在读取自主学习课程...', 'running')
          try {
            const selfBody = await apiRequest(api.selfTasks, {
              method: 'POST',
              form: { userId: user.userId },
            })
            const selfUnits = normalizeSelfTaskUnits(selfBody)
            if (selfUnits.length) hasSelfTasks = true
            for (const unit of selfUnits) {
              if (isAborted()) break
              const unitBody = await apiRequest(api.unitInfo(unit.unitId, 0), { method: 'GET' })
              const levels = normalizeUnitLevels(unitBody)
              for (const lvl of levels) {
                rawLevels.push({
                  sourceType: 'self',
                  taskId: '0',
                  taskName: '自主学习',
                  unitId: unit.unitId,
                  unitName: unit.unitName,
                  ...lvl,
                })
              }
            }
          } catch (err) {
            if (isCurrentRun()) addLog(`读取自主学习课程失败: ${String(err?.message || err)}`, 'warn')
          }
        }

        if (isAborted()) {
          if (isCurrentRun()) setStatus('已停止扫描', 'warn')
          return { ok: false, aborted: true }
        }

        const taskListForUi = [...allTasks]
        if (hasSelfTasks) {
          taskListForUi.push({ taskId: '0', taskName: '自主学习课程' })
        }
        state.tasks = taskListForUi
        if (state.selectedTaskId !== 'all' && !taskListForUi.some((t) => t.taskId === state.selectedTaskId)) {
          state.selectedTaskId = 'all'
        }

        if (!rawLevels.length) {
          state.scannedLevels = []
          addLog('未发现待处理的任务关卡', 'warn')
          setStatus('没有进行中的任务关卡', 'warn')
          return { ok: true, aborted: false }
        }

        setStatus(`正在识别 ${rawLevels.length} 个关卡题型与音频...`, 'running')
        let checked = 0
        const classified = await mapWithConcurrency(rawLevels, 4, async (lvl) => {
          if (isAborted()) {
            return { ...lvl, kind: 'other', hasAnswers: false, hasSpeakingPlan: false, questionCount: 0 }
          }
          try {
            const infoBody = await fetchLevelInfo(lvl.levelId)
            const picked = pickChallengeMode(infoBody)
            const kind = classifyLevel(lvl.levelName, picked?.qcontent, picked?.showtype)
            const parsedAns = kind === 'listening' ? answersFromLevelInfo(infoBody, lvl.levelId) : null
            const speakPlan = kind === 'speaking' ? speakingPlanFromLevelInfo(infoBody, lvl.levelId, lvl.levelName) : null
            checked += 1
            if (isCurrentRun() && (checked % 4 === 0 || checked === rawLevels.length)) {
              setStatus(`正在识别题型 (${checked}/${rawLevels.length})...`, 'running')
            }
            return {
              ...lvl,
              kind,
              showtype: String(picked?.showtype || ''),
              hasAnswers: Boolean(parsedAns?.answers?.length && parsedAns.isChallengeMode !== false),
              questionCount: parsedAns?.totalQuestions || 0,
              hasSpeakingPlan: Boolean(speakPlan?.supported),
              turnCount: speakPlan?.totalTurns || 0,
              clipCount: speakPlan?.totalClips || 0,
              allHaveOfficialAudio: Boolean(speakPlan?.allHaveOfficialAudio),
              unsupportedReason: speakPlan?.unsupportedReason || '',
            }
          } catch {
            checked += 1
            return {
              ...lvl,
              kind: classifyLevel(lvl.levelName, null),
              showtype: '',
              hasAnswers: false,
              hasSpeakingPlan: false,
              questionCount: 0,
              turnCount: 0,
              clipCount: 0,
            }
          }
        })

        if (isAborted()) {
          if (isCurrentRun()) setStatus('已停止扫描', 'warn')
          return { ok: false, aborted: true }
        }

        state.scannedLevels = classified
        const listenCount = classified.filter((l) => l.kind === 'listening' && l.hasAnswers).length
        const speakCount = classified.filter((l) => l.kind === 'speaking' && l.hasSpeakingPlan).length
        const otherCount = classified.length - listenCount - speakCount
        addLog(
          `扫描完成: 听力 ${listenCount} 关 · 口语 ${speakCount} 关${otherCount ? ` · 其余 ${otherCount} 关` : ''}`,
          'ok',
        )
        setStatus(`扫描完成: 听力 ${listenCount} 关 + 口语 ${speakCount} 关`, 'ok')
        return { ok: true, aborted: false }
      } catch (err) {
        if (isCurrentRun()) {
          const msg = String(err?.message || err)
          addLog(`扫描失败: ${msg}`, 'error')
          setStatus(msg, 'error')
        }
        return { ok: false, aborted: isAborted() }
      } finally {
        if (isCurrentRun()) {
          state.busy = false
          render()
        }
      }
    }

    // ---- Unified Batch Executor (Listening + Speaking + High-Score Retries + Composite Identity) ----
    function isSameLevelContext(urlParams, item) {
      if (!urlParams?.levelId || urlParams.levelId !== item.levelId) return false
      if (item.unitId && urlParams.unitId !== item.unitId) return false
      const pageTaskId = String(urlParams.taskId || '0')
      const itemTaskId = String(item.taskId || '0')
      if (pageTaskId !== itemTaskId) return false
      return true
    }

    function navigateToLevel(userId, item, runToken) {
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
          if (!state.aborted && state.activeRunToken === runToken) window.location.reload()
        }, 120)
      }
    }

    function finishBatchMessage(run) {
      const sum = summarizeBatchRun(run)
      const doneMsg = `挂机完成: 成功 ${sum.done} / 跳过 ${sum.skipped} / 失败 ${sum.failed}${
        sum.avgScore !== null ? ` (均分 ${sum.avgScore})` : ''
      }`
      addLog(doneMsg, sum.failed ? 'warn' : 'ok')
      setStatus(doneMsg, sum.failed ? 'warn' : 'ok')
    }

    async function executeBatchLoop(runToken, expectedRunId) {
      const isCurrentRun = () => state.activeRunToken === runToken
      const isSameBatch = () => isCurrentRun() && state.batchRun?.runId === expectedRunId
      const isAborted = () => state.aborted || !isSameBatch()
      const abortCtrl = createRunAbortController()
      state.busy = true
      render()

      try {
        while (!isAborted()) {
          let run = state.batchRun
          if (!isBatchRunActiveForTab(run, tabId) || run.runId !== expectedRunId) break
          const item = run.items[run.currentIndex]
          if (!item) break

          const currentParams = parseUrlQueryParams(window.location.href)
          const onDubbingPage = /dubbingScene/i.test(window.location.href)

          // H6: Handle pending submitAttempted BEFORE navigation so full-page redirects to dubbingScene feed into retry state machine
          if (item.submitAttempted) {
            addLog(`检测到「${item.levelName}」此前已提交，先核对成绩...`, 'warn')
            let verifiedScore = null
            let verifiedPassed = null
            let confirmedFresh = false

            if (onDubbingPage && isSameLevelContext(currentParams, item)) {
              const pageRep = parseReportText(document.body?.innerText || '')
              if (pageRep.hasReport && pageRep.score !== null) {
                verifiedScore = pageRep.score
                verifiedPassed = pageRep.passed
                confirmedFresh = true
              }
            }

            if (!confirmedFresh) {
              const baselineBest = typeof item.bestScore === 'number' ? item.bestScore : item.initialScore
              for (let poll = 0; poll < 3 && !isAborted(); poll += 1) {
                const s = await fetchServerLevelScore(item.unitId, item.taskId, item.levelId)
                if (isAborted()) return
                if (s !== null) {
                  verifiedScore = s
                  // Server only reflects a confirmed fresh result when score improved over prior bestScore (H5/H6)
                  if (baselineBest === null || s > baselineBest) {
                    confirmedFresh = true
                    break
                  }
                }
                if (poll < 2) {
                  const okWait = await waitCancelable(1800, isAborted)
                  if (!okWait) return
                }
              }
            }

            if (!isSameBatch() || state.batchRun?.status !== 'running') return

            if (item.kind === 'speaking') {
              const outcome = confirmedFresh && verifiedScore !== null
                ? {
                    ok: verifiedPassed !== false && verifiedScore >= 60,
                    submitted: true,
                    score: verifiedScore,
                    reason: `恢复确认得分 ${verifiedScore} 分`,
                  }
                : {
                    ok: false,
                    submitted: true,
                    unconfirmed: true,
                    score: null,
                    reason: '提交期间页面刷新且未确认新评分，为防重复作答已跳过',
                  }
              run = recordSpeakingAttempt(state.batchRun, outcome, Date.now())
            } else {
              const effectiveTarget = Math.min(100, run.settings.targetScore)
              const outcome =
                verifiedScore !== null && verifiedScore >= effectiveTarget
                  ? { ok: true, score: verifiedScore, reason: `已确认达标 (${verifiedScore} 分)` }
                  : {
                      ok: false,
                      score: verifiedScore,
                      fatal: true,
                      reason: '提交期间页面刷新，未确认达标；为防重复作答已跳过',
                    }
              run = completeCurrentBatchItem(state.batchRun, outcome, Date.now())
            }

            if (!isSameBatch()) return
            persistBatchRun(run)
            const updatedItem = run.items[state.batchRun.currentIndex] || run.items.find((x) => x.levelId === item.levelId)
            addLog(`关卡「${item.levelName}」恢复核对: ${updatedItem?.reason || '已更新'}`, 'info')
            if (run.status !== 'running') {
              finishBatchMessage(run)
              return
            }
            continue
          }

          // M7: Match composite (taskId, unitId, levelId) before executing on current page
          if (!isSameLevelContext(currentParams, item) || item.needsReload || onDubbingPage) {
            const clearedItems = run.items.map((it, idx) =>
              idx === run.currentIndex ? { ...it, needsReload: false } : it,
            )
            run = { ...run, items: clearedItems, updatedAt: Date.now() }
            if (!isSameBatch()) return
            persistBatchRun(run)
            setStatus(`正在跳转到: ${item.levelName}...`, 'running')
            addLog(`跳转关卡: ${item.unitName} / ${item.levelName}`)
            navigateToLevel(run.userId, item, runToken)
            return
          }

          run = markCurrentItemRunning(run, Date.now())
          persistBatchRun(run)
          const kindTag = item.kind === 'speaking' ? '口语' : '听力'
          const attemptHint = item.kind === 'speaking' && item.attempts > 0 ? ` (第 ${item.attempts + 1} 次冲刺)` : ''
          addLog(`开始[${kindTag}]: ${item.unitName} / ${item.levelName}${attemptHint}`)

          const onBeforeSubmit = () => {
            if (isSameBatch() && state.batchRun) {
              persistBatchRun(markCurrentItemSubmitAttempted(state.batchRun, Date.now()))
            }
          }

          let outcome
          try {
            if (item.kind === 'speaking') {
              outcome = await solveSpeakingLevel({
                expectedLevelId: item.levelId,
                unitId: item.unitId,
                taskId: item.taskId,
                initialScore: item.bestScore,
                runToken,
                abortSignal: abortCtrl?.signal || null,
                onBeforeSubmit,
              })
            } else {
              outcome = await solveListeningLevel({
                mode: run.settings.autoSubmit ? 'submit' : 'fill',
                expectedLevelId: item.levelId,
                unitId: item.unitId,
                taskId: item.taskId,
                runToken,
                onBeforeSubmit,
              })
            }
          } catch (err) {
            outcome = { ok: false, reason: String(err?.message || err) }
          }

          // H7: Never mutate shared batchRun if a newer run has already superseded this token/runId
          if (!isSameBatch()) return

          if (outcome?.aborted || state.aborted) {
            persistBatchRun(stopBatchRun(state.batchRun, Date.now()))
            setStatus('挂机任务已停止', 'warn')
            return
          }

          if (item.kind === 'speaking') {
            run = recordSpeakingAttempt(state.batchRun, outcome, Date.now())
          } else {
            run = completeCurrentBatchItem(state.batchRun, outcome, Date.now())
          }
          persistBatchRun(run)

          if (run.status !== 'running') {
            finishBatchMessage(run)
            return
          }

          const nextItem = run.items[run.currentIndex]
          const isRetrySame = nextItem && nextItem.levelId === item.levelId && nextItem.needsReload
          const gapSec = run.settings.betweenLevelsDelaySec
          if (gapSec > 0) {
            const okWait = await waitCancelable(gapSec * 1000, isAborted, (sec) => {
              if (isSameBatch()) {
                setStatus(
                  isRetrySame ? `分数未达目标，${sec} 秒后重试本关...` : `本关已结束，${sec} 秒后进入下一关...`,
                  'running',
                )
              }
            })
            if (!okWait) {
              if (isSameBatch()) {
                persistBatchRun(stopBatchRun(state.batchRun, Date.now()))
                setStatus('挂机任务已停止', 'warn')
              }
              return
            }
          }
        }
      } finally {
        if (isCurrentRun()) {
          state.busy = false
          render()
        }
      }
    }

    async function startUnifiedAutoRun({ forceRescan = false, useAllTasks = false } = {}) {
      if (state.busy) return
      if (useAllTasks) state.selectedTaskId = 'all'
      if (forceRescan || !state.scannedLevels.length) {
        const scanRes = await scanAllTasks()
        if (!scanRes?.ok || scanRes.aborted || state.aborted || !state.scannedLevels.length) return
      }
      if (state.busy) return
      state.busy = true
      state.aborted = false
      state.activeTab = 'batch'
      const runToken = ++state.activeRunToken
      const isCurrentRun = () => state.activeRunToken === runToken
      const isAborted = () => state.aborted || !isCurrentRun()
      render()

      const filtered =
        state.selectedTaskId === 'all'
          ? state.scannedLevels
          : state.scannedLevels.filter((l) => l.taskId === state.selectedTaskId)

      const items = buildBatchItems(filtered, state.settings.targetScore)
      const pendingCount = items.filter((i) => i.status === 'pending').length
      if (!pendingCount) {
        if (isCurrentRun()) {
          state.busy = false
          const msg = `当前筛选下全部关卡均已达到 ${state.settings.targetScore} 分目标(可调高目标分数阈值)`
          addLog(msg, 'ok')
          setStatus(msg, 'ok')
        }
        return
      }

      let user
      try {
        user = await resolveUserInfo()
      } catch (err) {
        if (isCurrentRun()) {
          state.busy = false
          setStatus(String(err?.message || err), 'error')
        }
        return
      }

      if (isAborted()) {
        if (isCurrentRun()) {
          state.busy = false
          setStatus('已停止', 'warn')
        }
        return
      }

      const listenPending = items.filter((i) => i.status === 'pending' && i.kind === 'listening').length
      const speakPending = items.filter((i) => i.status === 'pending' && i.kind === 'speaking').length
      const run = createBatchRun({
        tabId,
        userId: user.userId,
        items,
        settings: state.settings,
        now: Date.now(),
      })
      persistBatchRun(run)
      addLog(`一键挂机已启动: 听力 ${listenPending} 关 + 口语 ${speakPending} 关 (目标 ≥${state.settings.targetScore} 分)`)
      executeBatchLoop(runToken, run.runId)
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

    async function handleSingleListeningAction(mode) {
      if (state.busy) return
      state.busy = true
      state.aborted = false
      const runToken = ++state.activeRunToken
      const isCurrentRun = () => state.activeRunToken === runToken
      render()
      try {
        const urlParams = parseUrlQueryParams(window.location.href)
        const outcome = await solveListeningLevel({
          mode,
          expectedLevelId: urlParams.levelId || state.currentLevelId,
          unitId: urlParams.unitId,
          taskId: urlParams.taskId,
          runToken,
        })
        if (isCurrentRun() && outcome && !outcome.ok && !outcome.aborted) {
          const msg = outcome.reason || '听力操作未完成'
          addLog(msg, 'warn')
          setStatus(msg, 'warn')
        }
      } catch (err) {
        if (isCurrentRun()) {
          const msg = String(err?.message || err)
          addLog(msg, 'error')
          setStatus(msg, 'error')
        }
      } finally {
        if (isCurrentRun()) {
          state.busy = false
          render()
        }
      }
    }

    async function handleSingleSpeakingAction() {
      if (state.busy) return
      state.busy = true
      state.aborted = false
      const runToken = ++state.activeRunToken
      const isCurrentRun = () => state.activeRunToken === runToken
      const abortCtrl = createRunAbortController()
      render()
      try {
        const urlParams = parseUrlQueryParams(window.location.href)
        const lid = urlParams.levelId || state.currentLevelId
        const tid = urlParams.taskId || '0'
        // Fetch baseline server score before single-level speaking so historical score is never mistaken for fresh result (#4a)
        const baselineScore = urlParams.unitId && lid ? await fetchServerLevelScore(urlParams.unitId, tid, lid) : null
        if (!isCurrentRun() || state.aborted) return
        const outcome = await solveSpeakingLevel({
          expectedLevelId: lid,
          unitId: urlParams.unitId,
          taskId: tid,
          initialScore: baselineScore,
          allowServerFallback: baselineScore !== null,
          runToken,
          abortSignal: abortCtrl?.signal || null,
        })
        if (isCurrentRun() && outcome && !outcome.ok && !outcome.aborted) {
          const msg = outcome.reason || '口语作答未完成'
          addLog(msg, 'warn')
          setStatus(msg, 'warn')
        }
      } catch (err) {
        if (isCurrentRun()) {
          const msg = String(err?.message || err)
          addLog(msg, 'error')
          setStatus(msg, 'error')
        }
      } finally {
        if (isCurrentRun()) {
          state.busy = false
          render()
        }
      }
    }

    async function handleRefreshCurrent() {
      if (state.busy) return
      state.busy = true
      const runToken = ++state.activeRunToken
      const isCurrentRun = () => state.activeRunToken === runToken
      render()
      try {
        const loaded = await loadCurrentLevelData({ forceRefresh: true })
        if (!isCurrentRun()) return
        if (loaded.kind === 'listening') {
          addLog(`已刷新听力答案 (${loaded.answersInfo.totalQuestions} 题)`, 'ok')
          setStatus(`已加载 ${loaded.answersInfo.totalQuestions} 道听力题答案`, 'ok')
        } else if (loaded.kind === 'speaking') {
          const p = loaded.speakingPlan
          addLog(`已识别口语关卡 (${p.totalTurns} 段/${p.totalClips} 句)`, 'ok')
          setStatus(`已识别口语 (${p.totalTurns} 段${p.allHaveOfficialAudio ? '·含原音' : ''})`, 'ok')
        }
      } catch (err) {
        if (isCurrentRun()) {
          const msg = String(err?.message || err)
          addLog(msg, 'error')
          setStatus(msg, 'error')
        }
      } finally {
        if (isCurrentRun()) {
          state.busy = false
          render()
        }
      }
    }

    // ---- Closed Shadow DOM Floating Panel (H8 defense-in-depth) ----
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
        width: 364px; max-height: 84vh;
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
      .hero-btn {
        width: 100%; padding: 10px 12px; border-radius: 10px; border: none;
        background: linear-gradient(135deg, #2563eb, #1d4ed8); color: #fff;
        font-size: 13px; font-weight: 700; cursor: pointer;
        box-shadow: 0 4px 12px rgba(37, 99, 235, 0.25);
      }
      .hero-btn:hover:not(:disabled) { filter: brightness(1.06); }
      .hero-btn:disabled { opacity: 0.55; cursor: not-allowed; }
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
        max-height: 144px; overflow-y: auto;
      }
      .ans-chip {
        padding: 4px 6px; border-radius: 6px; background: #fff;
        border: 1px solid #dbeafe; text-align: center; font-size: 12px; font-weight: 600;
        color: #1e40af;
      }
      .ans-chip.miss { border-color: #fecaca; color: #b91c1c; background: #fef2f2; }
      .speak-card {
        padding: 8px 10px; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px;
        display: flex; flex-direction: column; gap: 4px; color: #166534; font-size: 12px;
      }
      .empty {
        padding: 12px; text-align: center; color: #64748b;
        background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 8px; font-size: 12px;
      }
      .select, .num-input, .text-input {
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
      .q-title { font-weight: 600; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 4px; }
      .q-sub { font-size: 11px; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .kind-tag {
        display: inline-block; padding: 0 5px; border-radius: 4px; font-size: 10.5px; font-weight: 700; flex-shrink: 0;
      }
      .kind-tag.listening { background: #e0f2fe; color: #0369a1; }
      .kind-tag.speaking { background: #dcfce7; color: #15803d; }
      .kind-tag.other { background: #f1f5f9; color: #64748b; }
      .badge {
        padding: 2px 6px; border-radius: 999px; font-size: 11px; font-weight: 600; flex-shrink: 0;
        background: #f1f5f9; color: #475569;
      }
      .badge.pending { background: #eff6ff; color: #1d4ed8; }
      .badge.running { background: #dbeafe; color: #1e40af; }
      .badge.done { background: #ecfdf5; color: #047857; }
      .badge.skipped { background: #fffbeb; color: #b45309; }
      .badge.failed { background: #fef2f2; color: #b91c1c; }
      .sec-title {
        font-size: 11.5px; font-weight: 700; color: #475569;
        padding-top: 4px; border-top: 1px solid #e2e8f0;
      }
      .sec-title:first-child { border-top: none; padding-top: 0; }
      .field { display: flex; flex-direction: column; gap: 4px; }
      .field label { font-size: 12px; color: #334155; font-weight: 600; }
      .field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .key-row { display: flex; gap: 6px; align-items: center; }
      .key-row .text-input { flex: 1; }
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
      const maxX = Math.max(12, window.innerWidth - 376)
      const maxY = Math.max(12, window.innerHeight - 120)
      if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
        return {
          left: Math.min(maxX, Math.max(8, saved.left)),
          top: Math.min(maxY, Math.max(8, saved.top)),
        }
      }
      return { left: Math.max(12, window.innerWidth - 388), top: 72 }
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
      panelHost.id = 'fif-oral-helper-root'
      // Closed Shadow DOM prevents host-page scripts from inspecting panel inputs/state
      shadowRoot = panelHost.attachShadow({ mode: 'closed' })
      if (ALLOW_LOCALHOST) {
        HOST_WINDOW.__FIF_TEST_SHADOW__ = shadowRoot
      }
      document.body.appendChild(panelHost)
    }

    function renderCurrentTabHtml() {
      const auth = readLocalAuth()
      const urlParams = parseUrlQueryParams(window.location.href)
      const lid = urlParams.levelId || state.currentLevelId || ''
      const standaloneListen = detectFrameRole(window.location.href, document, true) === 'listen'
      const listenFrame = pickFrameByRole('listen')
      const assessFrame = pickFrameByRole('assessment')
      const qCount = standaloneListen ? findQuestionContainers(document).length : listenFrame?.questionCount || 0

      const authLabel = !auth.hasToken
        ? '未登录'
        : auth.isExpired
          ? '凭证已过期'
          : state.user?.realName || auth.loginName || '已登录'

      const ansInfo = lid && state.currentAnswersInfo?.levelId === lid ? state.currentAnswersInfo : lid ? state.answerCache[lid] : null
      const speakPlan = lid && state.currentSpeakingPlan?.levelId === lid ? state.currentSpeakingPlan : lid ? state.speakingPlanCache.get(lid) : null

      const frameLabel =
        qCount > 0
          ? `听力答题页 (${qCount} 题)`
          : assessFrame?.hasSpeakingStart || assessFrame?.hasSpeakingStop || speakPlan
            ? '口语评测页就绪'
            : lid
              ? '等待进入挑战页'
              : '首页 / 待命'

      let detailHtml = `<div class="empty">点击上方「一键挂机全刷」自动扫完所有听力+口语任务，或进入任意关卡单关执行</div>`
      let actionButtonsHtml = ''

      if (ansInfo?.answers?.length) {
        detailHtml = `<div class="answers-box">${ansInfo.answers
          .map((a) => {
            const val = a.keys.length ? a.keys.join('') : '?'
            const tip = escapeHtml(a.texts.join(' / ') || a.questionTitle || '')
            return `<div class="ans-chip${a.keys.length ? '' : ' miss'}" title="${tip}">${a.index}: ${escapeHtml(val)}</div>`
          })
          .join('')}</div>`
        actionButtonsHtml = `
          <div class="btn-row">
            <button class="btn" data-action="fill" ${state.busy ? 'disabled' : ''}>仅填涂</button>
            <button class="btn primary" data-action="submit" ${state.busy ? 'disabled' : ''}>填涂并提交</button>
          </div>
        `
      } else if (speakPlan) {
        const audioLabel = speakPlan.allHaveOfficialAudio
          ? state.settings.audioSource === 'tts' && state.settings.ttsEndpoint
            ? '外部 TTS 优先 (原音兜底)'
            : '官方原音直供 (免配置)'
          : state.settings.ttsEndpoint
            ? '外部 TTS 合成'
            : '缺少官方原音(请在设置配 TTS)'
        detailHtml = `<div class="speak-card">
          <div><strong>口语关卡</strong> · ${escapeHtml(speakPlan.showtype || '通用')} · 共 ${speakPlan.totalTurns} 段 (${speakPlan.totalClips} 句)</div>
          <div>音源: ${escapeHtml(audioLabel)}</div>
        </div>`
        actionButtonsHtml = `
          <div class="btn-row">
            <button class="btn primary" data-action="speak-current" ${state.busy || !speakPlan.supported ? 'disabled' : ''}>一键完成当前口语</button>
          </div>
        `
      }

      const isRunning = Boolean(state.busy || state.batchRun?.status === 'running')
      const heroBtnHtml = isRunning
        ? `<button class="btn danger" style="width:100%;padding:9px 12px;" data-action="stop">停止挂机 / 中止当前操作</button>`
        : `<button class="hero-btn" data-action="one-click-all">一键挂机全刷 (听力+口语 · 目标≥${state.settings.targetScore}分)</button>`

      return `
        ${heroBtnHtml}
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
        ${detailHtml}
        ${actionButtonsHtml}
        <div class="btn-row">
          <button class="btn" data-action="refresh" ${state.busy ? 'disabled' : ''}>识别当前关卡</button>
        </div>
      `
    }

    function renderBatchTabHtml() {
      const run = state.batchRun
      const isRunning = Boolean(run && run.status === 'running')
      const taskOptions = [
        '<option value="all">全部已扫描任务</option>',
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
              const kindLabel = item.kind === 'speaking' ? '口语' : item.kind === 'listening' ? '听力' : '其他'
              const pendingDetail =
                item.kind === 'speaking'
                  ? `待跑 (${item.turnCount || '?'}段)`
                  : `待跑 (${item.questionCount || '?'}题)`
              const badgeText =
                item.status === 'done'
                  ? item.finalScore !== null
                    ? `已完成 ${item.finalScore}分`
                    : '已完成'
                  : item.status === 'running'
                    ? item.attempts > 0
                      ? `冲刺中 #${item.attempts + 1}`
                      : '进行中'
                    : item.status === 'skipped'
                      ? item.reason || '已跳过'
                      : item.status === 'failed'
                        ? item.finalScore !== null
                          ? `未达标 ${item.finalScore}分`
                          : '失败'
                        : pendingDetail
              return `<div class="q-row" title="${escapeHtml(item.reason || '')}">
                <div class="q-info">
                  <div class="q-title"><span class="kind-tag ${escapeHtml(item.kind)}">${kindLabel}</span><span>${escapeHtml(item.levelName)}</span></div>
                  <div class="q-sub">${escapeHtml(item.taskName)} · ${escapeHtml(item.unitName)}</div>
                </div>
                <span class="badge ${escapeHtml(item.status)}">${escapeHtml(badgeText)}</span>
              </div>`
            })
            .join('')}</div>`
        : '<div class="empty">点击「一键挂机全刷」自动扫描并跑完所有听力+口语关卡</div>'

      return `
        <div class="btn-row">
          <button class="btn" data-action="scan" ${state.busy ? 'disabled' : ''}>扫描任务</button>
          ${
            state.busy || isRunning
              ? '<button class="btn danger" data-action="stop">停止挂机</button>'
              : '<button class="btn primary" data-action="batch-start">一键挂机全刷</button>'
          }
        </div>
        <label class="check-row">
          <input type="checkbox" data-setting="includeSelfStudy" ${state.settings.includeSelfStudy ? 'checked' : ''} />
          <span>扫描时同时包含「自主学习」课程 (默认仅 AI 任务)</span>
        </label>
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
      const hasSavedKey = Boolean(s.ttsApiKey)
      return `
        <div class="sec-title">高分与挂机范围</div>
        <div class="field-row">
          <div class="field">
            <label>目标达标分数 (1-101)</label>
            <input class="num-input" type="number" min="1" max="101" data-setting="targetScore" value="${s.targetScore}" />
          </div>
          <div class="field">
            <label>口语未达标重试次数</label>
            <input class="num-input" type="number" min="0" max="5" data-setting="maxSpeakingRetries" value="${s.maxSpeakingRetries}" />
          </div>
        </div>
        <label class="check-row">
          <input type="checkbox" data-setting="includeSelfStudy" ${s.includeSelfStudy ? 'checked' : ''} />
          <span>一键挂机包含「自主学习」课程</span>
        </label>

        <div class="sec-title">口语音源与外部 TTS (可选)</div>
        <div class="field">
          <label>口语音源策略</label>
          <select class="select" data-setting="audioSource">
            <option value="official" ${s.audioSource === 'official' ? 'selected' : ''}>官方原音优先 (免配置 · 外部TTS兜底)</option>
            <option value="tts" ${s.audioSource === 'tts' ? 'selected' : ''}>外部 TTS 优先 (原音兜底)</option>
          </select>
        </div>
        <label class="check-row">
          <input type="checkbox" data-setting="audioPerturb" ${s.audioPerturb ? 'checked' : ''} />
          <span>官方原音叠加极弱底噪与轻度声学微调</span>
        </label>
        <div class="field-row">
          <div class="field">
            <label>外部 TTS 协议</label>
            <select class="select" data-setting="ttsProtocol">
              <option value="cf-edge" ${s.ttsProtocol === 'cf-edge' ? 'selected' : ''}>Cloudflare 微软转发</option>
              <option value="openai" ${s.ttsProtocol === 'openai' ? 'selected' : ''}>OpenAI 兼容接口</option>
            </select>
          </div>
          <div class="field">
            <label>英文音色</label>
            <input class="text-input" type="text" data-setting="ttsVoice" value="${escapeHtml(s.ttsVoice)}" placeholder="en-US-AriaNeural" />
          </div>
        </div>
        <div class="field">
          <label>外部 TTS 接口地址 (留空则仅用官方原音)</label>
          <input class="text-input" type="text" data-setting="ttsEndpoint" value="${escapeHtml(s.ttsEndpoint)}" placeholder="https://xxx.workers.dev/tts" />
        </div>
        <div class="field-row">
          <div class="field">
            <label>TTS API Key ${hasSavedKey ? '(已保存)' : '(可选)'}</label>
            <div class="key-row">
              <input class="text-input" type="password" autocomplete="off" data-secret-key="ttsApiKey" value="" placeholder="${
                hasSavedKey ? '已保存，输入新值覆盖' : '无鉴权可留空'
              }" />
              ${hasSavedKey ? '<button class="icon-btn" type="button" data-action="clear-tts-key">清除</button>' : ''}
            </div>
          </div>
          <div class="field">
            <label>语速 (如 +0% / -5%)</label>
            <input class="text-input" type="text" data-setting="ttsRate" value="${escapeHtml(s.ttsRate)}" placeholder="+0%" />
          </div>
        </div>

        <div class="sec-title">听力节奏与安全保护</div>
        <div class="field-row">
          <div class="field">
            <label>听力最小间隔 (ms)</label>
            <input class="num-input" type="number" min="50" max="10000" data-setting="minClickDelayMs" value="${s.minClickDelayMs}" />
          </div>
          <div class="field">
            <label>听力最大间隔 (ms)</label>
            <input class="num-input" type="number" min="50" max="15000" data-setting="maxClickDelayMs" value="${s.maxClickDelayMs}" />
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label>提交前等待 (秒)</label>
            <input class="num-input" type="number" min="0" max="300" data-setting="preSubmitDelaySec" value="${s.preSubmitDelaySec}" />
          </div>
          <div class="field">
            <label>关卡间等待 (秒)</label>
            <input class="num-input" type="number" min="0" max="120" data-setting="betweenLevelsDelaySec" value="${s.betweenLevelsDelaySec}" />
          </div>
        </div>
        <label class="check-row">
          <input type="checkbox" data-setting="autoSwitchChallenge" ${s.autoSwitchChallenge ? 'checked' : ''} />
          <span>作答前自动切换到「挑战」模式</span>
        </label>
        <label class="check-row">
          <input type="checkbox" data-setting="autoSubmit" ${s.autoSubmit ? 'checked' : ''} />
          <span>听力批量模式下自动点击「完成」提交</span>
        </label>
        <label class="check-row">
          <input type="checkbox" data-setting="guardIncomplete" ${s.guardIncomplete ? 'checked' : ''} />
          <span>听力存在未匹配题目时禁止自动提交</span>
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
            <span>FiF 全能助手</span>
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
              <span>FiF 全能助手 (听力+口语)</span>
            </div>
            <button class="icon-btn" data-action="collapse">收起</button>
          </div>
          <div class="status-bar ${escapeHtml(state.statusTone)}">${escapeHtml(state.statusText)}</div>
          <div class="tabs">
            <button class="tab ${state.activeTab === 'current' ? 'active' : ''}" data-tab="current">当前关卡</button>
            <button class="tab ${state.activeTab === 'batch' ? 'active' : ''}" data-tab="batch">任务队列</button>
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
          } else if (act === 'one-click-all') {
            startUnifiedAutoRun({ forceRescan: true, useAllTasks: true })
          } else if (act === 'fill') {
            handleSingleListeningAction('fill')
          } else if (act === 'submit') {
            handleSingleListeningAction('submit')
          } else if (act === 'speak-current') {
            handleSingleSpeakingAction()
          } else if (act === 'refresh') {
            handleRefreshCurrent()
          } else if (act === 'stop') {
            handleStopAll()
          } else if (act === 'scan') {
            scanAllTasks()
          } else if (act === 'batch-start') {
            startUnifiedAutoRun({ forceRescan: false, useAllTasks: false })
          } else if (act === 'batch-clear') {
            persistBatchRun(null)
            addLog('已清空本次挂机队列记录')
          } else if (act === 'clear-tts-key') {
            state.settings.ttsApiKey = ''
            saveSettings()
            addLog('已清除保存的 TTS API Key')
            render({ force: true })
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

      // Write-only secret input: never renders saved key into DOM (H8)
      shadowRoot.querySelectorAll('[data-secret-key]').forEach((input) => {
        input.addEventListener('change', (e) => {
          const key = input.getAttribute('data-secret-key')
          const val = String(e.target.value || '').trim()
          if (!key || !val) return
          state.settings[key] = val
          saveSettings()
          e.target.value = ''
          addLog('已安全保存 TTS API Key')
          render({ force: true })
        })
        input.addEventListener('blur', () => {
          if (state.renderDeferred) render({ force: true })
        })
      })

      shadowRoot.querySelectorAll('[data-setting]').forEach((input) => {
        input.addEventListener('change', (e) => {
          const key = input.getAttribute('data-setting')
          if (!key) return
          if (input.type === 'checkbox') {
            state.settings[key] = Boolean(e.target.checked)
          } else if (input.type === 'number') {
            state.settings[key] = Number(e.target.value)
          } else {
            state.settings[key] = String(e.target.value || '')
          }
          saveSettings()
          if (input.type === 'checkbox' || input.tagName === 'SELECT') {
            render({ force: true })
          }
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
          state.currentSpeakingPlan = state.speakingPlanCache.get(params.levelId) || null
          state.currentLevelKind = state.currentAnswersInfo
            ? 'listening'
            : state.currentSpeakingPlan
              ? 'speaking'
              : 'unknown'
        }
      } else if (detectFrameRole(window.location.href, document, true) !== 'listen') {
        state.currentLevelId = ''
        state.currentLevelKind = 'unknown'
        state.currentAnswersInfo = null
        state.currentSpeakingPlan = null
      }
      render()
    }

    function bootTop() {
      ensurePanelMounted()
      syncUrlState()
      window.addEventListener('hashchange', syncUrlState)

      const saved = storeGet(batchStorageKey, null)
      if (isBatchRunActiveForTab(saved, tabId)) {
        state.batchRun = saved
        state.activeTab = 'batch'
        setStatus('检测到未完成的挂机队列，即将继续...', 'running')
        window.setTimeout(() => {
          if (isBatchRunActiveForTab(state.batchRun, tabId) && !state.busy) {
            state.aborted = false
            const token = ++state.activeRunToken
            executeBatchLoop(token, state.batchRun.runId)
          }
        }, 900)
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
