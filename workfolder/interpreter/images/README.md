# images: the image you label on

## You put here

- **The image you were given**, as a GeoTIFF (.tif, .tiff). Keep the file as it is.

If the image of the project comes from the internet, you were sent none and this folder stays empty. The page loads the image with one button.

## The page saves here

- `<image>_ovr.tif`: a copy with overviews (smaller versions inside the file), only when you press **Build overviews**. Your own file stays as it is.

## Used in

- Step 1, when you open a project file

## Good to know

- It must be the same image the coordinator used. The page checks this and refuses another one.
- An image may be several GB. The page reads only the part around each point, so it opens quickly.
