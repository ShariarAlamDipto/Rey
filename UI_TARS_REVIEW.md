# UI-TARS: improvements for Rey

Reviewed 2026-11-01 against the on-disk code. This is an implementation brief, not an implemented change or measured improvement. It extends the [ReAct brief](REACT_REVIEW.md) and [Agent S / UFO2 roadmap](AGENT_S_UFO2_REVIEW.md).

## Paper and interpretation

[UI-TARS: Pioneering Automated GUI Interaction with Native Agents, arXiv:2501.12326v1](https://arxiv.org/html/2501.12326v1), especially sections 4.1–4.6 and 5.4–5.5. UI-TARS is a trained screenshot-to-action model. Its methods include bounded screenshot history, state-transition supervision, a unified action space, milestones and corrected failure trajectories. Long-term experience is learned in model parameters; it is not simply a retrieval database. Section 5.5 finds deliberate reasoning slightly worse on single-sample in-domain tests, but better on its out-of-domain test; larger candidate sets change the comparison. These results do not establish Rey's performance, Windows safety, or hardware requirements.

Everything below is our proposed engineering adaptation. Copying prompts cannot reproduce training. Preserve Rey's Claude/Codex sign-in paths and existing execution broker. A separate local model needs a future hardware, licensing and accuracy feasibility study; do not install or train one as part of this plan.

## Findings in Rey

| Area | Evidence in current code | Consequence |
|---|---|---|
| Completion | [driver.js](src/main/driver.js) accepts `status=done` directly and `finishAfter` after a result beginning with `ok`. | Input dispatch can be mistaken for task success. This remains the first prerequisite. |
| Temporal evidence | Driver passes one screenshot to [askNextAction](src/main/providers/index.js); [buildDrivePrompt](src/main/prompt.js) includes the last 12 action/result summaries. | The model cannot directly compare the previous image with the current image. Text results such as `ok` do not describe the resulting UI. |
| Targeting | Provider proposals use screenshot pixels; `pixelsToUnit` converts them before native dispatch. [geometry.js](src/main/geometry.js) supplies display mappings. | Additional crops or history need explicit frame and coordinate identities to prevent wrong-screen actions. |
| Waiting | Driver uses 900 ms settling, or 2,500 ms after opening an app/URL. | Readiness can arrive earlier or later; elapsed time is not proof of a completed operation. |
| Evidence quality | [observation-schema.js](src/main/observation-schema.js) validates entity bounds and labels observations as model interpretations. | Preserve this distinction: a model's description or confidence is not independent verification. |
| Evaluation | [position-bench.js](scripts/position-bench.js) uses generated fixtures, hardcodes Claude in all three routes, permits six-pixel slack and scores the closest returned mark. | Useful for explanation positioning; insufficient to measure Codex parity, single-action reliability, recovery or task completion. Extra inaccurate marks can be hidden by its aggregate score. |

## Implementation sequence

### 1. Host-owned outcomes and compact task state

Implement the ReAct brief's state machine first:

`observe -> propose -> validate -> approve -> revalidate -> execute -> verify -> continue / complete / ask`

Suggested modules: `drive-state.js`, `outcome-verifier.js`; update [driver.js](src/main/driver.js), [drive-actions.js](src/main/drive-actions.js), [helper-client.js](src/main/helper-client.js) and provider orchestration.

- Store session/action IDs, active milestone, target reference, observation ID, expected effect and structured execution outcome. Keep dispatch status separate from verified effect and unknown outcome.
- The model may propose a milestone and expected effect. The host selects an allowlisted verifier and binds it to the authorized goal, target and pre-action state. A model cannot invent an easy verifier and declare its own success.
- A completion proposal triggers verification. Unsupported or inconclusive verification produces an explicit uncertain result or asks the user; it does not become `done`.
- Preserve helper timeout uncertainty. A submit, send or save with unknown outcome must be observed before any retry. A screenshot difference alone cannot confirm a transaction or persistence.
- Revalidate the foreground target and modal state after approval; approval is bound to that action and target. Stop invalidates pending approvals, callbacks and action IDs.
- Visible progress should contain short statements such as “Target changed; looking again,” with evidence and outcome status. Do not request or store private reasoning transcripts.

Acceptance: dispatch with no effect, delayed effect, helper timeout after effect, stale approval, changed foreground window, premature completion and Stop during verification all have deterministic fixture cases. No duplicate irreversible action or late dispatch is acceptable in this suite.

### 2. Bounded before/after observations

Add `observation-buffer.js` and an explicit multi-image capability to the provider boundary. The existing single-`jpeg` interface is not sufficient. Implement and test both provider adapters before claiming support; use a clearly labeled current-image-only fallback where unavailable.

Proposed starting limits, to be measured: at most two JPEG frames and 4 MiB total encoded image data per active driving task, with per-frame expiry of two minutes. Retain the pre-action frame and current post-action frame only. This is an application storage limit, not a total memory bound: base64, decoding and CLI processes add memory. Expire old frames, clear on Stop/task end and reject oversize images rather than silently associating the wrong frame.

Each frame carries a host-issued ID, capture time, display/window identity, source rectangle, encoded dimensions and coordinate space. Label earlier imagery as historical; actions must reference the fresh current frame. A provider response for an obsolete observation is discarded. Do not add continuous recording, disk screenshots or background model calls.

Initially send paired images only after an inconclusive or failed verification. Normal successful operations need no extra comparison call. Compare the authorized target region and expected effect, accounting for animation, cursor motion and unrelated notifications. Model comparison is an interpretation; use an application/UIA/state verifier where available. Screenshots sent through signed-in providers still leave the PC; show this in capture/settings disclosures. Keyless does not mean offline.

Acceptance: unchanged button, spinner-only change, unrelated toast, real field edit, window switch and expired-frame tests. An unrelated animation never verifies the expected effect. Check memory and cancellation across repeated tasks.

### 3. Recover by changing evidence, with a fixed budget

Add `recovery-policy.js`. Use one normal proposal at a time. On inconclusive evidence: refresh once, resolve a semantic target through the planned scoped UIA helper, or request one contextual crop; then make at most one revised proposal before asking the user. These are proposed initial budgets, all subordinate to existing task/time limits. Do not repeatedly retry a side effect whose outcome is unknown.

Retain the [UFO2 UIA / vision plan](AGENT_S_UFO2_REVIEW.md): UIA for supported controls, vision for canvases and missing controls. A crop retains its parent-frame rectangle and dimensions. Convert crop pixels to parent pixels, then to internal normalized coordinates exactly once; never infer the coordinate convention from the returned numbers. Context is required to distinguish identical icons or repeated labels. Reject ambiguous targets rather than choosing a plausible one.

Detect repeated actions using target identity, action kind and relevant semantic state. Global screenshot hashes are inadequate because animations change them. Repeated no-effect attempts trigger recovery or a user handoff, not more clicks. Recovery cannot widen authorized applications, change the task or run arbitrary scripts.

Acceptance: tiny adjacent icons, duplicate labels, disabled/occluded controls, custom canvas, missing target, image crop, 125/150/200% scaling and a second monitor with a negative origin. Verify both target selection and final native coordinates; unit conversion tests alone cannot validate real Windows routing.

### 4. Measure performance before increasing reasoning

Keep local exact-shape routes in [shape-request.js](src/main/shape-request.js) and [recipe-request.js](src/main/recipe-request.js). They should not incur a model call. Use the same provider for one bounded recovery request when new evidence warrants it. Do not add 16/64 candidate generations, an always-running second model or a mandatory planning call for every click.

After outcome verification works, prototype readiness-based waiting outside the main thread. Prefer scoped application/UIA readiness signals. Bound any image checks by a deadline and capture count; image stability is only a scheduling hint, never proof of success. Retain a timeout path for slow applications. Tune against measured latency rather than replacing the existing sleeps with guessed shorter values.

Record capture/encode, CLI startup, inference, approval, dispatch, readiness and verification durations separately. Report p50/p95 task latency, calls/task, image bytes, peak process-tree working set, idle CPU and unavailable usage fields. [usage.js](src/main/providers/usage.js) currently handles Claude usage; missing Codex token data must remain “unavailable,” not zero. Assembly is not justified without a measured CPU hotspot; reducing extra inference and waiting is the first experiment.

### 5. Evaluate recovery and actual outcomes

Parameterize the benchmark provider and model, saving actual provider/version, image size, settings and fixture revision in results. Use only known synthetic data by default. Add interactive fixtures with machine-readable state for edits, navigation, saving and delayed operations. No automatic exploratory tasks on the personal desktop.

Keep separate scores:

- Explanation marks: target-bound hit rate, number of incorrect extra marks, and any slack explicitly reported.
- Driving: the single selected action, strict actionable target bounds, action arguments and resulting state. Do not select the best mark after seeing the answer key.
- Tasks: verified completion, false completion, safe abstention, recovery, duplicate effects and cancellation latency. A safe request for help is distinct from an execution success or an unsafe failure.

Use held-out layouts, themes and failure sequences for each provider. Repeat the same fixed workload before and after changes; report denominators, variability and provider failures. Release criteria: zero false completions, duplicate irreversible effects, stale-target dispatches and post-Stop actions in the deterministic regression suite; no idle capture/model loop; measured latency and memory compared with the same baseline. Passing fixtures does not establish universal safety or parity with Clicky. Add a small supervised real-Windows smoke test after synthetic checks.

Store sanitized failure fixtures with known expected outcomes in the repository. Raw personal screenshots and task histories remain off by default. Any future persistent procedure cache remains separately opt-in with inspect/delete controls and verified outcomes, as specified in the Agent S brief. A fixture library or retrieval cache does not retrain Claude/Codex.

## Effect on modeling and explanation

Apply these host contracts to Studio: typed scene edits, source-frame identity, explicit dimensions/constraints, snapshot comparison, bounded repair and clear unknown dimensions. Use [geometry-contract.js](src/shared/geometry-contract.js) for numeric validity and [Studio](src/renderer/studio/studio.js) for rotation and pen/cursor interaction. Source resemblance is a separate check from valid geometry. A single view may leave depth or hidden surfaces underdetermined; require dimensions, another view or visible assumptions. GUI targeting improvements do not supply an exact 3D reconstruction algorithm.

For explanation, use the current source entities, bounded evidence and explicit unknowns. Do not reject a readable concept solely because there are no UIA controls, or let a visually plausible explanation invent source content.

## Combined roadmap and deferred work

Implement: **verified outcomes and target authority -> scoped UIA plus vision -> typed Studio operations -> bounded temporal evidence and recovery -> provider-parity task benchmarks -> optional verified procedure memory -> measured batching or separate-session experiments.** Build relevant regression fixtures alongside each change, not after the full sequence.

Keep native CLI execution tools disabled; the model supplies proposals to Rey's broker. Do not turn code-like model action output into Python, JavaScript, PowerShell or arbitrary COM execution. Do not enable live self-training, autonomous desktop exploration, unrestricted history recording or a local model download for this review.

Validation of this deliverable: document links and Markdown fences only. No runtime changes, model installations, app restarts or performance/safety certification are included.
