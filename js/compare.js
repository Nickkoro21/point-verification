/* Point Verification: compare page. State, steps and checks for comparing a classified map with reference labels. AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = window.PV, $ = PV.$, esc = PV.esc, MC = PV.mapclass, RP = PV.report;

  const UNCLEAR = RP.UNCLEAR, KEEP = RP.KEEP, EXCLUDE = RP.EXCLUDE;   // '@keep' and '@exclude' are the two mapping choices that are not a reference class
  const SYNTHETIC_PREFIX = /^synthetic[_-]/i;      // a labels or record file with this prefix marks the whole report as synthetic
  const WC_PRESET = 'ESA WorldCover preset';
  const STEPS = ['Classified map', 'Reference labels', 'Map class at the points', 'Class mapping', 'Sampling design', 'Report'];
  const STEP_OF = { Map: 0, Labels: 1, 'Sampling record': 1, 'Points on the map': 2, 'Class mapping': 3, 'Sampling design': 4 };   // the step that settles a line of the checks, by its group
  const DESIGN_NAME = { srs: 'Simple random, or unknown', strat: 'Stratified random by map class' };
  const GPAGE = 'compare';                         // page id for the step guidance (js/guide.js)
  const SAMPLING_KIND = 'point-verification-sampling';
  const DESIGN_OF = { 'simple-random': 'srs', 'stratified-random': 'strat', systematic: 'srs' };   // design of a sampling record -> estimators of this page
  const DESIGN_TEXT = { 'simple-random': 'simple random', 'stratified-random': 'stratified random', systematic: 'systematic' };
  const ID_LIST_MAX = 12;                          // point ids printed for a mismatch between sample and labels
  const FIG_PX = 1200;                             // longest side of the picture of the map in the report figure
  /* class colours when the file carries none: distinct hues that survive fading and printing */
  const FALLBACK_COLOURS = ['#4477aa', '#ee6677', '#228833', '#ccbb44', '#66ccee', '#aa3377', '#bbbbbb', '#332288', '#44aa99', '#999933', '#882255', '#dd7733', '#117733', '#8c564b', '#cc6677', '#ddcc77'];

  /* everything that belongs to one comparison; another work folder begins again from here */
  const fresh = () => ({
    step: 0, visited: new Set([0]),
    map: null, mapErr: '', mapCrs: null, mapBusy: false,
    labels: [], records: [], labelsErr: '', labelsNote: '', labelsSel: null, pointsCrs: null, pointsCrsUser: null, swap: false, swapUser: null,
    pts: [], refClasses: [], recordClasses: null, issues: {},
    sample: { state: 'idle' },
    codeNames: {}, nameSrc: {}, namesFrom: '', mapping: {}, mapHow: {}, mappingConfirmed: false, reviewed: {}, overlapShare: 0, presetOn: false, recNames: 'auto',
    design: '', designFrom: '', areaSource: 'computed', areas: null, areasState: 'idle', areasMsg: '', typed: {},
    sampling: null, samplingPts: null, mapSeq: 0, fig: null, warnAck: '',
    model: null, html: ''
  });
  const S = fresh();
  PV.cmpState = S;
  /* the work of this page as the browser keeps it (js/session.js): the id of the session, the handles of its files, the
     text of labels made here (Resolve disagreements), and a session that is being continued (resume) */
  const SS = PV.session, PAGE = 'compare';
  const freshSes = () => ({ id: SS.newId(), wf: null, handles: { map: null, files: {} }, made: {}, hDirty: false, hKeys: '', resume: null, t: 0 });
  const SES = freshSes();                                   // wf: the work folder of this comparison
  let token = 0, drawn = 0;                                 // drawn: how many times a step was drawn

  /* ---------------------------------------------- derived ---------------------------------------------- */
  const numLike = (a) => a.every((c) => /^-?\d+(\.\d+)?$/.test(c));
  function sortCodes(list) { return numLike(list) ? list.slice().sort((a, b) => a - b) : list.slice().sort(); }
  function codesAtPoints() {
    const n = {};
    if (S.sample.state === 'done') for (const p of S.sample.pts) if (p.status === 'ok') n[p.code] = (n[p.code] || 0) + 1;
    return n;
  }
  function allCodes() {
    const set = new Set(Object.keys(codesAtPoints()));
    if (S.areas) Object.keys(S.areas.byCode).forEach((c) => set.add(c));
    return sortCodes(Array.from(set));
  }
  /* the points each interpreter can use, per map class, as the report counts them: a class label (not Unclear) on a point
     whose map class is mapped and not excluded */
  function usable() {
    if (S.sample.state !== 'done') return [];
    const P = new Map(S.sample.pts.map((p) => [p.id, p]));
    return S.labels.map((L) => {
      const n = {};
      for (const r of L.rows.values()) { const p = P.get(r.id); if (p && p.status === 'ok' && r.label && !isUnclear(r.label) && S.mapping[p.code] && S.mapping[p.code] !== EXCLUDE) n[p.code] = (n[p.code] || 0) + 1; }
      return { interp: L.interp, n };
    });
  }
  const className = (code) => S.codeNames[code] || code;
  const showCode = (code) => (S.codeNames[code] ? code + ' ' + S.codeNames[code] : code);

  /* letters and digits of any script; accents, case, spaces and punctuation do not count */
  const fold = (s) => String(s).normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/\u03c2/g, '\u03c3');
  const norm = (s) => fold(s).replace(/[^\p{L}\p{N}]+/gu, '');
  const STOP = new Set(['and', 'or', 'of', 'the', 'with', 'in']);
  const tokens = (s) => fold(s).split(/[^\p{L}\p{N}]+/u).filter((t) => t && !STOP.has(t));
  /* a coordinate system in words: the EPSG code when it has one, otherwise its name only */
  const crsShort = (c) => (c.code ? 'EPSG:' + c.code : c.name && c.name !== 'Custom system' ? c.name : 'a custom system');
  const crsLong = (c) => (c.code ? 'EPSG:' + c.code + ' ' + c.name : c.name || 'Custom system');
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
  /* a share of the map in percent, never a false zero next to a class that has points (#27) */
  const shareText = (f) => (f > 0 && f < 0.00005 ? '< 0.01 %' : (100 * f).toFixed(2) + ' %');
  /* file names of one column: the start they all share (up to its last "_", "." or space, at least 12 characters) is left
     out, so only the part that differs shows ("…_interp-01-l89_labels.csv"). name -> what to show */
  function shortNames(names) {
    const out = new Map(names.map((n) => [n, n]));
    const u = Array.from(new Set(names));
    if (u.length < 2) return out;
    let k = 0; while (u.every((n) => n.length > k && n[k] === u[0][k])) k++;
    let cut = -1; for (let i = k - 1; i >= 0; i--) if (/[_. ]/.test(u[0][i])) { cut = i; break; }
    if (cut < 12) return out;
    u.forEach((n) => out.set(n, '…' + n.slice(cut)));
    return out;
  }
  const subset = (a, b) => a.length > 0 && a.every((t) => b.includes(t));
  /* a reference class for a map class: the same name first, then one name inside the other */
  function suggestFor(code) {
    /* a name that the preset gave to a code is an assumption about the map, so it never counts as "same name"; a name from the
       sampling record does, and is marked as such */
    const assumed = S.nameSrc[code] === 'preset', fromRec = S.nameSrc[code] === 'record';
    const names = [className(code), code];
    for (const nm of names) { const key = norm(nm); const hit = key === '' ? null : S.refClasses.find((r) => norm(r) === key); if (hit) return { target: hit, how: assumed && nm !== code ? 'preset' : fromRec && nm !== code ? 'record' : 'name' }; }
    const mt = tokens(className(code));
    const cand = S.refClasses.filter((r) => { const rt = tokens(r); return subset(rt, mt) || subset(mt, rt); });
    return cand.length === 1 ? { target: cand[0], how: 'suggested' } : null;
  }
  function refreshMapping() {
    applyRecordNames(false);
    const codes = allCodes();
    /* the preset fills the names by itself only when the file says it is WorldCover; otherwise the user asks for it with the button */
    if (S.map && codes.length >= 2 && codes.every((c) => MC.WORLDCOVER[c]) && (S.presetOn || (!S.namesFrom && declaresWorldCover()))) applyPreset(false);
    for (const c of codes) {
      /* a row the user set stays as set, also when they emptied it */
      if (S.mapHow[c] === 'user') { if (S.mapping[c] && S.mapping[c] !== KEEP && S.mapping[c] !== EXCLUDE && !S.refClasses.includes(S.mapping[c])) { S.mapping[c] = ''; S.mapHow[c] = ''; } continue; }
      const sg = suggestFor(c);
      S.mapping[c] = sg ? sg.target : ''; S.mapHow[c] = sg ? sg.how : '';
    }
    for (const c of Object.keys(S.mapping)) if (!codes.includes(c)) { delete S.mapping[c]; delete S.mapHow[c]; }
  }
  /* overwrite = the user pressed the button; otherwise only codes without a name are filled */
  function applyPreset(overwrite) {
    for (const c of allCodes()) if (MC.WORLDCOVER[c] && (overwrite || !S.codeNames[c])) { S.codeNames[c] = MC.WORLDCOVER[c][0]; S.nameSrc[c] = 'preset'; }
    S.presetOn = true; S.namesFrom = namesFromText();
  }
  const namesFromText = () => {
    const v = Object.keys(S.nameSrc).map((k) => S.nameSrc[k]), user = v.includes('user') ? ', partly edited by you' : '';
    if (v.includes('record')) return 'from the sampling record' + (S.sampling ? ' ' + S.sampling.name : '') + (v.includes('preset') ? ' and the ' + WC_PRESET : '') + user;
    return v.includes('preset') ? WC_PRESET + user : v.length ? 'edited by you' : '';
  };
  /* names of the map codes written in the sampling record (code and name of each stratum). They are used like typed names but
     marked as coming from the record, and the user still confirms the mapping. recNames: 'auto' applies them unless the record
     was made from another map file; 'off' after the user cleared one of them; 'on' after the button of step 4 asked for them. */
  function recordNames() {
    const R = S.sampling, out = {}; if (!R || !Array.isArray(R.obj.strata)) return out;
    for (const t of R.obj.strata) if (t && t.code != null && typeof t.name === 'string' && t.name.trim()) out[String(t.code)] = t.name.trim();
    return out;
  }
  function applyRecordNames(force) {
    if (!S.map || !S.sampling) return;
    if (force) S.recNames = 'on';
    else if (S.recNames === 'off' || (S.recNames === 'auto' && samplingFit().mapMatch === 'different')) return;
    const rn = recordNames(); let any = false;
    for (const c of allCodes()) if (rn[c] && (force || S.nameSrc[c] !== 'user') && !(S.nameSrc[c] === 'record' && S.codeNames[c] === rn[c])) { S.codeNames[c] = rn[c]; S.nameSrc[c] = 'record'; any = true; }
    if (any) S.namesFrom = namesFromText();
  }
  /* the record is gone: its names go too (names the user typed stay), and the matches are made again */
  function dropRecordNames() {
    let any = false;
    for (const c of Object.keys(S.nameSrc)) if (S.nameSrc[c] === 'record') { delete S.codeNames[c]; delete S.nameSrc[c]; any = true; }
    if (any) S.namesFrom = namesFromText();
    return any;
  }
  /* matches made again after the names changed outside step 4; a changed match asks the user to confirm again */
  function rematch() {
    if (S.sample.state !== 'done') return;
    const before = JSON.stringify(S.mapping);
    refreshMapping();
    if (JSON.stringify(S.mapping) !== before) S.mappingConfirmed = false;
  }
  /* true when the file itself points to ESA WorldCover: its name or its GDAL metadata */
  function declaresWorldCover() {
    const M = S.map; if (!M) return false;
    let text = M.name || '';
    if (M.kind === 'raster') { try { const md = M.R.img.getGDALMetadata(); if (md) text += ' ' + Object.keys(md).map((k) => md[k]).join(' '); } catch (e) { /* no metadata */ } }
    else text += ' ' + (M.layer || '');
    return /world[\s_-]?cover/i.test(text);
  }
  const presetCodes = () => Object.keys(codesAtPoints()).filter((c) => S.nameSrc[c] === 'preset');
  /* reference class names that differ only in case, spaces, underscores or accents */
  function nearSameClasses() {
    const g = {}; for (const r of S.refClasses) (g[norm(r)] = g[norm(r)] || []).push(r);
    return Object.keys(g).filter((k) => k && g[k].length > 1).map((k) => g[k]);
  }

  /* everything that follows from the label files: interpreters, points, classes, the points coordinate system */
  function derive() {
    const I = (S.issues = { dupInterp: [], coordClash: [], idSets: '', crsLabels: [], classClash: '', outsideList: [] });
    numberRuns();
    assignRecords();
    const seen = new Set();
    for (const L of S.labels) { if (seen.has(L.interp)) I.dupInterp.push(L.interp); seen.add(L.interp); }
    const recs = S.labels.map((L) => L.record).filter(Boolean);
    S.recordClasses = recs.length ? recs[0].obj.project.classes.map((c) => c.name) : null;
    if (recs.length > 1) {
      const key = (r) => JSON.stringify(r.obj.project.classes.map((c) => c.name));
      if (recs.some((r) => key(r) !== key(recs[0]))) I.classClash = 'The project records list different classes.';
    }
    const found = [];
    for (const L of S.labels) for (const r of L.rows.values()) if (r.label && !isUnclear(r.label) && !found.includes(r.label)) found.push(r.label);
    S.refClasses = (S.recordClasses || []).concat(found.filter((f) => !(S.recordClasses || []).includes(f)).sort());
    I.offList = S.recordClasses ? found.filter((f) => !S.recordClasses.includes(f)) : [];
    /* points */
    const swapRec = recs.length ? !!recs[0].obj.project.points.swap : false;
    S.swap = S.swapUser == null ? swapRec : S.swapUser;
    const P = new Map();
    for (const L of S.labels) for (const r of L.rows.values()) {
      const q = P.get(r.id);
      if (!q) P.set(r.id, { id: r.id, x: r.x, y: r.y });
      else if (Math.abs(q.x - r.x) > 1e-6 * Math.max(1, Math.abs(q.x)) || Math.abs(q.y - r.y) > 1e-6 * Math.max(1, Math.abs(q.y))) I.coordClash.push(r.id);
    }
    S.pts = Array.from(P.values());
    if (people().length > 1) {
      const a = people()[0], diff = [];
      for (const L of people().slice(1)) {
        /* spare points that replaced an unclear point differ from one interpreter to the next by design: they are not counted here */
        const own = (X) => Array.from(X.rows.values()).filter((r) => !r.replaces).map((r) => r.id), ka = own(a), kl = own(L), sa = new Set(ka), sl = new Set(kl);
        let only = 0; for (const id of kl) if (!sa.has(id)) only++; for (const id of ka) if (!sl.has(id)) only++;
        if (only) diff.push(L.interp + ' and ' + a.interp + ' differ in ' + only + ' point ids');
      }
      I.idSets = diff.join('; ');
    }
    /* coordinate system of the points */
    I.crsLabels = Array.from(new Set([].concat.apply([], S.labels.map((L) => L.crsLabels))));
    let c = null;
    const rc = recs.length && recs[0].obj.project.points.crs;
    if (rc && rc.def) c = { code: rc.code || null, def: rc.def, name: rc.name || 'Custom system', units: rc.units || 'm', source: 'from the project record' };
    else if (I.crsLabels.length === 1) {
      const m = /^EPSG:(\d+)$/i.exec(I.crsLabels[0]);
      if (m) c = PV.crs.fromEpsg(m[1], 'from the labels CSV (crs column)') || { code: m[1], def: null, name: 'EPSG:' + m[1], source: 'from the labels CSV (crs column)', missingDef: true };
    }
    I.crsClash = '';
    if (rc && rc.def && rc.code) {
      const other = I.crsLabels.filter((t) => { const m = /^EPSG:(\d+)$/i.exec(String(t).trim()); return m && String(m[1]) !== String(rc.code); });
      if (other.length) I.crsClash = 'The project record says EPSG:' + rc.code + ', the crs column of the labels says ' + other.join(', ') + '.';
    }
    S.pointsCrs = S.pointsCrsUser || c;
    invalidateSample();
  }
  /* A change of the label files draws the points again (derive). What was read for them and what the user confirmed does not
     depend on the files but on the map, the two coordinate systems, the points and the classes: where these are the same, as
     with labels decided in Resolve, both stay. With other points the map is read again by itself, and the confirmation of
     the class mapping stays only when every row is as it was confirmed. Any other change (another map, another coordinate
     system) goes through invalidateSample and drops it for good. */
  const sampleKey = () => JSON.stringify([S.mapSeq, (S.map && S.map.classField) || '', S.mapCrs && S.mapCrs.def, S.pointsCrs && S.pointsCrs.def, S.swap, S.pts.map((p) => [p.id, p.x, p.y])]);
  let confirmed = null;                                     // the mapping that was confirmed, while the map is read again
  function rederive() {
    const st = S.sample.state, was = st === 'done' ? { sample: S.sample, key: sampleKey() } : null;
    const c = !was ? confirmed : S.mappingConfirmed ? { refs: S.refClasses.join('\n'), mapping: Object.assign({}, S.mapping), names: Object.assign({}, S.codeNames) } : null;
    derive();
    if ((!was && st !== 'running') || !S.labels.length) return;      // running: more files came while the map was still being read for the ones before
    confirmed = c;
    if (was && sampleKey() === was.key) { S.sample = was.sample; refreshMapping(); keepConfirmed(); } else runSample();
  }
  function keepConfirmed() {
    const c = confirmed, at = codesAtPoints(); confirmed = null;
    if (c && S.refClasses.join('\n') === c.refs && allCodes().every((k) => (S.mapping[k] || '') === (c.mapping[k] || '') && (!at[k] || (S.mapping[k] && S.reviewed[k])) && (S.codeNames[k] || '') === (c.names[k] || ''))) S.mappingConfirmed = true;
  }
  const isUnclear = (label) => String(label).trim().toLowerCase() === UNCLEAR.toLowerCase() && !(S.recordClasses || []).includes(label);
  function invalidateSample() { token++; confirmed = null; S.sample = { state: 'idle' }; S.mappingConfirmed = false; S.model = null; S.html = ''; }
  function invalidateAreas() { S.areas = null; S.areasState = 'idle'; S.areasMsg = ''; S.model = null; S.html = ''; }

  /* ---------------------------------------------- loading ---------------------------------------------- */
  async function openMap(file, opts) {
    opts = opts || {};
    let RS = SES.resume;
    const want = RS && RS.data.map && RS.data.map.kind === 'file' && !RS.got.map ? RS.data.map : null;   // a saved session waits for its map (see "the work kept in this browser")
    if (RS && !want) { resumeStop(); RS = null; }             // another map opened by hand while a session was coming back: this is new work
    const sameHandle = S.map && S.map.file === file ? SES.handles.map : null;   // the same file read again (another layer)
    S.mapErr = ''; S.mapBusy = true; if (RS) RS.msg = ''; if (PV.lcpanel) PV.lcpanel.clearCompare(); rerender();
    let M = null, err = '';
    try {
      const isTif = /\.tiff?$/i.test(file.name);
      M = await PV.readAgain(file, opts.handle, async (f) => { const m = isTif ? await MC.openRaster(f) : await MC.openVector(f, want && want.layer && !opts.layer ? { layer: want.layer } : opts); m.file = f; return m; });
    } catch (e) { err = e.message || String(e); }
    if (SES.resume !== RS) { S.mapBusy = false; return; }      // the session was dropped while the file was read
    if (want && !(M && SS.sameFile(want, fileId(M)))) {         // not the map of the saved session: nothing changes
      S.mapBusy = false; RS.msg = M ? notTheFile(file.name, want, 'map') : file.name + ' could not be read' + (err === PV.UNREADABLE ? ' just now. Choose it again.' : ': ' + err);
      rerender(); return;
    }
    if (M) { SES.handles.map = opts.handle || sameHandle || (want && RS.handles && RS.handles.map) || null; SES.hDirty = true; setMap(M); }
    else { S.map = null; S.mapCrs = null; S.mapErr = err; }
    S.mapBusy = false;
    if (want) { RS.got.map = true; startLevels(); await resumeTry(); return; }
    startLevels();
    rerender();
    ensureContentSha();
  }
  function setMap(M) {
    if (PV.levels) PV.levels.only(M.kind === 'raster' ? M.R : null);
    S.map = M; S.mapSeq++; S.mapCrs = M.crs && !M.crs.missingDef ? M.crs : M.crs || null;
    S.codeNames = {}; S.nameSrc = {}; S.namesFrom = ''; S.presetOn = false; S.mapping = {}; S.mapHow = {}; S.reviewed = {}; S.overlapShare = 0; S.recNames = 'auto';
    invalidateSample(); invalidateAreas();
  }
  /* a ready land cover map built again from the sampling record (js/lcpanel.js) */
  function useMap(M) {
    const RS = SES.resume;
    S.mapErr = ''; SES.handles.map = null; SES.hDirty = true; setMap(M);
    if (RS && RS.data.map && RS.data.map.kind === 'ready') { RS.got.map = true; resumeTry(); return; }   // the map of a session that is coming back
    rerender();
  }
  /* a raster map too large to count or draw as it is: the page makes its own small versions (js/levels.js); where it cannot,
     "Build overviews" (js/overviews.js) or the command */
  const needsOvr = () => { const M = S.map, R = M && M.kind === 'raster' ? M.R : null; return !!R && R.W * R.H > MC.AREA_MAX_PIXELS && !PV.raster.levelsOf(R, 'mode').some((o) => o.img.getWidth() * o.img.getHeight() <= MC.AREA_MAX_PIXELS); };
  const ownLevels = async () => { const M = S.map; return !!(PV.levels && M && M.kind === 'raster' && needsOvr() && PV.levels.need(M.R, 'map') && (await PV.levels.ready(M.R, 'map'))); };
  /* made as soon as the map is open; the line of step 1 follows them by itself */
  function startLevels() { const M = S.map; if (M && M.kind === 'raster' && needsOvr()) ownLevels().then((ok) => { if (!ok && S.map === M && S.step === 0) rerender(); }); }
  const canOvr = () => !!(PV.overviews && S.map && S.map.kind === 'raster' && PV.overviews.can(S.map.R));
  /* the copy has the same grid and pixels: it takes the place of the file, and the names, the mapping and the class under
     each point stay as they are */
  const ovrHost = { kind: 'map', current: () => (S.map && S.map.kind === 'raster' ? S.map.R : null), handle: () => SES.handles.map,
    use: async (file, out, R0, handle) => {
      const M0 = S.map, C = await MC.openRaster(file);
      if (S.map !== M0 || M0.R !== R0 || C.R.fingerprint !== R0.fingerprint) return false;
      if (PV.levels) PV.levels.only(C.R);                   // the copy has overviews: the small versions of the file are not needed any more
      const measure = S.areasState === 'toolarge' || S.areasState === 'running';
      Object.assign(M0, { R: C.R, name: C.name, size: C.size, sha256: C.sha256, file, contentSha: out.contentSha, builtFrom: R0.name, builtSaved: out.saved || '' });
      SES.handles.map = handle || null; SES.hDirty = true;  // the map is the copy now: one the browser saved to the downloads has no handle, one written where the user chose has
      S.mapSeq++; invalidateAreas();
      if (measure && S.design === 'strat') { S.areaSource = 'computed'; computeAreas(); } else rerender();
      return true;
    } };
  /* the sampling record names a ready land cover map by the checksum of its pixels: a GeoTIFF opened here (a copy of
     that map, saved with "Save a copy as GeoTIFF") is checked by the same checksum */
  async function ensureContentSha() {
    const M = S.map, rec = S.sampling && S.sampling.obj && S.sampling.obj.map;
    if (!M || M.kind !== 'raster' || M.contentSha || M.shaBusy || !rec || !rec.content_sha256 || !PV.tiffwrite) return;
    if (M.sha256 && typeof rec.sha256 === 'string' && M.sha256.toLowerCase() === rec.sha256.toLowerCase()) return;   // the same file: nothing to read
    const R = M.R, big = R.nb !== 1 || R.W * R.H > 60e6;
    /* a larger raster is read a strip at a time (js/overviews.js), up to the size the page can copy */
    if (big && !(PV.overviews && R.img && PV.tiffwrite.TYPES[R.dtype] && R.W * R.H * R.nb * (PV.tiffwrite.TYPES[R.dtype][0] / 8) <= PV.tiffwrite.LIMIT)) { M.contentSha = 'not computed'; rerender(); return; }
    M.shaBusy = true; if (big) rerender();
    try { M.contentSha = big ? await PV.overviews.contentSha(R) : await PV.tiffwrite.contentSha(R); } catch (e) { M.contentSha = 'unreadable'; }
    M.shaBusy = false;
    if (S.map === M) { applyRecordNames(false); rematch(); rerender(); }
  }
  const num = (v) => parseFloat(String(v).replace(',', '.'));
  /* two label files of one interpreter share labels (the same point labelled at the same moment) when one is a later
     export of the other */
  const sharesLabels = (a, b) => { for (const [id, r] of b.rows) { const o = a.rows.get(id); if (o && r.ts && o.ts === r.ts) return true; } return false; };
  const firstLabel = (L) => { let t = ''; for (const r of L.rows.values()) if (r.ts && (!t || r.ts < t)) t = r.ts; return t; };
  /* AI interpreters: files of one AI id that share no label are different runs (for example the same model and settings
     in two browsers). The oldest run, by its first label, keeps the id and the others get -2, -3 and so on, so the names
     do not depend on the order the files were opened in. Later exports of one run keep one name. */
  function numberRuns() {
    const groups = {}, taken = new Set(S.labels.map((L) => L.fileInterp)), said = [];
    for (const L of S.labels) { L.interp = L.fileInterp; if (/^ai-/.test(L.fileInterp)) (groups[L.fileInterp] = groups[L.fileInterp] || []).push(L); }
    for (const id of Object.keys(groups)) {
      const runs = [];
      for (const L of groups[id].slice().sort((a, b) => firstLabel(a).localeCompare(firstLabel(b)) || a.sha256.localeCompare(b.sha256))) {
        const run = runs.find((R) => R.some((x) => sharesLabels(x, L)));
        if (run) run.push(L); else runs.push([L]);
      }
      if (runs.length < 2) continue;
      let k = 1;
      const names = runs.map((R, i) => { let n = id; if (i) { do k++; while (taken.has(id + '-' + k)); n = id + '-' + k; } R.forEach((L) => (L.interp = n)); return n; });
      said.push(plural(runs.length, 'run') + ' of ' + id + ' are shown as ' + names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] + ', oldest first.');
    }
    S.runsNote = said.map((t) => t.charAt(0).toUpperCase() + t.slice(1)).join(' ');
  }
  /* the interpreters: every labels file but a set decided from their labels (Resolve disagreements, js/ai_judge.js) */
  const people = () => S.labels.filter((L) => !RP.isDecided(L.interp));
  /* does a record belong to the project of a labels file? null: no, the labels are of other points (an id the project left
     out, or another number of points in a file with all its rows) or share no class with it. Else 1 when its counts of
     labels are those of the file (one export wrote both), 0 when not. Two projects can use the same interpreter id. */
  function ofProject(obj, L) {
    const p = obj.points || {}, n = obj.labels || {}, rows = Array.from(L.rows.values()), set = +p.labelled_set, main = rows.filter((r) => !r.replaces).length, off = new Set([].concat(p.outside_raster || [], p.on_nodata || []).map(String));
    if (rows.some((r) => off.has(r.id))) return null;
    const last = rows.reduce((m, r) => Math.max(m, +r.order || 0), 0), whole = last === rows.length || last === main;
    /* a file with part of the points of an AI run says so itself: every label was made between its start and the export */
    const from = obj.ai && obj.ai.started_utc, part = from && main < set && rows.every((r) => !r.ts || (r.ts >= from && r.ts <= obj.exported));
    if (p.labelled_set != null && (main > set || whole) && !part && Math.abs(main - set) > (+p.spare_points || 0)) return null;   // a spare point in use is not one of the points of the project
    const names = new Set(obj.project.classes.map((c) => c.name)), done = rows.filter((r) => r.label), cls = done.filter((r) => String(r.label).trim().toLowerCase() !== UNCLEAR.toLowerCase());
    if (cls.length && !cls.some((r) => names.has(r.label))) return null;
    return n.done === done.length && ['high', 'medium', 'low'].every((c) => n[c] == null || n[c] === done.filter((r) => r.confidence === c).length) ? 1 : 0;
  }
  /* records go to labels files every time the labels change, so the order the files come in does not matter. A record goes
     to a labels file of its interpreter id and its project; of two runs with one id, to the run whose labels were made
     between the start of the run and the export of the record. A record that fits no labels file is listed as having none. */
  function assignRecords() {
    for (const L of S.labels) L.record = null;
    for (const r of S.records) r.id = null;
    const inRun = (obj, L) => {
      const from = (obj.ai && obj.ai.started_utc) || '', to = obj.exported || '';
      let n = 0; for (const r of L.rows.values()) if (r.ts && (!from || r.ts >= from) && (!to || r.ts <= to)) n++; return n;
    };
    const ids = Array.from(new Set(S.records.map((r) => r.obj.interpreter_id)));
    for (const id of ids) {
      const pairs = [];
      S.records.forEach((r, i) => { if (r.obj.interpreter_id === id) for (const L of S.labels) { const own = L.fileInterp === id ? ofProject(r.obj, L) : null; if (own != null) pairs.push({ r, L, own, fit: inRun(r.obj, L), i }); } });
      pairs.sort((a, b) => b.own - a.own || b.fit - a.fit || b.i - a.i);          // the best fit first; of two that fit alike, the record opened last
      for (const q of pairs) if (!q.L.record && q.r.id == null) { q.L.record = q.r; q.r.id = q.L.interp; }
    }
  }
  /* Selections are read one after the other, so the messages of a selection are those of its own files (a slow selection
     no longer writes over a later one). files: File objects, or { file, handle } from js/session.js. opts.made: labels made
     on this page (Resolve disagreements), which no file on the disk holds. */
  let fileQueue = Promise.resolve();
  function addLabelFiles(files, opts) {
    const list = Array.from(files || []).map((x) => (x && x.file ? x : { file: x, handle: null }));
    const p = fileQueue.then(() => (SES.resume ? resumeFiles(list, opts || {}) : addFilesNow(list, opts || {})));
    fileQueue = p.catch((e) => { console.error(e); });
    return p;
  }
  let filesBusy = 0;
  async function addFilesNow(list, opts) { filesBusy++; try { await readFilesNow(list, opts); } finally { filesBusy--; } }
  async function readFilesNow(list, opts) {
    S.labelsErr = ''; S.labelsNote = ''; S.labelsSel = null;
    const errs = [], notes = [], extra = [];                // extra: files of the app that this step does not need, left out without a warning
    const keep = (it, sha, text) => { if (it.handle) { SES.handles.files[sha] = it.handle; SES.hDirty = true; } if (opts.made || it.made) SES.made[sha] = text; };
    let labelsChanged = false;                    // a sampling record or its points file leaves the labels, and what was read for them, as they are
    let samplingSet = false;                      // a new sampling record can name the map codes (step 4)
    for (const it of list) {
      const file = it.file;
      try {
        if (!file.size) throw new Error(PV.EMPTY.replace(/\.$/, ''));
        const buf = await PV.readAgain(file, it.handle, (f) => f.arrayBuffer()), { text, note } = PV.textOf(buf, file.name);
        const sha = await PV.sha256(buf);
        if (/\.(geo)?json$/i.test(file.name)) {
          const obj = PV.json(text);
          if (obj && obj.kind === 'point-verification-project') { extra.push(file.name + ' (a project file of the labelling page)'); continue; }
          if (obj && obj.kind === SAMPLING_KIND) { setSampling(file, sha, obj); samplingSet = true; keep(it, sha, text); continue; }
          if (obj && obj.type === 'FeatureCollection') {
            const props = (obj.features || []).map((ft) => (ft && ft.properties) || {});
            if (!props.length || props[0].point_id == null || !('stratum_code' in props[0])) throw new Error('this GeoJSON is not the points file of a sample (its features need point_id and stratum_code)');
            setSamplePoints(file, sha, 'GeoJSON', props); keep(it, sha, text); continue;
          }
          if (!obj || obj.kind !== 'point-verification-record' || !obj.project) throw new Error('not a project record (the *_record.json of an export) and not a sampling record (*_sampling.json)');
          const pj = obj.project;
          labelsChanged = true;
          if (!Array.isArray(pj.classes) || !pj.classes.length || pj.classes.some((c) => !c || typeof c.name !== 'string' || !c.name.trim())) throw new Error('this record has no class list (project.classes), so it was not used. The labels are read without it');
          if (!pj.points || typeof pj.points !== 'object') throw new Error('this record does not describe the points file (project.points), so it was not used. The labels are read without it');
          if (typeof obj.interpreter_id !== 'string' || !obj.interpreter_id.trim()) throw new Error('this record has no interpreter id, so it cannot be matched to a labels file');
          /* a record replaces the same file, or an earlier export of the same interpreter, project and run (the same points
             file, or labels here that it fits as well or better); records of other runs and projects stay */
          const run = (o) => (o.ai && o.ai.started_utc) || '', fits = (o, L) => { const n = L.fileInterp === obj.interpreter_id ? ofProject(o, L) : null; return n == null ? -1 : n; };
          const same = (o) => run(o) === run(obj) && (o.project.points.sha256 === obj.project.points.sha256 || S.labels.some((L) => fits(o, L) >= 0 && fits(obj, L) >= fits(o, L)));
          S.records = S.records.filter((r) => r.sha256 !== sha && !(r.obj.interpreter_id === obj.interpreter_id && same(r.obj)));
          S.records.push({ name: file.name, size: file.size, sha256: sha, obj, id: null });
          keep(it, sha, text);
          continue;
        }
        const res = Papa.parse(text, { header: true, skipEmptyLines: 'greedy', dynamicTyping: false });
        const f = res.meta.fields || [];
        if (note) notes.push(note);
        if (!f.includes('label') && f.includes('point_id') && f.includes('stratum_code')) { setSamplePoints(file, sha, 'CSV', res.data); keep(it, sha, text); continue; }
        if (!f.includes('label') && f.includes('point_id') && f.includes('x') && f.includes('y') && f.includes('backup')) { errs.push({ interp: file.name }); continue; }   // the points file for interpreters: said below, once every file is read
        labelsChanged = true;
        for (const need of ['point_id', 'label', 'x', 'y']) if (!f.includes(need)) throw new Error('no "' + need + '" column; use the labels CSV exported by Point Verification');
        const ids = Array.from(new Set(res.data.map((r) => String(r.interpreter_id || '').trim())));
        if (ids.length > 1) throw new Error('more than one interpreter id in one file (' + ids.slice(0, 3).join(', ') + ')');
        const interp = ids[0] || file.name.replace(/\.[^.]+$/, '');
        /* replaces: the point a spare point replaced (0.2.1). used = 0: a spare point that was withdrawn because the point
           it replaced got a class; it is kept apart (notUsed) and counts nowhere. A file of 0.2.0 has neither column. */
        const rows = new Map(), notUsed = new Map(), dup = [], bad = [];
        for (const r of res.data) {
          const id = String(r.point_id);
          if (rows.has(id) || notUsed.has(id)) { dup.push(id); continue; }
          const x = num(r.x), y = num(r.y);
          if (!Number.isFinite(x) || !Number.isFinite(y)) { bad.push(id); continue; }
          const row = { id, label: String(r.label || '').trim(), confidence: String(r.confidence || '').trim().toLowerCase(), ts: r.timestamp_utc || '', order: r.order || '', note: r.note || '', x, y, replaces: String(r.replaces == null ? '' : r.replaces).trim() };
          if (/^(0|false|no)$/i.test(String(r.used == null ? '' : r.used).trim())) { row.replaces = ''; notUsed.set(id, row); } else rows.set(id, row);
        }
        const L = { name: file.name, size: file.size, sha256: sha, interp, rows, notUsed, hasReplace: f.includes('replaces'), dup, bad, nRows: res.data.length,
          crsLabels: Array.from(new Set(res.data.map((r) => String(r.crs || '').trim()).filter(Boolean))),
          allSynthetic: res.data.length > 0 && res.data.every((r) => /synthetic/i.test(r.note || '')) };
        L.fileInterp = interp;                    // the id in the file; derive() may show another run of an AI id with a running number
        /* a file replaces an earlier one only when it is the same file again (same bytes), or the same name for the same
           interpreter; for an AI id, only a later export of the same run (two runs of one AI id are both kept) */
        const old = S.labels.filter((x) => x.sha256 === sha || (x.name === file.name && x.fileInterp === interp && (!/^ai-/.test(interp) || sharesLabels(x, L))));
        if (old.length) { S.labels = S.labels.filter((x) => !old.includes(x)); notes.push(file.name + ' (' + interp + ') replaced the ' + (old[0].sha256 === sha ? 'same file opened before' : 'file of the same name and interpreter opened before') + '.'); }
        S.labels.push(L);
        keep(it, sha, text);
      } catch (e) { errs.push((file.name + ': ' + (e.message || e)).replace(/[.\s]*$/, '.')); }
    }
    /* the points file for interpreters leaves out the map class: an error that says which file to add, unless that file is open */
    const said = errs.map((e) => (typeof e === 'string' ? e : S.samplingPts ? (extra.push(e.interp + ' (the points file for interpreters; the full points file is open)'), '') :
      e.interp + ': this is the points file for interpreters, which leaves out the map class. Add the full points file of the sample here (*_sample.csv or *_sample.geojson).')).filter(Boolean);
    S.labelsErr = said.join(' '); S.labelsNote = notes.join(' ');
    S.labelsSel = { n: list.length, bad: said.length, extra };
    if (labelsChanged) rederive();
    else if (samplingSet) rematch();
    rerender();
    if (samplingSet) ensureContentSha();                // a record of a ready land cover map: check the pixels of the map opened here
  }
  /* a sampling record (shared format with sample.html). It sets the design and offers its class areas; the user can change both */
  function setSampling(file, sha, obj) {
    if (!obj.design || typeof obj.design !== 'object' || typeof obj.design.type !== 'string') throw new Error('this sampling record has no design (design.type), so it was not used');
    if (obj.strata != null && !Array.isArray(obj.strata)) throw new Error('the strata of this sampling record are not a list, so it was not used');
    S.sampling = { name: file.name, size: file.size, sha256: sha, obj };
    dropRecordNames(); S.recNames = 'auto';                                         // the names of a record it replaces go; its own come with the next match
    const d = DESIGN_OF[obj.design.type];
    if (d) { S.design = d; S.designFrom = 'record'; if (d === 'strat' && recordAreas()) S.areaSource = 'record'; }
    else if (S.designFrom === 'record') { S.design = ''; S.designFrom = ''; }       // the design came from the record this one replaces: it is the user's choice again
    if (S.areaSource === 'record' && !(S.design === 'strat' && recordAreas())) S.areaSource = 'computed';
    S.model = null; S.html = '';
  }
  function setSamplePoints(file, sha, format, rows) {
    const m = new Map();
    for (const r of rows) {
      if (r.point_id == null || r.point_id === '') continue;
      m.set(String(r.point_id), { stratum: r.stratum_code == null ? '' : String(r.stratum_code).trim(), backup: /^(1|true|yes)$/i.test(String(r.backup == null ? '' : r.backup).trim()),
        group: r.group == null ? '' : String(r.group).trim(), order: num(r.order) });
    }
    if (!m.size) throw new Error('no point ids in this points file');
    S.samplingPts = { name: file.name, size: file.size, sha256: sha, format, rows: m };
    S.model = null; S.html = '';
  }
  const selGone = () => { S.labelsErr = ''; S.labelsNote = ''; S.labelsSel = null; };   // the user changed the list: what an earlier selection said no longer describes it
  function removeSampling(what) {
    selGone();
    if (what === 'record') { S.sampling = null; if (S.areaSource === 'record') S.areaSource = 'computed'; if (S.designFrom === 'record') S.designFrom = 'user'; if (dropRecordNames()) rematch(); }
    else S.samplingPts = null;
    S.model = null; S.html = ''; rerender();
  }
  /* class areas written in the sampling record, by stratum code */
  function recordAreas() {
    const R = S.sampling; if (!R || !Array.isArray(R.obj.strata)) return null;
    const byCode = {};
    for (const t of R.obj.strata) { const a = t && +t.area_m2; if (t && t.code != null && Number.isFinite(a) && a > 0) byCode[String(t.code)] = a; }
    if (!Object.keys(byCode).length) return null;
    const src = typeof R.obj.area_source === 'string' ? R.obj.area_source.trim() : '', dr = R.obj.aoi && R.obj.aoi.drawn;
    const aoi = R.obj.aoi && R.obj.aoi.name && (R.obj.aoi.name + (dr && +dr.polygons > 0 ? ' (' + dr.polygons + (+dr.polygons === 1 ? ' polygon' : ' polygons') + (typeof dr.geometry_sha256 === 'string' ? ', geometry SHA-256 ' + dr.geometry_sha256.slice(0, 12) + '…' : '') + ')' : ''));
    return { byCode, unit: 'm2', approximate: /approx/i.test(src), level: 'sampling record', fromRecord: true,
      how: 'Class areas taken from the sampling record ' + R.name + (src ? ', where they were measured as: ' + src.replace(/[.\s]+$/, '') : '') + '.' + (aoi ? ' They cover the area of interest ' + aoi + ' only.' : '') };
  }
  /* how the sampling record fits the map and the labels opened here */
  function samplingFit() {
    const R = S.sampling; if (!R) return null;
    const o = R.obj, ours = S.map && S.map.sha256 && S.map.sha256 !== 'unavailable' ? S.map.sha256 : '', theirs = o.map && typeof o.map.sha256 === 'string' && o.map.sha256 !== 'unavailable' ? o.map.sha256 : '';
    const out = { mapMatch: !S.map ? 'nomap' : ours && theirs ? (ours.toLowerCase() === theirs.toLowerCase() ? 'same' : 'different') : 'unknown', ids: null, strataMismatch: 0 };
    /* a ready land cover map (js/landcover.js) has no file: the checksum of its pixels stands for it, also in a GeoTIFF copy */
    const hex = (v) => (typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v) ? v.toLowerCase() : '');
    const oursC = S.map ? hex(S.map.contentSha) : '', theirsC = o.map ? hex(o.map.content_sha256) : '';
    if (S.map && theirsC && out.mapMatch !== 'same') { out.byPixels = true; out.mapMatch = oursC ? (oursC === theirsC ? 'same' : 'different') : 'unknown'; }   // the same file needs no second check
    const P = S.samplingPts;
    /* SHA-256 checks of the points files. The sample points file opened here is compared with the file of its format in the
       record (CSV: points_file, GeoJSON: points_geojson). The points file each interpreter labelled (project.points.sha256 of
       the project record) must be one of the points files the record names: the full file, the file for interpreters or the
       GeoJSON copy. */
    const shaOf = (v) => (v && typeof v.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(v.sha256.trim()) ? v.sha256.trim().toLowerCase() : '');
    if (P) {
      const field = P.format === 'CSV' ? 'points_file' : 'points_geojson', named = shaOf(o[field]);
      out.pointsFile = { name: P.name, format: P.format, rows: P.rows.size, field, sha256: P.sha256, match: !named ? 'unnamed' : named === String(P.sha256).toLowerCase() ? 'same' : 'different' };
    } else out.pointsFile = null;
    const known = Object.keys(RP.POINTS_FILES).map((field) => ({ field, sha: shaOf(o[field]) })).filter((k) => k.sha);
    out.pointsKnown = known.map((k) => k.field);
    out.interpPoints = people().map((L) => {
      const pp = L.record && L.record.obj.project && L.record.obj.project.points, sha = shaOf(pp), hit = sha ? known.find((k) => k.sha === sha) : null;
      return { interp: L.interp, file: (pp && typeof pp.name === 'string' && pp.name) || '', sha256: sha, field: hit ? hit.field : '',
        match: !L.record ? 'norecord' : !sha ? 'nosha' : !known.length ? 'unknown' : hit ? 'same' : 'different' };
    });
    if (P && S.labels.length) {
      const lab = new Set(); for (const L of S.labels) for (const id of L.rows.keys()) lab.add(id);
      const repl = new Set(); for (const L of S.labels) for (const r of L.rows.values()) if (r.replaces) repl.add(r.id);
      const ids = (out.ids = { matching: 0, missing: 0, extra: 0, backupUnlabelled: 0, backupLabelled: 0, backupReplacing: 0, missingIds: [], extraIds: [] });
      for (const [id, r] of P.rows) {
        if (lab.has(id)) { ids.matching++; if (r.backup) { if (repl.has(id)) ids.backupReplacing++; else ids.backupLabelled++; } }
        else if (r.backup) ids.backupUnlabelled++;
        else { ids.missing++; if (ids.missingIds.length < ID_LIST_MAX) ids.missingIds.push(id); }
      }
      for (const id of lab) if (!P.rows.has(id)) { ids.extra++; if (ids.extraIds.length < ID_LIST_MAX) ids.extraIds.push(id); }
      if (S.sample.state === 'done' && o.design.type === 'stratified-random') for (const p of S.sample.pts) { const r = P.rows.get(p.id); if (r && r.stratum && p.status === 'ok' && r.stratum !== p.code) out.strataMismatch++; }
      out.repl = replacementCheck();
    }
    return out;
  }
  /* spare points that replaced unclear points, checked against the full points file of the sample: each one is a spare
     point of the same stratum (the group column, or stratum_code in a file of 0.2.0) as the point it replaced, and in
     every stratum the spare points an interpreter used (or used and gave back) are the first ones in the order drawn.
     Spare points that the record lists as outside the raster or on NoData could not be used and are skipped. Without the
     project record the page cannot tell such a spare point from one left out by mistake, so a gap in the order of an
     interpreter without a record is not a problem but a check that could not be made (noRecord). */
  function replacementCheck() {
    const P = S.samplingPts; if (!P) return null;
    const key = (q) => q.group || q.stratum;
    const out = { n: 0, ok: 0, byInterp: {}, unknown: [], notSpare: [], wrongStratum: [], outOfOrder: [], noRecord: [] };
    const groups = new Map();
    for (const [id, q] of P.rows) if (q.backup) { const g = key(q); if (!groups.has(g)) groups.set(g, []); groups.get(g).push({ id, o: q.order }); }
    for (const list of groups.values()) list.sort((a, b) => ((Number.isFinite(a.o) ? a.o : Infinity) - (Number.isFinite(b.o) ? b.o : Infinity)) || (a.id < b.id ? -1 : 1));
    for (const L of people()) {                              // a decided set repeats the spare points of its interpreters
      const pts = L.record && L.record.obj.points ? L.record.obj.points : {}, skip = new Set([].concat(pts.outside_raster || [], pts.on_nodata || []).map(String));
      let n = 0, bad = 0;
      for (const r of L.rows.values()) {
        if (!r.replaces) continue;
        n++;
        const a = P.rows.get(r.replaces), b = P.rows.get(r.id);
        if (!a || !b) { bad++; out.unknown.push(L.interp + ': ' + r.id + ' for ' + r.replaces); continue; }
        if (!b.backup) { bad++; out.notSpare.push(L.interp + ': ' + r.id); continue; }
        if (key(a) !== key(b)) { bad++; out.wrongStratum.push(L.interp + ': ' + r.id + ' (stratum ' + b.stratum + ') replaced ' + r.replaces + ' (stratum ' + a.stratum + ')'); }
      }
      const touched = new Set(); for (const X of [L.rows, L.notUsed || new Map()]) for (const id of X.keys()) { const q = P.rows.get(id); if (q && q.backup) touched.add(id); }
      for (const list of groups.values()) {
        const ids = list.map((x) => x.id).filter((id) => !skip.has(id));
        let last = -1; ids.forEach((id, k) => { if (touched.has(id)) last = k; });
        const gap = ids.slice(0, last + 1).filter((id) => !touched.has(id));
        if (gap.length && !L.record) { if (!out.noRecord.includes(L.interp)) out.noRecord.push(L.interp); }
        else if (gap.length) out.outOfOrder.push(L.interp + ': ' + ids[last] + ' was used while ' + gap.slice(0, 4).join(', ') + (gap.length > 4 ? '…' : '') + ', drawn before it, ' + (gap.length === 1 ? 'was' : 'were') + ' not');
      }
      out.n += n; out.byInterp[L.interp] = n; out.ok += n - bad;
    }
    return out;
  }

  function removeLabels(i) { const L = S.labels[i]; selGone(); S.labels.splice(i, 1); if (L.record && !S.labels.some((X) => X.fileInterp === L.fileInterp && ofProject(L.record.obj, X) != null)) S.records = S.records.filter((r) => r !== L.record); rederive(); rerender(); }

  async function runSample() {
    if (!S.map || !S.mapCrs || S.mapCrs.missingDef || !S.pointsCrs || S.pointsCrs.missingDef || !S.pts.length) return;
    if (S.map.kind === 'vector' && !S.map.classField) return;
    const my = ++token;
    S.sample = { state: 'running', msg: '' }; renderChecks();
    try {
      const tx = PV.crs.transformer(S.pointsCrs, S.mapCrs);
      const pts = S.pts.map((p) => { const t = S.swap ? tx(p.y, p.x) : tx(p.x, p.y); return { id: p.id, x: p.x, y: p.y, mx: t[0], my: t[1] }; });
      let overlaps = 0;
      if (S.map.kind === 'raster') await MC.sampleRaster(S.map, pts, (f) => { if (my === token) { S.sample.msg = Math.round(f * 100) + ' %'; const e = $('sprog'); if (e) e.style.width = (f * 100) + '%'; } });
      else overlaps = MC.sampleVector(S.map, pts).overlaps;
      if (my !== token) return;
      S.sample = { state: 'done', pts, overlaps };
      refreshMapping(); keepConfirmed();
    } catch (e) { if (my !== token) return; S.sample = { state: 'error', msg: e.message || String(e) }; }
    rerender();
  }
  async function computeAreas() {
    if (!S.map || !S.mapCrs) return;
    const M = S.map, R0 = M.R;
    S.areasState = 'running'; S.areasMsg = ''; rerender();
    try {
      const count = () => (M.kind === 'raster'
        ? MC.rasterAreas(M, S.mapCrs, (f) => { const e = $('aprog'); if (e) e.style.width = (f * 100) + '%'; })
        : MC.vectorAreas(M, S.mapCrs));
      let A = await count();
      if (!A && (await ownLevels()) && S.map === M && M.R === R0) { rerender(); A = await count(); }
      if (S.map !== M || M.R !== R0) return;                // another map was opened meanwhile, or its copy with overviews, which is measured again
      if (!A) { S.areas = null; S.areasState = 'toolarge'; S.areaSource = 'typed'; }
      else { S.areas = A; S.areasState = 'done'; S.overlapShare = S.map.kind === 'vector' ? MC.overlapProbe(S.map) : 0; refreshMapping(); }
    } catch (e) { if (S.map !== M || M.R !== R0) return; S.areasState = 'error'; S.areasMsg = e.message || String(e); }
    S.model = null; rerender();
  }
  /* the areas the estimators will use: counted on the map, or typed */
  function effectiveAreas() {
    if (S.design !== 'strat') return null;
    if (S.areaSource === 'record') return recordAreas();
    if (S.areaSource === 'typed') {
      const byCode = {}; let any = false;
      for (const c of Object.keys(codesAtPoints())) { const v = num(S.typed[c]); if (Number.isFinite(v) && v > 0) { byCode[c] = v; any = true; } }
      return any ? { byCode, unit: 'typed', approximate: false, level: 'typed', how: 'Class areas typed by the user, in the user\'s own units; only their shares are used.' } : null;
    }
    return S.areas;
  }

  /* ---------------------------------------------- checks ---------------------------------------------- */
  function checks() {
    const C = [], add = (g, st, t, d, s) => C.push({ g, st, t, d: d || '', s });   // s: what the assistant gets in place of a detail that names points (js/assist.js)
    const M = S.map;
    if (!M) add('Map', S.mapErr ? 'fail' : 'pend', S.mapErr ? 'Map not readable' : 'Open a classified map', S.mapErr);
    else if (M.kind === 'raster') {
      const R = M.R;
      if (M.source) add('Map', 'pass', M.source.title + ' from Planetary Computer', R.W + ' × ' + R.H + ' px, held in memory, built again from the sampling record. ' + M.source.licence + '.');   // a ready land cover map
      else add('Map', 'pass', 'GeoTIFF readable', R.W + ' × ' + R.H + ' px, ' + R.dtype + (R.nb > 1 ? ', ' + R.nb + ' bands' : ''));
      if (R.nb > 1) add('Map', 'warn', 'More than one band', 'Band 1 is read as the class code.');
      const frac = R.isFloat && S.sample.state === 'done' ? S.sample.pts.find((p) => p.status === 'ok' && Number.isFinite(+p.code) && !Number.isInteger(+p.code)) : null;
      if (R.isFloat && R.nb > 1) add('Map', 'fail', 'This looks like an image, not a classified map', R.nb + ' bands of decimal values. Open a map with one band of whole-number class codes.');
      else if (frac) add('Map', 'fail', 'This looks like an image, not a classified map', 'The raster holds decimal values such as ' + frac.code + ' under the points. Open a map of whole-number class codes.');
      else add('Map', R.isFloat ? 'warn' : 'pass', R.isFloat ? 'Decimal values, not class codes' : 'Whole-number class codes', R.isFloat ? 'A classified map normally stores whole numbers. Each distinct value is treated as a class.' : '');
      if (R.rotated) add('Map', 'fail', 'Rotated grid', 'Rotated or sheared rasters are not supported. Warp it to a north-up grid first.');
      add('Map', R.nodata != null ? 'pass' : 'warn', R.nodata != null ? 'NoData ' + PV.raster.nodataText(R.nodata, R.dtype) : 'No NoData value declared', R.nodata != null ? 'Points on it are left out.' : 'Every value counts as a class, also 0. Exclude it in the class mapping if it is not a class.');
      add('Map', 'pass', M.hasPalette ? 'Colour table found' : 'No colour table', M.hasPalette ? 'Class colours in the report come from the file.' : 'Classes are shown without map colours.');
    } else {
      add('Map', 'pass', M.format + ' readable', M.feats.length + ' polygons' + (M.layer ? ', layer ' + M.layer : '') + (M.skipped ? ', ' + M.skipped + ' features without polygons ignored' : ''));
      add('Map', M.classField ? 'pass' : 'fail', M.classField ? 'Class field "' + M.classField + '"' : 'Choose the class field', M.classField ? '' : 'The field that holds the class of each polygon (step 1).');
    }
    if (M) {
      if (!S.mapCrs) add('Map', 'fail', 'No coordinate system', 'Set it in step 1 (EPSG code, WKT or PROJ).');
      else if (S.mapCrs.missingDef) add('Map', 'fail', 'EPSG:' + S.mapCrs.code + ' not built in', 'Paste its WKT or PROJ text in step 1.');
      else add('Map', 'pass', crsLong(S.mapCrs), S.mapCrs.source);
      if (M.sha256 == null && !M.source) add('Map', 'warn', 'SHA-256 not computed', 'The file is larger than ' + Math.round(MC.HASH_MAX_BYTES / 1048576) + ' MB. The report says so.');
    }

    const I = S.issues, P1 = people(), set1 = S.labels.filter((L) => RP.isDecided(L.interp));
    if (!S.labels.length) add('Labels', S.labelsErr ? 'fail' : 'pend', S.labelsErr ? 'Labels not readable' : 'Open the labels of at least one interpreter', S.labelsErr);
    else {
      if (S.labelsErr) add('Labels', 'warn', 'A file was not used', S.labelsErr + ' The report is built from the files listed in step 2.');
      if (S.labelsNote) add('Labels', 'warn', 'A labels file replaced another', S.labelsNote);
      const sameName = S.labels.filter((L, i) => S.labels.findIndex((x) => x.name === L.name) !== i).map((L) => L.name);
      if (sameName.length) add('Labels', 'warn', 'Two labels files have the same file name', Array.from(new Set(sameName)).join(', ') + '. Both are kept because their interpreter ids differ. The SHA-256 in the report tells them apart.');
      add('Labels', I.dupInterp.length ? 'fail' : 'pass', I.dupInterp.length ? 'Interpreter ids not distinct' : (P1.length ? P1.length + ' interpreter' + (P1.length > 1 ? 's' : '') + ': ' + P1.map((L) => L.interp).join(', ') : 'Decided labels only: ' + set1.map((L) => L.interp).join(', ')),
        I.dupInterp.length ? I.dupInterp.map((id) => id + ' appears in two files').join('; ') + '. Remove one of the two in step 2.' : (P1.length ? 'Pseudonyms, as written in the files.' : '') + (S.runsNote ? ' ' + S.runsNote : '') + (P1.length && set1.length ? ' And ' + set1.map((L) => L.interp).join(', ') + ', decided from their labels.' : ''));
      const named = S.labels.filter((L) => /@|\s/.test(L.interp));
      if (named.length) add('Labels', 'warn', 'An interpreter id looks like a name', 'The report prints interpreter ids. Use pseudonyms.');
      for (const L of S.labels) {
        const rows = Array.from(L.rows.values()), un = rows.filter((r) => !r.label).length, uc = rows.filter((r) => isUnclear(r.label)).length, dec = RP.isDecided(L.interp);
        /* a decided set: its missing points are decided on this page, except those that no interpreter labelled */
        if (un && dec) { const none = rows.filter((r) => !r.label && !P1.some((X) => (X.rows.get(r.id) || {}).label)).length;
          add('Labels', 'warn', L.interp + ': ' + un + ' of ' + rows.length + ' points not decided yet', 'The report is marked "Incomplete" until every point has a label. ' + (un > none ? 'Go on with "Resolve disagreements" from step 2, then use the decided labels again.' : '') + (none ? (un > none ? ' ' : '') + plural(none, 'point has', 'points have') + ' no label from any interpreter.' : '')); }
        /* points without a label: the labelling is not finished, and the report is marked Incomplete until it is */
        else if (un) add('Labels', 'warn', L.interp + ': labelling not finished, ' + un + ' of ' + rows.length + ' points without a label', 'The report is marked "Incomplete" until every point has a label. Label them, export the labels again and open the new file here.' + (uc ? ' ' + uc + ' marked ' + UNCLEAR + '.' : ''));
        else add('Labels', uc ? 'warn' : 'pass', L.interp + ': ' + (rows.length - uc) + ' of ' + rows.length + ' points with a class', uc ? uc + ' marked ' + UNCLEAR + '. They are counted and left out of the accuracy.' : '');
        const nr = rows.filter((r) => r.replaces).length, nu = L.notUsed ? L.notUsed.size : 0;
        if (nr || nu) add('Labels', 'pass', L.interp + ': ' + plural(nr, 'unclear point', 'unclear points') + ' replaced by spare points', 'Only points labelled ' + UNCLEAR + ' are replaced. The spare points count like the other points of their class.' + (nu ? ' ' + plural(nu, 'spare point was', 'spare points were') + ' given back when the point it replaced got a class; ' + (nu === 1 ? 'it does' : 'they do') + ' not count.' : ''));
        if (L.dup.length) add('Labels', 'fail', L.interp + ': point ids not unique', L.dup.slice(0, 6).join(', ') + '. Each point may appear once.', 'Each point may appear once. The column names them.');
        if (L.bad.length) add('Labels', 'warn', L.interp + ': ' + L.bad.length + ' rows without coordinates', L.bad.slice(0, 6).join(', '), 'The column names them.');
        const lowc = rows.filter((r) => r.label && !isUnclear(r.label) && !['low', 'medium', 'high'].includes(r.confidence)).length;   // Unclear asks no confidence (0.2.2)
        if (lowc && !dec) add('Labels', 'warn', L.interp + ': ' + lowc + ' labels without a confidence level', 'They are left out of the table by confidence only.');
      }
      if (P1.length > 1) add('Labels', I.idSets ? 'warn' : 'pass', I.idSets ? 'Interpreters labelled different point sets' : 'Same point ids for every interpreter', I.idSets ? I.idSets + '. Each accuracy uses that interpreter\'s points; agreement uses the points they share.' : S.pts.length + ' points');
      if (I.coordClash.length) add('Labels', 'fail', 'A point id has different coordinates in two files', I.coordClash.slice(0, 6).join(', ') + '. These are not the same points.', 'These are not the same points. The column names them.');
      const recs = P1.filter((L) => L.record).length;         // the app never writes a record for a decided set
      if (P1.length) add('Labels', recs === P1.length ? 'pass' : 'warn', recs + ' of ' + P1.length + ' project records', recs === P1.length ? 'Seed, classes and file hashes go into the report.' : 'Without the *_record.json the report cannot show the seed, the project settings or the points left out while labelling.');
      const orphan = S.records.filter((r) => r.id == null);
      if (orphan.length) add('Labels', 'warn', 'A record has no labels file', orphan.map((r) => r.name).join(', '));
      if (recs > 1) {
        const R0 = S.labels.find((L) => L.record).record.obj.project;
        const samePts = S.labels.filter((L) => L.record).every((L) => L.record.obj.project.points.sha256 === R0.points.sha256);
        add('Labels', samePts ? 'pass' : 'fail', samePts ? 'Same points file for every interpreter' : 'The records name different points files', samePts ? 'SHA-256 ' + String(R0.points.sha256).slice(0, 12) + '…' : 'The SHA-256 of the points file differs between records.');
        const sameSeed = S.labels.filter((L) => L.record).every((L) => L.record.obj.seed === S.labels.find((x) => x.record).record.obj.seed);
        add('Labels', sameSeed ? 'pass' : 'warn', sameSeed ? 'Same seed for every interpreter' : 'Different seeds', sameSeed ? '' : 'The interpreters saw the points in different orders.');
      }
      if (S.recordClasses) add('Labels', I.classClash ? 'fail' : 'pass', I.classClash ? 'Class lists differ' : 'Same class list: ' + S.recordClasses.length + ' classes', I.classClash || 'From the project record.');
      else add('Labels', 'warn', S.refClasses.length + ' classes found in the labels', 'No project record: a class that nobody used is unknown here.');
      const near = nearSameClasses();
      if (near.length) add('Labels', 'warn', 'Class names that differ only in spelling', near.map((g) => g.map((r) => '"' + r + '"').join(' and ')).join('; ') + '. They count as separate classes. If they are one class, correct the labels file and open it again.');
      if (I.crsClash) add('Labels', S.pointsCrsUser ? 'warn' : 'fail', 'Record and labels name different coordinate systems', I.crsClash + (S.pointsCrsUser ? ' You set the system in step 2.' : ' Set the right one in step 2.'));
      if (I.offList && I.offList.length) add('Labels', 'warn', 'Labels outside the class list', I.offList.join(', '));
      if (!S.pointsCrs) add('Labels', 'fail', 'Points coordinate system not known', (I.crsLabels.length > 1 ? 'The files name different systems (' + I.crsLabels.join(', ') + '). ' : I.crsLabels.length ? 'The crs column says "' + I.crsLabels[0] + '". ' : 'No crs column. ') + 'Set it in step 2, or add the project record.');
      else if (S.pointsCrs.missingDef) add('Labels', 'fail', 'EPSG:' + S.pointsCrs.code + ' not built in', 'Paste its WKT or PROJ text in step 2.');
      else add('Labels', 'pass', 'Points in ' + crsShort(S.pointsCrs), S.pointsCrs.source + (S.swap ? ', x and y swapped' : ''));
    }

    if (S.sampling) {
      const G = 'Sampling record', R = S.sampling, o = R.obj, d = o.design, tn = DESIGN_TEXT[d.type], fit = samplingFit();
      add(G, tn ? 'pass' : 'warn', tn ? 'Design: ' + tn + (d.allocation ? ', ' + d.allocation + ' allocation' : '') : 'Design "' + d.type + '" not known to this page',
        tn ? R.name + (o.seed != null ? ', seed ' + o.seed : '') + (d.n_total != null ? ', ' + d.n_total + ' points planned' : '') : 'Choose the sampling design yourself in step 5.');
      if (fit.byPixels && !(o.map && o.map.source)) {   // a map file whose record holds the checksum of its pixels: a copy with overviews is the same map (js/overviews.js)
        if (fit.mapMatch === 'same') add(G, 'pass', 'Made from this map', 'The map opened here (' + S.map.name + ') has the pixels of the map in the record, in another file: the same pixel checksum.');
        else if (fit.mapMatch === 'different') add(G, 'warn', 'The sampling record was made from another map', S.map.name + ' has other pixels than the map of the record (' + ((o.map && o.map.name) || 'a map') + '). The strata and class areas of the record may not fit this map.');
        else add(G, S.map.shaBusy ? 'pend' : 'warn', S.map.shaBusy ? 'Checking the pixels of the map' : 'Map of the sampling record not checked', S.map.shaBusy ? '' : 'The page could not compute the checksum of the pixels of ' + S.map.name + '.');
      } else if (fit.byPixels) {   // a ready land cover map: compared by the checksum of its pixels (js/landcover.js)
        if (fit.mapMatch === 'same') add(G, 'pass', 'Made from this map', 'The checksum of the pixels of the ready map in the record is the one of the map opened here' + (S.map.source ? ', built again from the record.' : ' (' + S.map.name + ').'));
        else if (fit.mapMatch === 'different') add(G, 'warn', 'Not the map of the sampling record', (S.map.source ? 'The map built now has other pixels than the one the sample was drawn on: the provider changed the files.' : S.map.name + ' has other pixels than the ready map of the record (' + ((o.map.source && o.map.source.title) || 'a land cover map') + ').') + ' The strata and class areas of the record may not fit it. Open the GeoTIFF copy saved with the sample, if there is one.');
        else add(G, S.map.shaBusy ? 'pend' : 'warn', S.map.shaBusy ? 'Checking the pixels of the map' : 'Map of the sampling record not checked', S.map.shaBusy ? '' : 'The page could not compute the checksum of the pixels of ' + S.map.name + '.');
      } else if (fit.mapMatch === 'same') add(G, 'pass', 'Made from this map', 'The SHA-256 of the map in the record is the one of the map opened here.');
      else if (fit.mapMatch === 'different') add(G, 'warn', 'The sampling record was made from another map file', 'The record names ' + ((o.map && o.map.name) || 'a map') + ' (SHA-256 ' + String(o.map.sha256).slice(0, 12) + '…); the map opened here is ' + S.map.name + ' (' + String(S.map.sha256).slice(0, 12) + '…). The strata and class areas of the record may not fit this map.');
      else if (fit.mapMatch === 'unknown') add(G, 'warn', 'Map of the sampling record not checked', 'A SHA-256 is missing in the record or for the map opened here, so the page cannot tell whether they are the same file.');
      const P = S.samplingPts, pf = o.points_file || {};
      /* the points file each interpreter labelled, from the project records, against the points files the record names */
      const ip = fit.interpPoints, PF = RP.POINTS_FILES;
      if (ip.some((x) => x.match !== 'norecord')) {
        const bad = ip.filter((x) => x.match === 'different'), good = ip.filter((x) => x.match === 'same');
        const say = (x) => x.interp + ': ' + (x.match === 'norecord' ? 'no project record, not checked' : x.match === 'nosha' ? 'the project record holds no SHA-256 of the points file, not checked'
          : (x.file || 'a points file') + (x.match === 'same' ? ', ' + PF[x.field] : ' (SHA-256 ' + x.sha256.slice(0, 12) + '…)' + (x.match === 'different' ? ', which is none of them' : ', not checked')));
        const named = fit.pointsKnown.map((f) => PF[f]).join(', ');
        if (bad.length) add(G, 'warn', plural(bad.length, 'interpreter', 'interpreters') + ' labelled a points file that the sampling record does not name', 'The record names ' + named + '. ' + ip.map(say).join('; ') + '. The labels may come from another sample, or from a points file that was edited or saved again.');
        else if (!fit.pointsKnown.length) add(G, 'warn', 'Points files of the interpreters not checked', 'The sampling record holds no SHA-256 of its points files. ' + ip.map(say).join('; ') + '.');
        else if (!good.length) add(G, 'warn', 'Points files of the interpreters not checked', ip.map(say).join('; ') + '.');
        else add(G, 'pass', good.length === ip.length ? 'Every interpreter labelled a points file of this sample' : good.length + ' of ' + ip.length + ' interpreters labelled a points file of this sample', 'Same SHA-256 as in the sampling record. ' + ip.map(say).join('; ') + '.');
        /* the full points files name the map class of every point: labelling on them was not blind */
        const full = good.filter((x) => x.field === 'points_file' || x.field === 'points_geojson');
        if (full.length) add(G, 'warn', plural(full.length, 'interpreter', 'interpreters') + ' labelled a full points file, which names the map class of every point', full.map((x) => x.interp + ': ' + PF[x.field]).join('; ') + '. The labelling was not blind to the map. Interpreters should get the points file for interpreters, which leaves the map class out.');
      }
      if (P) {
        /* the sample points file opened here: a CSV is compared with points_file, a GeoJSON with points_geojson */
        const pc = fit.pointsFile, what = PF[pc.field];
        if (pc.match !== 'unnamed') add(G, pc.match === 'same' ? 'pass' : 'warn', pc.match === 'same' ? 'Sample points file opened here matches the record' : 'Sample points file opened here differs from the record',
          P.name + (pc.match === 'same' ? ' has the SHA-256 of ' + what + ' in the sampling record.' : ': its SHA-256 is not the one of ' + what + ' in the sampling record. It may have been edited or saved again.'));
        else add(G, pf.rows == null || +pf.rows === P.rows.size ? 'pass' : 'warn', P.rows.size + ' points in ' + P.name, 'The sampling record holds no SHA-256 of ' + what + ', so only the number of points is compared. ' + (pf.rows == null ? '' : +pf.rows === P.rows.size ? 'It is the same as in the record.' : 'The record says ' + pf.rows + ' points.'));
        if (fit.ids) {
          const i = fit.ids, bad = i.missing || i.extra;
          add(G, bad ? 'warn' : 'pass', bad ? 'Sample and labels do not hold the same points' : 'Sample and labels hold the same points',
            'Point ids in both: ' + i.matching + (i.missing ? '; sample points without a label: ' + i.missing + ' (' + i.missingIds.join(', ') + (i.missing > i.missingIds.length ? '…' : '') + ')' : '') +
            (i.extra ? '; labelled points that are not in the sample: ' + i.extra + ' (' + i.extraIds.join(', ') + (i.extra > i.extraIds.length ? '…' : '') + ')' : '') +
            '; spare points not labelled, which is expected: ' + i.backupUnlabelled + (i.backupLabelled ? '; spare points labelled: ' + i.backupLabelled : '') + (i.backupReplacing ? '; spare points used to replace unclear points: ' + i.backupReplacing : '') + '.',
            'Point ids in both: ' + i.matching + '; sample points without a label: ' + i.missing + '; labelled points that are not in the sample: ' + i.extra + '.');
        }
        const rc = fit.repl;
        if (rc && rc.n) {
          const prob = [].concat(rc.wrongStratum.map((t) => 'another stratum: ' + t), rc.outOfOrder.map((t) => 'not in the order drawn: ' + t), rc.notSpare.map((t) => 'not a spare point: ' + t), rc.unknown.map((t) => 'not in the points file: ' + t));
          const nr = rc.noRecord.length ? ' The order drawn was not checked for ' + rc.noRecord.join(', ') + ': without the project record the page cannot tell which spare points lay outside the raster or on NoData, which the labelling page skips.' : '';
          add(G, prob.length ? 'warn' : 'pass', prob.length ? 'A replacement does not follow the rule' : plural(rc.n, 'spare point', 'spare points') + ' replaced unclear points, each from ' + (d.type === 'stratified-random' ? 'the same stratum' : 'the spare points of the sample') + (rc.noRecord.length ? '' : ', in the order drawn'),
            (prob.length ? prob.slice(0, 6).join('; ') + (prob.length > 6 ? '; and ' + (prob.length - 6) + ' more' : '') + '. A spare point should replace a point of its own stratum, the first unused one in the order drawn; check the labels file.' : Object.keys(rc.byInterp).filter((k) => rc.byInterp[k]).map((k) => k + ' ' + rc.byInterp[k]).join(', ') + '.') + nr,
            !prob.length ? undefined : 'Replacements: ' + [[rc.wrongStratum, 'from another stratum'], [rc.outOfOrder, 'out of the order drawn'], [rc.notSpare, 'not a spare point'], [rc.unknown, 'not in the points file']].filter((x) => x[0].length).map((x) => x[0].length + ' ' + x[1]).join('; ') + '. A spare point should replace a point of its own stratum, the first unused one in the order drawn; check the labels file.' + nr);   // counts only: the full line names points with their strata
        }
        if (fit.strataMismatch) add(G, 'warn', plural(fit.strataMismatch, 'point lies', 'points lie') + ' on another map class than their stratum', 'The points file gives each point the map class it was drawn from. A difference means the map was changed after the sample was made, or it is another map.');
      } else if (S.labels.length && pf.rows != null) {
        const nl = S.pts.length;
        add(G, nl > +pf.rows ? 'warn' : 'pass', nl + ' labelled points, ' + pf.rows + ' points in the sample', (nl > +pf.rows ? 'More points are labelled than the sample holds. ' : '') + 'Add the full points file of the sample (*_sample.csv or *_sample.geojson) in step 2 to check the point ids one by one.');
      }
      const want = DESIGN_OF[d.type];
      if (want && S.design && S.design !== want) add(G, 'warn', 'Design differs from the sampling record', 'The record says ' + tn + '; in step 5 you chose ' + (S.design === 'strat' ? 'stratified random by map class' : 'simple random, or unknown') + '.');
      if (d.type === 'systematic' && S.design === 'srs') add(G, 'warn', 'Systematic sample, counted as simple random', 'One systematic sample has no exact variance. The accuracies are not affected; the confidence intervals are an approximation, and the report says so.');
    } else if (S.samplingPts) add('Sampling record', 'warn', 'Points file of a sample without its record', S.samplingPts.name + '. Add the *_sampling.json to use it.');

    const K = S.sample;
    if (K.state === 'running') add('Points on the map', 'pend', 'Reading the map class at each point', K.msg || '');
    else if (K.state === 'error') add('Points on the map', 'fail', 'Could not read the map at the points', K.msg);
    else if (K.state === 'done') {
      const ok = K.pts.filter((p) => p.status === 'ok'), out = K.pts.filter((p) => p.status === 'outside'), nd = K.pts.filter((p) => p.status === 'nodata'), np = K.pts.filter((p) => p.status === 'nopolygon');
      if (S.mapCrs && S.pointsCrs) add('Points on the map', PV.crs.same(S.mapCrs, S.pointsCrs) ? 'pass' : 'warn', PV.crs.same(S.mapCrs, S.pointsCrs) ? 'Same coordinate system as the map' : crsShort(S.pointsCrs) + ' → ' + crsShort(S.mapCrs), PV.crs.same(S.mapCrs, S.pointsCrs) ? '' : 'The points were reprojected to the map system.');
      const lost = K.pts.length - ok.length;
      add('Points on the map', ok.length === 0 ? 'fail' : lost ? 'warn' : 'pass', ok.length === 0 ? 'No point falls on the map' : ok.length + ' of ' + K.pts.length + ' points have a map class',
        ok.length === 0 ? 'Most likely a wrong coordinate system, or x and y swapped.' : lost ? [out.length ? out.length + ' outside the map' : '', nd.length ? nd.length + ' on NoData' : '', np.length ? np.length + ' on no polygon' : ''].filter(Boolean).join(', ') + ': left out and listed in the report.' : '');
      if (K.overlaps) add('Points on the map', 'warn', plural(K.overlaps, 'point lies', 'points lie') + ' on overlapping polygons', 'The first polygon found gives the class.');
    } else if (S.map && S.labels.length) add('Points on the map', 'pend', 'Map class not read yet', 'Open step 3.');

    if (K.state === 'done' && Object.keys(codesAtPoints()).length) {
      const at = codesAtPoints(), codes = Object.keys(at);
      const pre = presetCodes();
      if (pre.length) add('Class mapping', S.mappingConfirmed ? 'pass' : 'warn', 'Code names assumed from the ESA WorldCover preset', (declaresWorldCover() ? 'The file points to ESA WorldCover, so its codes were named by the preset' : 'You asked for the preset') + ': ' + sortCodes(pre).map(showCode).join(', ') + '. The page cannot check that the map uses these codes this way. Correct any name that is wrong in step 4.');
      const unm = codes.filter((c) => !S.mapping[c]);
      add('Class mapping', unm.length ? 'fail' : 'pass', unm.length ? unm.length + ' map class' + (unm.length > 1 ? 'es' : '') + ' at the points without a reference class' : 'Every map class at the points is mapped', unm.length ? sortCodes(unm).map(showCode).join(', ') + '. Choose a class, keep it apart, or exclude it (step 4).' : '');
      const viaPreset = codes.filter((c) => S.mapHow[c] === 'preset');
      if (viaPreset.length) add('Class mapping', S.mappingConfirmed ? 'pass' : 'warn', viaPreset.length + ' matched through a preset name', sortCodes(viaPreset).map((c) => 'map class ' + c + ', named ' + S.codeNames[c] + ' by the preset, and the labels named ' + S.mapping[c]).join('; ') + '.');
      const sug = codes.filter((c) => S.mapHow[c] === 'suggested');
      if (sug.length) add('Class mapping', S.mappingConfirmed ? 'pass' : 'warn', sug.length + ' matched by suggestion, names differ', sortCodes(sug).map((c) => 'map class ' + showCode(c) + ' and the labels named ' + S.mapping[c]).join('; ') + '.');
      const used = new Set(codes.map((c) => S.mapping[c]).filter((t) => t && t !== KEEP && t !== EXCLUDE));
      const lonely = S.refClasses.filter((r) => !used.has(r));
      if (lonely.length) add('Class mapping', 'warn', lonely.length + ' reference class' + (lonely.length > 1 ? 'es' : '') + ' with no map class', lonely.join(', ') + '. The map never shows ' + (lonely.length > 1 ? 'them' : 'it') + ' at the points, so every such label counts as a map error.');
      const merged = Array.from(used).map((t) => [t, codes.filter((c) => S.mapping[c] === t)]).filter((x) => x[1].length > 1);
      if (merged.length) add('Class mapping', 'warn', merged.length + ' merged class' + (merged.length > 1 ? 'es' : ''), merged.map(([t, cs]) => sortCodes(cs).map(showCode).join(' + ') + ' → ' + t).join('; '));
      const clash = codes.filter((c) => S.mapping[c] === KEEP && S.refClasses.includes(className(c)));
      if (clash.length) add('Class mapping', 'warn', clash.length + ' kept class' + (clash.length > 1 ? 'es' : '') + ' with the name of a reference class', sortCodes(clash).map((c) => showCode(c) + ' is reported as "' + className(c) + RP.KEEP_SUFFIX + '"').join('; ') + ', so it stays apart from the reference class of the same name.');
      const exc = codes.filter((c) => S.mapping[c] === EXCLUDE);
      if (exc.length) add('Class mapping', 'warn', exc.length + ' map class' + (exc.length > 1 ? 'es' : '') + ' excluded', sortCodes(exc).map((c) => showCode(c) + ' (' + at[c] + ' points)').join(', '));
      if (!unm.length) add('Class mapping', S.mappingConfirmed ? 'pass' : (S.visited.has(3) ? 'fail' : 'pend'), S.mappingConfirmed ? 'Mapping confirmed by you' : 'Confirm the class mapping', S.mappingConfirmed ? '' : 'Read the table in step 4 and confirm it.');
    }

    if (!S.design) add('Sampling design', S.visited.has(4) ? 'fail' : 'pend', 'Choose the sampling design', 'Step 5.');
    else if (S.design === 'srs') add('Sampling design', 'pass', S.sampling && S.sampling.obj.design.type === 'systematic' ? 'Systematic, counted as simple random' : 'Simple random or unknown', 'Every point counts the same.' + (S.designFrom === 'record' ? ' Set from the sampling record.' : ''));
    else {
      add('Sampling design', 'pass', 'Stratified random by map class', 'Each map class is weighted by its area.' + (S.designFrom === 'record' ? ' Set from the sampling record.' : ''));
      const A = effectiveAreas(), at = codesAtPoints();
      const need = Object.keys(at).filter((c) => S.mapping[c] !== EXCLUDE);
      if (S.areasState === 'running') add('Sampling design', 'pend', 'Measuring the class areas', '');
      else if (!A) add('Sampling design', 'fail', S.areasState === 'toolarge' ? 'Map too large to count, type the areas' : S.areasState === 'error' ? 'Class areas failed' : 'Class areas missing', S.areasState === 'error' ? S.areasMsg : S.areaSource === 'typed' ? 'Type the area of each map class in step 5' + (S.areasState === 'toolarge' && canOvr() ? ', or build overviews there and measure them.' : '.') : S.areaSource === 'record' ? 'The sampling record holds no class areas. Measure or type them in step 5.' : 'Measure them in step 5.');
      else {
        const miss = need.filter((c) => !(A.byCode[c] > 0));
        add('Sampling design', miss.length ? 'fail' : A.approximate ? 'warn' : 'pass', miss.length ? 'No area for ' + sortCodes(miss).map(showCode).join(', ') : 'Class areas: ' + A.level, miss.length ? 'Every map class with points needs an area.' + (A.fromRecord ? ' The sampling record has no stratum with this code: measure the areas on the map instead (step 5).' : '') : A.fromRecord ? (A.approximate ? 'From the sampling record, which marks them as an approximation.' : 'From the sampling record. You can measure or type them instead in step 5.') : A.approximate ? 'An approximation: the classes were counted on a reduced copy of the map.' : A.unit === 'typed' ? 'Typed by you.' : '');
        if (S.mapCrs && S.mapCrs.units === 'degree' && A.unit !== 'typed' && !A.fromRecord) add('Sampling design', 'warn', 'Map in degrees', S.map.kind === 'raster' ? 'Pixel areas follow the latitude of each row.' : 'Polygon areas were measured in an equal-area projection.');
        if (S.overlapShare > 0 && A.unit !== 'typed' && !A.fromRecord) add('Sampling design', 'warn', 'Polygons overlap', 'About ' + (100 * S.overlapShare < 0.1 ? 'less than 0.1' : (100 * S.overlapShare).toFixed(1)) + ' % of ' + MC.OVERLAP_PROBE_N + ' test locations on the map lie on more than one polygon. Overlapping ground is counted once for each polygon, so the class areas and the weights are too large there.');
        /* counted on the points each interpreter can use, as the report does: 1 point leaves the intervals that draw on the class
           not estimable, none leaves that part of the map out of the estimates */
        const tot = Object.keys(A.byCode).filter((c) => S.mapping[c] !== EXCLUDE).reduce((a, c) => a + A.byCode[c], 0);
        const thinC = {}, emptyC = {}, put = (o, c, who) => (o[c] = o[c] || []).push(who);
        for (const u of usable()) {
          for (const c of need) if (u.n[c] > 0 && u.n[c] < PV.accuracy.MIN_STRATUM_N) put(thinC, c, u.interp);
          for (const c of Object.keys(A.byCode)) if (!u.n[c] && S.mapping[c] !== EXCLUDE && A.byCode[c] > 0) put(emptyC, c, u.interp);
        }
        const who = (list) => (S.labels.length > 1 && list.length < S.labels.length ? ' for ' + list.join(', ') : '');
        const thin = sortCodes(Object.keys(thinC)), empty = sortCodes(Object.keys(emptyC));
        if (thin.length) add('Sampling design', 'warn', plural(thin.length, 'map class', 'map classes') + ' with 1 labelled point', thin.map((c) => showCode(c) + who(thinC[c])).join(', ') + '. A confidence interval needs at least ' + PV.accuracy.MIN_STRATUM_N + ' points in every map class, so the report shows the overall accuracy, and the figures that draw on these classes, without one.');
        if (empty.length) add('Sampling design', 'warn', plural(empty.length, 'map class', 'map classes') + ' without labelled points', empty.map((c) => showCode(c) + ' (' + (100 * A.byCode[c] / tot).toFixed(2) + ' % of the map)' + who(emptyC[c])).join(', ') + '. The estimates describe the rest of the map, and the report says how much of it.');
      }
    }
    PV.guide.ledger(GPAGE).forEach((c) => add(c.g, c.st, c.t, c.d));
    return C;
  }
  const blocking = () => checks().some((c) => c.st === 'fail' || c.st === 'pend');
  function renderChecks() {
    saveSoon();                                            // what the user set is kept in this browser (see below)
    let g = '';
    $('checkList').innerHTML = checks().map((c) => {
      const head = c.g !== g ? '<div class="ckgroup">' + c.g + '</div>' : ''; g = c.g;
      const ic = { pass: '✓', warn: '!', fail: '✕', pend: '·' }[c.st];
      return head + '<div class="ck ' + c.st + '"><span class="ic" aria-label="' + c.st + '">' + ic + '</span><div class="t"><b>' + esc(c.t) + '</b>' + (c.d ? '<div class="d">' + esc(c.d) + '</div>' : '') + '</div></div>';
    }).join('');
  }

  /* ---------------------------------------------- the work kept in this browser ----------------------------------------------
     From the moment a map or a file of step 2 is open, what the user set is written to this browser after every change
     (js/session.js): the files by name and checksum, the coordinate system and axis choices, the class names and the
     mapping with its confirmation, the design and the source of the areas, and the warnings that were accepted. The
     files are not kept, except labels made here (Resolve disagreements), which no file holds. The decisions of
     Resolve were already kept (js/ai_judge.js): they return as soon as the same labels files are open. */
  const fileId = (M) => ({ sha256: M.sha256, size: M.size, fingerprint: M.kind === 'raster' ? M.R.fingerprint : null });
  const notTheFile = (got, want, what) => (want.builtFrom && got === want.builtFrom ? got + ' is the file the copy was made from. Open the copy with overviews, ' + want.name + (want.builtSaved === 'file' ? ', from the folder you saved it in.' : ', which the browser saved to your downloads.')
    : got + ' is not the ' + what + ' of the saved session' + (got === want.name ? ': it has the same name but other contents.' : '. Open ' + want.name + '.'));
  const userCrs = (c) => (c && /set by you/.test(c.source || '') ? { code: c.code || null, def: c.def || null, name: c.name || '', units: c.units || '', source: c.source } : null);
  const ROLE = { labels: 'Labels', record: 'Project record', sampling: 'Sampling record', points: 'Sample points' };
  const MADE_MAX = 400000;                                  // characters of labels made here that a session keeps
  function sessionFiles() {
    const one = (role, x) => { const o = { role, name: x.name, size: x.size, sha256: x.sha256 }, t = SES.made[x.sha256]; if (t != null) { if (t.length <= MADE_MAX) o.text = t; else o.made = true; } return o; };   // made: made here, too long to keep
    return S.labels.map((L) => one('labels', L)).concat(S.records.map((r) => one('record', r)), S.sampling ? [one('sampling', S.sampling)] : [], S.samplingPts ? [one('points', S.samplingPts)] : []);
  }
  function saveSession() {
    const M = S.map, files = sessionFiles();
    if (SES.resume || S.mapBusy || (!M && !files.length)) return;   // nothing to keep yet, or a session is still coming back
    SES.wf = SS.folder(SES.wf);
    const data = {
      v: 1, app_version: PV.VERSION, step: S.step, visited: Array.from(S.visited),
      map: !M ? null : M.source ? { kind: 'ready', name: M.name }
        : { kind: 'file', name: M.name, size: M.size, sha256: M.sha256 == null ? null : M.sha256, type: M.kind, fingerprint: M.kind === 'raster' ? M.R.fingerprint : null, layer: M.layer || null, classField: M.classField || null,
          contentSha: /^[0-9a-f]{64}$/.test(M.contentSha || '') && M.builtFrom ? M.contentSha : null, builtFrom: M.builtFrom || null, builtSaved: M.builtSaved || null },
      mapCrs: userCrs(S.mapCrs), files,
      pointsCrsUser: S.pointsCrsUser || null, swapUser: S.swapUser,
      codeNames: S.codeNames, nameSrc: S.nameSrc, namesFrom: S.namesFrom, presetOn: S.presetOn, recNames: S.recNames,
      mapping: S.mapping, mapHow: S.mapHow, mappingConfirmed: S.mappingConfirmed, reviewed: S.reviewed,
      design: S.design, designFrom: S.designFrom, areaSource: S.areaSource, typed: S.typed, areasMeasured: !!S.areas, warnAck: S.warnAck
    };
    const n = people().length;
    if (!SS.put(PAGE, { id: SES.id, updated: new Date().toISOString(), title: M ? M.name : files[0].name, step: S.step, sub: n ? plural(n, 'interpreter') : S.labels.length ? 'decided labels' : 'no labels yet', wf: SES.wf || undefined, data })) return false;   // false: the browser could not keep it
    SS.claim(PAGE, SES.id);                                   // one tab per session (js/session.js)
    /* the handles of the files kept now. While several files are read, one save can come before a file is in its place: the
       set of files says then that there is more to write */
    const h = {}; files.forEach((x) => { if (SES.handles.files[x.sha256]) h[x.sha256] = SES.handles.files[x.sha256]; });
    const keys = Object.keys(h).sort().join();
    if (SES.hDirty || keys !== SES.hKeys) {
      SES.hDirty = false; SES.hKeys = keys;
      SS.saveHandles(PAGE, SES.id, { map: SES.handles.map, files: h });
    }
  }
  const saveSoon = () => { clearTimeout(SES.t); SES.t = setTimeout(saveSession, SES.hDirty ? 0 : 400); };   // at once when a file came with a new handle: it is written well before a reload can come
  window.addEventListener('pagehide', () => { clearTimeout(SES.t); saveSession(); });
  /* leaving the page asks first from the moment a file is open: a reload closes the files, and "Continue where you left
     off" has to open them again */
  const leaveWhy = () => (S.map || S.labels.length || S.sampling || S.samplingPts ? 'work' : '');
  let leaving = false;                                      // Finish with the files of the final report saved: no question
  window.addEventListener('beforeunload', (e) => { if (leaveWhy() && !leaving) { e.preventDefault(); e.returnValue = ''; } });
  /* the files of step 6 saved: the final report (not a draft), every file of Download all, and nothing changed since. The
     tables CSV, without the moment it was made, names the report: a new drawing of the step with the same files keeps the mark */
  const DONE = { sig: '', keys: new Set() };
  const reportSig = () => (S.model && S.html ? RP.tablesCsv(S.model).replace(/^meta,,report,generated_utc,.*$/m, '') + (people().length > 1 ? RP.disagreementsCsv(S.model) : '') : '');
  function reportSaved() {
    if (!S.model || !S.html || isDraft() || !DONE.sig || DONE.sig !== reportSig()) return false;
    return ['html', 'md', 'csv'].concat(people().length > 1 ? ['dis'] : []).every((k) => DONE.keys.has(k));
  }

  /* "Continue": the session e comes back. The click is what lets the browser ask to read the remembered files. */
  async function resumeStart(e) {
    const RS = (SES.resume = { id: e.id, data: e.data, got: {}, staged: new Map(), msg: '', busy: '', handles: null, filesIn: false, running: false, triedReady: false, asking: false });
    SES.wf = e.wf || null;
    try {
      S.step = 0; rerender();
      RS.handles = await SS.loadHandles(PAGE, e.id);
      if (SES.resume !== RS) return;
      await resumeOpen();
    } catch (err) { resumeBroken(RS, err); }
  }
  /* a saved session this page cannot read (damaged): it is dropped, and the page goes on with what is open */
  function resumeBroken(RS, err) {
    console.warn('saved session', err);
    if (SES.resume !== RS) return;
    SES.resume = null; rerender();
    PV.toast('This saved session cannot be read. Forget it under "Saved in this browser".', 7000);
  }
  const stagedAll = (RS) => RS.data.files.every((x) => x.text != null || RS.staged.has(x.sha256));
  /* The remembered files, as far as the browser lets the page read them. The browser asks about each file, and asking
     needs a click that is a few seconds old at most: every question is put here, at once, before any file is read. */
  async function resumeOpen() {
    const RS = SES.resume; if (!RS || RS.asking) return;
    const d = RS.data, h = RS.handles || {}, ask = [];
    if (h.map && !RS.got.map && d.map && d.map.kind === 'file') ask.push({ h: h.map, map: true });
    for (const x of d.files) { const hd = h.files && h.files[x.sha256]; if (hd && x.text == null && !RS.staged.has(x.sha256)) ask.push({ h: hd }); }
    if (!ask.length) { await resumeTry(); return; }
    RS.asking = true; RS.msg = ''; RS.busy = 'Opening the remembered files…'; rerender();
    let rs;
    try { rs = await SS.openHandles(ask.map((a) => a.h)); } finally { RS.asking = false; RS.busy = ''; }
    if (SES.resume !== RS) return;
    const got = [];
    for (let i = 0; i < ask.length; i++) {
      if (!rs[i].file) continue;
      if (ask[i].map) { await openMap(rs[i].file, { handle: ask[i].h }); if (SES.resume !== RS) return; }
      else got.push({ file: rs[i].file, handle: ask[i].h });
    }
    const mapMsg = RS.msg;                                    // what openMap said about the map
    if (got.length) await addLabelFiles(got); else await resumeTry();
    /* said last, so that the files that did come back do not take the message away */
    const msg = [mapMsg, SES.resume === RS ? RS.msg : '', SS.handlesMsg(rs.filter((r) => !r.file))].filter((t, i, a) => t && a.indexOf(t) === i).join(' ');
    if (SES.resume === RS && msg !== RS.msg) { RS.msg = msg; rerender(); }
  }
  /* files chosen while a session is coming back: each must be one of its files, by its SHA-256 */
  /* files that step 2 leaves out without an error are no error while a session comes back either: a project file of the
     labelling page (it lies between the record and the sampling record in a folder, so a selection takes it along), and
     the points file for interpreters when the session has the full points file */
  async function notNeeded(file, RS) {
    try {
      if (/\.json$/i.test(file.name) && file.size < 5e6) { const o = JSON.parse(await file.text()); return !!o && o.kind === 'point-verification-project'; }
      if (/\.csv$/i.test(file.name) && RS.data.files.some((q) => q.role === 'points')) {
        const f = (await file.slice(0, 4000).text()).split(/\r?\n/)[0].toLowerCase().split(/[,;\t]/).map((v) => v.trim().replace(/^"|"$/g, ''));
        return !f.includes('label') && !f.includes('stratum_code') && ['point_id', 'x', 'y', 'backup'].every((k) => f.includes(k));
      }
    } catch (e) { /* not such a file: said like any other */ }
    return false;
  }
  async function resumeFiles(list) {
    const RS = SES.resume; if (!RS) return;
    const bad = [];
    for (const it of list) {
      let sha = '', unread = false;
      try { sha = await PV.sha256(await PV.readAgain(it.file, it.handle, (f) => f.arrayBuffer())); } catch (e) { sha = ''; unread = PV.unreadable(e); }
      const x = RS.data.files.find((q) => q.sha256 === sha && q.text == null);
      if (x) RS.staged.set(sha, it);
      else if (!unread && await notNeeded(it.file, RS)) continue;      // left out in step 2 without an error: here too
      else bad.push(unread ? it.file.name + ' could not be read just now. Choose it again.'
        : RS.data.files.some((q) => q.name === it.file.name) ? it.file.name + ' has the same name as a file of the saved session but other contents.' : it.file.name + ' is not a file of the saved session.');
    }
    if (SES.resume !== RS) return;
    RS.msg = bad.join(' ');
    await resumeTry();
  }
  /* while files of the session are missing, the page shows the step of the next one (the step that is open stays if it
     waits for a file itself) */
  function stepOfMissing(RS) {
    const needMap = !!RS.data.map && RS.data.map.kind === 'file' && !RS.got.map, needFiles = !stagedAll(RS);
    if ((S.step === 0 && needMap) || (S.step === 1 && needFiles)) return;
    if (needMap) S.step = 0; else if (needFiles) S.step = 1;
  }
  /* called whenever a file of the session arrived: once all are here, they go in together in the saved order */
  async function resumeTry() { const RS = SES.resume; if (!RS) return; try { await resumeSteps(RS); } catch (err) { resumeBroken(RS, err); } }
  async function resumeSteps(RS) {
    if (RS.running) return;
    const d = RS.data;
    if (!stagedAll(RS)) { stepOfMissing(RS); rerender(); return; }
    RS.running = true;
    try {
      if (!RS.filesIn && d.files.length) {
        RS.busy = 'Reading the files…'; rerender();
        await addFilesNow(d.files.map((x) => (x.text != null ? { file: new File([x.text], x.name, { type: 'text/csv' }), handle: null, made: true } : RS.staged.get(x.sha256))), {});
        if (SES.resume !== RS) return;
      }
      RS.filesIn = true; RS.busy = '';
      if (d.map && !S.map) {                                 // the map is still missing
        if (d.map.kind === 'ready' && !RS.triedReady && PV.lcpanel && PV.lcpanel.recSource(S)) { RS.triedReady = true; S.step = 0; rerender(); PV.lcpanel.loadRecordMap(); }   // built again from the sampling record; useMap() comes back here
        else { stepOfMissing(RS); rerender(); }
        return;
      }
      await resumeFinish(RS);
    } finally { RS.running = false; }
  }
  /* everything is open: the choices of the user go back in, in the order the page itself would make them */
  async function resumeFinish(RS) {
    const d = RS.data, M = S.map;
    if (M) {
      RS.busy = 'Reading the map class at the points…'; rerender();
      if (M.kind === 'vector' && d.map.classField && M.fields.includes(d.map.classField)) M.classField = d.map.classField;
      if (!M.source && d.mapCrs) S.mapCrs = d.mapCrs;
      if (!M.source && M.kind === 'raster' && d.map.contentSha && !M.contentSha) { M.contentSha = d.map.contentSha; M.builtFrom = d.map.builtFrom || null; M.builtSaved = d.map.builtSaved || ''; }   // a copy with overviews built here
    }
    S.pointsCrsUser = d.pointsCrsUser || null; S.swapUser = d.swapUser == null ? null : !!d.swapUser;
    if (S.labels.length) derive();
    if (M) {
      await ensureContentSha();
      while (S.map === M && M.shaBusy) await new Promise((r) => setTimeout(r, 60));
      if (SES.resume !== RS) return;
      if (S.labels.length) await runSample();
      if (SES.resume !== RS) return;
    }
    S.design = d.design || ''; S.designFrom = d.designFrom || ''; S.areaSource = d.areaSource || 'computed'; S.typed = Object.assign({}, d.typed);
    if (M && S.mapCrs && d.areasMeasured) { RS.busy = 'Measuring the class areas…'; await computeAreas(); S.areaSource = S.areasState === 'toolarge' ? 'typed' : d.areaSource || 'computed'; }
    if (SES.resume !== RS) return;
    /* a session saved before the map class was read at the points holds no names and no matches: the ones the page made
       just now (names of the sampling record, matches by name) stay, as in a visit without a reload */
    const had = Object.keys(d.mapping || {}).length > 0 || Object.keys(d.codeNames || {}).length > 0;
    if (S.sample.state === 'done' && had) {
      S.codeNames = Object.assign({}, d.codeNames); S.nameSrc = Object.assign({}, d.nameSrc); S.namesFrom = d.namesFrom || ''; S.presetOn = !!d.presetOn; S.recNames = d.recNames || 'auto';
      const ok = (t) => t === KEEP || t === EXCLUDE || S.refClasses.includes(t);
      S.mapping = {}; S.mapHow = {};
      for (const c of allCodes()) { const t = (d.mapping || {})[c]; S.mapping[c] = t && ok(t) ? t : ''; S.mapHow[c] = S.mapping[c] ? (d.mapHow || {})[c] || '' : ''; }
      S.reviewed = Object.assign({}, d.reviewed);
      S.mappingConfirmed = !!d.mappingConfirmed && Object.keys(codesAtPoints()).every((c) => S.mapping[c]);
    }
    S.warnAck = d.warnAck || ''; S.model = null; S.html = '';
    S.labelsErr = ''; S.labelsNote = ''; S.labelsSel = null;
    const mine = await SS.claim(PAGE, RS.id);                 // false: another tab works on this session
    if (SES.resume !== RS) return;
    if (mine) SES.id = RS.id; else SES.hDirty = true;
    SES.resume = null;
    S.visited = new Set((d.visited || []).concat([0])); S.step = Math.max(0, Math.min(STEPS.length - 1, Math.floor(+d.step) || 0));
    rerender();
    PV.toast(mine ? 'Everything is restored.' : 'Everything is restored. This session is open in another tab too: this tab saves its own copy.', mine ? 4000 : 9000);
  }
  /* the session that was coming back is left as it is saved; the page goes on with what is open */
  function resumeStop() { SES.resume = null; }
  /* another work folder was chosen (js/workfolder.js): this comparison stays with its own folder, and the page starts clean */
  function cleanPage() {
    token++; clearTimeout(SES.t); resumeStop(); confirmed = null;
    const seq = S.mapSeq + 1;
    Object.assign(S, fresh(), { mapSeq: seq }); Object.assign(SES, freshSes()); Object.assign(DONE, { sig: '', keys: new Set() });
    PV.guide.clearSkipped(GPAGE);
    if (PV.lcpanel) PV.lcpanel.clearCompare();
    if (PV.aiJudge) PV.aiJudge.clean();                     // closes "Resolve disagreements"; the decisions are saved with their labels files
    S.step = 0; rerender();
  }
  PV.workfolder.page({
    busy: () => (S.mapBusy || filesBusy || S.sample.state === 'running' || (PV.aiJudge && PV.aiJudge.busy()) || (SES.resume && SES.resume.busy) ? 'a file is still being read' : PV.aiJudge && PV.aiJudge.state().phase === 'running' ? 'the second look of the AI is still running' : ''),
    lost: () => {
      if (!SES.resume && sessionFiles().some((x) => x.made)) return 'The labels you decided in Resolve are too long for this browser to keep. If you change the folder now, open the file you downloaded again when you come back.';
      return saveSession() === false ? 'This browser cannot keep the comparison that is open (its storage is full or blocked). If you change the folder now, it is lost. Save its files first.' : '';
    }
  });
  SS.onFolder({
    wf: () => SES.wf, set: (wf) => { SES.wf = S.map || SES.resume || sessionFiles().length ? wf : null; saveSoon(); },
    aside: () => { clearTimeout(SES.t); const d = SES.resume && SES.resume.data, f = d ? d.map || d.files[0] : S.map || sessionFiles()[0]; saveSession(); return f ? 'The comparison of ' + f.name : ''; },
    clean: cleanPage
  });
  document.addEventListener('pv-workfolder', () => { if (S.step === 0 && !S.map && !S.mapBusy && !SES.resume && !sessionFiles().length) rerender(); });      // the saved comparison of this folder first
  /* the top of a step: the bar of a session that is coming back, or the card of a saved one while nothing is open */
  function sessTop() {
    const RS = SES.resume;
    if (RS) {
      const d = RS.data, items = [];
      if (d.map) items.push({ label: 'Map', name: d.map.name, ok: !!RS.got.map || (d.map.kind === 'ready' && !!S.map), auto: d.map.kind === 'ready',
        where: d.map.kind === 'ready' ? 'built again from the sampling record' : d.map.builtFrom ? 'in step 1 (the copy with overviews, ' + (d.map.builtSaved === 'file' ? 'where you saved it)' : 'saved to your downloads)') : 'in step 1',
        okText: d.map.kind === 'file' && !d.map.sha256 ? 'open, checked by its grid and size' : 'open' });
      d.files.forEach((x) => items.push({ label: ROLE[x.role] || 'File', name: x.name, ok: x.text != null || RS.staged.has(x.sha256), where: x.made ? 'in step 2 (the decided labels, as you downloaded them in Resolve)' : 'in step 2', okText: x.text != null ? 'made here, kept in this browser' : 'open' }));
      const h = RS.handles || {};
      return SS.barHtml({ title: 'Continue the saved comparison.', items, busy: RS.busy, msg: RS.msg,
        canOpen: !!((h.map && !RS.got.map && d.map && d.map.kind === 'file') || d.files.some((x) => x.text == null && !RS.staged.has(x.sha256) && h.files && h.files[x.sha256])) });
    }
    return S.step === 0 && !S.map && !S.mapBusy && !sessionFiles().length ? SS.cardHtml(PAGE, 'the labels you decided in Resolve') : '';
  }
  function wireSess() {
    SS.wireCard(PAGE, resumeStart, rerender);
    const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
    on('sessOpen', () => resumeOpen());
    on('sessStop', () => { resumeStop(); rerender(); });
  }

  /* ---------------------------------------------- rendering ---------------------------------------------- */
  function renderStep() {
    S.visited.add(S.step); drawn++;
    const G = guideSpecs();
    $('stepList').innerHTML = STEPS.map((n, i) => {
      const sk = PV.guide.isSkipped(GPAGE, i);
      return '<li><button class="' + (i === S.step ? 'cur ' : '') + (S.visited.has(i) && i !== S.step ? 'done' : '') + (sk ? ' skipped' : '') + '" data-step="' + i + '">' +
        PV.guide.stepLabel(n, G[i].status, { skipped: sk, extra: i === 4 && S.designFrom === 'record' ? 'from sampling record' : '' }) + '</button></li>';
    }).join('');
    if ($('stepLegend')) $('stepLegend').innerHTML = PV.guide.legend();
    $('stepList').querySelectorAll('[data-step]').forEach((b) => (b.onclick = () => { S.step = +b.dataset.step; renderStep(); }));
    /* one primary button per step. Continue is plain: in step 1 until a map is open and while the card of a ready map asks to load it;
       in step 2 until labels are open; in step 4 until the mapping is confirmed; in step 5 while the class areas wait to be measured */
    const fwPlain = (S.step === 0 && (!S.map || (PV.lcpanel && PV.lcpanel.cardShown(S)))) || (S.step === 1 && !S.labels.length) || (S.step === 3 && !S.mappingConfirmed) ||
      (S.step === 4 && S.design === 'strat' && S.areaSource === 'computed' && !S.areas);
    $('stepBody').innerHTML = BODY[S.step]() + '<div class="foot">' + (S.step > 0 ? '<button class="btn" id="bk">Back</button>' : '') + (S.step < 5 ? '<button class="btn' + (fwPlain ? '' : ' pri') + '" id="fw">Continue</button>' : PV.layout ? PV.layout.finish(reportSaved()) : '') + '</div>';
    if ($('bk')) $('bk').onclick = () => { S.step--; renderStep(); };
    if ($('fw')) $('fw').onclick = () => { S.step++; renderStep(); };
    /* Finish: the start page. With the files of the final report saved it leaves without the question of the browser */
    if ($('fin')) $('fin').onclick = () => { if (reportSaved()) leaving = true; location.href = 'index.html'; };
    /* the "What goes here" box opens the step, under its heading and introduction; it is drawn closed while a saved session
       waits (its card, or the bar of one coming back), so the button that opens the files stays in view */
    const top = sessTop();
    const lead = $('stepBody').querySelector('h2 + p.sub') || $('stepBody').querySelector('h2');
    if (lead) lead.insertAdjacentHTML('afterend', PV.guide.box(Object.assign({ page: GPAGE, step: S.step, name: STEPS[S.step], shut: !!top }, G[S.step])));
    $('stepBody').insertAdjacentHTML('afterbegin', top);   // the card of a saved session, or the bar of one that is coming back
    if (PV.layout) { PV.layout.markFinish(reportSaved()); PV.layout.tables($('stepBody')); }
    wireSess();
    (WIRE[S.step] || (() => {}))();
    renderChecks();
    window.scrollTo(0, 0);
  }
  const rerender = () => renderStep();
  /* cands (optional): systems to pick from a drop-down, from PV.crs.candidates. With them, an unknown system opens the
     edit box at once, as step 3 of index.html does for points that do not state their system. */
  function crsRow(c, id, cands, fixed) {   // fixed: the system of a ready land cover map comes with the map, so it cannot be changed
    const head = !c ? '<div class="crsrow"><b>not set</b> <span class="src assumed">unknown</span><button class="btn sm" data-chg="' + id + '">Set</button></div>'
      : '<div class="crsrow"><b>' + esc(c.code ? PV.crs.label(c) : c.name) + '</b> ' + (c.code ? esc(c.name) : '') + ' <span class="src' + (/set by you/.test(c.source) ? ' assumed' : '') + '">' + esc(c.source) + '</span>' + (fixed ? '' : '<button class="btn sm" data-chg="' + id + '">Change</button>') + '</div>';
    if (c && fixed) return head;
    const pick = cands && cands.length ? '<div class="row" style="margin-top:6px"><label class="muted" for="pk-' + id + '">Same as the map</label><select class="inp" style="flex:1" id="pk-' + id + '"><option value="">Choose a coordinate system</option>' +
      cands.map((e, i) => '<option value="' + i + '">' + esc(e.text) + '</option>').join('') + '</select></div>' : '';
    return head + '<div class="edit' + (pick && !c ? '' : ' hidden') + '" id="ed-' + id + '">' + pick + '<div class="muted"' + (pick ? ' style="margin-top:6px"' : '') + '>EPSG code, WKT or PROJ text. The text of a .prj file works too.</div>' +
      '<div class="row" style="margin-top:6px"><input class="inp" style="flex:1" id="in-' + id + '" placeholder="EPSG:32635"><button class="btn sm" id="ap-' + id + '">Apply</button></div><div class="err" id="er-' + id + '"></div></div>';
  }
  function wireCrs(id, set, cands) {
    const b = document.querySelector('[data-chg="' + id + '"]'); if (!b) return;
    b.onclick = () => $('ed-' + id).classList.toggle('hidden');
    $('ap-' + id).onclick = () => { try { set(PV.crs.parseUser($('in-' + id).value)); rerender(); } catch (e) { $('er-' + id).textContent = e.message; } };
    const pk = $('pk-' + id);
    if (pk && cands) pk.onchange = () => { const en = cands[+pk.value]; if (pk.value !== '' && en) { set(Object.assign({}, en.crs, { source: 'set by you, from ' + en.from })); rerender(); } };
  }
  /* systems the points can take from an open file: the map of step 1 (see crsCandidates in js/app.js) */
  const pointsCrsCands = () => (S.map && S.mapCrs ? PV.crs.candidates([{ crs: S.mapCrs, from: S.map.name }]) : []);
  const sizeText = (b) => (b == null ? '' : b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : b >= 1e3 ? (b / 1e3).toFixed(1) + ' kB' : b + ' B');
  const swatch = (code) => { const c = S.map && S.map.palette && S.map.palette[code]; return c ? '<i class="sw" style="background:' + c + '"></i>' : ''; };

  const BODY = [
    /* 1 map */
    () => {
      const M = S.map;
      const LP = PV.lcpanel;                              // the ready land cover map of a sampling record (js/lcpanel.js)
      let h = '<h2>Classified map</h2><p class="sub muted">The map you want to assess: a GeoTIFF whose pixel values are class codes, or polygons with a class field (GeoJSON, zipped Shapefile, GeoPackage). It stays on your computer.</p>' +
        (LP ? LP.compareTop(S) : '') +
        '<div class="drop" id="mdrop"><label class="btn' + (M || (LP && LP.cardShown(S)) ? '' : ' pri') + '" for="mfile">Choose the map</label><input type="file" id="mfile" accept=".tif,.tiff,.geojson,.json,.zip,.gpkg" hidden>' +
        '<span class="muted">or drop the file here</span>' + (M ? '<span class="fn">' + esc(M.name) + '</span>' : '') + '</div>' + (LP ? LP.compareEntry(S) : '');
      if (S.mapBusy) h += '<div class="note">Reading the map…</div>';
      if (S.mapErr) h += '<div class="err">' + esc(S.mapErr) + '</div>';
      if (!M) return h;
      h += '<table class="kv"><tbody>';
      if (M.kind === 'raster') {
        const R = M.R;
        h += '<tr><td class="k">Kind</td><td>Raster, ' + R.W + ' × ' + R.H + ' px, ' + esc(R.dtype) + ', ' + esc(R.compression) + (R.tiled ? ', tiled ' + R.tileW + ' × ' + R.tileH : '') + '</td></tr>' +
          '<tr><td class="k">Pixel size</td><td class="num">' + esc(MC.pixelText(R.px, S.mapCrs)) + '</td></tr>' +
          '<tr><td class="k">NoData</td><td>' + PV.raster.nodataText(R.nodata, R.dtype) + '</td></tr>' +
          '<tr><td class="k">Overviews</td><td>' + (R.ovr.length ? R.ovr.length + ' level' + (R.ovr.length > 1 ? 's' : '') : 'none') + '</td></tr>' +
          '<tr><td class="k">Colour table</td><td>' + (M.hasPalette ? 'yes, used for the class colours' : 'none') + '</td></tr>';
      } else {
        h += '<tr><td class="k">Kind</td><td>Polygons, ' + esc(M.format) + ', ' + M.feats.length + ' features</td></tr>';
        if (M.layerNames && M.layerNames.length > 1) h += '<tr><td class="k">Layer</td><td><select class="inp" id="mlayer" aria-label="Layer">' + M.layerNames.map((l) => '<option' + (l === M.layer ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select></td></tr>';
        else if (M.layer) h += '<tr><td class="k">Layer</td><td>' + esc(M.layer) + '</td></tr>';
        h += '<tr><td class="k">Class field</td><td><select class="inp" id="mfield" aria-label="Class field"><option value="">choose…</option>' + M.fields.map((f) => '<option' + (f === M.classField ? ' selected' : '') + '>' + esc(f) + '</option>').join('') + '</select> <span class="muted">the field that holds the class of each polygon</span></td></tr>';
      }
      h += (M.source ? '<tr><td class="k">Source</td><td>' + esc(PV.landcover.summary(M.source)) + ', held in memory</td></tr><tr><td class="k">Licence</td><td>' + esc(PV.landcover.creditLine(M.source)) + '</td></tr>'
        : '<tr><td class="k">File</td><td>' + esc(M.name) + ', ' + sizeText(M.size) + (M.builtFrom ? ' <span class="muted">(' + esc(PV.overviews.copyLine(M)) + ')</span>' : '') + '</td></tr>') +
        '<tr><td class="k">Coordinate system</td><td>' + crsRow(S.mapCrs, 'm1', null, !!M.source) + '</td></tr></tbody></table>';
      /* a large raster without overviews: its classes cannot be counted and the report has no map figure (js/overviews.js) */
      const own = PV.levels && M.kind === 'raster' ? M.R.own : null;
      if (own && own.state !== 'none') h += PV.levels.lineHtml(M.R) + (own.state === 'ready' && canOvr() ? '<p class="muted" id="ovrLink">' + PV.overviews.linkHtml('map', true) + '</p>' : '');
      else if (needsOvr() && canOvr()) h += '<div class="note" id="ovrNote">This map is too large to count or draw without overviews. ' + PV.overviews.linkHtml('map', true) + '</div>';
      else if (needsOvr()) h += M.R.ovr.length   // a file the page cannot copy: the commands that keep the overviews inside the file
        ? '<div class="note" id="ovrNote">This map is too large to count or draw, and so are its overviews. Remove them and add new ones inside the file, then open it again:' + PV.help.cmd([PV.raster.ovrCmd('clean', S.map.name), PV.raster.ovrCmd('map', S.map.name)]) + '</div>'
        : '<div class="note" id="ovrNote">This map is too large to count or draw without overviews. Add them inside the file, then open it again:' + PV.help.cmd(PV.raster.ovrCmd('map', S.map.name)) + '</div>';
      return h;
    },
    /* 2 labels */
    () => {
      let h = '<h2>Reference labels</h2><p class="sub muted">The labels CSV of each interpreter, as exported by Point Verification. Add the matching project record (<code>*_record.json</code>) as well when you have it: it carries the seed, the class list and the coordinate system of the points. If the points were made with "Design a sample", add its sampling record (<code>*_sampling.json</code>) too.</p>' +
        '<div class="drop" id="ldrop"><label class="btn' + (S.labels.length ? '' : ' pri') + '" for="lfile">Choose labels and records</label><input type="file" id="lfile" accept=".csv,.json,.geojson" multiple hidden>' +
        '<span class="muted">several files at once, or drop them here</span></div>';
      h += selNote();
      let sp = '';
      if (S.sampling || S.samplingPts) {
        const R = S.sampling, P = S.samplingPts, o = R && R.obj, d = o && o.design;
        sp = '<h3 style="margin-top:22px">Sampling record</h3><table class="kv" id="sampTable"><thead><tr><th>File</th><th>What it says</th><th></th></tr></thead><tbody>' +
          (R ? '<tr><td><b>' + esc(R.name) + '</b></td><td>' + esc(DESIGN_TEXT[d.type] || d.type) + (d.allocation ? ', ' + esc(d.allocation) + ' allocation' : '') + (d.n_total != null ? ', ' + esc(d.n_total) + ' points planned' : '') + (o.seed != null ? ', seed ' + esc(o.seed) : '') +
            '<div class="muted">' + (DESIGN_OF[d.type] ? 'It set the sampling design of step 5' + (recordAreas() && d.type === 'stratified-random' ? ' and gives the class areas there' : '') + '. You can still change both.' : 'This page does not know this design; choose it yourself in step 5.') + '</div></td><td><button class="btn sm" data-rmsamp="record">Remove</button></td></tr>' : '') +
          (P ? '<tr><td><b>' + esc(P.name) + '</b></td><td>' + P.rows.size + ' points of the sample (' + esc(P.format) + '), ' + Array.from(P.rows.values()).filter((r) => r.backup).length + ' of them spare points<div class="muted">Used to check the point ids of the labels one by one. The labels themselves come from the labels CSV.</div></td><td><button class="btn sm" data-rmsamp="points">Remove</button></td></tr>' : '') +
          '</tbody></table>';
      }
      if (!S.labels.length) return h + sp;
      /* long file names that share their start show only the part that differs, the full name in a tooltip (#47) */
      const lShort = shortNames(S.labels.map((L) => L.name));
      const fnCell = (name, short) => '<td class="fn' + (short !== name && short.length <= 22 ? ' fn1' : '') + '"' + (short !== name ? ' title="' + esc(name) + '"' : '') + '>' + esc(short) + '</td>';   // a short part stays on one line
      /* the project record belongs to the labels file beside it: a tick is enough, with its name in the tooltip */
      const recCell = (L) => (L.record ? '<td class="rec" title="' + esc(L.record.name) + '"><span class="tag pass" role="img" aria-label="Record ' + esc(L.record.name) + '">✓<span class="w"> added</span></span></td>' : '<td class="rec"><span class="muted">' + (RP.isDecided(L.interp) ? 'not needed' : 'none') + '</span></td>');
      h += '<table class="kv itab"><thead><tr><th>Interpreter</th><th>Labels file</th><th class="r">Points</th><th class="r">With a class</th><th class="r">' + UNCLEAR + '</th><th class="r">No label</th><th>Project record</th><th></th></tr></thead><tbody>' +
        S.labels.map((L, i) => {
          const rows = Array.from(L.rows.values()), un = rows.filter((r) => !r.label).length, uc = rows.filter((r) => isUnclear(r.label)).length;
          return '<tr><td><b>' + esc(L.interp) + '</b></td>' + fnCell(L.name, lShort.get(L.name)) + '<td class="r num">' + rows.length + '</td><td class="r num">' + (rows.length - un - uc) + '</td><td class="r num">' + uc + '</td><td class="r num">' + un + '</td>' + recCell(L) + '<td><button class="btn sm" data-rm="' + i + '">Remove</button></td></tr>';
        }).join('') + '</tbody></table>' + (PV.aiJudge ? PV.aiJudge.line() : '') +   // "Interpreters disagree on N points. Resolve them" (js/ai_judge.js)
        '<table class="kv"><tbody><tr><td class="k">Coordinate system of the points</td><td>' + crsRow(S.pointsCrs, 'p2', pointsCrsCands()) + '</td></tr>' +
        '<tr><td class="k">Axis order</td><td><label class="tog" style="margin:0"><input type="checkbox" id="pswap"' + (S.swap ? ' checked' : '') + '> x and y are swapped in the file</label></td></tr>' +
        '<tr><td class="k">Classes</td><td>' + S.refClasses.map(esc).join(', ') + ' <span class="src">' + (S.recordClasses ? 'from the project record' : 'found in the labels') + '</span></td></tr></tbody></table>';
      return h + sp;
    },
    /* 3 map class at points */
    () => {
      let h = '<h2>Map class at the points</h2><p class="sub muted">Each reference point is moved into the coordinate system of the map and the class there is read: the pixel under the point, or the polygon that holds it. Points that get no map class are left out and listed.</p>';
      const K = S.sample;
      if (!S.map || !S.labels.length) return h + '<div class="note">Open a map (step 1) and labels (step 2) first.</div>';
      if (K.state === 'idle') return h + '<div class="note">Waiting for the coordinate systems' + (S.map.kind === 'vector' && !S.map.classField ? ' and the class field' : '') + '. See the checks on the right.</div>';
      if (K.state === 'running') return h + '<div class="note">Reading the map…<div class="prog"><i id="sprog"></i></div></div>';
      if (K.state === 'error') return h + '<div class="err">' + esc(K.msg) + '</div>';
      const cnt = (s) => K.pts.filter((p) => p.status === s);
      const out = cnt('outside'), nd = cnt('nodata'), np = cnt('nopolygon'), ok = cnt('ok');
      h += '<div class="crspair"><div class="crscard"><span class="muted">Points</span><b>' + esc(S.pointsCrs.code ? PV.crs.label(S.pointsCrs) : S.pointsCrs.name) + '</b>' + (S.pointsCrs.code ? esc(S.pointsCrs.name) : 'no EPSG code') + '</div><div class="arrow">' + (PV.crs.same(S.pointsCrs, S.mapCrs) ? 'same<br>system' : 'reprojected<br>→') + '</div><div class="crscard"><span class="muted">Map</span><b>' + esc(S.mapCrs.code ? PV.crs.label(S.mapCrs) : S.mapCrs.name) + '</b>' + (S.mapCrs.code ? esc(S.mapCrs.name) : 'no EPSG code') + '</div></div>';
      h += '<div class="mapwrap"><div class="map">' + mapSvg() + '<div class="legend"><span><i style="background:#2872fa"></i>has a map class</span><span><i style="background:#b3261e"></i>left out</span></div></div><div class="counts">' +
        '<div class="count"><div class="n num">' + ok.length + '</div><div class="muted">points with a map class</div></div>' +
        '<div class="count' + (out.length ? ' bad' : '') + '"><div class="n num">' + out.length + '</div><div class="muted">outside the map' + (out.length ? ': ' + esc(out.slice(0, 8).map((p) => p.id).join(', ')) + (out.length > 8 ? '…' : '') : '') + '</div></div>' +
        (S.map.kind === 'raster' || nd.length ? '<div class="count' + (nd.length ? ' bad' : '') + '"><div class="n num">' + nd.length + '</div><div class="muted">on NoData' + (nd.length ? ': ' + esc(nd.slice(0, 8).map((p) => p.id).join(', ')) : '') + '</div></div>' : '') +
        (S.map.kind === 'vector' ? '<div class="count' + (np.length ? ' bad' : '') + '"><div class="n num">' + np.length + '</div><div class="muted">on no polygon' + (np.length ? ': ' + esc(np.slice(0, 8).map((p) => p.id).join(', ')) : '') + '</div></div>' : '') + '</div></div>';
      const at = codesAtPoints();
      h += '<table class="kv"><thead><tr><th>Map class' + (Object.keys(at).some((c) => S.nameSrc[c] === 'record') ? ' <span class="src">names from the sampling record</span>' : '') + '</th><th class="r">Points</th></tr></thead><tbody>' + sortCodes(Object.keys(at)).map((c) => '<tr><td>' + swatch(c) + esc(showCode(c)) + '</td><td class="r num">' + at[c] + '</td></tr>').join('') + '</tbody></table>';
      return h;
    },
    /* 4 class mapping */
    () => {
      let h = '<h2>Class mapping</h2><p class="sub muted">Say which reference class each map class stands for. The page suggests a match when the names agree; check every row, because a wrong match here makes every number in the report wrong. Several map classes may share one reference class (they are merged). A map class can also be kept apart or excluded.</p>';
      if (S.sample.state !== 'done') return h + '<div class="note">The map class at the points is not read yet (step 3).</div>';
      const at = codesAtPoints(), codes = allCodes();
      const late = S.mappingConfirmed ? codes.filter((c) => !S.reviewed[c] && !at[c]) : [];     // map classes without points, found when the areas were measured after the confirmation
      if (S.mappingConfirmed) h += '<div class="note ok" id="mapOk"><b>✓ You have confirmed this mapping.</b> ' + (late.length ? 'Since then the class areas were measured, which added ' + (late.length === 1 ? 'map class ' : 'map classes ') + esc(late.map(showCode).join(', ')) + ' to the table. No point lies there, so no figure changes.' : 'Nothing in it has changed since, so there is nothing to press here.') + ' Go on with Continue.</div>';
      const isWc = codes.every((c) => MC.WORLDCOVER[c]);
      const recN = codes.some((c) => S.nameSrc[c] === 'record'), rn = recordNames(), canRec = !recN && codes.some((c) => rn[c]);
      h += '<div class="row" style="margin-bottom:10px"><span class="muted">Names of the map classes: ' + (recN ? 'from the sampling record ' + esc(S.sampling.name) + '. Check them and edit any that is wrong.' : S.presetOn ? 'taken from the ESA WorldCover preset (an assumption, the file does not hold them); edit them below if they are wrong.' : S.namesFrom ? esc(S.namesFrom) + ', edit them below if they are wrong.' : 'if the map stores codes, type their names below; a class is matched by its name.') + '</span>' + (canRec ? '<button class="btn sm" id="recnames">Use the names of the sampling record</button>' : '') + (isWc ? '<button class="btn sm" id="wcpreset">Use ESA WorldCover names</button>' : '') + '</div>';
      const opts = (cur) => '<option value="">choose…</option>' + S.refClasses.map((r) => '<option value="' + esc(r) + '"' + (cur === r ? ' selected' : '') + '>' + esc(r) + '</option>').join('') +
        '<option value="' + KEEP + '"' + (cur === KEEP ? ' selected' : '') + '>keep as its own class</option><option value="' + EXCLUDE + '"' + (cur === EXCLUDE ? ' selected' : '') + '>exclude these points</option>';
      h += '<table class="kv maptab"><thead><tr><th>Map class</th><th>Name on the map</th><th class="r">Points</th><th>Reference class</th><th>How it was matched</th></tr></thead><tbody>' +
        codes.map((c) => {
          const how = S.mapHow[c], t = S.mapping[c], ok = S.mappingConfirmed && !late.includes(c), cf = ok ? 'confirmed' : late.includes(c) ? 'not reviewed' : 'confirm', tg = ok ? 'pass' : 'warn';
          const msg = !t ? (at[c] ? '<span class="tag fail">choose a class</span>' : '<span class="muted">no points here, optional</span>')
            : how === 'name' ? '<span class="tag pass">same name</span>'
            : how === 'record' ? '<span class="tag pass">same name</span> <span class="src">from the sampling record</span>'
            : how === 'preset' ? '<span class="tag ' + tg + '">name from the preset, ' + cf + '</span><div class="muted">Map class ' + esc(c) + ' is named ' + esc(S.codeNames[c]) + ' by the ESA WorldCover preset, not by the file. Labels you named ' + esc(t) + ': matched by suggestion, ' + cf + '.</div>'
            : how === 'suggested' ? '<span class="tag ' + tg + '">suggested, names differ</span><div class="muted">Labels you named ' + esc(t) + ' and map class ' + esc(showCode(c)) + ': matched by suggestion, ' + cf + '.</div>'
            : '<span class="tag">chosen by you</span>';
          return '<tr' + (at[c] ? '' : ' class="nop"') + '><td>' + swatch(c) + '<b>' + esc(c) + '</b></td><td><input class="inp w" data-nm="' + esc(c) + '" aria-label="Name of map class ' + esc(c) + '" value="' + esc(S.codeNames[c] || '') + '" placeholder="' + (/^-?\d+$/.test(c) ? 'name' : 'same as the class') + '"></td>' +
            '<td class="r num">' + (at[c] || 0) + '</td><td><select class="inp" data-map="' + esc(c) + '" aria-label="Reference class for map class ' + esc(c) + '">' + opts(t) + '</select></td><td>' + msg + '</td></tr>';
        }).join('') + '</tbody></table>';
      const unm = Object.keys(at).filter((c) => !S.mapping[c]);
      if (!Object.keys(at).length) return h + '<div class="note">No point has a map class, so there is nothing to confirm. Check the coordinate systems in steps 1 and 2.</div>';
      h += '<div class="confirmrow"><button class="btn' + (S.mappingConfirmed ? '' : ' pri') + '" id="confirmMap"' + (unm.length ? ' disabled' : '') + '>' + (S.mappingConfirmed ? 'Mapping confirmed' : 'I have checked this mapping') + '</button>' +
        '<span class="muted">' + (unm.length ? 'Choose a reference class for every map class that has points.' : S.mappingConfirmed ? 'Changing a row asks you to confirm again.' : 'The report stays locked until you confirm.') + '</span></div>';
      return h;
    },
    /* 5 design */
    () => {
      let h = '<h2>Sampling design</h2><p class="sub muted">How the reference points were chosen decides how they are counted.</p>' +
        '<label class="dopt' + (S.design === 'srs' ? ' sel' : '') + '"><input type="radio" name="design" id="dsrs" value="srs"' + (S.design === 'srs' ? ' checked' : '') + '><div><b>Simple random, or unknown</b><span class="muted">The points were scattered at random over the whole map, or you do not know how they were chosen. Every point counts the same: accuracy is the share of points where map and reference agree. If the points were in fact chosen per map class, these numbers describe the sample, not the map.</span></div></label>' +
        '<label class="dopt' + (S.design === 'strat' ? ' sel' : '') + '"><input type="radio" name="design" id="dstrat" value="strat"' + (S.design === 'strat' ? ' checked' : '') + '><div><b>Stratified random by map class</b><span class="muted">A set number of points was drawn at random inside each map class, so small classes have more points than their share of the map. Each point is weighted by the area of its map class (Olofsson et al. 2014). The report then also estimates the area of each class.</span></div></label>';
      if (S.sampling) {
        const d = S.sampling.obj.design, tn = DESIGN_TEXT[d.type], want = DESIGN_OF[d.type];
        h += '<div class="note' + (want && S.design === want ? '' : ' warn') + '" id="dnote">' + (!want ? 'The sampling record ' + esc(S.sampling.name) + ' names a design this page does not know (' + esc(d.type) + '). Choose the design yourself.'
          : 'The sampling record ' + esc(S.sampling.name) + ' says: <b>' + esc(tn) + (d.allocation ? ', ' + esc(d.allocation) + ' allocation' : '') + '</b>. ' +
            (S.design === want ? (S.designFrom === 'record' ? 'The design above was set from it. ' : '') + (d.type === 'systematic' ? 'A systematic sample is counted with the simple random estimators; the report says so. ' : '') + 'You can still change it.' : 'You chose another design.')) + '</div>';
      }
      if (S.design !== 'strat') return h;
      const RA = recordAreas();
      h += '<h3 style="margin-top:22px">Area of each map class</h3><div class="row" style="margin:8px 0">' + (RA ? '<label class="tog"><input type="radio" name="asrc" id="arec" value="record"' + (S.areaSource === 'record' ? ' checked' : '') + '> From the sampling record</label>' : '') +
        '<label class="tog"><input type="radio" name="asrc" id="acomp" value="computed"' + (S.areaSource === 'computed' ? ' checked' : '') + '> Measure on the map</label><label class="tog"><input type="radio" name="asrc" id="atyped" value="typed"' + (S.areaSource === 'typed' ? ' checked' : '') + '> Type them</label></div>';
      const at = codesAtPoints();
      if (S.areaSource === 'record' && RA) {
        const codes = sortCodes(Array.from(new Set(Object.keys(RA.byCode).concat(Object.keys(at))))), tot = codes.filter((c) => S.mapping[c] !== EXCLUDE).reduce((a, c) => a + (RA.byCode[c] || 0), 0);
        const st = {}; for (const t of S.sampling.obj.strata) if (t && t.code != null) st[String(t.code)] = t;
        const cell = (v) => (v == null || v === '' ? '' : esc(v));
        return h + '<div class="note' + (RA.approximate ? ' warn' : '') + '">' + esc(RA.how) + ' Source: sampling record. Choose "Measure on the map" or "Type them" to use other areas.</div>' +
          '<table class="kv" id="recAreas"><thead><tr><th>Map class</th><th class="r">Area (ha)</th><th class="r">Share of the map</th><th class="r">Planned</th><th class="r">Drawn</th><th class="r">Spare</th><th class="r">Points</th></tr></thead><tbody>' +
          codes.map((c) => '<tr><td>' + swatch(c) + esc(S.codeNames[c] ? showCode(c) : st[c] && st[c].name ? c + ' ' + st[c].name : c) + (S.mapping[c] === EXCLUDE ? ' <span class="muted">excluded</span>' : '') + '</td><td class="r num">' + (RA.byCode[c] > 0 ? PV.haText(RA.byCode[c]) : '<span class="tag fail">no area in the record</span>') + '</td><td class="r num">' + (S.mapping[c] === EXCLUDE || !(RA.byCode[c] > 0) ? '' : shareText(RA.byCode[c] / tot)) + '</td><td class="r num">' + cell(st[c] && st[c].n_planned) + '</td><td class="r num">' + cell(st[c] && st[c].n_drawn) + '</td><td class="r num">' + cell(st[c] && st[c].n_backup) + '</td><td class="r num">' + (at[c] || 0) + '</td></tr>').join('') + '</tbody></table>';
      }
      if (S.areaSource === 'computed') {
        h += '<div class="row"><button class="btn' + (S.areas ? '' : ' pri') + '" id="areasBtn"' + (S.areasState === 'running' || !S.map || !S.mapCrs ? ' disabled' : '') + '>' + (S.areas ? 'Measure again' : 'Measure the class areas') + '</button><span class="muted">' +
          (S.map && S.map.kind === 'raster' ? 'Counts the pixels of each class. ' + (S.map.R && S.map.R.exactMax ? 'A ready land cover map is counted on every pixel, whatever its size.' : 'Maps above ' + (MC.AREA_MAX_PIXELS / 1e6) + ' million pixels are counted on an overview, which is an approximation.') : 'Adds up the polygon areas of each class.') + '</span></div>';
        if (S.areasState === 'running') h += S.map.kind === 'raster' && PV.levels && PV.raster.levelsSoon(S.map.R) ? PV.levels.lineHtml(S.map.R) : '<div class="prog"><i id="aprog"></i></div>';
        if (S.areasState === 'toolarge') h += '<div class="note warn">This map is too large to count in the browser and has no overviews. Type the areas instead.</div>';
        if (S.areasState === 'error') h += '<div class="err">' + esc(S.areasMsg) + '</div>';
        if (S.areas) {
          const A = S.areas, codes = sortCodes(Object.keys(A.byCode)), tot = codes.filter((c) => S.mapping[c] !== EXCLUDE).reduce((a, c) => a + A.byCode[c], 0);
          h += '<div class="note' + (A.approximate ? ' warn' : '') + '">' + esc(A.how) + '</div><table class="kv"><thead><tr><th>Map class</th><th class="r">Area (ha)</th><th class="r">Share of the map</th><th class="r">Points</th></tr></thead><tbody>' +
            codes.map((c) => '<tr><td>' + swatch(c) + esc(showCode(c)) + (S.mapping[c] === EXCLUDE ? ' <span class="muted">excluded</span>' : '') + '</td><td class="r num">' + PV.haText(A.byCode[c]) + '</td><td class="r num">' + (S.mapping[c] === EXCLUDE ? '' : shareText(A.byCode[c] / tot)) + '</td><td class="r num">' + (at[c] || 0) + '</td></tr>').join('') + '</tbody></table>';
        }
      } else {
        h += (S.areasState === 'toolarge' && canOvr() ? '<p class="muted" id="ovrAreas">To measure the areas instead: ' + PV.overviews.linkHtml('map', true) + '</p>' : '') +
          '<p class="muted">Type the mapped area of each class, all in the same unit (hectares, km², pixels or shares). Only their proportions matter for the accuracy; the area estimates in the report come out in the unit you type.</p>' +
          '<table class="kv"><thead><tr><th>Map class</th><th>Area</th><th class="r">Points</th></tr></thead><tbody>' + sortCodes(Object.keys(at)).filter((c) => S.mapping[c] !== EXCLUDE).map((c) => '<tr><td>' + swatch(c) + esc(showCode(c)) + '</td><td><input class="inp n" data-area="' + esc(c) + '" value="' + esc(S.typed[c] || '') + '" inputmode="decimal"></td><td class="r num">' + at[c] + '</td></tr>').join('') + '</tbody></table>';
      }
      return h;
    },
    /* 6 report */
    () => {
      let h = '<h2>Report</h2>';
      const bad = checks().filter((c) => c.st === 'fail' || c.st === 'pend');
      if (bad.length) return h + '<p class="sub muted">The report opens when every check is settled.</p><div class="note warn"><b>Still open:</b><ul class="open">' + bad.map((c) => '<li>' + esc(c.g) + ': ' + esc(c.t) + (STEP_OF[c.g] != null ? ' <button class="lnk" type="button" data-step="' + STEP_OF[c.g] + '">Open step ' + (STEP_OF[c.g] + 1) + '</button>' : '') + '</li>').join('') + '</ul></div>';
      h += '<p class="sub muted">What you see below is what prints. In the print window choose A4 and "Save as PDF" to keep it as a file' + (RP.marginBoxes() ? '; switch the browser\'s own headers and footers off, the report has its own' : '') + '.</p>' +
        incompleteNote() + warnRow() + exportBar() +
        '<p class="muted" id="rdesign">Sampling design of this report: <b>' + DESIGN_NAME[S.design] + '</b>, ' + (S.designFrom === 'record' ? 'set from the sampling record' : 'as chosen') + ' in step 5.</p>' +
        '<div class="note" id="rwait">Drawing the map figure…</div><iframe id="rframe" class="rframe" title="Report preview"></iframe>';
      return h;
    }
  ];

  /* what the last selection left out, said as the result of that selection: it goes with the next selection and with Remove */
  function selNote() {
    const L = S.labelsSel; let h = '';
    if (S.labelsErr) h += '<div class="err" id="lerr">' + (L && L.bad ? '<b>' + (L.n === 1 ? 'The file you chose was not used.' : L.bad === L.n ? 'None of the ' + L.n + ' files you chose was used.' : L.bad + ' of the ' + L.n + ' files you chose ' + (L.bad === 1 ? 'was' : 'were') + ' not used.') + '</b> ' : '') + esc(S.labelsErr) + '</div>';
    if (L && L.extra.length) h += '<p class="muted" id="lextra">Left out, not needed here: ' + esc(L.extra.join('; ')) + '.</p>';
    return h;
  }

  function mapSvg() {
    const K = S.sample, b = S.map.kind === 'raster' ? S.map.R.bbox : S.map.bbox;
    const w = b[2] - b[0], hgt = b[3] - b[1];
    let x0 = b[0], y0 = b[1], x1 = b[2], y1 = b[3];
    for (const p of K.pts) { if (!Number.isFinite(p.mx) || !Number.isFinite(p.my)) continue; x0 = Math.min(x0, p.mx); x1 = Math.max(x1, p.mx); y0 = Math.min(y0, p.my); y1 = Math.max(y1, p.my); }
    x0 = Math.max(x0, b[0] - 2 * w); x1 = Math.min(x1, b[2] + 2 * w); y0 = Math.max(y0, b[1] - 2 * hgt); y1 = Math.min(y1, b[3] + 2 * hgt);
    const pad = 0.04 * Math.max(x1 - x0, y1 - y0); x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
    const W = 560, k = W / (x1 - x0), H = Math.max(60, Math.round((y1 - y0) * k));
    const X = (x) => ((x - x0) * k).toFixed(1), Y = (y) => ((y1 - y) * k).toFixed(1);
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Reference points on the extent of the map"><rect x="' + X(b[0]) + '" y="' + Y(b[3]) + '" width="' + (w * k).toFixed(1) + '" height="' + (hgt * k).toFixed(1) + '" fill="#f2f5f7" stroke="#3A4F66" stroke-width="1"/>' +
      K.pts.filter((p) => Number.isFinite(p.mx) && Number.isFinite(p.my)).map((p) => '<circle cx="' + X(Math.min(Math.max(p.mx, x0 + pad / 2), x1 - pad / 2)) + '" cy="' + Y(Math.min(Math.max(p.my, y0 + pad / 2), y1 - pad / 2)) + '" r="3.2" fill="' + (p.status === 'ok' ? '#2872fa' : '#b3261e') + '" stroke="#fff" stroke-width=".8"/>').join('') + '</svg>';
  }

  const radios = PV.radios;                                  // the design and the source of the areas (js/util.js)
  PV.clickGuard(() => drawn + ($('s-setup').classList.contains('on') ? '' : ' resolve'));      // also a step that was drawn again

  const WIRE = [
    () => {
      SS.wireFiles($('mdrop'), $('mfile'), (f) => openMap(f[0].file, { handle: f[0].handle }), { types: SS.TYPES.map, id: 'pv-map' });
      if (PV.lcpanel) PV.lcpanel.wireCompare({ S, addFiles: addLabelFiles, useMap, rerender });   // "Load the map of the sampling record"
      wireCrs('m1', (c) => { S.mapCrs = c; invalidateSample(); invalidateAreas(); });
      if ($('mfield')) $('mfield').onchange = (e) => { S.map.classField = e.target.value; S.codeNames = {}; S.nameSrc = {}; S.namesFrom = ''; S.presetOn = false; S.mapping = {}; S.mapHow = {}; S.reviewed = {}; invalidateSample(); invalidateAreas(); rerender(); };
      if ($('mlayer')) $('mlayer').onchange = (e) => openMap(S.map.file, { layer: e.target.value });
    },
    () => {
      SS.wireFiles($('ldrop'), $('lfile'), addLabelFiles, { multiple: true, types: SS.TYPES.labels, id: 'pv-labels' });
      wireCrs('p2', (c) => { S.pointsCrsUser = c; derive(); }, pointsCrsCands());
      document.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => removeLabels(+b.dataset.rm)));
      if ($('pswap')) $('pswap').onchange = (e) => { S.swapUser = e.target.checked; derive(); rerender(); };
      document.querySelectorAll('[data-rmsamp]').forEach((b) => (b.onclick = () => removeSampling(b.dataset.rmsamp)));
    },
    () => { if (S.sample.state === 'idle') runSample(); },
    () => {
      /* a choice the user empties is no choice: the row is matched by its name again the next time a name changes */
      document.querySelectorAll('[data-map]').forEach((s) => (s.onchange = () => { S.mapping[s.dataset.map] = s.value; S.mapHow[s.dataset.map] = s.value ? 'user' : ''; S.mappingConfirmed = false; S.model = null; rerender(); }));
      document.querySelectorAll('[data-nm]').forEach((i) => (i.onchange = () => { const c = i.dataset.nm; if (!i.value.trim() && S.nameSrc[c] === 'record') S.recNames = 'off'; if (i.value.trim()) { S.codeNames[c] = i.value.trim(); S.nameSrc[c] = 'user'; } else { delete S.codeNames[c]; delete S.nameSrc[c]; } if (!i.value.trim()) S.presetOn = false; S.namesFrom = namesFromText() || 'edited by you'; S.mappingConfirmed = false; S.model = null; refreshMapping(); rerender(); }));
      if ($('wcpreset')) $('wcpreset').onclick = () => { S.recNames = 'off'; applyPreset(true); S.mappingConfirmed = false; refreshMapping(); rerender(); };
      if ($('recnames')) $('recnames').onclick = () => { applyRecordNames(true); S.mappingConfirmed = false; refreshMapping(); rerender(); };
      if ($('confirmMap')) $('confirmMap').onclick = () => { S.mappingConfirmed = true; S.reviewed = {}; allCodes().forEach((c) => { S.reviewed[c] = true; }); S.model = null; rerender(); };
    },
    () => {
      radios('design', (r) => { const was = S.design; S.design = r.value; S.designFrom = 'user'; S.model = null; rerender();
        if (was && was !== S.design) PV.toast('The sampling design is now "' + DESIGN_NAME[S.design] + '". It was "' + DESIGN_NAME[was] + '".', 6000);
        if (S.design === 'strat' && S.areaSource === 'computed' && !S.areas && S.areasState === 'idle') computeAreas(); });
      radios('asrc', (r) => { S.areaSource = r.value; S.model = null; rerender(); });
      if ($('areasBtn')) $('areasBtn').onclick = computeAreas;
      document.querySelectorAll('[data-area]').forEach((i) => (i.onchange = () => { S.typed[i.dataset.area] = i.value; S.model = null; renderChecks(); }));
    },
    async () => {
      $('stepBody').querySelectorAll('ul.open [data-step]').forEach((b) => (b.onclick = () => { S.step = +b.dataset.step; renderStep(); }));
      if (!$('rframe')) return;
      if ($('wack')) $('wack').onchange = (e) => { S.warnAck = e.target.checked ? warnSig() : ''; S.model = null; PV.toastOff(); rerender(); };   // a toast about draft files does not stay over the final report
      const my = ++reportToken;
      S.html = '';
      await ensureFigure();
      if (my !== reportToken || !$('rframe')) return;
      try {
        buildReport();
        const model = S.model; S.html = '';
        const text = await RP.fitted(model);                        // measured first as it will print, so the map figure gets its place on a page
        if (my !== reportToken || !$('rframe') || S.model !== model) return;
        S.html = text;
      } catch (e) {
        S.model = null; S.html = '';
        if ($('rwait')) { $('rwait').className = 'note warn'; $('rwait').textContent = 'The report could not be built: ' + (e && e.message ? e.message : e) + '. Check the files of steps 1 and 2, or report this with the link at the foot of the page.'; }
        if ($('rframe')) $('rframe').remove();
        return;
      }
      if ($('rwait')) $('rwait').remove();
      $('rframe').srcdoc = S.html;
      $('rprint').onclick = () => PV.printFrame($('rframe'), reportTitle());      // the PDF is named like the other files
      const dl = (id, keys) => { if ($(id)) $(id).onclick = (e) => {
        const F = reportFiles(); PV.save(e.currentTarget, keys.filter((k) => F[k]).map((k) => F[k]), { what: S.model.meta.draft ? 'draft files' : 'files' });
        if (!S.model.meta.draft) { const g = reportSig(); if (DONE.sig !== g) { DONE.sig = g; DONE.keys = new Set(); } keys.forEach((k) => DONE.keys.add(k)); }
        if (PV.layout) PV.layout.markFinish(reportSaved());
      }; };
      dl('rall', ['html', 'md', 'csv', 'dis']); dl('rhtml', ['html']); dl('rmd', ['md']); dl('rcsv', ['csv']); dl('rdis', ['dis']);
      if (PV.layout) PV.layout.markFinish(reportSaved());
    }
  ];

  /* ---------------------------------------------- report ---------------------------------------------- */
  function mapInfo() {
    const M = S.map, out = [];
    if (M.kind === 'raster' && M.source) {   // a ready land cover map, built again from the sampling record (js/landcover.js)
      const R = M.R, B = M.source;
      out.push(['Kind', 'Raster, ' + R.W + ' × ' + R.H + ' px, ' + R.dtype + ', a ready land cover map held in memory']);
      out.push(['Pixel size', MC.pixelText(R.px, S.mapCrs)]);
      out.push(['Source', B.title + ', ' + B.items.map((i) => i.id).join(', ') + ', from ' + B.provider + (B.doi ? ', doi:' + B.doi : '')]);
      out.push(['Area', PV.landcover.sizeText(B.area_lonlat) + ' (' + B.area_lonlat.join(', ') + ', longitude and latitude)']);
      out.push(['Grid', B.aligned ? 'the grid of the product (no resampling)' : 'the grid of ' + B.target_grid.crs + '; tiles of another system fitted by nearest neighbour']);
      out.push(['Pixel checksum', R.contentSha]);
      out.push(['Class under a point', 'value of the pixel that holds the point, no resampling']);
      M.fileCredit = '';
    } else if (M.kind === 'raster') {
      const R = M.R;
      out.push(['Kind', 'Raster (GeoTIFF), ' + R.W + ' × ' + R.H + ' px, ' + R.dtype + ', ' + R.compression]);
      out.push(['Pixel size', MC.pixelText(R.px, S.mapCrs)]);
      out.push(['NoData', PV.raster.nodataText(R.nodata, R.dtype)]);
      out.push(['Overviews', R.ovr.length ? R.ovr.length + ' levels' : R.own && R.own.levels ? 'none in the file; Point Verification made its own for the class counts and the map figure (the most common class of each cell)' : 'none']);
      out.push(['Class under a point', 'value of the pixel that holds the point (band 1), no resampling']);
      let md = null; try { md = R.img.getGDALMetadata(); } catch (e) { md = null; }
      if (md) for (const k of ['SOURCE', 'ITEM', 'DATETIME']) if (md[k]) out.push(['File metadata ' + k.toLowerCase(), String(md[k])]);
      M.fileCredit = md && md.LICENCE ? (md.CREDIT ? String(md.CREDIT) + '. ' : '') + String(md.LICENCE) : '';   // CREDIT: a GeoTIFF copy written by js/tiffwrite.js
    } else {
      out.push(['Kind', 'Polygons (' + M.format + ')' + (M.layer ? ', layer ' + M.layer : '') + ', ' + M.feats.length + ' features']);
      out.push(['Class field', M.classField]);
      out.push(['Class under a point', 'class of the polygon that holds the point (holes respected); a point on no polygon is left out']);
    }
    return out;
  }
  /* ---- the picture of the map for the report figure: made here from the file, never from web map tiles ---- */
  let reportToken = 0;
  const rgbOf = (c) => { let m = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(c); if (m) return [+m[1], +m[2], +m[3]]; m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c); return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [187, 187, 187]; };
  /* a colour for every class code in the picture: the colour table of the file, then the WorldCover legend when its names are in use, then a list of this page */
  function classColours(codes) {
    const pal = S.map.palette || {}, out = {}, from = new Set();
    let k = 0;
    for (const c of sortCodes(codes)) {
      if (pal[c]) { out[c] = pal[c]; from.add('file'); }
      else if ((S.presetOn || S.nameSrc[c] === 'preset') && MC.WORLDCOVER[c]) { out[c] = MC.WORLDCOVER[c][1]; from.add('preset'); }
      else { out[c] = FALLBACK_COLOURS[k++ % FALLBACK_COLOURS.length]; from.add('page'); }
    }
    const text = from.size === 1 && from.has('file') ? 'the colours of its colour table' : from.size === 1 && from.has('preset') ? 'the colours of the ESA WorldCover legend'
      : from.size === 1 ? 'colours chosen by Point Verification, because the file carries none' : 'the colours of ' + (from.has('file') ? 'its colour table' : 'the ESA WorldCover legend') + ' where there is one, and colours chosen by Point Verification for the other classes';
    return { byCode: out, text };
  }
  const figKey = () => [S.mapSeq, S.map.kind === 'vector' ? S.map.classField : '', S.presetOn ? 'wc' : '', JSON.stringify(S.nameSrc), S.mapCrs ? S.mapCrs.def : ''].join('|');
  async function rasterPicture() {
    const R = S.map.R;
    await ownLevels();
    const levels = [{ img: R.img, w: R.W, h: R.H, factor: 1 }].concat(PV.raster.levelsOf(R, 'mode').map((o) => ({ img: o.img, w: o.img.getWidth(), h: o.img.getHeight(), factor: o.factor })));
    let pick = levels[0];
    for (const L of levels) if (Math.max(L.w, L.h) >= FIG_PX) pick = L;          // the coarsest level that still fills the picture
    if (pick.w * pick.h > MC.AREA_MAX_PIXELS) pick = levels.find((L) => L.w * L.h <= MC.AREA_MAX_PIXELS) || null;
    if (!pick) return { png: null, why: 'the raster is larger than ' + (MC.AREA_MAX_PIXELS / 1e6) + ' million pixels and has no overviews. ' + (canOvr() ? 'Press Build overviews in step 1' : 'Add overviews inside the file (' + PV.raster.ovrCmd('map', S.map && S.map.name) + ')') + ' to see it here.' };
    const w = pick.w, h = pick.h, k = Math.min(1, FIG_PX / Math.max(w, h)), ow = Math.max(1, Math.round(w * k)), oh = Math.max(1, Math.round(h * k));
    const vals = new Float64Array(ow * oh), cols = new Int32Array(ow);
    for (let i = 0; i < ow; i++) cols[i] = Math.min(w - 1, Math.floor((i + 0.5) * w / ow));
    const STRIP = Math.max(1, Math.floor(4e6 / w));
    let j = 0;
    for (let y0 = 0; y0 < h && j < oh; y0 += STRIP) {
      const y1 = Math.min(h, y0 + STRIP);
      let sy = Math.min(h - 1, Math.floor((j + 0.5) * h / oh));
      if (sy >= y1) continue;                                                     // no picture row takes a raster row of this strip
      const d = (await pick.img.readRasters({ window: [0, y0, w, y1], samples: [0], interleave: false }))[0];
      while (j < oh && sy < y1) { const off = (sy - y0) * w; for (let i = 0; i < ow; i++) vals[j * ow + i] = d[off + cols[i]]; j++; sy = Math.min(h - 1, Math.floor((j + 0.5) * h / oh)); }
      await new Promise((r) => setTimeout(r, 0));
    }
    const seen = new Set(); let last = NaN;
    for (let i = 0; i < vals.length; i++) { const v = vals[i]; if (v !== last) { last = v; if (!PV.raster.isND(R, v)) seen.add(v); } }
    const C = classColours(Array.from(seen, String));
    const cv = document.createElement('canvas'); cv.width = ow; cv.height = oh;
    const ctx = cv.getContext('2d'), im = ctx.createImageData(ow, oh), px = im.data, rgb = new Map();
    for (const v of seen) rgb.set(v, rgbOf(C.byCode[String(v)]));
    for (let i = 0; i < vals.length; i++) { const c = rgb.get(vals[i]); if (!c) continue; px[4 * i] = c[0]; px[4 * i + 1] = c[1]; px[4 * i + 2] = c[2]; px[4 * i + 3] = 255; }
    ctx.putImageData(im, 0, 0);
    return { png: cv.toDataURL('image/png'), bbox: R.bbox.slice(), px: [ow, oh], colours: C,
      source: (pick.factor === 1 ? 'the full raster' : 'overview 1/' + Math.round(pick.factor) + ' of the raster') + ' (' + w + ' × ' + h + ' px)' + (ow < w ? ', reduced to ' + ow + ' × ' + oh + ' px by taking the nearest pixel' : '') };
  }
  function vectorPicture() {
    const V = S.map, b = V.bbox, deg = S.mapCrs && S.mapCrs.units === 'degree';
    const w = (b[2] - b[0]) * (deg ? Math.cos((b[1] + b[3]) / 2 * Math.PI / 180) : 1), h = b[3] - b[1];
    if (!(w > 0 && h > 0)) return { png: null, why: 'the polygons have no extent.' };
    const k = FIG_PX / Math.max(w, h), ow = Math.max(1, Math.round(w * k)), oh = Math.max(1, Math.round(h * k));
    const codes = new Set(); for (const f of V.feats) { const v = f.attrs[V.classField]; if (v != null && v !== '') codes.add(String(v)); }
    const C = classColours(Array.from(codes));
    const cv = document.createElement('canvas'); cv.width = ow; cv.height = oh;
    const ctx = cv.getContext('2d'), sx = ow / (b[2] - b[0]), sy = oh / h;
    ctx.lineWidth = 0.6; ctx.lineJoin = 'round';
    for (const f of V.feats) {
      const v = f.attrs[V.classField]; if (v == null || v === '') continue;
      ctx.fillStyle = ctx.strokeStyle = C.byCode[String(v)];
      for (const rings of f.polys) {
        ctx.beginPath();
        for (const r of rings) { for (let i = 0; i < r.length; i += 2) { const x = (r[i] - b[0]) * sx, y = (b[3] - r[i + 1]) * sy; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); } ctx.closePath(); }
        ctx.fill('evenodd'); ctx.stroke();                                         // the thin outline closes the hairline gaps between neighbours
      }
    }
    return { png: cv.toDataURL('image/png'), bbox: b.slice(), px: [ow, oh], colours: C, source: 'its ' + V.feats.length + ' polygons, filled by the class in the field ' + V.classField };
  }
  /* made once for a map and kept; a failure leaves the figure with the points only and says why */
  async function ensureFigure() {
    if (!S.map) return;
    const key = figKey();
    if (S.fig && S.fig.key === key) return;
    let pic;
    try { pic = S.map.kind === 'raster' ? await rasterPicture() : vectorPicture(); }
    catch (e) { pic = { png: null, why: 'the picture could not be made (' + (e.message || e) + ').' }; }
    if (!pic.bbox) pic.bbox = (S.map.kind === 'raster' ? S.map.R.bbox : S.map.bbox).slice();
    if (S.map && figKey() === key) S.fig = Object.assign({ key }, pic);
  }
  function figureInput() {
    const F = S.fig && S.map && S.fig.key === figKey() ? S.fig : null;
    if (!F) return { png: null, why: 'the picture was not ready when the report was built.', bbox: (S.map.kind === 'raster' ? S.map.R.bbox : S.map.bbox).slice(), legend: [] };
    return { png: F.png, why: F.why || '', bbox: F.bbox, px: F.px || null, source: F.source || '', colours: F.colours ? F.colours.text : '',
      legend: F.colours ? sortCodes(Object.keys(F.colours.byCode)).map((c) => ({ code: c, name: S.codeNames[c] || (S.presetOn && MC.WORLDCOVER[c] ? MC.WORLDCOVER[c][0] : S.refClasses.includes(S.mapping[c]) ? S.mapping[c] : ''), colour: F.colours.byCode[c] })) : [] };
  }
  /* the warnings of the ledger, and whether the user accepted exactly these */
  const warnList = () => checks().filter((c) => c.st === 'warn');
  const warnSig = () => JSON.stringify(warnList().map((c) => [c.g, c.t, c.d]));
  const isDraft = () => warnList().length > 0 && S.warnAck !== warnSig();
  function warnRow() {
    const w = warnList(); if (!w.length) return '';
    const ok = !isDraft();
    return '<div class="confirmrow" id="wrow" style="margin:0 0 14px"><label class="tog" style="margin:0"><input type="checkbox" id="wack"' + (ok ? ' checked' : '') + '> I have read the ' + plural(w.length, 'warning') + ' in the checks and accept ' + (w.length === 1 ? 'it' : 'them') + ' for this report</label>' +
      '<span class="muted">' + (ok ? 'Accepted. The warnings are listed under "Notes" in the report.' + (RP.unfinished(S.labels).length ? ' The "Incomplete" mark stays until the labelling is finished.' : '') : (RP.unfinished(S.labels).length ? 'Until you tick this, page 1 of the report also says they are not accepted.' : 'Until you tick this, every page carries a "Draft" watermark and the files are named DRAFT.') + ' The warnings are listed under "Notes" in the report.') + '</span></div>';
  }
  /* The files of step 6. While the warnings are not accepted the report is a draft: the buttons say so and the names end
     in _DRAFT, so a draft is never taken for the final report. One primary button: Download all, once the report is
     final; none while it is a draft, so that the tick above is what the eye meets first. */
  function exportBar() {
    const dr = isDraft(), n = people().length > 1 ? 4 : 3, w = dr ? 'draft ' : '';
    const one = (id, what) => { const t = (dr ? 'Draft ' + what : what.charAt(0).toUpperCase() + what.slice(1)); return '<button class="btn sm" id="' + id + '" aria-label="Download the ' + w + what + '">' + t + '</button>'; };
    return '<div class="rbar"><button class="btn' + (dr ? '' : ' pri') + '" id="rall">Download all (' + n + ' ' + w + 'files)</button><button class="btn" id="rprint">' + (dr ? 'Print or save the draft as PDF' : 'Print or save as PDF') + '</button><span class="muted" id="rpdf" style="align-self:center">' + PV.PDF_HINT + '</span>' + (RP.marginBoxes() ? '' : '<span class="muted" id="rheads" style="align-self:center">To print, leave the browser\'s headers and footers on: they number the pages.</span>') + '</div>' +
      '<div class="rbar one"><span class="muted">Single files:</span>' + one('rhtml', 'report (HTML)') + one('rmd', 'report (Markdown)') + one('rcsv', 'tables (CSV)') + (people().length > 1 ? one('rdis', 'disagreements (CSV)') : '') + '</div>' +
      '<p class="muted" id="rwhat">"Download all" saves the report as HTML and as Markdown, and the tables as CSV. The Markdown file is the same report as plain text, for a language model. The PDF comes from "' + (dr ? 'Print or save the draft as PDF' : 'Print or save as PDF') + '".</p>';
  }
  function reportFiles() {
    const st = S.model.meta.stem, d = S.model.meta.draft ? '_DRAFT' : '';
    const F = { html: { name: st + '_ACCURACY_REPORT' + d + '.html', text: S.html, mime: 'text/html;charset=utf-8' }, md: { name: st + '_ACCURACY_REPORT' + d + '.md', text: PV.reportMd(S.html, S.model.meta), mime: 'text/markdown;charset=utf-8' }, csv: { name: st + '_TABLES' + d + '.csv', text: RP.tablesCsv(S.model), mime: 'text/csv;charset=utf-8' } };
    if (people().length > 1) F.dis = { name: st + '_DISAGREEMENTS' + d + '.csv', text: RP.disagreementsCsv(S.model), mime: 'text/csv;charset=utf-8' };
    return F;
  }
  /* the title of the printed report, which the browser gives to the PDF: <map>_<date>_ACCURACY_REPORT */
  const reportTitle = () => S.model.meta.stem + '_ACCURACY_REPORT' + (S.model.meta.draft ? '_DRAFT' : '');
  /* labelling not finished: what is missing and how to finish; the report is marked Incomplete whatever is accepted */
  function incompleteNote() {
    const inc = RP.unfinished(S.labels); if (!inc.length) return '';
    const dec = inc.filter((x) => RP.isDecided(x.id)).length, own = dec < inc.length;
    return '<div class="note warn" id="incnote"><b>' + (own ? 'Labelling not finished.' : 'Not every point is decided.') + '</b> ' + esc(RP.leftText(inc)) + '. Every page is marked "Incomplete" until each point has a label.' + (own ? ' To finish, label the rest on the labelling page, export the labels and open the new labels file in step 2.' : '') + (dec ? ' To decide the rest, go on with "Resolve disagreements" from step 2.' : '') + '</div>';
  }

  function buildReport() {
    const synthetic = S.labels.some((L) => SYNTHETIC_PREFIX.test(L.name) || L.allSynthetic || (L.record && (L.record.obj.synthetic || SYNTHETIC_PREFIX.test(L.record.name))));
    const info = mapInfo();
    S.model = RP.build({
      now: new Date(),
      map: { kind: S.map.kind, name: S.map.name, stem: S.map.stem || '', size: S.map.size, sha256: S.map.sha256, hashLimit: MC.HASH_MAX_BYTES, crs: S.mapCrs, info, fileCredit: S.map.fileCredit || '', palette: S.map.palette || {},
        contentSha: /^[0-9a-f]{64}$/i.test(S.map.contentSha || '') ? S.map.contentSha : '', sourceCredit: S.map.source && PV.landcover ? PV.landcover.creditLine(S.map.source) : '' },
      labels: S.labels.map((L) => ({ interp: L.interp, file: { name: L.name, size: L.size, sha256: L.sha256 }, record: L.record, rows: L.rows, notUsed: L.notUsed || new Map(), hasReplace: !!L.hasReplace, isUnclear })),
      pointsCrs: S.pointsCrs, swap: S.swap, pts: S.sample.pts, overlaps: S.sample.overlaps || 0,
      codeNames: Object.assign({}, S.codeNames), namesFrom: S.namesFrom, mapping: Object.assign({}, S.mapping), mapHow: Object.assign({}, S.mapHow), nameSrc: Object.assign({}, S.nameSrc), reviewed: Object.assign({}, S.reviewed), overlapShare: S.overlapShare,
      refClasses: S.refClasses.slice(), recordClasses: S.recordClasses,
      design: S.design, areas: effectiveAreas(), synthetic, draft: isDraft(),
      sampling: S.sampling ? Object.assign({ file: { name: S.sampling.name, size: S.sampling.size, sha256: S.sampling.sha256 }, obj: S.sampling.obj,
        points: S.samplingPts ? { name: S.samplingPts.name, size: S.samplingPts.size, sha256: S.samplingPts.sha256, format: S.samplingPts.format, rows: S.samplingPts.rows.size } : null }, samplingFit()) : null,
      samplePoints: S.samplingPts ? S.samplingPts.rows : null,
      figure: figureInput(),
      warnings: warnList().map((c) => ({ g: c.g, t: c.t, d: c.d })),
      adjudication: PV.aiJudge ? PV.aiJudge.reportData() : null          // decisions of Resolve disagreements (js/ai_judge.js)
    });
    S.html = RP.html(S.model);
  }

  /* ---------------- step guidance (js/guide.js): what each step is for, which files it takes, what is optional ---------------- */
  function guideSpecs() {
    const fromRec = S.designFrom === 'record';
    return [
      { status: 'required',
        purpose: 'The map you want to assess. Its class at every reference point is compared with the labels.',
        accepts: ['GeoTIFF whose pixel values are class codes (.tif, .tiff)', 'polygons with a class field: GeoJSON (.geojson, .json), Shapefile zipped into one file (.zip) or GeoPackage (.gpkg)'],
        needs: ['raster: whole-number class codes in band 1, on a north-up grid', 'polygons: one field that holds the class of each polygon', 'a coordinate system; if the file has none you can set it here (EPSG code, WKT or PROJ text)'],
        tryWith: [{ file: 'worldcover_2021_v200_lesvos_demo.tif', note: 'raster, class codes 10 to 100' }, { file: 'worldcover_demo.gpkg', note: 'the same map as polygons' }],
        limits: ['A raster above ' + (MC.AREA_MAX_PIXELS / 1e6) + ' million pixels is counted, and drawn in the report, from overviews. If the file has none, the page reads it once in the background and makes its own.', 'A file above ' + Math.round(MC.HASH_MAX_BYTES / 1048576) + ' MB gets no SHA-256 fingerprint; the report says so.', 'A colour table in the GeoTIFF gives the class colours of the map figure.'] },
      { status: 'required',
        purpose: 'The labels each interpreter gave to the reference points. Only the labels CSV is required; the other files add checks and provenance.',
        accepts: ['required: the labels CSV of each interpreter (*_labels.csv)', 'optional: the project record of each interpreter (*_record.json)', 'optional: the sampling record of "Design a sample" (*_sampling.json), and its full points file (*_sample.csv or *_sample.geojson, not the file for interpreters) to check the point ids'],
        needs: ['labels CSV: the columns point_id, label, x and y, as exported by Point Verification; interpreter_id, confidence and crs are used when they are there', 'one labels file per interpreter, with a pseudonym as interpreter id, never a name', 'sampling record: the one written for this same map'],
        tryWith: [{ file: 'synthetic_labels_interp-A.csv', note: 'synthetic, for testing' }, 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-A.json', 'synthetic_record_interp-B.json'],
        limits: ['Without a project record you set the coordinate system of the points yourself, and the report cannot show the seed.', 'A sampling record sets the sampling design of step 5 and gives the class areas there. You can still change both.', 'Spare points of the sample that nobody labelled are expected; they are counted and nothing more. A spare point that replaced a point labelled Unclear counts like the other points of its class.', 'Files whose name starts with "synthetic" mark the whole report as synthetic.'] },
      { status: 'check',
        purpose: 'The class the map shows under every reference point. The page reads it by itself.',
        todo: ['Open this step once: each point is moved into the coordinate system of the map and the class there is read.', 'Look at the counts. If many points fall outside the map, a coordinate system is wrong or x and y are swapped (steps 1 and 2).'],
        limits: 'Points outside the map, on NoData or on no polygon are left out and listed in the report.' },
      { status: 'required',
        purpose: 'Which reference class each map class stands for. The report stays locked until you confirm it.',
        todo: ['Check every row. A match the page suggests is only a suggestion.', 'If the map stores numbers, type the name of each code.', 'Press "I have checked this mapping".'],
        limits: ['Several map classes may share one reference class: they are merged.', 'A map class can be kept as its own class, or excluded together with its points.', 'Changing a row asks you to confirm again.'] },
      { status: fromRec ? 'check' : 'required',
        purpose: fromRec ? 'How the points were chosen. It was set from the sampling record; review it.' : 'How the points were chosen, because that decides how they are counted.',
        todo: fromRec ? 'Check that the design and the class areas of the sampling record are the ones you want.' : ['Choose "Stratified random by map class" if a set number of points was drawn inside each map class.', 'Choose "Simple random, or unknown" in every other case.'],
        limits: ['The stratified design needs the area of every map class with points: measured on the map, typed, or taken from the sampling record.', 'A systematic sample is counted with the simple random estimators; the report says so.'] },
      { status: 'check',
        purpose: 'The accuracy assessment as it will print. It is built by the page; read it before you use it.',
        todo: ['Read the warnings in the checks and accept them. Until then every page carries a "Draft" watermark.', 'To print or save a PDF: choose A4' + (RP.marginBoxes() ? ' and switch the browser\'s own headers and footers off.' : '.')],
        gives: ['*_ACCURACY_REPORT.html: the whole report in one file, with the logo and the map figure inside', '*_ACCURACY_REPORT.md: the same report as plain text (Markdown), for a language model', '*_TABLES.csv: every number of the report', '*_DISAGREEMENTS.csv: the points where two interpreters differ (with two or more interpreters)'],
        limits: ['The report opens when no check is marked ✕ or ·.', 'While an interpreter has points without a label, every page is marked "Incomplete"; accepting the warnings does not remove it.', 'The map figure is drawn from your map file only. No web map tiles are used, and nothing is uploaded.'] }
    ];
  }
  PV.guide.onSkip((page) => { if (page === GPAGE) renderStep(); });

  function boot() {
    $('vtag').textContent = 'v' + PV.VERSION;
    $('src').href = PV.REPO;
    $('issue').href = PV.REPO + '/issues/new?template=bug_report.yml&version=' + encodeURIComponent(PV.VERSION);
    if (PV.overviews) PV.overviews.host('map', ovrHost);    // js/overviews.js is loaded after this file
    renderStep();
    if (PV.layout) PV.layout.mount('compare');            // the three columns, their borders and widths (js/layout.js)
    PV.guide.history();                                   // Back and Forward of the browser move between the steps
  }
  PV._cmp = { S, SES, saveSession, resumeStart, reportFiles, reportSaved, leaveWhy, reportTitle, openMap, addLabelFiles, runSample, computeAreas, checks, blocking, buildReport, ensureFigure, samplingFit, recordAreas, isDraft, refreshMapping, usable, recordNames, unfinished: () => RP.unfinished(S.labels), goStep: (i) => { S.step = i; renderStep(); },
    steps: STEPS, specs: () => guideSpecs() };                     // for the assistant (js/assist.js)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
