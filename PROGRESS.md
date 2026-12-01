# Progress: Rey

## Source-grounding error fix (latest)

See [GROUNDING_FIX.md](GROUNDING_FIX.md). The reported right angle triangle request now uses exact local geometry; source repair asks for evidence rather than forcing geometry. Failed evidence receives a safe clarification with no unverified marks, model or task. Verified 116 unit tests, 24 renderer checks and live synthetic Codex grounding/absent-target checks. Main app reload is pending because the Windows computer-use connection is unavailable.

## Codex enabled (latest)

See [CODEX_SETUP.md](CODEX_SETUP.md). Replaced the old blocked adapter with version-checked, restricted official-client inference using ChatGPT sign-in; Codex can answer, create models and propose supervised task steps. Selected Codex in saved preferences, preserving other settings and a backup. Live text, generated-screen reading, seven-part 3D house and click proposal checks passed; no actual desktop action was executed. Unit tests 110/110. Provider errors remain explicit. Native stop/target authority and the previous formal audit remain uncertified. Main app restart required. Older sections below describe historical source states.

## Window sizing and quit controls (latest)

See [UI_FIX.md](UI_FIX.md). Reproduced per-move Windows/Electron size growth; drag/recenter now use canonical dimensions. Fixed hidden card sections and height reporting. Added visible Quit controls to the floating bar and panel. Verified 9/9 UI checks, 104/104 units and 22/22 renderer checks. Main app was not restarted.

## Functional and performance review (2026-11-01, latest)

See [REVIEW.md](REVIEW.md). Fixed hotkey settings scope, stale task/command continuations, watcher/helper replacement races, online listener failures, Piper cancellation, failed settings saves, fuzzy-launch approval and live Studio project limits. Reused ink buffers/materials, coalesced ink rendering, made the visual window/WebGL lazy, cached voice discovery and reduced the default speech bundle to about 167 MB.

Verified: 104/104 unit tests, 22/22 synthetic Electron renderer checks, 10/10 mocked talk-flow checks; 90 JavaScript parses, 188 imports, six HTML/DOM pages and two PowerShell parses. CPU-only 2,000-point ink benchmark: median 319.976 ms to 7.440 ms (43x); geometry allocations 2,000 to seven, materials 2,000 to one. This does not measure whole-app performance or HeyClicky parity.

Preserved the current owner-enabled supervised driving policy; fixed the misleading blocked-policy UI text. Codex inference remains blocked. No main-app restart, actual mic/tablet/provider or desktop automation was exercised. Native safety certification and the earlier formal audit remain incomplete. Older sections below describe their historical source states.

## Codex implementation and audit follow-up (2026-11-01)

Read [IMPLEMENTED_CHANGES.md](IMPLEMENTED_CHANGES.md) and [the audit report](../security-audit/rey/run-1/REPORT.md) for the current source. Geometry profiles/holes/endpoint rods, source contracts/constraints, privacy settings, frame/media/process bounds, lifecycle fixes and ink/project save safeguards are now implemented on disk. Autonomous desktop driving and unconfined Codex exec inference are blocked by fixed policy. Preserve Claude's newer streaming, buddy and online-listener work.

Source-only checks passed: 64 JS files, 117 relative imports, five HTML pages and two PowerShell scripts. Regression tests were added but not run. The formal audit is incomplete: its validator lacks required OS no-follow support and the runtime isolation contract is not established. Supplemental reviewers caught additional bugs but hit usage limits before a complete final pass. No live provider, desktop/mic, app restart, GPU or tablet test was executed. Earlier pass counts below are historical, not acceptance of this source.

Remaining: isolated regression runs; strict-schema/tool/auth compatibility; native independent stop/target grants; genuine inference-only Codex adapter; source-facing comparison and held-out reconstruction/teaching quality; tablet and resource benchmarks. Do not enable old driver code or advertise parity before these gates pass.


## Clicky round + full check (2026-11-01)

Adopted from Clicky (farzaa/clicky, MIT):
- **Streamed talk:** `talk-prompt.js`, `providers/claude-stream.js`. Sonnet by default; speech starts at the first sentence.
- **`[POINT:x,y:label]` tags** in pixel coordinates of a computer-use-sized screenshot.
- **Cursor buddy** (`renderer/overlay/buddy.js`): follows the mouse, shows a waveform while listening and a spinner while thinking, flies in a Bézier arc to each point with a label bubble.

