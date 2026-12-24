// Point Verification: builds what the work folder is made with, from the Markdown texts in workfolder/. AGPL-3.0-or-later
// Usage: node tools/make_workfolder.js           after a change of a text in workfolder/coordinator or workfolder/interpreter
//        node tools/make_workfolder.js --all     makes every PDF again, also those whose text did not change
//        node tools/make_workfolder.js --check   writes nothing: says whether everything below still matches the texts (exit code 1 when not)
// It needs pandoc 3, Edge or Chrome, and puppeteer-core (npm install puppeteer-core); --check needs Node.js only.
//
//   workfolder/<coordinator|interpreter>/**/*.md    the texts, written by hand: the only source
//   workfolder/<coordinator|interpreter>/**/*.pdf   the same words as PDF, beside each text (A4, the colours and the type of the app)
//   workfolder/point_verification_*.zip             the ready folders, for a browser that cannot give a page a folder
//   workfolder/manifest.json                        the checksum of every text, of the look, and of every PDF made from them
//   js/workfolder_pack.js                           all of it as one script, which js/workfolder.js loads when it makes a folder: a page
//                                                   opened from the disk cannot fetch a file
//
// A PDF is made again only when its text or the look changed, so an unchanged file stays the same byte for byte.
// The first line of a text is how the page knows a file as its own (js/workfolder.js): do not change it without need.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..'), DIR = path.join(ROOT, 'workfolder'), PACK = path.join(ROOT, 'js', 'workfolder_pack.js'), MANIFEST = path.join(DIR, 'manifest.json');
const ROLES = {
  coord: { dir: 'coordinator', zip: 'point_verification_work_folder.zip', texts: ['README', 'CHECKLIST', 'map/README', 'images/README', 'project/README', 'sample/README', 'labels/README', 'report/README'] },
  interp: { dir: 'interpreter', zip: 'point_verification_labelling_folder.zip', texts: ['README', 'CHECKLIST', 'images/README', 'project/README', 'labels/README'] }
};
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const CHECK = process.argv.includes('--check'), ALL = process.argv.includes('--all');

/* ---------------- the look of a PDF ---------------- */
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif';
const CSS = `
*{box-sizing:border-box}
body{margin:0;font-family:${FONT};font-size:10.5pt;line-height:1.45;color:#192a3d}
.top{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #9fb0c0;padding-bottom:8px;margin-bottom:16px}
.top b{font-size:15pt;color:#000}
.top img{height:34px}
h1{font-size:18pt;line-height:1.2;margin:0 0 10px;font-weight:700}
h2{font-size:12.5pt;line-height:1.25;margin:16px 0 6px;font-weight:650;color:#0f45c6;break-after:avoid}
p{margin:0 0 7px}
ul,ol{margin:0 0 8px;padding-left:20px}
li{margin:0 0 4px;break-inside:avoid}
a{color:#0f45c6}
code{font-family:Consolas,ui-monospace,monospace;font-size:9.6pt;color:#000;white-space:nowrap}
p:has(+ul),p:has(+ol){break-after:avoid}
table{border-collapse:collapse;width:100%;margin:4px 0 10px}
th,td{border:1px solid #9fb0c0;padding:4px 8px;text-align:left;vertical-align:top}
th{background:#f2f5f7;font-weight:650}
tr{break-inside:avoid}
.task-list{list-style:none;padding-left:0}
.task-list li{padding-left:24px;margin-bottom:6px}
.box{display:inline-block;width:13px;height:13px;margin:0 11px 0 -24px;vertical-align:-2px;border:1.3px solid #192a3d;border-radius:2px}
.files{display:block;color:#3A4F66;font-size:9.8pt}
`;
const wrap = (body, title, logo) => '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' + CSS + '</style></head><body>' +
  '<div class="top"><b>Point Verification</b><img alt="Remote Sensing and GIS research group, Department of Geography, University of the Aegean" src="data:image/png;base64,' + logo + '"></div>' + body + '</body></html>';
/* the boxes of a checklist as squares that print, and the line "Files:" or "Saved:" of an item on a line of its own */
const shape = (html) => html.replace(/<input type="checkbox"[^>]*>/g, '<span class="box"></span>').replace(/<\/?label>/g, '').replace(/\n(Files|Saved): ([^\n]*?)(<\/li>|\n)/g, '\n<span class="files">$1: $2</span>$3');
const FOOT = '<div style="width:100%;padding:0 16mm;display:flex;justify-content:space-between;font:8pt \'Segoe UI\',Helvetica,Arial,sans-serif;color:#3A4F66"><span class="title"></span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>';
const LOGO = () => fs.readFileSync(path.join(ROOT, 'assets', 'rsgis_logo.png'));
const LOOK = () => sha(CSS + wrap('', '', '') + shape.toString() + FOOT + sha(LOGO()));

/* ---------------- zip: files stored as they are (the PDFs are compressed inside), so the same files always give the same bytes ---------------- */
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const parts = [], dir = [], date = ((2026 - 1980) << 9) | (12 << 5) | 24;      // one fixed day, so the file changes only with its content
  let at = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name), h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(date, 8); h.writeUInt32LE(crc32(data), 10); h.writeUInt32LE(data.length, 14); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(n.length, 22);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10);
    parts.push(Buffer.from('PK\x03\x04'), h, n, data);
    dir.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), h, tail, n);
    at += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(dir), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1'); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat(parts.concat(cd, end));
}

