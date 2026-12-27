/* Point Verification: a labelling project in a public GitHub repository. AGPL-3.0-or-later

   The coordinator puts one folder, made by Share, into a public repository, and sends a short link:
     <page>#github=<owner>/<repository>            or, for a project in a folder of it,
     <page>#github=<owner>/<repository>/<folder>
   The page of the interpreter reads two files from there, as anybody may:
     project_share.json     what "Save it as a small file" holds: settings, classes, points for interpreters (js/share.js checks it)
     images/<image>         only for an image that is a file of the coordinator
   The image is downloaded once, whole, into the memory of the tab, and its checksum is compared with the one the coordinator's
   page wrote down. GitHub takes files up to 100 MB, so this fits any computer, and the labelling asks GitHub nothing more.

   Files come from raw.githubusercontent.com, which lets a web page read them (Access-Control-Allow-Origin: *). The files of a
   "Release" cannot be read by a page: GitHub sends no such header there. A file kept with Git LFS gives a short text here.

   PV.repo.parse(text)            { owner, repo, path, id } of an address or of "owner/repository/folder"; null when it is none
   PV.repo.project(at, signal)    the text of project_share.json
   PV.repo.image(at, im, o)       the image as a File; im: { name, size }, o: { signal, onProgress }
   PV.repo.look(at, o)            does the repository answer with this project (text) and image: '' or what is wrong
   PV.repo.newPage(at)            the page of GitHub that makes this repository, with its name filled in
   PV.repo.upPage(at)             the page of GitHub that takes files dropped on it, also in a repository that is still empty
   PV.repo.there(at)              'yes', 'no' (not there, or private) or '' (GitHub did not say)
   PV.repo.readme(o)              README.md of the repository */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const RAW = 'https://raw.githubusercontent.com/', FILE = 'project_share.json', MAX = 100 * 1024 * 1024, WEB = 25 * 1024 * 1024, WAIT = 'After an upload GitHub needs up to 5 minutes until a page sees it.';
  const fail = (msg, code) => { const e = new Error(msg); e.userMsg = msg; e.code = code || 'net'; return e; };
  const nameOf = (im) => { const n = String((im && im.name) || ''); if (!n || n.length > 200 || /[\\/\u0000-\u001f]/.test(n) || /^\.+$/.test(n)) throw fail('The project names no image that can be read.', 'bad'); return n; };
  const part = (s) => /^[A-Za-z0-9._-]{1,100}$/.test(s) && !/^\.+$/.test(s);

  /* only plain names: the parts go into an address of raw.githubusercontent.com and nowhere else */
  function parse(t) {
    let s = String(t || '').trim(); try { s = decodeURIComponent(s); } catch (e) { return null; }
    s = s.replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '').replace(/[?#].*$/, '').replace(/^\/+|\/+$/g, '');
    const p = s.split('/'); if (p.length < 2) return null;
    const owner = p[0], repo = p[1].replace(/\.git$/i, ''); let path = p.slice(2);
    if (path[0] === 'tree' || path[0] === 'blob') path = path.slice(2);      // the address of a folder as GitHub shows it: tree/<branch>/<folder>
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner) || !part(repo) || path.length > 6 || !path.every(part)) return null;
    return { owner, repo, path: path.join('/'), id: [owner, repo].concat(path).join('/') };
  }
  const url = (at, f) => RAW + [at.owner, at.repo, 'HEAD'].concat(at.path ? at.path.split('/') : [], f.split('/')).map(encodeURIComponent).join('/');
  const page = (at) => 'https://github.com/' + at.owner + '/' + at.repo + (at.path ? '/tree/HEAD/' + at.path : '');
  /* The page for uploads is asked for without a branch: GitHub then takes the default one, and an empty repository, which has
     no branch yet, gets the same page. With a branch in the address an empty repository sends the user to its front page */
  const newPage = (at) => 'https://github.com/new?owner=' + encodeURIComponent(at.owner) + '&name=' + encodeURIComponent(at.repo) + '&visibility=public';
  const upPage = (at) => 'https://github.com/' + at.owner + '/' + at.repo + '/upload';
  async function there(at) {
    try {
      const r = await fetch('https://api.github.com/repos/' + encodeURIComponent(at.owner) + '/' + encodeURIComponent(at.repo), { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      return r.ok ? 'yes' : r.status === 404 ? 'no' : '';     // 403 and 429: too many questions from this network
    } catch (e) { return ''; }
  }

  async function get(at, f, signal) {
    let r;
    try { r = await fetch(url(at, f), { signal, cache: 'no-cache', credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      throw fail(navigator.onLine === false ? 'You are offline. Connect to the internet and try again.' : 'GitHub does not answer. Check your connection and try again.');
    }
    if (r.status === 429 || r.status === 403) throw fail('GitHub has had too many requests from your network. Try again in a few minutes.');
    if (r.status === 404) throw fail('', 'none');
    if (!r.ok) throw fail('GitHub answers with an error (' + r.status + '). Try again later.');
    return r;
  }
  async function project(at, signal) {
    let r;
    try { r = await get(at, FILE, signal); } catch (e) {
      if (e.code === 'none') throw fail('There is no labelling project at github.com/' + at.id + '. The repository may be private, its name may have changed, or the files were just uploaded. ' + WAIT + ' Ask the coordinator.', 'none');
      throw e;
    }
    const rd = r.body.getReader(), parts = [];
    for (let n = 0; ;) { const q = await rd.read(); if (q.done) break; n += q.value.length; if (n > 2e7) { rd.cancel().catch(() => {}); throw fail('The project file at github.com/' + at.id + ' is too large.', 'bad'); } parts.push(q.value); }
    return new Blob(parts).text();
  }
  const LFS = 'The repository keeps the image with Git LFS, which a web page cannot read. Ask the coordinator to upload it as a normal file (up to 100 MB).';
  const isLfs = (u8) => new TextDecoder().decode(u8.subarray(0, 24)).startsWith('version https://git-lfs');
  const MISSING = (at, im) => 'The image ' + im.name + ' is not in the folder "images" of github.com/' + at.id + '. ' + WAIT;
  const OTHER = 'The image in the repository is not the one of the project. After an upload GitHub may give the old image for up to 5 minutes more: try again then, or ask the coordinator.';
  async function image(at, im, o) {
    nameOf(im); let r; if (o.onProgress) o.onProgress('Loading the image from GitHub', 0);      // before GitHub answers
    try { r = await get(at, 'images/' + im.name, o.signal); } catch (e) { if (e.code === 'none') throw fail(MISSING(at, im) + ' Ask the coordinator, or choose the image here if you have it.'); throw e; }
    const rd = r.body.getReader(), parts = [], size = im.size || +r.headers.get('content-length') || 0, mb = (n) => (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + ' MB'; let n = 0, first = true;
    const tell = () => { if (o.onProgress) o.onProgress('Loading the image from GitHub: ' + mb(n) + (size ? ' of ' + mb(size) : ''), size ? Math.min(1, n / size) : 0); };
    tell();
    for (;;) {
      let q; try { q = await rd.read(); } catch (e) { if (e && e.name === 'AbortError') throw e; throw fail('The image stopped loading. Check your connection and try again.'); }
      if (q.done) break;
      if (first && isLfs(q.value)) { rd.cancel().catch(() => {}); throw fail(LFS, 'lfs'); }
      first = false; n += q.value.length; parts.push(q.value);
      if (n > (im.size || MAX) + 1024) { rd.cancel().catch(() => {}); throw fail(OTHER, 'repo'); }
      tell();
    }
    if (im.size && n < im.size) throw fail(OTHER, 'repo');
    return new File(parts, im.name, { type: 'image/tiff' });
  }
  /* after the upload: what an interpreter would meet. want: the text that identifies the project (js/share.js), same(text): is it that one */
  async function look(at, same, im) {
    let t; try { t = await project(at); } catch (e) { return e.code === 'none' ? 'Nothing is there yet: ' + FILE + ' was not found in github.com/' + at.id + '. Is the repository public, and are the files at this place, on its default branch? ' + WAIT : e.userMsg || 'GitHub could not be read.'; }
    if (!same(t)) return 'The repository holds another version of the project. Upload the files of the folder again. ' + WAIT;
    if (!im) return '';
    const ac = new AbortController();
    try {
      const r = await get(at, 'images/' + im.name, ac.signal), q = await r.body.getReader().read(), u = q.value || new Uint8Array(0), len = +r.headers.get('content-length');
      if (isLfs(u)) return LFS.replace('Ask the coordinator to upload', 'Upload');
      if (len && !r.headers.get('content-encoding') && im.size && len !== im.size) return 'The image in the repository has another size than your file. Upload it again.';
      return '';
    } catch (e) { return e.code === 'none' ? MISSING(at, im) : e.userMsg || 'The image could not be read from GitHub.'; }
    finally { ac.abort(); }
  }

  /* o: { title, link, classes, image, site } */
  function readme(o) {
    const code = (t) => '`' + t + '`', plain = (t) => String(t).replace(/([\\`*_[\]<>#])/g, '\\$1');
    return ['# ' + plain(o.title), '', 'Points to label on an image, for the accuracy assessment of a map, with [Point Verification](' + o.site + '). It runs in the browser: nothing to install, no account.', '',
      '**[Open the labelling project](' + o.link + ')**', '', '## How to label', '',
      '1. Press the link above. The page loads the project' + (o.image ? ' and the image' : '') + ' from this repository.', '2. Type your interpreter id: a pseudonym, not a name. The coordinator gives it to you.',
      '3. For every point choose one class: ' + o.classes.map(plain).join(', ') + '.', '4. At the end press **Finish and export**, then **Download all (2 files)**, and send the two files to the coordinator. Your labels are not sent anywhere by the page.', '',
      '## What is here', '', '- ' + code(FILE) + ': the settings, the classes and the points (ids and coordinates).'].concat(o.image ? ['- ' + code('images/' + o.image) + ': the image.'] : [],
      ['', '## For the coordinator', '', '- This repository is public: everybody can see ' + (o.image ? 'the image, ' : '') + 'the classes and where the points are.', '- Do not add the classified map, the sample or the sampling record while labelling goes on. They name the map class of the points, and the labels would no longer be blind.',
        o.image ? '- Write here who made the image and under which licence others may use it.' : '- The image comes from its public catalogue or address, under the licence named there.', '']).join('\n');
  }
  PV.repo = { FILE, MAX, WEB, WAIT, OTHER, parse, url, page, newPage, upPage, there, project, image, look, readme };
})();
