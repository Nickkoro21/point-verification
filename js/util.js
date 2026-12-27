/* Point Verification: small helpers. AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});

  PV.VERSION = '0.8.0';
  PV.APP = 'Point Verification';
  PV.REPO = 'https://github.com/Nickkoro21/point-verification';

  PV.$ = (id) => document.getElementById(id);
  PV.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* mulberry32: small seeded generator, the same sequence in every browser */
  PV.rng = function (seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  /* Fisher-Yates with the seeded generator; returns a new array */
  PV.shuffle = function (arr, seed) {
    const a = arr.slice(), r = PV.rng(seed);
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  };
  PV.newSeed = () => 10000 + Math.floor(Math.random() * 89999);

  /* percentiles of a numeric array (copied into a Float64Array and sorted) */
  PV.percentiles = function (values, ps) {
    if (!values.length) return ps.map(() => NaN);
    const a = Float64Array.from(values).sort();
    return ps.map((p) => {
      const k = (a.length - 1) * p / 100, lo = Math.floor(k), hi = Math.ceil(k);
      return a[lo] + (a[hi] - a[lo]) * (k - lo);
    });
  };

  PV.sha256 = async function (buf) {
    if (!(window.crypto && crypto.subtle)) return 'unavailable';
    const h = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('');
  };

  PV.download = function (name, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  };

  PV.toast = function (msg, ms) {
    const t = PV.$('toast'); if (!t) return;
    t.textContent = msg; t.classList.remove('up'); t.classList.add('on');
    PV.toastPlace(t);
    clearTimeout(PV._tt); PV._tt = setTimeout(() => t.classList.remove('on'), ms || 2200);
  };
  /* A toast never sits over a control for its few seconds: when a button, link or field lies under it at the foot of the
     window and the top is freer, it shows at the top. It takes no clicks either (css/app.css), so what it covers works. */
  const CONTROL = 'button, a[href], input, select, textarea, label.btn, label.lnk, [role=button], [role=separator], summary';
  PV.toastPlace = function (t) {
    if (!t || !t.getBoundingClientRect || !document.elementFromPoint) return;
    const under = () => {
      const r = t.getBoundingClientRect(); if (!r.width) return 0;
      let n = 0;
      for (const fx of [0.04, 0.27, 0.5, 0.73, 0.96]) for (const fy of [0.15, 0.85]) {
        const e = document.elementFromPoint(r.left + fx * r.width, r.top + fy * r.height);   // the toast takes no pointer: what lies under it
        if (e && e !== t && e.closest && e.closest(CONTROL)) n++;
      }
      return n;
    };
    const down = under(); if (!down) return;
    t.classList.add('up');
    if (under() >= down) t.classList.remove('up');
  };
  /* How long a job still takes, in words that go after its progress: ', about 4 minutes left', or '' while it is not known
     (the first seconds) and for a job that is over in a moment. One reader for one job: const left = PV.timeLeft(), then
     left(f, text) at every step, f from 0 to 1. The speed is that of the last minute, and it is measured again when the
     words of the progress change (their numbers aside), because another part of a job has another speed. */
  PV.timeLeft = function () {
    const T = PV.timeLeft;
    let l = [], kind = null, said = '', at = 0;
    return (f, text) => {
      const t = T.now(), k = String(text || '').replace(/[\d.,]+/g, '');
      if (k !== kind) { l = []; kind = k; said = ''; at = 0; }
      if (l.length && f < l[l.length - 1][1]) l = [];
      l.push([t, f]);
      while (l.length > 2 && l[1][0] <= t - 60000) l.shift();
      const ms = t - l[0][0], df = f - l[0][1];
      if (/^Opening/.test(k) || ms < T.AFTER || !(df > 0) || f >= 1) return f >= 1 ? '' : said;
      if (said && t - at < 3000) return said;                 // the words do not change with every step
      at = t;
      const s = ((1 - f) / df) * ms / 1000, m = Math.ceil(s / 60);
      if (!said && s < 20) return '';
      return (said = ', ' + (s < 45 ? 'less than a minute' : s < 90 ? 'about 1 minute' : m < 20 ? 'about ' + m + ' minutes' : m < 105 ? 'about ' + 5 * Math.round(m / 5) + ' minutes' : 'about ' + Math.round(m / 60) + ' hours') + ' left');
    };
  };
  PV.timeLeft.AFTER = 8000; PV.timeLeft.now = () => performance.now();      // the tests set them
  PV.toastOff = function () { const t = PV.$('toast'); if (t) t.classList.remove('on'); clearTimeout(PV._tt); };   // what the toast said no longer holds

  /* Every download button saves through PV.save: a toast names the file, the button shows a check mark for a few
     seconds, and the same file is not saved a second time within that time (a second click says "Already saved").
       btn    the button that was pressed (or null)
       files  [{ name, text, mime, same }], saved one after the other. same: what makes two saves the same file; without
              it the name and the text itself. Give it for a file whose text holds the moment of the export.
       opts   { say(names): the words of the toast when something was saved, what: the files in two words ("draft files"),
                ms: how long the toast stays }
     Returns a promise of { saved: [names], skipped: [names] }. Several files may make the browser ask once to allow it.
     The toast of several files is one short line without their names (the buttons and the text of the step name them). */
  PV.SAVE_GUARD_MS = 5000;
  PV.SAVE_SEVERAL = 'If the browser asks, allow it.';
  const lastSave = new Map();
  const sameKey = (f) => {
    if (f.same != null) return f.name + '|' + f.same;
    const t = String(f.text); let h = 2166136261;
    for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619);      // every character: a file that changed is a new file
    return f.name + '|' + t.length + '|' + (h >>> 0);
  };
  /* With a work folder (js/workfolder.js) the files are written into its subfolders, with the same signs; the downloads
     stay the way out when the folder cannot be used just now. */
  PV.save = function (btn, files, opts) {
    const wf = PV.workfolder;
    return wf && wf.active() ? wf.save(btn, files, opts, toDownloads) : toDownloads(btn, files, opts);
  };
  function toDownloads(btn, files, opts) {
    opts = opts || {};
    const now = Date.now(), todo = [], skipped = [];
    for (const [k, t] of lastSave) if (now - t >= PV.SAVE_GUARD_MS) lastSave.delete(k);
    for (const f of files) { const k = sameKey(f); if (lastSave.has(k)) skipped.push(f.name); else { lastSave.set(k, now); todo.push(f); } }
    const names = todo.map((f) => f.name);
    const k = skipped.length;
    let say = !names.length ? 'Already saved: ' + (k === 1 ? skipped[0] : 'these ' + k + ' files')
      : opts.say ? opts.say(names)
      : names.length === 1 ? 'Saved: ' + names[0] + (k ? '. The other ' + (k === 1 ? 'file was' : k + ' were') + ' already saved.' : '')
      : 'Saved ' + names.length + ' ' + (opts.what || 'files') + ' to your downloads folder.' + (k ? ' ' + (k === 1 ? 'One was' : k + ' were') + ' already saved.' : '');
    /* several files at once: the browser may ask once to allow it, and the page cannot see the answer. Said the first time. */
    if (names.length > 1 && !opts.say && !PV._saidSeveral) { PV._saidSeveral = true; say += ' ' + PV.SAVE_SEVERAL; }
    PV.toast(say, opts.ms || (names.length > 1 ? 5000 : 3500));
    /* the toast never lies over the button that was pressed (its check mark is the other sign): it moves to the top */
    const tEl = PV.$('toast');
    if (btn && tEl && btn.getBoundingClientRect) {
      const a = tEl.getBoundingClientRect(), b = btn.getBoundingClientRect();
      if (a.width && b.width && a.left < b.right + 8 && a.right > b.left - 8 && a.top < b.bottom + 8 && a.bottom > b.top - 8) tEl.classList.add('up');
    }
    if (btn && names.length) {
      btn.classList.add('dl-ok');
      clearTimeout(btn._savedT); btn._savedT = setTimeout(() => btn.classList.remove('dl-ok'), PV.SAVE_GUARD_MS);
    }
    const out = { saved: names, skipped };
    if (todo.length) PV.download(todo[0].name, todo[0].text, todo[0].mime);      // the first one inside the click itself
    if (todo.length < 2) return Promise.resolve(out);
    return new Promise((done) => todo.slice(1).forEach((f, i, rest) => setTimeout(() => { PV.download(f.name, f.text, f.mime); if (i === rest.length - 1) done(out); }, (i + 1) * 250)));
  }
  /* the print window of the browser makes the PDF: it opens on the last printer used, in that printer's colour mode */
  PV.PDF_HINT = 'For a PDF, choose "Save as PDF" as the printer in the print window.';
  /* Print the document of a preview frame. The browser names the PDF after the title of the printed document, so the
     title is set to the name the file should get and put back when the print window closes. */
  PV.printFrame = function (frame, title) {
    const w = frame && frame.contentWindow; if (!w) return;
    const d = w.document;
    if (title) {
      if (!w._pvBack) {                                     // a print still open keeps the title it will put back
        const old = d.title;
        w._pvBack = () => { w.removeEventListener('afterprint', w._pvBack); w._pvBack = null; d.title = old; };
        w.addEventListener('afterprint', w._pvBack);
      }
      d.title = title;
    }
    w.focus(); w.print();
  };

  PV.fmt = function (v, unit) {
    if (v == null || Number.isNaN(v)) return 'n/a';
    const a = Math.abs(v);
    const s = a >= 1000 ? v.toFixed(0) : a >= 100 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(3);
    return unit ? s + ' ' + unit : s;
  };
  /* an area in square metres as hectares with dec decimals (default 2) and a comma between thousands, never a false zero: a very small area keeps
     its first two digits (0.003 ha stays 0.003, not 0.00) */
  PV.haText = function (m2, dec) {
    const d = dec == null ? 2 : dec, v = +m2 / 1e4;
    if (!Number.isFinite(v)) return 'n/a';
    const s = v.toFixed(d);
    if (!(v > 0) || +s > 0) return s.replace(/^-?\d+/, (n) => n.replace(/\B(?=(\d{3})+$)/g, ','));
    const t = v.toFixed(Math.min(12, Math.ceil(-Math.log10(v)) + 1)).replace(/0+$/, '').replace(/\.$/, '');
    return +t > 0 ? t : v.toPrecision(2);
  };
  PV.fmtLen = function (m, units) {
    if (units === 'degree') return (+m.toPrecision(3)) + '°';
    return m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + ' km' : m >= 10 ? m.toFixed(0) + ' m' : m.toFixed(1) + ' m';
  };
  PV.magLabel = (m) => (m >= 1 ? '×' + m : '×1/' + Math.round(1 / m));

  /* colour ramps (RGB stops) */
  PV.RAMPS = {
    magma: [[0, 0, 4], [59, 15, 112], [140, 41, 129], [222, 73, 104], [254, 159, 109], [252, 253, 191]],
    viridis: [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]],
    terrain: [[51, 102, 153], [0, 153, 102], [153, 204, 102], [230, 220, 150], [170, 130, 90], [250, 250, 250]],
    brbg: [[140, 81, 10], [216, 179, 101], [246, 232, 195], [199, 234, 229], [90, 180, 172], [1, 102, 94]],
    water: [[140, 81, 10], [216, 179, 101], [246, 246, 246], [146, 197, 222], [33, 102, 172]]
  };
  PV.rampAt = function (stops, t) {
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const n = stops.length - 1, i = Math.min(Math.floor(t * n), n - 1), f = t * n - i, a = stops[i], b = stops[i + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  };
  PV.rampCss = (stops) => 'linear-gradient(90deg,' + stops.map((c) => 'rgb(' + c.join(',') + ')').join(',') + ')';

  /* A longitude/latitude box [w, s, e, n] drawn on a copy of the world (the web map gives longitudes past ±180 there)
     moved by whole turns, so that its centre lies between -180 and 180. A box still past ±180 crosses the 180° meridian. */
  PV.wrapLonBox = function (a) {
    if (!a) return a;
    if (a[2] - a[0] >= 360) return [-180, a[1], 180, a[3]];
    const k = Math.round((a[0] + a[2]) / 720);
    return [a[0] - 360 * k, a[1], a[2] - 360 * k, a[3]];
  };
  PV.crossesAntimeridian = (a) => !!a && (a[0] < -180 || a[2] > 180 || a[2] <= a[0]);

  /* A file the browser can no longer read is not a wrong file. A file that was just saved is often touched once more by
     other software (a security scan); the browser then refuses the copy it was handed, and choosing the file again
     reads it. PV.readAgain reads with fn(file); a refused file is asked once more from its handle, where there is one. */
  PV.UNREADABLE = 'The browser could not read this file just now. Choose it again.';
  PV.CHANGED = 'The file has changed on the disk since it was opened. Open it again in step 1.';
  PV.unreadable = (e) => !!e && (e.unreadable === true || e.name === 'NotReadableError');
  PV.readAgain = async function (file, handle, fn) {
    try { return await fn(file); }
    catch (e) {
      if (!PV.unreadable(e)) throw e;
      let f = null;
      if (handle && handle.getFile) { try { f = await handle.getFile(); } catch (x) { f = null; } }
      if (f) { try { return await fn(f); } catch (e2) { if (!PV.unreadable(e2)) throw e2; } }
      const er = new Error(PV.UNREADABLE); er.unreadable = true; throw er;
    }
  };

  /* A file just copied in Windows can have a size of 0 for the browser until something has opened it: choosing it again
     reads it. Every file button of the pages is served here: a file that is chosen or dropped is seen before the page sees
     it, and an empty one goes no further. PV.emptyFile(files, inp) is for the ways that end in no such event (the file
     window of the browser, js/session.js and js/app.js, and the work folder): true when the file is empty and the user was
     told. A button for one file takes the first, so only that one counts; of several files the good ones open, and the page
     names an empty one among them.
     The line stands under the file button; on the cards of the start page it is a short message. */
  PV.EMPTY = 'The browser sees this file as empty. Choose it again.';
  PV.emptyFile = function (files, inp) {
    document.querySelectorAll('[data-emptyfile]').forEach((e) => e.remove());
    const l = Array.from(files || []).slice(0, inp && inp.multiple ? undefined : 1); if (!l.length || !l.every((f) => f && f.size === 0)) return false;
    const lab = inp && (inp.closest('label') || (inp.id && document.querySelector('label[for="' + inp.id + '"]')));
    const at = inp && (inp.closest('.drop') || (lab && !lab.matches('.path') && (lab.closest('.row, p, .or') || lab)));
    if (inp) inp.value = '';
    if (at && at.getClientRects().length) at.insertAdjacentHTML('afterend', '<div class="err" role="alert" data-emptyfile>' + PV.EMPTY + '</div>'); else PV.toast(PV.EMPTY, 6000);
    return true;
  };
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('change', (e) => { const t = e.target; if (t && t.type === 'file' && !t.webkitdirectory && PV.emptyFile(t.files, t)) e.stopImmediatePropagation(); }, true);
    window.addEventListener('drop', (e) => {
      const z = e.target && e.target.closest && e.target.closest('.drop'), d = e.dataTransfer; if (!z || !d) return;
      if (Array.from(d.items || []).some((i) => { const x = i.webkitGetAsEntry && i.webkitGetAsEntry(); return x && x.isDirectory; })) return;      // a folder has no size either: the page says what it needs
      if (PV.emptyFile(d.files, z.querySelector('input[type="file"]'))) { e.preventDefault(); e.stopImmediatePropagation(); z.classList.remove('over'); }
    }, true);
  }

  /* The buttons of a choice that changes numbers (the sampling design, the source of the areas, spare points). Pressing the
     one that is already chosen left the focus on it, and the arrow keys, meant for going down the page, then chose the next
     one without a word. A click leaves no focus here. With the keyboard the arrow keys move between the buttons and Space chooses. */
  PV.radios = function (name, set) {
    const l = Array.from(document.querySelectorAll('[name="' + name + '"]')); let key = false;
    const find = (r) => (r.id ? document.getElementById(r.id) : Array.from(document.querySelectorAll('[name="' + name + '"]')).find((x) => x.value === r.value));
    l.forEach((r, i) => {
      r.closest('label').addEventListener('click', (e) => { if (e.detail > 0 && !e.target.closest('input:not([type="radio"])')) setTimeout(() => r.blur(), 0); });
      r.onkeydown = (e) => {
        if (e.key === ' ') { key = true; return; }
        const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!d) return;
        e.preventDefault(); l[(i + d + l.length) % l.length].focus();
      };
      r.onchange = () => { const k = key; key = false; set(r); if (k) { const x = find(r); if (x) x.focus({ preventScroll: true }); } };
    });
  };
  /* The first click of a double click can draw a step (the next one, or the same one again) from its top. The second falls on
     what is under the pointer now: it could choose another sampling design, confirm the mapping or skip a step. It does
     nothing when place(), the step on screen, has changed, or when another control has come under the pointer. */
  PV.clickGuard = function (place) {
    const what = (e) => { const t = e.target.closest ? e.target : null, c = t && (t.closest('label') || t.closest('button,input,select,summary,a')); return c ? c.tagName + (c.id || Object.values(c.dataset).join('|') || (c.control && c.control.id) || c.textContent) : ''; };
    let at = '', on = '';
    window.addEventListener('click', (e) => {
      if (e.detail < 2) { at = place(); on = what(e); return; }
      if (!e.isTrusted || !e.target.closest || !e.target.closest('main') || (at === place() && (on === what(e) || e.target.closest('#s-label')))) return;      // on the labelling screen a second click may be meant for the next point
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
  };

  PV.readFileText = (file) => file.text();
  /* The text of a table that a person wrote. Excel can save a CSV in the code page of its Windows, not in UTF-8, and the
     names then came out as broken characters. Bytes that are not UTF-8 are read as Windows-1253 when that gives Greek
     words, else as Windows-1252. A few bad bytes in a text that is UTF-8 otherwise change nothing. note: how it was read. */
  PV.textOf = function (buf, name) {
    const dec = (n) => new TextDecoder(n).decode(buf).replace(/^\uFEFF/, ''), t = dec('utf-8'), n = (re, s) => (s.match(re) || []).length;
    if (!t.includes('\uFFFD') || n(/[^\x00-\x7f\uFFFD]/g, t) > n(/\uFFFD/g, t)) return { text: t, note: '' };
    const g = dec('windows-1253'), words = g.match(/\p{L}+/gu) || [], isG = /[\u0370-\u03ff]/;
    const greek = words.filter((w) => w.length > 1 && isG.test(w) && !/[^\u0370-\u03ff]/.test(w)).length, mixed = words.filter((w) => isG.test(w) && /[A-Za-z]/.test(w)).length;
    return { text: greek > mixed ? g : dec('windows-1252'), note: (name || 'This file') + ' is not in UTF-8. It was read as ' + (greek > mixed ? 'Greek (Windows-1253)' : 'Western European (Windows-1252)') + '.' };
  };
  PV.fileText = async (file) => PV.textOf(await file.arrayBuffer(), file.name);
  PV.json = (text) => { try { return JSON.parse(text); } catch (e) { throw new Error('This JSON file is damaged or cut off.'); } };
  PV.sqlite = (buf) => { if (new TextDecoder('latin1').decode(new Uint8Array(buf, 0, Math.min(15, buf.byteLength))) !== 'SQLite format 3') throw new Error('This is not a GeoPackage, or it is damaged.'); return new Uint8Array(buf); };
  PV.readFileBuf = (file) => file.arrayBuffer();

  /* Keyboard: a file button is a <label> over a hidden file input, which Tab would skip. Every such label (and the
     project card of the start page) becomes a tab stop, and Enter or Space opens it as a click does. A label whose
     input is disabled (a locked step) is left alone. */
  if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined' && document.documentElement) {
    const SEL = 'label.btn, label.path';
    const one = (l) => { if (l.hasAttribute('tabindex') || (l.control && l.control.disabled)) return; l.setAttribute('tabindex', '0'); l.setAttribute('role', 'button'); };
    const mark = (root) => { if (root.matches && root.matches(SEL)) one(root); if (root.querySelectorAll) root.querySelectorAll(SEL).forEach(one); };
    new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) mark(n); }).observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => mark(document.documentElement));
    document.addEventListener('keydown', (e) => {
      const l = e.target;
      if ((e.key !== 'Enter' && e.key !== ' ') || !l || !l.matches || !l.matches(SEL) || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      const c = l.control;
      if (c && c.type === 'file') { if (!c.disabled) c.click(); } else l.click();     // the file input itself: a label around its input would get the click twice
    });
  }
})();
