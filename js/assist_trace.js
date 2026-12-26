/* Point Verification: what the user does on the page, kept for the assistant. AGPL-3.0-or-later

   While a key is in the tab, the page keeps a short list of what the user does: a button pressed, a field changed, a file
   chosen or dropped, an area drawn, the map of a panel moved to another place (one line when it has come to rest), a step or a page opened, a page loaded again, and what the page answered (an error, a
   warning or a short message that came up, a loading that ended). What the assistant does itself is not in it (hush, mine).
   The entries that are new go with the next question (js/ai_chat.js), so the assistant knows what happened without asking.

   What an entry may hold. A control has its id and its words from the tables of js/assist_pages.js; a control that is in no
   table is left out, unless NAMED there gives it a name. A value stands only for a list, a tick box, a number or a date, as
   read_page shows it. Text that the user types into a field (a name, a note, an address, a question) is left out, and the name
   of a file that is chosen. The words of the page stand as they are: "Saved: map_project.json", "Include Forest".
   There is one list for each conversation. An entry goes to the list of the conversation that the place belongs to. The
   labelling conversation gets the ids and fixed words of the controls it may see, and its places, nothing else.

   The lists are in the sessionStorage of the tab, at most MAX entries each, a repeat folded into one. "New conversation"
   empties the list of that conversation, "Forget key" both.

   PV.assistTrace.news(kind)      the lines since the last mark, oldest first, for the assistant
   PV.assistTrace.mark(kind, at)  these are told (at: a number that mark or seq gave before)
   PV.assistTrace.seq(kind), told(kind)
   PV.assistTrace.clear(kind)     without kind: both
   PV.assistTrace.hush(on)        the assistant is at work: what changes by itself now is its doing. While a card waits for the user it is not
   PV.assistTrace.mine(fn)        runs fn, which sets a control or presses it for the assistant: the events of that are not the user's
   PV.assistTrace.on(fn)          fn(entry) for each entry of the project: { do, id, say } */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const A = PV.assist, PG = PV.assistPages, AI = PV.ai;
  const MAX = 40, TELL = 20, TELL_CHARS = 1500, SLOT = { project: 'pv1:trace:project', blind: 'pv1:trace:blind' };
  const fresh = () => ({ n: 0, told: 0, l: [] });
  const lists = { project: fresh(), blind: fresh() }, subs = [];
  let quiet = 0, mineNow = false, theirs = false;            // theirs: the user pressed or changed something in the page since the last look
  for (const k of Object.keys(SLOT)) try { const o = JSON.parse(sessionStorage.getItem(SLOT[k]) || 'null'); if (o && Array.isArray(o.l) && Number.isFinite(o.n)) lists[k] = o; } catch (e) { /* a new list */ }
  const active = () => AI.hasKey();
  const keep = (k) => { try { sessionStorage.setItem(SLOT[k], JSON.stringify(lists[k])); } catch (e) { /* only for this page */ } };
  const main = () => document.querySelector('main');

  /* ---------------- one entry ---------------- */
  /* e: { do, id, t (for the assistant), say (for the line that the user sees) } */
  function add(k, e) {
    if (!active()) return;
    if (k === 'project' && /^(pressed|set|file|opened)$/.test(e.do)) mapRests();      // the map was moved before this
    const L = lists[k], last = L.l[L.l.length - 1]; let x = Object.assign({ c: 1 }, e);
    /* the same thing again: one entry with a count, or with the last value */
    if (last && last.do === e.do && last.id === e.id && (e.id || last.t === e.t) && last.s > L.told) { L.l.pop(); x.c = last.c + (/^(set|moved)$/.test(e.do) ? 0 : 1); }
    x.s = ++L.n; L.l.push(x); while (L.l.length > MAX) L.l.shift();
    keep(k); if (k === 'project') subs.forEach((fn) => { try { fn(x); } catch (er) { console.error(er); } });
  }
  function news(k) {
    if (k === 'project') mapRests();
    const L = lists[k], out = [], now = new Set(k === 'project' ? A.says().map((x) => x.text) : []); let n = 0;      // what the page still says stands in its state
    for (const e of L.l.filter((x) => x.s > L.told && !(x.raw && now.has(x.raw))).slice(-TELL).reverse()) { const t = e.t + (e.c > 1 ? ' (' + e.c + ' times)' : ''); if (n + t.length > TELL_CHARS) break; n += t.length; out.unshift(t); }
    return k === 'blind' ? A.blind({ user_did: out }).user_did : out.map((t) => A.clean(t, 200));
  }
  const mark = (k, at) => { const L = lists[k]; L.told = at == null ? L.n : Math.min(at, L.n); keep(k); };
  function clear(k) { for (const q of k ? [k] : Object.keys(lists)) { const n = lists[q].n; lists[q] = Object.assign(fresh(), { n, told: n }); try { sessionStorage.removeItem(SLOT[q]); } catch (e) { /* blocked */ } } }

  /* ---------------- which control ---------------- */
  const sees = (e, k) => (k === 'blind' ? e.see !== 'project' : e.see !== 'blind');
  function entryAt(el, k) {
    const f = A.find(A.place()).filter((x) => sees(x.entry, k)).find((x) => x.els.some((y) => y === el || y.contains(el) || (el.closest('label') && el.closest('label').control === y)));
    return f || null;
  }
  /* the words of a control: in the labelling conversation those of the table only */
  const nameOf = (f, k) => (k === 'blind' ? f.entry.label : A.ownName(f) || (f.entry.kind === 'press' && !f.entry.full && A.words(f.els[0], 80)) || f.entry.label);
  const q = (t) => '"' + A.clean(t, 80) + '"', you = (t) => '“' + A.clean(t, 80) + '”';
  /* a value that the user chose or a number; text that was typed stays out */
  function shownValue(f) {
    const el = f.els[0];
    if (!/^(SELECT)$/.test(el.tagName) && !/^(radio|checkbox|number|date|color)$/.test(el.type) && !el.classList.contains('num')) return '';
    const v = String(A.valueOf(f) == null ? '' : A.valueOf(f)); if (el.classList.contains('num') && !/^-?[\d.,]*$/.test(v)) return '';
    const on = el.type === 'radio' && f.els.find((x) => x.checked), l = on && on.closest('label'); return A.clean((l && A.words(l.querySelector('b') || l, 60)) || v, 60) || 'empty';
  }

  /* ---------------- what the user does ---------------- */
  /* a tick box or a choice that a script presses sends a change that the browser marks like one of the user. The assistant does
     it inside mine(), and such an event comes before mine() ends */
  function mine(fn) { const was = mineNow; mineNow = true; try { return fn(); } finally { mineNow = was; } }
  window.addEventListener('click', (e) => {
    if (!e.isTrusted || !active() || !main()) return;
    const el = e.target.closest && e.target.closest('button, a, label, summary, [role="button"]'); if (!el || !main().contains(el)) { later(); return; }
    theirs = true; const k = A.kind(), f = entryAt(el, k);
    if (f && f.entry.kind === 'press') { if (!A.isOff(f)) { const n = nameOf(f, k); add(k, { do: 'pressed', id: f.id, t: 'pressed ' + f.id + ' ' + q(n), say: 'pressed ' + you(n) }); } }
    else if (!f && k === 'project') { const n = PG.NAMED.find((x) => el.closest(x[0])); if (n) add(k, { do: 'pressed', id: '', t: 'pressed ' + q(n[1]), say: 'pressed ' + you(n[1]) }); }
    else if (!f && k === 'blind') blindNamed(el, false);
    later();
  }, true);
  /* the labelling screen: how the images are shown, in the fixed words of NAMED_BLIND */
  function blindNamed(el, list) {
    const n = PG.NAMED_BLIND.find((x) => !!x[2] === list && el.closest(x[0])); if (!n) return;
    const v = list ? n[2](el) : ''; add('blind', { do: 'shown', id: n[0], t: n[1] + (v ? ' to ' + v : '') });
  }
  window.addEventListener('change', (e) => {
    const el = e.target; if (!e.isTrusted || mineNow || !active() || !main() || !main().contains(el) || el.type === 'file') return;
    theirs = true; const k = A.kind(), f = entryAt(el, k); later();
    if (!f && k === 'blind') { blindNamed(el, true); return; }
    if (!f || f.entry.kind !== 'field') return;
    const n = nameOf(f, k), v = k === 'blind' ? '' : shownValue(f);
    add(k, { do: 'set', id: f.id, t: 'set ' + f.id + ' ' + q(n) + (v ? ' to ' + v : ''), say: 'set ' + you(n) });
  }, true);
  /* every way a file comes in passes here (js/util.js): chosen, dropped, from the window with handles, from the work folder */
  const seenFile = PV.emptyFile;
  PV.emptyFile = function (files, inp) {
    const n = (files || []).length, k = A.kind(), f = n && active() && !quiet && inp && main() && main().contains(inp) ? entryAt(inp, k) : null, empty = seenFile.apply(PV, arguments);
    if (f) { const t = k === 'blind' ? f.entry.label : f.entry.what || f.entry.label; add(k, { do: 'file', id: f.id, t: 'chose ' + (n > 1 && inp.multiple ? n + ' files' : 'a file') + ' for ' + f.id + ' ' + q(t) + (empty ? ', which the browser saw as empty' : ''), say: 'chose a file for ' + you(t) }); later(); }
    return empty;
  };
  document.addEventListener('pv-workfolder', () => {
    const W = PV.workfolder; if (!W) return;
    const st = W.state(); if (st === folder) return; const was = folder; folder = st;
    if (quiet || was === undefined || A.kind() !== 'project') return;
    if (st === 'on') add('project', { do: 'folder', id: 'work.folder', t: was === 'locked' ? 'connected the work folder' : 'chose the work folder', say: 'chose the work folder' }); else if (st === 'none') add('project', { do: 'folder', id: '', t: 'stopped using the work folder' });
  });
  let folder;

  /* ---------------- what the page does then ---------------- */
  const last = { place: '', box: '', boxes: 0, says: new Set(), toast: '', busy: 0 };
  const boxes = () => ['lcState', 'stacState'].map((u) => (PV[u] && PV[u].box ? PV[u].box.join() : '')).join('|');
  const drawings = () => (PV.smpState && PV.smpState.drawn ? PV.smpState.drawn.polys.length : 0);
  const toast = () => { const t = document.getElementById('toast'); return t && t.classList.contains('on') ? t.textContent.trim() : ''; };
  let t1 = 0, tBusy = 0;
  const later = () => { if (!t1) t1 = setTimeout(() => { t1 = 0; look(); }, 120); };
  /* compares the page with how it was. silent: the assistant did it, or the page was just loaded. While the assistant waits for
     a download the user may go on in the page: what follows a press of the user is told */
  function look(silent) {
    if (!active()) return;
    silent = (silent || quiet > 0) && !theirs; theirs = false;
    let pl, k; try { pl = A.place(); k = A.kind(); } catch (e) { return; }
    if (pl !== last.place) { if (!silent) { const e = { do: 'opened', id: pl, t: 'opened ' + pl, say: 'opened ' + pl }; add(k, e); if (k === 'blind') add('project', { do: 'opened', id: pl, t: 'opened ' + pl }); } last.place = pl; last.says = new Set(); }
    if (k !== 'project') { last.busy = 0; return; }
    const b = boxes(), n = drawings();
    if (b !== last.box) { const i = b.split('|')[0] !== last.box.split('|')[0] ? 0 : 1, id = ['map.ready.draw', 'image.draw'][i]; if (b.split('|')[i] && (!silent || drawing)) add(k, { do: 'drew', id, t: 'drew an area on the map (' + id + ')', say: 'drew an area on the map' }); last.box = b; }
    if (n !== last.boxes) { if (n > last.boxes && !silent) add(k, { do: 'drew', id: 'area.draw.start', t: 'drew a polygon on the map (area.draw.start)', say: 'drew a polygon on the map' }); last.boxes = n; }
    let busy = false; try { busy = !!PG.BUSY[A.page()](); } catch (e) { busy = false; }
    if (busy && !last.busy) last.busy = Date.now();
    if (!busy && last.busy) { const s = Math.round((Date.now() - last.busy) / 1000); last.busy = 0; if (!silent && s >= 2) add(k, { do: 'loaded', id: '', t: 'the page finished loading (' + s + ' s)' }); }
    if (busy && !tBusy) tBusy = setTimeout(() => { tBusy = 0; look(); }, 400);
    const now = A.says().filter((x) => x.kind !== 'note'), was = last.says; last.says = new Set(now.map((x) => x.text));
    if (!silent) now.filter((x) => !was.has(x.text)).slice(0, 2).forEach((x) => add(k, { do: 'said', id: '', raw: x.text, t: 'the page says (' + x.kind + '): ' + A.clean(x.text, 160) }));
    const o = toast(); if (o !== last.toast) { last.toast = o; if (o && o !== 'Connected.' && !silent) add(k, { do: 'said', id: '', t: 'the page says: ' + A.clean(o, 120) }); }
  }
  /* the user may draw while the assistant waits for the page: a drag on the map is always the user's */
  let drawing = false; window.addEventListener('mousedown', (e) => { drawing = e.isTrusted && !!(e.target.closest && e.target.closest('.leaflet-container')); }, true);
  if (typeof MutationObserver === 'function' && main()) { const see = new MutationObserver(later); see.observe(main(), { childList: true, subtree: true }); const t = document.getElementById('toast'); if (t) see.observe(t, { childList: true, attributes: true, attributeFilter: ['class'] }); }
  A.onPlace(later);

  /* ---------------- the map of a panel ---------------- */
  /* The ready maps, the drawing of the area and Find imagery have a map (js/assist_act.js, openMap). A drag, the wheel, a key or
     a button on it by the user starts a watch; when the map has been still for a moment and shows another place than before,
     that is one line. A map that the page or the assistant moves is not told */
  const STILL = 900; let mv = null;
  const viewOf = (m) => { const c = m.getCenter(); return [c.lat, c.lng, m.getZoom()].map((v) => v.toFixed(5)).join(); };
  function mapTouched(e) {
    if (!e.isTrusted || !active() || !(e.target.closest && e.target.closest('.leaflet-container'))) return;
    let m = null; try { m = A.kind() === 'project' && PV.assistAct ? PV.assistAct.openMap() : null; } catch (x) { m = null; }
    if (!m || !m.getContainer().contains(e.target)) return;
    if (!mv || mv.m !== m) { mapRests(); mv = { m, was: viewOf(m), is: '', t: 0 }; }
    if (e.type === 'mousedown') down = true;
    clearTimeout(mv.t); mv.is = ''; mv.t = setTimeout(still, STILL);
  }
  let down = false; window.addEventListener('mouseup', () => { down = false; }, true);
  function still() { if (!mv) return; if (down) { mv.t = setTimeout(still, 300); return; } const v = viewOf(mv.m); if (v !== mv.is) { mv.is = v; mv.t = setTimeout(still, 300); } else mapRests(); }
  function mapRests() {
    const x = mv; if (!x) return; mv = null; clearTimeout(x.t);
    try {
      if (viewOf(x.m) === x.was || !x.m.getContainer().getClientRects().length) return;
      const c = x.m.getCenter(), b = x.m.getBounds(), lon = ((c.lng + 180) % 360 + 360) % 360 - 180, wide = Math.min(360, b.getEast() - b.getWest()) * 111.32 * Math.cos(c.lat * Math.PI / 180);
      add('project', { do: 'moved', id: 'map.view', t: 'moved the map (now around ' + c.lat.toFixed(2) + ', ' + lon.toFixed(2) + ', about ' + (wide < 10 ? wide.toFixed(1) : Math.round(wide)) + ' km wide)', say: 'moved the map' });
    } catch (e) { /* the map was taken away */ }
  }
  for (const n of ['mousedown', 'wheel', 'keydown', 'touchstart']) window.addEventListener(n, mapTouched, { capture: true, passive: true });
  function hush(on) {
    if (on) { look(); quiet++; } else if (quiet && !--quiet) { look(true); }
  }

  /* ---------------- a page that was loaded, loaded again or left ---------------- */
  function start() {
    let type = ''; try { type = performance.getEntriesByType('navigation')[0].type; } catch (e) { /* not known */ }
    look(true); const W = PV.workfolder; if (W && W.ready) W.ready().then(() => { if (folder === undefined) folder = W.state(); });
    if (!active() || (PV.aiChat && PV.aiChat.pending())) return;                 // the assistant opened this page itself
    const k = A.kind(), n = { label: 'Label points', sample: 'Design a sample', compare: 'Compare and report' }[A.page()] || 'Point Verification';
    const e = type === 'reload' ? { do: 'page', id: '', t: 'loaded the page ' + q(n) + ' again (files that were open are closed; the ready maps and the image search keep their area and choices); now at ' + last.place } : { do: 'page', id: '', t: (type === 'back_forward' ? 'went back or forward to' : 'opened') + ' the page ' + q(n) + ', at ' + last.place };
    add(k, e); if (k === 'blind') add('project', e);
  }
  if (document.readyState === 'complete') setTimeout(start, 0); else window.addEventListener('load', () => setTimeout(start, 0));
  /* a key was connected or forgotten */
  let had = active();
  AI.on(() => { const h = active(); if (had && !h) clear(); if (!had && h) look(true); had = h; });

  PV.assistTrace = { news, mark, clear, hush, mine, on: (fn) => subs.push(fn), seq: (k) => lists[k].n, told: (k) => lists[k].told, _test: { lists, look, add } };
})();
