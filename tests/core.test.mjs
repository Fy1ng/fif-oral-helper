import test from 'node:test'
import assert from 'node:assert/strict'

import {
  answersFromLevelInfo,
  buildTestUrl,
  classifyLevel,
  decodeJwtPayload,
  extractUserFromToken,
  isFifOrigin,
  normalizeAnswerKeys,
  normalizeTaskList,
  normalizeTaskUnits,
  normalizeUnitLevels,
  parseReportText,
  parseUrlQueryParams,
} from '../src/core/fif-parser.js'

import {
  buildBatchItems,
  completeCurrentBatchItem,
  createBatchRun,
  isBatchRunActiveForTab,
  markCurrentItemRunning,
  markCurrentItemSubmitAttempted,
  normalizeSettings,
  stopBatchRun,
  summarizeBatchRun,
} from '../src/core/batch-state.js'

import {
  clickConfirmDialogIfPresent,
  clickSubmitButton,
  detectFrameRole,
  extractOptionKey,
  fillListeningQuestions,
  findChallengeSwitchTarget,
  isOptionSelected,
  matchOptionInContainer,
} from '../src/core/dom-solver.js'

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
} = {}) {
  const classSet = new Set(className.split(/\s+/).filter(Boolean))
  const el = {
    tagName: tag.toUpperCase(),
    className,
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
  if (sel === 'i') return el.tagName === 'I'
  if (sel.startsWith('.')) return el.classList.contains(sel.slice(1))
  if (sel === '[role="radio"]') return el.getAttribute('role') === 'radio'
  if (sel === '[role="checkbox"]') return el.getAttribute('role') === 'checkbox'
  if (sel === '[role="tab"]') return el.getAttribute('role') === 'tab'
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
            showtype: 'l3',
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
  assert.equal(classifyLevel('Section A', listeningBody.data.content.moshi[0].question.qcontent), 'listening')

  const speakingBody = {
    status: 1,
    data: {
      content: {
        moshi: [
          {
            name: '挑战',
            question: {
              qcontent: {
                item: [{ questions: [{ title: 'Read this sentence aloud.', recordingTime: '1#30' }] }],
              },
            },
          },
        ],
      },
    },
  }
  assert.equal(answersFromLevelInfo(speakingBody), null)
  assert.equal(classifyLevel('Section A1', speakingBody.data.content.moshi[0].question.qcontent), 'speaking')
})

test('parseReportText handles per-question score fractions and AI评分 fallback', () => {
  const fracReport = parseReportText(
    '题目解析\n题目分数 12分 / 12分\n我的答案 C\n正确答案 C\n题目分数 0分 / 16分\n我的答案 D\n正确答案 A',
  )
  assert.equal(fracReport.hasReport, true)
  assert.equal(fracReport.gotSum, 12)
  assert.equal(fracReport.fullSum, 28)
  assert.equal(fracReport.score, 43)
  assert.deepEqual(fracReport.mine, ['C', 'D'])
  assert.deepEqual(fracReport.right, ['C', 'A'])

  const aiScoreReport = parseReportText('Section A\n挑战失败！请再接再厉\n84\nAI评分\n题目解析\n正确答案 A')
  assert.equal(aiScoreReport.score, 84)
  assert.equal(aiScoreReport.passed, false)
})

test('task/unit/level normalizers handle mixed API keys', () => {
  assert.deepEqual(
    normalizeTaskList({ data: { ttiList: [{ id: 101, taskName: '六级听力21年-3' }] } })[0].taskId,
    '101',
  )
  assert.deepEqual(
    normalizeTaskUnits({ data: { ttdList: [{ unitid: 'u9', unitName: '2021年12月六级真题1' }] } })[0].unitId,
    'u9',
  )
  const lvls = normalizeUnitLevels({
    data: { levelList: [{ levelId: 'g1', levelName: 'Section A', levelScore: '84' }] },
  })
  assert.equal(lvls[0].score, 84)
})

