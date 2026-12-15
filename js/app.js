/* Point Verification: application state, setup steps, checks, labelling and export. AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = window.PV, $ = PV.$, esc = PV.esc;

  const S = {
    role: 'coord', step: 0, visited: new Set([0]),
    R: null, rasterCrs: null, rasterErr: '', samples: null, sampleHow: '', thumb: null,
    roles: [],
    P: null, built: null, pointsCrs: null, crsConfirmed: false, swap: false, pointsErr: '', spares: null,
    check: { state: 'idle' },
    classes: [], unclear: true, note: true,
    views: [], viewsTouched: false, mags: [4, 1, 0.25], chipPx: 160, lo: 2, hi: 98,
    stretch: null, stretchKey: '', stretchState: 'idle', stretchMsg: '',
    seed: PV.newSeed(), interp: '',
    project: null, projectErr: '',
    order: [], labels: {}, I: 0, storeKey: '', pend: null,
    mainIds: [], mainSet: new Set(), pools: new Map(), repl: { log: [] }
  };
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
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('on', s.id === 's-' + name));
    if (name === 'setup') renderStep();
    if (name === 'label') startLabelling();
    if (name === 'done') renderDone();
    if (name === 'start') renderStart();
    window.scrollTo(0, 0);
  }
  PV.go = go;

  /* ---------------- checks ledger ---------------- */
  function checks() {
    const C = [], add = (g, st, t, d) => C.push({ g, st, t, d: d || '' });
    const R = S.R;
    if (S.role === 'interp') {
      if (!S.project) add('Project', 'pend', 'Open the project file', '');
      else add('Project', 'pass', 'Project file read', S.project.points.name + ' with ' + S.project.raster.name);
    }
    if (!R) add('Raster', S.rasterErr ? 'fail' : 'pend', S.rasterErr ? 'Raster not readable' : 'Open a raster', S.rasterErr);
    else {
      add('Raster', 'pass', 'GeoTIFF readable', R.W + ' × ' + R.H + ' px, ' + R.nb + ' bands, ' + R.dtype + (R.size ? ', ' + (R.size / 1e9).toFixed(2) + ' GB' : ''));
      add('Raster', R.tiled ? 'pass' : (R.size > 3e8 ? 'warn' : 'pass'), R.tiled ? 'Tiled ' + R.tileW + ' × ' + R.tileH : 'Stripped (not tiled)', R.tiled ? 'Only the windows around each point are read.' : 'Works, but large stripped files are slow. Tiled or COG is better.');
      if (R.rotated) add('Raster', 'fail', 'Rotated grid', 'Rotated or sheared rasters are not supported. Warp it to a north-up grid first.');
      if (!S.rasterCrs) add('Raster', 'fail', 'No coordinate system', 'Set it in step 1 (EPSG code, WKT or PROJ).');
      else if (S.rasterCrs.missingDef) add('Raster', 'fail', 'EPSG:' + S.rasterCrs.code + ' not built in', 'Paste its WKT or PROJ text in step 1.');
      else add('Raster', S.rasterCrs.units === 'degree' ? 'warn' : 'pass', PV.crs.label(S.rasterCrs) + ' ' + S.rasterCrs.name, S.rasterCrs.source + (S.rasterCrs.units === 'degree' ? '. Geographic: sizes in metres are approximate.' : ''));
      add('Raster', 'pass', 'Pixel size ' + PV.fmt(R.px) + (S.rasterCrs && S.rasterCrs.units === 'degree' ? '°' : ' m'), 'Zoom levels follow it.');
      add('Raster', R.nodata != null ? 'pass' : 'warn', R.nodata != null ? 'NoData ' + R.nodata : 'No NoData value declared', R.nodata != null ? '' : (R.isFloat ? 'Only NaN counts as NoData.' : 'Every value counts as data, also 0.'));
      add('Raster', R.ovr.length ? 'pass' : 'warn', R.ovr.length ? R.ovr.length + ' overview level' + (R.ovr.length > 1 ? 's' : '') : 'No overviews', R.ovr.length ? '' : 'The stretch comes from a fixed sample of tiles; the context view reads more data.');
      if (S.project && R.fingerprint !== S.project.raster.fingerprint) add('Raster', 'fail', 'Not the project raster', 'Size, bands or position differ from the raster in the project file.');
    }
    if (R) {
      const roles = S.roles.filter((r) => r !== 'Other' && r !== 'Ignore');
      const dup = roles.find((r, i) => roles.indexOf(r) !== i);
      add('Bands', dup ? 'fail' : 'pass', dup ? 'Role ' + dup + ' used twice' : 'Band roles unique', '');
      const av = PV.views.available(S.roles).length;
      add('Bands', av ? 'pass' : 'fail', av ? av + ' views possible with these bands' : 'No view possible', av ? '' : 'Give at least Red, Green and Blue, or one Thermal, nDSM or DEM band.');
    }
    if (!S.P) add('Points', S.pointsErr ? 'fail' : 'pend', S.pointsErr ? 'Points not readable' : 'Open a points file', S.pointsErr);
    else {
      const B = S.built;
      add('Points', B.pts.length ? 'pass' : 'fail', B.pts.length + ' points read', S.P.name + (S.P.skipped ? ', ' + S.P.skipped + ' non-point features ignored' : ''));
      if (B.bad.length) add('Points', 'warn', B.bad.length + ' rows without coordinates', B.bad.slice(0, 8).join(', ') + (B.bad.length > 8 ? '…' : ''));
      if (B.dupIds.length) add('Points', 'fail', 'Point ids not unique', B.dupIds.slice(0, 6).join(', ') + '. Choose another id field in step 3.');
      if (B.dupXY.length) add('Points', 'warn', B.dupXY.length + ' points share coordinates', B.dupXY.slice(0, 6).join(', '));
      if (S.project && S.P.sha256 !== S.project.points.sha256) add('Points', 'fail', 'Not the project points file', 'The file differs from the one in the project file.');
      if (!S.pointsCrs && S.role !== 'coord') add('Points', 'fail', 'The project file does not say which coordinate system the points use', 'Ask the coordinator for a project file saved after the system was chosen in step 3.');
      else if (!S.pointsCrs) add('Points', 'fail', 'Choose the points coordinate system', crsWhy() + ' Choose it in step 3. Nothing is labelled until then.');
      else if (S.pointsCrs.missingDef) add('Points', 'fail', 'EPSG:' + S.pointsCrs.code + ' not built in', 'Paste its WKT or PROJ text in step 3.');
      else if (!S.crsConfirmed) add('Points', 'fail', 'Choose the points coordinate system', crsWhy() + ' In step 3, confirm the suggested system, take the system of an open raster, or type one. Nothing is labelled until then.');
      else if (S.rasterCrs && !PV.crs.same(S.pointsCrs, S.rasterCrs)) add('Points', 'warn', PV.crs.label(S.pointsCrs) + ' → ' + PV.crs.label(S.rasterCrs), 'Points will be reprojected to the raster system.');
      else add('Points', 'pass', 'Same system as the raster', PV.crs.label(S.pointsCrs));
      const K = S.check;
      if (K.state === 'running') add('Points', 'pend', 'Checking points on the raster', K.msg || '');
      else if (K.state === 'done') {
        const lost = K.out.length + K.nodata.length;
        add('Points', K.inside.length === 0 ? 'fail' : lost ? 'warn' : 'pass',
          K.inside.length === 0 ? 'No point falls on valid pixels' : K.inside.length + ' of ' + B.pts.length + ' points on valid pixels',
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
    const names = S.classes.map((c) => c.name.trim()), keys = S.classes.map((c) => c.key.trim().toLowerCase());
    if (S.classes.length < 2) add('Classes', S.visited.has(4) ? 'fail' : 'pend', 'Add at least two classes', '');
    else {
      const dn = names.find((n, i) => !n || names.indexOf(n) !== i), dk = keys.find((k, i) => !k || keys.indexOf(k) !== i || RESERVED.includes(k) || (S.unclear && k === unclearKey()));
      add('Classes', dn !== undefined || dk !== undefined ? 'fail' : 'pass',
        dn !== undefined ? 'Class names must be unique and not empty' : dk !== undefined ? 'Each class needs its own key (not L, M, H or Z)' : S.classes.length + (S.unclear ? ' classes + Unclear' : ' classes') + ', keys unique', '');
    }
    if (S.R) {
      add('Views', S.views.length >= 1 && S.views.length <= 5 ? 'pass' : 'fail', S.views.length + ' of at most 5 views', '');
      if (S.stretchState === 'running') add('Views', 'pend', 'Computing the stretch', S.stretchMsg);
      else if (S.stretch && S.stretchKey === stretchKey()) add('Views', 'pass', 'Stretch ' + S.lo + ' to ' + S.hi + ' % for the whole image', S.stretch.how);
      else if (S.stretchState === 'error') add('Views', 'fail', 'Stretch failed', S.stretchMsg);
      else add('Views', 'pend', 'Stretch not computed yet', 'Computed once, in step 6.');
    }
    const id = S.interp.trim();
    if (!id) add('Session', S.visited.has(5) ? 'fail' : 'pend', 'Interpreter id missing', 'A pseudonym such as interp-01, not a name.');
    else add('Session', /@|\s/.test(id) ? 'warn' : 'pass', 'Interpreter id "' + id + '"', /@|\s/.test(id) ? 'Looks like a name or e-mail. A pseudonym keeps the export anonymous.' : '');
    add('Session', 'pass', 'Seed ' + S.seed, 'The same seed gives the same order.');
    PV.guide.ledger(GPAGE).forEach((c) => add(c.g, c.st, c.t, c.d));
    return C;
  }
  const blocking = () => checks().some((c) => c.st === 'fail' || c.st === 'pend');
  function renderChecks() {
    let g = '';
    $('checkList').innerHTML = checks().map((c) => {
      const head = c.g !== g ? '<div class="ckgroup">' + c.g + '</div>' : ''; g = c.g;
      const ic = { pass: '✓', warn: '!', fail: '✕', pend: '·' }[c.st];
      return head + '<div class="ck ' + c.st + '"><span class="ic" aria-label="' + c.st + '">' + ic + '</span><div class="t"><b>' + esc(c.t) + '</b>' + (c.d ? '<div class="d">' + esc(c.d) + '</div>' : '') + '</div></div>';
    }).join('');
    const sb = $('startBtn'); if (sb) sb.disabled = blocking();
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
    $('stepBody').innerHTML = BODY[S.step]() + '<div class="foot">' + (S.step > 0 ? '<button class="btn" id="bk">Back</button>' : '') +
      (S.step < 5 ? '<button class="btn pri" id="fw">Continue</button>' : '<button class="btn pri" id="startBtn">Start labelling</button>') + '</div>';
    if ($('bk')) $('bk').onclick = () => { S.step--; renderStep(); };
    if ($('fw')) $('fw').onclick = () => { S.step++; renderStep(); };
    if ($('startBtn')) $('startBtn').onclick = () => { if (!blocking()) go('label'); };
    /* the "What goes here" box opens the step, under its heading and introduction */
    const lead = $('stepBody').querySelector('h2 + p.sub') || $('stepBody').querySelector('h2');
    if (lead) lead.insertAdjacentHTML('afterend', PV.guide.box(Object.assign({ page: GPAGE, step: S.step, name: STEPS[S.step] }, G[S.step])));
    (WIRE[S.step] || (() => {}))();
    if (locked(S.step)) $('stepBody').querySelectorAll('input:not(.free),select:not(.free),textarea,button.lockable').forEach((x) => (x.disabled = true));
    renderChecks();
  }
  const rerender = () => renderStep();

  /* ---------------- step guidance (js/guide.js) ----------------
     Required: Start stays locked without it. Check: filled in by the app (or by the project file); review it.
     No step of this page is optional: labelling needs every one of them. */
  const GPAGE = 'label';
  function guideSpecs() {
    const interp = S.role === 'interp';
    return [
      { status: 'required',
        purpose: interp ? 'The image you label on. It must be the same raster the project was set up with.' : 'The image the interpreters look at. Every view and zoom level is cut from it.',
        accepts: ['GeoTIFF (.tif, .tiff) from your computer, any size', 'or the URL of a Cloud-Optimised GeoTIFF'],
        needs: ['georeferencing on a north-up grid (rotated or sheared grids are not supported)', 'a coordinate system; if the file has none you can set it here (EPSG code, WKT or PROJ text)', 'bands the app can show: red, green and blue, or one thermal, nDSM or DEM band'],
        tryWith: [{ file: 'sentinel2_l2a_lesvos_demo.tif', note: '7 bands, 10 m' }, { file: 'landsat9_c2l2_lesvos_demo.tif', note: '7 bands, 30 m' }],
        limits: ['Large files should be tiled inside (a Cloud-Optimised GeoTIFF is). Stripped files work but get slow above about 300 MB.', 'The preview on the map of step 4 needs overviews in the file, unless the image is small (about 2 million pixels). Add them with gdaladdo.', 'A URL works only if the server allows range requests and CORS.', 'Band names in the file let the app suggest the band roles in step 2.'] },
      { status: 'check',
        purpose: interp ? 'What each band is. This comes from the project file and is locked.' : 'What each band is, so the app can offer the right views.',
        todo: interp ? 'Nothing to change. Look at it if you want to know which band feeds which view.' : ['The roles are suggested from the band names in the file. Correct any that is wrong.', 'Each role can be used once. Give "Other" to bands you only want as values, "Ignore" to bands you do not want at all.'],
        limits: interp ? '' : 'A file without band names gets "Other" for every band: set the roles by hand, or no view is possible.' },
      { status: 'required',
        purpose: interp ? 'The sample points. It must be the same file the project was set up with.' : 'The sample points to label, one row or feature per point.',
        accepts: ['CSV (.csv, .txt, .tsv)', 'GeoJSON (.geojson, .json)', 'Shapefile zipped into one file (.zip)', 'GeoPackage (.gpkg)'],
        needs: ['CSV: a header row and two coordinate columns (x, y or lon, lat)', 'other formats: point features (lines and polygons are ignored)', 'a column with point ids is best; without one the rows are numbered P0001, P0002 and so on', 'unique point ids'],
        tryWith: [{ file: 'points_demo_utm.csv', note: 'x, y in UTM' }, { file: 'points_demo_latlon.csv', note: 'lat, lon' }, 'points_demo_wgs84.geojson', 'points_demo_utm_shp.zip', 'points_demo_utm.gpkg'],
        limits: ['CSV coordinate columns are found by name (x, y, easting, northing, lon, lat, longitude, latitude); choose them yourself if they are named differently.', 'A CSV with x and y uses the coordinate system written in its crs column (for example EPSG:32635) when it has one. Without that column, or when it says "custom" (a map without an EPSG code), the app asks which system the points use: confirm the system of the raster, take the system of an open raster, or type an EPSG code, WKT or PROJ text.', 'A zipped Shapefile should hold the .shp, .dbf and .prj. Without the .prj the file does not say its coordinate system: set it here.', 'GeoJSON counts as longitude and latitude (WGS 84) unless the file names another system.', 'The points files made by "Design a sample" open as they are: the CSV files state their coordinate system in the crs column, the GeoJSON is in longitude and latitude. Give interpreters the file *_sample_interpreters.csv, which does not name the map class of the points.', 'Spare points of a sample (field backup = 1) replace points that the interpreter labels Unclear, by default. You can also label them like the other points, or leave them out. Replacing needs the group column of the points files of "Design a sample".'] },
      { status: 'check',
        purpose: interp ? 'Where the points land on the raster. The systems come from the project file.' : 'Where the points land on the raster, so a wrong coordinate system shows before anyone labels.',
        todo: ['Open this step once: the app places every point on the raster and reads the pixel under it.', interp ? 'Check that the points land on the image.' : 'If points land outside, change the coordinate system of the points or swap the two coordinates.'],
        limits: ['Points outside the raster or on NoData are left out and listed in the project record.', 'The background map is only there to help you see the place. Its tiles come from Esri or OpenStreetMap; choose None to ask for no tiles.'] },
      { status: interp ? 'check' : 'required',
        purpose: interp ? 'The classes and views of the project. They are locked, so every interpreter sees the same.' : 'The classes interpreters choose from, and the views, zoom levels and stretch they look at.',
        accepts: interp ? '' : ['Class list, if you do not want to type it: JSON (.json) or CSV (.csv, .txt)'],
        needs: interp ? '' : ['JSON: {"classes": [{"name": "Tree", "key": "1"}]} or a plain list of names', 'CSV: one class per line, the key in a second column if you want', 'at least two classes'],
        todo: interp ? 'Nothing to change.' : ['Type at least two classes or load a list. Each class gets a one-character key.', 'The views, zoom levels and stretch are filled in from the band roles and the pixel size. Change them if you need to.'],
        tryWith: interp ? '' : ['classes_demo.json'],
        limits: interp ? '' : ['Keys L, M, H and Z are taken; 9 (or 0) is taken by "Unclear" while it is offered.', 'At most five views at once.'] },
      { status: 'required',
        purpose: interp ? 'Your interpreter id. Then you can start.' : 'Who is labelling, the random order of the points, and the project file for other interpreters.',
        todo: interp ? 'Type your interpreter id: a pseudonym such as interp-02, never a name.' : ['Type an interpreter id: a pseudonym such as interp-01, never a name.', 'If others will label the same points, save the project file and give it to them with the same raster and points files.'],
        gives: interp ? 'After labelling: *_labels.csv and *_record.json.' : ['*_project.json, if you save it: bands, views, classes, stretch and seed for every interpreter', 'after labelling: *_labels.csv and *_record.json'],
        limits: ['Start stays locked while a check on the right is marked ✕ or ·.', 'Labels are kept in this browser until you export them.'] }
    ];
  }
  PV.guide.onSkip((page) => { if (page === GPAGE && $('s-setup').classList.contains('on')) renderStep(); });
  const lockNote = () => (S.role === 'interp' ? '<div class="note">These settings come from the project file and are locked, so every interpreter sees the same views.</div>' : '');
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
  function dropZone(zoneId, inputId, onFile) {
    const z = $(zoneId), inp = $(inputId);
    if (!z || !inp) return;
    inp.onchange = () => inp.files[0] && onFile(inp.files[0]);
    z.ondragover = (e) => { e.preventDefault(); z.classList.add('over'); };
    z.ondragleave = () => z.classList.remove('over');
    z.ondrop = (e) => { e.preventDefault(); z.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) onFile(f); };
  }

  const BODY = [
    /* 1 raster */
    () => {
      const R = S.R;
      let h = '<h2>Raster</h2><p class="sub muted">A GeoTIFF on your computer, or a Cloud-Optimised GeoTIFF on the web. Only small windows around the points are read; nothing is uploaded.</p>';
      h += '<div class="drop" id="rdrop"><svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="#3A4F66" stroke-width="1.6" d="M4 5h16v14H4zM4 15l5-5 4 4 3-3 4 4"/></svg>' +
        '<div>' + (R ? '<div class="fn">' + esc(R.name) + '</div><div class="muted">' + (R.isFile ? (R.size / 1e6).toFixed(1) + ' MB, read from disk, not uploaded' : 'read from the web with range requests') + '</div>' : '<div class="fn">Drop a GeoTIFF here</div><div class="muted">.tif or .tiff, any size</div>') + '</div>' +
        '<label class="btn" style="margin-left:auto">Choose file<input type="file" id="rfile" accept=".tif,.tiff,image/tiff" hidden></label></div>' +
        '<div class="or"><span class="muted">or URL</span><input class="inp" style="flex:1" id="rurl" placeholder="https://…/image.tif (server must allow range requests and CORS)"><button class="btn sm" id="rurlgo">Open</button></div>' +
        '<div id="rstat" class="muted" style="margin-top:6px"></div>' + (S.rasterErr ? '<div class="note fail">' + esc(S.rasterErr) + '</div>' : '');
      if (R) {
        h += '<table class="kv num"><tr><td class="k">Size</td><td>' + R.W + ' × ' + R.H + ' pixels, ' + R.nb + ' bands, ' + R.dtype + '</td></tr>' +
          '<tr><td class="k">Layout</td><td>' + (R.tiled ? 'Tiled ' + R.tileW + ' × ' + R.tileH : 'Stripped') + ', ' + R.compression + ', ' + (R.ovr.length ? R.ovr.length + ' overviews (' + R.ovr.map((o) => '1/' + Math.round(o.factor)).join(', ') + ')' : 'no overviews') + '</td></tr>' +
          '<tr><td class="k">Pixel size</td><td>' + PV.fmt(R.px) + ' × ' + PV.fmt(R.py) + '</td></tr>' +
          '<tr><td class="k">NoData</td><td>' + (R.nodata != null ? R.nodata : 'not declared') + '</td></tr>' +
          '<tr><td class="k">Coordinate system</td><td>' + crsRow(S.rasterCrs, 'r', S.role === 'coord') + '</td></tr></table>';
      }
      return h;
    },
    /* 2 bands */
    () => {
      if (!S.R) return '<h2>Band roles</h2><div class="note">Open a raster first.</div>';
      return '<h2>Band roles</h2><p class="sub muted">Tell the app what each band is, so it can offer the right views. Suggested from the band names in the file.</p>' + lockNote() +
        '<table class="kv"><tr><th>Band</th><th>Name in file</th><th>Role</th></tr>' + S.R.names.map((n, i) => '<tr><td class="num">' + (i + 1) + '</td><td>' + esc(n || '(no name)') + '</td><td><select class="inp role" data-i="' + i + '">' +
        PV.views.ROLES.map((r) => '<option' + (r === S.roles[i] ? ' selected' : '') + '>' + r + '</option>').join('') + '</select></td></tr>').join('') + '</table>';
    },
    /* 3 points */
    () => {
      const P = S.P;
      let h = '<h2>Points</h2><p class="sub muted">CSV, GeoJSON, a zipped Shapefile or a GeoPackage. The format is found from the file name.</p>' +
        '<div class="drop" id="pdrop"><svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><circle cx="7" cy="8" r="2" fill="#3A4F66"/><circle cx="16" cy="6" r="2" fill="#3A4F66"/><circle cx="12" cy="15" r="2" fill="#3A4F66"/><circle cx="18" cy="17" r="2" fill="#3A4F66"/></svg>' +
        '<div>' + (P ? '<div class="fn">' + esc(P.name) + '</div><div class="muted">' + P.format + ', ' + P.rows.length + ' rows</div>' : '<div class="fn">Drop a points file here</div><div class="muted">.csv, .geojson, .zip (Shapefile), .gpkg</div>') + '</div>' +
        '<label class="btn" style="margin-left:auto">Choose file<input type="file" id="pfile" accept=".csv,.txt,.tsv,.geojson,.json,.zip,.gpkg" hidden></label></div>' +
        (S.pointsErr ? '<div class="note fail">' + esc(S.pointsErr) + '</div>' : '');
      if (!P) return h;
      const opt = (list, v, extra) => (extra || '') + list.map((f) => '<option' + (f === v ? ' selected' : '') + '>' + esc(f) + '</option>').join('');
      h += '<table class="kv">';
      if (P.layers && P.layers.length > 1) h += '<tr><td class="k">Layer</td><td><select class="inp" id="player">' + P.layerNames.map((l, i) => '<option value="' + esc(l) + '"' + (l === P.layer ? ' selected' : '') + '>' + esc(P.layers[i]) + '</option>').join('') + '</select></td></tr>';
      if (P.format === 'CSV') {
        h += '<tr><td class="k">Coordinates</td><td><div class="row"><select class="inp" id="pmode"><option value="xy"' + (P.csv.mode === 'xy' ? ' selected' : '') + '>x and y (projected)</option><option value="lonlat"' + (P.csv.mode === 'lonlat' ? ' selected' : '') + '>longitude and latitude</option></select>' +
          '<select class="inp" id="pxf">' + opt(P.fields, P.csv.xField, '<option value="">(x / lon column)</option>') + '</select><select class="inp" id="pyf">' + opt(P.fields, P.csv.yField, '<option value="">(y / lat column)</option>') + '</select></div></td></tr>';
      }
      h += '<tr><td class="k">Point id</td><td><select class="inp" id="pid"><option value="">(row number: P0001, P0002…)</option>' + opt(P.fields, P.idField) + '</select></td></tr>' +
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
      h += '<div class="mapwrap"><div class="map" id="map">' + (useLeaflet() ? '' : mapSvg()) + '<div class="legend"><span><i style="background:#2872fa"></i>on valid pixels</span><span><i style="background:#b3261e"></i>left out</span>' + (useLeaflet() ? '<span><i class="outl"></i>raster extent</span>' : '<span><i style="background:#e1e8ed;border-radius:2px"></i>raster extent</span>') + '</div></div><div class="counts">';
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
        '<div class="muted">Confidence is always asked: low, medium, high.</div></div><div>';
      if (!S.R) h += '<div class="note">Open a raster to choose views.</div>';
      else {
        const av = PV.views.available(S.roles).map((v) => v.k);
        h += '<h3 style="margin-bottom:8px">Views <span class="muted" style="font-weight:400">(up to 5)</span></h3>' + PV.views.VIEWS.map((V) => {
          const ok = av.includes(V.k), on = S.views.includes(V.k);
          const sw = V.ramp ? PV.rampCss(V.ramp) : V.k === 'rgb' ? 'linear-gradient(90deg,#6b8f4e,#b8a98a,#8a8f95)' : V.k === 'cir' ? 'linear-gradient(90deg,#c8323c,#e7a0a0,#6f7f9a)' : 'linear-gradient(90deg,#3f7f3f,#c8b46e,#7d6bb0)';
          return '<label class="vw' + (ok ? '' : ' off') + '"><input type="checkbox" data-v="' + V.k + '"' + (on ? ' checked' : '') + (ok ? '' : ' disabled') + '><span class="sw" style="background:' + sw + '"></span>' + V.name +
            '<span class="req">' + (ok ? V.req.join(', ') : 'needs ' + V.req.filter((r) => !S.roles.includes(r)).join(', ')) + '</span></label>';
        }).join('');
        const units = S.rasterCrs ? S.rasterCrs.units : 'm';
        h += '<h3 style="margin:16px 0 6px">Zoom levels</h3><div class="muted" style="margin-bottom:6px">From the pixel size (' + PV.fmt(S.R.px) + (units === 'degree' ? '°' : ' m') + '). ×4 shows each pixel as 4 × 4 screen pixels; ×1/4 puts 4 × 4 pixels in one screen pixel.</div><div class="row">' +
          S.mags.map((m, i) => '<select class="inp num" data-m="' + i + '">' + [8, 4, 2, 1, 0.5, 0.25, 0.125].map((o) => '<option value="' + o + '"' + (o === m ? ' selected' : '') + '>' + PV.magLabel(o) + '</option>').join('') + '</select>').join('') + '</div>' +
          '<div class="muted num" style="margin-top:6px">' + S.mags.map((m) => PV.magLabel(m) + ': ' + PV.fmtLen((S.chipPx / m) * S.R.px, units) + ' across').join(', ') + '</div>' +
          '<h3 style="margin:16px 0 6px">Stretch</h3><div class="row"><input class="inp num n" type="number" id="slo" min="0" max="20" step="0.5" value="' + S.lo + '"> to <input class="inp num n" type="number" id="shi" min="80" max="100" step="0.5" value="' + S.hi + '"> % <span class="muted">for the whole image, not per chip</span></div>';
      }
      return h + '</div></div>';
    },
    /* 6 session */
    () => {
      const K = S.check;
      let h = '<h2>Session</h2><p class="sub muted">Who is labelling, and the random order of the points.</p>' +
        '<table class="kv"><tr><td class="k">Interpreter id</td><td><input class="inp" id="iid" value="' + esc(S.interp) + '" placeholder="interp-01" autocomplete="off"> <span class="muted">a pseudonym, not a name</span></td></tr>' +
        '<tr><td class="k">Random order seed</td><td><span class="num"><b>' + S.seed + '</b></span> ' + (S.role === 'coord' ? '<button class="btn sm" id="reseed">New seed</button> <span class="muted">saved in the project file</span>' : '<span class="muted">from the project file</span>') + '</td></tr>' +
        '<tr><td class="k">Points to label</td><td class="num">' + (K.state === 'done' ? labelSet().length + (labelSet().length < K.inside.length ? ' <span class="muted">(' + (K.inside.length - labelSet().length) + (spareMode() === 'replace' ? ' spare points kept to replace unclear points)' : ' spare points left out)') + '</span>' : '') : 'checked in step 4') + '</td></tr>' +
        '<tr><td class="k">Stretch</td><td>' + (S.stretchState === 'running' ? '<span class="muted">' + esc(S.stretchMsg) + '</span><div class="prog"><i id="sprog" style="width:0"></i></div>' : S.stretch && S.stretchKey === stretchKey() ? esc(S.stretch.how) : S.role === 'interp' && S.stretch ? 'from the project file' : '<button class="btn sm" id="sgo">Compute now</button>') + '</td></tr>' +
        '<tr><td class="k">Hidden while labelling</td><td>Coordinates, point ids, all other fields, model predictions, other interpreters’ labels</td></tr></table>';
      if (S.role === 'coord') h += '<div class="foot"><button class="btn" id="psave">Save project file</button><span class="muted">Give it to the interpreters, with the same raster and points files.</span></div>';
      if (blocking()) h += '<p class="muted" style="margin-top:14px;color:var(--fail)">Start stays locked until the checks on the right marked ✕ or · are resolved.</p>';
      return h;
    }
  ];

  const WIRE = [
    () => {
      dropZone('rdrop', 'rfile', (f) => openRaster(f));
      $('rurlgo').onclick = () => { const u = $('rurl').value.trim(); if (u) openRaster(u); };
      wireCrs('r', (c) => { S.rasterCrs = c; });
    },
    () => {
      document.querySelectorAll('.role').forEach((s) => (s.onchange = () => {
        S.roles[+s.dataset.i] = s.value;
        if (!S.viewsTouched) S.views = PV.views.defaults(S.roles);
        S.views = S.views.filter((k) => PV.views.available(S.roles).some((v) => v.k === k));
        renderChecks();
      }));
    },
    () => {
      dropZone('pdrop', 'pfile', (f) => openPoints(f));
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
      document.querySelectorAll('[data-ck]').forEach((k) => (k.oninput = () => { S.classes[+k.dataset.ck].key = k.value; cl(); }));
      document.querySelectorAll('[data-cn]').forEach((k) => (k.oninput = () => { S.classes[+k.dataset.cn].name = k.value; cl(); }));
      document.querySelectorAll('[data-cx]').forEach((k) => (k.onclick = () => { S.classes.splice(+k.dataset.cx, 1); rerender(); }));
      $('cadd').onclick = () => { S.classes.push({ name: '', key: nextKey() }); rerender(); const last = document.querySelector('[data-cn="' + (S.classes.length - 1) + '"]'); if (last) last.focus(); };
      $('cunc').onchange = (e) => { S.unclear = e.target.checked; rerender(); };
      $('cnote').onchange = (e) => { S.note = e.target.checked; };
      $('cfile').onchange = async (e) => {
        const f = e.target.files[0]; if (!f) return;
        try { S.classes = parseClasses(await f.text(), f.name); rerender(); } catch (err) { $('cerr').textContent = err.message; }
      };
      document.querySelectorAll('[data-v]').forEach((c) => (c.onchange = () => {
        S.viewsTouched = true;
        if (c.checked) { if (S.views.length >= 5) { c.checked = false; PV.toast('At most 5 views at once.'); return; } S.views.push(c.dataset.v); }
        else S.views = S.views.filter((k) => k !== c.dataset.v);
        S.views = PV.views.VIEWS.map((v) => v.k).filter((k) => S.views.includes(k));
        renderChecks();
      }));
      document.querySelectorAll('[data-m]').forEach((s) => (s.onchange = () => { S.mags[+s.dataset.m] = +s.value; rerender(); }));
      const pc = () => { S.lo = clampNum($('slo').value, 0, 20, 2); S.hi = clampNum($('shi').value, 80, 100, 98); renderChecks(); };
      if ($('slo')) { $('slo').onchange = pc; $('shi').onchange = pc; }
    },
    () => {
      $('iid').oninput = (e) => { S.interp = e.target.value; renderChecks(); };
      if ($('reseed')) $('reseed').onclick = () => { S.seed = PV.newSeed(); rerender(); };
      if ($('sgo')) $('sgo').onclick = () => computeStretch();
      if ($('psave')) $('psave').onclick = saveProject;
      if (S.R && S.role === 'coord' && !(S.stretch && S.stretchKey === stretchKey()) && S.stretchState !== 'running') computeStretch();
    }
  ];

  const clampNum = (v, a, b, d) => { v = parseFloat(v); return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d; };
  function unclearKey() { const used = S.classes.map((c) => c.key); return used.includes('9') ? '0' : '9'; }
  const KEYS = '12345678abcdefgijknopqrstuvwxy', MAX_CLASSES = KEYS.length;
  function nextKey() { const used = new Set(S.classes.map((c) => c.key)); for (const k of KEYS) if (!used.has(k) && k !== '9') return k; return ''; }
  function parseClasses(text, name) {
    let list = [];
    if (/\.json$/i.test(name)) {
      let j = JSON.parse(text); if (j && !Array.isArray(j)) j = j.classes || [];
      list = j.map((c) => (typeof c === 'string' ? { name: c } : { name: c.name || c.label || c.class, key: c.key != null ? String(c.key) : undefined }));
    } else {
      const rows = Papa.parse(text.trim(), { skipEmptyLines: true }).data;
      const wide = rows.reduce((m, r) => Math.max(m, r.length), 0);
      if (wide > 2) throw new Error('This does not look like a class list: it has ' + wide + ' columns. Use one class per line, with its key in a second column if you want.');
      if (rows.length && /^(name|class|label)$/i.test(String(rows[0][0]).trim())) rows.shift();
      list = rows.map((r) => ({ name: String(r[0]).trim(), key: r[1] != null ? String(r[1]).trim() : undefined }));
    }
    list = list.filter((c) => c.name);
    if (list.length < 2) throw new Error('The file needs at least two classes.');
    if (list.length > MAX_CLASSES) throw new Error('This file lists ' + list.length + ' classes. A class list can hold at most ' + MAX_CLASSES + ', because every class needs its own key.');
    const out = [];
    for (const c of list) { const k = c.key && c.key.length === 1 ? c.key : ''; out.push({ name: String(c.name), key: k }); }
    out.forEach((c) => { if (!c.key) { S.classes = out; c.key = nextKey(); } });
    return out;
  }

  /* ---------------- raster ---------------- */
  async function openRaster(src) {
    S.rasterErr = ''; $('rstat') && ($('rstat').textContent = 'Opening…');
    try {
      const R = await PV.raster.open(src);
      S.R = R; S.samples = null; S.thumb = null; S.stretch = S.role === 'interp' && S.project ? S.project.stretch : null; S.stretchKey = S.role === 'interp' && S.project ? stretchKeyFor(S.project) : '';
      if (S.role === 'interp' && S.project) {
        S.rasterCrs = S.project.raster.crs;
        S.roles = S.project.roles.slice(0, R.nb);
      } else {
        S.rasterCrs = R.crs;
        S.roles = R.names.map((n) => PV.views.suggestRole(n) || 'Other');
        const used = new Set();
        S.roles = S.roles.map((r) => { if (r !== 'Other' && used.has(r)) return 'Other'; used.add(r); return r; });
        if (!S.viewsTouched) S.views = PV.views.defaults(S.roles);
      }
      invalidateCheck();
    } catch (e) {
      if (!(e && e.notTiff)) console.error(e);
      S.R = null; S.rasterErr = (e && e.message) || String(e);
    }
    rerender();
  }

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
    S.pointsErr = '';
    try {
      const P = await PV.points.parse(file, opts);
      S.P = P;
      if (S.role === 'interp' && S.project) {
        const pp = S.project.points;
        if (pp.idField != null) P.idField = pp.idField;
        if (pp.csv && P.csv) P.csv = Object.assign({}, pp.csv);
        if (pp.layer && P.layer !== pp.layer && P.layerNames && P.layerNames.includes(pp.layer)) return openPoints(file, { layer: pp.layer });
        S.pointsCrs = pp.crs; S.crsConfirmed = !!pp.crs; S.swap = !!pp.swap;
      } else if (P.crs) { S.pointsCrs = P.crs; S.crsConfirmed = !P.crs.missingDef; }
      else if (P.format === 'CSV') { S.pointsCrs = null; csvCrs(); }
      else { S.pointsCrs = S.rasterCrs ? Object.assign({}, S.rasterCrs, { source: CRS_SUGGESTED }) : null; S.crsConfirmed = false; }
      S.built = PV.points.build(P);
      invalidateCheck();
    } catch (e) {
      console.error(e);
      S.P = null; S.built = null; S.pointsErr = (e && e.message) || String(e);
    }
    rerender();
  }

  /* ---------------- points on the raster ---------------- */
  let checkToken = 0;
  function invalidateCheck() { checkToken++; S.check = { state: 'idle' }; }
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
    if (token === checkToken) { if (S.step === 3) rerender(); else renderChecks(); }
  }
  function updateCheckProgress() {
    const bar = document.querySelector('.counts .prog i'), m = document.querySelector('.counts .count .muted');
    if (bar) bar.style.width = Math.round(100 * (S.check.p || 0)) + '%';
    if (m) m.textContent = S.check.msg;
  }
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
      S.map.setRaster(S.R, S.rasterCrs, { roles: S.roles, stretch: S.stretch && S.stretchKey === stretchKey() ? S.stretch : null });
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
    if (!S.thumb && R.ovr.length) makeThumb();
    return '<svg viewBox="-12 -12 ' + (W + 24) + ' ' + (H + 24) + '" role="img" aria-label="Raster extent and points"><rect x="0" y="0" width="' + W + '" height="' + H + '" fill="#f2f5f7" stroke="#b9c6d2" stroke-dasharray="4 3"/>' + img + pts + '</svg>';
  }
  let thumbBusy = false;
  async function makeThumb() {
    if (thumbBusy || !S.R || !S.R.ovr.length) return; thumbBusy = true;
    try {
      const R = S.R, o = R.ovr.filter((v) => R.W / v.factor <= 1024)[0] || R.ovr[R.ovr.length - 1];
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
  const stretchKey = () => (S.R ? S.R.fingerprint : '') + '|' + S.roles.join(',') + '|' + S.lo + '|' + S.hi;
  const stretchKeyFor = (pr) => pr.raster.fingerprint + '|' + pr.roles.join(',') + '|' + pr.lo + '|' + pr.hi;
  async function computeStretch() {
    if (!S.R || S.stretchState === 'running') return;
    S.stretchState = 'running'; S.stretchMsg = 'Sampling the image…';
    if (S.step === 5) rerender(); else renderChecks();
    try {
      if (!S.samples) {
        const r = await PV.raster.sampleImage(S.R, (p, msg) => {
          S.stretchMsg = 'Sampling the image: ' + msg;
          const b = $('sprog'); if (b) b.style.width = Math.round(100 * p) + '%';
        });
        S.samples = r.samples; S.sampleHow = r.how;
      }
      const st = PV.views.stretch(S.samples, S.roles, S.lo, S.hi, isND);
      st.how = 'from ' + S.sampleHow + ', ' + S.samples[0].length.toLocaleString('en') + ' pixels';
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
    return {
      kind: 'point-verification-project', app: PV.APP, version: PV.VERSION, created: new Date().toISOString(),
      raster: { name: S.R.name, fingerprint: S.R.fingerprint, crs: S.rasterCrs, pixel: S.R.px },
      points: { name: P.name, format: P.format, sha256: P.sha256, layer: P.layer || null, idField: P.idField, csv: P.csv || null, crs: S.pointsCrs, swap: S.swap, count: S.built.pts.length, spares: spareIds().size ? SPARE_PROJECT[spareMode()] : null },
      roles: S.roles, views: S.views, mags: S.mags, chipPx: S.chipPx, lo: S.lo, hi: S.hi, stretch: S.stretch,
      classes: S.classes, unclear: S.unclear, note: S.note, seed: S.seed
    };
  }
  function saveProject() {
    if (!S.R || !S.P) { PV.toast('Open a raster and points first.'); return; }
    if (!S.stretch) { PV.toast('Compute the stretch first.'); return; }
    /* the interpreters cannot choose the points' system, so a project carries only a system the coordinator chose */
    if (!S.pointsCrs || S.pointsCrs.missingDef || !S.crsConfirmed) { PV.toast('Choose the points coordinate system in step 3 first.'); return; }
    const pr = projectObject();
    try { localStorage.setItem('pv1:lastProject', JSON.stringify(pr)); } catch (e) { /* storage full: the file is what counts */ }
    PV.download(S.P.name.replace(/\.[^.]+$/, '') + '_project.json', JSON.stringify(pr, null, 2), 'application/json');
  }
  function applyProject(pr) {
    if (!pr || pr.kind !== 'point-verification-project') throw new Error('This is not a Point Verification project file.');
    S.project = pr; S.role = 'interp';
    S.roles = pr.roles.slice(); S.views = pr.views.slice(); S.mags = pr.mags.slice(); S.chipPx = pr.chipPx || 160;
    S.lo = pr.lo; S.hi = pr.hi; S.stretch = pr.stretch; S.stretchKey = stretchKeyFor(pr); S.stretchState = 'done';
    S.classes = pr.classes.map((c) => ({ name: c.name, key: c.key })); S.unclear = pr.unclear; S.note = pr.note; S.seed = pr.seed;
    S.rasterCrs = pr.raster.crs; S.pointsCrs = pr.points.crs; S.swap = pr.points.swap; S.crsConfirmed = !!pr.points.crs;
    /* a project file of 0.1 has no such value: it labelled every point */
    S.spares = pr.points.spares === 'left out' ? 'out' : pr.points.spares === 'replace unclear' ? 'replace' : 'label';
    S.R = null; S.P = null; S.built = null; invalidateCheck();
  }

  /* ---------------- labelling ---------------- */
  const cache = new Map();
  let showToken = 0;
  async function startLabelling() {
    if (blocking()) { go('setup'); return; }
    if (!S.stretch) await computeStretch();
    const set = labelSet(), ids = set.map((q) => q.id);
    S.mainIds = PV.shuffle(ids, S.seed);
    S.mainSet = new Set(ids);
    S.byId = new Map(S.check.inside.map((q) => [q.id, q]));          // every point on valid pixels, spare points included
    S.pools = sparePools();
    const keySrc = S.R.fingerprint + '|' + S.P.sha256 + '|' + S.seed + '|' + S.classes.map((c) => c.name).join(',');
    S.storeKey = 'pv1:' + (await PV.sha256(new TextEncoder().encode(keySrc))).slice(0, 16) + ':' + S.interp.trim();
    try { S.labels = JSON.parse(localStorage.getItem(S.storeKey) || '{}'); } catch (e) { S.labels = {}; }
    S.repl = { log: [] };
    if (spareMode() === 'replace') { try { const r = JSON.parse(localStorage.getItem(S.storeKey + ':repl') || 'null'); if (r && Array.isArray(r.log)) S.repl = r; } catch (e) { /* none saved */ } }
    reconcile();
    rebuildOrder();
    const first = S.order.findIndex((id) => !S.labels[id]);
    S.I = first < 0 ? 0 : first;
    cache.clear();
    buildRail();
    showPoint();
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
  }
  /* choose rows = views (zoom levels across) or rows = zoom levels (views across), whichever gives larger chips */
  function matrixLayout(nv) {
    const m = document.querySelector('.matrix'), top = m.getBoundingClientRect().top + window.scrollY;
    const aw = m.clientWidth - 34, ah = Math.max(300, window.innerHeight - top - 70), nm = S.mags.length, gap = 6;
    const a = Math.min((aw - 124 - gap * nm) / nm, (ah - 30 - gap * nv) / nv);
    const b = Math.min((aw - 100 - gap * nv) / nv, (ah - 96 - gap * nm) / nm);
    const byView = a >= b;
    return { byView, labW: byView ? 124 : 100, cs: Math.max(96, Math.min(340, Math.floor(byView ? a : b))) };
  }
  let rsz = null;
  window.addEventListener('resize', () => { clearTimeout(rsz); rsz = setTimeout(() => { if ($('s-label').classList.contains('on') && S.order.length) showPoint(); }, 250); });
  async function loadPoint(i) {
    const id = S.order[i];                                   // by point id: the list grows when a spare point comes in
    if (cache.has(id)) return cache.get(id);
    const q = S.byId.get(id);
    const pr = Promise.all(S.mags.map((m) => PV.raster.readChip(S.R, q.col, q.row, m, S.chipPx)));
    cache.set(id, pr);
    pr.catch(() => cache.delete(id));
    if (cache.size > 6) cache.delete(cache.keys().next().value);
    return pr;
  }
  async function showPoint() {
    const tok = ++showToken, i = S.I, id = S.order[i], q = S.byId.get(id);
    const n = S.order.filter((k) => S.labels[k]).length;
    $('lpos').textContent = 'Point ' + (i + 1) + ' of ' + S.order.length;
    $('ldone').textContent = n + ' labelled';
    $('lprog').style.width = (100 * n / S.order.length) + '%';
    const d = S.labels[id];
    S.pend = d ? { l: d.label, c: d.confidence } : null;
    markSel(); closeConfirm();
    $('lnote').value = d ? d.note || '' : '';
    $('lstatus').className = 'status ' + (d ? 'done' : 'pend');
    $('lstatus').textContent = d ? 'Saved: ' + d.label + ', ' + d.confidence + ' confidence' : 'Label pending';
    const V = S.views.map(PV.views.byKey);
    const L = matrixLayout(V.length);
    const units = S.rasterCrs.units;
    const viewLab = (v) => '<div class="mlab"><b>' + esc(v.name) + '</b><span class="num" data-val="' + v.k + '"></span>' + (v.ramp ? '<div class="ramp" style="background:' + PV.rampCss(v.ramp) + '"></div><span class="muted num">' + esc(PV.views.rangeText(v, S.roles, S.stretch)) + '</span>' : '') + '</div>';
    const zoomLab = (m) => '<div class="mlab zl"><b>' + PV.magLabel(m) + '</b><span class="muted num">' + PV.fmtLen((S.chipPx / m) * S.R.px, units) + ' across</span></div>';
    const chipEl = (v, j) => '<div class="chip"><canvas data-v="' + v.k + '" data-j="' + j + '" aria-label="' + esc(v.name) + ', ' + PV.magLabel(S.mags[j]) + '"></canvas><div class="ld">Loading…</div></div>';
    let g = '';
    if (L.byView) {
      g += '<div></div>' + S.mags.map((m) => '<div class="colh">' + PV.magLabel(m) + ', ' + PV.fmtLen((S.chipPx / m) * S.R.px, units) + '</div>').join('');
      V.forEach((v) => { g += viewLab(v) + S.mags.map((m, j) => chipEl(v, j)).join(''); });
    } else {
      g += '<div></div>' + V.map(viewLab).join('');
      S.mags.forEach((m, j) => { g += zoomLab(m) + V.map((v) => chipEl(v, j)).join(''); });
    }
    const grid = $('rows');
    grid.style.setProperty('--cs', L.cs + 'px');
    grid.style.gridTemplateColumns = L.labW + 'px repeat(' + (L.byView ? S.mags.length : V.length) + ', ' + L.cs + 'px)';
    grid.innerHTML = g;
    $('vals').style.maxWidth = (L.labW + (L.byView ? S.mags.length : V.length) * (L.cs + 6)) + 'px';
    const vals = q.vals;
    const shown = S.roles.map((r, b) => [r, b]).filter(([r]) => r !== 'Ignore');
    $('vals').innerHTML = '<span class="muted">At the point</span>' + shown.map(([r, b]) => '<span>' + esc(r === 'Other' ? 'Band ' + (b + 1) : r) + ' <b>' + (isND(vals[b]) ? 'NoData' : PV.fmt(vals[b])) + '</b></span>').join('');
    V.forEach((v) => { const el = document.querySelector('[data-val="' + v.k + '"]'); if (el) el.textContent = PV.views.valueText(v, vals, S.roles, isND); });
    try {
      const chips = await loadPoint(i);
      if (tok !== showToken) return;
      document.querySelectorAll('#rows canvas').forEach((cv) => {
        const chip = chips[+cv.dataset.j], v = PV.views.byKey(cv.dataset.v);
        PV.views.render(cv, chip, v, S.roles, S.stretch, isND);
        const box = cv.parentElement; box.querySelector('.ld').remove();
        const x = (100 * chip.cx) / chip.n, y = (100 * chip.cy) / chip.n;
        box.insertAdjacentHTML('beforeend', crossSvg(x, y));
      });
    } catch (e) {
      console.error(e);
      document.querySelectorAll('#rows .ld').forEach((l) => (l.textContent = 'Read error'));
    }
    if (i + 1 < S.order.length) loadPoint(i + 1).catch(() => {});
  }
  function crossSvg(x, y) {
    const arm = (s, w) => '<path d="M' + x + ' ' + (y - 6) + 'V' + (y - 16) + 'M' + x + ' ' + (y + 6) + 'v10M' + (x - 6) + ' ' + y + 'H' + (x - 16) + 'M' + (x + 6) + ' ' + y + 'h10" stroke="' + s + '" stroke-width="' + w + '" vector-effect="non-scaling-stroke"/>';
    return '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><g fill="none">' +
      '<circle cx="' + x + '" cy="' + y + '" r="3.2" stroke="#000" stroke-width="3" vector-effect="non-scaling-stroke"/><circle cx="' + x + '" cy="' + y + '" r="3.2" stroke="#00e5ff" stroke-width="1.4" vector-effect="non-scaling-stroke"/>' +
      arm('#000', 3) + arm('#00e5ff', 1.4) + '</g></svg>';
  }
  function markSel() {
    document.querySelectorAll('#lcls .cb').forEach((b) => b.classList.toggle('sel', !!(S.pend && b.dataset.l === S.pend.l)));
    $('lconf').classList.toggle('dis', !S.pend);
    document.querySelectorAll('#lconf .cb').forEach((b) => b.classList.toggle('sel', !!(S.pend && b.dataset.c === S.pend.c)));
  }
  function pickClass(l) { S.pend = { l, c: null }; markSel(); closeConfirm(); }
  function pickConf(c) {
    if (!S.pend) return;
    S.pend.c = c; markSel();
    $('cfl').textContent = S.pend.l; $('cfc').textContent = c;
    $('lconfirm').classList.add('on'); $('cfy').focus();
  }
  function closeConfirm() { $('lconfirm').classList.remove('on'); }
  function persist() {
    try { localStorage.setItem(S.storeKey, JSON.stringify(S.labels)); return true; }
    catch (e) { PV.toast('Could not save in this browser: export your labels now.', 5000); return false; }
  }
  function saveLabel() {
    if (!S.pend || !S.pend.c) return;
    const id = S.order[S.I];
    S.labels[id] = { label: S.pend.l, confidence: S.pend.c, note: S.note ? $('lnote').value.slice(0, 500) : '', ts: new Date().toISOString(), order: S.I + 1 };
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
    showPoint();
  }
  function wireLabelling() {
    document.querySelectorAll('#lconf .cb').forEach((b) => (b.onclick = () => pickConf(b.dataset.c)));
    $('cfy').onclick = saveLabel;
    $('cfn').onclick = () => { closeConfirm(); S.pend = null; markSel(); };
    $('lprev').onclick = () => { if (S.I > 0) { S.I--; showPoint(); } };
    $('lnext').onclick = () => { if (S.I < S.order.length - 1) { S.I++; showPoint(); } };
    $('lnote').addEventListener('change', () => {
      const id = S.order[S.I]; if (S.labels[id]) { S.labels[id].note = $('lnote').value.slice(0, 500); persist(); }
    });
    document.addEventListener('keydown', (e) => {
      if (!$('s-label').classList.contains('on')) return;
      if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') { if (e.key === 'Escape') e.target.blur(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if ($('lconfirm').classList.contains('on')) {
        if (e.key === 'Enter') { e.preventDefault(); saveLabel(); }
        else if (e.key === 'Escape') { $('cfn').click(); }
        else if (k === 'l' || k === 'm' || k === 'h') pickConf({ l: 'low', m: 'medium', h: 'high' }[k]);
        return;
      }
      const c = classList().find((x) => x.key.toLowerCase() === k);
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
    const head = ['point_id', 'label', 'confidence', 'timestamp_utc', 'interpreter_id', 'order', 'note', 'x', 'y', 'crs', 'replaces', 'used'].concat(attrs.map((a) => 'attr_' + a));
    const by = new Map(Array.from(activeRepl()).map(([p, sp]) => [sp, p]));
    const row = (id, ord, used) => {
      const d = S.labels[id] || {}, q = S.byId.get(id);
      return [id, d.label || '', d.confidence || '', d.ts || '', S.interp.trim(), ord, d.note || '', q.p.x, q.p.y, PV.crs.label(S.pointsCrs), used ? by.get(id) || '' : '', used ? 1 : 0].concat(attrs.map((a) => q.p.attrs[a]));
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
    return JSON.stringify({
      kind: 'point-verification-record', app: PV.APP, version: PV.VERSION, exported: new Date().toISOString(),
      interpreter_id: S.interp.trim(), seed: S.seed, project: projectObject(),
      points: { total: S.built.pts.length, labelled_set: S.order.length, outside_raster: S.check.out, on_nodata: S.check.nodata, without_coordinates: S.built.bad,
        spare_points: sp.size, spare_mode: sp.size ? SPARE_PROJECT[mode] : null,
        spare_points_left_out: mode === 'out' || mode === 'replace' ? S.built.pts.map((p) => p.id).filter((id) => sp.has(id) && !usedSp.has(id)) : [],
        spare_points_used: mode === 'replace' ? S.order.filter((id) => usedSp.has(id)) : [] },
      labels: { done: L.length, high: L.filter((d) => d.confidence === 'high').length, medium: L.filter((d) => d.confidence === 'medium').length, low: L.filter((d) => d.confidence === 'low').length,
        not_used: Object.keys(S.labels).filter((id) => !inList.has(id) && sp.has(id) && S.repl.log.some((e) => e.replaced_by === id)).length },
      replacements: replacementList(),
      spares_exhausted: S.repl.log.filter((e) => e.event === 'no spare left').map((e) => ({ point_id: e.point_id, group: e.group, at_utc: e.at_utc })),
      unclear_without_spare: unclearWithoutSpare(),
      cite: PV.APP + ' ' + PV.VERSION + ', Remote Sensing & GIS research group, University of the Aegean. ' + PV.REPO
    }, null, 2);
  }
  function renderDone() {
    if (!S.order.length) { $('dn').textContent = '0'; return; }
    const L = S.order.map((id) => S.labels[id]).filter(Boolean);
    $('dn').textContent = L.length; $('dtot').textContent = 'of ' + S.order.length + ' points labelled';
    $('dh').textContent = L.filter((d) => d.confidence === 'high').length;
    $('dl').textContent = L.filter((d) => d.confidence === 'low').length;
    $('csvprev').textContent = labelsCsv(true).split('\r\n').slice(0, 9).join('\n');
  }
  function baseName() { return (S.P ? S.P.name.replace(/\.[^.]+$/, '') : 'points') + '_' + (S.interp.trim() || 'interp'); }

  /* ---------------- start screen ---------------- */
  function renderStart() {
    let last = null; try { last = JSON.parse(localStorage.getItem('pv1:lastProject') || 'null'); } catch (e) { last = null; }
    $('resume').innerHTML = last ? '<button class="btn" id="resumeBtn">Continue the last project</button> <span class="muted">' + esc(last.points.name) + ' on ' + esc(last.raster.name) + '. Open the same two files again; labels saved in this browser come back.</span>' : '';
    if ($('resumeBtn')) $('resumeBtn').onclick = () => { applyProject(last); S.step = 0; S.visited = new Set([0]); go('setup'); };
  }

  /* ---------------- boot ---------------- */
  function boot() {
    $('vtag').textContent = 'v' + PV.VERSION;
    $('src').href = PV.REPO;
    $('issue').href = PV.REPO + '/issues/new?template=bug_report.yml&version=' + encodeURIComponent(PV.VERSION);
    if ($('aboutSrc')) { $('aboutSrc').href = PV.REPO; $('aboutBug').href = $('issue').href; $('aboutIdea').href = PV.REPO + '/issues/new?template=feature_request.yml'; }
    $('brand').onclick = () => go('start');
    document.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go)));
    $('pathCoord').onclick = () => { S.role = 'coord'; S.project = null; S.spares = null; S.step = 0; go('setup'); };
    $('projFile').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { applyProject(JSON.parse(await f.text())); S.step = 0; S.visited = new Set([0]); go('setup'); }
      catch (err) { $('projErr').textContent = err.message; }
    };
    $('dlcsv').onclick = () => PV.download(baseName() + '_labels.csv', labelsCsv(), 'text/csv;charset=utf-8');
    $('dljson').onclick = () => PV.download(baseName() + '_record.json', recordJson(), 'application/json');
    wireLabelling();
    window.addEventListener('beforeunload', (e) => { if ($('s-label').classList.contains('on')) { e.preventDefault(); e.returnValue = ''; } });
    renderStart();
  }
  PV._test = { S, spareIds, spareMode, canReplace, activeRepl, unclearWithoutSpare, showPoint, labelSet, openRaster, openPoints, applyProject, runCheck, computeStretch, parseClasses, labelsCsv, recordJson, projectObject };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
