# Point Verification

Point labelling for map accuracy assessment, in the browser.

Point Verification lets an interpreter label reference points on their own imagery: open a multiband GeoTIFF and a points file, look at the same set of views at three zoom levels for every point, choose a class and say how sure you are. The labels come out as a CSV, ready for an accuracy assessment.

It is free and open-source software (AGPL-3.0-or-later), made at the Remote Sensing & GIS research group, Department of Geography, University of the Aegean.

## What it does

- **No upload, no installation.** Everything runs in your browser. Files are read from your disk; only the small windows of the raster around each point are read, so a 5 GB GeoTIFF opens in seconds.
- **Any sensor.** Drone mosaics at a few centimetres, Sentinel-2, Landsat or any other multiband GeoTIFF (tiled or Cloud-Optimised GeoTIFFs work best). Zoom levels follow the pixel size: ×4, ×1 and ×1/4 by default.
- **Views from your bands.** Tell the app which band is red, NIR, thermal, nDSM and so on; it offers true colour, false colour, short-wave false colour, thermal, height, elevation and indices (NDVI, NDRE, GNDVI, NDWI, NBR). Up to six at once. A small "i" beside a view says what it shows: for an index its formula, its range, how to read it (as rules of thumb) and what it is used for.
- **One stretch for the whole image.** Colours are stretched once, from a fixed sample of the image, so the same material looks the same at every point.
- **Coordinate systems handled openly.** The app shows the coordinate system of the raster and of the points with where each came from, reprojects the points when they differ, and shows on a map how many points land on valid pixels. Points outside the raster or on NoData are left out and listed. When a points file does not name its coordinate system, step 3 asks: confirm the system of the raster, pick one from the open rasters, or type an EPSG code, WKT or PROJ text.
- **Blind and reproducible.** Points come in a random order from a recorded seed. While labelling, the interpreter never sees coordinates, point ids, strata, model predictions or other interpreters' labels. "Design a sample" writes a separate points file for interpreters that leaves out the map class of the points.
- **Label and confidence.** Choose a class, then low, medium or high confidence, and confirm ("Unclear" asks for no confidence). Keyboard shortcuts, back and forward to correct, autosave in the browser. Zoom any level in or out with − and + or Ctrl + mouse wheel on an image (the plain wheel too, while the page fits the window); every point opens at the project's zoom levels, and the record counts the changes per point.
- **Pick up where you left off.** The start page shows the last project with "Continue": open the same raster and points again and everything else, labels included, comes back (Chromium browsers can remember the two files). "Saved in this browser" lists every saved project and deletes one or all (Delete all keeps the page preferences, the AI settings, the decisions of Resolve disagreements on the compare page and the saved work of the sample and compare pages; after it, a project file saved in this browser opens for an interpreter). On another computer, load the exported labels CSV in the Session step. When several interpreters share a computer, each should use their own browser profile, so that no one sees or continues the labels of another. A setup that is not finished yet is kept as well, also when you change a project you saved or started: after a reload the start page offers it under "Unfinished setup", with Continue setup and Forget; the raster and points are opened again as described below, and an image found with "find free satellite imagery" is read again from its record. Start labelling, or Finish with the project file saved, ends it, and Delete all forgets it too. The sample page and the compare page keep your work in the same way: after a reload or on a later visit, step 1 offers "Continue where you left off". What you set comes back; your files are opened again from where they are, by the browser after one click (Edge and Chrome may ask about each file) or by you, and a file that is not the one of the saved session is refused. The points of a sample are drawn again from the same seed and are the same points. Only what you set and the names and checksums of your files are kept, and on the compare page the labels you decided in "Resolve disagreements"; no file and no API key. "Saved in this browser" on those pages forgets a session. Leaving the setup or one of these pages with a file open asks first (on the sample page not once its four files are downloaded). If the browser cannot keep your work (storage full or blocked), the page says so. A session continued in a second tab is saved there as a copy.
- **Room for the step.** On the setup, sample and compare pages the steps sit on the left, the checks on the right, and the step in the middle takes the rest of the screen. Drag a border (or focus it and use the arrow keys) to change the widths, or hide a side column and bring it back; each page remembers this in your browser. In a window narrower than about 1100 px the checks move under the step. The last step has Finish, which goes back to the start page and shows a check mark once the files of that step are saved. Small "i" buttons explain a field in a few lines (Esc or a click elsewhere closes them).
- **Spare points for Unclear points.** "Design a sample" draws spare points (by default 10 % of each class, at least 1). A point the interpreter cannot see and labels Unclear is replaced by the next spare point of the same stratum, in the order drawn. The labels and the record say which point replaced which, and "Compare" checks it.
- **Project file for several interpreters.** The person who sets up the assessment saves a `project.json`; every interpreter who opens it with the same raster and points sees exactly the same views, classes and order. Opened again in the browser that saved it, the file opens for its coordinator, to change it; elsewhere, "Open its project file" in step 1 of "Set up a labelling project" does the same.

