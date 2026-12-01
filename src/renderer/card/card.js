'use strict';
/* global rey */
// The card next to the island: replies, typing, task offers/approvals, history, settings.

const $ = (id) => document.getElementById(id);
const VIEWS = ['home', 'composer', 'reply', 'approval', 'dictation', 'history', 'settings', 'sessions'];
let view = 'home';
let status = null;
let installing = false;
let hideTimer = null;
let hovering = false;

// ---- View switching & sizing --------------------------------------------------
function show(name) {
  view = name;
  VIEWS.forEach((v) => { $(`view-${v}`).hidden = v !== name; });
  document.querySelectorAll('[role="tab"]').forEach((t) => t.classList.toggle('active', t.dataset.view === name));
  clearTimeout(hideTimer);
  if (name === 'history') loadHistory();
  if (name === 'sessions') loadSessions();
  if (name === 'settings' || name === 'home') loadStatus();
  reportHeight();
}

let heightQueued = false;
let reportedHeight = null;
function reportHeight() {
  if (heightQueued) return;
  heightQueued = true;
  requestAnimationFrame(() => {
    heightQueued = false;
    // The height the content wants, not what the window allows now: the card is capped to its
    // window (main may shorten it so it never covers the island), so the visible view's hidden
    // overflow is added back, or a short window could never grow again.
    const view = document.querySelector('.view:not([hidden])');
    const hidden = view ? Math.max(0, view.scrollHeight - view.clientHeight) : 0;
    const height = Math.ceil($('card').getBoundingClientRect().height + hidden) + 4;
    if (height !== reportedHeight) { reportedHeight = height; rey.setHeight(height); }
  });
}
new ResizeObserver(reportHeight).observe($('card'));
// Content growing inside a capped card doesn't resize the card itself.
new MutationObserver(reportHeight).observe($('card'), { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class'] });

document.querySelectorAll('[role="tab"]').forEach((t) => t.addEventListener('click', () => show(t.dataset.view)));
$('closeBtn').addEventListener('click', () => rey.hide());
$('quitBtn').addEventListener('click', () => rey.quit());
$('clipDisplay').addEventListener('click', () => rey.startRegion());
$('captureDisplay').addEventListener('change', async () => {
  const select = $('captureDisplay');
  select.disabled = true;
  try {
    const result = await rey.selectDisplay(select.value);
    await loadStatus();
    if (!result.ok) $('displayHint').textContent = result.error || 'Could not select this screen.';
  } catch { $('displayHint').textContent = 'Could not select this screen. Try again.'; }
  finally { select.disabled = false; }
});
$('pcAccessButton').addEventListener('click', async () => {
  const button = $('pcAccessButton');
  button.disabled = true;
  try {
    const result = await (status?.pcAccess?.allowed ? rey.revokePcAccess() : rey.grantPcAccess());
    await loadStatus();
    if (!result.ok) $('pcAccessHint').textContent = result.error || 'Could not change PC access.';
  } catch { $('pcAccessHint').textContent = 'Could not change PC access. Try again.'; }
  finally { button.disabled = !status?.pcAccess?.stopShortcut && !status?.pcAccess?.allowed; }
});
$('homeNewSession').addEventListener('click', () => rey.newSession());
$('homeCompact').addEventListener('click', async () => {
  const b = $('homeCompact'); b.disabled = true;
  try {
    const result = await rey.compactContext();
    await loadStatus();
    if (!result.ok) $('sessionInfo').textContent = result.error || 'Could not compress context.';
  } catch { $('sessionInfo').textContent = 'Could not compress context; the transcript is retained.'; }
  finally { b.disabled = false; reportHeight(); }
});
$('sessionsNew').addEventListener('click', () => rey.newSession());
$('sessionsRefresh').addEventListener('click', () => loadSessions());

let sessionsBusy = false;
async function loadSessions() {
  try {
    const result = await rey.getSessions();
    if (!result.ok) throw new Error(result.error || 'Could not list sessions.');
    $('sessionsMessage').textContent = '';
    $('sessionsList').replaceChildren(...result.sessions.map((s) => {
      const li = document.createElement('li'), title = document.createElement('b'), info = document.createElement('p');
      title.textContent = s.title;
      info.className = 'muted small';
      info.textContent = `${s.active ? 'Active · ' : ''}${s.turns} turns · ${new Date(s.updatedAt).toLocaleString()}${s.summarizedTurns ? ` · ${s.summarizedTurns} summarized` : ''}`;
      li.append(title, info);
      if (!s.active) {
        const row = document.createElement('div'); row.className = 'row';
        for (const [label, action] of [['Load', () => rey.loadSession(s.id)], ['Delete', () => rey.deleteSession(s.id)]]) {
          const button = document.createElement('button'); button.textContent = label;
          button.addEventListener('click', async () => {
            if (sessionsBusy) return;
            if (label === 'Delete' && button.dataset.confirm !== 'yes') { button.dataset.confirm = 'yes'; button.textContent = 'Confirm delete'; return; }
            sessionsBusy = true; button.disabled = true;
            try {
              const result = await action();
              if (!result.ok) throw new Error(result.error || 'Session action failed.');
              await loadSessions(); await loadStatus();
              if (label === 'Load') $('sessionsMessage').textContent = 'Session loaded. Continue by typing or talking to Rey.';
            } catch (error) { $('sessionsMessage').textContent = error.message; }
            finally { sessionsBusy = false; button.disabled = false; reportHeight(); }
          });
          row.append(button);
        }
        li.append(row);
      }
      return li;
    }));
  } catch (error) { $('sessionsMessage').textContent = error.message; }
  reportHeight();
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') rey.hide(); });
$('card').addEventListener('pointerenter', () => { hovering = true; clearTimeout(hideTimer); });
$('card').addEventListener('pointerleave', () => { hovering = false; });

rey.on('card:blur', () => {
  if (installing) return;
  if (['home', 'history', 'settings', 'dictation', 'sessions'].includes(view)) rey.hide();
  if (view === 'composer' && !$('question').value.trim() && $('listeningChip').hidden) rey.hide();
});

function autoHideLater(ms) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (!hovering && view === 'reply') rey.hide(); }, ms);
}

