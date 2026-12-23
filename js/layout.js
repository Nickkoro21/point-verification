/* Point Verification: the three columns of the guided pages (the steps, the step, the checks). AGPL-3.0-or-later

   index.html (setup), sample.html and compare.html share one layout: the steps on the left, the step in the centre and
   the checks on the right. The centre takes all the room the side columns leave. The user can drag the two borders
   (mouse, or the arrow keys on the focused border), hide either side column and show it again. Widths and hidden
   columns are page preferences, kept in this browser:

     localStorage  pv1:layout:<page>    { l, r, lh, rh }   l, r: width of the steps and checks columns in percent of
                                                           the page; lh, rh: the column is hidden
   The page decides by the width of its setup area, not of the window, so the AI panel beside it counts too:
     1100 px and more   three columns, borders that move; the centre keeps at least 640 px, so that a table of the step
                        fits (the side columns give way first, down to their smallest width)
     760 to 1099 px     two columns: the steps on the left, the checks under the step (as before)
     under 760 px       one column (css/app.css)
   With the AI panel open beside the page, 700 px and more, the checks fold to their rail on the right instead of going
   under the step, where they would be out of sight; "Show the checks" on the rail puts them under the step.

   PV.layout.mount(page)          once per page, after the page drew its setup (index.html: 'label')
   PV.layout.state()              { l, r, lh, rh, narrow, fold }: the widths the user set, and what is hidden, narrow or folded now (for tests)
   PV.layout.tables(box)          puts the wide tables of a step in a frame of their own, which scrolls sideways when the
                                  centre is narrower than the table; the page calls it after it drew the step
   PV.layout.finish(done)         the "Finish" button of the last step: plain, with a check mark once the files of the
                                  step are saved (done). The page puts it in the foot of its last step
   PV.layout.markFinish(done)     the check mark of Finish and of the last step in the list, set in place */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const DEF = { l: 20, r: 22 };                             // percent: the steps about 20 %, the checks about 22 %
  const LIM = { l: [14, 30], r: [15, 32] };
  const FLOOR = { l: 170, r: 220 };                         // px: a narrow screen keeps the names of the steps and the checks readable
  const SIDES = 60;                                         // the two side columns together, at most: the centre keeps the rest
  const CENTRE = 640;                                       // px: the centre never gets less while there are three columns
  const NARROW = 1100, FOLD = 700, RAIL = 30, GUT = 9;
  const KEY = (page) => 'pv1:layout:' + page;
  const NAME = { l: 'steps', r: 'checks' };

  let page = '', setup = null, st = { l: DEF.l, r: DEF.r, lh: false, rh: false }, narrow = false;
  let fold = false, peek = false;                           // fold: the checks are on their rail beside the AI panel; peek: the user asked to see them

  function read(p) {
    const s = { l: DEF.l, r: DEF.r, lh: false, rh: false };
    try {
      const o = JSON.parse(localStorage.getItem(KEY(p)) || 'null');
      if (o && typeof o === 'object') {
        if (Number.isFinite(+o.l) && +o.l >= LIM.l[0] && +o.l <= LIM.l[1]) s.l = +o.l;
        if (Number.isFinite(+o.r) && +o.r >= LIM.r[0] && +o.r <= LIM.r[1]) s.r = +o.r;
        s.lh = o.lh === true; s.rh = o.rh === true;
      }
    } catch (e) { /* the defaults */ }
    return s;
  }
  function save() { try { localStorage.setItem(KEY(page), JSON.stringify({ l: +st.l.toFixed(1), r: +st.r.toFixed(1), lh: st.lh, rh: st.rh })); } catch (e) { /* kept for this visit only */ } }

  const clamp = (v, a) => Math.min(a[1], Math.max(a[0], v));
  const width = () => (setup ? setup.clientWidth : 0) || 1;
  const low = (side) => Math.max(LIM[side][0], (100 * FLOOR[side]) / width());
  /* the room of the two side columns together at this width, in percent */
  const room = () => Math.min(SIDES, (100 * (width() - (st.lh ? RAIL : GUT) - (st.rh ? RAIL : GUT) - CENTRE)) / width());
  /* the widths shown now: those the user set, and on a smaller window both a little less, so that the centre keeps its room */
  function shown() {
    const lo = { l: low('l'), r: low('r') };
    let l = st.lh ? 0 : clamp(st.l, [lo.l, Math.max(lo.l, LIM.l[1])]), r = st.rh ? 0 : clamp(st.r, [lo.r, Math.max(lo.r, LIM.r[1])]);
    const over = l + r - room();
    if (over > 0) {
      const gl = st.lh ? 0 : l - lo.l, gr = st.rh ? 0 : r - lo.r, f = gl + gr > 0 ? Math.min(1, over / (gl + gr)) : 0;
      l -= f * gl; r -= f * gr;
    }
    return { l, r };
  }
  /* the limits of a column at this width, in percent */
  function lim(side) {
    const now = shown(), lo = low(side), hi = Math.max(lo, Math.min(LIM[side][1], room() - (side === 'l' ? now.r : now.l)));
    return [lo, hi];
  }

  /* ---------------- drawing ---------------- */
  function apply() {
    if (!setup || !setup.clientWidth) return;               // the setup is not on screen (index.html: another screen is open)
    const was = narrow;
    const tiny = window.matchMedia && window.matchMedia('(max-width:760px)').matches;
    narrow = !tiny && width() < NARROW;
    const side = narrow && document.body.classList.contains('aiopen') && window.innerWidth >= NARROW && width() >= FOLD;
    if (!side) peek = false;
    fold = side && !peek;
    setup.classList.toggle('pv-narrow', narrow && !fold);
    setup.classList.toggle('pv-fold', fold);
    setup.classList.toggle('pv-lh', st.lh);
    setup.classList.toggle('pv-rh', st.rh || fold);
    const now = shown(), L = now.l, R = now.r;
    /* the side columns stay in view while the page scrolls; at the end of the page the footer takes the foot of the window,
       so they are never taller than the window less the footer (else their top would slide out of view) */
    const foot = document.querySelector('footer.app');
    document.documentElement.style.setProperty('--pv-foot', (foot ? Math.ceil(foot.getBoundingClientRect().height) : 0) + 'px');
    if (tiny) { setup.style.gridTemplateColumns = ''; setup.style.backgroundImage = ''; }
    else if (narrow) {
      setup.style.gridTemplateColumns = (st.lh ? '0px ' + RAIL + 'px' : '190px 0px') + ' minmax(0,1fr)' + (fold ? ' ' + RAIL + 'px 0px' : '');
      setup.style.backgroundImage = st.lh ? 'none' : 'linear-gradient(90deg,var(--white) 0 189px,var(--mist) 189px 190px,transparent 190px)';
    } else {
      setup.style.gridTemplateColumns = (st.lh ? '0px ' + RAIL + 'px' : L + '% ' + GUT + 'px') + ' minmax(0,1fr) ' + (st.rh ? RAIL + 'px 0px' : GUT + 'px ' + R + '%');
      /* the white of the side columns runs down the whole page, as far as the line in the middle of the gutter */
      const half = Math.floor(GUT / 2);
      setup.style.backgroundImage = [st.lh ? '' : 'linear-gradient(90deg,var(--white) 0 calc(' + L + '% + ' + half + 'px),transparent 0)',
        st.rh ? '' : 'linear-gradient(270deg,var(--white) 0 calc(' + R + '% + ' + (GUT - half - 1) + 'px),transparent 0)'].filter(Boolean).join(',') || 'none';   // 'none', not '': the page's own background shows again otherwise
    }
    ['l', 'r'].forEach((s) => {
      const sep = setup.querySelector('.pv-sep[data-side="' + s + '"]'); if (!sep) return;
      const a = lim(s), v = (s === 'l' ? L : R) || a[0];
      sep.setAttribute('aria-valuenow', String(Math.round(v)));
      sep.setAttribute('aria-valuemin', String(Math.round(a[0])));
      sep.setAttribute('aria-valuemax', String(Math.round(a[1])));
      sep.setAttribute('aria-valuetext', NAME[s] + ' column ' + Math.round(v) + ' % of the page');
    });
    if (narrow !== was) setTimeout(() => window.dispatchEvent(new Event('resize')), 0);   // two columns or three: a map in the centre fits its new width
  }

  /* ---------------- the pieces added to the page ---------------- */
  function gutter(side) {
    const g = document.createElement('div');
    g.className = 'pv-gut ' + side;
    g.innerHTML = '<div class="pv-sep" data-side="' + side + '" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize the ' + NAME[side] + ' column" title="Drag to resize. Double-click for the default width."></div>' +
      '<button type="button" class="pv-show" data-side="' + side + '" aria-label="Show the ' + NAME[side] + '" title="Show the ' + NAME[side] + '"><span class="pv-chev" aria-hidden="true">' + (side === 'l' ? '›' : '‹') + '</span><span class="pv-vt">' + (side === 'l' ? 'Steps' : 'Checks') + '</span></button>';
    return g;
  }
  function hideBtn(side) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'pv-hide ' + side; b.dataset.side = side;
    b.setAttribute('aria-label', 'Hide the ' + NAME[side]); b.title = 'Hide the ' + NAME[side];
    b.innerHTML = '<span aria-hidden="true">' + (side === 'l' ? '‹' : '›') + '</span>';
    return b;
  }
  function hide(side, on, focus) {
    if (side === 'r' && (fold || peek)) {                   // beside the AI panel: for now only, the user's own choice stays
      peek = !on; if (!on && st.rh) { st.rh = false; save(); }
      apply();
    } else { st[side + 'h'] = on; save(); apply(); }
    if (focus) { const t = setup.querySelector(on ? '.pv-show[data-side="' + side + '"]' : '.pv-hide[data-side="' + side + '"]'); if (t) t.focus(); }
    window.dispatchEvent(new Event('resize'));            // maps in the centre fit their new width
  }
  function set(side, v, keep) {
    const now = shown(), a = lim(side);
    if (!st.lh) st.l = now.l;                               // from the widths on screen: the other column stays where it is
    if (!st.rh) st.r = now.r;
    st[side] = clamp(v, a); apply();
    if (!keep) save();
  }

  function wire() {
    setup.addEventListener('click', (e) => {
      const h = e.target.closest('.pv-hide'); if (h && setup.contains(h)) { hide(h.dataset.side, true, true); return; }
      const s = e.target.closest('.pv-show'); if (s && setup.contains(s)) hide(s.dataset.side, false, true);
    });
    setup.querySelectorAll('.pv-sep').forEach((sep) => {
      const side = sep.dataset.side;
      let drag = false;
      const at = (x) => { const r = setup.getBoundingClientRect(); return side === 'l' ? (100 * (x - r.left)) / r.width : (100 * (r.right - x)) / r.width; };
      let x0 = 0, off = 0, moved = false;
      sep.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || narrow) return;
        e.preventDefault(); drag = true; x0 = e.clientX; off = at(x0) - shown()[side]; moved = false;   // off: where in the gutter it was taken, so the border does not jump
        try { sep.setPointerCapture(e.pointerId); } catch (x) { /* a synthetic pointer */ }
        document.body.classList.add('pv-dragging'); sep.focus({ preventScroll: true });
      });
      sep.addEventListener('pointermove', (e) => { if (!drag) return; if (Math.abs(e.clientX - x0) > 2) moved = true; if (moved) set(side, at(e.clientX) - off, true); });
      const end = () => { if (!drag) return; drag = false; document.body.classList.remove('pv-dragging'); save(); window.dispatchEvent(new Event('resize')); };
      sep.addEventListener('pointerup', end);
      sep.addEventListener('pointercancel', end);
      sep.addEventListener('lostpointercapture', end);
      /* a double-click without a move: the default width (the click count, as the pointer events cancel the mouse events) */
      sep.addEventListener('click', (e) => { if (e.detail >= 2 && !moved) { st[side] = DEF[side]; apply(); save(); window.dispatchEvent(new Event('resize')); } });
      sep.addEventListener('keydown', (e) => {
        const k = e.key, step = e.shiftKey ? 5 : 1, grow = side === 'l' ? 'ArrowRight' : 'ArrowLeft', shrink = side === 'l' ? 'ArrowLeft' : 'ArrowRight';
        const a = lim(side), cur = clamp(shown()[side], a);
        let v = null;
        if (k === grow) v = cur + step; else if (k === shrink) v = cur - step;
        else if (k === 'Home') v = a[0]; else if (k === 'End') v = a[1];
        else if (k === 'Enter') { e.preventDefault(); hide(side, true, true); return; }
        if (v == null) return;
        e.preventDefault(); set(side, v);
        window.dispatchEvent(new Event('resize'));
      });
    });
  }

  function mount(p) {
    if (setup || typeof document === 'undefined') return;
    const s = document.querySelector('#s-setup .setup');
    if (!s) return;
    const nav = s.querySelector('nav.steps'), aside = s.querySelector('aside.checks'), content = s.querySelector('.content');
    if (!nav || !aside || !content) return;
    page = p; setup = s; st = read(p);
    s.classList.add('pv-cols');
    s.insertBefore(gutter('l'), content);
    s.insertBefore(gutter('r'), aside);
    nav.appendChild(hideBtn('l'));
    aside.appendChild(hideBtn('r'));
    wire();
    apply();
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => apply()).observe(s);
    else window.addEventListener('resize', apply);
  }

  /* ---------------- wide tables of a step ---------------- */
  function tables(box) {
    if (!box) return;
    box.querySelectorAll('table.kv').forEach((t) => {
      if (t.parentElement.classList.contains('pv-tw')) return;
      const w = document.createElement('div'); w.className = 'pv-tw';
      t.parentNode.insertBefore(w, t); w.appendChild(t);
    });
  }

  /* ---------------- "Finish" on the last step ---------------- */
  const finish = (done) => '<button type="button" class="btn fin' + (done ? ' ok' : '') + '" id="fin"' + (done ? ' aria-label="Finish: the files of this step are saved. Go to the start page."' : ' aria-label="Finish: go to the start page."') + '>Finish</button>';
  function markFinish(done) {
    const b = document.getElementById('fin');
    if (b) { b.classList.toggle('ok', !!done); b.setAttribute('aria-label', done ? 'Finish: the files of this step are saved. Go to the start page.' : 'Finish: go to the start page.'); }
    const last = document.querySelector('#stepList li:last-child button');
    if (last) last.classList.toggle('fin', !!done);
  }

  PV.layout = { mount, tables, finish, markFinish, apply, DEF, LIM, CENTRE, NARROW, state: () => Object.assign({ narrow, fold }, st), _key: KEY };
})();
