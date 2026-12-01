# Functional and performance review — 2026-11-01

Concrete bugs were fixed and checked against the on-disk source. This is a functional/performance follow-up, not completion of the earlier formal security audit. There is no application Git baseline here; the saved source manifest identifies the reviewed revision.

## Fixes

| Area | Finding and correction |
|---|---|
| Talk hotkey | Settings referenced a watcher local to `boot()` from another function, causing a `ReferenceError`. The owner now supplies the restart callback. |
| Stop and task lifecycle | A delayed command lookup could submit an obsolete question; task callbacks/completion could overwrite a newer question; driver app lookup could launch after cancellation. Generation/signal checks now reject those continuations. An action already submitted to Windows cannot be undone by these checks. |
| Takeover watcher | A late result from a previous watcher could affect the replacement or schedule another polling loop. Each watcher now has a session identity. This does not certify native takeover timing. |
| Helper replacement | A request awaiting readiness could accidentally write to a newly spawned helper. Requests retain their original process identity; late output is ignored. Broken synchronous pipes settle pending work. |
| Online recognition | Failed helper startup could report success after its grace period. Old completion could arm the next session's timer. Failure and waiter identity are now checked; concurrent status refreshes share one request. |
| Speech cancellation | Piper kill/spawn failures left synthesis waiting for its timeout. Stop now settles pending synthesis immediately. Blank output does not consume a request, empty speech does not start an engine, and ended/cancelled streams reject new sentences. Native engines were mocked for these regressions. |
| Settings persistence | A failed write could still change active preferences/provenance and clear conversation context. State now commits after successful persistence. |
| App matching | A partial app name could launch the shortest fuzzy match immediately. Fuzzy matches now require approval. Exact ordinary app/site commands retain their existing behavior. |
| Policy display | Settings claimed driving was blocked although the owner-enabled source policy permits supervised tasks. The display now reads the actual effective policy. No driving capability was enabled by this review. |
| Studio limits | Live drawing checked the sample limit only at pointer-down. A gesture could exceed the saved-project limit, and many strokes/segments could create a project the loader rejected. Live sample, stroke and segment budgets now match validation. |

## Performance changes

- **Incremental surface ink:** reuse materials, meshes and geometrically growing buffers; update the changed tail; coalesce pointer rendering into one animation frame. Undo/redo rebuilds disposed resources correctly, pressure is retained, restored large segments use 32-bit indices, and conservative bounds support picking.
- **Lazy visual window:** create the renderer process only on demand and destroy it on close; retain window placement as data. SVG-only cards do not create a WebGL context. This removes allocations by construction; total RAM/startup savings were not measured.
- **Voice-pack status:** cache filesystem discovery for at most one second and invalidate it after installation. A status refresh computes engine selection once.
- **Compact speech bundle:** approximately 167 MB instead of the previous approximately 741–745 MB bundle. The default base model no longer downloads the unused 574,041,195-byte turbo model. Larger models remain selectable; existing downloads are untouched.

The final CPU-only ink benchmark used 2,000 samples and five warmed trials on this PC's i5-1135G7, Node 22.19.0, Three r187:

| Measure | Full rebuild reference | Incremental update |
|---|---:|---:|
| Median CPU time for all appends | 319.976 ms | 7.440 ms |
| Geometry allocations | 2,000 | 7 |
| Material allocations | 2,000 | 1 |

That is **43× faster in this synthetic ribbon-update benchmark**, not a whole-app or HeyClicky speed comparison. Trials varied; GPU upload, input devices, full-process memory and end-to-end latency are outside this benchmark. [Raw benchmark](artifacts/review/ink-benchmark.json), reproducible with `node scripts/ink-benchmark.js`.

## Verification

- `npm test`: **104/104 passed**, including 19 new review regressions. [Saved TAP output](artifacts/review/unit-tests.tap).
- `npm run test:visual`: **22/22 passed** in synthetic Electron windows. Exact 2D squares/equilateral triangles across three sizes, rotatable 3D faces, camera preservation, visible GPU-rendered pressure ink, undo/redo, and live project limits. [Results](artifacts/visual-regression/results.json), [Studio screenshot](artifacts/visual-regression/studio-ink.png).
- `node scripts/launch.js scripts/talk-flow.js`: **10/10 passed** with stubbed audio, recognition and AI. Silence/junk filtering, online fallback and cancellation were checked.
- `python scripts/source-checks.py`: **90 JavaScript syntax parses, 188 literal relative imports, six HTML/DOM checks and two PowerShell syntax parses passed**. These parsers do not execute the native scripts. [Source checks](artifacts/review/static-checks.json).
- [Source manifest](artifacts/review/source-manifest.json) covers source, tests, scripts and package files. Hashes were checked after verification. [Run summary](artifacts/review/results.json).

The restricted Electron run initially failed because the sandbox token could not read Electron's installation directory. The synthetic checks passed outside that workspace restriction; Electron's renderer sandbox stayed enabled, and no ACL was changed. The first Studio pixel assertion also used an invalid post-presentation WebGL canvas readback; it was replaced with captured pixels from the test window itself. These intermediate failures are not hidden in the final pass count.

## Remaining checks and opportunities

The main app was not restarted, and this pass did not use the real microphone, a physical tablet, live provider inference, real desktop automation, or real screen-to-model reconstruction. The earlier formal audit remains incomplete. Native independent stop timing, foreground-target authority, installed voice-binary provenance and an inference-only Codex adapter remain unresolved gates. Current source retains owner-enabled supervised driving and blocked Codex inference; no safety certification or HeyClicky parity claim follows from these tests.

Further resource work should start with a process-tree idle/active profile: startup currently warms several helpers and Piper, and the enabled cursor buddy polls at about 30 Hz. Measure the latency/RAM tradeoff before removing warm-up. Visual label layout also allocates bounds and measures DOM labels during rotation; cache label sizes and batch layout if profiling identifies it as a bottleneck. The measured ink improvement does not justify assembly or a native rewrite.

Restart Rey through `Start Rey.cmd` to load the changes. The older handoff/audit artifacts describe their historical revisions; use this report for this follow-up's results.
