"""Point Verification: independent check of the numbers in the compare and report page. AGPL-3.0-or-later

Recomputes, without any of the page's JavaScript, the map class at each reference point, the confusion
matrices, overall / user's / producer's accuracy and F1, the stratified estimates of Olofsson et al. (2014)
with standard errors and confidence intervals, the area estimates, Cohen's kappa and percent agreement.
It writes the same long table as the page's "Download the tables (CSV)" (table, interpreter, row, column,
value), so tests/e2e_compare.js can compare the two value by value.

Needs numpy and GDAL (for example the Python of ArcGIS Pro; nothing is installed or changed):
  python tests/metrics_check.py --selftest
  python tests/metrics_check.py --map demo/worldcover_2021_v200_lesvos_demo.tif --labels a.csv b.csv \
         --config mapping.json --design strat --out check.csv

The formulas are written the way the papers print them (Olofsson et al. 2014, eq. 1 to 10) where the strata
are the map classes, and as the general stratified ratio estimator (Stehman 2014) otherwise; when both apply,
the script asserts that they agree. The kappa variance is the form of Fleiss, Cohen and Everitt, not the
"theta" form the page uses, so the two implementations share no code path.
"""
import argparse
import csv
import json
import math
import sys

import os

os.environ.setdefault("GDAL_PAM_ENABLED", "NO")   # reading the demo files must not leave .aux.xml files next to them

import numpy as np

Z95 = 1.959963984540054
WGS84_A, WGS84_F = 6378137.0, 1 / 298.257223563   # pixel areas of a grid in degrees: the WGS 84 ellipsoid, as the page (0.4.1)
UNCLEAR = "unclear"


def row_areas_deg(top, bot, dlon_deg):
    """Ground area of pixel rows of a grid in degrees between latitudes top and bot (degrees), dlon_deg wide, on the
    WGS 84 ellipsoid: Gauss-Legendre quadrature (5 points per row) of a^2 (1 - e^2) cos(p) / (1 - e^2 sin^2 p)^2."""
    e2 = WGS84_F * (2 - WGS84_F)
    x, w = np.polynomial.legendre.leggauss(5)
    p1, p2 = np.radians(np.asarray(top, float)), np.radians(np.asarray(bot, float))
    mid, half = (p1 + p2) / 2, (p1 - p2) / 2
    acc = sum(wi * np.cos(mid + half * xi) / (1 - e2 * np.sin(mid + half * xi) ** 2) ** 2 for xi, wi in zip(x, w))
    return WGS84_A ** 2 * (1 - e2) * math.radians(abs(dlon_deg)) * np.abs(acc * half)


# ------------------------------------------------------------------ estimators
def clip(est, se, lo=0.0, hi=1.0):
    if est is None or se is None:
        return est, se, None, None
    return est, se, max(lo, est - Z95 * se), min(hi, est + Z95 * se)


def olofsson(n, W):
    """n[i][j]: sample counts, rows = map classes = strata, columns = reference. W[i]: area shares.
    Returns p, OA, UA, PA, area share with standard errors (equations 1 to 10 of Olofsson et al. 2014)."""
    n = np.asarray(n, float); W = np.asarray(W, float); W = W / W.sum()
    q = n.shape[0]; ni = n.sum(1)
    with np.errstate(divide="ignore", invalid="ignore"):
        frac = np.where(ni[:, None] > 0, n / ni[:, None], 0.0)          # n_ij / n_i.
        p = W[:, None] * frac                                           # eq. 4
        inv = np.where(ni > 1, 1.0 / (ni - 1), 0.0)                     # one point gives no variance
        U = np.where(ni > 0, np.diag(n) / ni, np.nan)                   # eq. 2
        vU = U * (1 - U) * inv                                          # eq. 6
        O = np.trace(p)                                                 # eq. 1
        vO = np.nansum(W ** 2 * U * (1 - U) * inv)                      # eq. 5
        pj = p.sum(0)
        P = np.where(pj > 0, np.diag(p) / pj, np.nan)                   # eq. 3
        vP = np.full(q, np.nan)
        for j in range(q):                                              # eq. 7, with N_i. replaced by W_i
            if not pj[j] > 0:
                continue
            a = W[j] ** 2 * (1 - P[j]) ** 2 * (U[j] * (1 - U[j]) if ni[j] > 0 else 0.0) * inv[j]
            b = sum(W[i] ** 2 * frac[i, j] * (1 - frac[i, j]) * inv[i] for i in range(q) if i != j)
            vP[j] = (a + P[j] ** 2 * b) / pj[j] ** 2
        vA = (W[:, None] ** 2 * frac * (1 - frac) * inv[:, None]).sum(0)  # eq. 10
    return {"p": p, "O": O, "seO": math.sqrt(vO), "U": U, "seU": np.sqrt(vU), "P": P, "seP": np.sqrt(vP),
            "A": pj, "seA": np.sqrt(vA)}