test('batch state machine filters levels, isolates tabs, and advances cleanly', () => {
  const settings = normalizeSettings({ minClickDelayMs: 900, maxClickDelayMs: 400, targetScore: 60 })
  assert.equal(settings.maxClickDelayMs, 900)

  const items = buildBatchItems(
    [
      { taskId: 't1', unitId: 'u1', levelId: 'l1', levelName: 'Section A', kind: 'listening', score: 0, hasAnswers: true },
      { taskId: 't1', unitId: 'u1', levelId: 'l2', levelName: 'Section B', kind: 'listening', score: 85, hasAnswers: true },
      { taskId: 't1', unitId: 'u1', levelId: 'l3', levelName: 'Section A1', kind: 'speaking', score: 0, hasAnswers: false },
      { taskId: 't1', unitId: 'u1', levelId: 'l4', levelName: 'Section C', kind: 'listening', score: null, hasAnswers: true },
    ],
    60,
  )
  assert.equal(items[0].status, 'pending')
  assert.equal(items[1].status, 'skipped')
  assert.equal(items[2].status, 'skipped')
  assert.equal(items[3].status, 'pending')

  let run = createBatchRun({ tabId: 'tabA', userId: 'u1', items, settings, now: 1000 })
  assert.equal(run.currentIndex, 0)
  assert.equal(isBatchRunActiveForTab(run, 'tabA', 2000), true)
  assert.equal(isBatchRunActiveForTab(run, 'tabB', 2000), false)
  assert.equal(isBatchRunActiveForTab(run, 'tabA', 1000 + 31 * 60 * 1000), false)

  run = markCurrentItemRunning(run, 2000)
  assert.equal(run.items[0].status, 'running')

  run = completeCurrentBatchItem(run, { ok: true, score: 100, rawScore: '100/100' }, 3000)
  assert.equal(run.items[0].status, 'done')
  assert.equal(run.currentIndex, 3)
  assert.equal(run.status, 'running')

  const stopped = stopBatchRun(markCurrentItemRunning(run, 3500), 4000)
  assert.equal(stopped.status, 'stopped')
  assert.equal(stopped.items[3].status, 'pending')

  run = completeCurrentBatchItem(run, { ok: true, score: 90 }, 5000)
  assert.equal(run.status, 'done')
  const sum = summarizeBatchRun(run)
  assert.deepEqual(sum, { total: 4, pending: 0, running: 0, done: 2, failed: 0, skipped: 2, avgScore: 95 })
})

test('dom-solver fills single, multi-choice, and paginated questions without double-toggling', async () => {
  const buildRadio = (key, label, initiallyChecked = false) => {
    const em = makeMockEl({ tag: 'em', text: key })
    const opt = makeMockEl({
      className: initiallyChecked ? 'van-radio checked' : 'van-radio',
      text: `${key} ${label}`,
      children: [em],
      onClick(el) {
        if (el.classList.contains('checked')) el.classList.remove('checked')
        else el.classList.add('checked')
      },
    })
    return opt
  }

  // Page 1 has 2 questions, page 2 has 1 question
  const q1a = buildRadio('A', 'He was enjoying his holiday.')
  const q1b = buildRadio('B', 'He was recovering in hospital.')
  const q2b = buildRadio('B', 'Multi choice B', true) // already checked
  const q2c = buildRadio('C', 'Multi choice C', false)
  const q3d = buildRadio('D', 'Page two answer')

  const page1Containers = [
    makeMockEl({ className: 'ti_container', children: [q1a, q1b] }),
    makeMockEl({ className: 'ti_container', children: [q2b, q2c] }),
  ]
  const page2Containers = [makeMockEl({ className: 'ti_container', children: [q3d] })]

  let currentPage = 1
  const nextBtn = makeMockEl({
    tag: 'button',
    text: '>',
    onClick() {
      currentPage = 2
    },
  })
  const submitLink = makeMockEl({ tag: 'a', className: 'top-submit', text: '完成' })
  const confirmBtn = makeMockEl({ tag: 'button', className: 'van-dialog__confirm', text: '确定' })

  const mockDoc = {
    body: { innerText: '' },
    querySelector(sel) {
      return mockDoc.querySelectorAll(sel)[0] || null
    },
    querySelectorAll(sel) {
      const root = makeMockEl({
        children: [
          ...(currentPage === 1 ? page1Containers : page2Containers),
          ...(currentPage === 1 ? [nextBtn] : []),
          submitLink,
          confirmBtn,
        ],
      })
      return root.querySelectorAll(sel)
    },
  }

  assert.equal(detectFrameRole('https://static.fifedu.com/listen/index.html', mockDoc, false), 'listen')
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
  assert.equal(res.totalMatched, 3)
  assert.equal(isOptionSelected(q1a), true)
  assert.equal(q2b._clicked || 0, 0) // already checked, never double-toggled!
  assert.equal(isOptionSelected(q2b), true)
  assert.equal(isOptionSelected(q2c), true)
  assert.equal(isOptionSelected(q3d), true)

  const sub = clickSubmitButton(mockDoc)
  assert.equal(sub.clicked, true)
  const conf = clickConfirmDialogIfPresent(mockDoc)
  assert.equal(conf.clicked, true)

  const tabDoc = {
    querySelectorAll(sel) {
      const tab = makeMockEl({ tag: 'div', className: 'el-tabs__item', text: '挑战' })
      return makeMockEl({ children: [tab] }).querySelectorAll(sel)
    },
  }
  const sw = findChallengeSwitchTarget(tabDoc)
  assert.equal(sw.found, true)
  assert.equal(sw.alreadyActive, false)
})

