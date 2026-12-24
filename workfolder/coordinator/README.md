# Point Verification work folder: the whole assessment

One folder for one accuracy assessment, from the classified map to the report.

Point Verification runs in your browser: https://nickkoro21.github.io/point-verification/ The pages read the files of this folder on your computer and do not upload them.

`CHECKLIST` has the steps in order and the files each one needs. The `README` in each subfolder has the details. Every text is here twice, as Markdown (.md) and as PDF, with the same words.

## What goes where

| Folder | You put here | The page saves here |
|---|---|---|
| `map` | The classified map, and an area of interest if you have one | A copy of the map with overviews, and the polygons you draw |
| `images` | The images to label on | Copies of an image |
| `project` | Points and a class list of your own, if you have them | The points for interpreters and the project file |
| `sample` | Nothing | The full sample and the sampling record |
| `labels` | The labels and records you receive | Your own labels and records |
| `report` | Nothing | The accuracy report and its tables |

## How to work with it

**In Edge and Chrome.** On the start page press **Set up a work folder**, then **Choose or make the folder**, and choose this folder. Each step then offers the files it finds in the matching subfolder, and every result is saved in its place. On a later visit press **Connect it**: the browser asks once for the whole folder.

**In Firefox and Safari.** These browsers cannot give a page a folder. Open your files from the subfolders yourself, and move each result from your downloads to the subfolder named in the table. There the names of the results are longer: many begin with the name of your map.

The page never changes or removes a file that is already here. A result made again with other contents is saved beside the first one with a number (`sample_2.csv`), and files saved together get the same number.

## One folder for each project

- A new map or a new area is a new project. Give each one its own folder and a clear name, for example `lesvos_landcover_2021`.
- To start the next project, press **Work folder** at the top of any page, then **Change the folder**, and make a new folder. The page adds the subfolders and these texts.
- To go back to an earlier project, choose its folder again. The page remembers one folder at a time.
- If you move or rename the folder, choose it again.

## With or without an API key

Every step works without a key. With your own Anthropic API key, the **AI** button at the top of the pages adds two things:

- an assistant that explains the page and, when you allow it, finds and opens files of this folder;
- an AI interpreter that labels the points as one more interpreter.

What they are shown is sent to Anthropic, and the cost goes to your account there. Do not keep the key in this folder, because you may send files from it to other people.

## What an interpreter may get

Interpreters must not know what the map says about a point.

- To send a project, press **Share** in step 6 of "Set up a labelling project". It makes a link, one small file, or the folder `for_interpreters`.
- If you send files yourself, send the points file and the project file from `project`, and the image from `images`. Nothing else.
- Never send `map`, `sample`, `report` or the labels of another interpreter.
- Points of your own must not have a column with the map class.
