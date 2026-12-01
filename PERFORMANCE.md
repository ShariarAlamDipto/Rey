# Performance fixes (2026-11-05)

## Routing accuracy and idle cost (2026-11-16)

Found by replaying 200 questions from `history.json` through Rey's request predicates and by reading `main.log`. Each problem was reproduced against the unchanged code first (24 of 24). Restart Rey to load the changes.

| Problem in the log | Cause | Change |
|---|---|---|
| Non-maths questions spent 7–33 s in the maths solver before being answered ("is the 4 a 32 bit offset…", "R2M", "3 F", "how BL is working") | `wantsMath` read any digit beside a letter as algebra, and "working" the verb as a student's working | `math/math-request.js`: the letter must touch the digit and be a usual unknown; "is working" is ignored; "pull up", "download", "launch" are errands |
| After the solver said "not a maths problem" the answer took another 10–16 s | The fallback always used the structured path | `Controller.answer`: the fallback takes the streamed path when Claude and fast talk are selected |
| Real maths answered without the checked solver ("do the integration again", "find the area of the quadrilateral", "complete part a on screen", "do your working on screen") | Missing words and phrasings | Added to `wantsMath` |
| "complete part a on screen", "on screen complete a", "break down in details on screen" were only spoken | `asksToWrite` did not know these | `handwriting.js` |
| Web search switched on by "is it right now", "the corrected version" (cold start; 9–23 s to the first word in the three logged cases) | `wantsSearch` fired on everyday words | `web-search.js`: needs "latest", "today", "news", "the price of", "current version"…; "sources" only when asked for |
| "Fix my OneNote PDF export" tried to make a PDF | `wantsPdf` matched any mention of "pdf" | Needs a making phrase; a PDF that already exists is a question |
| The third mark onwards appeared one sentence late | Mark positions counted raw characters, one more per earlier tag | `parseTalkReply` positions are in spoken-text coordinates |
| A summary call (10–29 s of model time) after about every third reply | An 8000-character recent window left ~1300 characters of room | `RECENT_WINDOW_CHARS` 5600: about one call per 6–7 replies of the owner's usual size (simulated: 22 → 8 calls per 60 replies) |
| `claude auth status` started every 2 minutes while idle; "Offline" flapping | Sign-in re-read on every timer tick; one failed probe counted as offline | `status.js`: a good sign-in is kept 10 minutes (a problem never is); one retry after 1.5 s |
| The card showed dots until the whole answer had arrived | No partial text | The words appear in the open card as they stream; the waiting line says "thinking" when no screen was sent |

Still routed to the solver by design: "Can you do it for me?" with a screenshot ("do … it" is how students ask), and questions containing "ratio" or "IAL".

### Thinking before the first word (measured, not changed)

Spoken answers in the log reach the first word in 2.7–9 s, not the ~0.8 s above. The warm process still saves its ~1 s; the rest is the model thinking before it speaks (replies of two sentences show 500–1,800 output tokens). On Claude Code 2.1.325 with Haiku none of these switched it off: `MAX_THINKING_TOKENS=0`, `CLAUDE_CODE_DISABLE_THINKING=1`, `CLAUDE_CODE_DISABLE_ADAPTIVE_THINKING=1`, `--settings {"alwaysThinkingEnabled":false}`, `--effort low`, or a system-prompt line asking for an immediate answer (3 runs each, synthetic screenshot; first word 2.8–4.3 s in every variant). The thinking is also what gets screen questions right, so it stays.

### Verify

```text
npm test            # 460 unit tests
npm run test:ui     # 33/33 (two stale island checks corrected: pill size, body.working)
npm run test:visual # 28/28
npm run test:smoke  # 43/44: the "do it for me" offer check predates its removal from the card
```

## English-only listening (2026-11-08)

Added the free offline `base.en` Whisper model to the verified download catalog, installed-model discovery, settings validation and listening selector. Selecting it in Settings also selects English. The owner's setup now uses `base.en` with English fixed and local Whisper listening. The existing warm server still preloads on the talk key and keeps the model loaded between requests.

`node scripts/listen-bench.js --english --no-prompt` compared the existing quantized Base model with quantized Base English using six Piper-generated questions. Base English averaged 1.71 seconds per clip and 91.9% word accuracy on the script's normalized edit-distance metric; Base averaged 2.53 seconds and 88.0%. These synthetic results do not measure the owner's accent, microphone or background noise, and the timing is not a controlled performance guarantee. Some technical terms still transcribed incorrectly. [Measured output](artifacts/english-voice/comparison.txt). All 444 unit tests passed, including English-only model selection and saved-setting restoration.

Measured on the owner's laptop with Rey's own flags and prompts. Restart Rey to load the changes.

| Change | Before | After |
|---|---|---|
| Spare Claude process started when the talk key goes down (`providers/claude-warm.js`) | 2.2–2.4 s to the first word | ~0.8 s |
| Quick spoken answers on Haiku (`quickModel`); writing on the screen keeps `talkModel` (Sonnet) | Sonnet | ~1.5–2 s sooner to the first word (trivial prompt) |
| Warm `whisper-server` instead of `whisper-cli` per utterance (`whisper-server.js`) | 1.6–1.8 s | 1.0–1.3 s, same text |
| Conversation compaction after a reply, in the background (`compactInBackground`) | +5–10 s blocking before some answers | normally none |
| Island magnify loop: icon centres cached, no layout reads inside the frame loop | 3.3 forced layouts per frame | 0.9 |
| Island open: hover delay 120→60 ms, drop 360→200 ms, cursor poll 50→25 ms | ~0.5 s | ~0.27 s |
| Island paint: glow without `filter: blur`, one icon shadow, body attributes instead of `body:has()` | — | not separately measured |
| Maths: streamed progress captions ("Working on part (b)…") | frozen "Working it out…" | same total time; answers still wait for Rey's checks |

Fallbacks: a spare Claude process is used only when the call shape matches exactly (model, prompt, web tools, folder) and still passes the init/confinement check; otherwise Rey spawns fresh as before. A Whisper server that fails to start falls back to `whisper-cli` and is not retried for 5 minutes.

## Smaller island (2026-11-06)

- No visible text: the name and status line are gone. Status remains in the hover tooltip and for screen readers; state shows through the orb colour and glow. PC access on is an ember ring around the orb.
- Tucked pill 112×28 → 44×14. Open dock 462×60 → 194×38 (icons 26 px, 36 px when magnified). Window 560×170 → 360×120.
- Notices and errors no longer drop the dock open, since it has nothing to read; replies and errors still appear in the card.

## Not changed

- **Maths total time (~25 s).** The CLI default model for maths is Opus 5.5 (`claudeModel` is blank), and about half its ~3k output tokens are thinking. The owner asked to keep their chosen model and use guardrails rather than model or effort changes, so the model and effort were left as they are.
- **Codex `login status` per call.** It takes ~90 ms, so caching it is not worth weakening the check.

## Verify

```text
npm test                                              # 442 unit tests
npm run test:visual                                   # 28/28
node scripts/launch.js scripts/island-bench.js [src]  # island layout/style counters
```

`main.log` now records `model=` and `warm=` for talk replies, and `(server)` for Whisper.
