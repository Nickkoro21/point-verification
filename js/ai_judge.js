/* Point Verification: resolve disagreements in compare.html. A person decides every point; an AI second look, blind, can help. AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const $ = (id) => document.getElementById(id), esc = (s) => PV.esc(s);
  const AI = () => PV.ai, PR = () => PV.aiInterp.prompt, CS = () => PV.cmpState, C = () => PV._cmp;
  const UNCLEAR = 'Unclear', DECIDED = /^decided-/i, GPAGE = 'compare';
  const MAX_TOKENS = 3000;
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
  const norm = (s) => String(s == null ? '' : s).trim().toLowerCase();
  const byId = (a, b) => String(a.id).localeCompare(String(b.id), 'en', { numeric: true });
  const RANK = { low: 0, medium: 1, high: 2 };

  /* ---------------- state ---------------- */
  const blank = () => ({ requests: 0, retries: 0, tokens: { input: 0, output: 0, thinking: 0, cache_read: 0, cache_write: 0 }, cost_usd: 0, served_models: [], started_utc: null, finished_utc: null, model: '', effort: '' });
  const J = { open: false, key: '', adj: '', decisions: {}, second: {}, stats: blank(), project: null, projFrom: '', projName: '', made: '', madeOther: false, noViews: null, R: null, fileErr: '', loading: false, imgs: {}, pics: {}, imgBusy: false, P: null, run: null };
  const listeners = [];
  const changed = () => listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });

  /* the interpreters whose labels are compared (decided labels made here are not one of them) */
  const interpreters = () => (CS() ? CS().labels.filter((L) => !DECIDED.test(L.interp)) : []);
  /* every point of the label files, with the label of each interpreter */
  function points() {
    const by = new Map();
    for (const L of interpreters()) for (const r of L.rows.values()) {
      if (!by.has(r.id)) by.set(r.id, { id: r.id, rows: [] });
      by.get(r.id).rows.push({ interp: L.interp, label: r.label, confidence: r.confidence, note: r.note, x: r.x, y: r.y, replaces: r.replaces, ts: r.ts, crs: L.crsLabels && L.crsLabels[0] });
    }
    return Array.from(by.values()).sort(byId);
  }
  /* a point is a disagreement when two interpreters gave different labels (Unclear counts as a label here) */
  const distinct = (p) => new Set(p.rows.filter((r) => r.label).map((r) => norm(r.label)));
  function split() {
    const all = points(), dis = all.filter((p) => distinct(p).size > 1);
    return { all, dis };
  }

  /* decisions and second looks are kept in this browser, per set of label files, so a reload loses nothing */
  function sync() {
    checkLater();                                          // a raster opened before the project record of step 2: check it now
    const k = interpreters().length >= 2 ? 'pv1:adj:' + interpreters().map((L) => L.sha256.slice(0, 12)).sort().join('-') : '';
    if (k === J.key) return;
    J.key = k; J.decisions = {}; J.second = {}; J.stats = blank(); J.imgs = {}; J.pics = {}; J.P = null; J.run = null;
    if (!k) return;
    try {
      const o = JSON.parse(localStorage.getItem(k) || 'null');
      if (o) { J.adj = o.adj || J.adj; J.decisions = o.decisions || {}; J.second = o.second || {}; J.stats = Object.assign(blank(), o.stats || {}); }
    } catch (e) { /* a broken entry: start again */ }
    AI().bindTrace('judge:' + k.slice(8, 60));
  }
  function save() { if (!J.key) return; try { localStorage.setItem(J.key, JSON.stringify({ adj: J.adj, decisions: J.decisions, second: J.second, stats: J.stats })); } catch (e) { /* storage full: the downloads are what count */ } }

  /* the project settings (views, zoom levels, stretch, classes): from a project record of step 2, or a project file */
  const list = (a) => Array.isArray(a) && a.length > 0;
  const whole = (pr) => !!(pr && pr.raster && list(pr.roles) && list(pr.views) && list(pr.mags) && pr.stretch);
  const records = () => (CS() ? CS().records : []).filter((r) => r.obj && r.obj.project);
  const whose = (r) => 'the record of ' + (r.id || r.obj.interpreter_id);
  function projectFromRecords() {
    for (const r of records()) if (whole(r.obj.project)) return { pr: r.obj.project, from: whose(r) };
    return null;
  }
  /* A record that names its image but holds no views of it (the first versions of the app wrote none): the page draws the
     points with the views the setup of index.html would propose for the bands of the image, and says so. An image read from
     a catalogue, or one with satellite bands added to it, needs its whole project. */
  const bare = () => { const r = projectFromRecords() ? null : records().find((x) => { const pr = x.obj.project; return pr.raster && pr.raster.name && !pr.raster.source && !pr.raster.composite; }); return r && J.noViews !== J.R ? r : null; };
  async function defaultViews(r) {
    const R = J.R, pr = r.obj.project, made = { roles: R.names.map((n) => PV.views.suggestRole(n) || 'Other'), mags: [4, 1, 0.25], chipPx: 160, lo: 2, hi: 98 };
    made.views = PV.views.defaults(made.roles);
    if (pr.raster.fingerprint && pr.raster.fingerprint !== R.fingerprint) { J.fileErr = 'This is not the raster of the project. Open ' + pr.raster.name + '.'; return; }
    if (!made.views.length || !(pr.raster.crs || R.crs)) { J.noViews = R; return; }
    J.loading = true; J.loadMsg = 'Preparing the views of the image…'; render();
    let smp; try { smp = await PV.raster.sampleImage(R); } catch (e) { console.warn('default views', e); if (J.R === R) J.fileErr = 'The pixels of ' + R.name + ' cannot be read. The file may be damaged or not complete. Open it again, or another copy.'; return; }
    if (J.R !== R || projectFromRecords()) return;
    made.stretch = PV.views.stretchOut(PV.views.stretch(smp.samples, made.roles, made.lo, made.hi, (x) => PV.raster.isND(R, x), R), PV.views.valuesKey(R, made.roles));
    made.index_values = { key: PV.views.valuesKey(R, made.roles) };
    J.project = Object.assign({}, pr, made, { raster: Object.assign({}, pr.raster, { fingerprint: R.fingerprint, crs: pr.raster.crs || R.crs }, PV.raster.colourMark(R)) });
    J.projFrom = 'the default views for the bands of ' + R.name;
    J.madeOther = !pr.raster.fingerprint && pr.raster.name !== R.name;     // said as a warning: the image may be another one
    J.made = 'No project record of step 2 holds the views of the image, so these are the default views for its bands. The interpreters may have seen others.' +
      (pr.raster.fingerprint ? '' : ' The record holds no checksum of the image' + (pr.raster.name === R.name ? ', only its name, which fits.' : ' and names another file, ' + pr.raster.name + '. Check that this is the image they used.'));
  }
  /* why no point can be drawn, in words that name what is missing */
  function noProject() {
    const n = records().length;
    if (!n) return 'Add a project record in step 2, or drop the project file here, to draw the points.';
    return (n === 1 ? 'The project record of step 2 does' : 'The project records of step 2 do') + ' not hold the views of the image' + (J.noViews === J.R ? ', and the page has no default views for the bands of ' + J.R.name : '') + '. Drop the project file (*_project.json) here to draw the points.';
  }
  function project() {
    if (J.made && projectFromRecords()) { J.project = null; J.made = ''; }     // a whole record came later: its views are the ones the interpreters saw
    if (J.project) return J.project;
    const x = projectFromRecords();
    if (x) { J.project = x.pr; J.projFrom = x.from; }
    return J.project;
  }
  /* ready once this raster has been checked against this project (verify()), in whichever order the two came */
  const ready = () => !!(project() && J.R && !J.fileErr && J.okR === J.R && J.okPr === project());
  function classList() {
    const pr = project();
    const names = pr ? pr.classes.map((c) => c.name.trim()) : (CS().refClasses || []).filter((c) => norm(c) !== norm(UNCLEAR));
    const withUnclear = (pr && pr.unclear) || points().some((p) => p.rows.some((r) => norm(r.label) === norm(UNCLEAR)));
    return names.concat(withUnclear ? [UNCLEAR] : []);
  }

  /* ---------------- files ---------------- */
  async function openFiles(files) {
    J.fileErr = '';
    for (const f of files) {
      try {
        if (!f.size) throw new Error(PV.EMPTY);
        if (/\.json$/i.test(f.name)) {
          const o = PV.json(await f.text());
          const pr = o && o.kind === 'point-verification-project' ? o : o && o.kind === 'point-verification-record' && o.project ? o.project : null;
          if (!pr || !pr.raster) throw new Error('this is not a Point Verification project file');
          if (!whole(pr)) throw new Error('this file does not hold the views of the image. Use the project file (*_project.json)');
          J.project = pr; J.made = ''; J.projFrom = f.name; J.imgs = {}; J.pics = {}; J.P = null;
        } else if (/\.tiff?$/i.test(f.name)) {
          J.loading = true; render();
          J.R = await PV.raster.open(f); J.imgs = {}; J.pics = {}; J.P = null; if (J.made) { J.project = null; J.made = ''; }     // default views are of the raster they were made for
        } else throw new Error('use the project file (.json) or the raster (.tif)');
      } catch (e) { J.fileErr = f.name + ': ' + ((e && e.message) || e).replace(/\.$/, '') + '.'; }
      J.loading = false;
    }
    await verify();
    render(); changed();
    if (ready()) buildImages();
  }
  /* "Build overviews" (js/overviews.js) for the raster opened here: the copy takes its place and is checked like any raster */
  if (PV.overviews) PV.overviews.host('resolve', { kind: 'image', current: () => J.R,
    use: async (file, out, R0) => {
      const R = await PV.raster.open(file);
      if (J.R !== R0 || R.fingerprint !== R0.fingerprint) return false;
      R.builtFrom = R0.name; R.builtSaved = out.saved || ''; J.R = R; J.imgs = {}; J.pics = {}; J.P = null; J.fileErr = '';
      await verify();
      render(); changed();
      if (ready()) buildImages();
      return J.R === R;
    } });
  /* the raster against the project, in whichever order they came: after files are opened here, and again when the
     project arrives later (a project record added in step 2 after the raster was opened; sync() calls checkLater) */
  const unchecked = () => { const pr = project() || bare(); return !!(pr && J.R && !J.fileErr && !J.verifying && (J.okR !== J.R || J.okPr !== pr)); };
  async function verify() {
    let pr = project(); const b = !pr && J.R ? bare() : null;
    if ((!pr && !b) || !J.R || J.fileErr || J.verifying) return;
    J.verifying = true;
    try {
      PV.raster.settleColours(J.R, pr || b.obj.project);    // JPEG colours: as the interpreters saw them (js/raster.js), before any default stretch is made
      if (b) { await defaultViews(b); pr = project(); if (!pr || J.fileErr) return; }
      if (pr.raster.composite && PV.composite && J.R.fingerprint !== pr.raster.fingerprint) await addBands(pr);   // satellite bands added to the user's image (js/composite.js)
      if (!J.fileErr && J.R && J.R.fingerprint !== pr.raster.fingerprint) J.fileErr = 'This is not the raster of the project. ' + (fromCatalogue() ? 'Press Load the project image.' : 'Open ' + pr.raster.name + '.');
      /* a GeoTIFF copy of a catalogue image ("Save a copy as GeoTIFF", js/tiffwrite.js): the same pixels make it the project image */
      else if (!J.fileErr && J.R && !J.R.virtual && fromCatalogue() && pr.raster.content_sha256 && PV.tiffwrite) {
        J.loading = true; J.loadMsg = 'Checking the pixels against the project image…'; render();
        if (!(await PV.tiffwrite.isCopyOf(J.R, pr.raster))) J.fileErr = 'This GeoTIFF is not a copy of the project image (its pixels differ). Press Load the project image, or open the right copy.';
        else { J.R.copyOf = pr.raster.source; J.R.source = PV.stac && PV.stac.completeValues ? await PV.stac.completeValues(pr.raster.source) : pr.raster.source; J.R._pvScales = null; }   // the scale and offset of its bands as the project has them, as on the labelling page
      }
      if (J.fileErr && fromCatalogue() && J.R && !J.R.virtual && !(J.R.contentSha && J.R.contentSha === pr.raster.content_sha256)) J.R = null;   // keeps "Load the project image" in view
      if (!J.fileErr && J.R) await waterCheck(pr);
      if (!J.fileErr && J.R) { await indexStretch(pr); J.okR = J.R; J.okPr = pr; J.imgs = {}; J.pics = {}; J.P = null; }
    } finally { J.verifying = false; J.loading = false; J.loadMsg = ''; }
  }
  /* the water masks of the record (js/water.js): the second look shows the same black pixels, or says why it cannot */
  async function waterCheck(pr) {
    if (!PV.water) return;
    await PV.water.settle(J.R, pr);
    if (J.R.waterBad && pr.views.some((k) => (PV.views.byKey(k) || {}).veg)) { J.fileErr = PV.water.badText(J.R, true); if (fromCatalogue()) J.R = null; }   // keeps "Load the project image" in view
  }
  /* The stretch the grid is drawn with: the project's. Its index views are made from reflectance wherever the scale and
     offset of the bands are known (js/views.js), with the two numbers the coordinator typed, if any. A record of before
     0.5.0 holds an index stretch made from the stored values: it is computed again here, as the labelling page does, and
     one line under the raster says that the interpreters of that record saw other colours. */
  async function indexStretch(pr) {
    const R = J.R, iv = pr.index_values;
    PV.views.useTyped(R, pr.roles, iv && iv.typed);
    J.st = { R, pr, stretch: PV.views.stretchIn(pr.stretch), note: '' };
    if (((iv && iv.key) || '') === PV.views.valuesKey(R, pr.roles)) return;
    J.loading = true; J.loadMsg = 'Computing the stretch of the index views…'; render();
    const smp = await PV.raster.sampleImage(R);
    if (J.R !== R) return;
    J.st.stretch = Object.assign({}, J.st.stretch, { view: PV.views.stretch(smp.samples, pr.roles, pr.lo, pr.hi, (x) => PV.raster.isND(R, x), R).view });
    const how = pr.views.map(PV.views.byKey).filter((V) => V && V.fn).map((V) => PV.views.indexHow(V, pr.roles, R).how);
    if (!how.some((h) => iv || h !== 'file')) return;       // no index view of the project shows the change
    J.st.note = iv ? ' The scale and offset of the bands of this image are not those of the record, so the index views were stretched again here.'
      : ' Index views are drawn from reflectance here; version ' + (pr.version || 'before 0.5.0') + ', which wrote the record, drew them from the stored values, so its interpreters saw other colours in them.';
  }
  function checkLater() {
    if (!unchecked()) return;
    verify().then(() => { render(); changed(); if (ready()) buildImages(); }, (e) => console.error(e));
  }
  /* the user's image of a project that added satellite bands to it (js/composite.js): the bands are read again on its grid */
  async function addBands(pr) {
    const c = pr.raster.composite;
    if (!PV.composite.isBase(J.R, c)) { J.fileErr = 'This is not the raster of the project. Open ' + c.base.name + '.'; return; }
    J.loading = true; J.loadMsg = 'Adding the satellite bands of the project…'; render();
    try { J.R = await PV.composite.rebuild(J.R, c, { again: 'open the raster again', onProgress: (m) => { J.loadMsg = m; const el = $('rsLoadMsg'); if (el) el.textContent = m; } }); J.imgs = {}; J.pics = {}; J.P = null; }
    catch (e) { J.fileErr = String((e && e.userMsg) || (e && e.message) || e); J.R = null; }
    J.loading = false; J.loadMsg = '';
  }
  /* a project image from "Find free satellite imagery" has no file: it is read again from the catalogue (js/vraster.js) */
  const fromCatalogue = () => { const pr = project(); return !!(pr && pr.raster && pr.raster.source); };
  async function loadProjectImage() {
    const pr = project();
    if (!fromCatalogue() || J.loading) return;
    J.fileErr = '';
    if (!PV.vraster || !PV.stac) { J.fileErr = 'This page cannot read the project image. Open a GeoTIFF copy of it.'; render(); return; }
    J.loading = true; J.loadMsg = 'Opening the band files…'; render();
    const prog = (m) => { J.loadMsg = m; const el = $('rsLoadMsg'); if (el) el.textContent = m; };
    try {
      const R = await PV.vraster.build(pr.raster.source, { onProgress: prog });
      if (pr.raster.content_sha256 && R.contentSha !== pr.raster.content_sha256) J.fileErr = 'The image read from the catalogue is not the project image (its pixels changed). Ask the coordinator for a GeoTIFF copy.';
      else { J.R = R; J.imgs = {}; J.pics = {}; J.P = null; await waterCheck(pr); if (!J.fileErr) { await indexStretch(pr); J.okR = R; J.okPr = pr; } }
    } catch (e) {
      J.fileErr = 'The project image could not be loaded: ' + String((e && e.userMsg) || (e && e.message) || e).replace(/\.$/, '') + '. Check your connection, or ask the coordinator for a GeoTIFF copy.';
      if (PV.vraster._opened) PV.vraster._opened.clear();
    }
    J.loading = false;
    render(); changed();
    if (ready()) buildImages();
  }

  /* ---------------- the image grid of a point: the same views, zoom levels and stretch the interpreters saw ---------------- */
  function view() {
    const pr = project();
    return { R: J.R, roles: pr.roles.slice(), views: pr.views.slice(), mags: pr.mags.slice(), chipPx: pr.chipPx || 160, stretch: J.st && J.st.R === J.R && J.st.pr === pr ? J.st.stretch : PV.views.stretchIn(pr.stretch), lo: pr.lo, hi: pr.hi,
      classes: pr.classes.map((c) => ({ name: c.name.trim(), key: c.key, guide: String(c.guide || '').trim() })), unclear: !!pr.unclear,
      units: (pr.raster.crs && pr.raster.crs.units) || 'm', isND: (x) => PV.raster.isND(J.R, x) };
  }
  function locate(p) {
    const pr = project(), R = J.R, r0 = p.rows[0];
    const from = (pr.points && pr.points.crs) || CS().pointsCrs, to = pr.raster.crs || R.crs;
    if (!from || !to) return null;
    const tr = PV.crs.transformer(from, to), sw = pr.points && pr.points.swap;
    const [X, Y] = tr(sw ? r0.y : r0.x, sw ? r0.x : r0.y), [col, row] = PV.raster.toPixel(R, X, Y);
    return Number.isFinite(col) && col >= 0 && row >= 0 && col < R.W && row < R.H ? { col, row } : null;
  }
  async function image(p) {
    const size = AI().settings.image;
    const have = J.imgs[p.id];
    if (have && have.size === size) return have;
    const v = view(), q = locate(p);
    if (!q) return (J.imgs[p.id] = { size, out: true });
    q.vals = await PV.raster.readPixel(J.R, q.col, q.row);
    const g = await PV.aiGrid.build({ R: v.R, q, views: v.views, mags: v.mags, chipPx: v.chipPx, roles: v.roles, stretch: v.stretch, isND: v.isND, units: v.units, size });
    return (J.imgs[p.id] = { size, b64: g.b64, w: g.w, h: g.h, vals: PV.aiGrid.valuesText(v.roles, q.vals, v.isND, v.R), idx: PV.aiGrid.indexText(v.views, v.roles, q.vals, v.isND, v.R), nodata: PV.raster.pixelIsNoData(J.R, q.vals) });
  }
  /* the picture of a card: the same views and zoom levels as in image(), drawn for a person (js/ai_grid.js). esri: with the
     row of Esri World Imagery, where the project shows it to its interpreters */
  async function picture(p, esri) {
    const have = J.pics[p.id]; if (have && (!esri || have.esri)) return have;
    const v = view(), q = locate(p); if (!q) { J.imgs[p.id] = { size: AI().settings.image, out: true }; return (J.pics[p.id] = { out: true, esri: true }); }
    const vals = await PV.raster.readPixel(J.R, q.col, q.row), pr = project();
    const tr = esri ? PV.crs.transformer(pr.raster.crs || J.R.crs, PV.crs.fromEpsg(4326)) : null;
    const g = await PV.aiGrid.build({ R: v.R, q, views: v.views, mags: v.mags, chipPx: v.chipPx, roles: v.roles, stretch: v.stretch, isND: v.isND, units: v.units, size: 'standard', person: { esri: tr } });
    return (J.pics[p.id] = { b64: g.b64, esri: !!esri, nodata: PV.raster.pixelIsNoData(J.R, vals) });
  }
  const showsEsri = () => { const pr = project(); return !!(ready() && pr.esri_imagery && PV.refImagery && PV.refImagery.usable(J.R, pr.raster.crs || J.R.crs)); };
  async function buildImages() {
    if (J.imgBusy || !ready()) return;
    J.imgBusy = true;
    try {
      const pics = J.pics;
      for (const p of split().dis) { await picture(p); if (J.open) paintCard(p.id); }
      /* then the row of Esri, which can be slow or missing: only the picture changes, so a note being typed stays */
      if (showsEsri()) for (const p of split().dis) {
        if (!J.open || J.pics !== pics) break;
        const g = await picture(p, true), im = $('rc-' + p.id) && $('rc-' + p.id).querySelector('.rsimg img');
        if (im && g.b64) im.src = 'data:image/png;base64,' + g.b64;
      }
    }
    catch (e) { console.error(e); J.fileErr = 'Could not read the points from the raster: ' + ((e && e.message) || e); render(); }
    J.imgBusy = false;
  }

  /* ---------------- the AI second look: the prompt and schema of the AI interpreter, one request per point ---------------- */
  const effort = () => (AI().EFFORTS.includes(AI().settings.effort) ? AI().settings.effort : 'high');   // a second look thinks harder by default
  function params() {
    const s = AI().settings, e = effort(), sig = [s.model, e, s.image, s.fallbacks, J.key, project() && project().created].join('|');
    if (J.P && J.P.sig === sig) return J.P;
    const v = view(), names = v.classes.map((c) => c.name).concat(v.unclear ? [UNCLEAR] : []);
    const lay = PV.aiGrid.layout(v.views.length, v.mags.length, s.image);
    J.P = { sig, model: s.model, effort: e, fallbacks: !!s.fallbacks, system: PR().systemText(v), protocol: PR().protocolText(v), schema: PR().schemaOf(v), names, lay, perPoint: lay.tokens + 90, prefix: null };
    return J.P;
  }
  async function countPrefix() {
    const P = params();
    if (P.prefix != null || P.counting) return;
    P.counting = true;
    const b = PR().requestBody(P, '', 'Red 0.1', 16);
    const n = await AI().countTokens({ model: b.model, system: b.system, messages: b.messages, output_config: { format: P.schema } });
    P.prefix = n != null ? Math.max(0, n - 20) : Math.round((P.system.length + P.protocol.length + JSON.stringify(P.schema).length) / 3.6) + 300;
    P.counting = false;
    changed();
  }
  const todo = () => split().dis.filter((p) => !J.second[p.id] && !(J.imgs[p.id] && J.imgs[p.id].out));
  function estimate(n) { const P = params(); return AI().estimate({ model: P.model, n, prefix: P.prefix || 1900, perPoint: P.perPoint, out: AI().outEstimate(P.model, P.effort) }); }
  const worst = (maxTok) => { const P = params(); return AI().worstCost(P.model, (P.prefix || 1900) + P.perPoint + 50, maxTok || MAX_TOKENS); };
  /* interpreters labelled by the model of the second look, at any effort: a model tends to side with its own labels (in
     the pilot of 17/12 a second look by Opus at high effort sided with the Opus interpreter at 18 of 19 points) */
  function sameModel() {
    const s = AI().settings, short = 'ai-' + s.model.replace(/^claude-/, '');
    return interpreters().filter((L) => {
      const ai = L.record && L.record.obj.ai;
      if (ai) return ai.model === s.model;
      return L.interp === short || L.interp.indexOf(short + '-') === 0;
    }).map((L) => L.interp);
  }

  function start() {
    if (!ready() || (J.run && J.run.phase === 'running')) return;
    J.run = { phase: 'running', msg: '', wait: '', spent: 0, worst: 0, inflight: new Set(), deferred: new Set(), cap: AI().settings.cap, total: todo().length, outSum: 0, outN: 0 };
    if (!J.stats.started_utc) J.stats.started_utc = new Date().toISOString();
    J.stats.model = params().model; J.stats.effort = params().effort;
    changed(); pump();
  }
  function pause(msg) { if (J.run && J.run.phase === 'running') { J.run.phase = 'paused'; J.run.msg = msg || 'Paused. The second looks so far are saved.'; changed(); } }
  function resume() { if (J.run && (J.run.phase === 'paused' || J.run.phase === 'capped')) { J.run.phase = 'running'; J.run.msg = ''; J.run.cap = AI().settings.cap; J.run.deferred = new Set(); changed(); pump(); } }
  const capMsg = (run) => 'The next point could pass your cap of ' + AI().money(run.cap) + '. Raise the cap or stop here; ' + plural(Object.keys(J.second).length, 'second look') + ' saved.';
  function pump() {
    const run = J.run;
    if (!run || run.phase !== 'running') return;
    if (!run.deferred) run.deferred = new Set();
    /* a point the cap stopped half-way (its retry did not fit) is not sent again in this run */
    const free = todo().filter((p) => !run.inflight.has(p.id) && !run.deferred.has(p.id));
    while (run.phase === 'running' && run.inflight.size < (run.outN ? 2 : 1) && free.length) {
      const p = free.shift(), w = worst();
      if (run.spent + run.worst + w > run.cap) {
        if (!run.inflight.size) { run.phase = 'capped'; run.msg = capMsg(run); }
        changed(); return;
      }
      run.worst += w; run.inflight.add(p.id);
      lookAt(p, w).catch((e) => { console.error(e); pause('Could not read a point from the raster. Press Resume to try again.'); })
        .finally(() => { run.worst -= w; run.inflight.delete(p.id); pump(); });
    }
    if (!run.inflight.size && !free.length && run.phase === 'running' && run.deferred.size) { run.phase = 'capped'; run.msg = capMsg(run); }
    else if (!run.inflight.size && !free.length && run.phase === 'running') {
      run.phase = 'done'; J.stats.finished_utc = new Date().toISOString(); save();
      if (run.outN) AI().learnOut(params().model, params().effort, run.outSum / run.outN, run.outN);
    }
    changed();
  }
  async function lookAt(p, w) {
    const run = J.run, P = params(), img = await image(p);
    if (J.open) paintCard(p.id);
    if (img.out) return;
    let maxTok = MAX_TOKENS, extra = 0;
    try { await ask(); } finally { run.worst -= extra; }
    save();
    if (J.open) paintCard(p.id);
    async function ask() {
    for (let tries = 1; ; tries++) {
      const r = await AI().messages(PR().requestBody(P, img.b64, img.vals, maxTok, img.idx), { fallbacks: P.fallbacks, action: 'judge',
        onWait: (s, m) => { run.wait = m + ' Retrying in ' + s + ' s…'; changed(); setTimeout(() => { run.wait = ''; changed(); }, s * 1000); } });
      J.stats.requests++; J.stats.retries += r.retries || 0;
      if (r.ok) {
        run.spent += r.usd; J.stats.cost_usd = Math.round((J.stats.cost_usd + r.usd) * 1e6) / 1e6;
        Object.keys(J.stats.tokens).forEach((k) => (J.stats.tokens[k] += r.tokens[k] || 0));
        if (r.served && !J.stats.served_models.includes(r.served)) J.stats.served_models.push(r.served);
      }
      const ans = r.ok && r.stop !== 'refusal' && r.stop !== 'max_tokens' ? PR().readAnswer(r.json, P.names) : null;
      AI().traceAdd({ action: 'judge', point_id: p.id, model: P.model, served_model: r.served || '', effort: P.effort, input_tokens: r.tokens.input, output_tokens: r.tokens.output, thinking_tokens: r.tokens.thinking,
        cache_read_tokens: r.tokens.cache_read, cache_write_tokens: r.tokens.cache_write, usd: r.usd, ms: r.ms, status: r.status || (r.kind === 'network' ? 0 : ''), stop_reason: r.stop || '', refusal_category: r.refusal || '',
        retries: r.retries || 0, request_id: r.requestId || '', label: ans ? ans.label : '', confidence: ans ? ans.confidence : '', image_sha256: await PV.aiGrid.sha256b64(img.b64), error: r.ok ? '' : r.kind });
      if (!r.ok) { save(); pause(r.msg); return; }
      if (r.stop === 'refusal') { J.second[p.id] = { declined: true, model: P.model, effort: P.effort, utc: new Date().toISOString() }; return; }
      if (r.stop === 'max_tokens' && tries === 1) {
        const w2 = worst(MAX_TOKENS * 2) - w;
        if (run.spent + run.worst + w2 > run.cap) { run.deferred.add(p.id); save(); return; }
        run.worst += w2; extra += w2; maxTok = MAX_TOKENS * 2;
        continue;
      }
      if (!ans && tries === 1) { if (run.spent + run.worst > run.cap) { run.deferred.add(p.id); save(); return; } continue; }
      if (!ans) { J.second[p.id] = { invalid: true, model: P.model, effort: P.effort, utc: new Date().toISOString() }; return; }
      run.outSum += r.tokens.output; run.outN++;
      J.second[p.id] = { label: ans.label, confidence: ans.confidence, reason: ans.reason, model: P.model, effort: P.effort, utc: new Date().toISOString() };
      return;
    }
    }
  }

  /* ---------------- decisions and the files ---------------- */
  function decide(id, label) {
    if (!J.adj.trim()) { PV.toast('Type your id first: a pseudonym, never a name.', 3500); const a = $('rsAdj'); if (a) a.focus(); return; }
    const d = J.decisions[id];
    if (d && d.label === label) delete J.decisions[id];                 // a second click on the chosen class takes the decision back
    else J.decisions[id] = { label, note: d ? d.note : '', utc: new Date().toISOString() };
    save(); paintCard(id); paintProgress(); changed();
  }
  const adjId = () => 'decided-' + J.adj.trim();
  function stem() {
    const L = interpreters()[0]; if (!L) return 'labels';
    const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return L.name.replace(/\.csv$/i, '').replace(/_labels$/i, '').replace(new RegExp('_' + reEsc(L.fileInterp || L.interp) + '$'), '') || 'labels';   // the id in the file name, also for a run shown with a running number
  }
  /* the decided labels, in the labels format: the shared label where the interpreters agree, the decision elsewhere */
  function decidedCsv() {
    const all = points(), final = {};
    for (const p of all) {
      const labs = p.rows.filter((r) => r.label), set = distinct(p);
      if (set.size > 1) { const d = J.decisions[p.id]; final[p.id] = d ? { label: d.label, conf: '', ts: d.utc, note: d.note || '' } : { label: '', conf: '', ts: '', note: '' }; }
      else if (set.size === 1) {
        const isU = norm(labs[0].label) === norm(UNCLEAR);
        const conf = isU ? '' : labs.map((r) => r.confidence).filter((c) => c in RANK).sort((a, b) => RANK[a] - RANK[b])[0] || '';
        final[p.id] = { label: labs[0].label, conf, ts: labs.map((r) => r.ts).sort().pop() || '', note: '' };
      } else final[p.id] = { label: '', conf: '', ts: '', note: '' };
    }
    const cell = (v) => { const s = String(v == null ? '' : v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const head = ['point_id', 'label', 'confidence', 'timestamp_utc', 'interpreter_id', 'order', 'note', 'x', 'y', 'crs', 'replaces', 'used'];
    const rows = all.map((p) => {
      const f = final[p.id], r0 = p.rows[0], rep = (p.rows.find((r) => r.replaces) || {}).replaces || '';
      const used = !rep || (final[rep] && norm(final[rep].label) === norm(UNCLEAR)) || !final[rep] ? 1 : 0;      // a spare point stays in use only while the point it replaced is Unclear
      return [p.id, f.label, f.conf, f.ts, adjId(), '', f.note, r0.x, r0.y, r0.crs || (CS().pointsCrs ? PV.crs.label(CS().pointsCrs) : ''), rep, used];
    });
    return [head].concat(rows).map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }
  function aiBlock() {
    if (!J.stats.requests) return null;
    const P = J.P, m = AI().model(J.stats.model || AI().settings.model);
    return { model: m.id, model_name: m.name, effort: J.stats.effort, served_models: J.stats.served_models.slice(), requests: J.stats.requests, retries: J.stats.retries, tokens: Object.assign({}, J.stats.tokens), cost_usd: J.stats.cost_usd,
      started_utc: J.stats.started_utc, finished_utc: J.stats.finished_utc, blind: true, deterministic: false, max_tokens: MAX_TOKENS,
      sent: 'one image grid per point (views x zoom levels) and the band values at the point; never the labels of the interpreters, point ids, coordinates or map classes',
      prompt_text: P ? P.system : '', protocol_text: P ? P.protocol : '' };
  }
  async function decisionsJson() {
    const d = split().dis, ai = aiBlock();
    if (ai && J.P) {
      const sha = (t) => PV.sha256(new TextEncoder().encode(t));
      Object.assign(ai, { prompt_sha256: await sha(J.P.system), protocol_sha256: await sha(J.P.protocol), schema_sha256: await sha(JSON.stringify(J.P.schema.schema)) });
    }
    const pr = project();
    return JSON.stringify({
      kind: 'point-verification-decisions', app: PV.APP, version: PV.VERSION, exported: new Date().toISOString(),
      adjudicator: J.adj.trim(), interpreter_id: adjId(), blind: false,
      note: 'Every decision was made by a person who saw the labels of all interpreters and, where it was asked, the AI second look. The AI second look itself was blind.',
      label_files: interpreters().map((L) => ({ interpreter_id: L.interp, name: L.name, sha256: L.sha256 })),
      raster: J.R ? { name: J.R.name, fingerprint: J.R.fingerprint } : null, project_settings_from: pr ? J.projFrom : null,
      points_disagreeing: d.length, points_decided: d.filter((p) => J.decisions[p.id]).length,
      points: d.map((p) => ({ point_id: p.id, labels: p.rows.map((r) => ({ interpreter_id: r.interp, label: r.label, confidence: r.confidence, note: r.note || '' })),
        ai_second_look: J.second[p.id] || null, decision: J.decisions[p.id] ? Object.assign({ adjudicator: J.adj.trim() }, J.decisions[p.id]) : null })),
      ai
    }, null, 2);
  }
  /* kind: 'labels', 'decisions' or 'all'. The decisions file holds the moment of the export, so the same decisions are the same file. */
  async function download(kind, btn) {
    if (!J.adj.trim()) { PV.toast('Type your id first: a pseudonym, never a name.', 3500); const a = $('rsAdj'); if (a) a.focus(); return; }
    const f = await files(), same = JSON.stringify([J.adj, J.decisions, J.second]);
    const L = { name: f.labelsName, text: f.labels, mime: 'text/csv;charset=utf-8' }, D = { name: f.decisionsName, text: f.decisions, mime: 'application/json', same };
    return PV.save(btn || null, kind === 'labels' ? [L] : kind === 'decisions' ? [D] : [L, D]);
  }
  async function files() {
    const base = stem() + '_' + adjId();
    return { labelsName: base + '_labels.csv', labels: decidedCsv(), decisionsName: base + '_decisions.json', decisions: await decisionsJson() };
  }
  async function useInComparison() {
    if (!J.adj.trim()) { PV.toast('Type your id first: a pseudonym, never a name.', 3500); const a = $('rsAdj'); if (a) a.focus(); return; }
    const f = await files();
    await C().addLabelFiles([new File([f.labels], f.labelsName, { type: 'text/csv' })], { made: true });   // made here: the page keeps their text with the saved session
    close();
    PV.toast('The decided labels are added as ' + adjId() + '.', 4000);
  }
  /* for the report: what was decided, by whom, and how often the decision matched the AI second look */
  function reportData() {
    sync();
    const d = split().dis, dec = d.filter((p) => J.decisions[p.id]);
    if (!dec.length) return null;
    const ai = aiBlock(), looked = dec.filter((p) => J.second[p.id] && J.second[p.id].label);
    return { adjudicator: J.adj.trim(), id: adjId(), n: d.length, decided: dec.length, interpreters: interpreters().map((L) => L.interp),
      used: CS().labels.some((L) => L.interp === adjId()),
      aiLooked: looked.length, aiAgreed: looked.filter((p) => norm(J.second[p.id].label) === norm(J.decisions[p.id].label)).length,
      ai: ai ? { model_name: ai.model_name, effort: ai.effort, requests: ai.requests, cost_usd: ai.cost_usd } : null,
      points: d.map((p) => ({ id: p.id, labels: p.rows.map((r) => ({ interp: r.interp, label: r.label })), ai: J.second[p.id] && J.second[p.id].label ? J.second[p.id].label : '', decision: J.decisions[p.id] ? J.decisions[p.id].label : '', note: J.decisions[p.id] ? J.decisions[p.id].note || '' : '' })) };
  }

  /* ---------------- the line in step 2, and the screen ---------------- */
  function line() {
    if (interpreters().length < 2) return '';
    sync();
    const d = split().dis;
    if (!d.length) return '';
    const k = d.filter((p) => J.decisions[p.id]).length;
    /* counted as in the report: two different classes are a disagreement, a class against Unclear is a point without two class labels */
    const n = d.filter((p) => Array.from(distinct(p)).filter((l) => l !== norm(UNCLEAR)).length > 1).length, un = d.length - n;
    return '<div class="note adjline">Interpreters disagree on ' + plural(n, 'point') + (un ? '; ' + un + ' more ' + (un === 1 ? 'has' : 'have') + ' no two class labels' : '') + '.' + (k ? ' ' + k + ' decided.' : '') + ' <button class="lnk" type="button" data-resolve>' + (k ? 'Continue resolving' : 'Resolve them') + '</button></div>';
  }
  function ensureSection() {
    if ($('s-resolve')) return;
    const s = document.createElement('section');
    s.className = 'screen'; s.id = 's-resolve';
    s.innerHTML = '<div class="content resolve" id="rsBody"></div>';
    document.querySelector('main').appendChild(s);
  }
  function open() {
    sync(); ensureSection();
    $('s-setup').classList.remove('on'); $('s-resolve').classList.add('on');
    J.open = true; render(); window.scrollTo(0, 0); changed();
    if (ready()) buildImages();
  }
  /* compare.html starts clean with another work folder: the image and the project of the points go (the decisions are saved with their labels files) */
  function clean() {
    if (J.open) close();
    Object.assign(J, { key: '', adj: '', decisions: {}, second: {}, stats: blank(), project: null, projFrom: '', projName: '', made: '', madeOther: false, noViews: null, R: null, okR: null, okPr: null, fileErr: '', loading: false, imgs: {}, pics: {}, P: null, run: null });
    changed();
  }
  function close() {
    if (!$('s-resolve')) return;
    $('s-resolve').classList.remove('on'); $('s-setup').classList.add('on');
    J.open = false;
    CS().model = null; CS().html = '';                    // the report is built again with the decisions
    C().goStep(1); changed();
  }
  function guide() {
    return PV.guide.box({ page: GPAGE, step: 'resolve', name: 'Resolve disagreements', status: 'check',
      purpose: 'Decide the label of each point where the interpreters disagree. The decided labels can be the reference of the report.',
      accepts: ['optional: the raster the interpreters used (.tif), to see each point as they did', 'optional: the project file (*_project.json), when no project record was added in step 2'],
      todo: ['Type your id: a pseudonym, never a name.', 'For each point, read the labels and choose the class you decide on. A second click takes the choice back.', 'Optional: press "AI second look (blind)" and Claude labels the same points again without seeing any label.', 'Press "Use the decided labels in this comparison", or download them.'],
      tryWith: { file: 'sentinel2_l2a_lesvos_demo.tif', note: 'the image of the synthetic demo records' },
      gives: ['*_decided-<id>_labels.csv: one label per point, in the labels format', '*_decided-<id>_decisions.json: every label, the AI second look and your decision'],
      limits: ['You see every label, so the decision is not blind. The report says so.', 'The AI second look never sees the labels, the point ids or the map class.', 'Decisions stay in this browser until you download them.'] });
  }
  function render() {
    if (!J.open || !$('rsBody')) return;
    const d = split().dis, pr = project();
    let h = '<div class="rshead"><h2>Resolve disagreements</h2><button class="btn" id="rsBack">Back to the comparison</button></div>' +
      '<p class="sub muted">' + (d.length ? plural(d.length, 'point') + ' where the interpreters gave different labels. You decide each one.' : 'The interpreters agree on every point they share. Nothing to resolve.') + '</p>' + guide();
    h += '<div class="rsset"><label class="row"><b>Your id</b><input class="inp" id="rsAdj" autocomplete="off" spellcheck="false" placeholder="a pseudonym, never a name" value="' + esc(J.adj) + '"></label>' +
      (fromCatalogue() && !J.R
        ? '<div class="drop" id="rsDrop"><button class="btn" id="rsLoadImg"' + (J.loading ? ' disabled' : '') + '>Load the project image</button><input type="file" id="rsFiles" accept=".json,.tif,.tiff" multiple hidden>' +
          '<span class="muted">read again from the free catalogue, to see each point as the interpreters did (optional)</span>' +
          (PV.tiffwrite ? '<label class="lnk" for="rsFiles" id="rsCopy">or open a GeoTIFF copy</label>' : '') + '</div>'
        : '<div class="drop" id="rsDrop"><label class="btn" for="rsFiles">' + (J.R ? 'Change the raster' : 'Open the raster') + '</label><input type="file" id="rsFiles" accept=".json,.tif,.tiff" multiple hidden>' +
          (J.R ? '<span class="fn">' + esc(J.R.name) + '</span>' : '<span class="muted">to see each point as the interpreters did (optional)</span>') + '</div>') +
      (J.R && !pr && !J.loading && !J.fileErr ? '<div class="note warn" id="rsNoProj">' + esc(noProject()) + '</div>' : '') +
      (pr && J.R && !J.fileErr ? '<div class="' + (J.made ? 'note' + (J.madeOther ? ' warn' : '') : 'muted') + ' rsfrom">' + (J.made ? esc(J.made) : 'Views, zoom levels and stretch from ' + esc(J.projFrom) + '.') + esc(J.st && J.st.R === J.R && J.st.pr === pr ? J.st.note : '') + (showsEsri() ? ' Esri World Imagery, as in the project, sends the place of each point to Esri.' : '') + '</div>' : '') +
      (J.R && !J.loading && PV.overviews && PV.overviews.can(J.R) ? '<div class="muted" id="rsOvr">' + (PV.levels && PV.levels.helps(J.R, 'image') ? '' : 'This raster has no overviews, so the wide views read more data. ') + PV.overviews.linkHtml('resolve', true) + '</div>' : '') +
      (J.loading ? '<div class="note" id="rsLoadMsg">' + esc(J.loadMsg || 'Reading the raster…') + '</div>' : '') + (J.fileErr ? '<div class="err" role="alert">' + esc(J.fileErr) + '</div>' : '') + '</div>';
    if (d.length) h += '<div class="row rsai2"><button class="btn" type="button" id="rsAi" data-ai-open>AI second look (blind)</button><span class="muted">Optional. Claude labels these points again without seeing anyone\'s labels, with your own API key. The panel shows the cost before it starts, and you still make every decision.</span></div>';
    h += '<div id="rsProg"></div><div id="rsCards">' + d.map((p) => '<div class="rscard" id="rc-' + esc(p.id) + '"></div>').join('') + '</div>';
    if (d.length) h += '<div class="foot"><button class="btn pri" id="rsUse">Use the decided labels in this comparison</button><button class="btn" id="rsDlA">Download all (2 files)</button><button class="btn sm" id="rsDlL">Download decided labels</button><button class="btn sm" id="rsDlD">Download decisions</button></div><div id="rsLeft"></div>';
    $('rsBody').innerHTML = h;
    d.forEach((p) => paintCard(p.id));
    paintProgress();
    const on = (id, ev, fn) => { const el = $(id); if (el) el[ev] = fn; };
    on('rsBack', 'onclick', close);
    on('rsAdj', 'oninput', (e) => { J.adj = e.target.value.replace(/\s+/g, '-').slice(0, 40); save(); });
    on('rsAdj', 'onchange', (e) => { e.target.value = J.adj; });
    on('rsUse', 'onclick', useInComparison);
    on('rsDlA', 'onclick', (e) => download('all', e.currentTarget));
    on('rsDlL', 'onclick', (e) => download('labels', e.currentTarget));
    on('rsDlD', 'onclick', (e) => download('decisions', e.currentTarget));
    on('rsLoadImg', 'onclick', loadProjectImage);
    const z = $('rsDrop'), inp = $('rsFiles');
    if (inp) inp.onchange = () => { if (inp.files.length) openFiles(Array.from(inp.files)); inp.value = ''; };
    if (z) { z.ondragover = (e) => { e.preventDefault(); z.classList.add('over'); }; z.ondragleave = () => z.classList.remove('over'); z.ondrop = (e) => { e.preventDefault(); z.classList.remove('over'); if (e.dataTransfer.files.length) openFiles(Array.from(e.dataTransfer.files)); }; }
  }
  function paintProgress() {
    const el = $('rsProg'); if (!el) return;
    const d = split().dis, k = d.filter((p) => J.decisions[p.id]).length;
    el.innerHTML = d.length ? '<div class="aiprog"><b class="num">' + k + ' of ' + d.length + ' decided</b><div class="pbar aibar"><i style="width:' + Math.round((100 * k) / d.length) + '%"></i></div></div>' : '';
    const left = $('rsLeft');
    if (left) left.innerHTML = k < d.length && k > 0 ? '<p class="muted">' + plural(d.length - k, 'point is', 'points are') + ' not decided yet. They have no label in the decided labels.</p>' : '';
  }
  function paintCard(id) {
    const el = $('rc-' + id); if (!el) return;
    const p = split().dis.find((x) => x.id === id); if (!p) return;
    const img = J.pics[id], sec = J.second[id], dec = J.decisions[id], cls = classList();
    const running = !sec && J.run && J.run.inflight && J.run.inflight.has(id);
    let pic = '';
    if (ready()) pic = '<div class="rsimg">' + (img && img.b64 ? '<img alt="Views and zoom levels at point ' + esc(id) + '" src="data:image/png;base64,' + img.b64 + '">' + (img.nodata ? '<div class="note warn">NoData at this point.</div>' : '')
      : img && img.out ? '<div class="note warn">Outside the raster.</div>' : '<div class="muted">Drawing the point…</div>') + '</div>';
    const rows = p.rows.map((r) => '<tr><td class="k">' + esc(r.interp) + '</td><td>' + (r.label ? '<b>' + esc(r.label) + '</b>' : '<span class="muted">no label</span>') + (r.confidence ? ' <span class="muted">' + esc(r.confidence) + '</span>' : '') + (r.note ? '<div class="muted">' + esc(r.note) + '</div>' : '') + '</td></tr>').join('');
    let aiRow = '';
    if (sec || running) {
      const m = sec ? AI().model(sec.model).name.replace(/^Claude /, '') + ', ' + sec.effort : '';
      aiRow = '<tr class="rsai"><td class="k">AI second look</td><td>' + (running ? '<span class="muted">asking…</span>' : sec.declined ? '<span class="muted">declined this point</span>' : sec.invalid ? '<span class="muted">no fitting answer</span>'
        : '<b>' + esc(sec.label) + '</b> <span class="muted">' + esc(sec.confidence) + '</span><div class="muted">' + esc(sec.reason) + '</div>') + (m ? '<div class="muted rsm">' + esc(m) + ' effort, blind</div>' : '') + '</td></tr>';
    }
    const given = new Set(p.rows.map((r) => norm(r.label)));
    const btns = cls.map((c) => '<button class="cb' + (dec && dec.label === c ? ' sel' : '') + '" type="button" data-dec="' + esc(c) + '">' + esc(c) +
      (sec && sec.label === c ? ' <span class="aimark" title="The AI second look chose this class">AI</span>' : '') + (given.has(norm(c)) ? '' : '') + '</button>').join('');
    el.className = 'rscard' + (ready() ? '' : ' noimg') + (dec ? ' decided' : '');
    el.innerHTML = pic + '<div class="rsinfo"><h3>' + esc(id) + (dec ? ' <span class="rsdone">decided: ' + esc(dec.label) + '</span>' : '') + '</h3>' +
      '<table class="kv rslab"><tbody>' + rows + aiRow + '</tbody></table>' +
      '<div class="muted rsq">Your decision</div><div class="clsgrid rsdec">' + btns + '</div>' +
      '<input class="inp w rsnote" data-note="' + esc(id) + '" placeholder="Note (optional)" maxlength="300" value="' + esc(dec ? dec.note || '' : '') + '"' + (dec ? '' : ' hidden') + '></div>';
    el.querySelectorAll('[data-dec]').forEach((b) => (b.onclick = () => decide(id, b.dataset.dec)));
    const n = el.querySelector('[data-note]');
    if (n) n.oninput = () => { if (J.decisions[id]) { J.decisions[id].note = n.value; save(); } };
  }

  /* ---------------- the card of the AI panel (js/ai_ui.js) ---------------- */
  function card() {
    sync();
    const run = J.run, d = split().dis;
    if (interpreters().length < 2) return '<div class="aicard"><h3>Second look at disagreements</h3><p class="muted">Open the labels of two or more interpreters in step 2. Where they disagree, Claude can label those points again, blind, before you decide.</p></div>';
    if (!d.length) return '<div class="aicard"><h3>Second look at disagreements</h3><p class="muted">The interpreters agree on every point they share. Nothing to resolve.</p></div>';
    if (run && (run.phase === 'running' || run.phase === 'paused' || run.phase === 'capped')) {
      const done = d.filter((p) => J.second[p.id]).length;
      let h = '<div class="aicard"><h3>' + (run.phase === 'running' ? 'Second look with ' + esc(AI().model(params().model).name) : run.phase === 'capped' ? 'Stopped at your cap' : 'Paused') + '</h3>' +
        '<div class="aiprog"><b class="num">' + done + ' of ' + d.length + '</b><div class="pbar aibar"><i style="width:' + Math.round((100 * done) / d.length) + '%"></i></div></div>' +
        '<p class="muted">Spent ' + AI().money(run.spent) + ' of your ' + AI().money(run.cap) + ' cap.</p>';
      if (run.wait && run.phase === 'running') h += '<div class="note">' + esc(run.wait) + '</div>';
      if (run.phase === 'running') h += '<button class="btn" id="ajPause">Pause</button>';
      else h += '<div class="note warn" role="alert">' + esc(run.msg) + '</div><div class="airow">' + (run.phase === 'capped' ? '<button class="btn pri" id="ajRaise">Raise the cap</button>' : '') + '<button class="btn' + (run.phase === 'capped' ? '' : ' pri') + '" id="ajResume">Resume</button></div>';
      return h + '</div>';
    }
    let h = '<div class="aicard"><h3>Second look at ' + plural(d.length, 'disagreement') + '</h3><p class="muted">Claude labels these points again without seeing anyone\'s labels. You still make every decision.</p>';
    if (!ready()) return h + '<div class="note">' + (fromCatalogue() ? 'Load the project image' : 'Open the raster') + ' in Resolve disagreements first, so Claude sees the points as the interpreters did.</div>' + (J.open ? '' : '<button class="btn pri" id="ajOpen">Open Resolve disagreements</button>') + '</div>';
    const left = todo().length, same = sameModel();
    if (same.length) h += '<div class="note warn">Same model as ' + esc(same.join(', ')) + '. A model tends to side with its own labels; choose another model under Change.</div>';
    if (left) {
      const P = params(), e = estimate(left);
      h += '<p class="aiest">' + esc(AI().model(P.model).name) + ', ' + P.effort + ' effort. About <b>' + AI().money(e.usd) + '</b> for ' + plural(left, 'point') + ' (up to ' + AI().money(e.upTo) + '). Cap: ' + AI().money(AI().settings.cap) + '.</p>' +
        (e.usd > AI().settings.cap ? '<div class="note warn">This is more than your cap. The run stops before it passes the cap.</div>' : '') +
        '<button class="btn pri" id="ajStart">Start</button>';
      if (P.prefix == null) countPrefix();
    } else h += '<p>Every point has a second look' + (J.stats.cost_usd ? ' (' + AI().money(J.stats.cost_usd) + ')' : '') + '.</p>';
    h += (J.open ? '' : '<p class="muted aimini"><button class="lnk" id="ajOpen">Open Resolve disagreements</button> to decide each point.</p>');
    return h + '</div>';
  }
  function wire() {
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    on('ajOpen', open); on('ajStart', start); on('ajPause', () => pause()); on('ajResume', resume);
    on('ajRaise', () => { if (PV.aiUi) PV.aiUi.editSettings(); });
  }
  const sig = () => { sync(); const d = split().dis; return [interpreters().length, d.length, ready(), J.open, Object.keys(J.second).length, J.run ? J.run.phase : ''].join(','); };

  document.addEventListener('click', (e) => { const t = e.target.closest && e.target.closest('[data-resolve]'); if (t) { e.preventDefault(); open(); } });

  PV.aiJudge = {
    active: () => true, busy: () => !!(J.loading || J.verifying), line, open, close, clean, card, wire, sig, effort, reportData, files, onChange: (fn) => listeners.push(fn),
    state: () => ({ phase: J.run ? J.run.phase : 'idle', done: split().dis.filter((p) => J.second[p.id]).length, total: split().dis.length, cost: J.stats.cost_usd }),
    traceName: () => stem() + '_ai-second-look_trace.jsonl',
    /* for the assistant (js/assist.js): no labels, no coordinates */
    summary: () => { sync(); const d = split().dis; return { interpreters: interpreters().length, disagreements: d.length, decided: d.filter((p) => J.decisions[p.id]).length, second_looks: Object.keys(J.second).length, raster_open: !!J.R, screen_open: J.open }; },
    _test: { J, split, decidedCsv, decisionsJson, sameModel, params, image }
  };
})();
