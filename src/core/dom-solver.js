export const DOM_SELECTORS = {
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

export function isElementVisible(el) {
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

export function detectFrameRole(href, doc, isTop = false) {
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

export function findQuestionContainers(doc) {
  if (!doc?.querySelectorAll) return []
  for (const sel of DOM_SELECTORS.containers) {
    const nodes = [...doc.querySelectorAll(sel)]
    if (nodes.length > 0) return nodes
  }
  return []
}

export function findOptionElements(containerEl) {
  if (!containerEl?.querySelectorAll) return []
  const primary = [...containerEl.querySelectorAll('.van-radio, .van-checkbox')]
  if (primary.length > 0) return primary
  return [...containerEl.querySelectorAll('[role="radio"], [role="checkbox"]')]
}

export function extractOptionKey(optionEl) {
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

export function isOptionSelected(optionEl) {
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

export function matchOptionInContainer(containerEl, targetKey, expectedText = '') {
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

export function findChallengeSwitchTarget(doc) {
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

export function findSpeakingStartButton(doc) {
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

export function findSpeakingStopButton(doc) {
  return findVisibleByExactLabels(
    doc,
    'button, a, [role="button"], .taste-button, .el-button',
    DOM_SELECTORS.speakingStopLabels,
  )
}

export function findSkipTipsTarget(doc) {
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

export function findSpeakingRetryButton(doc) {
  return findVisibleByExactLabels(
    doc,
    'button, a, [role="button"], .el-button',
    DOM_SELECTORS.speakingRetryLabels,
  )
}

export function clickSpeakingControl(doc, action) {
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

export function inspectSpeakingDom(doc) {
  return {
    hasStartBtn: Boolean(findSpeakingStartButton(doc)),
    hasStopBtn: Boolean(findSpeakingStopButton(doc)),
    hasSkipBtn: Boolean(findSkipTipsTarget(doc)),
  }
}

// ---- Listening DOM Helpers ----

export function findNextGroupButton(doc) {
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

export async function fillListeningQuestions({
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

export function findSubmitButton(doc) {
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

export function clickSubmitButton(doc) {
  const btn = findSubmitButton(doc)
  if (!btn) return { clicked: false, label: '' }
  btn.click()
  return { clicked: true, label: normalizeText(btn.textContent) || '完成' }
}

export function clickConfirmDialogIfPresent(doc) {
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