## Run it

There are three ways, and none of them uploads your files.

1. **Online.** Open https://nickkoro21.github.io/point-verification/ (GitHub Pages). Nothing to install.
2. **From the disk.** Download the repository (Code, Download ZIP), unzip it and open `index.html` in Chrome, Edge or Firefox. No server is needed.
3. **With a local server**, for best results. Some browsers limit what a page opened from the disk may do (saved settings, links to the demo files). From the repository folder run

   ```
   python -m http.server 8000
   ```

   and open http://localhost:8000.

## Inputs

What each path of the start page needs, what you may add, and what comes out. The same table is on the start page, and every step of the app starts with a "What goes here" box that names the accepted files, what a file must contain and a demo file to try.

| Path | Required | Optional | Accepted formats | You get |
|---|---|---|---|---|
| **Design a sample** (`sample.html`) | A classified map. | An area of interest (a file, or polygons drawn on the map). Expected accuracy of each class, a minimum distance between points, spare points. | Map: GeoTIFF of class codes (.tif, .tiff), or polygons with a class field as GeoJSON, zipped Shapefile or GeoPackage. | The points for interpreters (`*_sample_interpreters.csv`), the full points as CSV and GeoJSON, a sampling record (`*_sampling.json`) and a one-page sampling plan. |
| **Label points** (`index.html`) | A raster image. A points file. At least two classes. An interpreter id (a pseudonym). | A class list file in place of typing the classes. | Raster: GeoTIFF (.tif, .tiff), the URL of a Cloud-Optimised GeoTIFF, or a free Sentinel-2 or Landsat image found in step 1. Points: CSV (.csv, .txt, .tsv), GeoJSON (.geojson, .json), zipped Shapefile (.zip), GeoPackage (.gpkg). Classes: JSON or CSV. | Labels (`*_labels.csv`), a project record (`*_record.json`) and a project file for other interpreters (`*_project.json`). |
| **Continue a project as a second interpreter** (`index.html`) | The project file you were given. The same raster and the same points file. Your own interpreter id. | Nothing: bands, views, classes and order come from the project file. | Project file: `*_project.json`. Raster and points as in "Label points". | Your labels (`*_labels.csv`) and your project record (`*_record.json`). |
| **Compare a map with the labels** (`compare.html`) | The classified map. The labels of at least one interpreter. | The project record of each interpreter. Labels of more interpreters. The sampling record from "Design a sample". | Map: GeoTIFF of class codes, or polygons as GeoJSON, zipped Shapefile or GeoPackage. Labels: `*_labels.csv`. Records: `*_record.json`, `*_sampling.json`. | A report with accuracies, confidence intervals and agreement, to print, save as PDF or HTML, and the tables as CSV. |

Practical limits of the input files:

- **Raster.** It needs georeferencing on a north-up grid and a coordinate system (you can set a missing one in the app). Large GeoTIFFs should be tiled inside, as a Cloud-Optimised GeoTIFF is; stripped files work but get slow above about 300 MB. The preview on the setup map needs overviews in the file unless the image is small ("Build overviews" in the app adds them to a copy, see below; so does `gdaladdo`). A raster opened by URL needs a server that allows range requests and CORS.
- **Points.** A CSV needs a header row and two coordinate columns; they are found by name (x, y, easting, northing, lon, lat, longitude, latitude) or you choose them. A CSV with x and y can name its coordinate system in a column called `crs` (for example `EPSG:32635`, the same value in every row), as the points files of "Design a sample" do; without that column, or when it says `custom` (a map without an EPSG code), step 3 asks which system the points use: confirm the system of the raster with one click, take the system of an open raster from a list (each entry names its file), or type an EPSG code, WKT or PROJ text (the page shows the name it reads). Nothing is labelled until the system is chosen, and the project file keeps it. Rows with `backup` = 1 are spare points of a sample. By default they replace points that the interpreter labels Unclear (not visible, for example under cloud or shadow): the next spare point of the same stratum, in the order drawn, is added to the list, and the labels CSV and the record say which point it replaced. Only Unclear points are replaced, never points with a class or "Other", because replacing points where the map looks wrong would make the map look more accurate than it is. In step 3 you can also label the spare points like the other points, or leave them out. Replacing needs the `group` column of the points files of "Design a sample" (or `stratum_code`); without it they are left out unless you label them. A zipped Shapefile should include its `.prj`; without it you set the coordinate system yourself. GeoJSON counts as longitude and latitude (WGS 84) unless the file names another system. Point ids must be unique; without an id column the rows are numbered.
- **Steps.** In every step list a step is marked Required (the next stage cannot start without it), Check (filled in automatically; review it) or Optional (can be skipped with its "Skip this step" button). Labelling has no optional step.

