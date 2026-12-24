# sample: the full sample and its record

What "Design a sample" drew, for you and for the comparison at the end. You put nothing here.

## The page saves here

- `sample.csv`: every point with the map class it was drawn from.
- `sample.geojson`: the same points for a GIS.
- `sampling.json`: the sampling record, with the design, the seed, the class areas and the checksums of the files.

The sampling plan is one page to print. Press **Print the sampling plan**, choose Save as PDF in the print window and save it here yourself.

## Used in

- "Compare a map with the labels", step 2: choose `sampling.json` and `sample.csv` together with the labels. The page then checks that the map, the points and the labels belong together, and it takes the class areas from the record.

## Good to know

- Never send this folder to an interpreter: its files name the map class of the points.
- Do not change the files. Their checksums are in the sampling record.
- If you draw again, the new files get a number (`sample_2.csv`). Use the set whose points were labelled.
