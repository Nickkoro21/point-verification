/* Point Verification: the AI button and drawer: the key, the assistant, and under "Change" the rest: the assistant's settings,
   the AI interpreter run with its settings, cost estimate and files, privacy and the traces. AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const $ = (id) => document.getElementById(id), esc = (s) => PV.esc(s);
  /* the AI interpreter lives on the labelling page only; elsewhere an idle stand-in keeps the drawer simple */
  const IDLE = { state: () => ({ phase: 'idle' }), counts: () => ({ done: 0, total: 0 }), onChange: () => {}, PILOT: 25 };
  const AI = PV.ai, RUN = () => (PV._ai && PV.aiInterp) || IDLE, H = () => PV._ai, JG = () => PV.aiJudge, CH = () => PV.aiChat;
  /* the effort a request of this page uses: the second look of compare.html thinks harder by default */
  const pageEffort = () => (JG() ? JG().effort() : AI.effortOf());
  const STEP_NAMES = ['Raster', 'Bands', 'Points', 'Coordinate systems', 'Classes and views', 'Session'];
  const ui = { open: false, more: false, lab: false, edit: false, keyMsg: '', checking: false, busy: '', pilot: null, guideSkip: false, guideOpen: false, sig: '', prepSig: '', prepErr: '' };
  /* what is open, for this tab: the drawer (on the labelling screen by itself: there it is closed until the user opens it),
     and in it "Change" and the part with the AI interpreter or the second look */
  const KEYS = { open: 'pv1:aiopen', label: 'pv1:aiopen:label', panel: 'pv1:aipanel' };
  const tab = (k, v) => { try { if (v === undefined) return sessionStorage.getItem(k) || ''; if (v) sessionStorage.setItem(k, v); else sessionStorage.removeItem(k); } catch (e) { /* blocked */ } return ''; };
  ui.guideSkip = tab('pv1:aiguideSkip') === '1';
  ui.lab = tab(KEYS.panel) === 'lab'; ui.more = ui.lab || tab(KEYS.panel) === 'more';
  const keepPanel = () => tab(KEYS.panel, ui.lab ? 'lab' : ui.more ? 'more' : '');
  const onLabel = () => !!document.querySelector('#s-label.on');
  /* the width of the drawer, in px: a preference of this browser (localStorage pv1:aiw), never more than half the window */
  const WID = { def: 380, min: 320, max: 760, key: 'pv1:aiw' };
  let wide = WID.def;
  try { const v = +localStorage.getItem(WID.key); if (Number.isFinite(v) && v >= WID.min && v <= WID.max) wide = v; } catch (e) { /* the default */ }
  const widest = () => Math.max(WID.min, Math.min(WID.max, Math.round(window.innerWidth / 2)));
  const width = () => Math.min(widest(), Math.max(WID.min, Math.round(wide)));
  function applyWidth() {
    const w = width(), sep = $('aiSep');
    document.documentElement.style.setProperty('--ai-w', w + 'px');
    if (sep) { sep.setAttribute('aria-valuenow', String(w)); sep.setAttribute('aria-valuemin', String(WID.min)); sep.setAttribute('aria-valuemax', String(widest())); sep.setAttribute('aria-valuetext', 'AI panel ' + w + ' px wide'); }
    if (PV.layout) PV.layout.apply();
    if (CH() && CH().fit) CH().fit();                                   // the question wraps at the new width
  }
  function setWidth(v, keep) {
    wide = Math.min(widest(), Math.max(WID.min, v)); applyWidth();
    if (keep) { try { if (Math.round(wide) === WID.def) localStorage.removeItem(WID.key); else localStorage.setItem(WID.key, String(Math.round(wide))); } catch (e) { /* kept for this visit only */ } window.dispatchEvent(new Event('resize')); }   // maps in the page fit their new width
  }
  function wireWidth(sep) {
    let drag = false, x0 = 0, w0 = 0, moved = false;
    sep.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); drag = true; moved = false; x0 = e.clientX; w0 = width();
      try { sep.setPointerCapture(e.pointerId); } catch (x) { /* a synthetic pointer */ }
      document.body.classList.add('ai-dragging'); sep.focus({ preventScroll: true });
    });
    sep.addEventListener('pointermove', (e) => { if (!drag) return; if (Math.abs(e.clientX - x0) > 2) moved = true; if (moved) setWidth(w0 + x0 - e.clientX); });
    const end = () => { if (!drag) return; drag = false; document.body.classList.remove('ai-dragging'); if (moved) setWidth(wide, true); };
    sep.addEventListener('pointerup', end); sep.addEventListener('pointercancel', end); sep.addEventListener('lostpointercapture', end);
    sep.addEventListener('click', (e) => { if (e.detail >= 2 && !moved) setWidth(WID.def, true); });   // a double-click without a move: the default width
    sep.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 80 : 16, w = width();
      const v = e.key === 'ArrowLeft' ? w + step : e.key === 'ArrowRight' ? w - step : e.key === 'Home' ? WID.min : e.key === 'End' ? widest() : null;
      if (v == null) return;
      e.preventDefault(); setWidth(v, true);
    });
    window.addEventListener('resize', () => { if (!drag && $('aiDrawer') && document.documentElement.style.getPropertyValue('--ai-w') !== width() + 'px') applyWidth(); });   // a smaller window: at most half of it
    applyWidth();
  }

  /* ---------------- button and drawer ---------------- */
  function mount() {
    const head = document.querySelector('header.app'); if (!head || $('aiBtn')) return;
    const right = head.querySelector('.grpl');
    const b = document.createElement('button');
    b.className = 'btn aibtn'; b.id = 'aiBtn'; b.type = 'button';
    b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-controls', 'aiDrawer');
    b.title = H() ? 'Label points with an AI model, or ask the assistant, with your own Anthropic API key' : JG() ? 'A blind AI second look at disagreements, or ask the assistant, with your own Anthropic API key' : 'Ask the assistant, with your own Anthropic API key';
    if (right) { head.insertBefore(b, right); right.style.marginLeft = '4px'; } else head.appendChild(b);
    const d = document.createElement('aside');
    d.className = 'aidrawer'; d.id = 'aiDrawer'; d.hidden = true; d.setAttribute('aria-label', 'AI');
    d.innerHTML = '<div class="aid-sep" id="aiSep" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize the AI panel" title="Drag to resize. Double-click for the default width."></div><div class="aid-h"><b id="aiTitle"></b><span id="aiInfo"></span><span class="muted" id="aiSub">with your own Anthropic API key</span><button class="lnk" type="button" id="acCopy" title="Copy this conversation as text" hidden>Copy</button><button class="lnk" type="button" id="acNew" hidden>New conversation</button><button class="aid-x" id="aiClose" aria-label="Close">✕</button></div>' +
      '<div class="aid-b" id="aiBody"><div id="aiMore"><div id="aiSet"></div><div id="aiMain"></div><div id="aiPriv"></div></div><div id="aiChat" hidden></div></div><div class="aid-c" id="aiAsk" hidden></div><div class="aid-f" id="aiFoot"></div>';
    document.body.appendChild(d);
    wireWidth($('aiSep'));
    b.onclick = () => toggle();
    $('aiClose').onclick = () => toggle(false);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.open && (d.contains(e.target) || d.contains(document.activeElement))) toggle(false); });
    /* links into the drawer from the page (Session step) */
    document.addEventListener('click', (e) => { const t = e.target.closest && e.target.closest('[data-ai-open]'); if (t) { e.preventDefault(); openLab(); } });
    AI.on(render); RUN().onChange(render); if (JG()) JG().onChange(render);
    if (CH()) {
      CH().mount($('aiChat'), $('aiAsk'));
      $('acCopy').onclick = (e) => CH().copy(e.currentTarget);
      $('acNew').onclick = () => { CH().reset(); $('acIn').focus(); };
      $('acChange').onclick = () => { ui.more = !ui.more; if (!ui.more) { ui.lab = false; ui.edit = false; } keepPanel(); render(); if (ui.more) $('aiBody').scrollTop = 0; };
    }
    setInterval(() => { if (CH()) CH().refresh(); if (ui.open && sigNow() !== ui.sig && !typing()) render(); }, 1200);
    /* another screen: the labelling screen has its own open or closed */
    if (PV.assist) { let was = onLabel(); PV.assist.onPlace(() => { const now = onLabel(); if (now !== was) { was = now; toggle(tab(now ? KEYS.label : KEYS.open) === '1', true); } }); }
    window.addEventListener('pv:assist-leave', () => tab(KEYS.open, '1'));
    if (tab(onLabel() ? KEYS.label : KEYS.open) === '1' || (CH() && CH().pending())) setTimeout(() => toggle(true, true), 0);
    head.classList.add('hasai');
    renderButton();
  }
  /* quiet: the page opens or closes it by itself, so the focus stays where it is and nothing is remembered */
  function toggle(v, quiet) {
    const was = ui.open;
    ui.open = v == null ? !ui.open : v;
    if (!quiet) tab(onLabel() ? KEYS.label : KEYS.open, ui.open ? '1' : '');
    $('aiDrawer').hidden = !ui.open; document.body.classList.toggle('aiopen', ui.open);
    if (PV.layout) PV.layout.apply();                                    // the Checks column may fold to make room
    if (was !== ui.open) window.dispatchEvent(new Event('resize'));     // on a wide screen the page makes room for the panel: the labelling chips fit again
    $('aiBtn').setAttribute('aria-expanded', String(ui.open));
    if (ui.open) {
      if (AI.hasKey() && !AI.connected() && !ui.checking) { ui.checking = true; AI.recheck().then((r) => { ui.checking = false; if (!r.ok) ui.keyMsg = r.msg || ''; render(); }); }
      render(); if (!was && CH() && CH().opened) CH().opened();
      if (quiet) return;
      const f = AI.connected() && !ui.lab && $('acIn') ? $('acIn') : $('aiMain').querySelector('input,button.pri,button') || $('aiClose'); if (f) f.focus();
    }
  }
  /* the part with the AI interpreter or the second look, opened from the page */
  function openLab() { ui.more = true; ui.lab = true; keepPanel(); toggle(true); $('aiBody').scrollTop = 0; }
  const typing = () => { const a = document.activeElement; return !!(a && $('aiDrawer').contains(a) && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type !== 'radio' && a.type !== 'checkbox'))); };
  function renderButton() {
    const b = $('aiBtn'); if (!b) return;
    let st = RUN().state(), c = RUN().counts();
    if (JG() && JG().state().phase === 'running') { const j = JG().state(); st = j; c = { done: j.done, total: j.total }; }
    let t = 'AI';
    if (st.phase === 'running') t += ' · ' + c.done + ' of ' + c.total;
    else if (AI.connected() && AI.spent() > 0) t += ' · ' + AI.money(AI.spent());
    b.innerHTML = (AI.connected() ? '<i class="aidot" aria-hidden="true"></i>' : '') + esc(t);
    b.classList.toggle('run', st.phase === 'running');
  }
  /* what the drawer shows depends on these; the drawer is drawn again when one changes */
  function sigNow() {
    const bl = H() ? H().blockers().map((c) => c.t).join('|') : '';
    const v = H() ? H().view() : null;
    return [bl, v ? v.classes.map((c) => c.name + ':' + (c.guide ? 1 : 0)).join(',') + v.views.join(',') + v.mags.join(',') + v.unclear : '', AI.connected(), PV.state && PV.state.check && PV.state.check.state, JG() ? JG().sig() : '', AI.traceCount() > 0, AI.traceCount('chat') > 0].join('#');
  }

  /* ---------------- the drawer ---------------- */
  function render() {
    renderButton();
    if (!ui.open) return;
    ui.sig = sigNow();
    const body = $('aiBody');
    let h = '';
    const on = AI.connected(), hasLab = !!(H() || JG());
    if (!on) h = ui.checking ? '<div class="aicard"><p class="muted">Checking your key…</p></div>' : keyCard();
    else if (hasLab) h = '<details class="aimore ailab" id="aiLab"' + (ui.lab ? ' open' : '') + '><summary>' + (H() ? 'Label with AI' : 'AI second look') + runLine() + '</summary>' + (ui.lab ? settingsLine() + pageCard() : '') + '</details>';
    const more = !on || ui.more;
    $('aiTitle').textContent = on ? 'Assistant' : 'AI'; $('aiSub').hidden = on; if (!!$('aiInfo').firstChild !== !!on) $('aiInfo').innerHTML = on && PV.help ? PV.help.btn('assistant') : '';
    $('aiMore').hidden = !more;
    if ($('acChange')) { $('acChange').textContent = ui.more ? 'Close' : 'Change'; $('acChange').setAttribute('aria-expanded', String(ui.more)); }
    const set = on ? assistSettings() : '', priv = on ? privacy() : '';
    if (ui.lastSet !== set) { ui.lastSet = set; $('aiSet').innerHTML = set; }
    if (ui.lastPriv !== priv) { ui.lastPriv = priv; $('aiPriv').innerHTML = priv; }
    if (ui.lastMain !== h) { ui.lastMain = h; $('aiMain').innerHTML = h; }    // drawn again only when it changes, so a click never lands on a node being replaced
    /* the assistant has its own part of the drawer, never drawn again here, so a question being typed is not lost */
    $('aiChat').hidden = $('aiAsk').hidden = !on || ui.edit;
    if (!on) $('acNew').hidden = $('acCopy').hidden = true; else if (CH()) CH().refresh();
    if (JG()) JG().wire();
    $('aiFoot').hidden = !more;
    $('aiFoot').innerHTML = '<span class="muted">Spent in this tab: <b>' + AI.money(AI.spent()) + '</b></span>' +
      (AI.traceCount() ? '<button class="lnk" id="aiTrace">Download trace</button>' : '') +
      (AI.traceCount('chat') ? '<button class="lnk" id="aiChatTrace" title="The assistant\'s requests: tokens and cost, never the text">Assistant trace</button>' : '') +
      (AI.hasKey() ? '<button class="lnk" id="aiForget">Forget key</button>' : '');
    wire();
  }

  /* 1. the key */
  function keyCard() {
    return '<div class="aicard"><h3>Connect your Anthropic API key</h3>' +
      '<div class="airow"><input class="inp" type="password" id="aiKey" autocomplete="off" spellcheck="false" placeholder="sk-ant-…" aria-label="Anthropic API key"><button class="btn pri" id="aiConnect">Connect</button></div>' +
      '<div class="airow muted">or <label class="btn sm">Open a key file<input type="file" id="aiKeyFile" accept=".env,.txt,text/plain" hidden></label> <span>a .env or .txt file with ANTHROPIC_API_KEY=…</span></div>' +
      '<label class="tog"><input type="checkbox" id="aiRemember"' + (AI.assist.keep ? ' checked' : '') + '> Remember until I close this tab</label>' +
      (ui.keyMsg ? '<div class="note fail" role="alert">' + esc(ui.keyMsg) + '</div>' : '') +
      '<p class="muted">Your key stays in this tab and is sent only to Anthropic. Your questions go to Anthropic too' + (H() || JG() ? ', and images of the points if you let an AI model label them' : '') + '.</p>' +
      privacy() +
      '<p class="muted">No key yet? Get one in the <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">Claude Console</a> (API keys). Use it with a spend limit.</p></div>';
  }
  function privacy() {
    return '<details class="aimore"><summary>More about privacy</summary><ul>' +
      '<li>Your key stays in this tab, so the pages of the app can use it one after the other; closing the tab or "Forget key" removes it. Untick "Remember until I close this tab" and it is gone when you leave the page. It is never written to a file, a project, a record or the trace.</li>' +
      '<li>A web page cannot read your computer\'s environment variables. To avoid pasting, open a .env or .txt file with a line ANTHROPIC_API_KEY=…; only that value is kept.</li>' +
      '<li>Requests go from your browser straight to Anthropic (api.anthropic.com). There is no server of ours in between.</li>' +
      '<li>What the assistant sends: your questions, the steps and lines of the Checks column, and what the page holds: names of files and classes, the design, counts and, in Compare, the results. Never the map class, the label or the place of a single point.</li>' +
      '<li>While a key is connected, the page also notes what you do on it, so that the assistant can help: the buttons you press, the choices you change, steps and pages you open, that a file was chosen, an area drawn or the map of a panel moved to another place, and the messages of the page. The notes leave out what you type in a text field and the name of a file you choose. A message or a button of the page is noted as it stands there, so it can hold the name of a file or a class. The last of these notes go with your next question; they stay in this tab, and "New conversation" and "Forget key" empty them.</li>' +
      '<li>If you allow it once in a conversation, it also gets the names, sizes and dates of the files in your work folder that fit a step, never what is in them. A picture of the folder is sent only after you say yes to that picture, at most three in a conversation.</li>' +
      '<li>While points are labelled or disagreements are resolved, the assistant uses a separate conversation. It gets only the names and descriptions of the classes, the names of the views, your progress, a few lines of the checks and, if you allow it, the names of the image, points and label files of your own. What you type yourself is sent as you wrote it, so do not tell it what the map says.</li>' +
      '<li>What an AI labelling run sends: the image chips of each point, the band values at the point, the class descriptions and the settings. Not sent: coordinates, point ids, the map class, other interpreters\' labels.</li>' +
      '<li>Anthropic handles the data under its commercial terms and your organisation\'s data retention settings. Organisations with zero data retention may block requests from a browser.</li>' +
      '<li>API use is billed per token to your Anthropic account, separately from any Claude subscription. Use a key with a spend limit.</li>' +
      '<li>If the model declines a point, it is left for a person, unless you choose under More settings to let Anthropic retry on another model.</li>' +
      '<li>The conversations are kept in this tab until you close it or press "New conversation".</li></ul></details>';
  }

  /* 2. the assistant: its model and the limit of one conversation. Both count from the next question on */
  function assistSettings() {
    const av = AI.assistAvailable(), now = AI.assistModel();
    /* what a note says about the limit stands under it, for the chosen model: the list has no room for it. A full session with
       the dearer model costs near a dollar, so it is said while the limit of the user is not higher than that */
    const noteOf = (m) => m.note.replace(/, [^,]*\{limit\}/, ''), far = (/, ([^,]*\{limit\})/.exec((AI.ASSIST.find((m) => m.id === now) || {}).note || '') || [])[1];
    const long = far && AI.assist.cap <= 1 ? '<p class="muted" id="asLong">' + esc(cap1(far.replace('{limit}', AI.money(AI.assist.cap)))) + '.</p>' : '';
    return '<div class="aiaset"><label class="airow"><span class="muted aiw">Model</span><select class="inp" id="asModel">' + AI.ASSIST.map((m) => { const off = av && !av.includes(m.id); return '<option value="' + m.id + '"' + (m.id === now ? ' selected' : '') + (off ? ' disabled' : '') + '>' + esc(m.name + ' (' + (off ? 'not available for this key' : noteOf(m)) + ')') + '</option>'; }).join('') + '</select></label>' +
      '<label class="airow"><span class="muted aiw">Limit</span>$ <input class="inp num aicap" type="number" id="asCap" min="0.05" max="100" step="0.5" value="' + AI.assist.cap + '"> <span class="muted">for each conversation</span></label>' + long + '</div>';
  }
  /* progress of a run while its part is closed */
  function runLine() {
    const st = JG() ? JG().state() : RUN().state(), c = JG() ? { done: st.done, total: st.total } : RUN().counts();
    if (ui.lab || !/^(running|paused|capped)$/.test(st.phase)) return '';
    return ' <span class="muted">' + (st.phase === 'running' ? 'running' : 'paused') + ', ' + c.done + ' of ' + c.total + '</span>';
  }

  /* 3. the AI interpreter and the second look: model, effort and cap in one line, or the editor */
  function settingsLine() {
    const s = AI.settings, m = AI.model(s.model), running = RUN().state().phase === 'running' || (JG() && JG().state().phase === 'running');
    if (!ui.edit) return '<div class="aiset"><span>' + esc(m.name) + ' · ' + cap1(pageEffort()) + ' effort · Cap ' + AI.money(s.cap) + ' per run</span>' +
      '<button class="btn sm" id="aiChange"' + (running ? ' disabled title="Pause the run to change the settings"' : '') + '>Change</button></div>';
    const av = AI.available();
    return '<div class="aicard aiedit"><h3>Settings</h3><fieldset><legend class="muted">Model</legend>' + AI.MODELS.map((x) => {
      const off = av && !av.includes(x.id);
      return '<label class="aiopt' + (off ? ' off' : '') + '"><input type="radio" name="aiModel" value="' + x.id + '"' + (x.id === s.model ? ' checked' : '') + (off ? ' disabled' : '') + '><span><b>' + esc(x.name) + '</b> <span class="muted">' + (off ? 'not available for this key' : esc(x.note)) + '</span></span></label>';
    }).join('') + '</fieldset>' +
      '<div class="airow"><label for="aiEffort" class="muted aiw">Effort</label><select class="inp" id="aiEffort">' + AI.EFFORTS.map((e) => '<option value="' + e + '"' + (e === pageEffort() ? ' selected' : '') + '>' + cap1(e) + (e === pageDefault(m.id) ? ' (default)' : '') + '</option>').join('') + '</select></div>' +
      '<p class="muted">Higher effort thinks longer and costs more.</p>' +
      '<div class="airow"><label for="aiCap" class="muted aiw">Cap per run</label>$ <input class="inp num aicap" type="number" id="aiCap" min="0.05" max="500" step="0.5" value="' + s.cap + '"></div>' +
      '<details class="aimore"' + (s.needWorkspace ? ' open' : '') + '><summary>More settings</summary>' +
      '<div class="airow"><span class="muted aiw">Image size</span><label class="tog"><input type="radio" name="aiImg" value="standard"' + (s.image !== 'small' ? ' checked' : '') + '> Standard</label><label class="tog"><input type="radio" name="aiImg" value="small"' + (s.image === 'small' ? ' checked' : '') + '> Small <span class="muted">(about a third cheaper)</span></label></div>' +
      '<div class="muted" style="margin-top:6px">If the model declines a point</div>' +
      '<label class="tog"><input type="radio" name="aiFb" value="0"' + (!s.fallbacks ? ' checked' : '') + '> Leave it for a person</label>' +
      '<label class="tog' + (m.fallbacks ? '' : ' off') + '"><input type="radio" name="aiFb" value="1"' + (s.fallbacks && m.fallbacks ? ' checked' : '') + (m.fallbacks ? '' : ' disabled') + '> Let Anthropic retry on another model' + (m.fallbacks ? '' : ' <span class="muted">(not for this model)</span>') + '</label>' +
      (s.needWorkspace || s.workspace ? '<div class="airow"><label for="aiWs" class="muted aiw">Workspace ID</label><input class="inp" id="aiWs" value="' + esc(s.workspace || '') + '" autocomplete="off"></div>' : '') +
      '</details><div class="airow"><button class="btn pri" id="aiDone">Done</button></div></div>';
  }
  const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  /* the editor opens: an effort saved earlier counts as chosen, so a change of model keeps it */
  function startEdit() { ui.edit = true; ui.effortSet = AI.EFFORTS.includes(AI.settings.effort); }
  const pageDefault = (id) => (H() ? AI.model(id).effort : 'high');

  /* 4. the main action of that part */
  function pageCard() {
    if (JG()) return ui.edit ? '' : JG().card();
    if (ui.edit) return '';
    const st = RUN().state();
    if (st.phase === 'running' || st.phase === 'paused' || st.phase === 'capped') return runCard(st);
    const bl = H().blockers();
    if (bl.length) {
      const first = bl[0], step = H().stepOf(first.g);
      return '<div class="aicard"><h3>Finish the setup first</h3><p class="muted">The AI model labels the points of this project, with the views and zoom levels you set. Still missing:</p><div class="aichecks">' +
        bl.slice(0, 4).map((c) => '<div class="ck ' + c.st + '"><span class="ic">' + (c.st === 'fail' ? '✕' : '·') + '</span><div class="t"><b>' + esc(c.t) + '</b>' + (c.d ? '<div class="d">' + esc(c.d) + '</div>' : '') + '</div></div>').join('') +
        (bl.length > 4 ? '<div class="muted">and ' + (bl.length - 4) + ' more in Checks.</div>' : '') + '</div>' +
        '<button class="btn pri" id="aiGoStep" data-step="' + step + '">Go to ' + esc(STEP_NAMES[step]) + '</button></div>';
    }
    const v = H().view(), p = RUN().params();
    const sig = [AI.settings.model, AI.effortOf(), AI.settings.image, ui.sig].join('|');
    if (!p || ui.prepSig !== sig) {
      if (ui.busy !== 'prep') {
        ui.busy = 'prep'; ui.prepErr = '';
        RUN().prepare().then((c) => { ui.busy = ''; ui.prepSig = sig; if (!c) ui.prepErr = 'The points or the stretch are not ready. Open the step Coordinate systems once, then come back.'; render(); if (c) RUN().countPrefix(); })
          .catch((e) => { console.error(e); ui.busy = ''; ui.prepSig = sig; ui.prepErr = 'Could not prepare the points: ' + ((e && e.message) || e); render(); });
      }
      return '<div class="aicard"><p class="muted">' + (ui.prepErr ? '' : 'Getting the points ready…') + '</p>' + (ui.prepErr ? '<div class="note warn">' + esc(ui.prepErr) + '</div>' : '') + '</div>';
    }
    const c = RUN().counts();
    if (!c.allDone && !v.classes.some((x) => x.guide) && v.role !== 'interp' && !ui.guideSkip) return guideCard(v);
    if (ui.guideOpen && v.role !== 'interp') return guideCard(v);
    return labelCard(v, c, st);
  }
  function guideCard(v) {
    return '<div class="aicard"><h3>Describe the classes</h3><p class="muted">Optional, but the model labels better with a short description of each class. People see the same text under "Class guide" while labelling.</p>' +
      v.classes.map((c, i) => '<label class="aiguide"><b>' + esc(c.name) + '</b><textarea class="inp w" rows="2" data-gi="' + i + '" maxlength="400" placeholder="What it looks like, and what it is often confused with">' + esc(c.guide) + '</textarea></label>').join('') +
      '<div class="airow"><button class="btn pri" id="aiGuideSave">Save descriptions</button><button class="btn" id="aiGuideSkip">' + (v.classes.some((x) => x.guide) ? 'Close' : 'Skip') + '</button></div></div>';
  }
  function estimateLine(n) {
    const e = RUN().estimateFor(n), cap = AI.settings.cap;
    if (!e) return '';
    return '<p class="aiest">About <b>' + AI.money(e.usd) + '</b> for ' + n + (n === 1 ? ' point' : ' points') + ' (up to ' + AI.money(e.upTo) + ' if the model thinks longer). Cap: ' + AI.money(cap) + ' per run.</p>' +
      (e.usd > cap ? '<div class="note warn">This is more than your cap. The run stops before it passes the cap; raise the cap under Change to label every point.</div>' : '');
  }
  function labelCard(v, c, st) {
    const S = RUN().state();
    let h = '<div class="aicard">';
    const notes = [];
    if (S.declined) notes.push('The model declined ' + S.declined + (S.declined === 1 ? ' point. It has' : ' points. They have') + ' no AI label; a person can label ' + (S.declined === 1 ? 'it.' : 'them.'));
    if (S.invalid) notes.push('The model gave an answer that does not fit, twice, for ' + S.invalid + (S.invalid === 1 ? ' point. It has' : ' points. They have') + ' no AI label.');
    if (!c.allDone) {
      const N = c.allLeft, pilotMax = Math.min(N, Math.max(1, ui.pilot || RUN().PILOT));
      const usePilot = N > 30 && ui.pilotOn !== false;
      h += '<h3>Label with AI</h3><p class="muted">Claude labels each point from the views and zoom levels of the project. It never gets the map class, the point ids or the coordinates.</p>';
      if (N > 30) {
        h += '<label class="aiopt"><input type="radio" name="aiN" value="pilot"' + (usePilot ? ' checked' : '') + '><span>Try on <input class="inp num ain" type="number" id="aiPilot" min="1" max="' + N + '" value="' + pilotMax + '" aria-label="Number of points to try"> points first <span class="muted">(recommended)</span></span></label>' +
          '<label class="aiopt"><input type="radio" name="aiN" value="all"' + (usePilot ? '' : ' checked') + '><span>All ' + N + ' points</span></label>';
      }
      h += estimateLine(usePilot ? pilotMax : N) + '<button class="btn pri" id="aiStart">Start</button>';
    } else {
      const doneAll = !c.allLeft;
      h += '<h3>AI labels: ' + c.allDone + ' of ' + c.all + ' points</h3><div class="pbar aibar"><i style="width:' + Math.round((100 * c.allDone) / Math.max(1, c.all)) + '%"></i></div>' +
        '<p class="muted">' + esc(AI.model(AI.settings.model).name) + ', ' + AI.effortOf() + ' effort · interpreter id <b class="nowrap">' + esc(S.id) + '</b> · ' + AI.money(S.cost) + ' spent</p>' +
        '<div class="airow"><button class="btn pri" id="aiDlAll">Download all (3 files)</button></div>' +   // labels, record and trace: the trace belongs to the run
        '<div class="airow aione"><span class="muted">Single files:</span><button class="btn sm" id="aiDlLabels" aria-label="Download labels">Labels</button><button class="btn sm" id="aiDlRecord" aria-label="Download record">Record</button><button class="btn sm" id="aiDlTrace" aria-label="Download trace">Trace</button></div>' +
        '<p class="muted">Next: open these labels and a person\'s labels in <a href="compare.html">Compare</a> to see how often they agree.</p>';
      if (!doneAll) h += '<div class="aisep"></div><p><b>Continue with the remaining ' + c.allLeft + (c.allLeft === 1 ? ' point' : ' points') + '</b></p>' + estimateLine(c.allLeft) + '<button class="btn" id="aiContinue">Continue</button>';
    }
    if (notes.length) h += notes.map((t) => '<div class="note">' + esc(t) + '</div>').join('');
    if (v.role !== 'interp') h += '<p class="muted aimini"><button class="lnk" id="aiGuideEdit">Class descriptions</button> ' + (v.classes.filter((x) => x.guide).length) + ' of ' + v.classes.length + '</p>';
    return h + '</div>';
  }
  function runCard(st) {
    const c = RUN().counts(), m = AI.model(AI.settings.model);
    let h = '<div class="aicard"><h3>' + (st.phase === 'running' ? 'Labelling with ' + esc(m.name) : st.phase === 'capped' ? 'Stopped at your cap' : 'Paused') + '</h3>' +
      '<div class="aiprog"><b class="num">' + c.done + ' of ' + c.total + '</b><div class="pbar aibar"><i style="width:' + Math.round((100 * c.done) / Math.max(1, c.total)) + '%"></i></div></div>' +
      '<p class="muted">Spent ' + AI.money(st.spentRun) + ' of your ' + AI.money(st.cap || AI.settings.cap) + ' cap.</p>';
    if (st.wait && st.phase === 'running') h += '<div class="note">' + esc(st.wait) + '</div>';
    if (st.phase === 'running') h += '<button class="btn" id="aiPause">Pause</button>';
    else if (st.phase === 'capped') h += '<div class="note warn" role="alert">' + esc(st.msg) + '</div><div class="airow"><button class="btn pri" id="aiChange2">Raise the cap</button><button class="btn" id="aiResume">Resume</button><button class="btn" id="aiDlLabels">Download labels so far</button></div>';
    else h += '<div class="note warn" role="alert">' + esc(st.msg) + '</div><div class="airow"><button class="btn pri" id="aiResume">Resume</button><button class="btn" id="aiDlLabels">Download labels so far</button></div>';
    return h + '</div>';
  }

  /* ---------------- wiring ---------------- */
  function wire() {
    const on = (id, ev, fn) => { const el = $(id); if (el) el[ev] = fn; };
    if ($('aiLab')) $('aiLab').firstElementChild.onclick = (e) => { e.preventDefault(); ui.lab = !ui.lab; if (!ui.lab) ui.edit = false; keepPanel(); render(); };
    on('asModel', 'onchange', (e) => AI.setAssist({ model: e.target.value }));
    on('asCap', 'onchange', (e) => { const v = parseFloat(e.target.value); if (v > 0) AI.setAssist({ cap: Math.round(v * 100) / 100 }); else { ui.lastSet = ''; render(); } });
    on('aiRemember', 'onchange', (e) => AI.setAssist({ keep: e.target.checked }));
    on('aiConnect', 'onclick', () => connect($('aiKey').value));
    on('aiKey', 'onkeydown', (e) => { if (e.key === 'Enter') connect($('aiKey').value); });
    on('aiKeyFile', 'onchange', async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      let k = '';
      try { k = AI.keyFromFile(await f.text()); } catch (err) { k = ''; }
      if (!k) { ui.keyMsg = 'No line ANTHROPIC_API_KEY=... in this file.'; render(); return; }
      connect(k);
    });
    on('aiForget', 'onclick', () => { if (RUN().state().phase === 'running') RUN().pause('Paused: the key was removed.'); AI.forget(); ui.keyMsg = ''; ui.edit = false; render(); PV.toast('The key is removed from this tab.'); });
    on('aiTrace', 'onclick', (e) => {
      if (H() && RUN().params && RUN().params()) return RUN().download('trace', e.currentTarget);
      PV.save(e.currentTarget, [{ name: JG() ? JG().traceName() : 'point-verification_ai_trace.jsonl', text: AI.traceText(), mime: 'application/x-ndjson' }]);
    });
    on('aiChatTrace', 'onclick', (e) => PV.save(e.currentTarget, [{ name: 'point-verification_assistant_trace.jsonl', text: AI.traceText('chat'), mime: 'application/x-ndjson' }]));
    on('aiChange', 'onclick', () => { startEdit(); render(); });
    on('aiChange2', 'onclick', () => { startEdit(); render(); const c = $('aiCap'); if (c) c.focus(); });
    on('aiDone', 'onclick', () => {
      const pick = (n) => { const el = document.querySelector('input[name="' + n + '"]:checked'); return el ? el.value : null; };
      const cap = parseFloat($('aiCap').value), o = { model: pick('aiModel') || AI.settings.model, effort: $('aiEffort').value, image: pick('aiImg') || 'standard', fallbacks: pick('aiFb') === '1' };
      if (!(cap > 0)) { PV.toast('Type a cap above $0.'); $('aiCap').focus(); return; }
      o.cap = Math.round(cap * 100) / 100;
      if (o.effort && o.effort === pageDefault(o.model)) o.effort = '';     // a default is not kept as a choice, so each page keeps its own default
      if (!AI.model(o.model).fallbacks) o.fallbacks = false;
      if ($('aiWs')) o.workspace = $('aiWs').value.trim();
      ui.edit = false;
      AI.setSettings(o);
    });
    /* another model: the effort list marks that model's default, and takes it unless the user chose an effort already */
    on('aiEffort', 'onchange', () => { ui.effortSet = true; });
    document.querySelectorAll('input[name="aiModel"]').forEach((r) => (r.onchange = () => {
      const sel = $('aiEffort'), def = pageDefault(r.value);
      Array.from(sel.options).forEach((op) => { op.textContent = cap1(op.value) + (op.value === def ? ' (default)' : ''); });
      if (!ui.effortSet) sel.value = def;
    }));
    on('aiGoStep', 'onclick', (e) => { H().goStep(+e.target.dataset.step); });
    on('aiGuideSave', 'onclick', () => {
      document.querySelectorAll('[data-gi]').forEach((t) => H().setGuide(+t.dataset.gi, t.value));
      ui.guideOpen = false; ui.guideSkip = true; try { sessionStorage.setItem('pv1:aiguideSkip', '1'); } catch (e) { /* blocked */ }
      ui.prepSig = '';
      PV.toast(PV.state && PV.state.role === 'coord' ? 'Saved. Save the project file again (Session step) so other interpreters get them too.' : 'Saved.', 4500);
      render();
    });
    on('aiGuideSkip', 'onclick', () => { ui.guideOpen = false; ui.guideSkip = true; try { sessionStorage.setItem('pv1:aiguideSkip', '1'); } catch (e) { /* blocked */ } render(); });
    on('aiGuideEdit', 'onclick', () => { ui.guideOpen = true; render(); });
    const n = () => { const r = document.querySelector('input[name="aiN"]:checked'); return r && r.value === 'pilot' ? Math.max(1, Math.min(+$('aiPilot').value || RUN().PILOT, RUN().counts().allLeft)) : 0; };
    document.querySelectorAll('input[name="aiN"]').forEach((r) => (r.onchange = () => { ui.pilotOn = r.value === 'pilot'; render(); }));
    on('aiPilot', 'onchange', () => { ui.pilot = Math.max(1, +$('aiPilot').value || RUN().PILOT); ui.pilotOn = true; render(); });
    on('aiStart', 'onclick', () => { const k = n(); RUN().start(k ? { pilot: k } : {}); });
    on('aiContinue', 'onclick', () => RUN().start({}));
    on('aiPause', 'onclick', () => RUN().pause());
    on('aiResume', 'onclick', () => RUN().resume());
    on('aiDlAll', 'onclick', (e) => RUN().download('all', e.currentTarget));
    on('aiDlLabels', 'onclick', (e) => RUN().download('labels', e.currentTarget));
    on('aiDlRecord', 'onclick', (e) => RUN().download('record', e.currentTarget));
    on('aiDlTrace', 'onclick', (e) => RUN().download('trace', e.currentTarget));
  }
  async function connect(k) {
    const btn = $('aiConnect'); if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
    const rem = $('aiRemember') ? $('aiRemember').checked : undefined;
    if ($('aiKey')) $('aiKey').value = '';                       // the field never keeps the key
    const r = await AI.connect(k, rem);
    ui.keyMsg = r.ok ? '' : r.msg;
    render();
    if (r.ok) { PV.toast('Connected.'); if ($('acIn') && !ui.lab && ui.open) $('acIn').focus(); }
  }

  /* the line in the Session step of the labelling page */
  const sessionLink = () => '<p class="ailink"><button class="lnk" type="button" data-ai-open>Or let an AI model label these points</button> <span class="muted">with your own Anthropic API key</span></p>';

  PV.aiUi = { sessionLink, open: () => toggle(true), close: () => toggle(false), render, isOpen: () => ui.open,
    editSettings: () => { startEdit(); openLab(); const c = $('aiCap'); if (c) c.focus(); }, openLab };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
