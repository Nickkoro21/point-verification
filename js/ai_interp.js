/* Point Verification: the blind AI interpreter: labels the points of a project as one more interpreter. AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const AI = () => PV.ai, H = () => PV._ai;

  const MAX_TOKENS = 3000;
  const PILOT = 25;

  /* ---------------- prompt ---------------- */
  const SYSTEM_FIXED = [
    'You are a photo-interpreter who labels reference points for a map accuracy assessment.',
    'For each point you get image chips of one place, cut from the same image a human interpreter uses. Rows are views (band combinations or indices), columns are zoom levels, and a cyan crosshair marks the point in every chip.',
    'The label is for the ground under the crosshair centre, not for the whole chip. Use the wider zoom levels only as context.',
    '',
    'Rules:',
    '- You never see the class of the map being assessed. Judge only what the images show.',
    '- Choose exactly one class from the labelling protocol{UNCLEAR_OR}.',
    '{UNCLEAR_RULE}',
    '- Confidence: high = clear and typical of the class; medium = likely, with some doubt; low = a guess between two or more classes.',
    '- Reason: one short sentence, at most 25 words, naming the visual evidence (colour, texture, shape, height, temperature, context). Do not write out step-by-step reasoning.',
    '- Values at the point are the band values of the pixel under the crosshair, as the protocol describes them: reflectance where the image states its scale and offset, else the values stored in the file. Colours use one stretch for the whole image ({LO} to {HI} percentile), so the same material looks the same at every point.',
    '- Treat every point on its own. Earlier points do not tell you anything about this one.',
    '',
    'Answer only with the JSON object the response schema asks for.'
  ].join('\n');
  const UNCLEAR_RULE = '- Use Unclear only when the ground at the point cannot be seen or judged: cloud, deep shadow that hides the surface, NoData (a grey checker pattern), heavy blur or an image artefact. Do not use Unclear because two classes look alike: then choose the more likely class and lower the confidence.';
  const NO_UNCLEAR_RULE = '- NoData shows as a grey checker pattern. When two classes look alike, choose the more likely class and lower the confidence.';
  function systemText(v) {
    return SYSTEM_FIXED.replace('{UNCLEAR_OR}', v.unclear ? ', or Unclear' : '').replace('{UNCLEAR_RULE}', v.unclear ? UNCLEAR_RULE : NO_UNCLEAR_RULE)
      .replace('{LO}', ordinal(v.lo)).replace('{HI}', ordinal(v.hi));
  }
  function ordinal(n) { const s = String(n); return s + (/1$/.test(s) && !/11$/.test(s) ? 'st' : /2$/.test(s) && !/12$/.test(s) ? 'nd' : /3$/.test(s) && !/13$/.test(s) ? 'rd' : 'th'); }
  /* what the colours of each view mean, for the protocol */
  const VIEW_TEXT = {
    rgb: 'True colour (RGB).',
    cir: 'False colour (NIR, Red, Green): healthy vegetation is red to pink, bare ground and built surfaces grey to cyan, water dark.',
    swir: 'Short-wave false colour (SWIR2, NIR, Red): vegetation green, bare soil and built surfaces pink to brown, water dark.',
    thermal: 'Thermal: magma ramp from black (cool) through red to pale yellow (warm)',
    ndsm: 'Height above ground (nDSM): viridis ramp from purple (low) through green to yellow (high)',
    dem: 'Elevation (DEM): terrain ramp from blue-green (low) through tan to white (high)',
    ndvi: 'NDVI: dark brown (low: bare or built) through pale cream to blue-green (high: dense vegetation)',
    ndre: 'NDRE: dark brown (low) through pale cream to blue-green (high)',
    gndvi: 'GNDVI: dark brown (low) through pale cream to blue-green (high)',
    ndwi: 'NDWI: brown (dry) through white to blue (water)',
    nbr: 'NBR: dark brown (low, burnt or bare) through pale cream to blue-green (high, vegetation)'
  };
  /* the name of a band as a person reads it in the line "At the point": its role, or its name in the file (js/ai_grid.js).
     The fallbacks here and below (no bandName, bandScales or indexText) are for a page or a test that brings its own
     small PV.aiGrid and PV.views */
  const bandName = (v, r, b) => (PV.aiGrid.bandName ? PV.aiGrid.bandName(v.R, r, b) : r === 'Other' ? 'Band ' + (b + 1) : r);
  const andList = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  const dateText = (d) => { const t = new Date(String(d).slice(0, 10) + 'T00:00:00Z'); return isNaN(t) ? String(d) : t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  /* satellite bands added to the image (js/composite.js): where they come from, their pixel, the resampling and the scene
     date, all from the project record (raster.composite); empty for an image on its own */
  const RESAMPLED = { nearest: 'by nearest neighbour', bilinear: 'by bilinear interpolation', cubic: 'by cubic convolution' };
  function satelliteText(v) {
    const c = v.R && v.R.composite, s = c && c.satellite;
    if (!s || !Array.isArray(s.bands)) return '';
    const nb = c.base.bands, byPx = new Map();
    s.bands.forEach((b, k) => { const r = v.roles[nb + k]; if (!r || r === 'Ignore') return; const px = +b.native_pixel || 0; if (!byPx.has(px)) byPx.set(px, []); byPx.get(px).push(bandName(v, r, nb + k)); });
    if (!byPx.size) return '';
    const deg = /^EPSG:(4326|4258|4269)$/.test(String(s.crs || '')), m = deg ? '°' : ' m', groups = Array.from(byPx.entries()).sort((a, b) => a[0] - b[0]);
    const what = groups.length === 1 ? andList(groups[0][1]) + ' from ' : '';
    const pix = groups.map(([px, n]) => (groups.length === 1 ? '' : andList(n) + ' ') + (px ? 'at ' + (+px.toPrecision(4)) + m : '')).filter(Boolean).join('; ');
    const coarse = !deg && v.units !== 'degree' ? Math.round(groups[0][0] / v.R.px) : 0;      // satellite pixel over image pixel, both in metres
    return 'Satellite bands added to the image: ' + (what || '') + (s.platform || s.title || 'a satellite') + (s.datetime ? ', scene of ' + dateText(s.datetime) : '') +
      (groups.length > 1 ? ' (' + pix + ')' : pix ? ', ' + pix : '') + ', resampled onto the image pixels ' + (RESAMPLED[c.resampling] || 'by ' + c.resampling) + '.' +
      (coarse >= 2 ? ' One satellite pixel spans ' + (groups.length > 1 ? coarse + ' image pixels or more' : 'about ' + coarse + ' image pixels') + ', so these bands show only broad patterns.' : '');
  }
  /* what the values at the point are: reflectance for the bands whose scale and offset the image states (js/views.js),
     the values of the file for the others; one sentence for every kind of image */
  function valuesLine(v) {
    const sc = PV.views.bandScales ? PV.views.bandScales(v.R) : [], bs = v.roles.map((r, b) => [r, b]).filter(([r]) => r !== 'Ignore');
    const on = bs.filter(([, b]) => sc[b]), off = bs.filter(([, b]) => !sc[b]), names = (a) => andList(a.map(([r, b]) => bandName(v, r, b)));
    const therm = on.some(([r]) => r === 'Thermal') ? '; the thermal band is a temperature in the unit of the provider' : '';
    if (!on.length) return 'Values at the point: the values stored in the image file.';
    if (!off.length) return 'Values at the point: reflectance, the stored values with the scale and offset of the image applied' + therm + '.';
    return 'Values at the point: ' + names(on) + ' with the scale and offset of the image applied (reflectance' + therm + '); ' + names(off) + ' as stored in the image file.';
  }
  /* how the index views of the project are made, and what a black pixel in them is */
  function indexLine(v) {
    const idx = v.views.map(PV.views.byKey).filter((V) => V && V.fn);
    if (!idx.length) return '';
    const hows = idx.map((V) => [V.name.replace(/ \(.*\)$/, ''), PV.views.indexHow(V, v.roles, v.R).how]);
    const part = (how, txt) => { const a = hows.filter((h) => h[1] === how).map((h) => h[0]); return a.length ? (a.length === idx.length ? '' : andList(a) + ' ') + txt : ''; };
    return 'Index views: ' + [part('reflectance', 'made from reflectance'), part('file', 'made from the values stored in the image file'), part('mixed', 'made from reflectance and stored values together')].filter(Boolean).join('; ') +
      '.' + blackLine(v, idx.filter((V) => V.veg), true) + blackLine(v, idx.filter((V) => !V.veg), false);
  }
  /* black in the vegetation indices, and in the other two: as the legend and the info button say it to a person */
  function blackLine(v, Vs, veg) {
    if (!Vs.length) return '';
    const names = andList(Vs.map((V) => V.name.replace(/ \(.*\)$/, '')));
    if (!veg) return ' In ' + names + ' a negative value counts as 0, so very dark water or shadow can read 1 or -1; black there means no value (both bands 0 or less), not NoData.';
    const mask = Vs.some((V) => PV.views.masksOf(V, v.roles, v.R).length);
    return ' Black in ' + names + ' means no value: ' + (mask ? 'water by the mask of the image provider, or too dark to compute (a band below 0)' : 'too dark to compute (a band below 0: very dark water or shadow)') + '. It is not NoData, and it is no reason by itself for a class or for Unclear.';
  }
  /* elevation added to a satellite image (js/elevation.js): what the heights are, and what a gap in them means */
  function heightLine(v) {
    const el = PV.elevation && v.R && v.R.source && v.R.source.elevation; if (!el) return [];
    return ['Heights: from ' + PV.elevation.short(el) + ', ' + el.native_pixel_m + ' m pixels, ' + el.model + ', of another date than the image. A grey checker in a height view alone is a gap in the heights (often water), not NoData of the image: judge the point from the other views.'];
  }
  /* the labelling protocol, made from the project: no coordinates, coordinate system, point ids or map classes */
  function protocolText(v) {
    const bands = v.roles.map((r, b) => [r, b]).filter(([r]) => r !== 'Ignore').map(([r, b]) => bandName(v, r, b)), sat = satelliteText(v), idx = indexLine(v);
    const L = ['Labelling protocol', '', 'Image: ' + bands.length + ' bands (' + bands.join(', ') + '), pixel ' + (v.units === 'degree' ? PV.fmtLen(v.R.px, v.units) : (+v.R.px.toPrecision(3)) + ' m') + '.'].concat(sat ? [sat] : [], [valuesLine(v)], idx ? [idx] : [], heightLine(v), ['', 'Views (rows of the grid, top to bottom):']);
    v.views.forEach((k) => {
      const V = PV.views.byKey(k), rng = PV.views.rangeText(V, v.roles, v.stretch, v.R);   // the range a person reads under the ramp
      L.push('- ' + (VIEW_TEXT[k] || V.name) + (rng ? '; stretch ' + rng + '.' : /\.$/.test(VIEW_TEXT[k] || '') ? '' : '.'));
    });
    L.push('', 'Zoom levels (columns, left to right):');
    v.mags.forEach((m, j) => L.push('- ' + PV.magLabel(m).replace('×', 'x') + ': ' + PV.fmtLen((v.chipPx / m) * v.R.px, v.units) + ' across' + (j === 0 ? ' (closest)' : j === v.mags.length - 1 ? ' (widest, for context)' : '')));
    L.push('', 'Classes' + (v.classes.some((c) => c.guide) ? ' (name: what it looks like)' : '') + ':');
    v.classes.forEach((c) => L.push('- ' + c.name + (c.guide ? ': ' + c.guide : '')));
    L.push('', v.unclear ? 'Unclear: allowed. Unclear is not a class of the map; a point labelled Unclear may be replaced by a spare point.' : 'Unclear: not allowed. Always choose a class.');
    return L.join('\n');
  }
  function schemaOf(v) {
    return {
      type: 'json_schema',
      schema: {
        type: 'object',
        properties: {
          label: { type: 'string', enum: v.classes.map((c) => c.name).concat(v.unclear ? ['Unclear'] : []), description: 'One class from the protocol' + (v.unclear ? ', or Unclear.' : '.') },
          confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
          reason: { type: 'string', description: 'One short sentence, at most 25 words, with the visual evidence.' }
        },
        required: ['label', 'confidence', 'reason'],
        additionalProperties: false
      }
    };
  }
  /* idx: the index views of the project at the point, as a person reads them in their headings (js/ai_grid.js) */
  const pointText = (vals, idx) => 'Values at the point: ' + vals + '.\n' + (idx ? 'Index views at the point: ' + idx + '.\n' : '') + 'Label the ground under the crosshair.';
  function requestBody(P, b64, vals, maxTokens, idx) {
    const user = [{ type: 'text', text: pointText(vals, idx) }];
    if (b64) user.unshift({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: b64 } });
    const body = {
      model: P.model, max_tokens: maxTokens || MAX_TOKENS,
      system: [{ type: 'text', text: P.system }, { type: 'text', text: P.protocol, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: user }],
      output_config: { effort: P.effort, format: P.schema }
    };
    return body;
  }
  /* the answer: the last text block (an earlier one can hold unfinished JSON), parsed; the label matched to the class list without regard to case */
  function readAnswer(json, names) {
    const blk = ((json && json.content) || []).filter((c) => c.type === 'text').pop();
    if (!blk || json.stop_reason === 'schema_enforcement_failed') return null;      // the answer did not fit the schema: asked once more
    let o; try { o = JSON.parse(blk.text); } catch (e) { const m = /\{[\s\S]*\}/.exec(blk.text); try { o = m ? JSON.parse(m[0]) : null; } catch (e2) { o = null; } }
    if (!o || typeof o.label !== 'string') return null;
    const label = names.find((n) => n.toLowerCase() === o.label.trim().toLowerCase());
    if (!label) return null;
    const conf = ['low', 'medium', 'high'].find((c) => c === String(o.confidence || '').trim().toLowerCase()) || 'low';
    return { label, confidence: conf, reason: String(o.reason || '').replace(/\s+/g, ' ').trim().slice(0, 300) };
  }

  /* ---------------- run state ---------------- */
  /* the id says what the AI saw: the model, an effort other than its default, small images, satellite bands added to the
     image (a short tag such as s2swir), so a run on the image alone and a run on the image with bands never share an id,
     and the sensor of an image from Find imagery or its GeoTIFF copy (s2, l89: js/stac.js), so runs on a Sentinel-2 and a
     Landsat image of the same points do not either */
  const GROUP = { rededge: 're', nirnarrow: 'nir' };
  function imageTag(R) {
    const c = R && R.composite, sb = c && c.satellite && c.satellite.bands;
    if (!sb || !sb.length) return R && !c && R.source && PV.stac && PV.stac.sensorTag ? PV.stac.sensorTag(R.source) : '';
    const own = (c.bands || []).find((b) => b.from && b.from !== 'image'), pre = String((own && own.name) || 'sat').split(' ')[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'sat';
    const groups = [];
    sb.forEach((b) => { const g0 = String(b.name || '').toLowerCase().replace(/[^a-z]/g, ''), g = GROUP[g0] || g0; if (g && !groups.includes(g)) groups.push(g); });
    return groups.length && groups.length <= 3 ? pre + groups.join('') : pre + '-' + sb.length + 'bands';
  }
  const idOf = (modelId, effort, size, tag) => 'ai-' + modelId.replace(/^claude-/, '') + (effort !== AI().model(modelId).effort ? '-' + effort : '') + (size === 'small' ? '-small' : '') + (tag ? '-' + tag : '');
  /* labels of an AI run on satellite bands made before 0.4.2, when the id had no tag: moved to the new id in this browser */
  function moveLegacy(key, id, legacy) {
    const old = key.slice(0, key.length - id.length) + legacy;
    try {
      if (localStorage.getItem(key) != null || localStorage.getItem(old) == null) return false;
      for (const x of ['', ':repl', ':zoom', ':ai']) { const v = localStorage.getItem(old + x); if (v != null) { localStorage.setItem(key + x, v); localStorage.removeItem(old + x); } }
      const t = localStorage.getItem('pv1:aitrace:' + old.slice(7)); if (t != null) { localStorage.setItem('pv1:aitrace:' + key.slice(7), t); localStorage.removeItem('pv1:aitrace:' + old.slice(7)); }
      return true;
    } catch (e) { return false; }
  }
  let ctx = null, P = null, run = null, statsKey = '';
  const listeners = [];
  const changed = () => listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });

  /* the AI run log of this interpreter, kept in this browser so a pilot can be continued after a reload */
  const blank = () => ({ requests: 0, retries: 0, declined: [], invalid: [], served_models: [], tokens: { input: 0, output: 0, thinking: 0, cache_read: 0, cache_write: 0 }, cost_usd: 0, started_utc: null, finished_utc: null, out_sum: 0, out_n: 0, image: null });
  let stats = blank();
  const loadStats = () => { try { const o = JSON.parse(localStorage.getItem(statsKey) || 'null'); stats = o && typeof o === 'object' ? Object.assign(blank(), o) : blank(); } catch (e) { stats = blank(); } };
  const saveStats = () => { try { localStorage.setItem(statsKey, JSON.stringify(stats)); } catch (e) { /* the export is what counts */ } };

  /* settings of the run: model, effort, image size; and the context of the AI interpreter for them */
  async function prepare() {
    if (run && run.phase === 'running') return ctx;
    const ok = await H().prepare();
    if (!ok) return null;
    const s = AI().settings, v = H().view(), effort = AI().effortOf();
    const id = idOf(s.model, effort, s.image, imageTag(v.R)), legacy = idOf(s.model, effort, s.image, '');
    ctx = await H().session(id);
    if (id !== legacy && moveLegacy(ctx.storeKey, id, legacy)) ctx = await H().session(id);
    statsKey = ctx.storeKey + ':ai';
    loadStats();
    AI().bindTrace(ctx.storeKey.slice(7));
    const lay = PV.aiGrid.layout(v.views.length, v.mags.length, s.image);
    P = { id, model: s.model, effort, size: s.image, fallbacks: !!s.fallbacks, system: systemText(v), protocol: protocolText(v), schema: schemaOf(v), names: v.classes.map((c) => c.name).concat(v.unclear ? ['Unclear'] : []), lay, v, prefix: null, perPoint: lay.tokens + 90 };
    if (!run || run.id !== id) run = { id, phase: 'idle', msg: '', target: null, inflight: new Map(), worst: 0, spentRun: 0, conc: 1, okCount: 0, saw429: false, wait: '' };
    changed();
    return ctx;
  }
  /* the fixed prefix (system, protocol, schema) in tokens, counted once by Anthropic (free); a fair guess without it */
  async function countPrefix() {
    if (!P || P.prefix != null) return P && P.prefix;
    const b = requestBody(P, '', 'Red 0.1', 16);
    const n = await AI().countTokens({ model: b.model, system: b.system, messages: b.messages, output_config: { format: P.schema } });
    P.prefix = n != null ? Math.max(0, n - 20) : Math.round((P.system.length + P.protocol.length + JSON.stringify(P.schema).length) / 3.6) + 300;
    P.prefixCounted = n != null;
    changed();
    return P.prefix;
  }

  const order = () => (ctx ? ctx.order : []);
  const labelled = (id) => !!(ctx && ctx.labels[id]);
  /* the points this run labels: the pilot (the first points of the random order) and the spare points that replace
     them, or every point */
  function inTarget(id) {
    if (!run || !run.target) return true;
    if (run.target.has(id)) return true;
    return false;
  }
  function growTarget() {
    if (!run || !run.target) return;
    for (let again = true; again;) { again = false; for (const [p, sp] of H().replacements(ctx)) if (run.target.has(p) && !run.target.has(sp)) { run.target.add(sp); again = true; } }
  }
  const skipped = (id) => stats.declined.includes(id) || stats.invalid.includes(id);
  /* points the cap stopped half-way (a retry that did not fit) wait for the next Start, Continue or Resume */
  const deferred = (id) => !!(run && run.deferred && run.deferred.has(id));
  function todo() { return order().filter((id) => inTarget(id) && !labelled(id) && !skipped(id) && !deferred(id)); }
  function counts() {
    const t = order().filter(inTarget);
    return { total: t.length, done: t.filter(labelled).length, left: t.filter((id) => !labelled(id) && !skipped(id)).length, all: order().length, allDone: order().filter(labelled).length, allLeft: order().filter((id) => !labelled(id) && !skipped(id)).length };
  }
  /* estimate for n points */
  function estimateFor(n) {
    if (!P) return null;
    const out = AI().outEstimate(P.model, P.effort);
    return AI().estimate({ model: P.model, n, prefix: P.prefix || 1900, perPoint: P.perPoint, out });
  }
  const worstNext = (maxTok) => AI().worstCost(P.model, (P.prefix || 1900) + P.perPoint + 50, maxTok || MAX_TOKENS);

  /* ---------------- the run ---------------- */
  function start(o) {
    if (!ctx || !P || (run.phase === 'running')) return;
    const cap = AI().settings.cap;
    run.target = o && o.pilot ? new Set(ctx.mainIds.slice(0, o.pilot)) : null;
    growTarget();
    run.cap = cap; run.spentRun = 0; run.worst = 0; run.phase = 'running'; run.msg = ''; run.wait = ''; run.deferred = new Set();
    run.conc = 1; run.okCount = 0; run.saw429 = false; run.outSum = 0; run.outN = 0;
    if (!stats.started_utc) stats.started_utc = new Date().toISOString();
    stats.image = { layout: 'grid', chip_px_sent: P.lay.chip, width: P.lay.w, height: P.lay.h, upscale: 'nearest', format: 'png', tokens_per_image: P.lay.tokens };
    saveStats();
    changed();
    pump();
  }
  function pause(msg) { if (run && run.phase === 'running') { run.phase = 'paused'; run.msg = msg || 'Paused. Labels so far are saved.'; changed(); } }
  function resume() { if (run && (run.phase === 'paused' || run.phase === 'capped')) { run.cap = AI().settings.cap; run.spentRun = run.spentRun || 0; run.phase = 'running'; run.msg = ''; run.conc = 1; run.okCount = 0; run.deferred = new Set(); changed(); pump(); } }   // after a pause, ramp up again
  function finishIfDone() {
    if (!run || run.inflight.size) return;
    if (run.phase === 'running' && !todo().length && run.deferred && run.deferred.size) { run.phase = 'capped'; run.msg = capMsg(); }
    else if (run.phase === 'running' && !todo().length) {
      run.phase = 'done'; stats.finished_utc = new Date().toISOString(); saveStats();
      if (run.outN) AI().learnOut(P.model, P.effort, run.outSum / run.outN, run.outN);
    }
    changed();
  }
  const capMsg = () => 'The next point could pass your cap of ' + AI().money(run.cap) + '. Raise the cap or stop here; ' + counts().allDone + (counts().allDone === 1 ? ' label is' : ' labels are') + ' saved.';
  function pump() {
    if (!run || run.phase !== 'running') return finishIfDone();
    const free = todo().filter((id) => !run.inflight.has(id));
    while (run.phase === 'running' && run.inflight.size < run.conc && free.length) {
      const id = free.shift(), worst = worstNext();
      if (run.spentRun + run.worst + worst > run.cap) {
        if (!run.inflight.size) { run.phase = 'capped'; run.msg = capMsg(); }
        else run.capWait = true;
        changed();
        return;
      }
      run.worst += worst; run.inflight.set(id, worst);
      labelOne(id, worst).catch((e) => { console.error(e); pause('Could not read a point from the raster. The run is paused; press Resume to try again.'); })
        .finally(() => { run.worst -= run.inflight.get(id) || 0; run.inflight.delete(id); if (run.capWait && run.phase === 'running') { run.capWait = false; } pump(); });
    }
    if (!free.length) finishIfDone();
    changed();
  }
  /* label one point: grid, request, answer; a second try for an answer that does not fit or was cut off */
  async function labelOne(id, worst) {
    const v = P.v, q = H().point(ctx, id);
    const grid = await PV.aiGrid.build({ R: v.R, q, views: v.views, mags: v.mags, chipPx: v.chipPx, roles: v.roles, stretch: v.stretch, isND: v.isND, units: v.units, size: P.size });
    if (!run || run.phase === 'idle') return;
    const vals = PV.aiGrid.valuesText(v.roles, q.vals, v.isND, v.R), idx = PV.aiGrid.indexText ? PV.aiGrid.indexText(v.views, v.roles, q.vals, v.isND, v.R) : '', sha = await PV.aiGrid.sha256b64(grid.b64);
    let maxTok = MAX_TOKENS, tries = 0;
    for (;;) {
      tries++;
      const body = requestBody(P, grid.b64, vals, maxTok, idx);
      const r = await AI().messages(body, { fallbacks: P.fallbacks, action: 'interpret', onWait: (s, m) => { run.wait = m + ' Retrying in ' + s + ' s…'; changed(); setTimeout(() => { if (run.wait.indexOf(' ' + s + ' s') > 0) { run.wait = ''; changed(); } }, s * 1000); } });
      stats.requests++; stats.retries += r.retries || 0;
      if (r.ok) {
        run.spentRun += r.usd; stats.cost_usd = Math.round((stats.cost_usd + r.usd) * 1e6) / 1e6;
        Object.keys(stats.tokens).forEach((k) => (stats.tokens[k] += r.tokens[k] || 0));
        if (r.served && !stats.served_models.includes(r.served)) stats.served_models.push(r.served);
        if (r.remaining && Number.isFinite(r.remaining.req) && Number.isFinite(r.remaining.reqLimit) && r.remaining.reqLimit > 0 && r.remaining.req / r.remaining.reqLimit < 0.1) run.conc = 1;
      }
      const ans = r.ok && r.stop !== 'refusal' && r.stop !== 'max_tokens' ? readAnswer(r.json, P.names) : null;
      AI().traceAdd({ action: 'interpret', point_id: id, model: P.model, served_model: r.served || '', effort: P.effort, input_tokens: r.tokens.input, output_tokens: r.tokens.output, thinking_tokens: r.tokens.thinking,
        cache_read_tokens: r.tokens.cache_read, cache_write_tokens: r.tokens.cache_write, usd: r.usd, ms: r.ms, status: r.status || (r.kind === 'network' ? 0 : ''), stop_reason: r.stop || '', refusal_category: r.refusal || '',
        retries: r.retries || 0, request_id: r.requestId || '', label: ans ? ans.label : '', confidence: ans ? ans.confidence : '', image_sha256: sha, error: r.ok ? '' : r.kind });
      if (!r.ok) {
        saveStats();
        if (r.kind === 'rate') run.saw429 = true;
        pause(r.msg);
        if (['auth', 'cors'].includes(r.kind)) { AI().emit(); }
        return;
      }
      if (r.stop === 'refusal') { stats.declined.push(id); saveStats(); changed(); return; }
      if (r.stop === 'max_tokens' && tries === 1) {
        const w2 = worstNext(MAX_TOKENS * 2) - worst;
        if (run.spentRun + run.worst + w2 > run.cap) { run.deferred.add(id); saveStats(); return; }   // not sent again in this run: Resume or Start tries it
        run.worst += w2; run.inflight.set(id, (run.inflight.get(id) || 0) + w2);
        maxTok = MAX_TOKENS * 2; continue;
      }
      if (!ans && tries === 1 && r.stop !== 'max_tokens') {
        if (run.spentRun + run.worst > run.cap) { run.deferred.add(id); saveStats(); return; }
        continue;
      }
      if (!ans) { stats.invalid.push(id); saveStats(); changed(); return; }
      stats.out_sum += r.tokens.output; stats.out_n++; run.outSum += r.tokens.output; run.outN++;
      H().setLabel(ctx, id, { label: ans.label, confidence: ans.confidence, note: ans.reason });
      growTarget();
      run.okCount++;
      if (run.okCount >= 1 && run.conc < 2) run.conc = 2;                      // the first request writes the cache alone
      if (run.okCount >= 5 && !run.saw429 && run.conc < 4) run.conc = 4;       // ramp up slowly (rate limits)
      saveStats();
      return;
    }
  }

  /* ---------------- files ---------------- */
  function files() {
    const f = H().files(ctx), m = AI().model(P.model);
    const ai = {
      model: P.model, model_name: m.name, served_models: stats.served_models.slice(), effort: P.effort, fallbacks: P.fallbacks ? 'default' : 'off',
      image: stats.image || { layout: 'grid', chip_px_sent: P.lay.chip, width: P.lay.w, height: P.lay.h, upscale: 'nearest', format: 'png', tokens_per_image: P.lay.tokens },
      prompt_text: P.system, protocol_text: P.protocol, schema: P.schema.schema,
      requests: stats.requests, retries: stats.retries, declined: stats.declined.slice(), invalid: stats.invalid.slice(),
      tokens: Object.assign({}, stats.tokens), cost_usd: stats.cost_usd, started_utc: stats.started_utc, finished_utc: stats.finished_utc,
      deterministic: false, zoom_fixed: true, max_tokens: MAX_TOKENS,
      sent: 'one image grid per point (views x zoom levels), the band values at the point as a person reads them (reflectance where the image states its scale and offset) and the values of the index views of the project there; never point ids, coordinates, the coordinate system, groups, map classes or other labels',
      notes: 'Each point is a separate request without history. Sampling parameters are not available on this API version, so a repeat run can differ. The model saw only the zoom levels of the project; a person can also zoom.'
    };
    return Promise.all([sha(P.system), sha(P.protocol), sha(JSON.stringify(P.schema.schema))]).then(([a, b, c]) => {
      Object.assign(ai, { prompt_sha256: a, protocol_sha256: b, schema_sha256: c });
      f.record.ai = ai;
      return { base: f.base, csv: f.csv, record: JSON.stringify(f.record, null, 2), trace: AI().traceText() };
    });
  }
  const sha = (t) => PV.sha256(new TextEncoder().encode(t));
  /* kind: 'labels', 'record', 'trace' or 'all'. The record holds the moment of the export, so the same labels and requests are the same record. */
  async function download(kind, btn) {
    const f = await files();
    const F = { labels: { name: f.base + '_labels.csv', text: f.csv, mime: 'text/csv;charset=utf-8' }, record: { name: f.base + '_record.json', text: f.record, mime: 'application/json', same: stats.requests + '|' + f.csv },
      trace: { name: f.base + '_trace.jsonl', text: f.trace, mime: 'application/x-ndjson' } };
    return PV.save(btn || null, kind === 'all' ? [F.labels, F.record, F.trace] : F[kind] ? [F[kind]] : []);
  }

  PV.aiInterp = {
    PILOT, prepare, countPrefix, start, pause, resume, estimateFor, counts, download, files,
    onChange: (fn) => listeners.push(fn),
    state: () => ({ id: P && P.id, phase: run ? run.phase : 'idle', msg: run ? run.msg : '', wait: run ? run.wait : '', spentRun: run ? run.spentRun : 0, cap: run && run.cap, pilot: !!(run && run.target), declined: stats.declined.length, invalid: stats.invalid.length, cost: stats.cost_usd, requests: stats.requests, prefixCounted: !!(P && P.prefixCounted) }),
    params: () => P,
    /* the same prompt, protocol, schema and answer reading for the AI second look of compare.html (js/ai_judge.js) */
    prompt: { systemText, protocolText, schemaOf, requestBody, readAnswer, MAX_TOKENS },
    _test: { systemText, protocolText, schemaOf, requestBody, readAnswer, idOf, imageTag, valuesLine, indexLine, ctx: () => ctx }
  };
})();