rey.on('card:show', ({ view: v, data }) => {
  if (v === 'composer') renderComposer(data);
  else if (v === 'reply') renderReply(data);
  else if (v === 'approval') renderApproval(data);
  else if (v === 'dictation') renderDictation(data);
  else show(v);
});

// ---- Home -------------------------------------------------------------------------
$('homeType').addEventListener('click', () => renderComposer({ hasImage: false, region: false }));
$('homeRegion').addEventListener('click', () => rey.startRegion());
$('homeStudio').addEventListener('click', () => rey.openStudio());
$('homeStop').addEventListener('click', () => rey.stop());
$('setupVoices').addEventListener('click', () => install([], 'setup'));

async function loadStatus() {
  status = await rey.getStatus();
  if (!status) return;
  renderStatus();
  if (view === 'settings') fillSettings();
}

rey.on('status', (s) => { status = s; renderStatus(); });

function renderStatus() {
  const s = status;
  const capture = s.capture || { selected: 'pointer', displays: [] };
  const select = $('captureDisplay');
  const options = [{ id: 'pointer', name: 'Screen under pointer' }, ...capture.displays];
  const signature = JSON.stringify(options);
  if (select.dataset.options !== signature) {
    select.replaceChildren(...options.map((d) => new Option(d.name, d.id)));
    select.dataset.options = signature;
  }
  select.value = capture.selected;
  const selected = capture.displays.find((d) => d.id === capture.selected);
  $('displayHint').textContent = selected
    ? `Rey will see and clip ${selected.name}, even when its controls are on another screen.`
    : `${capture.displays.length} screen${capture.displays.length === 1 ? '' : 's'} connected. Choose a screen here${s.hotkeys?.region && s.hotkeys.region !== 'not set' ? `, or move your pointer there and press ${s.hotkeys.region}` : ''} to clip it.`;
  const access = s.pcAccess || {};
  $('pcAccessState').textContent = access.allowed ? 'PC access is on' : 'PC access is off';
  $('pcAccessButton').textContent = access.allowed ? 'Stop Rey and revoke PC access' : 'Give Rey access to use PC';
  $('pcAccessButton').disabled = !access.stopShortcut && !access.allowed;
  $('pcAccessHint').textContent = access.stopShortcut
    ? `Rey can use your mouse and keyboard without further approval until you stop it or quit. Press ${access.stopShortcut} to stop and revoke access.`
    : 'Emergency stop shortcut unavailable. Restart Rey to register it.';
  $('statusLine').textContent = s.summary;
  if (s.conversation) {
    const c = s.conversation;
    $('homeCompact').title = `Compress saved context; also available as /compact. History budget: ${c.contextBudgetChars || 16000} characters. Provider prompts and screen images add to this budget.`;
    $('sessionInfo').textContent = c.warning || `${c.turns} turns in this conversation${c.summarizedTurns ? ` · ${c.summarizedTurns} older turns summarized` : ''}. ${c.persistent ? 'Saved on this PC.' : 'Memory only.'} Say “Start another session” to reset.`;
  }
  if (s.conversation && !s.conversation.warning) $('sessionInfo').textContent += ` Context: ${s.conversation.contextChars.toLocaleString()} / ${s.conversation.contextBudgetChars.toLocaleString()} characters before optional recall. Load earlier conversations in Sessions.`;
  $('issues').replaceChildren(...(s.issues || []).map((i) => Object.assign(document.createElement('li'), { textContent: i })));
  $('voiceBanner').hidden = installing ? false : Boolean(s.installed.whisper && s.installed.piper && s.installed.voices.length);
  $('onlineBanner').hidden = !(s.online && s.online.blocked === 'privacy' && s.online.engine !== 'whisper');
  $('talkHint').textContent = `Hold ${s.talkKey}: Rey listens and sees your screen. Hold the mic on the island: Rey just listens. Let go to send.`;
  $('engineLine').textContent = `Listening: ${{ 'windows-online': 'Windows online (fast)', whisper: 'Whisper on this PC', windows: 'Windows basic' }[s.engines.listen] || s.engines.listen} · Voice: ${s.engines.speak === 'piper' ? 'Piper' : 'Windows'}`;
  $('hotkeyLine').textContent = `Active: talk ${s.hotkeys.voice} · type ${s.hotkeys.type} · region ${s.hotkeys.region} · dictate ${s.hotkeys.dictate} · stop ${s.hotkeys.stop}`;
  reportHeight();
}