## Design a sample

`sample.html` draws the reference points on the classified map and writes down how they were drawn. Its six steps:

1. **Classified map** (required): a GeoTIFF of whole-number class codes, or polygons with a class field (GeoJSON, zipped Shapefile, GeoPackage). An image with several bands of decimal values is refused.
2. **Area of interest** (optional, can be skipped): polygons that limit where points may fall, from a file or drawn on the map. Class areas are then measured inside them only.
3. **Classes** (check): the classes found on the map with their areas. Correct the names and untick values that are not classes.
4. **Design** (check): stratified random by map class (the default), simple random, or systematic on a square grid. For a stratified sample the points are shared out by the compromise (default), proportional, equal, Neyman or your own allocation. The number of points comes from the expected user's accuracy of each class and the standard error of overall accuracy you aim for (Olofsson et al. 2014, equation 13), or you type it. The target standard error is chosen from the usual values (0.01, 0.015, 0.02, 0.025; about twice the value on each side gives the 95 % interval) or typed as your own value. The formula is shown as a formula (the browser draws it, also in the printed plan), "i" buttons explain the expected accuracy, the allocation, "at least … points per class", n and the standard error, and one line says when the page changed a value by itself (for example "at least" after you typed n).
5. **Constraints** (check): a minimum distance between points, an edge buffer, and spare points to replace points that the interpreter labels Unclear: by default 10 % of the planned points of each class, at least 1 (for a simple random sample 10 % of n, from the whole map; none for a systematic sample). You can set another percentage or a fixed number.
6. **Draw and export** (required): draw the points from a recorded seed, look at them on the map and download the files: all four with "Download all", or one by one.

The files:

- `<map>_sample_interpreters.csv`: the file for the people who label. It holds `point_id`, `x`, `y`, `crs`, `backup`, `group` and `order`, sorted by point id. Point ids of a stratified sample are dealt out at random, so neither the file nor an id tells the class of a point. `group` is a code of random letters, one per stratum, that lets the labelling page pick a spare point of the same stratum; it tells which points share a stratum, not which class it is. The number of points in a group can still hint at its class, so keep the sampling plan, which gives the planned points of each class, away from the interpreters too. `order` is the draw order of the spare points.
- `<map>_sample.csv` and `<map>_sample.geojson`: the full points files, which also name the map class each point was drawn from (`stratum_code`, `stratum_name`), the draw order and the group code. They are for the coordinator and for the compare page. Do not give them to interpreters: labelling is blind only if the interpreter does not know what the map says.
- `<map>_sampling.json`: the sampling record, with the seed, the design, the class areas, the planned and drawn numbers and the SHA-256 of the map and of the points files.
- A one-page sampling plan to print or save as PDF; the PDF is named `<map>_sampling_plan`.

The CSV files open in step 3 of the labelling page as they are (their `crs` column names the coordinate system; for a map without an EPSG code it says `custom`, and step 3 asks which system to use), and so does the GeoJSON. The same seed and the same inputs always give the same points. `tests/sampling_check.py` checks the files of a run independently; see `tests/README.md`.

### Ready land cover maps

No classified map of your own? In step 1, "use a ready land cover map" reads a free global map for your area from Microsoft Planetary Computer, without an account:

| Map | Grid | Licence and credit |
|---|---|---|
| ESA WorldCover 2021 v200 (the default) and 2020 v100, 11 classes | 10 m, kept in longitude and latitude | CC BY 4.0. © ESA WorldCover project / Contains modified Copernicus Sentinel data processed by ESA WorldCover consortium (doi:10.5281/zenodo.7254221 for 2021, 10.5281/zenodo.5571936 for 2020) |
| Esri 10 m annual land use and land cover, 2017 to 2023, 9 classes | 10 m, UTM zones | CC BY 4.0. Impact Observatory, Microsoft and Esri |

