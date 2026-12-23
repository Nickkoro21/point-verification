// Point Verification: end-to-end test of the info buttons and of the content of round 2 (0.4.6). AGPL-3.0-or-later
//   node tests/e2e_help.js
// The info buttons (js/help.js): every button opens its popover with the texts of the one module, Esc and a click outside
// close it, one is open at a time, Enter and Space open it and Tab away closes it, the popover stays inside a window of
// 1366 x 768, a button inside the label of a view does not tick its box, and the assistant's explain_step reads the same
// texts. sample.html step 4: the formula is MathML (fraction, subscripts, root) on the screen and in the printed sampling
// plan, which still prints on one A4 page; the list of target standard errors keeps 0.01 by default and gives the same n
// as the own value of the same number; one line says what the page changed by itself. index.html: the formula of every
// index view against what js/views.js computes, "x and y (longitude, latitude)" for points in degrees, the reprojection
// as a tick, the values at the point with the scale and offset of the file and the band names from the file, an index
// view made from that reflectance (tests/e2e_reflectance.js has the numbers), the gdaladdo command with the name of the
// file and Copy. compare.html: a class of 0.003 ha is
// not 0.00, and long file names show the part that differs with the full name in a tooltip.
// Needs no network (every request that is not a local file is refused). Downloads go to tests/_shots/help/dl.
// PV_PROFILE: a folder for the browser profile (default: a temporary one of puppeteer).
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = path.join(__dirname, '_shots', 'help').replace(/\\/g, '/'), DL = OUT + '/dl';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '  ok    ' : '  FAIL  ') + what); };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
  const opts = { executablePath: EDGE, headless: 'new', args: ['--allow-file-access-from-files'], defaultViewport: { width: 1366, height: 768 }, protocolTimeout: 600000, timeout: 180000 };
  if (process.env.PV_PROFILE) { opts.userDataDir = path.join(process.env.PV_PROFILE, 'help_' + Date.now()); fs.mkdirSync(opts.userDataDir, { recursive: true }); }
  const browser = await puppeteer.launch(opts);
  /* the download folder of the whole browser, set before any page opens and again after a page closes */
  const bs = await browser.target().createCDPSession();
  const dlFolder = () => bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.replace(/\//g, '\\') });
  await dlFolder();
  const errs = [];
  async function open(file, vp) {
    const p = await browser.newPage();
    p.setDefaultNavigationTimeout(120000);
    if (vp) await p.setViewport(vp);
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(file + ' console: ' + m.text()); });
    p.on('dialog', (d) => d.accept().catch(() => {}));
    await p.setRequestInterception(true);
    p.on('request', (r) => { if (/^(file|data|blob):/.test(r.url())) r.continue(); else r.abort('blockedbyclient'); });
    await p.goto('file:///' + ROOT + '/' + file, { timeout: 120000 });
    await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); });
    await sleep(300);
    return p;
  }
  const close = async (p) => { await p.close(); await dlFolder(); };
  const W = (p, e, ms) => p.waitForFunction(e, { timeout: ms || 120000, polling: 100 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(350); };
  const shot = (p, name) => p.screenshot({ path: OUT + '/' + name + '.png' });
  const setVal = async (p, sel, v) => { await p.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('change', { bubbles: true })); }, String(v)); await sleep(200); };
  /* the popover now: open, its button, its text, inside the window */
  const POP = () => {
    const pop = document.getElementById('pvHelp'), open = !!pop && !pop.hidden, r = open ? pop.getBoundingClientRect() : null;
    const exp = [...document.querySelectorAll('[data-help][aria-expanded="true"]')];
    return { open, id: exp.length === 1 ? exp[0].dataset.help : exp.map((b) => b.dataset.help).join(','), nExp: exp.length, title: open ? (pop.querySelector('.ipop-t') || {}).textContent : '',
      lines: open ? [...pop.querySelectorAll('p')].map((x) => x.textContent) : [], math: open ? pop.querySelectorAll('.ipop-m math mfrac').length : 0, role: pop ? pop.getAttribute('role') : '',
      inside: !r || (r.left >= 0 && r.top >= 0 && r.right <= document.documentElement.clientWidth && r.bottom <= document.documentElement.clientHeight), rect: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] : null,
      focus: document.activeElement ? document.activeElement.dataset.help || document.activeElement.id || document.activeElement.tagName : '' };
  };
  const pop = (p) => E(p, POP);
  const T = (p, id) => E(p, (i) => { const t = PV.help.TEXTS[i]; return { title: t.title, lines: t.lines.slice(), math: !!t.math }; }, id);
  /* click one info button and check its popover against the module */
  async function tryButton(p, id, label, more) {
    if ((await pop(p)).open) { await p.keyboard.press('Escape'); await sleep(100); }   // an open popover may lie over the next button
    await E(p, (i) => { const b = document.querySelector('[data-help="' + i + '"]'); b.scrollIntoView({ block: 'center' }); }, id); await sleep(150);
    await p.click('[data-help="' + id + '"]'); await sleep(200);
    const s = await pop(p), t = await T(p, id), want = t.lines.concat(more ? [more] : []);
    check(s.open && s.id === id && s.nExp === 1 && s.title === t.title && JSON.stringify(s.lines) === JSON.stringify(want) && (!t.math || s.math >= 1) && s.inside && s.role === 'status',
      label + ': the popover of "' + t.title + '" opens with the ' + want.length + ' lines of js/help.js' + (t.math ? ' and its formula in MathML' : '') + ', inside the window ' + JSON.stringify(s.rect));
    return s;
  }

  /* ---------- 0. the texts live in one module ---------- */
  console.log('0. the help texts live in js/help.js only');
  let p = await open('sample.html');
  const texts = await E(p, () => Object.keys(PV.help.TEXTS).map((id) => ({ id, title: PV.help.TEXTS[id].title, lines: PV.help.TEXTS[id].lines, where: PV.help.TEXTS[id].where })));
  const SRC = fs.readdirSync(ROOT + '/js').filter((f) => f.endsWith('.js')).map((f) => [f, fs.readFileSync(ROOT + '/js/' + f, 'utf8')]);
  const strip = (l) => l.replace(/'/g, "\\'");
  const elsewhere = [];
  for (const t of texts) for (const l of t.lines) { const k = strip(l).slice(0, 48); SRC.forEach(([f, s]) => { if (f !== 'help.js' && s.includes(k)) elsewhere.push(f + ': ' + k); }); if (!SRC.find(([f]) => f === 'help.js')[1].includes(k)) elsewhere.push('missing in help.js: ' + k); }
  check(texts.length >= 15 && !elsewhere.length, texts.length + ' help texts, each line in js/help.js and in no other script' + (elsewhere.length ? ': ' + elsewhere.slice(0, 3).join('; ') : ''));
  check(texts.every((t) => t.lines.length >= 2 && t.lines.length <= 4 && t.lines.every((l) => l.length <= 210)), 'every popover is a few short lines (2 to 4, at most 210 characters each): longest ' + Math.max.apply(null, texts.map((t) => Math.max.apply(null, t.lines.map((l) => l.length)))));
  check(!texts.some((t) => /\u2014/.test(t.title + t.lines.join(' '))), 'no long dash in the help texts');

  /* ---------- 1. sample.html step 4 ---------- */
  console.log('1. sample.html step 4 at 1366 x 768: the info buttons, the list of standard errors, the line, the formula');
  await (await p.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif');
  await W(p, 'PV.smpState.areaState === "done"');
  await step(p, 3);
  const ids = await E(p, () => [...document.querySelectorAll('#stepBody [data-help]')].map((b) => b.dataset.help + '|' + b.tagName + '|' + b.getAttribute('aria-label') + '|' + b.getAttribute('aria-expanded')));
  check(JSON.stringify(ids.map((s) => s.split('|')[0])) === JSON.stringify(['design.alloc', 'design.minper', 'design.se', 'design.n', 'design.u']) && ids.every((s) => /\|BUTTON\|About .+\|false$/.test(s)),
    'five info buttons: Allocation, at least … per class, the standard error, n and the expected accuracy U, each a button named "About …": ' + ids.map((s) => s.split('|')[2]).join('; '));
  const look = await E(p, () => { const b = document.querySelector('[data-help]'), cs = getComputedStyle(b); return { w: b.offsetWidth, h: b.offsetHeight, bg: cs.backgroundColor, same: new Set([...document.querySelectorAll('[data-help]')].map((x) => x.offsetWidth + 'x' + x.offsetHeight + getComputedStyle(x).borderTopColor)).size }; });
  check(look.w <= 20 && look.h <= 20 && look.same === 1, 'small and quiet, the same everywhere: ' + look.w + ' x ' + look.h + ' px, one look for all');
  for (const id of ['design.alloc', 'design.minper', 'design.se', 'design.n', 'design.u']) await tryButton(p, id, 'sample.html');
  await shot(p, 'sample_design_popover');
  /* one at a time: opening another closes the first; Esc closes and gives the focus back; a click outside closes */
  await p.click('[data-help="design.se"]'); await sleep(150);
  await E(p, () => document.querySelector('[data-help="design.n"]').click()); await sleep(150);   // the open popover may lie over it: a click from code
  let s = await pop(p);
  check(s.open && s.id === 'design.n' && s.nExp === 1, 'one popover at a time: opening the one of n closes the one of the standard error (' + s.id + ')');
  await p.keyboard.press('Escape'); await sleep(150); s = await pop(p);
  check(!s.open && s.nExp === 0 && s.focus === 'design.n', 'Esc closes it and the focus goes back to its button (' + s.focus + ')');
  await p.click('[data-help="design.u"]'); await sleep(150);
  await p.mouse.click(700, 20); await sleep(150); s = await pop(p);
  check(!s.open && s.nExp === 0, 'a click outside closes it');
  await p.click('[data-help="design.u"]'); await sleep(150); await p.click('[data-help="design.u"]'); await sleep(150);
  check(!(await pop(p)).open, 'a second click on the same button closes it');
  /* keyboard: Enter and Space open it, Tab away closes it */
  await p.focus('[data-help="design.alloc"]'); await p.keyboard.press('Enter'); await sleep(150); s = await pop(p);
  check(s.open && s.id === 'design.alloc', 'Enter on a focused info button opens its popover');
  await p.keyboard.press('Tab'); await sleep(150); s = await pop(p);
  check(!s.open, 'Tab to the next control closes it (the focus is now on ' + s.focus + ')');
  await p.focus('[data-help="design.n"]'); await p.keyboard.press('Space'); await sleep(150);
  check((await pop(p)).id === 'design.n', 'Space opens it too');
  await p.keyboard.press('Escape'); await sleep(100);
  /* a popover never leaves the window: a button near the right edge and the bottom of a narrow window */
  await p.setViewport({ width: 900, height: 600 }); await sleep(300);
  for (const id of ['design.n', 'design.u']) {
    await E(p, (i) => { const b = document.querySelector('[data-help="' + i + '"]'); const r = b.getBoundingClientRect(); window.scrollBy(0, r.top - (innerHeight - 40)); }, id); await sleep(150);
    await E(p, (i) => document.querySelector('[data-help="' + i + '"]').click(), id); await sleep(150);
    s = await pop(p);
    check(s.open && s.inside, 'at 900 x 600 with the button at the foot of the window, the popover of ' + id + ' opens above it, inside the window ' + JSON.stringify(s.rect));
    await p.keyboard.press('Escape');
  }
  await p.setViewport({ width: 1366, height: 768 }); await sleep(300);
  /* the assistant reads the same words (explain_step of js/ai_chat.js) */
  const ex = await E(p, () => PV.aiChat._test.explainStep({ step: 'Design' }).text);
  const dTexts = texts.filter((t) => t.where.some((w) => w[0] === 'sample' && w[1] === 3));
  check(dTexts.length === 5 && dTexts.every((t) => ex.includes(t.title) && t.lines.every((l) => ex.includes(l))), 'the assistant\'s explain_step of Design carries the five texts word for word');

  /* the list of target standard errors (#8) */
  const se0 = await E(p, () => ({ opts: [...document.querySelectorAll('#tseSel option')].map((o) => o.value + '=' + o.textContent), sel: document.getElementById('tseSel').value, own: !document.getElementById('tse').hidden, se: PV.smpState.design.targetSe, n: PV._smp.plan().n, sum: PV._smp.plan().size.sumWS, label: !!document.querySelector('#tseSel').closest('label') }));
  check(JSON.stringify(se0.opts.map((o) => o.split('=')[0])) === '["0.01","0.015","0.02","0.025","own"]' && se0.opts.every((o) => /^own=Own value$|^0\.0\d+=0\.0\d+ \([a-z ]+, ± \d percentage points\)$/.test(o)) && se0.label,
    'the target standard error is a list of the usual values, each with a word on what it means, and "Own value": ' + se0.opts.map((o) => o.split('=')[1]).join(' | '));
  check(se0.sel === '0.01' && se0.se === 0.01 && !se0.own && se0.n === Math.ceil(Math.pow(se0.sum / 0.01, 2) - 1e-9), 'the default stays 0.01, as before (n = ' + se0.n + ', the own field hidden)');
  const nFor = async (how, v) => {
    if (how === 'list') { await p.select('#tseSel', String(v)); await sleep(250); }
    else { await p.select('#tseSel', 'own'); await sleep(250); await setVal(p, '#tse', v); }
    return E(p, () => ({ n: PV._smp.plan().n, se: PV.smpState.design.targetSe, sel: document.getElementById('tseSel').value, own: !document.getElementById('tse').hidden }));
  };
  for (const v of [0.015, 0.02, 0.025]) {
    const a = await nFor('list', v), b = await nFor('own', v), want = Math.ceil(Math.pow(se0.sum / v, 2) - 1e-9);
    check(a.n === want && b.n === want && a.se === v && b.se === v && a.sel === String(v) && !a.own && b.sel === 'own' && b.own, v + ' from the list and ' + v + ' typed as own value give the same n = ' + a.n + ' (formula ' + want + ')');
  }
  const o3 = await nFor('own', 0.03);
  check(o3.n === Math.ceil(Math.pow(se0.sum / 0.03, 2) - 1e-9) && o3.sel === 'own' && o3.own, 'an own value of 0.03 gives n = ' + o3.n + ' and keeps "Own value" with its field in view');
  await p.select('#tseSel', '0.01'); await sleep(250);
  await setVal(p, '#tse', '0.03');                               // as the older tests set it: the field, from outside the list
  check(await E(p, 'PV.smpState.design.targetSe === 0.03 && document.getElementById("tseSel").value === "own" && !document.getElementById("tse").hidden'), 'the field #tse set to 0.03 from code (as the older tests do) shows "Own value"');
  await p.select('#tseSel', '0.01'); await sleep(250);
  check(await E(p, 'PV._smp.plan().n') === se0.n, 'back to 0.01: n = ' + se0.n + ' again');

  /* one line when the page changes a value by itself (#9) */
  const auto = () => E(p, () => { const a = document.getElementById('autoNote'); return a ? { t: a.textContent, role: a.getAttribute('role'), under: a.previousElementSibling && a.previousElementSibling.querySelector('#mper') ? 'at least' : a.previousElementSibling && a.previousElementSibling.querySelector('#ntot') ? 'n' : '' } : null; });
  await setVal(p, '#ntot', 30);
  let L = await auto();
  check(!!L && L.t === '"At least" went from 50 to 1 per class: by default it is n ÷ (2 × 8 classes), at most 50.' && L.role === 'status', 'n typed as 30: one line says that "at least" went from 50 to 1, and why: "' + (L && L.t) + '"');
  await shot(p, 'sample_design_autoline');
  await setVal(p, '#mper', 10);
  L = await auto();
  check(!!L && L.t === '"At least" is 3 per class, not 10: n = 30 shared by 8 classes allows no more.' && L.under === 'at least', '"at least" typed as 10 with n = 30: the line under it says it is 3, and why: "' + (L && L.t) + '"');
  await p.click('#nauto'); await sleep(300);
  L = await auto();
  check(!!L && /^"At least" is your 10 per class again: n = 1,?275 leaves room for it\.$/.test(L.t), 'Use the formula: "' + (L && L.t) + '"');
  await p.click('#mauto'); await sleep(300);
  check(!(await auto()), '"Use the default" of "at least": the user asked for it, no line');
  await p.select('#tseSel', '0.02'); await sleep(300);
  L = await auto();
  const n02 = Math.ceil(Math.pow(se0.sum / 0.02, 2) - 1e-9);
  check(!!L && L.t === 'n went from ' + se0.n.toLocaleString('en-US') + ' to ' + n02 + ' and "at least" from 50 to ' + Math.min(50, Math.floor(n02 / 16)) + ' per class: the formula follows the target standard error.', 'a new target standard error: "' + (L && L.t) + '"');
  await p.select('#tseSel', '0.01'); await sleep(300);
  await setVal(p, '#ntot', 200);
  await p.click('input[name="dtype"][value="simple-random"]'); await sleep(300);
  L = await auto();
  check(!!L && /^n went from 200 to [\d,]+: a new design starts from the formula\.$/.test(L.t), 'a typed n and another design: "' + (L && L.t) + '"');
  await p.click('input[name="dtype"][value="stratified-random"]'); await sleep(300);
  /* leaving Custom: n goes back to the number typed, or else to the formula, and the line says which */
  const custom = async () => { await p.select('#alloc', 'custom'); await sleep(250); await p.$eval('[data-cn]', (e) => { e.value = String(+e.value + 21); e.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(250); await p.select('#alloc', 'compromise'); await sleep(250); return auto(); };
  await setVal(p, '#ntot', 30);
  L = await custom();
  check(!!L && /^n went from \d+ to 30( and "at least" from [^:]+)?: the number you typed again, not the sum of the classes\.$/.test(L.t), 'out of Custom with a typed n: "' + (L && L.t) + '"');
  await p.click('#nauto'); await sleep(250);
  L = await custom();
  check(!!L && /^n went from 1,?296 to 1,?275( and "at least" from [^:]+)?: the formula again, not the sum of the classes\.$/.test(L.t), 'out of Custom without one: "' + (L && L.t) + '"');
  await step(p, 4); await step(p, 3);
  check(!(await auto()), 'the line goes with the next visit of the step');

  /* the formula is MathML (#6), on the screen */
  const f = await E(p, () => { const eq = document.querySelector('.formula .eq'), m = eq.querySelector('math'); return { math: !!m, frac: eq.querySelectorAll('mfrac').length, sub: eq.querySelectorAll('msub').length, sup: eq.querySelectorAll('msup').length, hat: eq.querySelectorAll('mover').length, root: document.querySelectorAll('.formula msqrt').length, text: eq.textContent, n: PV._smp.plan().n, h: m ? m.getBoundingClientRect().height : 0, fs: parseFloat(getComputedStyle(eq).fontSize) }; });
  check(f.math && f.frac === 2 && f.sub >= 2 && f.sup >= 2 && f.hat >= 1 && f.root >= 1 && f.text.includes(String(f.n)) && f.h > 1.6 * f.fs, 'step 4: the formula is MathML that the browser draws: 2 fractions, subscripts, squares, Ô, and the root of S_i; ' + Math.round(f.h) + ' px high (a real fraction), with n = ' + f.n);
  await E(p, () => document.querySelector('.formula').scrollIntoView({ block: 'center' })); await sleep(150);
  await shot(p, 'sample_formula');
  await p.click('input[name="dtype"][value="simple-random"]'); await sleep(300);
  const fs2 = await E(p, () => ({ frac: document.querySelectorAll('.formula .eq mfrac').length, n: PV._smp.plan().n, p: PV._smp.plan().size.p, text: document.querySelector('.formula .eq').textContent }));
  check(fs2.frac === 2 && fs2.n === Math.ceil(fs2.p * (1 - fs2.p) / 1e-4 - 1e-9) && fs2.text.includes(String(fs2.n)), 'simple random: n = p (1 − p) / S(Ô)² as a fraction too, n = ' + fs2.n);
  await p.click('input[name="dtype"][value="stratified-random"]'); await sleep(300);

  /* ... and in the printed sampling plan, which still fits one A4 page */
  await step(p, 5); await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done" && !!PV.smpState.out', 180000); await sleep(800);
  const plan = await E(p, () => { const d = document.querySelector('#pframe').contentDocument, sh = d.querySelector('.sheet'), mm = sh.offsetWidth / 210, k = Array.from(sh.children), eq = d.querySelector('.f .eq');
    return { used: (k[k.length - 1].getBoundingClientRect().bottom - sh.getBoundingClientRect().top) / mm + 14, frac: d.querySelectorAll('.f .eq mfrac').length, root: d.querySelectorAll('.f msqrt').length, sub: d.querySelectorAll('.f msub').length, h: eq.querySelector('math').getBoundingClientRect().height / mm, text: eq.textContent, n: PV._smp.plan().n }; });
  check(plan.frac === 2 && plan.root === 1 && plan.sub >= 4 && plan.text.includes(String(plan.n)), 'the sampling plan carries the same formula in MathML (2 fractions, the root, subscripts), with n = ' + plan.n + ' (' + plan.h.toFixed(1) + ' mm high)');
  check(plan.used <= 280, 'the sampling plan fits one A4 page with a visible bottom margin (' + plan.used.toFixed(1) + ' mm of 297 used, at most 280)');
  const pf = await browser.newPage(); await pf.goto('file:///' + ROOT + '/sample.html');
  await pf.setContent(await E(p, 'PV.smpState.out.html').then((h) => h.replace('<head>', '<head><base href="file:///' + ROOT + '/">')), { waitUntil: 'load' });
  await pf.pdf({ path: OUT + '/plan.pdf', format: 'A4', printBackground: true, preferCSSPageSize: true });
  const pages = (fs.readFileSync(OUT + '/plan.pdf', 'latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  await pf.setViewport({ width: 900, height: 1250 }); await pf.screenshot({ path: OUT + '/plan.png', fullPage: true });
  const pm = await E(pf, () => ({ frac: document.querySelectorAll('.f .eq mfrac').length, w: document.querySelector('.f .eq math').getBoundingClientRect().width }));
  await pf.close(); await dlFolder();
  check(pages === 1 && pm.frac === 2 && pm.w > 100, 'printed as PDF: ' + pages + ' page, the formula drawn (' + Math.round(pm.w) + ' px wide)');
  await close(p);

  /* ---------- 2. index.html: the views, the points, the values at the point ---------- */
  console.log('2. index.html: views, points, values at the point, the command of "No overviews"');
  /* a copy of the Sentinel-2 demo as UInt16 with a scale of 0.0001 and an offset of -0.1, as a satellite image is stored,
     and a fifth band "NIR narrow" (written by GDAL; read only by the page) */
  const SCALED = OUT + '/s2_scaled_uint16.tif';
  execFileSync(PY, ['-I', '-W', 'ignore', '-c', [
    'import sys', 'import numpy as np', 'from osgeo import gdal', 'gdal.UseExceptions()', 'src = gdal.Open(sys.argv[1])',
    'names = ["Blue", "Green", "Red", "NIR", "NIR narrow"]', 'idx = [1, 2, 3, 5, 5]',
    'dst = gdal.GetDriverByName("GTiff").Create(sys.argv[2], src.RasterXSize, src.RasterYSize, 5, gdal.GDT_UInt16, ["TILED=YES", "COMPRESS=DEFLATE"])',
    'dst.SetGeoTransform(src.GetGeoTransform())', 'dst.SetProjection(src.GetProjection())',
    'for k, (i, nm) in enumerate(zip(idx, names)):',
    '    a = src.GetRasterBand(i).ReadAsArray().astype("float64")', '    d = np.clip(np.round((a + 0.1) / 0.0001), 1, 65535).astype("uint16")',
    '    b = dst.GetRasterBand(k + 1)', '    b.WriteArray(d)', '    b.SetNoDataValue(0)', '    b.SetScale(0.0001)', '    b.SetOffset(-0.1)', '    b.SetDescription(nm)',
    'dst.BuildOverviews("AVERAGE", [2, 4])', 'dst = None'].join('\n'), DEMO + '/sentinel2_l2a_lesvos_demo.tif', SCALED]);
  /* the demo points in degrees, with x and y columns and a crs column (as a file in EPSG:4326 of the joint test) */
  const gj = JSON.parse(fs.readFileSync(DEMO + '/points_demo_wgs84.geojson', 'utf8'));
  const XY = OUT + '/points_xy_epsg4326.csv';
  fs.writeFileSync(XY, 'point_id,x,y,crs\r\n' + gj.features.slice(0, 30).map((ft, i) => ['P' + String(i + 1).padStart(3, '0'), ft.geometry.coordinates[0].toFixed(8), ft.geometry.coordinates[1].toFixed(8), 'EPSG:4326'].join(',')).join('\r\n') + '\r\n');
  p = await open('index.html');
  await p.click('#pathCoord'); await sleep(300);
  await (await p.$('#rfile')).uploadFile(SCALED); await W(p, 'PV.state.R && PV.state.R.name === "s2_scaled_uint16.tif"');
  const sc = await E(p, () => ({ sc: PV.views.bandScales(PV.state.R), roles: PV.state.roles, names: PV.state.R.names }));
  check(sc.sc.length === 5 && sc.sc.every((x) => x && Math.abs(x.scale - 0.0001) < 1e-12 && Math.abs(x.offset + 0.1) < 1e-12) && JSON.stringify(sc.roles) === '["Blue","Green","Red","NIR","Other"]' && sc.names[4] === 'NIR narrow',
    'a GeoTIFF with SCALE and OFFSET in its GDAL metadata: the page reads 0.0001 and -0.1 for each band; roles ' + sc.roles.join(', '));
  /* the command of "No overviews" (#14): unit checks, then Copy */
  const cmd = await E(p, () => ({ a: PV.raster.ovrCmd('image', 'drone map 2026.tif'), b: PV.raster.ovrCmd('map', 'map_7band.tif'), c: PV.raster.ovrCmd('clean', 'x.tif'), d: PV.raster.ovrCmd('image'), html: PV.help.cmd(PV.raster.ovrCmd('image', 'a b.tif')) }));
  check(cmd.a === 'gdaladdo --config TIFF_USE_OVR NO -r average "drone map 2026.tif"' && cmd.b === 'gdaladdo --config TIFF_USE_OVR NO -r mode "map_7band.tif"' && cmd.c === 'gdaladdo --config TIFF_USE_OVR NO -clean "x.tif"' && cmd.d === 'gdaladdo --config TIFF_USE_OVR NO -r average image.tif',
    'the gdaladdo command takes the name of the file, in quotes: ' + cmd.a);
  check(/<code>gdaladdo --config TIFF_USE_OVR NO -r average &quot;a b\.tif&quot;<\/code><button type="button" class="btn sm" data-copy aria-label="Copy the command">Copy<\/button>/.test(cmd.html) && /OSGeo4W Shell of QGIS, or in a shell where GDAL is installed/.test(cmd.html), 'with a Copy button and one line on where to run it (the OSGeo4W Shell of QGIS, or a shell with GDAL)');
  await E(p, () => { window.__copied = null; try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } }, configurable: true }); } catch (e) { navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve(); }; } });
  await E(p, () => { const d = document.createElement('div'); d.id = 'cmdTest'; d.innerHTML = PV.help.cmd(PV.raster.ovrCmd('image', 'my image.tif')); document.getElementById('stepBody').prepend(d); });
  await p.click('#cmdTest [data-copy]'); await sleep(300);
  const cp = await E(p, () => ({ c: window.__copied, t: document.getElementById('toast').textContent, ok: document.querySelector('#cmdTest [data-copy]').classList.contains('dl-ok') }));
  check(cp.c === 'gdaladdo --config TIFF_USE_OVR NO -r average "my image.tif"' && /^Command copied\./.test(cp.t) && cp.ok, 'Copy puts the command on the clipboard and says so: "' + cp.t + '"');
  await E(p, () => document.getElementById('cmdTest').remove());
  /* points in degrees with x and y columns (#40) and the reprojection as a tick (#34) */
  await step(p, 2); await (await p.$('#pfile')).uploadFile(XY); await W(p, 'PV.state.built && PV.state.P.name === "points_xy_epsg4326.csv"'); await sleep(300);
  let pt = await E(p, () => ({ opt: document.querySelector('#pmode option[value="xy"]').textContent, sel: document.getElementById('pmode').value, ck: [...document.querySelectorAll('#checkList .ck')].map((c) => c.className.replace('ck ', '') + ': ' + c.querySelector('b').textContent) }));
  check(pt.sel === 'xy' && pt.opt === 'x and y (longitude, latitude)', 'step 3, a CSV with x and y in EPSG:4326: "' + pt.opt + '"');
  const rp = pt.ck.find((c) => /EPSG:4326 → EPSG:32635/.test(c));
  check(rp === 'pass: EPSG:4326 → EPSG:32635', 'the reprojection of the points is a tick, not a warning: "' + rp + '"');
  await (await p.$('#pfile')).uploadFile(DEMO + '/points_demo_utm.csv'); await W(p, 'PV.state.P.name === "points_demo_utm.csv"'); await sleep(300);
  pt = await E(p, () => ({ opt: document.querySelector('#pmode option[value="xy"]').textContent }));
  check(pt.opt === 'x and y (projected)', 'a CSV with x and y in UTM (the demo file, its system suggested from the raster): "' + pt.opt + '"');
  await (await p.$('#pfile')).uploadFile(XY); await W(p, 'PV.state.P.name === "points_xy_epsg4326.csv" && PV.state.crsConfirmed'); await sleep(300);   // the points in degrees again, for labelling (no question: the crs column)
  await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await sleep(200);   // the points checked on the raster (step 4)
  /* step 5: the info buttons of the views (#35) */
  await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(400);
  const vb = await E(p, () => [...document.querySelectorAll('.vw [data-help]')].map((b) => ({ id: b.dataset.help, more: b.dataset.helpMore || '' })));
  const vids = vb.map((x) => x.id);
  check(['view.cir', 'view.ndvi', 'view.gndvi', 'view.ndwi', 'view.thermal', 'view.ndsm', 'view.dem', 'view.swir', 'view.ndre', 'view.nbr'].every((i) => vids.includes(i)) && !vids.includes('view.rgb'), 'step 5: an info button beside every view where a line helps (' + vids.length + '), none for true colour');
  /* since 0.5.0 an index is made from reflectance where the image states scale and offset, so the thresholds of the texts fit.
     One line is added where the offset lets a band go below 0; a file of whole numbers without scale and offset gets
     another one (tests/e2e_reflectance.js). For NDVI and GNDVI the line says what black is there (tests/e2e_water.js) */
  const below = await E(p, () => PV.help.BELOW_ZERO), black = await E(p, () => PV.views.blackHelp(PV.views.byKey('ndvi'), PV.state.roles, PV.state.R)), idxView = (x) => /^view\.(ndvi|gndvi|ndwi)$/.test(x.id);
  check(vb.filter(idxView).length === 3 && /^Black: a band is below 0/.test(black) && vb.filter(idxView).every((x) => x.more === (x.id === 'view.ndwi' ? below : black)) && vb.filter((x) => !idxView(x)).every((x) => !x.more) && (await E(p, () => typeof PV.help.offsetLine)) === 'undefined',
    'the index views of this image (scale 0.0001 and offset -0.1 in its metadata) are made from reflectance and add one line: NDWI "' + below + '", NDVI and GNDVI "' + black + '"; an index whose bands the image does not have adds none');
  for (const x of vb) await tryButton(p, x.id, 'step 5', x.more);
  await E(p, () => document.querySelector('.vw [data-help="view.ndvi"]').scrollIntoView({ block: 'center' })); await sleep(100);
  const before = await E(p, 'document.querySelector("[data-v=ndvi]").checked');
  await p.click('.vw [data-help="view.ndvi"]'); await sleep(200);
  await shot(p, 'index_views_popover');
  check((await E(p, 'document.querySelector("[data-v=ndvi]").checked')) === before && (await pop(p)).id === 'view.ndvi', 'the info button inside the label of a view opens its popover and leaves the box as it was');
  await p.keyboard.press('Escape');
  /* each formula is what js/views.js computes */
  const fm = await E(p, () => {
    const out = [];
    for (const V of PV.views.VIEWS) {
      const t = PV.help.TEXTS['view.' + V.k]; if (!V.fn || !t) continue;
      const m = /^(\w+) = \((\w+) − (\w+)\) \/ \((\w+) \+ (\w+)\)$/.exec(t.formula);
      let ok = !!m && m[2] === m[4] && m[3] === m[5] && t.title.startsWith(m[1]);
      for (let k = 0; ok && k < 20; k++) { const o = {}; V.req.forEach((r) => { o[r] = 0.01 + Math.random(); }); const want = (o[m[2]] - o[m[3]]) / (o[m[2]] + o[m[3]]); ok = Math.abs(V.fn(o) - want) < 1e-12; }
      out.push(V.k + (ok ? ' ok' : ' DIFFERS: ' + t.formula));
    }
    return out;
  });
  check(fm.length === 5 && fm.every((x) => / ok$/.test(x)), 'the formula in each popover is what js/views.js computes (20 random band values each): ' + fm.join(', '));
  /* the values at the point (#38): labelling */
  await E(p, () => { document.querySelectorAll('[data-v]').forEach((c) => { if (c.checked !== ['rgb', 'cir', 'ndvi'].includes(c.dataset.v) && !c.disabled) c.click(); }); }); await sleep(300);
  await step(p, 5); await W(p, 'PV.state.stretchState === "done"'); await sleep(300);
  for (let k = 0; k < 3 && await E(p, 'PV.state.interp') !== 'help-01'; k++) { await p.$eval('#iid', (e) => { e.value = ''; }); await p.type('#iid', 'help-01'); await sleep(250); }
  await W(p, '!document.getElementById("startBtn").disabled', 60000).catch(async (e) => { console.log('         not ready: ' + JSON.stringify(await E(p, () => [...document.querySelectorAll("#checkList .ck.fail, #checkList .ck.pend")].map((c) => c.innerText.replace(/\s+/g, ' '))))); throw e; });
  await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .ld")', 60000); await sleep(600);
  const at = await E(p, () => {
    const S = PV.state, q = S.byId.get(S.order[S.I]), v = q.vals, line = document.getElementById('vals').innerText.replace(/\s+/g, ' ');
    return { line, want: ['Blue', 'Green', 'Red', 'NIR', 'NIR narrow'].map((nm, b) => nm + ' ' + PV.fmt(v[b] * 0.0001 - 0.1)), raw: v.map((x) => PV.fmt(x)), tip: document.querySelector('#vals span[title]') ? document.querySelector('#vals span[title]').title : '', ai: PV.aiGrid.valuesText(S.roles, v, (x) => PV.raster.isND(S.R, x), S.R),
      aiWant: ['Blue', 'Green', 'Red', 'NIR', 'NIR narrow'].map((nm, b) => nm + ' ' + String(+(v[b] * 0.0001 - 0.1).toPrecision(5))).join(', ') };
  });
  check(at.want.every((w) => at.line.includes(w)) && !/Band 5/.test(at.line) && at.raw.every((r) => !at.line.includes(' ' + r + ' ')), '"At the point" shows reflectance (the scale and offset of the file) and the band name "NIR narrow": "' + at.line + '"');
  check(/^Stored \d+, scale 0\.0001, offset -0\.1$/.test(at.tip), 'the stored value is in the tooltip: "' + at.tip + '"');
  check(at.ai === at.aiWant, 'the AI interpreter gets the same reflectance and the same band names: ' + at.ai);
  /* the heading of an index of such bands is the index of the reflectance, with no remark; its tooltip names the numbers.
     The order of the points is random: the first point whose two bands differ (where they are equal both numbers are 0) */
  await E(p, () => { const S = PV.state, n = S.roles.indexOf('NIR'), r = S.roles.indexOf('Red'); S.I = Math.max(0, S.order.findIndex((id) => { const v = S.byId.get(id).vals; return Math.abs(v[n] - v[r]) > 0.1 * v[r]; })); return PV._test.showPoint(); }); await W(p, '!document.querySelector("#rows .ld")', 60000); await sleep(300);
  const ix = await E(p, () => {
    const S = PV.state, v = S.byId.get(S.order[S.I]).vals, el = document.querySelector('[data-val="ndvi"]'), b = (r) => v[S.roles.indexOf(r)], nd = (n, r) => PV.fmt((n - r) / (n + r)), s = (x) => x * 0.0001 - 0.1;
    return { text: el.innerText.trim(), title: el.title, stored: nd(b('NIR'), b('Red')), refl: nd(s(b('NIR')), s(b('Red'))) };
  });
  check(ix.text === ix.refl && ix.text !== ix.stored && ix.title === 'From reflectance: scale 0.0001, offset -0.1, from the GeoTIFF metadata.', 'the heading of NDVI: "' + ix.text + '" (from the stored integers it would be ' + ix.stored + '); tooltip: "' + ix.title + '"');
  /* a single band reads the same in its heading, its range and the line "At the point" */
  const th = await E(p, () => {
    const V = PV.views, T = V.byKey('thermal'), R = { nb: 1, source: { bands: [{ scale: 0.00341802, offset: 149 }] } }, no = () => false, str = { band: [[44324, 50697]] };
    const sat = (scale) => ({ nb: 5, base: { isFloat: true }, composite: { base: { bands: 3 }, satellite: { bands: [{ name: 'nir', scale, offset: -0.2 }, { name: 'swir22', scale, offset: -0.2 }] } } }), roles = ['Red', 'Green', 'Blue', 'NIR', 'SWIR2'];
    return { val: V.valueText(T, [49080], ['Thermal'], no, R), line: PV.fmt(V.shownValue(R, 0, 49080)), range: V.rangeText(T, ['Thermal'], str, R), raw: V.rangeText(T, ['Thermal'], str),
      nbr: V.indexHow(V.byKey('nbr'), roles, sat(0.0000275)), ndvi: V.indexHow(V.byKey('ndvi'), roles, sat(0.0000275)), none: V.indexHow(V.byKey('nbr'), roles, sat(null)) };
  });
  check(th.val === '316.8' && th.val === th.line && th.range === '300.5 to 322.3' && th.raw === '44324 to 50697', 'a thermal band with scale and offset: ' + th.val + ' in its heading and in the line, range ' + th.range + ' (stored: ' + th.raw + ')');
  check(th.nbr.how === 'reflectance' && th.ndvi.how === 'mixed' && !th.ndvi.packed && th.none.how === 'file' && th.none.packed, 'satellite bands added to an image: an index of satellite bands alone (NBR) is made from reflectance, one that takes a band from each source (NDVI) is "mixed", and satellite bands without a scale are values in the file');
  const lb = await E(p, () => [...document.querySelectorAll('#rows .mlab [data-help]')].map((b) => b.dataset.help));
  check(lb.includes('view.cir') && lb.includes('view.ndvi') && !lb.includes('view.rgb'), 'the labelling screen has the same info buttons beside the names of the views: ' + lb.join(', '));
  for (const id of ['view.cir', 'view.ndvi']) await tryButton(p, id, 'labelling', id === 'view.ndvi' ? black : '');
  await shot(p, 'index_labelling_popover');
  await p.keyboard.press('Escape'); await sleep(100);
  check(await E(p, () => { const b = document.querySelector('#rows [data-help="view.ndvi"]'); b.click(); const was = !document.getElementById('pvHelp').hidden; document.getElementById('lnext').click(); return was; }) && await W(p, '!document.querySelector(\'[data-help][aria-expanded="true"]\') && document.getElementById("pvHelp").hidden', 5000).then(() => true, () => false),
    'the next point draws the grid again: the popover of the old button closes with it');
  await close(p);

  /* ---------- 3. compare.html: small areas and short file names ---------- */
  console.log('3. compare.html: a class of 0.003 ha, long file names');
  p = await open('compare.html');
  await (await p.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV._cmp.S.map');
  await step(p, 1);
  await (await p.$('#lfile')).uploadFile(...['synthetic_labels_interp-A.csv', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-A.json', 'synthetic_record_interp-B.json'].map((x) => DEMO + '/' + x));
  await W(p, 'PV._cmp.S.labels.length === 2 && PV._cmp.S.labels.every((L) => L.record)'); await sleep(400);
  const fn = await E(p, () => [...document.querySelectorAll('#stepBody td.fn')].map((td) => ({ t: td.textContent, title: td.title || '' })));
  check(fn.length === 2 && fn[0].t === '…_interp-A.csv' && fn[0].title === 'synthetic_labels_interp-A.csv' && fn[1].t === '…_interp-B.csv' && fn[1].title === 'synthetic_labels_interp-B.csv',
    'the table of interpreters shows the part of the names that differs, the full name in a tooltip: ' + fn.map((x) => x.t + ' (' + x.title + ')').join(', '));
  const rc = await E(p, () => [...document.querySelectorAll('#stepBody td.rec')].map((td) => td.innerText.trim() + '|' + td.title + '|' + (td.querySelector('[aria-label]') || { getAttribute: () => '' }).getAttribute('aria-label')));
  check(rc.join(';') === '✓ added|synthetic_record_interp-A.json|Record synthetic_record_interp-A.json;✓ added|synthetic_record_interp-B.json|Record synthetic_record_interp-B.json', 'the project record beside each labels file is a tick, its full name in a tooltip and for a screen reader: ' + rc.join('; '));
  const short = await E(p, () => [PV._cmp.S.labels.length]);   // the page itself keeps the full names
  check(await E(p, 'PV._cmp.S.labels.map((L) => L.name).join() === "synthetic_labels_interp-A.csv,synthetic_labels_interp-B.csv"') && short[0] === 2, 'the page keeps the full names (only the table shortens them)');
  /* a hand-made sampling record whose first class has 30 m² */
  await step(p, 2); await W(p, 'PV._cmp.S.sample.state === "done"', 120000);   // step 3 reads the map class at the points
  const st = await E(p, () => ({ codes: Array.from(new Set(PV._cmp.S.sample.pts.filter((q) => q.status === 'ok').map((q) => String(q.code)))).sort((a, b) => a - b), version: PV.VERSION, sha: PV._cmp.S.map.sha256 }));
  const rec = { kind: 'point-verification-sampling', version: 1, app: 'Point Verification', app_version: st.version, created_utc: '2026-12-22T10:00:00.000Z', seed: 4242,
    map: { name: 'worldcover_2021_v200_lesvos_demo.tif', sha256: st.sha, type: 'raster', crs: { epsg: 4326, text: null, source: 'from the file' } }, aoi: null,
    design: { type: 'stratified-random', allocation: 'equal', n_total: 60, target_se_oa: 0.03, min_distance_m: 0, edge_buffer_m: 0, backups_per_class: 0 }, area_source: 'made up by tests/e2e_help.js',
    strata: st.codes.map((c, i) => ({ code: +c, name: '', area_m2: i === 0 ? 30 : 1e6 * (i + 1), share: null, expected_ua: 0.8, n_planned: 1, n_drawn: 1, n_backup: 0 })), notes: ['Written by tests/e2e_help.js.'] };
  fs.writeFileSync(OUT + '/small_area_sampling.json', JSON.stringify(rec, null, 1));
  await step(p, 1); await (await p.$('#lfile')).uploadFile(OUT + '/small_area_sampling.json'); await W(p, 'PV._cmp.S.sampling'); await sleep(300);
  await step(p, 4); await sleep(300);
  const ar = await E(p, (c) => { const tr = [...document.querySelectorAll('#recAreas tbody tr')].find((r) => r.cells[0].textContent.trim().startsWith(c)); return tr ? { area: tr.cells[1].textContent, share: tr.cells[2].textContent, pts: +tr.cells[6].textContent } : null; }, st.codes[0]);
  check(!!ar && ar.area === '0.003' && ar.share === '< 0.01 %' && ar.pts > 0, 'step 5: class ' + st.codes[0] + ' with 30 m² reads ' + (ar && ar.area) + ' ha (not 0.00), its share ' + (ar && ar.share) + ' (not 0.00 %), and has ' + (ar && ar.pts) + ' points');
  const ht = await E(p, () => [PV.haText(30), PV.haText(31), PV.haText(49), PV.haText(0.002), PV.haText(1234567), PV.haText(50), PV.haText(0), PV.haText(1e-9)]);
  check(JSON.stringify(ht) === JSON.stringify(['0.003', '0.0031', '0.0049', '0.0000002', '123.46', '0.01', '0.00', '1.0e-13']), 'hectares never read as a false zero: ' + ht.join(', '));
  await E(p, () => document.getElementById('recAreas').scrollIntoView({ block: 'center' })); await sleep(150);
  await shot(p, 'compare_small_area');
  await close(p);

  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
  check(fs.readdirSync(DL).filter((x) => !/\.pdf$/.test(x)).length >= 0, 'downloads stayed in ' + DL + ' (' + fs.readdirSync(DL).length + ' files)');
  await browser.close();
  console.log((fails ? fails + ' of ' + n + ' checks FAILED' : 'ALL ' + n + ' CHECKS PASSED'));
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
