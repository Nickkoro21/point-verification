/* Point Verification: the accuracy report as Markdown. AGPL-3.0-or-later

   For a language model, or for reading and searching the report as plain text. The HTML report holds its fonts, its logo and
   the picture of the map inside, which is most of its size and says nothing to a reader of text.
   The text is taken from the finished HTML report (js/report.js), so the two always say the same: headings, paragraphs,
   lists and every table. Left out are the running heads, the pictures and the words that explain their colours; a line stands
   where each picture was. What a page of the report repeats in its head (synthetic labels, draft, incomplete) stands under
   every main heading here, because a tool may take a report apart and hand on one part alone.

   PV.reportMd(html, meta) -> text. meta: that of the report model (kind, identity, draft, incomplete, synthetic, credit, stampText) */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const DROP = 'style, script, .wm, .pgm, .runhead, .runfoot, .band, .brand, .inks, .fnorth, .fpts, .bar';
  const BLOCK = /^(P|DIV|SECTION|FIGURE|TABLE|UL|OL|H[1-6])$/;
  const flat = (t) => String(t).replace(/[\s\u00a0]+/g, ' ');
  const safe = (t) => flat(t).replace(/([\\`*<])/g, '\\$1');      // the text of a file or a class name never becomes a mark of Markdown
  const cls = (e, c) => e.classList && e.classList.contains(c);

  /* the words of an element on one line */
  function line(el) {
    let s = '';
    for (const n of el.childNodes) {
      if (n.nodeType === 3) s += safe(n.nodeValue);
      else if (n.nodeType !== 1) continue;
      else if (n.tagName === 'BR') s += ' ';
      else if (n.tagName === 'SVG' || n.tagName === 'svg') continue;
      else {
        const t = line(n), b = t.trim();
        s += n.tagName === 'B' && b ? t.replace(b, () => '**' + b + '**') : BLOCK.test(n.tagName) ? ' ' + t + ' ' : t;
      }
    }
    return flat(s);
  }
  const text = (el) => line(el).trim();
  const bare = (el) => text(el).replace(/\*\*/g, '');

  /* a table: one row of names, then the rows. Two columns of the same name are told apart by the column before them, as
     the confidence of each interpreter. A list of names and values (no head) is written as a list */
  function table(t) {
    const row = (r) => { const out = []; for (const c of r.cells) { out.push(text(c).replace(/\|/g, '\\|')); for (let i = 1; i < c.colSpan; i++) out.push(''); } return out; };
    const head = t.tHead && t.tHead.rows.length ? Array.from(t.tHead.rows, row) : null, body = Array.from(t.tBodies).reduce((a, b) => a.concat(Array.from(b.rows, row)), []);
    if (!head) return body.map((r) => '- ' + r[0] + ': ' + r.slice(1).filter(Boolean).join(', ').replace(/\\\|/g, '|')).join('\n');
    const n = Math.max.apply(null, head.concat(body).map((r) => r.length)), names = [];
    for (let i = 0; i < n; i++) names.push(head.map((r) => (r[i] || '').replace(/\*\*/g, '')).filter(Boolean).join(', '));
    const named = names.map((x, i) => (x && names.filter((y) => y === x).length > 1 && i && names[i - 1] !== x ? x + ' (' + names[i - 1] + ')' : x));
    const put = (r) => '| ' + Array.from({ length: n }, (v, i) => r[i] || '').join(' | ') + ' |';
    return [put(named), '|' + ' --- |'.repeat(n)].concat(body.map(put)).join('\n');
  }
  /* a label and what stands under it */
  function labelled(el) {
    const l = el.querySelector(':scope > .lab'), name = bare(l); l.remove();
    const key = el.querySelector(':scope > .fkey'), v = el.querySelector(':scope > .v');
    const val = key ? Array.from(key.children, text).join('; ') : Array.from(el.childNodes).map((n) => (n.nodeType === 3 ? safe(n.nodeValue) : bare(n)).trim()).filter(Boolean).join(v ? ' (' : '. ') + (v && el.children.length > 1 ? ')' : '');
    return val ? '- ' + name + ': ' + val : '';
  }

  PV.reportMd = function (html, meta) {
    const doc = new DOMParser().parseFromString(html, 'text/html'), out = [], m = meta || {};      // nothing in it runs or loads
    doc.querySelectorAll(DROP).forEach((e) => e.remove());
    const inc = m.incomplete && m.incomplete.length, state = [m.synthetic ? 'Synthetic labels, for testing. Not a real accuracy assessment.' : '', inc ? 'Incomplete: the labelling is not finished.' : m.draft ? 'Draft: warnings of the checks have not been accepted.' : ''].filter(Boolean).join(' ');
    const add = (t) => { if (t) out.push(t); };
    const walk = (el) => {
      for (const n of Array.from(el.childNodes)) {
        if (n.nodeType === 3) { add(safe(n.nodeValue).trim()); continue; }
        if (n.nodeType !== 1) continue;
        const T = n.tagName.toUpperCase();
        if (/^H[1-6]$/.test(T)) { add('#'.repeat(+T[1]) + ' ' + bare(n)); if (T === 'H2' && state) add('*' + state + '*'); }
        else if (T === 'TABLE') add(table(n));
        else if (T === 'UL' || T === 'OL') add(Array.from(n.children, (li, i) => (T === 'OL' ? i + 1 + '. ' : '- ') + text(li)).join('\n'));
        else if (T === 'SVG') { const a = n.getAttribute('aria-label'); add(a ? '[Chart, not in this file: ' + safe(a) + '. Its numbers are in the tables.]' : ''); }
        else if (T === 'FIGURE') add('[Picture, not in this file: ' + Array.from(n.querySelectorAll('.fp-t, .fp-c'), bare).join('. ') + '.]');
        else if (cls(n, 'axis')) add(text(n).replace(/ Shading: .*$/, ''));
        else if (cls(n, 'state')) add('> ' + text(n));
        else if (cls(n, 'facts') || cls(n, 'tiles') || cls(n, 'fstrip')) add(Array.from(n.children).filter((c) => c.querySelector(':scope > .lab')).map(labelled).filter(Boolean).join('\n'));
        else if (T === 'P' || !Array.from(n.querySelectorAll('*')).some((c) => BLOCK.test(c.tagName) || /^svg$/i.test(c.tagName))) add(text(n));
        else walk(n);
      }
    };
    walk(doc.body);
    /* the title first, then what the file is and its state */
    const h = out.findIndex((t) => /^# /.test(t)), title = h < 0 ? '# Accuracy assessment report' : out.splice(h, 1)[0];
    const k = out.indexOf(safe(m.kind || 'Accuracy assessment report')); if (k >= 0) out.splice(k, 1);
    const top = [title, 'Accuracy assessment report, as text. It says the same as the HTML report made with it, without the pictures. All accuracy values are in per cent unless a line says otherwise.', state ? '**' + state + '**' : '', 'Generated ' + safe(m.stampText || '') + ' by ' + safe(m.credit || 'Point Verification') + '.'];
    return top.concat(out).filter(Boolean).join('\n\n') + '\n';
  };
})();
