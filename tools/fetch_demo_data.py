"""Point Verification: fetch the small demo data. AGPL-3.0-or-later

Demo composites (Sentinel-2 L2A and Landsat 9 C2 L2), a classified map (ESA WorldCover 2021 v200, as a
raster and as polygons) and two SYNTHETIC interpreter label files for the compare and report page.

Only a window around the area of interest is read from public Cloud-Optimised GeoTIFFs
(range reads through GDAL /vsicurl/), so the downloads stay small.

Sources (public, no account):
  Sentinel-2 L2A: Element 84 Earth Search STAC (AWS open data, sentinel-cogs)
  Landsat 9 C2 L2: Microsoft Planetary Computer STAC (anonymous SAS token)
  ESA WorldCover 2021 v200: Microsoft Planetary Computer STAC (anonymous SAS token)

Run with a Python that has GDAL and requests, e.g. the ArcGIS Pro env (read-only use):
  python tools/fetch_demo_data.py              everything
  python tools/fetch_demo_data.py worldcover   only the classified map (raster and polygons)
  python tools/fetch_demo_data.py labels       only the synthetic label files and project records (needs the
                                               WorldCover raster and the Sentinel-2 composite, reads no network)
Licence: AGPL-3.0-or-later (this script). Data licences: Copernicus Sentinel data (free, full and open),
Landsat data courtesy of the U.S. Geological Survey (public domain), ESA WorldCover (CC BY 4.0):
(c) ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover
consortium.
"""
import csv
import hashlib
import json
import os
import sys

import numpy as np
import requests
from osgeo import gdal, osr

gdal.UseExceptions()
for k, v in {"GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR", "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.TIF",
             "GDAL_HTTP_MAX_RETRY": "4", "GDAL_HTTP_RETRY_DELAY": "2", "VSI_CACHE": "TRUE"}.items():
    gdal.SetConfigOption(k, v)

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "demo")
EPSG = 32635                                   # WGS 84 / UTM zone 35N (Lesvos)
CX, CY, HALF = 459070.0, 4334210.0, 4000.0     # centre of the demo window and half-size in metres (8 x 8 km)
BOUNDS = (CX - HALF, CY - HALF, CX + HALF, CY + HALF)
DATES = "2025-07-01T00:00:00Z/2025-10-15T00:00:00Z"
TARGET = "2025-09-15"                          # prefer a scene near this date
NODATA = -9999.0


def lonlat_bbox():
    src = osr.SpatialReference(); src.ImportFromEPSG(EPSG)
    dst = osr.SpatialReference(); dst.ImportFromEPSG(4326)
    dst.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    ct = osr.CoordinateTransformation(src, dst)
    pts = [ct.TransformPoint(x, y)[:2] for x in BOUNDS[0::2] for y in BOUNDS[1::2]]
    return [min(p[0] for p in pts), min(p[1] for p in pts), max(p[0] for p in pts), max(p[1] for p in pts)]


def pick(features):
    """Fewest clouds first, then closest to TARGET; the whole window must be covered (checked later)."""
    def key(f):
        d = f["properties"]["datetime"][:10]
        return (round(f["properties"].get("eo:cloud_cover", 100), 0), abs((np.datetime64(d) - np.datetime64(TARGET)).astype(int)))
    return sorted(features, key=key)


def warp(href, res, resample):
    ds = gdal.Warp("", "/vsicurl/" + href, format="MEM", outputBounds=BOUNDS, xRes=res, yRes=res,
                   dstSRS=f"EPSG:{EPSG}", resampleAlg=resample, dstNodata=0)
    return ds.GetRasterBand(1).ReadAsArray().astype(np.float64)


