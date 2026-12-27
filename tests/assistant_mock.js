// Point Verification: the mocked Anthropic API of the assistant tests, and small tools they share. AGPL-3.0-or-later
// Not a test of its own. Every request to api.anthropic.com is answered here (request interception), so the tests need no key,
// cost nothing and keep every body that was sent. Any other address that is not a file is written to mock.other and refused.
//   const T = require('./assistant_mock.js'); const m = T.mock(); await m.attach(page);
//   m.plan.push({ blocks: [T.use('read_page', { part: 'now' })] }, { blocks: [T.text('Done.')] });
// One plan is one answer: { blocks, stop, in, cr, cw, cw1, out, status, error, headers, cut, hold }.
//   in, cr, cw, cw1, out: tokens of input, read from the cache, written to it (cw), of these kept for an hour (cw1), and output
//   status: an answer with this HTTP status in place of the stream; error: its body
//   cut:    the stream ends after this many events (a lost connection)
//   hold:   a promise; the answer waits for it
// T.imagery(m, scenes) answers the search of Find imagery (Earth Search) with made-up Sentinel-2 scenes; m.searches keeps what was asked.
// T.scene(m) answers with one scene whose pixels can be read too, and with the two elevation sources over it. m.gem and m.cop: 'yes', 'none' (no
// heights there) or 'fail' (no answer). SCENE_BOX is an area inside it, west, south, east, north.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/');
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const KEY = 'sk-ant-madeup-assistant-NotARealKey-0123456789';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-expose-headers': '*' };
const MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (t) => ({ type: 'text', text: t }), think = () => ({ type: 'thinking' }), use = (name, input, raw) => ({ type: 'tool_use', name, input, raw });

