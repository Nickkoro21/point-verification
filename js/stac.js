/* Point Verification: free satellite imagery from public STAC catalogues (search, signing, coverage). AGPL-3.0-or-later
   Only collections that a browser can read without an account are offered: Sentinel-2 L2A Collection 1 from Earth
   Search (Element 84), and Landsat, Sentinel-2, NAIP and the Copernicus DEM from Microsoft Planetary Computer, whose
   files need a short-lived anonymous token (SAS) that the page asks for itself. Tokens are never stored: the project
   file and the record keep the plain (unsigned) addresses of the files. The window of the user's area is read by
   js/vraster.js. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});

  const ES = 'https://earth-search.aws.element84.com/v1';
  const PC = 'https://planetarycomputer.microsoft.com/api/stac/v1';
  const PC_SAS = 'https://planetarycomputer.microsoft.com/api/sas/v1/token/';
  const ES_NAME = 'Earth Search (Element 84)', PC_NAME = 'Microsoft Planetary Computer';
  const COPERNICUS = 'Copernicus Sentinel data, free and open (Copernicus Sentinel Data Terms)';

  /* rec: ticked by default; tc: part of true colour. Names are the ones PV.views.suggestRole knows, so the Bands step
     fills itself in. index: band of a multi-band file (0 = first). px: the finest pixel of a source, px2: its coarsest
     where the bands differ (the pixel sizes the panel offers). */
  const S2_ES = [
    { name: 'Blue', asset: 'blue', rec: true, tc: true }, { name: 'Green', asset: 'green', rec: true, tc: true },
    { name: 'Red', asset: 'red', rec: true, tc: true }, { name: 'RedEdge1', asset: 'rededge1', rec: true },
    { name: 'RedEdge2', asset: 'rededge2', rec: true }, { name: 'RedEdge3', asset: 'rededge3', rec: true },
    { name: 'NIR', asset: 'nir', rec: true }, { name: 'NIR narrow', asset: 'nir08', rec: true },
    { name: 'SWIR1', asset: 'swir16', rec: true }, { name: 'SWIR2', asset: 'swir22', rec: true }
  ];
  /* water: the quality file of the provider and its class or bit for water (js/water.js); never offered as a band */
  const S2_PC = S2_ES.map((b, i) => Object.assign({}, b, { asset: ['B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08', 'B8A', 'B11', 'B12'][i] }));
  const SOURCES = [
    { id: 's2', label: 'Sentinel-2, 10 m', short: 'Sentinel-2', api: ES, provider: ES_NAME, collection: 'sentinel-2-c1-l2a', title: 'Sentinel-2 L2A Collection 1',
      clouds: true, dates: true, signing: null, tile: 1024, px: 10, px2: 20, bytes: 2, bands: S2_ES, water: { asset: 'scl', class: 6, px: 20, bytes: 1 }, licence: COPERNICUS, credit: (y) => 'Contains modified Copernicus Sentinel data ' + y },
    { id: 'landsat', label: 'Landsat 8 and 9, 30 m', short: 'Landsat', api: PC, provider: PC_NAME, collection: 'landsat-c2-l2', title: 'Landsat Collection 2 Level-2',
      query: { platform: { in: ['landsat-8', 'landsat-9'] } }, clouds: true, dates: true, signing: 'planetary-computer', tile: 256, px: 30, bytes: 2, water: { asset: 'qa_pixel', bit: 7, px: 30, bytes: 2 },
      bands: [{ name: 'Blue', asset: 'blue', rec: true, tc: true }, { name: 'Green', asset: 'green', rec: true, tc: true }, { name: 'Red', asset: 'red', rec: true, tc: true },
        { name: 'NIR', asset: 'nir08', rec: true }, { name: 'SWIR1', asset: 'swir16', rec: true }, { name: 'SWIR2', asset: 'swir22', rec: true }, { name: 'Thermal', asset: 'lwir11' }],
      licence: 'Landsat data, public domain (U.S. Geological Survey)', credit: () => 'Landsat data courtesy of the U.S. Geological Survey' },
    { id: 's2pc', more: true, label: 'Sentinel-2, 10 m, from Planetary Computer', short: 'Sentinel-2', api: PC, provider: PC_NAME, collection: 'sentinel-2-l2a', title: 'Sentinel-2 L2A',
      clouds: true, dates: true, signing: 'planetary-computer', tile: 512, px: 10, px2: 20, bytes: 2, bands: S2_PC, water: { asset: 'SCL', class: 6, px: 20, bytes: 1 }, values: 's2-product', licence: COPERNICUS, credit: (y) => 'Contains modified Copernicus Sentinel data ' + y },
    { id: 'naip', more: true, label: 'Aerial photos, USA only (NAIP)', short: 'NAIP', api: PC, provider: PC_NAME, collection: 'naip', title: 'NAIP aerial imagery',
      clouds: false, dates: false, signing: 'planetary-computer', tile: 512, px: 0.6, bytes: 1, values: 'brightness',   // no reflectance: nothing to look for (js/app.js, indexChecks)
      bands: [{ name: 'Red', asset: 'image', index: 0, rec: true, tc: true }, { name: 'Green', asset: 'image', index: 1, rec: true, tc: true },
        { name: 'Blue', asset: 'image', index: 2, rec: true, tc: true }, { name: 'NIR', asset: 'image', index: 3, rec: true }],
      licence: 'NAIP imagery, public domain (USDA)', credit: () => 'NAIP imagery courtesy of the USDA Farm Production and Conservation Business Center' },
    { id: 'dem', more: true, label: 'Elevation, 30 m (Copernicus DEM)', short: 'Copernicus DEM', api: PC, provider: PC_NAME, collection: 'cop-dem-glo-30', title: 'Copernicus DEM GLO-30',
      clouds: false, dates: false, signing: 'planetary-computer', tile: 1024, px: 30, bytes: 4, bands: [{ name: 'Elevation', asset: 'data', rec: true }],
      licence: 'Copernicus DEM GLO-30, free and open', credit: () => 'Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA' }
  ];
  const source = (id) => SOURCES.find((s) => s.id === id) || null;
  /* the catalogue entry of a source block of a project file (by API and collection) */
  const sourceOf = (blk) => (blk ? SOURCES.find((s) => s.api === blk.api && s.collection === blk.collection) || null : null);

  /* what to do when the network gives nothing of the files of a source (js/raster.js, remote): the same satellite from the
     other provider, by its name in the list; '' when there is none */
  function insteadOf(src, e) {
    const o = e && e.code === 'empty' && SOURCES.find((s) => s !== src && s.short === src.short && s.api !== src.api);
    return o ? ' Or go back and choose "' + o.label + '"' + (o.more ? ' under More sources' : '') + '.' : '';
  }

  /* ---------------- errors with a short message for the page ---------------- */
  function fail(msg, code) { const e = new Error(msg); e.userMsg = msg; e.code = code || ''; return e; }
  const offline = () => navigator.onLine === false;

  /* a catalogue request; every failure becomes one short, specific sentence */
  async function fetchJson(url, opt, who) {
    if (offline()) throw fail('You are offline. Finding imagery needs the internet.', 'offline');
    const noAnswer = 'The catalogue did not answer. Try again in a minute' + (who === ES_NAME ? ', or choose Sentinel-2 from Planetary Computer under More sources.' : '.');
    let res;
    try { res = await fetch(url, opt); }
    catch (e) {
      if (e && e.name === 'AbortError') throw e;
      throw fail(offline() ? 'You are offline. Finding imagery needs the internet.' : noAnswer, 'network');
    }
    if (res.status === 429) throw fail('The catalogue asks to slow down. Try again in a minute.', '429');
    if (res.status >= 500) throw fail(noAnswer, String(res.status));
    if (!res.ok) { const e = fail('The catalogue refused the search (HTTP ' + res.status + ').', String(res.status)); e.status = res.status; throw e; }
    try { return await res.json(); } catch (e) { throw fail('The catalogue sent an answer the page cannot read.', 'json'); }
  }

  /* ---------------- search ---------------- */
  /* area: [west, south, east, north] in longitude and latitude. o: {from, to (YYYY-MM-DD), maxCloud (%), signal} */
  function searchBody(src, area, o) {
    const body = { collections: [src.collection], bbox: area.map((v) => +v.toFixed(6)), limit: 50 };
    if (src.dates && o.from && o.to) body.datetime = o.from + 'T00:00:00Z/' + o.to + 'T23:59:59Z';
    const q = Object.assign({}, src.query || {});
    if (src.clouds && o.maxCloud != null && o.maxCloud < 100) q['eo:cloud_cover'] = { lte: o.maxCloud };   // the Query extension: Earth Search ignores a CQL2 filter
    if (Object.keys(q).length) body.query = q;
    body.sortby = [{ field: 'properties.datetime', direction: 'desc' }];
    return body;
  }
  async function search(src, area, o) {
    const body = searchBody(src, area, o);
    const post = (b) => fetchJson(src.api + '/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b), signal: o.signal }, src.provider);
    let res;
    try { res = await post(body); }
    catch (e) { if (e.status === 400) { delete body.sortby; res = await post(body); } else throw e; }   // a server without sorting
    return page(src, res, area, o, body);
  }
  /* the next page of a search: a GET link, or a POST link with its body (merged with the first body when it says so) */
  async function more(src, prev, area, o) {
    const l = prev && prev.nextLink; if (!l) return { items: [], nextLink: null };
    const res = (l.method || 'GET').toUpperCase() === 'POST'
      ? await fetchJson(l.href, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(l.merge ? Object.assign({}, prev.body, l.body || {}) : (l.body || prev.body)), signal: o.signal }, src.provider)
      : await fetchJson(l.href, { signal: o.signal }, src.provider);
    return page(src, res, area, o, prev.body);
  }
  function page(src, res, area, o, body) {
    const feats = Array.isArray(res && res.features) ? res.features : [];
    const items = feats.map((f) => describe(src, f, area)).filter((it) => {
      /* checked again here: a server that ignores the filter must not show the wrong scenes */
      if (src.clouds && o.maxCloud != null && o.maxCloud < 100 && !(it.cloud != null && it.cloud <= o.maxCloud)) return false;
      if (src.query && src.query.platform && !src.query.platform.in.includes(String(it.f.properties.platform || '').toLowerCase())) return false;
      return src.bands.every((b) => it.f.assets && it.f.assets[b.asset]);
    });
    const next = (res && res.links || []).find((l) => l.rel === 'next') || null;
    return { items, nextLink: next, body, raw: feats.length };
  }
  const PLATFORM = { 'sentinel-2a': 'Sentinel-2A', 'sentinel-2b': 'Sentinel-2B', 'sentinel-2c': 'Sentinel-2C', 'landsat-8': 'Landsat 8', 'landsat-9': 'Landsat 9' };
  /* what a scene card shows */
  function describe(src, f, area) {
    const p = f.properties || {}, dt = p.datetime || p.start_datetime || '';
    return {
      id: f.id, f, date: dt.slice(0, 10), datetime: dt,
      cloud: Number.isFinite(+p['eo:cloud_cover']) && p['eo:cloud_cover'] !== null ? +p['eo:cloud_cover'] : null,
      platform: PLATFORM[String(p.platform || '').toLowerCase()] || src.short,
      cover: area ? coverage(f.geometry, area) : null,
      thumb: thumbOf(f)
    };
  }
  /* a small preview to show as <img> (never fetched: a cached image without CORS headers would break a later fetch) */
  function thumbOf(f) {
    const a = f.assets || {};
    if (a.rendered_preview && a.rendered_preview.href) return a.rendered_preview.href.replace('/preview.png?', '/preview.jpg?') + '&max_size=256';   // 28 KB instead of 2.2 MB
    if (a.thumbnail && /^https:/.test(a.thumbnail.href) && !/blob\.core\.windows\.net/.test(a.thumbnail.href)) return a.thumbnail.href;
    return '';
  }
  /* one scene per day and satellite: the one that covers most of the area (a place on two tiles appears twice) */
  function dedupe(items) {
    const best = new Map();
    for (const it of items) {
      const k = it.date + '|' + it.platform, b = best.get(k);
      if (!b || (it.cover || 0) > (b.cover || 0) + 1e-9 || (Math.abs((it.cover || 0) - (b.cover || 0)) < 1e-9 && (it.cloud || 0) < (b.cloud || 0))) best.set(k, it);
    }
    return items.filter((it) => best.get(it.date + '|' + it.platform) === it);
  }

  /* ---------------- coverage: the share of the area inside the footprint ----------------
     Counted on a 40 x 40 grid of points over the area, tested against the footprint polygon (longitude, latitude). */
  function inRing(ring, x, y) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function inGeom(g, x, y) {
    if (!g) return false;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    return polys.some((rings) => inRing(rings[0], x, y) && !rings.slice(1).some((h) => inRing(h, x, y)));
  }
  function coverage(geom, area) {
    if (!geom) return 0;
    const n = 40, [w, s, e, nn] = area;
    let hit = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (inGeom(geom, w + ((i + 0.5) / n) * (e - w), s + ((j + 0.5) / n) * (nn - s))) hit++;
    return hit / (n * n);
  }

  /* ---------------- images made of several tiles ----------------
     A satellite cuts its strip into tiles, and an area on the edge of one needs its neighbour too. From the scenes of a
     search this makes the list of the panel: one entry per day and satellite.
       one tile covers the area          that tile, as before
       several tiles of the day do       an image of those tiles ("tiles of the same day")
       the day leaves a part uncovered   that part from the nearest date of the search, when the day itself covers at
                                         least half of the area; the entry says which share comes from which date.
                                         The day alone stays in the list too, as an image that covers part of the area
       still not all of the area         an image that covers part of it
     Coverage is counted on the 40 x 40 points of coverage(). A tile joins only when it adds at least 0.5 % of the area,
     so a tile that repeats what is there already (the same ground in two UTM zones) is not read.
     The order of the tiles is the order in which they fill a pixel (js/vraster.js): the tile that covers most first, then
     the other tiles of the day (those in its coordinate system first, then by cover, then by name), then the tiles of
     other dates, the nearest date first. */
  const FULL = 0.99, MIN_ADD = 8, MAX_TILES = 8, OWN_MIN = 0.5;
  function maskOf(geom, area) {
    const n = 40, [w, s, e, nn] = area, m = new Uint8Array(n * n);
    if (geom) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (inGeom(geom, w + ((i + 0.5) / n) * (e - w), s + ((j + 0.5) / n) * (nn - s))) m[j * n + i] = 1;
    return m;
  }
  function mosaics(items, area) {
    if (!area) return dedupe(items);
    const mask = (it) => it._m || (it._m = maskOf(it.f.geometry, area)), N = 1600;
    const count = (m) => { let n = 0; for (let i = 0; i < N; i++) n += m[i]; return n; };
    const adds = (m, t) => { let n = 0; for (let i = 0; i < N; i++) if (t[i] && !m[i]) n++; return n; };
    const join = (m, t) => { for (let i = 0; i < N; i++) if (t[i]) m[i] = 1; };
    const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const byCover = (a, b) => (Math.abs((b.cover || 0) - (a.cover || 0)) > 1e-9 ? (b.cover || 0) - (a.cover || 0) : 0) || (a.cloud || 0) - (b.cloud || 0) || byId(a, b);
    const key = (it) => it.date + '|' + it.platform, groups = new Map();
    for (const it of items) { if (!groups.has(key(it))) groups.set(key(it), []); groups.get(key(it)).push(it); }
    const out = [];
    for (const g of groups.values()) {
      const day = g.slice().sort(byCover), first = day[0];
      if ((first.cover || 0) >= FULL) { out.push(first); continue; }
      const m = mask(first).slice(), parts = [{ it: first, share: count(m) / N, fill: false }];
      for (const t of day.slice(1)) {
        if (parts.length >= MAX_TILES) break;
        const n = adds(m, mask(t)); if (n >= MIN_ADD) { parts.push({ it: t, share: n / N, fill: false }); join(m, mask(t)); }
      }
      const own = count(m) / N;
      if (own < FULL && own >= OWN_MIN) {
        const t0 = Date.parse(first.datetime), far = (x) => Math.abs(Date.parse(x.datetime) - t0);
        const near = items.filter((x) => key(x) !== key(first)).sort((a, b) => far(a) - far(b) || a.datetime.localeCompare(b.datetime) || byId(a, b));
        for (const t of near) {
          if (count(m) / N >= FULL || parts.length >= MAX_TILES) break;
          const n = adds(m, mask(t)); if (n >= MIN_ADD) { parts.push({ it: t, share: n / N, fill: true }); join(m, mask(t)); }
        }
      }
      /* an image from its parts, in the order in which the tiles fill a pixel */
      const code = (it) => epsgOf(it.f), c0 = code(first);
      const make = (list, cover) => {
        if (list.length === 1) return first;
        const dayTiles = list.filter((q) => !q.fill).slice(1).sort((a, b) => (code(a.it) === c0 ? 0 : 1) - (code(b.it) === c0 ? 0 : 1) || byCover(a.it, b.it));
        const order = [list[0]].concat(dayTiles, list.filter((q) => q.fill)), other = new Map();
        for (const q of order) if (q.fill) { const kk = key(q.it), e = other.get(kk) || { date: q.it.date, platform: q.it.platform, share: 0 }; e.share += q.share; other.set(kk, e); }
        const clouds = order.map((q) => q.it.cloud).filter((c) => c != null), wsum = order.reduce((a, q) => a + q.share, 0) || 1;
        return {
          id: order.map((q) => q.it.id).join(' + '), f: first.f, date: first.date, datetime: first.datetime, platform: first.platform, thumb: first.thumb, cover,
          cloud: clouds.length ? order.reduce((a, q) => a + (q.it.cloud || 0) * q.share, 0) / wsum : null, cloudMin: clouds.length ? Math.min.apply(null, clouds) : null, cloudMax: clouds.length ? Math.max.apply(null, clouds) : null,
          tiles: order.map((q) => q.it), parts: order, own, fills: Array.from(other.values())
        };
      };
      out.push(make(parts, count(m) / N));
      /* the day alone stays in the list beside the image filled from another date: it may hold every point */
      if (parts.some((q) => q.fill)) out.push(make(parts.filter((q) => !q.fill), own));
    }
    return out;
  }
  /* is a place inside an image of the list (any of its tiles)? */
  const inItem = (it, x, y) => (it.tiles ? it.tiles.some((t) => inGeom(t.f.geometry, x, y)) : inGeom(it.f.geometry, x, y));

  /* ---------------- areas ---------------- */
  /* width and height of a longitude/latitude box in km (good enough for limits and messages) */
  function sizeKm(a) {
    const mid = ((a[1] + a[3]) / 2) * Math.PI / 180;
    return [Math.abs(a[2] - a[0]) * 111.32 * Math.cos(mid), Math.abs(a[3] - a[1]) * 110.57];
  }
  const kmText = (k) => (k >= 10 ? Math.round(k) : k >= 1 ? +k.toFixed(1) : +k.toFixed(2)) + '';
  const sizeText = (a) => { const [w, h] = sizeKm(a); return kmText(w) + ' × ' + kmText(h) + ' km'; };
  /* an area in square km, in words: a limit that is a number of pixels is an area on the ground, not a side */
  const km2Text = (v) => (v >= 100 ? Math.round(v).toLocaleString('en') : v >= 10 ? String(+v.toFixed(1)) : String(+v.toFixed(2))) + ' km²';
  const km2Of = (a) => { const [w, h] = sizeKm(a); return w * h; };

  /* ---------------- coordinate system of an item ---------------- */
  function epsgOf(f, asset) {
    const p = f.properties || {}, a = (asset && f.assets && f.assets[asset]) || {};
    const v = a['proj:epsg'] || a['proj:code'] || p['proj:epsg'] || p['proj:code'];
    const m = /(\d{4,5})$/.exec(String(v == null ? '' : v));
    return m ? +m[1] : null;
  }
  /* the system for a code: the built-in list, plus NAD83 / UTM (used by NAIP) */
  function crsFor(code, from) {
    const c = PV.crs.fromEpsg(code, from || 'from the catalogue');
    if (c) return c;
    if (code >= 26901 && code <= 26923) {
      const z = code - 26900;
      return { code: String(code), def: '+proj=utm +zone=' + z + ' +datum=NAD83 +units=m +no_defs', name: 'NAD83 / UTM zone ' + z + 'N', source: from || 'from the catalogue', units: 'm' };
    }
    return null;
  }
  /* pixel size of a band as the catalogue states it (for the estimates before anything is read) */
  function nativePixel(f, b) {
    const a = f.assets[b.asset] || {}, rb = (a['raster:bands'] || [])[b.index || 0] || {};
    const t = a['proj:transform'] || (f.properties || {})['proj:transform'];
    return rb.spatial_resolution || a.gsd || (t ? Math.abs(t[0]) : null) || (f.properties || {}).gsd || null;
  }
  /* bytes per value from raster:bands (2 for UInt16 when unknown) */
  function bytesOf(f, b) {
    const a = f.assets[b.asset] || {}, rb = (a['raster:bands'] || [])[b.index || 0] || {};
    return { uint8: 1, int8: 1, uint16: 2, int16: 2, uint32: 4, int32: 4, float32: 4, float64: 8 }[rb.data_type] || (b.asset === 'image' ? 1 : b.asset === 'data' ? 4 : 2);
  }
  const rasterBand = (f, b) => { const a = f.assets[b.asset] || {}; return (a['raster:bands'] || [])[b.index || 0] || {}; };

  /* ---------------- Planetary Computer signing ----------------
     One token per storage account and container, taken from the address of the file itself (a token asked for by
     collection fails where the container differs). Kept in memory only, renewed when less than 5 minutes are left. */
  const tokens = new Map(), pending = new Map();
  function blobKey(href) { const m = /^https:\/\/([a-z0-9]+)\.blob\.core\.windows\.net\/([^/?#]+)\//i.exec(href || ''); return m ? m[1] + '/' + m[2] : null; }
  /* stale: the address whose token was refused; a token renewed since then by another band is used as it is.
     Bands read in parallel share one request for a token. */
  async function token(key, stale) {
    const t = tokens.get(key);
    const refused = !!(stale && t && stale.includes(t.token));
    if (!refused && t && t.expiry - Date.now() > 5 * 60 * 1000) return t.token;
    if (pending.has(key)) return pending.get(key);
    const q = fetchToken(key).finally(() => pending.delete(key));
    pending.set(key, q);
    return q;
  }
  const TOKEN_MS = 30000;
  async function fetchToken(key) {
    if (offline()) throw fail('You are offline. Finding imagery needs the internet.', 'offline');
    let j;
    try {
      const res = await fetch(PC_SAS + key, typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(TOKEN_MS) } : undefined);   // a request that hangs must not hold every later one
      if (!res.ok) throw new Error('HTTP ' + res.status);
      j = await res.json();
    } catch (e) { throw fail('Could not get access to the Planetary Computer files. Try again in a minute.', 'token'); }
    if (!j || !j.token) throw fail('Could not get access to the Planetary Computer files. Try again in a minute.', 'token');
    const exp = Date.parse(j['msft:expiry'] || '');
    tokens.set(key, { token: j.token, expiry: Number.isFinite(exp) ? exp : Date.now() + 30 * 60 * 1000 });
    return j.token;
  }
  /* the address to read: unchanged unless it lives on Planetary Computer storage. stale: the signed address that was
     refused (403 or 409), to get a new token */
  async function sign(href, stale) {
    const key = blobKey(href); if (!key) return href;
    const t = await token(key, stale || null);
    return href.split('?')[0] + '?' + t;
  }

  /* ---------------- scale, offset and NoData of the bands of a scene ----------------
     The files hold surface reflectance packed as whole numbers: reflectance = value x scale + offset. Where the numbers
     come from, per source:
       raster:bands of the STAC item        Landsat Collection 2 (0.0000275, -0.2; temperature 0.00341802, 149 K) and
                                            Sentinel-2 Collection 1 of Earth Search (0.0001, -0.1)
       the product metadata of the scene    Sentinel-2 of Planetary Computer, whose items state nothing: MTD_MSIL2A.xml
                                            gives BOA_QUANTIFICATION_VALUE (10000) and BOA_ADD_OFFSET per band (-1000 in
                                            products of processing baseline 04.00 and later; no list = no offset), and
                                            NoData (0), which the newer band files do not declare
       the processing baseline              only when that file cannot be read: below 04.00 no offset, from 04.00 on
                                            -1000. Baseline 04.00 itself before 25 January 2022 stays unknown: scenes
                                            with and without the offset exist there
     The date of the scene alone never decides: reprocessed older scenes carry the offset. */
  const S2_ORDER = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B8A', 'B9', 'B10', 'B11', 'B12'];
  const s2Band = (asset) => String(asset || '').toUpperCase().replace(/^B0(\d)$/, 'B$1');
  const META_MS = 30000;
  /* MTD_MSIL2A.xml: {quant, offsets: {B4: -1000, ...} or null when the product has no list, nodata, baseline}; null when
     the text is not such a file */
  function parseS2Product(xml) {
    xml = String(xml || '');
    const q = /<BOA_QUANTIFICATION_VALUE\b[^>]*>\s*([-+0-9.eE]+)\s*</.exec(xml);
    if (!q || !(+q[1] > 0)) return null;
    const ids = {};
    let m, offsets = null;
    const reB = /<Spectral_Information\b([^>]*)>/g;
    while ((m = reB.exec(xml))) { const i = /\bbandId="(\d+)"/.exec(m[1]), b = /\bphysicalBand="([A-Za-z0-9]+)"/.exec(m[1]); if (i && b) ids[i[1]] = b[1].toUpperCase(); }
    const reO = /<BOA_ADD_OFFSET\b([^>]*)>\s*([-+0-9.eE]+)\s*</g;
    while ((m = reO.exec(xml))) { const i = /\bband_id="(\d+)"/.exec(m[1]); if (!i || !Number.isFinite(+m[2])) continue; offsets = offsets || {}; offsets[ids[i[1]] || S2_ORDER[+i[1]] || ''] = +m[2]; }
    const nd = /<SPECIAL_VALUE_TEXT>\s*NODATA\s*<\/SPECIAL_VALUE_TEXT>\s*<SPECIAL_VALUE_INDEX>\s*(-?\d+)\s*</.exec(xml);
    const pb = /<PROCESSING_BASELINE>\s*([0-9.]+)\s*</.exec(xml);
    return { quant: +q[1], offsets, nodata: nd ? +nd[1] : null, baseline: pb ? pb[1] : null };
  }
  /* a signal that stops with the caller's own (Cancel) or after ms, whichever comes first: a small request that does not
     answer must not hold the image back. done() when the request is over */
  function limited(signal, ms) {
    const ac = new AbortController(), timer = setTimeout(() => ac.abort(), ms), stop = () => ac.abort();
    if (signal) { if (signal.aborted) ac.abort(); else signal.addEventListener('abort', stop, { once: true }); }
    return { signal: ac.signal, done: () => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', stop); } };
  }
  /* a small text file of a scene (its product metadata), signed when its storage needs it; gives up after META_MS */
  async function readText(href, signing, signal) {
    if (offline()) throw new Error('offline');
    const lim = limited(signal, META_MS);
    try {
      let url = signing ? await sign(href) : href, res = await fetch(url, { signal: lim.signal });
      if ((res.status === 403 || res.status === 409) && signing) { url = await sign(href, url); res = await fetch(url, { signal: lim.signal }); }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.text();
    } finally { lim.done(); }
  }
  /* the processing baseline of a Sentinel-2 item as a number (5.11), from its property or from the product name (N0511) */
  function s2Baseline(p) {
    const a = parseFloat(p['s2:processing_baseline']);
    if (Number.isFinite(a)) return a;
    const m = /_N(\d{2})(\d{2})_/.exec(String(p['s2:product_uri'] || ''));
    return m ? +m[1] + +m[2] / 100 : null;
  }
  /* The scale, offset and NoData of the chosen bands of a scene (sel: the band entries of the source), each with its
     source ('product metadata', 'processing baseline', 'STAC item'; null: nobody states them, the band is read as
     stored), and what was read (info, kept in the source block). A read that fails is never an error here: the next
     source in line is used, and info says so. o: {signal} */
  async function bandValues(src, f, sel, o) {
    o = o || {};
    const p = f.properties || {};
    const bands = sel.map((b) => { const rb = rasterBand(f, b); return { scale: rb.scale != null ? +rb.scale : null, offset: rb.scale != null ? +(rb.offset || 0) : null, nodata: rb.nodata != null ? rb.nodata : null, source: rb.scale != null ? 'STAC item' : null }; });
    const info = {};
    if (p['s2:processing_baseline'] != null) info.processing_baseline = String(p['s2:processing_baseline']);
    /* Earth Search marks the items whose values already have the offset taken out, while raster:bands still states it
       (its old collection sentinel-2-l2a): applying it again would bias every band */
    if (p['earthsearch:boa_offset_applied'] === true) {
      bands.forEach((v) => { if (v.scale != null) v.offset = 0; });
      info.note = 'the provider has already removed the offset from the values (earthsearch:boa_offset_applied)';
      return { bands, info };
    }
    if (!src || src.values !== 's2-product') return { bands, info };
    const a = (f.assets || {})['product-metadata'] || (f.assets || {}).product_metadata;
    let meta = null;
    if (a && a.href) {
      try { meta = parseS2Product(await readText(a.href, src.signing, o.signal)); }
      catch (e) { if (o.signal && o.signal.aborted) throw new DOMException('Stopped', 'AbortError'); meta = null; }
    }
    if (meta) {
      Object.assign(info, { values_from: 'product metadata', metadata_file: String(a.href).split('?')[0], quantification: meta.quant, offset_list: !!meta.offsets });
      if (meta.baseline) info.processing_baseline = meta.baseline;
      sel.forEach((b, i) => {
        const off = meta.offsets ? meta.offsets[s2Band(b.asset)] : 0;
        bands[i] = off == null ? { scale: null, offset: null, nodata: meta.nodata, source: null }      // a list that leaves this band out
          : { scale: 1 / meta.quant, offset: off / meta.quant, nodata: meta.nodata != null ? meta.nodata : bands[i].nodata, source: 'product metadata' };
      });
      return { bands, info };
    }
    const pb = s2Baseline(p), t = Date.parse(p.datetime || '');
    const off = pb == null ? null : pb < 4 ? 0 : pb < 4.005 && !(t >= Date.UTC(2022, 0, 25)) ? null : -1000;
    Object.assign(info, { values_from: off == null ? 'not known' : 'processing baseline', fallback: true });
    if (off == null) info.note = pb == null ? 'the product metadata could not be read and the item states no processing baseline' : 'the product metadata could not be read; baseline 04.00 before 25 January 2022 exists with and without the offset';
    sel.forEach((b, i) => { bands[i] = off == null ? { scale: null, offset: null, nodata: 0, source: null } : { scale: 1 / 10000, offset: off / 10000, nodata: 0, source: 'processing baseline' }; });
    return { bands, info };
  }
  /* A source block written before 0.5.0 for a source whose items state no scale (Sentinel-2 of Planetary Computer): its
     numbers are read now, from the item and its product metadata. Gives the block to use: a copy with the numbers, or
     the block itself when nothing is missing or nothing could be read (the bands are then read as stored). Its NoData
     stays as the project has it, so the points of the project stay the same. */
  async function completeValues(blk, o) {
    const src = sourceOf(blk);
    if (!blk || blk.values || !src || src.values !== 's2-product' || !Array.isArray(blk.bands) || !blk.bands.some((b) => b.scale == null) || !blk.item) return blk;
    const lim = limited(o && o.signal, META_MS);
    try {
      const f = await fetchJson(blk.api + '/collections/' + blk.collection + '/items/' + encodeURIComponent(blk.item), { signal: lim.signal }, src.provider);
      if (!f || !f.assets) return blk;
      const v = await bandValues(src, f, blk.bands.map((b) => ({ asset: b.asset, index: b.index || 0 })), o);
      return Object.assign({}, blk, { bands: blk.bands.map((b, i) => (b.scale == null && v.bands[i].scale != null ? Object.assign({}, b, { scale: v.bands[i].scale, offset: v.bands[i].offset, scale_source: v.bands[i].source }) : b)),
        values: Object.assign(v.info, { read: 'when the project was opened; the project was made before these numbers were kept' }) }, v.info.processing_baseline ? { processing_baseline: v.info.processing_baseline } : {});
    } catch (e) {
      if (o && o.signal && o.signal.aborted) throw new DOMException('Stopped', 'AbortError');
      return blk;
    } finally { lim.done(); }
  }

  /* a short tag of the sensor of an image found here, for file names and the AI id (s2, l89, naip, dem): two runs or two
     projects on the same points with images of two sensors never share a name. '' for anything else */
  const SENSOR_TAGS = [[/^sentinel-2/, 's2'], [/^landsat/, 'l89'], [/^naip$/, 'naip'], [/^cop-dem/, 'dem']];
  function sensorTag(src) {
    if (!src || src.kind !== 'stac') return '';
    const c = String(src.collection || '').toLowerCase(), t = SENSOR_TAGS.find((x) => x[0].test(c));
    return t ? t[1] : c.replace(/[^a-z0-9]/g, '').slice(0, 8);
  }

  PV.stac = { SOURCES, source, sourceOf, insteadOf, search, more, dedupe, mosaics, inItem, FULL, coverage, inGeom, sizeKm, sizeText, kmText, km2Text, km2Of, epsgOf, crsFor, nativePixel, bytesOf, rasterBand, sign, blobKey, sensorTag,
    bandValues, completeValues, limited, parseS2Product, s2Baseline,
    searchBody, fail, _tokens: tokens, ES, PC, PC_SAS };
})();