async function install(ids, where) {
  if (installing) return;
  installing = true;
  const prefix = where === 'setup' ? 'setup' : 'settings';
  $(`${prefix}Progress`).hidden = false;
  $('setupVoices').disabled = true;
  reportHeight();
  const res = await rey.installPacks(ids);
  installing = false;
  $('setupVoices').disabled = false;
  $(`${prefix}Label`).textContent = res.ok ? 'Done! Rey now listens and speaks with the new engines.' : `Could not finish: ${res.error}`;
  await loadStatus();
  if (res.ok) rey.previewVoice();
  return res.ok;
}

rey.on('packs:progress', (p) => {
  const pct = p.totalBytes ? Math.min(100, Math.round((p.doneBytes / p.totalBytes) * 100)) : 0;
  for (const prefix of ['setup', 'settings']) {
    $(`${prefix}Bar`).style.width = `${pct}%`;
    $(`${prefix}Label`).textContent = `${p.label} · ${Math.round(p.doneBytes / 1e6)} of ${Math.round(p.totalBytes / 1e6)} MB`;
  }
});

// ---- Composer ------------------------------------------------------------------------
function renderComposer({ hasImage, region, captureError, listening, update }) {
  $('screenChip').textContent = region ? 'Region attached' : 'Screen attached';
  $('screenChip').hidden = !hasImage;
  $('captureChip').hidden = !captureError;
  $('captureChip').textContent = captureError || '';
  if (update) { if (view === 'composer') reportHeight(); return; } // screenshot arrived: keep what was typed
  $('listeningChip').hidden = !listening;
  $('includeScreen').checked = true;
  show('composer');
  setTimeout(() => $('question').focus(), 30);
}

