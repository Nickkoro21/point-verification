/* Point Verification: the controls and the data of each page that the assistant may know about. AGPL-3.0-or-later

   One table per page. An entry is one control:
     { id, step, kind, el, label, cls, see, ... }
       id      the name the assistant uses, for example design.se. A control in a row has a key at the end: class.name.3
       step    the place where the control is on screen, for example sample/4
       kind    field, press or file
       el      a selector inside <main>, or (key) => selector for a control in a row; keys() then gives the keys on screen
       label   the words on the page. A file button: what (what the file is) and fits (which file is the right one, a text or a function) for its card
       cls     who acts: now (at once), ask (after a card), person (the user alone), or a function that returns one of them
       see     which conversation may see it: project, blind or both
       info    the id of its help text in js/help.js, if it has one
       when    a control that is on screen only sometimes: when
       says    (value, key, row) => what a card says (row: the label of a control in a row): its title, and after the first ". " or as a list the line under it
       value   (element) => its value, where the element itself does not say it (a file field)
       auto    of a field that the page fills by itself until a number is typed: the button that goes back to that
       point   of a control for the user alone: shows it in another way than a ring around it
       link    () => the address the card must show in full
       reads   (file) => what a file is, and takes  (kind) => what it would replace: for a button whose files are of several kinds
       kept    of a class list that is only changed in part: what is cleared all the same
       drawn   of a control that starts a drawing on the map: what is drawn. The user is done when it is drawn, not when the control is pressed
       over    () => what would be replaced ("the map that is open"), or '': the title of the card says so
       own     (key) => the name of a control in a row, where the element has no aria-label
       full    of a button whose own words say too little ("Change"): the label names it everywhere
       hint    of a file control: what the assistant must know before it opens a file there; find_files says it in the project conversation. At most 120 characters
       first   { id, open, say }: the control that comes before this one while open() gives a text. Asked for the first time, that one is
               marked in its place, with say(); asked again for the same text, the user wants this one as it is
       already () => what to say when the thing is done already and a press would undo it, or ''
       then    () => what the assistant must know after the press
       stop    () => what the page would answer instead of doing it, when that is known before: then nothing is pressed
     The way a class was found may say why it asks (cls.why): what is cleared or replaced.
   A control that is not in a table does not exist for the assistant. NOT_FOR lists the others, with the reason.

   Blindness. While points are labelled or disagreements are resolved the assistant must not know the map class of a point,
   its stratum, its coordinates, any label, the class totals, the sampling plan or the accuracy. For those places this file
   holds lists of what may be told (BLIND, BLIND_LINES); everything else is left out (js/assist.js). */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const smp = () => PV._smp.S, lab = () => PV.state, cmp = () => PV.cmpState;

  /* ---------------- small helpers for the tables ---------------- */
  const row = (kind) => (id, step, el, label, o) => Object.assign({ id, step, kind, el, label, cls: 'now', see: 'project' }, o);
  const field = row('field'), press = row('press'), file = row('file');
  const attrs = (a) => () => Array.from(document.querySelectorAll('main .screen.on [' + a + ']')).map((e) => e.getAttribute(a));
  const by = (a) => (k) => '[' + a + '="' + CSS.escape(k) + '"]';
  const nameOf = (get) => () => { const x = get(); return x ? x.name : ''; };
  /* a change that clears something the user already made asks first */
  /* the words on the button itself: it says how many files, and whether they are drafts. files: the names of several, as far as the page has them */
  const saves = (id, t, files) => () => { const b = document.getElementById(id), s = (b && b.textContent.trim()) || t; let f = ''; try { f = files ? files() : ''; } catch (e) { /* not made yet */ } return [/^(Download|Print|Save)/.test(s) ? s : 'Save: ' + s, f]; };
  const namesIn = (F) => Object.values(F).map((f) => f.name).join(', ');
  const why = (fn, text) => Object.assign(fn, { why: text }), told = (l) => l.map((f) => f()).filter(Boolean).join(' ');
  const loses = (...l) => why(() => (told(l) ? 'ask' : 'now'), () => told(l));       // each gives a sentence, or '' when nothing is lost
  const always = (...l) => why(() => 'ask', () => told(l));
  const open = (get, t) => () => (get() ? t : '');
  const isDrawn = () => (smp().draw.state === 'done' ? 'The sample that is drawn is cleared.' : ''), isLabelled = () => (Object.keys(lab().labels || {}).length ? 'Points are labelled already.' : '');
  const takes = (get) => () => { const x = get(); return !x ? '' : x.name ? 'It takes the place of "' + x.name + '".' : 'It takes the place of the one that is open.'; };
  const drawn = loses(isDrawn), labelled = loses(isLabelled), filled = (get) => loses(takes(get));
  /* what goes with the map or the image that is replaced: only what the user made there */
  const list3 = (l) => (l.length > 1 ? l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1] : l[0]);
  const mapWork = () => {
    const S = smp(), D = S.design; if (!S.map) return '';
    const l = [S.classes.some((c) => c.nameSrc === 'user' || c.nameSrc === 'list') && 'the class names', S.classes.some((c) => !c.include && !c.auto) && 'the classes you left out', (D.nUser != null || D.mUser != null || Object.keys(D.custom || {}).length > 0) && 'the numbers typed in step 4', S.aoi && S.aoi.fromReadyMap && 'the area file that came with it'].filter(Boolean);
    return l.length ? 'Cleared with it: ' + list3(l) + '.' : '';
  };
  const imageWork = () => (lab().R ? 'The band roles, the coordinate system and the stretch are set again for the new image. Points and classes stay.' : '');
  const madeNames = () => (smp().classes.some((c) => c.nameSrc === 'user' || c.nameSrc === 'list') ? 'Names that were typed or came from a list are replaced.' : '');
  const typedNames = (codes) => () => (codes().some((c) => cmp().nameSrc[c] === 'user') ? 'Names that were typed are replaced.' : '');
  const matched = () => (Object.keys(cmp().nameSrc).length || Object.keys(cmp().mapping).length ? 'The names and the matching of the map classes start again.' : '');
  /* rows that the page sorts again or takes away: a key that stays with the row itself for as long as the page is open */
  const keyOf = new WeakMap(); let made = 0;
  const rowKey = (x) => { if (!keyOf.has(x)) keyOf.set(x, String(made++)); return keyOf.get(x); };
  const rowsOf = (get) => ({ keys: (a) => () => attrs(a)().map((i) => get()[+i]).filter(Boolean).map(rowKey), el: (a) => (k) => '[' + a + '="' + get().findIndex((x) => rowKey(x) === k) + '"]', get: (k) => get().find((x) => rowKey(x) === k) });
  const classes = rowsOf(() => lab().classes), people = rowsOf(() => cmp().labels);
  const set = (what) => (v, k, own) => 'Set ' + (own ? '"' + own + '"' : what) + ' to ' + v;
  const tick = (what) => (v) => (v === 'on' ? 'Tick ' : 'Untick ') + '"' + what + '"';

  /* ---------------- Design a sample ---------------- */
  const crs = (id, step, k, label, ...lost) => [
    press(id + '.change', step, '[data-chg="' + k + '"]', label + ': change', { when: 'the file is open' }),
    field(id, step, '#in-' + k, label, { when: 'Change was pressed', says: set('the coordinate system') }),
    press(id + '.apply', step, '#ap-' + k, label + ': apply', { when: 'Change was pressed', cls: always(...lost), says: () => 'Use this coordinate system' })];
  /* opening the panel brings polygons drawn earlier back as the area of interest */
  const drawnBefore = () => { const D = smp().drawn; return !D.open && D.polys.length > 0 && !(smp().aoi && smp().aoi.drawn); };
  /* the points that should find a place, by the estimate of step 5; the grid of a systematic sample has none */
  const fitting = (P) => (!P || P.type === 'systematic' ? Infinity : PV._smp.feasibility(P).reduce((n, f, i) => n + Math.min(P.strat ? P.nh[i] : P.n, f.typical, f.cells != null ? f.cells : Infinity), 0));
  /* the ready map: no area yet, or one that the page would refuse (the same check as its button, js/landcover.js) */
  const readyStop = () => {
    const U = PV.lcState, L = PV.landcover; if (!U || !L) return '';
    const box = U.areaMode === 'draw' ? U.box : U.areaMode === 'file' ? U.fileBox : null;
    if (U.areaMode === 'draw' || U.areaMode === 'file') { if (!box) return U.areaMode === 'draw' ? 'No area is drawn yet. The user draws it on the map (map.ready.draw), or the area is "This map view".' : 'No area file is open yet.'; }
    else return '';
    const no = L.areaProblem(L.source(U.src) || L.SOURCES[0], PV.wrapLonBox(box), U.areaMode) || '';
    return no && U.areaMode === 'draw' ? no + ' When the user should draw it again, press map.ready.draw: it marks the button, and your next turn starts when the area is drawn.' : no;
  };
  const words = (id) => () => [document.getElementById(id).textContent.trim()];
  const SAMPLE = [
    file('map.file', 'sample/1', '#mfile', 'Choose the map', { what: 'Classified map', over: open(() => smp().map, 'the map that is open'), cls: loses(takes(() => smp().map), mapWork, isDrawn), value: nameOf(() => smp().map), says: (v) => 'Open the map ' + v }),
    field('map.layer', 'sample/1', '#mlayer', 'Layer', { cls: drawn, when: 'the file has several layers', says: set('the layer') }),
    field('map.field', 'sample/1', '#mfield', 'Class field', { cls: drawn, when: 'the map is made of polygons', says: set('the class field') }),
    ...crs('map.crs', 'sample/1', 'm1', 'Coordinate system of the map', isDrawn),
    press('map.ready', 'sample/1', '#lcOpen', 'Use a ready land cover map', { when: 'no ready map is loading' }),
    field('map.ready.source', 'sample/1', '#lcSrc', 'Map', { when: 'the ready maps are open', says: set('the ready map') }),
    field('map.ready.area', 'sample/1', 'input[name="lcArea"]', 'Area of the ready map', { when: 'the ready maps are open' }),
    file('map.ready.areafile', 'sample/1', '#lcFile', 'Choose a file', { what: 'Area of the ready map', when: 'the ready maps are open and the area is a file', value: () => '' }),
    press('map.ready.draw', 'sample/1', '#lcDraw', 'Draw area', { cls: 'person', drawn: 'the area', when: 'the ready maps are open and the area is drawn' }),
    press('map.ready.get', 'sample/1', '#lcGet', 'Get the map', { cls: always(takes(() => smp().map), mapWork, isDrawn), when: 'the ready maps are open', stop: readyStop, says: () => (smp().map ? 'Download this map and replace the map that is open' : 'Download this map for your area') }),
    press('map.ready.close', 'sample/1', '#lcClose', 'Close the ready maps', { when: 'the ready maps are open' }),
    file('area.file', 'sample/2', '#afile', 'Choose the polygons', { what: 'Area of interest', over: open(() => smp().aoi, 'the area that is open'), cls: loses(takes(() => smp().aoi), isDrawn), value: nameOf(() => smp().aoi), when: 'no polygons are being drawn', says: (v) => 'Use the area of interest ' + v }),
    press('area.remove', 'sample/2', '#arem', 'Remove the area of interest', { cls: always(isDrawn), when: 'an area of interest is open', says: () => 'Remove the area of interest' }),
    ...crs('area.crs', 'sample/2', 'a1', 'Coordinate system of the area', isDrawn),
    press('area.draw', 'sample/2', '#adOpen', 'Draw them on the map', { cls: loses(() => (drawnBefore() ? told([takes(() => smp().aoi), isDrawn]) : '')), when: 'the map is open', says: () => 'Use the polygons drawn earlier as the area' }),
    press('area.draw.start', 'sample/2', '#adDraw', 'Draw a polygon', { cls: 'person', drawn: 'a polygon', when: 'the polygons are being drawn' }),
    field('area.name', 'sample/2', by('data-adname'), 'Name of a polygon', { keys: attrs('data-adname'), when: 'a polygon is drawn', says: set('the name of the polygon') }),
    field('area.note', 'sample/2', by('data-adnote'), 'Note of a polygon', { keys: attrs('data-adnote'), when: 'a polygon is drawn', says: set('the note of the polygon') }),
    press('area.save', 'sample/2', '#adSave', 'Save the polygons', { cls: 'ask', when: 'a polygon is drawn', says: () => 'Save the polygons as a file' }),
    field('class.include', 'sample/3', by('data-inc'), 'Class in the sample', { keys: attrs('data-inc'), cls: drawn, when: 'the class areas are measured', says: (v, k, own) => { const c = own.replace(/^Include /, '') || 'the class'; return [v === 'on' ? 'Take "' + c + '" into the sample' : 'Leave "' + c + '" out of the sample']; } }),
    field('class.name', 'sample/3', by('data-name'), 'Class name', { keys: attrs('data-name'), cls: drawn, when: 'the class areas are measured', says: set('the class name') }),
    field('class.colour', 'sample/3', by('data-col'), 'Class colour', { keys: attrs('data-col'), when: 'the class areas are measured', says: set('the colour') }),
    press('class.preset', 'sample/3', '#preset', 'Use the ESA WorldCover names', { cls: loses(isDrawn, madeNames), when: 'the class areas are measured', says: () => 'Use the class names of ESA WorldCover' }),
    file('class.file', 'sample/3', '#clfile', 'Load names from a class list', { what: 'Class list', kept: isDrawn, cls: loses(isDrawn, madeNames), when: 'the class areas are measured', value: () => (smp().classList ? smp().classList.file : ''), says: (v) => 'Take the class names from ' + v }),
    field('design.type', 'sample/4', 'input[name="dtype"]', 'Design', { cls: drawn, when: 'the class areas are measured', says: set('the design') }),
    field('design.alloc', 'sample/4', '#alloc', 'Allocation', { cls: drawn, info: 'design.alloc', when: 'the design is stratified', says: set('the allocation') }),
    field('design.minper', 'sample/4', '#mper', 'At least this many points per class', { cls: drawn, auto: 'design.minper.auto', info: 'design.minper', when: 'the allocation is Compromise', says: set('the smallest number of points per class') }),
    press('design.minper.auto', 'sample/4', '#mauto', 'Use the default', { cls: drawn, when: 'the number was typed' }),
    field('design.se.choice', 'sample/4', '#tseSel', 'Target standard error (list)', { cls: drawn, info: 'design.se', when: 'the class areas are measured', says: set('the target standard error') }),
    field('design.se', 'sample/4', '#tse', 'Target standard error (own value)', { cls: drawn, info: 'design.se', when: 'the class areas are measured', says: set('the target standard error') }),
    field('design.n', 'sample/4', '#ntot', 'Number of points n', { cls: drawn, auto: 'design.n.auto', info: 'design.n', when: 'the class areas are measured', says: set('the number of points') }),
    press('design.n.auto', 'sample/4', '#nauto', 'Use the formula', { cls: drawn, when: 'the number was typed' }),
    field('design.expected', 'sample/4', by('data-u'), 'Expected accuracy of a class', { keys: attrs('data-u'), cls: drawn, info: 'design.u', when: 'the class areas are measured', says: set('the expected accuracy') }),
    field('design.custom', 'sample/4', by('data-cn'), 'Points in a class', { keys: attrs('data-cn'), cls: drawn, when: 'the allocation is Custom', says: set('the points of the class') }),
    field('limit.distance', 'sample/5', '#cmin', 'Minimum distance between points, in metres', { cls: drawn, when: 'the class areas are measured', says: set('the minimum distance') }),
    press('limit.distance.pixels', 'sample/5', '#cpx', 'Use the pixel size', { cls: drawn, when: 'the map is a raster' }),
    field('limit.edge', 'sample/5', '#cedge', 'Edge buffer, in metres', { cls: drawn, when: 'the class areas are measured', says: set('the edge buffer') }),
    field('limit.spare.mode', 'sample/5', 'input[name="cspm"]', 'Spare points: percent or number', { cls: drawn, when: 'the design is not systematic', says: set('how spare points are counted') }),
    field('limit.spare.percent', 'sample/5', '#cpct', '% of the planned points of each class (spare points)', { cls: drawn, when: 'the class areas are measured', says: set('the percent of spare points') }),
    field('limit.spare.number', 'sample/5', '#cbak', 'per class (spare points)', { cls: drawn, when: 'the design is not systematic', says: set('the number of spare points') }),
    press('limit.fix.fewer', 'sample/5', '#ffew', 'Take fewer in that class only', { cls: drawn, when: 'some points may not fit' }),
    press('limit.fix.closer', 'sample/5', '#fdist', 'Lower the distance', { cls: drawn, when: 'some points may not fit' }),
    press('limit.fix.scale', 'sample/5', '#fscale', 'Scale all classes down', { cls: drawn, when: 'some points may not fit' }),
    field('draw.seed', 'sample/6', '#seed', 'Seed', { cls: drawn, when: 'the design is ready', says: set('the seed') }),
    press('draw.newseed', 'sample/6', '#newseed', 'New seed', { cls: drawn, when: 'the design is ready' }),
    press('draw.run', 'sample/6', '#draw', 'Draw the points', { cls: 'ask', when: 'the design is ready', says: () => { const P = PV._smp.plan(), n = fitting(P); return 'Draw ' + (P && P.n > 0 ? P.n + ' points in ' + P.C.length + (P.C.length === 1 ? ' class' : ' classes') : 'the points') + ' with seed ' + smp().seed + (P && n < P.n ? '. About ' + n + ' of them should fit, by the estimate of step 5' : '') + (smp().draw.state === 'done' ? '. This replaces the sample drawn earlier' : ''); } }),
    press('draw.fix.fewer', 'sample/6', '#sfew', 'Take fewer in that class only', { cls: 'ask', when: 'some points did not fit', says: words('sfew') }),
    press('draw.fix.closer', 'sample/6', '#sdist', 'Lower the distance and draw again', { cls: 'ask', when: 'some points did not fit', says: words('sdist') }),
    press('draw.fix.scale', 'sample/6', '#sscale', 'Scale all classes down and draw again', { cls: 'ask', when: 'some points did not fit', says: words('sscale') }),
    ...[['all', 'dall', 'Download all'], ['points', 'dint', 'Points for interpreters'], ['full', 'dcsv', 'Full points (CSV)'], ['geo', 'dgj', 'Full points (GeoJSON)'], ['record', 'djson', 'Sampling record'], ['print', 'dprint', 'Print the sampling plan']]
      .map(([k, id, t]) => press('export.' + k, 'sample/6', '#' + id, t, { cls: 'ask', when: 'the points are drawn', says: saves(id, t, k === 'all' && (() => namesIn(PV._smp.outFiles(smp().out)))) }))
  ];

  /* ---------------- Label points ---------------- */
  /* the labels saved in this browser, on the start page: the card of the newest project */
  const savedCard = () => { const b = document.querySelector('#resume .rcard [data-resume]'), l = b ? b.closest('.rcard').querySelectorAll('.rinfo > .muted') : []; return [b ? b.textContent.trim() : 'Continue', l.length > 1 ? l[l.length - 1].textContent.trim() : '']; };
  const shareOpen = () => { const p = document.getElementById('sharePanel'); if (p) p.scrollIntoView({ block: 'nearest' }); return !!p; }, SHARE = 'The user chooses there what to send, with the buttons of the panel. Say so in one short line.';
  /* a card for the image that comes again after a try that failed says why */
  const lastTry = () => { const e = document.querySelector('#stacMsg.fail'), t = e ? PV.assist.clean(e.textContent, 200) : ''; return t ? 'The last try stopped: ' + t : ''; };
  /* before labelling starts, for a coordinator who has not saved or shared the project in this page */
  let kept = false; document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#psave, #pshare')) kept = true; }, true);
  const startNote = () => (lab().role === 'coord' && !kept ? '"Save project file" or "Share" in this step keeps this setup for other interpreters and other computers.' : '');
  const ATSEARCH = 'the search part is open: press image.change.search';
  const LABEL = [
    file('project.file', 'start', '#projFile', 'Open project file', { what: 'Project file you were given', hint: 'Opens it for labelling only, without "Share". To change or share the project: project.own in label/1.', cls: 'ask', value: () => '', says: (v) => ['Open the project ' + v, 'With a project of somebody else you go on as an interpreter.'] }),
    press('project.continue', 'start', '#resume .rcard [data-resume]', 'Continue as', { cls: 'ask', when: 'labels are saved in this browser', says: savedCard }),
    press('project.remembered', 'label/1', '#rsmOpen', 'Open the remembered files', { see: 'both', cls: 'ask', when: 'saved labels are continued and the browser remembers their files', says: () => ['Open the remembered files', 'The browser asks once to read them.'], then: () => 'The files open when the user has allowed it in the window of the browser. The page then goes on by itself.' }),
    file('project.own', 'label/1', '#coordProj', 'Open its project file', { what: 'Project file to go on with as its coordinator', fits: 'It opens for changing and for "Share". A person who only labels opens it on the start page.', cls: 'ask', value: () => '', when: 'no raster is open yet', says: (v) => ['Open the project ' + v + ' as its coordinator', 'You can change it, save it again and share it.'] }),
    file('raster.file', 'label/1', '#rfile', 'Choose file', { what: 'Raster', see: 'both', over: open(() => lab().R, 'the image that is open'), cls: loses(takes(() => lab().R), imageWork), value: nameOf(() => lab().R), says: (v) => 'Open the raster ' + v }),
    field('raster.url', 'label/1', '#rurl', 'URL of a Cloud-Optimised GeoTIFF', { says: set('the address') }),
    press('raster.url.open', 'label/1', '#rurlgo', 'Open the address', { over: open(() => lab().R, 'the image that is open'), cls: always(takes(() => lab().R), imageWork), says: () => 'Open this address', link: () => document.getElementById('rurl').value.trim() }),
    ...crs('raster.crs', 'label/1', 'r', 'Coordinate system of the raster'),
    press('image.search', 'label/1', '#stacOpen', 'Find free satellite imagery', { when: 'the setup is made by the coordinator' }),
    ...[['area', 'input[name="stacArea"]', 'Area of the search'], ['source', '#stacSrc', 'Image'], ['from', '#stacFrom', 'From date'], ['to', '#stacTo', 'To date'], ['cloud', '#stacCloud', 'Clouds at most'], ['sort', '#stacSort', 'Sort']]
      .map(([k, el, t]) => field('image.' + k, 'label/1', el, t, { when: k === 'sort' ? 'images were found' : ATSEARCH, says: set(t.toLowerCase()) })),
    press('image.draw', 'label/1', '#stacDraw', 'Draw area', { cls: 'person', drawn: 'the area', when: ATSEARCH + '; the area is "Draw on the map"' }),
    press('image.find', 'label/1', '#stacFind', 'Find images', { when: ATSEARCH }),
    /* the way back: the panel keeps its stage (search, list of images, one image) also when it is closed and opened again */
    press('image.change.search', 'label/1', '#stacBack1', 'Change (the area, the source or the dates of the search)', { full: true, when: 'the list of images or one image is shown' }),
    press('image.change.image', 'label/1', '#stacBack2', 'Change (the image: back to the list)', { full: true, when: 'an image is chosen' }),
    press('image.part', 'label/1', '#stacPart', 'Show images that cover part of your area', { when: 'some images cover only part of the area' }),
    press('image.more', 'label/1', '#stacMore', 'Show more', { when: 'the catalogue has more images' }),
    press('image.bands.recommended', 'label/1', '#stacRec', 'Recommended (bands)', { full: true, when: 'an image is chosen' }),
    press('image.bands.truecolour', 'label/1', '#stacTc', 'Only true colour (bands)', { full: true, when: 'an image is chosen' }),
    press('image.pick', 'label/1', by('data-k'), 'Image', { keys: () => Array.from(document.querySelectorAll('main .scard[data-k]')).map((e) => e.dataset.k), when: 'images were found' }),
    field('image.band', 'label/1', by('data-b'), 'Band of the image', { keys: attrs('data-b'), own: (k) => { const b = PV.stac.source(PV.stacState.src).bands[+k]; return b ? 'Band ' + b.name : ''; }, when: 'an image is chosen' }),
    field('image.pixel', 'label/1', '#stacPx', 'Pixel size', { when: 'an image is chosen', says: set('the pixel size') }),
    press('image.fit', 'label/1', by('data-fit'), 'What fits', { keys: attrs('data-fit'), when: 'the bands chosen do not fit the memory of the page' }),
    press('image.use', 'label/1', '#stacUse', 'Use this image', { cls: always(takes(() => lab().R), imageWork), when: 'an image is chosen', says: () => [lab().R ? 'Download this image and replace the image that is open' : 'Download this image for your area and use it', lastTry()] }),
    press('image.add', 'label/1', '#stacAdd', 'Add these bands to my image', { cls: 'ask', when: 'an image is chosen and a raster of yours is open', says: () => 'Download these bands and add them to your image' }),
    press('image.close', 'label/1', '#stacClose', 'Close the image search', { when: 'the image search is open' }),
    press('elevation.open', 'label/1', '#elvOpen', 'Add elevation to this image', { when: 'an image of Find imagery is open' }),
    field('elevation.source', 'label/1', 'input[name="elvSrc"]', 'Elevation data', { when: 'Add elevation is open', says: set('the elevation data') }),
    press('elevation.add', 'label/1', '#elvGo', 'Add elevation', { cls: 'ask', when: 'Add elevation is open', says: () => 'Download the elevation of the area and add it as new bands' }),
    press('elevation.remove', 'label/1', '#elvOff', 'Remove the elevation', { cls: 'ask', when: 'elevation was added', says: () => 'Remove the elevation bands' }),
    press('elevation.close', 'label/1', '#elvClose', 'Close Add elevation', { when: 'Add elevation is open' }),
    field('band.role', 'label/2', (k) => 'select.role[data-i="' + CSS.escape(k) + '"]', 'Role of a band', { keys: () => Array.from(document.querySelectorAll('main select.role')).map((e) => e.dataset.i), cls: labelled, when: 'a raster is open', says: set('the role of the band') }),
    press('band.scale', 'label/2', '#idxSet', 'Type them (scale and offset of the bands)', { info: 'bands.values', when: 'the file does not say them' }),
    field('band.scale.factor', 'label/2', '#idxScale', 'Scale', { info: 'bands.values', when: 'the scale is being set', says: set('the scale') }),
    field('band.scale.offset', 'label/2', '#idxOffset', 'Offset', { info: 'bands.values', when: 'the scale is being set', says: set('the offset') }),
    press('band.scale.clear', 'label/2', '#idxClear', 'Use the values in the file', { when: 'the scale was typed' }),
    file('points.file', 'label/3', '#pfile', 'Choose file', { what: 'Points', fits: 'The points for interpreters fit here, not the full points file.', see: 'both', over: open(() => lab().P, 'the points that are open'), cls: filled(() => lab().P), value: nameOf(() => lab().P), says: (v) => 'Open the points ' + v }),
    press('points.clean', 'label/3', '#ptsClean', 'Make a points file without them (the columns about the map)', { cls: 'ask', full: true, when: 'the points file names the map class or the sampling plan', says: () => ['Make a points file without the columns about the map and use it', 'Your own file stays as it is.'] }),
    field('points.layer', 'label/3', '#player', 'Layer', { cls: labelled, when: 'the file has several layers', says: set('the layer') }),
    field('points.x', 'label/3', '#pxf', 'x or longitude column', { cls: labelled, when: 'the points are a table', says: set('the x column') }),
    field('points.y', 'label/3', '#pyf', 'y or latitude column', { cls: labelled, when: 'the points are a table', says: set('the y column') }),
    field('points.id', 'label/3', '#pid', 'Point id column', { cls: labelled, when: 'points are open', says: set('the id column') }),
    field('points.spares', 'label/3', '#pspare', 'Use of the spare points', { cls: labelled, when: 'the file has spare points', says: set('the use of the spare points') }),
    field('points.crs.kind', 'label/3', '#pmode', 'Kind of coordinates', { see: 'both', cls: 'person', when: 'the system must be chosen' }),
    press('points.crs.confirm', 'label/3', '#pconf', 'Confirm the coordinate system of the points', { see: 'both', cls: 'person', when: 'the system must be confirmed' }),
    field('points.crs.choice', 'label/3', '#pcand', 'Coordinate system of the points', { see: 'both', cls: 'person', when: 'the system must be chosen' }),
    field('points.crs.text', 'label/3', '#ptype', 'Coordinate system, typed', { see: 'both', cls: 'person', when: 'the system must be chosen' }),
    press('points.crs.apply', 'label/3', '#ptypego', 'Use the typed system', { see: 'both', cls: 'person', when: 'the system must be chosen' }),
    press('points.crs.change', 'label/3', '[data-chg="p"]', 'Change the coordinate system of the points', { see: 'both', cls: 'person', when: 'the system is set' }),
    press('points.crs.change4', 'label/4', '[data-chg="p4"]', 'Change the coordinate system of the points', { cls: 'person', when: 'the points are placed' }),
    field('points.swap', 'label/4', '#swap', 'Swap the two coordinates (lat, lon order)', { cls: labelled, when: 'the points are placed', says: tick('Swap the two coordinates') }),
    field('class.name', 'label/5', classes.el('data-cn'), 'Class name', { keys: classes.keys('data-cn'), cls: labelled, says: set('the class name'), when: 'a class is in the list' }),
    field('class.key', 'label/5', classes.el('data-ck'), 'Key of a class', { keys: classes.keys('data-ck'), cls: labelled, says: set('the key'), when: 'a class is in the list' }),
    press('class.remove', 'label/5', classes.el('data-cx'), 'Remove a class', { keys: classes.keys('data-cx'), cls: always(isLabelled), says: (k) => { const n = PV.assist.clean((classes.get(k) || {}).name || '', 40); return [n ? 'Remove the class "' + n + '"' : 'Remove the class without a name']; }, when: 'a class is in the list' }),
    press('class.add', 'label/5', '#cadd', 'Add class', { cls: labelled }),
    file('class.file', 'label/5', '#cfile', 'Load file', { what: 'Class list', kept: isLabelled, cls: loses(isLabelled, () => (lab().classes.some((c) => c.name) ? 'It takes the place of the list that is there.' : '')), value: () => '', says: (v) => 'Take the classes from ' + v }),
    field('class.unclear', 'label/5', '#cunc', 'Offer "Unclear"', { cls: labelled, says: tick('Offer “Unclear”') }),
    field('class.note', 'label/5', '#cnote', 'Optional note per point', { says: tick('Optional note per point') }),
    field('view', 'label/5', (k) => 'input[data-v="' + CSS.escape(k) + '"]', 'View', { keys: () => Array.from(document.querySelectorAll('main input[data-v]')).map((e) => e.dataset.v), infoKey: (k) => 'view.' + k, says: (v) => (v === 'on' ? 'Show the view' : 'Hide the view'), when: 'a raster is open' }),
    field('zoom', 'label/5', by('data-m'), 'Zoom level', { keys: attrs('data-m'), says: set('the zoom level'), when: 'a raster is open' }),
    field('stretch.low', 'label/5', '#slo', 'Stretch from, percent', { says: set('the low end of the stretch'), when: 'a raster is open' }),
    field('stretch.high', 'label/5', '#shi', 'Stretch to, percent', { says: set('the high end of the stretch'), when: 'a raster is open' }),
    field('views.esri', 'label/5', '#vesri', 'Extra column: Esri World Imagery', { info: 'views.esri', cls: 'ask', when: 'a raster is open', says: (v) => (v === 'on' ? 'Show Esri World Imagery next to your image. The place of each point is then sent to Esri' : 'Leave out Esri World Imagery') }),
    field('session.interp', 'label/6', '#iid', 'Interpreter id (a pseudonym, not a name)', { see: 'both', says: set('the interpreter id') }),
    press('session.reseed', 'label/6', '#reseed', 'New seed', { cls: labelled, when: 'the setup is made by the coordinator' }),
    press('stretch.run', 'label/6', '#sgo', 'Compute now (the stretch)', { when: 'the stretch is not computed yet' }),
    file('session.labels', 'label/6', '#limp', 'Load labels file', { what: 'Labels exported earlier', see: 'both', cls: 'ask', value: () => (lab().importLab ? lab().importLab.name : ''), says: (v) => 'Add the labels of ' + v }),
    press('session.project', 'label/6', '#psave', 'Save project file', { cls: 'ask', when: 'the setup is made by the coordinator', says: () => 'Save the project file' }),
    press('session.share', 'label/6', '#pshare', 'Share', { when: 'the setup is made by the coordinator', already: () => (shareOpen() ? 'The panel of Share is open already, under its button. ' + SHARE : ''), then: () => (shareOpen() ? 'The panel of Share is open, under its button. ' + SHARE : '') }),
    press('ai.label', 'label/6', '[data-ai-open]', 'Let an AI model label these points', { see: 'both', cls: 'person', point: () => { PV.aiUi.openLab(); return 'The part "Label with AI" is open in this panel. It shows what a run costs and has its own Start button, which the user presses.'; } }),
    press('session.start', 'label/6', '#startBtn', 'Start labelling', { see: 'both', cls: 'ask', says: () => ['Start labelling', startNote()] }),
    press('done.finish', 'label/export', '#dfin', 'Finish', { see: 'blind', cls: 'person' }),
    ...[['all', 'dlall', 'Download all'], ['csv', 'dlcsv', 'Labels (CSV)'], ['json', 'dljson', 'Project record (JSON)']]
      .map(([k, id, t]) => press('done.' + k, 'label/export', '#' + id, t, { see: 'blind', cls: 'ask', says: saves(id, t, k === 'all' && (() => 'The labels (*_labels.csv) and the project record (*_record.json)')) }))
  ];

  /* ---------------- Compare and report ---------------- */
  /* a sampling record or the full points of a sample among the labels files, as js/compare.js tells them apart; '' for any other file */
  async function samplingFile(file) {
    if (file.size > 5e7) return '';
    const t = (await file.text()).replace(/^\uFEFF/, ''), pts = (l) => (l.includes('stratum_code') && l.includes('point_id') && !l.includes('label') ? 'points' : '');
    if (!/\.(geo)?json$/i.test(file.name)) return pts(t.slice(0, 4000).split(/\r?\n/)[0].split(/[,;\t]/).map((x) => x.replace(/"/g, '').trim()));
    try { const o = JSON.parse(t), f = o && o.type === 'FeatureCollection' && (o.features || [])[0]; return o && o.kind === 'point-verification-sampling' ? 'record' : f && f.properties ? pts(Object.keys(f.properties)) : ''; } catch (e) { return ''; }
  }
  /* the files of step 2: whose labels are open, and what is not there yet */
  function labelsMissing() {
    const S = cmp(), L = S.labels, who = (l) => l.slice(0, 4).map((x) => PV.assist.clean(x.interp, 40)).join(', ') + (l.length > 4 ? ' and others' : ''), bare = L.filter((x) => !x.record);
    const no = [!L.length ? 'the labels of each interpreter (*_labels.csv)' : L.length === 1 ? 'labels of a second interpreter, if any' : '',
      bare.length ? 'the project record of ' + who(bare) + ' (*_record.json)' : !L.length && !S.records.length ? 'their project records (*_record.json)' : '', S.sampling ? '' : 'the sampling record (*_sampling.json), if any'].filter(Boolean);
    return (L.length ? 'Open: labels of ' + who(L) + '. ' : '') + (no.length ? 'Missing: ' + no.join('; ') + '. Choose several at once if you like.' : 'All files are here already.');
  }
  /* the files of a report with warnings that nobody accepted are drafts: the tick comes first */
  const notAccepted = () => { const w = document.getElementById('wack'); return w && !w.checked ? PV._cmp.checks().filter((c) => c.st === 'warn').map((c) => c.t + ' ' + (c.d || '')).join('|') || 'open' : ''; };
  const TICK = { id: 'report.accept', open: notAccepted, say: () => { const n = PV._cmp.checks().filter((c) => c.st === 'warn').length; return 'Not done yet: ' + (n === 1 ? '1 warning of the Checks column is' : n + ' warnings of the Checks column are') + ' not accepted, so the files would be drafts. The tick for that comes first. Only when the user wants the drafts, ask for this control again. '; } };
  const RESOLVE = 'compare/disagreements', noDecider = () => { const e = document.getElementById('rsAdj'); return e && !e.value.trim() ? 'the id of the person who decides is not typed yet (resolve.id).' : ''; };
  const COMPARE = [
    file('map.file', 'compare/1', '#mfile', 'Choose the map', { what: 'Classified map', over: open(() => cmp().map, 'the map that is open'), cls: loses(takes(() => cmp().map), () => (cmp().map ? matched() : '')), value: nameOf(() => cmp().map), says: (v) => 'Open the map ' + v }),
    field('map.layer', 'compare/1', '#mlayer', 'Layer', { cls: always(matched), when: 'the file has several layers', says: set('the layer') }),
    field('map.field', 'compare/1', '#mfield', 'Class field', { cls: always(matched), when: 'the map is made of polygons', says: set('the class field') }),
    ...crs('map.crs', 'compare/1', 'm1', 'Coordinate system of the map'),
    press('map.ready.load', 'compare/1', '#lcLoadGo', 'Load the map of the sampling record', { cls: 'ask', when: 'the sampling record used a ready map', says: () => 'Download the map of the sampling record' }),
    file('labels.add', 'compare/2', '#lfile', 'Choose labels and records', { what: 'Labels and records', fits: labelsMissing, value: () => cmp().labels.map((L) => L.name).join(', '), says: (v) => 'Open ' + v, reads: samplingFile, takes: (kind) => (kind === 'record' ? told([takes(() => cmp().sampling), () => (cmp().design ? 'The design of step 5 is set from it.' : '')]) : kind === 'points' ? takes(() => cmp().samplingPts)() : '') }),
    press('labels.remove', 'compare/2', people.el('data-rm'), 'Remove an interpreter', { keys: people.keys('data-rm'), cls: 'ask', when: 'labels are open', says: (k) => ['Remove the labels of ' + PV.assist.clean((people.get(k) || {}).interp || 'this interpreter', 40)] }),
    press('sampling.remove', 'compare/2', by('data-rmsamp'), 'Remove the sampling record or its points', { keys: attrs('data-rmsamp'), cls: 'ask', when: 'a sampling record is open', says: () => 'Remove the sampling file' }),
    field('labels.swap', 'compare/2', '#pswap', 'x and y are swapped in the file', { cls: 'ask', when: 'labels are open', says: tick('x and y are swapped in the file') }),
    ...crs('labels.crs', 'compare/2', 'p2', 'Coordinate system of the points'),
    press('disagreements.open', 'compare/2', '[data-resolve]', 'Resolve them (the disagreements)', { when: 'interpreters disagree' }),
    press('mapping.recorded', 'compare/4', '#recnames', 'Use the names of the sampling record', { cls: loses(typedNames(() => ((cmp().sampling || { obj: {} }).obj.strata || []).map((t) => String(t.code)))), when: 'the sampling record names the classes', says: () => 'Use the class names of the sampling record' }),
    press('mapping.preset', 'compare/4', '#wcpreset', 'Use ESA WorldCover names', { cls: loses(typedNames(() => Object.keys(PV.mapclass.WORLDCOVER))), when: 'the map class is read at the points', says: () => 'Use the class names of ESA WorldCover' }),
    field('mapping.name', 'compare/4', by('data-nm'), 'Name of a map class', { keys: attrs('data-nm'), when: 'the map class is read at the points', says: set('the name of the map class') }),
    field('mapping.to', 'compare/4', by('data-map'), 'Reference class for a map class', { keys: attrs('data-map'), when: 'the map class is read at the points', says: set('the reference class') }),
    press('mapping.confirm', 'compare/4', '#confirmMap', 'I have checked this mapping', { cls: 'person', when: 'the map class is read at the points' }),
    field('design.kind', 'compare/5', 'input[name="design"]', 'Sampling design', { says: set('the sampling design') }),
    field('design.areas', 'compare/5', 'input[name="asrc"]', 'Source of the class areas', { when: 'the design is stratified', says: set('the source of the class areas') }),
    press('design.measure', 'compare/5', '#areasBtn', 'Measure the class areas', { when: 'the areas come from the map' }),
    field('design.area', 'compare/5', by('data-area'), 'Area of a map class', { keys: attrs('data-area'), when: 'the areas are typed', says: set('the area') }),
    field('report.accept', 'compare/6', '#wack', 'I have read the warnings in the checks and accept them for this report', { cls: 'person', when: 'the report has warnings' }),
    ...[['all', 'rall', 'Download all'], ['print', 'rprint', 'Print or save as PDF'], ['html', 'rhtml', 'Report (HTML)'], ['markdown', 'rmd', 'Report (Markdown)'], ['tables', 'rcsv', 'Tables (CSV)'], ['disagreements', 'rdis', 'Disagreements (CSV)']]
      .map(([k, id, t]) => press('report.' + k, 'compare/6', '#' + id, t, { cls: 'ask', first: TICK, when: 'the report is built', says: saves(id, t, k === 'all' && (() => namesIn(PV._cmp.reportFiles()))) })),
    /* Resolve disagreements (js/ai_judge.js), in the conversation of the labelling. The decision and its note are not here: the person alone */
    press('resolve.back', RESOLVE, '#rsBack', 'Back to the comparison', { see: 'blind', cls: 'ask', says: () => ['Go back to the comparison', 'The decisions made so far stay in this browser.'] }),
    field('resolve.id', RESOLVE, '#rsAdj', 'Your id (a pseudonym, not a name)', { see: 'blind' }),
    press('resolve.image', RESOLVE, '#rsLoadImg', 'Load the project image', { see: 'blind', cls: 'ask', when: 'the project image comes from Find imagery and is not loaded', says: () => 'Download the image of the project, to see each point' }),
    file('resolve.raster', RESOLVE, '#rsFiles', 'Open the raster', { what: 'Raster of the project, or its project file', see: 'blind', cls: () => (PV.aiJudge.summary().raster_open ? 'ask' : 'now'), over: open(() => PV.aiJudge.summary().raster_open, 'the raster that is open'), value: () => (PV.aiJudge.summary().raster_open ? 'open' : ''), says: (v) => 'Open the raster ' + v }),
    press('resolve.ai', RESOLVE, '#rsAi', 'AI second look (blind)', { see: 'blind', cls: 'person', when: 'interpreters disagree', point: () => { PV.aiUi.openLab(); return 'The part "AI second look" is open in this panel. It needs the images on the cards, shows what a run costs and has its own Start button, which the user presses.'; } }),
    press('resolve.use', RESOLVE, '#rsUse', 'Use the decided labels in this comparison', { see: 'blind', cls: 'ask', stop: noDecider, when: 'interpreters disagree', says: () => ['Use the decided labels in this comparison', 'They are added as one more interpreter, and the comparison opens again.'] }),
    ...[['all', 'rsDlA', 'Download all'], ['labels', 'rsDlL', 'Download decided labels'], ['decisions', 'rsDlD', 'Download decisions']]
      .map(([k, id, t]) => press('resolve.' + k, RESOLVE, '#' + id, t, { see: 'blind', cls: 'ask', stop: noDecider, when: 'interpreters disagree', says: saves(id, t) }))
  ];

  /* Controls inside <main> that the assistant does not get, and why. A new control belongs either here or in a table. */
  const NOT_FOR = [
    ['[data-step], #bk, #fw, #fin, [data-go], .path, #pathSample, #pathCoord, #pathCompare', 'moving about: go_to does it'],
    ['[data-help], [data-copy], .ibtn, summary, a[href]', 'reading: explain gives the same text'],
    ['.pv-hide, .pv-show, .pv-sep, [data-guide-toggle], [data-guide-skip]', 'how the page looks; skipping a step is the choice of the user'],
    ['[id^="pk-"]', 'the list of common coordinate systems: the field beside it takes the same code'],
    ['[data-mv], .leaflet-container, .mapbar, #maphost, .maptools', 'the map view'],
    ['#lcls, #lconf, #lnote, #lprev, #lnext, #cfy, #cfn, .zb, .vx, #zreset, [data-col].vsel, [data-l], [data-c], #s-label select', 'labelling a point: the person alone'],
    ['.rscard', 'deciding a disagreement: the person alone'],
    ['#s-join', 'joining a shared project: the person follows the page'],
    ['#jKey', 'the key'],
    ['#wfStart, .wfoffer, [data-wf-open], [data-wf-all], [data-wf-older], [data-wf-setup], [data-wf-pick], [data-wf-back], [data-wf-yes], [data-wf-tree], [data-wf-change], [data-wf-stop], [data-wf-connect], [name="wfRole"]', 'the work folder: choosing it needs the window of the browser'],
    ['#shareFolder, #shareDirIn, .sharecard, #shAgain', 'opening a shared project changes the role: the person alone'],
    ['.savedlist, .setupcard, .sess, [data-del], [data-sess-go], [data-sess-del], #sessDelAll, #sessOpen, #sessRetry, #sessStop, #sessGo, #delAll, #rsmInterp, [data-yes], [data-no]', 'saved work of this browser: the list, unfinished setups and deleting are for the person'],
    ['#cleanSet, #keepSet', 'classes and points that were set on another image: keeping them or starting clean is for the person'],
    ['#sharePanel', 'the parts of a shared project: the person chooses what to send'],
    ['[data-pv-levdel]', 'removing what the page keeps in this browser: the person alone'],
    ['[data-pv-ovr], [data-pv-ovrstop], [data-pv-save], [id^="tw"], .tiffsave', 'writing a copy of a large file: it needs the window of the browser'],
    ['#adClose, [data-adsel], [data-addel], #adDelYes, #adKeep, #adRepl, #adKeepD', 'drawing on the map'],
    ['#cmpLoadGo, #cmpLCancel, [name="cmpRs"], #stacLoadGo, #stacLCancel, #stacUCancel, [name="stacRs"], #lcUCancel, #lcCCancel, #lcRecFile, #elvCancel', 'parts of the image and map panels that the table covers with its main controls'],
    ['#limpx, #autoNote, #splanFrame, iframe', 'small parts of a result on the page']
  ];

  /* Controls of that list that the trace of js/assist_trace.js names all the same, with the words it uses: what the user did
     there explains the page. Never in the labelling conversation. */
  const NAMED = [
    ['#lcUCancel, #lcCCancel, #stacUCancel, #stacLCancel, #cmpLCancel, #elvCancel', 'Cancel (the download)'], ['#stacLoadGo, #cmpLoadGo', 'Load it (the satellite image of the project)'],
    ['#adClose', 'Close (the drawing)'], ['[data-addel2], #adDelYes', 'Delete a polygon'], ['#adRepl', 'Replace the drawn polygons'], ['#adKeep, #adKeepD', 'Keep the drawn polygons'],
    ['[data-guide-skip]', 'Skip this step'], ['#rsmOpen, [data-resume], [data-sess-go], #sessOpen, #sessGo', 'Continue saved work'], ['#pathCoord', 'Set up a labelling project']
  ];
  /* The same for the labelling screen, in its own conversation: how the images are shown, in fixed words. value: (element) =>
     a fixed word of the app, for a list. Never a label button, the confidence, the note, or which point is on screen */
  const viewName = (el) => { if (PV.columns && el.value === PV.columns.ESRI) return PV.refImagery.NAME; const v = PV.views.byKey(el.value); return v ? v.name : ''; };
  const NAMED_BLIND = [['.zb', 'changed the zoom of an image level'], ['#zreset', 'went back to the views and zoom of the project'], ['.vx', 'closed a column'], ['.vsel.add select[data-col]', 'added a column', viewName], ['.vsel select[data-col]', 'changed the view of a column', viewName]];

  /* ---------------- what the page says outside the Checks column ---------------- */
  /* the messages of the screen: errors, warnings, notes, and the status lines of the panels, by their place. An area that is
     too large stands in such a line before anything is pressed (js/assist.js, says) */
  const SAYS = { all: '.err, .note, [role="alert"]', not: 'aside.checks, .gbox, iframe, #sharePanel, .sconf, .wfoffer, #resume, .leaflet-container',
    status: '#lcAreaTxt, #stacAreaTxt, #stacEst, #stacPanel .stac-r .stac-v > .muted, #lcUPmsg, #stacUPmsg, #stacLPmsg, #lcCPmsg, #elvEst, #elvPmsg, #rstat' };

  /* ---------------- the data of the project conversation: totals only, never a point ---------------- */
  const r = (x, d) => (Number.isFinite(x) ? +x.toFixed(d == null ? 4 : d) : null);
  const pc = (x) => r(100 * x, 1);
  const sys = (c) => (c ? (c.code ? PV.crs.label(c) + ' ' + (c.name || '') : c.name || '') : 'not set');
  const sizeOf = (R) => R.W + ' x ' + R.H + ' px';
  const mapInfo = (M, c) => (M ? { name: M.name, kind: M.kind === 'raster' ? 'raster, ' + sizeOf(M.R) : 'polygons', ready_map: M.source ? M.source.title : undefined, coordinate_system: sys(c) } : null);
  const MAX_ROWS = 40;                                      // classes in one answer; a map with more is cut, and says so
  function sampleData() {
    const S = smp(), P = S.areaState === 'done' && S.classes.length ? PV._smp.plan() : null, o = { map: mapInfo(S.map, S.mapCrs) };
    o.area_of_interest = S.aoi ? { name: S.aoi.drawn ? 'drawn on the map' : S.aoi.name, polygons: S.aoi.nPolys } : 'none';
    if (S.areaState === 'running') o.classes = 'being measured';
    else if (S.classes.length) o.classes = S.classes.slice(0, MAX_ROWS).map((c) => {
      const i = P ? P.C.indexOf(c) : -1;
      return { code: c.code, name: c.name, description: c.guide || undefined, in_sample: c.include, share_percent: i >= 0 ? r(100 * P.W[i], 2) : undefined, expected_accuracy: i >= 0 ? c.U : undefined, planned_points: i >= 0 && P.nh ? P.nh[i] : undefined };
    });
    if (S.classes.length > MAX_ROWS) o.classes_not_listed = S.classes.length - MAX_ROWS;
    if (P) {
      const D = S.design, c = S.cons;
      o.design = { type: P.type, allocation: P.alloc || undefined, points: P.n, points_from: D.nUser != null || P.alloc === 'custom' ? 'typed' : 'the formula', points_by_the_formula: P.size.n, target_standard_error: D.targetSe, expected_standard_error: r(P.seExp), at_least_per_class: P.m || undefined, grid_spacing_m: P.spacing ? r(P.spacing, 1) : undefined };
      o.constraints = { minimum_distance_m: c.minDist, edge_buffer_m: c.edge, spare_points: PV._smp.sparePlan(P).total };
    }
    o.draw = { state: { idle: 'not drawn yet', running: 'drawing', error: 'failed', done: 'drawn' }[S.draw.state] || S.draw.state, seed: S.seed, points: S.draw.state === 'done' ? S.draw.nMain : undefined, spare_points: S.draw.state === 'done' ? S.draw.nSpare : undefined };
    return o;
  }
  /* elevation is proposed for a satellite image of Find imagery only (js/elevation.js, canAdd): a file of the user, such as the image of a drone, brings its own */
  function elevationOf(S) {
    const V = PV.elevation, el = V && S.R.source && S.R.source.elevation; if (el) return 'added: ' + V.short(el);
    return V && V.canAdd(S) ? 'none, can be added: a satellite image of Find imagery (elevation.open in label/1)' : 'not to be proposed for this image';
  }
  function labelData() {
    const S = lab(), o = { role: S.role === 'interp' ? 'interpreter' : 'coordinator' };
    o.raster = S.R ? { name: S.R.name, size: sizeOf(S.R), pixel_size: r(S.R.px), coordinate_system: sys(S.rasterCrs), band_roles: S.roles.slice(0, MAX_ROWS), elevation: elevationOf(S) } : null;
    const K = S.check, sp = S.P && S.built ? PV.points.spareField(S.P.fields) : '';
    o.points = S.P ? { name: S.P.name, count: S.built ? S.built.pts.length : null, coordinate_system: sys(S.pointsCrs), on_valid_pixels: K.state === 'done' ? K.inside.length : K.state === 'running' ? 'being checked' : 'not checked yet (step 4)', left_out: K.state === 'done' ? K.out.length + K.nodata.length : undefined, spare_points: sp ? S.built.pts.filter((p) => PV.points.isSpare(p.attrs[sp])).length : undefined } : null;
    o.classes = S.classes.slice(0, MAX_ROWS).map((c) => ({ name: c.name, key: c.key, description: c.guide || undefined }));
    o.unclear_offered = S.unclear;
    if (S.step === 4) o.class_list_rule = 'The list needs every class that can occur in the study area, also a class that was left out of the sample. Unclear is only for a point that cannot be judged from the images.';
    const found = PV.stacpanel && PV.stacpanel.results(12); if (found) o.images_found = found;
    o.views = S.views.map(viewOf); o.esri_column = PV.columns.refOn(S) ? 'on' : 'off'; o.zoom_levels = S.mags.map((m) => PV.magLabel(m)); o.stretch_percent = [S.lo, S.hi];
    o.seed = S.seed; o.interpreter_id = S.interp || 'not typed yet';
    if (PV.aiInterp) { const st = PV.aiInterp.state(), c = PV.aiInterp.counts(); if (st.phase !== 'idle' || c.allDone) o.ai_labelling = { phase: st.phase, labelled: c.allDone || 0, points: c.all || 0, spent_usd: r(st.cost || 0) }; }
    return o;
  }
  /* a view: its name in the table of js/views.js and the id of its help text; fixed words of the app only */
  const viewOf = (k) => { if (k === PV.columns.ESRI) return { name: PV.refImagery.NAME, info: 'views.esri' }; const V = PV.views.byKey(k), id = 'view.' + k; return { name: V ? V.name : 'a view', info: PV.help.TEXTS[id] ? id : undefined }; };
  const est = (e) => (e && e.est != null ? { percent: pc(e.est), interval_95: e.noCi || e.lo == null ? 'not estimable' : [pc(e.lo), pc(e.hi)] } : 'not estimable');
  function compareData() {
    const S = cmp(), o = { map: mapInfo(S.map, S.mapCrs) };
    o.labels = S.labels.map((L) => ({ file: L.name, interpreter: L.interp, points: L.rows.size, project_record: !!L.record }));
    o.sampling_record = S.sampling ? S.sampling.name : null;
    if (PV.aiJudge) { const j = PV.aiJudge.summary(); if (j.interpreters > 1) o.disagreements = { points: j.disagreements, decided: j.decided }; }
    const codes = Object.keys(S.mapping);
    if (codes.length) o.class_mapping = { confirmed_by_the_user: S.mappingConfirmed, map_classes: codes.slice(0, MAX_ROWS).map((c) => ({ code: c, name: S.codeNames[c] || '', reference_class: S.mapping[c] === PV.report.KEEP ? 'kept as its own class' : S.mapping[c] === PV.report.EXCLUDE ? 'excluded' : S.mapping[c] || 'not chosen' })) };
    o.design = S.design === 'strat' ? 'stratified random by map class' : S.design === 'srs' ? 'simple random or unknown' : 'not chosen yet';
    const M = S.html ? S.model : null;
    if (!M) { o.report = document.querySelector('main .screen.on #rwait:not(.warn)') ? 'being computed' : 'not built yet (step 6)'; return o; }
    o.report = { draft: M.meta.draft, incomplete: !!M.meta.incomplete.length, warnings: M.meta.warnCount, classes: M.classes.slice(0, MAX_ROWS), interpreters: M.interpreters.map((I) => Object.assign({ interpreter: I.id, points: I.total }, !I.est ? { result: 'no usable points' } : {
      points_used: I.est.n, overall_accuracy: est(I.est.overall), kappa: r(I.est.kappa.est, 3),
      per_class: M.classes.length > 25 ? undefined : I.est.perClass.map((c) => ({ class: c.name, users_accuracy: est(c.ua), producers_accuracy: est(c.pa) })),
      confusion_matrix: M.classes.length > 15 ? undefined : { rows: 'map class', columns: 'reference class', counts: I.est.counts } })),
      agreement: M.agreement.map((g) => ({ between: [g.a, g.b], points: g.stat.n, percent: g.stat.percent == null ? null : pc(g.stat.percent), kappa: r(g.stat.kappa.est, 3) })) };
    return o;
  }

  /* ---------------- the data of the labelling conversation ---------------- */
  function blindData(place) {
    if (place === 'compare/disagreements') { const j = PV.aiJudge.summary(); return { points_left_to_decide: Math.max(0, j.disagreements - j.decided), raster_open: !!j.raster_open, images_shown: !!document.querySelector('#s-resolve .rscard:not(.noimg)') }; }
    const S = lab(), o = {};
    if (place === 'label/join') return o;
    o.classes = S.classes.map((c) => ({ name: c.name, description: c.guide || '' }));
    o.unclear_offered = !!S.unclear;
    o.views = S.views.map(viewOf).concat(PV.columns.refOn(S) ? [viewOf(PV.columns.ESRI)] : []); o.zoom_levels = S.mags.length;
    if (place === 'label/points' || place === 'label/export') {
      const done = S.order.filter((id) => S.labels[id]);
      o.points = S.order.length; o.labelled = done.length; o.left = S.order.length - done.length;
      if (place === 'label/points' && S.cols && S.cols.join() !== S.views.join()) o.views_on_screen = S.cols.map((k) => viewOf(k).name);
      o.unclear = done.filter((id) => S.unclear && S.labels[id].label === 'Unclear').length;
    } else {
      o.raster_open = !!S.R; o.points_open = !!S.P;
      if (S.P) { const known = new Set(['id', 'x', 'y', 'crs']); o.extra_columns = S.P.fields.filter((f) => !known.has(String(f).toLowerCase())).length; }
    }
    return o;
  }
  /* What the labelling conversation may be told, field by field: a type, or a list or an object of such. A field that is not
     here is not sent, also one added to the pages later. */
  const BLIND = {
    page: 'text', place: 'text', step: 'text', role: 'text', steps: ['text'], note: 'long',
    lines: [{ state: 'text', title: 'text', detail: 'long' }], lines_not_shown: 'number',
    data: { classes: [{ name: 'text', description: 'long' }], unclear_offered: 'flag', views: [{ name: 'text', info: 'text' }], views_on_screen: ['text'], zoom_levels: 'number', points: 'number', labelled: 'number', left: 'number', unclear: 'number', raster_open: 'flag', points_open: 'flag', extra_columns: 'number', points_left_to_decide: 'number', images_shown: 'flag' },
    controls: [{ id: 'text', label: 'text', type: 'text', filled: 'flag', for_the_user: 'flag' }],
    user_did: ['text'], results: [{ id: 'text', result: 'text' }], checks_changed: [{ state: 'text', title: 'text' }], files: [{ name: 'text', size: 'text', date: 'text', opens_with: 'text' }]
  };
  /* The lines of the Checks column that the labelling conversation may be told. t: the whole title must fit; d: the detail is
     a fixed text of the app and may go too; say: this is told in place of a title that holds something of the files. */
  const line = (t, o) => Object.assign({ t: new RegExp('^(?:' + t + ')$') }, o), D = { d: true };
  const BLIND_LINES = [
    line('Open the project file'), line('Project file read'),
    line('Open a raster'), line('Raster not readable'), line('Image ready|GeoTIFF readable'), line('Tiled \\d+ × \\d+', D), line('Stripped \\(not tiled\\)', D), line('Rotated grid', D),
    line('No coordinate system', D), line('EPSG:\\d+ not built in', D), line('No NoData value declared', D), line('\\d+ overview levels?'), line('No overviews', D), line('Not the project raster', D),
    line('Band roles unique'), line('\\d+ views? possible with these bands'), line('No view possible', D), line('No bands for [^.]*', D),
    line('Open a points file'), line('Points not readable'), line('[\\d,]+ points? read'), line('\\d+ rows without coordinates'), line('Point ids not unique'), line('\\d+ points share coordinates'),
    line('Not the project points file', D), line('The project file does not say which coordinate system the points use', D), line('Choose the points coordinate system'), line('Same system as the raster'),
    line('Checking points on the raster'), line('No point falls on valid pixels', D), line('[\\d,]+ of [\\d,]+ points on valid pixels'), line('Points not yet checked on the raster', D),
    line('\\d+ spare points? in the file'), line('No point can be replaced', D), line('No point left to label', D),
    line('Add at least two classes'), line('Class names must be unique and not empty'), line('Each class needs its own key \\(not L, M, H or Z\\)'), line('\\d+ classes( \\+ Unclear)?, keys unique'),
    line('\\d+ of at most \\d+ views'), line('Esri World Imagery next to your image', D), line('Computing the stretch'), line('Stretch \\d+(\\.\\d+)? to \\d+(\\.\\d+)? % for the whole image'), line('Stretch failed'), line('Stretch not computed yet', D),
    /* the water mask (js/water.js): that there is one and why labelling waits, never how much of the image is water */
    line('Water is black in .*', { say: 'Water is black in the vegetation views' }), line('Not the water mask of the project'), line('The water mask of the project is missing'), line('Water mask not read'), line('No water mask in this file'),
    line('Index views now come from reflectance'), line('Index views differ from the project', D),
    line('Interpreter id missing', D), line('Interpreter id ".*"', { d: true, say: 'Interpreter id typed' }),
    line('The loaded labels are of ".*"', { say: 'The loaded labels belong to another interpreter id' }), line('\\d+ labels to add from .*', { say: 'Labels to add are loaded' })
  ];

  /* ---------------- the page is at work ---------------- */
  /* an action of the assistant is over when none of these is true any more (js/assist_act.js) */
  const panel = (U) => !!U && (U.busy || (U.load && U.load.busy) || (U.c && U.c.busy));
  const BUSY = {
    sample: () => { const S = smp(); return S.mapBusy || S.aoiBusy || S.areaState === 'running' || S.draw.state === 'running' || panel(PV.lcpanel && PV.lcpanel._U); },
    label: () => { const S = lab(); return PV._ai.reading() || S.check.state === 'running' || S.stretchState === 'running' || panel(PV.stacState) || panel(PV.elevation && PV.elevation._U); },
    compare: () => { const S = cmp(); return S.mapBusy || S.sample.state === 'running' || S.areasState === 'running' || panel(PV.lcpanel && PV.lcpanel._U) || !!document.querySelector('main .screen.on #rwait:not(.warn), main .screen.on #rsLoadMsg'); }
  };

  /* ---------------- the places that have no step guide ---------------- */
  const PLACES = {
    start: { title: 'Start page', text: 'Four paths: 1 Design a sample (before labelling), 2 Set up a labelling project (for the coordinator), 3 Label points for a project (for an interpreter: open the project file you were given), 4 Compare a map with the labels (after labelling). Below them the work saved in this browser can be continued, and "What you need" lists the files of each path.' },
    'label/points': { title: 'Labelling', text: 'The chosen views of a point are on screen at once: each view at each zoom level. − and + beside a zoom level zoom out and in, for all views of that level; Ctrl and the mouse wheel over an image do the same, and "Reset zoom" goes back. × beside the name of a view closes its column, + after the last column adds another view the bands allow (or Esri World Imagery, where the project has it), six at most, and "Reset views" brings the views of the project back. The first views are those of the project; the columns and the zoom stay for the next points. Choose the class with its button or key, then how sure you are (L, M, H), and save with Enter. Esc changes the choice before it is saved. The arrow keys go to the previous and the next point; a saved label can be changed later. Unclear, when it is offered, is only for a point that cannot be judged from the images; a spare point may then take its place. The point is the place at the centre of the image, not the whole image. Labels are kept in this browser; "Finish and export" saves them as files.' },
    'label/export': { title: 'Export', text: 'Download all saves two files: the labels (*_labels.csv) and the project record (*_record.json). Give both to the coordinator. Export at the end of each sitting. To go on from another computer, open the same project there and load the labels file in the Session step. "Finish" goes to the start page; the labels stay in this browser. Points without a label may stay open. The comparison with the map is another page, "Compare and report", for the coordinator: it takes these two files, and the assistant goes on there with the conversation of the project. Looking at the map before labelling ends breaks the blind check for the points that are still open.' },
    'label/join': { title: 'Join a shared project', text: 'The page lists what the shared project needs. Open the raster and the points it asks for, type an interpreter id (a pseudonym, never a name) and start.' },
    'compare/disagreements': { title: 'Resolve disagreements', text: 'One card for each point where the interpreters gave different labels. The adjudicator types an id first, a pseudonym. The cards show images after two things: "Open the raster", or "Load the project image" when the image came from "Find imagery"; and the settings of the project, from a project record (*_record.json) added in step 2 or from the project file, which "Open the raster" takes too. Then press the class that is right, or leave the point undecided. The labels of the interpreters stand on each card, so this decision is not blind; only the map class is not shown. At the end "Use the decided labels in this comparison" adds them as one more interpreter. An AI second look can label the same points again without seeing any label; the person still decides. The button "AI second look (blind)" on the page opens it in this panel; it needs the images on the cards, shows what it costs and has its own Start button.' }
  };

  const TABLE = { sample: SAMPLE, label: LABEL, compare: COMPARE };
  PV.assistPages = { BUSY, TABLE, NOT_FOR, NAMED, NAMED_BLIND, SAYS, BLIND, BLIND_LINES, PLACES, data: { sample: sampleData, label: labelData, compare: compareData }, blindData };
})();
