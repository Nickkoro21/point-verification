/* Point Verification: the help texts of the small info buttons, in one place, and the popover that shows them. AGPL-3.0-or-later

   Every help text of the pages lives here, so that the AI assistant (js/assist.js, explain) reads the same words
   as the person who presses the button. The pieces are HTML strings, as in js/guide.js, and one listener on the document
   handles every click, so nothing has to be wired again after a page draws a step anew.

   PV.help.TEXTS             id -> {title, lines, formula, math, where}
                               title    what the button is about (also its name for a screen reader: "About <title>")
                               lines    a few short sentences
                               formula  the formula as plain text (for the assistant); math: the same as MathML
                               where    [[page, step]]: the steps whose info buttons show it ('label' is index.html)
   PV.help.btn(id, o)        the info button. o.more: one more line for this place (for example a fact of the open file)
   PV.help.open(btn) / close()   open the popover of a button / close the open one (one at a time)
   PV.help.text(id)          the text as plain lines, as the assistant gets it
   PV.help.forStep(page, step)   [{id, title, text}] of the info buttons of one step
   PV.help.SE_CHOICES        the usual target standard errors of overall accuracy, each with a word on what it means
   PV.help.cmd(cmds)         shell commands (one or a list) with a Copy button and one line on where to run them
   PV.help.copy(text)        copy text to the clipboard; a promise of true when it worked
   PV.help.M                 a tiny MathML writer (fractions, subscripts, roots) for formulas the browser draws itself

   The popover opens on a click (or Enter, Space), closes on Esc, on a click outside, when the focus moves elsewhere and when
   its button leaves the page; it stays inside the window. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const esc = PV.esc || ((s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));

  /* ---------------- MathML, drawn by the browser without a library ---------------- */
  const M = {
    i: (s) => '<mi>' + esc(s) + '</mi>',
    n: (s) => '<mn>' + esc(s) + '</mn>',
    o: (s, fixed) => '<mo' + (fixed ? ' stretchy="false"' : '') + '>' + esc(s) + '</mo>',
    row: (...a) => '<mrow>' + a.join('') + '</mrow>',
    sub: (a, b) => '<msub>' + a + b + '</msub>',
    sup: (a, b) => '<msup>' + a + b + '</msup>',
    frac: (a, b) => '<mfrac><mrow>' + a + '</mrow><mrow>' + b + '</mrow></mfrac>',
    sqrt: (a) => '<msqrt>' + a + '</msqrt>',
    hat: (a) => '<mover accent="true">' + a + '<mo>^</mo></mover>',
    /* inline by default; big: fractions at full size (a display formula on the screen) */
    math: (body, label, big) => '<math' + (big ? ' displaystyle="true"' : '') + (label ? ' aria-label="' + esc(label) + '"' : '') + '>' + body + '</math>'
  };
  /* an index (a − b) / (a + b) */
  const ndMath = (name, a, b) => M.math(M.i(name) + M.o('=') + M.frac(M.i(a) + M.o('−') + M.i(b), M.i(a) + M.o('+') + M.i(b)), name + ' = (' + a + ' − ' + b + ') / (' + a + ' + ' + b + ')', true);

  /* ---------------- the texts ---------------- */
  const THRESH = 'The thresholds are rules of thumb: they shift with the sensor, the season and the processing.';
  const SHIFT = 'The values shift with the sensor, the season and the processing.';
  const VIEWS = [['label', 4]];                 // index.html, step 5 "Classes and views" (and the labelling screen)
  const DESIGN = [['sample', 3]];               // sample.html, step 4 "Design"
  const TEXTS = {
    /* the work folder (js/workfolder.js): on the start page, and behind the button in the header of every page */
    workfolder: { title: 'Work folder', where: [['label', 0], ['label', 5], ['sample', 0], ['sample', 5], ['compare', 0], ['compare', 5]], lines: [
      'One folder on your computer for one assessment. The page makes its subfolders, with a guide in each (.md and PDF), offers the files it finds there where a step asks for one, and saves every result in its place.',
      'A file that is already there is never changed: a result made again with other contents is saved beside it with a number (sample_2.csv). The start page also has the empty folder as a zip.',
      'The browser asks once in a visit to let the page read and save there (Edge and Chrome; other browsers save to your downloads). Nothing is uploaded, and without a work folder everything works as before.',
      'Each folder keeps its own work. With another folder the pages start clean, and what was open waits with its folder: choose that folder again and press Continue.'] },
    /* the assistant of the AI panel (js/ai_chat.js) */
    assistant: { title: 'The assistant', where: [], lines: [
      'It explains the page, and it can work on it: fill fields, press buttons, write a class list, open files of your work folder and go to another step. Filled fields have Undo.',
      'It asks with a card before it clears, replaces, downloads or saves something, sends a picture or opens another page. Nothing happens until you press the button on the card.',
      'It cannot label a point, confirm the class mapping, accept warnings, start an AI labelling run or delete files. It shows you where those buttons are, waits, and goes on when you have pressed them.',
      'It sees which buttons you press, not what you type. A search for imagery sends your study area to the image catalogue. While you label, it is a separate conversation that knows nothing of the map or the plan.'] },
    /* Share (js/share.js): step 6 of the labelling project */
    share: { title: 'Share this project', where: [['label', 0], ['label', 5]], lines: [
      'With a satellite image found in the app, or an image at a public address, you send one link that holds everything. The interpreter\'s page reads the image again and checks its pixels (at an address, a sample).',
      'With an image of your own you send a folder, with the image or with its name and checksum. Many points make a link too long: then you send a small file.',
      'A public GitHub repository can hold the project and an image of up to 100 MB. The link is then short, and everybody can see what is there.',
      'Interpreters get the settings, the classes and the points (ids and coordinates). Never the map class of a point, the sampling record or an API key. Nothing is sent to a server.'] },
    /* sample.html, step 4 */
    'design.u': { title: 'Expected accuracy U', where: DESIGN, lines: [
      'Your guess, before you measure, of the user\'s accuracy of each class: the share of the points of that map class that the map has right.',
      'Take it from an earlier assessment or a similar map. 0.85 is a common starting value.',
      'A lower value asks for more points (down to 0.5, where the formula asks for the most).'] },
    'design.se': { title: 'Target standard error of overall accuracy', where: DESIGN, lines: [
      'How precise the overall accuracy should be. Its 95 % confidence interval is about twice this value on each side: 0.01 gives about ± 2 percentage points.',
      'Half the error needs about four times the points.',
      'It sets n through the formula, unless you typed n yourself.'] },
    'design.n': { title: 'Number of points n', where: DESIGN, lines: [
      'The main points to draw, without the spare points.',
      'The formula gives it from the target standard error, the expected accuracies and the class shares. Type another number to use it instead.',
      'Fewer points than the formula give a larger standard error. With the compromise allocation, n also sets "at least … points per class".'] },
    'design.alloc': { title: 'Allocation', where: DESIGN, lines: [
      'How the n points are shared among the map classes. Changing it keeps n as it is, except with Custom.',
      'Small classes need enough points for their own accuracy; large classes weigh most in overall accuracy. The compromise allocation serves both.',
      'Custom: you type the points of each class, and n becomes their sum.'] },
    'design.minper': { title: 'At least … points per class', where: DESIGN, lines: [
      'The smallest number of points any class gets in the compromise allocation.',
      'By default it is n ÷ (2 × number of classes), at most 50, so it changes when n changes.',
      'Type a number to keep it. It can never be more than n ÷ number of classes.'] },

    /* index.html, step 2: the scale and offset of a file that states none (js/views.js, js/app.js) */
    'bands.values': { title: 'Scale and offset', where: [['label', 1]], lines: [
      'Satellite products store reflectance as whole numbers: reflectance = value × scale + offset. An index needs the reflectance, because the offset does not cancel in it.',
      'Take them from the documentation or the metadata of the product. Sentinel-2 L2A: 0.0001 and −0.1 from processing baseline 04.00 on, 0.0001 and 0 before. Landsat Collection 2 Level-2: 0.0000275 and −0.2.',
      'They go to the bands with a colour or infrared role. Leave them out when the values are reflectance already, or plain image values.'] },

    /* index.html: the views of step 5 and of the labelling screen (js/views.js makes an index from reflectance wherever the
       scale and offset of its bands are known, so the thresholds below fit) */
    'view.ndvi': { title: 'NDVI', where: VIEWS, formula: 'NDVI = (NIR − Red) / (NIR + Red)', math: ndMath('NDVI', 'NIR', 'Red'), lines: [
      'From −1 to 1. Below 0: water and snow (clouds near 0). 0 to 0.2: bare soil, rock or built-up land. 0.2 to 0.5: sparse or dry vegetation. Above 0.5: dense green vegetation.',
      'Used to tell vegetation from everything else, and how green and dense it is.', THRESH] },
    'view.ndre': { title: 'NDRE', where: VIEWS, formula: 'NDRE = (NIR − RedEdge) / (NIR + RedEdge)', math: ndMath('NDRE', 'NIR', 'RedEdge'), lines: [
      'From −1 to 1, lower than NDVI on the same plants; higher means more chlorophyll. The values depend on which red-edge band has the role RedEdge.',
      'Used for crops and dense canopies, where NDVI stops rising: NDRE still tells healthy from stressed plants.', SHIFT] },
    'view.gndvi': { title: 'GNDVI', where: VIEWS, formula: 'GNDVI = (NIR − Green) / (NIR + Green)', math: ndMath('GNDVI', 'NIR', 'Green'), lines: [
      'From −1 to 1. Read it like NDVI, with somewhat lower values for the same vegetation; water is below 0.',
      'Used for the chlorophyll content of crops and canopies, where NDVI stops rising.', THRESH] },
    'view.ndwi': { title: 'NDWI (water)', where: VIEWS, formula: 'NDWI = (Green − NIR) / (Green + NIR)', math: ndMath('NDWI', 'Green', 'NIR'), lines: [
      'From −1 to 1. Above 0: usually open water. Below 0: vegetation and dry soil. Built-up land can come out near 0 or above.',
      'Used to find open water, shorelines and flooded land. This is the water index of McFeeters (1996), not the moisture index that uses SWIR.', THRESH] },
    'view.nbr': { title: 'NBR (burn ratio)', where: VIEWS, formula: 'NBR = (NIR − SWIR2) / (NIR + SWIR2)', math: ndMath('NBR', 'NIR', 'SWIR2'), lines: [
      'From −1 to 1. Healthy vegetation is high, often above 0.4; fresh burns are low, near 0 or below.',
      'Used to map burnt areas and fire severity, best as the change between an image before and one after the fire.', THRESH] },
    'view.cir': { title: 'False colour (NIR, Red, Green)', where: VIEWS, lines: [
      'NIR is shown as red, Red as green and Green as blue.',
      'Healthy vegetation is red, the brighter the denser; water is dark; bare soil and built-up land show in greys, browns and cyan.',
      'Used to tell vegetation from other green surfaces, and kinds of vegetation apart.'] },
    'view.swir': { title: 'Short-wave false colour (SWIR2, NIR, Red)', where: VIEWS, lines: [
      'SWIR2 is shown as red, NIR as green and Red as blue.',
      'Vegetation is green; bare soil, rock and built-up land are pink to purple; fresh burns are red; water is very dark.',
      'Used for burnt areas, bare soil and moisture. It sees through thin haze better than true colour.'] },
    'view.thermal': { title: 'Thermal', where: VIEWS, lines: [
      'Heat given off by the surface: brighter is warmer. The value is that of the band in the file, for example a temperature (with its scale and offset, where the file states them).',
      'Used to tell water, shade, wet soil and roofs from their surroundings. The time of day changes it a lot.'] },
    'view.ndsm': { title: 'Height above ground (nDSM)', where: VIEWS, lines: [
      'Surface height minus ground height, in the unit of the file (usually metres): about 0 for ground, roads and water.',
      'Used to tell trees from grass and buildings from flat surfaces of the same colour.'] },
    'view.dem': { title: 'Elevation (DEM)', where: VIEWS, lines: [
      'Height of the surface, in the unit of the file (usually metres above sea level).',
      'Used for slopes, valleys and terraces. A surface model includes trees and buildings; a terrain model does not.'] },

    /* index.html, step 5 and the labelling screen: views changed at a point (js/columns.js), the reference column (js/refimagery.js) */
    'views.open': { title: 'Views while labelling', where: VIEWS, lines: [
      'The views ticked here are what every interpreter sees first. While labelling, × closes a column, + adds any other view the bands allow, and the arrow beside a name swaps the view. Six columns at most.',
      '− and + zoom from ×1/8 to ×128, in smaller steps above ×32. The columns and the zoom stay for the next points; "Reset" brings those of the project back. A view has the same colours for everybody.',
      'The labels file and the record keep which views were on screen at each point.',
      'An AI interpreter always gets the views of the project.'] },
    'views.esri': { title: 'Esri World Imagery', where: VIEWS, lines: [
      'High-resolution imagery of the same ground. It helps with buildings and roads in images of 10 to 30 m. It is of another date than your image, so not for crops, water or anything else that changes.',
      'The date is the capture date Esri states for the place of the point. The record keeps where it was on screen, with the dates. Where Esri has no closer imagery, the last one is enlarged and says so.',
      'It is on from the start for an image from "Find imagery"; untick it to leave it out. For an image of your own you tick it yourself.',
      'It needs the internet and sends the place of each point to Esri. An AI interpreter does not get it. Powered by Esri.'] }
  };
  /* sample.html, step 4: the usual targets, each with a word on what it means (the 95 % interval is about twice the error) */
  const SE_CHOICES = [
    { v: 0.01, t: 'precise, ± 2 percentage points' }, { v: 0.015, t: 'fairly precise, ± 3 percentage points' }, { v: 0.02, t: 'moderate, ± 4 percentage points' }, { v: 0.025, t: 'rough, ± 5 percentage points' }
  ];
  /* an index view of packed whole numbers whose scale and offset nothing states: js/views.js makes it from the values in
     the file, and the thresholds above are those of reflectance */
  const FILE_VALUES = 'In this image the index is made from the values in the file, which states no scale and offset, so these thresholds may not fit.';
  /* an index view made from reflectance whose offset lets a band go below 0 (js/views.js: a negative one counts as 0) */
  const BELOW_ZERO = 'Very dark water or shadow can have a reflectance below 0, which counts as 0 here: the index can then read 1 or −1, also over water.';
  /* the shell commands of "No overviews" */
  const CMD_WHERE = 'Run it in the OSGeo4W Shell of QGIS, or in a shell where GDAL is installed, in the folder of the file.';

  const text = (id) => { const T = TEXTS[id]; return T ? [T.title + (T.formula ? ': ' + T.formula : '')].concat(T.lines).join(' ') : ''; };
  const forStep = (page, step) => Object.keys(TEXTS).filter((id) => (TEXTS[id].where || []).some((w) => w[0] === page && w[1] === step)).map((id) => ({ id, title: TEXTS[id].title, text: text(id) }));

  /* ---------------- the button and the popover ---------------- */
  const POP = 'pvHelp';
  function btn(id, o) {
    const T = TEXTS[id]; if (!T) return '';
    o = o || {};
    return '<button type="button" class="ibtn" data-help="' + esc(id) + '"' + (o.more ? ' data-help-more="' + esc(o.more) + '"' : '') +
      ' aria-label="About ' + esc(o.label || T.title) + '" aria-expanded="false" aria-controls="' + POP + '">i</button>';
  }
  let pop = null, anchor = null, watch = null;
  function popEl() {
    if (pop && pop.isConnected) return pop;
    pop = document.createElement('div');
    pop.id = POP; pop.className = 'ipop'; pop.setAttribute('role', 'status'); pop.hidden = true;
    document.body.appendChild(pop);
    return pop;
  }
  function place() {
    if (!pop || !anchor) return;
    const W = document.documentElement.clientWidth || innerWidth, H = document.documentElement.clientHeight || innerHeight, gap = 8;
    pop.style.maxWidth = Math.min(340, W - 2 * gap) + 'px';
    const b = anchor.getBoundingClientRect(), r = pop.getBoundingClientRect();
    const x = Math.max(gap, Math.min(b.left - 10, W - r.width - gap));
    let y = b.bottom + 6;
    if (y + r.height > H - gap) y = b.top - 6 - r.height >= gap ? b.top - 6 - r.height : Math.max(gap, H - gap - r.height);
    pop.style.left = Math.round(x) + 'px'; pop.style.top = Math.round(y) + 'px';
  }
  function close(focusBack) {
    if (!anchor) return;
    const a = anchor; anchor = null;
    a.setAttribute('aria-expanded', 'false');
    if (pop) { pop.hidden = true; pop.innerHTML = ''; }
    if (watch) { watch.disconnect(); watch = null; }
    if (focusBack && a.isConnected) a.focus();
  }
  function open(b) {
    const id = b && b.dataset.help, T = TEXTS[id]; if (!T) return;
    if (anchor) close(false);
    const p = popEl(), more = b.dataset.helpMore;
    p.innerHTML = '<b class="ipop-t">' + esc(T.title) + '</b>' + (T.math ? '<div class="ipop-m">' + T.math + '</div>' : '') +
      T.lines.concat(more ? [more] : []).map((l) => '<p>' + esc(l) + '</p>').join('');
    p.hidden = false; anchor = b; b.setAttribute('aria-expanded', 'true');
    place();
    /* a page that draws the step anew takes the button away: the popover goes with it */
    if (window.MutationObserver) { watch = new MutationObserver(() => { if (anchor && !anchor.isConnected) close(false); }); watch.observe(document.body, { childList: true, subtree: true }); }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
      const t = e.target && e.target.closest ? e.target : null; if (!t) return;
      const b = t.closest('[data-help]');
      if (b) { e.preventDefault(); if (anchor === b) close(false); else open(b); return; }   // inside a <label>: the click does not tick its box
      const c = t.closest('[data-copy]');
      if (c) { e.preventDefault(); copyCmd(c); return; }
      if (anchor && pop && !pop.contains(t)) close(false);
    });
    document.addEventListener('keydown', (e) => {
      if (anchor && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    }, true);
    document.addEventListener('focusin', (e) => { if (anchor && e.target !== anchor && !(pop && pop.contains(e.target))) close(false); });
    window.addEventListener('scroll', () => { if (anchor) { if (anchor.isConnected) place(); else close(false); } }, true);
    window.addEventListener('resize', () => { if (anchor) place(); });
  }

  /* ---------------- commands to copy ---------------- */
  function cmd(cmds) {
    const list = (Array.isArray(cmds) ? cmds : [cmds]).filter(Boolean);
    if (!list.length) return '';
    return '<span class="pvmap-cmd pv-cmd">' + list.map((c) => '<span class="pv-cmdl"><code>' + esc(c) + '</code><button type="button" class="btn sm" data-copy aria-label="Copy the command">Copy</button></span>').join('') +
      '<span class="pv-where">' + esc(CMD_WHERE) + '</span></span>';
  }
  async function copy(t) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(t); return true; } } catch (e) { /* not allowed here: the old way below */ }
    try {
      const a = document.createElement('textarea');
      a.value = t; a.setAttribute('readonly', ''); a.style.position = 'fixed'; a.style.opacity = '0';
      document.body.appendChild(a); a.select();
      const ok = document.execCommand('copy'); a.remove(); return !!ok;
    } catch (e) { return false; }
  }
  async function copyCmd(b) {
    const c = b.parentElement && b.parentElement.querySelector('code'); if (!c) return;
    const ok = await copy(c.textContent);
    if (PV.toast) PV.toast(ok ? 'Command copied. Paste it in the shell.' : 'Copying is blocked here. Select the command and copy it.', 3500);
    if (ok) { b.classList.add('dl-ok'); clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove('dl-ok'), 3000); }
  }

  PV.help = { TEXTS, SE_CHOICES, CMD_WHERE, THRESH, M, FILE_VALUES, BELOW_ZERO, btn, open, close, text, forStep, cmd, copy, place, isOpen: () => !!anchor };
})();