def stratified_ratio(strata, W, y, x=None):
    """General stratified estimator. strata: stratum key per unit; W: {key: weight}; y, x: arrays per unit.
    Mean of y when x is None, else the ratio of totals Y / X, each with its standard error."""
    strata = np.asarray(strata); y = np.asarray(y, float)
    keys = sorted(set(strata.tolist())); tot = sum(W[k] for k in keys)
    Y = X = 0.0; parts = []
    for k in keys:
        m = strata == k; nh = int(m.sum()); w = W[k] / tot
        yh = y[m]; xh = np.asarray(x, float)[m] if x is not None else None
        Y += w * yh.mean()
        if xh is not None:
            X += w * xh.mean()
        parts.append((w, nh, yh, xh))
    if x is None:
        v = sum(w * w * (yh.var(ddof=1) if nh > 1 else 0.0) / nh for w, nh, yh, _ in parts)
        return Y, math.sqrt(max(0.0, v))
    if not X > 0:
        return None, None
    R = Y / X; v = 0.0
    for w, nh, yh, xh in parts:
        if nh > 1:
            c = np.cov(yh, xh, ddof=1)
            v += w * w * (c[0, 0] + R * R * c[1, 1] - 2 * R * c[0, 1]) / nh
    return R, math.sqrt(max(0.0, v)) / X


def kappa(table, n):
    """Cohen's kappa and its large-sample standard error (Fleiss, Cohen and Everitt form)."""
    t = np.asarray(table, float)
    if not t.sum() > 0:
        return None, None
    p = t / t.sum(); r = p.sum(1); c = p.sum(0)
    po = np.trace(p); pe = float((r * c).sum())
    if 1 - pe <= 0:
        return None, None
    k = (po - pe) / (1 - pe)
    a = sum(p[i, i] * ((1 - pe) - (r[i] + c[i]) * (1 - po)) ** 2 for i in range(len(r)))
    b = (1 - po) ** 2 * sum(p[i, j] * (c[i] + r[j]) ** 2 for i in range(len(r)) for j in range(len(r)) if i != j)
    d = (po * pe - 2 * pe + po) ** 2
    return k, math.sqrt(max(0.0, (a + b - d) / (n * (1 - pe) ** 4)))