Draw your area, take the map view, open an area file (its polygons also become the area of interest), or use the area of interest of step 2 when there is one. Up to 40 million pixels are read once into the page (about 50 × 50 km of WorldCover). The map keeps its own grid, so the pixels you sample are those of the product; rows in degrees are weighted by their exact area on the WGS 84 ellipsoid. Only an Esri area across two UTM zones is fitted onto the zone of its centre, by nearest neighbour. Class names and colours come from the map; Clouds of the Esri map is left out by default. The sampling record keeps the tiles (never an access token), the grid, a checksum of the pixels and the credit. "Save a copy as GeoTIFF" keeps the map for offline use or a GIS. On the compare page, "Load the map of the sampling record" builds it again and checks its pixels; the GeoTIFF copy is accepted instead.

### Draw the area of interest

No area file? In step 2, "draw them on the map" opens the map of the step for drawing. Press Draw a polygon and click the corners; a double-click, or a click on the first corner, closes the polygon (Backspace removes the last corner, Esc cancels). Click a polygon to change it: drag a corner, click the small square on an edge to add a corner, click a corner and press Delete to remove it. Each polygon can have a name and a note; the list shows its area and the total. A line that would make the outline cross itself is refused, with one sentence on the map that says why. Any background can be used, with your map shown or hidden.

The polygons are kept in longitude and latitude (EPSG:4326, 7 decimals, about 1 cm) and reprojected to the map as an area file is. They are the area of interest at once: class areas, strata, the sample, the plan and the record use them as they use a file. Areas are geodesic areas on the WGS 84 ellipsoid (the edges taken as geodesics), the figure a GIS gives as geodesic or ellipsoidal area. On screen an edge is a straight line, so for edges longer than about 50 km the two can differ by 0.1 % or more: add corners along a long edge if that matters. Polygons may overlap: the page says so, and a place inside two polygons is sampled once. Limits: 20 polygons of up to 500 corners each, no holes, less than 90° of longitude wide, not across the 180° meridian, at least 1 m². Drawn polygons live in the page only: save them, or write the sampling record, before you leave (the browser asks first when they are not saved).

"Save the polygons" writes two files, `<map>_aoi.geojson` and `<map>_aoi.gpkg` (the browser may ask once to allow several downloads from the page):

- GeoJSON (RFC 7946): one feature per polygon with `id`, `name`, `note` and `area_ha`, and a `metadata` member with `purpose` ("area of interest"), `app`, `app_version`, `created_utc`, `crs`, `axis_order`, `polygons`, `total_area_ha`, `area_method`, `geometry_sha256` and `geometry_canonical`.
- GeoPackage (OGC, version 1.2): the feature table `area_of_interest` with the same fields, and the same metadata in `gpkg_metadata` and `gpkg_metadata_reference`, once as JSON and once as the items GDAL shows on the layer.

Either file opens again with "Choose the polygons" as polygons you can change, with their names and notes, and the page says whether the checksum in the file is still that of its polygons. When polygons drawn in the page are not saved, it asks before a file replaces them. A copy saved again by GDAL or QGIS keeps the metadata in GDAL's own row and is read the same way; a copy that lost it (for example from ArcGIS Pro Export Features) still opens as drawn polygons by its fields `name`, `note` and `area_ha` in EPSG:4326, without a checksum to compare. The sampling record holds the polygons as well (`aoi.drawn`: the GeoJSON, the checksum, the map area inside them, and which polygons overlap or lie outside the map), so the same sample can be made again from the record alone: give the `*_sampling.json` as the area of interest.

`geometry_sha256` is the SHA-256 of the canonical geometry "pv-aoi-1": a text in UTF-8 whose first line is `pv-aoi-1`, followed by one line per polygon, the lines sorted as text and joined by line feeds (none at the end). A line holds the corners of the outline as `lon lat` with 7 decimals, joined by commas, counterclockwise, starting at the corner with the smallest longitude (then the smallest latitude) and ending with that corner again; a hole would follow after `|`, clockwise (drawn polygons have none). The checksum does not change with the order of the polygons, the corner an outline starts at or its direction, and it leaves out names and notes. `tests/aoi_draw_gdal_check.py` and `tests/sampling_check.py` compute it on their own.

## How to use it

The six setup steps of `index.html`:

1. **Raster**: choose a GeoTIFF (or give the URL of a Cloud-Optimised GeoTIFF, or find a free satellite image, see below).
2. **Bands**: check the role of each band.
3. **Points**: choose a CSV (x and y, or longitude and latitude columns), GeoJSON, zipped Shapefile or GeoPackage, and the point id field.
4. **Coordinate systems**: check that the points land on the raster. Change a coordinate system (EPSG code, WKT or PROJ text) or swap the axes if they do not.
5. **Classes and views**: type the classes or load them from JSON or CSV, choose up to six views, the zoom levels and the stretch.
6. **Session**: enter an interpreter id (a pseudonym), save the project file for other interpreters, and start labelling.