/* the events of one streamed answer, and the blocks as the page must send them back */
function sse(plan, n, model) {
  const ev = [{ type: 'message_start', message: { id: 'msg_' + n, type: 'message', role: 'assistant', model, content: [], stop_reason: null, usage: { input_tokens: plan.in == null ? 900 : plan.in, output_tokens: 1, cache_read_input_tokens: plan.cr || 0, cache_creation_input_tokens: plan.cw || 0, ...(plan.cw1 ? { cache_creation: { ephemeral_5m_input_tokens: plan.cw - plan.cw1, ephemeral_1h_input_tokens: plan.cw1 } } : {}) } } }], blocks = [];
  const add = (index, start, deltas) => { ev.push({ type: 'content_block_start', index, content_block: start }); deltas.forEach((delta) => ev.push({ type: 'content_block_delta', index, delta })); ev.push({ type: 'content_block_stop', index }); };
  (plan.blocks || []).forEach((b, i) => {
    if (b.type === 'thinking') { const signature = 'sig-' + n + '-' + i; add(i, { type: 'thinking', thinking: '', signature: '' }, [{ type: 'signature_delta', signature }]); blocks.push({ type: 'thinking', thinking: '', signature }); return; }
    const raw = b.type === 'text' ? b.text : b.raw != null ? b.raw : JSON.stringify(b.input), h = Math.ceil(raw.length / 2), parts = [raw.slice(0, h), raw.slice(h)];
    if (b.type === 'text') { add(i, { type: 'text', text: '' }, parts.map((t) => ({ type: 'text_delta', text: t }))); blocks.push({ type: 'text', text: raw }); return; }
    const id = b.id || 'toolu_mock_' + n + '_' + i;
    add(i, { type: 'tool_use', id, name: b.name, input: {} }, parts.map((t) => ({ type: 'input_json_delta', partial_json: t }))); blocks.push({ type: 'tool_use', id, name: b.name, input: b.input });
  });
  const stop = plan.stop || ((plan.blocks || []).some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn');
  ev.push({ type: 'message_delta', delta: { stop_reason: stop, stop_details: stop === 'refusal' ? { type: 'refusal', category: 'cyber', explanation: '' } : null }, usage: { output_tokens: plan.out == null ? 40 : plan.out } }, { type: 'message_stop' });
  return { blocks, body: (plan.cut ? ev.slice(0, plan.cut) : ev).map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join('') };
}

function mock(o) {
  const m = Object.assign({ bodies: [], raw: [], sent: [], plan: [], models: MODELS.slice(), n: 0, checks: 0, other: [], heads: [], errs: [], say: [] }, o);
  const json = (req, status, body, headers) => req.respond({ status, headers: Object.assign({}, CORS, { 'content-type': 'application/json', 'request-id': 'req_' + m.n }, headers), body: JSON.stringify(body) });
  m.answer = async (req) => {
    const u = req.url();
    if (/^(file|data|blob|about):/.test(u)) return req.continue();
    if (m.route && m.route(req, u)) return undefined;
    if (!u.startsWith('https://api.anthropic.com/')) { m.other.push(u); return req.abort('blockedbyclient'); }
    if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
    m.heads.push(req.headers());
    if (!(req.headers().authorization || '').includes(m.key || KEY)) return json(req, 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    if (/\/v1\/models/.test(u)) { m.checks++; return json(req, 200, { data: m.models.map((id) => ({ id, type: 'model' })), has_more: false }); }
    if (/count_tokens/.test(u)) return json(req, 200, { input_tokens: 1900 });
    const raw = req.postData() || '{}', body = JSON.parse(raw), plan = m.plan.shift() || (m.always ? m.always(body) : { blocks: [text('OK.')] }), n = ++m.n;
    m.bodies.push(body); m.raw.push(raw);
    if (plan.hold) await plan.hold;
    if (plan.status) { m.sent.push(null); return json(req, plan.status, plan.error || { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, plan.headers).catch(() => {}); }
    const a = sse(plan, n, body.model); m.sent.push(plan.cut ? null : a.blocks);
    return req.respond({ status: 200, headers: Object.assign({}, CORS, { 'content-type': 'text/event-stream', 'request-id': 'req_' + n }), body: a.body }).catch(() => {});   // the page may have stopped the request
  };
  m.attach = async (page) => {
    page.setDefaultNavigationTimeout(120000);
    page.on('pageerror', (e) => m.errs.push('pageerror: ' + e.message));
    page.on('console', (c) => { m.say.push(c.text()); if (c.type() === 'error' && !/Failed to load resource|ERR_BLOCKED_BY_CLIENT|ERR_FAILED/.test(c.text())) m.errs.push('console: ' + c.text()); });
    page.on('dialog', (d) => (m.dialog ? m.dialog(d) : d.accept()).catch(() => {}));
    await page.setRequestInterception(true);
    page.on('request', (r) => m.answer(r).catch(() => {}));
    return page;
  };
  return m;
}

/* the catalogue of Find imagery: scenes [{ day, west, south, east, north }], one tile each. Only the list is answered, never a pixel */
function imagery(m, scenes) {
  const BANDS = [['blue', 10], ['green', 10], ['red', 10], ['nir', 10], ['rededge1', 20], ['rededge2', 20], ['rededge3', 20], ['nir08', 20], ['swir16', 20], ['swir22', 20]];
  const feat = (q, i) => ({ type: 'Feature', stac_version: '1.0.0', id: 'S2A_T35SMD_' + q.day.replace(/-/g, '') + '_' + i, collection: 'sentinel-2-c1-l2a', bbox: [q.west, q.south, q.east, q.north], links: [],
    geometry: { type: 'Polygon', coordinates: [[[q.west, q.south], [q.east, q.south], [q.east, q.north], [q.west, q.north], [q.west, q.south]]] }, properties: { datetime: q.day + 'T09:09:46.785Z', platform: 'sentinel-2a', 'eo:cloud_cover': 5 + i, 'proj:epsg': 32635 },
    assets: Object.fromEntries(BANDS.map(([k, px]) => [k, { href: 'https://e84-mock.s3.us-west-2.amazonaws.com/' + i + '/' + k + '.tif', type: 'image/tiff', 'raster:bands': [{ nodata: 0, data_type: 'uint16', spatial_resolution: px, scale: 0.0001, offset: -0.1 }], 'proj:transform': [px, 0, 399960, 0, -px, 4400040] }])) });
  m.searches = [];
  m.route = (req, u) => {
    if (!u.startsWith('https://earth-search.aws.element84.com/v1/search')) return false;
    if (req.method() === 'OPTIONS') { req.respond({ status: 204, headers: CORS, body: '' }); return true; }
    const b = JSON.parse(req.postData() || '{}'); m.searches.push(b.bbox || b.intersects);
    req.respond({ status: 200, headers: Object.assign({}, CORS, { 'content-type': 'application/json' }), body: JSON.stringify({ type: 'FeatureCollection', features: scenes.map(feat), links: [] }) }); return true;
  };
}

/* one scene with pixels: 400 x 400 of 10 m, and heights of 15 m (GEM-15) and 30 m (Copernicus DEM) over the same place */
const SCENE_BOX = [26.78, 39.095, 26.80, 39.11];
function scene(m) {
  const S3 = 'https://e84-mock.s3.us-west-2.amazonaws.com/', GEM = 'https://storage.googleapis.com/climate-and-sustainability/gem-15_v1.1.0/', PC = 'https://elevationeuwest.blob.core.windows.net/copernicus-dem/mock/', files = {};
  const slope = (a) => (x, y) => a + ((x + y) >> 3), file = (u) => { const k = u.split('/').pop(); if (files[k]) return files[k];
    const h = { 'dsm.tif': [270, 15, 130], 'dtm.tif': [270, 15, 120], 'cop.tif': [135, 30, 128] }[k]; return (files[k] = h ? tif(h[0], h[0], [slope(h[2])], 480000, 4330000, h[1]) : tif(400, 400, [(x, y) => 1500 + 7 * (x % 60) + 5 * (y % 40) + k.length * 40], 480000, 4330000, 10)); };
  imagery(m, [{ day: '2025-07-12', west: 26.2, south: 38.7, east: 27.2, north: 39.6 }]); const find = m.route; m.gem = 'yes'; m.cop = 'yes'; m.asked = [];
  m.route = (req, u) => {
    if (find(req, u)) return true;
    const json = (o, status) => { req.respond({ status: status || 200, headers: Object.assign({}, CORS, { 'content-type': 'application/json' }), body: JSON.stringify(o) }); return true; }, p = u.split('?')[0], dead = () => { req.abort('failed'); return true; };
    if (!/amazonaws|storage\.googleapis\.com\/climate|planetarycomputer|blob\.core\.windows/.test(p)) return false;
    if (req.method() === 'OPTIONS') { req.respond({ status: 204, headers: CORS, body: '' }); return true; }
    m.asked.push(p);
    if (/\/sas\/v1\/token\//.test(p)) return json({ token: 'st=mock&se=later&sig=x', 'msft:expiry': new Date(Date.now() + 45 * 60000).toISOString() });
    if (/\/search$/.test(p)) return m.cop === 'fail' ? dead() : json({ type: 'FeatureCollection', links: [], features: m.cop === 'none' ? [] : [{ type: 'Feature', stac_version: '1.0.0', id: 'cop_mock', collection: 'cop-dem-glo-30', bbox: [26, 39, 27, 40], links: [], geometry: { type: 'Polygon', coordinates: [[[26, 39], [27, 39], [27, 40], [26, 40], [26, 39]]] }, properties: { datetime: '2021-04-22T00:00:00Z', 'proj:epsg': 32635 }, assets: { data: { href: PC + 'cop.tif', type: 'image/tiff' } } }] });
    if (p.startsWith(GEM + 'stac/')) {
      if (m.gem === 'fail') return dead();
      const h = (k) => ({ href: GEM + 'w26s39/' + k + '.tif', type: 'image/tiff', 'proj:epsg': 32635, 'raster:bands': [{ name: k, data_type: 'uint16', spatial_resolution: 15 }] });
      return m.gem === 'yes' && p.endsWith('/w26s39.json') ? json({ type: 'Feature', stac_version: '1.0.0', id: 'gem-15_w26s39', collection: 'gem-15', bbox: [26, 39, 27, 40], links: [], properties: { datetime: '2025-01-01T00:00:00Z', 'proj:epsg': 32635 }, assets: { dsm: h('dsm'), dtm: h('dtm') } }) : json({ code: 'NoSuchKey' }, 404);
    }
    if (!/\.tif$/.test(p)) return dead();
    const b = file(p), r = /bytes=(\d+)-(\d*)/.exec(req.headers().range || ''), H = Object.assign({ 'content-type': 'image/tiff', 'accept-ranges': 'bytes' }, CORS); if (!r) { req.respond({ status: 200, headers: H, body: b }); return true; }
    const a = +r[1], z = Math.min(r[2] ? +r[2] : b.length - 1, b.length - 1); req.respond({ status: 206, headers: Object.assign({ 'content-range': 'bytes ' + a + '-' + z + '/' + b.length }, H), body: b.subarray(a, z + 1) }); return true;
  };
}

/* a GeoTIFF of 16-bit bands: uncompressed, one strip, EPSG:32635 */
function tif(w, h, bands, x0, y0, px) {
  const nb = bands.length, t = [], add = (id, ty, v) => t.push({ id, ty, v }), size = { 3: 2, 4: 4, 12: 8 };
  const data = Buffer.alloc(w * h * nb * 2);
  for (let i = 0, k = 0; i < w * h; i++) for (let b = 0; b < nb; b++, k += 2) data.writeUInt16LE(bands[b](i % w, Math.floor(i / w)) & 65535, k);
  add(256, 3, [w]); add(257, 3, [h]); add(258, 3, bands.map(() => 16)); add(259, 3, [1]); add(262, 3, [1]); add(273, 4, [0]); add(277, 3, [nb]); add(278, 3, [h]); add(279, 4, [data.length]); add(284, 3, [1]);
  add(33550, 12, [px, px, 0]); add(33922, 12, [0, 0, 0, x0, y0, 0]); add(34735, 3, [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 32635]);
  let at = 8 + 2 + t.length * 12 + 4;
  t.forEach((q) => { const n = q.v.length * size[q.ty]; if (n > 4) { q.off = at; at += n + (n & 1); } });
  t.find((q) => q.id === 273).v = [at];
  const out = Buffer.alloc(at + data.length), put = (o, ty, v) => (ty === 3 ? out.writeUInt16LE(v, o) : ty === 4 ? out.writeUInt32LE(v, o) : out.writeDoubleLE(v, o));
  out.write('II', 0); out.writeUInt16LE(42, 2); out.writeUInt32LE(8, 4); out.writeUInt16LE(t.length, 8);
  t.forEach((q, i) => { const o = 10 + i * 12; out.writeUInt16LE(q.id, o); out.writeUInt16LE(q.ty, o + 2); out.writeUInt32LE(q.v.length, o + 4); if (q.off) out.writeUInt32LE(q.off, o + 8); q.v.forEach((v, k) => put((q.off || o + 8) + k * size[q.ty], q.ty, v)); });
  data.copy(out, at);
  return out;
}
/* what the API asks of a list of messages: every call has exactly one result, in the very next message, before anything else */
function pairs(messages) {
  const bad = [];
  messages.forEach((x, i) => {
    const uses = x.role === 'assistant' ? x.content.filter((b) => b.type === 'tool_use').map((b) => b.id) : [];
    const next = messages[i + 1], res = next && next.role === 'user' ? next.content.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id) : [];
    if (uses.length && uses.slice().sort().join() !== res.slice().sort().join()) bad.push(i + ': calls ' + uses + ' results ' + res);
    if (x.role === 'user') {
      const mine = x.content.filter((b) => b.type === 'tool_result'), prev = messages[i - 1], asked = prev && prev.role === 'assistant' ? prev.content.filter((b) => b.type === 'tool_use').map((b) => b.id) : [];
      if (mine.some((b) => !asked.includes(b.tool_use_id))) bad.push(i + ': a result without its call');
      if (mine.length && mine.length !== x.content.length) bad.push(i + ': text beside results');
    }
    if (!x.content.length) bad.push(i + ': empty message');
    if (x.role === 'assistant' && messages[i - 1] && messages[i - 1].role === 'assistant') bad.push(i + ': two answers in a row');
  });
  if (!messages.length || messages[0].role !== 'user' || messages[messages.length - 1].role !== 'user') bad.push('does not begin and end with the user');
  return bad;
}
/* the new body starts with the bytes of the old one: same system, same tools, same earlier messages */
const extendsBody = (a, b) => JSON.stringify(a.system) === JSON.stringify(b.system) && JSON.stringify(a.tools) === JSON.stringify(b.tools) && JSON.stringify(b.messages).startsWith(JSON.stringify(a.messages).slice(0, -1));

const E = (p, e, a) => p.evaluate(e, a);
const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 120000, polling: 100 }).catch(async (err) => {
  const log = await p.evaluate('((document.getElementById("acLog") || {}).innerText || "") + "\\n" + (document.getElementById("acHint") || {}).innerText + "\\n" + location.href').catch(() => '');
  console.log('--- waited for ' + e + '\n--- assistant log ---\n' + String(log).slice(-1500)); throw err;
});
const idle = (p) => W(p, '!PV.aiChat.busy()', 30000);
async function launch(size) {
  const puppeteer = require('puppeteer-core');
  return puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--allow-file-access-from-files'], defaultViewport: size || { width: 1440, height: 1000 }, timeout: 180000, protocolTimeout: 600000 });   // a loaded machine starts the browser slowly
}
const url = (f) => 'file:///' + ROOT + '/' + f;
/* the key: typed by the test, as a user would */
async function connect(p, key) {
  if (await p.$eval('#aiDrawer', (d) => d.hidden)) await p.click('#aiBtn');
  await p.waitForSelector('#aiKey', { visible: true }); await p.type('#aiKey', key || KEY); await p.click('#aiConnect'); await W(p, 'PV.ai.connected()', 15000); await sleep(100);
}
async function ask(p, q, wait) {
  await p.$eval('#acIn', (e) => { e.value = ''; }); await p.type('#acIn', q); await p.keyboard.press('Enter');
  if (wait !== false) { await sleep(60); await idle(p); await sleep(60); }
}
/* the button of the open card, pressed like a user who has read it: a card does not take a click in its first moment */
const agree = async (p) => { await sleep(700); await p.click('#acLog [data-acok]'); };
const log = (p) => E(p, 'document.getElementById("acLog").innerText');
function counter() {
  const c = { fails: 0, oks: 0 };
  c.check = (ok, msg) => { if (ok) c.oks++; else c.fails++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); return ok; };
  c.end = async (browser) => { await browser.close(); console.log(c.fails ? '\n' + c.fails + ' FAILED' : '\nALL PASSED'); process.exit(c.fails ? 1 : 0); };
  return c;
}
const dir = (name) => { const d = ROOT + '/tests/_shots/' + name; fs.mkdirSync(d, { recursive: true }); return d; };

