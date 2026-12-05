# Career pilot and placement plan

## Repository baseline

SkillStitch uses Next.js App Router for learner and staff workspaces, Supabase Auth and Postgres for access and records, and a private FastAPI/ONNX service for authored learning content. Career Explorer, onboarding, the roadmap and Practical Studio share a catalogue of 60 pilot careers and 55 knowledge skill areas. Each career has foundation and intermediate milestones and a versioned practical case. Production role IDs come from the database. Course progress, rolling knowledge scores, reviewed practicals and XP record different outcomes.

Practical Studio already freezes submitted work and its rubric and limits mentor access to explicitly shared versions under the active assignment. The staff dashboard reports participation and the mentor workspace tracks assigned learners. Semester cohorts, training assignments and comparably scored before/after measurements need their own model. Existing career cases use synthetic inputs and human rubrics. The specialist and human learner protocols are prepared and awaiting participants.

## Parallel delivery

| Workstream | First increment | Acceptance |
| --- | --- | --- |
| A · Job-specific gaps | Compare pasted qualifications and responsibilities against saved knowledge evidence and the shared skill catalogue. Show matched text, qualification priority, unmapped requirements, and a preparation step with a resource where available. | All 55 skills are eligible regardless of the selected career. Text stays in the browser. Scores and unassessed skills are distinct. Preferred, alternative, and unmapped requirements remain visible. |
| B · Skill Passport | Preview and export a dated, learner-owned evidence record with knowledge scores, assessment results, and versioned practical rubric decisions. | Export matches the selected scope, omits private content by default, excludes withdrawn submissions, and identifies the evidence source and accreditation status. |
| Shared · All 60 pilots | Show the actual level-specific brief in Career Explorer and provide access to job-gap analysis and the passport from each pilot. | Both levels match Practical Studio on title, deliverable and rubric. |
| C · Executable practicals | The SQL sandbox and spreadsheet exercise check work against two synthetic datasets. Learners can save versioned results. Next, add isolated code tests, debugging and role-specific case extensions. | Deterministic parallel variants, observable edge-case feedback, saved run results, and versioned rubrics. Learner code runs in an isolated runner with CPU, memory and time limits and no network or production credentials. |
| D · Placement dashboard | Introduce institution-scoped cohorts, semester enrollment, comparable baseline/follow-up assessments and targeted training assignments. Use outcome records from B and C. | Staff access is scoped by institution and cohort. Compare matched learners on the same competency and assessment version, show sample sizes and missing follow-ups, and track assignment completion separately from improvement. |
| E · Employer challenges | Bring 120 existing briefs into the specialist process. Start external review with one technical and one nontechnical role, then expand by career family. | Each published employer challenge has documented contributor authorization, entry-level task scope, de-identified inputs, deliverable, separate rubric and competency mapping. Keep authored, employer-reviewed and employer-designed provenance explicit. |
| F · Competency upkeep | Keep the pinned O*NET baseline, compare updated occupational files on their release cadence and review proposed changes with placement staff and employers each semester. | Record geography, release/date, occupation ID, license, source field, local changes and reviewer decision. Produce a human-readable diff before publishing. Keep prior catalogue and assessment versions attached to saved records. |

The first release candidate implements A and B on the current schema, updates both levels of the shared career preview, adds SQL and spreadsheet exercises in C, and provides the comparison tool for F. Learners can save SQL and spreadsheet check results to Skill Passport. Use those versioned outcomes when implementing institution-scoped placement reporting. Run employer review and source monitoring alongside that work. Readiness for rollout requires a local learner flow, cross-owner and staff scope tests, and the existing human pilot and specialist review against the candidate build.

## Learner feedback and question update

Each matched competency offers a six-question practice session that can be taken outside the learner’s current career path. Learners can keep the posting in their current tab to return to the plan after taking a check. Results are recorded through the existing verified assessment flow. Practice feedback groups misses by skill, shows the learner’s chosen and correct answers, and links to reference material. The SQL sandbox diagnoses output columns, repeated or missing customers, paid totals and ordering.

