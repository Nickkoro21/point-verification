/* Point Verification: application state, setup steps, checks, labelling and export. AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = window.PV, $ = PV.$, esc = PV.esc;

  /* everything that belongs to one piece of work. A change of the work folder, and "Start clean", begin again from here */
  const fresh = () => ({
    role: 'coord', step: 0, visited: new Set([0]),
    R: null, rasterCrs: null, rasterErr: '', samples: null, sampleHow: '', thumb: null,
    roles: [],
    P: null, built: null, pointsCrs: null, crsConfirmed: false, swap: false, pointsErr: '', spares: null,
    check: { state: 'idle' },
    classes: [], unclear: true, note: true,
    views: [], viewsTouched: false, mags: [4, 1, 0.25], chipPx: 160, lo: 2, hi: 98,
    stretch: null, stretchKey: '', stretchState: 'idle', stretchMsg: '',
    typed: null, typedOpen: false, idxUp: null, idxEarlier: null,   // index views from reflectance (js/views.js): the scale and offset the coordinator typed; an earlier project shown the new way
    seed: PV.newSeed(), interp: '',
    project: null, projectErr: '',
    order: [], labels: {}, I: 0, storeKey: '', pend: null,
    mainIds: [], mainSet: new Set(), pools: new Map(), repl: { log: [] },
    zoom: [], zooms: {},                                // zoom levels on screen, and zoom changes per point
    esri: false, esriTouched: false, cols: [], saw: new Map(),   // js/columns.js: the Esri World Imagery column of the project, the columns on screen, what was seen
    resume: null, handles: { raster: null, points: null }, rasterUrl: null,
    importLab: null, importErr: '', importMsg: '', importErrWho: '', importFiles: null, importAdded: 0,
    urlTry: '', share: null, shownId: null, projSnap: null, oldChecked: [], byId: new Map(),
    wf: null,                                           // { id, name } of the work folder this work belongs to (js/session.js); null: of none so far
    img: null, carried: null                            // the image open now or last { name, fp, sha }; the classes and points that were set on another image (see newImage)
  });
  const S = fresh();
  PV.state = S; // for debugging in the console

  const isND = (v) => PV.raster.isND(S.R, v);
  const STEPS = ['Raster', 'Bands', 'Points', 'Coordinate systems', 'Classes and views', 'Session'];
  const LOCKED = new Set([1, 3, 4]);
  const locked = (i) => S.role === 'interp' && LOCKED.has(i);
  const RESERVED = ['l', 'm', 'h', 'z'];

  /* spare points of a sample (field "backup" = 1): left out of labelling unless the coordinator chooses to label them */
  function spareIds() {
    const f = S.P && S.built ? PV.points.spareField(S.P.fields) : '';
    return new Set(f ? S.built.pts.filter((p) => PV.points.isSpare(p.attrs[f])).map((p) => p.id) : []);
  }
  /* how spare points are used: 'replace' (the default: a spare point replaces a point labelled Unclear), 'label'
     (labelled like the other points) or 'out' (left out). S.spares null means the default. Replacing needs a column
     that ties spare points to the points they may replace (group, or stratum_code); without it the 0.2.0 default
     (left out) applies. 'none' when the file has no spare points. */
  const groupField = () => (S.P ? PV.points.groupField(S.P.fields) : '');
  const canReplace = () => !!groupField();
  function spareMode() {
    if (!spareIds().size) return 'none';
    const m = S.spares || 'replace';
    return m === 'replace' && !canReplace() ? 'out' : m;
  }
  const SPARE_PROJECT = { out: 'left out', label: 'labelled', replace: 'replace unclear' };   // values of points.spares in the project file
  /* the points that are labelled from the start: on valid pixels, and not a spare point (unless spare points are labelled too) */
  function labelSet() {
    if (S.check.state !== 'done') return [];
    const sp = spareMode() === 'label' ? null : spareIds();
    return sp && sp.size ? S.check.inside.filter((q) => !sp.has(q.id)) : S.check.inside;
  }

  /* ---------------- screens ---------------- */
  function go(name) {
    if (name !== 'setup' && $('s-setup').classList.contains('on')) { clearTimeout(SETUP.t); saveSetup(); }   // the setup as it is, before its screen closes
    if ($('s-label').classList.contains('on')) keepDraft();
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('on', s.id === 's-' + name));
    if (name === 'setup' && PV.layout) PV.layout.apply();    // the three columns of a screen that was hidden, before its step is drawn
    if (name === 'setup') renderStep();
    if (name === 'label') startLabelling();
    if (name === 'done') renderDone();
    if (name === 'start') renderStart();
    if (name === 'join' && PV.share) PV.share.show();          // a shared project (js/share.js)
    window.scrollTo(0, 0);
  }
  PV.go = go;
  PV.clickGuard(() => { const s = document.querySelector('.screen.on'); return (s ? s.id : '') + S.step; });

  /* the file the project of an interpreter needs: its own image where satellite bands are added to one (js/composite.js) */
  const projFile = (k) => { const f = S.project[k]; return f.composite ? f.composite.base.name : f.name; };
  /* the first line of steps 1 and 3 for an interpreter with a project file; an image of "Find imagery" has its own button */
  const openLine = (k, what) => (S.role === 'interp' && S.project && projFile(k) && !(S.project[k].source && !S.project[k].composite) ? 'Open <b>' + esc(projFile(k)) + '</b>, the ' + what + ' of this project. ' : '');

  /* ---------------- checks ledger ---------------- */
  function checks() {
    const C = [], add = (g, st, t, d, a, s) => C.push({ g, st, t, d: d || '', a: a || '', s });   // a: trusted HTML after the line (js/stacpanel.js); s: what the assistant gets in place of a detail that names points (js/assist.js)
    const R = S.R;
    if (S.role === 'interp') {
      if (!S.project) add('Project', 'pend', 'Open the project file', '');
      else add('Project', 'pass', 'Project file read', S.project.points.name + ' with ' + S.project.raster.name);
    }
    if (!R) add('Raster', S.rasterErr ? 'fail' : 'pend', S.rasterErr ? 'Raster not readable' : 'Open a raster', S.rasterErr);
    else {
      add('Raster', 'pass', R.virtual ? 'Image ready' : 'GeoTIFF readable', R.W + ' × ' + R.H + ' px, ' + R.nb + ' bands, ' + R.dtype + (R.size ? ', ' + (R.size / 1e9).toFixed(2) + ' GB' : ''));
      /* a project of before 0.7.0 on a JPEG file with YCbCr colours stays as its interpreters saw it (js/raster.js, asRgb) */
      if (PV.raster.oldColours(R)) add('Raster', 'warn', 'The colours of this image are not the real ones', 'The file is a JPEG that keeps its colours in another form (YCbCr), and the version that made this project did not turn them into red, green and blue. The image is shown as it was then, so that all labels are made from the same pictures. For the real colours set up a new project with this file.');
      /* a file on a server that is not made for reading in parts: every image comes through many requests, or large ones */
      const web = !R.isFile && !R.virtual && !R.composite, slow = web ? [R.tiled ? '' : 'tiles', R.ovr.length || Math.max(R.W, R.H) <= 1024 ? '' : 'overviews'].filter(Boolean).join(' and no ') : '';
      if (slow) add('Raster', 'warn', 'Not a Cloud-Optimised GeoTIFF', 'It has no ' + slow + ' inside, so it opens and draws slowly over the internet. Better: download it and open it with Choose file.');
      if (!R.virtual) add('Raster', R.tiled ? 'pass' : (R.size > 3e8 ? 'warn' : 'pass'), R.tiled ? 'Tiled ' + R.tileW + ' × ' + R.tileH : 'Stripped (not tiled)', R.tiled ? 'Only the windows around each point are read.' : 'Works, but large stripped files are slow. Tiled or COG is better.');
      if (R.rotated) add('Raster', 'fail', 'Rotated grid', 'Rotated or sheared rasters are not supported. Warp it to a north-up grid first.');
      if (!S.rasterCrs) add('Raster', 'fail', 'No coordinate system', 'Set it in step 1 (EPSG code, WKT or PROJ).');
      else if (S.rasterCrs.missingDef) add('Raster', 'fail', 'EPSG:' + S.rasterCrs.code + ' not built in', 'Paste its WKT or PROJ text in step 1.');
      else add('Raster', S.rasterCrs.units === 'degree' ? 'warn' : 'pass', PV.crs.label(S.rasterCrs) + ' ' + S.rasterCrs.name, S.rasterCrs.source + (S.rasterCrs.units === 'degree' ? '. Geographic: sizes in metres are approximate.' : ''));
      add('Raster', 'pass', 'Pixel size ' + PV.fmt(R.px) + (S.rasterCrs && S.rasterCrs.units === 'degree' ? '°' : ' m'), 'Zoom levels follow it.');
      add('Raster', R.nodata != null ? 'pass' : 'warn', R.nodata != null ? 'NoData ' + PV.raster.nodataText(R.nodata, R.dtype) : 'No NoData value declared', R.nodata != null ? '' : (R.isFloat ? 'Only NaN counts as NoData.' : 'Every value counts as data, also 0.'));
      /* where to get overviews: "Build overviews" in step 1 (js/overviews.js), or the gdaladdo command for a file the page cannot copy */
      const byPage = !R.ovr.length && !!PV.levels && PV.levels.helps(R, 'image');      // nothing for the user to do: the page makes what it needs (js/levels.js)
      const oh = !R.ovr.length && !byPage && PV.overviews ? PV.overviews.checkHint(R) : null;
      if (byPage) add('Raster', 'pass', 'No overviews', 'None are needed: of a large file the page makes its own small versions. The stretch comes from a fixed sample of tiles.');
      else add('Raster', R.ovr.length ? 'pass' : 'warn', R.ovr.length ? R.ovr.length + ' overview level' + (R.ovr.length > 1 ? 's' : '') : 'No overviews', R.ovr.length ? '' : 'The stretch comes from a fixed sample of tiles; the context view reads more data.',
        oh ? '<div class="d">' + esc(oh.text) + (oh.cmd ? (PV.help ? PV.help.cmd(oh.cmd) : '<div class="pvmap-cmd"><code>' + esc(oh.cmd) + '</code></div>') : '') + '</div>' : '');   // the command with the name of the file, Copy and where to run it (#14)
      if (S.project && R.fingerprint !== S.project.raster.fingerprint && !(PV.composite && PV.composite.isBaseOf(R, S.project.raster))) add('Raster', 'fail', 'Not the project raster', 'Size, bands or position differ. This project needs ' + projFile('raster') + '.', '', 'Size, bands or position differ from the raster in the project file.');   // the user's image of a composite: js/composite.js says what to do
      if (PV.stacpanel) PV.stacpanel.checks(S).forEach((c) => add('Raster', c.st, c.t, c.d, c.a));   // an image found with "Find imagery" (js/stacpanel.js)
    }
    if (R) {
      const roles = S.roles.filter((r) => r !== 'Other' && r !== 'Ignore');
      const dup = roles.find((r, i) => roles.indexOf(r) !== i);
      add('Bands', dup ? 'fail' : 'pass', dup ? 'Role ' + dup + ' used twice' : 'Band roles unique', '');
      const av = PV.views.available(S.roles).length;
      add('Bands', av ? 'pass' : 'fail', av ? av + (av === 1 ? ' view' : ' views') + ' possible with these bands' : 'No view possible', av ? '' : 'Give at least Red, Green and Blue, or one Thermal, nDSM or DEM band.');
    }
    if (!S.P) add('Points', S.pointsErr ? 'fail' : 'pend', S.pointsErr ? 'Points not readable' : 'Open a points file', S.pointsErr);
    else {
      const B = S.built;
      add('Points', B.pts.length ? 'pass' : 'fail', B.pts.length.toLocaleString('en') + (B.pts.length === 1 ? ' point' : ' points') + ' read', S.P.name + (S.P.skipped ? ', ' + S.P.skipped + ' non-point features ignored' : ''));
      const told = S.role === 'coord' && PV.share ? PV.share.told() : '';
      if (told) add('Points', 'warn', 'Not for interpreters as it is', told + ' may name the map class of a point. Step 3 makes a points file without ' + (/,/.test(told) ? 'them' : 'it') + '. If you label alone, leave it.', '', 'Some of its columns may name the map class of a point. Step 3 makes a points file without them.');
      const other = !!S.project && S.P.sha256 !== S.project.points.sha256;     // another file: said once, below; what does not fit in it is no matter of settings
      if (B.bad.length && !other) add('Points', 'warn', B.bad.length + ' rows without coordinates', B.bad.slice(0, 8).join(', ') + (B.bad.length > 8 ? '…' : ''), '', 'The column names them.');
      const idHelp = S.role === 'interp' ? 'Ask the coordinator for a points file with unique ids.' : 'Choose another id field in step 3.';
      if (B.dupIds.length && !other) add('Points', 'fail', 'Point ids not unique', B.dupIds.slice(0, 6).join(', ') + '. ' + idHelp, '', idHelp);
      if (B.dupXY.length && !other) add('Points', 'warn', B.dupXY.length + ' points share coordinates', B.dupXY.slice(0, 6).join(', '), '', 'The column names them.');
      if (other) add('Points', 'fail', 'Not the project points file', S.P.name === projFile('points') ? 'It has the name of the file of this project, but other content. Ask the coordinator for the right one.' : 'This project needs ' + projFile('points') + '. Open it in step 3.', '', 'The file differs from the one in the project file.');
      if (!S.pointsCrs && S.role !== 'coord') add('Points', 'fail', 'The project file does not say which coordinate system the points use', 'Ask the coordinator for a project file saved after the system was chosen in step 3.');
      else if (!S.pointsCrs) add('Points', 'fail', 'Choose the points coordinate system', crsWhy() + ' Choose it in step 3. Nothing is labelled until then.');
      else if (S.pointsCrs.missingDef) add('Points', 'fail', 'EPSG:' + S.pointsCrs.code + ' not built in', 'Paste its WKT or PROJ text in step 3.');
      else if (!S.crsConfirmed) add('Points', 'fail', 'Choose the points coordinate system', crsWhy() + ' In step 3, confirm the suggested system, take the system of an open raster, or type one. Nothing is labelled until then.');
      else if (S.rasterCrs && !PV.crs.same(S.pointsCrs, S.rasterCrs)) add('Points', 'pass', PV.crs.label(S.pointsCrs) + ' → ' + PV.crs.label(S.rasterCrs), 'Points will be reprojected to the raster system.');   // normal and correct: a tick, not a warning (#34)
      else if (S.rasterCrs) add('Points', 'pass', 'Same system as the raster', PV.crs.label(S.pointsCrs));
      const K = S.check;
      if (K.state === 'running') add('Points', 'pend', 'Checking points on the raster', K.msg || '');
      else if (K.state === 'done') {
        const lost = K.out.length + K.nodata.length;
        add('Points', K.inside.length === 0 ? 'fail' : lost ? 'warn' : 'pass',
          K.inside.length === 0 ? 'No point falls on valid pixels' : K.inside.length.toLocaleString('en') + ' of ' + B.pts.length.toLocaleString('en') + ' points on valid pixels',
          K.inside.length === 0 ? 'Most likely a wrong coordinate system, or lat and lon swapped (step 4).' : lost ? K.out.length + ' outside, ' + K.nodata.length + ' on NoData: left out and listed in the project record.' : '');
        if (K.minDist != null) {
          const wide = Math.max.apply(null, S.mags.map((m) => (S.chipPx / m) * S.R.px));
          add('Points', 'pass', 'Closest pair ' + PV.fmtLen(K.minDist, S.rasterCrs.units) + ' apart', K.minDist < wide / 2 ? 'Neighbouring points can show up in each other\'s context view; that is fine for labelling.' : '');
        }
      } else if (S.pointsCrs && S.rasterCrs && S.crsConfirmed) add('Points', 'pend', 'Points not yet checked on the raster', 'Open step 4.');
      const sp = spareIds();
      if (sp.size) {
        const m = spareMode();
        add('Points', 'pass', sp.size + (sp.size === 1 ? ' spare point' : ' spare points') + ' in the file', m === 'out' ? 'Left out of labelling and listed in the project record. To ' + (canReplace() ? 'use them' : 'label them too') + ', choose so in step 3.' : m === 'label' ? 'Labelled like the other points, as chosen in step 3.' : 'Used only to replace points labelled Unclear, with the next spare point of the same stratum. Every replacement is written in the labels and the record.');
        if (m === 'replace' && !S.unclear) add('Points', 'warn', 'No point can be replaced', 'Spare points replace points labelled Unclear, and "Unclear" is not offered. Turn it on in step 5.');
        if (K.state === 'done' && K.inside.length && !labelSet().length) add('Points', 'fail', 'No point left to label', 'Every point on valid pixels is a spare point. Choose "Label the spare points too" in step 3.');
      }
    }
    const names = S.classes.map((c) => c.name.trim().toLowerCase()), keys = S.classes.map((c) => c.key.trim().toLowerCase());
    if (S.classes.length < 2) add('Classes', S.visited.has(4) ? 'fail' : 'pend', 'Add at least two classes', '');
    else {
      const dn = names.find((n, i) => !n || names.indexOf(n) !== i), dk = keys.find((k, i) => !k || keys.indexOf(k) !== i || RESERVED.includes(k) || (S.unclear && k === unclearKey()));
      add('Classes', dn !== undefined || dk !== undefined ? 'fail' : 'pass',
        dn !== undefined ? 'Class names must be unique and not empty' : dk !== undefined ? 'Each class needs its own key (not L, M, H or Z)' : S.classes.length + (S.unclear ? ' classes + Unclear' : ' classes') + ', keys unique', '');
    }
    if (S.R) {
      const ref = PV.columns.refOn(S), nv = S.views.length + (ref ? 1 : 0);
      /* a view the image has no bands for draws nothing (fitViews leaves it out; a project file can still ask for it) */
      const no = noBands(), wrong = !!S.project && S.R.fingerprint !== S.project.raster.fingerprint;
      if (no.length && !wrong) add('Views', S.role === 'interp' && no.length < S.views.length ? 'warn' : 'fail', 'No bands for ' + viewNames(no), S.role === 'interp' ? 'The project asks for ' + (no.length > 1 ? 'these views' : 'this view') + ', but its image cannot show ' + (no.length > 1 ? 'them' : 'it') + '. Tell the coordinator.' : 'Untick ' + (no.length > 1 ? 'them' : 'it') + ' in step 5, or set the band roles in step 2.');
      add('Views', S.views.length >= 1 && nv <= PV.views.MAX ? 'pass' : 'fail', nv + ' of at most ' + PV.views.MAX + ' views', nv > PV.views.MAX && ref ? 'The Esri World Imagery column takes one place. Untick a view, or the column.' : '');
      if (ref) add('Views', 'pass', 'Esri World Imagery next to your image', 'Needs the internet. The place of each point is sent to Esri; the capture dates go into the record.');
      if (S.stretchState === 'running') add('Views', 'pend', 'Computing the stretch', S.stretchMsg);
      else if (S.stretch && S.stretchKey === stretchKey()) add('Views', 'pass', 'Stretch ' + S.lo + ' to ' + S.hi + ' % for the whole image', S.stretch.how);
      else if (S.stretchState === 'error') add('Views', 'fail', 'Stretch failed', S.stretchMsg);
      else add('Views', 'pend', 'Stretch not computed yet', 'Computed once, in step 6.');
      indexChecks().forEach((c) => add('Views', c.st, c.t, c.d));
    }
    const id = S.interp.trim();
    if (!id) add('Session', S.visited.has(5) && S.role === 'interp' ? 'fail' : 'pend', 'Interpreter id missing', 'A pseudonym such as interp-01, not a name.');
    else add('Session', /@|\s/.test(id) ? 'warn' : 'pass', 'Interpreter id "' + id + '"', /@|\s/.test(id) ? 'Looks like a name or e-mail. A pseudonym keeps the export anonymous.' : '');
    add('Session', 'pass', 'Seed ' + S.seed, 'The same seed gives the same order.');
    if (S.importLab && importClash()) add('Session', 'fail', 'The loaded labels are of "' + S.importLab.who + '"', 'Type ' + S.importLab.who + ' as interpreter id, or remove the loaded labels in step 6.');
    else if (S.importLab) add('Session', 'pass', S.importLab.rows.length + ' labels to add from ' + S.importLab.name, 'Added when labelling starts.');
    /* continuing a saved project as coordinator: the files should be the ones it was labelled on (an interpreter has the project checks above) */
    if (S.resume && !S.project && !S.resume.setup) {
      if (S.R && S.R.fingerprint !== S.resume.project.raster.fingerprint && !(PV.composite && PV.composite.isBaseOf(S.R, S.resume.project.raster))) add('Saved project', 'warn', 'Not the raster of the saved project', 'Its saved labels will not show. Open ' + S.resume.project.raster.name + ' to continue it.');
      if (S.P && S.P.sha256 !== S.resume.project.points.sha256) add('Saved project', 'warn', 'Not the points file of the saved project', 'Its saved labels will not show. Open ' + S.resume.project.points.name + ' to continue it.');
    }
    PV.guide.ledger(GPAGE).forEach((c) => add(c.g, c.st, c.t, c.d));
    return C;
  }
  const blocking = () => checks().some((c) => c.st === 'fail' || c.st === 'pend');
  /* the info button of a view (#35): what it shows, its formula and how to read it (js/help.js). An index is made from
     reflectance wherever the scale and offset of its bands are known; an index of packed values of unknown scale gets one
     more line, because the thresholds of the text are those of reflectance; so does one whose bands can go below 0 */
  function viewHelp(V) {
    if (!PV.help || !PV.help.TEXTS['view.' + V.k]) return '';
    const h = V.fn && S.R && V.req.every((r) => S.roles.includes(r)) ? PV.views.indexHow(V, S.roles, S.R) : {};
    return PV.help.btn('view.' + V.k, { more: V.veg ? [h.packed ? PV.help.FILE_VALUES : '', PV.views.blackHelp(V, S.roles, S.R)].filter(Boolean).join(' ') : h.packed ? PV.help.FILE_VALUES : h.below0 ? PV.help.BELOW_ZERO : V.band && PV.elevation ? PV.elevation.helpLine(S.R, V.k) : '' });
  }
  /* ---------------- index views from reflectance (js/views.js) ---------------- */
  /* the scale and offset the coordinator typed, on the raster that is open, in step with the band roles */
  function syncTyped() {
    const R = S.R; if (!R) return;
    const k = (S.typed ? S.typed.scale + ',' + S.typed.offset : '') + '|' + S.roles.join(',');
    if (R._pvTypedKey !== k) { R._pvTypedKey = k; PV.views.useTyped(R, S.roles, S.typed); }
  }
  /* the lines of the checks: how the index views in use are made, and once that an earlier project is shown the new way */
  function indexChecks() {
    const out = [], R = S.R; if (!R) return out;
    syncTyped();
    const note = R.source && R.source.values && R.source.values.note, canType = S.role === 'coord' && PV.views.typable(R, S.roles);
    /* no pixel of the sample has an index value: the offset was typed as the stored number (-1000), not as reflectance */
    const idx = S.views.map(PV.views.byKey).filter((V) => V && V.fn), none = (S.stretch && S.stretchKey === stretchKey() && S.stretch.no_index_value) || [], dead = idx.filter((V) => none.includes(V.k));
    if (dead.length) out.push({ st: 'warn', t: (dead.length === idx.length ? 'Indices' : dead.map((V) => V.name.replace(/ \(.*\)$/, '')).join(', ')) + ': no pixel has a value',
      d: S.typed || idx.some((V) => !V.veg) ? 'With this scale and offset both bands are 0 or less everywhere. The offset is in reflectance, for example -0.1, not -1000.' + (S.typed && canType ? ' Change it in step 2.' : '') : 'A band is below 0 in every pixel sampled, so the view is black.' });
    /* aerial photos: the provider has no reflectance to give, and nothing is missing */
    const sb = R.source || (R.composite && !PV.views.packed(R, 0) ? R.composite.satellite : null), photo = !!sb && !!PV.stac && (PV.stac.sourceOf(sb) || {}).values === 'brightness';
    if (idx.length !== dead.length || !dead.length) PV.views.indexLines(R, S.roles, S.views).forEach((l) => out.push(photo && l.how === 'file' ? { st: 'pass', t: l.t, d: 'Aerial photos hold brightness, not reflectance.' } : { st: l.fallback || l.packed ? 'warn' : 'pass', t: l.t,
      d: l.d + (l.how === 'file' && l.packed && canType ? ' If they are reflectance packed as whole numbers (a satellite product), type its scale and offset in step 2.' : '') + (l.how === 'file' && note ? ' ' + note.charAt(0).toUpperCase() + note.slice(1) + '.' : '') }));
    waterChecks(idx).forEach((c) => out.push(c));
    const u = idxShown();
    if (u && u.kind === 'earlier') out.push({ st: u.labels ? 'warn' : 'pass', t: 'Index views now come from reflectance', d: 'Saved by version ' + u.from + ', which made them from the stored values. Their stretch was computed again.' + (u.labels ? ' Labels made before saw the earlier colours.' : '') });
    else if (u) out.push({ st: 'warn', t: 'Index views differ from the project', d: 'The scale and offset of the bands of this image are not those of the project file, so the stretch of the index views was computed again here. Ask the coordinator.' });
    return out;
  }
  /* the line about water in the vegetation indices (js/water.js): the mask in use, or why there is none. idx: the index
     views in use. A mask that differs from the project's stops labelling where a view needs it */
  function waterChecks(idx) {
    const R = S.R, W = PV.water, veg = idx.filter((V) => V.veg), names = veg.map((V) => V.name).join(', ');
    if (!W) return [];
    if (R.waterBad && veg.length) return [{ st: 'fail', t: R.waterBad === 'changed' ? 'Not the water mask of the project' : 'The water mask of the project is missing', d: W.badText(R) }];
    if (R.waterBad) return [];                              // no view of the project needs it; "+" does not offer those that do (js/columns.js)
    if (!veg.length) return [];
    const on = veg.filter((V) => PV.views.masksOf(V, S.roles, R).length), below = ' or a band below 0';
    if (on.length) {
      const m = R.water.masks.filter((x, i) => on.some((V) => PV.views.masksOf(V, S.roles, R).includes(i)));
      return [{ st: 'pass', t: 'Water is black in ' + on.map((V) => V.name).join(', '), d: 'By the provider\'s mask (' + m.map((x) => W.ruleText(x) + (x.pixels ? ', ' + (+(100 * x.water_pixels / x.pixels).toFixed(1)) + ' %' : '')).join('; ') + ')' + below + '.' }];
    }
    if (PV.views.waterLost(R)) return [{ st: 'warn', t: 'Water mask not read', d: 'Only pixels with a band below 0 are black in ' + names + '. Load the image again to try once more.' }];
    return W.lostBy(R) ? [{ st: 'pass', t: 'No water mask in this file', d: 'Only pixels with a band below 0 are black in ' + names + '.' }] : [];
  }
  /* the change of indexUpgrade, where an index view in use shows it (a composite project of a drone image whose NDVI takes
     two bands of the drone looks as it did): null otherwise */
  function idxShown() {
    const u = S.idxUp; if (!u || !S.R) return null;
    const how = S.views.map(PV.views.byKey).filter((V) => V && V.fn).map((V) => PV.views.indexHow(V, S.roles, S.R).how);
    return (u.kind === 'earlier' ? how.some((h) => h !== 'file') : PV.views.available(S.roles).some((V) => V.fn)) ? u : null;      // an interpreter can add any index
  }
  /* do labels of this project exist in this browser (a person's or an AI interpreter's)? */
  async function labelsBefore(pr) {
    try {
      if (!pr.points || !pr.points.sha256 || !pr.raster || !pr.raster.fingerprint) return false;
      const names = (pr.classes || []).map((c) => String(c.name).trim()).sort();
      const k = (await PV.sha256(new TextEncoder().encode(pr.raster.fingerprint + '|' + pr.points.sha256 + '|' + pr.seed + '|' + names.join(',')))).slice(0, 16);
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i) || '';
        if (!(key.startsWith('pv1:' + k + ':') || key.startsWith('pv1:ai:' + k + ':')) || /:(repl|zoom|ai)$/.test(key)) continue;
        const o = readJson(key, null);
        if (o && typeof o === 'object' && Object.keys(o).length) return true;
      }
    } catch (e) { /* storage blocked: no labels to speak of */ }
    return false;
  }
  /* A project or setup whose index stretch was made from other numbers than this image has now: saved before 0.5.0, when
     an index was made from the stored values (kind 'earlier'), or with another scale and offset. The stretch of the index
     views is computed again, the band stretch stays the project's, and one line of the checks says so (yellow when labels
     of the project exist in this browser). */
  function indexUpgrade(pr) {
    const u = (S.idxUp = { kind: pr.index_values ? 'differ' : 'earlier', from: String(pr.version || 'an earlier version'), band: pr.stretch.band, how: pr.stretch.how || '', base: stretchBase(), labels: false });
    S.stretch = null; S.stretchKey = '';
    labelsBefore(pr).then((yes) => { if (yes && S.idxUp === u) { u.labels = true; renderChecks(); } });
    computeStretch();
  }
  /* what goes into the project file, the record and a saved setup */
  function indexValues() {
    syncTyped();
    const o = PV.views.record(S.R, S.roles, S.views, S.typed), u = idxShown();
    const e = u && u.kind === 'earlier' ? { version: u.from, index_views: 'made from the stored values', labels_before: !!u.labels } : S.idxEarlier;
    if (e) o.earlier = e;
    return o;
  }
  /* step 2: the scale and offset of a file that states none (whole numbers), typed by the coordinator; quiet until asked for */
  function typedHtml() {
    if (S.role !== 'coord' || !S.R || !PV.views.typable(S.R, S.roles) || !PV.views.available(S.roles).some((v) => v.fn)) return '';
    const t = S.typed, hb = PV.help ? PV.help.btn('bands.values') : '';
    if (!t && !S.typedOpen) return '<div class="idxval" id="idxVal"><span class="muted">This file states no scale and offset: index views use its values as they are.</span> <button type="button" class="lnk" id="idxSet">Type them</button>' + hb + '</div>';
    return '<div class="idxval" id="idxVal"><span>Reflectance = value × <input class="inp num" id="idxScale" aria-label="Scale" inputmode="decimal" autocomplete="off" placeholder="scale" value="' + (t ? esc(t.scale) : '') + '"> + <input class="inp num" id="idxOffset" aria-label="Offset" inputmode="decimal" autocomplete="off" placeholder="offset" value="' + (t ? esc(t.offset) : '') + '"></span>' + hb +
      '<button type="button" class="lnk" id="idxClear">Use the values in the file</button><div class="err" id="idxErr"></div></div>';
  }
  function wireTyped() {
    if ($('idxSet')) $('idxSet').onclick = () => { S.typedOpen = true; rerender(); const f = $('idxScale'); if (f) f.focus(); };
    if ($('idxClear')) $('idxClear').onclick = () => { S.typed = null; S.typedOpen = false; rerender(); };
    const a = $('idxScale'), b = $('idxOffset'); if (!a || !b) return;
    const num = (el) => { const v = el.value.trim().replace(',', '.').replace('−', '-'); return v === '' ? null : /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(v) ? parseFloat(v) : NaN; };
    /* the step is not drawn again, so Tab goes from the first field to the second. A text that is not a number takes the
       numbers away: the checks and the views never go on with others than the fields show */
    a.onchange = b.onchange = () => {
      const sc = num(a), of = num(b), none = sc === null && of === null, ok = sc > 0 && (of === null || Number.isFinite(of));
      $('idxErr').textContent = none || ok || (sc === null && Number.isFinite(of)) ? '' : 'Type two numbers, for example 0.0001 and -0.1. The scale is above 0.';
      S.typed = ok ? { scale: sc, offset: of === null ? 0 : of } : null;
      renderChecks();
    };
  }
  function renderChecks() {
    let g = '';
    $('checkList').innerHTML = checks().map((c) => {
      const head = c.g !== g ? '<div class="ckgroup">' + c.g + '</div>' : ''; g = c.g;
      const ic = { pass: '✓', warn: '!', fail: '✕', pend: '·' }[c.st];
      return head + '<div class="ck ' + c.st + '"><span class="ic" aria-label="' + c.st + '">' + ic + '</span><div class="t"><b>' + esc(c.t) + '</b>' + (c.d ? '<div class="d">' + esc(c.d) + '</div>' : '') + c.a + '</div></div>';
    }).join('');
    const sb = $('startBtn'); if (sb) sb.disabled = blocking();
    saveSetupSoon();                                        // the setup kept in this browser (see "the setup kept in this browser")
  }

  /* ---------------- setup rendering ---------------- */
  function renderStep() {
    S.visited.add(S.step);
    const G = guideSpecs();
    $('stepList').innerHTML = STEPS.map((n, i) => {
      const sk = PV.guide.isSkipped(GPAGE, i);
      return '<li><button class="' + (i === S.step ? 'cur ' : '') + (S.visited.has(i) && i !== S.step ? 'done' : '') + (sk ? ' skipped' : '') + '" data-step="' + i + '">' +
        PV.guide.stepLabel(n, G[i].status, { skipped: sk, extra: locked(i) ? 'from project' : '' }) + '</button></li>';
    }).join('');
    if ($('stepLegend')) $('stepLegend').innerHTML = PV.guide.legend();
    $('stepList').querySelectorAll('[data-step]').forEach((b) => (b.onclick = () => { S.step = +b.dataset.step; renderStep(); }));
    /* a redraw while the user types (for example when the stretch finishes) must not take the field away from them */
    const ae = document.activeElement, keepFocus = ae && ae.id && $('stepBody').contains(ae) && /^(INPUT|TEXTAREA)$/.test(ae.tagName) ?
      { id: ae.id, s: ae.selectionStart, e: ae.selectionEnd } : null;
    const fin = S.step === 5 && S.role === 'coord' && PV.layout;   // Finish on the last step: a coordinator may only save the project file
    $('stepBody').innerHTML = resumeBar() + carriedHtml() + BODY[S.step]() + (S.step === 5 && S.role === 'interp' && PV.columns.refOn(S) ? '<p class="muted" id="esriNote">' + PV.columns.ESRI_NOTE + '</p>' : '') + '<div class="foot">' + (S.step > 0 ? '<button class="btn" id="bk">Back</button>' : '') +
      (S.step < 5 ? '<button class="btn' + (S.step === 0 && (!S.R || (PV.stacpanel && (PV.stacpanel.top(S) || PV.stacpanel.isOpen()))) ? '' : ' pri') + '" id="fw">Continue</button>' : '<button class="btn pri" id="startBtn">Start labelling</button>') +   // without a raster, the step's own action is the only primary one
      (fin ? PV.layout.finish(projectSaved()) : '') + '</div>';
    if ($('bk')) $('bk').onclick = () => { S.step--; renderStep(); };
    if ($('fw')) $('fw').onclick = () => { S.step++; renderStep(); };
    if ($('startBtn')) $('startBtn').onclick = () => { if (!blocking()) go('label'); };
    /* Finish: the start page. With the project file of these settings saved, the setup is done and not kept as unfinished */
    if ($('fin')) $('fin').onclick = () => { if (projectSaved()) forgetSetup(); go('start'); };
    if (PV.layout) PV.layout.markFinish(!!fin && projectSaved());
    /* the "What goes here" box opens the step, under its heading and introduction; drawn closed while a bar waits for files
       (a saved project or setup coming back), so the button that opens them stays in view */
    const lead = $('stepBody').querySelector('h2 + p.sub') || $('stepBody').querySelector('h2');
    if (lead) lead.insertAdjacentHTML('afterend', PV.guide.box(Object.assign({ page: GPAGE, step: S.step, name: STEPS[S.step], shut: !!(S.resume && !S.resume.ready) }, G[S.step])));
    if (PV.layout) PV.layout.tables($('stepBody'));
    (WIRE[S.step] || (() => {}))();
    if ($('rsmOpen')) $('rsmOpen').onclick = openRemembered;
    if ($('sessOpen')) $('sessOpen').onclick = () => setupOpen();
    if ($('sessStop')) $('sessStop').onclick = setupStop;
    if ($('cleanSet')) $('cleanSet').onclick = startClean;
    if ($('keepSet')) $('keepSet').onclick = keepCarried;
    if ($('rsmInterp')) $('rsmInterp').onclick = () => openProjectFile(S.resume.project, false);
    if ($('coordProj')) $('coordProj').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { openProjectFile(JSON.parse(await f.text()), true); } catch (err) { PV.toast(/JSON/.test(err.message) ? NOTPROJ : err.message, 4000); } };
    if (locked(S.step)) $('stepBody').querySelectorAll('input:not(.free),select:not(.free),textarea,button.lockable').forEach((x) => (x.disabled = true));
    if (keepFocus) { const f = $(keepFocus.id); if (f && !f.disabled && $('stepBody').contains(f)) { f.focus(); try { f.setSelectionRange(keepFocus.s, keepFocus.e); } catch (err) { /* type without a caret */ } } }
    renderChecks();
  }
  const rerender = () => renderStep();
  const NOTPROJ = 'This is not a Point Verification project file. Choose the file whose name ends in _project.json.';

  /* ---------------- step guidance (js/guide.js) ----------------
     Required: Start stays locked without it. Check: filled in by the app (or by the project file); review it.
     No step of this page is optional: labelling needs every one of them. */
  const GPAGE = 'label';
  function guideSpecs() {
    const interp = S.role === 'interp';
    return [
      { status: 'required',
        purpose: interp ? 'The image you label on. It must be the same raster the project was set up with.' : 'The image the interpreters look at. Every view and zoom level is cut from it.',
        accepts: interp ? '' : ['GeoTIFF (.tif, .tiff) from your computer, any size', 'or the URL of a Cloud-Optimised GeoTIFF', 'or a free satellite image found here (Sentinel-2, Landsat)'],
        todo: interp ? (S.project && S.project.raster.source && !S.project.raster.composite ? 'Press Load it. The image of this project comes from the internet.' : 'Open the image the coordinator sent with the project file.') : '',
        needs: interp ? '' : ['georeferencing on a north-up grid (rotated or sheared grids are not supported)', 'a coordinate system; if the file has none you can set it here (EPSG code, WKT or PROJ text)', 'bands the app can show: red, green and blue, or one thermal, nDSM or DEM band'],
        tryWith: interp ? '' : [{ file: 'sentinel2_l2a_lesvos_demo.tif', note: '7 bands, 10 m' }, { file: 'landsat9_c2l2_lesvos_demo.tif', note: '7 bands, 30 m' }],
        limits: interp ? '' : ['Large files should be tiled inside (a Cloud-Optimised GeoTIFF is). Stripped files work but get slow above about 300 MB.', 'A large file without overviews is read once in the background, so that the page can show the whole image. You can go on meanwhile. The small versions it makes are kept in this browser, not in your file. The images you label on never come from them. "Build overviews" is only for a copy with overviews to use in ArcGIS or QGIS.', 'A URL is the address of the file itself (https://, as a rule ending in .tif), not of the page around it. The server has to let web pages read parts of its files (range requests and CORS); if it does not, the page says so: download the file and open it with Choose file.', 'A URL to try, a Sentinel-2 image of Lesvos in true colour: https://e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com/sentinel-2-c1-l2a/35/S/MD/2025/9/S2A_T35SMD_20250923T091703_L2A/TCI.tif', 'A satellite image found here is read once into the page. Where one tile of the satellite does not cover your area, tiles of the same day are put together, and a part no tile of that day covers comes from the nearest date, which the list says. With the 10 Sentinel-2 bands at 10 m about 800 km² fit, or 2,000 km² on a computer with 8 GB of memory and 4,500 km² with 16 GB (in Edge or Chrome); fewer bands, 20 m pixels or Landsat fit more, and the panel offers what fits.','Band names in the file let the app suggest the band roles in step 2.'] },
      { status: 'check',
        purpose: interp ? 'What each band is. This comes from the project file and is locked.' : 'What each band is, so the app can offer the right views.',
        todo: interp ? 'Nothing to change. Look at it if you want to know which band feeds which view.' : ['The roles are suggested from the band names in the file. Correct any that is wrong.', 'Each role can be used once. Give "Other" to bands you only want as values, "Ignore" to bands you do not want at all.'],
        limits: interp ? '' : 'A file without band names gets "Other" for every band: set the roles by hand, or no view is possible.' },
      { status: 'required',
        purpose: interp ? 'The sample points. It must be the same file the project was set up with.' : 'The sample points to label, one row or feature per point.',
        accepts: interp ? '' : ['CSV (.csv, .txt, .tsv)', 'GeoJSON (.geojson, .json)', 'Shapefile zipped into one file (.zip)', 'GeoPackage (.gpkg)'],
        todo: interp ? 'Open the points file the coordinator sent with the project file.' : '',
        needs: interp ? '' : ['CSV: a header row and two coordinate columns (x, y or lon, lat)', 'other formats: point features (lines and polygons are ignored)', 'a column with point ids is best; without one the rows are numbered P0001, P0002 and so on', 'unique point ids'],
        tryWith: interp ? '' : [{ file: 'points_demo_utm.csv', note: 'x, y in UTM' }, { file: 'points_demo_latlon.csv', note: 'lat, lon' }, 'points_demo_wgs84.geojson', 'points_demo_utm_shp.zip', 'points_demo_utm.gpkg'],
        limits: interp ? '' : ['CSV coordinate columns are found by name (x, y, easting, northing, lon, lat, longitude, latitude); choose them yourself if they are named differently.', 'A CSV with x and y uses the coordinate system written in its crs column (for example EPSG:32635) when it has one. Without that column, or when it says "custom" (a map without an EPSG code), the app asks which system the points use: confirm the system of the raster, take the system of an open raster, or type an EPSG code, WKT or PROJ text.', 'A zipped Shapefile should hold the .shp, .dbf and .prj. Without the .prj the file does not say its coordinate system: set it here.', 'GeoJSON counts as longitude and latitude (WGS 84) unless the file names another system.', 'The points files made by "Design a sample" open as they are: the CSV files state their coordinate system in the crs column, the GeoJSON is in longitude and latitude. Give interpreters the file *_sample_interpreters.csv, which does not name the map class of the points.', 'Spare points of a sample (field backup = 1) replace points that the interpreter labels Unclear, by default. You can also label them like the other points, or leave them out. Replacing needs the group column of the points files of "Design a sample".'] },
      { status: 'check',
        purpose: interp ? 'Where the points land on the raster. The systems come from the project file.' : 'Where the points land on the raster, so a wrong coordinate system shows before anyone labels.',
        todo: ['Open this step once: the app places every point on the raster and reads the pixel under it.', interp ? 'Check that the points land on the image.' : 'If points land outside, change the coordinate system of the points or swap the two coordinates.'],
        limits: ['Points outside the raster or on NoData are left out and listed in the project record.', 'The background map is only there to help you see the place. Its tiles come from Esri or OpenStreetMap; choose None to ask for no tiles.'] },
      { status: interp ? 'check' : 'required',
        purpose: interp ? 'The classes and views of the project. They are locked, so every interpreter starts from the same.' : 'The classes interpreters choose from, and the views, zoom levels and stretch they look at.',
        accepts: interp ? '' : ['Class list, if you do not want to type it: JSON (.json) or CSV (.csv, .txt)'],
        needs: interp ? '' : ['JSON: {"classes": [{"name": "Tree", "key": "1"}]} or a plain list of names', 'CSV: one class per line, the key in a second column if you want', 'at least two classes'],
        todo: interp ? 'Nothing to change.' : ['Type at least two classes or load a list: every class that can occur in the area, also one that was left out of the sample. Each class gets a one-character key.', 'The views, zoom levels and stretch are filled in from the band roles and the pixel size. Change them if you need to.'],
        tryWith: interp ? '' : ['classes_demo.json'],
        limits: interp ? '' : ['The sampling record of "Design a sample" (*_sampling.json) works as a class list too: only the names and descriptions of its classes are taken.', 'Keys L, M, H and Z are taken; 9 (or 0) is taken by "Unclear" while it is offered.', 'At most six views at once.'] },
      { status: 'required',
        purpose: interp ? 'Your interpreter id. Then you can start.' : 'Who is labelling, the random order of the points, and the project file for other interpreters.',
        todo: interp ? 'Type your interpreter id: a pseudonym such as interp-02, never a name.' : ['Type an interpreter id: a pseudonym such as interp-01, never a name.', 'If others will label the same points, press Share: it makes a link, a small file or a folder to send. Or save the project file and give it to them with the same raster and points files.'],
        gives: interp ? 'After labelling: *_labels.csv and *_record.json, to send to the coordinator.' : ['*_project.json, if you save it: bands, views, classes, stretch and seed for every interpreter', 'after labelling: *_labels.csv and *_record.json'],
        limits: ['Start stays locked while a check on the right is marked ✕ or ·.', 'Labels are kept in this browser until you export them. On a shared computer, each interpreter should use their own browser profile.','To go on from another computer, load here the *_labels.csv you exported (with its *_record.json, which checks the points file).'] }
    ];
  }
  PV.guide.onSkip((page) => { if (page === GPAGE && $('s-setup').classList.contains('on')) renderStep(); });
  const lockNote = () => (S.role === 'interp' ? '<div class="note">These settings come from the project file and are locked, so every interpreter starts from the same views.</div>' : '');
  function crsRow(c, id, canChange) {
    if (!c) return '<b>not set</b> <span class="src assumed">unknown</span>' + (canChange ? ' <button class="btn sm lockable" data-chg="' + id + '">Set</button>' : '');
    return '<div class="crsrow"><b>' + esc(PV.crs.label(c)) + '</b> ' + esc(c.name) + ' <span class="src' + (/assumed|set by you/.test(c.source) ? ' assumed' : '') + '">' + esc(c.source) + '</span>' +
      (canChange ? '<button class="btn sm lockable" data-chg="' + id + '">Change</button>' : '') + '</div>' +
      '<div class="edit hidden" id="ed-' + id + '"><div class="muted">EPSG code, WKT or PROJ text. The text of a .prj file works too.</div>' +
      '<div class="row" style="margin-top:6px"><input class="inp" style="flex:1" id="in-' + id + '" placeholder="EPSG:2100"><button class="btn sm" id="ap-' + id + '">Apply</button></div><div class="err" id="er-' + id + '"></div></div>';
  }
  /* Coordinate systems the user can pick for points that do not state theirs (step 3): one entry per source with a
     usable system, as {crs, from}, de-duplicated by PV.crs.candidates. Today the sources are the raster of step 1
     and, with a project file, the raster named there. This is the one place that collects them: a future image
     source (for example a STAC item opened in this page) adds its entry here, {crs: <its system>, from: <its name>}. */
  function crsCandidates() {
    const list = [];
    if (S.R && S.rasterCrs) list.push({ crs: S.rasterCrs, from: S.R.name });
    if (S.project && S.project.raster && S.project.raster.crs) list.push({ crs: S.project.raster.crs, from: S.project.raster.name });
    return PV.crs.candidates(list);
  }
  /* why the points need a coordinate system from the user (checks ledger and step 3) */
  function crsWhy() {
    const P = S.P, t = P && P.format === 'CSV' && P.csv.mode === 'xy' ? String(P.crsText || '') : '';
    if (/^custom$/i.test(t)) return 'The crs column of the file says "custom": the points come from a map without an EPSG code.';
    if (t && !P.crs) return 'The crs column of the file says "' + (t.length > 40 ? t.slice(0, 40) + '…' : t) + '", which is not a system the app can read.';
    return 'The file does not say which coordinate system its coordinates use.';
  }
  /* step 3: the panel that asks for the points' system when the file does not state one the app can use. Three ways:
     confirm the suggested system (the one of the raster), take the system of an open raster, or type one. */
  const CRS_SUGGESTED = 'assumed: same as the raster';
  function crsChooser() {
    if (S.role !== 'coord' || !S.P || S.crsConfirmed) return '';
    const c = S.pointsCrs, guess = c && !c.missingDef && c.source === CRS_SUGGESTED ? c : null, cands = crsCandidates();
    return '<div class="edit" id="pcrs"><div class="muted">' + esc(c && c.missingDef ? 'EPSG:' + c.code + ' is not in the built-in list.' : crsWhy()) + ' Say which system the points use. Nothing is labelled until you do.</div>' +
      (guess ? '<label class="tog"><input type="checkbox" id="pconf" class="lockable"> The points are in ' + esc(PV.crs.label(guess)) + ' ' + esc(guess.name) + ', like the raster</label>' : '') +
      '<div class="row" style="margin-top:6px"><label class="muted" for="pcand" style="min-width:150px">Same as an open raster</label><select class="inp" id="pcand" style="flex:1 1 0;min-width:0"' + (cands.length ? '' : ' disabled') + '>' +
      (cands.length ? '<option value="">Choose a coordinate system</option>' + cands.map((e, i) => '<option value="' + i + '">' + esc(e.text) + '</option>').join('') : '<option value="">No raster with a coordinate system is open yet</option>') + '</select></div>' +
      '<div class="row" style="margin-top:6px"><label class="muted" for="ptype" style="min-width:150px">Or type it</label><input class="inp" style="flex:1" id="ptype" placeholder="EPSG:2100, or WKT or PROJ text" autocomplete="off"><button class="btn sm" id="ptypego">Use</button></div>' +
      '<div class="muted" id="ptypeok" style="margin-top:4px"></div><div class="err" id="ptypeer"></div></div>';
  }
  function wireChooser() {
    if (!$('pcrs')) return;
    const done = (c) => { S.pointsCrs = c; S.crsConfirmed = true; invalidateCheck(); rerender(); };
    if ($('pconf')) $('pconf').onchange = (e) => { if (e.target.checked) done(Object.assign({}, S.pointsCrs, { source: 'confirmed by you: same as the raster' })); };
    const cands = crsCandidates();
    $('pcand').onchange = (e) => { const en = cands[+e.target.value]; if (e.target.value !== '' && en) done(Object.assign({}, en.crs, { source: 'set by you, from ' + en.from })); };
    const inp = $('ptype'), ok = $('ptypeok'), er = $('ptypeer');
    inp.oninput = () => {
      er.textContent = '';
      let c = null; try { c = inp.value.trim() ? PV.crs.parseUser(inp.value) : null; } catch (e) { c = null; }
      ok.textContent = c ? 'Reads as ' + (c.code ? 'EPSG:' + c.code + ' ' : '') + c.name + (c.units === 'degree' ? ' (in degrees)' : '') + '.' : '';
    };
    const use = () => { try { done(PV.crs.parseUser(inp.value)); } catch (e) { ok.textContent = ''; er.textContent = e.message; } };
    $('ptypego').onclick = use;
    inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); use(); } };
  }
  function wireCrs(id, set) {
    const b = document.querySelector('[data-chg="' + id + '"]'); if (!b) return;
    b.onclick = () => { const e = $('ed-' + id); if (e) e.classList.toggle('hidden'); else { const v = prompt('EPSG code, WKT or PROJ text'); if (v) apply(v); } };
    const apply = (v) => { try { set(PV.crs.parseUser(v)); invalidateCheck(); rerender(); } catch (e) { const er = $('er-' + id); if (er) er.textContent = e.message; else alert(e.message); } };
    const ap = $('ap-' + id); if (ap) ap.onclick = () => apply($('in-' + id).value);
  }
  /* onFile(file, handle): handle is a FileSystemFileHandle when the browser gives one (Chromium: the file picker of
     the File System Access API, or a dropped file), so a saved project can open the same file again later; else null */
  function dropZone(zoneId, inputId, onFile, kind) {
    const z = $(zoneId), inp = $(inputId);
    if (!z || !inp) return;
    inp.onchange = () => inp.files[0] && onFile(inp.files[0], null);
    inp._pvOpen = (l) => onFile(l[0].file, l[0].handle);    // a file offered from the work folder comes in with its handle (js/workfolder.js)
    const lab = inp.closest('label');
    if (FSA && kind && lab) lab.addEventListener('click', async (e) => {
      if (e.target === inp || fsaOff) return;                // the plain file input, used when the picker is not available
      e.preventDefault();
      try { const [h] = await window.showOpenFilePicker({ types: PICK[kind], multiple: false }), f = await h.getFile(); if (!PV.emptyFile([f], inp)) onFile(f, h); }
      catch (err) { if (!(err && err.name === 'AbortError')) { console.warn('file picker', err); fsaOff = true; inp.click(); } }   // from now on the plain file input
    });
    z.ondragover = (e) => { e.preventDefault(); z.classList.add('over'); };
    z.ondragleave = () => z.classList.remove('over');
    z.ondrop = (e) => {
      e.preventDefault(); z.classList.remove('over');
      const it = e.dataTransfer.items && e.dataTransfer.items[0], f = e.dataTransfer.files[0];
      const hp = it && it.getAsFileSystemHandle ? it.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null);
      if (f) hp.then((h) => onFile(f, h && h.kind === 'file' ? h : null));
    };
  }

  const BODY = [
    /* 1 raster */
    () => {
      const R = S.R;
      let h = '<h2>Raster</h2><p class="sub muted">' + (openLine('raster', 'image') || 'A GeoTIFF on your computer, or a Cloud-Optimised GeoTIFF on the web. ') + 'Only small windows around the points are read; nothing is uploaded.</p>';
      h += PV.stacpanel ? PV.stacpanel.top(S) : '';                       // a project whose image came from "Find imagery": one Load button
      h += '<div class="drop" id="rdrop"><svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="#3A4F66" stroke-width="1.6" d="M4 5h16v14H4zM4 15l5-5 4 4 3-3 4 4"/></svg>' +
        '<div>' + (R ? '<div class="fn">' + esc(R.name) + '</div><div class="muted">' + (R.composite ? esc(R.where) : R.virtual ? 'from ' + esc(R.source.provider) + ', held in this tab; the project file loads it again' : R.builtFrom ? esc(PV.overviews.copyLine(R)) : R.isFile ? (R.size / 1e6).toFixed(1) + ' MB, read from disk, not uploaded' : 'read from the web with range requests') + '</div>' : '<div class="fn">Drop a GeoTIFF here</div><div class="muted">.tif or .tiff, any size</div>') + '</div>' +
        '<label class="btn" style="margin-left:auto">Choose file<input type="file" id="rfile" accept=".tif,.tiff,image/tiff" hidden></label></div>' +
        '<div class="or"><span class="muted">or URL</span><input class="inp" style="flex:1" id="rurl" aria-label="URL of a Cloud-Optimised GeoTIFF" placeholder="https://…/image.tif, a Cloud-Optimised GeoTIFF" value="' + esc(S.urlTry || '') + '"><button class="btn sm" id="rurlgo">Open</button></div>' +
        (PV.stacpanel ? PV.stacpanel.entry(S) : '') +
        (S.role === 'coord' && !S.R && !S.resume ? '<p class="muted ownproj">Changing a project you saved? <label class="lnk" for="coordProj">Open its project file</label><input type="file" id="coordProj" class="free" accept=".json,application/json" hidden></p>' : '') +
        '<div id="rstat" class="muted" style="margin-top:6px"></div>' + (S.rasterErr ? '<div class="note fail">' + esc(S.rasterErr) + '</div>' : '');
      if (R) {
        h += '<figure class="rprev" id="rprev">' + previewHtml() + '</figure><table class="kv num"><tr><td class="k">Size</td><td>' + R.W + ' × ' + R.H + ' pixels, ' + R.nb + ' bands, ' + R.dtype + '</td></tr>' +
          '<tr><td class="k">Layout</td><td>' + (R.tiled ? 'Tiled ' + R.tileW + ' × ' + R.tileH : 'Stripped') + ', ' + R.compression + ', ' + (R.ovr.length ? R.ovr.length + ' overviews (' + R.ovr.map((o) => '1/' + Math.round(o.factor)).join(', ') + ')' : 'no overviews') + '</td></tr>' +
          '<tr><td class="k">Pixel size</td><td>' + PV.fmt(R.px) + ' × ' + PV.fmt(R.py) + '</td></tr>' +
          '<tr><td class="k">NoData</td><td>' + PV.raster.nodataText(R.nodata, R.dtype) + '</td></tr>' +
          '<tr><td class="k">Coordinate system</td><td>' + crsRow(S.rasterCrs, 'r', S.role === 'coord') + '</td></tr></table>';
        if (PV.levels) h += PV.levels.lineHtml(R);
        if (!R.ovr.length && PV.overviews && PV.overviews.can(R)) h += '<div class="or stac-or">' + PV.overviews.linkHtml('image', true) + '</div>';   // js/overviews.js
      }
      return h;
    },
    /* 2 bands */
    () => {
      if (!S.R) return '<h2>Band roles</h2><div class="note">Open a raster first.</div>';
      return '<h2>Band roles</h2><p class="sub muted">Tell the app what each band is, so it can offer the right views. Suggested from the band names in the file.</p>' + lockNote() +
        '<table class="kv"><tr><th>Band</th><th>Name in file</th><th>Role</th></tr>' + S.R.names.map((n, i) => '<tr><td class="num">' + (i + 1) + '</td><td>' + esc(n || '(no name)') + '</td><td><select class="inp role" data-i="' + i + '" aria-label="Role of band ' + (i + 1) + '">' +
        PV.views.ROLES.map((r) => '<option' + (r === S.roles[i] ? ' selected' : '') + '>' + r + '</option>').join('') + '</select></td></tr>').join('') + '</table>' + typedHtml();
    },
    /* 3 points */
    () => {
      const P = S.P;
      let h = '<h2>Points</h2><p class="sub muted">' + (openLine('points', 'points file') || 'CSV, GeoJSON, a zipped Shapefile or a GeoPackage. The format is found from the file name.') + '</p>' +
        '<div class="drop" id="pdrop"><svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><circle cx="7" cy="8" r="2" fill="#3A4F66"/><circle cx="16" cy="6" r="2" fill="#3A4F66"/><circle cx="12" cy="15" r="2" fill="#3A4F66"/><circle cx="18" cy="17" r="2" fill="#3A4F66"/></svg>' +
        '<div>' + (P ? '<div class="fn">' + esc(P.name) + '</div><div class="muted">' + P.format + ', ' + P.rows.length + ' rows</div>' : '<div class="fn">Drop a points file here</div><div class="muted">.csv, .geojson, .zip (Shapefile), .gpkg</div>') + '</div>' +
        '<label class="btn" style="margin-left:auto">Choose file<input type="file" id="pfile" accept=".csv,.txt,.tsv,.geojson,.json,.zip,.gpkg" hidden></label></div>' +
        (S.pointsErr ? '<div class="note fail">' + esc(S.pointsErr) + '</div>' : '');
      if (!P) return h;
      const opt = (list, v, extra) => (extra || '') + list.map((f) => '<option' + (f === v ? ' selected' : '') + '>' + esc(f) + '</option>').join('');
      h += '<table class="kv">';
      if (P.layers && P.layers.length > 1) h += '<tr><td class="k">Layer</td><td><select class="inp" id="player">' + P.layerNames.map((l, i) => '<option value="' + esc(l) + '"' + (l === P.layer ? ' selected' : '') + '>' + esc(P.layers[i]) + '</option>').join('') + '</select></td></tr>';
      if (P.format === 'CSV') {
        /* what the x and y of the file are: longitude and latitude for a geographic system, projected otherwise (#40) */
        const xyKind = S.pointsCrs && !S.pointsCrs.missingDef ? (S.pointsCrs.units === 'degree' ? ' (longitude, latitude)' : ' (projected)') : '';
        h += '<tr><td class="k">Coordinates</td><td><div class="row"><select class="inp" id="pmode" aria-label="Kind of coordinates"><option value="xy"' + (P.csv.mode === 'xy' ? ' selected' : '') + '>x and y' + xyKind + '</option><option value="lonlat"' + (P.csv.mode === 'lonlat' ? ' selected' : '') + '>longitude and latitude</option></select>' +
          '<select class="inp" id="pxf" aria-label="x or longitude column">' + opt(P.fields, P.csv.xField, '<option value="">(x / lon column)</option>') + '</select><select class="inp" id="pyf" aria-label="y or latitude column">' + opt(P.fields, P.csv.yField, '<option value="">(y / lat column)</option>') + '</select></div></td></tr>';
      }
      h += '<tr><td class="k">Point id</td><td><select class="inp" id="pid" aria-label="Point id column"><option value="">(row number: P0001, P0002…)</option>' + opt(P.fields, P.idField) + '</select></td></tr>' +
        '<tr><td class="k">Other fields</td><td class="muted">' + (P.fields.filter((f) => f !== P.idField).map(esc).join(', ') || 'none') + '. Never shown while labelling; copied to the export.</td></tr>' +
        (() => {
          const n = spareIds().size; if (!n) return '';
          const m = spareMode(), opt = (v, t, dis) => '<option value="' + v + '"' + (m === v ? ' selected' : '') + (dis ? ' disabled' : '') + '>' + t + '</option>';
          return '<tr><td class="k">Spare points</td><td><select class="inp" id="pspare"' + (S.role === 'interp' ? ' disabled' : '') + '>' + opt('replace', 'Use them to replace unclear points', !canReplace()) + opt('label', 'Label the spare points too') + opt('out', 'Leave them out') + '</select>' +
            '<div class="muted" style="margin-top:4px">' + n + ' of the ' + S.built.pts.length + ' points are spare points (field backup = 1). ' +
            (m === 'replace' ? 'When a point is labelled Unclear, the next spare point of the same stratum, in the order drawn, is added at the end of the list. Other labels never bring in a spare point. ' : m === 'label' ? 'They are labelled like the other points. ' : 'They are not labelled. ') +
            (canReplace() ? '' : 'Replacing unclear points is not available for this file: it has no group or stratum_code column that tells which spare point belongs with which point. ') +
            (S.role === 'interp' ? 'This choice comes from the project file.' : 'The choice is saved in the project file and in the record.') + '</div></td></tr>';
        })() +
        '<tr><td class="k">Coordinate system</td><td>' + (() => { const ch = crsChooser(); return crsRow(S.pointsCrs, 'p', S.role === 'coord' && !ch) + ch; })() + '</td></tr></table>';
      if (S.built && S.built.pts.length) {
        const p = S.built.pts[0];
        h += '<p class="muted" style="margin-top:10px">First point: id ' + esc(p.id) + ', coordinates ' + PV.fmt(p.x) + ', ' + PV.fmt(p.y) + ' as read from the file.</p>';
      }
      if (S.role === 'coord' && PV.share) h += PV.share.toldHtml();
      return h;
    },
    /* 4 coordinate systems */
    () => {
      if (!S.R || !S.P) return '<h2>Coordinate systems</h2><div class="note">Open a raster and a points file first.</div>';
      const K = S.check;
      let h = '<h2>Coordinate systems</h2><p class="sub muted">Where the points land on the raster. Change either system, or swap the axes, and the counts update.</p>' + lockNote() +
        '<div class="crspair"><div class="crscard"><div class="muted">Points</div>' + crsRow(S.pointsCrs, 'p4', S.role === 'coord') +
        '<label class="tog"><input type="checkbox" id="swap"' + (S.swap ? ' checked' : '') + '> Swap the two coordinates (lat, lon order)</label></div>' +
        '<div class="arrow">' + (PV.crs.same(S.pointsCrs, S.rasterCrs) ? 'same system' : 'reprojected<br>with proj4') + '</div>' +
        '<div class="crscard"><div class="muted">Raster</div>' + crsRow(S.rasterCrs, 'r4', false) + '<div class="muted" style="margin-top:6px">Change it in step 1.</div></div></div>';
      if (!S.crsConfirmed) h += '<div class="note warn">Choose the points coordinate system in step 3 first.</div>';
      h += '<div class="mapwrap"><div class="map" id="map">' + (useLeaflet() ? '' : mapSvg()) + '<div class="legend"><span><i style="background:#2872fa"></i>on valid pixels</span><span><i style="background:#b3261e"></i>left out</span>' + (useLeaflet() ? '' : '<span><i style="background:#e1e8ed;border-radius:2px"></i>raster extent</span>') + '</div></div><div class="counts">';
      if (K.state === 'running') h += '<div class="count"><div class="muted">' + esc(K.msg || 'Checking…') + '</div><div class="prog"><i style="width:' + Math.round(100 * (K.p || 0)) + '%"></i></div></div>';
      if (K.state === 'done') {
        const list = (a) => (a.length && a.length <= 12 ? ': ' + a.map(esc).join(', ') : '');
        h += '<div class="count"><div class="n num">' + K.inside.length + '</div><div class="muted">points on valid pixels</div></div>' +
          '<div class="count' + (K.out.length ? ' bad' : '') + '"><div class="n num">' + K.out.length + '</div><div class="muted">outside the raster' + list(K.out) + '</div></div>' +
          '<div class="count' + (K.nodata.length ? ' bad' : '') + '"><div class="n num">' + K.nodata.length + '</div><div class="muted">on NoData' + list(K.nodata) + '</div></div>';
        if (!K.inside.length) h += '<div class="note warn">No point lands on the image. The points are probably in another system, or the two coordinates are swapped.</div>';
      }
      if (K.state === 'error') h += '<div class="note fail">' + esc(K.msg) + '</div>';
      return h + '</div></div>';
    },
    /* 5 classes and views */
    () => {
      let h = '<h2>Classes and views</h2><p class="sub muted">What interpreters choose from, and what they look at.</p>' + lockNote() + '<div class="two"><div><h3 style="margin-bottom:8px">Classes</h3>' +
        '<div class="row muted" style="margin-bottom:8px">Type them, or load a JSON or CSV file. <label class="btn sm lockable">Load file<input type="file" id="cfile" accept=".json,.csv,.txt" hidden></label></div>' +
        '<div class="muted" style="display:grid;grid-template-columns:40px 1fr;gap:6px;margin-bottom:4px"><span>Key</span><span>Class name</span></div>' +
        S.classes.map((c, i) => '<div class="cls"><input class="inp key num" value="' + esc(c.key) + '" data-ck="' + i + '" maxlength="1" aria-label="Key for ' + esc(c.name) + '"><input class="inp" value="' + esc(c.name) + '" data-cn="' + i + '" aria-label="Class name"><button class="lockable" data-cx="' + i + '" aria-label="Remove ' + esc(c.name) + '">✕</button></div>').join('') +
        '<button class="btn sm lockable" id="cadd">Add class</button><div class="err" id="cerr"></div>' +
        '<label class="tog" style="margin-top:12px"><input type="checkbox" id="cunc"' + (S.unclear ? ' checked' : '') + '> Offer “Unclear” (key ' + unclearKey() + ')</label>' +
        '<label class="tog"><input type="checkbox" id="cnote"' + (S.note ? ' checked' : '') + '> Optional note per point</label>' +
        '<div class="muted">Confidence (low, medium, high) is asked for every class, not for Unclear. The list is kept in key order.</div></div><div>';
      if (!S.R) h += '<div class="note">Open a raster to choose views.</div>';
      else {
        const av = PV.views.available(S.roles).map((v) => v.k);
        h += '<h3 style="margin-bottom:8px">Views <span class="muted" style="font-weight:400">(up to ' + PV.views.MAX + ')</span></h3>' + PV.views.VIEWS.map((V) => {
          const ok = av.includes(V.k), on = S.views.includes(V.k);
          const sw = V.ramp ? PV.rampCss(V.ramp) : V.k === 'rgb' ? 'linear-gradient(90deg,#6b8f4e,#b8a98a,#8a8f95)' : V.k === 'cir' ? 'linear-gradient(90deg,#c8323c,#e7a0a0,#6f7f9a)' : 'linear-gradient(90deg,#3f7f3f,#c8b46e,#7d6bb0)';
          return '<label class="vw' + (ok ? '' : ' off') + '"><input type="checkbox" data-v="' + V.k + '" aria-label="' + esc(PV.views.viewName(V, S.R, S.roles)) + '"' + (on ? ' checked' : '') + (ok || on ? '' : ' disabled') + '><span class="sw" style="background:' + sw + '"></span>' + esc(PV.views.viewName(V, S.R, S.roles)) + viewHelp(V) +
            '<span class="req">' + (ok ? V.req.join(', ') : 'needs ' + V.req.filter((r) => !S.roles.includes(r)).join(', ')) + '</span></label>';
        }).join('') + PV.columns.setupHtml(S);
        const units = S.rasterCrs ? S.rasterCrs.units : 'm';
        h += '<h3 style="margin:16px 0 6px">Zoom levels</h3><div class="muted" style="margin-bottom:6px">From the pixel size (' + PV.fmt(S.R.px) + (units === 'degree' ? '°' : ' m') + '). ×4 shows each pixel as 4 × 4 screen pixels; ×1/4 puts 4 × 4 pixels in one screen pixel.</div><div class="row">' +
          S.mags.map((m, i) => '<select class="inp num" data-m="' + i + '" aria-label="Zoom level ' + (i + 1) + '">' + ZSTEPS.concat(ZSTEPS.includes(m) ? [] : [m]).sort((a, b) => b - a).map((o) => '<option value="' + o + '"' + (o === m ? ' selected' : '') + '>' + PV.magLabel(o) + '</option>').join('') + '</select>').join('') + '</div>' +
          '<div class="muted num" style="margin-top:6px">' + S.mags.map((m) => PV.magLabel(m) + ': ' + PV.fmtLen((S.chipPx / m) * S.R.px, units) + ' across').join(', ') + '</div>' +
          '<h3 style="margin:16px 0 6px">Stretch</h3><div class="row"><input class="inp num n" type="number" id="slo" aria-label="Stretch from, percent" min="0" max="20" step="0.5" value="' + S.lo + '"> to <input class="inp num n" type="number" id="shi" aria-label="Stretch to, percent" min="80" max="100" step="0.5" value="' + S.hi + '"> % <span class="muted">for the whole image, not per chip</span></div>';
      }
      return h + '</div></div>';
    },
    /* 6 session */
    () => {
      const K = S.check;
      let h = '<h2>Session</h2><p class="sub muted">Who is labelling, and the random order of the points.</p>' +
        '<table class="kv"><tr><td class="k">Interpreter id</td><td><input class="inp" id="iid" aria-label="Interpreter id" value="' + esc(S.interp) + '" placeholder="interp-01" autocomplete="off"> <span class="muted">a pseudonym, not a name</span></td></tr>' +
        '<tr><td class="k">Random order seed</td><td><span class="num"><b>' + S.seed + '</b></span> ' + (S.role === 'coord' ? '<button class="btn sm" id="reseed">New seed</button> <span class="muted">saved in the project file</span>' : '<span class="muted">from the project file</span>') + '</td></tr>' +
        '<tr><td class="k">Points to label</td><td class="num">' + (K.state === 'done' ? labelSet().length + (labelSet().length < K.inside.length ? ' <span class="muted">(' + (K.inside.length - labelSet().length) + (spareMode() === 'replace' ? ' spare points kept to replace unclear points)' : ' spare points left out)') + '</span>' : '') : 'checked in step 4') + '</td></tr>' +
        '<tr><td class="k">Stretch</td><td>' + (S.stretchState === 'running' ? '<span class="muted">' + esc(S.stretchMsg) + '</span><div class="prog"><i id="sprog" style="width:0"></i></div>' : S.stretch && S.stretchKey === stretchKey() ? esc(S.stretch.how) : S.role === 'interp' && S.stretch ? 'from the project file' : '<button class="btn sm" id="sgo">Compute now</button>') + '</td></tr>' +
        '<tr><td class="k">Hidden while labelling</td><td>Coordinates, point ids, all other fields, model predictions, other interpreters’ labels</td></tr>' +
        '<tr><td class="k">Labels from another computer</td><td><label class="btn sm">Load labels file<input type="file" id="limp" accept=".csv,.txt,.json" multiple hidden></label> <span class="muted">optional: a *_labels.csv you exported, to go on where you left off</span>' +
        '<div id="limpbox">' + importLine() + '</div></td></tr></table>' + (PV.aiUi ? PV.aiUi.sessionLink() : '');
      if (S.resume && S.resume.ready && S.resume.n) h += '<div class="note">Everything is restored. ' + S.resume.n + (S.resume.n === 1 ? ' label is' : ' labels are') + ' waiting: press Start labelling to go on.</div>';
      if (S.role === 'coord') h += '<div class="foot"><button class="btn" id="psave">Save project file</button>' + (PV.share ? PV.share.button() : '') + '<span class="muted">Share makes one link, file or folder with all an interpreter needs.</span></div>' + (PV.share ? PV.share.html() : '');
      if (blocking()) h += '<p class="muted" id="lockmsg" style="margin-top:14px' + (S.role === 'interp' || checks().some((c) => c.st === 'fail') ? ';color:var(--fail)' : '') + '">Start stays locked until the checks on the right marked ✕ or · are resolved.</p>';
      return h;
    }
  ];

  const WIRE = [
    () => {
      dropZone('rdrop', 'rfile', (f, h) => { S.handles.raster = h; openRaster(f); }, 'raster');
      const url = $('rurl');
      /* in memory only: a redraw of the step, or an address that does not open, keeps it in its field to be corrected; not one with a key in it (urlSecret), as the assistant reads the fields of the page */
      const keepUrl = (u) => { S.urlTry = urlKept(u.trim()) ? u : ''; };
      url.oninput = () => keepUrl(url.value);
      $('rurlgo').onclick = () => { const u = url.value.trim(); if (!u) return; keepUrl(u); S.handles.raster = null; openRaster(u); };
      url.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('rurlgo').click(); } };
      const pv = $('rprev'), gb = pv && $('stepBody').querySelector('.gbox'); if (gb) gb.insertAdjacentElement('beforebegin', pv);      // at the head of the step, where it is seen: the open "What goes here" fills a laptop screen
      makePreview();
      wireCrs('r', (c) => { S.rasterCrs = c; });
      if (PV.stacpanel) PV.stacpanel.wire({ S, open: (R) => { S.handles.raster = null; return openRaster(R); }, rerender, fitViews });
    },
    () => {
      document.querySelectorAll('.role').forEach((s) => (s.onchange = () => {
        S.roles[+s.dataset.i] = s.value;
        if (!S.viewsTouched) S.views = PV.views.defaults(S.roles);
        S.views = S.views.filter((k) => !noBands().includes(k));
        const had = !!$('idxVal');
        if (had !== !!typedHtml()) rerender(); else renderChecks();   // the line about scale and offset comes and goes with the roles
      }));
      wireTyped();
    },
    () => {
      dropZone('pdrop', 'pfile', (f, h) => { S.handles.points = h; openPoints(f); }, 'points');
      const P = S.P; if (!P) return;
      if ($('player')) $('player').onchange = (e) => openPoints(P.file, { layer: e.target.value });
      if ($('pmode')) $('pmode').onchange = (e) => {
        P.csv.mode = e.target.value;
        const pk = (names) => PV.points && P.fields.find((f) => names.includes(f.toLowerCase())) || '';
        if (P.csv.mode === 'lonlat') { P.csv.xField = pk(['lon', 'long', 'lng', 'longitude']) || P.csv.xField; P.csv.yField = pk(['lat', 'latitude']) || P.csv.yField; }
        csvCrs(); rebuild();
      };
      if ($('pxf')) $('pxf').onchange = (e) => { P.csv.xField = e.target.value; rebuild(); };
      if ($('pyf')) $('pyf').onchange = (e) => { P.csv.yField = e.target.value; rebuild(); };
      $('pid').onchange = (e) => { P.idField = e.target.value; rebuild(); };
      if ($('pspare')) $('pspare').onchange = (e) => { S.spares = ['replace', 'label', 'out'].includes(e.target.value) ? e.target.value : null; rerender(); };
      if (PV.share) PV.share.wireTold();
      wireChooser();
      wireCrs('p', (c) => { S.pointsCrs = c; S.crsConfirmed = true; });
    },
    () => {
      if (!$('swap')) return;                               // no raster or points yet: the step only says so
      wireCrs('p4', (c) => { S.pointsCrs = c; S.crsConfirmed = true; });
      $('swap').onchange = (e) => { S.swap = e.target.checked; invalidateCheck(); rerender(); };
      mountMap();
      if (S.check.state === 'idle') runCheck();
    },
    () => {
      const cl = () => { renderChecks(); };
      document.querySelectorAll('[data-ck]').forEach((k) => {
        k.oninput = () => { S.classes[+k.dataset.ck].key = k.value; cl(); };
        k.onchange = () => { if (sortClasses()) rerender(); };          // a new key moves the class to its place in key order
      });
      document.querySelectorAll('[data-cn]').forEach((k) => (k.oninput = () => { S.classes[+k.dataset.cn].name = k.value; cl(); }));
      document.querySelectorAll('[data-cx]').forEach((k) => (k.onclick = () => { S.classes.splice(+k.dataset.cx, 1); sortClasses(); rerender(); }));
      $('cadd').onclick = () => {
        const c = { name: '', key: nextKey() }; S.classes.push(c); sortClasses(); rerender();
        const el = document.querySelector('[data-cn="' + S.classes.indexOf(c) + '"]'); if (el) el.focus();
      };
      $('cunc').onchange = (e) => { S.unclear = e.target.checked; rerender(); };
      $('cnote').onchange = (e) => { S.note = e.target.checked; };
      $('cfile').onchange = async (e) => {
        const f = e.target.files[0]; if (!f) return;
        try {
          const { text, note } = await PV.fileText(f); S.classes = parseClasses(text, f.name); sortClasses(); rerender(); const n = S.classes.filter((c) => c.guide).length, out = leftOut(text, f.name);
          const say = [note, n ? n + (n === 1 ? ' class description' : ' class descriptions') + ' read too. Interpreters see them under Class guide.' : '', out.length ? 'Not in this list, because the sample leaves ' + (out.length === 1 ? 'it' : 'them') + ' out: ' + out.slice(0, 5).join(', ') + (out.length > 5 ? ' and ' + (out.length - 5) + ' more' : '') + '. Add what can occur in the area.' : ''].filter(Boolean).join(' ');
          if (say) PV.toast(say, out.length ? 9000 : 5000);
        } catch (err) { $('cerr').textContent = err.message; }
      };
      document.querySelectorAll('[data-v]').forEach((c) => (c.onchange = () => {
        S.viewsTouched = true;
        if (c.checked) { if (S.views.length >= PV.columns.maxViews(S)) { c.checked = false; PV.toast('At most ' + PV.views.MAX + ' views at once' + (PV.columns.refOn(S) ? ', with the Esri World Imagery column.' : '.')); return; } S.views.push(c.dataset.v); }
        else S.views = S.views.filter((k) => k !== c.dataset.v);
        S.views = PV.views.VIEWS.map((v) => v.k).filter((k) => S.views.includes(k));
        renderChecks();
      }));
      PV.columns.wireSetup(S, renderChecks);
      document.querySelectorAll('[data-m]').forEach((s) => (s.onchange = () => {
        const i = +s.dataset.m, m = +s.value;
        if (S.mags.some((x, j) => j !== i && x === m)) { s.value = S.mags[i]; PV.toast(PV.magLabel(m) + ' is already one of the zoom levels.'); return; }
        S.mags[i] = m; rerender();
      }));
      const pc = () => { S.lo = clampNum($('slo').value, 0, 20, 2); S.hi = clampNum($('shi').value, 80, 100, 98); $('slo').value = S.lo; $('shi').value = S.hi; renderChecks(); };   // the fields show what is used
      if ($('slo')) { $('slo').onchange = pc; $('shi').onchange = pc; }
    },
    () => {
      $('iid').oninput = async (e) => {
        S.interp = e.target.value;
        /* the id the labels file asked for is now typed: read the same files again, so the message is never stale */
        if (S.importErrWho && S.interp.trim() === S.importErrWho && S.importFiles) await importLabels(S.importFiles);
        refreshImport(); renderChecks(); if ($('lockmsg')) $('lockmsg').hidden = !blocking();   // no stale "locked" line once the id is typed
      };
      if ($('reseed')) $('reseed').onclick = () => { S.seed = PV.newSeed(); rerender(); };
      if ($('sgo')) $('sgo').onclick = () => computeStretch();
      if ($('psave')) $('psave').onclick = saveProject;
      if (PV.share) PV.share.wire();
      $('limp').onchange = async (e) => { await importLabels(Array.from(e.target.files || [])); e.target.value = ''; rerender(); };
      refreshImport();
      if (S.R && S.role === 'coord' && !(S.stretch && S.stretchKey === stretchKey()) && S.stretchState !== 'running') computeStretch();
    }
  ];

  const clampNum = (v, a, b, d) => { v = parseFloat(v); return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d; };
  function unclearKey() { const used = S.classes.map((c) => c.key); return used.includes('9') ? '0' : '9'; }
  const KEYS = '12345678abcdefgijknopqrstuvwxy', MAX_CLASSES = KEYS.length;
  function nextKey() { const used = new Set(S.classes.map((c) => c.key)); for (const k of KEYS) if (!used.has(k) && k !== '9') return k; return ''; }
  /* the class list in key order (1 to 9, 0, then letters; classes without a key last), as on the keyboard and in the
     labelling buttons. Returns true when the order changed. The order no longer matters for the labels saved in this
     browser (see storeKeyOf), so sorting is safe. */
  const KEY_ORDER = '1234567890abcdefghijklmnopqrstuvwxyz';
  function sortClasses() {
    const rank = (c) => { const i = KEY_ORDER.indexOf(String(c.key || '').trim().toLowerCase()); return i < 0 ? 99 : i; };
    const before = S.classes.slice();
    S.classes = S.classes.map((c, i) => [c, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
    return S.classes.some((c, i) => c !== before[i]);
  }
  /* the columns of a CSV class list by its header, as sample.html reads them (js/sample.js, readClassList), plus a
     description; null: no such header. A file with coordinates or ids is a points file, whatever else it holds */
  function classColumns(row) {
    const head = row.map((h) => String(h).trim().toLowerCase()), ix = (re) => head.findIndex((h) => re.test(h));
    const c = { name: ix(/^(name|class|label)$/), code: ix(/^(code|value)$/), key: ix(/^key$/), guide: ix(/^(description|guide)$/) };
    if (head.length > 2 && head.some((h) => /^(x|y|lon|lat|lng|long|longitude|latitude|easting|northing|crs|fid|id|.*_id)$/.test(h))) return null;
    if (c.name < 0 && c.code >= 0 && head.length > 1) throw new Error('This CSV has no name column. Use the columns code,name.');
    return c.name >= 0 && (c.name === 0 || c.code >= 0 || c.key >= 0) && (head.length < 3 || c.code >= 0 || c.key >= 0 || c.guide >= 0) ? c : null;
  }
  /* the classes that a sampling record names as left out of the sample: they can still be the class of a point */
  function leftOut(text, name) {
    if (!/\.json$/i.test(name)) return [];
    const j = JSON.parse(text); return j && j.kind === 'point-verification-sampling' ? (j.excluded || []).map((c) => String(c.name || c.code)).filter((x) => !S.classes.some((c) => c.name === x)) : [];
  }
  function parseClasses(text, name) {
    let list = [];
    if (/\.json$/i.test(name)) {
      let j = PV.json(text); if (j && !Array.isArray(j)) j = (j.kind === 'point-verification-sampling' ? j.strata : j.classes) || [];   // a sampling record names its classes too
      list = j.map((c) => (typeof c === 'string' ? { name: c } : { name: c.name || c.label || c.class, key: c.key != null ? String(c.key) : undefined, guide: c.guide || c.description }));
    } else {
      const rows = Papa.parse(text.trim(), { skipEmptyLines: true }).data;
      const wide = rows.reduce((m, r) => Math.max(m, r.length), 0), at = rows.length ? classColumns(rows[0]) : null, cell = (r, i) => (i >= 0 && r[i] != null ? String(r[i]).trim() : undefined);
      if (wide > 2 && !at) throw new Error('This does not look like a class list: it has ' + wide + ' columns. Use one class per line, with its key in a second column if you want.');
      /* without a header: a name per line with its key, or a code and a name (10,Tree) when every line reads so */
      const coded = !at && rows.every((r) => /^-?\d+$/.test(cell(r, 0)) && cell(r, 1) && !/^-?\d+$/.test(cell(r, 1))) && rows.some((r) => cell(r, 1).length > 1);
      const c = at || (coded ? { name: 1, code: 0, key: -1, guide: -1 } : { name: 0, code: -1, key: 1, guide: -1 });
      if (at) rows.shift();
      const k = c.key >= 0 ? c.key : c.code >= 0 ? c.code : c.guide < 0 && c.name === 0 ? 1 : -1;      // a code of one character is the key, as in a file of name,code
      list = rows.map((r) => ({ name: cell(r, c.name) || '', key: cell(r, k), guide: cell(r, c.guide) }));
    }
    list = list.filter((c) => c.name);
    if (list.length < 2) throw new Error('The file needs at least two classes.');
    if (list.length > MAX_CLASSES) throw new Error('This file lists ' + list.length + ' classes. A class list can hold at most ' + MAX_CLASSES + ', because every class needs its own key.');
    const out = [];
    for (const c of list) { const k = c.key && c.key.length === 1 ? c.key : ''; out.push(Object.assign({ name: String(c.name), key: k }, c.guide && String(c.guide).trim() ? { guide: String(c.guide).trim() } : {})); }   // guide: the "Class guide" of the labelling screen, which an AI interpreter reads too
    out.forEach((c) => { if (!c.key) { S.classes = out; c.key = nextKey(); } });
    return out;
  }

  /* the list of the assistant (js/assist_act.js): a key that is taken, or that labelling needs, is replaced by a free one */
  function setClasses(list) {
    const used = new Set();
    S.classes = parseClasses(JSON.stringify(list.map((c) => { let k = String(c.key || '').trim().toLowerCase(); if (k.length !== 1 || used.has(k) || RESERVED.includes(k) || (S.unclear && k === '9')) k = ''; if (k) used.add(k); return { name: c.name, key: k, guide: c.guide }; })), 'list.json');
    sortClasses(); rerender();
  }

  /* ---------------- raster ---------------- */
  /* The views chosen before that the bands of a new image cannot show are left out, and one line names them; the others
     and their order stay. With none left, the usual views of the image. Bands added to an image open it before its roles
     are back (js/composite.js, js/elevation.js: S.rolesLater), and look again themselves. */
  const noBands = () => { const av = new Set(PV.views.available(S.roles).map((v) => v.k)); return S.views.filter((k) => !av.has(k)); };
  const viewNames = (l) => l.map((k) => PV.views.byKey(k)).map((v) => (v ? PV.views.viewName(v, S.R, S.roles).replace(/ \(.*\)$/, '') : '')).filter(Boolean).join(', ');
  function fitViews() {
    const no = noBands(); if (!no.length) return;
    const names = viewNames(no);
    S.views = S.views.filter((k) => !no.includes(k));
    if (!S.views.length) { S.views = PV.views.defaults(S.roles); S.viewsTouched = false; }
    PV.toast('This image has no bands for ' + names + ', so ' + (no.length > 1 ? 'they are' : 'it is') + ' not among the views.', 7000);
  }
  /* Another image opened in a setup that has classes or points already: they were set on the image before, and nothing on
     the page said so, so they could go into the project of the new image unseen. A line at the top of every step names them,
     with "Start clean" and "Keep them", until one is pressed or the user has replaced both. The setup of the image before
     stays as it is on the start page (it was written over before); "Keep them" goes on with it on the new image instead. */
  const classNames = () => S.classes.map((c) => c.name).join('\n');
  /* a satellite scene on the same pixels is the same image with elevation or other bands added to it, or taken away */
  const sceneOf = (R) => (R.virtual && R.source && R.source.item ? [R.source.collection, R.source.item, R.W, R.H].concat(R.origin, R.px).join('|') : '');
  function newImage(now, own) {
    const was = S.img, same = (a, b) => a.fp === b.fp || (!!a.sha && a.sha === b.sha) || (!!a.scene && a.scene === b.scene);
    S.img = now;
    if (S.carried && same(S.carried.img, now)) { dropCarried(true); return; }        // back to the image they were set on
    if (!own || S.role !== 'coord' || S.carried || !was || same(was, now) || (S.resume && !S.resume.ready) || !(S.classes.length || S.P)) return;
    let old = '';
    if (SS && S.R) {
      const h = S.handles; clearTimeout(SETUP.t);
      S.handles = SETUP.h; saveSetup(); S.handles = h;                               // the handle of the new file is in its place already
      if (SETUP.kept) { old = SETUP.id; SETUP.id = SS.newId(); SETUP.kept = false; SETUP.h = {}; }
    }
    S.carried = { img: was, old, classes: classNames(), points: S.P ? S.P.sha256 : '' };
  }
  function dropCarried(forget) { const c = S.carried; S.carried = null; if (forget && c && c.old && SS) SS.forget(SPAGE, c.old); }
  function carriedHtml() {
    const c = S.carried; if (!c || S.role !== 'coord' || !S.R) return '';
    const cls = !!S.classes.length && classNames() === c.classes, pts = !!S.P && S.P.sha256 === c.points, l = S.classes.map((x) => x.name).filter(Boolean);
    if (!cls && !pts) { S.carried = null; return ''; }                                // the user replaced them
    return '<div class="note warn" id="carried" role="status"><b>' + (cls && pts ? 'The classes and the points' : cls ? 'The classes' : 'The points') + ' of this setup come from another image.</b> You set ' +
      [cls ? l.length + (l.length === 1 ? ' class (' : ' classes (') + esc(l.slice(0, 6).join(', ')) + (l.length > 6 ? ' and ' + (l.length - 6) + ' more' : '') + ')' : '', pts ? 'the points file ' + esc(S.P.name) : ''].filter(Boolean).join(' and ') +
      ' with ' + esc(c.img.name) + ', and the image is now ' + esc(S.R.name) + '. Start clean leaves only the image here' + (c.old ? ', and the setup on ' + esc(c.img.name) + ' stays on the start page. Keep them goes on with this setup in its place' : '') + '.<div class="row" style="margin-top:8px"><button type="button" class="btn sm" id="cleanSet">Start clean</button><button type="button" class="btn sm" id="keepSet">Keep them</button></div></div>';
  }
  function keepCarried() { dropCarried(true); rerender(); }
  function startClean() {
    const c = S.carried, stay = { R: S.R, rasterCrs: S.rasterCrs, roles: S.roles, rasterUrl: S.rasterUrl, samples: S.samples, sampleHow: S.sampleHow, thumb: S.thumb, img: S.img, wf: S.wf, typed: S.typed, handles: { raster: S.handles.raster, points: null } };
    invalidateCheck();
    Object.assign(S, fresh(), stay);
    S.views = PV.views.defaults(S.roles); PV.columns.startRef(S);
    rerender();
    PV.toast('Only the image is left in this setup.' + (c && c.old ? ' The setup on ' + c.img.name + ' is on the start page, under Unfinished setup.' : ''), 7000);
  }
  /* keep: the raster that was open, when src is its copy with overviews (js/overviews.js) */
  async function openRaster(src, keep) {
    S.rasterErr = ''; $('rstat') && ($('rstat').textContent = 'Opening…'); S.reading = (S.reading || 0) + 1;
    try {
      const R = src && src.virtual ? src : await PV.raster.open(src);   // a satellite image already read into memory (js/vraster.js)
      if (!R.virtual && PV.stacpanel && PV.stacpanel.checkCopy) await PV.stacpanel.checkCopy(S, R);   // a GeoTIFF copy of it (js/tiffwrite.js)
      /* a setup coming back takes its own raster only (the image of a composite is its first step: Load the bands follows) */
      const RS = S.resume && S.resume.setup && !S.resume.ready ? S.resume : null, want = RS && RS.project.raster;
      if (want && want.fingerprint && R.fingerprint !== want.fingerprint && !(PV.composite && PV.composite.isBaseOf(R, want))) {
        S.handles.raster = null; RS.msg = notSetupFile(R.name, want.name, 'raster'); $('rstat') && ($('rstat').textContent = ''); rerender(); return;
      }
      /* an image of Find imagery read again with the same pixels: the setup keeps the moment it was first read, as sample.html does */
      if (want && RS.data.builtFrom && !R.virtual && R.name === want.name && R.ovr.length) { R.builtFrom = RS.data.builtFrom; R.builtSaved = RS.data.builtSaved || ''; }   // a copy with overviews built here
      if (want && want.source && R.virtual && R.source && want.content_sha256 && R.contentSha === want.content_sha256 && want.source.loaded_utc) R.source.loaded_utc = want.source.loaded_utc;
      /* the project decides about the water masks (js/water.js): the same as it was made with, or labelling waits */
      const pr0 = S.role === 'interp' && S.project ? S.project : S.resume && S.resume.project;
      if (pr0) PV.raster.settleColours(R, pr0);              // JPEG colours: as the project was made (js/raster.js)
      if (PV.water && pr0 && pr0.raster && R.fingerprint === pr0.raster.fingerprint) await PV.water.settle(R, pr0);
      /* the settings come from the project file (interpreter), or from the saved project being continued when this is its raster */
      const pr = S.role === 'interp' && S.project ? S.project : S.resume && R.fingerprint === S.resume.project.raster.fingerprint ? S.resume.project : null;
      const baseFp = (x) => (x ? (x.composite && x.base ? x.base.fingerprint : x.fingerprint) : '');
      if (pr) { const iv = pr.index_values || {}; S.typed = iv.typed || null; S.idxEarlier = iv.earlier || null; }   // as the project has them, also when another file was opened first
      else if (baseFp(R) !== baseFp(S.R)) { S.typed = null; S.typedOpen = false; S.idxEarlier = null; }   // they belong to another file
      newImage({ name: R.name, fp: baseFp(R), sha: R.contentSha || '', scene: sceneOf(R) }, !pr && !keep);
      S.R = R; S.urlTry = ''; S.rasterUrl = typeof src === 'string' ? src : null; S.samples = null; S.thumb = null; S.stretch = pr ? PV.views.stretchIn(pr.stretch) : null; S.stretchKey = pr ? stretchKeyFor(pr) : ''; S.idxUp = null;
      if (pr) {
        S.rasterCrs = pr.raster.crs;
        S.roles = pr.roles.slice(0, R.nb);
      } else {
        S.rasterCrs = R.crs;
        S.roles = R.names.map((n) => PV.views.suggestRole(n) || 'Other');
        const used = new Set();
        S.roles = S.roles.map((r) => { if (r !== 'Other' && used.has(r)) return 'Other'; used.add(r); return r; });
        if (!S.viewsTouched) S.views = PV.views.defaults(S.roles);
        if (!keep) PV.columns.startRef(S);
      }
      /* the same grid and pixels: the band roles, the coordinate system and the views chosen so far stay */
      if (keep && R.fingerprint === keep.fingerprint) { R.builtFrom = keep.name; R.builtSaved = keep.saved || ''; if (!pr) { S.roles = keep.roles; S.rasterCrs = keep.crs; S.views = keep.views; } }
      if (!pr && !S.rolesLater && !(S.resume && PV.composite && PV.composite.isBaseOf(R, S.resume.project.raster))) fitViews();
      /* the stretch of the index views was made from other numbers (a project of before 0.5.0): made again (js/views.js). Only
         for the image of the project itself: the user's own image waits for its satellite bands, another file is refused */
      syncTyped();
      if (pr && pr.stretch && R.fingerprint === pr.raster.fingerprint && ((pr.index_values && pr.index_values.key) || '') !== PV.views.valuesKey(R, S.roles)) indexUpgrade(pr);
      invalidateCheck();
      resumeAdvance();
    } catch (e) {
      if (!(e && e.notTiff)) console.error(e);
      S.R = null; S.rasterErr = (e && e.message) || String(e);
    } finally { S.reading--; }
    rerender();
  }

  /* the small picture of the image in step 1 (js/raster.js, preview): made once per image and choice of colours, after the
     step is drawn, and put into its place without drawing the step again. A file that would have to be read whole gets a
     line that says how to have one */
  const PREV = new WeakMap();                               // image -> { key: the bands it is made of, state, p }
  const prevKey = () => ['Red', 'Green', 'Blue'].map((r) => S.roles.indexOf(r)).join();
  function previewHtml() {
    const R = S.R, e = R && PREV.get(R), v = e && e.key === prevKey() ? e : null;
    if (!v || v.state === 'busy') return '<div class="rprev-w muted" data-busy role="status">Making a preview…</div>';
    if (v.p) return '<img src="' + v.p.url + '" alt="Preview of ' + esc(R.name) + '" style="width:' + Math.round(Math.max(40, Math.min(420, 200 * v.p.ratio))) + 'px;aspect-ratio:' + v.p.ratio.toFixed(4) + '"><figcaption class="muted"><b class="fn">' + esc(R.name) + '</b><br>' + (v.p.colour ? 'True colour' : 'Band 1 in grey') + ', from ' + esc(v.p.how) + '.' +
      (v.p.coarse ? (levelsSoon(R) ? ' A sharper one is on its way.' : ' The file has no overviews: Build overviews below saves a copy that shows more.') : !v.p.colour && R.nb > 2 ? ' Set the band roles in step 2 to see it in colour.' : '') + '</figcaption>';
    if (v.state === 'error') return '<figcaption class="muted">The preview could not be made.</figcaption>';
    if (levelsSoon(R)) return '<div class="rprev-w muted" data-soon>The picture comes when the image has been read. You can go on.</div>';
    return '<figcaption class="note">No preview: this file has no overviews' + (R.ovr.length ? ' small enough' : '') + ', so the page would have to read all of it. ' + (PV.overviews && PV.overviews.can(R) ? 'Build overviews below saves a copy that has them, and shows it here.' : 'See "Prepare your files" on the start page.') + ' Labelling works without one.</figcaption>';
  }
  const levelsSoon = PV.raster.levelsSoon;
  function makePreview() {
    const R = S.R, key = prevKey(); if (!R) return;
    const old = PREV.get(R); if (old && old.key === key) return;
    /* the page makes small versions of a large file without overviews (js/levels.js): first it looks whether it has them */
    if (ownLevels() === 'look') { PREV.delete(R); if ($('rprev')) $('rprev').innerHTML = previewHtml(); return; }
    const e = { key, state: 'busy', p: null }; PREV.set(R, e);
    const show = () => { if (S.R === R && PREV.get(R) === e && $('rprev')) $('rprev').innerHTML = previewHtml(); };
    show();
    /* a file read in a few seconds is not worth a coarse picture first */
    const wait = levelsSoon(R) && !coarseFirst(R);
    e.done = (wait ? Promise.resolve(null) : PV.raster.preview(R, S.roles)).then((p) => { e.p = p; e.state = 'done'; }, (err) => { console.warn('preview', err); e.state = 'error'; }).then(show);
    return e.done;
  }
  const COARSE_FROM = 4e8, GROW_MS = 3000, ASKED = new WeakSet();   // bytes; how often the picture grows; the rasters whose small versions were asked for
  const coarseFirst = (R) => !R.blob || R.size >= COARSE_FROM;
  /* starts them, or finds the ones made before, and draws the pictures again when they are there. The state now: '', 'look',
     'work', 'ready' or 'none' */
  function ownLevels() {
    const R = S.R, L = PV.levels; if (!L || !R) return '';
    L.only(R);
    if (L.need(R, 'image') && !ASKED.has(R)) {
      ASKED.add(R);
      const again = () => {                                // the state changed: the preview of step 1, or the map of step 4
        if (S.R !== R) return;
        PREV.delete(R); S.thumb = null;
        const p = S.step === 0 && $('rprev') ? makePreview() : null;
        if (S.step === 3 && $('map') && !(R.own && R.own.state === 'work')) { if (useLeaflet()) drawRaster(); else rerender(); }
        if (R.own && R.own.state === 'none') renderChecks();      // the check says again what the file needs
        return p;
      };
      /* the picture of step 1 fills in from the top while the file is read */
      let at = Date.now(), drawing = false;
      const grew = () => {
        const e = PREV.get(R), host = $('rprev');
        if (drawing || S.R !== R || !e || e.state !== 'done' || !host || !host.offsetParent || Date.now() - at < GROW_MS) return;
        drawing = true;
        PV.raster.preview(R, S.roles, { noCoarse: !coarseFirst(R) }).then((p) => { if (p && S.R === R && levelsSoon(R) && PREV.get(R) === e && e.key === prevKey()) { e.p = p; if ($('rprev')) $('rprev').innerHTML = previewHtml(); } }, () => { /* the next rows, or the whole picture */ })
          .then(() => { drawing = false; at = Date.now(); });
      };
      L.ready(R, 'image', { change: again, grew, first: () => { const e = PREV.get(R); return e && e.done; } });
    }
    return R.own ? R.own.state : '';
  }

  /* "Build overviews": the page goes on with the copy in place of the file */
  if (PV.overviews) PV.overviews.host('image', { kind: 'image', current: () => S.R, handle: () => S.handles.raster,
    use: async (file, out, R0, handle) => {
      const keep = { fingerprint: R0.fingerprint, name: R0.name, roles: S.roles.slice(), crs: S.rasterCrs, views: S.views.slice(), saved: out.saved };
      S.handles.raster = handle || null;                    // a copy written to a folder of the user is remembered like any file
      await openRaster(file, keep);
      return !!(S.R && S.R.builtFrom);
    } });

  /* ---------------- points ---------------- */
  function csvCrs() {
    const P = S.P; if (!P || P.format !== 'CSV') return;
    if (P.csv.mode === 'lonlat') { S.pointsCrs = PV.crs.fromEpsg(4326, 'longitude and latitude columns'); S.crsConfirmed = true; }
    else if (P.crs && (!S.pointsCrs || /longitude and latitude/.test(S.pointsCrs.source))) { S.pointsCrs = P.crs; S.crsConfirmed = !P.crs.missingDef; }
    else if (!S.pointsCrs || /longitude and latitude/.test(S.pointsCrs.source)) {
      S.pointsCrs = S.rasterCrs ? Object.assign({}, S.rasterCrs, { source: CRS_SUGGESTED }) : null; S.crsConfirmed = false;
    }
  }
  function rebuild() { S.built = PV.points.build(S.P); invalidateCheck(); rerender(); }
  async function openPoints(file, opts) {
    S.pointsErr = ''; S.reading = (S.reading || 0) + 1;
    try {
      const P = await PV.points.parse(file, opts);
      const RS = S.resume && S.resume.setup && !S.resume.ready ? S.resume : null, want = RS && RS.project.points;
      if (want && want.sha256 && P.sha256 !== want.sha256) { S.handles.points = null; RS.msg = notSetupFile(P.name, want.name, 'points file'); rerender(); return; }
      if (!S.P || S.P.sha256 !== P.sha256) S.swap = false;     // the choice was made for the file before
      S.P = P;
      if (P.textNote) PV.toast(P.textNote, 7000);
      /* as for the raster: from the project file, or from the saved project being continued when this is its points file */
      const rp = !(S.role === 'interp' && S.project) && S.resume && P.sha256 === S.resume.project.points.sha256 ? S.resume.project.points : null;
      if ((S.role === 'interp' && S.project) || rp) {
        const pp = rp || S.project.points;
        /* only columns the file has: another file opened by mistake keeps its own, and the checks say which file is needed */
        const has = (f) => !f || P.fields.includes(f);
        if (pp.idField != null && has(pp.idField)) P.idField = pp.idField;
        if (pp.csv && P.csv && has(pp.csv.xField) && has(pp.csv.yField)) P.csv = Object.assign({}, pp.csv);
        if (pp.layer && P.layer !== pp.layer && P.layerNames && P.layerNames.includes(pp.layer)) return openPoints(file, { layer: pp.layer });
        S.pointsCrs = pp.crs; S.crsConfirmed = !!pp.crs; S.swap = !!pp.swap;
        if (RS && S.role === 'coord') S.crsConfirmed = !!pp.crs && !!RS.data.crsConfirmed;   // a system only suggested stays to be confirmed
      } else if (P.crs) { S.pointsCrs = P.crs; S.crsConfirmed = !P.crs.missingDef; }
      else if (P.format === 'CSV') { S.pointsCrs = null; csvCrs(); }
      else { S.pointsCrs = S.rasterCrs ? Object.assign({}, S.rasterCrs, { source: CRS_SUGGESTED }) : null; S.crsConfirmed = false; }
      S.built = PV.points.build(P);
      if (S.importLab && S.importLab.sha !== P.sha256) { S.importLab = null; S.importMsg = ''; }   // labels read for another points file
      invalidateCheck();
      resumeAdvance();
    } catch (e) {
      console.error(e);
      S.P = null; S.built = null; S.pointsErr = (e && e.message) || String(e);
    } finally { S.reading--; }
    rerender();
  }

  /* ---------------- points on the raster ---------------- */
  let checkToken = 0;
  /* the labelling session built on the old check goes with it, so #done (Back and Forward) can never show the labels of other files */
  function invalidateCheck() { checkToken++; S.check = { state: 'idle' }; S.order = []; S.storeKey = ''; }
  async function runCheck() {
    const R = S.R, P = S.built;
    if (!R || !P || !S.pointsCrs || !S.rasterCrs || !S.crsConfirmed || S.pointsCrs.missingDef || S.rasterCrs.missingDef) return;
    const token = ++checkToken;
    S.check = { state: 'running', p: 0, msg: 'Placing points on the raster…' };
    if (S.step === 3) rerender(); else renderChecks();
    try {
      const tr = PV.crs.transformer(S.pointsCrs, S.rasterCrs);
      const inside = [], out = [], nodata = [], placed = [];
      for (const p of P.pts) {
        const [a, b] = S.swap ? [p.y, p.x] : [p.x, p.y];
        const [X, Y] = tr(a, b);
        const [col, row] = PV.raster.toPixel(R, X, Y);
        placed.push({ id: p.id, X, Y, col, row, p });
        if (!(col >= 0 && row >= 0 && col < R.W && row < R.H) || !Number.isFinite(col)) out.push(p.id);
      }
      const todo = placed.filter((q) => !out.includes(q.id));
      let done = 0;
      const work = async (q) => {
        const vals = await PV.raster.readPixel(R, q.col, q.row);
        q.vals = vals;
        if (PV.raster.pixelIsNoData(R, vals)) nodata.push(q.id); else inside.push(q);
        done++;
        if (token === checkToken && (done % 5 === 0 || done === todo.length)) {
          S.check.p = done / todo.length; S.check.msg = 'Reading the pixel under each point: ' + done + ' of ' + todo.length;
          if (S.step === 3) updateCheckProgress(); renderChecks();
        }
      };
      const queue = todo.slice(), lanes = [];
      for (let k = 0; k < 4; k++) lanes.push((async () => { while (queue.length) { if (token !== checkToken) return; await work(queue.shift()); } })());
      await Promise.all(lanes);
      if (token !== checkToken) return;
      const order = new Map(P.pts.map((p, i) => [p.id, i]));
      inside.sort((a, b) => order.get(a.id) - order.get(b.id));
      let minDist = null;
      if (inside.length > 1 && inside.length <= 4000) {
        let m = Infinity;
        for (let i = 0; i < inside.length; i++) for (let j = i + 1; j < inside.length; j++) {
          const d = Math.hypot(inside[i].X - inside[j].X, inside[i].Y - inside[j].Y); if (d < m) m = d;
        }
        minDist = m;
      }
      S.check = { state: 'done', inside, out, nodata, placed, minDist };
    } catch (e) {
      console.error(e);
      if (token === checkToken) S.check = { state: 'error', msg: 'Could not place the points: ' + ((e && e.message) || e) };
    }
    if (token === checkToken) { if (S.step === 3 || S.step === 5) rerender(); else renderChecks(); }   // Session shows the points count and the lock line too (a continued project lands there while the check runs)
  }
  function updateCheckProgress() {
    const bar = document.querySelector('.counts .prog i'), m = document.querySelector('.counts .count .muted');
    if (bar) bar.style.width = Math.round(100 * (S.check.p || 0)) + '%';
    if (m) m.textContent = S.check.msg;
  }
  const drawRaster = () => S.map && S.map.setRaster(S.R, S.rasterCrs, { roles: S.roles, stretch: S.stretch && S.stretchKey === stretchKey() ? S.stretch : null, ovr: 'image' });
  /* Leaflet map of step 4. One map object is kept and put back into the page after every re-render;
     without Leaflet (or if it fails) the SVG overview below is used instead. */
  const useLeaflet = () => !!(PV.mapview && PV.mapview.ok() && !S.mapFailed);
  function mountMap() {
    const host = $('map');
    if (!host || !useLeaflet() || !S.R) return;
    try {
      if (!S.map) S.map = PV.mapview.create();
      host.insertBefore(S.map.el, host.firstChild);
      S.map.attached();
      ownLevels(); drawRaster();
      const K = S.check;
      if (K.state === 'done' && S.pointsCrs && !S.pointsCrs.missingDef) {
        if (!K.ll) {
          const tr = PV.crs.transformer(S.pointsCrs, PV.crs.fromEpsg(4326)), ins = new Set(K.inside.map((q) => q.id));
          K.ll = K.placed.map((q) => {
            let lon = NaN, lat = NaN;
            try { [lon, lat] = S.swap ? tr(q.p.y, q.p.x) : tr(q.p.x, q.p.y); } catch (e) { /* not a place on Earth in this system */ }
            return { id: q.id, lat, lon, ok: ins.has(q.id) };
          });
        }
        S.map.setPoints(K.ll, K);
      } else S.map.setPoints([], null);
    } catch (e) {
      console.warn('map', e);
      S.mapFailed = true; S.map = null; rerender();
    }
  }
  function mapSvg() {
    const R = S.R, W = 380, H = Math.round((W * R.H) / R.W), sc = W / R.W;
    let pts = '';
    const K = S.check;
    if (K.placed) {
      const ins = new Set(K.state === 'done' ? K.inside.map((q) => q.id) : []);
      pts = K.placed.map((q) => {
        const ok = ins.has(q.id), x = Math.max(-8, Math.min(W + 8, q.col * sc)), y = Math.max(-8, Math.min(H + 8, q.row * sc));
        return Number.isFinite(x) && Number.isFinite(y) ? '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + (ok ? 2.6 : 3.6) + '" fill="' + (ok ? '#2872fa' : '#b3261e') + '"' + (ok ? '' : ' stroke="#fff" stroke-width="1"') + '/>' : '';
      }).join('');
    }
    const img = S.thumb ? '<image href="' + S.thumb + '" x="0" y="0" width="' + W + '" height="' + H + '" preserveAspectRatio="none" opacity=".85"/>' : '';
    ownLevels();
    if (!S.thumb && PV.raster.levelsOf(R).length) makeThumb();
    return '<svg viewBox="-12 -12 ' + (W + 24) + ' ' + (H + 24) + '" role="img" aria-label="Raster extent and points"><rect x="0" y="0" width="' + W + '" height="' + H + '" fill="#f2f5f7" stroke="#b9c6d2" stroke-dasharray="4 3"/>' + img + pts + '</svg>';
  }
  let thumbBusy = false;
  async function makeThumb() {
    if (thumbBusy || !S.R || !PV.raster.levelsOf(S.R).length) return; thumbBusy = true;
    try {
      const R = S.R, lv = PV.raster.levelsOf(R), o = lv.filter((v) => R.W / v.factor <= 1024)[0] || lv[lv.length - 1];
      const d = await o.img.readRasters({ interleave: false, width: Math.min(o.img.getWidth(), 512), height: Math.round(Math.min(o.img.getWidth(), 512) * R.H / R.W), resampleMethod: 'nearest' });
      const n = d.width, m = d.height, roles = S.roles;
      const rgb = ['Red', 'Green', 'Blue'].map((r) => roles.indexOf(r));
      const idx = rgb.every((i) => i >= 0) ? rgb : [0, 0, 0];
      const st = idx.map((b) => { const v = Array.from(d[b]).filter((x) => !isND(x)); return PV.percentiles(v.filter((_, i) => i % 3 === 0), [2, 98]); });
      const cv = document.createElement('canvas'); cv.width = n; cv.height = m;
      const ctx = cv.getContext('2d'), im = ctx.createImageData(n, m);
      for (let i = 0; i < n * m; i++) {
        const bad = isND(d[idx[0]][i]);
        for (let k = 0; k < 3; k++) { const s = st[k]; im.data[i * 4 + k] = bad ? 242 : 255 * Math.max(0, Math.min(1, (d[idx[k]][i] - s[0]) / (s[1] - s[0]))); }
        im.data[i * 4 + 3] = 255;
      }
      ctx.putImageData(im, 0, 0);
      S.thumb = cv.toDataURL('image/png');
      if (S.step === 3 && $('map')) rerender();
    } catch (e) { console.warn('thumbnail', e); }
    thumbBusy = false;
  }

  /* ---------------- stretch ---------------- */
  /* the key of a stretch: the image, the roles, the percentiles, and the scale and offset behind the index views */
  const stretchBase = () => (S.R ? S.R.fingerprint : '') + '|' + S.roles.join(',') + '|' + S.lo + '|' + S.hi;
  const stretchKey = () => { syncTyped(); return stretchBase() + '|' + (S.R ? PV.views.valuesKey(S.R, S.roles) : ''); };
  const stretchKeyFor = (pr) => pr.raster.fingerprint + '|' + pr.roles.join(',') + '|' + pr.lo + '|' + pr.hi + '|' + ((pr.index_values && pr.index_values.key) || '');
  async function computeStretch() {
    if (!S.R || S.stretchState === 'running') return;
    const R0 = S.R;
    syncTyped();
    S.stretchState = 'running'; S.stretchMsg = 'Sampling the image…';
    if (S.step === 5) rerender(); else renderChecks();
    try {
      if (!S.samples) {
        const r = await PV.raster.sampleImage(S.R, (p, msg) => {
          S.stretchMsg = 'Sampling the image: ' + msg;
          const b = $('sprog'); if (b) b.style.width = Math.round(100 * p) + '%';
        });
        if (S.R !== R0) { S.stretchState = 'idle'; if (S.idxUp && !S.stretch) computeStretch(); return; }   // another raster was opened meanwhile
        S.samples = r.samples; S.sampleHow = r.how;
      }
      const st = PV.views.stretch(S.samples, S.roles, S.lo, S.hi, isND, S.R);
      st.how = 'from ' + S.sampleHow + ', ' + S.samples[0].length.toLocaleString('en') + ' pixels';
      /* an earlier project shown the new way keeps its band stretch: only its index views are made again */
      const u = S.idxUp;
      if (u && u.band && u.base === stretchBase()) { st.band = u.band; st.how = (u.how ? u.how + '; ' : '') + 'index views again from ' + S.samples[0].length.toLocaleString('en') + ' pixels'; }
      S.stretch = st; S.stretchKey = stretchKey(); S.stretchState = 'done';
    } catch (e) {
      console.error(e);
      S.stretchState = 'error'; S.stretchMsg = (e && e.message) || String(e);
    }
    if (S.step === 5 && $('s-setup').classList.contains('on')) rerender(); else renderChecks();
  }

  /* ---------------- project file ---------------- */
  function projectObject() {
    const P = S.P;
    return Object.assign({
      kind: 'point-verification-project', app: PV.APP, version: PV.VERSION, created: new Date().toISOString(),
      raster: Object.assign({ name: S.R.name, fingerprint: S.R.fingerprint, crs: S.rasterCrs, pixel: S.R.px }, PV.raster.colourMark(S.R), S.R.source ? { content_sha256: S.R.contentSha, source: S.R.source } : {}, S.R.composite ? { composite: S.R.composite } : {}),   // satellite bands added to the user's image (js/composite.js)
      points: { name: P.name, format: P.format, sha256: P.sha256, layer: P.layer || null, idField: P.idField, csv: P.csv || null, crs: S.pointsCrs, swap: S.swap, count: S.built.pts.length, spares: spareIds().size ? SPARE_PROJECT[spareMode()] : null },
      roles: S.roles, views: S.views, mags: S.mags, chipPx: S.chipPx, lo: S.lo, hi: S.hi, stretch: PV.views.stretchOut(S.stretch, PV.views.valuesKey(S.R, S.roles)),
      index_values: indexValues(),           // how the index views were made: scale, offset and source per band (js/views.js)
      classes: S.classes, unclear: S.unclear, note: S.note, seed: S.seed
    }, PV.columns.config(S));                 // esri_imagery: only when it is on (js/columns.js)
  }
  /* who made a project file and for whom: a file is for interpreters, made by a coordinator in a browser that keeps a random
     mark of its own (no personal data). Opened again in that browser, the file opens for its coordinator; anywhere else it
     opens for an interpreter, as before */
  function browserMark() {
    try {
      let m = localStorage.getItem('pv1:browser');
      if (!/^[0-9a-f]{16}$/.test(m || '')) { m = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('pv1:browser', m); }
      return m;
    } catch (e) { return ''; }
  }
  function ownProject(pr) {
    let mark = ''; try { mark = localStorage.getItem('pv1:browser') || ''; } catch (e) { /* blocked */ }
    if (pr.made_by && typeof pr.made_by === 'object') return !!mark && pr.made_by.browser === mark;
    /* a file of 0.4.1 or earlier has no mark: it is the coordinator's own when it is the project file saved last in this browser */
    const last = readJson('pv1:lastProject', null);
    return !!(last && last.created && last.created === pr.created && last.raster && pr.raster && last.raster.fingerprint === pr.raster.fingerprint && last.points && pr.points && last.points.sha256 === pr.points.sha256);
  }
  /* a project file: for its coordinator the setup to change (as continuing a saved project), for anyone else the locked
     setup of an interpreter */
  function openProjectFile(pr, asCoord) {
    if (PV.share && pr && pr.kind === PV.share.KIND) { PV.share.open(pr); return; }   // a shared project in one file (js/share.js)
    if (!pr || pr.kind !== 'point-verification-project') throw new Error(NOTPROJ);
    if (asCoord) { resumeProject({ key: 'pv1:file', file: true, own: true, role: 'coord', interp: '', points: pr.points.name, raster: pr.raster.name, n: 0, total: 0, project: pr }); return; }
    applyProject(pr); S.resume = null; S.step = 0; S.visited = new Set([0]); newSetup(); go('setup');
  }
  function saveProject() {
    if (!S.R || !S.P) { PV.toast('Open a raster and points first.'); return; }
    if (!S.stretch) { PV.toast('Compute the stretch first.'); return; }
    /* the interpreters cannot choose the points' system, so a project carries only a system the coordinator chose */
    if (!S.pointsCrs || S.pointsCrs.missingDef || !S.crsConfirmed) { PV.toast('Choose the points coordinate system in step 3 first.'); return; }
    const pr = Object.assign(projectObject(), { for_role: 'interpreter', made_by: { role: 'coordinator', browser: browserMark() } }), sig = projectSig();
    /* an image from Find imagery names its sensor in the file name (js/stac.js), so two projects on the same points do not share it */
    const tag = S.R.source && PV.stac && PV.stac.sensorTag ? PV.stac.sensorTag(S.R.source) : '';
    /* the file holds the moment it was made: the same settings are the same file, and a second click saves no second copy.
       The browser remembers the project of the file that was saved, so that file opens for its coordinator again. */
    PV.save($('psave'), [{ name: S.P.name.replace(/\.[^.]+$/, '') + (tag ? '_' + tag : '') + '_project.json', text: JSON.stringify(pr, null, 2), mime: 'application/json', same: JSON.stringify(pr, (k, v) => (k === 'created' ? undefined : v)) }])
      .then((r) => {
        if (r.saved.length) { try { localStorage.setItem('pv1:lastProject', JSON.stringify(Object.assign({}, pr, S.wf ? { wf: S.wf } : {}))); } catch (e) { /* storage full: the file is what counts */ } }
        if (r.saved.length || r.skipped.length) { SAVED.project = sig; if (PV.layout) PV.layout.markFinish(projectSaved()); }
      });
  }
  /* the project file of the settings shown now was saved (the moment it was made aside): the setup is finished */
  const SAVED = { project: '', exp: '', expKeys: new Set() };
  const projectSig = () => (S.R && S.P && S.built ? JSON.stringify(projectObject(), (k, v) => (k === 'created' ? undefined : v)) : '');
  const projectSaved = () => !!SAVED.project && SAVED.project === projectSig();
  function applyProject(pr) {
    if (!pr || pr.kind !== 'point-verification-project') throw new Error(NOTPROJ);
    S.project = pr; S.role = 'interp'; S.share = null;      // share: what a shared project came as (js/share.js), kept with its labels
    S.roles = pr.roles.slice(); S.views = pr.views.slice(); S.mags = pr.mags.slice(); S.chipPx = pr.chipPx || 160;
    S.lo = pr.lo; S.hi = pr.hi; S.stretch = PV.views.stretchIn(pr.stretch); S.stretchKey = stretchKeyFor(pr); S.stretchState = 'done';
    S.typed = (pr.index_values && pr.index_values.typed) || null; S.typedOpen = false; S.idxUp = null; S.idxEarlier = (pr.index_values && pr.index_values.earlier) || null;
    S.classes = pr.classes.map((c) => (c.guide ? { name: c.name, key: c.key, guide: String(c.guide) } : { name: c.name, key: c.key })); S.unclear = pr.unclear; S.note = pr.note; S.seed = pr.seed;   // guide: the class description an AI interpreter reads (js/ai_ui.js)
    S.rasterCrs = pr.raster.crs; S.pointsCrs = pr.points.crs; S.swap = pr.points.swap; S.crsConfirmed = !!pr.points.crs;
    /* a project file of 0.1 has no such value: it labelled every point */
    S.spares = pr.points.spares === 'left out' ? 'out' : pr.points.spares === 'replace unclear' ? 'replace' : 'label';
    Object.assign(S, PV.columns.read(pr));
    S.R = null; S.P = null; S.built = null; S.img = null; S.carried = null; invalidateCheck();
  }

  /* ---------------- labelling ---------------- */
  const cache = new Map();
  let showToken = 0;
  async function startLabelling() {
    if (blocking()) { go('setup'); return; }
    forgetSetup();                                          // from now on a project of the start page, with its own Continue
    if (!S.stretch) await computeStretch();
    const set = labelSet(), ids = set.map((q) => q.id);
    S.mainIds = PV.shuffle(ids, S.seed);
    S.mainSet = new Set(ids);
    S.byId = new Map(S.check.inside.map((q) => [q.id, q]));          // every point on valid pixels, spare points included
    S.pools = sparePools();
    S.storeKey = await storeKeyOf(S.classes.map((c) => c.name.trim()).sort());
    S.labels = readJson(S.storeKey, {}) || {};
    S.repl = { log: [] };
    if (spareMode() === 'replace') { const r = readJson(S.storeKey + ':repl', null); if (r && Array.isArray(r.log)) S.repl = r; }
    const moved = await migrateOldLabels();
    S.zooms = readJson(S.storeKey + ':zoom', {}) || {};
    const imp = mergeImport();
    S.saw = new Map();
    const kept = readIndex()[S.storeKey] || {};
    PV.columns.start(S, kept.columns);                       // the columns of the project, or those this interpreter chose before
    startZoom(kept.zoom);                                   // and so the zoom levels
    if (S.draftKey !== S.storeKey) { S.drafts = new Map(); S.draftKey = S.storeKey; }     // another project or interpreter
    S.shownId = null;
    reconcile();
    rebuildOrder();
    const first = S.order.findIndex((id) => !S.labels[id]);
    S.I = first < 0 ? 0 : first;
    cache.clear();
    S.projSnap = projectObject();
    /* labels not exported yet: a new entry counts every label already here (saved by an earlier version, or under the
       same key) except the ones just read from an exported labels file; an existing entry adds the labels moved in */
    const ie = readIndex()[S.storeKey];
    touchIndex(Object.assign({ since_export: ie ? (ie.since_export || 0) + moved : Math.max(0, labelledCount() - S.importAdded) }, S.share && S.role === 'interp' ? { share: S.share } : {}));
    if (S.handles.raster || S.handles.points) saveHandles(S.storeKey, { raster: S.handles.raster, points: S.handles.points });
    S.resume = null;
    buildRail();
    showPoint();
    if (imp) PV.toast(imp, 5000);
  }
  /* ---------------- labels saved in this browser ----------------
     pv1:<key>:<interpreter>        the labels {point_id: {label, confidence, note, ts, order}}
     pv1:<key>:<interpreter>:repl   the log of spare points that replaced unclear points
     pv1:<key>:<interpreter>:zoom   zoom changes per point {point_id: count}
     pv1:projects                   one entry per saved project, for the start page: files, interpreter, counts, and
                                    the project settings, so the project can be continued (see renderStart)
     <key> is a hash of the raster, the points file, the seed and the class names. Until 0.2.1 the class names were
     joined in the order of the list, so changing the order seemed to lose the labels; now they are sorted first, and
     labels saved under the old key are found and moved (migrateOldLabels). */
  const readJson = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  async function storeKeyOf(names) {
    const src = S.R.fingerprint + '|' + S.P.sha256 + '|' + S.seed + '|' + names.join(',');
    return 'pv1:' + (await PV.sha256(new TextEncoder().encode(src))).slice(0, 16) + ':' + S.interp.trim();
  }
  /* labels saved by 0.2.1 or earlier for this raster, points, seed and interpreter, under a class order that may
     differ from today's: the key of the order on screen is tried first, then (up to 8 classes) every order. Only
     keys that exist and are not a project of the new kind are searched for, so nothing is hashed without need. */
  async function migrateOldLabels() {
    const me = S.interp.trim(), idx = readIndex(), want = new Set();
    const seen = (idx[S.storeKey] && Array.isArray(idx[S.storeKey].old_checked)) ? idx[S.storeKey].old_checked : [];   // searched before: not this project
    S.oldChecked = seen.slice();
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i), m = /^pv1:[0-9a-f]{16}:(.*)$/.exec(k || '');
      if (m && m[1] === me && k !== S.storeKey && !idx[k] && !seen.includes(k)) want.add(k);
    }
    if (!want.size) return 0;
    let n = 0;                                                // labels moved in, for the count of labels not exported yet
    const names = S.classes.map((c) => c.name);
    const found = [], tryKeys = async (lists) => { for (const k of await Promise.all(lists.map(storeKeyOf))) if (want.has(k) && !found.includes(k)) found.push(k); };
    await tryKeys([names]);
    if (!found.length && names.length <= 8) {
      const all = permutations(names);
      for (let i = 0; i < all.length && !found.length; i += 720) await tryKeys(all.slice(i, i + 720));
    }
    for (const k of found) {
      const old = readJson(k, {}) || {};
      for (const id of Object.keys(old)) if (!S.labels[id] || (old[id].ts || '') > (S.labels[id].ts || '')) { S.labels[id] = old[id]; n++; }
      const r = readJson(k + ':repl', null);
      if (r && Array.isArray(r.log) && !S.repl.log.length && spareMode() === 'replace') S.repl = r;
      if (persist(true)) { persistRepl(); try { localStorage.removeItem(k); localStorage.removeItem(k + ':repl'); } catch (e) { /* kept */ } }
    }
    want.forEach((k) => { if (!found.includes(k)) S.oldChecked.push(k); });
    return n;
  }
  function permutations(a) {
    const out = [], c = a.map(() => 0), x = a.slice();
    out.push(x.slice());
    for (let i = 1; i < x.length;) {
      if (c[i] < i) { const j = i % 2 ? c[i] : 0; const t = x[j]; x[j] = x[i]; x[i] = t; out.push(x.slice()); c[i]++; i = 1; }
      else { c[i] = 0; i++; }
    }
    return out;
  }
  /* the URL of a raster, as this browser keeps it: a signed link holds a key in its query, which is never written down. Such
     a raster is named, and the user enters its URL again */
  const urlSecret = (u) => {
    if (!u) return false;
    try {
      const x = new URL(u);
      return !!(x.username || x.password) || Array.from(x.searchParams.keys()).some((k) => /^(x-(amz|goog|oss|obs|ms|cos)-|aws|google|hdn)|(^|[-_])(sig|auth)|token|secret|passw|pwd|jwt|credential|policy|(^|[-_])(api|access|subscription|pair)?[-_]?key([-_]|$)|apikey/i.test(k));
    } catch (e) { return false; }
  };
  const urlKept = (u) => (u && !urlSecret(u) ? u : null);
  const URL_AGAIN = 'in step 1: enter its URL again (this browser does not keep the key in it)';
  /* the index of saved projects */
  const IDX = 'pv1:projects';
  function readIndex() { const o = readJson(IDX, {}); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; }
  function writeIndex(o) { try { localStorage.setItem(IDX, JSON.stringify(o)); } catch (e) { /* storage full: the labels are what counts */ } }
  const labelledCount = () => S.order.filter((id) => S.labels[id]).length;
  function touchIndex(extra) {
    if (!S.storeKey) return;
    const o = readIndex(), e = o[S.storeKey] || { since_export: 0 };
    S.wf = SS ? SS.folder(S.wf) : null;                       // the work folder these labels belong to
    Object.assign(e, { role: S.role, interp: S.interp.trim(), points: S.P.name, raster: S.R.name, raster_url: urlKept(S.rasterUrl), raster_url_cut: urlSecret(S.rasterUrl),
      n: labelledCount(), total: S.order.length, updated: new Date().toISOString(), project: S.projSnap || projectObject() }, S.oldChecked && S.oldChecked.length ? { old_checked: S.oldChecked } : {}, S.wf ? { wf: S.wf } : {}, extra || {});
    o[S.storeKey] = e; writeIndex(o);
    return e;
  }
  /* ---------------- spare points that replace unclear points ----------------
     Only a point labelled Unclear is replaced, never a point with a class or "Other": replacing the points where the
     map looks wrong would make the map look more accurate than it is. The replacement is the next free spare point of
     the same group (stratum) in the order drawn; it goes at the end of the list. When the replaced point later gets a
     class, its replacement is withdrawn (and so is any replacement of that replacement): its label stays in the export,
     marked as not used, so every stratum keeps its planned number of points. Everything is kept as an append-only log
     (S.repl.log) in this browser and in the record; the current state is replayed from it. */
  const isUnclearLabel = (l) => S.unclear && l === 'Unclear';
  function groupOf(id) {
    const q = S.byId && S.byId.get(id), gf = groupField();
    return q && gf ? String(q.p.attrs[gf] == null ? '' : q.p.attrs[gf]).trim() : '';
  }
  /* group -> spare points on valid pixels, in draw order (the order field; the row order of the file when it is missing) */
  function sparePools() {
    const pools = new Map();
    if (spareMode() !== 'replace') return pools;
    const sp = spareIds(), of = PV.points.orderField(S.P.fields), gf = groupField();
    const list = S.check.inside.filter((q) => sp.has(q.id)).map((q) => ({ id: q.id, g: String(q.p.attrs[gf] == null ? '' : q.p.attrs[gf]).trim(), o: parseFloat(q.p.attrs[of]), row: q.p.row }));
    list.sort((a, b) => ((Number.isFinite(a.o) ? a.o : Infinity) - (Number.isFinite(b.o) ? b.o : Infinity)) || a.row - b.row);
    for (const x of list) { if (!x.g) continue; if (!pools.has(x.g)) pools.set(x.g, []); pools.get(x.g).push(x.id); }
    return pools;
  }
  /* point -> the spare point that replaces it now */
  function activeRepl() {
    const act = new Map();
    for (const e of S.repl.log) { if (e.event === 'replaced') act.set(e.point_id, e.replaced_by); else if (e.event === 'withdrawn' && act.get(e.point_id) === e.replaced_by) act.delete(e.point_id); }
    return act;
  }
  function persistRepl() { try { localStorage.setItem(S.storeKey + ':repl', JSON.stringify(S.repl)); } catch (e) { /* the export is what counts */ } }
  /* bring the replacements in line with the labels; returns the new log entries */
  function reconcile() {
    if (spareMode() !== 'replace') return [];
    const log = S.repl.log, act = activeRepl(), events = [], now = new Date().toISOString();
    const push = (e) => { e.at_utc = now; log.push(e); events.push(e); };
    const unclear = (id) => !!(S.labels[id] && isUnclearLabel(S.labels[id].label));
    /* 1. withdraw a replacement whose point is no longer Unclear, or no longer in the sample (a chain falls with its first link) */
    for (let again = true; again;) {
      again = false;
      const used = new Set(act.values());
      for (const [p, sp] of act) {
        if ((S.mainSet.has(p) || used.has(p)) && unclear(p)) continue;
        act.delete(p); push({ event: 'withdrawn', point_id: p, replaced_by: sp, group: groupOf(p) }); again = true; break;
      }
    }
    /* 2. a point of the sample that is Unclear and has no replacement gets the next free spare point of its group, oldest label first */
    for (let again = true; again;) {
      again = false;
      const used = new Set(act.values());
      const need = S.mainIds.concat(Array.from(used)).filter((id) => unclear(id) && !act.has(id));
      need.sort((a, b) => (S.labels[a].ts < S.labels[b].ts ? -1 : S.labels[a].ts > S.labels[b].ts ? 1 : 0));
      for (const p of need) {
        const g = groupOf(p), sp = g ? (S.pools.get(g) || []).find((x) => !used.has(x) && x !== p) : null;
        if (sp) { act.set(p, sp); push({ event: 'replaced', point_id: p, replaced_by: sp, group: g }); again = true; break; }
        if (!log.some((e) => e.event === 'no spare left' && e.point_id === p && e.at_utc >= S.labels[p].ts)) push({ event: 'no spare left', point_id: p, group: g });
      }
    }
    if (events.length) persistRepl();
    return events;
  }
  /* the list: the main points in their random order, then the spare points in use, in the order they came in */
  function rebuildOrder() {
    const act = activeRepl(), at = new Map();
    S.repl.log.forEach((e, k) => { if (e.event === 'replaced' && act.get(e.point_id) === e.replaced_by) at.set(e.replaced_by, k); });
    S.order = S.mainIds.concat(Array.from(at.keys()).sort((a, b) => at.get(a) - at.get(b)));
  }
  /* the replacements for the record: one entry per replacement, with the moment it was withdrawn (null while it stands) */
  function replacementList() {
    const out = [];
    for (const e of S.repl.log) {
      if (e.event === 'replaced') out.push({ point_id: e.point_id, replaced_by: e.replaced_by, group: e.group, at_utc: e.at_utc, withdrawn_utc: null });
      else if (e.event === 'withdrawn') { for (let k = out.length - 1; k >= 0; k--) if (out[k].point_id === e.point_id && out[k].replaced_by === e.replaced_by && !out[k].withdrawn_utc) { out[k].withdrawn_utc = e.at_utc; break; } }
    }
    return out;
  }
  /* points of the sample that are Unclear and have no replacement now */
  function unclearWithoutSpare() {
    if (spareMode() !== 'replace') return [];
    const act = activeRepl(), inSample = S.mainIds.concat(Array.from(act.values()));
    return inSample.filter((id) => S.labels[id] && isUnclearLabel(S.labels[id].label) && !act.has(id));
  }
  function classList() {
    const L = S.classes.map((c) => ({ name: c.name.trim(), key: c.key.trim() }));
    if (S.unclear) L.push({ name: 'Unclear', key: unclearKey() });
    return L;
  }
  function buildRail() {
    $('lcls').innerHTML = classList().map((c) => '<button class="cb" data-l="' + esc(c.name) + '"><span class="k">' + esc(c.key) + '</span>' + esc(c.name) + '</button>').join('');
    $('lcls').querySelectorAll('.cb').forEach((b) => (b.onclick = () => pickClass(b.dataset.l)));
    $('lnotewrap').classList.toggle('hidden', !S.note);
    $('lint').textContent = S.interp.trim();
    /* the class guide, when the project has one: the same descriptions an AI interpreter reads */
    const og = $('lguide'), G = S.classes.filter((c) => c.guide && c.guide.trim());
    if (og) og.remove();
    if (G.length) $('lcls').insertAdjacentHTML('afterend', '<details class="cguide" id="lguide"><summary>Class guide</summary><dl>' + G.map((c) => '<dt>' + esc(c.name) + '</dt><dd>' + esc(c.guide) + '</dd>').join('') + '</dl></details>');
  }
  /* choose rows = views (zoom levels across) or rows = zoom levels (views across), whichever gives larger chips */
  function matrixLayout(nv, plus) {                         // plus: room for the "+" that adds a view (js/columns.js)
    const m = document.querySelector('.matrix'), top = m.getBoundingClientRect().top + window.scrollY;
    const aw = m.clientWidth - 34, ah = Math.max(300, window.innerHeight - top - 70), nm = S.mags.length, gap = 6;
    const a = Math.min((aw - 124 - gap * nm) / nm, (ah - 30 - (plus ? 44 : 0) - gap * nv) / nv);
    const b = Math.min((aw - 100 - (plus ? 28 : 0) - gap * nv) / nv, (ah - 96 - gap * nm) / nm);
    const byView = a >= b, cs = Math.max(nv >= 6 ? 88 : 96, Math.min(340, Math.floor(byView ? a : b)));   // six views may go a little smaller, so they still fit 1024 px
    return { byView, labW: byView ? 124 : 100, cs, wide: !byView && 100 + nv * (cs + 6) + (plus ? 28 : 0) > aw };   // wide: even so it does not fit
  }
  let rsz = null;
  /* a resize (the window, or the AI panel opening) draws the chips again; a class, confidence or note not saved yet stays as it is */
  window.addEventListener('resize', () => {
    clearTimeout(rsz);
    rsz = setTimeout(() => {
      if ($('s-label').classList.contains('on') && S.order.length) redraw();
    }, 250);
  });
  function redraw() {
    const pend = S.pend, note = $('lnote').value, ask = $('lconfirm').classList.contains('on'), foc = document.activeElement;
    showPoint();
    S.pend = pend; $('lnote').value = note; markSel();
    if (ask && pend) { openConfirm(); if (foc && foc !== document.body && foc !== $('cfy') && foc.focus) foc.focus(); }
  }
  /* one chip of a point at one zoom level; kept for the last few points and levels */
  function loadChip(id, m) {
    const key = id + '|' + m;
    if (cache.has(key)) return cache.get(key);
    const q = S.byId.get(id);
    const pr = PV.raster.readChip(S.R, q.col, q.row, m, S.chipPx);
    cache.set(key, pr);
    pr.catch(() => cache.delete(key));
    if (cache.size > 30) cache.delete(cache.keys().next().value);
    return pr;
  }
  const loadPoint = (i, mags) => Promise.all((mags || S.mags).map((m) => loadChip(S.order[i], m)));   // by point id: the list grows when a spare point comes in
  /* ---------------- zoom on the chips ----------------
     Labelling starts at the zoom levels of the project, the same for every interpreter. The interpreter can change each
     level with − and + (or the mouse wheel on a chip, also with Ctrl) from ×1/8 to ×128: in steps of two up to ×32, in smaller ones above it. The choice stays
     from point to point, and when the project is continued in this browser, until Reset or until the coordinator changes
     the levels of the project, as the columns do (js/columns.js). The record says where the images differed: the number of
     changes per point (zoom.per_point) and the levels of every label saved at others than those of the project
     (zoom.levels_per_point). */
  const ZSTEPS = [0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 44, 64, 86, 104, 128];
  const sameLevels = (a, b) => a.length === b.length && a.every((m, j) => m === b[j]);
  /* the levels of the project, or those kept from an earlier visit (zoomKept) while the project still has the same ones */
  function startZoom(k) {
    S.zoom = S.mags.slice();
    if (k && Array.isArray(k.now) && Array.isArray(k.project) && sameLevels(k.project, S.mags) && k.now.length === S.mags.length && k.now.every((m, j) => ZSTEPS.includes(m) || m === S.mags[j])) S.zoom = k.now.slice();
  }
  const zoomKept = () => (zoomed() ? { now: S.zoom.slice(), project: S.mags.slice() } : undefined);
  const zoomed = () => S.zoom.some((m, j) => m !== S.mags[j]);
  function zoomHead(j, byView) {
    const m = S.zoom[j], units = S.rasterCrs.units, k = ZSTEPS.indexOf(m), chg = m !== S.mags[j];
    const btn = (d, t, lab, off) => '<button class="zb" data-zj="' + j + '" data-zd="' + d + '" aria-label="' + lab + '"' + (off ? ' disabled' : '') + '>' + t + '</button>';
    const txt = byView ? '<span class="zt' + (chg ? ' chg' : '') + '">' + PV.magLabel(m) + ', ' + PV.fmtLen((S.chipPx / m) * S.R.px, units) + '</span>'
      : '<span class="zt' + (chg ? ' chg' : '') + '"><b>' + PV.magLabel(m) + '</b><span class="muted num">' + PV.fmtLen((S.chipPx / m) * S.R.px, units) + ' across</span></span>';
    return btn(-1, '−', 'Zoom out', k === 0) + txt + btn(1, '+', 'Zoom in', k === ZSTEPS.length - 1);
  }
  function drawHeads() {
    const byView = !!document.querySelector('#rows .colh');
    document.querySelectorAll('#rows [data-zh]').forEach((el) => (el.innerHTML = zoomHead(+el.dataset.zh, byView)));
    const c = $('zcorner'), z = zoomed(), v = PV.columns.changed(S);
    if (c) c.innerHTML = z || v ? '<button class="btn sm" id="zreset" title="Back to the ' + (z && v ? 'views and zoom levels' : v ? 'views' : 'zoom levels') + ' of the project">' + (z && v ? 'Reset' : v ? 'Reset views' : 'Reset zoom') + '</button>' : '';
  }
  function drawChip(cv, chip) {
    const drawn = PV.views.render(cv, chip, PV.views.byKey(cv.dataset.v), S.roles, S.stretch, isND, S.R);
    /* an index view with pixels that have no value (black): beside its range, what the black is, only then */
    const lab = drawn && drawn.noValue ? document.querySelector('#rows [data-val="' + cv.dataset.v + '"]') : null, rng = lab && lab.closest('.mlab').querySelector('.num.muted');
    if (rng && !rng.querySelector('.noval')) rng.insertAdjacentHTML('beforeend', ' <span class="noval" title="' + esc(PV.views.blackText(PV.views.byKey(cv.dataset.v), S.roles, S.R)) + '"><i aria-hidden="true"></i>no value</span>');
    const box = cv.parentElement, ld = box.querySelector('.ld'), old = box.querySelector('svg');
    if (ld) ld.remove(); if (old) old.remove();
    box.insertAdjacentHTML('beforeend', crossSvg((100 * chip.cx) / chip.n, (100 * chip.cy) / chip.n));
  }
  function zoomTo(j, m) {
    if (!S.zoom.length || m === S.zoom[j]) return;
    const id = S.order[S.I];
    S.zoom[j] = m;
    S.zooms[id] = (S.zooms[id] || 0) + 1;
    try { localStorage.setItem(S.storeKey + ':zoom', JSON.stringify(S.zooms)); } catch (e) { /* the record is written from memory */ }
    touchIndex({ zoom: zoomKept() });                       // kept with the project in this browser
    drawLevel(j);
  }
  function zoomBy(j, dir) {
    const m = S.zoom[j], next = dir > 0 ? ZSTEPS.find((z) => z > m) : ZSTEPS.slice().reverse().find((z) => z < m);      // also from a level that is not in the list
    if (next) zoomTo(j, next);
  }
  async function drawLevel(j) {
    const tok = showToken, id = S.order[S.I], m = S.zoom[j];
    drawHeads();
    const cvs = Array.from(document.querySelectorAll('#rows canvas[data-v][data-j="' + j + '"]'));
    drawRef(j, m, tok);
    cvs.forEach((cv) => { cv.setAttribute('aria-label', PV.views.byKey(cv.dataset.v).name + ', ' + PV.magLabel(m)); if (!cv.parentElement.querySelector('.ld')) cv.parentElement.insertAdjacentHTML('beforeend', '<div class="ld">Loading…</div>'); });
    try {
      const chip = await loadChip(id, m);
      if (tok !== showToken || S.zoom[j] !== m) return;
      cvs.forEach((cv) => drawChip(cv, chip));
    } catch (e) {
      console.error(e);
      cvs.forEach((cv) => { const l = cv.parentElement.querySelector('.ld'); if (l) l.textContent = 'Read error'; });
    }
  }
  /* a class, confidence or note that was chosen but not saved stays with its point in memory and is shown again when the
     user comes back. It is not a label: it is in no count, in no export and not in the browser storage. */
  function keepDraft() {
    const id = S.shownId; if (!id) return;
    const d = S.labels[id], p = S.pend, text = (t) => String(t || '').replace(/\r\n?/g, '\n').slice(0, 500), note = text($('lnote').value);
    const open = !!(p && (!d || p.l !== d.label || (p.c || '') !== (d.confidence || ''))) || note !== text(d && d.note);
    if (!open) { S.drafts.delete(id); return; }
    S.drafts.set(id, { pend: p ? { l: p.l, c: p.c } : null, note });
    const n = S.order.indexOf(id) + 1;
    if (n && (id !== S.order[S.I] || !$('s-label').classList.contains('on'))) PV.toast('Point ' + n + ' is not saved yet.');
  }
  async function showPoint() {
    const tok = ++showToken, i = S.I, id = S.order[i], q = S.byId.get(id);
    keepDraft(); S.shownId = id;
    PV.columns.sawViews(S, id);
    const n = S.order.filter((k) => S.labels[k]).length;
    $('lpos').textContent = 'Point ' + (i + 1) + ' of ' + S.order.length;
    $('ldone').textContent = n + ' labelled';
    $('lprog').style.width = (100 * n / S.order.length) + '%';
    drawExport();
    const d = S.labels[id], dr = S.drafts.get(id);
    S.pend = dr && dr.pend ? { l: dr.pend.l, c: dr.pend.c } : d ? { l: d.label, c: d.confidence || '' } : null;
    markSel(); closeConfirm();
    $('lnote').value = dr ? dr.note : d ? d.note || '' : '';
    $('lstatus').className = 'status ' + (d ? 'done' : 'pend');
    $('lstatus').textContent = d ? 'Saved: ' + d.label + (d.confidence ? ', ' + d.confidence + ' confidence' : '') : 'Label pending';
    if (dr) $('lstatus').textContent += d ? '. Your change is not saved yet' : ', not saved yet';
    if (dr && dr.pend && (dr.pend.c || isUnclearLabel(dr.pend.l))) openConfirm();
    const C = PV.columns, V = C.images(S).map(PV.views.byKey), ref = C.refShown(S), nv = S.cols.length;      // js/columns.js: the columns, and × and +
    let L = matrixLayout(nv, !!C.plus(S)), plus = C.plus(S, L.byView);
    /* six columns in a narrow window (the AI panel open on a laptop): the "+", which can add nothing then, leaves its place to the images */
    if (L.wide && plus && C.full(S)) { plus = ''; L = matrixLayout(nv, false); }
    const viewLab = (v) => '<div class="mlab' + (S.views.includes(v.k) ? '' : ' chg') + '"><b>' + esc(PV.views.viewName(v, S.R, S.roles)) + '<span class="vbtn">' + C.pick(S, v.k) + viewHelp(v) + C.cross(S, v.k) + '</span></b><span class="num" data-val="' + v.k + '"></span>' + (v.ramp ? '<div class="ramp" style="background:' + PV.rampCss(v.ramp) + '"></div><span class="muted num">' + esc(PV.views.rangeText(v, S.roles, S.stretch, S.R)) + '</span>' : '') + '</div>';
    const chipEl = (v, j) => '<div class="chip"><canvas data-v="' + v.k + '" data-j="' + j + '" aria-label="' + esc(PV.views.viewName(v, S.R, S.roles)) + ', ' + PV.magLabel(S.zoom[j]) + '"></canvas><div class="ld">Loading…</div></div>';
    const refEl = (j) => ('<div class="chip ref"><canvas data-ref="' + j + '" data-j="' + j + '" aria-label="' + PV.refImagery.NAME + ', ' + PV.magLabel(S.zoom[j]) + '"></canvas><div class="ld">Loading…</div></div>');
    const lab = (k) => (k === C.ESRI ? refLab() : viewLab(PV.views.byKey(k))), cell = (k, j) => (k === C.ESRI ? refEl(j) : chipEl(PV.views.byKey(k), j));
    let g = '';
    if (L.byView) {
      g += '<div class="zcorner" id="zcorner"></div>' + S.zoom.map((m, j) => '<div class="colh zh" data-zh="' + j + '"></div>').join('');
      S.cols.forEach((k) => { g += lab(k) + S.zoom.map((m, j) => cell(k, j)).join(''); });
      if (plus) g += '<div class="addv">' + plus + '</div>';
    } else {
      g += '<div class="zcorner" id="zcorner"></div>' + S.cols.map(lab).join('') + (plus ? '<div class="addv">' + plus + '</div>' : '');
      S.zoom.forEach((m, j) => { g += '<div class="mlab zl zh" data-zh="' + j + '"></div>' + S.cols.map((k) => cell(k, j)).join('') + (plus ? '<div></div>' : ''); });
    }
    const grid = $('rows');
    grid.style.setProperty('--cs', L.cs + 'px');
    grid.style.gridTemplateColumns = L.labW + 'px repeat(' + (L.byView ? S.mags.length : nv) + ', ' + L.cs + 'px)' + (plus && !L.byView ? ' 22px' : '');
    grid.innerHTML = g;
    drawHeads();
    $('vals').style.maxWidth = (L.labW + (L.byView ? S.mags.length : nv) * (L.cs + 6)) + 'px';
    const vals = q.vals;
    const shown = S.roles.map((r, b) => [r, b]).filter(([r]) => r !== 'Ignore');
    /* reflectance where the image states a scale and offset (satellite bands, Find imagery, a GeoTIFF with them), the names
       of the bands from the file (#38); the stored value in the tooltip */
    const sc = PV.views.bandScales(S.R), atPoint = (b) => PV.views.shownValue(S.R, b, vals[b]);
    const tip = (b) => (sc[b] && !isND(vals[b]) ? ' title="Stored ' + esc(PV.fmt(vals[b])) + ', scale ' + sc[b].scale + (sc[b].offset ? ', offset ' + sc[b].offset : '') + '"' : '');
    $('vals').innerHTML = '<span class="muted">At the point</span>' + shown.map(([r, b]) => '<span' + tip(b) + '>' + esc(PV.views.bandLabel(S.R, r, b)) + ' <b>' + (isND(vals[b]) ? 'NoData' : PV.fmt(atPoint(b))) + '</b></span>').join('');
    const tileNote = PV.vraster && PV.vraster.pointNote ? PV.vraster.pointNote(S.R, q.col, q.row) : '';   // a point on a tile of another date (an image of several tiles, js/vraster.js)
    if (tileNote) $('vals').innerHTML += '<span class="note warn" id="tileNote">' + esc(tileNote) + '</span>';
    /* the value of each view: a single band as in the line above; an index is the number its image is drawn from: from
       reflectance where the scale and offset of its bands are known (the tooltip names them), else from the values in the
       file, which the heading says in two words when they are packed whole numbers */
    V.forEach((v) => {
      const el = document.querySelector('[data-val="' + v.k + '"]'); if (!el) return;
      const txt = PV.views.valueText(v, vals, S.roles, isND, S.R);
      el.textContent = txt; el.removeAttribute('title');
      if (!v.fn) return;
      const h = PV.views.indexHow(v, S.roles, S.R);
      if (/no value$/.test(txt)) el.title = PV.views.blackText(v, S.roles, S.R);
      else if (h.packed) { el.insertAdjacentHTML('beforeend', ' <span class="stored">(file values)</span>'); el.title = 'Made from the values in the file: the image states no scale and offset.'; }
      else if (h.how === 'reflectance') el.title = 'From reflectance: ' + PV.views.howText(v, S.roles, S.R).text + '.';
    });
    if (ref) S.zoom.forEach((m, j) => drawRef(j, m, tok));
    try {
      const mags = S.zoom.slice(), chips = await loadPoint(i, mags);
      if (tok !== showToken) return;
      document.querySelectorAll('#rows canvas[data-v]').forEach((cv) => { const j = +cv.dataset.j; if (S.zoom[j] === mags[j]) drawChip(cv, chips[j]); });
    } catch (e) {
      console.error(e);
      document.querySelectorAll('#rows .chip:not(.ref) .ld').forEach((l) => (l.textContent = 'Read error'));
    }
    if (i + 1 < S.order.length) loadPoint(i + 1, S.zoom.slice()).catch(() => {});
  }
  /* ---------------- the reference column (js/refimagery.js): never waited for, and never in the way of a label ---------------- */
  function refLab() {
    const q = S.byId.get(S.order[S.I]), t = S.R.mosaic && q ? S.R.mosaic.at(q.col, q.row) : null;   // the tile of this point, in an image of several tiles (js/vraster.js)
    const d = PV.refImagery.day(t && t.datetime ? String(t.datetime).slice(0, 10) : PV.refImagery.imageDate(S.R));
    return '<div class="mlab ref"><b>' + PV.refImagery.NAME + '<span class="vbtn">' + (PV.help ? PV.help.btn('views.esri') : '') + PV.columns.cross(S, PV.columns.ESRI) + '</span></b><span class="num" id="refDate"></span>' + (d ? '<span class="muted num">Your image: ' + esc(d) + '</span>' : '') + '<span class="muted">' + PV.refImagery.POWERED + '</span></div>';
  }
  async function drawRef(j, m, tok) {
    const cv = document.querySelector('#rows canvas[data-ref="' + j + '"]'); if (!cv) return;
    const id = S.order[S.I], box = cv.parentElement, live = () => tok === showToken && S.zoom[j] === m && cv.isConnected;
    cv.setAttribute('aria-label', PV.refImagery.NAME + ', ' + PV.magLabel(m));
    if (!box.querySelector('.ld')) box.insertAdjacentHTML('beforeend', '<div class="ld">Loading…</div>');
    let r = { ok: false }, chip = null;
    try {
      chip = await loadChip(id, m);
      if (!live()) return;
      const px = Math.max(160, Math.min(640, Math.round((box.clientWidth || 200) * (window.devicePixelRatio || 1))));
      r = await PV.refImagery.draw({ R: S.R, tr: PV.crs.transformer(S.rasterCrs, PV.crs.fromEpsg(4326)), q: S.byId.get(id), chip, canvas: cv, side: px, live });
    } catch (e) { console.warn('reference imagery', e); }
    if (!live()) return;
    const ld = box.querySelector('.ld'), old = box.querySelector('svg'), dt = $('refDate'); if (old) old.remove();
    const e0 = box.querySelector('.enl'); if (e0) e0.remove();
    if (!r.ok) { if (ld) ld.textContent = navigator.onLine === false ? 'No connection' : 'Not available now'; if (dt && !dt.textContent) dt.textContent = 'not shown'; box.classList.add('off'); return; }
    if (ld) ld.remove(); box.classList.remove('off');
    box.insertAdjacentHTML('beforeend', crossSvg((100 * chip.cx) / chip.n, (100 * chip.cy) / chip.n));
    const day = PV.refImagery.day(r.date), what = [day ? 'Captured ' + day : 'Capture date not known', r.res != null ? PV.fmt(r.res) + ' m pixels' : '', r.source].filter(Boolean).join(', ');
    /* closer than the last tiles Esri has there: they are enlarged, and the image says so */
    if (r.enlarged) { box.insertAdjacentHTML('beforeend', '<span class="enl">enlarged</span>'); cv.setAttribute('aria-label', PV.refImagery.NAME + ', ' + PV.magLabel(m) + ', enlarged'); }
    box.title = what + (r.enlarged ? '. ' + (r.last ? 'Esri has no closer imagery here: its last zoom level, ' + r.z + ',' : 'Esri did not say how close its imagery goes here, so its zoom level ' + r.z) + ' is enlarged ' + r.enlarged + ' times.' : '');
    PV.columns.sawRef(S, id, m, r);
    /* the heading names the date of the finest imagery on screen; each image has its own in its tooltip */
    const best = +((dt && dt.dataset.z) || -1); if (dt && (r.z >= best || !dt.dataset.z)) { dt.dataset.z = r.z; dt.textContent = day || 'date not known'; dt.title = what + (r.release ? '. ' + r.release : ''); }
  }
  function crossSvg(x, y) {
    const arm = (s, w) => '<path d="M' + x + ' ' + (y - 6) + 'V' + (y - 16) + 'M' + x + ' ' + (y + 6) + 'v10M' + (x - 6) + ' ' + y + 'H' + (x - 16) + 'M' + (x + 6) + ' ' + y + 'h10" stroke="' + s + '" stroke-width="' + w + '" vector-effect="non-scaling-stroke"/>';
    return '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><g fill="none">' +
      '<circle cx="' + x + '" cy="' + y + '" r="3.2" stroke="#000" stroke-width="3" vector-effect="non-scaling-stroke"/><circle cx="' + x + '" cy="' + y + '" r="3.2" stroke="#00e5ff" stroke-width="1.4" vector-effect="non-scaling-stroke"/>' +
      arm('#000', 3) + arm('#00e5ff', 1.4) + '</g></svg>';
  }
  /* "Unclear" asks for no confidence: there is no class to be sure of. Its labels carry an empty confidence. */
  function markSel() {
    const unc = !!(S.pend && isUnclearLabel(S.pend.l));
    document.querySelectorAll('#lcls .cb').forEach((b) => b.classList.toggle('sel', !!(S.pend && b.dataset.l === S.pend.l)));
    $('lconf').classList.toggle('dis', !S.pend || unc);
    document.querySelectorAll('#lconf .cb').forEach((b) => b.classList.toggle('sel', !!(S.pend && !unc && b.dataset.c === S.pend.c)));
  }
  function pickClass(l) {
    S.pend = { l, c: null }; markSel(); closeConfirm();
    if (isUnclearLabel(l)) { S.pend.c = ''; openConfirm(); }
  }
  function pickConf(c) {
    if (!S.pend || isUnclearLabel(S.pend.l)) return;
    S.pend.c = c; markSel(); openConfirm();
  }
  function openConfirm() {
    $('cfl').textContent = S.pend.l; $('cfc').textContent = S.pend.c || '';
    if ($('cfcw')) $('cfcw').classList.toggle('hidden', !S.pend.c);
    $('lconfirm').classList.add('on'); $('cfy').focus();
  }
  function closeConfirm() { $('lconfirm').classList.remove('on'); }
  function persist(quiet) {
    try { localStorage.setItem(S.storeKey, JSON.stringify(S.labels)); return true; }
    catch (e) { if (!quiet) PV.toast('Could not save in this browser: export your labels now.', 5000); return false; }
  }
  function saveLabel() {
    if (!S.pend || (!S.pend.c && !isUnclearLabel(S.pend.l))) return;
    const id = S.order[S.I]; S.drafts.delete(id); S.shownId = null;
    S.labels[id] = { label: S.pend.l, confidence: isUnclearLabel(S.pend.l) ? '' : S.pend.c, note: S.note ? $('lnote').value.slice(0, 500) : '', ts: new Date().toISOString(), order: S.I + 1, ...PV.columns.labelFields(S, id, S.labels[id]), ...(zoomed() ? { zoom: S.zoom.slice() } : {}) };   // the views on screen (js/columns.js), and the zoom levels where they are not those of the project
    if (persist()) { $('lsaved').textContent = 'Saved in this browser'; setTimeout(() => ($('lsaved').textContent = ''), 1500); }
    const ev = reconcile();
    if (ev.length) { rebuildOrder(); S.I = Math.max(0, S.order.indexOf(id)); }
    const added = ev.filter((e) => e.event === 'replaced').length, none = ev.some((e) => e.event === 'no spare left'), gone = ev.some((e) => e.event === 'withdrawn');
    const next = S.order.findIndex((x, k) => k > S.I && !S.labels[x]);
    const first = S.order.findIndex((x) => !S.labels[x]);           // an earlier point that still has no label
    if (next >= 0) S.I = next; else if (first >= 0) S.I = first; else if (S.I < S.order.length - 1) S.I++;
    else if (!added) { PV.toast('All points have a label. Export them now.'); }
    if (added) PV.toast(added === 1 ? 'A spare point was added at the end of the list in place of an unclear point.' : added + ' spare points were added at the end of the list in place of unclear points.', 4000);
    else if (none) PV.toast('No spare point is left for this point, so it stays Unclear.', 4000);
    else if (gone) PV.toast('The spare point that replaced this point is no longer needed and left the list.', 4000);
    const ie = readIndex()[S.storeKey];
    touchIndex({ since_export: ((ie && ie.since_export) || 0) + 1 });
    showPoint();
  }
  /* the reminder to export, in the bar above the chips: labels saved since the last export of the CSV */
  function drawExport() {
    const el = $('lexp'); if (!el) return;
    const ie = readIndex()[S.storeKey], k = Math.min((ie && ie.since_export) || 0, labelledCount());
    el.textContent = k ? k + (k === 1 ? ' label' : ' labels') + ' not exported yet' : labelledCount() ? 'All labels exported' : '';
    el.classList.toggle('warn', k > 0);
  }
  function markExported() {
    if (!S.storeKey) return;
    touchIndex({ since_export: 0, exported_utc: new Date().toISOString() });
  }
  function wireLabelling() {
    document.querySelectorAll('#lconf .cb').forEach((b) => (b.onclick = () => pickConf(b.dataset.c)));
    /* the buttons move up when the question closes, so the second click of a double click on Save would land on Previous:
       a click there (not a key) does nothing for a moment after a click on Save */
    let savedAt = -1e9;
    const early = (e) => e.detail > 0 && performance.now() - savedAt < 500;
    $('cfy').onclick = (e) => { saveLabel(); if (e.detail > 0) savedAt = performance.now(); };
    $('cfn').onclick = () => { closeConfirm(); S.pend = null; markSel(); };
    $('lprev').onclick = (e) => { if (S.I > 0 && !early(e)) { S.I--; showPoint(); } };
    $('lnext').onclick = (e) => { if (S.I < S.order.length - 1 && !early(e)) { S.I++; showPoint(); } };
    $('lnote').addEventListener('change', () => {
      const id = S.order[S.I]; if (S.labels[id]) { S.labels[id].note = $('lnote').value.slice(0, 500); persist(); }
    });
    /* zoom: − and + of a level, Reset zoom, and Ctrl + wheel on a chip (which would otherwise zoom the whole page and
       leave the chips as they are); the plain wheel too while the page fits the window */
    let shut = null;                                         // the last × pressed with the mouse: the columns move at once, so the second click of a double click would land on the next one
    $('rows').addEventListener('click', (e) => {
      if (e.detail && shut && performance.now() - shut.t < 500 && Math.hypot(e.clientX - shut.x, e.clientY - shut.y) < 8) return;
      shut = null;
      const b = e.target.closest('[data-zj]');
      if (b) { zoomBy(+b.dataset.zj, +b.dataset.zd); return; }
      if (e.target.closest('#zreset')) { S.mags.forEach((m, j) => zoomTo(j, m)); if (PV.columns.changed(S)) { PV.columns.start(S); colsNow(); } return; }
      /* × closes a column; with the keyboard the focus goes on to the × that takes its place */
      const x = e.target.closest('[data-vx]'); if (!x) return;
      const at = S.cols.indexOf(x.dataset.vx);
      if (PV.columns.close(S, x.dataset.vx)) { if (e.detail) shut = { t: performance.now(), x: e.clientX, y: e.clientY }; colsNow(); if (!e.detail) { const l = document.querySelectorAll('#rows .vx:not(:disabled)'); if (l.length) l[Math.min(at, l.length - 1)].focus(); } }
    });
    const colsNow = () => { touchIndex({ columns: PV.columns.kept(S) }); redraw(); };      // kept with the project in this browser
    /* another view in a column, or one more (js/columns.js). Chosen with the keyboard, the focus stays on that list (or goes to
       the × of the view, where there is nothing left to choose); with the mouse the keys are free again */
    let byKey = false;
    $('rows').addEventListener('keydown', () => { byKey = true; }, true);
    ['pointerdown', 'focusout'].forEach((t) => $('rows').addEventListener(t, () => { byKey = false; }, true));
    $('rows').addEventListener('change', (e) => {
      const s = e.target.closest('[data-col]'); if (!s) return;
      const key = byKey, at = s.dataset.col, k = s.value; s.blur();
      if (!PV.columns.choose(S, at, k)) return;
      colsNow(); if (!key) return;
      const f = document.querySelector('#rows [data-col="' + at + '"]') || document.querySelector('#rows [data-vx="' + k + '"]:not(:disabled)'); if (f) f.focus();
    });
    let wAcc = 0, wAt = 0;
    $('rows').addEventListener('wheel', (e) => {
      const cv = e.target.closest('.chip') && e.target.closest('.chip').querySelector('canvas');
      if (!cv) return;
      /* the plain wheel scrolls a page taller than the window (a laptop screen), so that a scroll over a chip is never
         taken as a zoom the interpreter chose; Ctrl + wheel always zooms the chip */
      if (!e.ctrlKey && document.documentElement.scrollHeight > window.innerHeight + 1) return;
      e.preventDefault();
      const now = Date.now(); if (now - wAt > 300) wAcc = 0; wAt = now;
      wAcc += e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
      if (Math.abs(wAcc) < 60) return;
      const dir = wAcc < 0 ? 1 : -1; wAcc = 0;
      zoomBy(+cv.dataset.j, dir);
    }, { passive: false });
    document.addEventListener('keydown', (e) => {
      if (!$('s-label').classList.contains('on')) return;
      if (e.target.tagName === 'SELECT' && !PV.columns.leaveList(e)) return;   // an open list of views has its own keys (js/columns.js)
      if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') { if (e.key === 'Escape') e.target.blur(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Enter' && e.target.closest && e.target.closest('.vx')) return;                // a focused × closes its column, also while the question to save is open
      const k = e.key.toLowerCase();
      const c = classList().find((x) => x.key.toLowerCase() === k);
      if ($('lconfirm').classList.contains('on')) {
        if (e.key === 'Enter') { e.preventDefault(); saveLabel(); }
        else if (e.key === 'Escape') { $('cfn').click(); }
        else if (k === 'l' || k === 'm' || k === 'h') pickConf({ l: 'low', m: 'medium', h: 'high' }[k]);
        else if (c) { e.preventDefault(); pickClass(c.name); }      // another class key changes the choice, as a click on its button does
        else if (e.key === 'ArrowRight') $('lnext').click(); else if (e.key === 'ArrowLeft') $('lprev').click();      // the choice stays with the point, as after a click on the buttons
        return;
      }
      if (c) { e.preventDefault(); pickClass(c.name); }
      else if (k === 'l') pickConf('low'); else if (k === 'm') pickConf('medium'); else if (k === 'h') pickConf('high');
      else if (e.key === 'ArrowRight') $('lnext').click(); else if (e.key === 'ArrowLeft') $('lprev').click();
    });
  }

  /* ---------------- export ---------------- */
  const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  /* replaces: the id of the point this spare point replaces now. used: 1 for the points of the sample, 0 for a spare
     point that replaced a point and was withdrawn when that point got a class (its label is kept, but it does not count).
     preview: without the attr_ columns, for the screen (they can hold the group of a point) */
  function labelsCsv(preview) {
    const attrs = preview ? [] : S.P.fields.filter((f) => f !== S.P.idField);
    const seen = PV.columns.csvHead(S);
    const head = ['point_id', 'label', 'confidence', 'timestamp_utc', 'interpreter_id', 'order', 'note', 'x', 'y', 'crs', 'replaces', 'used'].concat(seen, attrs.map((a) => 'attr_' + a));
    const by = new Map(Array.from(activeRepl()).map(([p, sp]) => [sp, p]));
    const row = (id, ord, used) => {
      const d = S.labels[id] || {}, q = S.byId.get(id);
      return [id, d.label || '', d.confidence || '', d.ts || '', S.interp.trim(), ord, d.note || '', q.p.x, q.p.y, PV.crs.label(S.pointsCrs), used ? by.get(id) || '' : '', used ? 1 : 0].concat(PV.columns.csvCells(S, d, seen), attrs.map((a) => q.p.attrs[a]));
    };
    const rows = S.order.map((id, i) => row(id, i + 1, true)), inList = new Set(S.order), gone = [];
    /* a withdrawn spare point that was never labelled is left out, as in labels.not_used of the record */
    for (const e of S.repl.log) if (e.event === 'replaced' && !inList.has(e.replaced_by) && !gone.includes(e.replaced_by) && S.byId.has(e.replaced_by) && S.labels[e.replaced_by]) gone.push(e.replaced_by);
    gone.forEach((id) => rows.push(row(id, '', false)));
    return [head].concat(rows).map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  function recordJson() {
    const L = S.order.map((id) => S.labels[id]).filter(Boolean), mode = spareMode(), sp = spareIds(), act = activeRepl(), usedSp = new Set(act.values());
    const inList = new Set(S.order);
    return JSON.stringify(Object.assign({
      kind: 'point-verification-record', app: PV.APP, version: PV.VERSION, exported: new Date().toISOString(),
      interpreter_id: S.interp.trim(), seed: S.seed, project: projectObject(),
      points: { total: S.built.pts.length, labelled_set: S.order.length, outside_raster: S.check.out, on_nodata: S.check.nodata, without_coordinates: S.built.bad,
        spare_points: sp.size, spare_mode: sp.size ? SPARE_PROJECT[mode] : null,
        spare_points_left_out: mode === 'out' || mode === 'replace' ? S.built.pts.map((p) => p.id).filter((id) => sp.has(id) && !usedSp.has(id)) : [],
        spare_points_used: mode === 'replace' ? S.order.filter((id) => usedSp.has(id)) : [] },
      labels: { done: L.length, high: L.filter((d) => d.confidence === 'high').length, medium: L.filter((d) => d.confidence === 'medium').length, low: L.filter((d) => d.confidence === 'low').length,
        not_used: Object.keys(S.labels).filter((id) => !inList.has(id) && sp.has(id) && S.repl.log.some((e) => e.replaced_by === id)).length,
        unclear: L.filter((d) => isUnclearLabel(d.label)).length },
      zoom: zoomRecord()
    }, PV.columns.record(S), {                // the views on screen at each point, and the reference imagery where the project has it
      replacements: replacementList(),
      spares_exhausted: S.repl.log.filter((e) => e.event === 'no spare left').map((e) => ({ point_id: e.point_id, group: e.group, at_utc: e.at_utc })),
      unclear_without_spare: unclearWithoutSpare(),
      cite: PV.APP + ' ' + PV.VERSION + ', Remote Sensing & GIS research group, University of the Aegean. ' + PV.REPO
    }), null, 2);
  }
  /* zoom in the record: the levels of the project, the steps allowed, the points where the interpreter changed a level
     (number of changes per point), and the levels of each label that was saved at others than those of the project */
  function zoomRecord() {
    const per = {};
    Object.keys(S.zooms || {}).filter((id) => S.zooms[id] > 0).sort().forEach((id) => (per[id] = S.zooms[id]));
    const lev = {};
    Object.keys(S.labels || {}).sort().forEach((id) => { const z = S.labels[id].zoom; if (Array.isArray(z) && !sameLevels(z, S.mags)) lev[id] = z; });
    return { default_levels: S.mags.slice(), steps: ZSTEPS.slice(), changes: Object.values(per).reduce((a, b) => a + b, 0), points_zoomed: Object.keys(per).length, per_point: per,
      note: 'a level the interpreter changes stays for the next points until it is reset; levels_per_point lists the labels saved at other levels than default_levels', levels_per_point: lev };
  }
  const SEND = 'Now send the two files, labels and project record, to your coordinator.';     // an interpreter only, once both are saved
  const exportSaved = () => !!(S.order.length && S.P && SAVED.exp && SAVED.exp === labelsCsv() && SAVED.expKeys.has('csv') && SAVED.expKeys.has('json'));
  function markDone() { const b = $('dfin'); if (!b) return; const ok = exportSaved(); $('dsend').textContent = ok && S.role === 'interp' ? SEND : ''; b.classList.toggle('ok', ok); b.setAttribute('aria-label', ok ? 'Finish: the labels and the record are saved. Go to the start page.' : 'Finish: go to the start page.'); }
  const leaveWhy = () => ($('s-label').classList.contains('on') ? 'label' : $('s-setup').classList.contains('on') && (S.R || S.P || (S.resume && S.resume.setup)) ? 'setup' : '');
  function renderDone() {
    markDone();
    $('dleft').textContent = '';
    if (!S.order.length) { $('dn').textContent = '0'; return; }
    const L = S.order.map((id) => S.labels[id]).filter(Boolean), left = S.order.length - L.length;
    if (left) $('dleft').textContent = left + (left === 1 ? ' point has' : ' points have') + ' no label yet.';   // beside Finish: its check mark means the files are saved
    $('dn').textContent = L.length; $('dtot').textContent = 'of ' + S.order.length + ' points labelled';
    $('dh').textContent = L.filter((d) => d.confidence === 'high').length;
    $('dl').textContent = L.filter((d) => d.confidence === 'low').length;
    $('csvprev').textContent = labelsCsv(true).split('\r\n').slice(0, 9).join('\n');
  }
  function baseName() { return (S.P ? S.P.name.replace(/\.[^.]+$/, '') : 'points') + '_' + (S.interp.trim() || 'interp'); }

  /* ---------------- start screen ---------------- */
  /* the projects saved in this browser, newest first: the index entries, labels saved by 0.2.1 or earlier (no details
     kept, so they can only be deleted here), and the project file saved last when nothing else is there */
  function savedProjects() {
    const idx = readIndex(), out = [], keys = [];
    try { for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i)); } catch (e) { return out; }
    const lastTs = (o) => Object.keys(o).reduce((m, id) => (o[id] && o[id].ts > m ? o[id].ts : m), '');
    for (const k of keys) {
      const m = /^pv1:[0-9a-f]{16}:(.*)$/.exec(k || '');
      if (!m || idx[k]) continue;
      if (/:(repl|zoom)$/.test(k)) continue;                  // parts of a project, deleted with it
      const o = readJson(k, {}) || {};
      out.push({ key: k, old: true, interp: m[1], n: Object.keys(o).length, total: null, updated: lastTs(o) });
    }
    for (const k of Object.keys(idx)) {
      const e = idx[k]; if (!e || !e.project || e.project.kind !== 'point-verification-project') continue;
      out.push(Object.assign({ key: k }, e));
    }
    if (!out.length) {
      const last = readJson('pv1:lastProject', null);
      if (last && last.kind === 'point-verification-project' && last.points && last.raster) out.push({ key: 'pv1:lastProject', file: true, role: 'coord', interp: '', points: last.points.name, raster: last.raster.name, n: 0, total: null, updated: last.created || '', project: Object.assign({}, last, { wf: undefined }), wf: last.wf || null });      // the folder is of the entry, not of the project
    }
    return out.sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
  }
  const when = (iso) => { const d = new Date(iso); return iso && !isNaN(d) ? d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''; };
  const countText = (e) => (e.total ? e.n + ' of ' + e.total + ' labelled' : e.n ? e.n + (e.n === 1 ? ' label' : ' labels') : 'no labels yet');
  /* start page: one calm card for the newest project, and the full list behind "Saved in this browser" */
  function renderStart() {
    if (PV.share) PV.share.startCard();
    const box = $('resume'); if (!box) return;
    /* with a work folder the work of that folder comes first; the work of another folder is only in the lists, by its folder */
    const list = savedProjects(), setups = SS ? SS.list(SPAGE) : [], all = list.concat(setups), top = SS ? SS.rank(list.filter((e) => !e.old), all).top : list.find((e) => !e.old);
    const paths = document.querySelector('#s-start .paths');
    if (paths && box.nextElementSibling !== paths && (list.length || setups.length)) paths.parentNode.insertBefore(box, paths);   // above the four paths, where a returning user looks first
    if (!list.length && !setups.length) { box.innerHTML = ''; return; }
    if (!list.length) { box.innerHTML = setupCards(setups, all); wireSetupCards(setups); return; }
    let h = '';
    if (top) {
      const pc = top.total ? Math.round((100 * top.n) / top.total) : 0;
      h += '<div class="rcard"><div class="rinfo"><div class="muted">Continue where you left off</div>' +
        '<b class="rfiles">' + esc(top.points) + ' <span class="muted">on</span> ' + esc(top.raster) + '</b>' +
        '<div class="muted">' + [top.interp ? esc(top.interp) : '', when(top.updated), esc(countText(top)), SS ? esc(SS.folderText(top)) : ''].filter(Boolean).join(' · ') + '</div>' +
        (top.total ? '<div class="pbar rprog"><i style="width:' + pc + '%"></i></div>' : '') + '</div>' +
        '<button class="btn pri" data-resume="' + esc(top.key) + '">' + (top.interp ? 'Continue as ' + esc(top.interp) : 'Continue') + '</button></div>';   // whose labels they are, on the button itself (a shared computer)
    }
    h += '<details class="savedlist" id="savedList"><summary>Saved in this browser (' + list.length + ')</summary>' +
      '<p class="muted">Labels stay in this browser until you delete them. Export your labels before you delete a project: continue it, then Finish and export.</p><ul class="slist">' +
      list.map((e) => '<li data-key="' + esc(e.key) + '"><div class="sinfo"><b>' + (e.old ? 'Labels of ' + esc(e.interp || 'an interpreter') : esc(e.points) + ' <span class="muted">on</span> ' + esc(e.raster)) + '</b>' +
        '<span class="muted">' + [e.old ? '' : esc(e.interp), esc(countText(e)), e.updated ? 'last change ' + when(e.updated) : '', SS && !e.old ? esc(SS.folderText(e)) : ''].filter(Boolean).join(' · ') +
        (e.old ? '. Saved by an earlier version: open the same files and settings to see them.' : '') + '</span></div>' +
        '<div class="sact">' + (e.old ? '' : '<button class="btn sm" data-resume="' + esc(e.key) + '">Continue</button>') + '<button class="btn sm" data-del="' + esc(e.key) + '">Delete</button></div></li>').join('') +
      '</ul><div class="sall"><button class="btn sm" id="delAll">Delete all</button></div></details>';
    const wasOpen = $('savedList') && $('savedList').open;
    box.innerHTML = h + setupCards(setups, all);                 // an unfinished setup of this page, under the projects
    if (wasOpen) $('savedList').open = true;
    wireSetupCards(setups);
    box.querySelectorAll('[data-resume]').forEach((b) => (b.onclick = async () => { const e = list.find((x) => x.key === b.dataset.resume); if (e && (e.share || !SS || (await SS.enter(e)))) resumeProject(e); }));      // a shared project opens on its own screen, with its own folder (js/share.js)
    box.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => askDelete(b.closest('li'), list.find((x) => x.key === b.dataset.del))));
    $('delAll').onclick = () => askDelete($('delAll').parentElement, null, list.length);
  }
  /* deleting asks once, in place, and says what is lost */
  function askDelete(host, e, n) {
    if (!host || host.querySelector('.sconf')) return;
    const ns = SS ? SS.list(SPAGE).length : 0;
    const what = e ? (e.n ? 'the ' + (e.n === 1 ? 'label' : e.n + ' labels') + (e.interp ? ' of ' + e.interp : '') : 'this saved project') : 'all ' + n + ' saved projects and their labels' + (savedKeys().some((k) => /^pv1:ai:/.test(k)) ? ', with the labels of the AI interpreter' : '') + (ns ? ', and ' + (ns === 1 ? '1 unfinished setup' : ns + ' unfinished setups') : '');
    host.insertAdjacentHTML('beforeend', '<div class="sconf" role="alert"><span>Delete ' + esc(what) + ' from this browser? This cannot be undone. Export your labels first if you still need them.</span>' +
      '<button class="btn sm danger" data-yes>Delete</button><button class="btn sm" data-no>Keep</button></div>');
    const c = host.querySelector('.sconf');
    c.querySelector('[data-no]').onclick = () => c.remove();
    c.querySelector('[data-yes]').onclick = () => { if (e) deleteSaved(e.key); else deleteAllSaved(); renderStart(); PV.toast(e ? 'Deleted.' : 'All saved projects deleted.'); };
    c.querySelector('[data-yes]').focus();
  }
  function deleteSaved(key) {
    try {
      if (key === 'pv1:lastProject') localStorage.removeItem(key);
      else { [key, key + ':repl', key + ':zoom'].forEach((k) => localStorage.removeItem(k)); const o = readIndex(); delete o[key]; writeIndex(o); }
    } catch (err) { /* storage blocked */ }
    dropHandles(key);
  }
  /* every saved project and label of this page, the AI interpreter's included, and the mark of this browser in its project
     files (after Delete all, a project file saved here earlier opens for an interpreter, as on a shared computer it should);
     the page preferences (background map, closed guidance boxes, AI settings) stay, and so do the decisions of Resolve
     disagreements, which belong to compare.html, and the saved work of sample.html and compare.html (js/session.js),
     which those pages forget themselves */
  function savedKeys() {
    const keys = [];
    try { for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i)); } catch (err) { return []; }
    return keys.filter((k) => /^pv1:/.test(k) && !/^pv1:(guide:|layout:|basemap$|aiset$|aiOut$|adj:|aitrace:judge:|sess:(?!setup$))/.test(k));   // sess: the saved work of sample.html and compare.html, forgotten on those pages; layout: the columns of a page
  }
  function deleteAllSaved() {
    if (SS) { SS.forget(SPAGE); clearTimeout(SETUP.t); SETUP.kept = false; SETUP.h = {}; SETUP.done = setupSig(); }   // the unfinished setups of this page, with their file handles; the one open in this tab is not kept again
    savedKeys().forEach((k) => { try { localStorage.removeItem(k); } catch (err) { /* blocked */ } });
    if (PV.levels) PV.levels.clear();                       // the small versions of large images
    dropHandles(null);
  }

  /* ---------------- continuing a saved project ----------------
     Everything but the two files comes back: the settings from the saved project (locked for an interpreter, as with
     a project file), the interpreter id, and the labels once the same raster and points are open. On Chromium the
     files themselves can be opened again from the handles kept when they were chosen (the browser asks first). */
  function resumeProject(e) {
    if (e.share && PV.share && PV.share.again(e, loadHandles(e.key))) return;      // it came as a link or a file: back to its own screen
    newSetup();
    applyProject(e.project); S.wf = e.wf || null;
    if (e.role !== 'interp') { S.role = 'coord'; S.project = null; S.viewsTouched = true; }
    S.interp = e.interp || ''; S.handles = { raster: null, points: null }; S.importLab = null; S.importErr = ''; S.importMsg = ''; S.importErrWho = ''; S.importFiles = null;
    S.resume = { key: e.key, n: e.n || 0, total: e.total || 0, project: e.project, url: e.raster_url || null, urlCut: !!e.raster_url_cut, handles: null, msg: '', ready: false, own: !!e.own };
    SETUP.done = projectSetupSig(e.project);                // kept as an unfinished setup only once something differs from the saved project
    S.step = 0; S.visited = new Set([0]);
    go('setup');
    if (e.raster_url) openRaster(e.raster_url);
    if (!e.file) loadHandles(e.key).then((h) => {
      if (h && (h.raster || h.points) && S.resume && S.resume.key === e.key && !S.resume.ready) { S.resume.handles = h; if ($('s-setup').classList.contains('on')) rerender(); }
    });
  }
  const fileOk = (k) => (k === 'raster' ? !!(S.R && S.resume && S.R.fingerprint === S.resume.project.raster.fingerprint) : !!(S.P && S.resume && S.P.sha256 === S.resume.project.points.sha256));
  /* after a file opens: once both are the project's files, check the points and go to Session */
  function resumeAdvance() {
    const r = S.resume; if (!r || r.ready) return;
    if (r.setup) {                                          // a setup: the files it had, then its step
      const pr = r.project, needR = !!pr.raster.fingerprint, needP = !!pr.points.sha256;
      if ((!needR || fileOk('raster')) && (!needP || fileOk('points'))) setupDone(r);
      else if (needR && fileOk('raster') && S.step === 0) S.step = 2;
      return;
    }
    if (fileOk('raster') && fileOk('points')) { r.ready = true; S.step = 5; S.visited.add(2); S.visited.add(3); S.visited.add(4); runCheck(); }
    else if (fileOk('raster') && !S.P && S.step === 0) S.step = 2;
  }
  function resumeBar() {
    const r = S.resume; if (!r || r.ready) return '';
    if (r.setup) return setupBar(r);
    const pr = r.project, n = r.n;
    const line = (k, name, where) => '<li class="' + (fileOk(k) ? 'ok' : '') + '"><span class="ic" aria-hidden="true">' + (fileOk(k) ? '✓' : '·') + '</span>' + (k === 'raster' ? 'Raster ' : 'Points ') + '<b>' + esc(name) + '</b> <span class="muted">' + (fileOk(k) ? 'open' : where) + '</span></li>';
    return '<div class="resumebar" id="resumeBar">' + (r.own ? '<b>Your project file is open to change.</b> Open these two files again; everything else is restored. <button class="lnk" type="button" id="rsmInterp">Label it as an interpreter instead</button>' : '<b>Continue the saved project.</b> Open these two files again; everything else is restored.') + (n ? ' ' + n + (n === 1 ? ' label is' : ' labels are') + ' waiting.' : '') +
      '<ul>' + line('raster', pr.raster.name, r.url ? 'opening from its URL' : r.urlCut ? URL_AGAIN : 'in step 1') + line('points', pr.points.name, 'in step 3') + '</ul>' +
      (r.handles ? '<div class="row"><button class="btn sm" id="rsmOpen">Open the remembered files</button><span class="muted">The browser asks once to read them.</span></div>' : '') +
      (r.msg ? '<div class="err">' + esc(r.msg) + '</div>' : '') + '</div>';
  }
  async function openRemembered() {
    const r = S.resume; if (!r || !r.handles) return;
    r.msg = '';
    if (PV.workfolder) { const ks = ['raster', 'points'].filter((k) => r.handles[k]), hs = await PV.workfolder.fresh(ks.map((k) => r.handles[k])); ks.forEach((k, i) => { r.handles[k] = hs[i]; }); }   // files inside the work folder: one question for the whole folder
    for (const k of ['raster', 'points']) {
      const hd = r.handles[k]; if (!hd || fileOk(k)) continue;
      try {
        let p = hd.queryPermission ? await hd.queryPermission({ mode: 'read' }) : 'granted';
        if (p !== 'granted' && hd.requestPermission) p = await PV.workfolder.asking('files', () => hd.requestPermission({ mode: 'read' }));
        if (p !== 'granted') { r.msg = 'The browser did not allow reading ' + hd.name + '. Open it with Choose file, or press the button again.'; break; }
        const f = await hd.getFile();
        if (k === 'raster') { S.handles.raster = hd; await openRaster(f); } else { S.handles.points = hd; await openPoints(f); }
      } catch (err) {
        r.msg = (err && err.name === 'NotFoundError' ? hd.name + ' is no longer where it was.' : 'Could not open ' + hd.name + ' again.') + ' Open it with Choose file.';
        break;
      }
    }
    if (S.resume === r && !r.ready && !r.msg) r.msg = noLink(r);
    if ($('s-setup').classList.contains('on')) rerender();
  }
  /* the points file of a project that no handle remembers, for example one made here and saved to the downloads folder */
  const noLink = (r) => (r.project.points.sha256 && !fileOk('points') && !(r.handles && r.handles.points) ? 'Choose ' + r.project.points.name + ' yourself in step 3: the browser does not remember where it is.' : '');

  /* ---------------- the setup kept in this browser (js/session.js) ----------------
     A reload in the middle of the setup used to lose it. From the moment a raster or a points file is open, the setup is
     written to this browser after every change, in the shape of a project file (no file content, no key):
       localStorage pv1:sess:setup   the setups, newest first (at most 5)
       IndexedDB    pv1-sess         key setup:<id>, the handles of its raster and points files (Chromium)
     The start page offers it again ("Unfinished setup"). Coming back, the settings go in at once and the files are opened
     again from their handles (one question of the browser) or by the user, who is told which; another file is refused.
     A raster from a URL opens from it, an image of Find imagery is read again from its record. Start labelling, Finish
     with the project file saved, Forget and Delete all forget it; so it is, too, while a saved project or project file is
     open as it was saved. A change after any of these is work again: from then on the setup is kept. */
  const SS = PV.session, SPAGE = 'setup';
  const SETUP = { id: SS ? SS.newId() : '', t: 0, done: '', kept: false, h: {} };   // done: the settings (setupSig) that need no keeping; kept: an entry of this setup is in the browser
  /* the settings of a setup as one text, to tell whether anything changed. The stretch follows from them; the way a coordinate
     system was found (its source) is not a setting */
  const sigText = (r, p, spares) => JSON.stringify([r.fingerprint || '', p.sha256 || '', p.layer || '', p.idField == null ? '' : p.idField, p.csv || null, !!p.swap, spares || '',
    S.roles, S.views, S.mags, S.chipPx, S.lo, S.hi, S.classes.map((c) => [c.name, c.key, c.guide || '']), !!S.unclear, !!S.note, S.seed, r.crs || null, p.crs || null, S.typed ? [S.typed.scale, S.typed.offset] : null, !!S.esri], (k, v) => (k === 'source' ? undefined : v));
  const setupSig = () => sigText(S.R ? { fingerprint: S.R.fingerprint, crs: S.rasterCrs } : {}, S.P ? { sha256: S.P.sha256, layer: S.P.layer, idField: S.P.idField, csv: S.P.csv, swap: S.swap, crs: S.pointsCrs } : {}, S.spares);
  /* the same for a saved project just taken in (applyProject), whose files are not open yet */
  const projectSetupSig = (pr) => sigText(pr.raster, pr.points, S.spares);
  /* the settings of the setup, in the shape of a project file; the raster and the points may not be open yet */
  function setupPr() {
    const R = S.R, P = S.P;
    return Object.assign({
      kind: 'point-verification-setup', version: PV.VERSION,
      raster: R ? Object.assign({ name: R.name, fingerprint: R.fingerprint, crs: S.rasterCrs, pixel: R.px }, PV.raster.colourMark(R), R.source ? { content_sha256: R.contentSha, source: R.source } : {}, R.composite ? { composite: R.composite } : {}) : { name: '', fingerprint: null },
      points: P ? { name: P.name, format: P.format, sha256: P.sha256, layer: P.layer || null, idField: P.idField, csv: P.csv || null, crs: S.pointsCrs, swap: S.swap } : { name: '', sha256: null },
      roles: S.roles.slice(), views: S.views.slice(), mags: S.mags.slice(), chipPx: S.chipPx, lo: S.lo, hi: S.hi, stretch: S.stretch && S.stretchKey === stretchKey() ? PV.views.stretchOut(S.stretch, PV.views.valuesKey(R, S.roles)) : null,
      index_values: R ? indexValues() : S.typed ? { key: '', typed: S.typed } : { key: '' },
      classes: S.classes.map((c) => Object.assign({}, c)), unclear: S.unclear, note: S.note, seed: S.seed
    }, S.esri ? { esri_imagery: true } : {});
  }
  /* all: also a setup that has classes only (the work folder changes). False: the browser could not keep it */
  function saveSetup(all) {
    if (!SS || !(S.R || S.P || (S.classes.length && (all === true || SETUP.kept))) || (S.role === 'interp' && !S.project)) return;   // nothing open yet
    if (PV.share && PV.share.waiting()) return;              // a shared project before its labelling: it comes back from what was sent
    /* a saved setup or project still coming back. A project whose two files are open and are not the saved ones is a new setup */
    if (S.resume && !S.resume.ready && (S.resume.setup || S.role === 'interp' || !(S.R && S.P))) return;
    if (SETUP.done && setupSig() === SETUP.done) {            // as the start page has it already (labelling started, finished, or a saved project as it was)
      if (SETUP.kept) { SETUP.kept = false; SETUP.h = {}; SS.forget(SPAGE, SETUP.id); }   // a change that was taken back
      return;
    }
    const R = S.R, P = S.P, pr = S.role === 'interp' ? S.project : null;
    const names = [P ? P.name : pr ? pr.points.name : '', R ? R.name : pr ? pr.raster.name : ''].filter(Boolean);
    const data = { v: 1, app_version: PV.VERSION, role: S.role, project: pr, pr: pr ? null : setupPr(), step: S.step, visited: Array.from(S.visited),
      rasterUrl: urlKept(S.rasterUrl), rasterUrlCut: urlSecret(S.rasterUrl), builtFrom: (R && R.builtFrom) || null, builtSaved: (R && R.builtSaved) || null, crsConfirmed: !!S.crsConfirmed, viewsTouched: !!S.viewsTouched, esriTouched: !!S.esriTouched, spares: S.spares || null, interp: S.interp, carried: S.carried || undefined };
    S.wf = SS.folder(S.wf);                                   // the work folder this setup belongs to
    if (!SS.put(SPAGE, { id: SETUP.id, updated: new Date().toISOString(), title: names.join(' on ') || 'Classes only', step: S.step, sub: S.role === 'interp' ? 'interpreter ' + (S.interp.trim() || 'not named yet') : '', wf: S.wf || undefined, data })) return false;
    SETUP.kept = true;
    SS.claim(SPAGE, SETUP.id);                                // one tab per setup (js/session.js)
    const h = S.handles || {};
    if ((h.raster || null) !== (SETUP.h.raster || null) || (h.points || null) !== (SETUP.h.points || null)) { SETUP.h = { raster: h.raster || null, points: h.points || null }; SS.saveHandles(SPAGE, SETUP.id, SETUP.h); }
  }
  /* after a change; at once when a file came with a new handle, so that the handle is written well before a reload can come */
  const saveSetupSoon = () => {
    if (!SS) return;
    clearTimeout(SETUP.t);
    const h = S.handles || {};
    if ((h.raster || h.points) && ((h.raster || null) !== (SETUP.h.raster || null) || (h.points || null) !== (SETUP.h.points || null))) { saveSetup(); return; }
    SETUP.t = setTimeout(saveSetup, 400);
  };
  window.addEventListener('pagehide', () => { clearTimeout(SETUP.t); saveSetup(); });
  /* this setup is done (labelling starts, or Finish with its project file saved): forgotten, and not kept again until a setting changes */
  function forgetSetup() { if (!SS) return; clearTimeout(SETUP.t); SS.forget(SPAGE, SETUP.id); SETUP.kept = false; SETUP.h = {}; SETUP.done = setupSig(); }
  /* another setup starts in this tab (a project file, a saved project): it is kept under a new id */
  function newSetup() { S.urlTry = ''; S.wf = null; if (!SS) return; clearTimeout(SETUP.t); SETUP.id = SS.newId(); SETUP.kept = false; SETUP.h = {}; SETUP.done = ''; }
  const notSetupFile = (got, want, what) => got + ' is not the ' + what + ' of the saved setup' + (got === want ? ': it has the same name but other contents.' : '. Open ' + want + '.');

  /* "Continue setup" on the start page: the click is what lets the browser ask to read the remembered files */
  async function setupResume(e) {
    const d = e.data;
    if (e.id === SETUP.id && (S.R || S.P) && !S.resume) { go('setup'); return; }   // the setup open in this tab
    try {
      clearTimeout(SETUP.t);
      if (d.role === 'interp') applyProject(d.project);
      else {
        const pr = d.pr;
        Object.assign(S, { role: 'coord', project: null, roles: pr.roles.slice(), views: pr.views.slice(), mags: pr.mags.slice(), chipPx: pr.chipPx || 160, lo: pr.lo, hi: pr.hi,
          stretch: null, stretchKey: '', stretchState: 'idle', typed: (pr.index_values && pr.index_values.typed) || null, typedOpen: false, idxUp: null, idxEarlier: (pr.index_values && pr.index_values.earlier) || null,
          classes: pr.classes.map((c) => Object.assign({}, c)), unclear: pr.unclear !== false, note: pr.note !== false, seed: pr.seed,
          rasterCrs: null, pointsCrs: null, swap: false, crsConfirmed: false, R: null, P: null, built: null, spares: d.spares || null }, PV.columns.read(pr));
        invalidateCheck();
      }
      Object.assign(S, { viewsTouched: !!d.viewsTouched, esriTouched: d.esriTouched !== false, interp: d.interp || '', handles: { raster: null, points: null }, rasterUrl: null, rasterErr: '', pointsErr: '',
        importLab: null, importErr: '', importMsg: '', importErrWho: '', importFiles: null, wf: e.wf || null, img: null, carried: d.carried || null });
      const RS = (S.resume = { setup: true, id: e.id, key: 'setup:' + e.id, project: d.role === 'interp' ? S.project : d.pr, data: d, n: 0, total: 0, url: d.rasterUrl || null, urlCut: !!d.rasterUrlCut, handles: null, msg: '', busy: '', ready: false, asking: false });
      S.step = RS.project.raster.fingerprint ? 0 : 2; S.visited = new Set([0, S.step]);
      go('setup');
      RS.handles = await SS.loadHandles(SPAGE, e.id);       // tried again when a busy disk does not answer (js/session.js)
      if (S.resume !== RS) return;
      if (!RS.project.raster.fingerprint && !RS.project.points.sha256) { setupDone(RS); rerender(); return; }      // classes only: no file to wait for
      await setupOpen();                                      // every question of the browser inside the click
      if (S.resume !== RS) return;
      if (RS.url && !fileOk('raster')) await openRaster(RS.url);
      else if (RS.project.raster.source && !fileOk('raster') && PV.stacpanel && PV.stacpanel.load) { S.step = 0; rerender(); PV.stacpanel.load(); }   // read again from its record (js/stacpanel.js)
      else rerender();
    } catch (err) {
      console.warn('saved setup', err);
      S.resume = null; go('start');
      PV.toast('This saved setup cannot be read. Forget it here, under Unfinished setup.', 7000);
    }
  }
  /* the remembered files of the setup coming back, all asked for at once */
  async function setupOpen() {
    const RS = S.resume; if (!RS || !RS.setup || RS.asking) return;
    const h = RS.handles || {}, pr = RS.project, ask = [];
    if (h.raster && pr.raster.fingerprint && !fileOk('raster') && !RS.url && !pr.raster.source) ask.push({ k: 'raster', h: h.raster });
    if (h.points && pr.points.sha256 && !fileOk('points')) ask.push({ k: 'points', h: h.points });
    if (!ask.length) return;
    RS.asking = true; RS.msg = ''; RS.busy = 'Opening the remembered files…'; rerender();
    let rs;
    try { rs = await SS.openHandles(ask.map((a) => a.h)); } finally { RS.asking = false; RS.busy = ''; }
    if (S.resume !== RS) return;
    for (let i = 0; i < ask.length; i++) {
      if (!rs[i].file) continue;
      if (ask[i].k === 'raster') { S.handles.raster = ask[i].h; await openRaster(rs[i].file); } else { S.handles.points = ask[i].h; await openPoints(rs[i].file); }
      if (S.resume !== RS) return;                            // everything is back
    }
    const no = [SS.handlesMsg(rs.filter((r) => !r.file)), noLink(RS)].filter(Boolean).join(' ');   // said last, so that a file that did come back does not take it away
    if (no) { RS.msg = [RS.msg, no].filter(Boolean).join(' '); }
    rerender();
  }
  /* "Start new instead" (nothing open yet) or "Go on without it": the saved setup stays as it is */
  function setupStop() {
    const RS = S.resume; if (!RS || !RS.setup) return;
    S.resume = null;
    /* with a file open, the same setup goes on without the missing one (kept under its own id); with none, a new setup */
    if (S.R || S.P) { SETUP.id = RS.id; SETUP.kept = true; SETUP.h = {}; SETUP.done = ''; SS.claim(SPAGE, RS.id).then((mine) => { if (!mine) { SETUP.id = SS.newId(); saveSetupSoon(); } }); }
    else Object.assign(S, { role: 'coord', project: null, classes: [], unclear: true, note: true, views: [], viewsTouched: false, mags: [4, 1, 0.25], chipPx: 160, lo: 2, hi: 98,
      stretch: null, stretchKey: '', stretchState: 'idle', typed: null, typedOpen: false, idxUp: null, idxEarlier: null, seed: PV.newSeed(), interp: '', spares: null, rasterCrs: null, pointsCrs: null, crsConfirmed: false, swap: false, step: 0, visited: new Set([0]), wf: null, img: null, carried: null }, PV.columns.read(null));
    rerender();
  }
  /* every file of the setup is open: its step, and the check of the points where it can run */
  function setupDone(r) {
    const d = r.data;
    r.ready = true; S.resume = null;
    S.step = Math.max(0, Math.min(5, Math.floor(+d.step) || 0));
    S.visited = new Set((Array.isArray(d.visited) ? d.visited : []).concat([0, S.step]));
    if (d.role !== 'interp' && d.pr && Array.isArray(d.pr.views)) S.views = d.pr.views.slice();   // a raster opened on the way (the image of a composite) may have set the default views
    if (S.R && d.role !== 'interp') fitViews();                // a setup kept by 0.5.0 can hold a view of an earlier image
    SETUP.id = r.id; SETUP.kept = true; SETUP.h = { raster: S.handles.raster || null, points: S.handles.points || null }; SETUP.done = '';
    SS.claim(SPAGE, r.id).then((mine) => {
      if (!mine) { SETUP.id = SS.newId(); SETUP.h = {}; saveSetupSoon(); }
      PV.toast('Everything is restored.' + (mine ? '' : ' This setup is open in another tab too: this tab saves its own copy.'), mine ? 4000 : 9000);
    });
    if (S.R && S.P && S.pointsCrs && S.crsConfirmed && S.rasterCrs && S.check.state === 'idle') runCheck();
  }
  function setupBar(r) {
    const pr = r.project, h = r.handles || {}, items = [];
    if (pr.raster.fingerprint) items.push({ label: 'Raster', name: pr.raster.name, ok: fileOk('raster'), auto: !!(r.url || pr.raster.source),
      where: r.url ? 'opening from its URL' : r.urlCut ? URL_AGAIN : pr.raster.source ? 'read again from ' + (pr.raster.source.provider || 'the catalogue') : pr.raster.composite ? 'in step 1: open your own image, then press Load the bands'
        : r.data.builtFrom ? 'in step 1 (the copy with overviews, ' + (r.data.builtSaved === 'file' ? 'where you saved it)' : 'saved to your downloads)') : 'in step 1' });
    if (pr.points.sha256) items.push({ label: 'Points', name: pr.points.name, ok: fileOk('points'), where: 'in step 3' });
    return SS.barHtml({ title: 'Continue your setup.', items, busy: r.busy, msg: r.msg,
      canOpen: !!((h.raster && !fileOk('raster') && !r.url && !pr.raster.source) || (h.points && !fileOk('points'))), stop: S.R || S.P ? 'Go on without it' : 'Start new instead' });
  }
  /* the start page: the newest unfinished setup on a quiet card, the others behind "Other unfinished setups" */
  function setupCards(l, all) {
    if (!l.length) return '';
    const { top, rest } = SS.rank(l, all), line = (e) => esc(e.title || 'A setup') + ', step ' + (Math.floor(+e.step) + 1), meta = (e) => [when(e.updated), esc(e.sub || ''), esc(SS.folderText(e))].filter(Boolean).join(' · ');
    const acts = (e, sm) => '<div class="sact"><button class="btn' + (sm ? ' sm' : '') + '" data-setup-go="' + esc(e.id) + '">Continue setup</button><button class="btn sm" data-setup-del="' + esc(e.id) + '">Forget</button></div>';
    let h = !top ? '' : '<div class="rcard setupcard" id="setupCard"><div class="rinfo"><div class="muted">Unfinished setup</div><b class="rfiles">' + line(top) + '</b><div class="muted">' + meta(top) + '</div></div>' + acts(top) + '</div>';
    if (rest.length) h += '<details class="savedlist" id="setupList"><summary>' + (top ? 'Other unfinished setups' : 'Unfinished setups') + ' (' + rest.length + ')</summary><ul class="slist">' +
      rest.map((e) => '<li data-setup="' + esc(e.id) + '"><div class="sinfo"><b>' + line(e) + '</b><span class="muted">' + meta(e) + '</span></div>' + acts(e, true) + '</li>').join('') + '</ul></details>';
    return h;
  }
  function wireSetupCards(l) {
    document.querySelectorAll('[data-setup-go]').forEach((b) => (b.onclick = async () => { const e = l.find((x) => x.id === b.dataset.setupGo); if (e && (await SS.enter(e))) setupResume(e); }));
    document.querySelectorAll('[data-setup-del]').forEach((b) => (b.onclick = () => {
      const host = b.closest('li') || b.closest('.rcard'); if (!host || host.querySelector('.sconf')) return;
      host.insertAdjacentHTML('beforeend', '<div class="sconf" role="alert"><span>Forget this unfinished setup? Your files stay as they are.</span><button class="btn sm danger" data-yes>Forget</button><button class="btn sm" data-no>Keep</button></div>');
      const c = host.querySelector('.sconf');
      c.querySelector('[data-no]').onclick = () => c.remove();
      c.querySelector('[data-yes]').onclick = () => { if (b.dataset.setupDel === SETUP.id) forgetSetup(); else SS.forget(SPAGE, b.dataset.setupDel); renderStart(); PV.toast('Forgotten.'); };   // the setup open in this tab is not kept again when the tab closes
      c.querySelector('[data-yes]').focus();
    }));
  }

  /* ---------------- another work folder (js/workfolder.js) ----------------
     A setup and its labelling belong to the work folder they were made in. When the user chooses another folder, what is
     open is saved with its own folder and this page starts clean, on the start page, where the saved work of the new
     folder is offered; before 0.9.0 the image, the points and the classes stayed and went into the next project unseen.
     Work of no folder goes into the first folder that is chosen. A shared project that waits for its start is not of a
     work folder, and labels made in it are kept as those of any project. */
  const openName = () => [S.P ? S.P.name : '', S.R ? S.R.name : ''].filter(Boolean).join(' on ');
  function putAside() {
    if ($('s-label').classList.contains('on')) keepDraft();
    clearTimeout(SETUP.t); saveSetup(true);
    const labels = !!(S.storeKey && readIndex()[S.storeKey]), name = openName();
    return SETUP.kept && !(S.resume && !S.resume.ready) ? 'The setup ' + (name ? 'of ' + name : 'with your classes') : labels && name ? 'Your labelling of ' + name : '';
  }
  function cleanPage() {
    checkToken++; showToken++; cache.clear();
    Object.assign(S, fresh());
    newSetup();
    PV.guide.clearSkipped(GPAGE);
    if (PV.stacpanel) PV.stacpanel.clean();
    if (PV.share) PV.share.clean();
  }
  const joining = () => !!(PV.share && PV.share.waiting());
  if (PV.workfolder) PV.workfolder.page({
    busy: () => (S.reading > 0 ? 'a file is still being opened' : PV.aiInterp && PV.aiInterp.state().phase === 'running' ? 'the AI interpreter is labelling now' : ''),
    lost: () => {
      if (joining()) return '';
      if ($('s-label').classList.contains('on')) keepDraft();
      const n = S.storeKey && S.draftKey === S.storeKey && S.drafts ? S.drafts.size : 0;
      if (n) return (n === 1 ? 'One point has a class or a note that is' : n + ' points have a class or a note that is') + ' not saved yet. Go back and save it first, or change the folder without it. The labels you saved are kept.';
      return saveSetup(true) === false ? 'This browser cannot keep the setup that is open (its storage is full or blocked). If you change the folder now, it is lost. Save its project file first.' : '';
    }
  });
  if (SS) SS.onFolder({
    wf: () => (joining() ? PV.workfolder.tag() : S.wf),
    set: (wf) => { if (!joining()) { S.wf = S.R || S.P || S.classes.length || S.storeKey ? wf : null; saveSetupSoon(); } },      // an empty page belongs to no folder yet
    aside: putAside,
    /* the start page offers the saved work of the new folder. With an empty setup, and nothing saved there, step 1 stays */
    clean: (what) => {
      cleanPage(); const id = PV.workfolder.tag().id;
      if (!what && $('s-setup').classList.contains('on') && !savedProjects().concat(SS.list(SPAGE)).some((x) => x.wf && x.wf.id === id)) renderStep();
      else if (!$('s-start').classList.contains('on')) go('start');
    }
  });
  document.addEventListener('pv-workfolder', (e) => { if (!e.detail.lent && $('s-start').classList.contains('on')) renderStart(); });      // the saved work of this folder first

  /* ---------------- files remembered by the browser (File System Access API, Chromium) ---------------- */
  const FSA = typeof window.showOpenFilePicker === 'function';
  let fsaOff = false;                                       // set when the picker failed once on this page
  const PICK = {
    raster: [{ description: 'GeoTIFF', accept: { 'image/tiff': ['.tif', '.tiff'] } }],
    points: [{ description: 'Points', accept: { 'text/csv': ['.csv', '.txt', '.tsv'], 'application/geo+json': ['.geojson', '.json'], 'application/zip': ['.zip'], 'application/geopackage+sqlite3': ['.gpkg'] } }]
  };
  function idbRun(mode, fn) {
    if (!window.indexedDB) return Promise.resolve(null);
    return new Promise((res, rej) => {
      const o = indexedDB.open('pv1-files', 1);
      o.onupgradeneeded = () => o.result.createObjectStore('handles');
      o.onerror = () => rej(o.error);
      o.onsuccess = () => {
        const db = o.result, t = db.transaction('handles', mode);
        let q = null, out = null;
        try { q = fn(t.objectStore('handles')); } catch (e) { db.close(); rej(e); return; }      // e.g. a handle that cannot be stored
        if (q) q.onsuccess = () => { out = q.result; };
        t.oncomplete = () => { db.close(); res(out); };
        t.onerror = t.onabort = () => { db.close(); rej(t.error); };
      };
    }).catch(() => null);
  }
  const saveHandles = (key, h) => idbRun('readwrite', (st) => st.put(h, key));
  const loadHandles = (key) => idbRun('readonly', (st) => st.get(key));
  const dropHandles = (key) => idbRun('readwrite', (st) => (key ? st.delete(key) : st.clear()));

  /* ---------------- labels from another computer ----------------
     A labels CSV exported here (with its record, if you have it) is read in step 6 and added when labelling starts.
     It must be the same interpreter and the same points file: every point id with the same coordinates, and the
     SHA-256 of the points file when the record comes with it. */
  /* the labels read here belong to one interpreter: they are added only under that id */
  const importClash = () => !!(S.importLab && S.importLab.who && S.interp.trim() !== S.importLab.who);
  function importLine() {
    if (S.importErr) return '<div class="err" id="limperr">' + esc(S.importErr) + '</div>';
    if (!S.importLab) return '';
    const x = ' <button class="btn sm" id="limpx">Remove</button>';
    if (importClash()) return '<div class="err" id="limperr">These labels are of "' + esc(S.importLab.who) + '". Type ' + esc(S.importLab.who) + ' as interpreter id to add them, or remove them.' + x + '</div>';
    return '<div class="muted" id="limpok" style="margin-top:4px;color:var(--pass)">' + esc(S.importMsg) + x + '</div>';
  }
  function refreshImport() {
    const b = $('limpbox'); if (!b) return;
    b.innerHTML = importLine();
    if ($('limpx')) $('limpx').onclick = () => { S.importLab = null; S.importMsg = ''; S.importErr = ''; S.importErrWho = ''; S.importFiles = null; rerender(); };
  }
  async function importLabels(files) {
    S.importErr = ''; S.importMsg = ''; S.importLab = null; S.importErrWho = ''; S.importFiles = files;
    try {
      const csvF = files.find((f) => /\.(csv|txt)$/i.test(f.name)), recF = files.find((f) => /\.json$/i.test(f.name));
      const none = files.find((f) => !f.size); if (none) throw new Error(none.name + ': ' + PV.EMPTY);
      if (!csvF) throw new Error(recF ? 'Add the labels file (*_labels.csv) too: the record alone holds no labels.' : 'Choose a labels file (*_labels.csv).');
      if (!S.P || !S.built) throw new Error('Open the points file in step 3 first.');
      if (S.classes.length < 2) throw new Error('Set the classes in step 5 first.');
      const res = Papa.parse((await PV.fileText(csvF)).text, { header: true, skipEmptyLines: 'greedy', dynamicTyping: false }), f = res.meta.fields || [];
      if (!f.includes('point_id') || !f.includes('label')) throw new Error(csvF.name + ' is not a labels file of Point Verification: it has no point_id and label columns.');
      const rows = res.data.filter((r) => String(r.label || '').trim());
      if (!rows.length) throw new Error(csvF.name + ' holds no labels.');
      const ids = Array.from(new Set(res.data.map((r) => String(r.interpreter_id || '').trim()).filter(Boolean)));
      if (ids.length > 1) throw new Error(csvF.name + ' holds the labels of more than one interpreter.');
      const who = ids[0] || '', me = S.interp.trim();
      if (who && me && who !== me) { S.importErrWho = who; throw new Error('These labels are of "' + who + '", and the interpreter id here is "' + me + '". Type ' + who + ' as interpreter id to add them.'); }
      let rec = null;
      if (recF) {
        try { rec = JSON.parse(await recF.text()); } catch (e) { throw new Error(recF.name + ' is not a record of Point Verification.'); }
        if (!rec || rec.kind !== 'point-verification-record' || !rec.project || !rec.project.points) throw new Error(recF.name + ' is not a record of Point Verification.');
        if (rec.project.points.sha256 !== S.P.sha256) throw new Error('The record says these labels were made on another points file (' + rec.project.points.name + '). Open that file in step 3.');
        if (who && rec.interpreter_id !== who) throw new Error('The record and the labels file are of different interpreters.');
      }
      const byId = new Map(S.built.pts.map((p) => [p.id, p])), near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a));
      const missing = rows.filter((r) => !byId.has(String(r.point_id)));
      const ids3 = (a) => ' (' + a.slice(0, 3).map((r) => r.point_id).join(', ') + (a.length > 3 ? '…' : '') + ')';
      if (missing.length) throw new Error((missing.length === 1 ? '1 labelled point is' : missing.length + ' labelled points are') + ' not in ' + S.P.name + ids3(missing) + '. Open the points file you labelled.');
      const moved = rows.filter((r) => f.includes('x') && f.includes('y') && !(near(parseFloat(r.x), byId.get(String(r.point_id)).x) && near(parseFloat(r.y), byId.get(String(r.point_id)).y)));
      if (moved.length) throw new Error((moved.length === 1 ? '1 point has' : moved.length + ' points have') + ' other coordinates in ' + S.P.name + ids3(moved) + '. Open the points file you labelled.');
      const names = new Set(classList().map((c) => c.name)), bad = Array.from(new Set(rows.map((r) => String(r.label).trim()).filter((l) => !names.has(l))));
      if (bad.length) throw new Error('Labels that are not classes of this project: ' + bad.slice(0, 4).join(', ') + '. The classes must be the ones you labelled with.');
      if (!me && who) S.interp = who;
      /* a coordinator without a project file gets a new random order on this computer; the record gives back the old one */
      const reseed = rec && S.role === 'coord' && Number.isFinite(+rec.seed) && +rec.seed !== S.seed;
      if (reseed) S.seed = +rec.seed;
      const lv = (rec && rec.zoom && rec.zoom.levels_per_point) || {}, levels = (id) => (Array.isArray(lv[id]) && lv[id].length <= 6 && lv[id].every((m) => m > 0 && m <= 128) ? { zoom: lv[id].slice() } : {});      // the zoom levels a label was saved at
      const lab = rows.map((r) => ({ id: String(r.point_id), label: String(r.label).trim(), confidence: String(r.confidence || '').trim().toLowerCase(), note: String(r.note || ''), ts: String(r.timestamp_utc || ''), order: r.order === '' || r.order == null ? '' : +r.order || '', seen: Object.assign(PV.columns.fromCsv(r), levels(String(r.point_id))) }));
      /* the replacements by spare points: from the record when it is there, else from the replaces column */
      let log = [];
      if (rec && Array.isArray(rec.replacements)) {
        rec.replacements.forEach((x) => { log.push({ event: 'replaced', point_id: x.point_id, replaced_by: x.replaced_by, group: x.group, at_utc: x.at_utc }); if (x.withdrawn_utc) log.push({ event: 'withdrawn', point_id: x.point_id, replaced_by: x.replaced_by, group: x.group, at_utc: x.withdrawn_utc }); });
        (rec.spares_exhausted || []).forEach((x) => log.push({ event: 'no spare left', point_id: x.point_id, group: x.group, at_utc: x.at_utc }));
        log = log.map((x, i) => [x, i]).sort((a, b) => String(a[0].at_utc).localeCompare(String(b[0].at_utc)) || a[1] - b[1]).map((x) => x[0]);
      } else if (f.includes('replaces')) {
        rows.filter((r) => String(r.replaces || '').trim() && !/^(0|false|no)$/i.test(String(r.used == null ? '' : r.used).trim()))
          .sort((a, b) => String(a.timestamp_utc).localeCompare(String(b.timestamp_utc)))
          .forEach((r) => log.push({ event: 'replaced', point_id: String(r.replaces).trim(), replaced_by: String(r.point_id), group: '', at_utc: String(r.timestamp_utc || '') }));
      }
      /* the zoom changes made on the other computer, per point, so the record keeps them */
      const zp = rec && rec.zoom && rec.zoom.per_point && typeof rec.zoom.per_point === 'object' ? rec.zoom.per_point : {}, zoom = {};
      Object.keys(zp).forEach((id) => { const n = Math.round(+zp[id]); if (n > 0) zoom[id] = n; });
      S.importLab = { name: csvF.name, sha: S.P.sha256, who: who || S.interp.trim(), rows: lab, log, zoom };
      S.importMsg = lab.length + (lab.length === 1 ? ' label' : ' labels') + ' from ' + csvF.name + (rec ? ' (points file checked with the record)' : '') + (lab.length === 1 ? ' is' : ' are') + ' added when you start labelling.' + (reseed ? ' The seed of the record is used, so the order is the same as before.' : '');
    } catch (e) { S.importErr = (e && e.message) || String(e); }
  }
  /* add the labels read in step 6: a label kept here that is newer wins. Never under another interpreter id (the
     checks block Start then; this is the second lock). The zoom changes of the other computer are kept per point as the
     larger of the two counts: the record exported there already holds the changes made before it, so loading the same
     record twice, or a record that went on from this browser, counts nothing twice. */
  function mergeImport() {
    S.importAdded = 0;
    const I = S.importLab; if (!I || I.sha !== S.P.sha256 || importClash()) return '';
    let added = 0, kept = 0;
    Object.keys(I.zoom || {}).forEach((id) => { if (I.zoom[id] > (S.zooms[id] || 0)) S.zooms[id] = I.zoom[id]; });
    if (Object.keys(I.zoom || {}).length) { try { localStorage.setItem(S.storeKey + ':zoom', JSON.stringify(S.zooms)); } catch (e) { /* the record is written from memory */ } }
    for (const r of I.rows) {
      const cur = S.labels[r.id];
      if (cur && (cur.ts || '') >= r.ts) { kept++; continue; }
      S.labels[r.id] = { label: r.label, confidence: isUnclearLabel(r.label) ? '' : r.confidence, note: r.note, ts: r.ts || new Date().toISOString(), order: r.order, ...(r.seen || {}) };
      added++;
    }
    if (spareMode() === 'replace' && I.log.length && !S.repl.log.length) {
      S.repl = { log: I.log.map((e) => Object.assign({}, e, { group: e.group || groupOf(e.point_id) })) };
      persistRepl();
    }
    persist();
    S.importLab = null; S.importMsg = ''; S.importFiles = null; S.importAdded = added;
    return added + (added === 1 ? ' label' : ' labels') + ' added from ' + I.name + (kept ? '; ' + kept + ' newer ' + (kept === 1 ? 'label' : 'labels') + ' in this browser kept' : '') + '.';
  }

  /* ---------------- boot ---------------- */
  function boot() {
    $('vtag').textContent = 'v' + PV.VERSION;
    $('src').href = PV.REPO;
    $('issue').href = PV.REPO + '/issues/new?template=bug_report.yml&version=' + encodeURIComponent(PV.VERSION);
    if ($('aboutSrc')) { $('aboutSrc').href = PV.REPO; $('aboutBug').href = $('issue').href; $('aboutIdea').href = PV.REPO + '/issues/new?template=feature_request.yml'; }
    $('brand').onclick = () => go('start');
    document.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go)));
    $('pathCoord').onclick = () => { if (S.role === 'interp' || S.resume) newSetup(); if (S.role === 'interp') Object.assign(S, PV.columns.read(null)); if (PV.raster.oldColours(S.R)) { Object.assign(S, { R: null, samples: null, stretch: null, stretchKey: '' }); invalidateCheck(); } S.role = 'coord'; S.project = null; S.spares = null; S.resume = null; S.step = 0; go('setup'); };   // an image kept in the colours of an old project (js/raster.js) is opened again for a new one; the two choices of step 5 are those of the project that was open, never of the next one
    $('projFile').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { const pr = JSON.parse(await f.text()); openProjectFile(pr, !!(pr && pr.kind === 'point-verification-project' && ownProject(pr))); $('projErr').textContent = ''; }
      catch (err) { $('projErr').textContent = /JSON/.test(err.message) ? NOTPROJ : err.message; }
      e.target.value = '';
    };
    /* the export screen: Download all saves the labels and the record; the record holds the moment of the export, so the same labels are the same record */
    const exportFiles = () => { const csv = labelsCsv(); return { csv: { name: baseName() + '_labels.csv', text: csv, mime: 'text/csv;charset=utf-8' }, json: { name: baseName() + '_record.json', text: recordJson(), mime: 'application/json', same: csv } }; };
    /* the files of the export saved, for the labels shown now: Finish gets its check mark */
    const exported = (keys, csv) => { if (SAVED.exp !== csv) { SAVED.exp = csv; SAVED.expKeys = new Set(); } keys.forEach((k) => SAVED.expKeys.add(k)); markDone(); };
    $('dlall').onclick = (e) => { const F = exportFiles(); PV.save(e.currentTarget, [F.csv, F.json]); markExported(); exported(['csv', 'json'], F.csv.text); };
    $('dlcsv').onclick = (e) => { const F = exportFiles(); PV.save(e.currentTarget, [F.csv]); markExported(); exported(['csv'], F.csv.text); };
    /* leaving the labelling screen with labels that were never exported: a short reminder (they stay in this browser) */
    const remind = () => { const ie = S.storeKey && readIndex()[S.storeKey]; if ($('s-label').classList.contains('on') && ie && ie.since_export > 0) PV.toast('Your labels stay in this browser. Export them at the end of each sitting.', 4500); };
    document.querySelectorAll('#s-label [data-go="setup"]').forEach((b) => b.addEventListener('click', remind, true));
    $('brand').addEventListener('click', remind, true);
    $('dljson').onclick = (e) => { const F = exportFiles(); PV.save(e.currentTarget, [F.json]); exported(['json'], F.csv.text); };
    $('dfin').onclick = () => { const t = $('dsend').textContent; go('start'); if (t) PV.toast(t, 6000); };
    wireLabelling();
    /* leaving the page asks first while labelling, and in the setup from the moment a raster or points are open (the setup
       is kept in this browser, but a reload closes the files) */
    window.addEventListener('beforeunload', (e) => { if (leaveWhy()) { e.preventDefault(); e.returnValue = ''; } });
    if (location.hash === '#setup') $('pathCoord').click();  // the link of sample.html, which opens the setup itself
    else if (PV.stacpanel && PV.stacpanel.reopened && PV.stacpanel.reopened()) $('pathCoord').click();   // "Find imagery" was open, with no file open, when the page was loaded again (js/stacpanel.js)
    if (PV.layout) PV.layout.mount('label');                // the three columns of the setup (js/layout.js)
    if (PV.share) PV.share.boot({ S, go, applyProject, newSetup, openRaster, openPoints, runCheck, checks, blocking, labelSet, projectObject, readIndex, leaveWhy, urlKept, rerender });   // a link with a shared project (js/share.js)
    renderStart();
    /* Back and Forward move between screens and steps (js/guide.js); labelling only when nothing blocks it, and the
       export screen only for the labelling session of the files open now */
    PV.guide.history({ go, allow: (s) => (s === 'label' ? !blocking() : s === 'done' ? !!(S.storeKey && S.R && S.P && S.order.length) : s === 'join' ? !!(PV.share && PV.share.can()) : true), hash: (s) => (PV.share && s === 'join' ? PV.share.hash() : PV.share && s === 'start' ? PV.share.pending() : null) });
  }
  /* ---------------- hooks for the AI interpreter (js/ai_interp.js) ----------------
     An AI interpreter labels as one more interpreter, with its own id, through the same labels, spare points and export
     code as a person. Its session fields live in a context object; withSession swaps them into S synchronously, so the
     labelling on screen is never touched. Its labels are saved under pv1:ai:<hash>:<id> (not a project of the start page). */
  const AI_FIELDS = ['interp', 'order', 'labels', 'I', 'storeKey', 'pend', 'mainIds', 'mainSet', 'pools', 'repl', 'zooms', 'byId', 'projSnap', 'oldChecked'];
  function withSession(ctx, fn) {
    const mine = {};
    AI_FIELDS.forEach((k) => { mine[k] = S[k]; S[k] = ctx[k]; });
    try { return fn(); } finally { AI_FIELDS.forEach((k) => { ctx[k] = S[k]; S[k] = mine[k]; }); }
  }
  PV._ai = {
    /* what still blocks an AI interpreter: the checks of the ledger, without the Session group (it brings its own id)
       and without the stretch and the point check, which the AI run starts itself */
    blockers: () => checks().filter((c) => (c.st === 'fail' || c.st === 'pend') && c.g !== 'Session' && c.g !== 'Saved project' &&
      !/^(Stretch not computed yet|Computing the stretch|Points not yet checked on the raster|Checking points on the raster)/.test(c.t)),
    stepOf: (g) => ({ Project: 0, Raster: 0, Bands: 1, Points: 2, Classes: 4, Views: 4 }[g] || 0),
    goStep: (i) => { S.step = i; go('setup'); },
    prepare: async () => {
      if (S.check.state === 'idle' && S.pointsCrs && S.crsConfirmed && S.rasterCrs) await runCheck();
      if (!(S.stretch && (S.role === 'interp' || S.stretchKey === stretchKey()))) await computeStretch();
      return S.check.state === 'done' && !!S.stretch;
    },
    session: async (id) => {
      const k = await storeKeyOf(S.classes.map((c) => c.name.trim()).sort()), ids = labelSet().map((q) => q.id);
      const ctx = { interp: id, I: 0, pend: null, zooms: {}, oldChecked: [], storeKey: 'pv1:ai:' + k.slice(4, 20) + ':' + id,
        mainIds: PV.shuffle(ids, S.seed), mainSet: new Set(ids), byId: new Map(S.check.inside.map((q) => [q.id, q])), pools: sparePools() };
      withSession(ctx, () => {
        S.labels = readJson(S.storeKey, {}) || {};
        const r = spareMode() === 'replace' ? readJson(S.storeKey + ':repl', null) : null;
        S.repl = r && Array.isArray(r.log) ? r : { log: [] };
        reconcile(); rebuildOrder(); S.projSnap = projectObject();
      });
      return ctx;
    },
    /* one label of the AI interpreter: saved, then spare points brought in line, as saveLabel does for a person */
    setLabel: (ctx, id, d) => withSession(ctx, () => {
      S.labels[id] = { label: d.label, confidence: isUnclearLabel(d.label) ? '' : d.confidence, note: S.note ? String(d.note || '').slice(0, 500) : '', ts: new Date().toISOString(), order: S.order.indexOf(id) + 1 };
      persist(true);
      const ev = reconcile(); if (ev.length) rebuildOrder();
      return ev;
    }),
    replacements: (ctx) => withSession(ctx, () => Array.from(activeRepl())),
    point: (ctx, id) => ctx.byId.get(id),
    view: () => ({ R: S.R, roles: S.roles.slice(), views: S.views.slice(), mags: S.mags.slice(), chipPx: S.chipPx, stretch: S.stretch, lo: S.lo, hi: S.hi,
      classes: S.classes.map((c) => ({ name: c.name.trim(), key: c.key.trim(), guide: (c.guide || '').trim() })), unclear: S.unclear, units: S.rasterCrs ? S.rasterCrs.units : 'm', isND,
      role: S.role, points: S.P ? S.P.name : '' }),
    setClasses, reading: () => S.reading > 0,
    setGuide: (i, text) => { if (S.role === 'interp' || !S.classes[i]) return; const t = String(text || '').trim(); if (t) S.classes[i].guide = t; else delete S.classes[i].guide; },
    files: (ctx) => withSession(ctx, () => ({ base: (S.P ? S.P.name.replace(/\.[^.]+$/, '') : 'points') + '_' + ctx.interp, csv: labelsCsv(), record: JSON.parse(recordJson()) })),
    /* for the assistant (js/assist.js): the lines of the checks, the steps and their guidance; and the files of the person labelling now */
    checks, steps: STEPS, specs: () => guideSpecs(),
    humanFiles: () => (S.storeKey && S.R && S.P && S.order.length ? { base: baseName(), csv: labelsCsv(), record: recordJson() } : null)
  };
  PV._test = { S, spareIds, spareMode, canReplace, activeRepl, unclearWithoutSpare, showPoint, labelSet, openRaster, openPoints, applyProject, runCheck, computeStretch, parseClasses, labelsCsv, recordJson, projectObject,
    sortClasses, savedProjects, readIndex, resumeProject, importLabels, zoomBy, storeKeyOf, renderStart, leaveWhy, saveSetup, setupResume, projectSaved, exportSaved, SETUP };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
