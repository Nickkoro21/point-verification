/* Point Verification: share a labelling project. AGPL-3.0-or-later

   The coordinator prepares a project and presses Share in step 6; the interpreter opens what was sent, types an id and
   starts labelling, without the setup steps. Four forms, one content:

     link      the image comes from a catalogue (Find imagery) or from a public address: everything is in the part of the
               address after the "#", which a browser never sends to a server: #share=<format>.<packed>.<checksum>
     file      <points>_share.json, the same content as one small file: when the points make the link too long, or for an
               image of the coordinator in a browser that cannot write a folder
     repository  a public GitHub repository that holds the file and the image; the link is short: #github=<owner>/<repository>
               (js/repo.js). The page makes the folder to upload
     folder    for_interpreters, with images, project, labels, their guides and START_HERE.md (js/workfolder.js), for an image of the
               coordinator: the project file, the points, and the image itself only when the coordinator asks for a copy;
               otherwise its name and checksum, and the interpreter puts it there

   What is shared is the project file (settings, classes, the record of the image) and the points for interpreters. It is
   checked twice, when it is made and when it is opened, that the points hold ids, coordinates and the spare-point
   columns only: any other column may name the map class of a point, and is left out. No sampling record, no full points
   file, no API key.

   PV.share.code(obj) / read(text)     an object packed for a link, and back (a cut, damaged or newer link says so)
   PV.share.check(obj)                 the checks of a shared project, whatever way it came
   PV.share.open(obj)                  a shared file that was opened (js/app.js openProjectFile)
   PV.share.again(entry)               a saved project of the start page that came as a link or a file
   PV.share.html() / wire()            the button and the panel of step 6
   PV.share.boot(hooks)                called once by js/app.js, before the first screen is drawn */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const $ = (id) => document.getElementById(id), esc = (s) => PV.esc(s);
  const KIND = 'point-verification-share', PROJECT = 'point-verification-project';
  /* The format of what is shared. 1 is that of 0.4.x to 0.6.0; a project is sent as 2 only when it holds something those
     pages do not know, so that they say "shared by a newer version" and not that the image changed or the file is damaged:
     an image of several tiles (they read the first tile alone), a JPEG image whose colours are turned into red, green and
     blue (they show other colours), or a zoom level above ×32 other than ×64 (0.6.0 draws ×44 at the wrong size, and refuses
     the levels above ×64). */
  const V = 2, formatOf = (pr) => ((pr.raster && (pr.raster.colours || (pr.raster.source && pr.raster.source.mosaic))) || (Array.isArray(pr.mags) && pr.mags.some((m) => m > 32 && m !== 64)) ? 2 : 1);
  const SITE = 'https://nickkoro21.github.io/point-verification/';
  /* How long a link may be. Outlook for Windows keeps 8,192 characters of a link (2,084 before build 16116), Telegram
     splits a message after 4,096, and Windows starts a program with at most 32,767. */
  const LINK_MAX = 8000, LINK_CHAT = 4000;
  const PACK = 'for_interpreters', GITPACK = 'for_github', WHOLE = 256 * 1024 * 1024, PARTS = 64, PART = 65536;
  let H = null, S = null;                                     // the functions and the state of js/app.js
  const fail = (msg, code) => { const e = new Error(msg); e.userMsg = msg; e.code = code || ''; return e; };
  const text = (e) => (e && e.userMsg) || (e && e.message) || String(e);
  const enc = (t) => new TextEncoder().encode(t);
  const num = (n) => Number(n).toLocaleString('en');
  const plural = (n, w) => num(n) + ' ' + w + (n === 1 ? '' : 's');
  const sizeText = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? Math.round(n / 1e6) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');

  /* ---------------- a link: packed, with a checksum at its end ---------------- */
  const CUT = 'This link is not complete. A mail or chat program may have cut it. Copy the whole link from the message into the address bar, or ask the coordinator for the file.';
  const BAD = 'This shared project is damaged. Ask the coordinator to send it again.';
  const newer = (v) => 'This project was shared by a newer version of the app' + (v ? ' (' + String(v).slice(0, 12) + ')' : '') + '. Reload this page to get the newest version, then open it again.';
  function b64(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  const unb64 = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const canPack = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
  async function through(u8, stream, limit) {
    const rd = new Blob([u8]).stream().pipeThrough(stream).getReader(), parts = [];
    for (let n = 0; ;) { const r = await rd.read(); if (r.done) break; n += r.value.length; if (n > limit) { rd.cancel().catch(() => {}); throw fail(BAD, 'bad'); } parts.push(r.value); }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }
  async function code(obj) {
    const z = await through(enc(JSON.stringify(obj)), new CompressionStream('deflate-raw'), 1e8);
    return formatOf(obj.project || {}) + '.' + b64(z) + '.' + (await PV.sha256(z)).slice(0, 8);
  }
  async function read(t) {
    t = String(t || '');
    try { t = decodeURIComponent(t); } catch (e) { /* a lone % : read as it is */ }
    t = t.replace(/\s+/g, '').replace(/^.*?share=/, '');
    const m = /^(\d+)\.([A-Za-z0-9_-]*)(?:\.([0-9a-f]*))?/.exec(t);
    if (!m) throw fail(CUT, 'cut');
    if (+m[1] > V) throw fail(newer(), 'newer');
    if (!m[2] || (m[3] || '').length < 8) throw fail(CUT, 'cut');
    if (!canPack()) throw fail('This browser is too old to open the link. Use a newer Edge, Chrome, Firefox or Safari.', 'old');
    let z, o;
    try { z = unb64(m[2]); } catch (e) { throw fail(CUT, 'cut'); }
    const sum = await PV.sha256(z);
    if (sum !== 'unavailable' && sum.slice(0, 8) !== m[3].slice(0, 8)) throw fail(CUT, 'cut');
    try { o = JSON.parse(new TextDecoder().decode(await through(z, new DecompressionStream('deflate-raw'), 2e7))); } catch (e) { throw fail(BAD, 'bad'); }
    return o;
  }

  /* ---------------- the points: ids, coordinates and the spare-point columns, nothing else ---------------- */
  const OPAQUE = /^G[BCDFGHJKLMNPQRSTVWXZ]{3,5}$/;            // the group codes of "Design a sample" (js/sampling.js groupCodes)
  const KEEP = /^(crs|backup|group|order)$/i;
  /* The columns of a points file an interpreter must not get. P: its id and coordinate columns {idField, csv}. "group" and
     "order" tie spare points to the others: they say nothing about a class only as "Design a sample" writes them, beside a
     column "backup", the order on the spare points alone (js/sampling.js toInterpreterCsv). */
  function extraOf(t, P) {
    const rows = Papa.parse(String(t).replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy' }).data, head = (rows.shift() || []).map((h) => String(h)), out = [];
    const own = [P.idField, P.csv && P.csv.xField, P.csv && P.csv.yField].filter(Boolean);
    const cell = (r, i) => String(r[i] == null ? '' : r[i]).trim(), bi = head.findIndex((h) => h.trim().toLowerCase() === 'backup');
    const spares = bi >= 0 && rows.every((r) => /^(0|1|true|false|yes|no|)$/i.test(cell(r, bi)));
    head.forEach((h, i) => {
      const k = h.trim().toLowerCase();
      if (own.includes(h) && head.indexOf(h) === i) return;
      const ok = KEEP.test(h.trim()) && head.indexOf(h) === i && (k === 'crs' ? new Set(rows.map((r) => cell(r, i))).size <= 1 : spares && (k === 'backup' ||
        rows.every((r) => { const x = cell(r, i); return k === 'group' ? !x || OPAQUE.test(x) : PV.points.isSpare(r[bi]) ? /^\d*$/.test(x) : !x; })));
      if (!ok) out.push(h.trim() || 'a column without a name');
    });
    if (rows.some((r) => r.length > head.length)) out.push('cells without a column');
    return Array.from(new Set(out));
  }
  /* The columns an interpreter must not see, for the check and the line of step 3, which hold for "Save project file" too:
     their names, '' when there are none. Read again only when the file or its columns change. */
  function told() {
    const P = S.P; if (!P || !S.built || !S.built.pts.length) return '';
    const key = [P.idField, P.csv && P.csv.xField, P.csv && P.csv.yField].join('|');
    if (P.told == null || P.toldKey !== key) {
      const x = P.format === 'CSV' ? extraOf(P.text, P) : P.fields.filter((f) => f !== P.idField && !/^(crs|x|y)$/i.test(f.trim()));
      P.told = x.slice(0, 5).join(', ') + (x.length > 5 ? ' and ' + (x.length - 5) + ' more' : ''); P.toldKey = key;
    }
    return P.told;
  }
  function toldHtml() {
    const x = told(); if (!x) return '';
    const ready = S.pointsCrs && !S.pointsCrs.missingDef && S.crsConfirmed;
    return '<div class="note warn" id="ptsTold">Interpreters must not see every column of this file: ' + esc(x) + ' may name the map class of a point.' +
      (ready ? '<div class="row" style="margin-top:8px"><button type="button" class="btn sm" id="ptsClean">Make a points file without them</button><span class="muted">The project then uses it. Your file stays as it is.</span></div>' : ' Set the coordinate system, then make a points file without them here.') + '</div>';
  }
  function wireTold() {
    const b = $('ptsClean'); if (!b) return;
    b.onclick = async () => { b.disabled = true; try { await usePointsFor(b); } catch (x) { console.warn('share', x); PV.toast('The points file could not be made: ' + text(x), 6000); b.disabled = false; } };
  }
  /* the text of the points file as it is, with the bytes the project names; null when it cannot be sent as text */
  async function exactText() {
    if (S.P.format !== 'CSV' || !/\.csv$/i.test(S.P.name)) return null;
    const t = await PV.readAgain(S.P.file, S.handles.points, (f) => f.text());
    for (const x of [t, '\uFEFF' + t]) if ((await PV.sha256(enc(x))) === S.P.sha256) return x;
    return null;
  }
  /* an id that names a class (tree_01) would say it to anyone who opens the file */
  function idWithClass() {
    const names = S.classes.map((c) => c.name.trim().toLowerCase()).filter((n) => n.length > 2);
    const p = S.built.pts.find((q) => names.some((n) => q.id.toLowerCase().includes(n)));
    return p ? p.id : '';
  }
  /* The same points in the file "Design a sample" makes for interpreters, byte for byte that file when the full points
     file of a sample is open (js/sampling.js toInterpreterCsv), so the sampling record knows it in the comparison. */
  function pointsFor() {
    const P = S.P, F = P.fields, csv = P.format === 'CSV', bf = PV.points.spareField(F), gf = bf ? PV.points.groupField(F) : '', of = PV.points.orderField(F);
    const cell = (v) => { const s = String(v == null ? '' : v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const at = (p, k) => (csv ? String(p.attrs[P.csv[k + 'Field']]).trim().replace(',', '.') : String(p[k]));
    const crs = csv && P.csv.mode === 'xy' && P.crsText && P.crs && PV.crs.same(P.crs, S.pointsCrs) ? P.crsText : S.pointsCrs.code ? 'EPSG:' + S.pointsCrs.code : 'custom';
    const val = (p, f) => String(f && p.attrs[f] != null ? p.attrs[f] : '').trim(), spare = (p) => (PV.points.isSpare(val(p, bf)) ? 1 : 0);
    let code1 = (g) => g;
    const gs = gf ? Array.from(new Set(S.built.pts.map((p) => val(p, gf)))).filter(Boolean) : [];
    if (gs.some((g) => !OPAQUE.test(g))) {                    // groups that say something: random letters in their place
      const r = PV.rng((S.seed ^ 0x5bd1e995) >>> 0), L = 'BCDFGHJKLMNPQRSTVWXZ', used = new Set(), to = new Map();
      PV.shuffle(gs, S.seed).forEach((g) => { let c; do { c = 'G'; for (let k = 0; k < 3; k++) c += L[Math.floor(r() * L.length)]; } while (used.has(c)); used.add(c); to.set(g, c); });
      code1 = (g) => to.get(g) || '';
    }
    const list = S.built.pts.map((p) => ({ p, b: bf ? spare(p) : 0 })).sort((a, b) => a.b - b.b || (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0));
    const rows = [bf ? 'point_id,x,y,crs,backup,group,order' : 'point_id,x,y,crs'];
    for (const { p, b } of list) rows.push([p.id, at(p, 'x'), at(p, 'y'), crs].concat(bf ? [b, code1(val(p, gf)), b ? val(p, of) : ''] : []).map(cell).join(','));
    const stem = P.name.replace(/\.[^.]+$/, ''), m = /^(.*_)?sample(_\d+)?$/i.exec(stem), wf = PV.workfolder && PV.workfolder.names(1);
    return { name: m ? (wf && !m[1] ? 'points' + (m[2] || '') : (m[1] || '') + 'sample_interpreters' + (m[2] || '')) + '.csv' : stem + '_interpreters.csv', text: rows.join('\n') + '\n' };
  }
  /* "Make a points file without them": saved, and from then on the points file of the project, so that the labels of the
     coordinator and of the interpreters are on the same file */
  async function usePointsFor(btn) {
    const f = pointsFor(), keep = { crs: S.pointsCrs, ok: S.crsConfirmed, swap: S.swap, spares: S.spares };
    const r = await PV.save(btn, [{ name: f.name, text: f.text, mime: 'text/csv;charset=utf-8', dir: 'project' }]);
    let file = new File([f.text], f.name, { type: 'text/csv' }), h = null;
    if (r && r.folder && r.where) {
      try { h = await (await PV.workfolder.dirFor('project')).getFileHandle(r.where[0].split('/').pop()); file = await h.getFile(); } catch (e) { h = null; }
    }
    S.resume = null; S.handles.points = h;
    await H.openPoints(file);
    Object.assign(S, { pointsCrs: keep.crs, crsConfirmed: keep.ok, swap: keep.swap, spares: keep.spares });
    await H.runCheck();
    PV.toast('The project uses ' + file.name + ' now: ' + plural(S.built.pts.length, 'point') + ', ids and coordinates only.', 6000);
  }

  /* ---------------- what is shared ---------------- */
  /* a computer of its own network: this one, a private or link-local address, a name without a dot or of a local network */
  const near = (h) => /^(127|10|0|192\.168|169\.254|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.|^\[/.test(h) || !/\../.test(h) || /\.(localhost|local|lan|internal|intranet|home|corp|test|arpa)\.?$/i.test(h);
  /* An address that others can use too: https (the public page may not read an http image), a public server, and nothing
     after the "?" that may be a key under a name js/app.js urlSecret does not know (a value of more than 8 characters). */
  const forAll = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && !near(x.hostname) && !Array.from(x.searchParams).some(([k, v]) => v.length > 8 || k.length > 24); } catch (e) { return false; } };
  /* where an interpreter gets the image: 'catalogue' (read again from its record), 'url' (a public address), 'file' (the coordinator's own) */
  function imageOf() {
    const R = S.R;
    if (R.source && !R.composite) return { kind: 'catalogue' };
    const u = H.urlKept(S.rasterUrl), b = R.composite ? R.base : R;
    return u && forAll(u) ? { kind: 'url', url: u } : { kind: 'file', name: b.name, size: b.size || null };
  }
  /* A checksum of the pixels of 16 windows of 32 x 32 spread over the image, for an image whose file the page does not have
     (it was opened from an address): the same for every copy of the image, and read in a moment. Empty when all of them are
     NoData, which would say nothing. */
  const seen = new WeakMap();
  async function pixels(R) {
    if (seen.has(R)) return seen.get(R);
    const parts = [enc('pv-pixels-1|' + R.fingerprint)], w = Math.min(32, R.W), h = Math.min(32, R.H);
    let data = false;
    for (let i = 0; i < 16; i++) {
      const x = Math.floor(((i % 4) + 0.5) * R.W / 4 - w / 2), y = Math.floor((Math.floor(i / 4) + 0.5) * R.H / 4 - h / 2), a = Math.max(0, Math.min(R.W - w, x)), b = Math.max(0, Math.min(R.H - h, y));
      for (const d of Array.from(await R.img.readRasters({ window: [a, b, a + w, b + h], interleave: false, stored: true }))) { if (!data) data = d.some((v) => !PV.raster.isND(R, v)); parts.push(d); }
    }
    const sum = data ? await PV.sha256(await new Blob(parts).arrayBuffer()) : '', out = /^[0-9a-f]{64}$/.test(sum) ? sum : '';
    seen.set(R, out);
    return out;
  }
  function shared(t) {
    const pr = Object.assign(JSON.parse(JSON.stringify(H.projectObject())), { for_role: 'interpreter' });
    delete pr.made_by;
    const o = { kind: KIND, v: formatOf(pr), version: PV.VERSION, project: pr, points: { name: S.P.name, text: t }, image: imageOf() };
    if (/sk-ant-[A-Za-z0-9_-]{8}/.test(JSON.stringify(o))) throw fail('A text of this project looks like an API key. Take it out first: a key is never shared.', 'key');
    return o;
  }
  const noTime = (o) => JSON.stringify(o, (k, v) => (k === 'created' || k === 'loaded_utc' ? undefined : v));
  /* the address of the app for others: this page, or the public one when the page is open from a file or a test server */
  const site = () => (/^https?:$/.test(location.protocol) && !near(location.hostname) ? location.href.split(/[?#]/)[0].replace(/index\.html$/, '') : SITE);

  /* ---------------- a shared project that is opened: every value has the type the page expects ----------------
     A link can come from anyone, so nothing in it is taken as it is: numbers are numbers, and "<" or ">" stand only in
     the texts the page shows as text (names, descriptions). */
  const FREE = /^(name|guide|idField|xField|yField|layer)$/;
  function typed(pr) {
    const bad = () => { throw fail(BAD, 'bad'); }, N = Number.isFinite, str = (v) => typeof v === 'string';
    if (!pr || pr.kind !== PROJECT || !pr.raster || !pr.points || typeof pr.raster !== 'object' || typeof pr.points !== 'object') bad();
    if (!['chipPx', 'lo', 'hi', 'seed'].every((k) => N(pr[k])) || !N(pr.raster.pixel) || !str(pr.raster.fingerprint) || !str(pr.raster.name) || !str(pr.points.name) || !/^[0-9a-f]{64}$/.test(pr.points.sha256)) bad();
    if (!Array.isArray(pr.mags) || !pr.mags.length || !pr.mags.every((m) => N(m) && m > 0 && m <= 128)) bad();
    if (!Array.isArray(pr.roles) || !pr.roles.every(str) || !Array.isArray(pr.views) || !pr.views.length || !Array.isArray(pr.classes) || !pr.classes.length) bad();
    if (!pr.classes.every((c) => c && str(c.name) && str(c.key) && c.key.length <= 1 && (c.guide == null || str(c.guide)))) bad();
    if (!pr.raster.crs || !str(pr.raster.crs.def) || !pr.points.crs || !str(pr.points.crs.def)) bad();
    let n = 0;
    (function walk(v, k, d) {
      if (++n > 50000 || d > 20) bad();
      if (typeof v === 'string') { if ((/[<>]/.test(v) && !FREE.test(k)) || (k === 'href' && !/^https:\/\//.test(v))) bad(); } else if (v && typeof v === 'object') for (const q of Object.keys(v)) { if (/[<>&"']/.test(q)) bad(); walk(v[q], Array.isArray(v) ? k : q, d + 1); }
    })(pr, '', 0);
    if (pr.views.some((x) => str(x) && !PV.views.byKey(x))) throw fail(newer(pr.version), 'newer');
    const src = pr.raster.source;
    if (src) {
      if (!src.grid || !Array.isArray(src.grid.origin) || !['pixel', 'width', 'height'].every((k) => N(src.grid[k])) || !Array.isArray(src.bands) || !src.bands.length || !src.bands.every((b) => b && /^https:\/\//.test(b.href))) bad();
      if (!PV.stac.sourceOf(src)) throw fail('This page does not know the catalogue of the project image (' + String(src.collection || '').slice(0, 40) + '). ' + newer(pr.version), 'newer');
    }
    return pr;
  }
  const NOTBLIND = (l) => 'The points of this project hold more than an interpreter may see (' + l.slice(0, 4).join(', ') + '). Ask the coordinator to press Share again.';
  async function check(o) {
    if (!o || o.kind !== KIND) throw fail(BAD, 'bad');
    if (!(o.v <= V)) throw fail(newer(o.version), 'newer');
    typed(o.project);
    if (!o.points || typeof o.points.text !== 'string') throw fail(BAD, 'bad');
    const sum = await PV.sha256(enc(o.points.text));
    if (sum !== 'unavailable' && sum !== o.project.points.sha256) throw fail(BAD, 'bad');
    const x = extraOf(o.points.text, o.project.points);
    if (x.length) throw fail(NOTBLIND(x), 'notblind');
    if (o.image && o.image.url != null && !/^https?:\/\//.test(o.image.url)) throw fail(BAD, 'bad');
    if (o.image && o.image.github != null && !(PV.repo && PV.repo.parse(o.image.github))) throw fail(BAD, 'bad');
    if (o.image && o.image.pixels != null && !/^[0-9a-f]{64}$/.test(o.image.pixels)) throw fail(BAD, 'bad');
    o.points.n = count(o.points.text, o.project);
    return o;
  }

  /* ---------------- the checksum of an image file ----------------
     Up to 256 MB the SHA-256 of the file; above, of its size and of 64 parts of 64 KB spread over it, so that a file of
     several GB is checked in a moment. */
  async function stamp(file) {
    if (file.size <= WHOLE) return { size: file.size, sha256: await PV.sha256(await file.arrayBuffer()), of: 'the whole file' };
    const parts = [enc('pv-parts-1|' + file.size + '|')];
    for (let i = 0; i < PARTS; i++) { const a = Math.floor((i * (file.size - PART)) / (PARTS - 1)); parts.push(await file.slice(a, a + PART).arrayBuffer()); }
    return { size: file.size, sha256: await PV.sha256(await new Blob(parts).arrayBuffer()), of: 'its size and 64 parts of 64 KB' };
  }

  /* ---------------- step 6: the Share panel ---------------- */
  /* busy, f, abort, ending, run: the work of the panel while it runs: what it says, how far it is (0 to 1), how to stop it,
     whether it is being stopped, and the state of the panel it began with. The panel is drawn from them, so a redraw of the step under it changes nothing */
  /* made: the folder that is ready { sig, img, wf, name, head, inside, tail, warn }; ask: a folder with the same project that was found, { sig, img, name, top, wf, when, keep },
     while the page asks whether to make it again. git.there: what GitHub said about a repository, by its name; git.wait: the repository whose page was opened to make it */
  const U = { open: false, busy: '', f: 0, state: null, sig: '', copy: false, abort: null, ending: false, closing: false, run: null, made: null, ask: null, msg: '', token: 0, git: { open: false, text: '', made: null, ask: null, msg: '', seen: '', busy: false, there: {}, wait: '' } };
  const say = (m, f) => { U.busy = m; if (f != null) U.f = f; const b = $('shPbar'), t = $('shPmsg'); if (b) b.style.width = Math.round(100 * U.f) + '%'; if (t) t.textContent = m; };
  /* what an interpreter's computer needs for the image. A file and an address are read window by window; an image of a catalogue is loaded into memory */
  const ANY = 'opens on any computer, whatever its size: the page reads it piece by piece';
  function memText() {
    const R = S.R; if (!R) return '';
    if (imageOf().kind !== 'catalogue') return 'A GeoTIFF ' + ANY + '.';
    const n = R.bytes || R.W * R.H * R.nb * (parseInt(String(R.dtype).replace(/\D+/, ''), 10) || 16) / 8;      // no R.bytes: the coordinator has a GeoTIFF copy open, the interpreters read the catalogue
    const pc = PV.vraster.needs(n), mb = PV.vraster.mbText((n + (R.water ? R.W * R.H : 0)) * 1.33);
    return 'The page of each interpreter loads the image into memory (' + mb + '). ' + (pc ? 'That needs a computer with ' + pc + ' of memory or more. For any other computer, press "Save a copy as GeoTIFF" in step 1 and send the copy too: it ' + ANY + '.' : 'That works on any computer.');
  }
  const memHtml = () => '<p class="muted" id="shMem">' + esc(memText()) + '</p>';
  const button = () => (S.role === 'coord' ? '<button class="btn" id="pshare" aria-expanded="' + U.open + '" aria-controls="sharePanel">Share</button>' : '');
  const html = () => (S.role === 'coord' && U.open ? '<section class="share" id="sharePanel" aria-label="Share this project">' + body() + '</section>' : '');
  const ownFile = () => { const b = S.R && (S.R.composite ? S.R.base : S.R); return b && b.blob ? b.blob : null; };
  const inFolder = () => !!(PV.workfolder && PV.workfolder.active() && PV.workfolder.role() === 'coord');
  const here = () => (inFolder() ? PV.workfolder.name() + '/' : '');      // what stands before the name of a folder made now: a folder that was made in another work folder is not the one here
  const GONE = 'The work folder is not where it was. Choose it again, then press Make the folder.';
  /* a folder that is ready, and the question before one is written again */
  const doneHtml = (M, id) => '<div class="note ok sh-done" id="' + id + '" role="status"><b>✓ ' + esc(M.head) + ' <span class="sh-name">' + esc(M.wf + M.name) + '</span></b><p>' + esc(M.inside) + '</p>' + (M.tail ? '<p>' + esc(M.tail) + '</p>' : '') + '</div>' + (M.warn ? '<div class="note warn" id="' + id + 'Warn" role="status">' + esc(M.warn) + '</div>' : '');
  const askHtml = (A, id, keep, redo, what) => '<div class="note warn sh-ask" id="' + id + '" role="group" aria-labelledby="' + id + 'T"><p id="' + id + 'T"><b>It is there already. Make it again?</b></p><p>The folder <b class="sh-name">' + esc(A.wf + A.name) + '</b> holds this same project' + (A.when ? ', made ' + esc(A.when) : '') + '. ' + esc(what) + '</p>' +
    '<div class="row"><button type="button" class="btn" id="' + keep + '">Keep it</button><button type="button" class="btn" id="' + redo + '">Make it again</button></div></div>';
  const HALFIMG = 'The image in it does not have the size of yours: make it again before you send it.';
  const took = (ms) => { const n = Math.round(ms / 1000); return n < 1 ? 'less than a second' : n < 60 ? plural(n, 'second') : Math.floor(n / 60) + ' min' + (n % 60 ? ' ' + (n % 60) + ' s' : ''); };
  const whenOf = (f) => { try { return 'on ' + new Date(f.lastModified).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(', ', ' at '); } catch (e) { return ''; } };
  const focusOn = (id) => { const e = $(id); if (e) e.focus({ preventScroll: true }); };
  function body() {
    const T = (U.busy && U.run) || U.state, info = PV.help && PV.help.TEXTS && PV.help.TEXTS.share ? PV.help.btn('share') : '';
    let h = '<div class="share-h"><b>Share this project</b>' + info + '</div>';
    if (!T) return h + '<p class="muted">Getting it ready…</p>';
    const err = U.msg ? '<div class="note fail" role="alert">' + esc(U.msg) + (U.msg === GONE ? '<div class="row"><button type="button" class="btn" data-wf-pick>Choose it again</button></div>' : '') + '</div>' : '';      // the button is the one of the panel of js/workfolder.js
    if (T.kind === 'todo') return h + '<p>' + esc(T.msg) + '</p>';
    if (T.kind === 'points') return h + '<p>' + esc(T.msg) + '</p><div class="row"><button type="button" class="btn" id="shPts">Make a points file without them</button><span class="muted">The project then uses it. Your file stays as it is.</span></div>' + err;
    const file = (t) => '<button type="button" class="lnk" id="shFile">' + t + '</button>';
    if (T.kind === 'link') return h + '<p>Each interpreter opens the link, types an id and starts labelling.</p>' +
      '<div class="row"><input class="inp" id="shLink" readonly aria-label="Link to this project" value="' + esc(T.link) + '"><button type="button" class="btn" id="shCopy" aria-live="polite">Copy the link</button></div>' +
      '<p class="muted" id="shHow">Pasted in a mail or a document it is one short line that is a link. Pasted as plain text it is the whole link.</p>' +
      '<p class="muted" id="shLen">' + esc(T.len) + '</p>' + memHtml() + '<p>' + file('Save it as a small file instead') + '</p>' + err + gitHtml(T);
    if (T.kind === 'long') return h + '<p id="shLen">' + esc(T.len) + '</p><div class="row"><button type="button" class="btn" id="shFile">Save the file to send</button></div>' +
      '<p class="muted">The interpreter opens it with "Open project file" on ' + esc(site()) + '</p>' + memHtml() + err + gitHtml(T);
    /* the image is a file of the coordinator */
    const nm = '<b>' + esc(T.image.name) + '</b>', M = U.made;
    const busy = U.busy ? '<div class="stac-prog"><div class="stac-prog-t"><span id="shPmsg">' + esc(U.busy) + '</span>' + (U.abort && !U.ending ? '<button type="button" class="btn sm" id="shCancel">Cancel</button>' : '') + '</div><div class="prog"><i id="shPbar" style="width:' + Math.round(100 * U.f) + '%"></i></div></div>' : '';
    if (!T.canDir || !T.hasFile) return h + '<p>The image ' + nm + (T.hasFile ? ' is your own file.' : ' was opened from an address that others cannot use.') + ' Save the project as one small file, and send it with the image.</p>' + (busy || '<div class="row"><button type="button" class="btn" id="shFile">Save the file to send</button></div>' + err + (T.hasFile ? gitHtml(T) : ''));
    h += '<p>The image ' + nm + ' is your own file, so the project is shared as a folder: ' + PACK + '.</p>';
    if (busy) return h + busy;
    h += memHtml();
    const A = U.ask && U.ask.sig === T.sig && U.ask.wf === here() ? U.ask : null, mine = M && M.sig === T.sig && M.wf === here(), ready = mine && M.img === U.copy;      // ready: the same click would find the folder that was just made
    h += '<label class="tog"><input type="checkbox" id="shImg"' + (U.copy ? ' checked' : '') + (A ? ' disabled' : '') + '> Put a copy of the image in it' + (T.image.size ? ' <span class="muted">(' + sizeText(T.image.size) + ')</span>' : '') + '</label>';
    if (mine && !A) h += doneHtml(M, 'shMade');
    h += A ? askHtml(A, 'shAsk', 'shKeep', 'shRedo', 'Making it again writes the project' + (A.img ? ', the points and the image' : ' and the points') + ' over the same files. Anything else in the folder stays.' + (A.bad ? ' ' + HALFIMG : ''))
      : '<div class="row"><button type="button" class="' + (ready ? 'lnk' : 'btn') + '" id="shDir">' + (ready ? 'Make the folder again' : 'Make the folder') + '</button>' + (ready ? '' : '<span class="muted">' + (inFolder() ? 'In your work folder ' + esc(PV.workfolder.name()) + '.' : 'The browser asks where to make it.') + '</span>') + '</div>';
    return h + '<p>' + file('Or save one small file, and send it with the image') + '</p>' + err + gitHtml(T);
  }
  /* ---------------- from a public GitHub repository (js/repo.js) ----------------
     The page makes the folder to upload and gives the short link; the upload itself is done by the coordinator, on GitHub.
     The address is asked for first, because README.md in the folder holds the link. */
  function gitHtml(T) {
    const G = U.git, M = G.made && G.made.sig === T.sig ? G.made : null;
    let h = '<div class="sh-git"><button type="button" class="lnk" id="shGit" aria-expanded="' + G.open + '">' + (T.kind === 'link' ? 'Or share a shorter link, from a public GitHub repository' : 'Or share it from a public GitHub repository, with a short link') + '</button>';
    if (!G.open) return h + '</div>';
    const im = T.kind === 'file' ? T.image : null, big = !!im && im.size > PV.repo.MAX;
    if (big) return h + '<p id="shGitBig">GitHub takes files up to 100 MB, and this image has ' + sizeText(im.size) + '. Share the folder above, or set up the project with a smaller GeoTIFF: the part of the image around the points.</p></div>';
    h += '<div class="note warn">Everybody on the internet can see a public repository: ' + (im ? 'the image, ' : '') + 'the classes and the place of every point. Use it only for ' + (im ? 'an image that you may publish' : 'points that you may publish') + ', and a repository that does not hold the classified map, the sample or the sampling record: they name the map class of the points.</div>' +
      '<div class="row"><label for="shRepo">Repository</label><input class="inp" id="shRepo" value="' + esc(G.text) + '" placeholder="your-name/repository" autocomplete="off" spellcheck="false" maxlength="300"></div>' +
      '<p class="muted">Your name on GitHub, a slash and a name for the repository: a new one, or one you have. For several projects use a folder for each: your-name/repository/folder.</p>';
    return h + '<div id="shGitSteps">' + stepsHtml(T) + '</div></div>';
  }
  /* The three steps. A step gets its check mark only from what the page saw itself: the repository from GitHub, the upload
     from the files that are there. The link to send comes when the third is done, not before */
  const gitMade = (T) => { const M = U.git.made, at = PV.repo.parse(U.git.text); return M && M.sig === T.sig && at && at.id === M.at.id ? M : null; };
  function stepsHtml(T) {
    const G = U.git, im = T.kind === 'file' ? T.image : null, at = PV.repo.parse(G.text), M = gitMade(T), A = G.ask && G.ask.sig === T.sig && G.ask.wf === here() && at && at.id === G.ask.id ? G.ask : null;
    const ok = !!M && G.seen === 'ok', is = at ? G.there[at.owner + '/' + at.repo] : '', files = T.canDir === false || !(PV.workfolder && PV.workfolder.can()), rep = at ? esc(at.owner + '/' + at.repo) : '';
    const step = (n, done, t, h) => '<li' + (done ? ' class="done"' : '') + '><span class="sh-n"' + (done ? ' role="img" aria-label="Done">✓' : ' aria-hidden="true">' + n) + '</span><div><b>' + t + '</b>' + h + '</div></li>';
    const go = (id, t, href, strong) => '<a class="' + (strong ? 'btn' : 'lnk') + (href ? '' : ' off') + '" id="' + id + '"' + (href ? ' href="' + esc(href) + '"' : ' role="link" tabindex="0" aria-disabled="true"') + ' target="_blank" rel="noopener">' + t + '</a>';
    let h = G.msg ? '<div class="note fail" role="alert">' + esc(G.msg) + '</div>' : '';
    if (G.made && !M) h += '<div class="note warn" id="shGitOld">You changed the ' + (G.made.sig === T.sig ? 'repository' : 'setup') + '. Make the folder again and upload it again.</div>';
    const s1 = ok || is === 'yes', s2 = ok;
    h += '<ol class="sh-steps">' + step(1, s1, 'Make the repository', (s1 ? '<p class="muted" id="shGitThere">' + rep + ' is on GitHub, and public.</p>' :
      '<p class="muted">Skip this when you have it. GitHub opens in a new tab with the name filled in and "Public" chosen: sign in there and press "Create repository".</p>') +
      (s1 ? '' : '<div class="row">' + go('shGitNew', 'Open GitHub to make it', at && PV.repo.newPage(at), !M || is === 'no') + '</div>') +
      (!s1 && is === 'no' ? '<p class="muted" id="shGitThere" role="status">GitHub shows no public repository ' + rep + ' yet.</p>' : ''));
    const mk = files ? 'Save the files to upload' : 'Make the folder to upload';
    h += step(2, s2, files ? 'Save the files and upload them' : 'Make the folder and upload it', (M && !A ? doneHtml(M, 'shGitMade') : '') +
      (A ? askHtml(A, 'shGitAsk', 'shGitKeep', 'shGitRedo', 'Making it again writes the project' + (im ? ', README.md and the image' : ' and README.md') + ' over the same files. Anything else in the folder stays.')
        : '<div class="row"><button type="button" class="' + (M ? 'lnk' : 'btn') + '" id="shGitMake">' + (M ? (files ? 'Save the files again' : 'Make the folder again') : mk) + '</button></div>') +
      (M && !A && !ok ? '<div id="shGitUpText">' + upText(M, im) + '</div><div class="row">' + (tooBig(im) ? go('shGitUp', 'Open the repository', PV.repo.page({ owner: M.at.owner, repo: M.at.repo }), true) : go('shGitUp', 'Open the upload page', PV.repo.upPage(M.at), true)) + '</div>' : ''));
    h += step(3, ok, 'Check the repository', '<div class="row"><button type="button" class="' + (ok ? 'lnk' : 'btn') + '" id="shGitCheck"' + (M && !G.busy ? '' : ' disabled') + '>' + (ok ? 'Check it again' : 'Check the repository') + '</button></div>' +
      (G.busy ? '<p class="muted" role="status">Looking at the repository…</p>' : M && G.seen ? '<div class="note ' + (ok ? 'ok' : 'warn') + '" id="shGitSeen" role="status">' + (ok ? '✓ The repository is ready: the project' + (im ? ' and the image are' : ' is') + ' there. You can send the link.' : esc(G.seen)) + '</div>' : '') +
      (ok ? '<div class="row"><input class="inp" id="shLink2" readonly aria-label="Short link to this project" value="' + esc(M.link) + '"><button type="button" class="btn" id="shGitCopy" aria-live="polite">Copy the link</button></div><p class="muted" id="shGitMsg" role="status"></p>' +
        '<p class="muted">An interpreter who has started keeps the project as it was. For a changed project use another folder in the repository, and send its link.</p>'
        : '<p class="muted" id="shGitWait">The link to send appears here when the project is found in the repository.</p>'));
    return h + '</ol>';
  }
  /* what to do on the page of GitHub. The folder that was made holds the folders of the address too, so what is inside it is dropped as it is */
  const tooBig = (im) => !!im && im.size > PV.repo.WEB;       // for the upload page; GitHub itself takes up to 100 MB
  function upText(M, im) {
    const q = (t) => '"' + esc(t) + '"', p = M.at.path, top = p.split('/')[0], sub = p ? p + '/' : '', keep = p ? '' : '<p>A README.md that is in the repository already is replaced: leave the new one out to keep it.</p>';
    const end = ' Then press "Commit changes".</p>', warn = im || p ? '<p><b>Drag, do not use "choose your files":</b> it leaves out the folder ' + (p ? q(top) : '"images"') + '.</p>' : '';
    const first = M.files && (im || p) ? 'On your computer put the files like this first: ' + q(sub + PV.repo.FILE) + ', ' + q(sub + 'README.md') + (im ? ' and ' + q(sub + 'images/' + im.name) : '') + ', with exactly these names. ' : '';
    const what = M.files ? (p ? 'the folder ' + q(top) : im ? 'the two files and the folder "images"' : 'the two files') : p ? 'the folder ' + q(top) + ', which is inside it,' : 'everything that is inside it';
    if (tooBig(im)) return '<p><b>The image has ' + sizeText(im.size) + ', and the upload page takes files up to 25 MB.</b> Use GitHub Desktop or git: copy the repository to your computer (clone), ' + (first ? 'put these files in it, ' : M.files ? 'put ' + what + ' in it, ' : 'open the folder ' + q(M.name) + ' and put ' + what + ' in the copy, ') + 'then commit and push.</p>' + (first ? '<p>' + first + '</p>' : '') + keep;
    return '<p>' + (M.files ? first + 'Open the upload page and drag ' + what + ' onto it.' : 'Open the upload page and the folder ' + q(M.name) + ' side by side. Drag ' + what + ' onto the page.') + end + warn + (M.files ? '' : keep);
  }
  /* the folder: project_share.json, README.md and the image. The project file is written last, so a copy that was stopped
     never looks like a project; and what this click made is taken back when it fails. The folders of the address are made
     inside it, so that nothing has to be renamed before the upload. again: the folder that was found, when the user wants it
     written again: a file is replaced only when its new content is whole */
  async function makeGit(T, again) {
    const G = U.git, W = PV.workfolder; if (U.busy) return;
    G.msg = ''; G.ask = null; U.msg = '';
    const at = PV.repo.parse(G.text); if (!at) { G.msg = 'Type the repository as GitHub shows it: your-name/repository. Letters, digits, dots, hyphens and underscores only.'; paint(); focusOn('shRepo'); return; }
    G.seen = '';
    const own1 = T.kind === 'file', file = own1 ? ownFile() : null, can = !!(W && W.can());
    let top = again ? again.top : null;
    if (can && !top) {
      try { top = inFolder() ? await W.dirFor('') : null; if (!top) top = await W.asking('folder', () => window.showDirectoryPicker({ id: 'pv-share', mode: 'readwrite' })); }
      catch (e) { if (!(e && e.name === 'AbortError')) { G.msg = 'The browser could not open the window that asks for a folder.'; paint(); } return; }
      if (U.busy) return;
    }
    const ac = (U.abort = new AbortController()), wf = again ? again.wf : inFolder() ? W.name() + '/' : '', t0 = Date.now();
    askThere(at);
    Object.assign(U, { run: T, f: 0, ending: false, closing: false }); U.busy = own1 ? 'Checking the image…' : 'Making the folder…'; paint();
    if (own1) window.addEventListener('beforeunload', onLeave);
    let mine = '';                                            // the folder this click made, until everything is in it
    try {
      let o = T.o;
      if (own1) {
        let s = null; try { s = await stamped(T); } catch (e) { console.warn('share', e); }
        if (!s || !s.st) throw fail('The page cannot read the image file. Open it again in step 1.', 'image');
        o = Object.assign({}, s.o, { image: Object.assign({}, s.o.image, { github: at.id }) });
      }
      if (ac.signal.aborted) throw stopErr();
      const link = site() + '#github=' + at.id, json = JSON.stringify(o, null, 1);
      const md = PV.repo.readme({ title: title({ project: o.project, count: H.labelSet().length }), link, site: site(), classes: o.project.classes.map((c) => c.name.trim()), image: own1 ? o.image.name : '' });
      const M = { sig: '', at, o, link, wf, name: '', files: !top, head: 'Done:', inside: '', tail: '' }, what = 'In it: ' + (own1 ? 'the image ' + o.image.name + ' (' + sizeText(file.size) + '), the project' : 'the project') + ' and a README.';
      if (top) {
        const parts = at.path ? at.path.split('/') : [], inner = async (d) => { for (const p of parts) d = d && (await dirAt(d, p)); return d; };
        let dir = null, name = '', found = null;
        for (let k = 1; k <= 200 && !dir && !found; k++) {
          name = again ? again.name : W.numbered(GITPACK, k); let d; try { d = await dirAt(top, name); } catch (x) { if (x && x.name === 'TypeMismatchError') { if (again) throw x; continue; } throw x; }      // a file of that name
          if (!d) { dir = await top.getDirectoryHandle(name, { create: true }); mine = name; break; }
          if (again) { dir = d; break; }
          const at1 = await inner(d), l = await listOf(at1), j = l.find(([n]) => n === PV.repo.FILE), r = l.find(([n]) => n === 'README.md'), i = own1 && at1 && (await listOf(await dirAt(at1, 'images'))).find(([n]) => n === o.image.name), jf = j && (await j[1].getFile());
          const had = jf && readJson(new Uint8Array(await jf.arrayBuffer()));
          if (had && noTime(had) === noTime(o) && r && (await (await r[1].getFile()).text()) === md && (!own1 || (i && (await i[1].getFile()).size === file.size))) found = jf;
        }
        if (!dir && !found) throw fail('There are too many folders named ' + GITPACK + ' there. Choose another place.', 'full');
        M.name = name;
        if (found) {
          G.made = null; Object.assign(M, { sig: T.sig, head: 'Already there:', inside: what + ' Nothing was written.' });
          G.ask = { sig: T.sig, id: at.id, name, top, wf, when: whenOf(found), keep: M };
        } else {
          for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
          if (own1) {
            const im = await dir.getDirectoryHandle('images', { create: true }), h = await im.getFileHandle(o.image.name, { create: true });
            if (!(again && (await isSource(h)))) try { await copy(file, h, ac.signal); } catch (x) { await sweep(im, o.image.name).catch(() => {}); throw x; }
            if ((await h.getFile()).size !== file.size) throw fail('The copy of the image is not complete. Try again.', 'copy');
          }
          if (ac.signal.aborted) throw stopErr();
          const write = again ? replace : W.writeNew;
          await write(dir, 'README.md', enc(md));
          await write(dir, PV.repo.FILE, enc(json));
          M.inside = what + ' Made in ' + took(Date.now() - t0) + '.';
        }
        mine = '';
      } else {
        await PV.save($('shGitMake'), [{ name: PV.repo.FILE, text: json, mime: 'application/json', same: noTime(o) }, { name: 'README.md', text: md, mime: 'text/markdown;charset=utf-8' }]);
        Object.assign(M, { head: 'Saved:', wf: '', name: PV.repo.FILE + ' and README.md', inside: 'They are where your browser keeps downloads.' });
      }
      if (!G.ask) { M.sig = sigNow() === T.sig ? T.sig : ''; G.made = M; }
    } catch (e) {
      const stopped = ac.signal.aborted || (e && e.name === 'AbortError');
      if (!stopped) console.warn('share', e);
      let left = '';
      const gone = !stopped && e && e.name === 'NotFoundError'; if (gone && wf) W.lost();
      for (let i = 0; mine && i < 4; i++) {                   // other software may hold a file that was just closed for a moment
        if (i) await new Promise((r) => setTimeout(r, 700));
        try { await top.removeEntry(mine, { recursive: true }); mine = ''; } catch (x) { if (x && x.name === 'NotFoundError') mine = ''; }
      }
      if (mine && !gone) left = ' The folder ' + wf + mine + ' is not finished: delete it.';
      G.msg = (stopped ? (again ? 'Stopped. The folder ' + wf + again.name + ' is as it was.' : 'Stopped. The folder was not made.') : gone ? 'The folder is not where it was. ' + (wf ? 'Choose the work folder again with the button at the top, then make the folder.' : 'Make it again and choose another place.') : e && e.name === 'QuotaExceededError' ? 'There is not enough room on that disk.' : (e && e.userMsg) || 'The folder could not be written: ' + text(e)) + left;
    }
    window.removeEventListener('beforeunload', onLeave);
    Object.assign(U, { busy: '', abort: null, ending: false, closing: false, run: null });
    paint(); if (U.open && $('sharePanel')) await look();
    const m = document.querySelector('#sharePanel .sh-git .note.fail') || $('shGitAsk') || $('shGitUp') || $('shGitMade');
    if (m && m.getClientRects().length) { m.scrollIntoView({ block: 'nearest' }); if (m.id === 'shGitAsk') focusOn('shGitKeep'); }
    else PV.toast(G.msg || (G.ask ? 'The folder ' + G.ask.wf + G.ask.name + ' is there already. Open Share in step 6 to keep it or make it again.' : (G.made.files ? 'Saved ' : 'Made ') + G.made.wf + G.made.name + '.'), 9000);
  }
  /* Is the repository there? Asked only after a click that needs it: the button that makes it (when the user comes back to
     this tab), the folder, and the check. Without an answer the step just stays without its mark */
  async function askThere(at) {
    const k = at.owner + '/' + at.repo, r = await PV.repo.there(at); if (!r) return;
    U.git.there[k] = r; if (r === 'yes' && U.git.wait === k) U.git.wait = '';
    steps();
  }
  let backAt = 0;                                             // a window that comes back tells it twice
  const back = () => { const k = U.git.wait, at = k && U.open && !document.hidden && PV.repo.parse(k); if (at && Date.now() - backAt > 2000) { backAt = Date.now(); askThere(at); } };
  window.addEventListener('focus', back); document.addEventListener('visibilitychange', back);
  /* the steps alone are drawn again: the field above them keeps its cursor */
  function steps() { const el = $('shGitSteps'), T = U.state; if (!el || !T || U.busy) return; const a = document.activeElement, id = a && el.contains(a) ? a.id : ''; el.innerHTML = stepsHtml(T); wireSteps(T); if (id) focusOn(id); }
  /* a file that is there gets new content: the browser puts it in its place when it is whole, so a write that stops leaves the old one */
  async function replace(dir, name, bytes) {
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    try { await w.write(bytes); } catch (e) { try { await w.abort(); } catch (x) { /* given up already */ } throw e; }
    await w.close();
  }
  /* the image that is open in the page may be the very file in that folder: it is then in its place already */
  const isSource = async (h) => { try { return !!(S.handles.raster && S.handles.raster.isSameEntry && (await S.handles.raster.isSameEntry(h))); } catch (e) { return false; } };
  async function checkGit() {
    const G = U.git, M = G.made; if (!M || G.busy) return;
    G.busy = true; G.seen = ''; steps(); askThere(M.at);
    const r = await PV.repo.look(M.at, (t) => { try { return noTime(JSON.parse(t)) === noTime(M.o); } catch (e) { return false; } }, M.o.image.kind === 'file' ? { name: M.o.image.name, size: M.o.image.size } : null);
    G.busy = false; if (G.made === M) { G.seen = r || 'ok'; if (!r) G.there[M.at.owner + '/' + M.at.repo] = 'yes'; } steps();
    const e = $('shLink2') || $('shGitSeen'); if (e) e.scrollIntoView({ block: 'nearest' });
  }
  /* what the panel shows now; asked again after every change of the setup */
  async function look() {
    const tok = ++U.token;
    const set = (T) => { if (tok !== U.token) return; U.state = T; paint(); if (U.fresh) { U.fresh = false; const p = $('sharePanel'); if (p) p.scrollIntoView({ block: 'nearest' }); } };
    const no = H.checks().find((c) => (c.st === 'fail' || c.st === 'pend') && c.g !== 'Session' && c.g !== 'Saved project');
    if (no || !S.R || !S.P || !S.stretch) { set({ kind: 'todo', msg: no ? 'Finish the setup first: ' + no.t + '.' : 'Finish the setup first: see the checks marked ✕ or ·.' }); return; }
    try {
      const sig = noTime(H.projectObject()) + (S.rasterUrl || '');
      if (U.state && U.state.sig === sig) { paint(); return; }
      if (!canPack()) throw fail('This browser is too old to share a project. Use a newer Edge, Chrome, Firefox or Safari.', 'old');
      const bad = idWithClass();
      if (bad) { set({ kind: 'todo', sig, msg: 'The point ids name a class (for example ' + bad + '). Choose another point id in step 3, or the row number.' }); return; }
      const t = await exactText(), x = t == null ? null : extraOf(t, S.P);
      if (!x || x.length) {
        const n = Object.values(H.readIndex()).filter((e) => e && e.n && e.project && e.project.points && e.project.points.sha256 === S.P.sha256).length;
        set({ kind: 'points', sig, msg: (x ? 'Interpreters must not see every column of your points file: ' + x.slice(0, 5).join(', ') + (x.length > 5 ? ' and ' + (x.length - 5) + ' more' : '') + ' may name the map class of a point.'
          : 'Interpreters get the points as a CSV file with ids and coordinates only.') + (n ? ' Labels already made on it stay saved with your file.' : '') });
        return;
      }
      const o = shared(t), im = o.image;
      if (im.kind !== 'catalogue' && !ownFile()) {            // no file to take a checksum of: a sample of its pixels
        try { const p = await pixels(S.R.composite ? S.R.base : S.R); if (p) im.pixels = p; } catch (e) { console.warn('share', e); throw fail('The image could not be read from its address. Check your connection, then close Share and open it again.', 'net'); }
      }
      if (im.kind === 'file') { set({ kind: 'file', sig, o, image: im, hasFile: !!ownFile(), canDir: !!(PV.workfolder && PV.workfolder.can()) }); return; }
      const link = site() + '#share=' + (await code(o)), n = link.length;
      if (n > LINK_MAX) { set({ kind: 'long', sig, o, link, len: 'With ' + plural(S.built.pts.length, 'point') + ' the link would be ' + num(n) + ' characters long, too long for some mail programs. Send a small file instead.' }); return; }
      set({ kind: 'link', sig, o, link, len: num(n) + ' characters: ' + (n <= LINK_CHAT ? 'short enough for one mail or chat message.' : 'send it by mail. Some chats split a message this long.') });
    } catch (e) { console.warn('share', e); set({ kind: 'todo', msg: text(e) }); }
  }
  function paint() { const el = $('sharePanel'); if (el) { el.innerHTML = body(); wirePanel(); } }
  function wire() {
    const b = $('pshare'); if (!b) return;
    b.onclick = () => { U.open = !U.open; U.msg = ''; U.ask = U.git.ask = null; U.fresh = U.open; if (!U.open && !U.busy) U.state = null; H.rerender(); };
    if (U.open) { wirePanel(); if (!U.busy) look(); }
  }
  function wirePanel() {
    const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; }, T = U.state || {};
    on('shPts', async (e) => { const b = e.currentTarget; b.disabled = true; U.msg = ''; try { await usePointsFor(b); } catch (x) { console.warn('share', x); U.msg = 'The points file could not be made: ' + text(x); paint(); } });
    on('shCopy', () => copyLink(T));
    if ($('shLink')) $('shLink').onfocus = (e) => e.target.select();
    on('shFile', () => saveFile(T));
    if ($('shImg')) $('shImg').onchange = (e) => { U.copy = e.target.checked; if (U.made) { paint(); focusOn('shImg'); } };
    on('shDir', () => makeFolder(T)); on('shRedo', () => makeFolder(T, U.ask)); on('shKeep', () => { U.made = U.ask.keep; U.ask = null; paint(); focusOn('shDir'); });
    on('shGit', () => { U.git.open = !U.git.open; U.git.msg = ''; paint(); if (U.git.open) { focusOn('shRepo'); document.querySelector('#sharePanel .sh-git').scrollIntoView({ block: 'nearest' }); } });
    if ($('shRepo')) { $('shRepo').oninput = (e) => { U.git.text = e.target.value; U.git.msg = ''; steps(); }; $('shRepo').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); if (!gitMade(T) && !U.git.ask) makeGit(T); } }; }
    wireSteps(T);
    on('shCancel', () => { if (!U.abort || U.ending) return; U.ending = true; say(U.closing ? CLOSING : 'Stopping…'); U.abort.abort(); paint(); });
  }
  function wireSteps(T) {
    const G = U.git, on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
    on('shGitMake', () => makeGit(T)); on('shGitCheck', checkGit); on('shGitRedo', () => makeGit(T, G.ask));
    on('shGitKeep', () => { G.made = G.ask.keep; G.ask = null; steps(); focusOn('shGitMake'); });
    if ($('shGitNew')) $('shGitNew').onkeydown = (e) => { if (e.key === 'Enter' && !e.currentTarget.hasAttribute('href')) { e.preventDefault(); e.currentTarget.click(); } };      // without an address it is no link for the browser
    if ($('shGitNew')) $('shGitNew').onclick = (e) => {
      const at = PV.repo.parse(G.text); if (at) { G.wait = at.owner + '/' + at.repo; return; }
      e.preventDefault(); G.msg = 'Type the repository first: your-name/repository.'; steps(); focusOn('shRepo');
    };
    if ($('shLink2')) $('shLink2').onfocus = (e) => e.target.select();
    on('shGitCopy', () => copyLink({ link: G.made.link, o: G.made.o }, 'shLink2', 'shGitCopy', 'shGitMsg'));
  }
  /* the shared project with the checksum of the coordinator's own file in it */
  const stamps = new WeakMap();
  async function stamped(T) {
    const o = JSON.parse(JSON.stringify(T.o)), file = ownFile();
    if (o.image.kind !== 'file' || !file) return { o, file: null, st: null };
    const st = stamps.get(file) || await PV.readAgain(file, S.handles.raster, stamp);
    stamps.set(file, st);
    o.project.raster.file = Object.assign({ name: o.image.name }, st);
    return { o, file, st };
  }
  /* one small file. The checksum of a large image takes a moment, so a work folder is asked for first, inside the click */
  async function saveFile(T) {
    if (U.busy) return;
    U.msg = ''; U.run = T; U.f = 0;
    let o = null;
    try {
      if (PV.workfolder && PV.workfolder.active()) await PV.workfolder.unlock();
      if (T.kind === 'file' && ownFile() && !stamps.has(ownFile())) { U.busy = 'Checking the image…'; paint(); }
      o = (await stamped(T)).o;
    } catch (e) { console.warn('share', e); U.msg = 'The page cannot read the image file. Open it again in step 1.'; }
    U.busy = ''; paint();
    if (o) await PV.save($('shFile'), [{ name: o.points.name.replace(/\.[^.]+$/, '') + '_share.json', text: JSON.stringify(o, null, 1), mime: 'application/json', same: noTime(o), dir: 'project' }]);
  }
  /* The link goes to the clipboard twice: as text, whole, and as HTML, one short phrase that is the link. A mail program or
     a document takes the second, a chat or the address bar the first. */
  async function copyLink(T, field, button, line) {
    const link = T.link, html = '<a href="' + esc(link) + '">Open the labelling project: ' + esc(title({ project: T.o.project, count: H.labelSet().length })) + '</a>';
    let ok = false;
    try {
      if (typeof ClipboardItem !== 'function' || !navigator.clipboard.write) throw new Error('text only');
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([link], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]); ok = true;
    } catch (e) {
      /* a browser without it: the copy command, whose event takes both forms too */
      const i = $(field || 'shLink'), both = (ev) => { ev.preventDefault(); ev.stopImmediatePropagation(); ev.clipboardData.setData('text/plain', link); ev.clipboardData.setData('text/html', html); };
      if (i) { i.focus(); i.select(); document.addEventListener('copy', both, true); try { ok = document.execCommand('copy'); } catch (x) { ok = false; } document.removeEventListener('copy', both, true); }
      if (!ok) try { await navigator.clipboard.writeText(link); ok = true; } catch (x) { ok = false; }
    }
    const b = $(button || 'shCopy'), l = $(line || 'shLen');                    // said in the panel: a message at the bottom would cover its lines
    if (!ok) { if (l) l.textContent = 'Press Ctrl + C to copy the selected link.'; return; }
    if (b) { b.textContent = 'Copied'; b.classList.add('dl-ok'); clearTimeout(b._t); b._t = setTimeout(() => { b.textContent = 'Copy the link'; b.classList.remove('dl-ok'); }, 5000); }
  }

  /* ---------------- the folder for the interpreters ---------------- */
  const readJson = (u8) => { try { return JSON.parse(new TextDecoder().decode(u8)); } catch (e) { return null; } };
  const dirAt = async (d, n) => { try { return await d.getDirectoryHandle(n); } catch (e) { if (e && e.name === 'NotFoundError') return null; throw e; } };
  const listOf = async (d) => { const out = []; if (d) for await (const [n, h] of d.entries()) { if (h.kind === 'file' && !/\.crswap$/i.test(n)) out.push([n, h]); if (out.length >= 500) break; } return out; };
  function readme(o, st, copied) {
    const im = o.image;
    const code = (t) => '`' + t + '`';
    return ['1. Open ' + site() + ' in Edge or Chrome.', '2. On the card "Label points for a project", press **open a shared folder** and choose this folder.',
      '3. Type your interpreter id (a pseudonym, not a name) and press **Start labelling**.', '4. At the end press **Finish and export**, then **Download all (2 files)**: your labels are saved in `labels`. Send the two files back.', '',
      copied ? 'The image ' + code(im.name) + ' is in `images`.' : '**The image is NOT in this folder.** Put it in `images` first: ' + code(im.name) + (im.size ? ', ' + num(im.size) + ' bytes' : '') + '.',
      '', 'SHA-256 of ' + st.of + ': ' + code(st.sha256), '', 'The page checks that it is the right image, and reads it piece by piece: a large image opens on any computer.', ''];
  }
  /* While the image is copied the folder holds a note that says so. It goes when everything is in place, so a folder that
     was left by a page that closed never looks ready: the note is in it, and no project. */
  const UNDONE = 'NOT_FINISHED.txt', UNDONE_TEXT = ['This folder is not finished. Do not send it.', '', 'The page was copying the image into it, and the copy did not end: the page was closed, or the disk was taken away.',
    'To finish it, open the project again in Point Verification, press Share in step 6, then Make the folder.', 'The page uses this folder again and takes this note away at the end.', ''].join('\r\n');
  const CLOSING = 'Stopping… The browser finishes the file first, then the page removes it.';
  const HALF = 'This folder is not finished: the copy of the image was stopped. Ask the coordinator to make it again.';
  const drop = async (d, n) => { try { await d.removeEntry(n); return true; } catch (e) { return !!(e && e.name === 'NotFoundError'); } };      // true: it is not there any more
  /* what a stopped copy of this image leaves in the folder "images": the file itself, empty until the copy is whole, and the
     browser's own file beside it (<name>.crswap), which holds what was written. Nothing else is touched. The image goes first:
     while a copy into it still runs in another tab the browser refuses, and nothing is taken away. False: something is still there */
  async function sweep(images, name) {
    const l = [];
    for await (const [n, h] of images.entries()) if (h.kind === 'file' && n.startsWith(name) && /^(\.\d+)?\.crswap$/i.test(n.slice(name.length))) l.push(n);
    try { if ((await (await images.getFileHandle(name)).getFile()).size === 0) l.unshift(name); } catch (e) { /* it is not there */ }
    for (const n of l) if (!(await drop(images, n))) return false;
    return true;
  }
  /* Is this a folder that a stopped copy left, with nothing of anyone else in it? Then what the copy left goes and the
     folder is used again. The empty image is enough to know one that was left by 0.7.0 before the note */
  async function leftover(d, image) {
    const root = await listOf(d), images = await dirAt(d, 'images'), l = await listOf(images);
    if (root.some(([n]) => n !== UNDONE) || (await listOf(await dirAt(d, 'labels'))).length) return false;
    for (const [n, h] of l) if (n !== image || (await h.getFile()).size) return false;
    return !images || sweep(images, image);
  }
  /* takes back what this click made: the parts of the image, and the folders when they are empty */
  async function undo(top, made, image) {
    let ok = true;
    for (let i = 0; i < 4; i++) {                             // other software may hold a file that was just closed for a moment
      if (i) await new Promise((r) => setTimeout(r, 700));
      ok = true;
      try {
        const images = await dirAt(made.dir, 'images');
        if (images && made.file) ok = await drop(images, image);
        if (images && ok) ok = await sweep(images, image);
      } catch (e) { ok = false; }
      if (ok) break;
    }
    if (!ok) return false;                                    // the note stays with what is left
    await drop(made.dir, 'images'); await drop(made.dir, 'project');      // a folder that is not empty is not removed: something else is in it
    if (!made.fresh) { await drop(made.dir, UNDONE); return true; }
    const rest = []; for await (const [n] of made.dir.entries()) rest.push(n);
    if (rest.length > 1 || (rest.length && rest[0] !== UNDONE)) return false;
    await drop(made.dir, UNDONE); await drop(top, made.name);
    return true;
  }
  /* A new folder each time the project differs. The same project is found again: then the page asks, and nothing is written
     before the answer. The project file is written last, so a folder whose copy was stopped never opens as a project. again: the
     folder that was found, when the user wants it written again: the image, the points and the project, each replaced only when
     the new one is whole. Labels and anything else that was put there stay */
  async function makeFolder(T, again) {
    if (U.busy) return;
    const W = PV.workfolder, file = ownFile(), withImg = !!(file && U.copy);
    U.msg = ''; U.ask = null;
    let top = again ? again.top : null;
    if (!top) try { top = inFolder() ? await W.dirFor('') : null; if (!top) top = await W.asking('folder', () => window.showDirectoryPicker({ id: 'pv-share', mode: 'readwrite' })); }
    catch (e) { if (!(e && e.name === 'AbortError')) { U.msg = 'The browser could not open the window that asks for a folder.'; paint(); } return; }
    if (U.busy) return;                                       // pressed twice while the browser asked
    const ac = (U.abort = new AbortController());
    Object.assign(U, { run: T, f: 0, ending: false, closing: false, made: null });
    U.busy = 'Checking the image…'; paint();
    const pName = S.P.name, jName = pName.replace(/\.[^.]+$/, '') + '_project.json', wf = again ? again.wf : inFolder() ? W.name() + '/' : '', t0 = Date.now();
    let made = null, image = '', over = null;                  // made: the new folder this click works in, until everything is in place; over: the images of one that is written again
    if (withImg) window.addEventListener('beforeunload', onLeave);      // closing the page asks first
    try {
      let o, st;
      try { ({ o, st } = await stamped(T)); } catch (e) { console.warn('share', e); }
      if (!st) throw fail('The page cannot read the image file. Open it again in step 1.', 'image');
      if (ac.signal.aborted) throw stopErr();
      const want = noTime(o.project);
      image = o.image.name;
      let dir = null, name = '', done = null, fresh = false, bad = false;      // bad: the image in the folder that was found is not whole
      if (again && (dir = await dirAt(top, again.name))) name = again.name;
      for (let k = 1; k <= 200 && !dir; k++) {
        name = W.numbered(PACK, k); const d = await dirAt(top, name);
        if (!d) { dir = await top.getDirectoryHandle(name, { create: true }); fresh = true; break; }
        const had = await listOf(await dirAt(d, 'project')), imgs = await listOf(await dirAt(d, 'images'));
        const j = had.find(([n]) => n === jName), jf = j && (await j[1].getFile()), pr = jf && readJson(new Uint8Array(await jf.arrayBuffer()));
        if (pr && noTime(pr) === want && imgs.some(([n]) => n === image) === withImg) { dir = d; done = jf; bad = withImg && (await imgs.find(([n]) => n === image)[1].getFile()).size !== file.size; break; }
        if (!had.length && (await leftover(d, image))) { dir = d; fresh = !!(await dirAt(d, 'images')); break; }      // left by a copy that was stopped, or an empty folder
      }
      if (!dir) throw fail('There are too many folders named ' + PACK + ' there. Choose another place.', 'full');
      if (again && name === again.name && !fresh) {
        const images = await dir.getDirectoryHandle('images', { create: true }); over = images;
        if (withImg) {
          const h = await images.getFileHandle(image, { create: true });
          if (!(await isSource(h))) await copy(file, h, ac.signal);
          if ((await h.getFile()).size !== file.size) throw fail('The copy of the image is not complete. Try again.', 'copy');
          if (ac.signal.aborted) throw stopErr();
          U.abort = null; say('Writing the project…', 1); paint();
        }
        const prj = await dir.getDirectoryHandle('project', { create: true });
        await W.make(dir, 'interp', (await listOf(dir)).some(([n]) => n === 'START_HERE.md') ? null : readme(o, st, withImg));      // a guide that was deleted comes back, one that is there stays
        await replace(prj, pName, enc(o.points.text));
        await replace(prj, jName, enc(JSON.stringify(o.project, null, 2)));
        over = null;
      } else if (!done) {
        made = { dir, name, fresh, file: false };
        if (withImg && !(await listOf(dir)).some(([n]) => n === UNDONE)) await W.writeNew(dir, UNDONE, enc(UNDONE_TEXT));
        const images = await dir.getDirectoryHandle('images', { create: true });
        if (withImg) {
          const h = await images.getFileHandle(image, { create: true }); made.file = true;
          await copy(file, h, ac.signal);
          if ((await h.getFile()).size !== file.size) throw fail('The copy of the image is not complete. Try again.', 'copy');
          if (ac.signal.aborted) throw stopErr();
          U.abort = null; say('Writing the project…', 1); paint();      // a moment: nothing to stop any more
        }
        const prj = await dir.getDirectoryHandle('project', { create: true });
        await W.make(dir, 'interp', readme(o, st, withImg));
        await W.writeNew(prj, pName, enc(o.points.text));
        await W.writeNew(prj, jName, enc(JSON.stringify(o.project, null, 2)));
        made = null;
      }
      const noted = !(await drop(dir, UNDONE));               // also in a folder that was whole when the page closed, a moment before its note was taken away
      const now = sigNow(), changed = now !== T.sig;          // the setup may have changed while the image was copied: the folder is that of the click
      const M = { sig: changed ? now : T.sig, img: changed ? null : withImg, wf, name, head: done ? 'Already there:' : 'Done:',      // img null: the next click makes another folder, so its button stays a button
        inside: 'In it: ' + (withImg ? 'the image ' + image + ' (' + sizeText(file.size) + '), ' : '') + 'the project, the points and the guides.' + (done ? ' Nothing was written.' : ' Made in ' + took(Date.now() - t0) + '.'),
        tail: (withImg ? '' : 'The image is not in it: the interpreter puts ' + image + ' in its folder "images". ') + 'Send the whole folder to each interpreter (as a zip, or on a drive).',
        warn: ((bad ? HALFIMG + ' ' : '') + (noted ? 'Delete ' + UNDONE + ' in it first. ' : '') + (changed ? 'You changed the setup meanwhile: this folder holds the settings from before. For the new ones, make the folder again.' : '')).trim() };
      if (done) U.ask = { sig: M.sig, img: withImg, bad, name, top, wf, when: whenOf(done), keep: M }; else U.made = M;
    } catch (e) {
      const stopped = ac.signal.aborted || (e && e.name === 'AbortError');
      if (!stopped) console.warn('share', e);
      const gone = !stopped && e && e.name === 'NotFoundError';
      const clean = !made || gone || (await undo(top, made, image));
      if (over && !gone) await sweep(over, image).catch(() => {});      // the browser's own file of a copy that stopped; the image that was there stays
      if (gone && wf) W.lost();                               // the button Work folder at the top says so too
      U.msg = gone ? (wf ? GONE : 'That place is not there any more. Press Make the folder and choose another one.')
        : stopped ? (again ? 'Stopped. The folder ' + wf + again.name + ' is as it was.' : 'Stopped. The folder was not made.') : e && e.name === 'QuotaExceededError' ? 'There is not enough room on that disk for the image. Free some space, or make the folder without the image.' : (e && e.userMsg) || 'The folder could not be written: ' + text(e);
      if (!clean) U.msg += ' The folder ' + wf + made.name + ' is not finished: do not send it. Delete it, or press Make the folder again.';
    }
    window.removeEventListener('beforeunload', onLeave);
    Object.assign(U, { busy: '', abort: null, ending: false, closing: false, run: null });
    paint();
    const end = U.msg || (U.ask ? 'The folder ' + wf + U.ask.name + ' is there already. Open Share in step 6 to keep it or make it again.' : 'Made ' + wf + U.made.name + '. ' + U.made.tail + (U.made.warn ? ' ' + U.made.warn : ''));
    if (U.open && $('sharePanel')) await look();              // the panel of the setup as it is now
    const m = document.querySelector('#sharePanel .note.fail') || $('shAsk') || $('shMade');
    if (m && m.getClientRects().length) { m.scrollIntoView({ block: 'nearest' }); if (m.id === 'shAsk') focusOn('shKeep'); } else PV.toast(end, 9000);      // the user went on to another step or screen, or the panel has no place for it now
  }
  /* the setup as look() knows it; '' when there is none to share */
  const sigNow = () => { try { return noTime(H.projectObject()) + (S.rasterUrl || ''); } catch (e) { return ''; } };
  /* its own listener: that of js/tiffwrite.js goes when a copy with overviews, made at the same time, ends */
  const onLeave = (e) => { e.preventDefault(); e.returnValue = ''; };
  const stopErr = () => new DOMException('Stopped', 'AbortError');
  /* The image goes over in pieces of 16 MB. A write has a cost of its own, however small it is (about 50 ms for a write that a
     busy hard disk had to finish), and file.stream() gives pieces of 64 to 400 KB there: about 40,000 writes for a file of
     4.6 GB, now about 280. Cancel is answered at once, also while the disk is busy with a piece. When the last
     byte is written the browser still checks the file and puts it in its place, which it does not let the page stop. */
  const PIECE = 16 * 1024 * 1024;
  async function copy(file, h, signal) {
    const size = file.size, piece = PV.share._piece || PIECE, left = PV.timeLeft();
    const stopped = new Promise((ok, no) => { const f = () => no(stopErr()); if (signal.aborted) f(); else signal.addEventListener('abort', f, { once: true }); }), or = (p) => Promise.race([p, stopped]);
    stopped.catch(() => {});
    const bar = (n) => { const f = size ? n / size : 1; say('Copying the image: ' + (n ? sizeText(n) : 0) + ' of ' + sizeText(size) + left(f, 'copy'), f); };
    bar(0);
    const w = await h.createWritable();
    try {
      for (let at = 0; at < size;) {
        const end = Math.min(size, at + piece);
        let b;
        try { b = await or(file.slice(at, end).arrayBuffer()); } catch (e) { if (e && e.name === 'AbortError') throw e; console.warn('share', e); throw fail('The page cannot read the image file. Open it again in step 1.', 'image'); }
        await or(w.write(b));
        at = end; if (!signal.aborted) bar(at);
      }
      if (signal.aborted) throw stopErr();
    } catch (e) { try { await w.abort(); } catch (x) { /* the browser gave it up already */ } throw e; }
    U.closing = true;
    say('Finishing… The browser checks the copy and puts it in its place.' + (size > 1e9 ? ' For an image of this size it can take some minutes.' : ''), 1);
    await w.close();
    U.closing = false;
    if (signal.aborted) throw stopErr();
  }

  /* ---------------- the interpreter: one screen, from what was sent to the labelling ----------------
     J: the shared project that is open in this tab. project, pts {name, text or file, handle}, image (kind), code (the packed
     content, kept with the labels so that the project comes back without a file), dir (its folder), R (its image, once
     read), id, busy, msg, ready, want (Start was pressed before the image was there), started, ask (work open in this tab) */
  let J = null, NOTE = '';                                    // NOTE: why a link could not be opened, on the start page
  let PEND = null, asked = 0;                                 // PEND: the repository of a short link that has not given its project yet; asked: counts the projects that were asked for, so that a late answer is dropped
  const waiting = () => !!(J && !J.started && !J.away && S.project === J.project);      // its setup is not one to keep: it comes back from the link, the file or the folder
  /* a repository whose project is still being read, or that did not answer: its link stays in the address, so that a reload tries again */
  const pending = () => (PEND ? 'github=' + PEND.id : '');
  const hash = () => (J && J.from === 'link' ? 'share=' + J.code : J && J.from === 'github' ? 'github=' + J.gh : '');
  const nameOfImage = (j) => { const r = j.project.raster; return r.composite ? r.composite.base.name : r.name; };
  function title(j) { const r = j.project.raster, n = j.count; return plural(n, 'point') + ' on ' + r.name; }
  function begin(j) {
    const why = H.leaveWhy(), on = document.querySelector('.screen.on');
    asked++; PEND = null;                                     // a repository that has not answered yet is no longer waited for
    if (J && J.ac) J.ac.abort();
    if (j.count == null) j.count = j.pts.n || j.project.points.count || 0;
    j.prev = before(j.project); if (!j.id && j.prev.length) j.id = j.prev[0].interp;
    j.want = false; NOTE = ''; J = j;
    if (why) { j.ask = true; j.back = on ? on.id.replace(/^s-/, '') : 'start'; H.go('join'); return; }
    adopt(j);
  }
  /* the points this browser has labelled already for the same project, by interpreter */
  const before = (pr) => Object.values(H.readIndex()).filter((e) => e && e.n && e.interp && e.project && e.project.points && e.project.points.sha256 === pr.points.sha256 && e.project.raster.fingerprint === pr.raster.fingerprint && e.project.seed === pr.seed)
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
  /* the shared project takes the place of what was open: that was saved when its screen closed (js/app.js go) */
  async function adopt(j) {
    if (j.ac) j.ac.abort();                                   // it was left while its image was still loading
    Object.assign(j, { ask: false, away: false, started: false, ready: false, need: false, busy: '', msg: '', ac: new AbortController(), taking: true });
    H.go('join');                                             // closes the screen that was on, which keeps its setup
    j.taking = false;
    H.applyProject(j.project);
    Object.assign(S, { resume: null, step: 5, visited: new Set([0, 1, 2, 3, 4, 5]), interp: j.id || '', handles: { raster: null, points: null }, rasterUrl: null, rasterErr: '', pointsErr: '',
      importLab: null, importErr: '', importMsg: '', importErrWho: '', importFiles: null, share: j.code || null });
    H.newSetup();
    paintJoin();
    try {
      S.handles.points = j.pts.handle || null;
      await H.openPoints(j.pts.file || new File([j.pts.text], j.pts.name, { type: 'text/csv' }));
      if (!S.P) throw fail('The points could not be read: ' + S.pointsErr, 'points');
      if (S.P.sha256 !== j.project.points.sha256) throw fail(BAD, 'bad');
      await image(j);
    } catch (e) { stopped(j, e); }
  }
  function stopped(j, e) {
    if (J !== j || j.away || (e && e.name === 'AbortError')) return;
    if (!(e && e.userMsg)) console.warn('share', e);
    j.busy = ''; j.want = false; j.msg = text(e); j.code2 = (e && e.code) || ''; paintJoin();
  }
  const prog = (j) => { const left = PV.timeLeft(); return (m, f) => { if (J !== j) return; if (S.project !== j.project) { j.ac.abort(); return; } m += left(f, m); j.busy = m; j.f = f; const t = $('jPmsg'), b = $('jPbar'); if (t) t.textContent = m; if (b) b.style.width = Math.round(100 * f) + '%'; }; };
  const HERE = 'The image could not be loaded: ';
  /* the image of the project, from where the project says; file: one the interpreter chose or the shared folder holds */
  async function image(j, file, handle) {
    const pr = j.project, r = pr.raster, o = { signal: j.ac.signal, onProgress: prog(j) }, still = () => J === j && !j.away && S.project === j.project;      // another project or setup may be open by now: then nothing of this one goes in
    j.msg = ''; j.ready = false; j.f = 0; j.busy = 'Opening the image…'; paintJoin();
    let R = j.R || null, repo = false;
    if (!R && !file && r.source) {
      try { R = await PV.vraster.build(r.source, o); } catch (e) { if (e && e.name === 'AbortError') throw e; PV.vraster._opened.clear(); throw fail(e && e.code === 'offline' ? 'You are offline. Connect to the internet and try again.' : e && (e.code === 'band' || e.code === 'token' || !e.userMsg) ? 'The image could not be read from the catalogue. Check your connection and try again.' : HERE + text(e) + (e && e.code === 'room' ? ' A GeoTIFF copy of the image opens on any computer: ask the coordinator for one and choose it here.' : ''), 'net'); }
      if (!still()) return;
      if (r.content_sha256 && R.contentSha !== r.content_sha256) throw fail('The catalogue gives another image than the project was set up with (its pixels changed). Ask the coordinator for a GeoTIFF copy and choose it here.', 'changed');
    }
    if (!R && !file && j.file) { file = j.file.file; handle = j.file.handle; }
    if (!R && !file && !r.source && !j.image.url) {
      const f = j.look ? await j.look(o) : null; if (!still()) return;
      if (!f) { j.busy = ''; j.need = true; paintJoin(); return; }
      file = f.file; handle = f.handle; repo = !!f.repo;
    }
    if (!R && file) { j.busy = 'Checking the image…'; paintJoin(); const sure = await right(j, file, handle, repo); if (!still()) return; j.sure = sure; j.file = { file, handle }; S.handles.raster = handle || null; }
    await H.openRaster(R || file || j.image.url);
    if (!still()) return;
    if (!S.R) throw fail(HERE + S.rasterErr, 'raster');
    if (r.source) j.sure = !!r.content_sha256;                // read again above, or a GeoTIFF copy compared pixel by pixel (js/stacpanel.js checkCopy)
    else if (!R && !file) {                                   // from its address
      const want = j.image.pixels;
      if (want && S.R.fingerprint === (r.composite ? r.composite.base : r).fingerprint) {
        let p; try { p = await pixels(S.R); } catch (e) { console.warn('share', e); throw fail(HERE + 'its address stopped answering.', 'raster'); }
        if (!still()) return;
        if (p !== want) throw fail('The image at its address is not the one the project was set up with (its pixels changed). Ask the coordinator for the image file and choose it here.', 'changed');
      }
      j.sure = !!want;
    }
    if (r.composite && S.R.fingerprint !== r.fingerprint) {   // the satellite bands of the project, on the image that is open now
      const h = S.handles.raster, u = S.rasterUrl;
      let C;
      try { C = await PV.composite.rebuild(S.R, r.composite, Object.assign({ again: 'try again' }, o)); } catch (e) { if (e && e.name === 'AbortError') throw e; throw fail(text(e), e && e.code === 'changed' ? 'bands' : 'net'); }
      if (!still()) return;
      await H.openRaster(C); S.handles.raster = h; S.rasterUrl = u;
      if (!still()) return;
    }
    if (S.R.fingerprint !== r.fingerprint) throw fail('This is not the image of the project: its size, bands or position differ.', 'other');
    if (S.R.virtual && !S.R.waterBad) j.R = S.R;                               // read once: coming back to this screen reads nothing again
    j.need = false;
    await H.runCheck();
    if (!still()) return;
    const no = H.checks().find((c) => (c.st === 'fail' || c.st === 'pend') && c.g !== 'Session');
    if (no && S.R.waterBad === 'missing' && S.R.virtual && /water mask/.test(no.t)) throw fail('The water mask of the project image could not be read. Check your connection and try again.', 'net');
    if (no) throw fail(no.t + (no.d ? '. ' + no.d : '.'), 'check');
    j.count = H.labelSet().length;
    j.ready = true; j.busy = ''; paintJoin();
    if (j.want) start();
  }
  /* Is this file the image of the project: its grid, and the checksum the coordinator's page wrote down (of the file, or of a
     sample of its pixels). True when a checksum was compared, false when there was only the grid. */
  async function right(j, file, handle, repo) {
    const pr = j.project, want = pr.raster.composite ? pr.raster.composite.base : pr.raster, f = pr.raster.file;
    const R = await PV.readAgain(file, handle, (x) => PV.raster.open(x));
    if (repo && R.fingerprint !== want.fingerprint) throw fail(PV.repo.OTHER, 'repo');
    if (R.fingerprint !== want.fingerprint) throw fail(file.name + ' is not the image of the project (' + want.name + '): its size, bands or position differ. Choose ' + want.name + '.', 'other');
    const OTHERPIX = repo ? PV.repo.OTHER : file.name + ' lies in the right place but has other contents than the image of the project (its checksum differs). Choose the file the coordinator gave you.';
    if (!f || !/^[0-9a-f]{64}$/.test(f.sha256 || '')) {
      if (!j.image.pixels) return false;
      if ((await pixels(R)) !== j.image.pixels) throw fail(OTHERPIX, repo ? 'repo' : 'other');
      return true;
    }
    const st = file.size === f.size ? await PV.readAgain(file, handle, stamp) : null;
    if (!st || (st.sha256 !== f.sha256 && st.sha256 !== 'unavailable')) throw fail(OTHERPIX, repo ? 'repo' : 'other');
    return st.sha256 !== 'unavailable';
  }
  function start() {
    const j = J; if (!j) return;
    if (!S.interp.trim()) { j.want = false; j.hint = 'Type your interpreter id first.'; paintJoin(); const i = $('jId'); if (i) i.focus(); return; }
    if (!j.ready) { j.want = true; paintJoin(); return; }
    if (H.blocking()) { const c = H.checks().find((x) => x.st === 'fail' || x.st === 'pend'); j.want = false; j.msg = c.t + '. ' + c.d; paintJoin(); return; }
    j.started = true; j.want = false;
    const W = PV.workfolder;                                  // the labels go to the shared folder from now on; the folder of a whole assessment only makes way for this labelling
    if (j.dir && W) W.take(j.dir, 'interp', W.active() && W.role() === 'coord').catch((e) => console.warn('share', e));
    H.go('label');
  }
  /* "Not now": the start page, with this project on a card; what was open in this tab before is there too */
  function leave() {
    const j = J; if (!j) return;
    if (j.ac) j.ac.abort();
    j.away = true; j.busy = ''; j.want = false;
    if (!j.started && !j.ask) {
      H.applyProject(j.project);
      Object.assign(S, { role: 'coord', project: null, roles: [], classes: [], unclear: true, note: true, views: [], viewsTouched: false, mags: [4, 1, 0.25], chipPx: 160, lo: 2, hi: 98, stretch: null, stretchKey: '', stretchState: 'idle',
        seed: PV.newSeed(), interp: '', spares: null, rasterCrs: null, pointsCrs: null, crsConfirmed: false, swap: false, step: 0, visited: new Set([0]), share: null,
        typed: null, typedOpen: false, idxUp: null, idxEarlier: null, esri: false, esriTouched: false });
      H.newSetup();
    }
    H.go('start');
  }

  /* ---------------- the screen ---------------- */
  function joinHtml() {
    const j = J, pr = j.project, d = PV.workfolder;
    if (j.ask) return '<h1>' + esc(title(j)) + '</h1><p>You have ' + (j.back === 'label' ? 'labels' : 'a setup') + ' open in this tab. ' + (j.back === 'label' ? 'They are' : 'It is') + ' saved in this browser: you find ' + (j.back === 'label' ? 'them' : 'it') + ' on the start page when you come back.</p>' +
      '<div class="row"><button type="button" class="btn pri" id="jOpen">Open the shared project</button><button type="button" class="btn" id="jBack">Back to my work</button></div>';
    const names = pr.classes.map((c) => c.name.trim()), prev = j.prev || [], img = nameOfImage(j);
    let h = '<div class="muted">Shared project</div><h1>' + esc(title(j)) + '</h1><p>' + 'For every point you see the views of the project and choose' + ' one of ' + names.length + ' classes: ' + esc(names.slice(0, 8).join(', ')) + (names.length > 8 ? ' and ' + (names.length - 8) + ' more' : '') + '. Everything is set up.</p>' + (pr.esri_imagery ? '<p class="muted" id="jEsri">' + PV.columns.ESRI_NOTE + '</p>' : '');
    /* the image: one line, or what is missing */
    if (j.busy) h += '<div class="stac-prog"><div class="stac-prog-t"><span id="jPmsg">' + esc(j.busy) + '</span></div><div class="prog"><i id="jPbar" style="width:' + Math.round(100 * (j.f || 0)) + '%"></i></div></div>';
    else if (j.ready) h += '<p class="jok"><span aria-hidden="true">✓</span> ' + (j.sure ? 'The image is ready and is the one of the project.' : 'The image is ready. Its size and position are those of the project; the project holds no checksum of its pixels.') + '</p>';
    const pick = '<label class="btn" for="jFile">Choose the image</label><input type="file" id="jFile" accept=".tif,.tiff,image/tiff" hidden>', f = pr.raster.file || j.image || {};
    if (!j.busy && j.need) h += '<div class="note" id="jNeed">This project needs the image <b>' + esc(img) + '</b>' + (f.size ? ' (' + sizeText(f.size) + ')' : '') + ' from the coordinator.' + (j.dir ? ' Put it in the folder "images" of ' + esc(j.dir.name) + ', or choose it here.' : '') + '<div class="row">' + pick + '</div></div>';
    if (j.msg) h += '<div class="note fail" role="alert" id="jMsg">' + esc(j.msg) + '<div class="row">' + (j.code2 === 'net' || j.code2 === 'repo' || (j.code2 === 'raster' && j.image.url) ? '<button type="button" class="btn" id="jAgain">Try again</button>' : '') + (['changed', 'other', 'raster', 'check', 'lfs', 'repo'].includes(j.code2) || (j.code2 === 'net' && (pr.raster.source || j.image.github)) ? pick : '') + '</div></div>';
    const can = S.interp.trim() && !j.want && !(j.msg && !j.ready) && !j.need;
    h += '<div class="row jid"><label for="jId"><b>Your interpreter id</b></label><input class="inp" id="jId" value="' + esc(S.interp) + '" placeholder="interp-02" autocomplete="off" maxlength="60"><button type="button" class="btn pri" id="jStart"' + (can ? '' : ' disabled') + '>' + (S.interp.trim() && prev.some((e) => e.interp === S.interp.trim()) ? 'Continue labelling' : 'Start labelling') + '</button></div>' +
      '<p class="muted" id="jHint">' + esc(hint(j)) + '</p>';
    const old = d && d.active() && j.dir && d.name() !== j.dir.name ? d.name() : '';
    if (d && j.dir) h += '<p class="muted">Your labels are saved in ' + esc(j.dir.name) + '/labels' + (!old ? '' : d.role() === 'coord' ? '. Your work folder ' + esc(old) + ' is used again when you go back to the start page' : ', in place of the work folder ' + esc(old) + ', which stays as it is') + '.</p>';
    if (PV.ai) h += '<details class="jai" id="jAi"' + (j.ai ? ' open' : '') + '><summary>Use the AI assistant <span class="muted">(optional)</span></summary>' + (PV.ai.connected() ? '<p id="jKeyOk">Connected. Open it with the AI button at the top.</p>'
      : '<p class="muted">Open a small text file with one line, ANTHROPIC_API_KEY=your key. The key stays in the memory of this tab and is gone when you close it. Use a separate key with a spending limit.</p><div class="row"><label class="btn sm" for="jKey">Open the key file</label><input type="file" id="jKey" accept=".env,.txt,text/plain" hidden><span class="muted" id="jKeyMsg" role="status">' + esc(j.keyMsg || '') + '</span></div>') + '</details>';
    return h + '<p><button type="button" class="lnk" id="jLeave">Not now: go to the start page</button></p>';
  }
  function hint(j) {
    const id = S.interp.trim(), p = (j.prev || []).find((e) => e.interp === id);
    if (j.hint) return j.hint;
    if (j.want) return 'Labelling starts as soon as the image is ready.';
    if (/@|\s/.test(id)) return 'This looks like a name or an e-mail. A pseudonym keeps your labels anonymous.';
    if (p) return p.n + ' of ' + (p.total || j.count) + ' labels of ' + id + ' are in this browser: you go on with them. Another person types another id.';
    return 'A pseudonym such as interp-02, never a name. Use the one the coordinator gave you.';
  }
  function paintJoin() {
    const box = $('joinBody'); if (!box || !J) return;
    const a = document.activeElement, foc = a && a.id === 'jId' ? [a.selectionStart, a.selectionEnd] : null;
    box.innerHTML = joinHtml();
    const on = (id, ev, fn) => { const e = $(id); if (e) e[ev] = fn; }, j = J;
    on('jOpen', 'onclick', () => adopt(j));
    on('jBack', 'onclick', () => { j.away = true; H.go(j.back || 'start'); });
    on('jLeave', 'onclick', leave);
    on('jStart', 'onclick', start);
    on('jAgain', 'onclick', () => image(j).catch((e) => stopped(j, e)));
    on('jId', 'oninput', (e) => { S.interp = j.id = e.target.value; j.hint = ''; const b = $('jStart'); if (b) { b.disabled = !(S.interp.trim() && !j.want && !(j.msg && !j.ready) && !j.need); b.textContent = (j.prev || []).some((x) => x.interp === S.interp.trim()) ? 'Continue labelling' : 'Start labelling'; } $('jHint').textContent = hint(j); });
    on('jId', 'onkeydown', (e) => { if (e.key === 'Enter') { const b = $('jStart'); if (b && !b.disabled) start(); } });
    if ($('jFile')) PV.session.wireFiles(null, $('jFile'), (l) => { j.R = j.file = null; image(j, l[0].file, l[0].handle).catch((e) => stopped(j, e)); }, { types: [{ description: 'GeoTIFF', accept: { 'image/tiff': ['.tif', '.tiff'] } }] });
    on('jAi', 'ontoggle', (e) => { j.ai = e.target.open; });
    on('jKey', 'onchange', async (e) => {                     // the value goes to the memory of the AI part of the page (js/ai.js) and nowhere else
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      const say = (t) => { j.keyMsg = t; if ($('jKeyMsg')) $('jKeyMsg').textContent = t; };
      say('Checking your key…');
      let r = null; try { const k = PV.ai.keyFromFile(await f.text()); r = k ? await PV.ai.connect(k, false) : { ok: false, msg: 'No line ANTHROPIC_API_KEY=... in this file.' }; } catch (x) { r = { ok: false, msg: 'This file could not be read.' }; }
      say(r.ok ? '' : r.msg); if (r.ok && J === j && $('s-join').classList.contains('on')) paintJoin();
    });
    if (foc && $('jId')) { $('jId').focus(); try { $('jId').setSelectionRange(foc[0], foc[1]); } catch (e) { /* no caret */ } }
  }
  /* the start page: a link that could not be opened says why; a shared project that was put aside waits on a card */
  function startCard() {
    if (PV.workfolder && $('s-start').classList.contains('on')) PV.workfolder.giveBack();
    let c = $('shareCard'); const paths = document.querySelector('#s-start .paths');
    const wait = J && J.away && !J.started;
    if (!NOTE && !wait && !PEND) { if (c) c.remove(); return; }
    if (!c) { c = document.createElement('div'); c.id = 'shareCard'; const w = $('wfStart'); (w && !w.classList.contains('no') ? w : paths).insertAdjacentElement('beforebegin', c); }
    c.innerHTML = PEND && !NOTE ? '<div class="note" role="status">Reading the project from github.com/' + esc(PEND.id) + '…</div>' : NOTE ? '<div class="note fail" role="alert"><b>The shared project was not opened.</b> ' + esc(NOTE) + ' Your own work in this browser is as it was.' + (PEND && PEND.again ? '<div class="row"><button type="button" class="btn sm" id="shRetry">Try again</button></div>' : '') + '</div>'
      : '<div class="rcard"><div class="rinfo"><div class="muted">Shared project</div><b class="rfiles">' + esc(title(J)) + '</b></div><button type="button" class="btn" id="shAgain">Open it</button></div>';
    if ($('shRetry')) $('shRetry').onclick = () => openRepo(PEND.id);
    if ($('shAgain')) $('shAgain').onclick = () => begin(J);
  }
  function refuse(e) {
    if (!(e && e.userMsg)) console.warn('share', e);
    NOTE = (e && e.userMsg) || BAD;
    startCard();
    if ($('s-start').classList.contains('on')) $('shareCard').scrollIntoView({ block: 'center' }); else PV.toast(NOTE + ' Your work here is as it was.', 9000);
  }

  /* the points to label, before the image is there: without the spare points, unless they are labelled too */
  function count(t, pr) {
    const rows = Papa.parse(String(t).replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: 'greedy' }), f = PV.points.spareField(rows.meta.fields || []);
    return rows.data.filter((x) => !f || pr.points.spares === 'labelled' || !PV.points.isSpare(x[f])).length;
  }

  /* ---------------- ways in ---------------- */
  async function openCode(t) {                                // a link
    try { const o = await check(await read(t)); begin({ from: 'link', code: String(t).replace(/^.*?share=/, ''), project: o.project, pts: o.points, image: o.image || {} }); } catch (e) { refuse(e); }
  }
  async function open(o) {                                    // a shared file (js/app.js openProjectFile)
    try { const c = await code(o); await check(o); begin({ from: 'file', code: c, project: o.project, pts: o.points, image: o.image || {}, look: fromRepo(o) }); } catch (e) { refuse(e); }
  }
  /* the image of a project that lies in a GitHub repository: downloaded once, whole */
  const fromRepo = (o) => {
    const im = o.image, at = im && im.kind === 'file' && im.github ? PV.repo.parse(im.github) : null, f = o.project.raster.file;
    return at ? async (how) => ({ file: await PV.repo.image(at, { name: im.name, size: (f && f.size) || im.size || 0 }, how), handle: null, repo: true }) : null;
  };
  async function openRepo(t) {                                // a short link: #github=<owner>/<repository>
    const my = ++asked, ac = new AbortController(), at = PV.repo.parse(t); let slow = 0;
    PEND = at ? { id: at.id, again: false } : null; NOTE = ''; startCard();
    if (at && !$('s-start').classList.contains('on')) PV.toast('Reading the project from github.com/' + at.id + '…', 9000);
    try {
      if (!at) throw fail('This link names no GitHub repository. Copy the whole link from the message, or ask the coordinator.', 'bad');
      slow = setTimeout(() => ac.abort(), 30000);
      let got; try { got = await PV.repo.project(at, ac.signal); } catch (e) { throw e && e.name === 'AbortError' ? fail('GitHub does not answer. Check your connection and try again.', 'net') : e; } finally { clearTimeout(slow); }
      if (my !== asked) return;
      let o = null; try { o = JSON.parse(got); } catch (e) { throw fail(BAD, 'bad'); }
      if (o && o.image && o.image.kind === 'file') o.image.github = at.id;      // where it was found, also in a copy of the repository
      await check(o); const c = await code(o); if (my !== asked) return;
      if (history.state && history.state.pv === 'start' && location.hash) { try { history.replaceState(history.state, '', location.href.split('#')[0]); } catch (e) { /* some file:// setups refuse */ } }      // Back from the project leads to a plain start page
      begin({ from: 'github', gh: at.id, code: c, project: o.project, pts: o.points, image: o.image || {}, look: fromRepo(o) });
    } catch (e) { if (my !== asked) return; if (PEND) { if (e && (e.code === 'net' || e.code === 'none')) PEND.again = true; else PEND = null; } refuse(e); }
  }
  /* a saved project that came as a link or a file, continued from the start page: its points are kept with it, the image is
     read again, or opened from its remembered file. handles: a promise of the remembered files */
  function again(e, handles) {
    if (!e.share) return false;
    (async () => {
      const o = await check(await read(e.share)), hs = o.image && o.image.kind === 'file' ? await handles : null, h = hs && hs.raster;
      begin({ from: 'again', code: e.share, id: e.interp, project: o.project, pts: o.points, image: o.image || {},
        look: h ? async (how) => { const r = await PV.session.openHandle(h), g = r.file ? null : fromRepo(o); return r.file ? { file: r.file, handle: r.handle } : g ? g(how) : null; } : fromRepo(o) });
    })().catch(refuse);
    return true;
  }

  /* a shared folder: a handle (Edge, Chrome) or the list of files of a folder input (Firefox, Safari), read the same way */
  const NOPROJECT = 'This folder holds no shared project. Choose the folder the coordinator sent: the folders images and project are in it.';
  async function scan(d) {
    const out = { name: d.name, dir: d, project: await listOf(await dirAt(d, 'project')), images: await listOf(await dirAt(d, 'images')), root: await listOf(d), subs: [] };
    for await (const [n, h] of d.entries()) if (h.kind === 'directory' && out.subs.length < 50) out.subs.push([n, h]);
    out.get = (x) => x[1].getFile(); out.handle = (x) => x[1];
    return out;
  }
  function scanFiles(l) {
    const at = (re) => Array.from(l).filter((f) => re.test(f.webkitRelativePath || f.name)).map((f) => [f.name, f]);
    return { name: (l[0].webkitRelativePath || '').split('/')[0], dir: null, project: at(/^([^/]+\/){1,2}project\/[^/]+$/), images: at(/^([^/]+\/){1,2}images\/[^/]+$/), root: at(/^[^/]+\/[^/]+$/),
      subs: Array.from(new Set(Array.from(l).map((f) => (f.webkitRelativePath || '').split('/')).filter((p) => p.length > 2).map((p) => p[1]))).map((n) => [n, null]), get: async (x) => x[1], handle: () => null };
  }
  const isPack = (s) => s.project.concat(s.root).some(([n]) => /(project|share)(_\d+)?\.json$/i.test(n));
  async function openFolder() {
    if (!(PV.workfolder && PV.workfolder.can())) { $('shareDirIn').click(); return; }
    let d;
    try { d = await PV.workfolder.asking('folder', () => window.showDirectoryPicker({ id: 'pv-share-in', mode: 'readwrite', startIn: 'downloads' })); }
    catch (e) { if (!(e && e.name === 'AbortError')) refuse(fail('The browser could not open the window that asks for a folder.')); return; }
    try {
      let s = await scan(d);
      if (!isPack(s)) { const l = []; for (const [, h] of s.subs) { const q = await scan(h); if (isPack(q)) l.push(q); } if (l.length === 1) s = l[0]; }      // a zip often unpacks into a folder of the same name
      await fromFolder(s);
    } catch (e) { refuse(e && e.userMsg ? e : fail('The folder could not be read. Choose it again.')); }
  }
  async function fromFolder(s) {
    if (['map', 'sample', 'report'].some((n) => s.subs.some((x) => x[0] === n))) throw fail(s.name + ' is the folder of the whole assessment: its files name the map class of the points. Ask the coordinator for the folder ' + PACK + ', which Share makes.', 'notblind');
    if (!isPack(s)) throw fail(s.root.some(([n]) => n === UNDONE) ? HALF : NOPROJECT, 'none');
    const jsons = [];
    for (const x of s.project.concat(s.root)) if (/\.json$/i.test(x[0])) { const f = await s.get(x); if (f.size < 2e7) jsons.push({ t: f.lastModified, f }); }
    jsons.sort((a, b) => b.t - a.t);
    let pr = null, sh = null;
    for (const x of jsons) { const o = readJson(new Uint8Array(await x.f.arrayBuffer())); if (o && o.kind === PROJECT) { pr = o; break; } if (o && o.kind === KIND) { sh = o; break; } }
    const look = async () => {                                // the image: the file with its name first, then any that has its grid
      const at = s.dir ? await scan(s.dir) : s, r = (pr || sh.project).raster, want = r.composite ? r.composite.base : r;
      const l = at.images.concat(at.root).filter(([n]) => /\.tiff?$/i.test(n)).sort((a, b) => (b[0] === want.name) - (a[0] === want.name)).slice(0, 12);
      for (const x of l) { try { const f = await at.get(x), R = await PV.raster.open(f); if (R.fingerprint === want.fingerprint) return { file: f, handle: at.handle(x) }; } catch (e) { /* not a GeoTIFF the page can read */ } }
      return null;
    };
    if (sh) { const c = await code(sh); await check(sh); begin({ from: 'folder', code: c, dir: s.dir, project: sh.project, pts: sh.points, image: sh.image || {}, look }); return; }
    if (!pr) throw fail(NOPROJECT, 'none');
    typed(pr);
    let pts = null;
    for (const x of s.project.concat(s.root)) { const f = await s.get(x); if (f.size < 5e7 && (await PV.sha256(await f.arrayBuffer())) === pr.points.sha256) { pts = { name: x[0], file: f, handle: s.handle(x) }; break; } }
    if (!pts) throw fail('The points file of this project (' + pr.points.name + ') is not in the folder. Ask the coordinator to send the folder again.', 'points');
    const P = await PV.points.parse(pts.file), bad = P.format === 'CSV' ? extraOf(await pts.file.text(), pr.points) : P.fields.filter((f) => f !== pr.points.idField && !/^crs$/i.test(f.trim()));
    if (bad.length) throw fail(NOTBLIND(bad), 'notblind');
    if (P.format === 'CSV') pts.n = count(await pts.file.text(), pr);
    begin({ from: 'folder', dir: s.dir, project: pr, pts, image: { kind: pr.raster.source ? 'catalogue' : 'file', name: nameOfImage({ project: pr }) }, look });
  }

  /* ---------------- start ---------------- */
  function boot(h) {
    H = h; S = h.S;
    const m = document.querySelector('main');
    m.insertAdjacentHTML('beforeend', '<section class="screen" id="s-join"><div class="join" id="joinBody"></div></section>');
    const b = $('shareFolder');
    if (b) {
      b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); openFolder(); };      // it stands on the card of "Open project file", which is a file button itself
      const i = document.createElement('input'); i.type = 'file'; i.id = 'shareDirIn'; i.hidden = true; i.webkitdirectory = true; document.body.appendChild(i);
      i.onchange = () => { const l = Array.from(i.files); i.value = ''; if (l.length) fromFolder(scanFiles(l)).catch(refuse); };
    }
    const go = () => { if (/^#share=/.test(location.hash)) openCode(location.hash.slice(1)); else if (/^#github=/.test(location.hash)) {
        /* Back and Forward come here too: the project of this link is open already, and js/guide.js has shown its screen */
        if (J && J.from === 'github' && location.hash === '#' + hash()) { if (!$('s-join').classList.contains('on')) H.go('join'); } else openRepo(location.hash.slice(8)); } };
    window.addEventListener('hashchange', go);                // a link pasted in the address bar of this tab
    document.addEventListener('pv-workfolder', () => { if (!U.open || U.busy) return; U.msg = ''; paint(); });      // the panel names the work folder
    /* the interpreter put the image in the folder and came back to the page */
    window.addEventListener('focus', () => { const j = J; if (j && j.need && !j.busy && !j.away && j.dir && $('s-join').classList.contains('on')) image(j).catch((e) => stopped(j, e)); });
    go();
  }
  /* js/app.js go('join'): this screen is shown, also by Back. When another project was opened meanwhile, the shared one is taken again */
  function show() {
    if (!J) return;
    if (!J.taking && !J.ask && S.project !== J.project) { adopt(J); return; }
    J.away = false; J.prev = before(J.project); paintJoin();
  }
  /* the page starts clean with another work folder (js/app.js): the panel forgets the project it was open for */
  const clean = () => Object.assign(U, { open: false, state: null, sig: '', copy: false, made: null, msg: '', token: U.token + 1, git: { open: false, text: '', made: null, msg: '', seen: '', busy: false } });
  PV.share = { clean, KIND, V, formatOf, PIECE, UNDONE, LINK_MAX, LINK_CHAT, SITE, PACK, code, read, check, typed, told, toldHtml, wireTold, extraOf, pointsFor, stamp, pixels, forAll, open, again, openFolder, button, html, wire, boot, show, startCard, waiting, hash, pending, can: () => !!J, site, _U: U, _J: () => J };
})();