Focused practice includes 24 original workplace scenarios for SQL, spreadsheet analysis and workplace communication across foundation and intermediate difficulty. Each focused session in those areas selects three scenarios for its difficulty and fills from eligible bank questions. Wrong choices have an explanation of their specific consequences. Other skills use their existing eligible bank. The scenarios use fictional data and reference official [SQLite documentation](https://www.sqlite.org/lang_select.html), [Microsoft Excel guidance](https://support.microsoft.com/en-us/excel/get-started/overview-of-formulas-in-excel) and [Government Digital Service writing guidance](https://www.gov.uk/service-manual/design/sending-emails-and-text-messages).

## Spreadsheet practice

The invoice exercise asks learners to calculate paid totals and open-invoice counts by department, then reconcile total paid. Each of the seven formulas must work on the example and on another ledger with different amounts and department order. The result shows the learner’s example output, the expected value, and a next step for each formula. Fill-down adjusts relative references and fills empty cells while keeping fixed references and existing work.

The calculator supports SUM, SUMIFS, and COUNTIFS with A1 references, numeric arguments, and exact criteria. The practice uses fictional invoice records and follows the documented conventions for [SUMIFS](https://support.microsoft.com/en-us/excel/sum-values-based-on-multiple-conditions), [COUNTIFS](https://support.microsoft.com/en-us/excel/functions/countifs-function), and [relative and absolute Excel references](https://support.microsoft.com/en-us/excel/switch-between-relative-absolute-and-mixed-references).

## Saved practical results

Spreadsheet feedback now puts cells that need review first and stays visible while the learner revises. The worksheet labels that feedback as the previous check until the revised formulas are graded.

After checking SQL or spreadsheet work, learners can choose Save result. Skill Passport shows the exercise version, individual check outcomes and date. Its JSON export and the full account-data export include the saved results. The record excludes formulas, queries and dataset output. Saves are scoped to the learner and retries return the same result ID. Demo results expire with the demo session. Apply the [ordered database release](DATABASE_RELEASES.md) to enable saves for real accounts.

## Latest source comparison

The 30.3-to-31.0 comparison on 4 December 2026 matched all 60 catalogue careers to their pinned occupation titles. Nineteen mapped careers had changes to reportable importance ratings, and none had changes to listed in-demand software. The 31.0 occupation-file checksum matched the pinned catalogue checksum. These changes are review inputs. SkillStitch curriculum scores and requirement weights require a separate editorial decision.

## Sources and review decisions

The current catalogue pins O*NET 31.0 and records its source checksum and local adaptations. O*NET's U.S. occupation profiles and [downloadable database licensing](https://www.onetcenter.org/license_db.html) provide one baseline. The European Commission's [ESCO occupation and skills classification](https://esco.ec.europa.eu/en/about-esco) is an additional cross-check where geography and reuse terms fit. Check national or local frameworks for the intended placement market.

To review an official release, run `python scripts/review-career-competencies.py --candidate 31.0`, substituting the release under review. The baseline defaults to the catalogue’s pinned release. Supply `--baseline 30.3` to review the previous release against 31.0. The report includes all catalogue careers, matching occupation titles, changes to non-suppressed importance ratings and changes to software explicitly marked in demand. Its public inputs carry URLs and hashes. Redirect output to a file under `ml/runtime` to retain the review artifact. The script leaves publishing decisions with reviewers.

Use individual job descriptions as learner-controlled input and use separately licensed or expressly contributed postings for aggregate updates. Capture employer feedback through an approved partner and document the role, market, hiring level, tasks and approval to publish. Prioritize observed employer tasks in a posting analysis. Require corroboration from the target market before changing a catalogue-wide competency, and preserve disagreements as scope notes. Never infer employer participation from a public job ad or framework mapping.

Use the [learner protocol](LEARNER_PILOT.md) and [specialist review pack](PILOT_ENGINEERING_20261110.md) to collect feedback by role and level. Track requirement extraction corrections, independent learner completion, rubric agreement, and evidence coverage. Record software checks and independent review as separate results.
