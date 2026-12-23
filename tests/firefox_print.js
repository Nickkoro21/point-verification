// Point Verification: a helper of the print tests, not a test itself. AGPL-3.0-or-later
// It starts a Firefox of its own (headless, a new profile in the temporary folder) and prints a page, or a frame of it, to a PDF the way
// the print window does: through the same function, with the default head and foot of the browser on (title, address, page of pages, date).
// The printing call of puppeteer leaves these out, so it cannot show what a reader of the paper sees. No printer is used.
// It talks to Firefox over Marionette, the remote control that is part of Firefox, on a port of this computer only.
const net = require('net'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

/* on a busy machine Firefox may give up opening the session: then once more, with a new Firefox */
async function start(exe) {
  try { return await open(exe); } catch (e) { console.log('  note   Firefox is started again (' + e.message + ')'); return open(exe); }
}
async function open(exe) {
  const port = await freePort(), prof = fs.mkdtempSync(path.join(os.tmpdir(), 'pv_firefox_'));
  fs.writeFileSync(prof + '/user.js', [['marionette.port', port], ['browser.shell.checkDefaultBrowser', false], ['datareporting.policy.dataSubmissionEnabled', false], ['app.update.enabled', false], ['browser.startup.homepage_override.mstone', 'ignore'], ['print_printer', 'Mozilla Save to PDF']].map(([k, v]) => 'user_pref("' + k + '", ' + JSON.stringify(v) + ');').join('\n') + '\n');
  const proc = spawn(exe, ['-headless', '-marionette', '-no-remote', '-profile', prof], { stdio: 'ignore', env: Object.assign({}, process.env, { MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' }) });
  const link = () => new Promise((res, rej) => { const c = net.connect(port, '127.0.0.1', () => res(c)); c.on('error', rej); });
  let s = null;
  for (let i = 0; i < 240 && !s; i++) { try { s = await link(); } catch (e) { await sleep(500); } }
  if (!s) { proc.kill(); throw new Error('Firefox did not answer'); }
  let buf = Buffer.alloc(0), id = 0; const wait = new Map();
  s.on('error', () => {});
  s.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const i = buf.indexOf(58); if (i < 0) return;
      const n = +buf.slice(0, i).toString(); if (buf.length < i + 1 + n) return;
      const m = JSON.parse(buf.slice(i + 1, i + 1 + n).toString()); buf = buf.slice(i + 1 + n);
      const w = Array.isArray(m) && wait.get(m[1]); if (!w) continue;
      wait.delete(m[1]); if (m[2]) w[1](new Error(m[2].message)); else w[0](m[3]);
    }
  });
  const cmd = (name, params) => new Promise((res, rej) => { const k = ++id, t = Buffer.from(JSON.stringify([0, k, name, params || {}])); wait.set(k, [res, rej]); s.write(Buffer.concat([Buffer.from(t.length + ':'), t])); });
  const stop = async () => {
    try { await Promise.race([cmd('Marionette:Quit', { flags: ['eForceQuit'] }), sleep(10000)]); } catch (e) { /* it closes the line at once */ }
    s.destroy();
    for (let i = 0; i < 20 && proc.exitCode == null; i++) await sleep(250);
    if (proc.exitCode == null) proc.kill();
  };
  /* the timeouts need a command of their own: among the capabilities they are not used, and a print of more than 30 s would fail */
  try { await cmd('WebDriver:NewSession', {}); await cmd('WebDriver:SetTimeouts', { script: 300000, pageLoad: 120000 }); } catch (e) { await stop(); throw e; }
  const run = async (where, body, args) => {
    await cmd('Marionette:SetContext', { value: where });
    const r = (await cmd('WebDriver:ExecuteAsyncScript', { script: 'const done = arguments[arguments.length - 1]; (async (...a) => {' + body + '})(...Array.from(arguments).slice(0, -1)).then((v) => done({ v }), (e) => done({ e: String(e) }));', args: args || [] })).value;
    if (r && r.e) throw new Error(r.e);
    return r ? r.v : null;
  };
  return {
    pid: proc.pid,
    goto: async (url) => { await cmd('Marionette:SetContext', { value: 'content' }); await cmd('WebDriver:Navigate', { url }); },
    page: (body, args) => run('content', body, args),
    browser: (body, args) => run('chrome', body, args),
    /* o: { file, frame: the number of a frame of the page, own: false switches the head and foot of the browser off, hard: margins in
       millimetres that a printer cannot print on, none: "Margins: none" in the window, scale: 1 is 100 % } */
    print: async (o) => {
      if (fs.existsSync(o.file)) fs.writeFileSync(o.file, '');
      await run('chrome', `const o = a[0], top = gBrowser.selectedBrowser.browsingContext, bc = o.frame == null ? top : top.children[o.frame], K = Ci.nsIPrintSettings;
        const p = Cc['@mozilla.org/gfx/printsettings-service;1'].getService(Ci.nsIPrintSettingsService).createNewPrintSettings();
        p.isInitializedFromPrinter = p.isInitializedFromPrefs = true; p.printerName = 'Mozilla Save to PDF'; p.printSilent = true;
        p.outputDestination = K.kOutputDestinationFile; p.outputFormat = K.kOutputFormatPDF; p.toFileName = o.file;
        p.paperId = 'iso_a4'; p.paperSizeUnit = K.kPaperSizeInches; p.paperWidth = 210 / 25.4; p.paperHeight = 297 / 25.4; p.usePageRuleSizeAsPaperSize = true;
        p.printBGColors = p.printBGImages = false; p.shrinkToFit = !o.scale; p.scaling = o.scale || 1; p.honorPageRuleMargins = !o.none;
        if (o.none) p.marginTop = p.marginBottom = p.marginLeft = p.marginRight = 0;
        p.unwriteableMarginTop = p.unwriteableMarginBottom = p.unwriteableMarginLeft = p.unwriteableMarginRight = (o.hard || 0) / 25.4;
        if (o.own === false) for (const k of ['header', 'footer']) for (const q of ['Left', 'Center', 'Right']) p[k + 'Str' + q] = '';
        await bc.print(p); return true;`, [Object.assign({}, o, { file: path.resolve(o.file).replace(/\//g, '\\') })]);
      for (let i = 0; i < 60 && !(fs.existsSync(o.file) && fs.statSync(o.file).size); i++) await sleep(250);
    },
    /* runs body in the page (it asks for the print window), and returns the title that window gives a PDF; nothing is printed */
    dialogTitle: async (body) => {
      await run('content', body);
      let t = null;
      for (let i = 0; i < 80 && !t; i++) { await sleep(250); t = await run('chrome', `for (const b of document.querySelectorAll('browser')) { const u = b.currentURI && b.currentURI.spec; if (u && u.startsWith('chrome://global/content/print.html')) { const w = b.contentWindow, P = w.PrintEventHandler; if (P && P.activeTitle) return P.activeTitle; } } return null;`); }
      await run('chrome', `const m = gBrowser.getTabDialogBox(gBrowser.selectedBrowser); for (const d of m.getTabDialogManager()._dialogs.concat(m.getContentDialogManager()._dialogs)) d.close(); return true;`);
      return t;
    },
    stop,
    profile: prof
  };
}
module.exports = { start };
