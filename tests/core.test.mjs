import test from 'node:test'
import assert from 'node:assert/strict'

import {
  answersFromLevelInfo,
  buildTestUrl,
  classifyLevel,
  decodeJwtPayload,
  extractUserFromToken,
  isFifAssetUrl,
  isFifOrigin,
  normalizeAnswerKeys,
  normalizeSelfTaskUnits,
  normalizeTaskList,
  normalizeTaskUnits,
  normalizeUnitLevels,
  parseReportText,
  parseTimedSlots,
  parseUrlQueryParams,
  resolveResourceUrl,
  speakingPlanFromLevelInfo,
  stripHtmlAndEntities,
} from '../src/core/fif-parser.js'

import {
  buildBatchItems,
  completeCurrentBatchItem,
  createBatchRun,
  isBatchRunActiveForTab,
  markCurrentItemRunning,
  markCurrentItemSubmitAttempted,
  normalizeSettings,
  recordSpeakingAttempt,
  stopBatchRun,
  summarizeBatchRun,
} from '../src/core/batch-state.js'

import {
  clickConfirmDialogIfPresent,
  clickSpeakingControl,
  clickSubmitButton,
  detectFrameRole,
  extractOptionKey,
  fillListeningQuestions,
  findChallengeSwitchTarget,
  inspectSpeakingDom,
  isOptionSelected,
  matchOptionInContainer,
} from '../src/core/dom-solver.js'

import {
  computePerturbationParams,
  computeSliceWindow,
  createVirtualMicController,
} from '../src/core/mic-inject.js'

import { createAudioAssetManager, isLikelyValidAudioPayload } from '../src/core/tts-client.js'

import workerDefault, {
  buildSsml,
  consumeEdgeWsAudioStream,
  decodeWsFrames,
  encodeWsFrame,
  generateSecMsGecV2,
  normalizeRate,
} from '../extras/cf-edge-tts-worker.js'