def write(path, bands, names, res, meta):
    """Cloud-Optimised GeoTIFF: tiled 256, Deflate, internal overviews (a browser cannot read external .ovr files)."""
    n, (h, w) = len(bands), bands[0].shape
    mem = gdal.GetDriverByName("MEM").Create("", w, h, n, gdal.GDT_Float32)
    mem.SetGeoTransform((BOUNDS[0], res, 0, BOUNDS[3], 0, -res))
    srs = osr.SpatialReference(); srs.ImportFromEPSG(EPSG); mem.SetProjection(srs.ExportToWkt())
    for i, (a, nm) in enumerate(zip(bands, names), 1):
        b = mem.GetRasterBand(i); b.SetNoDataValue(NODATA); b.SetDescription(nm); b.WriteArray(a.astype(np.float32))
    mem.SetMetadata(meta)
    gdal.Translate(path, mem, format="COG", creationOptions=[
        "BLOCKSIZE=256", "COMPRESS=DEFLATE", "PREDICTOR=YES", "OVERVIEWS=IGNORE_EXISTING", "OVERVIEW_RESAMPLING=AVERAGE",
        "INTERLEAVE=PIXEL"])
    mem = None


def sentinel2(bbox):
    r = requests.post("https://earth-search.aws.element84.com/v1/search", json={
        "collections": ["sentinel-2-l2a"], "bbox": bbox, "datetime": DATES, "limit": 100,
        "query": {"eo:cloud_cover": {"lt": 5}}}, timeout=60)
    r.raise_for_status()
    feats = pick(r.json()["features"])
    # band, asset, native resolution
    spec = [("Blue", "blue", 10), ("Green", "green", 10), ("Red", "red", 10), ("RedEdge", "rededge1", 20),
            ("NIR", "nir", 10), ("SWIR1", "swir16", 20), ("SWIR2", "swir22", 20)]
    for f in feats:
        bands, ok = [], True
        for nm, key, res in spec:
            a = f["assets"][key]
            rb = (a.get("raster:bands") or [{}])[0]
            dn = warp(a["href"], 10, "bilinear" if res > 10 else "near")
            if (dn == 0).mean() > 0.01:              # window not fully covered by this tile
                ok = False; break
            # Earth Search already removed the baseline-04.00 BOA offset from the DNs when this flag is set;
            # applying the -0.1 offset from raster:bands again would bias every band by -0.1.
            off = 0.0 if f["properties"].get("earthsearch:boa_offset_applied") else rb.get("offset", 0.0)
            bands.append(np.where(dn == 0, NODATA, dn * rb.get("scale", 1e-4) + off))
        if ok:
            meta = {"SOURCE": "Sentinel-2 L2A, Element 84 Earth Search (AWS open data)", "ITEM": f["id"],
                    "DATETIME": f["properties"]["datetime"], "CLOUD_COVER": str(f["properties"].get("eo:cloud_cover")),
                    "UNITS": "surface reflectance (scale and offset applied)",
                    "LICENCE": "Contains modified Copernicus Sentinel data, free, full and open"}
            path = os.path.join(OUT, "sentinel2_l2a_lesvos_demo.tif")
            write(path, bands, [s[0] for s in spec], 10.0, meta)
            return path, meta
        print("  skipped (partial cover):", f["id"])
    sys.exit("No Sentinel-2 scene covers the window")


