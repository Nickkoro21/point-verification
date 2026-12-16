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
    '- Values at the point are the raw band values of the pixel under the crosshair. Colours use one stretch for the whole image ({LO} to {HI} percentile), so the same material looks the same at every point.',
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
  /* the labelling protocol, made from the project: no coordinates, coordinate system, point ids or map classes */
  function protocolText(v) {
    const bands = v.roles.map((r, b) => (r === 'Other' ? 'Band ' + (b + 1) : r)).filter((r) => r !== 'Ignore');
    const L = ['Labelling protocol', '', 'Image: ' + bands.length + ' bands (' + bands.join(', ') + '), pixel ' + (v.units === 'degree' ? PV.fmtLen(v.R.px, v.units) : (+v.R.px.toPrecision(3)) + ' m') + '.', '', 'Views (rows of the grid, top to bottom):'];
    v.views.forEach((k) => {
      const V = PV.views.byKey(k), rng = PV.views.rangeText(V, v.roles, v.stretch);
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
  const pointText = (vals) => 'Values at the point: ' + vals + '.\nLabel the ground under the crosshair.';
  function requestBody(P, b64, vals, maxTokens) {
    const user = [{ type: 'text', text: pointText(vals) }];
    if (b64) user.unshift({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: b64 } });
    const body = {
      model: P.model, max_tokens: maxTokens || MAX_TOKENS,
      system: [{ type: 'text', text: P.system }, { type: 'text', text: P.protocol, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: user }],
      output_config: { effort: P.effort, format: P.schema }
    };
    return body;
  }
  /* the answer: the first text block, parsed; the label matched to the class list without regard to case */
  function readAnswer(json, names) {
    const blk = ((json && json.content) || []).find((c) => c.type === 'text');
    if (!blk) return null;
    let o; try { o = JSON.parse(blk.text); } catch (e) { const m = /\{[\s\S]*\}/.exec(blk.text); try { o = m ? JSON.parse(m[0]) : null; } catch (e2) { o = null; } }
    if (!o || typeof o.label !== 'string') return null;
    const label = names.find((n) => n.toLowerCase() === o.label.trim().toLowerCase());
    if (!label) return null;
    const conf = ['low', 'medium', 'high'].find((c) => c === String(o.confidence || '').trim().toLowerCase()) || 'low';
    return { label, confidence: conf, reason: String(o.reason || '').replace(/\s+/g, ' ').trim().slice(0, 300) };
  }

  /* ---------------- run state ---------------- */
  const idOf = (modelId, effort, size) => 'ai-' + modelId.replace(/^claude-/, '') + (effort !== AI().model(modelId).effort ? '-' + effort : '') + (size === 'small' ? '-small' : '');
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
    const id = idOf(s.model, effort, s.image);
    ctx = await H().session(id);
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
    const vals = PV.aiGrid.valuesText(v.roles, q.vals, v.isND, v.R), sha = await PV.aiGrid.sha256b64(grid.b64);
    let maxTok = MAX_TOKENS, tries = 0;
    for (;;) {
      tries++;
      const body = requestBody(P, grid.b64, vals, maxTok);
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
      sent: 'one image grid per point (views x zoom levels) and the band values at the point; never point ids, coordinates, the coordinate system, groups, map classes or other labels',
      notes: 'Each point is a separate request without history. Sampling parameters are not available on this API version, so a repeat run can differ. The model saw only the zoom levels of the project; a person can also zoom.'
    };
    return Promise.all([sha(P.system), sha(P.protocol), sha(JSON.stringify(P.schema.schema))]).then(([a, b, c]) => {
      Object.assign(ai, { prompt_sha256: a, protocol_sha256: b, schema_sha256: c });
      f.record.ai = ai;
      return { base: f.base, csv: f.csv, record: JSON.stringify(f.record, null, 2), trace: AI().traceText() };
    });
  }
  const sha = (t) => PV.sha256(new TextEncoder().encode(t));
  async function download(kind) {
    const f = await files();
    if (kind === 'labels') PV.download(f.base + '_labels.csv', f.csv, 'text/csv;charset=utf-8');
    else if (kind === 'record') PV.download(f.base + '_record.json', f.record, 'application/json');
    else if (kind === 'trace') PV.download(f.base + '_trace.jsonl', f.trace, 'application/x-ndjson');
  }

  PV.aiInterp = {
    PILOT, prepare, countPrefix, start, pause, resume, estimateFor, counts, download, files,
    onChange: (fn) => listeners.push(fn),
    state: () => ({ id: P && P.id, phase: run ? run.phase : 'idle', msg: run ? run.msg : '', wait: run ? run.wait : '', spentRun: run ? run.spentRun : 0, cap: run && run.cap, pilot: !!(run && run.target), declined: stats.declined.length, invalid: stats.invalid.length, cost: stats.cost_usd, requests: stats.requests, prefixCounted: !!(P && P.prefixCounted) }),
    params: () => P,
    /* the same prompt, protocol, schema and answer reading for the AI second look of compare.html (js/ai_judge.js) */
    prompt: { systemText, protocolText, schemaOf, requestBody, readAnswer, MAX_TOKENS },
    _test: { systemText, protocolText, schemaOf, requestBody, readAnswer, idOf, ctx: () => ctx }
  };
})();
