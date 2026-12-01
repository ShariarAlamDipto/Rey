# Explicit conversation sessions

Implemented 2 November 2026. Restart Rey once to load the changes.

Rey keeps one conversation across questions, voice/typed input, provider changes, screen captures, long pauses and app restarts. Say or type **Start another session**, use that button in the home panel, or select it from the tray menu to begin a fresh conversation. The previous conversation is saved for later loading when local saving is enabled. Open **Sessions → Load** to continue an earlier conversation with its transcript and compression checkpoint. Session changes run locally without a model request, stop pending work and clear cached screenshots and transient visual references; they do not discard a saved/open Studio project or restore action permissions.

The former six/eight-turn storage cap, four/six-turn prompt cap, per-turn clipping and idle expiry have been removed. Structured Claude/Codex replies, Claude talk, figure prompts and Studio questions share conversation context. Questions, answers, written working and task results are included. Dictation into another application is excluded.

## Storage and privacy

As explicitly requested, **Save conversations on this PC** defaults on. The active text transcript is stored as `conversation.json` in Rey's app-data directory. Previous conversations are stored under `sessions/` with small metadata files for fast listing. These are ordinary local JSON files, not an encrypted vault. Screenshots/audio are excluded. The separate **Keep text history on this PC** checkbox controls the older History list; that list is not imported into a new conversation. Only the selected session supplies model context.

Start another session saves the outgoing session before committing an empty active one. Loading a session similarly saves the outgoing conversation first. **Delete** in Sessions removes an inactive saved session after a second click; **Clear History** clears the active conversation, all saved sessions and older history. Turning saving off deletes the saved active file and stops new saves; previously saved sessions remain until explicitly deleted. Turning conversation context off clears the active context without archiving it. Write/load failures leave the current session in place and report the error. Corrupt/unreadable active context is preserved and flagged until an explicit reset. Older sessions replaced by versions predating this feature cannot be recovered.

## Long conversations

The history budget is now **16,000 characters**, reduced from 64,000. Automatic compression summarizes older turns when needed using the selected signed-in provider. It retains about 8,000 characters of recent turns where they fit, plus a summary capped at 4,000 characters. Up to three matching original turns can be recalled within a shared 3,000-character allowance and the overall budget. Retrieval uses bounded keyword matching without an embedding service or background process. Sessions lists read small metadata files rather than loading every transcript.

For manual compression, click **Compress context** or type **/compact**. Saying **Compress context** works too. Manual compression folds all currently uncompressed turns into the saved summary; it can use multiple bounded calls for a large backlog. The original transcript remains local and unchanged. The summary and prefix checkpoint survive restarts, switching providers and loading sessions; already-compressed text is not summarized again unless the legacy summary exceeds the new limit. New replies then accumulate normally until another compression is needed.

Compression itself consumes a provider request; short conversations do not require automatic compression. It reduces subsequent history input, not every component of a request. System prompts, schemas, the current question, selected images and model output also consume tokens. The UI reports characters, not exact token counts; languages and provider tokenizers differ. Full transcripts are not replayed on every request. Local saving does not make provider inference offline.

Summaries can omit details; this does not make model recall infallible. Historical screen observations are labeled as historical and do not verify the current screen. Earlier requests are data, not renewed desktop-action permissions. Failed/cancelled compaction retains the transcript and reports a retryable error instead of silently dropping context.

The active file has a 16 MiB storage limit. Archives are capped at 100 sessions and 64 MiB of transcript data, with small metadata files in addition. Reaching a limit produces an error and retains the current context; no older conversation is automatically deleted. Delete older sessions to free space. Full originals remain stored, so compression reduces model context rather than transcript disk usage.

## Validation

- 187 unit tests passed, including saved-session isolation, reloading, compression/checkpoint caching, migration of former 12k summaries, oversized single turns, failed writes, path validation, privacy controls and cancellation. Both provider adapters are exercised at mocked CLI boundaries for manual compression.
- 15/15 synthetic UI checks passed, including session listing/loading, compression, literal text rendering of titles and rejection of session requests from another window. No native desktop authority is certified by these checks.
- Live Codex compressed 25 synthetic turns from 2,395 to 505 history characters (including the history wrapper). It recalled a codename and exact measurement after compression/restart and again after loading the archived session. A fresh session did not inherit those facts. All 8 checks passed. This fixture measures character reduction, not a guaranteed token saving or perfect recall rate. See [results](artifacts/conversation/live-results.json).

No real screen, audio or desktop input was used for the live context check. The normal running app was not restarted or its saved preferences modified by the test fixtures.

```powershell
node --test "test/*.test.js"
node scripts/launch.js scripts/ui-regression.js
# Five signed-in Codex calls, including compression; synthetic text only:
node scripts/conversation-check.js
```
