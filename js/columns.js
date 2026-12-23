/* Point Verification: the views of the labelling screen, changed at a point by the interpreter. AGPL-3.0-or-later
   A project names its views; every interpreter starts each point with them. When the coordinator allows it (step 5,
   project file: view_choice "interpreter"), the heading of a view opens the list of the views the image allows, and "+" adds
   one more, up to the limit of js/views.js. As with the zoom, the next point opens with the views of the project again, so
   every point starts the same for everybody. What was on screen is kept with the label: the label itself (views), the
   column views_seen of the labels file, and views_seen in the record. The AI interpreter always gets the views of the
   project.
   The second thing kept here is the reference column (js/refimagery.js): esri_imagery in the project file, and per label
   whether it was on screen, with the capture dates. It is on from the start for an image of "Find imagery" and off for a
   file of the user, until the user ticks or unticks it, or a project or saved setup says it: then it stays (esriTouched).
   A project without these two keys (every project of before 0.5.0) behaves, and is written, exactly as before. When a choice
   is turned off after labels were made, the labels file and the record still say what those labels were made with. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const esc = (s) => PV.esc(s);
  const RI = () => PV.refImagery;

  /* ---------------- the two settings of the project ---------------- */
  const refOn = (S) => !!(S.esri && RI() && RI().usable(S.R, S.rasterCrs));
  const maxViews = (S) => PV.views.MAX - (refOn(S) ? 1 : 0);   // the reference column takes one of the six places
  const config = (S) => Object.assign({}, S.viewsOpen ? { view_choice: 'interpreter' } : {}, refOn(S) ? { esri_imagery: true } : {});
  const read = (pr) => ({ viewsOpen: !!(pr && pr.view_choice === 'interpreter'), esri: !!(pr && pr.esri_imagery), esriTouched: !!pr });
  /* another image was opened: the column as it starts with it, where nobody has chosen yet and one of the places is free */
  function startRef(S) { if (!S.esriTouched) S.esri = !!(S.R && S.R.source) && S.views.length < PV.views.MAX && RI().usable(S.R, S.rasterCrs); }
  const ESRI_NOTE = 'The column Esri World Imagery needs the internet and sends the place of each point to Esri.';      // before the start, for an interpreter
  /* step 5, under the list of the views */
  function setupHtml(S) {
    const hb = (id) => (PV.help ? PV.help.btn(id) : ''), can = RI() && RI().usable(S.R, S.rasterCrs);
    return '<div class="vmore"><label class="tog"><input type="checkbox" id="vopen"' + (S.viewsOpen ? ' checked' : '') + '> Interpreters may change the views' + hb('views.open') + '</label>' +
      (can ? '<label class="tog"><input type="checkbox" id="vesri"' + (S.esri ? ' checked' : '') + '> Extra column: Esri World Imagery' + hb('views.esri') + ' <span class="muted">sends the places of the points to Esri</span></label>' : '') + '</div>';
  }
  function wireSetup(S, changed) {
    const a = document.getElementById('vopen'), b = document.getElementById('vesri');
    if (a) a.onchange = () => { S.viewsOpen = a.checked; changed(); };
    if (b) b.onchange = () => {
      if (b.checked && S.views.length >= PV.views.MAX) { b.checked = false; PV.toast('The extra column takes one of the ' + PV.views.MAX + ' places. Untick a view first.', 4000); return; }
      S.esri = b.checked; S.esriTouched = true; changed();
    };
  }

  /* ---------------- the columns of the point on screen ---------------- */
  const start = (S, id) => { S.cols = S.views.slice(); S.colsPid = id; };
  const changed = (S) => !!S.cols && (S.cols.length !== S.views.length || S.cols.some((k, i) => k !== S.views[i]));
  const free = (S) => PV.views.available(S.roles).filter((v) => !S.cols.includes(v.k));
  const canAdd = (S) => !!S.viewsOpen && S.cols.length < maxViews(S) && free(S).length > 0;
  const opt = (v, t) => '<option value="' + esc(v) + '">' + esc(t) + '</option>';
  /* the small arrow beside the name of a view: a list of the browser itself, laid over the button, so it works with the
     keyboard and a screen reader. '' in a project whose views are locked */
  function pick(S, i) {
    if (!S.viewsOpen) return '';
    const own = i < S.views.length ? S.views[i] : null, now = S.cols[i], l = free(S);
    if (!l.length && own) return '';
    return '<span class="vsel"><select data-col="' + i + '" aria-label="Show another view instead of ' + esc(PV.views.byKey(now).name) + '"><option value="" selected>' + esc(PV.views.byKey(now).name) + '</option>' +
      l.map((v) => opt(v.k, v.name + (v.k === own ? ' (project)' : ''))).join('') + (own ? '' : opt('-', 'Remove this view')) + '</select></span>';
  }
  const plus = (S) => (canAdd(S) ? '<span class="vsel add"><select data-col="+" aria-label="Add a view"><option value="" selected>Add a view</option>' + free(S).map((v) => opt(v.k, v.name)).join('') + '</select></span>' : '');
  /* A list that was closed without a choice keeps the focus, out of sight, and a letter typed then would change the view. So
     only the keys of a list stay with it (Space, Enter, Tab, up and down): Esc leaves it, and a letter, a digit, left or right goes on
     as on the rest of the screen (true). An open list keeps all its keys. */
  const isOpen = (s) => { try { return s.matches(':open'); } catch (e) { return false; } };   // a browser that does not know :open
  function leaveList(e) {
    const s = e.target;
    if (!s.dataset.col || isOpen(s) || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Escape') { s.blur(); return false; }
    if (e.key === ' ' || !(e.key.length === 1 || e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return false;
    e.preventDefault(); s.blur(); return true;
  }
  /* a choice in one of the lists; true when the columns changed */
  function choose(S, at, k) {
    if (!S.viewsOpen || !k) return false;
    if (at === '+') { if (!canAdd(S) || S.cols.includes(k)) return false; S.cols.push(k); return true; }
    const i = +at; if (!(i >= 0 && i < S.cols.length)) return false;
    if (k === '-') { if (i < S.views.length) return false; S.cols.splice(i, 1); return true; }
    if (S.cols.includes(k) || !PV.views.available(S.roles).some((v) => v.k === k)) return false;
    S.cols[i] = k; return true;
  }

  /* ---------------- what the interpreter saw at each point ---------------- */
  const order = (set) => PV.views.VIEWS.map((v) => v.k).filter((k) => set.has(k));
  const seenOf = (S, id) => { if (!S.saw) S.saw = new Map(); if (!S.saw.has(id)) S.saw.set(id, { views: new Set(), esri: null }); return S.saw.get(id); };
  function sawViews(S, id) { if (S.viewsOpen) S.cols.forEach((k) => seenOf(S, id).views.add(k)); }
  function sawRef(S, id, mag, r) {
    const o = seenOf(S, id); o.esri = o.esri || { dates: [], levels: {} };
    if (r.date && !o.esri.dates.includes(r.date)) o.esri.dates = o.esri.dates.concat(r.date).sort();
    o.esri.levels[PV.magLabel(mag)] = { zoom: r.z, date: r.date || null, resolution_m: r.res, source: r.source || null };
  }
  /* the fields a label gets when it is saved: every view on screen at this point so far, also before an earlier save */
  function labelFields(S, id, before) {
    const o = seenOf(S, id), out = {};
    if (S.viewsOpen || (before && before.views)) out.views = order(new Set(Array.from(o.views).concat(S.viewsOpen ? [] : S.cols, (before && before.views) || [])));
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
  const hasViews = (S) => !!S.viewsOpen || some(S, (d) => d.views);
  const hasRef = (S) => refOn(S) || some(S, (d) => d.esri && d.esri.shown);
  const csvHead = (S) => (hasViews(S) ? ['views_seen'] : []).concat(hasRef(S) ? ['esri_imagery_date'] : []);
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
    const out = {}, ids = Object.keys(S.labels || {}).sort(), later = '; the project no longer has this choice, it was on when these labels were made';
    if (hasViews(S)) {
      const per = {};
      if (!isAI(S)) ids.forEach((id) => { const v = S.labels[id].views; if (v && !sameViews(v, S.views)) per[id] = v; });
      out.views_seen = { project: S.views.slice(), note: isAI(S) ? 'the AI interpreter gets the views of the project' : 'every point opens with the views of the project; listed here are the points where the interpreter had other views on screen before the label was saved' + (S.viewsOpen ? '' : later), points_changed: Object.keys(per).length, per_point: per };
    }
    if (hasRef(S)) {
      const per = {}, off = [], dates = new Set();
      if (!isAI(S)) ids.forEach((id) => { const e = S.labels[id].esri; if (e && e.shown) { per[id] = { dates: e.dates, levels: e.levels }; e.dates.forEach((x) => dates.add(x)); } else off.push(id); });
      out.reference_imagery = { service: RI().NAME, url: RI().SVC, credit: RI().POWERED, image_date: RI().imageDate(S.R) || null,
        note: isAI(S) ? 'shown to people only: the AI interpreter does not get it' : 'shown next to the project image, over the same ground; capture dates as Esri states them for the place of the point' + (refOn(S) ? '' : later),
        points_shown: Object.keys(per).length, points_not_shown: off, dates: Array.from(dates).sort(), per_point: per };
    }
    return out;
  }

  PV.columns = { ESRI_NOTE, refOn, startRef, maxViews, config, read, setupHtml, wireSetup, start, changed, canAdd, pick, plus, leaveList, choose, sawViews, sawRef, labelFields, csvHead, csvCells, fromCsv, record, sameViews, isAI };
})();