# ------------------------------------------------------------------ the published example
def selftest():
    """Olofsson et al. (2014), section 5: Table 8 (sample counts, mapped areas) and the results printed on p. 54."""
    cls = ["Deforestation", "Forest gain", "Stable forest", "Stable non-forest"]
    n = [[66, 0, 5, 4], [0, 55, 8, 12], [1, 0, 153, 11], [2, 1, 9, 313]]
    area_px = [200000, 150000, 3200000, 6450000]; ha = 0.09; tot = sum(area_px)
    r = olofsson(n, area_px)
    # the same sample as units, through the general estimator: both forms must agree
    st, mp, rf = [], [], []
    for i in range(4):
        for j in range(4):
            st += [i] * n[i][j]; mp += [i] * n[i][j]; rf += [j] * n[i][j]
    st, mp, rf = np.array(st), np.array(mp), np.array(rf); Wd = dict(enumerate(area_px))
    g = stratified_ratio(st, Wd, mp == rf)
    assert abs(g[0] - r["O"]) < 1e-12 and abs(g[1] - r["seO"]) < 1e-12
    for k in range(4):
        u = stratified_ratio(st, Wd, (mp == k) & (rf == k), mp == k); p = stratified_ratio(st, Wd, (mp == k) & (rf == k), rf == k)
        a = stratified_ratio(st, Wd, rf == k)
        assert abs(u[0] - r["U"][k]) < 1e-12 and abs(u[1] - r["seU"][k]) < 1e-12
        assert abs(p[0] - r["P"][k]) < 1e-12 and abs(p[1] - r["seP"][k]) < 1e-12, (p, r["P"][k], r["seP"][k])
        assert abs(a[0] - r["A"][k]) < 1e-12 and abs(a[1] - r["seA"][k]) < 1e-12
    pub = {"OA": (0.95, 0.02), "UA": [(0.88, 0.07), (0.73, 0.10), (0.93, 0.04), (0.96, 0.02)],
           "PA": [(0.75, 0.21), (0.85, 0.23), (0.93, 0.03), (0.96, 0.01)],
           "area_ha": [(21158, 6158), (11686, 3756), (285770, 15510), (581386, 16282)],
           "table9": [[0.0176, 0, 0.0013, 0.0011], [0, 0.0110, 0.0016, 0.0024], [0.0019, 0, 0.2967, 0.0213], [0.0040, 0.0020, 0.0179, 0.6212]]}
    rows, bad = [], []

    def cmp(name, got, want, tol):
        ok = abs(got - want) <= tol
        rows.append((name, got, want, "match" if ok else "DIFFERS"))
        if not ok:
            bad.append(name)
    cmp("overall accuracy", r["O"], pub["OA"][0], 0.005); cmp("overall accuracy, CI half-width", Z95 * r["seO"], pub["OA"][1], 0.005)
    for k, c in enumerate(cls):
        cmp("user's accuracy, " + c, r["U"][k], pub["UA"][k][0], 0.005); cmp("user's accuracy CI half-width, " + c, Z95 * r["seU"][k], pub["UA"][k][1], 0.005)
        cmp("producer's accuracy, " + c, r["P"][k], pub["PA"][k][0], 0.005); cmp("producer's accuracy CI half-width, " + c, Z95 * r["seP"][k], pub["PA"][k][1], 0.005)
        cmp("area (ha), " + c, r["A"][k] * tot * ha, pub["area_ha"][k][0], 0.5); cmp("area CI half-width (ha), " + c, Z95 * r["seA"][k] * tot * ha, pub["area_ha"][k][1], 1.0)
    for i in range(4):
        for j in range(4):
            cmp("Table 9 cell %d,%d" % (i + 1, j + 1), r["p"][i, j], pub["table9"][i][j], 0.00005)
    cmp("deforestation area (pixels)", r["A"][0] * tot, 235086, 0.5)
    cmp("deforestation margin of error (pixels)", Z95 * r["seA"][0] * tot, 68418, 60)   # the paper multiplies by 1.96
    for name, got, want, verdict in rows:
        print("%-58s computed %12.4f   published %12.4f   %s" % (name, got, want, verdict))
    print("\n%d of %d published figures reproduced." % (len(rows) - len(bad), len(rows)))
    if bad:
        print("Not reproduced: " + "; ".join(bad))
    return {"rows": rows, "bad": bad, "values": {"O": r["O"], "seO": r["seO"], "U": r["U"].tolist(), "seU": r["seU"].tolist(),
            "P": r["P"].tolist(), "seP": r["seP"].tolist(), "A": r["A"].tolist(), "seA": r["seA"].tolist(), "p": r["p"].tolist()}}