/* ---------------- all of it ---------------- */
const mdOf = (r, t) => path.join(DIR, ROLES[r].dir, t + '.md'), pdfOf = (r, t) => path.join(DIR, ROLES[r].dir, t + '.pdf');
const textOf = (r, t) => fs.readFileSync(mdOf(r, t), 'utf8').replace(/\r\n/g, '\n');
const each = (fn) => Object.keys(ROLES).forEach((r) => ROLES[r].texts.forEach((t) => fn(r, t, ROLES[r].dir + '/' + t)));
function pack() {
  const o = {};
  each((r, t) => { (o[r] = o[r] || {})[t] = { md: textOf(r, t), pdf: fs.readFileSync(pdfOf(r, t)).toString('base64') }; });
  const ascii = (s) => s.replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  return ['/* Point Verification: the texts a work folder is made with (README and CHECKLIST, as Markdown and as PDF). AGPL-3.0-or-later',
    '   Made by tools/make_workfolder.js from the texts in workfolder/. Do not edit by hand. js/workfolder.js loads it when it makes a folder. */',
    '(window.PV = window.PV || {}).workfolderPack = {'].concat(Object.keys(o).map((r, i, l) => ' ' + r + ': {\n' + Object.keys(o[r]).map((t) => '  ' + JSON.stringify(t) + ': ' + ascii(JSON.stringify(o[r][t]))).join(',\n') + '\n }' + (i < l.length - 1 ? ',' : '')), ['};', '']).join('\n');
}
const zipOf = (r) => zip([].concat(...ROLES[r].texts.map((t) => [[t + '.md', Buffer.from(textOf(r, t))], [t + '.pdf', fs.readFileSync(pdfOf(r, t))]])));
const readManifest = () => { try { return JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); } catch (e) { return { look: '', files: {} }; } };
const have = (f) => (fs.existsSync(f) ? fs.readFileSync(f) : Buffer.alloc(0));

/* what no longer matches, in words; empty when all is well */
function check() {
  const M = readManifest(), bad = [];
  if (M.look !== LOOK()) bad.push('the look of the PDFs changed after they were made');
  each((r, t, k) => {
    const m = M.files[k];
    if (!m || m.md !== sha(textOf(r, t))) bad.push(k + '.md changed after its PDF was made');
    if (!m || m.pdf !== sha(have(pdfOf(r, t)))) bad.push(k + '.pdf is not the one made from its text');
  });
  if (!bad.length) {
    if (have(PACK).toString('utf8').replace(/\r\n/g, '\n') !== pack()) bad.push('js/workfolder_pack.js does not hold these files');
    for (const r of Object.keys(ROLES)) if (!have(path.join(DIR, ROLES[r].zip)).equals(zipOf(r))) bad.push('workfolder/' + ROLES[r].zip + ' does not hold these files');
  }
  return bad;
}
async function build() {
  const M = readManifest(), look = LOOK(), N = { made_by: 'tools/make_workfolder.js', look, files: {} }, logo = LOGO().toString('base64'), todo = [];
  each((r, t, k) => { const m = M.files[k], md = sha(textOf(r, t)); N.files[k] = { md, pdf: m ? m.pdf : '' }; if (ALL || M.look !== look || !m || m.md !== md || m.pdf !== sha(have(pdfOf(r, t)))) todo.push([r, t, k]); });
  if (todo.length) {
    const browser = await require('puppeteer-core').launch({ executablePath: process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: 'new' });
    try {
      const page = await browser.newPage(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pv_workfolder_'));
      for (const [r, t, k] of todo) {
        const text = textOf(r, t), src = path.join(tmp, 'text.md'); fs.writeFileSync(src, text);
        const html = execFileSync('pandoc', ['-f', 'gfm', '-t', 'html5', '--wrap=preserve', src], { encoding: 'utf8' }).replace(/\r\n/g, '\n');
        await page.setContent(wrap(shape(html), /^# (.+)$/m.exec(text)[1], logo), { waitUntil: 'load' });
        const pdf = Buffer.from(await page.pdf({ format: 'A4', printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: FOOT, margin: { top: '12mm', bottom: '15mm', left: '16mm', right: '16mm' } }));
        fs.writeFileSync(pdfOf(r, t), pdf); N.files[k].pdf = sha(pdf);
        console.log('made  workfolder/' + k + '.pdf, ' + Math.round(pdf.length / 1024) + ' KB');
      }
      fs.unlinkSync(path.join(tmp, 'text.md')); fs.rmdirSync(tmp);
    } finally { await browser.close(); }
  }
  fs.writeFileSync(MANIFEST, JSON.stringify(N, null, 1) + '\n');
  fs.writeFileSync(PACK, pack());
  for (const r of Object.keys(ROLES)) fs.writeFileSync(path.join(DIR, ROLES[r].zip), zipOf(r));
  console.log(todo.length + ' PDFs made, ' + (Object.keys(N.files).length - todo.length) + ' unchanged. js/workfolder_pack.js ' + Math.round(fs.statSync(PACK).size / 1024) + ' KB, ' + Object.keys(ROLES).map((r) => ROLES[r].zip + ' ' + Math.round(fs.statSync(path.join(DIR, ROLES[r].zip)).size / 1024) + ' KB').join(', '));
}
(async () => {
  if (!CHECK) await build();
  const bad = check();
  console.log(bad.length ? 'NOT IN STEP:\n  ' + bad.join('\n  ') + (CHECK ? '\nRun: node tools/make_workfolder.js' : '') : 'The PDFs, the script and the zips match the texts.');
  process.exitCode = bad.length ? 1 : 0;
})().catch((e) => { console.error(e); process.exitCode = 1; });
