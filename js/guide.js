/* Point Verification: step guidance (status tags and the "What goes here" box). AGPL-3.0-or-later

   Works on any page that loads css/app.css and this file. Everything is returned as an HTML string, so a page
   that builds its steps with innerHTML can drop the pieces in; clicks are handled here by one listener on the
   document, so nothing has to be wired again after a re-render. All text given to these functions is escaped.

   Status of a step (one per step):
     'required'  Required: the next stage cannot start without it.
     'check'     Check: filled in automatically; review it.
     'optional'  Optional: can be skipped.

   PV.guide.tag(status, {skipped})            the small status tag, e.g. <span class="gtag req">Required</span>
   PV.guide.stepLabel(name, status, opts)     contents of a step-list button: the name with its tag under it.
                                              opts: {skipped: bool, extra: 'short text next to the tag'}
   PV.guide.legend()                          one small block that says what the three tags mean (for the step list)
   PV.guide.box(spec)                         the "What goes here" box that opens a step body. spec:
       page      short id of the page ('label', 'compare', 'sample'); collapse and skip state are kept per page
       step      id of the step on that page (number or string)
       name      name of the step (used in the checks ledger when the step is skipped)
       status    'required' | 'check' | 'optional'
       shut      true: drawn closed this time, whatever the user chose (a saved session waits for its files: the
                 button that opens them comes first)
       purpose   one sentence: what the step is for
       accepts   "Accepted files": string or list, e.g. ['GeoTIFF (.tif, .tiff)']
       needs     "The file needs": string or list, the minimum content
       todo      "What to do": string or list, for steps that take no file
       tryWith   "Try it with": list of demo file names in demo/ (shown as download links),
                 or of {file, note} to add a few words after the name
       gives     "You get": string or list, what the step writes
       limits    "Good to know": string or list of practical limits
     An optional step gets a "Skip this step" button (and "Undo skip" once skipped).
   PV.guide.onSkip(fn)                        fn(page, step, skipped) runs after the user skips or un-skips a step;
                                              re-render the step list and the checks there, and move on if you like
   PV.guide.isSkipped(page, step)             true or false
   PV.guide.setSkipped(page, step, on, name)  set it from code (does not call the onSkip functions)
   PV.guide.skipped(page)                     [{step, name}] of the skipped steps
   PV.guide.ledger(page)                      [{g, st, t, d}] lines for the checks ledger, one per skipped step
                                              (st is 'pass': a skipped optional step never blocks)
   PV.guide.clearSkipped(page)                forget the skipped steps of a page (a new project)
   PV.guide.isCollapsed(page) / setCollapsed(page, on)   the box is open or closed; remembered in localStorage
   PV.guide.history(opts)                     Back and Forward of the browser move between the steps (#step-1 ...);
                                              call once per page, see the comment above the function

   Skipped steps are kept in memory for the page load only: what a skip means belongs to the page. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const esc = PV.esc || ((s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));

  const TAGS = {
    required: { cls: 'req', text: 'Required', means: 'the next stage cannot start without it' },
    check: { cls: 'chk', text: 'Check', means: 'filled in automatically; review it' },
    optional: { cls: 'opt', text: 'Optional', means: 'can be skipped' }
  };
  const list = (v) => (v == null || v === '' ? [] : Array.isArray(v) ? v : [v]);

  /* ---- state ---- */
  const skippedBy = {};                      // page -> Map(step -> name)
  const handlers = [];
  const pageMap = (page) => (skippedBy[page] = skippedBy[page] || new Map());
  const isSkipped = (page, step) => pageMap(page).has(String(step));
  function setSkipped(page, step, on, name) { if (on) pageMap(page).set(String(step), name || ''); else pageMap(page).delete(String(step)); }
  const skipped = (page) => Array.from(pageMap(page), ([step, name]) => ({ step, name }));
  const clearSkipped = (page) => pageMap(page).clear();
  const ledger = (page) => skipped(page).map((s) => ({ g: 'Skipped', st: 'pass', t: (s.name || 'Step ' + s.step) + ' skipped', d: 'Optional step, skipped by you. Open it again to undo.' }));

  const KEY = (page) => 'pv1:guide:' + page + ':collapsed';
  const mem = {};                            // used when localStorage is not available
  function isCollapsed(page) { try { return localStorage.getItem(KEY(page)) === '1'; } catch (e) { return !!mem[page]; } }
  function setCollapsed(page, on) {
    mem[page] = !!on;
    try { if (on) localStorage.setItem(KEY(page), '1'); else localStorage.removeItem(KEY(page)); } catch (e) { /* kept in memory only */ }
  }

  /* ---- pieces ---- */
  function tag(status, opts) {
    if (opts && opts.skipped) return '<span class="gtag skp">Skipped</span>';
    const T = TAGS[status]; if (!T) return '';
    return '<span class="gtag ' + T.cls + '" title="' + esc(T.text + ': ' + T.means) + '">' + T.text + '</span>';
  }
  function stepLabel(name, status, opts) {
    opts = opts || {};
    return '<span class="gstep"><span class="gstep-n">' + esc(name) + '</span><span class="gstep-t">' + tag(status, opts) +
      (opts.extra ? '<span class="gstep-x">' + esc(opts.extra) + '</span>' : '') + '</span></span>';
  }
  function legend() {
    return '<div class="glegend">' + Object.keys(TAGS).map((k) => '<div>' + tag(k) + '<span>' + esc(TAGS[k].means) + '</span></div>').join('') + '</div>';
  }
  /* a row of the box; short things (formats, demo files) run on one line, sentences become a list */
  const row = (label, items, cls, sep) => {
    items = list(items);
    if (!items.length) return '';
    return '<dt>' + label + '</dt><dd' + (cls ? ' class="' + cls + '"' : '') + '>' + (items.length === 1 ? items[0] : sep ? items.map((i) => '<span class="gitem">' + i + '</span>').join(sep) : '<ul>' + items.map((i) => '<li>' + i + '</li>').join('') + '</ul>') + '</dd>';
  };
  function demoLink(t) {
    const f = typeof t === 'string' ? t : t.file, note = typeof t === 'string' ? '' : t.note;
    /* a new tab, so a browser that shows the file instead of saving it does not leave the page */
    return '<a href="demo/' + encodeURI(f) + '" download target="_blank" rel="noopener" title="Save this demo file, then open it here">demo/' + esc(f) + '</a>' + (note ? ' <span class="gnote">(' + esc(note) + ')</span>' : '');
  }
  function box(spec) {
    const page = spec.page || 'page', step = String(spec.step), sk = isSkipped(page, step), shut = spec.shut === true || isCollapsed(page);
    const optional = spec.status === 'optional';
    let h = '<section class="gbox' + (shut ? ' shut' : '') + (sk ? ' skipped' : '') + '" data-guide-page="' + esc(page) + '" data-guide-step="' + esc(step) + '" data-guide-name="' + esc(spec.name || '') + '">' +
      '<div class="gbox-h"><button type="button" class="gbox-t" data-guide-toggle aria-expanded="' + (shut ? 'false' : 'true') + '"><span class="gcar" aria-hidden="true"></span><b>What goes here</b></button>' +
      tag(spec.status, { skipped: sk }) + '<span class="gbox-p">' + esc(spec.purpose || '') + '</span></div>' +
      '<div class="gbox-b"><dl>' +
      row('Accepted files', list(spec.accepts).map(esc), 'gacc', '; ') +
      row('The file needs', list(spec.needs).map(esc)) +
      row('What to do', list(spec.todo).map(esc)) +
      row('Try it with', list(spec.tryWith).map(demoLink), 'gtry', ', ') +
      row('You get', list(spec.gives).map(esc)) +
      row('Good to know', list(spec.limits).map(esc)) +
      '</dl>';
    if (optional) {
      h += '<div class="gbox-s"><button type="button" class="btn sm" data-guide-skip>' + (sk ? 'Undo skip' : 'Skip this step') + '</button>' +
        '<span class="muted">' + (sk ? 'This step is marked as skipped.' : 'This step is not needed for the next stage.') + '</span></div>';
    }
    return h + '</div></section>';
  }

  /* ---- clicks ---- */
  if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
      const t = e.target && e.target.closest ? e.target.closest('[data-guide-toggle],[data-guide-skip]') : null;
      if (!t) return;
      const bx = t.closest('.gbox'); if (!bx) return;
      const page = bx.dataset.guidePage, step = bx.dataset.guideStep;
      if (t.hasAttribute('data-guide-toggle')) {
        const shut = !bx.classList.contains('shut');
        setCollapsed(page, shut);
        document.querySelectorAll('.gbox').forEach((b) => {
          if (b.dataset.guidePage !== page) return;
          b.classList.toggle('shut', shut);
          const tb = b.querySelector('[data-guide-toggle]'); if (tb) tb.setAttribute('aria-expanded', shut ? 'false' : 'true');
        });
        return;
      }
      const on = !isSkipped(page, step);
      setSkipped(page, step, on, bx.dataset.guideName);
      /* update this box in place, for pages that do not re-render */
      bx.classList.toggle('skipped', on);
      t.textContent = on ? 'Undo skip' : 'Skip this step';
      const m = bx.querySelector('.gbox-s .muted'); if (m) m.textContent = on ? 'This step is marked as skipped.' : 'This step is not needed for the next stage.';
      const tg = bx.querySelector('.gbox-h .gtag'); if (tg) tg.outerHTML = tag('optional', { skipped: on });
      handlers.slice().forEach((fn) => { try { fn(page, /^\d+$/.test(step) ? +step : step, on); } catch (err) { console.error(err); } });
    });
  }

  /* ---- Back and Forward of the browser move between the steps ----
     PV.guide.history(opts), once per page after its first render. The page renders as before; this watches which
     step button in #stepList has the class "cur" and which .screen is on, and writes every new place as a history
     entry with a hash: #step-1 ... #step-6, and on index.html also #label and #done (the start screen has no hash).
     Back and Forward then click that step button, or call opts.go(screen) for another screen. Nothing is reloaded,
     so files that are open stay open.
       opts.go(name)      shows a screen of the page ('start', 'setup', 'label', 'done'); only for pages with screens
       opts.allow(name)   false when that screen cannot be shown now (labelling before the checks pass)
       opts.hash(name)    the hash of a screen that has its own (a shared project, js/share.js), else null
     A hash that names an element (index.html#prepare) is left alone, and a <details> with that id is opened. */
  let tracking = false;
  function track(opts) {
    if (tracking || typeof window === 'undefined' || !window.history || !window.history.pushState || !window.MutationObserver) return;
    tracking = true;
    opts = opts || {};
    const H = window.history, multi = document.querySelectorAll('.screen').length > 1;
    function here() {
      const on = document.querySelector('.screen.on');
      const scr = multi && on ? on.id.replace(/^s-/, '') : 'setup';
      if (scr !== 'setup') return scr;
      const cur = document.querySelector('#stepList button.cur[data-step]');
      return cur ? 'step-' + (+cur.dataset.step + 1) : 'setup';
    }
    const base = () => location.href.split('#')[0];
    const urlOf = (p) => { const own = opts.hash && opts.hash(p); return base() + (own ? '#' + own : p === 'start' ? '' : '#' + p); };
    const parse = (hash) => {
      const h = String(hash || '').replace(/^#/, '');
      if (!h) return multi ? 'start' : 'step-1';
      return /^step-\d+$/.test(h) || (multi && /^(start|setup|label|done)$/.test(h)) ? h : null;
    };
    const write = (p, push) => { try { H[push ? 'pushState' : 'replaceState']({ pv: p }, '', urlOf(p)); } catch (e) { /* some file:// setups refuse: Back then leaves the page */ } };
    try { H.scrollRestoration = 'manual'; } catch (e) { /* older browsers */ }
    let last = here();
    const anchor = location.hash && !parse(location.hash) ? document.getElementById(location.hash.slice(1)) : null;
    if (anchor) { if (anchor.tagName === 'DETAILS') { anchor.open = true; anchor.scrollIntoView(); } try { H.replaceState({ pv: last }, '', location.href); } catch (e) { /* see write */ } }
    else write(last, false);
    const seen = () => { const p = here(); if (p !== last) { last = p; const own = opts.hash && opts.hash(p); write(p, !(own && location.hash === '#' + own)); } };      // a pasted link is a place in the history already
    const obs = new MutationObserver(seen);
    const watch = () => {
      const sl = document.getElementById('stepList'); if (sl) obs.observe(sl, { childList: true });
      document.querySelectorAll('.screen').forEach((s) => obs.observe(s, { attributes: true, attributeFilter: ['class'] }));
    };
    watch();
    function apply(target) {
      const m = /^step-(\d+)$/.exec(target), scr = m ? 'setup' : target;
      const ok = (s) => !opts.allow || opts.allow(s);
      if (multi && opts.go && scr !== here().replace(/^step-\d+$/, 'setup') && ok(scr)) opts.go(scr);
      if (m) {
        const b = document.querySelector('#stepList button[data-step="' + (+m[1] - 1) + '"]');
        if (b && !b.classList.contains('cur') && !b.disabled && here() !== 'start') b.click();
      }
      obs.takeRecords();                                   // these changes are not new places
      last = here();
      if (last !== target) write(last, false);             // could not go there: the entry shows where we are
      window.scrollTo(0, 0);
    }
    window.addEventListener('popstate', (e) => {
      const t = (e.state && e.state.pv) || parse(location.hash);
      if (!t) {                                            // a jump to an anchor in the page
        const a = document.getElementById(location.hash.slice(1)); if (a && a.tagName === 'DETAILS') a.open = true;
        return;
      }
      if (t !== here()) apply(t);
    });
  }

  PV.guide = {
    TAGS, tag, stepLabel, legend, box, ledger, history: track,
    onSkip: (fn) => { if (typeof fn === 'function') handlers.push(fn); },
    isSkipped, setSkipped, skipped, clearSkipped, isCollapsed, setCollapsed
  };
})();
