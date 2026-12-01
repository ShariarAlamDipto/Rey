# Task continuity and OneNote paper workflow

The reported attempt was traced through the local log and conversation transcript. The first request specified October 2019, while subsequent model-generated goals omitted the date. Later attempts started with an empty action history. Each attempt stopped on mouse takeover. No recorded outcome established that either paper had been inserted.

## Changes

- `controller.js` retains the original user request and bounded user conversation context alongside the model's proposed goal. The original request is passed to the executor. The provider prompts no longer request a separate “Yes, do it” approval after session PC access is granted; clarification questions must not include an executable task.
- `task-context.js` owns a session task record and action journal. “Continue your work” resumes that exact record without another conversational inference. Stop retains progress; starting/loading a conversation or clearing history removes the active task reference. Task records do not persist across quitting Rey.
- `prompt.js` includes the original requirements, observations and complete retained action history. It no longer discards everything before the last twelve actions or truncates typed searches to sixty characters and source URLs to 120 characters.
- Paper-to-OneNote tasks receive an explicit workflow: inspect both question-paper covers, confirm the requested session, retain source URLs and downloaded paths, select the intended OneNote destination, insert as printouts when requested, and inspect the rendered pages. A missing exam year blocks execution before inference. The workflow asks about a missing format/destination instead of guessing.
- The executor rejects off-topic or date-dropping paper searches through URL query parameters and explicitly identified search fields. It bounds correction attempts and catches repeated searches separated by other actions.
- The strict action schema now includes bounded observations and printout evidence. Completion requires evidence for both requested papers and their exam session. Evidence can come from separate screenshots in the same run, and is rechecked after resume. Opening OneNote alone does not satisfy completion.

Existing bounds remain 25 action proposals and eight minutes per run. The retained task journal has a 64-action session limit. Observations are capped at 1,200 characters per proposal and printout evidence at two entries of 800 characters. There are no new background agents or per-click planner calls. A rejected completion gets one further verification opportunity before returning for help.

## Limits

These are task-continuity and execution-guard improvements, not a verified OneNote integration. Printout evidence is the model's interpretation of captured screens; it is not an independent OneNote page-content check. Search guards cover explicit query parameters and identified search fields, not all navigation or all possible wrong clicks. The current executor still uses screenshot coordinates and native input, without a typed PDF-download or OneNote adapter.

The next reliability step is a bounded document adapter that validates downloaded PDF identity and a OneNote adapter that binds to an exact destination, inserts once, and reads back the resulting page content. The real paper-download-and-insert workflow has not been executed or validated by this change.

Microsoft documents the difference between [printing a document to OneNote](https://support.microsoft.com/en-us/onenote/print-documents-and-files-to-onenote) and a file attachment. Its [OneNote API image/file documentation](https://learn.microsoft.com/en-us/graph/onenote-images-files) describes PDF page rendering for an authenticated Graph integration. No Graph permissions or account connections were added.

## Verification

334 unit tests passed, including fifteen task-continuity and paper-workflow regressions. Tests use synthetic observations and mocked browser/input boundaries. They cover date preservation, resume without re-inference, retention of the first paper after more than twelve actions, blocked off-target searches, missing-year clarification, separate-page evidence, stale-evidence rejection and false completion.

See `artifacts/task-context-tests.txt` for the test output. The synthetic live Codex action-schema check passed with the expanded schema and correct screenshot-pixel conversion. It is recorded separately in `artifacts/codex/action-proposal-result.json` and executed zero desktop actions. The fixture now supplies its image dimensions, matching the production driver.