# ------------------------------------------------------------------ inputs
def read_labels(path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    who = sorted({r.get("interpreter_id", "").strip() for r in rows})
    assert len(who) == 1, "one interpreter per file"
    out = {}
    for r in rows:
        if r["point_id"] in out:
            continue
        if (r.get("used") or "").strip().lower() in ("0", "false", "no"):
            continue                    # a spare point given back (0.2.1): its label is kept in the file but counts nowhere
        out[r["point_id"]] = {"label": (r.get("label") or "").strip(), "conf": (r.get("confidence") or "").strip().lower(),
                              "x": float(r["x"]), "y": float(r["y"]), "crs": (r.get("crs") or "").strip()}
    return who[0], out


def sample_map(path, pts, crs_label, layer=None, field=None):
    """Map class (as text) and status for each point {id: (x, y)}; also the area of each class in square metres."""
    from osgeo import gdal, ogr, osr
    gdal.UseExceptions()
    src = osr.SpatialReference(); src.ImportFromEPSG(int(crs_label.split(":")[1])); src.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    res, areas = {}, {}
    if path.lower().endswith((".tif", ".tiff")):
        ds = gdal.Open(path); band = ds.GetRasterBand(1); gt = ds.GetGeoTransform(); nod = band.GetNoDataValue()
        dst = ds.GetSpatialRef().Clone(); dst.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        ct = osr.CoordinateTransformation(src, dst); arr = band.ReadAsArray()
        H, Wd = arr.shape
        for pid, (x, y) in pts.items():
            mx, my = ct.TransformPoint(x, y)[:2]
            c = math.floor((mx - gt[0]) / gt[1]); r = math.floor((my - gt[3]) / gt[5])
            if not (0 <= c < Wd and 0 <= r < H):
                res[pid] = ("outside", None)
            elif nod is not None and arr[r, c] == nod:
                res[pid] = ("nodata", None)
            else:
                res[pid] = ("ok", str(int(arr[r, c])))
        if dst.IsGeographic():
            rws = np.arange(H)
            row_area = row_areas_deg(gt[3] - rws * abs(gt[5]), gt[3] - (rws + 1) * abs(gt[5]), gt[1])
        else:
            row_area = np.full(H, abs(gt[1] * gt[5]))
        for v in np.unique(arr):
            if nod is not None and v == nod:
                continue
            areas[str(int(v))] = float(((arr == v).sum(1) * row_area).sum())
    else:
        ds = ogr.Open(path); lyr = ds.GetLayerByName(layer) if layer else ds.GetLayer(0)
        dst = lyr.GetSpatialRef().Clone(); dst.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        ct = osr.CoordinateTransformation(src, dst); ext = lyr.GetExtent()
        for feat in lyr:
            v = feat.GetField(field)
            if v is not None and v != "":
                areas[str(v)] = areas.get(str(v), 0.0) + feat.GetGeometryRef().GetArea()
        for pid, (x, y) in pts.items():
            mx, my = ct.TransformPoint(x, y)[:2]
            if not (ext[0] <= mx <= ext[1] and ext[2] <= my <= ext[3]):
                res[pid] = ("outside", None); continue
            g = ogr.Geometry(ogr.wkbPoint); g.AddPoint_2D(mx, my)
            lyr.SetSpatialFilter(g); hit = None
            for feat in lyr:
                if feat.GetGeometryRef().Contains(g):
                    hit = feat.GetField(field); break
            lyr.SetSpatialFilter(None)
            res[pid] = ("nopolygon", None) if hit is None else ("ok", str(hit))
    return res, areas


# ------------------------------------------------------------------ the comparison
def run(args):
    cfg = json.load(open(args.config, encoding="utf-8"))
    mapping, ref_classes = cfg["mapping"], cfg["classes"]          # mapping: {code: class name, or null = excluded}
    labels = [read_labels(p) for p in args.labels]
    pts, crs = {}, None
    for _, rows in labels:
        for pid, r in rows.items():
            pts.setdefault(pid, (r["x"], r["y"])); crs = crs or r["crs"]
    smp, areas = sample_map(args.map, pts, crs, cfg.get("layer"), cfg.get("field"))
    if args.areas:   # the class areas of a sampling record (code and area_m2 of each stratum), which the page uses by default
        rec = json.load(open(args.areas, encoding="utf-8"))
        areas = {str(t["code"]): float(t["area_m2"]) for t in rec.get("strata") or [] if isinstance(t, dict) and t.get("code") is not None and float(t.get("area_m2") or 0) > 0}
    strat = args.design == "strat"
    at = sorted({c for s, c in smp.values() if s == "ok"}, key=lambda c: (len(c), c))
    classes = list(ref_classes)
    for c in at:
        if mapping.get(c) and mapping[c] not in classes:
            classes.append(mapping[c])
    q = len(classes); ix = {c: i for i, c in enumerate(classes)}
    area_tot = sum(a for c, a in areas.items() if c not in mapping or mapping[c] is not None)
    out = []

    def add(t, who, r, c, v):
        out.append([t, who, r, c, "" if v is None or (isinstance(v, float) and not math.isfinite(v)) else repr(float(v)) if isinstance(v, (float, np.floating)) else v])

    def put(t, who, r, name, est, se, lo=0.0, hi=1.0, ne=False):
        e, s, a, b = clip(est, se, lo, hi)
        ne = ne and e is not None           # not estimable: the estimate stays, standard error and interval are left blank
        if ne:
            s = a = b = None
        add(t, who, r, name, e); add(t, who, r, name + "_se", s); add(t, who, r, name + "_lo", a); add(t, who, r, name + "_hi", b)
        if ne:
            add(t, who, r, name + "_ci", "not estimable")

    for c, a in (areas.items() if strat else []):
        add("mapping", "", c, "area", a)
        if c not in mapping or mapping[c] is not None:
            add("mapping", "", c, "share", a / area_tot)
    for who, rows in labels:
        excl = dict(outside=0, nodata=0, nopolygon=0, excludedClass=0, unlabelled=0, unclear=0); units = []
        for pid, r in rows.items():
            status, code = smp[pid]
            if status != "ok":
                excl[status] += 1
            elif not mapping.get(code):
                excl["excludedClass"] += 1
            elif not r["label"]:
                excl["unlabelled"] += 1
            elif r["label"].lower() == UNCLEAR:
                excl["unclear"] += 1
            else:
                units.append((code if strat else "all", mapping[code], r["label"], r["conf"]))
        add("points", who, "all", "in_file", len(rows)); add("points", who, "all", "used", len(units))
        for k, v in excl.items():
            add("points", who, "left_out", k, v)
        st = np.array([u[0] for u in units]); mp = np.array([ix[u[1]] for u in units]); rf = np.array([ix[u[2]] for u in units])
        W = {k: (areas[k] if strat else 1.0) for k in set(st.tolist())}; wt = sum(W.values())
        for k in sorted(W):
            add("strata", who, k, "weight", W[k] / wt); add("strata", who, k, "n", int((st == k).sum()))
        counts = np.zeros((q, q)); prop = np.zeros((q, q))
        for k in W:
            m = st == k
            for i, j in zip(mp[m], rf[m]):
                counts[i, j] += 1; prop[i, j] += (W[k] / wt) / m.sum()
        for i in range(q):
            for j in range(q):
                add("confusion_counts", who, classes[i], classes[j], int(counts[i, j]))
                if strat:
                    add("confusion_area_proportion", who, classes[i], classes[j], float(prop[i, j]))
        # general estimator
        G = {"O": stratified_ratio(st, W, mp == rf), "U": [], "P": [], "F": [], "A": []}
        for k in range(q):
            hit = (mp == k) & (rf == k)
            G["U"].append(stratified_ratio(st, W, hit, mp == k)); G["P"].append(stratified_ratio(st, W, hit, rf == k))
            G["F"].append(stratified_ratio(st, W, 2.0 * hit, (mp == k).astype(float) + (rf == k)))
            G["A"].append(stratified_ratio(st, W, rf == k))
        # the paper's own formulas apply when every stratum is one map class and no two strata share a class
        codes = sorted(W); direct = strat and len({mapping[c] for c in codes}) == len(codes)
        if direct:
            n = np.zeros((q, q)); Wv = np.zeros(q)
            for c in codes:
                i = ix[mapping[c]]; Wv[i] = W[c]
                for j in rf[st == c]:
                    n[i, j] += 1
            keep = [ix[mapping[c]] for c in codes]                   # classes that are strata; the others have no map points
            D = olofsson(n, Wv)
            assert abs(D["O"] - G["O"][0]) < 1e-12 and abs(D["seO"] - G["O"][1]) < 1e-12, "overall: general and Olofsson forms differ"
            for k in range(q):
                if k in keep:
                    assert abs(D["U"][k] - G["U"][k][0]) < 1e-12 and abs(D["seU"][k] - G["U"][k][1]) < 1e-12, "UA forms differ"
                if G["P"][k][0] is not None:
                    assert abs(D["P"][k] - G["P"][k][0]) < 1e-12 and abs(D["seP"][k] - G["P"][k][1]) < 1e-12, "PA forms differ"
                assert abs(D["A"][k] - G["A"][k][0]) < 1e-12 and abs(D["seA"][k] - G["A"][k][1]) < 1e-12, "area forms differ"
            G["O"] = (D["O"], D["seO"])
            for k in range(q):
                if k in keep:
                    G["U"][k] = (float(D["U"][k]), float(D["seU"][k]))
                if G["P"][k][0] is not None:
                    G["P"][k] = (float(D["P"][k]), float(D["seP"][k]))
                G["A"][k] = (float(D["A"][k]), float(D["seA"][k]))
        if not strat:   # closed forms for one stratum, as a second route to the same numbers
            nn = len(units); po = float((mp == rf).mean())
            assert abs(G["O"][0] - po) < 1e-12 and abs(G["O"][1] - math.sqrt(po * (1 - po) / (nn - 1))) < 1e-12
            for k in range(q):
                ni, nj, njj = counts[k].sum(), counts[:, k].sum(), counts[k, k]
                if ni > 0:
                    u = njj / ni; assert abs(G["U"][k][0] - u) < 1e-12 and abs(G["U"][k][1] - math.sqrt(nn / (nn - 1) * u * (1 - u) / ni)) < 1e-12
                if nj > 0:
                    p = njj / nj; assert abs(G["P"][k][0] - p) < 1e-12 and abs(G["P"][k][1] - math.sqrt(nn / (nn - 1) * p * (1 - p) / nj)) < 1e-12
        # A stratum with fewer than 2 used points gives no variance: eq. 5 to 7 and 10 divide by n_h - 1, so every interval that
        # draws on it is not estimable. Overall accuracy, producer's accuracy, F1 and the area shares draw on every stratum. The
        # user's accuracy of a class draws only on the strata whose map class counts as that class (its terms are zero in the
        # others); in a simple random sample the one stratum holds every class.
        small = [k for k in W if int((st == k).sum()) < 2]
        ne_all = bool(small)
        ne_ua = set(range(q)) if small and not strat else {ix[mapping[k]] for k in small}
        put("overall", who, "overall", "oa", *G["O"], ne=ne_all); add("overall", who, "overall", "n", len(units))
        kp = kappa(prop, len(units)); add("overall", who, "overall", "kappa", kp[0])
        if not strat:
            put("overall", who, "overall", "kappa", kp[0], kp[1], -1.0, 1.0)
        used_area = sum(areas[k] for k in W) if strat else None
        if strat and units:
            add("overall", who, "overall", "map_share_used", used_area / area_tot)   # the part of the map the estimates describe
        for k in range(q):
            add("accuracy", who, classes[k], "n_map", int(counts[k].sum())); add("accuracy", who, classes[k], "n_ref", int(counts[:, k].sum()))
            put("accuracy", who, classes[k], "ua", *G["U"][k], ne=k in ne_ua); put("accuracy", who, classes[k], "pa", *G["P"][k], ne=ne_all); put("accuracy", who, classes[k], "f1", *G["F"][k], ne=ne_all)
            if strat:
                add("area", who, classes[k], "map_share", float(prop[k].sum())); put("area", who, classes[k], "share", *G["A"][k], ne=ne_all)
                e, s, a, b = clip(*G["A"][k])
                if ne_all:
                    s = a = b = None
                add("area", who, classes[k], "area", e * used_area); add("area", who, classes[k], "area_se", None if s is None else s * used_area)
                add("area", who, classes[k], "area_lo", None if a is None else a * used_area); add("area", who, classes[k], "area_hi", None if b is None else b * used_area)
                if ne_all:
                    add("area", who, classes[k], "area_ci", "not estimable")
        for lv in ("low", "medium", "high"):
            u = [x for x in units if x[3] == lv]; c = sum(1 for x in u if x[1] == x[2])
            add("confidence", who, lv, "n", len(u)); add("confidence", who, lv, "correct", c); add("confidence", who, lv, "share", c / len(u) if u else None)
    rq = len(ref_classes); rix = {c: i for i, c in enumerate(ref_classes)}
    for a in range(len(labels)):
        for b in range(a + 1, len(labels)):
            (wa, ra), (wb, rb) = labels[a], labels[b]; m = np.zeros((rq, rq)); common = 0
            for pid, x in ra.items():
                if pid not in rb:
                    continue
                common += 1; y = rb[pid]
                if x["label"] and y["label"] and x["label"].lower() != UNCLEAR and y["label"].lower() != UNCLEAR:
                    m[rix[x["label"]], rix[y["label"]]] += 1
            n = int(m.sum()); agree = int(np.trace(m)); who = wa + "|" + wb
            add("agreement", who, "all", "common_points", common); add("agreement", who, "all", "n", n); add("agreement", who, "all", "agree", agree)
            add("agreement", who, "all", "percent", agree / n if n else None)
            k, se = kappa(m, n); put("agreement", who, "all", "kappa", k, se, -1.0, 1.0)
            for i in range(rq):
                for j in range(rq):
                    add("disagreement_matrix", who, ref_classes[i], ref_classes[j], int(m[i, j]))
    with open(args.out, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f); w.writerow(["table", "interpreter", "row", "column", "value"]); w.writerows(out)
    print("wrote", args.out, len(out), "values")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--selftest", action="store_true", help="reproduce the worked example of Olofsson et al. (2014)")
    ap.add_argument("--json", help="with --selftest: also write the computed values to this JSON file")
    ap.add_argument("--map"); ap.add_argument("--labels", nargs="+"); ap.add_argument("--config"); ap.add_argument("--design", choices=["srs", "strat"]); ap.add_argument("--out")
    ap.add_argument("--areas", help="a sampling record (*_sampling.json) whose class areas replace the pixel count, as the page uses them")
    a = ap.parse_args()
    if a.selftest:
        r = selftest()
        if a.json:
            json.dump(r["values"], open(a.json, "w"), indent=1)
        sys.exit(0)
    run(a)