def landsat9(bbox):
    r = requests.post("https://planetarycomputer.microsoft.com/api/stac/v1/search", json={
        "collections": ["landsat-c2-l2"], "bbox": bbox, "datetime": DATES, "limit": 100,
        "query": {"eo:cloud_cover": {"lt": 5}, "platform": {"eq": "landsat-9"}}}, timeout=60)
    r.raise_for_status()
    feats = pick(r.json()["features"])
    tok = requests.get("https://planetarycomputer.microsoft.com/api/sas/v1/token/landsat-c2-l2", timeout=60).json()["token"]
    spec = [("Blue", "blue"), ("Green", "green"), ("Red", "red"), ("NIR", "nir08"),
            ("SWIR1", "swir16"), ("SWIR2", "swir22"), ("Thermal", "lwir11")]
    for f in feats:
        bands, ok = [], True
        for nm, key in spec:
            a = f["assets"][key]
            rb = (a.get("raster:bands") or [{}])[0]
            dn = warp(a["href"] + "?" + tok, 30, "near")
            if (dn == 0).mean() > 0.01:
                ok = False; break
            if nm == "Thermal":                      # Kelvin -> degrees Celsius
                v = dn * rb.get("scale", 0.00341802) + rb.get("offset", 149.0) - 273.15
            else:
                v = dn * rb.get("scale", 2.75e-05) + rb.get("offset", -0.2)
            bands.append(np.where(dn == 0, NODATA, v))
        if ok:
            meta = {"SOURCE": "Landsat 9 Collection 2 Level-2, Microsoft Planetary Computer", "ITEM": f["id"],
                    "DATETIME": f["properties"]["datetime"], "CLOUD_COVER": str(f["properties"].get("eo:cloud_cover")),
                    "UNITS": "surface reflectance; Thermal = surface temperature in degrees Celsius",
                    "LICENCE": "Landsat data courtesy of the U.S. Geological Survey (public domain)"}
            path = os.path.join(OUT, "landsat9_c2l2_lesvos_demo.tif")
            write(path, bands, [s[0] for s in spec], 30.0, meta)
            return path, meta
        print("  skipped (partial cover):", f["id"])
    sys.exit("No Landsat 9 scene covers the window")


WORLDCOVER_CLASSES = {10: "Tree cover", 20: "Shrubland", 30: "Grassland", 40: "Cropland", 50: "Built-up",
                      60: "Bare / sparse vegetation", 70: "Snow and ice", 80: "Permanent water bodies",
                      90: "Herbaceous wetland", 95: "Mangroves", 100: "Moss and lichen"}
WORLDCOVER_CREDIT = ("\u00a9 ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) "
                     "processed by ESA WorldCover consortium (CC BY 4.0)")


def worldcover(bbox):
    """ESA WorldCover 2021 v200 for the demo window: kept in EPSG:4326 with its palette (COG, internal
    overviews), plus a polygon version in the demo UTM zone (GeoPackage, layer worldcover, field class_code)."""
    r = requests.post("https://planetarycomputer.microsoft.com/api/stac/v1/search", json={
        "collections": ["esa-worldcover"], "bbox": bbox, "limit": 20}, timeout=60)
    r.raise_for_status()
    feats = [f for f in r.json()["features"] if f["properties"].get("esa_worldcover:product_version") == "2.0.0"]
    if not feats:
        sys.exit("No WorldCover 2021 v200 tile covers the window")
    f = feats[0]
    tok = requests.get("https://planetarycomputer.microsoft.com/api/sas/v1/token/esa-worldcover", timeout=60).json()["token"]
    src = gdal.Open("/vsicurl/" + f["assets"]["map"]["href"] + "?" + tok)
    gt = src.GetGeoTransform()
    c0, c1 = int(np.floor((bbox[0] - gt[0]) / gt[1])), int(np.ceil((bbox[2] - gt[0]) / gt[1]))
    r0, r1 = int(np.floor((bbox[3] - gt[3]) / gt[5])), int(np.ceil((bbox[1] - gt[3]) / gt[5]))
    mem = gdal.Translate("", src, format="MEM", srcWin=[c0, r0, c1 - c0, r1 - r0])   # the palette comes along
    meta = {"SOURCE": "ESA WorldCover 10 m 2021 v200, Microsoft Planetary Computer", "ITEM": f["id"],
            "DATETIME": "2021", "UNITS": "class code (10 to 100)", "LICENCE": WORLDCOVER_CREDIT}
    mem.SetMetadata(meta)
    path = os.path.join(OUT, "worldcover_2021_v200_lesvos_demo.tif")
    # nearest-neighbour overviews: class codes must never be averaged
    gdal.Translate(path, mem, format="COG", creationOptions=[
        "BLOCKSIZE=256", "COMPRESS=DEFLATE", "OVERVIEWS=IGNORE_EXISTING", "OVERVIEW_RESAMPLING=NEAREST"])
    # polygons: warp to the demo UTM grid (10 m, nearest neighbour), then one polygon per patch of equal class
    utm = gdal.Warp("", mem, format="MEM", outputBounds=BOUNDS, xRes=10, yRes=10, dstSRS=f"EPSG:{EPSG}",
                    resampleAlg="near")
    gpkg = os.path.join(OUT, "worldcover_demo.gpkg")
    if os.path.exists(gpkg):
        os.remove(gpkg)
    srs = osr.SpatialReference(); srs.ImportFromEPSG(EPSG)
    ds = gdal.GetDriverByName("GPKG").Create(gpkg, 0, 0, 0, gdal.GDT_Unknown)
    lyr = ds.CreateLayer("worldcover", srs, 3)          # 3 = wkbPolygon
    from osgeo import ogr
    lyr.CreateField(ogr.FieldDefn("class_code", ogr.OFTInteger))
    band = utm.GetRasterBand(1)
    gdal.Polygonize(band, None, lyr, 0, [])
    lyr.SetAttributeFilter("class_code = 0")            # NoData patches are not part of the map
    for feat in list(lyr):
        lyr.DeleteFeature(feat.GetFID())
    lyr.SetAttributeFilter(None)
    n = lyr.GetFeatureCount()
    ds = None
    mem = utm = None
    meta["polygons"] = {"file": os.path.basename(gpkg), "bytes": os.path.getsize(gpkg), "layer": "worldcover",
                        "field": "class_code", "epsg": EPSG, "features": n,
                        "how": "warped to 10 m UTM with nearest neighbour, then polygonized (4-connected)"}
    return path, meta


