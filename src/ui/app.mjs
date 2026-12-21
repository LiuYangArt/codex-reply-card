import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const app = new App({ name: 'Reply Card', version: '1.1.0' }, {});
const rootEl = document.getElementById('app');

let card = null;
let cardInitialized = false;
let capabilities = {};
let showSource = false;
let busyIndex = -1;
let isSubmitting = false;
let sentMap = new Map(); // actionIdx -> 'sent' | 'queued' | 'opened' | 'copied'
let questionSelections = new Map(); // qIdx -> Set<optIdx>
let questionTextAnswers = new Map(); // qIdx -> string (when options empty)
let multiSelectMode = false;
let selectedActions = new Set(); // Set<actionIdx>
let extraNote = '';
let submitState = ''; // '' | 'sent' | 'queued' | 'copied'
let highlightMissing = false;
let statusNote = '';
let statusTimer = null;

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInline(str) {
  const escaped = esc(str);
  return escaped
    .replace(/`([^`\n]+)`/g, '<code class="rc-code">$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br />');
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function flashStatus(msg) {
  statusNote = msg;
  const statusEl = document.getElementById('rc-meta-status');
  if (statusEl) {
    statusEl.innerHTML = `<span class="rc-status">${esc(statusNote)}</span>`;
  } else {
    render();
  }
  if (statusTimer) clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    if (statusNote === msg) {
      statusNote = '';
      const el = document.getElementById('rc-meta-status');
      if (el) {
        el.innerHTML = card?.footer ? `<span class="rc-footer">${formatInline(card.footer)}</span>` : '';
      } else {
        render();
      }
    }
  }, 2600);
}

function applyHostContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

function calloutIconSvg(tone) {
  if (tone === 'success') {
    return '<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.25"/><path d="M5.4 8.2 7.2 10l3.6-3.8"/></svg>';
  }
  if (tone === 'warning') {
    return '<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.3 14 13H2L8 2.3Z"/><path d="M8 6.3v3.1"/><circle cx="8" cy="11.2" r="0.6" fill="currentColor" stroke="none"/></svg>';
  }
  if (tone === 'danger') {
    return '<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.25"/><path d="M5.8 5.8 10.2 10.2M10.2 5.8 5.8 10.2"/></svg>';
  }
  return '<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.25"/><path d="M8 7.2v3.6"/><circle cx="8" cy="5.1" r="0.65" fill="currentColor" stroke="none"/></svg>';
}

function questionIconSvg() {
  return '<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.25"/><path d="M6.2 6.2a1.9 1.9 0 0 1 3.6.7c0 1.2-1.8 1.4-1.8 2.4"/><circle cx="8" cy="11.6" r="0.6" fill="currentColor" stroke="none"/></svg>';
}

function multiIconSvg() {
  return '<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.5"/><path d="M5.2 8.2 7.1 10.1 10.9 6.1"/></svg>';
}

function getOptionLabel(opt) {
  if (typeof opt === 'string') return opt;
  return opt?.label || opt?.value || '';
}

function getOptionValue(opt) {
  if (typeof opt === 'string') return opt;
  return opt?.value || opt?.label || '';
}

function isReplyAction(a) {
  return Boolean(a);
}

function getReplyActionCount(c) {
  if (!Array.isArray(c?.actions)) return 0;
  return c.actions.filter(isReplyAction).length;
}

function isQuestionAnswered(qIdx) {
  const q = card?.questions?.[qIdx];
  if (!q) return false;
  if (Array.isArray(q.options) && q.options.length > 0) {
    return (questionSelections.get(qIdx)?.size || 0) > 0;
  }
  return (questionTextAnswers.get(qIdx) || '').trim().length > 0;
}

function getAnsweredQuestionCount() {
  if (!Array.isArray(card?.questions)) return 0;
  let count = 0;
  for (let i = 0; i < card.questions.length; i += 1) {
    if (isQuestionAnswered(i)) count += 1;
  }
  return count;
}

function getQuestionAnswers() {
  if (!Array.isArray(card?.questions)) return [];
  const results = [];
  card.questions.forEach((item, qIdx) => {
    if (Array.isArray(item.options) && item.options.length > 0) {
      const picked = questionSelections.get(qIdx);
      if (picked && picked.size > 0) {
        const answers = [...picked]
          .sort((a, b) => a - b)
          .map((oIdx) => getOptionValue(item.options[oIdx]))
          .filter(Boolean);
        if (answers.length > 0) {
          results.push({ q: item.q, answers });
        }
      }
    } else {
      const txt = (questionTextAnswers.get(qIdx) || '').trim();
      if (txt) {
        results.push({ q: item.q, answers: [txt] });
      }
    }
  });
  return results;
}

function buildCombinedMessage(extraActionIdx = -1) {
  const chosenActions =
    extraActionIdx >= 0 && card?.actions?.[extraActionIdx]
      ? [card.actions[extraActionIdx]]
      : [...selectedActions]
          .sort((a, b) => a - b)
          .map((i) => card?.actions?.[i])
          .filter(isReplyAction);

  const qAnswers = getQuestionAnswers();
  const note = extraNote.trim();

  if (chosenActions.length === 1 && qAnswers.length === 0 && !note) {
    return chosenActions[0].message || chosenActions[0].label;
  }

  const parts = [];

  if (chosenActions.length === 1) {
    parts.push(chosenActions[0].message || chosenActions[0].label);
  } else if (chosenActions.length > 1) {
    const lines = chosenActions.map((a) => `- ${a.message || a.label}`);
    parts.push(`我选择以下多项：\n${lines.join('\n')}`);
  }

  if (qAnswers.length > 0) {
    const lines = qAnswers.map((item) => `- ${item.q}：${item.answers.join('、')}`);
    parts.push(`确认以下问题：\n${lines.join('\n')}`);
  }

  if (note) {
    parts.push(`补充说明：${note}`);
  }

  return parts.join('\n\n');
}

async function dispatchText(text, mode = 'send') {
  if (mode === 'queue') {
    if (capabilities.updateModelContext) {
      await app.updateModelContext({
        content: [{ type: 'text', text }],
      });
      return 'queued';
    }
    const ok = await copyText(text);
    return ok ? 'copied' : 'unsupported';
  }

  if (capabilities.message) {
    const result = await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text }],
    });
    if (result?.isError) throw new Error('未发送');
    return 'sent';
  }
  if (window.openai?.sendFollowUpMessage) {
    await window.openai.sendFollowUpMessage({ prompt: text });
    return 'sent';
  }
  const ok = await copyText(text);
  return ok ? 'copied' : 'unsupported';
}

function statusTextForOutcome(outcome, withAnswers = false) {
  if (outcome === 'sent') return withAnswers ? '已连同所选回答发送到对话' : '已发送到对话';
  if (outcome === 'queued') return withAnswers ? '已连同所选回答附入下一条消息' : '已附入下一条消息';
  if (outcome === 'copied') return '已复制内容（当前视图无对话发送权限）';
  return '当前视图不支持发送消息';
}

async function handleActionClick(idx, ev) {
  if (!card?.actions?.[idx] || busyIndex !== -1 || isSubmitting) return;
  const action = card.actions[idx];

  const replyCount = getReplyActionCount(card);

  // Ctrl/Cmd/Shift + Click enters multi-select mode directly
  if (!multiSelectMode && replyCount >= 2 && (ev?.ctrlKey || ev?.metaKey || ev?.shiftKey)) {
    multiSelectMode = true;
    selectedActions.add(idx);
    submitState = '';
    highlightMissing = false;
    render(`btn-action-${idx}`);
    flashStatus('已进入多选模式，继续点选后点下方发送');
    return;
  }

  // Multi-select mode toggles selection without sending immediately
  if (multiSelectMode) {
    if (selectedActions.has(idx)) {
      selectedActions.delete(idx);
    } else {
      selectedActions.add(idx);
    }
    submitState = '';
    highlightMissing = false;
    render(`btn-action-${idx}`);
    return;
  }

  // Single-click send (automatically attaches answered questions + extra note if present)
  const hasExtras = getAnsweredQuestionCount() > 0 || extraNote.trim().length > 0;
  const text = buildCombinedMessage(idx);
  const mode = action.mode === 'queue' ? 'queue' : 'send';
  busyIndex = idx;
  render();

  try {
    const outcome = await dispatchText(text, mode);
    if (outcome !== 'unsupported') {
      sentMap.set(idx, outcome);
      if (hasExtras) submitState = outcome;
    }
    flashStatus(statusTextForOutcome(outcome, hasExtras));
  } catch (err) {
    flashStatus(`操作失败：${err?.message || err}`);
  } finally {
    busyIndex = -1;
    render();
  }
}

async function handleUnifiedSubmit(mode = 'send') {
  if (isSubmitting || busyIndex !== -1) return;
  const text = buildCombinedMessage(-1);
  if (!text) {
    highlightMissing = true;
    render();
    flashStatus('请先点选上方选项或填写补充说明');
    const firstTarget = rootEl.querySelector('.rc-q-input, .rc-q-free, .rc-btn-check, #rc-extra-note');
    if (firstTarget) firstTarget.focus();
    return;
  }

  isSubmitting = true;
  highlightMissing = false;
  render();

  try {
    const outcome = await dispatchText(text, mode);
    if (outcome !== 'unsupported') {
      submitState = outcome;
      selectedActions.forEach((idx) => sentMap.set(idx, outcome));
    }
    flashStatus(statusTextForOutcome(outcome, getAnsweredQuestionCount() > 0));
  } catch (err) {
    flashStatus(`操作失败：${err?.message || err}`);
  } finally {
    isSubmitting = false;
    render();
  }
}

function getSubmitSummary() {
  const qTotal = Array.isArray(card?.questions) ? card.questions.length : 0;
  const qDone = getAnsweredQuestionCount();
  const aCount = multiSelectMode ? selectedActions.size : 0;
  const hasNote = extraNote.trim().length > 0;
  const totalCount = qDone + aCount + (hasNote ? 1 : 0);

  const pieces = [];
  if (qTotal > 0) pieces.push(`问题 ${qDone}/${qTotal}`);
  if (multiSelectMode) pieces.push(`动作 ${aCount} 项`);
  if (hasNote) pieces.push('含补充说明');

  const summary =
    totalCount > 0 ? `已选：${pieces.join(' · ')}` : qTotal > 0 ? `共 ${qTotal} 题待确认，点选后可一键发送` : '勾选多项后点发送';

  let sendLabel = '发送回答';
  if (isSubmitting) {
    sendLabel = '发送中…';
  } else if (submitState === 'sent') {
    sendLabel = totalCount > 0 ? `已发送 (${totalCount}) ✓` : '已发送 ✓';
  } else if (submitState === 'queued') {
    sendLabel = '已附入下一条 ✓';
  } else if (totalCount > 0) {
    sendLabel = multiSelectMode || aCount > 0 ? `发送已选 (${totalCount})` : `发送回答 (${qDone}/${qTotal || totalCount})`;
  } else if (multiSelectMode) {
    sendLabel = '发送已选';
  }

  return { summary, sendLabel, totalCount, qDone, qTotal };
}

function syncSubmitBarInPlace() {
  const { summary, sendLabel, qDone, qTotal } = getSubmitSummary();
  const sumEl = document.getElementById('rc-submit-summary');
  if (sumEl) sumEl.textContent = summary;
  const sendBtn = document.getElementById('rc-submit-send');
  if (sendBtn) sendBtn.textContent = sendLabel;
  const progEl = document.getElementById('rc-q-progress');
  if (progEl && qTotal > 0) {
    const complete = qDone === qTotal;
    progEl.textContent = complete ? `已选 ${qDone}/${qTotal} ✓` : `已选 ${qDone}/${qTotal}`;
    progEl.classList.toggle('is-complete', complete);
  }
}

function renderHeader(c) {
  if (!c.title && !c.subtitle && !c.badge) return '';
  const badgeHtml = c.badge?.text
    ? `<span class="rc-badge rc-tone-${esc(c.badge.tone || 'neutral')}">${esc(c.badge.text)}</span>`
    : '';
  return `
    <div class="rc-header">
      <div class="rc-header-top">
        ${c.title ? `<h3 class="rc-title">${formatInline(c.title)}</h3>` : '<span></span>'}
        ${badgeHtml}
      </div>
      ${c.subtitle ? `<div class="rc-subtitle">${formatInline(c.subtitle)}</div>` : ''}
    </div>
  `;
}

function renderMetrics(c) {
  if (!Array.isArray(c.metrics) || c.metrics.length === 0) return '';
  const items = c.metrics
    .map((m) => {
      const toneClass = m.tone && m.tone !== 'neutral' ? ` rc-metric-val-${esc(m.tone)}` : '';
      return `
        <div class="rc-metric">
          <div class="rc-metric-label">${esc(m.label)}</div>
          <div class="rc-metric-val${toneClass}">${esc(m.value)}</div>
          ${m.note ? `<div class="rc-metric-note">${formatInline(m.note)}</div>` : ''}
        </div>
      `;
    })
    .join('');
  return `<div class="rc-metrics">${items}</div>`;
}

function renderKv(c) {
  if (!Array.isArray(c.kv) || c.kv.length === 0) return '';
  const rows = c.kv
    .map(
      (row) => `
      <div class="rc-kv-row">
        <div class="rc-kv-k">${esc(row.k)}</div>
        <div class="rc-kv-v${row.mono ? ' rc-mono' : ''}">${formatInline(row.v)}</div>
      </div>
    `,
    )
    .join('');
  return `<div class="rc-kv">${rows}</div>`;
}

function renderSteps(c) {
  if (!Array.isArray(c.steps) || c.steps.length === 0) return '';
  const firstPendingIdx = c.steps.findIndex((s) => !s.done);
  const items = c.steps
    .map((st, idx) => {
      const isDone = st.done === true;
      const isActive = !isDone && idx === firstPendingIdx;
      const badgeClass = isDone ? 'rc-step-num is-done' : isActive ? 'rc-step-num is-active' : 'rc-step-num';
      const badgeInner = isDone ? '✓' : String(idx + 1);
      return `
        <div class="rc-step">
          <div class="${badgeClass}">${badgeInner}</div>
          <div class="rc-step-body">
            <div class="rc-step-title">${formatInline(st.title)}</div>
            ${st.detail ? `<div class="rc-step-detail">${formatInline(st.detail)}</div>` : ''}
          </div>
        </div>
      `;
    })
    .join('');
  return `<div class="rc-steps">${items}</div>`;
}

function renderCallout(c) {
  if (!c.callout) return '';
  const tone = c.callout.tone || 'info';
  return `
    <div class="rc-callout rc-callout-${esc(tone)}">
      <div class="rc-callout-head">
        <span class="rc-callout-icon">${calloutIconSvg(tone)}</span>
        ${c.callout.title ? `<span class="rc-callout-title">${formatInline(c.callout.title)}</span>` : ''}
      </div>
      ${c.callout.text ? `<div class="rc-callout-text">${formatInline(c.callout.text)}</div>` : ''}
    </div>
  `;
}

function renderQuestions(c) {
  if (!Array.isArray(c.questions) || c.questions.length === 0) return '';
  const total = c.questions.length;
  const answered = getAnsweredQuestionCount();
  const allDone = answered === total;

  const itemsHtml = c.questions
    .map((item, qIdx) => {
      const done = isQuestionAnswered(qIdx);
      const isMulti = item.multi === true;
      const picked = questionSelections.get(qIdx) || new Set();
      let controlsHtml = '';

      if (Array.isArray(item.options) && item.options.length > 0) {
        const inputType = isMulti ? 'checkbox' : 'radio';
        const optsHtml = item.options
          .map((opt, oIdx) => {
            const checked = picked.has(oIdx);
            const id = `rc-q-${qIdx}-o-${oIdx}`;
            const label = getOptionLabel(opt);
            return `
              <div class="rc-q-opt-wrap">
                <input
                  type="${inputType}"
                  id="${id}"
                  name="rc-q-${qIdx}"
                  class="rc-visually-hidden rc-q-input"
                  data-q-idx="${qIdx}"
                  data-o-idx="${oIdx}"
                  ${checked ? 'checked' : ''}
                  ${isSubmitting ? 'disabled' : ''}
                />
                <label for="${id}" class="rc-q-opt ${isMulti ? 'is-multi' : 'is-single'} ${checked ? 'is-selected' : ''}">
                  <span class="rc-q-indicator" aria-hidden="true">${checked && isMulti ? '✓' : ''}</span>
                  <span class="rc-q-opt-label">${formatInline(label)}</span>
                </label>
              </div>
            `;
          })
          .join('');
        controlsHtml = `<div class="rc-q-options">${optsHtml}</div>`;
      } else {
        const freeVal = questionTextAnswers.get(qIdx) || '';
        controlsHtml = `<input type="text" class="rc-text-input rc-q-free" data-q-free="${qIdx}" placeholder="输入你的回答…" value="${esc(freeVal)}" aria-label="${esc(item.q)}" ${isSubmitting ? 'disabled' : ''} />`;
      }

      return `
        <fieldset class="rc-q-item ${done ? 'is-answered' : ''}">
          <legend class="rc-q-legend">
            <span class="rc-q-num ${done ? 'is-answered' : ''}" aria-hidden="true">${done ? '✓' : qIdx + 1}</span>
            <span class="rc-q-text">${formatInline(item.q)}</span>
            ${isMulti ? '<span class="rc-q-tag">多选</span>' : ''}
          </legend>
          ${controlsHtml}
        </fieldset>
      `;
    })
    .join('');

  return `
    <section class="rc-questions ${highlightMissing && answered === 0 ? 'is-missing' : ''}" aria-label="待确认问题">
      <div class="rc-q-header">
        <div class="rc-q-header-left">
          <span class="rc-q-icon">${questionIconSvg()}</span>
          <span class="rc-q-heading">待确认问题</span>
        </div>
        <div class="rc-q-header-right">
          <span id="rc-q-progress" class="rc-q-progress ${allDone ? 'is-complete' : ''}">
            ${allDone ? `已选 ${answered}/${total} ✓` : `已选 ${answered}/${total}`}
          </span>
          ${answered > 0 ? '<button type="button" class="rc-link-btn" id="rc-q-clear">清空</button>' : ''}
        </div>
      </div>
      <div class="rc-q-list">${itemsHtml}</div>
    </section>
  `;
}

function renderActions(c) {
  if (!Array.isArray(c.actions) || c.actions.length === 0) return '';
  const replyCount = getReplyActionCount(c);
  const hasQuestions = Array.isArray(c.questions) && c.questions.length > 0;
  const answeredCount = getAnsweredQuestionCount();
  const busyAll = busyIndex !== -1 || isSubmitting;

  let barHtml = '';
  if (replyCount >= 2 || (hasQuestions && replyCount >= 1)) {
    let hintText = '快速回复';
    if (multiSelectMode) {
      hintText = '多选已开启：勾选多项后点下方发送';
    } else if (hasQuestions && answeredCount > 0) {
      hintText = '点选下方按钮将一并带上已选回答';
    } else if (hasQuestions) {
      hintText = '可先点选上方问题，再点下方方案一键发送';
    }

    const toggleHtml =
      replyCount >= 2
        ? `<button type="button" id="rc-toggle-multi" class="rc-mode-toggle ${multiSelectMode ? 'is-active' : ''}" aria-pressed="${multiSelectMode ? 'true' : 'false'}" title="切换多选模式（也可按住 Ctrl/Cmd 点击按钮多选）" ${busyAll ? 'disabled' : ''}>
            <span class="rc-mode-icon">${multiIconSvg()}</span>
            <span>多选</span>
          </button>`
        : '';

    barHtml = `
      <div class="rc-actions-bar">
        <span class="rc-actions-hint">${esc(hintText)}</span>
        ${toggleHtml}
      </div>
    `;
  }

  const btns = c.actions
    .map((a, idx) => {
      const isReply = isReplyAction(a);
      if (multiSelectMode && isReply) {
        const isSelected = selectedActions.has(idx);
        const classes = ['rc-btn', 'rc-btn-check'];
        if (isSelected) classes.push('is-selected');
        return `<button type="button" id="btn-action-${idx}" class="${classes.join(' ')}" data-action-idx="${idx}" aria-pressed="${isSelected ? 'true' : 'false'}" ${busyAll ? 'disabled' : ''}>
          <span class="rc-check-box" aria-hidden="true">${isSelected ? '✓' : ''}</span>
          <span>${esc(a.label)}</span>
        </button>`;
      }

      const doneState = sentMap.get(idx);
      const isBusy = busyIndex === idx;
      const classes = ['rc-btn'];
      if (a.primary) classes.push('rc-btn-primary');
      if (doneState) classes.push('is-done');
      const suffix = isBusy
        ? ' …'
        : doneState === 'sent'
          ? ' ✓'
          : doneState === 'queued'
            ? ' +✓'
            : doneState === 'copied' ? ' ✓' : '';
      return `<button type="button" id="btn-action-${idx}" class="${classes.join(' ')}" data-action-idx="${idx}" ${busyAll ? 'disabled' : ''}>${esc(a.label)}${suffix}</button>`;
    })
    .join('');

  return `
    <div class="rc-actions-section ${highlightMissing && multiSelectMode && selectedActions.size === 0 ? 'is-missing' : ''}">
      ${barHtml}
      <div class="rc-actions">${btns}</div>
    </div>
  `;
}

function renderSubmitBar(c) {
  const hasQuestions = Array.isArray(c.questions) && c.questions.length > 0;
  if (!hasQuestions && !multiSelectMode) return '';

  const { summary, sendLabel } = getSubmitSummary();
  const disabledAttr = isSubmitting || busyIndex !== -1 ? 'disabled' : '';

  return `
    <div class="rc-submit-bar">
      <input
        type="text"
        id="rc-extra-note"
        class="rc-text-input"
        placeholder="补充说明（可选，按 Enter 直接发送）…"
        aria-label="补充说明"
        value="${esc(extraNote)}"
        ${disabledAttr}
      />
      <div class="rc-submit-row">
        <span class="rc-submit-summary" id="rc-submit-summary" aria-live="polite">${esc(summary)}</span>
        <div class="rc-submit-btns">
          ${capabilities.updateModelContext ? `<button type="button" class="rc-btn rc-btn-subtle" id="rc-submit-queue" ${disabledAttr}>附入下一条</button>` : ''}
          <button type="button" class="rc-btn rc-btn-primary" id="rc-submit-send" ${disabledAttr}>${esc(sendLabel)}</button>
        </div>
      </div>
    </div>
  `;
}

function renderSourceView(c) {
  const formatted = JSON.stringify(c, null, 2);
  return `
    <div class="rc-source-wrap">
      <div class="rc-source-bar">
        <span class="rc-source-label">Card JSON</span>
        <button type="button" class="rc-link-btn" id="rc-copy-src">Copy</button>
      </div>
      <pre class="rc-source-pre">${esc(formatted)}</pre>
    </div>
  `;
}

function render(restoreFocusId = '') {
  if (!card) {
    rootEl.innerHTML = '<div class="rc-card rc-loading">Loading card…</div>';
    return;
  }

  const bodyHtml = showSource
    ? renderSourceView(card)
    : [
        renderHeader(card),
        renderMetrics(card),
        renderKv(card),
        renderSteps(card),
        renderCallout(card),
        renderQuestions(card),
        renderActions(card),
        renderSubmitBar(card),
      ]
        .filter(Boolean)
        .join('');

  rootEl.innerHTML = `
    <div class="rc-shell">
      <div class="rc-card">
        ${bodyHtml || '<div class="rc-empty">Empty card</div>'}
      </div>
      <div class="rc-meta-bar">
        <div class="rc-meta-left" id="rc-meta-status" role="status" aria-live="polite">
          ${statusNote ? `<span class="rc-status">${esc(statusNote)}</span>` : card.footer ? `<span class="rc-footer">${formatInline(card.footer)}</span>` : ''}
        </div>
        <button type="button" class="rc-link-btn" id="rc-toggle-src">${showSource ? '← Card' : '&lt;&gt; Source'}</button>
      </div>
    </div>
  `;

  // Bind question radio/checkbox inputs
  rootEl.querySelectorAll('.rc-q-input').forEach((input) => {
    input.addEventListener('change', () => {
      const qIdx = Number(input.getAttribute('data-q-idx'));
      const oIdx = Number(input.getAttribute('data-o-idx'));
      const q = card?.questions?.[qIdx];
      if (!q) return;
      if (q.multi) {
        const set = questionSelections.get(qIdx) || new Set();
        if (input.checked) set.add(oIdx);
        else set.delete(oIdx);
        questionSelections.set(qIdx, set);
      } else {
        questionSelections.set(qIdx, new Set([oIdx]));
      }
      submitState = '';
      highlightMissing = false;
      render(input.id);
    });
  });

  // Bind free-text question fallback inputs (in-place update, no IME disruption)
  rootEl.querySelectorAll('.rc-q-free').forEach((input) => {
    input.addEventListener('input', () => {
      const qIdx = Number(input.getAttribute('data-q-free'));
      questionTextAnswers.set(qIdx, input.value);
      submitState = '';
      highlightMissing = false;
      syncSubmitBarInPlace();
    });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.isComposing) {
        ev.preventDefault();
        void handleUnifiedSubmit('send');
      }
    });
  });

  // Clear questions button
  const clearQBtn = document.getElementById('rc-q-clear');
  if (clearQBtn) {
    clearQBtn.addEventListener('click', () => {
      questionSelections = new Map();
      questionTextAnswers = new Map();
      submitState = '';
      render();
    });
  }

  // Toggle multi-select mode
  const toggleMultiBtn = document.getElementById('rc-toggle-multi');
  if (toggleMultiBtn) {
    toggleMultiBtn.addEventListener('click', () => {
      multiSelectMode = !multiSelectMode;
      if (!multiSelectMode) {
        selectedActions = new Set();
      }
      submitState = '';
      highlightMissing = false;
      render('rc-toggle-multi');
    });
  }

  // Action buttons
  rootEl.querySelectorAll('[data-action-idx]').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      const idx = Number(btn.getAttribute('data-action-idx'));
      void handleActionClick(idx, ev);
    });
  });

  // Extra note input (in-place update, IME-safe Enter)
  const noteInput = document.getElementById('rc-extra-note');
  if (noteInput) {
    noteInput.addEventListener('input', () => {
      extraNote = noteInput.value;
      submitState = '';
      highlightMissing = false;
      syncSubmitBarInPlace();
    });
    noteInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.isComposing) {
        ev.preventDefault();
        void handleUnifiedSubmit('send');
      }
    });
  }

  // Unified submit buttons
  const sendBtn = document.getElementById('rc-submit-send');
  if (sendBtn) {
    sendBtn.addEventListener('click', () => {
      void handleUnifiedSubmit('send');
    });
  }
  const queueBtn = document.getElementById('rc-submit-queue');
  if (queueBtn) {
    queueBtn.addEventListener('click', () => {
      void handleUnifiedSubmit('queue');
    });
  }

  // Source toggle & copy
  const toggleBtn = document.getElementById('rc-toggle-src');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      showSource = !showSource;
      render();
    });
  }

  const copyBtn = document.getElementById('rc-copy-src');
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      const ok = await copyText(JSON.stringify(card, null, 2));
      flashStatus(ok ? '已复制 JSON' : '复制失败');
    });
  }

  if (restoreFocusId) {
    const target = document.getElementById(restoreFocusId);
    if (target) target.focus();
  }
}

function initCardState(nextCard) {
  card = nextCard;
  if (!cardInitialized) {
    cardInitialized = true;
    sentMap = new Map();
    questionSelections = new Map();
    questionTextAnswers = new Map();
    selectedActions = new Set();
    extraNote = '';
    submitState = '';
    highlightMissing = false;
    multiSelectMode = Boolean(nextCard?.multiActions && getReplyActionCount(nextCard) >= 2);
  } else if (nextCard?.multiActions && getReplyActionCount(nextCard) >= 2 && selectedActions.size === 0) {
    multiSelectMode = true;
  }
  render();
}

// Register handlers BEFORE connect()
function pair(line) {
  const index = line.search(/[:：]/);
  return index < 0 ? ['', line] : [line.slice(0, index).trim(), line.slice(index + 1).trim()];
}

function showCard(input) {
  if (!input?.title || cardInitialized) return;
  const { title, subtitle, badge, metrics, kv, steps, callout, questions, actions, multi } = input;
  initCardState({
    title, subtitle, questions,
    badge: badge && { text: badge, tone: 'info' },
    metrics: metrics?.map(line => {
      const [label, value] = pair(line);
      return { label, value };
    }),
    kv: kv?.map(line => {
      const [key, value] = pair(line);
      return { k: key, v: value };
    }),
    steps: steps?.map(title => ({ title })),
    callout: callout && { text: callout, tone: 'info' },
    actions: actions?.map((label, index) => ({ label, primary: index === 0 })),
    multiActions: multi,
  });
}

app.ontoolinput = ({ arguments: input }) => showCard(input);
app.ontoolresult = result => showCard(result._meta?.card);

app.onhostcontextchanged = (ctx) => {
  applyHostContext(ctx);
};

render();

app
  .connect()
  .then(() => {
    capabilities = app.getHostCapabilities() || {};
    applyHostContext(app.getHostContext());
    if (cardInitialized) render();
  })
  .catch((err) => {
    statusNote = `Host connect error: ${err?.message || err}`;
    render();
  });
