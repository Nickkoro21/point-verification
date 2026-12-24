# Checklist: the whole assessment

Each page shows its steps on the left, with the same names as here. Details are in the `README` of each subfolder.

## Before you start

- [ ] **Work folder.** Make one folder for this project and choose it with **Set up a work folder**.
- [ ] **Your files.** Put them in the subfolders. No map or image of your own? Step 1 of A and step 1 of B can find a free one.
Files: the classified map in `map`, the image in `images`

## A. Design a sample

- [ ] **1. Classified map.** Choose the map you want to assess.
Files: the map, from `map`
- [ ] **2. Area of interest** (optional). Choose the polygons, or draw them.
Files: the polygons, from `map`
- [ ] **3. Classes.** Check the names and the areas.
- [ ] **4. Design.** Choose the design and the number of points.
- [ ] **5. Constraints.** Check the distances and the spare points.
- [ ] **6. Draw and export.** Press **Draw the points**, then **Download all (4 files)**.
Saved: `points.csv` in `project`, the other three in `sample`

## B. Set up a labelling project

- [ ] **1. Raster.** Choose the image, or find a free satellite image.
Files: the image, from `images`
- [ ] **2. Bands.** Check what each band is.
- [ ] **3. Points.** Choose the points for interpreters.
Files: `points.csv`, from `project`
- [ ] **4. Coordinate systems.** Check that the points land on the image.
- [ ] **5. Classes and views.** Type the classes or load a list, then check the views.
Files: a class list (optional), from `project`
- [ ] **6. Session.** Press **Save project file**. To send the project, press **Share**.
Saved: the project file, in `project`

## C. Label the points

- [ ] **Interpreters.** Each one labels alone, with an id such as `interp-01`, never a name. To label yourself, press **Start labelling** in step 6.
- [ ] **Export.** Press **Finish and export**, then **Download all (2 files)**.
Saved: the labels and the record, in `labels`
- [ ] **Collect.** Put the two files of every other interpreter in `labels`.

## D. Compare a map with the labels

- [ ] **1. Classified map.** Choose the same map as in A.
Files: the map, from `map`
- [ ] **2. Reference labels.** Choose the labels of every interpreter, with their records and the sampling record.
Files: labels and records, from `labels`; `sampling.json` and `sample.csv`, from `sample`
- [ ] **3. Map class at the points.** Check how many points were read.
- [ ] **4. Class mapping.** Check every row, then press **I have checked this mapping**.
- [ ] **5. Sampling design.** Check the design and the class areas.
- [ ] **6. Report.** Read the warnings and accept them, then save the files.
Saved: the report and its tables, in `report`
