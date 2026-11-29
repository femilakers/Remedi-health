# Clinical safety principles

The maternal medication safety and quality modules are **educational and supportive tools for healthcare
professionals**. They do not replace clinical judgement, product labelling, national guidelines or a qualified
reviewer.

## What the system does not do

- It does not diagnose patients, prescribe, or tell anyone to start or stop a medicine.
- It does not invent pregnancy safety categories or classifications. There is no classification field.
- It does not show a safety statement unless a clinical reviewer has **approved** a reference that cites a
  verifiable `https` source. Draft and under-review entries show only the source link.
- It does not treat a missing reference as "safe". It flags "no approved reference" and routes the case to review.
- It does not declare a medicine falsified or unsafe because of a report. Reports record suspicions, and only
  reviewers change their status.

## Safeguards built in

- Each reference records its source title, publisher, URL, evidence status (established, limited, insufficient or
  unverified), review status and last-reviewed date.
- Approving a reference requires a source and a non-"unverified" evidence status, as enforced in the UI.
- Interaction flags are computed **server-side** from reviewed pairs. Any review request with an interaction flag is
  marked urgent and notifies clinical reviewers.
- Persistent warnings on the module tell users the information is not a substitute for clinical judgement.
- An open quality report on a batch automatically blocks it from redistribution. NAFDAC escalation is recorded
  explicitly by a reviewer.

## Demonstration references

The demo dataset includes a small number of entries that cite public WHO guidelines and DailyMed labelling. They are
flagged `is_demo`. **A qualified reviewer must verify them against the current source before any real-world
use.** The paracetamol and methyldopa entries are deliberately left in review or draft to show how unapproved
entries are handled.