function send() {
  const q = $('question').value.trim();
  if (!q) return;
  rey.askText(q, $('includeScreen').checked);
  $('question').value = '';
}
$('sendBtn').addEventListener('click', send);
$('question').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
$('question').addEventListener('input', () => { $('listeningChip').hidden = true; });
$('composerMic').addEventListener('click', () => rey.toggleMic());

// ---- Reply ----------------------------------------------------------------------------
function renderReply({ question, spoken, pending, partial, error, reply, meta, ms, hasImage, captureError, autoTask, visualDropped }) {
  // A streaming answer: only the words so far change, and only while this reply is on show.
  if (typeof partial === 'string') {
    if (view !== 'reply' || $('replyPending').hidden && !$('replySpeech').classList.contains('streaming')) return;
    $('replyPending').hidden = true;
    $('replySpeech').classList.add('streaming');
    $('replySpeech').textContent = partial;
    return;
  }
  $('replySpeech').classList.remove('streaming');
  $('replyPendingText').textContent = hasImage ? 'Rey is looking at your screen…' : 'Rey is thinking…';
  $('replyYou').textContent = question ? `${spoken ? 'You said' : 'You'}: “${question}”` : '';
  $('replyWarn').hidden = !(visualDropped || captureError || (hasImage === false && !pending && !error && reply));
  $('replyWarn').textContent = visualDropped ? 'I couldn\x27t build a valid drawing for this one, so here\x27s the explanation only. Try asking again or simplifying the drawing.'
    : captureError ? `I couldn't see your screen: ${captureError}` : 'Answered without looking at your screen.';
  $('replyPending').hidden = !pending;
  $('replySpeech').textContent = error ? error : reply ? reply.speech : '';
  $('replyDetails').hidden = !(reply && reply.details);
  $('replyDetails').textContent = reply?.details || '';
  if (reply?.observation) {
    const o = reply.observation;
    const evidence = `Screen interpretation (${o.status}; not independently verified): ${o.entities.map((e) => e.label).join(', ') || 'no readable target'}.`;
    $('replyDetails').textContent = [reply.details, evidence, ...o.unknowns.map((s) => `Unknown / assumption: ${s}`)].filter(Boolean).join('\n');
    $('replyDetails').hidden = false;
  }
  // A worked maths solution replaces the plain details; the text stays there for Copy.
  const hasMath = window.CardMath.renderMath($('replyMath'), reply?.math);
  $('replyMath').hidden = !hasMath;
  if (hasMath) $('replyDetails').hidden = true;
  $('savePdfBtn').hidden = !hasMath || Boolean(reply?.file?.ok);
  $('savePdfBtn').disabled = false;
  showFile(reply?.file);
  // Session access is granted on Home; task replies never request another approval.
  $('taskOffer').hidden = true;
  $('taskGoal').textContent = reply?.task || '';
  $('taskLead').textContent = autoTask ? 'On it in a moment. Hands off the mouse, or cancel:' : 'Want me to do this for you?';
  if (meta?.drivingBlocked) $('taskLead').textContent = 'Desktop driving is blocked pending native safety verification. Rey can explain the steps.';
  $('doItBtn').disabled = Boolean(meta?.drivingBlocked);
  $('doItBtn').textContent = autoTask ? 'Start now' : 'Yes, do it';
  $('noThanksBtn').textContent = autoTask ? 'Cancel' : 'No thanks';
  const marks = reply?.annotations?.length ? ` · ${reply.annotations.length} mark${reply.annotations.length > 1 ? 's' : ''} on screen` : '';
  $('replyMeta').textContent = meta ? `${meta.provider}${meta.model ? ` · ${meta.model}` : ''} · ${(ms / 1000).toFixed(1)} s${marks}` : '';
  show('reply');
  // Working is read and copied, so a solution stays until the student closes it.
  if (reply && !reply.task && !hasMath) autoHideLater(30000);
}

