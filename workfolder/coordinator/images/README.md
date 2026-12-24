# images: the images to label on

The images the interpreters look at. They should be sharp enough to show the classes, and close to the date of the map.

## You put here

- **The image**, as a GeoTIFF (.tif, .tiff) with a coordinate system: a drone mosaic, an aerial photo or a satellite image. It may have many bands and be very large, because the page reads only the part around each point.

No image of your own? Press **find free satellite imagery** in step 1 of "Set up a labelling project". The page then reads the image from the internet, and this folder may stay empty.

## The page saves here

- `<image>_ovr.tif`: a copy with overviews (smaller versions inside the file), when you press **Build overviews**. Your own file stays as it is.
- A copy of a satellite image, when you press **Save a copy as GeoTIFF**. It works without the internet and stays the same if the provider changes the file.

## Used in

- "Set up a labelling project", step 1
- "Compare a map with the labels", when you resolve disagreements between interpreters

## Good to know

- Every interpreter needs exactly the same image. The page checks this.
- **Share** can put a copy of the image in the folder `for_interpreters`.
