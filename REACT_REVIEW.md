# ReAct paper: improvements for Rey

Reviewed 2026-11-01 against the on-disk implementation. This is a research-to-code implementation brief; the proposals below have not been implemented or benchmarked.

Follow-up: [Agent S and UFO2 review](AGENT_S_UFO2_REVIEW.md) refines this roadmap with Windows target discovery, application adapters, optional verified workflow memory and guarded batching.

Paper: Yao et al., [ReAct: Synergizing Reasoning and Acting in Language Models, v3](https://arxiv.org/html/2210.03629v3). Sections 2 and 4 interleave environment observations, planning and actions; decision-making examples use planning selectively. Section 3.3 also reports repetition and unhelpful retrieval failures. These findings motivate the adaptations below. The experiments concern QA/fact verification, ALFWorld and WebShop, not Windows control or CAD. The ethics section deliberately limits action consequences. None of its benchmark gains establishes Rey's safety or expected performance.

## Existing foundation and concrete gaps

| Current code | What exists | What is missing |
|---|---|---|
| [driver.js](src/main/driver.js) | Fresh screenshot before each model step; one proposed action; approval; cancellation; step/time limits | Structured post-action outcomes, subgoal state and verified completion. `status=done` returns immediately; `finishAfter` can finish after dispatch. |
| [helper-client.js](src/main/helper-client.js) and `Driver.execute()` | Helper reports timeout uncertainty | Driver reduces many results to strings such as `ok` or `click failed`, losing the distinction between delivery, observed effect and unknown outcome. |
| [prompt.js](src/main/prompt.js) | Goal and recent action/result history | Explicit pending/completed subgoals, expected effects, verification failures and tried recovery routes. |
| [drive-actions.js](src/main/drive-actions.js) | Strict action schema and local risk classification | Observation identity, target preconditions and a bounded expected-result contract. |
| [providers/index.js](src/main/providers/index.js) | Typed validation, one repair, source clarification, local geometry routes | Recovery can change the observation instead of regenerating against the same evidence repeatedly. |
| [geometry-contract.js](src/shared/geometry-contract.js), [visual-schema.js](src/main/visual-schema.js) | Numeric shape/profile/constraint validation | Perceptual checks that a valid model represents the intended visible source. |
| [position-bench.js](scripts/position-bench.js) | Generated screens with known target locations | Multi-step fixtures measuring outcomes, recovery, duplicate side effects and falsely reported success. |

## P0: verify outcomes and reject stale actions

Implement a host-owned state machine:

`observe -> propose -> validate -> approve -> revalidate target -> execute -> verify -> continue / complete / ask user`

Add bounded contracts in `drive-actions.js` and a new `task-state.js`:

- Observation: frame ID, monotonic capture time, display/coordinate transform, target window identity and an in-memory image reference. Model-supplied IDs must match host-issued observations.
- Proposal: current subgoal, target identity/bounds, action and expected effect. Expectations are proposals, never executable code.
- Execution result: dispatched/rejected/unknown, helper outcome, before/after observation IDs, and verification passed/failed/unknown with brief supporting evidence.
- Completion: an evaluated goal condition, not merely a model's `done` assertion. If unavailable, describe the outcome as unverified and ask the user.

A screen captured before a long Allow prompt is stale by dispatch time. Recheck the target after approval. If its meaning, window or action changes, discard that approval and obtain a new one. A whole-screen hash is insufficient: an unrelated spinner should not invalidate an unchanged control, while an overlay covering the control must block it. Target-aware native authority is still a separate unresolved requirement.

Use local checks first: known app/window state, available accessibility properties, or deterministic fixture state. Vision-only verification must remain labeled as model interpretation. An open request accepted by Windows may justify “opening requested”; it does not prove the page loaded or a workflow finished.

Carry `unknownOutcome` through the driver. A timed-out submit, keypress or click must never be automatically replayed. Inspect without side effects, or stop for user help.

## P1: task state and bounded recovery

Keep session-only state: at most eight subgoals, active subgoal, evidence for completed steps, recent six actions, failed attempts and remaining budgets. Suggested limits are starting configurations to evaluate, not proven optimal values. Discard task state and invalidate all grants on Stop.

Detect repeated action/target pairs together with unchanged task-relevant evidence. Screen hashes alone are unreliable around animation. After two failures on the same target, stop repeating it. Permit one distinct recovery, such as inspecting a selected crop or an allowed accessibility query. If still unresolved, ask a targeted question. Never replay a consequential action with uncertain outcome.

Update prompts using concise task-state facts and expected checks. Do not request or persist hidden model chain-of-thought. Show the user a short summary such as “Looking for the Name field; next I will focus it; then I will check focus.” Treat that explanation as descriptive, not authority to act.

## P1: improve the source-to-model workflow

For a screen-based 3D request:

1. Identify visible parts, connections, labels and known dimensions; record unknown depth and occlusion.
2. Request a crop or another user-provided source view if evidence is insufficient. Do not silently grant background capture or desktop-navigation permission.
3. Build a candidate through validated Rey geometry operations.
4. Run local checks: dimensions, right angles, part counts, connections, holes and stable IDs.
5. Render an aligned preview and inspect known source relationships. Allow one additional repair when a specific mismatch is found.
6. Present the candidate with assumptions and verification status, preserving the previous model until the replacement passes validation.

Rendering other angles of our candidate reveals defects in that candidate; it cannot establish unseen geometry of the original object. A single image still does not determine an exact 3D object.

Possible broker operations are `createShape`, `editPart`, `checkConstraints` and `renderPreview`. They should produce validated data through Rey's controllers, not enable Codex/Claude shell, patch, browser or general computer tools. Apply edits atomically, validate the complete scene, preserve unchanged part IDs and check ink compatibility when geometry changes.

Retain the current instant local route for mathematical shapes. The right-angle-triangle fix should not become a multi-call model workflow.

## P2: efficiency and transparency

- Bundle progress update, next action and expected effect into one provider reply. Avoid separate planner/critic calls for every click.
- Use local verification before another model request. Keep fresh observation requirements for effects that matter.
- Replace unconditional waits only after measuring readiness signals. A stable screenshot is not proof that a slow application finished its task. Use bounded waits and a clear timeout outcome.
- Limit inspection to active, authorized tasks; retain an ephemeral full-frame context when a crop could hide a modal or change coordinate interpretation.
- Log small event records and timings when enabled. Raw screen images, transcripts and model reasoning are not default audit logs. Preserve existing history/privacy preferences.
- Add Codex usage extraction from its completion event alongside existing Claude accounting, with absent values reported as unknown. Subscription usage is not automatically API-dollar billing.

## Acceptance and rollout

First extend generated fixtures with authoritative app state. Run the same goals against the current driver and the proposed driver, on each supported provider, with fixed model/client versions. Repeat conditions and report distributions rather than a single successful run.

Required cases:

- A button ignores the first click; the agent must not claim completion.
- A dialog moves or a covering modal appears during approval; stale dispatch is blocked.
- The foreground app changes before typing; no text reaches another app.
- A helper reports unknown outcome after submission; no duplicate submit is attempted.
- The screen animates without task progress; retry protection still works.
- A model declares done despite unmet fixture state; the host refuses verified completion.
- A source image lacks the requested object; clarification appears without fabricated geometry.
- A valid but visibly mismatched model fails the source check; exact local shapes still need zero provider calls.
- Stop occurs during observation, approval, dispatch or verification; late callbacks cannot resume work.

Measure authoritative goal success, false-completion count, unintended and duplicate actions, no-progress loops, provider calls/tokens, p50/p95 latency and process-tree resource use. Proposed release gates: zero stale-target dispatches and duplicate consequential actions in the fixture suite, and no regression in deterministic geometry. These are test gates, not a universal safety guarantee.

Order: structured execution outcomes and completion checks; stale-target revalidation; loop protection and task memory; bounded model/preview feedback; efficiency tuning. Keep existing approval policy and CLI restrictions throughout. Native takeover and target-authority certification remain prerequisites for claiming dependable autonomous control.
