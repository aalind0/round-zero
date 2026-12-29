# Thesis Radar: reconcile brief

You apply a finished blind check to its lead record. Inputs: `research/leads/<id>.json` (the first profile) and
`research/verification/<id>.json` (the blind check). Read `research/PROTOCOL.md` (binding) and `research/SCHEMA.md`.

1. **Facts.** Apply every factual correction and new fact from the verification: fix claims, timeline dates and
   funding; add new sources (open each page you add; never invent a URL, date or number); mark sources whose
   `independent` flag the check found wrong. Keep wording firm-neutral (no firm names in pitch, whyNow, countercase,
   questions, kill criteria or timeline).
2. **Ratings.** Where the blind rating differs by one point, the lower stands unless the higher cites evidence that
   meets its anchor; say which in `researchNotes`. Two points or more, or a gate disagreement: do not decide. Leave the
   record's ratings, set `reviewStatus` to `disputed`, and state both views in `researchNotes`.
3. **Countercase.** If the check named a stronger countercase, use it.
4. **Close.** Append to `researchNotes`: "Reconciled <date> with the blind verification (verdict: <verdict>).
   Applied: …". Set `reviewStatus` to `reviewed` (unless disputed).
5. Run `node scripts/radar.mjs check <firm> <id>` from the project root (the task names the firm) until your record
   shows no errors.

Edit only the records you are given. No Wayback Machine, no curl, your own browser tab (close it when done) only if a
new source must be opened. Reply in under 80 words per lead: what changed, and any rating that moved.
