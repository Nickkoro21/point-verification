/* Point Verification: the columns of the labelling screen, chosen by the interpreter. AGPL-3.0-or-later
   A project names its views (step 5) and may add the Esri World Imagery; every interpreter sees those first. On the
   labelling screen each column has a × that closes it, and after the last one "+" opens the list of what is not shown:
   every other view the bands allow, and the Esri World Imagery where the project has it. At most as many columns as the
   limit of js/views.js; one view of the image always stays. The arrow beside a name puts another view in the same place.
   The choice stays from point to point, and when the project is continued in this browser, until "Reset" or until the
   coordinator changes the views of the project. What was on screen is kept with the label: the label itself (views), the
   column views_seen of the labels file, and views_seen in the record. An added view is drawn with the stretch of the whole
   image, as the others are, so two interpreters who add it see the same picture. The AI interpreter always gets the views
   of the project.
   The second thing kept here is the reference column (js/refimagery.js): esri_imagery in the project file, and per label
   whether it was on screen, with the capture dates. It is on from the start for an image of "Find imagery" and off for a
   file of the user, until the user ticks or unticks it, or a project or saved setup says it: then it stays (esriTouched).
   When it is turned off after labels were made, the labels file and the record still say what those labels were made with.
   A project file of 0.5.0 to 0.6.0 may hold view_choice (whether interpreters could change the views): it is no longer read. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const esc = (s) => PV.esc(s);
  const RI = () => PV.refImagery;

  /* ---------------- the reference column in the project ---------------- */
  const refOn = (S) => !!(S.esri && RI() && RI().usable(S.R, S.rasterCrs));
  const maxViews = (S) => PV.views.MAX - (refOn(S) ? 1 : 0);   // the reference column takes one of the six places
  const config = (S) => (refOn(S) ? { esri_imagery: true } : {});
  const read = (pr) => ({ esri: !!(pr && pr.esri_imagery), esriTouched: !!pr });
  /* another image was opened: the column as it starts with it, where nobody has chosen yet and one of the places is free */
  function startRef(S) { if (!S.esriTouched) S.esri = !!(S.R && S.R.source) && S.views.length < PV.views.MAX && RI().usable(S.R, S.rasterCrs); }
  const ESRI_NOTE = 'The column Esri World Imagery needs the internet and sends the place of each point to Esri.';      // before the start, for an interpreter
  /* step 5, under the list of the views */
  function setupHtml(S) {
    const hb = (id) => (PV.help ? PV.help.btn(id) : ''), can = RI() && RI().usable(S.R, S.rasterCrs);
    return '<div class="vmore"><p class="muted" id="vfirst">Every interpreter sees these first, and can close columns and add others.' + hb('views.open') + '</p>' +
      (can ? '<label class="tog"><input type="checkbox" id="vesri"' + (S.esri ? ' checked' : '') + '> Extra column: Esri World Imagery' + hb('views.esri') + ' <span class="muted">sends the places of the points to Esri</span></label>' : '') + '</div>';
  }
  function wireSetup(S, changed) {
    const b = document.getElementById('vesri');
    if (b) b.onchange = () => {
      if (b.checked && S.views.length >= PV.views.MAX) { b.checked = false; PV.toast('The extra column takes one of the ' + PV.views.MAX + ' places. Untick a view first.', 4000); return; }
      S.esri = b.checked; S.esriTouched = true; changed();
    };
  }

  /* ---------------- the columns on screen ---------------- */
  const ESRI = 'esri';                                       // the reference column among the keys of the views
  const nameOf = (S, k) => (k === ESRI ? RI().NAME : PV.views.viewName(PV.views.byKey(k), S.R, S.roles));
  const own = (S) => S.views.concat(refOn(S) ? [ESRI] : []);   // the columns of the project
  const same = (a, b) => a.length === b.length && a.every((k, i) => k === b[i]);
  /* a vegetation index is not offered while the water mask of the project is missing or another one (js/water.js): its
     black pixels would not be those another interpreter sees */
  const allowed = (S) => PV.views.available(S.roles).filter((v) => !(v.veg && S.R && S.R.waterBad)).map((v) => v.k).concat(refOn(S) ? [ESRI] : []);
  const masked = (S) => PV.views.available(S.roles).filter((v) => v.veg && S.R && S.R.waterBad && !S.cols.includes(v.k)).map((v) => v.k);
  const images = (S) => S.cols.filter((k) => k !== ESRI);
  const refShown = (S) => S.cols.includes(ESRI);
  /* the columns of the project, or those kept from an earlier visit (kept()) while the project still has the same ones */
  function start(S, k) {
    const p = own(S), can = allowed(S).concat(p);
    S.cols = p;
    if (!k || !Array.isArray(k.now) || !Array.isArray(k.project) || !same(k.project, p)) return;
    const l = k.now.filter((x, i) => can.includes(x) && k.now.indexOf(x) === i).slice(0, PV.views.MAX);
    if (l.some((x) => x !== ESRI)) S.cols = l;
  }
  const changed = (S) => !same(S.cols, own(S));
  const kept = (S) => (changed(S) ? { now: S.cols.slice(), project: own(S) } : undefined);
  const free = (S) => allowed(S).filter((k) => !S.cols.includes(k));
  const full = (S) => S.cols.length >= PV.views.MAX;
  const canClose = (S, k) => S.cols.includes(k) && (k === ESRI || images(S).length > 1);
  const opt = (S, k, off, why) => '<option value="' + k + '"' + (off ? ' disabled' : '') + '>' + esc(nameOf(S, k) + (why || (S.views.includes(k) ? ' (project)' : ''))) + '</option>';
  /* the small arrow beside the name of a view: a list of the browser itself, laid over the button, so it works with the
     keyboard and a screen reader. '' where the image has no other view */
  function pick(S, k) {
    const l = free(S).filter((x) => x !== ESRI), i = S.cols.indexOf(k); if (!l.length) return '';
    return '<span class="vsel" title="Show another view here"><select data-col="' + i + '" aria-label="Show another view instead of ' + esc(nameOf(S, k)) + '"><option value="" selected>' + esc(nameOf(S, k)) + '</option>' + l.map((x) => opt(S, x)).join('') + '</select></span>';
  }
  const cross = (S, k) => { const ok = canClose(S, k); return '<button type="button" class="vx" data-vx="' + k + '" aria-label="Close ' + esc(nameOf(S, k)) + '" title="' + (ok ? 'Close this column' : 'One view of your image stays') + '"' + (ok ? '' : ' disabled') + '>×</button>'; };
  /* "+" after the last column. With six columns its list still opens, and says that one has to be closed first. '' when
     everything is on screen. words: with its name beside it, where there is room */
  function plus(S, words) {
    const l = free(S), no = full(S), dry = masked(S); if (!l.length && !dry.length) return '';
    return '<span class="vsel add' + (no ? ' full' : '') + '" title="' + (no ? 'Six columns at most: close one first' : 'Add a view') + '"><select data-col="+" aria-label="Add a view' + (no ? ': six columns at most, close one first' : '') + '"><option value="" selected>' + (no ? 'Six columns at most: close one first' : 'Add a view') + '</option>' + l.map((k) => opt(S, k, no)).join('') + dry.map((k) => opt(S, k, true, S.R.waterBad === 'changed' ? ': the water mask is not the one of the project' : ': the water mask of the project is missing')).join('') + '</select></span>' + (words ? '<span class="muted" aria-hidden="true">Add a view</span>' : '');
  }
  /* A list that was closed without a choice keeps the focus, out of sight, and a letter typed then would change the view. So
     only the keys of a list stay with it (Space, Enter, Tab, up and down): Esc leaves it, and a letter, a digit, left or right goes on
     as on the rest of the screen (true). Up and down open the list; left to the browser they would choose a view unseen.
     An open list keeps all its keys. */
  const KNOWS_OPEN = !!(window.CSS && CSS.supports && CSS.supports('selector(:open)'));
  const isOpen = (s) => { try { return s.matches(':open'); } catch (e) { return false; } };   // a browser that does not know :open
  function leaveList(e) {
    const s = e.target;
    if (!s.dataset.col || isOpen(s) || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Escape') { s.blur(); return false; }
    if (KNOWS_OPEN && /^(Arrow(Up|Down)|Page(Up|Down)|Home|End)$/.test(e.key)) {
      e.preventDefault(); if (/^Arrow/.test(e.key)) { try { s.showPicker(); } catch (x) { /* Space opens it */ } }
      return false;
    }
    if (e.key === ' ' || !(e.key.length === 1 || e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return false;
    e.preventDefault(); s.blur(); return true;
  }
  /* a choice in one of the lists; true when the columns changed */
  function choose(S, at, k) {
    if (!k || S.cols.includes(k) || !allowed(S).includes(k)) return false;
    if (at === '+') { if (full(S)) return false; S.cols.push(k); return true; }
    const i = +at; if (!(i >= 0 && i < S.cols.length) || S.cols[i] === ESRI || k === ESRI) return false;
    S.cols[i] = k; return true;
  }
  function close(S, k) { if (!canClose(S, k)) return false; S.cols = S.cols.filter((x) => x !== k); return true; }

  /* ---------------- what the interpreter saw at each point ---------------- */
  const order = (set) => PV.views.VIEWS.map((v) => v.k).filter((k) => set.has(k));
  const seenOf = (S, id) => { if (!S.saw) S.saw = new Map(); if (!S.saw.has(id)) S.saw.set(id, { views: new Set(), esri: null }); return S.saw.get(id); };
  function sawViews(S, id) { images(S).forEach((k) => seenOf(S, id).views.add(k)); }
  function sawRef(S, id, mag, r) {
    const o = seenOf(S, id); o.esri = o.esri || { dates: [], levels: {} };
    if (r.date && !o.esri.dates.includes(r.date)) o.esri.dates = o.esri.dates.concat(r.date).sort();
    o.esri.levels[PV.magLabel(mag)] = { zoom: r.z, date: r.date || null, resolution_m: r.res, source: r.source || null };
  }
  /* the fields a label gets when it is saved: every view on screen at this point so far, also before an earlier save */
  function labelFields(S, id, before) {
    const o = seenOf(S, id), out = {};
    out.views = order(new Set(Array.from(o.views).concat(before ? before.views || S.views : [])));      // a label without views: made when they were locked, so with those of the project
    if (!refOn(S)) { if (before && before.esri) out.esri = before.esri; } else {
      const e = o.esri, b = before && before.esri && before.esri.shown ? before.esri : null;
      out.esri = e || b ? { shown: true, dates: Array.from(new Set(((e && e.dates) || []).concat((b && b.dates) || []))).sort(), levels: Object.assign({}, (b && b.levels) || {}, (e && e.levels) || {}) } : { shown: false };
    }
    return out;
  }

  /* ---------------- the labels file and the record ---------------- */
  const isAI = (S) => /^pv1:ai:/.test(S.storeKey || '');
  /* a choice the coordinator turned off after labels were made with it still belongs to them */
  const some = (S, f) => Object.values(S.labels || {}).some((d) => d && f(d));
  const hasRef = (S) => refOn(S) || some(S, (d) => d.esri && d.esri.shown);
  const csvHead = (S) => ['views_seen'].concat(hasRef(S) ? ['esri_imagery_date'] : []);
  const esriText = (e) => (!e || !e.shown ? 'not shown' : e.dates.length ? e.dates.join(' ') : 'shown, date not known');
  /* head: what csvHead gave, asked once per file */
  const csvCells = (S, d, head) => (head.includes('views_seen') ? [d.label ? (d.views || S.views).join(' ') : ''] : []).concat(head.includes('esri_imagery_date') ? [d.label ? (isAI(S) ? 'not given to the AI' : esriText(d.esri)) : ''] : []);
  /* back from a labels file written on another computer */
  function fromCsv(r) {
    const out = {}, v = String(r.views_seen || '').split(/\s+/).filter((k) => k && PV.views.byKey(k)), e = String(r.esri_imagery_date || '').trim();
    if (v.length) out.views = v;
    if (e === 'not shown') out.esri = { shown: false }; else if (e && !/^not given/.test(e)) out.esri = { shown: true, dates: e.split(/\s+/).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)), levels: {} };
    return out;
  }
  /* the same views in another order are no change: a label lists them in the order of the app, a project in its own */
  const sameViews = (a, b) => a.length === b.length && a.every((k) => b.includes(k));
  function record(S) {
    const out = {}, ids = Object.keys(S.labels || {}).sort(), later = '; the project no longer has this column, it was on when these labels were made';
    const seen = {};
    if (!isAI(S)) ids.forEach((id) => { const v = S.labels[id].views; if (v && !sameViews(v, S.views)) seen[id] = v; });
    out.views_seen = { project: S.views.slice(), note: isAI(S) ? 'the AI interpreter gets the views of the project' : 'the interpreter starts with the views of the project and may close and add columns; listed here are the points where the views on screen before the label was saved were not exactly those of the project', points_changed: Object.keys(seen).length, per_point: seen };
    if (hasRef(S)) {
      const per = {}, off = [], dates = new Set();
      if (!isAI(S)) ids.forEach((id) => { const e = S.labels[id].esri; if (e && e.shown) { per[id] = { dates: e.dates, levels: e.levels }; e.dates.forEach((x) => dates.add(x)); } else off.push(id); });
      out.reference_imagery = { service: RI().NAME, url: RI().SVC, credit: RI().POWERED, image_date: RI().imageDate(S.R) || null,
        note: isAI(S) ? 'shown to people only: the AI interpreter does not get it' : 'shown next to the project image, over the same ground, unless the interpreter closed the column; capture dates as Esri states them for the place of the point' + (refOn(S) ? '' : later),
        points_shown: Object.keys(per).length, points_not_shown: off, dates: Array.from(dates).sort(), per_point: per };
    }
    return out;
  }

  PV.columns = { ESRI, ESRI_NOTE, refOn, refShown, images, startRef, maxViews, config, read, setupHtml, wireSetup, start, changed, kept, full, pick, cross, plus, leaveList, choose, close, sawViews, sawRef, labelFields, csvHead, csvCells, fromCsv, record, sameViews, isAI };
})();