Keys while labelling: the class key, then `L`, `M` or `H` for confidence, `Enter` to save, `Esc` to change, arrow keys to move.

The line "At the point" under the images gives the band values of the pixel under the crosshair. Where the image states a scale and offset (an image found with "find free satellite imagery", or a GeoTIFF with them in its metadata, as GDAL writes them) the values are reflectance, and a band without a role is named as in the file; the stored value is in the tooltip. A single band (thermal, height, elevation) reads the same in the heading of its view. An index is still computed from the stored values, as its image is; where the bands are stored with an offset its heading says "(stored values)" and the tooltip gives the index of the reflectance. The AI interpreter still gets the stored values of such an image, as its protocol says.

The export gives two files: `*_labels.csv` (point id, label, confidence, UTC timestamp, interpreter id, order, note, coordinates and the original fields) and `*_record.json` (the full project settings, the seed, and the points left out).

### Find imagery

No image of your own? In step 1, "find free satellite imagery" searches public catalogues that need no account: Sentinel-2 L2A (Collection 1, from Earth Search by Element 84) and Landsat 8 and 9 (from Microsoft Planetary Computer); under More sources also Sentinel-2 from Planetary Computer, NAIP aerial photos (USA only) and the Copernicus 30 m elevation model. Draw your area on the map (or take the area around your points), choose the dates and the most clouds you accept, pick one scene and its bands. Scenes that cover all of your area come first in either order (newest, fewest clouds); a scene that covers only part of it says how many of your points it holds. Only the window of your area is read, once, into the page, so labelling needs no internet. All bands are put on one grid with pixel centres aligned: 20 m Sentinel-2 bands keep their pixels on the 10 m grid (nearest, an exact 2 × 2 copy), or are smoothed (bilinear) if you choose so. One scene per project, up to about 28 × 28 km with 10 Sentinel-2 bands (larger with fewer bands or Landsat). The project file keeps the scene, the bands, the grid and a checksum of the pixels, never an access token; an interpreter loads the same image with one button, and the checks say so if the provider has changed the file since. Files whose tie point is the centre of the first pixel (PixelIsPoint: Landsat Collection 2, the Copernicus DEM) are placed as GDAL places them, here and for any GeoTIFF you open.

### Save a copy as GeoTIFF

Once an image from "find free satellite imagery" is in use, "Save a copy as GeoTIFF" (under the Raster step, and in the checks) writes it as a tiled, Deflate-compressed GeoTIFF with its coordinate system, NoData, band names, scale and offset, and overviews. The page reads the copy back and compares the pixels before it offers the file. The copy works offline and stays the same even if the provider changes the file. An interpreter can open it in step 1 instead of loading the image again, and Resolve disagreements on the compare page accepts it too: a copy counts as the project image only when its pixels give the same checksum. Your own image with satellite bands added gets the same link when it is stored as Float32 and is above about 1 GB of pixels: the copy is then written straight to a folder you choose (Edge and Chrome), with progress and Cancel, and checked. A smaller one is loaded again by the project file.

### Build overviews

A GeoTIFF without overviews (pyramids) still works for labelling, but the map preview is coarse, and a classified map above 40 million pixels cannot be counted on the sample and compare pages. Where the app says so, "Build overviews" reads the file once in your browser and saves a copy named `*_ovr.tif` (to your downloads, or for a large file where you choose): the same pixels, tiled, Deflate-compressed, with overviews inside the file (the layout of a Cloud-Optimised GeoTIFF) and exact band statistics. Your file is never changed, and the page goes on with the copy. The overviews are made as GDAL makes them: levels 2, 4, 8 and so on until the whole overview fits one tile of 256 × 256 pixels, by `average` for an image and by `mode` for a map of class codes, with NoData left out. The statistics (minimum, maximum, mean, standard deviation, share of valid pixels) cover every valid pixel and are stored the way GDAL stores them, so ArcGIS Pro and QGIS read them from the file. The copy has the pixel checksum of your file, so it stands for the same project image and for the same map of a sampling record. A copy of up to about 1 GB of pixels is held in the page and saved to your downloads. A larger one is written straight to disk in Edge and Chrome: the page asks once for a folder, writes a new file there a row of tiles at a time with progress and Cancel (a BigTIFF once it passes 4 GB), checks it, and reads it from there; the page keeps it among the files it can open again for you. No file that is already in the folder is changed: when the name is taken, the copy gets the next free one (`*_ovr_2.tif`). A cancelled or failed write leaves no file. Such a file is a regular tiled GeoTIFF with its overviews inside, not in the order of a Cloud-Optimised GeoTIFF. A browser that cannot write to a folder you choose (Firefox, Safari) shows the `gdaladdo` command above that size. An image with an alpha band or a mask inside the file is copied as `gdaladdo` would do it: transparent pixels stay out of the averages and of the statistics, and the alpha band or the mask is reduced with the image (an alpha band counts as a mask only where GDAL takes it as one: the last of 2 or of 4 bands of 8 or 16 bits). The command is still shown for a file that declares NoData together with an alpha band or a mask, for a mask in a band-interleaved file, for JPEG compression, and for a compression the page cannot read (such as Zstandard). The command comes with the name of your file and a Copy button; run it in the OSGeo4W Shell of QGIS, or in a shell where GDAL is installed, in the folder of the file. A map whose overviews are all too large needs them removed first (`gdaladdo -clean`); the app shows both commands.

