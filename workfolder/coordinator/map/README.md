# map: the classified map

The map whose accuracy you want to assess.

## You put here

- **The classified map.** A GeoTIFF whose pixel values are class codes, or polygons with a field that holds the class: GeoJSON, GeoPackage, or a Shapefile zipped into one file.
- **An area of interest**, if the points should fall in a part of the map only. Polygons as GeoJSON, GeoPackage or a zipped Shapefile.

No map of your own? Press **use a ready land cover map** in step 1 of "Design a sample". It loads a free one for your area.

## The page saves here

- `<map>_ovr.tif`: a copy of your map with overviews (smaller versions inside the file), when you press **Build overviews**. A large map needs them. Your own file stays as it is.
- `aoi.geojson` and `aoi.gpkg`: the polygons you drew, in two formats, when you press **Save the polygons**. Either one opens again.
- A copy of a ready land cover map, when you press **Save a copy as GeoTIFF**.

## Used in

- "Design a sample", steps 1 and 2
- "Compare a map with the labels", step 1: the same map as in the sample

## Good to know

- The map needs a coordinate system. If the file does not state one, you can set it in step 1.
- A zipped Shapefile should hold the .shp, .dbf and .prj files.
- Never send this folder to an interpreter.
