/* Point Verification: coordinate reference systems (proj4js). AGPL-3.0-or-later
   A CRS here is {code, def, name, source, units}; code is an EPSG number as a string, or null for a
   system given only as WKT or PROJ text. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});

  const NAMES = {
    4326: 'WGS 84 (geographic)', 4258: 'ETRS89 (geographic)', 3857: 'WGS 84 / Pseudo-Mercator',
    2100: 'GGRS87 / Greek Grid', 3035: 'ETRS89 / LAEA Europe', 4121: 'GGRS87 (geographic)',
    2056: 'CH1903+ / LV95'
  };
  const DEFS = {
    4326: '+proj=longlat +datum=WGS84 +no_defs',
    4258: '+proj=longlat +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +no_defs',
    3857: '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs',
    2100: '+proj=tmerc +lat_0=0 +lon_0=24 +k=0.9996 +x_0=500000 +y_0=0 +ellps=GRS80 +towgs84=-199.87,74.79,246.62,0,0,0,0 +units=m +no_defs',
    4121: '+proj=longlat +ellps=GRS80 +towgs84=-199.87,74.79,246.62,0,0,0,0 +no_defs',
    3035: '+proj=laea +lat_0=52 +lon_0=10 +x_0=4321000 +y_0=3210000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
    /* Swiss LV95, as GDAL writes it. The shift to WGS 84 is good to about 1 m */
    2056: '+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs'
  };
  for (let z = 1; z <= 60; z++) {
    DEFS[32600 + z] = '+proj=utm +zone=' + z + ' +datum=WGS84 +units=m +no_defs';
    DEFS[32700 + z] = '+proj=utm +zone=' + z + ' +south +datum=WGS84 +units=m +no_defs';
    NAMES[32600 + z] = 'WGS 84 / UTM zone ' + z + 'N';
    NAMES[32700 + z] = 'WGS 84 / UTM zone ' + z + 'S';
  }
  for (let z = 28; z <= 38; z++) {
    DEFS[25800 + z] = '+proj=utm +zone=' + z + ' +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs';
    NAMES[25800 + z] = 'ETRS89 / UTM zone ' + z + 'N';
  }
  for (let z = 1; z <= 23; z++) {                             // North America, for example the aerial images of NAIP
    DEFS[26900 + z] = '+proj=utm +zone=' + z + ' +datum=NAD83 +units=m +no_defs';
    NAMES[26900 + z] = 'NAD83 / UTM zone ' + z + 'N';
  }

  function unitsOf(def) {
    try {
      const p = proj4.Proj(def);
      return p.projName === 'longlat' ? 'degree' : 'm';
    } catch (e) { return 'm'; }
  }
  function nameFromText(t) {
    const m = /^\s*(?:PROJCS|GEOGCS|PROJCRS|GEOGCRS|GEODCRS)\s*\[\s*"([^"]+)"/i.exec(t);
    return m ? m[1].replace(/_/g, ' ') : 'Custom system';
  }

  PV.crs = {
    known: (code) => !!DEFS[+code],
    name: (code) => NAMES[+code] || ('EPSG:' + code),
    /* {code} from an EPSG number; null when the code is not in the built-in list */
    fromEpsg(code, source) {
      code = String(code).replace(/^EPSG:/i, '').trim();
      if (!DEFS[+code]) return null;
      return { code, def: DEFS[+code], name: NAMES[+code], source: source || 'set by you', units: unitsOf(DEFS[+code]) };
    },
    /* from WKT or PROJ text (e.g. a .prj, an ESRI PE string, or text the user pasted) */
    fromText(text, source, code) {
      text = String(text).trim();
      const def = text;
      proj4(def, DEFS[4326], [0, 0]); // throws if proj4 cannot use it
      return { code: code || null, def, name: nameFromText(text), source: source || 'set by you', units: unitsOf(def) };
    },
    /* what the user typed: "EPSG:2100", "2100", WKT or PROJ */
    parseUser(text) {
      text = String(text || '').trim();
      if (!text) throw new Error('Type an EPSG code, or paste WKT or PROJ text.');
      if (/^(EPSG:)?\d+$/i.test(text)) {
        const c = PV.crs.fromEpsg(text, 'set by you');
        if (!c) throw new Error(text + ' is not in the built-in list. Paste its WKT or PROJ text instead (from epsg.io or the .prj file).');
        return c;
      }
      try { return PV.crs.fromText(text, 'set by you'); }
      catch (e) { throw new Error('This text is not a coordinate system proj4 can read.'); }
    },
    /* the systems a user can pick for points that do not state theirs: [{crs, from}] in, where from names the
       file (or other source) the system was read from. Entries without a usable definition are dropped, and a
       system that appears twice keeps its first source. Each entry gets text for a drop-down list:
       "EPSG:32635 WGS 84 / UTM zone 35N, from image.tif". */
    candidates(list) {
      const out = [];
      (list || []).forEach((e) => {
        if (!e || !e.crs || !e.crs.def || e.crs.missingDef || out.some((o) => PV.crs.same(o.crs, e.crs))) return;
        out.push({ crs: e.crs, from: e.from || '', text: (e.crs.code ? 'EPSG:' + e.crs.code + ' ' : '') + (e.crs.name || 'Custom system') + (e.from ? ', from ' + e.from : '') });
      });
      return out;
    },
    label: (c) => (c ? (c.code ? 'EPSG:' + c.code : 'Custom') : 'not set'),
    same: (a, b) => !!(a && b) && ((a.code && a.code === b.code) || a.def === b.def),
    transformer(from, to) {
      if (PV.crs.same(from, to)) return (x, y) => [x, y];
      const t = proj4(from.def, to.def);
      return (x, y) => t.forward([x, y]);
    }
  };
})();
