# Codex handwriting support

Implemented 2026-11-01. Restart Rey to load the changes.

Handwriting previously existed only in Claude's streamed WRITE/NOTE tag protocol. The shared structured reply now supports validated `write` and `note` marks, so Codex and Claude with fast talk disabled can use the same local pen-stroke layout and overlay. No additional model request is required for handwriting.

Worked lines continue on one card, remain for five minutes, retain a readable text copy and respect selected-region coordinates. Text and total marks are bounded; source evidence is still required for screen-based answers. Stop cancels pending inference and invalidates late beat marks/captions. Existing Claude streaming remains available.

Try: **Solve 2x + 3 = 17 and write out the working on the screen.**

Validation: 152 unit tests passed, including six new checks for structured handwriting, provider parity, source grounding, placement and cancellation. The actual overlay and signed-in Codex were checked using a synthetic equation without screen capture, audio or desktop input. See [live results](artifacts/handwriting/codex/live-results.json) and [rendered handwriting](artifacts/handwriting/codex/live-overlay.png). This does not establish screen-reading accuracy for arbitrary worksheets or certify desktop control.

Regression commands:

```powershell
node --test "test/*.test.js"
node scripts/launch.js scripts/structured-handwriting-check.js
```

Add `--live` to the second command for one text-only Codex request using the existing sign-in. The hidden overlay uses an isolated test profile; it does not start the normal app or alter saved preferences.