Full check found and fixed:
- **Card CSP violation:** inline style moved to CSS.
- **Stale tests after Codex's stricter policy:** off-screen drag now rejected; visual summary keeps full precision.
- **Every 3D model containing a rod (`segment`) was rejected,** because unused h/d=0 were range-checked. Unused fields per shape are now skipped and hair-thin rods round up to the minimum width.
- **Free-standing drawings ("draw a desk lamp") were grounded in an unrelated screenshot,** so the validator rejected them or needed a repair. The screenshot is now sent only when the request is about the screen; such drawings use the fast model.

Verified:
- Unit 75/75; talk-flow 10/10; smoke 39/39 (incl. 5 buddy checks); visual regression 16/16.
- Live talk 5/5: first sentence 3.2 s, buddy point within 3 px, desk lamp 9.1 s (was 43.6 s), task request respects the safety policy.
- Rey boots cleanly.

Open decision for the owner: Codex routes screen questions containing "explain/what is/how does" to the slower structured path.

## Fix round (2026-11-01): "Rey doesn't answer or draw"

Root causes found in the log and fixed:
1. **Every AI request failed.** `visual-schema.js` listed square/triangle/circle in both shape lists, so the `--json-schema` enum had duplicates and Claude Code rejected the schema before answering. Fixed by deduplicating; `test/schema-validity.test.js` now checks all schemas. The `ask` log line now records the error text.
2. **Slow turbo Whisper was still in use.** The migration compared the merged default version, not the saved one. Fixed: migration v5 keyed to the saved file (settings now base/en).
3. **Online dictation timed out (4 s).** In Windows PowerShell, `Console.In.ReadLineAsync()` blocks, so results only arrived with the next command (~8 s). Fixed with a threaded stdin reader; the final text now arrives immediately after stop.

Verified: unit 54/54, smoke 34/34, talk-flow 10/10, Codex's visual regression 16/16, live Claude answer 6.9 s, live "draw a red star" (2 marks).
Not verified: Windows online recognition of the owner's real voice (the speaker→mic test is defeated by the laptop's echo cancellation; the room mic level is fine).

## Voice round (2026-11-01): push-to-talk, fast listening, no junk requests

**Owner report:** speech slow, hallucinating, wasting tokens, mic turning on by itself, empty inputs sent. Wants Claude's or ChatGPT's own speech model.

**Findings (tested, not assumed):**
- Rey's log showed Whisper large-v3-turbo taking 18–39 s for 1–4 s of audio on the i5-1135G7. Its shrunken audio context caused "it's, it's, it's…" loops. Dashes, commas and loops were all sent to Claude.
- ChatGPT voice via Codex app-server `thread/realtime/*` with ChatGPT sign-in returns **"realtime conversation requires API key auth"** (probe run live). Claude Code's voice is internal to Claude Code. Neither is usable with a subscription.
- Windows online dictation (WinRT, the Win+H engine) compiles and runs here but is blocked by the privacy switch ("speech privacy policy was not accepted").

**Changes:**
- Push-to-talk only. Hold **Right Ctrl** (configurable) = listen + see screen. Hold the island **🎤** = listen only (optional screen). Release = send. Tapping the island only interrupts. Removed voice-activity auto-send and the automatic "yes?" listening.
- Fast path: `native/dictation.ps1` + `listen-online.js` (Windows online dictation; live phrases on the island). Rey reads the privacy switch at start/refresh and shows a one-click banner to open it.
- Offline path: Whisper **base** + English by default (settings migrated from turbo), no `-ac`/prompt, `-mc 0 -sns -nth 0.6`, 4 threads, silence-trimmed audio. A local recording always runs as a fallback.
- `transcript.js` drops empty, punctuation-only, hallucination ("Thank you.") and loop transcripts, so **no AI request is made** for them.
- Key watcher in `helper.ps1` (`ReyKeys`): the key held alone ≥150 ms; using it in a shortcut or Ctrl+click is ignored.

