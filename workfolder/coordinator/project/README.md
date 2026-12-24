# project: points, classes and the project file

What an interpreter needs beside the image. These are the files you may send.

## You put here

- **Points of your own**, if you did not draw them with "Design a sample". CSV with x and y or longitude and latitude, GeoJSON, GeoPackage, or a Shapefile zipped into one file. A column with point ids is best. There must be no column with the map class.
- **A class list**, if you do not want to type the classes. CSV with one class per line, or JSON.

## The page saves here

- `points.csv`: the points for interpreters, from "Design a sample". It has no map class in it.
- `points_project.json`: the project file, with the bands, views, classes and the order of the points. It begins with the name of your points file.
- `points_share.json`: one small file with the project and its points, when **Share** offers it.

## Used in

- "Design a sample", step 3: the class list
- "Set up a labelling project", steps 3 and 5
- To change a project you saved, choose **Open its project file** in step 1 of "Set up a labelling project"

## Good to know

- Every interpreter needs exactly the same points file. Do not change it and do not save it again from a spreadsheet: the page would refuse it.
- After a second draw there is also `points_2.csv`. It belongs with `sample_2.csv` and `sampling_2.json`.