test('regressions: exp=0 expired, hash beats search, no practice fallback, bare 题目解析 rejected', () => {
  const zeroExpToken = makeFakeJwt({ user_id: 'u0', exp: 0 })
  assert.equal(extractUserFromToken(zeroExpToken, 1000).isExpired, true)

  // SPA hash gId must override outer search gId (including alias mismatch gId vs levelId)
  const parsedUrl = parseUrlQueryParams(
    'https://static.fifedu.com/student-h5/index.html?gId=old_id#/pages/webView/testWebView/testWebView?levelId=new_id',
  )
  assert.equal(parsedUrl.levelId, 'new_id')

  // Practice-only level is explicitly flagged isChallengeMode=false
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

  // When 挑战 mode exists without answers, never silently substitute 练习 answers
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
            question: {
              qcontent: {
                item: [{ questions: [{ title: 'Read aloud', recordingTime: '1#30' }] }],
              },
            },
          },
        ],
      },
    },
  }
  assert.equal(answersFromLevelInfo(mixedModeBody), null)

  // Bare "题目解析" heading without score/verdict/answers must NOT count as loaded report
  assert.equal(parseReportText('题目解析\n加载中...').hasReport, false)
})

test('regressions: multi-choice clears extra pre-selected options and flags broken clicks', async () => {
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

  // Q1: answer is A+B, but D was pre-selected -> must clear D and select A+B
  const q1a = buildCheckbox('A', 'Opt A', false)
  const q1b = buildCheckbox('B', 'Opt B', true)
  const q1d = buildCheckbox('D', 'Extra wrong D', true)
  const c1 = makeMockEl({ className: 'ti_container', children: [q1a, q1b, q1d] })

  const doc1 = {
    querySelectorAll: (sel) => makeMockEl({ children: [c1] }).querySelectorAll(sel),
  }
  const res1 = await fillListeningQuestions({
    doc: doc1,
    answers: [{ index: 1, keys: ['A', 'B'], texts: ['Opt A', 'Opt B'], multi: true, options: [] }],
    minDelayMs: 0,
    maxDelayMs: 0,
    sleepFn: async () => {},
  })
  assert.equal(res1.complete, true)
  assert.equal(isOptionSelected(q1a), true)
  assert.equal(isOptionSelected(q1b), true)
  assert.equal(isOptionSelected(q1d), false)

  // Q2: broken click fails to select A -> guard MUST mark complete=false
  const q2a = buildCheckbox('A', 'Broken A', false, true)
  const c2 = makeMockEl({ className: 'ti_container', children: [q2a] })
  const doc2 = {
    querySelectorAll: (sel) => makeMockEl({ children: [c2] }).querySelectorAll(sel),
  }
  const res2 = await fillListeningQuestions({
    doc: doc2,
    answers: [{ index: 1, keys: ['A'], texts: ['Broken A'], multi: false, options: [] }],
    minDelayMs: 0,
    maxDelayMs: 0,
    sleepFn: async () => {},
  })
  assert.equal(res2.complete, false)
  assert.equal(res2.totalMatched, 0)

  // Q3: unidentifiable pre-selected checkbox that cannot be cleared must fail verification
  const q3a = buildCheckbox('A', 'Opt A', true)
  const q3unknown = makeMockEl({
    className: 'van-checkbox checked',
    text: '自定义未编号项',
    onClick() {
      /* simulate failed deselect */
    },
  })
  const c3 = makeMockEl({ className: 'ti_container', children: [q3a, q3unknown] })
  const doc3 = {
    querySelectorAll: (sel) => makeMockEl({ children: [c3] }).querySelectorAll(sel),
  }
  const res3 = await fillListeningQuestions({
    doc: doc3,
    answers: [{ index: 1, keys: ['A'], texts: ['Opt A'], multi: true, options: [] }],
    minDelayMs: 0,
    maxDelayMs: 0,
    sleepFn: async () => {},
  })
  assert.equal(res3.complete, false)
  assert.equal(res3.totalMatched, 0)
})

test('regressions: batch state tracks submitAttempted flag across reloads', () => {
  const items = buildBatchItems(
    [{ taskId: 't1', unitId: 'u1', levelId: 'l1', levelName: 'Section A', kind: 'listening', score: 0, hasAnswers: true }],
    60,
  )
  let run = createBatchRun({ tabId: 'tab1', userId: 'u1', items, settings: {}, now: 1000 })
  assert.equal(run.items[0].submitAttempted, false)
  run = markCurrentItemRunning(run, 1500)
  run = markCurrentItemSubmitAttempted(run, 2000)
  assert.equal(run.items[0].submitAttempted, true)
})