**Verified:**
- `npm test` 49/49 (incl. transcript filter using the owner's real junk).
- `talk-flow.js` 10/10: no AI call on silence/loop/noise/hallucination; tap never starts the mic; online→local fallback; cancel.
- `smoke.js` 34/34 (incl. hold-🎤 start/end, silent press dropped, speech from key-down detected).
- Rey restarted: talk key watcher on Right Ctrl, status "listening: whisper" (privacy off).

**Not verified:**
- Online dictation recognition itself, which needs the owner to enable the privacy switch.
- Whisper base speed on this CPU (not allowed to execute it from this session; Rey logs timings).

## Geometry correction (2026-11-01): triangle/square and screen-to-model quality

Fixed actual primitive, schema and rendering defects: exact square/triangle/circle faces,
cube and triangular prism; physical SVG proportions and sharp corners; active surface
visibility including SVG hidden attributes; front-on mathematical faces with manual
rotation; preserved view for same-ID edits. The direct literal shape path now constructs
supported shapes locally, without CLI inference. Unsupported contextual/dimensional
requests still go to the provider. Unsupported scene parts fail the whole visual rather
than silently disappearing. One bounded provider correction retains the source image.
Visual replies never carry a desktop-driving task. Provider-derived visuals cannot claim
verified exact reconstruction. Rotations and assumptions survive follow-up summaries;
new primitives survive validated editable-project saves.

Actually run for this correction:

- `npm test`: 49/49 passed, including real Three.js geometry and fake-provider repair tests.
- `node scripts/launch.js scripts/visual-regression.js` (now `npm run test:visual`):
  16/16 passed. Three window sizes; nonzero equal-sided square; equilateral triangle;
  actual own-window pointer drag changed the camera; recolor retained that view;
  zero renderer errors. Both synthetic result images were visually inspected.
- The first renderer run exposed the hidden SVG bug; it was fixed before the passing run.
  The initial restricted-shell launch hit an Electron AppContainer access error; the
  passing synthetic run used the approved shell escalation and kept Electron's sandbox enabled.

Evidence: `artifacts/visual-regression/results.json` and the two PNGs alongside it.
No live provider inference, desktop screenshot, input helper, voice or tablet test was
run for this correction. These tests do not establish arbitrary screen reconstruction,
HeyClicky quality parity, performance superiority or completed security hardening.

Continue with [PGEOM-01 through PGEOM-05](../heyclicky-plan/SCREEN_TO_MODEL_AND_EXPLANATION.md)
for structured source interpretation, constrained recipes, geometric/semantic validation,
source-facing comparison, bounded repair and grounded explanations. Preserve the current
fixes. PSEC remains required before further desktop autonomy. Restart Rey to load them.

## Round 3 (2026-11-01): understanding, 3D visuals, speech-paced drawing, computer use

**Owner feedback:** voice understanding poor; Rey could not draw 3D models; wants Claude-style computer use; check Codex's new findings (plan 1.3, INSTALLED_APP_FINDINGS.md).

**Why understanding was poor:** voice packs were never installed, so the basic Windows recogniser was used. Claude Code's own voice input is not exposed to other apps (it uses an internal endpoint, which the plan forbids imitating). Fix: whisper.cpp **large-v3-turbo** (BLAS CPU build) as the default. It is installed already (all hashes verified), with audio context scaled to clip length (`-ac`) and a vocabulary prompt.

| Plan item | Done this round |
|---|---|
| C20 interactive 3D / C19 diagrams | `visual-schema.js` (validated parts, no code) → floating visual card (`renderer/visual`): rotate, zoom, labels (de-cluttered), click a part → "Ask about this" |
| C33 edit existing explanation | Follow-ups get the open visual's summary; the model returns the updated visual with the same ids; version stack with ↶ undo |
| C32 speech-paced drawing | Reply is a list of beats; each beat's marks are drawn and parts highlighted when its audio starts (`speech.speakBeats`) |
| Drawing upgrade | Hand-drawn style (overshooting circles, wobbly boxes), highlighter, underline, freehand path, 6 colours, numbered badges |
| C31 × visuals | "✎ Draw on it" opens Rey's model in the Studio; Studio is multi-part, ink attaches to the part drawn on; project v2 (v1 still opens) |
| Computer use | Auto-start with a 2.5 s countdown (tap to cancel; optional confirm setting); `drag` action; keyboard-shortcut guidance |

**Verified (run):**
- `npm test` 32/32.
- `npm run test:smoke` 31/31: 3D card renders 7 parts / 8 meshes / 4 labels; beat focus glows and dims; part click; diagram + undo; pen ink on Rey's model parented to the right part; v2 round trip; new mark types.
- `test:live` claude: pointing exact, house model with 8 parts, 6 beats and 5 highlighted parts in 18 s.
- `test:live` codex: house PASS; pointing missed once (0.61 vs 0.76), which is model variance.
- Live render of "red sports car" via Claude: 27-part recognisable car (image checked).
- Rey boot: status "listening: whisper · voice: piper", Piper process running.

**Not verified:**
- whisper turbo speed and accuracy on this i5-1135G7. This session was not allowed to run the downloaded binaries directly; Rey logs `whisper <model> Xs audio in Y ms` for tuning.
- Live drive re-run: the test's safety stop fired because the owner was using the mouse. The test now waits for an idle mouse.

## Round 2 (2026-11-01): island, voice-first, free voices, "Do it for me"

### What the owner reported, and the cause

- **"Ctrl+Alt+Space opened Claude's box, no voice, couldn't see my screen."** That box was the **Claude desktop app's Quick Entry**, not this app. Claude desktop owns `Ctrl+Alt+Space`, so the app's registration silently failed; the only warning was a status line in the old notch.
- **Fix:**
  - Rey now registers shortcuts with fallbacks (`src/main/hotkeys.js`) and its default talk key is `Ctrl+Alt+R`.
  - The **island** shows online state by colour and lists the active shortcuts on hover.
  - Tapping the island is the primary way to talk, so no shortcut is required at all.

### Changes

| Area | What changed |
|---|---|
| Name | App is **Rey** (`productName`, window titles, tray, `%APPDATA%\Rey`) |
| Island | `src/renderer/island/`: draggable pill (position remembered), status orb, live mic/voice level bars, ⌨ type, ⋯ card, right-click menu. Never takes keyboard focus, so dictation and "this window" still target your app |
| Online status | `src/main/status.js`: internet reachability plus `claude auth status` (must be the claude.ai subscription) or `codex login status`, every 2 min while idle. Green, amber or red. Optional upgrades never turn it amber |
| Voice first | Tap → capture the screen → listen with voice-activity detection → auto-send on pause (`src/renderer/common/recorder.js`). Typing is the second option |
| Free voices | `src/main/voice-packs.js`: one-click whisper.cpp b5454 + ggml base/small multilingual models, Piper 2023.11.14-2 + 5 voices. Pinned SHA-256 (whisper zip matches GitHub's digest; models and voices match HuggingFace LFS hashes), atomic install |
| Speech | `src/main/speech.js`: whisper first, Windows fallback. Persistent Piper process; audio plays in the island and stops instantly; Windows voice fallback |
| Do it for me | `src/main/driver.js`, `drive-actions.js`, helper `ReyInput`: offer → spoken "yes" or tap → one validated action per fresh screenshot. Watcher stops on mouse move or Esc. Risky steps need a tap. 25-step and 8-minute caps. Windows-key combos refused. Per-monitor-DPI physical coordinates |
| Card | `src/renderer/card/`: reply (with Do it / No thanks), typing with mic, approvals, history, settings (voices, language incl. Bengali, accuracy, talk shortcut) |

### Verified (actually run, 2026-11-01)

```
npm test               → 28/28 (adds drive validation, risk rules, key parsing, hotkey fallback, voice-pack catalog)
npm run test:smoke     → 24/24 (island colour/state, island never focusable, voice playback ends, card offer + placement,
                          mic WAV, capture, overlay, full 3D studio suite)
npm run test:live      → claude PASS 5.2 s · codex PASS 8.1 s (new reply schema with task field)
e2e-live.js claude     → 6/6, including LIVE "Do it for me" on a full-screen test page with a randomly placed button:
                          click → click → type → done in 23 s; page recorded presses=1, text="hello rey"
Real app boot          → all 6 hotkeys registered (Ctrl+Alt+R/T/S/D/Q/3), status "ready" (Claude pro), 0 renderer errors
```

### Not verified yet (needs the owner)

1. **The free-voice download/install itself.** The hashes were verified by downloading the files, but this session's security policy did not allow running the downloaded whisper/Piper executables. First real run: ⋯ → Set up free voices.
2. Real voice conversations with your mic, Bengali recognition with the small model.
3. "Do it for me" on real apps (Notepad, Settings, a browser). Elevated (admin) windows cannot be controlled. Rey will say it's stuck.
4. Tablet pen in the 3D Studio.

### Known limits

- Driving is screenshot-based (no UI Automation yet), about 5–8 s per step with Claude.
- The stop watcher polls every 200 ms: moving the mouse, pressing Esc, `Ctrl+Alt+Q` or tapping the island stops Rey. A step already being injected finishes.
- Piper has no Bengali voice; Rey answers Bengali questions in text plus an English voice.
- Not yet packaged as an installer.

## Round 1 (2026-11-01): first MVP

Screen Q&A via Claude/Codex CLIs without API keys, annotations overlay, dictation, region ask, 3D Studio with surface-anchored ink. See README for details. Live gates: both CLIs read a random code and located the Save button within 0.001.

## Next work

1. Owner trial; fix what they find.
2. UI Automation for faster, more reliable clicking (needs the .NET SDK or a UIA helper).
3. Hold-to-talk via a native keyboard hook.
4. Packaging (`electron-builder`, `asarUnpack` for `helper.ps1`) and an onboarding tour.
5. Job cards, documents, browser lane (F2 items from the plan).