function showFile(file) {
  $('replyFile').hidden = !file;
  $('replyFile').classList.toggle('bad', Boolean(file && !file.ok));
  $('replyFileName').textContent = !file ? '' : file.ok ? `Saved ${file.name}` : file.error;
  $('showPdfBtn').hidden = !file?.ok;
}
$('savePdfBtn').addEventListener('click', async () => {
  $('savePdfBtn').disabled = true;
  const file = await rey.savePdf().catch((err) => ({ ok: false, error: String(err?.message || err) }));
  $('savePdfBtn').hidden = Boolean(file.ok);
  $('savePdfBtn').disabled = false;
  showFile(file);
  reportHeight();
});
$('showPdfBtn').addEventListener('click', () => rey.showPdf());
$('doItBtn').addEventListener('click', () => rey.startTask());
$('noThanksBtn').addEventListener('click', () => { $('taskOffer').hidden = true; rey.declineTask(); reportHeight(); });
$('followUpBtn').addEventListener('click', () => rey.toggleMic());
$('copyReplyBtn').addEventListener('click', () => rey.copy([$('replySpeech').textContent, $('replyDetails').textContent].filter(Boolean).join('\n\n')));

// ---- Approval -----------------------------------------------------------------------------
function renderApproval({ goal, action, speech }) {
  const what = action.kind === 'type' ? `Type: “${action.text}”` : action.kind === 'key' ? `Press ${action.combo}`
    : action.kind === 'open_url' ? `Open website: ${action.url}` : action.kind === 'open_app' ? `Start app: ${action.app}` : `${action.kind.replace('_', ' ')} ${action.target || ''}`;
  $('approvalWhat').textContent = speech ? `${what}  (${speech})` : what;
  $('approvalGoal').textContent = `Task: ${goal}`;
  show('approval');
}
$('allowBtn').addEventListener('click', () => rey.approve(true));
$('denyBtn').addEventListener('click', () => rey.approve(false));

// ---- Dictation fallback ----------------------------------------------------------------------
function renderDictation({ text, reason }) {
  $('dictationReason').textContent = reason === 'focus-changed'
    ? 'The window changed while you were talking, so I didn\'t type it. Copy it instead:'
    : 'I couldn\'t type into that app. Copy it instead:';
  $('dictationText').textContent = text;
  show('dictation');
}
$('copyDictation').addEventListener('click', () => { rey.copy($('dictationText').textContent); rey.hide(); });

// ---- History -----------------------------------------------------------------------------------
async function loadHistory() {
  const items = await rey.getHistory();
  const list = $('historyList');
  list.replaceChildren();
  for (const h of [...items].reverse()) {
    const li = document.createElement('li');
    const q = Object.assign(document.createElement('div'), { className: 'q' });
    const kind = h.kind === 'dictation' ? `Dictation${h.app ? ` → ${h.app}` : ''}` : h.kind === 'task' ? `Task: ${h.question}` : `You: ${h.question}`;
    q.textContent = `${new Date(h.at).toLocaleString()} · ${kind}`;
    const a = Object.assign(document.createElement('div'), { className: 'a', textContent: h.answer });
    li.append(q, a);
    list.append(li);
  }
  if (!items.length) list.textContent = 'Nothing yet. Tap the island and ask something.';
  reportHeight();
}
$('clearHistory').addEventListener('click', async () => { await rey.clearHistory(); loadHistory(); });

// ---- Settings -------------------------------------------------------------------------------------
async function fillSettings() {
  const s = status.settings;
  $('provider').value = s.provider;
  $('claudeModel').value = s.claudeModel;
  $('codexModel').value = s.codexModel;
  $('speak').checked = s.speak;
  $('buttonSeesScreen').checked = s.buttonSeesScreen;
  $('talkKey').value = s.talkKey;
  $('listenEngine').value = s.listenEngine;
  $('drivingPolicy').textContent = status.effectiveConfig.safety.reason;
  $('saveHistory').checked = s.saveHistory;
  for (const key of ['useSessionContext', 'persistSession', 'fastTalk', 'showBuddy']) $(key).checked = s[key];
  $('talkModel').value = s.talkModel;
  $('quickModel').value = s.quickModel ?? '';
  $('effectiveConfig').textContent = JSON.stringify(status.effectiveConfig, null, 2);
  $('rate').value = s.rate;
  $('language').value = s.language;
  $('whisperModel').value = s.whisperModel;
  $('voiceHotkey').value = s.voiceHotkey.replace(/Control/g, 'Ctrl');
  const sel = $('voiceChoice');
  const opts = Object.entries(status.voiceCatalog).map(([k, label]) => new Option(
    `${label} · natural${status.installed.voices.includes(k) ? '' : ' (download 63 MB)'}`, `piper:${k}`));
  const winVoices = await rey.windowsVoices();
  opts.push(...winVoices.map((v) => new Option(`${v} · Windows`, `windows:${v}`)));
  sel.replaceChildren(...opts);
  sel.value = s.voiceEngine === 'windows' ? `windows:${s.windowsVoice || winVoices[0] || ''}` : `piper:${s.piperVoice}`;
  reportHeight();
}