# what a careful interpreter would call each WorldCover class, in the words of demo/classes_demo.json
SYNTH_TRUTH = {10: "Tree cover", 20: "Shrubland", 30: "Grassland", 40: "Cropland", 50: "Built-up",
               60: "Bare or sparse", 80: "Water", 90: "Grassland"}
SYNTH = {"interp-A": {"agree": 0.85, "seed": 2021, "unclear": 1, "empty": 0},
         "interp-B": {"agree": 0.75, "seed": 2022, "unclear": 2, "empty": 1}}


def demo_views():
    """The part of a project that shows the images: raster, band roles, views, zoom levels and stretch, as the setup of
    index.html proposes them for the Sentinel-2 composite. With it "Resolve disagreements" draws the points of the
    synthetic records, and the AI second look can be tried."""
    name = "sentinel2_l2a_lesvos_demo.tif"
    ds = gdal.Open(os.path.join(OUT, name))
    gt = ds.GetGeoTransform()
    roles = [ds.GetRasterBand(i + 1).GetDescription() for i in range(ds.RasterCount)]     # its band names are the roles
    # the page samples the first overview; pixels that are NoData in every band are left out
    a = np.stack([ds.GetRasterBand(i + 1).GetOverview(0).ReadAsArray().astype("float64").ravel() for i in range(ds.RasterCount)])
    a = a[:, ~np.all(a == NODATA, axis=0)]
    lo, hi = 2, 98

    def cut(v):
        return [float(round(x, 6)) for x in np.percentile(v, [lo, hi])]

    def index(p, q):                                   # (p - q) / (p + q), without pixels that have a negative band
        x, y = a[roles.index(p)], a[roles.index(q)]
        ok = (x >= 0) & (y >= 0) & (x + y > 0)
        return cut((x[ok] - y[ok]) / (x[ok] + y[ok]))
    fingerprint = "|".join([str(ds.RasterXSize), str(ds.RasterYSize), str(ds.RasterCount), "Float32", f"{gt[0]:.4f}", f"{gt[3]:.4f}", f"{gt[1]:#.8g}"])
    return {
        "raster": {"name": name, "fingerprint": fingerprint, "crs": demo_crs("from the file"), "pixel": gt[1]},
        "roles": roles, "views": ["rgb", "cir", "ndvi", "swir", "ndre"], "mags": [4, 1, 0.25], "chipPx": 160, "lo": lo, "hi": hi,
        "stretch": {"band": [cut(b[b != NODATA]) for b in a],
                    "view": {"ndvi": index("NIR", "Red"), "ndre": index("NIR", "RedEdge"), "gndvi": index("NIR", "Green"),
                             "ndwi": index("Green", "NIR"), "nbr": index("NIR", "SWIR2")},
                    "lo": lo, "hi": hi, "how": f"from overview 1/2, {a.shape[1]:,} pixels, by tools/fetch_demo_data.py"},
        # the bands hold reflectance already, so the page applies no scale or offset to the index views
        "index_values": {"key": "", "summary": "from the values in the file"}}


