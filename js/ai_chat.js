/* Point Verification: the assistant in the AI panel: short answers about the page, with tools that act only after the user confirms. AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const $ = (id) => document.getElementById(id), esc = (s) => PV.esc(s);
  const AI = () => PV.ai;
  const MAX_TOKENS = 8000, MAX_ROUNDS = 8, MAX_IMG = 2000;
  const hasFS = () => typeof window.showDirectoryPicker === 'function';

  /* the folder the user allowed: kept in this closure only, for this tab */
  let folder = null;
  const chat = { messages: [], log: [], busy: false, spent: 0, system: null, tools: null, abort: null, imgTok: 0, seq: 0 };
  let root = null;

  /* ---------------- the page ---------------- */
  function page() {
    if (PV._ai && PV.state) return 'label';
    if (PV._cmp) return 'compare';
    if (PV._smp) return 'sample';
    return 'other';
  }
  const PAGE_NAME = { label: 'Label points', compare: 'Compare and report', sample: 'Design a sample', other: 'Point Verification' };
  function hooks() {
    const p = page();
    if (p === 'label') return { steps: PV._ai.steps || [], specs: PV._ai.specs, step: () => PV.state.step, go: PV._ai.goStep };
    if (p === 'compare') return { steps: PV._cmp.steps || [], specs: PV._cmp.specs, step: () => PV.cmpState.step, go: (i) => { if (PV.aiJudge) PV.aiJudge.close(); PV._cmp.goStep(i); } };
    if (p === 'sample') return { steps: PV._smp.steps || [], specs: PV._smp.specs, step: () => PV._smp.S.step, go: PV._smp.goStep };
    return { steps: [], specs: () => [], step: () => 0, go: () => {} };
  }
  const screen = () => { const s = document.querySelector('main > .screen.on'); return s ? s.id.replace(/^s-/, '') : ''; };
  const effort = () => (AI().EFFORTS.includes(AI().settings.effort) ? AI().settings.effort : 'low');

  /* ---------------- what the assistant knows: fixed for one conversation, so the prompt cache holds ---------------- */
  function systemText() {
    const h = hooks(), sp = h.specs ? h.specs() : [];
    const steps = h.steps.map((n, i) => (i + 1) + '. ' + n + (sp[i] && sp[i].status ? ' (' + sp[i].status + ')' : '') + (sp[i] && sp[i].purpose ? ': ' + sp[i].purpose : '')).join('\n');
    const extra = {
      label: 'On this page the AI panel also has "Label with AI": Claude labels the points of the project as one more interpreter, blind to the map, after the setup is finished. A pilot of 25 points comes first by default.',
      compare: 'On this page, when two or more interpreters disagree, step 2 shows a line "Interpreters disagree on N points" that opens "Resolve disagreements". There a person decides each point; the AI panel offers a blind second look by Claude first. The decided labels can be added to the comparison as one more interpreter.',
      sample: 'On this page the points are drawn on the map; the result is a points file and a sampling record for the labelling page.'
    }[page()] || '';
    return [
      'You are the assistant of Point Verification, a free app that runs in the web browser. It helps people assess the accuracy of a classified map with reference points, on three pages:',
      '- Design a sample: choose the points to check on the map.',
      '- Label points: interpreters look at image chips of each point and give it a class, blind to the map. A coordinator sets up the project and saves a project file for the interpreters.',
      '- Compare and report: compare the labels with the map, resolve disagreements between interpreters and build the accuracy report.',
      '',
      'The user is on the page "' + PAGE_NAME[page()] + '". Its steps, in order:',
      steps || '(no steps)',
      extra,
      '',
      'How to help:',
      '- Answer in the language the user writes in. Keep it short: at most about 80 words, in a few sentences or a short list. No headings and no tables. Keep the names of steps and buttons in English, as the page shows them.',
      '- Name the one or two next actions on screen, not everything at once. The user can ask for more.',
      '- Before you say what is missing or wrong, call get_app_state. The Checks panel on the right of the page is the source of truth. Call explain_step for the details of a step, and go_to_step to take the user there.',
      '- Costs and counts change all the time. For the cost cap, the money spent or any count, use the page state that comes with the latest question, or call get_app_state again; never repeat a number from an earlier answer. The cost cap is per run: each AI labelling run, each second look and each chat with you has its own cap, set under Change in the AI panel. It is not a limit of the tab or of the account.',
      '- You cannot see the map, the images of the points or the labels. Do not guess classes, and never tell an interpreter the map class of a point.',
      '- Nothing that costs money starts without a click by the user: start_ai_labelling only shows a card with the cost, and the user presses Start.',
      '- Reading an image or writing a file needs a folder the user allowed with open_folder, and the user confirms each time. If the user declines, accept it and point to the Download buttons of the page.',
      '- Never ask for, repeat or discuss the value of the API key.',
      '- If you are not sure, say so.'
    ].join('\n');
  }
  function toolList() {
    const h = hooks(), p = page(), T = [];
    const obj = (props, req) => ({ type: 'object', properties: props, required: req || Object.keys(props), additionalProperties: false });
    const add = (name, description, schema) => T.push({ name, description, input_schema: schema, strict: true, eager_input_streaming: true });
    add('get_app_state', 'The current page, screen and step, the status of every step, every line of the Checks panel, the names of the open files and the state of the AI runs. No coordinates and no labels.', obj({}));
    if (h.steps.length) {
      add('explain_step', 'The "What goes here" guidance of one step of this page: what it is for, the files it takes, what to do and what to know.', obj({ step: { type: 'string', enum: h.steps } }));
      add('go_to_step', 'Show one step of this page to the user, as a click on the step list does.', obj({ step: { type: 'string', enum: h.steps } }));
    }
    if (p === 'label') add('start_ai_labelling', 'Offer to label the points with Claude as an AI interpreter. Shows the user a card with the number of points and the cost; the run starts only if the user presses Start. "pilot" is the first 25 points of the random order.', obj({ points: { type: 'string', enum: ['pilot', 'all'] } }));
    if (p === 'compare') add('open_disagreements', 'Open the screen "Resolve disagreements", where a person decides the points on which the interpreters disagree.', obj({}));
    if (hasFS()) {
      add('open_folder', 'Ask the user to allow one folder on their computer, for this tab only. Needed before list_folder, read_image and write_result.', obj({}));
      add('list_folder', 'The names and sizes of the files in the allowed folder.', obj({}));
      add('read_image', 'Read one PNG, JPEG, WebP or GIF image of the allowed folder, for example a field photo or a screenshot of an error. The user confirms first. The image is scaled to at most 2000 px.', obj({ name: { type: 'string', description: 'A file name as list_folder gives it.' } }));
      const kinds = Object.keys(producers());
      if (kinds.length) add('write_result', 'Write one result file of this page to the allowed folder. The content comes from the page, not from you. The user confirms each write. Use an empty name for the usual file name.', obj({ kind: { type: 'string', enum: kinds }, name: { type: 'string', description: 'A plain file name with the usual extension, or empty.' } }));
    }
    return T;
  }

  /* ---------------- the tools ---------------- */
  const CK = { pass: 'ok', warn: 'warning', fail: 'missing or wrong', pend: 'waiting' };
  function appState() {
    const h = hooks(), p = page(), o = { page: PAGE_NAME[p] };
    if (p === 'label') o.screen = { start: 'start page (choose a path)', setup: 'setup steps', label: 'labelling', done: 'export after labelling' }[screen()] || screen();
    if (p === 'compare' && PV.aiJudge && PV.aiJudge.summary().screen_open) o.screen = 'Resolve disagreements';
    const btns = Array.from(document.querySelectorAll('#stepList button'));
    o.steps = h.steps.map((n, i) => { const b = btns[i], t = b && b.querySelector('.gtag'); return { step: n, current: !!(b && b.classList.contains('cur')), tag: t ? t.textContent.trim() : '' }; });
    o.current_step = h.steps[h.step()] || '';
    let g = '';
    o.checks = Array.from(document.querySelectorAll('#checkList > *')).map((el) => {
      if (el.classList.contains('ckgroup')) { g = el.textContent.trim(); return null; }
      if (!el.classList.contains('ck')) return null;
      const st = ['pass', 'warn', 'fail', 'pend'].find((c) => el.classList.contains(c)), b = el.querySelector('.t b'), d = el.querySelector('.t .d');
      return { group: g, status: CK[st] || st, text: b ? b.textContent.trim() : '', detail: d ? d.textContent.trim().slice(0, 240) : '' };
    }).filter(Boolean);
    if (p === 'label') {
      const S = PV.state;
      o.role = S.role === 'coord' ? 'coordinator (sets up the project)' : S.role === 'interp' ? 'interpreter (opened a project file)' : 'not chosen yet';
      o.files = { raster: S.R ? S.R.name : null, points: S.P ? S.P.name : null, classes: (S.classes || []).length };
      if (S.order && S.order.length) o.labelling = { interpreter_id: S.interp || '', labelled: S.order.filter((id) => S.labels && S.labels[id]).length, points: S.order.length };
      if (PV.aiInterp) o.ai_interpreter = Object.assign(aiRun(), { message: PV.aiInterp.state().msg || '' });
    } else if (p === 'compare') {
      const S = PV.cmpState;
      o.files = { map: S.map ? S.map.name : null, labels: S.labels.map((L) => ({ file: L.name, interpreter: L.interp, points: L.rows.size })), records: S.records.length, sampling_record: S.sampling ? S.sampling.name : null };
      o.report_built = !!S.html;
      if (PV.aiJudge) { o.disagreements = PV.aiJudge.summary(); const j = PV.aiJudge.state(); o.second_look = { phase: j.phase, spent_usd: round4(j.cost || 0) }; }
    } else if (p === 'sample') {
      const S = PV._smp.S;
      o.files = { map: S.map ? S.map.name : null };
    }
    o.ai = Object.assign({ model: AI().model(AI().settings.model).name }, money());
    o.folder = folder ? 'allowed: ' + folder.name : hasFS() ? 'none allowed yet' : 'not available in this browser (needs Chrome or Edge)';
    return { text: JSON.stringify(o) };
  }
  const round4 = (x) => Math.round(x * 10000) / 10000;
  /* the AI interpreter's run: a pilot of 3 points that is done has finished as asked, with the rest of the project still to label */
  function aiRun() {
    const st = PV.aiInterp.state(), c = PV.aiInterp.counts();
    return { phase: st.phase, this_run: st.pilot ? 'pilot' : 'every point', points_in_this_run: c.total || 0, labelled_in_this_run: c.done || 0,
      labelled: c.allDone || 0, points: c.all || 0, left_in_project: c.allLeft || 0, spent_in_this_run_usd: round4(st.spentRun || 0) };
  }
  /* the money of the AI panel, read afresh each time: the cap is per run (a labelling run, a second look, this chat) */
  const money = () => ({ cost_cap_per_run_usd: AI().settings.cap, cost_cap_applies_to: 'each AI labelling run, each second look and each chat with the assistant on its own; not the tab', spent_in_this_tab_usd: round4(AI().spent()), spent_in_this_chat_usd: round4(chat.spent) });
  /* sent with every question, so an answer about money or progress never rests on an earlier, out-of-date state */
  function pageNow() {
    const m = money(), o = { page_state_now: 'Read this for any cost or count; earlier ones are out of date.', cost_cap_per_run_usd: m.cost_cap_per_run_usd, cost_cap_applies_to: m.cost_cap_applies_to, spent_in_this_tab_usd: m.spent_in_this_tab_usd, spent_in_this_chat_usd: m.spent_in_this_chat_usd };
    if (page() === 'label' && PV.aiInterp) { const st = PV.aiInterp.state(), c = PV.aiInterp.counts(); if (st.phase !== 'idle' || c.allDone) o.ai_interpreter = aiRun(); }
    if (page() === 'compare' && PV.aiJudge) { const j = PV.aiJudge.state(); if (j.phase !== 'idle' || j.done) o.second_look = { phase: j.phase, done: j.done, points: j.total, spent_usd: round4(j.cost || 0) }; }
    return JSON.stringify(o);
  }
  const L = (v) => (v == null || v === '' ? [] : Array.isArray(v) ? v : [v]).map((x) => (typeof x === 'string' ? x : x.file ? x.file + (x.note ? ' (' + x.note + ')' : '') : String(x)));
  function explainStep(inp) {
    const h = hooks(), i = h.steps.indexOf(inp.step), s = (h.specs ? h.specs() : [])[i];
    if (i < 0 || !s) return { error: 'No step "' + inp.step + '" on this page.' };
    const part = (k, t) => (L(s[k]).length ? t + ': ' + L(s[k]).join('; ') : '');
    /* the info buttons of the step say the same as their popovers: the texts come from one place (js/help.js) */
    const info = PV.help ? PV.help.forStep(page(), i).map((x) => x.text) : [];
    return { text: [inp.step + ' (' + (s.status || '') + ')', s.purpose || '', part('accepts', 'Accepted files'), part('needs', 'The file needs'), part('todo', 'What to do'), part('tryWith', 'Try it with (demo folder)'), part('gives', 'You get'), part('limits', 'Good to know'),
      info.length ? 'Info buttons of this step: ' + info.join(' | ') : ''].filter(Boolean).join('\n') };
  }
  function goToStep(inp) {
    const h = hooks(), i = h.steps.indexOf(inp.step);
    if (i < 0) return { error: 'No step "' + inp.step + '" on this page.' };
    if (page() === 'label' && screen() === 'start') return { error: 'The user is on the start page. They first choose "Start setup" (a new project) or "Open project file".' };
    h.go(i);
    return { text: 'The page now shows the step ' + inp.step + '.' };
  }
  async function startLabelling(inp) {
    const H = PV._ai, RUN = PV.aiInterp;
    if (!H || !RUN) return { error: 'The AI interpreter works on the labelling page only.' };
    const bl = H.blockers();
    if (bl.length) return { error: 'The setup is not finished: ' + bl.map((c) => c.t + (c.d ? ' (' + c.d + ')' : '')).join('; ') };
    if (RUN.state().phase === 'running') return { text: 'An AI run is going already; the user can follow or pause it in the AI panel.' };
    for (let i = 0; i < 240 && PV.state && (PV.state.check.state === 'running' || PV.state.stretchState === 'running'); i++) await new Promise((r) => setTimeout(r, 500));   // the page is still checking the points
    const ok0 = await RUN.prepare();
    if (!ok0) return { error: 'The points or the stretch are not ready. The user opens the step Coordinate systems once.' };
    await RUN.countPrefix();
    const c = RUN.counts();
    if (!c.allLeft) return { text: 'Every point has an AI label already.' };
    const n = inp.points === 'pilot' ? Math.min(RUN.PILOT, c.allLeft) : c.allLeft, e = RUN.estimateFor(n), m = AI().model(AI().settings.model);
    const ok = await confirmCard({ title: 'Label ' + n + (n === 1 ? ' point' : ' points') + ' with ' + m.name + '?', text: 'About ' + AI().money(e.usd) + ' (up to ' + AI().money(e.upTo) + '). Cap: ' + AI().money(AI().settings.cap) + ' per run. Claude never gets the map class, the point ids or the coordinates.', ok: 'Start', cancel: 'Not now', done: 'Started.', no: 'Not started.' });
    if (!ok) return { text: 'The user chose not to start.' };
    RUN.start(n < c.allLeft ? { pilot: n } : {});
    if (PV.aiUi) PV.aiUi.render();
    return { text: 'Started: ' + n + ' points. The progress shows at the top of the AI panel, where the user can pause the run.' };
  }
  function openDisagreements() {
    if (!PV.aiJudge) return { error: 'Not on this page.' };
    const s = PV.aiJudge.summary();
    if (s.interpreters < 2) return { error: 'Open the labels of two or more interpreters in step 2 first.' };
    if (!s.disagreements) return { text: 'The interpreters agree on every point they share. Nothing to resolve.' };
    PV.aiJudge.open();
    return { text: 'Opened "Resolve disagreements": ' + s.disagreements + ' points, ' + s.decided + ' decided.' };
  }
  const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  async function openFolder() {
    if (!hasFS()) return { error: 'Folder access needs Chrome or Edge. Use the Download buttons instead.' };
    let picked = null, why = '';
    const ok = await confirmCard({ title: 'Allow access to a folder?', text: 'The assistant can then list it, read an image you confirm and write results you confirm, until you close this tab.', ok: 'Choose a folder', done: 'Folder allowed.', no: 'No folder allowed.',
      onOk: async () => { try { picked = await window.showDirectoryPicker({ mode: 'readwrite', id: 'pv-folder' }); return true; } catch (e) { why = e && e.name === 'AbortError' ? 'the user closed the dialog' : (e && e.message) || String(e); return false; } } });
    if (!ok || !picked) return { text: 'The user did not allow a folder' + (why ? ' (' + why + ')' : '') + '.' };
    folder = picked;
    return { text: 'Folder "' + folder.name + '" is allowed for reading and writing until the tab closes.' };
  }
  async function listFolder() {
    if (!folder) return { error: 'No folder is allowed yet. Call open_folder first.' };
    const out = [];
    for await (const [name, h] of folder.entries()) {
      if (h.kind !== 'file') continue;
      let size = null; try { size = (await h.getFile()).size; } catch (e) { /* unreadable */ }
      out.push(name + (size != null ? ' (' + kb(size) + ')' : ''));
      if (out.length >= 200) break;
    }
    out.sort();
    return { text: out.length ? 'Files in "' + folder.name + '":\n' + out.join('\n') : 'The folder "' + folder.name + '" has no files.' };
  }
  async function readImage(inp) {
    if (!folder) return { error: 'No folder is allowed yet. Call open_folder first.' };
    const name = String(inp.name || '');
    if (!/\.(png|jpe?g|webp|gif)$/i.test(name) || /[\\/]/.test(name)) return { error: 'Only a PNG, JPEG, WebP or GIF file of the folder, by its name.' };
    let file;
    try { file = await (await folder.getFileHandle(name)).getFile(); } catch (e) { return { error: 'No file "' + name + '" in the folder.' }; }
    if (file.size > 30 * 1048576) return { error: 'The image is larger than 30 MB.' };
    const ok = await confirmCard({ title: 'Send ' + name + ' to Anthropic?', text: 'The assistant sees this image to answer you. It is scaled to at most ' + MAX_IMG + ' px.', ok: 'Send', done: 'Sent.', no: 'Not sent.' });
    if (!ok) return { text: 'The user chose not to send ' + name + '.' };
    const bmp = await createImageBitmap(file), k = Math.min(1, MAX_IMG / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k)), cv = document.createElement('canvas');
    cv.width = w; cv.height = h; cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
    const type = /\.(png|gif)$/i.test(name) ? 'image/png' : 'image/jpeg', url = cv.toDataURL(type, 0.9);
    chat.imgTok += AI().imageTokens(w, h);
    return { text: name + ', ' + w + ' x ' + h + ' px', image: { media_type: type, data: url.slice(url.indexOf(',') + 1) } };
  }
  /* the files each page can write: made by the page, never by the model */
  function producers() {
    const p = page(), P = {};
    if (p === 'label') {
      const H = PV._ai;
      P.labels = async () => { const f = H.humanFiles(); return f ? { name: f.base + '_labels.csv', text: f.csv } : { none: 'nobody is labelling on this page yet' }; };
      P.record = async () => { const f = H.humanFiles(); return f ? { name: f.base + '_record.json', text: f.record } : { none: 'nobody is labelling on this page yet' }; };
      const ai = async (k, ext) => { const R = PV.aiInterp; if (!R || !R.params() || !R.counts().allDone) return { none: 'the AI interpreter has no labels yet' }; const f = await R.files(); return { name: f.base + ext, text: f[k] }; };
      P.ai_labels = () => ai('csv', '_labels.csv'); P.ai_record = () => ai('record', '_record.json'); P.ai_trace = () => ai('trace', '_trace.jsonl');
    } else if (p === 'compare') {
      const S = PV.cmpState, RP = PV.report;
      /* a report whose warnings are not accepted is a draft, and its files say so in their names (as the buttons of step 6 do) */
      const rep = (fn, suffix) => async () => (S.html && S.model ? { name: S.model.meta.stem + (S.model.meta.draft ? suffix.replace(/(\.\w+)$/, '_DRAFT$1') : suffix), text: fn() } : { none: 'the report is not built yet (step 6, Report)' });
      P.report = rep(() => S.html, '_ACCURACY_REPORT.html');
      P.tables = rep(() => RP.tablesCsv(S.model), '_TABLES.csv');
      P.disagreements = rep(() => RP.disagreementsCsv(S.model), '_DISAGREEMENTS.csv');
      if (PV.aiJudge) {
        const dec = (k) => async () => { const s = PV.aiJudge.summary(); if (!s.decided) return { none: 'no point is decided yet in Resolve disagreements' }; if (!PV.aiJudge._test.J.adj.trim()) return { none: 'the adjudicator id is empty in Resolve disagreements' }; const f = await PV.aiJudge.files(); return k === 'l' ? { name: f.labelsName, text: f.labels } : { name: f.decisionsName, text: f.decisions }; };
        P.decided_labels = dec('l'); P.decisions = dec('d');
      }
    }
    return P;
  }
  async function writeResult(inp) {
    if (!folder) return { error: 'No folder is allowed, so nothing was written. Call open_folder first; the user chooses the folder.' };
    const prod = producers()[inp.kind];
    if (!prod) return { error: 'Unknown kind "' + inp.kind + '".' };
    const f = await prod();
    if (f.none) return { error: 'Nothing to write: ' + f.none + '.' };
    const ext = (/\.[^.]+$/.exec(f.name) || [''])[0];
    const name = String(inp.name || '').trim() || f.name;
    if (/[\\/:*?"<>|]/.test(name) || /^\./.test(name) || name.length > 200 || !name.toLowerCase().endsWith(ext.toLowerCase())) return { error: 'Use a plain file name that ends in ' + ext + ', or an empty name.' };
    let exists = null;
    try { exists = (await (await folder.getFileHandle(name)).getFile()).size; } catch (e) { exists = null; }
    const size = new Blob([f.text]).size;
    let fail = '';
    const ok = await confirmCard({ title: 'Write ' + name + ' (' + kb(size) + ') to the folder "' + folder.name + '"?', text: exists != null ? 'It replaces the file of that name that is there now (' + kb(exists) + ').' : '', ok: 'Write', done: 'Written.', no: 'Not written.',
      onOk: async () => {
        try {
          if (folder.queryPermission && (await folder.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await folder.requestPermission({ mode: 'readwrite' })) !== 'granted') { fail = 'the browser did not allow writing'; return false; }
          const w = await (await folder.getFileHandle(name, { create: true })).createWritable();
          await w.write(f.text); await w.close();
          return true;
        } catch (e) { fail = (e && e.message) || String(e); return false; }
      } });
    if (!ok) return fail ? { error: 'Could not write ' + name + ': ' + fail + '.' } : { text: 'The user chose not to write ' + name + '.' };
    return { text: 'Wrote ' + name + ' (' + kb(size) + ') to the folder "' + folder.name + '".' };
  }
  const RUNNERS = { get_app_state: appState, explain_step: explainStep, go_to_step: goToStep, start_ai_labelling: startLabelling, open_disagreements: openDisagreements, open_folder: openFolder, list_folder: listFolder, read_image: readImage, write_result: writeResult };
  const SAYS = { get_app_state: () => 'Looked at the steps and checks', explain_step: (i) => 'Read the guide of ' + i.step, go_to_step: (i) => 'Opened the step ' + i.step, list_folder: () => 'Listed the folder', open_disagreements: () => 'Opened Resolve disagreements' };

  /* the input of a tool, checked against its schema before it runs (the inputs stream in and are not checked by the API) */
  function invalid(tool, input) {
    const s = tool.input_schema;
    if (!input || typeof input !== 'object' || Array.isArray(input)) return 'the input is not an object';
    for (const k of Object.keys(input)) if (!(k in s.properties)) return 'unknown field ' + k;
    for (const k of s.required) if (!(k in input)) return 'missing field ' + k;
    for (const [k, p] of Object.entries(s.properties)) {
      if (!(k in input)) continue;
      if (p.type === 'string' && typeof input[k] !== 'string') return k + ' must be a string';
      if (p.enum && !p.enum.includes(input[k])) return k + ' must be one of ' + p.enum.join(', ');
    }
    return '';
  }
  async function runTool(u, bad, calls) {
    const tool = chat.tools.find((t) => t.name === u.name);
    const res = (content, isErr) => ({ type: 'tool_result', tool_use_id: u.id, content, is_error: !!isErr });
    if (bad != null) { calls.push({ name: u.name, ok: false }); return res(JSON.stringify({ INVALID_JSON: bad }), true); }
    if (!tool) { calls.push({ name: u.name, ok: false }); return res('No tool named ' + u.name + '.', true); }
    const why = invalid(tool, u.input);
    if (why) { calls.push({ name: u.name, ok: false }); return res('Invalid input: ' + why + '.', true); }
    let out;
    try { out = await RUNNERS[u.name](u.input); } catch (e) { console.error(e); out = { error: 'The tool failed: ' + ((e && e.message) || e) }; }
    calls.push({ name: u.name, ok: !out.error });
    if (SAYS[u.name] && !out.error) say({ k: 'tool', t: SAYS[u.name](u.input) });
    if (out.error) return res(out.error, true);
    return res(out.image ? [{ type: 'text', text: out.text }, { type: 'image', source: { type: 'base64', media_type: out.image.media_type, data: out.image.data } }] : out.text);
  }

  /* ---------------- the conversation ---------------- */
  const tokensOf = (body) => Math.ceil(JSON.stringify(body, (k, v) => (k === 'data' ? '' : v)).length / 3) + chat.imgTok;
  function errText(r) {
    if (r.kind === 'abort') return 'Stopped.';
    if (r.kind === 'busy') return 'Anthropic is busy. Ask again in a moment.';
    if (r.kind === 'rate') return 'Anthropic asks us to slow down. Ask again in a minute.';
    return r.msg || 'Something went wrong. Ask again.';
  }
  async function ask(text) {
    text = String(text || '').trim();
    if (chat.busy) return;
    if (!text) { hint('Type a question first.'); return; }
    if (!AI().connected()) { hint('Connect your Anthropic API key first.'); return; }
    chat.busy = true; hint('');
    if (!chat.system) { chat.system = systemText(); chat.tools = toolList(); }
    const startLen = chat.messages.length, last = chat.messages[startLen - 1];
    const into = last && last.role === 'user' ? { m: last, n: last.content.length } : null;   // after a turn cut short, the question joins its tool results
    const now = { type: 'text', text: pageNow() };
    if (into) last.content.push({ type: 'text', text }, now); else chat.messages.push({ role: 'user', content: [{ type: 'text', text }, now] });
    const revert = () => { chat.messages.length = startLen; if (into) into.m.content.length = into.n; };
    say({ k: 'user', t: text });
    $('acIn').value = '';
    refresh();
    const model = AI().settings.model, cap = AI().settings.cap;
    chat.abort = new AbortController();
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const body = { model, max_tokens: MAX_TOKENS, system: [{ type: 'text', text: chat.system }], tools: chat.tools, tool_choice: { type: 'auto' }, messages: chat.messages, output_config: { effort: effort() }, cache_control: { type: 'ephemeral' } };
        const worst = AI().worstCost(model, tokensOf(body), MAX_TOKENS);
        if (chat.spent + worst > cap) { revert(); say({ k: 'err', t: 'The next answer could pass your cap of ' + AI().money(cap) + '. Raise the cap under Change, or start a new chat.' }); $('acIn').value = text; return; }
        const bot = say({ k: 'bot', t: '' });
        const r = await AI().stream(body, { fallbacks: AI().settings.fallbacks, signal: chat.abort.signal, onWait: (s, m) => { bot.wait = m + ' Retrying in ' + s + ' s…'; paintEntry(bot); } }, (t) => { bot.wait = ''; bot.t += t; paintEntry(bot); });
        bot.wait = '';
        const calls = [];
        chat.spent += r.usd || 0;                                                    // a broken or stopped answer is billed too
        const tr = { action: 'chat', model, served_model: r.served || '', effort: effort(), input_tokens: r.tokens.input, output_tokens: r.tokens.output, thinking_tokens: r.tokens.thinking,
          cache_read_tokens: r.tokens.cache_read, cache_write_tokens: r.tokens.cache_write, usd: r.usd, ms: r.ms, status: r.status || (r.ok ? 200 : r.kind === 'network' ? 0 : ''), stop_reason: r.stop || '', refusal_category: r.refusal || '',
          retries: r.retries || 0, request_id: r.requestId || '', question_chars: round ? 0 : text.length, answer_chars: bot.t.length, error: r.ok ? '' : r.kind, tool_calls: calls };
        if (!r.ok || r.stop === 'refusal') {
          AI().traceAdd(tr); unsay(bot); revert();
          say({ k: 'err', t: !r.ok ? errText(r) : 'The model declined to answer this. Ask in another way.' });
          if (!r.ok || round === 0) $('acIn').value = text;
          return;
        }
        let content = r.message.content;
        const fb = content.map((b) => b.type).lastIndexOf('fallback');               // after a fallback in the middle of an answer, only text before it is sent back
        if (fb > 0) content = content.filter((b, i) => i >= fb || b.type === 'text');
        const bad = {};
        content.forEach((b) => { if (b._bad != null) { bad[b.id] = b._bad; delete b._bad; } });
        chat.messages.push({ role: 'assistant', content });
        if (!bot.t.trim()) unsay(bot); else paintEntry(bot);
        const uses = content.filter((b) => b.type === 'tool_use');
        if (r.stop === 'max_tokens') {
          if (uses.length) chat.messages.push({ role: 'user', content: uses.map((u) => ({ type: 'tool_result', tool_use_id: u.id, content: 'The answer was cut off; the tool did not run.', is_error: true })) });
          AI().traceAdd(tr);
          say({ k: 'err', t: 'The answer was cut off. Ask a narrower question.' });
          return;
        }
        if (r.stop !== 'tool_use' || !uses.length) { AI().traceAdd(tr); return; }
        const results = [];
        for (const u of uses) results.push(await runTool(u, bad[u.id], calls));
        AI().traceAdd(tr);
        chat.messages.push({ role: 'user', content: results });
      }
      say({ k: 'err', t: 'Stopped after ' + MAX_ROUNDS + ' steps. Ask again to go on.' });
    } finally {
      chat.busy = false; chat.abort = null;
      chat.log.filter((e) => e.k === 'card' && e.state === 'open').forEach((e) => { e.state = 'no'; e.resolve(false); });
      refresh(); paint();
    }
  }
  function stop() { if (chat.abort) chat.abort.abort(); chat.log.filter((e) => e.k === 'card' && e.state === 'open').forEach((e) => { e.state = 'no'; e.resolve(false); paintEntry(e); }); }
  function reset() {
    if (chat.busy) return;
    chat.messages = []; chat.log = []; chat.spent = 0; chat.system = null; chat.tools = null; chat.imgTok = 0;
    paint(); refresh(); hint('');
  }

  /* a card in the conversation that waits for the user: Allow, Send, Write, Start, or Cancel */
  function confirmCard(o) {
    return new Promise((resolve) => { say({ k: 'card', title: o.title, text: o.text || '', ok: o.ok, cancel: o.cancel || 'Cancel', done: o.done || 'Done.', no: o.no || 'Cancelled.', onOk: o.onOk, resolve, state: 'open' }); });
  }

  /* ---------------- drawing ---------------- */
  function md(t) {
    const inline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
    const out = []; let list = null;
    for (const line of String(t).split('\n')) {
      const m = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
      if (m) { if (!list) { list = []; } list.push('<li>' + inline(m[1]) + '</li>'); continue; }
      if (list) { out.push('<ul>' + list.join('') + '</ul>'); list = null; }
      if (line.trim()) out.push('<p>' + inline(line) + '</p>');
    }
    if (list) out.push('<ul>' + list.join('') + '</ul>');
    return out.join('');
  }
  function entryHtml(e) {
    if (e.k === 'user') return '<div class="acq">' + esc(e.t) + '</div>';
    if (e.k === 'bot') return '<div class="aca">' + (e.t ? md(e.t) : '<p class="muted">' + esc(e.wait || 'Thinking…') + '</p>') + (e.t && e.wait ? '<p class="muted">' + esc(e.wait) + '</p>' : '') + '</div>';
    if (e.k === 'tool') return '<div class="act muted">' + esc(e.t) + '</div>';
    if (e.k === 'err') return '<div class="note warn" role="alert">' + esc(e.t) + '</div>';
    if (e.k === 'card') return '<div class="aicard acc"><b>' + esc(e.title) + '</b>' + (e.text ? '<p class="muted">' + esc(e.text) + '</p>' : '') +
      (e.state === 'open' ? '<div class="airow"><button class="btn pri" data-acok>' + esc(e.ok) + '</button><button class="btn" data-acno>' + esc(e.cancel) + '</button></div>'
        : e.state === 'busy' ? '<p class="muted">Working…</p>' : '<p class="muted">' + esc(e.state === 'ok' ? e.done : e.no) + '</p>') + '</div>';
    return '';
  }
  function wireEntry(e, el) {
    if (e.k !== 'card' || e.state !== 'open') return;
    const ok = el.querySelector('[data-acok]'), no = el.querySelector('[data-acno]');
    ok.onclick = () => {
      if (!e.onOk) { e.state = 'ok'; paintEntry(e); e.resolve(true); return; }
      const p = e.onOk();                                  // runs inside the click, so the browser may open its folder dialog
      e.state = 'busy'; paintEntry(e);
      Promise.resolve(p).then((v) => { e.state = v ? 'ok' : 'no'; paintEntry(e); e.resolve(!!v); });
    };
    no.onclick = () => { e.state = 'no'; paintEntry(e); e.resolve(false); };
  }
  function say(e) { e.id = 'ace' + (++chat.seq); chat.log.push(e); const log = $('acLog'); if (log) { const d = document.createElement('div'); d.id = e.id; d.innerHTML = entryHtml(e); log.appendChild(d); wireEntry(e, d); scroll(); } refresh(); return e; }
  function unsay(e) { chat.log = chat.log.filter((x) => x !== e); const d = $(e.id); if (d) d.remove(); }
  function paintEntry(e) { const d = $(e.id); if (!d) return; d.innerHTML = entryHtml(e); wireEntry(e, d); scroll(); }
  function paint() { const log = $('acLog'); if (!log) return; log.innerHTML = ''; chat.log.forEach((e) => { const d = document.createElement('div'); d.id = e.id; d.innerHTML = entryHtml(e); log.appendChild(d); wireEntry(e, d); }); scroll(); }
  function scroll() { const b = $('aiBody'), log = $('acLog'); if (b && log && log.lastElementChild) log.lastElementChild.scrollIntoView({ block: 'nearest' }); }
  function hint(t) { const h = $('acHint'); if (h) { h.textContent = t; h.hidden = !t; } }

  function mount(el) {
    root = el; if (!root) return;
    root.innerHTML = '<div class="aisep"></div><div class="ach"><b>Ask the assistant</b><button class="lnk" type="button" id="acNew" hidden>New chat</button></div>' +
      '<div id="acLog" class="aclog" aria-live="polite"></div>' +
      '<div class="acsugg" id="acSugg"><button class="btn sm" type="button" data-ask="What do I do in this step?">What do I do here?</button><button class="btn sm" type="button" data-ask="Check my setup and tell me what to fix.">Check my setup</button></div>' +
      '<div class="acform"><textarea class="inp" id="acIn" rows="2" maxlength="2000" placeholder="Ask about this step" aria-label="Ask the assistant"></textarea><button class="btn pri" type="button" id="acSend">Ask</button></div>' +
      '<div class="note" id="acHint" hidden></div>';
    $('acSend').onclick = () => (chat.busy ? stop() : ask($('acIn').value));
    $('acIn').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!chat.busy) ask($('acIn').value); } };
    $('acNew').onclick = reset;
    root.querySelectorAll('[data-ask]').forEach((b) => (b.onclick = () => ask(b.dataset.ask)));
    paint(); refresh();
  }
  function refresh() {
    if (!root || !$('acSend')) return;
    $('acSend').textContent = chat.busy ? 'Stop' : 'Ask';
    /* one primary button in the drawer: Ask is plain while the part above it has one (Start, Continue, Download labels) */
    const main = document.getElementById('aiMain'), other = !!(main && main.querySelector('.btn.pri'));
    $('acSend').classList.toggle('pri', !chat.busy && !other);
    $('acSugg').hidden = chat.log.length > 0;
    $('acNew').hidden = !chat.log.length || chat.busy;
  }

  PV.aiChat = { mount, refresh, ask, stop, reset, effort, busy: () => chat.busy,
    _test: { chat, systemText, toolList, producers, invalid, appState, pageNow, explainStep, setFolder: (h) => { folder = h; }, hasFolder: () => !!folder } };
})();