### Combine your image with satellite bands

With your own image open in step 1 (a drone image, say, with fine pixels and few bands), "find free satellite imagery" searches around your image and offers "Add these bands to my image". One band is ticked for each role your image lacks (for a drone image with red edge and NIR: SWIR 1 and SWIR 2 of Sentinel-2). Your image stays as it is, a file read in small windows: the satellite pixels of its area are read once into the page and computed on your pixels as each chip is drawn, so even a file of several GB is never copied. Under More options you choose how satellite pixels are fitted to yours:

- **Nearest**: each of your pixels takes the satellite pixel its centre falls in, so there are no new values and satellite pixels show as squares.
- **Bilinear**: a smooth blend of the 4 nearest satellite pixels, the default when satellite pixels are at least twice as large as yours.
- **Cubic**: a sharper blend of the 16 nearest satellite pixels (cubic convolution, as GDAL "cubic").

Pixel centres are reprojected with proj4 when the two images use different coordinate systems, and NoData and image edges are handled as GDAL Warp does; the values were checked against GDAL Warp. The satellite bands are named with a prefix ("S2 SWIR1") and take the band roles your image does not have, so views such as short-wave false colour become available. Index views that would mix your bands with satellite bands are not chosen for you, and get a warning in the checks if you add one, because the two are rarely on one scale. Where every band of your image is NoData, the satellite bands are NoData too, so the points to label stay the same. The project file keeps your file's fingerprint, the scene, the windows read, the method and a checksum of the satellite pixels; an interpreter opens their copy of your image and loads the bands with one button, and the checks say so if the provider has changed the files since. Resolve disagreements on the compare page adds the bands again when you open your image there, whether the project record comes before or after it.

### Classes file

JSON: `{"classes": [{"name": "Tree", "key": "1"}, {"name": "Building", "key": "2"}]}` or a plain list of names. CSV: one class per line, optionally with its key in a second column.

## Compare and report

`compare.html` takes the finished labels and a classified map and gives a checked comparison and a printable report.

