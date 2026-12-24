/* Point Verification: AI core: the Anthropic API key, models and prices, requests with retries, costs and the trace. AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});

  /* The key lives only in this closure (never on PV, so it cannot end up in JSON.stringify(PV...), a test hook, a file
     or the trace). It is kept in the sessionStorage of the tab, because every page of the app is a page load of its own;
     "Remember until I close this tab" switches that off. localStorage is never used for it. */
  let key = '', keyOk = false, available = null;
  const SS_KEY = 'pv1:ak', SS_SPENT = 'pv1:aispent', LS_SET = 'pv1:aiset', LS_OUT = 'pv1:aiOut', LS_ASSIST = 'pv1:asset';
  const API = 'https://api.anthropic.com';
  const VERSION = '2026-10-21';

  /* prices in USD per million tokens: input, output, cache read, cache write (5 minutes).
     outPer: output tokens to expect per point at each effort, thinking included, a little above the means measured on a
     drone image (5 views x 3 zoom levels). On 23/12/2026: Sonnet 5.6 low 74, medium 168 (50 points), high 226; Opus 5.6
     low 75, medium 76 (30 points), high 121. On 17/12/2026: Haiku 5.5 low 111, medium 300 to 327, high 436. Ten to
     twenty points where no number is given. Fable is not measured: it keeps the guess of 0.4. */
  const MODELS = [
    { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6', note: 'the usual choice', in: 2, out: 10, cr: 0.1, cw: 2.5, effort: 'medium', fallbacks: true, outPer: { low: 75, medium: 170, high: 230 } },
    { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', note: 'about twice the price', in: 4, out: 20, cr: 0.2, cw: 5, effort: 'medium', fallbacks: true, outPer: { low: 75, medium: 80, high: 125 } },
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', note: 'cheapest, for a quick try', in: 0.1, out: 0.5, cr: 0.01, cw: 0.125, effort: 'medium', fallbacks: false, outPer: { low: 120, medium: 320, high: 450 }, over: { at: 100000, in: 0.5, out: 2.5, cr: 0.05, cw: 0.625 } },
    { id: 'claude-fable-5-2', name: 'Claude Fable 5.2', note: 'most capable, about four times the price', in: 8, out: 40, cr: 0.2, cw: 10, effort: 'high', fallbacks: true, outPer: { low: 210, medium: 300, high: 600 } }
  ];
  const DEFAULT_MODEL = MODELS[0].id;
  /* not offered any more, or only reached when Anthropic retries a declined point on another model: names and prices for the
     cost of such an answer, and for the default effort in the ids of earlier runs */
  const PAST = [
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', in: 4, out: 20, cr: 0.2, cw: 5, effort: 'medium' },
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', in: 2, out: 10, cr: 0.1, cw: 2.5, effort: 'high' },
    { id: 'claude-opus-5', name: 'Claude Opus 5', in: 5, out: 25, cr: 0.5, cw: 6.25, effort: 'high' },
    { id: 'claude-opus-4-8', name: 'Claude Opus 4.8', in: 5, out: 25, cr: 0.5, cw: 6.25, effort: 'high' },
    { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', in: 2, out: 10, cr: 0.2, cw: 2.5, effort: 'high' }
  ];
  /* the models of the assistant (js/ai_chat.js), a list of its own beside that of the AI interpreter. Low effort: short
     answers with small tools */
  const ASSIST = [
    { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', note: 'the usual choice' },
    { id: 'claude-opus-5-6', name: 'Opus 5.6', note: 'about twice the price, a long session can pass {limit}' },
    { id: 'claude-haiku-5-5', name: 'Haiku 5.5', note: 'cheapest, weaker on method' }
  ];
  const known = (id) => MODELS.find((m) => m.id === id) || PAST.find((m) => m.id === id);
  const model = (id) => known(id) || MODELS[0];
  /* the prices of a request: some models cost more when the whole prompt is longer than a limit (over.at tokens) */
  const rates = (m, prompt) => (m.over && prompt > m.over.at ? m.over : m);
  const EFFORTS = ['low', 'medium', 'high'];

  /* ---------------- settings (no secret in them) ---------------- */
  const readLS = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const writeLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } };
  /* the cap is per run (one labelling run, one second look; the assistant has a limit of its own, see assist); it is stored as cap_per_run_usd,
     and the field cap of 0.4.1 and earlier is still read */
  const stored = readLS(LS_SET, {}) || {};
  const settings = Object.assign({ model: DEFAULT_MODEL, effort: '', cap: 2, image: 'standard', fallbacks: false, workspace: '' }, stored);
  delete settings.cap_per_run_usd;
  if (Number.isFinite(stored.cap_per_run_usd) && stored.cap_per_run_usd > 0) settings.cap = stored.cap_per_run_usd;
  if (!MODELS.some((m) => m.id === settings.model)) { settings.model = DEFAULT_MODEL; settings.effort = ''; }      // saved with a model that is not offered any more
  const effortOf = () => (EFFORTS.includes(settings.effort) ? settings.effort : model(settings.model).effort);
  function setSettings(o) {
    Object.assign(settings, o);
    if (o.model && !o.effort) settings.effort = '';              // a new model starts at its own default effort
    writeLS(LS_SET, { model: settings.model, effort: settings.effort, cap_per_run_usd: settings.cap, image: settings.image, fallbacks: settings.fallbacks, workspace: settings.workspace });
    emit();
  }

  /* the assistant's own settings: model, limit of one conversation in USD, and whether the key stays for the tab */
  const assist = Object.assign({ model: ASSIST[0].id, cap: 1, keep: true }, readLS(LS_ASSIST, {}) || {});
  if (!ASSIST.some((m) => m.id === assist.model)) assist.model = ASSIST[0].id;
  if (!(Number.isFinite(assist.cap) && assist.cap > 0)) assist.cap = 1;
  assist.keep = assist.keep !== false;
  function setAssist(o) { Object.assign(assist, o); writeLS(LS_ASSIST, { model: assist.model, cap: assist.cap, keep: assist.keep }); emit(); }
  let assistIds = null;                                      // the assistant's models this key may use; null: not known
  const assistModel = () => (assistIds && !assistIds.includes(assist.model) ? assistIds[0] : assist.model);

  /* ---------------- listeners ---------------- */
  const subs = [];
  const on = (fn) => subs.push(fn);
  function emit() { subs.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } }); }

  /* ---------------- key ---------------- */
  const looksLikeKey = (k) => /^sk-ant-[A-Za-z0-9_-]{10,}$/.test(k);
  /* the value of ANTHROPIC_API_KEY in the text of a .env or .txt file; nothing else of the file is kept */
  function keyFromFile(text) {
    const m = /^[ \t]*(?:export[ \t]+)?ANTHROPIC_API_KEY[ \t]*=[ \t]*["']?([^"'\s#]+)/m.exec(String(text || ''));
    return m ? m[1] : '';
  }
  function headers(extra) {
    const h = { 'content-type': 'application/json', 'anthropic-version': VERSION, 'anthropic-dangerous-direct-browser-access': 'true', authorization: 'Bearer ' + key };
    if (settings.workspace) h['anthropic-workspace-id'] = settings.workspace;
    return Object.assign(h, extra || {});
  }
  /* check a key with GET /v1/models (free): {ok, msg, available}. remember: keep it until the tab is closed (the default) */
  async function connect(k, remember) {
    if (remember == null) remember = assist.keep;
    k = String(k || '').trim();
    if (!k) return { ok: false, msg: 'Paste your key, or open a key file.' };
    if (!looksLikeKey(k)) return { ok: false, msg: 'This does not look like an Anthropic API key. It starts with sk-ant-.' };
    const old = key; key = k;
    const r = await call({ method: 'GET', path: '/v1/models?limit=1000', action: 'models' });
    if (!r.ok) { key = old; return { ok: false, msg: r.msg, kind: r.kind }; }
    keyOk = true;
    const ids = new Set(((r.json && r.json.data) || []).map((m) => m.id));
    available = MODELS.filter((m) => ids.has(m.id)).map((m) => m.id);
    if (!available.length) available = null;                   // an unexpected list: do not hide anything
    assistIds = ASSIST.filter((m) => ids.has(m.id)).map((m) => m.id); if (!assistIds.length) assistIds = null;
    if (available && !available.includes(settings.model)) setSettings({ model: available[0] });
    try { if (remember) sessionStorage.setItem(SS_KEY, k); else sessionStorage.removeItem(SS_KEY); } catch (e) { /* blocked */ }
    emit();
    return { ok: true, available };
  }
  /* a key kept from before a reload of this tab: check it again */
  const recheck = () => (key ? connect(key, remembered()) : Promise.resolve({ ok: false, msg: '' }));
  function forget() {
    key = ''; keyOk = false; available = null; assistIds = null;
    try { sessionStorage.removeItem(SS_KEY); } catch (e) { /* blocked */ }
    emit();
  }
  /* a key remembered in this tab comes back after a reload; it is checked again the first time the drawer opens */
  try { const k = sessionStorage.getItem(SS_KEY); if (k && looksLikeKey(k)) key = k; } catch (e) { /* blocked */ }
  const remembered = () => { try { return !!sessionStorage.getItem(SS_KEY); } catch (e) { return false; } };

  /* ---------------- costs ---------------- */
  function usageOf(u, requested) {
    u = u || {};
    const its = Array.isArray(u.iterations) && u.iterations.length ? u.iterations : [u];
    let usd = 0;
    const t = { input: 0, output: 0, thinking: 0, cache_read: 0, cache_write: 0 };
    for (const it of its) {
      const m = known(it.model) || model(requested);
      const i = it.input_tokens || 0, o = it.output_tokens || 0, cr = it.cache_read_input_tokens || 0, cw = it.cache_creation_input_tokens || 0;
      const p = rates(m, i + cr + cw);
      t.input += i; t.output += o; t.cache_read += cr; t.cache_write += cw;
      const hour = Math.min(cw, (it.cache_creation && it.cache_creation.ephemeral_1h_input_tokens) || 0);      // kept for an hour (the assistant): twice the price of input, where five minutes cost p.cw
      usd += (i * p.in + o * p.out + cr * p.cr + (cw - hour) * p.cw + hour * 2 * p.in) / 1e6;
    }
    t.thinking = (u.output_tokens_details && u.output_tokens_details.thinking_tokens) || 0;
    return { tokens: t, usd: Math.round(usd * 1e6) / 1e6 };
  }
  /* image tokens of a w x h image */
  const imageTokens = (w, h) => Math.ceil(w / 28) * Math.ceil(h / 28);
  /* output tokens to expect per point, learnt from earlier runs (only numbers are kept) */
  function outEstimate(id, effort) {
    const learnt = readLS(LS_OUT, {})[id + '|' + effort];
    const m = MODELS.find((x) => x.id === id) || MODELS[0];
    return learnt && learnt.n >= 5 ? Math.round(learnt.avg) : m.outPer[effort] || m.outPer[m.effort];
  }
  function learnOut(id, effort, avg, n) {
    if (!n) return;
    const o = readLS(LS_OUT, {}), k = id + '|' + effort, old = o[k] || { avg: 0, n: 0 };
    o[k] = { avg: (old.avg * old.n + avg * n) / (old.n + n), n: old.n + n };
    writeLS(LS_OUT, o);
  }
  /* cost of n points: the fixed prefix is written to the cache once and read for every later point */
  function estimate(o) {
    const m = model(o.model), n = o.n;
    if (!n) return { usd: 0, upTo: 0 };
    const base = (o.prefix * m.cw + Math.max(0, n - 1) * o.prefix * m.cr + n * o.perPoint * m.in) / 1e6;
    const spare = 1.03;                                         // a retry or a spare point now and then: the 250 labelling requests of the pilot of 17/12 needed none
    return { usd: (base + (n * o.out * m.out) / 1e6) * spare, upTo: (base + (n * Math.max(o.out * 3, o.model === 'claude-fable-5-2' ? 800 : 600) * m.out) / 1e6) * spare };
  }
  /* the most a request can cost: every input token written to the cache, and max_tokens of output */
  const worstCost = (id, inputTokens, maxTokens, hour) => { const m = rates(model(id), inputTokens); return (inputTokens * (hour ? 2 * m.in : Math.max(m.in, m.cw)) + maxTokens * m.out) / 1e6; };
  const money = (usd) => '$' + (usd >= 100 ? usd.toFixed(0) : usd >= 0.995 || usd === 0 ? usd.toFixed(2) : usd >= 0.01 ? usd.toFixed(2) : usd.toFixed(3));

  /* spent in this tab, over every request */
  let spent = 0;
  try { spent = parseFloat(sessionStorage.getItem(SS_SPENT)) || 0; } catch (e) { /* blocked */ }
  function addSpent(usd) { spent += usd; try { sessionStorage.setItem(SS_SPENT, String(spent)); } catch (e) { /* blocked */ } }

  /* ---------------- the trace: one JSON line per request, never the key, images or prompts ---------------- */
  let traceKey = '', trace = [], seq = 0;
  function bindTrace(k) {
    traceKey = k ? 'pv1:aitrace:' + k : '';
    trace = traceKey ? readLS(traceKey, []) || [] : [];
    seq = trace.reduce((a, e) => Math.max(a, e.seq || 0), 0);
  }
  /* the assistant's requests have a trace of their own (this tab only), so the trace of a labelling run or a second
     look holds only its own requests and its cost equals the record's */
  const chatTrace = [];
  let chatSeq = 0;
  function traceAdd(e) {
    const isChat = e && e.action === 'chat';
    const line = Object.assign({ utc: new Date().toISOString(), page: (location.pathname.split('/').pop() || 'index.html'), seq: isChat ? ++chatSeq : ++seq }, e);
    if (isChat) { chatTrace.push(line); return line; }
    trace.push(line);
    if (traceKey) writeLS(traceKey, trace);
    return line;
  }
  const traceText = (which) => { const t = which === 'chat' ? chatTrace : trace; return t.map((e) => JSON.stringify(e)).join('\n') + (t.length ? '\n' : ''); };

  /* ---------------- requests ---------------- */
  const sleep = (ms, signal) => new Promise((r) => { const t = setTimeout(r, ms); if (signal) signal.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });   // Stop ends the wait too
  const backoffMs = (k) => Math.min(8000, 500 * Math.pow(2, k)) * (0.75 + Math.random() * 0.5);
  /* what an error means for the user, and whether to try again */
  function classify(status, json, hdr) {
    const err = (json && json.error) || {}, m = String(err.message || ''), code = (err.details && err.details.error_code) || '';
    if (status === 401 && /CORS requests are not allowed/i.test(m)) return { kind: 'cors', msg: 'Your Anthropic organisation blocks requests from a browser (for example with zero data retention). Use a key from another workspace or organisation.' };
    if (status === 401) return { kind: 'auth', msg: 'Anthropic did not accept this key. Check it in the Claude Console, or paste it again.' };
    if (/workspace/i.test(m) && (status === 400 || status === 403)) return { kind: 'workspace', msg: 'This key needs a workspace ID. Add it under More settings.' };
    if (status === 402) return { kind: 'billing', msg: 'Anthropic reports a billing problem. Add credit or check payment in the Claude Console.' };
    if (status === 403) return { kind: 'forbidden', msg: 'This key may not use this model. Choose another model.' };
    if (status === 404) return { kind: 'model', msg: 'This model is not available for this key. Choose another model.' };
    if (status === 413) return { kind: 'size', msg: 'The request is too large for Anthropic. Choose Small images under More settings.' };
    if ((status === 429 && code === 'enforced_spend_limit_reached') || (status === 400 && /usage limits/i.test(m))) return { kind: 'spend', msg: 'Your Anthropic spend limit is reached. Raise it in the Claude Console; the labels so far are saved.' };
    if (status === 429) {
      const ra = parseFloat(hdr && hdr.get('retry-after'));
      if (Number.isFinite(ra)) return { kind: 'rate', retry: 'wait', waitMs: Math.max(500, ra * 1000), msg: 'Anthropic asks us to slow down.' };
      return { kind: 'rate', msg: 'Anthropic asks us to slow down. The run is paused; press Resume in a minute.' };
    }
    if (status >= 500 || status === 408) {
      const noRetry = hdr && hdr.get('x-should-retry') === 'false';
      return { kind: 'busy', retry: noRetry ? '' : 'backoff', msg: 'Anthropic is busy. The run is paused; press Resume to try again.' };
    }
    if (status === 400) return { kind: 'request', msg: 'Anthropic did not accept the request' + (m ? ': ' + (m.length > 160 ? m.slice(0, 160) + '…' : m) : '.') };
    return { kind: 'other', msg: 'Anthropic answered with an error (' + status + ').' };
  }
  /* one request with retries: {ok, status, json, headers, ms, retries, kind, msg}. onWait(seconds, msg) tells the
     page that a retry waits. The key is only ever in the request headers. */
  async function call(o) {
    const t0 = performance.now();
    let waits = 0, backs = 0, retries = 0;
    for (;;) {
      if (!key) return { ok: false, kind: 'nokey', msg: 'Connect your Anthropic API key first.', retries, ms: 0 };
      let res, json = null;
      try {
        res = await fetch(API + o.path, { method: o.method || 'POST', headers: headers(o.headers), body: o.body ? JSON.stringify(o.body) : undefined });
      } catch (e) {
        return { ok: false, kind: 'network', msg: 'Could not reach api.anthropic.com. Check your connection; the run is paused.', retries, ms: performance.now() - t0 };
      }
      try { json = await res.json(); } catch (e) { json = null; }
      if (res.ok) return { ok: true, status: res.status, json, headers: res.headers, retries, ms: performance.now() - t0 };
      const c = classify(res.status, json, res.headers);
      if (c.retry === 'wait' && waits < 5) { waits++; retries++; if (o.onWait) o.onWait(Math.round(c.waitMs / 1000), c.msg); await sleep(c.waitMs); continue; }
      if (c.retry === 'backoff' && backs < 3) { const w = backoffMs(backs); backs++; retries++; if (o.onWait) o.onWait(Math.max(1, Math.round(w / 1000)), 'Anthropic is busy.'); await sleep(w); continue; }
      if (c.kind === 'auth' || c.kind === 'cors') keyOk = false;
      if (c.kind === 'workspace') settings.needWorkspace = true;
      return Object.assign({ ok: false, status: res.status, json, headers: res.headers, retries, ms: performance.now() - t0, requestId: res.headers.get('request-id') || '' }, c);
    }
  }
  /* POST /v1/messages; the cost is added to this tab and a trace line is written */
  async function messages(body, meta) {
    meta = meta || {};
    const m = model(body.model), hdr = {};
    if (meta.fallbacks && m.fallbacks) { hdr['anthropic-beta'] = 'server-side-fallback-2026-07-01'; body = Object.assign({}, body, { fallbacks: 'default' }); }
    const r = await call({ path: '/v1/messages', body, headers: hdr, onWait: meta.onWait, action: meta.action });
    const out = { ok: r.ok, kind: r.kind, msg: r.msg, status: r.status, ms: Math.round(r.ms || 0), retries: r.retries, json: r.json, requestId: r.headers ? r.headers.get('request-id') || '' : '' };
    out.remaining = r.headers ? { req: parseFloat(r.headers.get('anthropic-ratelimit-requests-remaining')), reqLimit: parseFloat(r.headers.get('anthropic-ratelimit-requests-limit')) } : null;
    if (r.ok && r.json) {
      const u = usageOf(r.json.usage, body.model);
      out.usd = u.usd; out.tokens = u.tokens; out.served = r.json.model || body.model; out.stop = r.json.stop_reason;
      out.refusal = (r.json.stop_details && r.json.stop_details.category) || null;
      addSpent(u.usd);
    } else { out.usd = 0; out.tokens = { input: 0, output: 0, thinking: 0, cache_read: 0, cache_write: 0 }; }
    emit();
    return out;
  }
  /* POST /v1/messages with stream: true (the assistant). The server-sent events are put back together into one message
     {content, stop_reason, usage}; onText(t) gets each piece of visible text as it comes. Tool inputs are parsed strictly
     at the end of their block; one that does not parse keeps its raw text in _bad (the caller answers it as an error).
     Retries as call() does, but only before the first event: a stream that fails half-way is not sent again. */
  async function stream(body, meta, onText) {
    meta = meta || {};
    const m = model(body.model), hdr = {};
    if (meta.fallbacks && m.fallbacks) { hdr['anthropic-beta'] = 'server-side-fallback-2026-07-01'; body = Object.assign({}, body, { fallbacks: 'default' }); }
    body = Object.assign({}, body, { stream: true });
    const t0 = performance.now();
    let waits = 0, backs = 0, retries = 0;
    const fail = (o) => Object.assign({ ok: false, retries, ms: Math.round(performance.now() - t0), usd: 0, tokens: { input: 0, output: 0, thinking: 0, cache_read: 0, cache_write: 0 } }, o);
    for (;;) {
      if (!key) return fail({ kind: 'nokey', msg: 'Connect your Anthropic API key first.' });
      let res;
      try { res = await fetch(API + '/v1/messages', { method: 'POST', headers: headers(hdr), body: JSON.stringify(body), signal: meta.signal }); }
      catch (e) { return fail(e && e.name === 'AbortError' ? { kind: 'abort', msg: 'Stopped.' } : { kind: 'network', msg: 'Could not reach api.anthropic.com. Check your connection and ask again.' }); }
      if (!res.ok) {
        let json = null; try { json = await res.json(); } catch (e) { json = null; }
        const c = classify(res.status, json, res.headers);
        if (c.retry === 'wait' && waits < 5) { waits++; retries++; if (meta.onWait) meta.onWait(Math.round(c.waitMs / 1000), c.msg); await sleep(c.waitMs, meta.signal); continue; }
        if (c.retry === 'backoff' && backs < 3) { const w = backoffMs(backs); backs++; retries++; if (meta.onWait) meta.onWait(Math.max(1, Math.round(w / 1000)), 'Anthropic is busy.'); await sleep(w, meta.signal); continue; }
        if (c.kind === 'auth' || c.kind === 'cors') { keyOk = false; emit(); }
        return fail(Object.assign({ status: res.status, requestId: res.headers.get('request-id') || '' }, c));
      }
      const msg = { id: '', model: body.model, content: [], stop_reason: null, stop_details: null, usage: {} };
      const blocks = [];
      let err = null;
      const onEvent = (ev) => {
        if (ev.type === 'message_start' && ev.message) { msg.id = ev.message.id || ''; msg.model = ev.message.model || body.model; Object.assign(msg.usage, ev.message.usage || {}); }
        else if (ev.type === 'content_block_start') { const b = JSON.parse(JSON.stringify(ev.content_block || {})); if (b.type === 'tool_use') { b._json = ''; } blocks[ev.index] = b; }
        else if (ev.type === 'content_block_delta') {
          const b = blocks[ev.index], d = ev.delta || {};
          if (!b) return;
          if (d.type === 'text_delta') { b.text = (b.text || '') + d.text; if (onText) onText(d.text); }
          else if (d.type === 'thinking_delta') b.thinking = (b.thinking || '') + d.thinking;
          else if (d.type === 'signature_delta') b.signature = (b.signature || '') + d.signature;
          else if (d.type === 'input_json_delta') b._json += d.partial_json || '';
        } else if (ev.type === 'content_block_stop') {
          const b = blocks[ev.index];
          if (b && b.type === 'tool_use') { const raw = b._json; delete b._json; try { b.input = raw.trim() ? JSON.parse(raw) : {}; } catch (e) { b.input = {}; b._bad = raw; } }
        } else if (ev.type === 'message_delta') {
          if (ev.delta) { if (ev.delta.stop_reason) msg.stop_reason = ev.delta.stop_reason; if (ev.delta.stop_details) msg.stop_details = ev.delta.stop_details; }
          Object.assign(msg.usage, ev.usage || {});
        } else if (ev.type === 'error') err = ev.error || { type: 'api_error' };
      };
      try {
        const rd = res.body.getReader(), dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await rd.read();
          if (value) buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
            const chunk = buf.slice(0, i); buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
            const data = chunk.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
            if (data) { try { onEvent(JSON.parse(data)); } catch (e) { /* a line that is not JSON: skip it */ } }
          }
          if (done) break;
        }
      } catch (e) {
        /* once message_start has come, Anthropic bills the input (and any output so far): count it here too */
        let u0 = null;
        if (msg.id || Object.keys(msg.usage).length) { u0 = usageOf(msg.usage, body.model); if (u0.usd) addSpent(u0.usd); emit(); }
        const f = fail(e && e.name === 'AbortError' ? { kind: 'abort', msg: 'Stopped.' } : { kind: 'network', msg: 'The connection to api.anthropic.com broke during the answer. Ask again.' });
        return u0 ? Object.assign(f, { usd: u0.usd, tokens: u0.tokens }) : f;
      }
      msg.content = blocks.filter(Boolean);
      const u = usageOf(msg.usage, body.model);
      if (u.usd) addSpent(u.usd);
      emit();
      if (err) return Object.assign(fail({ kind: /overloaded|api_error/.test(err.type || '') ? 'busy' : 'other', msg: /overloaded|api_error/.test(err.type || '') ? 'Anthropic is busy. Ask again in a moment.' : 'Anthropic stopped the answer with an error' + (err.message ? ': ' + err.message : '.') }), { usd: u.usd, tokens: u.tokens });
      if (!msg.stop_reason) return Object.assign(fail({ kind: 'network', msg: 'The answer stopped before it was complete. Ask again.' }), { usd: u.usd, tokens: u.tokens });
      return { ok: true, message: msg, usd: u.usd, tokens: u.tokens, served: msg.model, stop: msg.stop_reason, refusal: (msg.stop_details && msg.stop_details.category) || null, retries, ms: Math.round(performance.now() - t0), requestId: res.headers.get('request-id') || '' };
    }
  }
  /* POST /v1/messages/count_tokens (free) */
  async function countTokens(body) {
    const r = await call({ path: '/v1/messages/count_tokens', body, action: 'count' });
    return r.ok && r.json && Number.isFinite(r.json.input_tokens) ? r.json.input_tokens : null;
  }

  PV.ai = {
    MODELS, EFFORTS, model, settings, effortOf, setSettings, on, emit,
    ASSIST, assist, setAssist, assistModel, assistAvailable: () => assistIds,
    connect, recheck, forget, keyFromFile, looksLikeKey,
    connected: () => !!key && keyOk, hasKey: () => !!key, remembered, available: () => available,
    messages, stream, countTokens, usageOf, imageTokens, estimate, worstCost, outEstimate, learnOut, money,
    spent: () => spent, bindTrace, traceAdd, traceText, traceCount: (which) => (which === 'chat' ? chatTrace : trace).length,
    _classify: classify
  };
})();
