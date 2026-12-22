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
     fills itself in. index: band of a multi-band file (0 = first). */
  const S2_ES = [
    { name: 'Blue', asset: 'blue', rec: true, tc: true }, { name: 'Green', asset: 'green', rec: true, tc: true },
    { name: 'Red', asset: 'red', rec: true, tc: true }, { name: 'RedEdge1', asset: 'rededge1', rec: true },
    { name: 'RedEdge2', asset: 'rededge2', rec: true }, { name: 'RedEdge3', asset: 'rededge3', rec: true },
    { name: 'NIR', asset: 'nir', rec: true }, { name: 'NIR narrow', asset: 'nir08', rec: true },
    { name: 'SWIR1', asset: 'swir16', rec: true }, { name: 'SWIR2', asset: 'swir22', rec: true }
  ];
  const S2_PC = S2_ES.map((b, i) => Object.assign({}, b, { asset: ['B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08', 'B8A', 'B11', 'B12'][i] }));
  const SOURCES = [
    { id: 's2', label: 'Sentinel-2, 10 m', short: 'Sentinel-2', api: ES, provider: ES_NAME, collection: 'sentinel-2-c1-l2a', title: 'Sentinel-2 L2A Collection 1',
      clouds: true, dates: true, signing: null, tile: 1024, px: 10, bytes: 2, bands: S2_ES, licence: COPERNICUS, credit: (y) => 'Contains modified Copernicus Sentinel data ' + y },
    { id: 'landsat', label: 'Landsat 8 and 9, 30 m', short: 'Landsat', api: PC, provider: PC_NAME, collection: 'landsat-c2-l2', title: 'Landsat Collection 2 Level-2',
      query: { platform: { in: ['landsat-8', 'landsat-9'] } }, clouds: true, dates: true, signing: 'planetary-computer', tile: 256, px: 30, bytes: 2,
      bands: [{ name: 'Blue', asset: 'blue', rec: true, tc: true }, { name: 'Green', asset: 'green', rec: true, tc: true }, { name: 'Red', asset: 'red', rec: true, tc: true },
        { name: 'NIR', asset: 'nir08', rec: true }, { name: 'SWIR1', asset: 'swir16', rec: true }, { name: 'SWIR2', asset: 'swir22', rec: true }, { name: 'Thermal', asset: 'lwir11' }],
      licence: 'Landsat data, public domain (U.S. Geological Survey)', credit: () => 'Landsat data courtesy of the U.S. Geological Survey' },
    { id: 's2pc', more: true, label: 'Sentinel-2, 10 m, from Planetary Computer', short: 'Sentinel-2', api: PC, provider: PC_NAME, collection: 'sentinel-2-l2a', title: 'Sentinel-2 L2A',
      clouds: true, dates: true, signing: 'planetary-computer', tile: 512, px: 10, bytes: 2, bands: S2_PC, licence: COPERNICUS, credit: (y) => 'Contains modified Copernicus Sentinel data ' + y },
    { id: 'naip', more: true, label: 'Aerial photos, USA only (NAIP)', short: 'NAIP', api: PC, provider: PC_NAME, collection: 'naip', title: 'NAIP aerial imagery',
      clouds: false, dates: false, signing: 'planetary-computer', tile: 512, px: 0.6, bytes: 1,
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

  /* ---------------- areas ---------------- */
  /* width and height of a longitude/latitude box in km (good enough for limits and messages) */
  function sizeKm(a) {
    const mid = ((a[1] + a[3]) / 2) * Math.PI / 180;
    return [Math.abs(a[2] - a[0]) * 111.32 * Math.cos(mid), Math.abs(a[3] - a[1]) * 110.57];
  }
  const kmText = (k) => (k >= 10 ? Math.round(k) : k >= 1 ? +k.toFixed(1) : +k.toFixed(2)) + '';
  const sizeText = (a) => { const [w, h] = sizeKm(a); return kmText(w) + ' × ' + kmText(h) + ' km'; };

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

  /* a short tag of the sensor of an image found here, for file names and the AI id (s2, l89, naip, dem): two runs or two
     projects on the same points with images of two sensors never share a name. '' for anything else */
  const SENSOR_TAGS = [[/^sentinel-2/, 's2'], [/^landsat/, 'l89'], [/^naip$/, 'naip'], [/^cop-dem/, 'dem']];
  function sensorTag(src) {
    if (!src || src.kind !== 'stac') return '';
    const c = String(src.collection || '').toLowerCase(), t = SENSOR_TAGS.find((x) => x[0].test(c));
    return t ? t[1] : c.replace(/[^a-z0-9]/g, '').slice(0, 8);
  }

  PV.stac = { SOURCES, source, sourceOf, search, more, dedupe, coverage, inGeom, sizeKm, sizeText, kmText, epsgOf, crsFor, nativePixel, bytesOf, rasterBand, sign, blobKey, sensorTag,
    searchBody, fail, _tokens: tokens, ES, PC, PC_SAS };
})();