def demo_crs(source):
    return {"code": str(EPSG), "def": f"+proj=utm +zone={EPSG - 32600} +datum=WGS84 +units=m +no_defs",
            "name": f"WGS 84 / UTM zone {EPSG - 32600}N", "source": source, "units": "m"}


def synthetic_labels():
    """Two SYNTHETIC interpreters for the 60 valid demo points: labels drawn from the WorldCover class at
    each point, changed at random for a set share of the points. For testing the compare page only."""
    wc = gdal.Open(os.path.join(OUT, "worldcover_2021_v200_lesvos_demo.tif"))
    gt, arr = wc.GetGeoTransform(), wc.GetRasterBand(1).ReadAsArray()
    src = osr.SpatialReference(); src.ImportFromEPSG(EPSG)
    dst = osr.SpatialReference(); dst.ImportFromEPSG(4326); dst.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    ct = osr.CoordinateTransformation(src, dst)
    pfile = os.path.join(OUT, "points_demo_utm.csv")
    with open(pfile, newline="", encoding="utf-8") as f:
        pts = list(csv.DictReader(f))
    with open(pfile, "rb") as f:
        sha = hashlib.sha256(f.read()).hexdigest()
    with open(os.path.join(OUT, "classes_demo.json"), encoding="utf-8") as f:
        classes = json.load(f)["classes"]
    names = [c["name"] for c in classes]
    images = demo_views()
    valid, outside = [], []
    for p in pts:
        x, y = float(p["x"]), float(p["y"])
        if not (BOUNDS[0] <= x < BOUNDS[2] and BOUNDS[1] < y <= BOUNDS[3]):
            outside.append(p["pid"]); continue
        lon, lat = ct.TransformPoint(x, y)[:2]
        code = int(arr[int(np.floor((lat - gt[3]) / gt[5])), int(np.floor((lon - gt[0]) / gt[1]))])
        valid.append((p, code))
    out = {}
    for who, cfg in SYNTH.items():
        rng = np.random.default_rng(cfg["seed"])
        n = len(valid)
        # the share is of the points that get a class (Unclear and unlabelled rows are taken from the agreeing ones below)
        with_class = n - cfg["unclear"] - cfg["empty"]
        wrong = set(rng.choice(n, size=int(round(with_class * (1 - cfg["agree"]))), replace=False).tolist())
        rest = [i for i in range(n) if i not in wrong]
        special = rng.choice(rest, size=cfg["unclear"] + cfg["empty"], replace=False).tolist()
        unclear, empty = set(special[:cfg["unclear"]]), set(special[cfg["unclear"]:])
        order = np.random.default_rng(20261214).permutation(n).tolist()      # both interpreters: the same order
        t = np.datetime64("2026-12-14T10:00:00") + (0 if who == "interp-A" else 5400)
        rows = []
        for k, i in enumerate(order, 1):
            p, code = valid[i]
            truth = SYNTH_TRUTH[code]
            if i in empty:
                label, conf, ts = "", "", ""
            else:
                if i in unclear:
                    label, conf = "Unclear", "low"
                elif i in wrong:
                    label = str(rng.choice([c for c in names if c != truth]))
                    conf = str(rng.choice(["low", "medium", "high"], p=[0.5, 0.35, 0.15]))
                else:
                    label = truth
                    conf = str(rng.choice(["low", "medium", "high"], p=[0.1, 0.3, 0.6]))
                t = t + int(rng.integers(8, 40))
                ts = str(t) + ".000Z"
            rows.append([p["pid"], label, conf, ts, who, k, "synthetic, for testing", p["x"], p["y"], f"EPSG:{EPSG}", p.get("stratum", "")])
        path = os.path.join(OUT, f"synthetic_labels_{who}.csv")
        with open(path, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f, lineterminator="\r\n")
            w.writerow(["point_id", "label", "confidence", "timestamp_utc", "interpreter_id", "order", "note", "x", "y", "crs", "attr_stratum"])
            w.writerows(rows)
        done = [r for r in rows if r[1]]
        record = {
            "kind": "point-verification-record", "app": "Point Verification", "version": "0.7.0",
            "synthetic": True, "synthetic_note": "Written by tools/fetch_demo_data.py for testing. Not a real labelling session.",
            "exported": "2026-12-14T12:00:00.000Z", "interpreter_id": who, "seed": 20261214,
            "project": {
                "kind": "point-verification-project", "app": "Point Verification", "version": "0.7.0",
                "created": "2026-12-14T09:00:00.000Z", "raster": images["raster"],
                "points": {"name": "points_demo_utm.csv", "format": "CSV", "sha256": sha, "layer": None, "idField": "pid",
                           "csv": {"mode": "xy", "xField": "x", "yField": "y"},
                           "crs": demo_crs("set by you"), "swap": False, "count": len(pts), "spares": None},
                **{k: v for k, v in images.items() if k != "raster"},
                "classes": classes, "unclear": True, "note": True, "seed": 20261214},
            "points": {"total": len(pts), "labelled_set": n, "outside_raster": outside, "on_nodata": [], "without_coordinates": []},
            "labels": {"done": len(done), "high": sum(r[2] == "high" for r in done),
                       "medium": sum(r[2] == "medium" for r in done), "low": sum(r[2] == "low" for r in done)}}
        with open(os.path.join(OUT, f"synthetic_record_{who}.json"), "w", encoding="utf-8", newline="\n") as f:
            json.dump(record, f, indent=2)
        agree = sum(1 for r, i in zip(rows, order) if r[1] == SYNTH_TRUTH[valid[i][1]])
        out[who] = {"file": os.path.basename(path), "record": f"synthetic_record_{who}.json", "points": n,
                    "with_class": with_class, "agree_with_worldcover": agree, "unclear": cfg["unclear"], "unlabelled": cfg["empty"],
                    "note": "SYNTHETIC, for testing only"}
    return out


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    what = sys.argv[1] if len(sys.argv) > 1 else "all"
    bbox = lonlat_bbox()
    print("window lon/lat:", [round(v, 4) for v in bbox])
    spath = os.path.join(OUT, "demo_sources.json")
    rec = {}
    if os.path.exists(spath):
        with open(spath, encoding="utf-8") as f:
            rec = json.load(f)
    rec.update({"window_epsg": EPSG, "window_bounds": BOUNDS})
    todo = []
    if what == "all":
        todo += [("sentinel2", sentinel2), ("landsat9", landsat9)]
    if what in ("all", "worldcover"):
        todo += [("worldcover", worldcover)]
    for name, fn in todo:
        print(name, "...")
        path, meta = fn(bbox)
        rec[name] = {"file": os.path.basename(path), "bytes": os.path.getsize(path), **meta}
        print("  ->", path, os.path.getsize(path), "bytes,", meta["ITEM"], meta["DATETIME"])
    if what in ("all", "worldcover", "labels"):
        rec["synthetic_labels"] = synthetic_labels()
        print("synthetic labels:", rec["synthetic_labels"])
    with open(spath, "w", encoding="utf-8") as f:
        json.dump(rec, f, indent=2)