1. **Classified map**: a GeoTIFF of class codes, or polygons with a class field (GeoJSON, zipped Shapefile, GeoPackage).
2. **Reference labels**: the labels CSV of each interpreter, and the matching `*_record.json` when you have it. Add the sampling record (`*_sampling.json`) and the full points file of the sample (`*_sample.csv` or `*_sample.geojson`) when the points come from "Design a sample": the page then checks that map, points and labels belong together, point id by point id. It also compares SHA-256 fingerprints: the full points file you add must be the one named in the sampling record, and the points file each interpreter labelled (named in that interpreter's `*_record.json`) must be one of the points files of the record (the full file, the file for interpreters or the GeoJSON copy). A difference is a warning, and the report says which file each interpreter used.
3. **Map class at the points**: the page moves the points into the coordinate system of the map and reads the pixel or polygon under each one. Points outside the map, on NoData or on no polygon are left out and listed.
4. **Class mapping**: say which reference class each map class stands for. The page suggests matches by name, ignoring case, spaces, punctuation and accents, in any script (Latin, Greek, Cyrillic and so on). For codes 10 to 100 it can name the classes with the built-in ESA WorldCover list: by itself only when the file name or its metadata says WorldCover, otherwise when you press the button. A match that rests on a preset name is marked for you to confirm, never as "same name". You can merge, keep apart or exclude classes, and you confirm the table before the report opens.
5. **Sampling design**: simple random or unknown (every point counts the same), or stratified random by map class (each point is weighted by the area of its map class, measured on the map or typed). A sampling record sets the design and offers its class areas; you can still change both. A systematic sample is counted with the simple random estimators, and the report says so.
6. **Report**: overall, user's and producer's accuracy and F1 with 95 % confidence intervals, confusion matrices, estimated class areas for stratified designs (Olofsson et al. 2014), agreement between interpreters with the list of points to adjudicate, every input file with its SHA-256, the methods and the references. The first page carries the logo of the research group, and a figure page shows the map with the reference points of each interpreter, a legend, a scale bar and the data credit. On paper the report is portrait throughout and the sections follow each other, so a report of two interpreters takes about ten pages; headings stay with their tables, short tables are never split and long ones repeat their header. Only with 17 classes or more do the confusion matrices turn to landscape pages. While warnings in the checks are not accepted, every page carries a "Draft" watermark, the buttons say draft and the file names end in `_DRAFT`. Print it or save it as PDF from the browser (A4; the PDF is named like the other files, `<map>_<date>_ACCURACY_REPORT`), or download it as one HTML file, with the tables as CSV; "Download all" saves the files of the step one after the other. The date in the head and in the file names is the date of your computer; the exact time is given in UTC.

To try it, open `demo/worldcover_2021_v200_lesvos_demo.tif` (or `demo/worldcover_demo.gpkg`) as the map and the four `demo/synthetic_*` files as labels and records. The report then carries a "synthetic" band on every page.

The numbers are checked by `tests/metrics_check.py`, a separate Python recomputation that also reproduces the worked example of Olofsson et al. (2014); see `tests/README.md`.

## Demo data

`demo/` holds an 8 × 8 km window on Lesvos, Greece, for trying the app:

| File | Source | Date |
|---|---|---|
| `sentinel2_l2a_lesvos_demo.tif` | Sentinel-2 L2A, 7 bands at 10 m (Element 84 Earth Search) | 20 Sep 2025 |
| `landsat9_c2l2_lesvos_demo.tif` | Landsat 9 Collection 2 Level-2, 6 reflectance bands and surface temperature in °C at 30 m (Microsoft Planetary Computer) | 16 Sep 2025 |
| `points_demo_*` | 61 random points in five formats (one outside the raster on purpose) | |
| `classes_demo.json` | Example classes | |
| `worldcover_2021_v200_lesvos_demo.tif` | ESA WorldCover 10 m v200 class codes with their colour table, kept in EPSG:4326 (Microsoft Planetary Computer): a classified map for the compare page | 2021 |
| `worldcover_demo.gpkg` | The same map as polygons (layer `worldcover`, field `class_code`, EPSG:32635). The raster was first warped to UTM at 10 m and then turned into polygons, so a point close to a class border can get another class than on the raster (1 of the 60 demo points) | 2021 |
| `aoi_demo.geojson` | An area of interest for "Design a sample": one polygon with a hole inside the demo window, drawn by hand, not derived from any data set | |
| `synthetic_labels_interp-A.csv`, `synthetic_labels_interp-B.csv` | Labels of two made-up interpreters for the 60 valid demo points: **synthetic, for testing**. They were drawn from the WorldCover class and changed at random (interp-A agrees with WorldCover at 50 of the 59 points where it gave a class, about 85 %; interp-B at 43 of 57, about 75 %; the other rows are "Unclear" or have no label), so they say nothing about the map | |
| `synthetic_record_interp-A.json`, `synthetic_record_interp-B.json` | Project records that go with the synthetic labels: **synthetic, for testing** | |

Contains modified Copernicus Sentinel data (2025). Landsat data courtesy of the U.S. Geological Survey. © ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium (CC BY 4.0). `tools/fetch_demo_data.py` downloads the windows again and rebuilds the synthetic labels.

The logo in the report comes from `js/brand.js`, which holds `assets/rsgis_logo.png` and `assets/rsgis_icon.png` as text so that the report works when the page is opened from the disk. After changing either image, run `node tools/make_brand.js` to write the file again; `tests/e2e_compare.js` fails when they differ.

## Privacy

Your files stay on your computer: nothing is uploaded, and the report is computed in the browser. Labels are kept in your browser's local storage until you export them; clearing the browser data removes them, so export your work. The sample page and the compare page keep there what you set, with the names and fingerprints of your files, never the files themselves and never an API key; the compare page also keeps the labels you decided in "Resolve disagreements", which no file holds until you download them.

The only requests to the internet are a raster you choose to open by URL, a satellite image you search for with "find free satellite imagery" (the search sends your area and dates to the catalogue, Element 84 or Microsoft; your points file is not sent), a ready land cover map on the sample page (your area goes to Microsoft Planetary Computer), the optional AI features once you connect your own Anthropic key (see below), and the background map in setup. Its tiles come from Esri (World Imagery, Light and Dark Gray Canvas) or OpenStreetMap, who see which area you view, never your files. Set the background to None and the page asks for no tiles at all.

## AI interpreter (optional, your own key)

The AI button at the top of the labelling page lets a Claude model label the points as one more interpreter, with your own Anthropic API key. It sees the same views, zoom levels and stretch as a person, as one image per point, plus the band values at the point and short class descriptions you can write. It never gets the map class, the point ids, the coordinates or other labels. Each point is a separate request.

- Your key stays in the tab: paste it or open a `.env` file with `ANTHROPIC_API_KEY=...`. It is never written to a file, a project, a record or the trace. "Remember until I close this tab" keeps it in session storage.
- Requests go from your browser straight to `api.anthropic.com`, and API use is billed to your Anthropic account. Use a key with a spend limit.
- Before you start, the drawer shows an estimate. Every run has a cap: the run stops before the next point could pass it. The assistant counts its answers against the same cap, a stopped or broken answer included.
- Start with a pilot (25 points by default), then open the AI labels next to a person's labels in Compare to see how often they agree.
- The interpreter id names the model and what it saw: `ai-opus-5-5`, `ai-sonnet-5-5-medium` for an effort other than the model's default, `ai-opus-5-5-s2swir` when Sentinel-2 SWIR bands were added to the image. In Compare a second run with the same id (for example a repeat in another browser) is shown with a running number, `ai-opus-5-5-2`, so neither run replaces the other; the oldest run keeps the plain id.
- You get `*_ai-opus-5-5_labels.csv` (the same columns as a person's labels; the model's reason goes into `note`), a `*_record.json` with an `ai` block (model, effort, tokens, cost, prompt and protocol) and a `*_trace.jsonl` with one line per request (tokens and cost, never the key, the images or the text). The assistant's requests have a trace of their own ("Assistant trace" at the bottom of the panel), so the cost in a trace always equals the cost in its record. On the card of a finished run "Download all" saves the three files; the single files are under it.

The same AI button is on the other pages too:

- **Compare: resolve disagreements.** When two or more interpreters gave different labels, step 2 shows "Interpreters disagree on N points. Resolve them". That screen shows each point with every interpreter's label (and, with the raster, the same image grid; an image from "find free satellite imagery" is read again from the catalogue with "Load the project image"). A person decides each point; nothing is chosen for them. Before deciding, the AI panel can ask Claude for a blind second look: the same prompt and image as the AI interpreter, never the labels, the point ids or the map class, at high effort by default. When the second look would use the model of one of the interpreters, at any effort, the panel says so in one line: a model tends to side with its own labels. You get `*_decided-<id>_labels.csv` (one more interpreter for Compare) and `*_decided-<id>_decisions.json`; the report adds an "Adjudication" section that says the decision was a person's and not blind.
- **Every page: the assistant.** "Ask the assistant" at the bottom of the AI panel answers short questions about the page. It can read the steps and the Checks panel, explain a step, open a step, offer to start the AI interpreter (you press Start), and in Chrome or Edge, with a folder you allow, read an image or write a result file. It asks before every image it sends and every file it writes.

## Problems and ideas

Use [Issues](https://github.com/Nickkoro21/point-verification/issues) to report a problem or suggest a feature. The "Report a problem" link in the app opens a form with the app version filled in. Please do not attach data you are not allowed to share.

## Cite

If you use Point Verification in your work, please cite it as described in `CITATION.cff` (GitHub shows it under "Cite this repository").

## Libraries

geotiff.js, proj4js, Papa Parse, shpjs, sql.js (MIT) and Leaflet (BSD-2-Clause); their licence files are in `vendor/licenses/`. Background maps: Powered by Esri. OpenStreetMap: © OpenStreetMap contributors (ODbL).

## Licence

Copyright (C) 2026 Nikolaos Koroniadis

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version (AGPL-3.0-or-later). It is distributed in the hope that it will be useful, but without any warranty; without even the implied warranty of merchantability or fitness for a particular purpose. See `LICENSE` for the full text.

The RSGIS name and logo are not covered by this licence and may not be used to endorse or promote modified versions without permission (AGPL-3.0, section 7).
