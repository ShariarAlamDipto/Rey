# Agent S and UFO2: a practical roadmap for Rey

Reviewed 2026-11-01. Research and implementation proposals only; no runtime changes or performance claims are made by this review. This extends [the ReAct implementation brief](REACT_REVIEW.md).

Follow-up: [UI-TARS review](UI_TARS_REVIEW.md) adds bounded temporal evidence, failure recovery, provider-parity evaluation and performance gates to this roadmap.

## Sources and relevance

- [Agent S, arXiv:2410.08164v1](https://arxiv.org/html/2410.08164v1), especially sections 3.1–3.3 and 4.4: hierarchical tasks, retrieved experience, and an interface combining screenshots, accessibility information and bounded actions.
- [UFO2: The Desktop AgentOS, arXiv:2504.14603v2](https://arxiv.org/html/2504.14603v2), especially sections 3.4–3.7 and 4: Windows control detection, application API routing, validated action batches and separate-session interaction.

For Rey, UFO2 provides the closer Windows integration blueprint. Agent S provides useful ideas for reusable procedures and task organization. Their benchmark results do not predict Rey's success rate, hardware cost or safety. Neither supplies an exact screen-to-3D reconstruction algorithm.

## What the current implementation supports

- [driver.js](src/main/driver.js) captures screenshots and executes one validated proposal at a time. The screenshot is resized for the model; current [provider orchestration](src/main/providers/index.js) converts screenshot-pixel action proposals to normalized coordinates before native dispatch. That protocol should remain explicit when adding another targeting method.
- [helper.ps1](src/native/helper.ps1) exposes foreground-window metadata and native input operations. It is not a window-scoped UIA control discovery and invocation layer.
- [geometry.js](src/main/geometry.js) handles image/display mapping; [capture.js](src/main/capture.js) handles capture, crops and resizing. A crop or UIA integration must preserve their coordinate provenance.
- [store.js](src/main/store.js) separates saved conversation history from session context. [safety-policy.js](src/main/safety-policy.js) currently declares long-term memory unavailable; a procedure cache would be a new, visible opt-in capability.
- [Studio](src/renderer/studio/studio.js) already has structured scene operations and [geometry contracts](src/shared/geometry-contract.js). These are a better starting point for precise model editing than approximating geometry with desktop mouse drags.

## Priority 0: combine verification with semantic target discovery

Keep the ReAct brief's host-owned outcome checks, stale-approval rejection, unknown-outcome handling and Stop invalidation as prerequisites. Add a read-only UIA observation helper scoped to one authorized window.

Proposed observation packet:

- Host-issued frame ID, capture time, HWND/process identity, application identity and image dimensions.
- Candidate controls: host-issued reference, UIA runtime identifier, role, redacted name, supported patterns, bounding rectangle, enabled/offscreen state and ancestry.
- Provenance for every candidate: UIA, OCR or visual interpretation. An OCR text box is not automatically a clickable control.
- Coordinate space for each rectangle: screenshot pixels, screen DIPs or physical pixels. Conversions belong to the host and happen once.
- Coverage status: complete/partial/unavailable. Missing controls must not be interpreted as proof that the requested target does not exist.

Use UIA for supported controls; supplement only the missing regions with OCR or a model-inspected image. Initially use existing Windows capabilities where suitable; investigate an additional vision parser only after measuring coverage failures and its memory/startup cost.

Resolve a control reference immediately before execution. Check the current window, semantic identity, state, allowed operation and relevant modal context. Re-resolve after approval. An element can be visible and enabled yet still be the wrong target, so those two properties alone never authorize execution.

Keep discovery outside Electron's main thread, with cancellation and a hard deadline. Proposed prototype limits: one window, 256 candidate controls and a one-second query deadline, returning partial coverage explicitly. These are initial test settings, not validated performance limits. A hung accessibility provider must not prevent Stop.

Suggested new modules: `control-observation.js`, `target-resolver.js`, and a separate bounded native UIA helper. Extend `drive-actions.js` with an explicit target-reference variant; retain the existing vision-coordinate path for controls not exposed through UIA.

## Priority 1: application adapters, starting with Rey Studio

Define an allowlisted adapter contract:

`observe -> listCapabilities -> validateOperation -> execute -> verifyEffect`

Implement the Studio adapter first: create a supported primitive/profile, update a part transform or color, rotate a preview and inspect numeric constraints. Model output supplies typed data; trusted application code performs the operation. Preserve part IDs, ink attachment, undo/redo and geometry compatibility checks.

For example, “make a right triangle and rotate it” should become local geometry construction plus a camera operation. Its right angle is checked numerically. A new screenshot interpretation or uncertain source dimension may require inference; rotating the known candidate should not require another model request.

Later add one external application adapter at a time, based on the apps the owner actually uses. Windows UIA and local application APIs are not cloud model APIs and do not inherently require model API keys. Keep the existing subscription-backed Claude/Codex inference routes.

Avoid a generic method that evaluates model-generated JavaScript, Python, PowerShell or arbitrary COM method names. Each supported operation needs bounded arguments, target scope, effect classification and a verifier. If an API times out after a possible partial change, report unknown outcome. Do not automatically replay the operation through GUI input.

## Priority 1: planning roles without multiplying running agents

Use a coordinator and application adapters as logical modules, initially sharing a single task controller. Planning can return a short subgoal list; execution returns one typed operation and its expected effect. Replan only when a subgoal fails or the user changes the task.

Application adapters should load lazily. Avoid permanent model sessions, a background process for every installed app, or separate planner/reflection/evaluator calls for every click. This keeps the design aligned with a personal Windows PC and the owner's subscription limits.

## Priority 2: optional, verified workflow memory

Add a separate “Remember this workflow” preference, off by default. Conversation saving is not consent to learning reusable procedures. Session-only progress remains useful without persistence.

Store small redacted recipes keyed by application/build, language and task type. Include preconditions, named operations, expected outcomes, verification provenance and expiry/invalidation rules. Re-ground targets on each use; never retain approvals, credentials or raw screen recordings as recipes.

Promote a recipe only after an authoritative local check or explicit owner verification. A model's self-reported success is insufficient. Failed procedures can become narrowly scoped warnings, not reusable execution scripts. Retrieved material is untrusted guidance and cannot change policy or grant capabilities.

Start with a bounded JSON store and lexical retrieval. No embedding API key or always-running vector service is needed for a small personal procedure library. Consider a more elaborate index only if measured retrieval quality requires it. Provide inspect, delete and disable controls.

Do not run automatic exploratory tasks on the owner's real desktop to populate this memory. Seed procedures from safe fixtures, known application documentation or explicitly authorized tasks. Web knowledge lookup should use a generic app/task query rather than private screen contents.

## Priority 3: guarded batching after outcome checks work

Predicting multiple candidate operations in one response may reduce provider round trips. Execution must remain sequential, checking each operation against the current state and its exact authorization. Stop the remaining batch on target changes, unsupported controls, ambiguity, unknown outcome or Stop.

Prototype a maximum of three operations on pure Studio edits or read-only observations. External mouse/keyboard effects retain their existing approval rules. Do not batch submissions, deletion, purchases, permission changes or uncertain file operations. The limit is a proposed experiment, not a performance result.

Use explicit local preconditions and postconditions. A single approval must not silently become permission for extra inferred steps. Keep request and operation counts separate in the benchmark so fewer model calls cannot hide more risky execution.

## Defer desktop virtualization

UFO2's section 4 uses RDP loopback for a separate input session and says that session inherits user identity, credentials and network context. Consequently, input separation does not establish a separate file/account security boundary.

For Rey, evaluate session compatibility, application/GPU behavior, memory cost, clipboard/file sharing, IPC authentication and stop handling in a separate feasibility task. Do not enable remote-desktop settings or claim a sandbox merely by displaying automation inside a small window. Existing foreground operation remains explicitly supervised.

## Security and performance acceptance

Keep policy enforcement in trusted code, including for application API calls. A prompt-based risk classifier can add caution but cannot relax mandatory approval. Scope to the intended application, strip secret-bearing fields, and show operation backend, target, expected effect and verification status as concise user-facing facts.

Extend [position-bench.js](scripts/position-bench.js) and the existing fixtures with:

- Duplicate labels, nested controls, missing accessibility data and custom canvases.
- Window movement, DPI changes, cropped/resized images and stale control IDs.
- An overlay or app switch during approval; no stale input is dispatched.
- UIA helper hangs; cancellation and Stop still work.
- A partially completed API call; no duplicate GUI fallback occurs.
- Changed/disabled third control in a proposed batch; later operations do not execute.
- An outdated or poisoned procedure; it cannot alter policy or bypass verification.
- Model part edits/preview rotation; exact geometry, stable IDs and undo survive.

Compare current vision control, UIA-assisted targeting and one native adapter using the same model/client and fixtures. Measure verified success, wrong-target and duplicate actions, false completion, calls/tokens, p50/p95 latency, startup/idle CPU, total process-tree memory and added disk footprint. Test optional OCR/memory components separately. No assembly rewrite or additional model service is justified by these papers alone.

Recommended combined order: **ReAct outcome verification and target scope -> UIA/vision grounding -> Studio adapter -> optional verified procedure memory -> guarded batching -> optional separate-session feasibility study.**