async function save(patch) {
  let res;
  try { res = await rey.setSettings(patch); } catch { res = { error: 'Could not save settings.' }; }
  const failed = !res || res.error || res.rejected?.length;
  $('settingsSaved').textContent = !res ? 'Not saved' : res.error ? res.error : res.rejected.length ? `Not saved: ${res.rejected.join(', ')}` : 'Saved';
  setTimeout(() => { $('settingsSaved').textContent = ''; }, failed ? 4000 : 1500);
  try {
    status = await rey.getStatus();
    renderStatus();
    if (failed) await fillSettings(); // show what is actually saved, not what was clicked
  } catch { /* the next status refresh redraws it */ }
}

$('provider').addEventListener('change', (e) => save({ provider: e.target.value }));
['claudeModel', 'codexModel'].forEach((k) => $(k).addEventListener('change', (e) => save({ [k]: e.target.value.trim() })));
['speak', 'saveHistory', 'useSessionContext', 'persistSession', 'fastTalk', 'showBuddy', 'buttonSeesScreen'].forEach((k) => $(k).addEventListener('change', (e) => save({ [k]: e.target.checked })));
$('talkModel').addEventListener('change', (e) => save({ talkModel: e.target.value.trim() }));
$('quickModel').addEventListener('change', (e) => save({ quickModel: e.target.value.trim() }));
$('copyConfig').addEventListener('click', () => rey.copy(JSON.stringify(status.effectiveConfig, null, 2)));
$('rate').addEventListener('change', (e) => save({ rate: Number(e.target.value) }));
$('language').addEventListener('change', async (e) => {
  await save({ language: e.target.value });
  if (e.target.value === 'bn' && $('whisperModel').value === 'base') {
    $('settingsSaved').textContent = 'Tip: choose "Best" listening for Bengali.';
  }
});
$('whisperModel').addEventListener('change', async (e) => {
  const v = e.target.value;
  if (v !== 'base' && !status.installed.models.includes(`whisper-${v}`)) {
    if (!(await install(['whisper-runtime', `whisper-${v}`], 'settings'))) return;
  }
  await save(v === 'base.en' ? { whisperModel: v, language: 'en' } : { whisperModel: v });
});
$('voiceChoice').addEventListener('change', async (e) => {
  const [engine, name] = e.target.value.split(/:(.*)/s);
  if (engine === 'windows') { save({ voiceEngine: 'windows', windowsVoice: name }); return; }
  if (!status.installed.voices.includes(name) || !status.installed.piper) {
    if (!(await install(['piper-runtime', `voice:${name}`], 'settings'))) return;
  }
  await save({ voiceEngine: 'auto', piperVoice: name });
  rey.previewVoice();
});
$('voiceHotkey').addEventListener('change', (e) => save({ voiceHotkey: e.target.value.trim().replace(/\bctrl\b/gi, 'Control') }));
$('previewVoice').addEventListener('click', () => rey.previewVoice());
$('talkKey').addEventListener('change', (e) => save({ talkKey: e.target.value }));
$('listenEngine').addEventListener('change', (e) => save({ listenEngine: e.target.value }));
$('openSpeechPrivacy').addEventListener('click', () => rey.openSpeechPrivacy());
$('openData').addEventListener('click', () => rey.openDataFolder());

show('home');