function makeFakeJwt(payload) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url')
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.sig`
}

function makeMockEl({
  tag = 'div',
  text = '',
  className = '',
  attrs = {},
  children = [],
  onClick = null,
  visible = true,
  disabled = false,
} = {}) {
  const classSet = new Set(className.split(/\s+/).filter(Boolean))
  const el = {
    tagName: tag.toUpperCase(),
    className,
    disabled,
    style: visible ? {} : { display: 'none' },
    hidden: !visible,
    _mockVisible: visible,
    _children: children,
    get textContent() {
      return text || children.map((c) => c.textContent).join(' ')
    },
    set textContent(v) {
      text = v
    },
    get innerText() {
      return this.textContent
    },
    classList: {
      contains: (c) => classSet.has(c),
      add: (c) => {
        classSet.add(c)
        el.className = [...classSet].join(' ')
      },
      remove: (c) => {
        classSet.delete(c)
        el.className = [...classSet].join(' ')
      },
    },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    getBoundingClientRect: () => (visible ? { width: 100, height: 30 } : { width: 0, height: 0 }),
    click() {
      el._clicked = (el._clicked || 0) + 1
      if (onClick) onClick(el)
    },
    querySelector(sel) {
      return el.querySelectorAll(sel)[0] || null
    },
    querySelectorAll(sel) {
      if (sel === '*') {
        const all = []
        const walkAll = (node) => {
          for (const child of node._children || []) {
            all.push(child)
            walkAll(child)
          }
        }
        walkAll(el)
        return all
      }
      const parts = sel.split(',').map((s) => s.trim())
      const matches = []
      const walk = (node) => {
        for (const child of node._children || []) {
          if (parts.some((p) => matchesSelector(child, p))) matches.push(child)
          walk(child)
        }
      }
      walk(el)
      return matches
    },
  }
  return el
}

function matchesSelector(el, sel) {
  if (sel === 'em') return el.tagName === 'EM'
  if (sel === 'a') return el.tagName === 'A'
  if (sel === 'button') return el.tagName === 'BUTTON'
  if (sel === 'span') return el.tagName === 'SPAN'
  if (sel === 'div') return el.tagName === 'DIV'
  if (sel === 'p') return el.tagName === 'P'
  if (sel === 'i') return el.tagName === 'I'
  if (sel.startsWith('.')) return el.classList.contains(sel.slice(1))
  if (sel === '[role="radio"]') return el.getAttribute('role') === 'radio'
  if (sel === '[role="checkbox"]') return el.getAttribute('role') === 'checkbox'
  if (sel === '[role="tab"]') return el.getAttribute('role') === 'tab'
  if (sel === '[role="button"]') return el.getAttribute('role') === 'button'
  if (sel === '.startBtn button' || sel === 'button.el-button--primary') {
    return el.tagName === 'BUTTON' && el.classList.contains('el-button--primary')
  }
  if (sel === '#topWrap .top_control a') return el.tagName === 'A' && el.classList.contains('top-submit')
  return false
}

test('isFifOrigin strictly validates fifedu.com subdomains', () => {
  assert.equal(isFifOrigin('https://static.fifedu.com'), true)
  assert.equal(isFifOrigin('https://moral.fifedu.com'), true)
  assert.equal(isFifOrigin('https://fifedu.com'), true)
  assert.equal(isFifOrigin('https://fifedu.com.evil.com'), false)
  assert.equal(isFifOrigin('https://evilfifedu.com'), false)
  assert.equal(isFifOrigin('http://127.0.0.1:8080', false), false)
  assert.equal(isFifOrigin('http://127.0.0.1:8080', true), true)
})

test('decodeJwtPayload & extractUserFromToken parse user and expiry', () => {
  const token = makeFakeJwt({ user_id: 'u12345', login_name: 'stu001', exp: 2000000000 })
  const payload = decodeJwtPayload(`Bearer ${token}`)
  assert.equal(payload.user_id, 'u12345')

  const active = extractUserFromToken(token, 1900000000 * 1000)
  assert.equal(active.userId, 'u12345')
  assert.equal(active.loginName, 'stu001')
  assert.equal(active.isExpired, false)

  const expired = extractUserFromToken(token, 2100000000 * 1000)
  assert.equal(expired.isExpired, true)
})

test('parseUrlQueryParams and buildTestUrl round-trip hash parameters', () => {
  const url = buildTestUrl({ userId: 'u1', taskId: 't2', unitId: 'un3', levelId: 'lvl4' })
  const parsed = parseUrlQueryParams(url)
  assert.equal(parsed.userId, 'u1')
  assert.equal(parsed.taskId, 't2')
  assert.equal(parsed.unitId, 'un3')
  assert.equal(parsed.levelId, 'lvl4')
})

test('normalizeAnswerKeys handles single, multi, and combined letter strings', () => {
  assert.deepEqual(normalizeAnswerKeys(['a']), ['A'])
  assert.deepEqual(normalizeAnswerKeys('B, d'), ['B', 'D'])
  assert.deepEqual(normalizeAnswerKeys('AC'), ['A', 'C'])
  assert.deepEqual(normalizeAnswerKeys(['A', 'C', 'A']), ['A', 'C'])
})

test('answersFromLevelInfo extracts listening answers and classifies levels accurately', () => {
  const listeningBody = {
    status: 1,
    data: {
      levelId: 'lvl_sec_a',
      content: {
        moshi: [
          {
            name: '挑战',
            showtype: 't18',
            question: {
              qcontent: {
                item: [
                  {
                    title: 'Conversation 1',
                    questions: [
                      {
                        title: '1',
                        right_answer: ['A'],
                        answer: [
                          {
                            choise_list: [
                              { choise_name: 'A', title: 'He was enjoying his holiday.' },
                              { choise_name: 'B', title: 'He was recovering in hospital.' },
                            ],
                          },
                        ],
                      },
                      {
                        title: '2',
                        right_answer: 'BC',
                        answer: [
                          {
                            choise_list: [
                              { choise_name: 'B', title: 'Option B text' },
                              { choise_name: 'C', title: 'Option C text' },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            },
          },
        ],
      },
    },
  }

  const parsed = answersFromLevelInfo(listeningBody)
  assert.equal(parsed.levelId, 'lvl_sec_a')
  assert.equal(parsed.complete, true)
  assert.equal(parsed.answers.length, 2)
  assert.deepEqual(parsed.answers[0].keys, ['A'])
  assert.deepEqual(parsed.answers[0].texts, ['He was enjoying his holiday.'])
  assert.equal(parsed.answers[0].multi, false)
  assert.deepEqual(parsed.answers[1].keys, ['B', 'C'])
  assert.equal(parsed.answers[1].multi, true)
  assert.equal(classifyLevel('Section A', listeningBody.data.content.moshi[0].question.qcontent, 't18'), 'listening')
  assert.equal(speakingPlanFromLevelInfo(listeningBody), null)
})

test('speakingPlanFromLevelInfo accurately handles all 5 live FiF speaking showtypes', () => {
  const prefix = 'https://kyxl-column-res.fifedu.com/level/demo/'

  // 1. Sequential follow-reading (t2 / t11)
  const t2Body = {
    status: 1,
    data: {
      levelId: 'lvl_a1',
      levelName: 'Section A1',
      resourcePrefixPath: prefix,
      content: {
        moshi: [
          {
            name: '挑战',
            showtype: 't2',
            question: {
              qcontent: {
                item: [
                  {
                    questions: [
                      { title: 'Sentence one.', res_path: 'a.mp3', recordingTime: '#1' },
                      { title: 'Sentence two.', res_path: 'b.mp3', recordingTime: '#2' },
                      { title: 'Sentence three.', res_path: 'c.mp3', recordingTime: '#3' },
                    ],
                  },
                ],
              },
            },
          },
        ],
      },
    },
  }
  const p2 = speakingPlanFromLevelInfo(t2Body)
  assert.equal(p2.supported, true)
  assert.equal(p2.strategy, 'sequential')
  assert.equal(p2.totalTurns, 3)
  assert.equal(p2.allHaveOfficialAudio, true)
  assert.equal(p2.turns[0].clips[0].url, `${prefix}a.mp3`)

  // 2. Whole-passage reading (t6) -> 1 turn per item
  const t6Body = {
    status: 1,
    data: {
      levelId: 'lvl_t6',
      levelName: 'Task 1 短文朗读',
      resourcePrefixPath: prefix,
      content: {
        moshi: [
          {
            name: '挑战',
            showtype: 't6',
            question: {
              qcontent: {
                item: [
                  {
                    questions: [
                      { title: 'Para s1.', res_path: 'p1.mp3' },
                      { title: 'Para s2.', res_path: 'p2.mp3' },
                    ],
                  },
                ],
              },
            },
          },
        ],
      },
    },
  }
  const p6 = speakingPlanFromLevelInfo(t6Body)
  assert.equal(p6.strategy, 'paragraph')
  assert.equal(p6.totalTurns, 1)
  assert.equal(p6.turns[0].clips.length, 2)
  assert.equal(p6.turns[0].gapMs, 260)

  // 3. Short Q&A (t7 / t8) -> single whole recording even when sample != photo!
  const t7Body = {
    status: 1,
    data: {
      levelId: 'lvl_t7',
      levelName: 'Task 2-1 简短问答',
      resourcePrefixPath: prefix,
      content: {
        moshi: [
          {
            name: '挑战',
            showtype: 't7',
            question: {
              qcontent: {
                sample: 'm13',
                item: [
                  { title: '概括观点', questions: [{ photo: 'w12', title: 'Point <span>one</span>.', res_path: 'q1.mp3' }] },
                  { title: '详细论述', questions: [{ photo: 'w12', title: 'Detail&nbsp;two.', res_path: 'q2.mp3' }] },
                ],
              },
            },
          },
        ],
      },
    },
  }
  const p7 = speakingPlanFromLevelInfo(t7Body)
  assert.equal(p7.strategy, 'whole')
  assert.equal(p7.totalTurns, 1)
  assert.equal(p7.totalClips, 2)
  assert.equal(p7.turns[0].clips[0].text, 'Point one.')
  assert.equal(p7.turns[0].clips[1].text, 'Detail two.')

  // 4. Presentation grouped by recordingTime bucket prefix (t9)
  const t9Body = {
    status: 1,
    data: {
      levelId: 'lvl_t9',
      levelName: 'Task 3 个人陈述',
      resourcePrefixPath: prefix,
      content: {
        moshi: [
          {
            name: '挑战',
            showtype: 't9',
            question: {
              qcontent: {
                item: [
                  { questions: [{ title: 'G1', res_path: '1.mp3', recordingTime: '1#1' }] },
                  { questions: [{ title: 'G2a', res_path: '2a.mp3', recordingTime: '2#2' }] },
                  { questions: [{ title: 'G2b', res_path: '2b.mp3', recordingTime: '2#3' }] },
                  { questions: [{ title: 'G3', res_path: '3.mp3', recordingTime: '3#4' }] },
                ],
              },
            },
          },
        ],
      },
    },
  }
  const p9 = speakingPlanFromLevelInfo(t9Body)
  assert.equal(p9.strategy, 'grouped')
  assert.equal(p9.totalTurns, 3)
  assert.equal(p9.turns[0].clips.length, 1)
  assert.equal(p9.turns[1].clips.length, 2)
  assert.equal(p9.turns[2].clips.length, 1)

  // 5. Role-play / Group discussion (t12) with sample="m12#w12" two-round role swap + HTML stripping
  const t12Body = {
    status: 1,
    data: {
      levelId: 'lvl_t12',
      levelName: 'Task 4 小组互动',
      resourcePrefixPath: prefix,
      content: {
        moshi: [
          {
            name: '挑战',
            showtype: 't12',
            question: {
              qcontent: {
                sample: 'm12#w12',
                item: [
                  {
                    questions: [
                      { photo: 'w12', title: 'Hi!&nbsp;I&#39;m W1.', text: 'W1 kw', res_path: 'w1.mp3' },
                      { photo: 'm12', title: 'Hello <span>M1</span>.', text: 'M1 kw', res_path: 'm1.mp3' },
                      { photo: 'w12', title: 'W2 line.', text: 'W2 kw', res_path: 'w2.mp3' },
                      { photo: 'm12', title: 'M2 line.', text: 'M2 kw', res_path: 'm2.mp3' },
                    ],
                  },
                ],
              },
            },
          },
        ],
      },
    },
  }
  const p12 = speakingPlanFromLevelInfo(t12Body)
  assert.equal(p12.strategy, 'roleplay')
  assert.equal(p12.totalTurns, 4)
  // Must follow sample order: m12 round first (m1, m2), then w12 round (w1, w2)
  assert.deepEqual(
    p12.turns.map((t) => `${t.role}:${t.clips[0].text}`),
    ['m12:Hello M1.', 'm12:M2 line.', "w12:Hi! I'm W1.", 'w12:W2 line.'],
  )

  // 6. Whole-track timestamped Q&A (t5) filtered by roles="w3"
  const t5Body = {
    status: 1,
    data: {
      levelId: 'lvl_t5',
      levelName: 'Part I',
      resourcePrefixPath: prefix,
      content: {
        moshi: [
          {
            name: '挑战',
            showtype: 't5',
            question: {
              qcontent: {
                audio_path: 'full.mp3',
                roles: 'w3',
                times: 'm3#0-2500!w3#2501-15061!m3#15062-18264!w3#18265-34214',
                text: 'm3: Q1?##w3: Answer 1.##m3: Q2?##w3: Answer 2.',
              },
            },
          },
        ],
      },
    },
  }
  const p5 = speakingPlanFromLevelInfo(t5Body)
  assert.equal(p5.strategy, 'timed-slice')
  assert.equal(p5.totalTurns, 2)
  assert.equal(p5.turns[0].clips[0].url, `${prefix}full.mp3`)
  assert.equal(p5.turns[0].clips[0].startMs, 2501)
  assert.equal(p5.turns[0].clips[0].endMs, 15061)
  assert.equal(p5.turns[0].clips[0].text, 'Answer 1.')
  assert.equal(p5.turns[1].clips[0].startMs, 18265)
  assert.equal(p5.turns[1].clips[0].text, 'Answer 2.')

  // 7. Open-ended t14 without scripted audio/text is gracefully marked unsupported
  const t14Body = {
    status: 1,
    data: {
      levelId: 'lvl_t14',
      levelName: 'Free Talk',
      content: { moshi: [{ name: '挑战', showtype: 't14', question: { qcontent: { item: [] } } }] },
    },
  }
  const p14 = speakingPlanFromLevelInfo(t14Body)
  assert.equal(p14.supported, false)
  assert.match(p14.unsupportedReason, /开放式/)

  assert.equal(stripHtmlAndEntities('A&nbsp;&amp;&nbsp;B&#39;s <span style="color:red">test</span>'), "A & B's test")
  assert.equal(resolveResourceUrl('https://cdn.fifedu.com/a/', '/b/c.mp3'), 'https://cdn.fifedu.com/a/b/c.mp3')
  assert.equal(parseTimedSlots('m3#0-100!w3#101-500', 'm3: Hi##w3: Hello').length, 2)
})

test('parseReportText handles listening fractions, AI评分, and dubbingScene scoreboards', () => {
  const fracReport = parseReportText(
    '题目解析\n题目分数 12分 / 12分\n我的答案 C\n正确答案 C\n题目分数 0分 / 16分\n我的答案 D\n正确答案 A',
  )
  assert.equal(fracReport.hasReport, true)
  assert.equal(fracReport.score, 43)

  const aiScoreReport = parseReportText('Section A\n挑战失败！请再接再厉\n84\nAI评分\n题目解析\n正确答案 A')
  assert.equal(aiScoreReport.score, 84)
  assert.equal(aiScoreReport.passed, false)

  const dubbingReport = parseReportText('挑战成功！击败了 99% 的对手\n98 分\nAI评分\n流利度 99 准确度 98')
  assert.equal(dubbingReport.hasReport, true)
  assert.equal(dubbingReport.score, 98)
  assert.equal(dubbingReport.passed, true)
})

test('task/unit/level/self-task normalizers handle mixed API keys', () => {
  assert.equal(normalizeTaskList({ data: { ttiList: [{ id: 101, taskName: '六级听力21年-3' }] } })[0].taskId, '101')
  assert.equal(normalizeTaskUnits({ data: { ttdList: [{ unitid: 'u9', unitName: 'Unit 1' }] } })[0].unitId, 'u9')
  assert.equal(normalizeUnitLevels({ data: { levelList: [{ levelId: 'g1', levelName: 'Section A', levelScore: '84' }] } })[0].score, 84)
  const selfUnits = normalizeSelfTaskUnits({
    data: { self_task: [{ unitid: 's1', unitname: '考试类,物品类：照片', complete: 0 }] },
  })
  assert.equal(selfUnits.length, 1)
  assert.equal(selfUnits[0].taskId, '0')
  assert.equal(selfUnits[0].unitId, 's1')
})

test('batch state machine runs unified listening + speaking queue and speaking high-score retries', () => {
  const settings = normalizeSettings({ minClickDelayMs: 900, maxClickDelayMs: 400, targetScore: 95, maxSpeakingRetries: 2 })
  assert.equal(settings.maxClickDelayMs, 900)
  assert.equal(settings.targetScore, 95)

  const items = buildBatchItems(
    [
      { taskId: 't1', unitId: 'u1', levelId: 'l1', levelName: 'Section A', kind: 'listening', score: 84, hasAnswers: true },
      { taskId: 't1', unitId: 'u1', levelId: 'l2', levelName: 'Section B', kind: 'listening', score: 100, hasAnswers: true },
      { taskId: 't1', unitId: 'u1', levelId: 'l3', levelName: 'Section A1', kind: 'speaking', score: 0, hasSpeakingPlan: true, turnCount: 3 },
      { taskId: 't1', unitId: 'u1', levelId: 'l4', levelName: 'Open Talk', kind: 'speaking', score: 0, hasSpeakingPlan: false, unsupportedReason: '开放式自由口语题' },
    ],
    95,
  )
  assert.equal(items[0].status, 'pending')
  assert.equal(items[1].status, 'skipped')
  assert.equal(items[2].status, 'pending')
  assert.equal(items[3].status, 'skipped')

  let run = createBatchRun({ tabId: 'tabA', userId: 'u1', items, settings, now: 1000 })
  assert.equal(run.currentIndex, 0)
  assert.equal(isBatchRunActiveForTab(run, 'tabA', 2000), true)
  assert.equal(isBatchRunActiveForTab(run, 'tabB', 2000), false)

  // Complete listening l1 with 100
  run = markCurrentItemRunning(run, 2000)
  run = completeCurrentBatchItem(run, { ok: true, score: 100, rawScore: '100/100' }, 3000)
  assert.equal(run.items[0].status, 'done')
  assert.equal(run.currentIndex, 2) // advances directly to speaking l3!

  // Speaking attempt 1: 88 (<95) -> must schedule retry on SAME index with needsReload=true
  run = markCurrentItemRunning(run, 4000)
  run = markCurrentItemSubmitAttempted(run, 4500)
  run = recordSpeakingAttempt(run, { ok: true, score: 88 }, 5000)
  assert.equal(run.currentIndex, 2)
  assert.equal(run.items[2].status, 'pending')
  assert.equal(run.items[2].attempts, 1)
  assert.equal(run.items[2].bestScore, 88)
  assert.equal(run.items[2].submitAttempted, false)
  assert.equal(run.items[2].needsReload, true)

  // Speaking attempt 2: 97 (>=95) -> completes & finishes queue!
  run = markCurrentItemRunning(run, 6000)
  run = recordSpeakingAttempt(run, { ok: true, score: 97 }, 7000)
  assert.equal(run.items[2].status, 'done')
  assert.equal(run.items[2].finalScore, 97)
  assert.equal(run.status, 'done')
  assert.deepEqual(summarizeBatchRun(run), { total: 4, pending: 0, running: 0, done: 2, failed: 0, skipped: 2, avgScore: 99 })

  // Verify targetScore=101 caps effective speaking target at 100 so a 100-score speaking run does NOT retry
  const run101 = createBatchRun({
    tabId: 'tabX',
    userId: 'u1',
    items: buildBatchItems(
      [{ taskId: 't1', unitId: 'u1', levelId: 's1', levelName: 'A1', kind: 'speaking', score: 90, hasSpeakingPlan: true }],
      101,
    ),
    settings: { targetScore: 101, maxSpeakingRetries: 2 },
    now: 1000,
  })
  const after100 = recordSpeakingAttempt(markCurrentItemRunning(run101, 1500), { ok: true, score: 100 }, 2000)
  assert.equal(after100.status, 'done')
  assert.equal(after100.items[0].finalScore, 100)
})

test('virtual mic controller stays passive until armed, supports slicing/perturbation, and disarms on reset', async () => {
  const winSlice = computeSliceWindow(80, 2501, 15061)
  assert.equal(winSlice.offsetSec, 2.501)
  assert.ok(Math.abs(winSlice.durationSec - 12.56) < 0.001)

  const pOff = computePerturbationParams(false)
  assert.equal(pOff.playbackRate, 1)
  assert.equal(pOff.shelfGainDb, 0)

  const pOn = computePerturbationParams(true, () => 0.5)
  assert.ok(pOn.playbackRate >= 0.988 && pOn.playbackRate <= 1.012)
  assert.ok(pOn.gain >= 0.88 && pOn.gain <= 0.97)

  let realGumCalls = 0
  let startedOffsets = []
  const fakeStream = { id: 'virtual-stream' }
  const fakeHost = {
    AudioContext: class FakeAC {
      constructor() {
        this.sampleRate = 48000
        this.state = 'running'
      }
      resume() {
        return Promise.resolve()
      }
      createMediaStreamDestination() {
        return { stream: fakeStream }
      }
      createGain() {
        return { gain: { value: 1 }, connect() {} }
      }
      createBiquadFilter() {
        return { type: '', frequency: { value: 0 }, gain: { value: 0 }, connect() {} }
      }
      createBuffer(ch, len) {
        const arr = new Float32Array(len)
        return { duration: len / 48000, getChannelData: () => arr }
      }
      createBufferSource() {
        const src = {
          buffer: null,
          loop: false,
          playbackRate: { value: 1 },
          connect() {},
          start(when = 0, offset = 0, dur = undefined) {
            if (!src.loop) {
              startedOffsets.push({ when, offset, dur })
              setTimeout(() => src.onended?.(), 5)
            }
          },
          stop() {},
        }
        return src
      }
      async decodeAudioData() {
        return { duration: 20 }
      }
    },
    navigator: {
      mediaDevices: {
        async getUserMedia() {
          realGumCalls += 1
          return { id: 'real-mic' }
        },
        async enumerateDevices() {
          return []
        },
      },
    },
  }

  const ctrl = createVirtualMicController(fakeHost)
  ctrl.patchNavigator()

  // Passive when unarmed: must pass through to real getUserMedia and leave enumerateDevices untouched
  const passthrough = await fakeHost.navigator.mediaDevices.getUserMedia({ audio: true })
  assert.equal(passthrough.id, 'real-mic')
  assert.equal(realGumCalls, 1)
  assert.equal((await fakeHost.navigator.mediaDevices.enumerateDevices()).length, 0)

  // Arm with sliced clip
  const prep = await ctrl.prepareTurns(
    [
      {
        gapMs: 0,
        perturb: true,
        clips: [{ buffer: new ArrayBuffer(16), isOfficial: true, startMs: 2500, endMs: 5500 }],
      },
    ],
    { leadWaitMs: 50, tailPadMs: 10 },
  )
  assert.equal(prep.ok, true)
  assert.equal(prep.queuedTurns, 1)

  // Enumerate devices now includes synthetic audioinput
  const devs = await fakeHost.navigator.mediaDevices.enumerateDevices()
  assert.equal(devs.some((d) => d.kind === 'audioinput'), true)

  // Intercepts audio-only getUserMedia, still passes through video constraints
  const vStream = await fakeHost.navigator.mediaDevices.getUserMedia({ audio: true, video: false })
  assert.equal(vStream.id, 'virtual-stream')

  for (let i = 0; i < 20 && ctrl.status().plays < 1; i += 1) {
    await new Promise((r) => setTimeout(r, 25))
  }
  assert.equal(ctrl.status().plays, 1)
  assert.equal(startedOffsets.length, 1)
  assert.equal(startedOffsets[0].offset, 2.5)
  assert.equal(startedOffsets[0].dur, 3)

  // Reset disarms mic -> returns to real passthrough
  ctrl.reset({ disarm: true })
  const afterReset = await fakeHost.navigator.mediaDevices.getUserMedia({ audio: true })
  assert.equal(afterReset.id, 'real-mic')
  assert.equal(realGumCalls, 2)
})

test('audio asset manager resolves official audio, caches hits, and falls back to external TTS', async () => {
  const calls = []
  const fakeFetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body })
    if (url.includes('fail.mp3')) {
      return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }
    }
    const payload = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4]).buffer
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'audio/mpeg' },
      arrayBuffer: async () => payload,
    }
  }

  const mgr = createAudioAssetManager({ fetchFn: fakeFetch, allowLocalhost: true })
  const plan = {
    totalClips: 2,
    turns: [
      {
        turnIndex: 1,
        gapMs: 0,
        clips: [
          { url: 'https://kyxl-column-res.fifedu.com/ok.mp3', text: 'Hello world', lang: 'en-US', startMs: 100, endMs: 500 },
          { url: 'https://kyxl-column-res.fifedu.com/fail.mp3', text: 'Fallback text', lang: 'en-US', startMs: 200, endMs: 600 },
        ],
      },
    ],
  }
  const resolved = await mgr.resolvePlanAudioTurns(plan, {
    audioSource: 'official',
    ttsProtocol: 'cf-edge',
    ttsEndpoint: 'https://demo.workers.dev/tts',
    ttsVoice: 'en-US-AriaNeural',
  })
  assert.equal(resolved.aborted, false)
  assert.equal(resolved.turns[0].clips[0].isOfficial, true)
  assert.equal(resolved.turns[0].clips[0].startMs, 100)
  // Second clip fell back to TTS -> slice window cleared since TTS generates exact sentence
  assert.equal(resolved.turns[0].clips[1].isOfficial, false)
  assert.equal(resolved.turns[0].clips[1].startMs, null)

  // Second run hits cache without re-fetching ok.mp3 or TTS
  const callsBefore = calls.length
  await mgr.fetchOfficialAudio('https://kyxl-column-res.fifedu.com/ok.mp3')
  assert.equal(calls.length, callsBefore)
})

test('Cloudflare Workers Edge TTS template generates v2 Sec-MS-GEC, safe SSML, RFC6455 frames, and auth checks', async () => {
  const tokenA = await generateSecMsGecV2(1797683596000)
  const tokenB = await generateSecMsGecV2(1797683596000)
  assert.equal(tokenA, tokenB)
  assert.match(tokenA, /^[0-9A-F]{16}-[0-9A-F]{64}$/)

  const ssml = buildSsml({ text: 'Tom & Jerry <1>', voice: 'en-US-AriaNeural', rate: '+5%' })
  assert.ok(ssml.includes('Tom &amp; Jerry &lt;1&gt;'))
  assert.ok(ssml.includes("rate='+5%'"))
  assert.equal(normalizeRate(undefined, 1.1), '+10%')

  // Frame round-trip for small and extended (>125 bytes) payloads
  const bigPayload = new Uint8Array(300).fill(0x41)
  const encoded = encodeWsFrame(0x2, bigPayload, new Uint8Array([1, 2, 3, 4]))
  const { frames, remaining } = decodeWsFrames(encoded)
  assert.equal(frames.length, 1)
  assert.equal(frames[0].opcode, 0x2)
  assert.equal(frames[0].payload.length, 300)
  assert.equal(frames[0].payload[0], 0x41)
  assert.equal(remaining.length, 0)

  // Health & API_KEY auth checks
  const healthRes = await workerDefault.fetch(new Request('https://demo.workers.dev/health'), {})
  assert.equal(healthRes.status, 200)
  const unauthRes = await workerDefault.fetch(
    new Request('https://demo.workers.dev/tts', { method: 'POST', body: JSON.stringify({ text: 'hi' }) }),
    { API_KEY: 'secret123' },
  )
  assert.equal(unauthRes.status, 401)
})

test('dom-solver handles listening options, speaking controls, innermost skip tips, and dubbingScene role', async () => {
  const buildRadio = (key, label, initiallyChecked = false) => {
    const em = makeMockEl({ tag: 'em', text: key })
    return makeMockEl({
      className: initiallyChecked ? 'van-radio checked' : 'van-radio',
      text: `${key} ${label}`,
      children: [em],
      onClick(el) {
        if (el.classList.contains('checked')) el.classList.remove('checked')
        else el.classList.add('checked')
      },
    })
  }

  const q1a = buildRadio('A', 'He was enjoying his holiday.')
  const q1b = buildRadio('B', 'He was recovering in hospital.')
  const q2b = buildRadio('B', 'Multi choice B', true)
  const q2c = buildRadio('C', 'Multi choice C', false)
  const q3d = buildRadio('D', 'Page two answer')

  const page1Containers = [
    makeMockEl({ className: 'ti_container', children: [q1a, q1b] }),
    makeMockEl({ className: 'ti_container', children: [q2b, q2c] }),
  ]
  const page2Containers = [makeMockEl({ className: 'ti_container', children: [q3d] })]

  let currentPage = 1
  const nextBtn = makeMockEl({ tag: 'button', text: '>', onClick() { currentPage = 2 } })
  const submitLink = makeMockEl({ tag: 'a', className: 'top-submit', text: '完成' })
  const confirmBtn = makeMockEl({ tag: 'button', className: 'van-dialog__confirm', text: '确定' })

  const mockDoc = {
    body: { innerText: '' },
    querySelector(sel) {
      return mockDoc.querySelectorAll(sel)[0] || null
    },
    querySelectorAll(sel) {
      return makeMockEl({
        children: [
          ...(currentPage === 1 ? page1Containers : page2Containers),
          ...(currentPage === 1 ? [nextBtn] : []),
          submitLink,
          confirmBtn,
        ],
      }).querySelectorAll(sel)
    },
  }

  assert.equal(detectFrameRole('https://static.fifedu.com/listen/index.html', mockDoc, false), 'listen')
  assert.equal(
    detectFrameRole('https://static.fifedu.com/student-h5/index.html#/pages/course/dubbingScene/dubbingScene?levelId=1', null, false),
    'report',
  )
  assert.equal(extractOptionKey(q1a), 'A')
  assert.equal(isOptionSelected(q2b), true)
  assert.equal(matchOptionInContainer(page1Containers[0], 'A', ''), q1a)

  const res = await fillListeningQuestions({
    doc: mockDoc,
    answers: [
      { index: 1, keys: ['A'], texts: ['He was enjoying his holiday.'], options: [] },
      { index: 2, keys: ['B', 'C'], texts: ['Multi choice B', 'Multi choice C'], options: [] },
      { index: 3, keys: ['D'], texts: ['Page two answer'], options: [] },
    ],
    minDelayMs: 0,
    maxDelayMs: 0,
    sleepFn: async () => {},
  })
  assert.equal(res.complete, true)
  assert.equal(q2b._clicked || 0, 0)
  assert.equal(clickSubmitButton(mockDoc).clicked, true)
  assert.equal(clickConfirmDialogIfPresent(mockDoc).clicked, true)

  // Speaking controls + innermost 点击跳过
  const startBtn = makeMockEl({ tag: 'button', className: 'el-button el-button--primary', text: '开始挑战' })
  const stopBtn = makeMockEl({ tag: 'button', className: 'taste-button', text: '结束录音' })
  const innerSkip = makeMockEl({ tag: 'span', text: '点击跳过' })
  const outerSkipWrap = makeMockEl({ tag: 'div', children: [innerSkip] })
  const speakDoc = {
    querySelectorAll: (sel) => makeMockEl({ children: [startBtn, stopBtn, outerSkipWrap] }).querySelectorAll(sel),
  }
  const domInfo = inspectSpeakingDom(speakDoc)
  assert.deepEqual(domInfo, { hasStartBtn: true, hasStopBtn: true, hasSkipBtn: true })
  assert.equal(clickSpeakingControl(speakDoc, 'start').clicked, true)
  assert.equal(clickSpeakingControl(speakDoc, 'stop').clicked, true)
  assert.equal(clickSpeakingControl(speakDoc, 'skip').clicked, true)
  assert.equal(innerSkip._clicked, 1)
  assert.equal(outerSkipWrap._clicked || 0, 0)

  const tabDoc = {
    querySelectorAll: (sel) =>
      makeMockEl({ children: [makeMockEl({ tag: 'div', className: 'el-tabs__item', text: '挑战' })] }).querySelectorAll(sel),
  }
  const sw = findChallengeSwitchTarget(tabDoc)
  assert.equal(sw.found, true)
  assert.equal(sw.alreadyActive, false)
})

test('regressions: exp=0 expired, hash beats search, no practice fallback, bare 题目解析 rejected', () => {
  const zeroExpToken = makeFakeJwt({ user_id: 'u0', exp: 0 })
  assert.equal(extractUserFromToken(zeroExpToken, 1000).isExpired, true)

  const parsedUrl = parseUrlQueryParams(
    'https://static.fifedu.com/student-h5/index.html?gId=old_id#/pages/webView/testWebView/testWebView?levelId=new_id',
  )
  assert.equal(parsedUrl.levelId, 'new_id')

  const practiceOnlyBody = {
    status: 1,
    data: {
      levelId: 'lvl_prac',
      content: {
        moshi: [
          {
            name: '练习',
            question: {
              qcontent: {
                item: [{ questions: [{ title: '1', right_answer: ['A'], answer: [{ choise_list: [{ choise_name: 'A', title: 'Practice A' }] }] }] }],
              },
            },
          },
        ],
      },
    },
  }
  const pracParsed = answersFromLevelInfo(practiceOnlyBody)
  assert.equal(pracParsed.isChallengeMode, false)
  assert.equal(pracParsed.isPracticeOnly, true)

  const mixedModeBody = {
    status: 1,
    data: {
      levelId: 'lvl_mix',
      content: {
        moshi: [
          {
            name: '练习',
            question: {
              qcontent: {
                item: [{ questions: [{ title: '1', right_answer: ['A'], answer: [{ choise_list: [{ choise_name: 'A', title: 'Practice A' }] }] }] }],
              },
            },
          },
          {
            name: '挑战',
            showtype: 't2',
            question: {
              qcontent: {
                item: [{ questions: [{ title: 'Read aloud', recordingTime: '#1' }] }],
              },
            },
          },
        ],
      },
    },
  }
  assert.equal(answersFromLevelInfo(mixedModeBody), null)
  assert.equal(speakingPlanFromLevelInfo(mixedModeBody)?.supported, true)
  assert.equal(parseReportText('题目解析\n加载中...').hasReport, false)
})

test('regressions: multi-choice clears extra pre-selected options and flags broken/unknown checkboxes', async () => {
  const buildCheckbox = (key, label, checked = false, broken = false) => {
    const em = makeMockEl({ tag: 'em', text: key })
    return makeMockEl({
      className: checked ? 'van-checkbox checked' : 'van-checkbox',
      text: `${key} ${label}`,
      children: [em],
      onClick(el) {
        if (broken) return
        if (el.classList.contains('checked')) el.classList.remove('checked')
        else el.classList.add('checked')
      },
    })
  }

  const q1a = buildCheckbox('A', 'Opt A', false)
  const q1b = buildCheckbox('B', 'Opt B', true)
  const q1d = buildCheckbox('D', 'Extra wrong D', true)
  const c1 = makeMockEl({ className: 'ti_container', children: [q1a, q1b, q1d] })
  const res1 = await fillListeningQuestions({
    doc: { querySelectorAll: (sel) => makeMockEl({ children: [c1] }).querySelectorAll(sel) },
    answers: [{ index: 1, keys: ['A', 'B'], texts: ['Opt A', 'Opt B'], multi: true, options: [] }],
    minDelayMs: 0,
    maxDelayMs: 0,
    sleepFn: async () => {},
  })
  assert.equal(res1.complete, true)
  assert.equal(isOptionSelected(q1d), false)

  const q3a = buildCheckbox('A', 'Opt A', true)
  const q3unknown = makeMockEl({ className: 'van-checkbox checked', text: '自定义未编号项' })
  const c3 = makeMockEl({ className: 'ti_container', children: [q3a, q3unknown] })
  const res3 = await fillListeningQuestions({
    doc: { querySelectorAll: (sel) => makeMockEl({ children: [c3] }).querySelectorAll(sel) },
    answers: [{ index: 1, keys: ['A'], texts: ['Opt A'], multi: true, options: [] }],
    minDelayMs: 0,
    maxDelayMs: 0,
    sleepFn: async () => {},
  })
  assert.equal(res3.complete, false)
})

test('regressions: batch state tracks submitAttempted flag and stop resets running state', () => {
  const items = buildBatchItems(
    [{ taskId: 't1', unitId: 'u1', levelId: 'l1', levelName: 'Section A', kind: 'listening', score: 0, hasAnswers: true }],
    95,
  )
  let run = createBatchRun({ tabId: 'tab1', userId: 'u1', items, settings: {}, now: 1000 })
  assert.equal(run.items[0].submitAttempted, false)
  run = markCurrentItemRunning(run, 1500)
  run = markCurrentItemSubmitAttempted(run, 2000)
  assert.equal(run.items[0].submitAttempted, true)
  const stopped = stopBatchRun(run, 2500)
  assert.equal(stopped.status, 'stopped')
  assert.equal(stopped.items[0].status, 'pending')
})

test('codex regressions: mic decode-during-reset, unattached playNext, and passive enumerateDevices rejection', async () => {
  let resolveDecode
  const fakeHost = {
    AudioContext: class FakeAC {
      constructor() {
        this.sampleRate = 48000
        this.state = 'running'
        this.currentTime = 1.25
      }
      resume() { return Promise.resolve() }
      createMediaStreamDestination() { return { stream: { id: 'vs', getTracks: () => [] } } }
      createGain() { return { gain: { value: 1 }, connect() {} } }
      createBiquadFilter() { return { type: '', frequency: { value: 0 }, gain: { value: 0 }, connect() {} } }
      createBuffer(ch, len) { return { duration: len / 48000, getChannelData: () => new Float32Array(len) } }
      createBufferSource() { return { loop: false, connect() {}, start() {}, stop() {} } }
      decodeAudioData() {
        return new Promise((r) => { resolveDecode = () => r({ duration: 5 }) })
      }
    },
    navigator: {
      mediaDevices: {
        async getUserMedia() { return { id: 'real' } },
        async enumerateDevices() { throw new Error('PermissionDenied') },
      },
    },
  }

  const ctrl = createVirtualMicController(fakeHost)
  ctrl.patchNavigator()

  // L3: passive mode preserves native enumerateDevices rejection
  await assert.rejects(() => fakeHost.navigator.mediaDevices.enumerateDevices(), /PermissionDenied/)

  // H2: reset() during decode must abort prepareTurns cleanly without arming or leaving queued items
  const prepPromise = ctrl.prepareTurns([{ clips: [{ buffer: new ArrayBuffer(16), isOfficial: true }] }])
  ctrl.reset({ disarm: true })
  resolveDecode()
  const prepRes = await prepPromise
  assert.equal(prepRes.ok, false)
  assert.equal(prepRes.aborted, true)
  assert.equal(ctrl.status().armed, false)
  assert.equal(ctrl.status().queued, 0)

  // H4: playNext with requireAttached=true when no getUserMedia happened must fail instead of faking playback
  const unattached = await ctrl.playNext({ requireAttached: true })
  assert.equal(unattached.played, false)
  assert.equal(unattached.noAttachedStream, true)
})

test('codex regressions: unconfirmed submit never retries, failed/historical score never counted as done', () => {
  // H5: unconfirmed speaking submission must NOT retry and must preserve submitAttempted=true
  let run1 = createBatchRun({
    tabId: 't',
    userId: 'u',
    items: buildBatchItems(
      [{ taskId: '1', unitId: 'u1', levelId: 's1', levelName: 'A1', kind: 'speaking', score: 0, hasSpeakingPlan: true }],
      95,
    ),
    settings: { targetScore: 95, maxSpeakingRetries: 2 },
    now: 1000,
  })
  run1 = markCurrentItemSubmitAttempted(markCurrentItemRunning(run1, 1100), 1200)
  run1 = recordSpeakingAttempt(run1, { ok: false, submitted: true, unconfirmed: true, score: null, reason: '等待评分超时' }, 2000)
  assert.equal(run1.items[0].status, 'failed')
  assert.equal(run1.items[0].submitAttempted, true)
  assert.equal(run1.status, 'done')

  // M2a: ok=false (挑战失败) with score >= target must NOT be marked done
  let run2 = createBatchRun({
    tabId: 't',
    userId: 'u',
    items: buildBatchItems(
      [{ taskId: '1', unitId: 'u1', levelId: 's2', levelName: 'A2', kind: 'speaking', score: 0, hasSpeakingPlan: true }],
      95,
    ),
    settings: { targetScore: 95, maxSpeakingRetries: 0 },
    now: 1000,
  })
  run2 = recordSpeakingAttempt(markCurrentItemRunning(run2, 1100), { ok: false, submitted: true, score: 96 }, 2000)
  assert.equal(run2.items[0].status, 'failed')

  // M2b: historical initialScore=78 + failed attempts in this run must NOT turn into done
  let run3 = createBatchRun({
    tabId: 't',
    userId: 'u',
    items: buildBatchItems(
      [{ taskId: '1', unitId: 'u1', levelId: 's3', levelName: 'A3', kind: 'speaking', score: 78, hasSpeakingPlan: true }],
      95,
    ),
    settings: { targetScore: 95, maxSpeakingRetries: 0 },
    now: 1000,
  })
  run3 = recordSpeakingAttempt(markCurrentItemRunning(run3, 1100), { ok: false, submitted: false, reason: '音频失败' }, 2000)
  assert.equal(run3.items[0].status, 'failed')
})

test('codex regressions: opponent score rejected, t5 alignment preserved, t7 audio_path, missing turn rejected', () => {
  // M1: "对手 99 分" must not be parsed as own score
  const opp = parseReportText('当前对手 99 分，加油超越吧')
  assert.equal(opp.score, null)
  assert.equal(opp.hasReport, false)

  // M6a: t5 empty middle text keeps slot index alignment
  const slots = parseTimedSlots('m3#0-100!w3#101-300!w3#301-600', 'm3: Q?####w3: Second answer')
  assert.equal(slots[1].text, '')
  assert.equal(slots[2].text, 'Second answer')

  // M6b: t7 with top-level audio_path only (no text, no item[]) is supported
  const t7AudioOnly = {
    status: 1,
    data: {
      levelId: 't7_ao',
      resourcePrefixPath: 'https://kyxl-column-res.fifedu.com/demo/',
      content: { moshi: [{ name: '挑战', showtype: 't7', question: { qcontent: { audio_path: 'ans.mp3' } } }] },
    },
  }
  const p7 = speakingPlanFromLevelInfo(t7AudioOnly)
  assert.equal(p7.supported, true)
  assert.equal(p7.turns[0].clips[0].url, 'https://kyxl-column-res.fifedu.com/demo/ans.mp3')

  // M6c: missing middle sentence in sequential speaking marks unsupported instead of shifting turns
  const gapBody = {
    status: 1,
    data: {
      levelId: 't2_gap',
      resourcePrefixPath: 'https://kyxl-column-res.fifedu.com/demo/',
      content: {
        moshi: [
          {
            name: '挑战',
            showtype: 't2',
            question: {
              qcontent: {
                item: [
                  {
                    questions: [
                      { title: 'One', res_path: '1.mp3' },
                      { title: '', res_path: '' },
                      { title: 'Three', res_path: '3.mp3' },
                    ],
                  },
                ],
              },
            },
          },
        ],
      },
    },
  }
  const pGap = speakingPlanFromLevelInfo(gapBody)
  assert.equal(pGap.supported, false)
  assert.equal(pGap.missingTurnCount, 1)
  assert.equal(isFifAssetUrl('https://kyxl-column-res.fifedu.com/a.mp3', false), true)
  assert.equal(isFifAssetUrl('https://evil.example.com/a.mp3', false), false)
})

test('codex regressions: tts-client rejects HTML 200, blocks non-FiF official URL, and honors abort before TTS fallback', async () => {
  const htmlBuf = new TextEncoder().encode('<!DOCTYPE html><html>login</html>').buffer
  assert.equal(isLikelyValidAudioPayload(htmlBuf, 'text/html'), false)
  assert.equal(isLikelyValidAudioPayload(htmlBuf, 'application/octet-stream'), false)

  let ttsCalled = 0
  const abortCtrl = new AbortController()
  const fakeFetch = async (url) => {
    if (url.includes('html200.mp3')) {
      return { ok: true, status: 200, headers: { get: () => 'text/html' }, arrayBuffer: async () => htmlBuf }
    }
    if (url.includes('abort-trigger.mp3')) {
      abortCtrl.abort()
      throw new Error('aborted')
    }
    if (url.includes('workers.dev')) {
      ttsCalled += 1
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'audio/mpeg' },
        arrayBuffer: async () => new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0, 1, 2, 3]).buffer,
      }
    }
    throw new Error('unexpected')
  }

  const mgr = createAudioAssetManager({ fetchFn: fakeFetch, allowLocalhost: false })

  // H9: reject non-FiF official audio URL
  await assert.rejects(() => mgr.fetchOfficialAudio('https://evil.example.com/a.mp3'), /拒绝拉取/)

  // M5: HTML 200 is rejected and NOT cached
  await assert.rejects(() => mgr.fetchOfficialAudio('https://kyxl-column-res.fifedu.com/html200.mp3'), /有效音频/)

  // M4: abort during official fetch must NOT fall back to external TTS
  const res = await mgr.resolvePlanAudioTurns(
    {
      totalClips: 1,
      turns: [{ turnIndex: 1, clips: [{ url: 'https://kyxl-column-res.fifedu.com/abort-trigger.mp3', text: 'Hello' }] }],
    },
    { audioSource: 'official', ttsEndpoint: 'https://demo.workers.dev/tts' },
    { signal: abortCtrl.signal },
  )
  assert.equal(res.aborted, true)
  assert.equal(ttsCalled, 0)
})

test('codex regressions: worker rejects premature EOF without turn.end, oversized WS frames, and 413 POST bodies', async () => {
  // M8: premature close after partial binary audio without Path:turn.end must throw
  const fakeAudioPayload = new Uint8Array([0, 2, 0x41, 0x42, 0x49, 0x44, 0x33, 0x01])
  const binFrame = encodeWsFrame(0x2, fakeAudioPayload, new Uint8Array([0, 0, 0, 0]))
  const closeFrame = encodeWsFrame(0x8, new Uint8Array(0), new Uint8Array([0, 0, 0, 0]))
  const combined = new Uint8Array(binFrame.length + closeFrame.length)
  combined.set(binFrame, 0)
  combined.set(closeFrame, binFrame.length)
  await assert.rejects(
    () =>
      consumeEdgeWsAudioStream({
        initialBuffer: combined,
        readChunk: async () => ({ done: true }),
      }),
    /turn\.end/,
  )

  // M9a: oversized frame length rejected
  const hugeHeader = new Uint8Array(10)
  hugeHeader[0] = 0x82
  hugeHeader[1] = 127
  new DataView(hugeHeader.buffer).setBigUint64(2, BigInt(10 * 1024 * 1024), false)
  assert.throws(() => decodeWsFrames(hugeHeader, { maxFrameBytes: 1024 * 1024 }), /上限/)

  // M9b: oversized POST body returns 413 before JSON.parse
  const hugeBody = JSON.stringify({ text: 'a'.repeat(20000) })
  const res413 = await workerDefault.fetch(
    new Request('https://demo.workers.dev/tts', { method: 'POST', body: hugeBody }),
    {},
  )
  assert.equal(res413.status, 413)
})

test('codex round-2 regressions: stale decode error, ended track, opponent+AI score, t5/t6/t7, zero bytes, turn.end header', async () => {
  // #1: stale decode rejection must NOT reset a newer armed session
  let rejectOldDecode
  let callNum = 0
  const host1 = {
    AudioContext: class FakeAC {
      constructor() { this.sampleRate = 48000; this.state = 'running'; this.currentTime = 0 }
      resume() { return Promise.resolve() }
      createMediaStreamDestination() {
        return { stream: { active: true, getAudioTracks: () => [{ readyState: 'live', stop() {} }] } }
      }
      createGain() { return { gain: { value: 1 }, connect() {} } }
      createBiquadFilter() { return { type: '', frequency: { value: 0 }, gain: { value: 0 }, connect() {} } }
      createBuffer(ch, len) { return { duration: len / 48000, getChannelData: () => new Float32Array(len) } }
      createBufferSource() { return { loop: false, connect() {}, start() {}, stop() {} } }
      decodeAudioData() {
        callNum += 1
        if (callNum === 1) return new Promise((_, rej) => { rejectOldDecode = () => rej(new Error('old decode fail')) })
        return Promise.resolve({ duration: 5 })
      }
    },
    navigator: { mediaDevices: { getUserMedia: async () => ({}), enumerateDevices: async () => [] } },
  }
  const ctrl1 = createVirtualMicController(host1)
  const pOld = ctrl1.prepareTurns([{ clips: [{ buffer: new ArrayBuffer(16), isOfficial: true }] }])
  const pNew = await ctrl1.prepareTurns([{ clips: [{ buffer: new ArrayBuffer(16), isOfficial: true }] }])
  assert.equal(pNew.ok, true)
  rejectOldDecode()
  const oldRes = await pOld
  assert.equal(oldRes.aborted, true)
  assert.equal(ctrl1.status().armed, true)
  assert.equal(ctrl1.status().queued, 1)

  // #3: ended virtual MediaStream track must NOT count as live attached stream
  let trackState = 'live'
  const host2 = {
    AudioContext: class FakeAC {
      constructor() { this.sampleRate = 48000; this.state = 'running'; this.currentTime = 0 }
      resume() { return Promise.resolve() }
      createMediaStreamDestination() {
        return {
          stream: {
            get active() { return trackState === 'live' },
            getAudioTracks: () => [{ get readyState() { return trackState }, stop() { trackState = 'ended' } }],
          },
        }
      }
      createGain() { return { gain: { value: 1 }, connect() {} } }
      createBiquadFilter() { return { type: '', frequency: { value: 0 }, gain: { value: 0 }, connect() {} } }
      createBuffer(ch, len) { return { duration: len / 48000, getChannelData: () => new Float32Array(len) } }
      createBufferSource() { return { loop: false, connect() {}, start() {}, stop() {} } }
      decodeAudioData() { return Promise.resolve({ duration: 5 }) }
    },
    navigator: { mediaDevices: { getUserMedia: async () => ({}), enumerateDevices: async () => [] } },
  }
  const ctrl2 = createVirtualMicController(host2)
  ctrl2.patchNavigator()
  await ctrl2.prepareTurns([{ clips: [{ buffer: new ArrayBuffer(16), isOfficial: true }] }])
  await host2.navigator.mediaDevices.getUserMedia({ audio: true })
  assert.equal(ctrl2.status().hasAttachedStream, true)
  trackState = 'ended'
  assert.equal(ctrl2.status().hasAttachedStream, false)
  const playRes = await ctrl2.playNext({ requireAttached: true })
  assert.equal(playRes.played, false)
  assert.equal(playRes.noAttachedStream, true)

  // #6: "对手 99 分\nAI 评分: 42" must parse as 42 (not 99!)
  const mixed = parseReportText('对手 99 分\nAI 评分: 42')
  assert.equal(mixed.score, 42)
  assert.equal(mixed.passed, false)

  // #8 & #9: invalid t5 slot, empty t6 item, out-of-bounds slice, and t7 top-level audio_path with text-only sub-items
  const badT5 = speakingPlanFromLevelInfo({
    status: 1,
    data: {
      levelId: 'bad_t5',
      resourcePrefixPath: 'https://kyxl-column-res.fifedu.com/d/',
      content: { moshi: [{ name: '挑战', showtype: 't5', question: { qcontent: { audio_path: 'f.mp3', roles: 'w3', times: 'w3#500-200!w3#600-900', text: 'a##b' } } }] },
    },
  })
  assert.equal(badT5.supported, false)
  assert.equal(badT5.missingTurnCount, 1)

  const badT6 = speakingPlanFromLevelInfo({
    status: 1,
    data: {
      levelId: 'bad_t6',
      resourcePrefixPath: 'https://kyxl-column-res.fifedu.com/d/',
      content: { moshi: [{ name: '挑战', showtype: 't6', question: { qcontent: { item: [{ questions: [{ title: 'A', res_path: 'a.mp3' }] }, { questions: [] }] } } }] },
    },
  })
  assert.equal(badT6.supported, false)
  assert.equal(badT6.missingTurnCount, 1)

  assert.equal(computeSliceWindow(5, 8000, 9000).invalid, true)

  const t7TopAudioWithSubText = speakingPlanFromLevelInfo({
    status: 1,
    data: {
      levelId: 't7_top',
      resourcePrefixPath: 'https://kyxl-column-res.fifedu.com/d/',
      content: {
        moshi: [{ name: '挑战', showtype: 't7', question: { qcontent: { audio_path: 'top.mp3', item: [{ questions: [{ title: 'Point one.' }] }] } } }],
      },
    },
  })
  assert.equal(t7TopAudioWithSubText.supported, true)
  assert.equal(t7TopAudioWithSubText.turns[0].clips[0].url, 'https://kyxl-column-res.fifedu.com/d/top.mp3')
  assert.equal(t7TopAudioWithSubText.turns[0].clips[0].text, 'Point one.')

  // #10: 20 zero bytes rejected even with audio/mpeg Content-Type
  assert.equal(isLikelyValidAudioPayload(new Uint8Array(20).buffer, 'audio/mpeg'), false)

  // #11: body text containing "Path: turn.end" inside metadata must NOT end synthesis early
  const fakeMetaMsg = new TextEncoder().encode('Path:audio.metadata\r\nContent-Type:application/json\r\n\r\n{"note":"Path: turn.end is missing"}')
  const metaFrame = encodeWsFrame(0x1, fakeMetaMsg, new Uint8Array([0, 0, 0, 0]))
  const audioFrame = encodeWsFrame(0x2, new Uint8Array([0, 2, 0x41, 0x42, 0x49, 0x44, 0x33, 1]), new Uint8Array([0, 0, 0, 0]))
  const buf11 = new Uint8Array(audioFrame.length + metaFrame.length)
  buf11.set(audioFrame, 0)
  buf11.set(metaFrame, audioFrame.length)
  await assert.rejects(
    () => consumeEdgeWsAudioStream({ initialBuffer: buf11, readChunk: async () => ({ done: true }) }),
    /turn\.end/,
  )

  // #12: 2MiB valid frame coalesced with turn.end frame in same read must succeed!
  const twoMibAudio = new Uint8Array(2 * 1024 * 1024)
  twoMibAudio[0] = 0
  twoMibAudio[1] = 0
  const bigBin = encodeWsFrame(0x2, twoMibAudio, new Uint8Array([0, 0, 0, 0]))
  const endText = encodeWsFrame(0x1, new TextEncoder().encode('Path:turn.end\r\n\r\n'), new Uint8Array([0, 0, 0, 0]))
  const coalesced = new Uint8Array(bigBin.length + endText.length)
  coalesced.set(bigBin, 0)
  coalesced.set(endText, bigBin.length)
  const mergedOut = await consumeEdgeWsAudioStream({
    initialBuffer: new Uint8Array(0),
    readChunk: (() => {
      let sent = false
      return async () => (sent ? { done: true } : ((sent = true), { done: false, value: coalesced }))
    })(),
  })
  assert.equal(mergedOut.byteLength, 2 * 1024 * 1024 - 2)
})

test('codex round-3 regressions: stream swap during play, opponent rightward labels, empty t5 slot, slice bounds', async () => {
  // #3: if boundStream ends while a newer stream attaches mid-playback, old playback must NOT report played=true
  let stream1State = 'live'
  let streamCount = 0
  let finishSrc
  const host = {
    AudioContext: class FakeAC {
      constructor() { this.sampleRate = 48000; this.state = 'running'; this.currentTime = 0 }
      resume() { return Promise.resolve() }
      createMediaStreamDestination() {
        streamCount += 1
        const id = streamCount
        return {
          stream: {
            id,
            get active() { return id === 1 ? stream1State === 'live' : true },
            getAudioTracks: () => [
              {
                get readyState() { return id === 1 ? stream1State : 'live' },
                stop() { if (id === 1) stream1State = 'ended' },
              },
            ],
          },
        }
      }
      createGain() { return { gain: { value: 1 }, connect() {} } }
      createBiquadFilter() { return { type: '', frequency: { value: 0 }, gain: { value: 0 }, connect() {} } }
      createBuffer(ch, len) { return { duration: len / 48000, getChannelData: () => new Float32Array(len) } }
      createBufferSource() {
        const src = {
          loop: false,
          playbackRate: { value: 1 },
          connect() {},
          start() {
            if (!src.loop) finishSrc = () => src.onended?.()
          },
          stop() {},
        }
        return src
      }
      decodeAudioData() { return Promise.resolve({ duration: 5 }) }
    },
    navigator: { mediaDevices: { getUserMedia: async () => ({}), enumerateDevices: async () => [] } },
  }
  const ctrl = createVirtualMicController(host)
  ctrl.patchNavigator()
  await ctrl.prepareTurns(
    [{ clips: [{ buffer: new ArrayBuffer(16), isOfficial: true }] }, { clips: [{ buffer: new ArrayBuffer(16), isOfficial: true }] }],
    { leadWaitMs: 50, tailPadMs: 0 },
  )
  ctrl.acquireVirtualStream()
  // Start manual playNext bound to stream #1
  const p = ctrl.playNext({ waitReady: false, requireAttached: true })
  await new Promise((r) => setTimeout(r, 15))
  // End stream #1 and attach stream #2 before stream #1's playback finishes
  stream1State = 'ended'
  ctrl.acquireVirtualStream()
  finishSrc?.()
  const res = await p
  assert.equal(res.played, false)
  assert.equal(res.trackEnded, true)
  assert.equal(ctrl.status().plays, 0)

  // #6: opponent rightward label skipped & "当前对手 99 分\nAI评分" rejected
  assert.equal(parseReportText('对手 AI 评分: 99\n我的 AI 评分: 42').score, 42)
  assert.equal(parseReportText('当前对手 99 分\nAI评分').score, null)
  assert.equal(parseReportText('挑战成功！击败了 99% 的对手\n98 分\nAI评分').score, 98)

  // #8a: interior empty t5 slot ("w3#0-500!!w3#900-1300") flags unsupported
  const emptySlotPlan = speakingPlanFromLevelInfo({
    status: 1,
    data: {
      levelId: 't5_empty_slot',
      resourcePrefixPath: 'https://kyxl-column-res.fifedu.com/d/',
      content: {
        moshi: [{ name: '挑战', showtype: 't5', question: { qcontent: { audio_path: 'f.mp3', roles: 'w3', times: 'w3#0-500!!w3#900-1300', text: 'w3: A##w3: B##w3: C' } } }],
      },
    },
  })
  assert.equal(emptySlotPlan.supported, false)
  assert.ok(emptySlotPlan.missingTurnCount >= 1)

  // #8b: exact 50ms boundary slices allowed, overshooting endMs rejected
  assert.equal(computeSliceWindow(5, 4950, 5000).invalid, false)
  assert.equal(computeSliceWindow(5, 100, 150).invalid, false)
  assert.equal(computeSliceWindow(5, 4900, 6000).invalid, true)
})
