/* Point Verification: accuracy assessment report. One model object, then renderers that only read it (HTML, CSV). AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const A = PV.accuracy, esc = PV.esc;

  /* ---- constants that the report prints on its methods page ---- */
  const UNCLEAR = 'Unclear';            // the label that means "the interpreter could not decide"
  const KEEP = '@keep', EXCLUDE = '@exclude';
  /* the points files a sampling record names with their SHA-256 (sample.html writes all three), and how the checks call them */
  const POINTS_FILES = { points_file: 'the full points file (points_file)', points_interpreters: 'the points file for interpreters (points_interpreters)', points_geojson: 'the GeoJSON copy (points_geojson)' };
  const KEEP_SUFFIX = ' (map only)';             // added to a kept map class whose name is also a reference class, so the two stay apart
  const TOP_CONFUSED = 3;               // confused class pairs shown in the summary
  const WIDE_FROM_CLASSES = 17;         // the whole report is portrait; only from this many classes do the matrices, too wide to read there, go on a landscape page
  const WIDE_FROM_COLUMNS = 6;          // the same for the adjudication table, by the number of interpreters
  const WHOLE_ROWS = 12;                // on paper a table of up to this many rows is never split between two pages
  const IDS_LINE = 80, IDS_WHOLE = 5;   // the list of the points left out: characters of point ids to a printed line, and the most lines of ids that are never split
  const TWO_FROM_ROWS = 6, TWO_MAX_LABEL = 18, TWO_MAX_ID = 12;   // on paper a list of points is set two points to a line from this many points, when class names and point ids are at most this long (characters)
  const SHEET = { size: 'A4', w: 210, h: 297, top: 17, right: 14, bottom: 16, left: 14 };   // millimetres
  const BARE = { edge: 3, foot: 7, lead: 3 };   // millimetres: the page margins in a browser that draws no margin boxes, and how much higher a page starts there (see runners)
  const INKS = { map: '#192a3d', interp: ['#2872fa', '#b45309', '#16794f', '#7c3aed', '#be185d', '#0e7490', '#4d7c0f', '#475569'] };   // eight interpreters get eight colours
  const GROUP = 'Remote Sensing & GIS research group, University of the Aegean';   // credit line of every page foot
  const DRAFT_WORD = 'Draft';          // watermark of a report built while warnings are still open
  const INCOMPLETE_WORD = 'Incomplete';   // watermark of a report built while an interpreter has points without a label; accepting the warnings does not remove it
  /* the map figure: the map and one panel per interpreter, in as many rows as give clearly larger panels */
  const FIG = {
    agree: '#2872fa', differ: '#b45309', none: '#8a98a8', ref: '#192a3d',   // point colours
    fade: 0.32,                        // opacity of the map behind the agreement points
    gap: 5, reserve: 96,               // millimetres: space between panels and rows; height kept for heading, legend strip, caption and one row of panel titles when it was not measured (see fitted)
    rowGain: 1.25,                     // one more row of panels only when it makes them at least this much larger
    besideSummary: 0.7, halfEmpty: 0.5,   // the figure goes on the sheet where the summary ends when its panels keep this share of their full size there (the second value when more than half of that sheet is empty)
    rowText: 16,                       // millimetres: the title and the count line of a row of panels (both wrap in a narrow panel), when not measured
    fitSpare: 3, minPanel: 40,         // millimetres: air left under the measured figure page; a panel is never made lower than this
    scaleShare: 0.3,                   // the scale bar is at most this share of a panel's width
    maxLegend: 24                      // class colours listed in the legend strip
  };
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const LIBS = [['geotiff.js', '2.1.3', 'MIT'], ['proj4js', '2.23.0', 'MIT'], ['Papa Parse', '5.7.2', 'MIT'], ['shpjs', '6.2.0', 'MIT'], ['sql.js', '1.17.0', 'MIT']];
  const CREDITS = [
    [/worldcover/i, '© ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium (CC BY 4.0)'],
    [/sentinel2_l2a_lesvos_demo/i, 'Contains modified Copernicus Sentinel data (2025)'],
    [/landsat9_c2l2_lesvos_demo/i, 'Landsat data courtesy of the U.S. Geological Survey']
  ];
  const REFS = [
    { k: 'cohen1960', a: 'Cohen, J.', y: 1960, t: 'A coefficient of agreement for nominal scales.', j: 'Educational and Psychological Measurement', v: '20(1), 37-46', d: '10.1177/001316446002000104' },
    { k: 'congalton2019', a: 'Congalton, R. G., & Green, K.', y: 2019, t: 'Assessing the accuracy of remotely sensed data: Principles and practices (3rd ed.).', j: '', v: 'CRC Press', d: '10.1201/9780429052729' },
    { k: 'olofsson2014', a: 'Olofsson, P., Foody, G. M., Herold, M., Stehman, S. V., Woodcock, C. E., & Wulder, M. A.', y: 2014, t: 'Good practices for estimating area and assessing accuracy of land change.', j: 'Remote Sensing of Environment', v: '148, 42-57', d: '10.1016/j.rse.2014.02.015' },
    { k: 'pontius2011', a: 'Pontius, R. G., Jr., & Millones, M.', y: 2011, t: 'Death to Kappa: Birth of quantity disagreement and allocation disagreement for accuracy assessment.', j: 'International Journal of Remote Sensing', v: '32(15), 4407-4429', d: '10.1080/01431161.2011.552923' },
    { k: 'stehman2009', a: 'Stehman, S. V.', y: 2009, t: 'Sampling designs for accuracy assessment of land cover.', j: 'International Journal of Remote Sensing', v: '30(20), 5243-5272', d: '10.1080/01431160903131000' },
    { k: 'stehman2014', a: 'Stehman, S. V.', y: 2014, t: 'Estimating area and map accuracy for stratified random sampling when the strata are different from the map classes.', j: 'International Journal of Remote Sensing', v: '35(13), 4923-4939', d: '10.1080/01431161.2014.930207' }
  ];

  const p2 = (n) => String(n).padStart(2, '0');
  /* only what a file system forbids is replaced; other scripts stay as they are */
  const safeName = (s) => String(s).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  const numSort = (list) => (list.every((c) => /^-?\d+(\.\d+)?$/.test(c)) ? list.slice().sort((a, b) => a - b) : list.slice().sort());
  const listText = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  /* a share of the map in words: one decimal, more only when it would read 100.0 */
  const shareText = (s) => { const t = (100 * s).toFixed(1); return (t !== '100.0' ? t : (100 * s).toFixed(2) !== '100.00' ? (100 * s).toFixed(2) : 'over 99.99') + ' %'; };

  /* interpreters who left points without a label: the labelling is not finished, so the report is marked Incomplete.
     labels: [{interp, rows: Map of {label}}], as the compare page holds them. */
  /* labels decided from those of the interpreters (Resolve disagreements, js/ai_judge.js): not one more interpreter, and not blind */
  const isDecided = (id) => /^decided-/i.test(id);
  const leftText = (inc) => inc.map((u) => (isDecided(u.id) ? u.id + ': ' + u.labelled + ' of ' + u.total + ' points decided' : u.id + ' labelled ' + u.labelled + ' of ' + u.total + ' points')).join('; ');
  function unfinished(labels) {
    return labels.map((L) => { const rows = Array.from(L.rows.values()), left = rows.filter((r) => !r.label).length; return { id: L.interp, total: rows.length, labelled: rows.length - left, left }; }).filter((x) => x.left > 0);
  }

  /* A stratum with fewer than A.MIN_STRATUM_N used points gives no variance estimate: the formulas of Olofsson et al. (2014,
     eq. 5 to 7 and 10) divide by n_h - 1. Every interval that draws on such a stratum is then not estimable. Overall accuracy,
     producer's accuracy, F1 and the area shares draw on every stratum. The user's accuracy of a class draws only on the strata
     whose map class counts as that class (outside them its terms are zero by design); in a simple random sample the one stratum
     is the whole map. The estimates stay as they are; standard error and interval are removed and marked noCi.
     Returns the keys of the strata that are too small. */
  function markNoCi(est, units, strat) {
    const small = est.strata.filter((s) => s.n < A.MIN_STRATUM_N).map((s) => s.key);
    if (!small.length) return [];
    const sm = new Set(small), mapIn = new Set();
    for (const u of units) if (sm.has(u.stratum)) mapIn.add(u.map);
    const off = (o) => { if (o && o.est != null) { o.noCi = true; o.se = null; o.lo = null; o.hi = null; } };
    off(est.overall);
    for (const c of est.perClass) { if (!strat || mapIn.has(c.name)) off(c.ua); off(c.pa); off(c.f1); off(c.refShare); }
    return small;
  }

  /* ================================================ model ================================================ */
  function build(inp) {
    const notes = {}, note = (k, t) => { (notes[k] = notes[k] || []).push(t); };
    const now = inp.now, iso = now.toISOString();
    /* the date in the head and in the file names is the date on the user's clock; the exact moment is given in UTC next to it */
    const dateText = now.getDate() + ' ' + MONTHS[now.getMonth()][0] + MONTHS[now.getMonth()].slice(1).toLowerCase() + ' ' + now.getFullYear();
    const localIso = now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate()), stampText = iso.slice(0, 10) + ' ' + iso.slice(11, 16) + ' UTC';
    const base = safeName(inp.map.stem || inp.map.name.replace(/\.[^.]+$/, ''));   // stem: a ready land cover map has no file name (the one of sample.html)
    const stem = (inp.synthetic ? 'SYNTHETIC_' : '') + (base ? base + '_' + localIso
      : 'POINT_VERIFICATION_' + iso.slice(0, 10) + '_' + iso.slice(11, 13) + iso.slice(14, 16));

    const strat = inp.design === 'strat';
    const SR = inp.sampling || null, recType = SR ? String((SR.obj.design || {}).type || '') : '';
    const systematic = recType === 'systematic' && !strat;
    const ok = inp.pts.filter((p) => p.status === 'ok'), ptById = new Map(inp.pts.map((p) => [p.id, p]));
    const at = {}; for (const p of ok) at[p.code] = (at[p.code] || 0) + 1;
    const codeLabel = (c) => (inp.codeNames[c] ? c + ' ' + inp.codeNames[c] : c);
    const keptName = (c) => { const n = inp.codeNames[c] || c; return inp.refClasses.includes(n) ? n + KEEP_SUFFIX : n; };
    const target = (c) => (inp.mapping[c] === KEEP ? keptName(c) : inp.mapping[c] === EXCLUDE || !inp.mapping[c] ? null : inp.mapping[c]);
    const classes = inp.refClasses.slice();
    for (const c of numSort(Object.keys(at))) { const t = target(c); if (t && !classes.includes(t)) classes.push(t); }

    /* class mapping as confirmed */
    const allCodes = new Set(Object.keys(at)); if (inp.areas) Object.keys(inp.areas.byCode).forEach((c) => allCodes.add(c));
    const areaTot = inp.areas ? Object.keys(inp.areas.byCode).filter((c) => inp.mapping[c] !== EXCLUDE).reduce((a, c) => a + inp.areas.byCode[c], 0) : null;
    const mapping = numSort(Array.from(allCodes)).map((c) => ({
      code: c, name: inp.codeNames[c] || '', colour: inp.map.palette[c] || '', points: at[c] || 0,
      choice: inp.mapping[c] || '', target: target(c),
      targetText: inp.mapping[c] === EXCLUDE ? 'excluded' : inp.mapping[c] === KEEP ? keptName(c) + ' (kept as its own class)' : inp.mapping[c] || 'not mapped (no points)',
      how: !inp.mapping[c] ? '' : (!at[c] && !(inp.reviewed || {})[c]) ? 'suggested by the page, not reviewed (no points in this class, so it changes no figure)' : ({ name: 'same name', record: 'same name, the code named in the sampling record, confirmed by the user', preset: 'code named by the ESA WorldCover preset, match confirmed by the user', suggested: 'suggested by the page (names differ), confirmed by the user', user: 'chosen by the user' }[inp.mapHow[c]] || ''),
      area: inp.areas && inp.areas.byCode[c] != null ? inp.areas.byCode[c] : null,
      share: inp.areas && inp.areas.byCode[c] != null && inp.mapping[c] !== EXCLUDE ? inp.areas.byCode[c] / areaTot : null
    }));
    const usedTargets = new Set(Object.keys(at).map(target).filter(Boolean));
    const merged = Array.from(usedTargets).map((t) => ({ target: t, codes: numSort(Object.keys(at).filter((c) => target(c) === t)) })).filter((m) => m.codes.length > 1);
    const refWithoutMap = inp.refClasses.filter((r) => !usedTargets.has(r));
    if (merged.length) note('mapping', 'Merged map classes: ' + merged.map((m) => m.codes.map(codeLabel).join(' + ') + ' count as ' + m.target).join('; ') + '.');
    if (refWithoutMap.length) note('mapping', 'Reference classes with no map class at the points: ' + refWithoutMap.join(', ') + '. Every point with such a label counts as a map error, and the user\'s accuracy of these classes cannot be given.');
    if (inp.namesFrom) note('mapping', 'Names of the map codes: ' + inp.namesFrom + '.' + (Object.keys(inp.nameSrc || {}).some((k) => inp.nameSrc[k] === 'preset') ? ' Preset names are an assumption about the map, not read from the file; the user confirmed the mapping that rests on them.' : ''));
    if (inp.overlapShare > 0 && inp.areas && inp.areas.unit !== 'typed' && !inp.areas.fromRecord) note('mapping', 'The polygons of the map overlap in places; overlapping ground is counted once for each polygon in the class areas.');

    /* interpreters */
    const nameOf = (c) => inp.codeNames[c] || c;
    const interpreters = inp.labels.map((L, k) => {
      const excl = { outside: [], nodata: [], nopolygon: [], excludedClass: [], unlabelled: [], unclear: [] }, units = [];
      for (const r of L.rows.values()) {
        const p = ptById.get(r.id);
        if (!p || p.status === 'outside') excl.outside.push(r.id);
        else if (p.status === 'nodata') excl.nodata.push(r.id);
        else if (p.status === 'nopolygon') excl.nopolygon.push(r.id);
        else if (!target(p.code)) excl.excludedClass.push(r.id);
        else if (!r.label) excl.unlabelled.push(r.id);
        else if (L.isUnclear(r.label)) excl.unclear.push(r.id);
        else units.push({ id: r.id, stratum: strat ? p.code : 'all', map: target(p.code), ref: r.label, conf: r.confidence });
      }
      const key = 'interp-' + k;
      const weights = {}, present = new Set(units.map((u) => u.stratum));
      let dropped = [];
      if (strat) {
        for (const h of present) weights[h] = inp.areas.byCode[h];
        dropped = Object.keys(inp.areas.byCode).filter((c) => !present.has(c) && inp.mapping[c] !== EXCLUDE && inp.areas.byCode[c] > 0)
          .map((c) => ({ code: c, share: inp.areas.byCode[c] / areaTot }));
        if (dropped.length) note(key, 'Map classes with no usable reference point for this interpreter: ' + numSort(dropped.map((d) => d.code)).map((c) => codeLabel(c) + ' (' + (100 * dropped.find((d) => d.code === c).share).toFixed(2) + ' % of the map)').join(', ') + '. They are left out; the estimates describe the rest of the map.');
      } else weights.all = 1;
      const est = units.length ? A.estimate(units, weights, classes) : null;
      const thin = est ? markNoCi(est, units, strat) : [];
      if (thin.length && strat) note(key, 'Map classes with one reference point: ' + numSort(thin).map(codeLabel).join(', ') + '. One point gives no variance (the formulas divide by n - 1), so the confidence intervals that draw on these classes, the overall one included, are given as not estimable.');
      else if (thin.length) note(key, 'Only one point is used, so no confidence interval can be estimated.');
      const usedArea = strat ? Object.keys(weights).reduce((a, h) => a + weights[h], 0) : null;
      /* why an interval is missing, and how much of the map the estimates describe: one short line each, printed next to the numbers */
      const ciWhy = !thin.length ? '' : strat ? 'Confidence interval not estimable: map ' + (thin.length === 1 ? 'class ' : 'classes ') + listText(numSort(thin).map(nameOf)) + (thin.length === 1 ? ' has' : ' have') + ' only 1 labelled point, and every map class needs at least ' + A.MIN_STRATUM_N + '.'
        : 'Confidence interval not estimable: only 1 point is used, and at least ' + A.MIN_STRATUM_N + ' are needed.';
      /* an interval of zero width is no certainty: every point agreed with the map (or none did) in each map class */
      const zeroWhy = est && !est.overall.noCi && est.overall.se != null && est.overall.se < 1e-12 ? 'Zero-width interval: ' + (strat ? 'in every map class the labelled points all agreed with the map, or all disagreed' : 'the labelled points all agreed with the map, or all disagreed') + '. This is not certainty; more points are needed.' : '';
      const cover = strat && est && areaTot > 0 ? { share: usedArea / areaTot, dropped: numSort(dropped.map((d) => d.code)).map((c) => ({ code: c, name: nameOf(c), share: dropped.find((d) => d.code === c).share })) } : null;
      const coverText = cover && cover.dropped.length ? 'Covers ' + shareText(cover.share) + ' of the map: map ' + (cover.dropped.length === 1 ? 'class ' : 'classes ') + listText(cover.dropped.map((d) => d.name)) + (cover.dropped.length === 1 ? ' has' : ' have') + ' no labelled points.' : '';
      const byConf = ['low', 'medium', 'high'].map((lv) => { const u = units.filter((x) => x.conf === lv), c = u.filter((x) => x.map === x.ref).length; return { level: lv, n: u.length, correct: c, share: u.length ? c / u.length : null }; });
      const noConf = units.filter((x) => !['low', 'medium', 'high'].includes(x.conf)).length;
      if (noConf && !isDecided(L.interp)) note(key, noConf + ' labels carry no confidence level and are missing from the table by confidence.');
      const nx = Object.keys(excl).reduce((a, r) => a + excl[r].length, 0);
      if (nx) note(key, nx + ' of ' + L.rows.size + ' points are left out for this interpreter; the reasons and point ids are in "Data and provenance".');
      const repl = replacements(L, inp, ptById);
      if (repl && repl.notUsed) note(key, repl.notUsed + (repl.notUsed === 1 ? ' spare point was' : ' spare points were') + ' given back when the point it replaced got a class. ' + (repl.notUsed === 1 ? 'Its label is' : 'Their labels are') + ' in the labels file, marked as not used, and count nowhere in this report.');
      return { key, id: L.interp, decided: isDecided(L.interp), ink: INKS.interp[k % INKS.interp.length], file: L.file, record: L.record, total: L.rows.size, excl, units, est, usedArea, byConf, noConf, dropped, repl, thin, ciWhy, zeroWhy, cover, coverText };
    });
    /* labelling not finished: the report is marked Incomplete whatever the user accepts */
    const incomplete = unfinished(inp.labels);
    for (const u of incomplete) note('summary', leftText([u]) + '; ' + u.left + (u.left === 1 ? ' has' : ' have') + ' no label yet. The labelling is not finished, so this report is marked ' + INCOMPLETE_WORD + '.');
    const mark = incomplete.length ? INCOMPLETE_WORD : inp.draft ? DRAFT_WORD : '';

    /* most confused pairs: map class i, reference class j, i != j */
    const pair = new Map();
    interpreters.forEach((I) => { if (!I.est) return; I.est.counts.forEach((row, i) => row.forEach((n, j) => { if (i === j || !n) return; const k = classes[i] + '\u0000' + classes[j]; if (!pair.has(k)) pair.set(k, { map: classes[i], ref: classes[j], by: {}, total: 0 }); const q = pair.get(k); q.by[I.id] = n; q.total += n; })); });
    const confused = Array.from(pair.values()).sort((a, b) => b.total - a.total || (a.map + a.ref < b.map + b.ref ? -1 : 1)).slice(0, TOP_CONFUSED);

    /* agreement between interpreters, pair by pair. Decided labels are left out: they are built from the labels they would be compared with */
    const agreement = [];
    for (let a = 0; a < inp.labels.length; a++) for (let b = a + 1; b < inp.labels.length; b++) {
      if (interpreters[a].decided || interpreters[b].decided) continue;
      const LA = inp.labels[a], LB = inp.labels[b], pairs = [], disagree = [], missing = [];
      let common = 0;
      for (const ra of LA.rows.values()) {
        const rb = LB.rows.get(ra.id); if (!rb) continue; common++;
        const ca = ra.label && !LA.isUnclear(ra.label), cb = rb.label && !LB.isUnclear(rb.label);
        if (ca && cb) { pairs.push([ra.label, rb.label]); if (ra.label !== rb.label) disagree.push({ id: ra.id, a: ra.label, b: rb.label, ca: ra.confidence, cb: rb.confidence }); }
        else missing.push({ id: ra.id, a: ra.label || '', b: rb.label || '', ca: ra.confidence, cb: rb.confidence });
      }
      const byId = (x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
      agreement.push({ a: LA.interp, b: LB.interp, inkA: interpreters[a].ink, inkB: interpreters[b].ink, common, stat: A.agreement(pairs, inp.refClasses), disagree: disagree.sort(byId), missing: missing.sort(byId) });
    }
    if (agreement.some((g) => g.missing.length)) note('agreement', 'Points where one of the two interpreters gave no class (no label, or ' + UNCLEAR + ') are left out of the agreement figures and listed separately.');

    /* credits for data the report recognises */
    const credits = [];
    const names = [inp.map.name].concat(inp.labels.map((L) => (L.record ? L.record.obj.project.raster.name : '')));
    const creditKey = (t) => String(t).replace(/^(\(c\)|©)\s*/i, '').replace(/\s*\(from the metadata of the file\)$/, '').toLowerCase();
    if (inp.map.fileCredit) credits.push({ what: inp.map.name, text: inp.map.fileCredit + ' (from the metadata of the file)' });
    if (inp.map.sourceCredit) credits.push({ what: inp.map.name, text: inp.map.sourceCredit });   // a ready land cover map (js/landcover.js)
    for (const nm of names) for (const [re, text] of CREDITS) if (nm && !(nm === inp.map.name && inp.map.sourceCredit) && re.test(nm) && !credits.some((c) => creditKey(c.text) === creditKey(text))) credits.push({ what: nm, text });
    /* an image found with "Find imagery" carries its own credit line, and a checksum of its pixels: interpreters who saw
       different pixels for the same project are named in the notes */
    const srcs = inp.labels.map((L) => (L.record && L.record.obj.project && L.record.obj.project.raster ? L.record.obj.project.raster : null));
    srcs.forEach((r) => { if (r && r.source && r.source.credit && !credits.some((c) => creditKey(c.text) === creditKey(r.source.credit))) credits.push({ what: r.name, text: r.source.credit }); });
    srcs.forEach((r) => { const e = r && r.source && r.source.elevation; if (e && e.credit && !credits.some((c) => creditKey(c.text) === creditKey(e.credit))) credits.push({ what: r.name, text: e.credit }); });   // js/elevation.js
    srcs.forEach((r) => { const s = r && r.composite && r.composite.satellite; if (s && s.credit && !credits.some((c) => creditKey(c.text) === creditKey(s.credit))) credits.push({ what: r.name, text: s.credit }); });   // satellite bands added to an image (js/composite.js)
    const shas = srcs.map((r) => (r && (r.content_sha256 || (r.composite && r.composite.satellite_sha256))) || '').filter(Boolean);
    if (new Set(shas).size > 1) note('provenance', 'The interpreters did not all see the same image: the checksums of the pixels in their records differ.');

    if (inp.overlaps) note('provenance', inp.overlaps + (inp.overlaps === 1 ? ' point lies' : ' points lie') + ' on overlapping polygons; the first polygon found gives the class.');
    if (inp.areas && inp.areas.approximate) note('provenance', 'The class areas are an approximation: ' + inp.areas.how);
    for (const w of inp.warnings || []) note('checks', w.g + ': ' + w.t + (w.d ? ' (' + w.d + ')' : ''));

    /* the sampling record, when one was given */
    let sampling = null;
    if (SR) {
      const o = SR.obj, d = o.design || {}, same = (strat && recType === 'stratified-random') || (!strat && (recType === 'simple-random' || recType === 'systematic'));
      sampling = { file: SR.file, points: SR.points || null, obj: o, type: recType, typeText: DESIGN_NAMES[recType] || recType || 'not stated', allocation: d.allocation || null,
        mapMatch: SR.mapMatch || 'unknown', ids: SR.ids || null, strataMismatch: SR.strataMismatch || 0, pointsFile: SR.pointsFile || null, pointsKnown: SR.pointsKnown || [], interpPoints: SR.interpPoints || [], designFollowed: same, areasFromRecord: !!(strat && inp.areas && inp.areas.fromRecord),
        strata: Array.isArray(o.strata) ? o.strata.filter((t) => t && typeof t === 'object') : [], notes: Array.isArray(o.notes) ? o.notes.map(String) : [] };
      if (!same) note('provenance', 'The sampling record says the design was ' + sampling.typeText + '; this report was computed as ' + (strat ? 'stratified random by map class' : 'simple random') + ', as chosen by the user.');
      if (systematic) note('provenance', 'The points lie on a systematic grid (sampling record). They were counted with the simple random estimators; see "Methods and references".');
      if (sampling.mapMatch === 'different') note('provenance', 'The sampling record was made from a map file with another SHA-256 than the map of this report.');
      if (sampling.ids && (sampling.ids.missing || sampling.ids.extra)) note('provenance', 'Point ids of the sample and of the labels do not match fully. Sample points without a label: ' + sampling.ids.missing + '. Labelled points that are not in the sample: ' + sampling.ids.extra + '.');
      const offPts = sampling.interpPoints.filter((x) => x.match === 'different').map((x) => x.interp);
      if (offPts.length) note('provenance', 'The points file labelled by ' + offPts.join(', ') + ' is none of the points files named in the sampling record (other SHA-256).');
      if (sampling.pointsFile && sampling.pointsFile.match === 'different') note('provenance', 'The sample points file ' + sampling.pointsFile.name + ' has another SHA-256 than ' + POINTS_FILES[sampling.pointsFile.field] + ' in the sampling record.');
      if (sampling.strataMismatch) note('provenance', 'Labelled points that lie on another map class than the stratum the sample points file gives them: ' + sampling.strataMismatch + '.');
    }
    const figure = figureModel(inp, interpreters, target);
    if (figure && figure.outside) note('figure', figure.outside + (figure.outside === 1 ? ' reference point lies' : ' reference points lie') + ' outside the extent of the map and ' + (figure.outside === 1 ? 'is' : 'are') + ' not drawn.');
    if (figure && !figure.png) note('figure', 'The map itself is not drawn: ' + figure.why);

    const first = interpreters[0];
    return {
      meta: {
        app: PV.APP, version: PV.VERSION, repo: PV.REPO, generated: iso, dateText, timeText: iso.slice(11, 16) + ' UTC', stampText, stem, synthetic: !!inp.synthetic, draft: !!inp.draft, warnCount: (inp.warnings || []).length,
        incomplete, mark,
        group: GROUP, credit: PV.APP + ' ' + PV.VERSION + ', ' + GROUP,
        kind: 'Accuracy assessment report', title: inp.map.name + ' against reference labels',
        identity: inp.map.name + ' · ' + interpreters.map((I) => I.id).join(', ') + ' · ' + dateText + (mark ? ' · ' + mark : ''),
        keywords: ['accuracy assessment', 'confusion matrix', inp.map.name, iso.slice(0, 10)].concat(interpreters.map((I) => I.id))
      },
      map: inp.map, pointsCrs: inp.pointsCrs, swap: inp.swap, nPoints: inp.pts.length, nOnMap: ok.length,
      design: { key: inp.design, strat, systematic, recorded: recType || null,
        label: strat ? 'Stratified random by map class' : systematic ? 'Systematic, counted as simple random' : 'Simple random, or unknown',
        text: strat ? 'Each map class is a stratum and is weighted by its share of the map area.' : systematic ? 'Points on a systematic grid; every point counts the same (sample-count estimators).' : 'Every point counts the same (sample-count estimators).' },
      sampling, figure,
      areas: inp.areas, areaTot, classes, refClasses: inp.refClasses, recordClasses: inp.recordClasses, mapping, merged, refWithoutMap,
      interpreters, confused, agreement, credits, notes, wide: classes.length >= WIDE_FROM_CLASSES,
      pointStatus: { outside: inp.pts.filter((p) => p.status === 'outside').map((p) => p.id), nodata: inp.pts.filter((p) => p.status === 'nodata').map((p) => p.id), nopolygon: inp.pts.filter((p) => p.status === 'nopolygon').map((p) => p.id) },
      hasFirst: !!(first && first.est),
      adjudication: inp.adjudication || null
    };
  }

  /* spare points that replaced unclear points, per map class: points replaced, points still Unclear without a spare
     point, and spare points left (only with the full points file of the sample, which says where the spare points are, and
     the project record, which lists the spare points outside the raster or on NoData that could not be used).
     null when the interpreter did not use spare points this way. The class of a point is its stratum in the points
     file, or else the map class read at the point. */
  function replacements(L, inp, ptById) {
    const rows = Array.from(L.rows.values()), mode = L.record && L.record.obj && L.record.obj.points ? L.record.obj.points.spare_mode : null;
    const n = rows.filter((r) => r.replaces).length, notUsed = L.notUsed ? L.notUsed.size : 0;
    if (!n && !notUsed && mode !== 'replace unclear') return null;
    const SP = inp.samplePoints || null, pts = L.record && L.record.obj && L.record.obj.points ? L.record.obj.points : {}, canLeft = !!(SP && L.record);
    const skip = new Set([].concat(pts.outside_raster || [], pts.on_nodata || []).map(String));
    const codeOf = (id) => { const q = SP && SP.get(id); if (q && q.stratum) return q.stratum; const p = ptById.get(id); return p && p.status === 'ok' ? String(p.code) : ''; };
    const replaced = new Set(rows.filter((r) => r.replaces).map((r) => r.replaces)), by = {};
    const row = (c) => (by[c] = by[c] || { code: c, replaced: 0, unclear: 0, left: canLeft ? 0 : null });
    for (const r of rows) {
      if (r.replaces) row(codeOf(r.replaces)).replaced++;
      if (r.label && L.isUnclear(r.label) && !replaced.has(r.id)) row(codeOf(r.id)).unclear++;
    }
    if (canLeft) for (const [id, q] of SP) if (q.backup && !L.rows.has(id) && !skip.has(id)) row(q.stratum).left++;
    const list = numSort(Object.keys(by)).map((c) => by[c]);
    return { rows: list, n, notUsed, withPoints: !!SP, withRecord: !!L.record, total: { replaced: n, unclear: list.reduce((a, x) => a + x.unclear, 0), left: canLeft ? list.reduce((a, x) => a + x.left, 0) : null } };
  }
  const DESIGN_NAMES = { 'simple-random': 'simple random', 'stratified-random': 'stratified random', systematic: 'systematic' };
  const DEG_M = Math.PI / 180 * 6371007.181;      // metres in one degree of a great circle, for the scale bar of a map in degrees
  /* the largest round length (1, 2 or 5 times a power of ten) that is not longer than max */
  function niceLength(max) {
    if (!(max > 0)) return 0;
    const p = Math.pow(10, Math.floor(Math.log10(max)));
    return (max >= 5 * p ? 5 : max >= 2 * p ? 2 : 1) * p;
  }
  const lengthText = (m) => (m >= 1000 ? (+(m / 1000).toPrecision(3)) + ' km' : (+m.toPrecision(3)) + ' m');
  /* what the map figure needs: where every point falls on the picture, and how map and interpreter compare there */
  function figureModel(inp, interpreters, target) {
    const F = inp.figure; if (!F || !F.bbox) return null;
    const b = F.bbox, w = b[2] - b[0], h = b[3] - b[1]; if (!(w > 0 && h > 0)) return null;
    const deg = !!(inp.map.crs && inp.map.crs.units === 'degree');
    const k = deg ? Math.cos((b[1] + b[3]) / 2 * Math.PI / 180) : 1;
    const widthM = deg ? w * k * DEG_M : w;
    const pos = new Map();
    for (const p of inp.pts) if (Number.isFinite(p.mx) && Number.isFinite(p.my) && p.mx >= b[0] && p.mx <= b[2] && p.my >= b[1] && p.my <= b[3]) pos.set(p.id, [(p.mx - b[0]) / w, (b[3] - p.my) / h]);
    const panels = [{ key: 'map', letter: 'a', title: 'Classified map, all reference points', ink: INKS.map, faded: false, pts: Array.from(pos.values()).map((q) => [q[0], q[1], 'ref']), counts: { ref: pos.size } }];
    interpreters.forEach((I, i) => {
      const pts = [], counts = { agree: 0, differ: 0, none: 0 };
      const put = (id, st) => { const q = pos.get(id); if (!q) return; pts.push([q[0], q[1], st]); counts[st]++; };
      for (const kx of Object.keys(I.excl)) for (const id of I.excl[kx]) put(id, 'none');
      for (const u of I.units) put(u.id, u.map === u.ref ? 'agree' : 'differ');
      const rank = { none: 0, agree: 1, differ: 2 };
      pts.sort((x, y) => rank[x[2]] - rank[y[2]]);          // disagreements are drawn last, on top
      panels.push({ key: I.key, letter: i < 25 ? String.fromCharCode(98 + i) : 'z' + (i - 24), title: 'Map against ' + I.id, ink: I.ink, faded: true, pts, counts });
    });
    const scaleM = niceLength(widthM * FIG.scaleShare);
    const png = typeof F.png === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(F.png) ? F.png : null;
    return {
      png, why: png ? '' : (F.why || 'the picture could not be made.'), source: F.source || '', colours: F.colours || '', px: F.px || null,
      aspect: (w * k) / h, deg, widthM, scaleM, scaleShare: scaleM / widthM, scaleText: lengthText(scaleM),
      legend: (F.legend || []).slice(), panels, outside: inp.pts.length - pos.size, nDrawn: pos.size
    };
  }

  /* ================================================ tables as CSV ================================================ */
  const cell = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  /* one long table: table, interpreter, row, column, value. Blank value = not available. */
  function tableRows(M) {
    const R = [], add = (t, i, r, c, v) => R.push([t, i, r, c, v == null || (typeof v === 'number' && !Number.isFinite(v)) ? '' : v]);
    add('meta', '', 'tool', 'name', M.meta.app); add('meta', '', 'tool', 'version', M.meta.version); add('meta', '', 'report', 'generated_utc', M.meta.generated);
    add('meta', '', 'report', 'synthetic', M.meta.synthetic ? 'yes' : 'no'); add('meta', '', 'map', 'file', M.map.name); add('meta', '', 'map', 'sha256', M.map.sha256 || '');
    add('meta', '', 'design', 'sampling', M.design.key); add('meta', '', 'ci', 'z', A.Z95);
    add('meta', '', 'report', 'draft', M.meta.draft ? 'yes' : 'no'); add('meta', '', 'report', 'incomplete', M.meta.incomplete.length ? 'yes' : 'no');
    if (M.sampling) { add('meta', '', 'sampling_record', 'file', M.sampling.file.name); add('meta', '', 'sampling_record', 'sha256', M.sampling.file.sha256); add('meta', '', 'sampling_record', 'design', M.sampling.type); add('meta', '', 'sampling_record', 'seed', M.sampling.obj.seed); add('meta', '', 'sampling_record', 'areas_used', M.sampling.areasFromRecord ? 'yes' : 'no'); }
    for (const m of M.mapping) { add('mapping', '', m.code, 'name', m.name); add('mapping', '', m.code, 'reference_class', m.choice === EXCLUDE ? 'excluded' : m.target || ''); add('mapping', '', m.code, 'points', m.points); add('mapping', '', m.code, 'area', m.area); add('mapping', '', m.code, 'share', m.share); }
    for (const I of M.interpreters) {
      add('points', I.id, 'all', 'in_file', I.total); add('points', I.id, 'all', 'used', I.units.length);
      for (const k of Object.keys(I.excl)) add('points', I.id, 'left_out', k, I.excl[k].length);
      if (I.repl) for (const x of I.repl.rows) { add('spare_points', I.id, x.code, 'replaced', x.replaced); add('spare_points', I.id, x.code, 'unclear_without_spare', x.unclear); add('spare_points', I.id, x.code, 'spares_left', x.left); }
      if (!I.est) continue;
      const E = I.est, C = E.classes;
      for (const s of E.strata) { add('strata', I.id, s.key, 'weight', s.W); add('strata', I.id, s.key, 'n', s.n); }
      C.forEach((ri, i) => C.forEach((cj, j) => { add('confusion_counts', I.id, ri, cj, E.counts[i][j]); if (M.design.strat) add('confusion_area_proportion', I.id, ri, cj, E.prop[i][j]); }));
      /* a figure whose interval is not estimable keeps its estimate; standard error and interval stay blank and a row says why */
      const put = (t, r, nm, o) => { add(t, I.id, r, nm, o.est); add(t, I.id, r, nm + '_se', o.se); add(t, I.id, r, nm + '_lo', o.lo); add(t, I.id, r, nm + '_hi', o.hi); if (o.noCi) add(t, I.id, r, nm + '_ci', 'not estimable'); };
      put('overall', 'overall', 'oa', E.overall); add('overall', I.id, 'overall', 'n', E.n);
      if (I.cover) add('overall', I.id, 'overall', 'map_share_used', I.cover.share);
      add('overall', I.id, 'overall', 'kappa', E.kappa.est);
      if (!M.design.strat) { add('overall', I.id, 'overall', 'kappa_se', E.kappa.se); add('overall', I.id, 'overall', 'kappa_lo', E.kappa.lo); add('overall', I.id, 'overall', 'kappa_hi', E.kappa.hi); }
      for (const c of E.perClass) {
        add('accuracy', I.id, c.name, 'n_map', c.nMap); add('accuracy', I.id, c.name, 'n_ref', c.nRef);
        put('accuracy', c.name, 'ua', c.ua); put('accuracy', c.name, 'pa', c.pa); put('accuracy', c.name, 'f1', c.f1);
        if (M.design.strat) {
          const sc = (v) => (v == null ? null : v * I.usedArea);
          add('area', I.id, c.name, 'map_share', c.mapShare); put('area', c.name, 'share', c.refShare);
          add('area', I.id, c.name, 'area', sc(c.refShare.est)); add('area', I.id, c.name, 'area_se', sc(c.refShare.se));
          add('area', I.id, c.name, 'area_lo', sc(c.refShare.lo)); add('area', I.id, c.name, 'area_hi', sc(c.refShare.hi));
          if (c.refShare.noCi) add('area', I.id, c.name, 'area_ci', 'not estimable');
        }
      }
      for (const b of I.byConf) { add('confidence', I.id, b.level, 'n', b.n); add('confidence', I.id, b.level, 'correct', b.correct); add('confidence', I.id, b.level, 'share', b.share); }
    }
    for (const g of M.agreement) {
      const id = g.a + '|' + g.b, s = g.stat;
      add('agreement', id, 'all', 'common_points', g.common); add('agreement', id, 'all', 'n', s.n); add('agreement', id, 'all', 'agree', s.agree); add('agreement', id, 'all', 'percent', s.percent);
      add('agreement', id, 'all', 'kappa', s.kappa.est); add('agreement', id, 'all', 'kappa_se', s.kappa.se); add('agreement', id, 'all', 'kappa_lo', s.kappa.lo); add('agreement', id, 'all', 'kappa_hi', s.kappa.hi);
      M.refClasses.forEach((ri, i) => M.refClasses.forEach((cj, j) => add('disagreement_matrix', id, ri, cj, s.matrix[i][j])));
    }
    return R;
  }
  const tablesCsv = (M) => [['table', 'interpreter', 'row', 'column', 'value']].concat(tableRows(M)).map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  function disagreementsCsv(M) {
    const R = [['point_id', 'interpreter_a', 'label_a', 'confidence_a', 'interpreter_b', 'label_b', 'confidence_b', 'kind']];
    for (const g of M.agreement) {
      for (const d of g.disagree) R.push([d.id, g.a, d.a, d.ca, g.b, d.b, d.cb, 'different class']);
      for (const d of g.missing) R.push([d.id, g.a, d.a, d.ca, g.b, d.b, d.cb, 'one side gave no class']);
    }
    return R.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  /* ================================================ HTML ================================================ */
  const NA = '<span class="na">n/a</span>';
  const pc = (x, d) => (x == null || !Number.isFinite(x) ? NA : (100 * x).toFixed(d == null ? 1 : d));
  const pcCi = (o) => (o.est == null ? NA : pc(o.est) + (o.noCi ? ' <span class="ci ne">(not estimable)</span>' : o.lo == null ? '' : ' <span class="ci">(' + pc(o.lo) + ' to ' + pc(o.hi) + ')</span>'));
  /* the overall accuracy with its interval, or the word that it cannot be estimated */
  const oaCi = (o, long) => (o.noCi ? (long ? '95 % confidence interval' : '95 % CI') + ' not estimable' : (long ? '95 % confidence interval ' : '95 % CI ') + pc(o.lo) + ' to ' + pc(o.hi));
  const f3 = (x) => (x == null || !Number.isFinite(x) ? NA : x.toFixed(3));
  const sizeText = (b) => (b == null ? NA : b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : b >= 1e3 ? (b / 1e3).toFixed(1) + ' kB' : b + ' B');
  /* text for a CSS content string inside a <style> element: everything but plain letters, digits and a few signs goes in as a CSS escape,
     so a file name or an interpreter id can never close the string or the style element */
  const cssStr = (s) => '"' + String(s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/[^\p{L}\p{N} .,:;()\u00b7_+-]/gu, (c) => '\\' + c.codePointAt(0).toString(16) + ' ') + '"';
  const crsShort = (c) => (c.code ? 'EPSG:' + c.code : c.name && c.name !== 'Custom system' ? c.name : 'a custom system');
  /* the raster of a record in one line; an image found with "Find imagery" names its collection, scene, date, provider and grid */
  function imageryText(r) {
    if (r.composite && r.composite.satellite) return compositeText(r);
    const s = r.source, el = s && s.elevation;               // elevation added to the image (js/elevation.js)
    if (!s || s.kind !== 'stac') return r.name;
    const d = s.datetime ? new Date(s.datetime).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
    const px = (v) => (String((s.grid && s.grid.crs) || '') === 'EPSG:4326' ? +(v * 3600).toPrecision(3) + '″' : +(+v).toPrecision(6) + ' m');
    const coarse = (s.bands || []).filter((b) => b.native_pixel > s.grid.pixel * (1 + 1e-9));
    const tiles = s.mosaic && PV.vraster && PV.vraster.tilesText ? PV.vraster.tilesText(s) : '';   // an image of several tiles: each with its date (js/vraster.js)
    return [s.title || s.collection, tiles ? 'tiles ' + tiles : 'item ' + s.item, tiles ? '' : d, s.provider].filter(Boolean).join(', ') + '; ' + (s.bands || []).length + ' bands at ' + px(s.grid.pixel) +
      (coarse.length ? ', ' + px(coarse[0].native_pixel) + ' bands by ' + (s.resampling === 'bilinear' ? 'bilinear' : 'nearest') : '') + (el ? '; with elevation from ' + el.title + (el.version ? ' v' + el.version : '') + (el.experimental ? ' (experimental)' : '') + ', ' + el.model + ', ' + el.native_pixel_m + ' m by ' + el.resampling + ', bands ' + (el.bands || []).map((b) => b.name).join(', ') : '') + (r.content_sha256 ? '; pixel checksum ' + String(r.content_sha256).slice(0, 12) : '');
  }
  /* views an interpreter changed at a point, and the reference imagery next to the image (js/columns.js, js/refimagery.js) */
  /* counted again from the list per point: a record of 0.5.0 also lists points whose views only stood in another order. A
     point where a column was only closed had no other view on screen, so it is counted on its own */
  const viewsSeen = (o) => {
    const v = o.views_seen, own = (v && v.project) || [], num = (n) => '<span class="num">' + esc(n) + '</span> ' + (n === 1 ? 'point' : 'points'); if (!v || o.ai) return '';
    let more = v.points_changed, less = 0;
    if (v.per_point && typeof v.per_point === 'object') {
      const L = Object.values(v.per_point), within = L.filter((l) => Array.isArray(l) && l.every((k) => own.includes(k)));
      more = L.length - within.length; less = within.filter((l) => l.length < own.length).length;
    }
    return (more ? '; other views on screen at ' + num(more) : '') + (less ? '; only some of the project\'s views at ' + num(less) : '') || '; the interpreter could change them and did not';
  };
  function refSeen(o) {
    const e = o.reference_imagery; if (!e || o.ai) return '';
    const d = (e.dates || []).slice().sort(), n = e.points_shown || 0;
    return '<tr><td>Reference imagery</td><td>' + (n ? esc(e.service) + ' next to the image at <span class="num">' + esc(n) + '</span> ' + (n === 1 ? 'point' : 'points') + (d.length ? ', captured ' + esc(d[0]) + (d.length > 1 ? ' to ' + esc(d[d.length - 1]) : '') : '') + '. ' + esc(e.credit) : esc(e.service) + ': offered, on screen at no labelled point') + '</td></tr>';
  }
  /* the user's image with bands of a satellite image added on its grid (js/composite.js) */
  function compositeText(r) {
    const c = r.composite, s = c.satellite, g = c.target_grid || {}, deg = g.crs && g.crs.units === 'degree';
    const px = (v, d) => (d ? +(v * 3600).toPrecision(3) + '″' : v < 1 ? +(v * 100).toPrecision(2) + ' cm' : +(+v).toPrecision(6) + ' m');
    const d = s.datetime ? new Date(s.datetime).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
    const sp = Array.from(new Set((s.bands || []).map((b) => b.native_pixel))).map((v) => px(v, String(s.crs) === 'EPSG:4326')).join(' and ');
    return ((c.base && c.base.name) || r.name) + ' with ' + (s.bands || []).length + ' bands of ' + [s.title || s.collection, 'item ' + s.item, d, s.provider].filter(Boolean).join(', ') + ' added: ' +
      (s.bands || []).map((b) => String(b.name).replace(/^RedEdge(\d)$/, 'Red edge $1').replace(/^SWIR(\d)$/, 'SWIR $1')).join(', ') + ' (' + sp + ' pixels), resampled by ' + c.resampling + ' onto the ' + px(Math.abs((g.pixel || [r.pixel])[0]), deg) + ' pixels of the image' +
      (c.satellite_sha256 ? '; satellite checksum ' + String(c.satellite_sha256).slice(0, 12) : '');
  }
  const crsText = (c) => (c ? esc(c.code ? PV.crs.label(c) + ' ' + c.name : c.name || 'Custom system') + ' <span class="src">' + esc(c.source) + '</span>' : NA);
  const sha = (s) => (s ? '<span class="sha">' + esc(s) + '</span>' : NA);
  const areaFmt = (M) => (M.areas && M.areas.unit === 'm2' ? { f: (v) => PV.haText(v), u: 'ha' } : { f: (v) => (+v).toLocaleString('en-US', { maximumSignificantDigits: 6 }), u: 'typed units' });

  const SYNTHETIC = 'Synthetic labels, for testing. Not a real accuracy assessment.';
  /* the foot of every page: the credit, then when the report was made and the advice */
  const footText = (M) => cssStr(M.meta.credit) + ' "\\A " ' + cssStr('Generated ' + M.meta.stampText + ' · Check the inputs under Data and provenance before citing.');
  /* paper: the print rules switched on for good, to measure the printed layout in a hidden frame (see fitted) */
  function css(M, paper) {
    const head = '8pt -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif';
    const mb = (pos, content, extra) => '@' + pos + '{content:' + content + ';font:' + head + ';color:#5f7186;' + (extra || '') + '}';
    const band = M.meta.synthetic ? mb('top-center', cssStr(SYNTHETIC), 'color:#975500;font-weight:700;') : '';
    const B = PV.brand, icon = B && DATA_PNG.test(B.icon) ? B.icon : '';
    /* the mark of the group opens the running head; the foot has two lines: the credit, then when it was made and the advice */
    const F = M.figure, cw = SHEET.w - SHEET.left - SHEET.right;
    const text = '@page{size:' + SHEET.size + ' portrait;margin:' + SHEET.top + 'mm ' + SHEET.right + 'mm ' + SHEET.bottom + 'mm ' + SHEET.left + 'mm;' +
      mb('top-left', cssStr(M.meta.kind), 'white-space:nowrap;' + (icon ? 'background:url(' + icon + ') no-repeat left center/9pt 9pt;padding-left:12pt;' : '')) + mb('top-right', cssStr(M.meta.identity), 'padding-left:6mm;') + band +
      mb('bottom-left', footText(M), 'white-space:pre;font-size:7.5pt;line-height:1.35;') +
      mb('bottom-right', '"Page " counter(page) " of " counter(pages)') + '}' +
      '@page:first{@top-left{content:none;background:none}@top-right{content:none}}' +
      '@page wide{size:' + SHEET.size + ' landscape}' + CSS +
      (icon ? '\n.rhi{display:inline-block;width:9pt;height:9pt;margin-right:3pt;vertical-align:-1.5pt;background:url(' + icon + ') center/contain no-repeat}' : '') +
      (F && F.png ? '\n.fp-img{background-image:url(' + F.png + ')}' : '') +
      (M.meta.mark ? '\n.wm{display:none}@media print{.wm{display:block;position:fixed;inset:0;z-index:-1;background:url("' + draftMark(false, M.meta.mark) + '") center/contain no-repeat}}' +
        '@media screen{section{background-image:url("' + draftMark(false, M.meta.mark) + '");background-repeat:repeat-y;background-position:center top;background-origin:content-box;background-size:' + cw + 'mm ' + (SHEET.h - SHEET.top - SHEET.bottom) + 'mm}' +
        'section.wide{background-image:url("' + draftMark(true, M.meta.mark) + '");background-size:' + (SHEET.h - SHEET.left - SHEET.right) + 'mm ' + (SHEET.w - SHEET.top - SHEET.bottom) + 'mm}}' : '') + (paper ? '' : runners(M, icon));
    return paper ? text.replace(/@media print\{/g, '@media all{').replace(/@media screen\{/g, '@media not all{') + '\nhtml{overflow:hidden}' : text;
  }
  /* The running head and foot for a browser that knows no margin boxes (Firefox). The browser says so itself (@supports), so nothing is
     drawn twice where the boxes work, also when a report saved in one browser is printed from another; a browser that does not know the
     question prints as it always did. The page margins become so small that the browser leaves out its own head (the title and
     "about:srcdoc"); the space comes back as padding that every page repeats, so the pages break where they would. The head and the
     foot are fixed boxes, which every page repeats too. The foot margin keeps room for the browser's own foot: only the browser
     knows the number of the page and of all pages. Under a padding the space above a heading is not dropped at the top of a page, as it
     is under a page margin: the space between two sections goes below the first one, and every page starts a little higher (lead,
     about the space above a small heading), so no page holds less than it should. The words are written by the style, so the text of
     the document is the same. */
  function runners(M, icon) {
    const e = BARE.edge, side = SHEET.left - e, top = SHEET.top - e - BARE.lead, low = SHEET.bottom - BARE.foot, syn = M.meta.synthetic;
    return '\n.pgm{display:none}@supports (not at-rule(@top-left)) and (box-decoration-break:clone){@page{margin:' + e + 'mm ' + e + 'mm ' + BARE.foot + 'mm}@media print{' +
      'body{padding:' + top + 'mm ' + side + 'mm ' + low + 'mm;box-decoration-break:clone}section + section{margin-top:0}section:not(:last-of-type){margin-bottom:9mm}#sec-summary{margin-top:' + BARE.lead + 'mm}.wm{inset:' + (top + BARE.lead) + 'mm ' + side + 'mm ' + low + 'mm}' +
      '.pgm{display:block;font-size:8pt;line-height:1.15;color:var(--muted)}.pgm i{font-style:normal}' +
      /* the head stands at the bottom of its box, on two lines at most: a printer that leaves 4 mm or more free makes the browser print its own
         head after all, and that one stays above this one; a warning about synthetic labels is the second line on the left */
      '.pgm .h,.pgm .band1{position:fixed;top:0;left:' + side + 'mm;right:' + side + 'mm;height:' + (SHEET.top - 2 * e) + 'mm;box-sizing:border-box;padding-bottom:1mm;display:flex;align-items:flex-end;justify-content:space-between;gap:6mm}' +
      '.pgm .h i::before{content:' + cssStr(M.meta.kind) + '}.pgm .h i{white-space:nowrap;' + (icon ? 'background:url(' + icon + ') no-repeat left center/9pt 9pt;padding-left:12pt' : '') + '}' +
      '.pgm .h b{font-weight:400;text-align:right;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden' + (syn ? ';max-width:' + (SHEET.w - 2 * SHEET.left - 92) + 'mm' : '') + '}.pgm .h b::before{content:' + cssStr(M.meta.identity) + '}' +
      /* the first page opens with the title of the report itself: a white strip lies over the head there */
      '.pgm .one{position:absolute;top:0;left:0;right:0;height:' + (SHEET.top - 2 * e) + 'mm;background:#fff;z-index:1}' +
      (syn ? '.pgm .h i{margin-bottom:1.15em}.pgm .band1{z-index:2;color:#975500;font-weight:700}.pgm .band1::before{content:' + cssStr(SYNTHETIC) + '}' : '') +
      /* centred: the browser writes the number of the page on the left and the date on the right, on some printers at the same height */
      '.pgm .f{position:fixed;bottom:1mm;left:' + side + 'mm;right:' + side + 'mm;font-size:7.5pt;line-height:1.35;white-space:pre-line;text-align:center}.pgm .f::before{content:' + footText(M) + '}}}';
  }
  /* whether this browser draws the margin boxes of a page: the page asks, to say the right thing about the browser's own head and foot */
  let boxes = null;
  function marginBoxes() {
    if (boxes == null) { try { const t = new CSSStyleSheet(); t.replaceSync('@page{@top-left{content:"a"}}'); boxes = !!(t.cssRules[0].cssRules && t.cssRules[0].cssRules.length); } catch (e) { boxes = true; } }
    return boxes;
  }
  const DATA_PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
  /* the watermark of a draft or an incomplete report: one faint word across the sheet, as an SVG picture that the section repeats
     down every page; a longer word gets a smaller font so it stays on the sheet */
  const draftMark = (wide, word) => { const w = word || DRAFT_WORD, fs = Math.min(wide ? 76 : 64, Math.floor((wide ? 300 : 230) / (0.56 * w.length)));
    return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + (wide ? '280 200' : '200 280') + '"><text x="' + (wide ? 140 : 100) + '" y="' + (wide ? 100 : 140) + '" transform="rotate(' + (wide ? '-30 140 100' : '-52 100 140') + ')" text-anchor="middle" dominant-baseline="middle" font-family="Segoe UI,Helvetica,Arial,sans-serif" font-size="' + fs + '" font-weight="700" fill="#192a3d" fill-opacity="0.07">' + w + '</text></svg>'); };
  const CSS = [
    ':root{--ink:#192a3d;--slate:#3A4F66;--muted:#5f7186;--faint:#8a98a8;--rule:#cfd8df;--mist:#e1e8ed;--haze:#f2f5f7;--aegean:#2872fa;--pass:#16794f;--passbg:#e6f4ee;--warn:#975500;--warnbg:#fff4e0;}',
    '*{box-sizing:border-box}',
    'html{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}',
    'body{margin:0;color:var(--slate);font:9.5pt/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}',
    'h1,h2,h3,h4{color:var(--ink);margin:0;line-height:1.2;break-after:avoid}',
    'h1{font-size:21pt;font-weight:700;letter-spacing:-.2pt;overflow-wrap:anywhere}h1.long{font-size:16pt}h1.vlong{font-size:13pt}',
    'h2{font-size:14pt;font-weight:650;margin-bottom:3mm;padding-bottom:1.5mm;border-bottom:1.2pt solid var(--ink)}',
    'h3{font-size:10.5pt;font-weight:650;margin:5mm 0 1.5mm}',
    'p{margin:0 0 2mm}a{color:inherit;text-decoration:none}',
    '.num,td.r,th.r{font-variant-numeric:tabular-nums}',
    '.kind{font-size:8.5pt;font-weight:700;letter-spacing:.06em;color:var(--muted)}',
    '.lab{font-size:7.5pt;font-weight:700;letter-spacing:.03em;color:var(--muted)}',
    '.na{color:var(--faint)}.ci{color:var(--muted);font-size:.9em;white-space:nowrap}.muted{color:var(--muted)}',
    '.src{font-size:7.5pt;color:var(--muted);border:.5pt solid var(--rule);border-radius:8pt;padding:0 4pt;white-space:nowrap}',
    '.sha{font:7pt/1.3 ui-monospace,Consolas,"Courier New",monospace;overflow-wrap:anywhere;color:var(--slate)}',
    '.wide{page:wide}',
    '.keep{break-inside:avoid}',
    '.first{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm;margin-bottom:2mm}',
    '.date{margin-left:auto;text-align:right;white-space:nowrap;font-size:9pt;color:var(--ink);font-weight:600}',
    '.inks{display:flex;gap:5mm;flex-wrap:wrap;margin:2.5mm 0 4mm;font-size:8.5pt}',
    '.inks i,.sw{display:inline-block;width:8pt;height:8pt;border-radius:1.5pt;margin-right:3pt;vertical-align:-1pt;border:.4pt solid rgba(0,0,0,.25)}',
    '.facts{display:grid;grid-template-columns:1.5fr 1fr 1fr;gap:0;border-top:1pt solid var(--ink);border-bottom:.5pt solid var(--rule);margin-bottom:5mm}',
    '.facts div{padding:2mm 3mm 2mm 0;border-bottom:.5pt solid var(--rule)}.facts div:nth-last-child(-n+3){border-bottom:0}',
    '.facts b{display:block;color:var(--ink);font-weight:600;overflow-wrap:break-word}',
    '.verdict{border-left:3pt solid var(--aegean);background:var(--haze);padding:3mm 4mm;margin-bottom:4mm}',
    '.verdict p{margin:0 0 1mm;font-size:10.5pt;color:var(--ink)}.verdict p:last-child{margin:0}',
    '.lim{color:var(--warn)}.verdict p.lim{font-size:9pt;color:var(--warn);margin-bottom:1.5mm}.ci.ne{color:var(--warn)}',
    '.state{border:.6pt solid #f0c87a;border-left:3pt solid var(--warn);background:var(--warnbg);color:var(--warn);padding:2mm 3mm;margin:0 0 4mm;font-size:9pt;break-inside:avoid}.state b{color:var(--warn)}',
    '.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(40mm,1fr));gap:3mm;margin-bottom:4mm}',
    '.tile{border:.6pt solid var(--rule);border-top:2.2pt solid var(--ink);padding:2.5mm 3mm;break-inside:avoid}',
    '.tile .v{font-size:17pt;font-weight:700;color:var(--ink);line-height:1.15;font-variant-numeric:tabular-nums}.tile .v small{font-size:9pt;font-weight:600}',
    '.tile .s{font-size:7.5pt;color:var(--muted)}',
    'table{border-collapse:collapse;width:100%;margin:1.5mm 0 2mm;font-size:8.5pt}',
    'thead{display:table-header-group}tr{break-inside:avoid}tr.flow{break-inside:auto}',
    'th,td{padding:1.3mm 2mm;text-align:left;vertical-align:top;border-bottom:.4pt solid var(--rule);overflow-wrap:break-word}',
    'thead th{background:var(--mist);color:var(--ink);font-weight:650;font-size:8pt;border-bottom:.8pt solid var(--ink);-webkit-print-color-adjust:exact;print-color-adjust:exact}',
    'tbody tr:nth-child(even) td{background:#fafbfc}',
    'td.r,th.r{text-align:right}td.k,th.k{color:var(--ink);font-weight:600}td.nw{white-space:nowrap}',
    'td.fam,th.fam{border-left:1.2pt solid var(--ink)}',
    'table.kv td:first-child{width:30%;color:var(--muted)}',
    'table.cm{table-layout:fixed}table.cm th,table.cm td{text-align:right;padding:1.4mm 1.5mm}table.cm td{white-space:nowrap}table.cm td.rowh{white-space:normal}',
    'table.cm th.rowh,table.cm td.rowh{text-align:left;width:24%;color:var(--ink);font-weight:600}table.cm td.rowh{background:#fff}',
    'table.cm thead th{vertical-align:bottom;font-size:7.5pt}',
    'table.cm td.c{color:var(--ink);font-variant-numeric:tabular-nums;border:.4pt solid #fff}table.cm td.z{color:var(--faint)}',
    'table.cm td.d{font-weight:700}table.cm td.tot,table.cm th.tot{border-left:1.2pt solid var(--ink);color:var(--ink);font-weight:600}table.cm td.tot{background:#fff}',
    'table.cm tr.tot td{border-top:1.2pt solid var(--ink);background:#fff;color:var(--ink);font-weight:600}',
    /* many classes: a narrower first column, smaller figures; .up: the class names of the columns stand upright, read from the bottom up */
    'table.cm.c1 th,table.cm.c1 td,table.cm.c2 th,table.cm.c2 td{padding-left:.8mm;padding-right:.8mm}table.cm.c3 th,table.cm.c3 td{padding-left:.5mm;padding-right:.5mm}',
    'table.cm.c1 th.rowh,table.cm.c1 td.rowh,table.cm.c2 th.rowh,table.cm.c2 td.rowh,table.cm.c3 th.rowh,table.cm.c3 td.rowh{width:var(--rw);padding-left:1.5mm}',
    'table.cm.c1 thead th,table.cm.c2 thead th,table.cm.c3 thead th{font-size:7pt}table.cm.c2{font-size:7.5pt}table.cm.c3{font-size:7pt}',
    'table.cm.up thead th span{display:inline-block;writing-mode:vertical-rl;transform:rotate(180deg);max-height:32mm;text-align:left;line-height:1.15}',
    '.axis{font-size:7.5pt;color:var(--muted);margin:0 0 1mm}',
    '.srcline{font-size:7.5pt;color:var(--muted);margin:0 0 3mm}.srcline b{color:var(--slate)}',
    '.pointer{font-size:7.5pt;color:var(--muted);margin-top:4mm;border-top:.4pt solid var(--rule);padding-top:1.5mm}',
    '.panel{border-left:3pt solid var(--ink);padding-left:4mm;margin-bottom:3mm}',
    '.chart{margin:1mm 0 2mm;break-inside:avoid}.chart svg{width:100%;height:auto;display:block}',
    '.ids{font-size:8pt;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}',
    'ol.refs{padding-left:5mm;margin:0}ol.refs li{margin-bottom:1.6mm;break-inside:avoid}ol.refs i{font-style:italic}',
    'ul.plain{margin:0 0 2mm;padding-left:4.5mm}ul.plain li{margin-bottom:1mm}',
    '.cols2{display:grid;grid-template-columns:1fr 1fr;gap:6mm}',
    '.brand{display:flex;align-items:center;gap:4mm;margin-bottom:3.5mm;padding-bottom:2.5mm;border-bottom:.5pt solid var(--rule)}',
    '.brand img{height:10mm;width:auto;display:block}',
    '.brand .bt{font-size:8pt;color:var(--muted);line-height:1.35;border-left:.5pt solid var(--rule);padding-left:4mm}.brand .bt b{display:block;font-size:9.5pt;color:var(--ink);font-weight:650}',
    '.fig{display:grid;justify-content:center;align-items:start;break-inside:avoid}',
    '.fpanel{margin:0;break-inside:avoid}',
    '.fp-t{font-size:8.5pt;color:var(--ink);font-weight:600;border-top:2.2pt solid var(--ink);padding:1.2mm 0 1.4mm;overflow-wrap:anywhere}.fp-t span{font-weight:400;color:var(--muted)}',
    '.fp-m{position:relative;border:.5pt solid var(--slate);background:#fff;overflow:hidden}',
    '.fp-img{position:absolute;inset:0;background-size:100% 100%;background-repeat:no-repeat;image-rendering:pixelated}',
    '.fp-m.faded .fp-img{opacity:' + FIG.fade + '}',
    '.fp-m.nomap{background:var(--haze)}.fp-m .why{position:absolute;left:3mm;right:3mm;top:3mm;z-index:2;background:#fff;border:.4pt solid var(--rule);padding:1.5mm 2mm;font-size:7.5pt;color:var(--slate)}',
    '.fp-m svg{position:absolute;inset:0;width:100%;height:100%;display:block}',
    '.fp-c{font-size:7.5pt;color:var(--muted);margin:1mm 0 0;font-variant-numeric:tabular-nums}',
    '.fstrip{display:flex;gap:7mm;align-items:flex-start;margin:3mm 0 2mm;padding:2mm 0;border-top:.5pt solid var(--rule);border-bottom:.5pt solid var(--rule);font-size:7.5pt;color:var(--slate);break-inside:avoid}',
    '.fstrip .lab{display:block;margin-bottom:.8mm}',
    '.fnorth svg{width:6mm;height:9mm;display:block}',
    '.fscale .bar{height:1.6mm;border:.6pt solid var(--ink);border-top:0;margin:1.2mm 0 .6mm;background:linear-gradient(90deg,var(--ink) 50%,#fff 50%)}',
    '.fkey{display:flex;flex-wrap:wrap;gap:.6mm 4mm}.fkey span{white-space:nowrap}',
    '.fkey i{display:inline-block;width:7pt;height:7pt;margin-right:2.5pt;vertical-align:-.8pt;border:.4pt solid rgba(0,0,0,.3)}.fkey i.dot{border-radius:50%;border:.6pt solid #fff;box-shadow:0 0 0 .4pt rgba(0,0,0,.35)}.fkey i.ring{border-width:1.8pt;box-shadow:none;background:#fff}',
    '.fstrip{flex-wrap:wrap;row-gap:2mm}.fkey.fpts{display:grid;grid-template-columns:auto auto}.fclasses{flex:1 1 100%;min-width:0}',
    '.caption{font-size:8pt;color:var(--slate);margin:0 0 1.5mm}.caption b{color:var(--ink)}',
    '.band{display:none}',
    '@media screen{html{background:#dfe5ea}body{padding:10px 0 30px}',
    'section{background:#fff;width:' + SHEET.w + 'mm;min-height:' + SHEET.h + 'mm;margin:14px auto;padding:' + SHEET.top + 'mm ' + SHEET.right + 'mm ' + SHEET.bottom + 'mm ' + SHEET.left + 'mm;box-shadow:0 1px 6px rgba(25,42,61,.25)}',
    'section.wide{width:' + SHEET.h + 'mm;min-height:' + SHEET.w + 'mm}',
    '.band{display:block;background:var(--warnbg);color:var(--warn);font-weight:700;font-size:8.5pt;text-align:center;padding:1.2mm;margin:-9mm 0 5mm;border:.5pt solid #f0c87a}',
    '.runhead{display:flex;justify-content:space-between;gap:6mm;font-size:8pt;color:var(--muted);margin:-9mm 0 6mm;padding-bottom:1.2mm;border-bottom:.4pt solid var(--rule)}.band + .runhead{margin-top:0}',
    '.runfoot{display:flex;justify-content:space-between;gap:6mm;font-size:7.5pt;color:var(--muted);margin-top:8mm;padding-top:1.2mm;border-top:.4pt solid var(--rule)}}',
    /* On paper the sections follow each other without a page of their own, a little denser than on screen. What belongs together
       stays together: a heading with what it opens, a table with the lines under it, a short table whole; a long one goes on with
       its header, and in browsers that know the rule never with a single row. */
    '@media print{.runhead,.runfoot{display:none}',
    'body{font-size:9pt;line-height:1.38}p{margin-bottom:1.6mm;orphans:3;widows:3}',
    'section + section{margin-top:9mm}section:not(.wide) + section.wide,section.wide + section:not(.wide){margin-top:0}',
    'h1{font-size:19pt}h1.long{font-size:15pt}h1.vlong{font-size:12.5pt}h2{font-size:13pt;margin-bottom:2.2mm;padding-bottom:1.2mm}h3{font-size:10pt;margin:3.2mm 0 1mm}',
    '.brand{margin-bottom:2.5mm;padding-bottom:2mm}.inks{margin:2mm 0 3mm;gap:1mm 5mm}.facts{margin-bottom:3.5mm}.facts div{padding:1.4mm 3mm 1.4mm 0}',
    '.verdict{padding:2.2mm 4mm;margin-bottom:3mm}.verdict p{font-size:9.5pt;margin-bottom:.8mm}.verdict p.lim{font-size:8.5pt;margin-bottom:1mm}.state{padding:1.6mm 3mm;margin-bottom:3mm;font-size:8.5pt}',
    '.tiles{gap:2.5mm;margin-bottom:3mm}.tile{padding:1.5mm 2.5mm}.tile .v{font-size:14pt}.tile .v small{font-size:8pt}.tile .lab,.tile .s{font-size:7pt}',
    'table{font-size:8pt;line-height:1.2;margin:1mm 0 1.4mm}thead th{font-size:7.5pt}th,td{padding:.45mm 1.6mm}',
    'table.cm th,table.cm td{padding-top:.5mm;padding-bottom:.5mm}table.cm.c2{font-size:7.2pt}table.cm.c3{font-size:6.8pt}table.cm thead th{font-size:7pt}',
    'p.muted,p.lim{font-size:8pt;line-height:1.3}.verdict p.lim{font-size:8.5pt}.srcline,.pointer{font-size:7pt;line-height:1.35}.srcline{margin-bottom:0}.srcline + p{margin-top:1.6mm}.pointer{margin-top:1.4mm;padding-top:.8mm}',
    'ul.plain{font-size:8.5pt}ul.plain li{margin-bottom:.6mm}ol.refs{font-size:8pt}ol.refs li{margin-bottom:.9mm}.panel{margin-bottom:0}.panel p:last-child{margin-bottom:0}',
    '.facts,.verdict,.panel,.tail,li,#sec-figure,#sec-credits{break-inside:avoid}',
    /* .need: a heading in front of something long asks for this much room below it, and gives it back with the negative margin (the
       rules for breaks after and before a box are not known to every browser; break-inside is) */
    '.need{break-inside:avoid;padding-bottom:34mm;margin-bottom:-34mm}',
    'tbody tr:first-child:not(:last-child){break-after:avoid}tbody tr:last-child:not(:first-child){break-before:avoid}.pair{margin-top:6mm}',
    /* side by side: the end of an interpreter section, and the short tables of "Data and provenance" (.duo); two points to a line: the lists of points (.two) */
    '.tail{display:grid;grid-template-columns:1fr 2fr;grid-template-rows:auto 1fr;column-gap:7mm}.tail>.conf{grid-area:1/1}.tail>.spare{grid-area:1/2/3/3}.tail.even{grid-template-columns:1fr 1fr}.tail>.kappa{grid-area:1/2;margin-top:4.5mm}.tail>.spare ~ .kappa{grid-area:2/1;margin-top:1mm}.spare th:first-child{width:36%}.tail p.muted{font-size:7.5pt}',
    /* two interpreters can share a page, and a section goes on without its title: every heading of an interpreter section carries the colour of that interpreter */
    '[style*="--own"] h2::before,[style*="--own"] h3::before{content:"";display:inline-block;width:8pt;height:8pt;border-radius:1.5pt;margin-right:3pt;vertical-align:-1pt;border:.4pt solid rgba(0,0,0,.25);background:var(--own)}',
    '.files td.r{white-space:nowrap}.files.long .sha{display:block;width:48mm}.duo{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:7mm;align-items:start}.duo>:last-child:nth-child(odd){grid-column:1/-1}.duo table.kv{font-size:7.5pt}.duo table.kv td{padding-left:1.2mm;padding-right:1.2mm;overflow-wrap:anywhere}.duo table.kv td:first-child{width:30%}',
    '.two tr{display:grid;grid-template-columns:var(--c)}.two thead tr{grid-template-columns:var(--c) 7mm var(--c)}.two thead th{display:contents}.two thead th span,.two thead th::after{font-size:7pt;padding:.45mm 1mm;background:var(--mist);border-bottom:.8pt solid var(--ink);overflow-wrap:break-word;min-width:0}.two thead th::after{content:attr(data-h);order:2}.two thead tr::after{content:"";order:1}',
    '.two thead th.fam span,.two thead th.fam::after{border-left:1.2pt solid var(--ink)}.two tbody{display:grid;grid-template-columns:1fr 1fr;column-gap:7mm}.two td{padding:.45mm 1mm;min-width:0}.two tbody tr:nth-child(4n+1) td,.two tbody tr:nth-child(4n+2) td{background:none}.two tbody tr:nth-child(4n+3) td,.two tbody tr:nth-child(4n) td{background:#fafbfc}',
    '.two tbody tr:nth-child(-n+2){break-after:avoid}.two tbody tr:nth-last-child(-n+2){break-before:avoid}}'
  ].join('\n');

  /* a class name joined with underscores may break after each of them, as other names do at their spaces (<wbr> adds no character) */
  const soft = (t) => esc(t).replace(/_+(?=[^_])/g, '$&<wbr>');
  const sw = (c) => (c ? '<i class="sw" style="background:' + esc(c) + '"></i>' : '');
  const pointer = (M, key) => { const n = (M.notes[key] || []).length; return n ? '<p class="pointer">Notes to this section (' + n + '): see "Notes" near the end of the report.</p>' : ''; };
  /* first: a box opened before the heading, KEEP_BOX or NEED_BOX; the caller closes it after what must stay with the heading */
  const KEEP_BOX = '<div class="keep">', NEED_BOX = '<div class="need">';
  const open = (M, id, title, wide, first, own) => '<section id="' + id + '"' + (wide ? ' class="wide"' : '') + (own ? ' style="--own:' + own + '"' : '') + '>' + (M.meta.synthetic ? '<div class="band">Synthetic labels, for testing. Not a real accuracy assessment.</div>' : '') +
    (id === 'sec-summary' ? '' : '<div class="runhead"><span><i class="rhi"></i>' + esc(M.meta.kind) + '</span><span>' + esc(M.meta.identity) + '</span></div>') + (first || '') + (title ? '<h2>' + esc(title) + '</h2>' : '');
  /* on paper the foot is a page margin box; on screen each sheet ends with the same credit line */
  const close = (M) => '<div class="runfoot"><span>' + esc(M.meta.credit) + '</span><span>Generated ' + esc(M.meta.stampText) + '</span></div></section>';
  const srcline = (parts) => '<p class="srcline"><b>Source.</b> ' + parts.join(' · ') + '</p>';
  /* page 1: why the report is marked, in one box under the title (also on paper, where the watermark is faint) */
  function stateBox(M) {
    const inc = M.meta.incomplete, w = M.meta.warnCount, open = M.meta.draft && w ? w + (w === 1 ? ' warning of the checks has' : ' warnings of the checks have') + ' not been accepted; see "Notes".' : '';
    if (inc.length) return '<div class="state"><b>' + INCOMPLETE_WORD + '.</b> ' + esc(leftText(inc)) + '. The figures will change when the labelling is finished.' + (open ? ' ' + open : '') + '</div>';
    return open ? '<div class="state"><b>' + DRAFT_WORD + '.</b> ' + open + '</div>' : '';
  }
  /* next to an overall accuracy: how much of the map it covers and why its interval is missing, one short line each */
  const limits = (x) => [x.decided ? x.id + ' was decided from the interpreters\' labels, so it is not blind.' : '', x.coverText, x.ciWhy, x.zeroWhy].filter(Boolean).map((t) => '<p class="lim">' + esc(t) + '</p>').join('');

  /* the look of a square class table on its sheet, from the room each column gets (millimetres): the plain table up to about 7 classes;
     with more, a first column only as wide as its names (--rw) and smaller figures (c1 to c3); and class names that stand upright (up)
     when a word of them is wider than its column */
  const PT = 25.4 / 72;
  const boldWidth = (word, pt) => pt * PT * 1.04 * Array.from(word).reduce((a, ch) => a + (/[iljI.,:;'|() ]/.test(ch) ? 0.31 : /[ftr\-/]/.test(ch) ? 0.4 : /[mwMW]/.test(ch) ? 0.88 : /[A-Z]/.test(ch) ? 0.67 : /[\u0000-\u024f]/.test(ch) ? 0.58 : /[\u0370-\u052f]/.test(ch) ? 0.64 : 1), 0);   // roughly, in millimetres
  function matrixLook(M, names) {
    const sheet = (M.wide ? SHEET.h : SHEET.w) - SHEET.left - SHEET.right, n = names.length + 1, plain = 0.24 * sheet;
    const word = (pt) => Math.max.apply(null, names.map((c) => Math.max.apply(null, String(c).replace(/[-_]+/g, '$& ').split(/\s+/).map((w) => boldWidth(w, pt)))));   // the widest part that cannot wrap
    if ((sheet - plain) / n >= 17 && word(7.5) <= (sheet - plain) / n - 3) return ' class="cm keep"';
    let rw = Math.min(plain, Math.max(26, 2.5 + Math.max.apply(null, names.map((c) => boldWidth(String(c), 8.5)))));
    if ((sheet - rw) / n < 9.3) rw = Math.min(rw, 0.2 * sheet);
    const col = (sheet - rw) / n, look = col >= 10.8 ? 'c1' : col >= 9.3 ? 'c2' : 'c3';
    return ' class="cm keep ' + look + (word(7) > col - (look === 'c3' ? 1 : 1.6) ? ' up' : '') + '" style="--rw:' + rw.toFixed(1) + 'mm"';
  }
  const matrixHead = (names) => names.map((c) => '<th><span>' + soft(c) + '</span></th>').join('') + '<th class="tot">Total</th></tr></thead><tbody>';

  /* confusion matrix as a heatmap table: rows = map, columns = reference; shading = share of the row */
  function matrixTable(M, I, kind) {
    const E = I.est, C = E.classes, T = kind === 'prop' ? E.prop : E.counts;
    const fmt = kind === 'prop' ? (v) => (v === 0 ? '0' : (100 * v).toFixed(2)) : (v) => String(v);
    const rowT = T.map((r) => r.reduce((a, b) => a + b, 0)), colT = C.map((_, j) => T.reduce((a, r) => a + r[j], 0)), tot = rowT.reduce((a, b) => a + b, 0);
    let h = '<table' + matrixLook(M, C) + '><thead><tr><th class="rowh">Map ↓ &nbsp; Reference →</th>' + matrixHead(C);
    C.forEach((c, i) => {
      h += '<tr><td class="rowh">' + soft(c) + '</td>' + C.map((_, j) => {
        const v = T[i][j], s = rowT[i] > 0 ? v / rowT[i] : 0;
        if (!v) return '<td class="c z">0</td>';
        const bg = i === j ? 'rgba(40,114,250,' + (0.10 + 0.45 * s).toFixed(3) + ')' : 'rgba(180,83,9,' + (0.10 + 0.45 * s).toFixed(3) + ')';
        return '<td class="c' + (i === j ? ' d' : '') + '" style="background:' + bg + '">' + fmt(v) + '</td>';
      }).join('') + '<td class="tot">' + fmt(rowT[i]) + '</td></tr>';
    });
    h += '<tr class="tot"><td class="rowh">Total</td>' + colT.map((v) => '<td>' + fmt(v) + '</td>').join('') + '<td class="tot">' + fmt(tot) + '</td></tr></tbody></table>';
    return h;
  }

  /* dots with 95 % whiskers: one row per class, one mark per interpreter */
  /* M.f1Tight: closer lines, when that keeps the chart on the first sheet of the printed report (see fitted) */
  function f1Chart(M) {
    const I = M.interpreters.filter((x) => x.est); if (!I.length) return '';
    const C = M.classes, W = 720, L = 170, Rm = 16, rowH = M.f1Tight ? Math.max(14, Math.round(6.4 * I.length + 5)) : Math.max(18, Math.round((I.length > 2 ? 7.5 : 9) * I.length + 8)), top = 18, H = top + rowH * C.length + 8;
    const X = (v) => L + (W - L - Rm) * v;
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="F1 score per class with 95 % confidence interval, one mark per interpreter">';
    for (const t of [0, 0.25, 0.5, 0.75, 1]) s += '<line x1="' + X(t) + '" x2="' + X(t) + '" y1="' + top + '" y2="' + (H - 8) + '" stroke="#cfd8df" stroke-width="' + (t === 0 || t === 1 ? 1 : 0.6) + '"/><text x="' + X(t) + '" y="11" font-size="10" fill="#5f7186" text-anchor="middle">' + (100 * t) + ' %</text>';
    C.forEach((c, i) => {
      const y0 = top + rowH * i;
      if (i % 2) s += '<rect x="0" y="' + y0 + '" width="' + W + '" height="' + rowH + '" fill="#f6f8fa"/>';
      s += '<text x="' + (L - 8) + '" y="' + (y0 + rowH / 2 + 3.5) + '" font-size="11" fill="#192a3d" text-anchor="end">' + esc(c.length > 26 ? c.slice(0, 25) + '.' : c) + '</text>';
      I.forEach((it, k) => {
        const f = it.est.perClass[i].f1, y = y0 + (rowH / (I.length + 1)) * (k + 1);
        if (f.est == null) { s += '<text x="' + (X(0) + 4) + '" y="' + (y + 3) + '" font-size="9" fill="#8a98a8">n/a</text>'; return; }
        if (f.lo != null) s += '<line x1="' + X(f.lo).toFixed(1) + '" x2="' + X(f.hi).toFixed(1) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="' + it.ink + '" stroke-width="1.6"/>';
        s += '<circle cx="' + X(f.est).toFixed(1) + '" cy="' + y.toFixed(1) + '" r="3.4" fill="' + it.ink + '" stroke="#fff" stroke-width="1"/>';
      });
    });
    return '<div class="chart">' + s + '</svg></div>';
  }

  /* the columns and the size of the panels: one row, or more rows when they make the panels clearly larger, so every
     interpreter has a panel on the one sheet. F.room: the height the figure may take, when it is not a whole sheet */
  function figureGrid(F, n) {
    const cw = SHEET.w - SHEET.left - SHEET.right, ch = F.room > 0 ? F.room : SHEET.h - SHEET.top - SHEET.bottom;
    const reserve = F.reserve > 0 ? F.reserve : FIG.reserve, rowText = F.rowText > 0 ? F.rowText : FIG.rowText;
    let best = null;
    for (let rows = 1; rows <= n; rows++) {
      const c = Math.ceil(n / rows);                                   // the fewest columns for this many rows
      if (Math.ceil(n / c) !== rows) continue;                          // these columns need fewer rows: already tried
      const w = (cw - FIG.gap * (c - 1)) / c, h = (ch - reserve - (rows - 1) * (rowText + FIG.gap)) / rows;
      const fit = Math.min(w / F.aspect, h);                           // the panel height that fits both ways
      if (!best || (best.fit > 0 ? fit > best.fit * FIG.rowGain : fit > best.fit)) best = { cols: c, rows, w, h, fit };
    }
    let pw = best.w, ph = pw / F.aspect;
    const hmax = best.rows === 1 ? Math.max(FIG.minPanel, best.h) : best.h;      // one row is never made lower than minPanel (the page may then run over); rows always fit
    if (ph > hmax) { ph = hmax; pw = ph * F.aspect; }
    return { cols: best.cols, rows: best.rows, pw, ph };
  }
  /* the map and one panel per interpreter, whole on one sheet; every size comes from SHEET, in millimetres */
  function figureSection(M) {
    const F = M.figure, n = F.panels.length, L = figureGrid(F, n), pw = L.pw, ph = L.ph;
    const mm = (v) => v.toFixed(1) + 'mm';
    const VW = 1000, VH = 1000 * ph / pw, u = VW / pw;                      // u = drawing units per millimetre
    const most = Math.max.apply(null, F.panels.map((p) => p.pts.length));
    const r = (most > 800 ? 0.45 : most > 300 ? 0.65 : 0.9) * u, sw = 0.22 * u;
    /* a point where they differ is a ring, so it is told from the others without colour too */
    const dot = (st) => (st === 'differ' ? 'r="' + (0.85 * r).toFixed(1) + '" fill="#fff" stroke="' + FIG.differ + '" stroke-width="' + (0.6 * r).toFixed(1) + '"' : 'r="' + r.toFixed(1) + '" fill="' + ink[st] + '" stroke="#fff" stroke-width="' + sw.toFixed(1) + '"');
    const ink = { ref: FIG.ref, agree: FIG.agree, none: FIG.none };
    const svg = (p) => '<svg viewBox="0 0 ' + VW + ' ' + VH.toFixed(1) + '" preserveAspectRatio="none" role="img" aria-label="' + esc(p.title) + ', ' + p.pts.length + ' points">' +
      p.pts.map((q) => '<circle cx="' + (q[0] * VW).toFixed(1) + '" cy="' + (q[1] * VH).toFixed(1) + '" ' + dot(q[2]) + '/>').join('') + '</svg>';
    const count = (p) => (p.key === 'map' ? p.counts.ref + ' reference points on the map extent'
      : p.counts.agree + ' agree, ' + p.counts.differ + ' differ, ' + p.counts.none + ' without a class');
    let h = open(M, 'sec-figure', 'Map and reference points') +
      '<div class="fig" style="grid-template-columns:repeat(' + L.cols + ',' + mm(pw) + ');gap:' + FIG.gap + 'mm">' +
      F.panels.map((p) => '<figure class="fpanel" data-panel="' + esc(p.key) + '"><div class="fp-t" style="border-top-color:' + p.ink + '">(' + p.letter + ') ' + esc(p.title) + '</div>' +
        '<div class="fp-m' + (p.faded ? ' faded' : '') + (F.png ? '' : ' nomap') + '" style="width:' + mm(pw) + ';height:' + mm(ph) + '">' + (F.png ? '<div class="fp-img"></div>' : '<div class="why">' + esc(F.why) + '</div>') + svg(p) + '</div>' +
        '<p class="fp-c">' + count(p) + '</p></figure>').join('') + '</div>';
    const shown = F.legend.slice(0, FIG.maxLegend), more = F.legend.length - shown.length;
    h += '<div class="fstrip">' +
      '<div class="fnorth"><svg viewBox="0 0 24 36" role="img" aria-label="North is up"><path d="M12 9 L18 30 L12 25.5 L6 30 Z" fill="#192a3d"/><text x="12" y="7" font-size="8" font-weight="700" text-anchor="middle" fill="#192a3d">N</text></svg></div>' +
      '<div class="fscale"><span class="lab">Scale, the same in every panel</span><div class="bar" style="width:' + mm(F.scaleShare * pw) + '"></div><span class="num">' + esc(F.scaleText) + '</span></div>' +
      '<div><span class="lab">Coordinate system</span>' + esc(M.map.crs ? (M.map.crs.code ? 'EPSG:' + M.map.crs.code + ' ' : '') + (M.map.crs.name || 'Custom system') : 'not known') + '</div>' +
      '<div><span class="lab">Points</span><div class="fkey fpts"><span><i class="dot" style="background:' + FIG.ref + '"></i>reference point, panel (a)</span><span><i class="dot" style="background:' + FIG.agree + '"></i>map and interpreter agree</span><span><i class="dot ring" style="border-color:' + FIG.differ + '"></i>they differ (ring)</span><span><i class="dot" style="background:' + FIG.none + '"></i>no class to compare</span></div></div>' +
      '<div class="fclasses"><span class="lab">Classes on the map</span>' + (shown.length ? '<div class="fkey">' + shown.map((c) => '<span><i style="background:' + esc(c.colour) + '"></i>' + esc(c.name ? c.code + ' ' + c.name : c.code) + '</span>').join('') + (more > 0 ? '<span class="muted">and ' + more + ' more</span>' : '') + '</div>' : '<span class="na">not drawn</span>') + '</div></div>';
    h += '<p class="caption"><b>Figure 1.</b> ' + esc(M.map.name) + ' and the reference points. ' +
      (F.png ? 'The map is drawn from ' + esc(F.source) + ', in ' + esc(F.colours) + '. ' : 'The map itself is not drawn: ' + esc(F.why) + ' ') +
      'Panel (a) shows the ' + F.nDrawn + ' reference points that fall on the extent of the map. ' +
      (n > 1 ? 'The other panel' + (n > 2 ? 's show' : ' shows') + ' the same map faded, with each point showing whether the class on the map, after the class mapping, is the class the interpreter gave. "No class to compare" covers points without a label, points marked ' + UNCLEAR + ', and points whose map class is NoData or was excluded. ' : '') +
      (F.outside ? F.outside + (F.outside === 1 ? ' point lies' : ' points lie') + ' outside the extent and ' + (F.outside === 1 ? 'is' : 'are') + ' not drawn. ' : '') +
      'North is up' + (F.deg ? '; the map is in degrees, so the scale bar holds at the latitude of the map centre' : ' (grid north of the coordinate system of the map)') + '.</p>';
    h += srcline(['Map: ' + esc(M.map.name), 'Points and labels: ' + M.interpreters.map((x) => esc(x.file.name)).join(', '), 'Drawn by ' + esc(M.meta.app + ' ' + M.meta.version) + ' from these files only; no web map tiles']) + pointer(M, 'figure') + close(M);
    return h;
  }

  /* a list of points on paper: a short one stays whole with its heading; the heading of a long one stays with its first rows.
     listBox opens the box before the heading, listOpen goes in front of the table */
  const lines = (rows) => (twoUp(rows) ? Math.ceil(rows.length / 2) : rows.length);
  const listBox = (rows) => (lines(rows) <= WHOLE_ROWS ? KEEP_BOX : NEED_BOX);
  const listOpen = (rows) => (lines(rows) <= WHOLE_ROWS ? '' : '</div><div>');
  const idLength = (rows) => Math.max.apply(null, rows.map((d) => String(d.id).length));
  const twoUp = (rows) => rows.length >= TWO_FROM_ROWS && idLength(rows) <= TWO_MAX_ID && rows.every((d) => String(d.a).length <= TWO_MAX_LABEL && String(d.b).length <= TWO_MAX_LABEL);
  /* a list of points of an interpreter pair; head: [title, first column of an interpreter or not], row: the cells of one point. On paper a
     longer list with short names is set two points to a line, read from left to right (.two): --c holds the widths of the columns of one
     point, and data-h repeats the titles over the second */
  function pointList(rows, head, row) {
    const two = twoUp(rows), cols = head.map((h, i) => (i === 0 ? Math.max(12.5, 3 + 1.6 * idLength(rows)).toFixed(1) + 'mm' : h[1] ? 'minmax(0,1fr)' : '16mm')).join(' ');
    return '<table' + (two ? ' class="two" style="--c:' + cols + '"' : '') + '><thead><tr>' + head.map((h) => '<th' + (h[1] ? ' class="fam"' : '') + (two ? ' data-h="' + esc(h[0]) + '"' : '') + '><span>' + esc(h[0]) + '</span></th>').join('') + '</tr></thead><tbody>' + rows.map(row).join('') + '</tbody></table>';
  }

  /* polygons drawn on the map that a sampling record holds inline (aoi.drawn, sample.html 0.4.3 and later) */
  function drawnAoiText(d) {
    if (!d || typeof d !== 'object' || !(+d.polygons > 0)) return '';
    const ha = (v) => (+v).toLocaleString('en-US', { maximumFractionDigits: +v >= 100 ? 0 : 1 });
    const n = +d.polygons, inside = Number.isFinite(+d.map_area_inside_ha) && ((d.overlaps || []).length || (d.outside_map || []).length) ? ', <span class="num">' + esc(ha(d.map_area_inside_ha)) + '</span> ha of the map inside them' : '';
    return ': <span class="num">' + n + '</span> ' + (n === 1 ? 'polygon' : 'polygons') + (Number.isFinite(+d.total_area_ha) ? ', <span class="num">' + esc(ha(d.total_area_ha)) + '</span> ha' : '') + inside +
      (typeof d.geometry_sha256 === 'string' ? '; SHA-256 of the geometry (' + esc(d.geometry_canonical || 'pv-aoi-1') + ') ' + esc(d.geometry_sha256) : '');
  }
  /* the sampling record under "Data and provenance": what was planned, and how it fits the files of this report */
  function samplingBlock(M) {
    const Sm = M.sampling, o = Sm.obj, d = o.design || {}, mp = o.map || {}, pf = o.points_file || {};
    const row = (k, v) => '<tr><td>' + k + '</td><td>' + (v == null || v === '' ? NA : v) + '</td></tr>';
    const val = (v, unit) => (v == null || v === '' ? null : '<span class="num">' + esc(v) + '</span>' + (unit ? ' ' + unit : ''));
    const fit = Sm.mapMatch === 'same' ? 'the same file as the map of this report (same SHA-256)' : Sm.mapMatch === 'different' ? '<b>not the map of this report: the SHA-256 differs</b>' : 'not checked, a SHA-256 is missing on one side';
    const ids = Sm.ids;
    let h = NEED_BOX + '<h3>Sampling record</h3></div><div><table class="kv"><tbody>' +
      row('Written by', esc((o.app || '') + ' ' + (o.app_version || '')) + (o.created_utc ? ', ' + esc(o.created_utc) : '')) +
      row('Seed of the random draw', val(o.seed)) +
      row('Design', esc(Sm.typeText) + (Sm.allocation ? ', ' + esc(Sm.allocation) + ' allocation' : '')) +
      row('Used in this report', Sm.designFollowed ? 'yes: ' + esc(M.design.label.toLowerCase()) + (Sm.areasFromRecord ? ', with the class areas of the record' : M.design.strat ? ', with class areas from another source (see "Class mapping")' : '') : 'no: the user chose ' + esc(M.design.label.toLowerCase())) +
      row('Points planned', val(d.n_total)) +
      row('Target standard error of overall accuracy', val(d.target_se_oa)) +
      row('Smallest distance between points', val(d.min_distance_m, 'm')) + row('Distance kept from class edges', val(d.edge_buffer_m, 'm')) +
      row('Spare points', (() => { const sr = d.spare_rule; if (sr && (sr.mode === 'none' || (sr.mode === 'percent' && !(+sr.percent > 0)))) return 'none'; if (sr && sr.mode === 'percent') return esc(sr.percent + ' % of the planned points' + (d.type === 'stratified-random' ? ' of each class' : '') + ', at least ' + sr.min_per_class) + (d.n_spare_planned != null ? ', <span class="num">' + esc(d.n_spare_planned) + '</span> in total' : '');
        const v = val(d.backups_per_class); return v == null ? null : +d.backups_per_class === 0 ? 'none' : v + (d.type === 'stratified-random' ? ' per class' : ' in total'); })()) +
      row('Class areas measured as', o.area_source ? esc(o.area_source) : null) +
      row('Area of interest', o.aoi && o.aoi.name ? esc(o.aoi.name) + drawnAoiText(o.aoi.drawn) : 'none, the whole map') +
      (Array.isArray(o.excluded) && o.excluded.length ? row('Map classes left out of the sample', esc(o.excluded.map((c) => (c && c.name ? c.code + ' ' + c.name : String(c && c.code))).join(', '))) : '') +
      row('Map named in the record', (mp.name ? esc(mp.name) + ': ' : '') + fit) +
      row('Points file named in the record', pf.name ? esc(pf.name) + (pf.rows != null ? ', <span class="num">' + esc(pf.rows) + '</span> rows' : '') + (o.points_geojson && o.points_geojson.name ? '; the same points as GeoJSON: ' + esc(o.points_geojson.name) : '') + (o.points_interpreters && o.points_interpreters.name ? '; for interpreters: ' + esc(o.points_interpreters.name) : '') : null) +
      row('Points file checked', (() => {
        /* SHA-256 checks: the sample points file opened in compare, and the points file each interpreter labelled */
        const P = Sm.points, pc = Sm.pointsFile, ip = Sm.interpPoints;
        let t = 'Sample points file: ';
        if (!P) t += 'not given';
        else {
          const field = pc ? pc.field : P.format === 'CSV' ? 'points_file' : 'points_geojson', what = POINTS_FILES[field], m = pc ? pc.match : 'unnamed';
          t += esc(P.name) + ', <span class="num">' + esc(P.rows) + '</span> points: ' + (m === 'unnamed' ? 'the record holds no SHA-256 of ' + esc(what) + ', so only the number of points was compared' : m === 'same' ? 'same SHA-256 as ' + esc(what) + ' in the record' : '<b>its SHA-256 is not the one of ' + esc(what) + ' in the record</b>; it may have been edited or saved again');
        }
        t += '.<br>Points file each interpreter labelled: ';
        if (!ip.length || ip.every((x) => x.match === 'norecord')) return t + 'not checked, no project records were given.';
        return t + ip.map((x) => esc(x.interp) + ', ' + (x.match === 'norecord' ? 'no project record, not checked' : x.match === 'nosha' ? 'no SHA-256 in the project record, not checked'
          : esc(x.file || 'a points file') + (x.match === 'same' ? ': ' + esc(POINTS_FILES[x.field]) : x.match === 'different' ? ': <b>none of the points files in the record</b> (SHA-256 ' + esc(x.sha256.slice(0, 12)) + '…)' : ': not checked, the record holds no SHA-256 of its points files'))).join('; ') + '.';
      })()) +
      (ids && ids.backupReplacing ? row('Spare points used', '<span class="num">' + ids.backupReplacing + '</span> spare ' + (ids.backupReplacing === 1 ? 'point replaced a point' : 'points replaced points') + ' labelled ' + UNCLEAR + ' and ' + (ids.backupReplacing === 1 ? 'counts' : 'count') + ' like the other points of ' + (ids.backupReplacing === 1 ? 'its' : 'their') + ' class') : '') +
      (ids && ids.backupLabelled ? row('Spare points', '<span class="num">' + ids.backupLabelled + '</span> spare ' + (ids.backupLabelled === 1 ? 'point was' : 'points were') + ' labelled and ' + (ids.backupLabelled === 1 ? 'counts' : 'count') + ' in the estimates like the other points of ' + (ids.backupLabelled === 1 ? 'its' : 'their') + ' class, so more points are used than were planned') : '') +
      row('Point ids, sample against labels', ids ? 'in both: <span class="num">' + ids.matching + '</span>; sample points without a label: <span class="num">' + ids.missing + '</span>' + (ids.missingIds.length ? ' (' + esc(ids.missingIds.join(', ')) + (ids.missing > ids.missingIds.length ? ', and more' : '') + ')' : '') +
        '; labelled points not in the sample: <span class="num">' + ids.extra + '</span>' + (ids.extraIds.length ? ' (' + esc(ids.extraIds.join(', ')) + (ids.extra > ids.extraIds.length ? ', and more' : '') + ')' : '') +
        '; spare points not labelled, which is expected: <span class="num">' + ids.backupUnlabelled + '</span>' + (ids.backupLabelled ? '; spare points labelled: <span class="num">' + ids.backupLabelled + '</span>' : '') + (ids.backupReplacing ? '; spare points used to replace unclear points: <span class="num">' + ids.backupReplacing + '</span>' : '')
        : 'not checked one by one: the points file of the sample was not given') +
      '</tbody></table></div>';
    if (Sm.strata.length) {
      const num = (v, f) => (v == null || v === '' || !Number.isFinite(+v) ? NA : f(+v));
      h += '<table class="keep"><thead><tr><th>Stratum</th><th>Name</th><th class="r fam">Area (ha)</th><th class="r">Share (%)</th><th class="r">Expected user\'s accuracy (%)</th><th class="r fam">Planned</th><th class="r">Drawn</th><th class="r">Spare</th></tr></thead><tbody>' +
        Sm.strata.map((t) => '<tr><td class="k">' + esc(t.code) + '</td><td>' + (t.name ? esc(t.name) : NA) + '</td><td class="r fam">' + num(t.area_m2, (v) => PV.haText(v)) + '</td><td class="r">' + num(t.share, (v) => (100 * v).toFixed(2)) + '</td><td class="r">' + num(t.expected_ua, (v) => (100 * v).toFixed(0)) + '</td><td class="r fam">' + num(t.n_planned, String) + '</td><td class="r">' + num(t.n_drawn, String) + '</td><td class="r">' + num(t.n_backup, String) + '</td></tr>').join('') + '</tbody></table>';
    }
    if (Sm.notes.length) h += NEED_BOX + '<p class="muted" style="margin-bottom:1mm">Notes written in the sampling record:</p></div><ul class="plain">' + Sm.notes.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>';
    return h + srcline(['Sampling record: ' + esc(Sm.file.name) + ', SHA-256 ' + esc(String(Sm.file.sha256).slice(0, 12)) + '…', 'Read as written; the page checks it against the map and the labels, it does not repeat the draw']);
  }

  function html(M, paper) {
    const I = M.interpreters, AF = areaFmt(M), who = I.filter((x) => !x.decided), dec = I.filter((x) => x.decided), ids = (l) => l.map((x) => x.id).join(', ');
    const tlen = M.meta.title.length, hcls = tlen > 90 ? ' class="vlong"' : tlen > 55 ? ' class="long"' : '';
    let h = '<!doctype html>\n<!-- ' + esc(M.meta.app) + ' ' + esc(M.meta.version) + ': accuracy assessment report (standalone copy). The tool is free software, AGPL-3.0-or-later. -->\n' +
      '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + esc((M.meta.synthetic ? 'SYNTHETIC ' : '') + (M.meta.incomplete.length ? 'INCOMPLETE ' : '') + 'Accuracy report, ' + M.map.name + ', ' + M.meta.dateText) + '</title>' +
      '<meta name="generator" content="' + esc(M.meta.app + ' ' + M.meta.version) + '"><meta name="author" content="' + esc(M.meta.app + ' ' + M.meta.version) + '">' +
      '<meta name="description" content="' + esc('Accuracy assessment of ' + M.map.name + ' against the reference labels of ' + I.map((x) => x.id).join(', ') + '. ' + M.design.label + '.') + '">' +
      '<meta name="keywords" content="' + esc(M.meta.keywords.join(', ')) + '"><meta name="date" content="' + esc(M.meta.generated) + '">' +
      '<style>' + css(M, paper) + '</style></head><body>' + (M.meta.mark ? '<div class="wm" aria-hidden="true"></div>' : '') +
      (paper ? '' : '<div class="pgm" aria-hidden="true"><div class="h"><i></i><b></b></div><div class="one"></div>' + (M.meta.synthetic ? '<div class="band1"></div>' : '') + '<div class="f"></div></div>');

    /* ---- 1 summary ---- */
    const B = PV.brand;
    h += open(M, 'sec-summary') +
      '<div class="brand">' + (B && DATA_PNG.test(B.logo) ? '<img class="logo" src="' + B.logo + '" alt="' + esc(B.logoAlt || M.meta.group) + '">' : '') +
      '<div class="bt"><b>' + esc(M.meta.app) + '</b>version ' + esc(M.meta.version) + '</div>' +
      '<div class="date">' + esc(M.meta.dateText) + '<div class="lab">Map | Reference</div></div></div>' +
      '<div class="first"><div><div class="kind">' + esc(M.meta.kind) + '</div><h1' + hcls + '>' + esc(M.meta.title) + '</h1></div></div>' + stateBox(M) +
      '<div class="inks"><span><i style="background:' + INKS.map + '"></i>Map: ' + esc(M.map.name) + '</span>' + I.map((x) => '<span><i style="background:' + x.ink + '"></i>Reference: ' + esc(x.id) + '</span>').join('') + '</div>';
    h += '<div class="facts">' +
      '<div><span class="lab">Classified map</span><b>' + esc(M.map.name) + '</b>' + (M.map.kind === 'raster' ? 'raster' : 'polygons') + ', ' + esc(crsShort(M.map.crs)) + '</div>' +
      '<div><span class="lab">Reference labels</span><b>' + (who.length ? who.length + ' interpreter' + (who.length > 1 ? 's' : '') : 'decided labels') + '</b>' + esc(ids(who.length ? who : dec) + (who.length && dec.length ? '; decided: ' + ids(dec) : '')) + '</div>' +
      '<div><span class="lab">Reference points</span><b class="num">' + M.nPoints + '</b>' + M.nOnMap + ' with a map class</div>' +
      '<div><span class="lab">Sampling design</span><b>' + esc(M.design.label) + '</b>' + esc(M.design.text) + '</div>' +
      '<div><span class="lab">Classes</span><b>' + M.classes.length + ' compared</b>' + M.mapping.filter((m) => m.points).length + ' map classes at the points' + (M.merged.length ? ', ' + M.merged.length + ' merged' : '') + '</div>' +
      '<div><span class="lab">Made with</span><b>' + esc(M.meta.app + ' ' + M.meta.version) + '</b>' + esc(M.meta.stampText) + '</div></div>';
    h += '<div class="verdict">' + I.map((x) => (x.est
      ? '<p>Against <b>' + esc(x.id) + '</b>, the overall accuracy of the map is <b class="num">' + pc(x.est.overall.est) + ' %</b> <span class="ci' + (x.est.overall.noCi ? ' ne' : '') + '">(' + oaCi(x.est.overall, true) + ')</span>, from ' + x.units.length + ' of ' + x.total + ' points.</p>' + limits(x)
      : '<p>Against <b>' + esc(x.id) + '</b> no accuracy can be given: none of the ' + x.total + ' points has both a map class and a class label.</p>')).join('') + '</div>';
    h += '<div class="tiles">' + I.map((x) => '<div class="tile" style="border-top-color:' + x.ink + '"><div class="lab">Overall accuracy, ' + esc(x.id) + '</div><div class="v">' + (x.est ? pc(x.est.overall.est) + '<small> %</small>' : NA) + '</div><div class="s num">' + (x.est ? oaCi(x.est.overall) + ' · ' + x.units.length + (x.units.length === 1 ? ' point' : ' points') + ' used' + (x.cover && x.cover.dropped.length ? ' · ' + shareText(x.cover.share) + ' of the map' : '') : 'no usable points') + '</div></div>').join('') +
      M.agreement.map((g) => '<div class="tile"><div class="lab">Agreement, ' + esc(g.a) + ' and ' + esc(g.b) + '</div><div class="v">' + pc(g.stat.percent) + '<small> %</small></div><div class="s num">Cohen\'s kappa ' + f3(g.stat.kappa.est) + ' · ' + g.stat.n + ' points with two class labels</div></div>').join('') + '</div>';
    h += KEEP_BOX + '<h3>The ' + (M.confused.length === 1 ? 'most confused class pair' : M.confused.length + ' most confused class pairs') + '</h3>';
    h += (M.confused.length ? '<table><thead><tr><th>The map says</th><th>The reference says</th>' + I.map((x) => '<th class="r">Points, ' + esc(x.id) + '</th>').join('') + '</tr></thead><tbody>' +
      M.confused.map((q) => '<tr><td class="k">' + esc(q.map) + '</td><td class="k">' + esc(q.ref) + '</td>' + I.map((x) => '<td class="r">' + (q.by[x.id] || 0) + '</td>').join('') + '</tr>').join('') + '</tbody></table>'
      : '<p class="muted">No point has a map class that differs from its reference class, so there is no confused pair to show.</p>') + '</div>';
    h += KEEP_BOX + '<h3>F1 score per class, with 95 % confidence interval</h3>' + f1Chart(M) +
      srcline(['Dots: F1 = 2 × user\'s × producer\'s accuracy / (user\'s + producer\'s), per interpreter, in the colours and, from top to bottom, in the order named above', 'Lines: 95 % confidence interval' + (I.some((x) => x.est && x.est.perClass.some((c) => c.f1.noCi)) ? '; no line where it is not estimable' : ''), 'Numbers: the per-class tables on the following pages']) + pointer(M, 'summary') + '</div>' + close(M);

    /* ---- 2 the map and the reference points ---- */
    if (M.figure) h += figureSection(M);

    /* ---- 2 class mapping ---- */
    const mapFew = M.mapping.length <= WHOLE_ROWS;      // the heading stays with a short table, or with the first rows of a long one
    h += open(M, 'sec-mapping', 'Class mapping, as confirmed', false, mapFew ? KEEP_BOX : NEED_BOX) + '<p>Every map class was assigned to a reference class by the user before this report was built. A wrong row here would change every number that follows.</p>' + (mapFew ? '' : '</div><div>') +
      '<table><thead><tr><th>Map class</th><th>Name on the map</th><th>Counts as reference class</th><th>How it was matched</th><th class="r">Points</th>' + (M.areas ? '<th class="r fam">Area (' + AF.u + ')</th><th class="r">Share of the map</th>' : '') + '</tr></thead><tbody>' +
      M.mapping.map((m) => '<tr><td class="k">' + sw(m.colour) + esc(m.code) + '</td><td>' + (m.name ? esc(m.name) : NA) + '</td><td class="k">' + esc(m.targetText) + '</td><td>' + (m.how ? esc(m.how) : NA) + '</td><td class="r">' + m.points + '</td>' +
        (M.areas ? '<td class="r fam">' + (m.area == null ? NA : AF.f(m.area)) + '</td><td class="r">' + (m.share == null ? NA : pc(m.share, 2) + ' %') + '</td>' : '') + '</tr>').join('') + '</tbody></table>' +
      srcline(['Map classes: read from ' + esc(M.map.name) + ' at the ' + M.nOnMap + ' points that have a map class' + (M.areas ? ' and from the area count' : ''), 'Reference classes: ' + (M.recordClasses ? 'the class list of the project record' : 'the labels found in the CSV files')]) +
      (M.areas ? '<p class="muted">' + esc(M.areas.how) + '</p>' : '') + '</div>' +
      '<div class="keep"><h3>Points used and points left out</h3><table><thead><tr><th>Interpreter</th><th class="r">Points in the file</th><th class="r fam">Used</th><th class="r fam">Outside the map</th><th class="r">On NoData</th><th class="r">On no polygon</th><th class="r">Map class excluded</th><th class="r">No label</th><th class="r">' + UNCLEAR + '</th></tr></thead><tbody>' +
      I.map((x) => '<tr><td class="k"><i class="sw" style="background:' + x.ink + '"></i>' + esc(x.id) + '</td><td class="r">' + x.total + '</td><td class="r fam k">' + x.units.length + '</td><td class="r fam">' + x.excl.outside.length + '</td><td class="r">' + x.excl.nodata.length + '</td><td class="r">' + x.excl.nopolygon.length + '</td><td class="r">' + x.excl.excludedClass.length + '</td><td class="r">' + x.excl.unlabelled.length + '</td><td class="r">' + x.excl.unclear.length + '</td></tr>').join('') + '</tbody></table>' +
      '<p class="muted">A point is counted under the first reason that applies, from left to right. The point ids are listed under "Data and provenance".</p>' + pointer(M, 'mapping') + '</div>' + close(M);

    /* ---- 3 one section per interpreter ---- */
    for (const x of I) {
      h += open(M, 'sec-' + x.key, 'Map against ' + x.id, M.wide, KEEP_BOX, x.ink) + '<div class="panel" style="border-left-color:' + x.ink + '">';
      if (!x.est) { h += '<p>No accuracy can be given for this interpreter: none of the ' + x.total + ' points has both a map class and a class label. The reasons are in the table "Points used and points left out".</p></div></div>' + close(M); continue; }
      const E = x.est;
      h += '<p><b>Overall accuracy ' + pc(E.overall.est) + ' %</b> <span class="ci' + (E.overall.noCi ? ' ne' : '') + '">(' + oaCi(E.overall) + (E.overall.noCi ? '' : ', standard error ' + pc(E.overall.se, 2)) + ')</span>, from ' + E.n + (E.n === 1 ? ' point. ' : ' points. ') + esc(M.design.label) + '.</p>' + limits(x) + '</div>';
      const anyNe = E.perClass.some((c) => c.ua.noCi || c.pa.noCi || c.f1.noCi);
      const opened = (title) => (E.classes.length < WIDE_FROM_CLASSES ? KEEP_BOX + '<h3>' + title + '</h3>' : NEED_BOX + '<h3>' + title + '</h3></div><div>');      // on paper a table stays whole, with its heading and the lines under it, unless it has very many classes
      h += '<h3>Confusion matrix, number of points</h3><p class="axis">Rows: class on the map. Columns: class given by ' + esc(x.id) + '. Shading: share of the row; blue where they agree, amber where they differ.</p>' + matrixTable(M, x, 'counts') + '</div>';
      if (M.design.strat) h += '<div class="keep"><h3>Confusion matrix, estimated share of the map area (%)</h3><p class="axis">Each cell is the sum over the map classes of W × n<sub>ij</sub> / n, with W the area share of the map class and n its number of points (Olofsson et al. 2014, eq. 4).</p>' + matrixTable(M, x, 'prop') + '</div>';
      h += opened('Accuracy per class, with 95 % confidence interval') + '<table><thead><tr><th>Class</th><th class="r">Map points</th><th class="r">Reference points</th><th class="r fam">User\'s accuracy (%)</th><th class="r fam">Producer\'s accuracy (%)</th><th class="r fam">F1 (%)</th></tr></thead><tbody>' +
        E.perClass.map((c) => '<tr><td class="k">' + esc(c.name) + '</td><td class="r">' + c.nMap + '</td><td class="r">' + c.nRef + '</td><td class="r fam nw">' + pcCi(c.ua) + '</td><td class="r fam nw">' + pcCi(c.pa) + '</td><td class="r fam nw">' + pcCi(c.f1) + '</td></tr>').join('') + '</tbody></table>' +
        '<p class="muted">Map points: points the map gives to the class. Reference points: points the interpreter gives to it. User\'s accuracy: of the map points, the share the reference confirms. Producer\'s accuracy: of the reference points, the share the map finds. "n/a": the class has no points on that side, so the value does not exist. An interval of zero width means that every point agreed, not that the value is certain.</p>' +
        (anyNe ? '<p class="lim">' + esc(x.ciWhy.replace(/^Confidence interval not estimable/, '"Not estimable"')) + (M.design.strat ? ' A user\'s accuracy depends only on the map classes that count as its class, so it keeps its interval where they have ' + A.MIN_STRATUM_N + ' points or more.' : '') + '</p>' : '') + '</div>';
      if (M.design.strat) {
        h += opened('Estimated area per class') + '<table><thead><tr><th>Class</th><th class="r">Share on the map (%)</th><th class="r fam">Estimated share (%)</th><th class="r fam">Estimated area (' + AF.u + ')</th><th class="r">95 % CI (' + AF.u + ')</th></tr></thead><tbody>' +
          E.perClass.map((c) => '<tr><td class="k">' + esc(c.name) + '</td><td class="r">' + pc(c.mapShare, 2) + '</td><td class="r fam">' + pc(c.refShare.est, 2) + (c.refShare.noCi ? ' <span class="ci ne">(not estimable)</span>' : ' <span class="ci">(' + pc(c.refShare.lo, 2) + ' to ' + pc(c.refShare.hi, 2) + ')</span>') + '</td><td class="r fam">' + AF.f(c.refShare.est * x.usedArea) + '</td><td class="r nw">' + (c.refShare.noCi ? '<span class="ci ne">not estimable</span>' : AF.f(c.refShare.lo * x.usedArea) + ' to ' + AF.f(c.refShare.hi * x.usedArea)) + '</td></tr>').join('') + '</tbody></table>' +
          '<p class="muted">The estimated area corrects the mapped area with the errors found at the reference points (Olofsson et al. 2014, eq. 9 and 10). Total area used: ' + AF.f(x.usedArea) + ' ' + AF.u + (x.cover && x.cover.dropped.length ? ', ' + shareText(x.cover.share) + ' of the mapped area' : '') + '.</p>' + (x.coverText ? '<p class="lim">' + esc(x.coverText) + ' The area estimates leave that part of the map out.</p>' : '') + '</div>';
      }
      h += KEEP_BOX + '<div class="tail' + (x.repl ? '' : ' even') + '"><div class="keep conf"><h3>Accuracy by confidence of the interpreter</h3><table><thead><tr><th>Confidence</th><th class="r">Points</th><th class="r">Map agrees</th><th class="r fam">Share (%)</th></tr></thead><tbody>' +
        x.byConf.map((b) => '<tr><td class="k">' + b.level + '</td><td class="r">' + b.n + '</td><td class="r">' + b.correct + '</td><td class="r fam">' + pc(b.share) + '</td></tr>').join('') + '</tbody></table>' +
        '<p class="muted">Plain shares of points, not weighted by area. They show whether the map disagrees more where the interpreter was less sure.</p></div>';
      if (x.repl) {
        const R = x.repl, cname = (c) => { if (!c) return 'not known'; const m = M.mapping.find((q) => q.code === c); return m && m.name ? c + ' ' + m.name : c; };
        h += '<div class="keep spare"><h3>Unclear points and spare points</h3><p class="muted">Only points labelled ' + UNCLEAR + ' (not visible, for example under cloud or shadow, or with missing data) were replaced, each by the next unused spare point of its group in the order drawn (the same map class in a stratified sample, the whole map otherwise), because replacing points for any other reason, such as where the map looks wrong, would make the map look more accurate than it is.</p>' +
          '<table><thead><tr><th>Map class</th><th class="r">Points replaced</th><th class="r">' + UNCLEAR + ', no spare point left</th><th class="r">Spare points left</th></tr></thead><tbody>' +
          R.rows.map((q) => '<tr><td class="k">' + esc(cname(q.code)) + '</td><td class="r">' + q.replaced + '</td><td class="r">' + q.unclear + '</td><td class="r">' + (q.left == null ? NA : q.left) + '</td></tr>').join('') +
          '<tr class="tot"><td>Total</td><td class="r">' + R.total.replaced + '</td><td class="r">' + R.total.unclear + '</td><td class="r">' + (R.total.left == null ? NA : R.total.left) + '</td></tr></tbody></table>' +
          '<p class="muted">Points replaced: points labelled ' + UNCLEAR + ' that a spare point took the place of (a spare point that was itself ' + UNCLEAR + ' and replaced counts too). The spare points count in the tables above like the other points of their class.' + (x.decided ? '' : R.withPoints && R.withRecord ? ' Spare points left: spare points of the class that this interpreter did not use, from the points file of the sample.' : ' Spare points left: add ' + (R.withPoints ? 'the project record of this interpreter, which lists the spare points that could not be used,' : 'the full points file of the sample') + ' to count them.') + '</p></div>';
      }
      h += '<p class="muted kappa"><b>Kappa (secondary): ' + f3(E.kappa.est) + '</b>' + (M.design.strat ? ', from the area shares, without a confidence interval' : ' <span class="ci">(95 % CI ' + f3(E.kappa.lo) + ' to ' + f3(E.kappa.hi) + ')</span>') + '. Kappa is given for comparison with older studies only; Pontius and Millones (2011) and Olofsson et al. (2014) advise against it as a main measure, because its chance correction does not describe how maps are made.</p></div>';
      h += srcline(['Map: ' + esc(M.map.name), 'Labels: ' + esc(x.file.name) + ', SHA-256 ' + esc(String(x.file.sha256).slice(0, 12)) + '…', esc(M.design.label), 'Estimators: see "Methods and references"']) + pointer(M, x.key) + '</div>' + close(M);
    }

    /* ---- 4 agreement ---- */
    const AD = M.adjudication;
    if (M.agreement.length) {
      const end = srcline(['Labels: ' + who.map((x) => esc(x.file.name)).join(', '), 'Kappa: Cohen (1960); interval: delta method, Congalton and Green (2019)']) + pointer(M, 'agreement');
      h += open(M, 'sec-agreement', 'Agreement between interpreters', M.wide, KEEP_BOX) + '<p>How far the interpreters agree with each other, without the map. Low agreement means the reference itself is uncertain, and the accuracies above inherit that uncertainty.</p>';
      for (const g of M.agreement) {
        const s = g.stat, last = g === M.agreement[M.agreement.length - 1];
        h += (g === M.agreement[0] ? '' : KEEP_BOX) + '<h3 class="pair"><i class="sw" style="background:' + g.inkA + '"></i>' + esc(g.a) + ' and <i class="sw" style="background:' + g.inkB + '"></i>' + esc(g.b) + '</h3>' +
          '<div class="tiles"><div class="tile"><div class="lab">Percent agreement</div><div class="v">' + pc(s.percent) + '<small> %</small></div><div class="s num">' + s.agree + ' of ' + s.n + ' points' + (s.percentCi.lo != null ? ' · 95 % CI ' + pc(s.percentCi.lo) + ' to ' + pc(s.percentCi.hi) : '') + '</div></div>' +
          '<div class="tile"><div class="lab">Cohen\'s kappa</div><div class="v">' + f3(s.kappa.est) + '</div><div class="s num">' + (s.kappa.lo != null ? '95 % CI ' + f3(s.kappa.lo) + ' to ' + f3(s.kappa.hi) : 'no interval') + '</div></div>' +
          '<div class="tile"><div class="lab">Points compared</div><div class="v">' + s.n + '</div><div class="s num">of ' + g.common + ' shared points; ' + g.missing.length + ' without two class labels</div></div></div>';
        const C = M.refClasses, m = s.matrix, rt = m.map((r) => r.reduce((a, b) => a + b, 0)), ct = C.map((_, j) => m.reduce((a, r) => a + r[j], 0));
        h += '<p class="axis">Rows: class given by ' + esc(g.a) + '. Columns: class given by ' + esc(g.b) + '. Shading: share of the row.</p><table' + matrixLook(M, C) + '><thead><tr><th class="rowh">' + esc(g.a) + ' ↓ &nbsp; ' + esc(g.b) + ' →</th>' + matrixHead(C) +
          C.map((c, i) => '<tr><td class="rowh">' + soft(c) + '</td>' + C.map((_, j) => { const v = m[i][j]; if (!v) return '<td class="c z">0</td>'; const a = (0.10 + 0.45 * v / rt[i]).toFixed(3); return '<td class="c' + (i === j ? ' d' : '') + '" style="background:' + (i === j ? 'rgba(40,114,250,' : 'rgba(180,83,9,') + a + ')">' + v + '</td>'; }).join('') + '<td class="tot">' + rt[i] + '</td></tr>').join('') +
          '<tr class="tot"><td class="rowh">Total</td>' + ct.map((v) => '<td>' + v + '</td>').join('') + '<td class="tot">' + s.n + '</td></tr></tbody></table></div>';
        h += listBox(g.disagree) + '<h3>Points where they disagree (' + g.disagree.length + ')</h3>' + (g.disagree.length
          ? '<p class="muted">' + (AD ? (AD.decided < AD.n ? AD.decided + ' of ' + AD.n + ' points with different labels are decided so far' : 'These points were decided by ' + esc(AD.adjudicator)) + '; see "Adjudication".' : dec.length ? 'These points were decided in ' + esc(ids(dec)) + ', not blind.' : 'For a later blind adjudication: a third person labels these points again without seeing either label.') + '</p>' + listOpen(g.disagree) + pointList(g.disagree, [['Point id'], [g.a, true], ['Confidence'], [g.b, true], ['Confidence']], (d) => '<tr><td class="k num">' + esc(d.id) + '</td><td class="fam">' + soft(d.a) + '</td><td>' + (d.ca ? esc(d.ca) : NA) + '</td><td class="fam">' + soft(d.b) + '</td><td>' + (d.cb ? esc(d.cb) : NA) + '</td></tr>')
          : '<p class="muted">None: the two interpreters gave the same class at every point they both labelled.</p>') + (last && !g.missing.length ? end : '') + '</div>';
        if (g.missing.length) h += listBox(g.missing) + '<h3>Points without two class labels (' + g.missing.length + ')</h3>' + listOpen(g.missing) + pointList(g.missing, [['Point id'], [g.a, true], [g.b, true]], (d) => '<tr><td class="k num">' + esc(d.id) + '</td><td class="fam">' + (d.a ? soft(d.a) : '<span class="na">no label</span>') + '</td><td class="fam">' + (d.b ? soft(d.b) : '<span class="na">no label</span>') + '</td></tr>') + (last ? end : '') + '</div>';
      }
      h += close(M);
    }

    /* ---- 4b adjudication: the decisions of "Resolve disagreements" (js/ai_judge.js), always by a person ---- */
    if (AD) {
      const cols = AD.interpreters;
      h += open(M, 'sec-adjudication', 'Adjudication', cols.length >= WIDE_FROM_COLUMNS, AD.points.length <= WHOLE_ROWS ? KEEP_BOX : NEED_BOX) +
        '<p>' + AD.decided + ' of ' + AD.n + ' points where the interpreters gave different labels were decided by <b>' + esc(AD.adjudicator) + '</b>, a person. The adjudicator saw every interpreter\'s label, so the decision was not blind.' +
        (AD.aiLooked ? ' For ' + AD.aiLooked + ' of them the adjudicator also saw an AI second look' + (AD.ai ? ' (' + esc(AD.ai.model_name) + ', ' + esc(AD.ai.effort) + ' effort; <span class="num">' + esc(AD.ai.requests) + '</span> requests, <span class="num">' + esc(Number(AD.ai.cost_usd || 0).toFixed(2)) + '</span> USD)' : '') +
          '. The second look was blind: it saw the views and zoom levels of the project, never the labels, the point ids or the map class. The decision matched it at ' + AD.aiAgreed + ' of ' + AD.aiLooked + ' points.' : '') +
        (AD.used ? ' The decided labels are in this report as <b>' + esc(AD.id) + '</b>.' : ' The decided labels are not used in this report.') + '</p>' +
        (AD.points.length <= WHOLE_ROWS ? '' : '</div><div>') + '<table><thead><tr><th>Point id</th>' + cols.map((c) => '<th class="fam">' + esc(c) + '</th>').join('') + (AD.aiLooked ? '<th class="fam">AI second look</th>' : '') + '<th class="fam">Decision</th><th>Note</th></tr></thead><tbody>' +
        AD.points.map((p) => '<tr><td class="k num">' + esc(p.id) + '</td>' + cols.map((c) => { const l = p.labels.find((x) => x.interp === c); return '<td class="fam">' + (l && l.label ? esc(l.label) : NA) + '</td>'; }).join('') +
          (AD.aiLooked ? '<td class="fam">' + (p.ai ? esc(p.ai) : NA) + '</td>' : '') + '<td class="fam">' + (p.decision ? '<b>' + esc(p.decision) + '</b>' : '<span class="na">not decided</span>') + '</td><td>' + (p.note ? esc(p.note) : '') + '</td></tr>').join('') +
        '</tbody></table></div>' + close(M);
    }

    /* ---- 5 data and provenance ---- */
    const filesFew = 1 + 2 * I.length + (M.sampling ? (M.sampling.points ? 2 : 1) : 0) <= WHOLE_ROWS;
    h += open(M, 'sec-provenance', 'Data and provenance', false, filesFew ? KEEP_BOX : NEED_BOX) + '<p>Every file that went into this report. The SHA-256 is the fingerprint of the file: the same file always gives the same value, so a reader can check they hold the same inputs.</p>' + (filesFew ? '' : '</div><div>') +
      '<table class="files' + ([M.map.name].concat(I.map((x) => x.file.name)).some((t) => t.length > 36) ? ' long' : '') + '"><thead><tr><th>Role</th><th>File</th><th class="r">Size</th><th>SHA-256</th></tr></thead><tbody>' +
      '<tr><td class="k">Classified map</td><td>' + esc(M.map.name) + '</td><td class="r">' + sizeText(M.map.size) + '</td><td>' + (M.map.sha256 ? sha(M.map.sha256) : M.map.contentSha ? 'pixels: ' + sha(M.map.contentSha) : '<span class="na">not computed: the file is larger than ' + Math.round(M.map.hashLimit / 1048576) + ' MB</span>') + '</td></tr>' +
      I.map((x) => '<tr><td class="k">Labels, ' + esc(x.id) + '</td><td>' + esc(x.file.name) + '</td><td class="r">' + sizeText(x.file.size) + '</td><td>' + sha(x.file.sha256) + '</td></tr>' +
        (x.record ? '<tr><td class="k">Project record, ' + esc(x.id) + '</td><td>' + esc(x.record.name) + '</td><td class="r">' + sizeText(x.record.size) + '</td><td>' + sha(x.record.sha256) + '</td></tr>' : x.decided ? '' : '<tr><td class="k">Project record, ' + esc(x.id) + '</td><td colspan="3"><span class="na">not given, so the seed and the project settings of this interpreter are unknown here</span></td></tr>')).join('') +
      (M.sampling ? '<tr><td class="k">Sampling record</td><td>' + esc(M.sampling.file.name) + '</td><td class="r">' + sizeText(M.sampling.file.size) + '</td><td>' + sha(M.sampling.file.sha256) + '</td></tr>' +
        (M.sampling.points ? '<tr><td class="k">Sample points file</td><td>' + esc(M.sampling.points.name) + '</td><td class="r">' + sizeText(M.sampling.points.size) + '</td><td>' + sha(M.sampling.points.sha256) + '</td></tr>' : '') : '') + '</tbody></table></div>';
    h += '<div class="duo"><div class="keep"><h3>Classified map</h3><table class="kv"><tbody>' + M.map.info.map((r) => '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>').join('') +
      '<tr><td>Coordinate system</td><td>' + crsText(M.map.crs) + '</td></tr></tbody></table></div>';
    h += '<div class="keep"><h3>Reference points</h3><table class="kv"><tbody><tr><td>Coordinate system</td><td>' + crsText(M.pointsCrs) + (M.swap ? ', x and y swapped' : '') + '</td></tr>' +
      '<tr><td>Moved to the map system</td><td>' + (PV.crs.same(M.pointsCrs, M.map.crs) ? 'not needed, same system' : 'yes, with proj4js, from ' + esc(crsShort(M.pointsCrs)) + ' to ' + esc(crsShort(M.map.crs))) + '</td></tr>' +
      '<tr><td>Points in the label files</td><td class="num">' + M.nPoints + ' different point ids, ' + M.nOnMap + ' with a map class</td></tr></tbody></table></div></div>';
    if (I.some((x) => x.record)) h += '<div class="duo">';
    for (const x of I) {
      if (!x.record) continue;
      const o = x.record.obj, pr = o.project || {}, pp = pr.points || {}, pt = o.points || {};
      const row = (k, v) => '<tr><td>' + k + '</td><td>' + (v == null || v === '' ? NA : v) + '</td></tr>';
      const ai = o.ai && typeof o.ai === 'object' ? o.ai : null;   // an AI interpreter (js/ai_interp.js): its model and what it cost
      h += '<div class="keep"><h3>Project record of ' + esc(x.id) + '</h3><table class="kv"><tbody>' +
        (ai ? row('AI interpreter', esc((ai.model_name || ai.model || '') + ', ' + (ai.effort || '') + ' effort') + '; <span class="num">' + esc(ai.requests) + '</span> requests, <span class="num">' + esc(Number(ai.cost_usd || 0).toFixed(2)) + '</span> USD' +
          ((ai.declined || []).length ? ', declined: ' + esc(ai.declined.join(', ')) : '') + ((ai.invalid || []).length ? ', no fitting answer: ' + esc(ai.invalid.join(', ')) : '') +
          '. Blind: it saw the views and zoom levels of the project, never the map class, the point ids or the coordinates.') : '') +
        row('Written by', esc((o.app || '') + ' ' + (o.version || '')) + (o.exported ? ', exported ' + esc(o.exported) : '') + (o.synthetic ? ' <b>(synthetic record, for testing)</b>' : '')) +
        row('Seed of the random order', o.seed != null ? '<span class="num">' + esc(o.seed) + '</span>' : null) +
        row('Points file', pp.name ? esc(pp.name) + (pp.format ? ' (' + esc(pp.format) + ')' : '') : null) + row('SHA-256 of the points file', pp.sha256 ? sha(pp.sha256) : null) +
        row('Points in the file / labelled set', pt.total != null ? '<span class="num">' + esc(pt.total) + ' / ' + esc(pt.labelled_set) + '</span>' : null) +
        row('Left out while labelling', pt.total != null ? 'outside the raster: ' + ((pt.outside_raster || []).length ? esc(pt.outside_raster.join(', ')) : 'none') + '; on NoData: ' + ((pt.on_nodata || []).length ? esc(pt.on_nodata.join(', ')) : 'none') + '; without coordinates: ' + ((pt.without_coordinates || []).length ? esc(pt.without_coordinates.join(', ')) : 'none') +
          (pt.spare_points ? '; spare points of the sample: ' + (pt.spare_mode === 'replace unclear' ? '<span class="num">' + (pt.spare_points_used || []).length + '</span> of <span class="num">' + esc(pt.spare_points) + '</span> used to replace points labelled ' + UNCLEAR + ((o.unclear_without_spare || []).length ? ', <span class="num">' + o.unclear_without_spare.length + '</span> ' + UNCLEAR + ' without a spare point left' : '')
            : (pt.spare_points_left_out || []).length ? '<span class="num">' + pt.spare_points_left_out.length + '</span> of <span class="num">' + esc(pt.spare_points) + '</span> left out by choice' : 'all <span class="num">' + esc(pt.spare_points) + '</span> labelled by choice') : '') : null) +
        row('Imagery the interpreter saw', pr.raster && pr.raster.name ? esc(imageryText(pr.raster)) : null) +
        row('Views', pr.views ? esc(pr.views.join(', ')) + viewsSeen(o) : null) + refSeen(o) + row('Zoom levels', pr.mags ? esc(pr.mags.join(', ')) : null) + row('Stretch', pr.lo != null ? esc(pr.lo + ' to ' + pr.hi + ' %, one for the whole image') : null) +
        (pr.index_values && pr.index_values.summary ? row('Index views', esc(pr.index_values.summary)) : '') +   // how they were made (js/views.js); a record without it (before 0.5.0, or no index view) gets no row
        row('Classes offered', pr.classes ? esc(pr.classes.map((c) => c.name).join(', ')) + (pr.unclear ? ', and ' + UNCLEAR : '') : null) + '</tbody></table></div>';
    }
    if (I.some((x) => x.record)) h += '</div>';
    if (M.sampling) h += samplingBlock(M);
    const reasons = [['outside', 'Outside the map'], ['nodata', 'On map NoData'], ['nopolygon', 'On no polygon'], ['excludedClass', 'Map class excluded in the mapping'], ['unlabelled', 'No label'], ['unclear', 'Marked ' + UNCLEAR]];
    const out = [];
    for (const [k, t] of reasons) for (const x of I) if (x.excl[k].length) { const ids = x.excl[k].join(', '); out.push({ k, t, x, ids, lines: Math.ceil(ids.length / IDS_LINE) }); }
    const outFew = out.reduce((a, o) => a + o.lines, 0) <= WHOLE_ROWS;      // hundreds of ids fill a page: the table then runs on, and a very long row too
    h += (outFew ? KEEP_BOX : NEED_BOX) + '<h3>Points left out, with the reason</h3>' + (outFew ? '' : '</div><div>') + '<table><thead><tr><th>Reason</th><th>Interpreter</th><th class="r">Points</th><th>Point ids</th></tr></thead><tbody>';
    for (const o of out) h += '<tr' + (o.lines > IDS_WHOLE ? ' class="flow"' : '') + '><td class="k">' + o.t + '</td><td>' + esc(o.x.id) + '</td><td class="r">' + o.x.excl[o.k].length + '</td><td class="ids">' + esc(o.ids) + '</td></tr>';
    if (!out.length) h += '<tr><td colspan="4" class="muted">None: every point has a map class and a class label from every interpreter.</td></tr>';
    h += '</tbody></table>' + pointer(M, 'provenance') + '</div>' + close(M);

    /* ---- 6 methods and references ---- */
    h += open(M, 'sec-methods', 'Methods and references', false, KEEP_BOX) +
      '<p><b>Map class at a point.</b> Each reference point was moved into the coordinate system of the map and given the class found there: ' + (M.map.kind === 'raster' ? 'the value of the pixel that holds the point, without resampling' : 'the class of the polygon that holds the point') + '. Points that fell outside the map' + (M.map.kind === 'vector' ? ', on a polygon without a class or on no polygon' : ' or on NoData') + ' were left out.</p></div>' +
      '<p><b>Classes.</b> Map classes were turned into reference classes with the mapping table confirmed by the user. Labels of "' + UNCLEAR + '" and points without a label were counted and left out of every accuracy figure.</p>' +
      (M.design.strat
        ? '<p><b>Estimators.</b> The sampling design was ' + (M.sampling && M.sampling.designFollowed ? 'taken from the sampling record: stratified random' : 'declared as stratified random') + ' with the map classes as strata. Accuracy and area were estimated as in Olofsson et al. (2014): the error matrix in area shares (eq. 4), overall, user\'s and producer\'s accuracy (eq. 1 to 3) with their variances (eq. 5 to 7), and the area of each class with its standard error (eq. 9 and 10). They were computed in the general stratified form of Stehman (2014), which gives the same numbers when the strata are the map classes and stays correct when map classes are merged in the mapping. The weight of a stratum is its share of the mapped area; the areas come from: ' + esc(M.areas.how) + ' No finite population correction was applied.</p>'
        : M.design.systematic
        ? '<p><b>Estimators.</b> The sampling record says the points lie on a systematic grid. One systematic sample has no unbiased variance estimator, so the simple random estimators were used, as is common practice (Stehman 2009): every point counts the same, overall accuracy is the share of points where the map and the reference agree, user\'s accuracy the share within a map class, producer\'s accuracy the share within a reference class. The accuracies themselves are not affected by this choice. The standard errors and confidence intervals are an approximation; for a systematic sample they are usually somewhat too wide rather than too narrow.</p>'
        : '<p><b>Estimators.</b> The sampling design was ' + (M.sampling && M.sampling.designFollowed ? 'taken from the sampling record: simple random' : 'declared as simple random, or unknown') + '. Every point counts the same: overall accuracy is the share of points where the map and the reference agree, user\'s accuracy the share within a map class, producer\'s accuracy the share within a reference class (Stehman 2009; Congalton and Green 2019). If the points were in fact drawn per map class, these numbers describe the sample and not the map, and the stratified design should be chosen instead.</p>') +
      '<p><b>Confidence intervals.</b> Estimate ± ' + A.Z95.toFixed(2) + ' × standard error (normal approximation, 95 %), cut at 0 and 100 %. Standard errors of user\'s and producer\'s accuracy and of F1 treat them as ratios of two estimated totals. With few points in a class the intervals are rough. A map class with a single point gives no variance, because the formulas divide by the number of points minus 1; every interval that draws on such a class, the overall one included, is then given as "not estimable" and the estimate is shown without it.' + (M.design.strat ? ' When a map class has no usable point, the estimates describe the rest of the map, and the summary says how much of the map that is.' : '') + '</p>' +
      '<p><b>F1.</b> 2 × user\'s × producer\'s accuracy / (user\'s + producer\'s accuracy), per class.</p>' +
      '<p><b>Kappa.</b> Cohen\'s kappa (Cohen 1960) with the delta-method standard error given in Congalton and Green (2019), which assumes simple random sampling. For the map it is a secondary figure (Pontius and Millones 2011; Olofsson et al. 2014).</p>' +
      (M.agreement.length ? '<p><b>Agreement between interpreters.</b> Percent agreement and Cohen\'s kappa over the points to which both interpreters gave a class. The points where they differ are listed' + (AD || dec.length ? '; they were decided by a person who saw the labels. Decided labels are built from those of the interpreters, so they are left out of the agreement.' : ' for a later blind adjudication.') + '</p>' : '') +
      '<div class="keep"><h3>Rules and constants used</h3><table class="kv"><tbody>' +
      '<tr><td>Confidence level</td><td class="num">95 %, z = ' + A.Z95 + '</td></tr>' +
      '<tr><td>Label that means "could not decide"</td><td>' + UNCLEAR + ' (left out)</td></tr>' +
      '<tr><td>Points a map class needs for a confidence interval</td><td class="num">' + A.MIN_STRATUM_N + '</td></tr>' +
      '<tr><td>Confused pairs shown in the summary</td><td class="num">' + TOP_CONFUSED + '</td></tr>' +
      '<tr><td>Largest raster counted at full resolution</td><td class="num">' + (PV.mapclass.AREA_MAX_PIXELS / 1e6) + ' million pixels; above that an overview is counted' + (M.map.sourceCredit ? '. A ready land cover map, as the one of this report, is counted on every pixel whatever its size' : '') + '</td></tr>' +
      '<tr><td>Pixel area on a grid in degrees</td><td class="num">exact area on the WGS 84 ellipsoid</td></tr>' +
      (M.figure ? '<tr><td>Interpreter panels in the map figure</td><td class="num">one per interpreter; the map behind them is faded to ' + Math.round(100 * FIG.fade) + ' %</td></tr>' +
        '<tr><td>Picture of the map in the figure</td><td class="num">' + (M.figure.px ? M.figure.px[0] + ' × ' + M.figure.px[1] + ' px, ' : '') + esc(M.figure.source || 'not drawn') + '</td></tr>' : '') +
      '<tr><td>Draft watermark</td><td>the word "' + DRAFT_WORD + '" on every page while a warning of the checks has not been accepted by the user, and "' + INCOMPLETE_WORD + '" while an interpreter has points without a label, whatever was accepted' + (M.meta.incomplete.length ? ' (this report is incomplete)' : M.meta.draft ? ' (this report is a draft)' : '') + '</td></tr>' +
      '<tr><td>Largest file fingerprinted (SHA-256)</td><td class="num">' + Math.round(PV.mapclass.HASH_MAX_BYTES / 1048576) + ' MB</td></tr></tbody></table></div>' +
      NEED_BOX + '<h3>References</h3></div><ol class="refs">' + REFS.map((r) => '<li>' + esc(r.a) + ' (' + r.y + '). ' + esc(r.t) + ' ' + (r.j ? '<i>' + esc(r.j) + '</i>, ' : '') + esc(r.v) + '. https://doi.org/' + esc(r.d) + '</li>').join('') + '</ol>' + close(M);

    /* ---- 7 notes ---- */
    const keys = [['summary', 'Summary'], ['figure', 'Map and reference points'], ['mapping', 'Class mapping']].concat(I.map((x) => [x.key, 'Map against ' + x.id]), [['agreement', 'Agreement between interpreters'], ['provenance', 'Data and provenance'], ['checks', 'Warnings shown on the page before the report was built' + (M.meta.warnCount ? (M.meta.draft ? ', not yet accepted by the user (this report is a draft)' : ', read and accepted by the user') : '')]]);
    h += open(M, 'sec-notes', 'Notes', false, KEEP_BOX);
    const withNotes = keys.filter(([k]) => (M.notes[k] || []).length);
    h += withNotes.length ? withNotes.map(([k, t], i) => (i ? KEEP_BOX : '') + '<h3>' + esc(t) + '</h3><ul class="plain">' + M.notes[k].map((n) => '<li>' + esc(n) + '</li>').join('') + '</ul></div>').join('')
      : '<p class="muted">No notes: no check raised a warning and nothing was approximated.</p></div>';
    h += close(M);

    /* ---- 8 credits ---- */
    h += open(M, 'sec-credits', 'Software and data credits') +
      '<h3>Software</h3><p><b>' + esc(M.meta.app + ' ' + M.meta.version) + '</b>, free software under the GNU Affero General Public License, version 3 or later. Remote Sensing &amp; GIS research group, Department of Geography, University of the Aegean. Source code: ' + esc(M.meta.repo) + '. To cite it, use the file CITATION.cff in the repository.</p>' +
      '<div class="keep"><table><thead><tr><th>Library</th><th>Version</th><th>Licence</th></tr></thead><tbody>' + LIBS.map((l) => '<tr><td class="k">' + l[0] + '</td><td class="num">' + l[1] + '</td><td>' + l[2] + '</td></tr>').join('') + '</tbody></table>' +
      '<p class="muted">The report was computed in the browser. No file left the computer.</p></div>' +
      '<h3>Data</h3>' + (M.credits.length ? '<ul class="plain">' + M.credits.map((c) => '<li><b>' + esc(c.what) + '</b>: ' + esc(c.text) + '</li>').join('') + '</ul>' : '<p class="muted">The page did not recognise the inputs as data with a known credit line. Add the credit that your map and imagery require.</p>') +
      (M.meta.synthetic ? '<p><b>The reference labels in this report are synthetic.</b> They were generated for testing and do not describe the map.</p>' : '') + close(M);

    return h + '</body></html>';
  }

  /* The report with the map figure sized to its page. The words around the panels (legend, caption, source, notes pointer) differ from
     report to report, so their height is measured in a hidden frame and the panels get what is left of the sheet. */
  const PX_MM = 96 / 25.4, PAGE_W = SHEET.w - SHEET.left - SHEET.right, PAGE_H = SHEET.h - SHEET.top - SHEET.bottom;
  function measureFigure(doc) {
    const sec = doc.getElementById('sec-figure'); if (!sec) return null;
    const kids = Array.from(sec.children).filter((e) => !/^(band|runhead|runfoot)$/.test(e.className));
    const pm = sec.querySelector('.fp-m'); if (!kids.length || !pm) return null;
    const fps = Array.from(sec.querySelectorAll('.fpanel')), tops = new Set(fps.map((e) => Math.round(e.getBoundingClientRect().top)));
    return { total: (kids[kids.length - 1].getBoundingClientRect().bottom - kids[0].getBoundingClientRect().top) / PX_MM, panel: pm.getBoundingClientRect().height / PX_MM,
      rows: tops.size || 1, rowText: fps.length ? (Math.max.apply(null, fps.map((e) => e.getBoundingClientRect().height)) - pm.getBoundingClientRect().height) / PX_MM : 0 };   // the tallest title and count line
  }
  /* the same, and the sheets the summary takes, how much of the last one it leaves free, and the sheet of the chart: the frame is poured
     into columns as high as a page, which the browser breaks by the same rules as pages */
  function measurePaper(doc) {
    const m = measureFigure(doc) || {}, sum = doc.getElementById('sec-summary'), fig = doc.getElementById('sec-figure'), chart = sum.querySelector('.chart'), b = doc.body;
    const gap = fig ? parseFloat(doc.defaultView.getComputedStyle(fig).marginTop) || 0 : 0;
    b.style.cssText = 'height:' + PAGE_H + 'mm;columns:' + PAGE_W + 'mm;column-gap:0;column-fill:auto';
    const ends = Array.from(sum.getClientRects()), end = ends[ends.length - 1], left = b.getBoundingClientRect().left;
    m.free = PAGE_H - (end.bottom - b.getBoundingClientRect().top + gap) / PX_MM;
    m.chartSheet = chart ? Math.round((chart.getBoundingClientRect().left - left) / PX_MM / PAGE_W) : 0;   // 0: the first
    return m;
  }
  function layOut(text) {
    return new Promise((resolve) => {
      const f = document.createElement('iframe');
      f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
      f.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + PAGE_W + 'mm;height:1000px;border:0;visibility:hidden';
      let done = false;
      const end = (v) => { if (done) return; done = true; f.remove(); resolve(v); };
      f.onload = () => { try { end(measurePaper(f.contentDocument)); } catch (e) { end(null); } };
      setTimeout(() => end(null), 8000);
      f.srcdoc = text; document.body.appendChild(f);
    });
  }
  /* the height the figure may take: what the summary leaves free on its last sheet, when the figure fits there and its panels
     do not shrink much; else 0, a sheet from the top */
  function figureRoom(F, n, free) {
    if (!(free > 0)) return 0;
    const full = figureGrid(Object.assign({}, F, { room: 0 }), n), here = figureGrid(Object.assign({}, F, { room: free }), n);
    const fits = F.reserve + here.rows * here.ph + (here.rows - 1) * (F.rowText + FIG.gap) <= free + 0.05;
    return fits && here.ph >= (free > PAGE_H / 2 ? FIG.halfEmpty : FIG.besideSummary) * full.ph ? Math.floor(free * 10) / 10 : 0;
  }
  async function fitted(M) {
    if (typeof document === 'undefined') return html(M);
    const F = M.figure;
    M.f1Tight = false;
    let m = await layOut(html(M, true));
    if (m && m.chartSheet > 0) {                                   // the chart falls off the first sheet: closer lines, if they bring it back
      M.f1Tight = true;
      const t = await layOut(html(M, true));
      if (t && t.chartSheet === 0) m = t; else M.f1Tight = false;
    }
    for (let i = 0; F && m && i < 5; i++) {
      const rowText = Math.max(F.rowText || 0, Math.ceil(m.rowText * 10) / 10);         // titles wrap in narrow panels: never assume less than seen
      const reserve = Math.ceil(m.total - m.rows * m.panel - (m.rows - 1) * (m.rowText + FIG.gap) + FIG.fitSpare);   // everything but the panels, with one row of titles
      const was = [F.reserve, F.rowText, F.room].join();
      F.reserve = reserve; F.rowText = rowText; F.room = figureRoom(F, F.panels.length, m.free);
      if (was === [F.reserve, F.rowText, F.room].join()) break;                         // nothing left to gain
      m = await layOut(html(M, true));
    }
    return html(M);
  }

  PV.report = { UNCLEAR, KEEP, EXCLUDE, POINTS_FILES, KEEP_SUFFIX, TOP_CONFUSED, SHEET, REFS, FIG, GROUP, DRAFT_WORD, INCOMPLETE_WORD, build, html, fitted, marginBoxes, measureFigure, tablesCsv, tableRows, disagreementsCsv, unfinished, isDecided, leftText, imageryText, drawnAoiText };
})();
