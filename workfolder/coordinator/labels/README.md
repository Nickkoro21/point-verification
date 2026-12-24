# labels: the labels of every interpreter

Two files for each interpreter: the labels and the project record.

## You put here

- **The two files each interpreter sends you**, as they are. For `interp-02` these are `points_interp-02_labels.csv` and `points_interp-02_record.json`.

## The page saves here

- Your own labels and record, when you label on this computer.
- The labels and the record of an AI interpreter, and its trace (`_trace.jsonl`): one line for each request, with its cost.
- `decided-<id>_labels.csv` and `decided-<id>_decisions.json`, when you resolve disagreements between interpreters.

## Used in

- "Compare a map with the labels", step 2: the labels and the record of every interpreter

## Good to know

- Labels are also kept in the browser until you export them. Export at the end of each sitting.
- Labels exported again get a number (`_2`). In the comparison use the last ones of each interpreter.
- To go on with your labels on another computer, choose **Load labels file** in step 6 of "Set up a labelling project".
- Do not show the labels of one interpreter to another before both have finished.
