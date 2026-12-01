# Rey

*Your teacher at your desktop, always there to explain to you.*

Rey is a personal Windows screen-and-voice assistant with a floating island, local 3D Studio and mouse/pen surface drawing. Hold Right Ctrl to talk about your screen, or hold the island mic button to speak without a screenshot. A tap interrupts; it does not begin recording. The configured key and fallback shortcuts are visible in the UI.

**Current source status:** functional regressions pass: 116 unit tests; earlier synthetic renderer, UI and mocked talk-flow checks are recorded in the review. Desktop tasks use a session-only PC access grant: choose **Give Rey access to use PC** on Home, then give tasks without repeated approval prompts. **Ctrl+Alt+Q** stops work and revokes access. The UI shows the active fallback shortcut if that combination is unavailable. Access resets when Rey quits. Native takeover and target authority remain uncertified. Codex is enabled through a restricted adapter using the existing ChatGPT sign-in and is selected in the saved preferences. Claude Code remains selectable. Provider quotas and internet access still apply. See [CODEX_SETUP.md](CODEX_SETUP.md) for live checks and client compatibility. Simple mathematical shapes and supported local recipes need no model call or API keys.

See [GROUNDING_FIX.md](GROUNDING_FIX.md) for the screen-evidence error fix and the right-angle triangle request. Latest renderer verification: 24/24 passed.

## Start and use

The existing launcher is `Start Rey.cmd` (Node.js and installed dependencies required). An already-running instance needs a restart to load changes; this session tested synthetic windows and did not restart the live app. Read [REVIEW.md](REVIEW.md) for the fixes, measurements and remaining checks.

- **Type:** island keyboard button or Ctrl+Alt+T. Choose whether to attach screen context.
- **Conversation:** context survives pauses and restarts. **Start another session** saves the previous conversation; **Sessions → Load** reopens it. Compression is automatic, or use **Compress context** / **/compact**. Saved summaries are reused to limit repeated input. See [SESSION_CONTEXT.md](SESSION_CONTEXT.md).
- **Select a source region:** Ctrl+Alt+S, select, then hold the talk key or type.
- **Local drawing:** `Draw a triangle and a perfect square`, `Draw a rotatable triangle and square`, `Draw a right triangle`, or `Draw a plate with a centered circular hole`. A triangle/square is a face; a prism/cube is a solid.
- **Handwritten answers:** Claude and Codex can write solutions, formulas and notes on screen. Try `Solve 2x + 3 = 17 and write out the working on the screen`. Codex uses its structured reply with the same local pen-stroke renderer. See [HANDWRITING_FIX.md](HANDWRITING_FIX.md).
- **3D Studio:** Ctrl+Alt+3, or Draw on it from a model. Draw and orbit are separate modes; project saves retain part/ink identities. Actual tablet/driver compatibility remains unverified.
- **Screen teaching/models:** structured source entities, bounds, relationships and unknowns accompany generated explanations. Geometric validation does not establish exact reconstruction of unseen surfaces. Source-facing comparison and held-out fidelity gates remain pending.
- **Dictation:** Ctrl+Alt+D explicitly records text for the captured foreground target; it does not press Enter.
- **Quit:** click the floating bar?s rightmost ? or **Quit Rey** in the panel header. The panel?s separate ? only hides the panel. See [UI_FIX.md](UI_FIX.md).
- **PC access:** Home ? **Give Rey access to use PC** grants mouse/keyboard control until revoked or Rey quits. Tasks and consequential steps run without further approval. Home and the floating bar show when access is on.
- **Stop and revoke access:** Ctrl+Alt+Q, the Home revoke button, or the tray stop command. Tapping the island during desktop control also stops and revokes access. Independent native stop timing is not certified.

## Privacy and settings

Model inference sends explicitly shared context to the selected provider through its official client. Whisper/Piper run locally when installed; Windows online dictation uses Microsoft's service when enabled. Screen capture is request-driven; mic-only input must not attach a cached region. Studio rotation/drawing are local until Ask AI.

Saved older history defaults off. **Save conversations on this PC** defaults on as requested and stores active/previous text sessions with compression checkpoints. **Sessions → Load** resumes a selected conversation. **Clear History** removes all local sessions and older history; disabling saving stops new saves and removes the active saved file, while previous sessions remain until deleted. History input is capped at 16,000 characters with summaries capped at 4,000; system prompts and images add tokens separately. Settings shows current values, defaults, sources and fixed limits, with a copyable configuration. This is not a complete security certification or guarantee about provider-side retention.

Speech packs are optional downloads. Download hashes are pinned, but installed-runtime provenance and extraction/process containment need additional work. No packs or dependencies were installed in this change.

## Verification

Latest provider checks: 116 unit tests and live Codex text, generated-screen, 3D-model and action-proposal checks passed. Earlier renderer/UI/talk-flow results are recorded in the review. Source checks passed for 98 JavaScript files, 203 relative imports, six HTML/DOM pages and two PowerShell scripts. The formal security audit remains incomplete; these functional results do not certify native desktop control or provider confinement. See [REVIEW.md](REVIEW.md).

Fixture regression commands:

```text
npm test
npm run test:visual
python scripts/source-checks.py
node scripts/ink-benchmark.js
```

Broader smoke/live scripts can capture the desktop, use audio, contact providers or inject input; they are not safe substitutes for isolated dummy fixtures. Do not use them as unattended audit checks. See [PROGRESS.md](PROGRESS.md) for history and pending gates, and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for public-source attribution.

## Fonts

Instrument Sans ships with the source (SIL Open Font License). Boska's licence does not allow
redistribution, so it is not in this repository: download it free from
[Fontshare](https://www.fontshare.com/fonts/boska) and save the variable font as
`src/renderer/assets/fonts/Boska-Variable.woff2`. Without it, headings fall back to Georgia.

## License

MIT. See [LICENSE](LICENSE). Third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