/* one turn with the given calls: the answers to its cards in order (true: the button of the card, false: Cancel). Gives the results, the
   cards as { title, text, ok } and whether the turn went on. Everything is clicked like a user does */
async function turn(p, m, uses, yes, q) {
  const n = m.bodies.length, cards = [], a = (yes || []).slice(); m.plan.push({ blocks: uses }, { blocks: [text('Done.')] });
  await ask(p, q || 'Please go on.', false); await sleep(80);
  for (let i = 0; i < 2400 && !(await E(p, '!PV.aiChat.busy()')); i++) {
    if (await p.$('#acLog [data-acok]')) { cards.push(await E(p, () => { const c = document.querySelector('#acLog .aicard.acc:not(.acoffer)'); return { title: c.querySelector('b').innerText, text: Array.from(c.querySelectorAll('p')).map((x) => x.innerText).join(' '), lines: Array.from(c.querySelectorAll('li')).map((x) => x.innerText), ok: c.querySelector('[data-acok]').innerText }; })); const y = a.shift(); if (y) await agree(p); else await p.click('#acLog [data-acno]'); await sleep(60); }
    await sleep(40);
  }
  await idle(p); await sleep(60);
  const went = m.bodies.length === n + 2; if (!went) m.plan.length = 0;
  const res = went ? m.bodies[n + 1].messages.slice(-1)[0].content.map((x) => { let j = null; try { j = JSON.parse(x.content); } catch (e) { /* a plain text */ } return { err: !!x.is_error, text: typeof x.content === 'string' ? x.content : '', content: x.content, j }; }) : [];
  return { res, cards, went, n: m.bodies.length - n };
}

module.exports = { turn, yes: agree, ROOT, DEMO: ROOT + '/demo', KEY, CORS, MODELS, sleep, text, think, use, sse, tif, mock, imagery, scene, SCENE_BOX, pairs, extendsBody, E, W, idle, launch, url, connect, ask, log, counter, dir };
