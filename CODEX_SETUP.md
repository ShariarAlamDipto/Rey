# Codex enabled — 2026-11-01

## Installed-client compatibility fix — 2026-11-08

The previously supported extension build is no longer installed on this PC. Rey now explicitly supports both `0.164.0-alpha.11.1` and the installed `0.162.0-alpha.17.2`, using the same restricted adapter. Discovery, inference, readiness and the setup doctor share the exact-build allowlist; unknown builds still fail closed. The installed client's isolation flags and bundled model capability format were checked before adding support.

Validation: all 443 unit tests passed. A live synthetic request through the installed build returned `4`; the restriction prompt created no marker file and reported no shell or file-edit tool. This smoke check is diagnostic, not a formal security proof. Result: [restriction check](artifacts/codex/restriction-smoke-result.json).

## Client discovery fix — 2026-11-02

Automatic discovery now checks installed PATH and VS Code clients and prefers the already-verified build, instead of stopping at an older PATH entry or selecting an extension by executable timestamp. On this PC, PATH selected `0.162.0-alpha.17.2` even though the supported `0.164.0-alpha.11.1` was also installed. An explicitly configured executable remains authoritative and cannot silently fall back. Version probes are asynchronous and cached by executable size/modification time; inference still enforces the exact build, isolated configuration, restricted catalog and ChatGPT authentication checks.

Validation: 312 unit tests passed; installed-client version, isolation flags, restricted catalog and ChatGPT sign-in checks passed; a synthetic text-only request returned `4` successfully. The live request required running outside the development filesystem sandbox so the official client could initialize its normal state. Restart the running Rey app to load this source change.

Rey now supports Codex through the installed official client and the owner's existing ChatGPT sign-in. No API key was supplied. Codex is selected in the saved Rey preferences and is the default for new settings. Restart Rey to load the updated code and preference. Other preferences were preserved; the previous settings were backed up beside `settings.json` as `settings.json.before-codex-20261101.json`.

## Implementation

Conversation continuity is managed by Rey's own explicit text session, shared with Claude and restored between restarts. CLI requests remain ephemeral and do not resume an agent/tool session. See [SESSION_CONTEXT.md](SESSION_CONTEXT.md).

The old adapter only requested a read-only sandbox, which still allowed command execution. The replacement:

- Requires an explicitly tested client build: **0.164.0-alpha.11.1** or **0.162.0-alpha.17.2**. Client changes must be verified before use; unknown versions fail rather than falling back to the old adapter. This compatibility gate is checked both for inference and readiness.
- Checks for ChatGPT authentication before inference and removes API-key environment variables. It does not read or copy credential files. The official client handles sign-in and token refresh. ChatGPT subscription sign-in is a supported client authentication method. [OpenAI authentication documentation](https://learn.chatgpt.com/docs/auth).
- Uses `--ignore-user-config`, `--strict-config`, `--ephemeral`, a private request directory and schema-constrained output. Existing Codex user configuration, MCP registrations and hooks are not inherited into the inference request.
- Disables shell execution, the code host, browser/computer tools, apps, hooks and delegation features. It also builds a restricted catalog from that client's bundled metadata, disabling shell, patch, JS runtime, delegation and extra tools at the model level. The live check exposed delegation despite disabled feature flags; the metadata restriction removed it.
- Retains a read-only sandbox, disallows approvals inside the inference client, enforces cancellation/deadline/output bounds, rejects tool-operation results, and removes request files afterward. Ephemeral requests do not imply that the official client has no operational cache/log files or that remote retention is controlled by Rey.

The installed client's help and bundled model metadata establish the version-specific implementation; the current documentation explains [non-interactive operation](https://learn.chatgpt.com/docs/non-interactive-mode) and [configuration](https://learn.chatgpt.com/docs/config-file/config-reference). Older client versions are not assumed to support these settings.

Codex can now return ordinary answers, source observations, annotations, validated model data and validated next-action proposals through Rey's existing contracts. Local geometry and speech engines continue to work. Codex currently uses the structured reply path; Claude-specific sentence streaming is labeled accordingly, so Codex speech begins after its reply arrives.

## Verification

| Check actually run | Result |
|---|---|
| Live text inference with ChatGPT sign-in | Passed; final run about 7.6 seconds including client checks |
| Generated screen image | Read random reference `FSZJFD` and located Save at approximately `(0.762, 0.730)`; 6.5 seconds |
| Generated 3D house | Seven validated parts, three explanation beats and three highlighted parts; 18.4 seconds |
| Action proposal on generated image | Valid click at `(0.7625, 0.73)`, marked risky; 5.2 seconds; **zero desktop actions executed** |
| Restriction smoke test | A prompt asking for a marker file could not create it; no shell/file-edit tool was available in that check |
| Unit regressions | **110/110 passed**, including six Codex adapter/readiness tests with mocked native boundaries |
| Source checks | 94 JS syntax parses, 194 relative imports, six HTML/DOM pages and two PowerShell parses passed |

[Text result](artifacts/codex/live-text-result.json), [action proposal](artifacts/codex/action-proposal-result.json), [restriction smoke result](artifacts/codex/restriction-smoke-result.json), [unit output](artifacts/codex/unit-tests.tap).

These are measured fixture results, not performance guarantees. The remaining `request_user_input` tool reported by the model has no shell or file execution capability; tool-name self-report and one negative smoke test are not a formal security proof. Native takeover timing, foreground-target authority and the previous formal security audit remain unresolved. The owner-enabled Rey executor remains separate from Codex inference, and existing task approval is retained. No actual desktop automation, private-screen capture or microphone recording was used in these checks. The running main app was not restarted.

To use it now: right-click the floating Rey bar → **Quit Rey**, then run **Start Rey.cmd**. Settings → Brain should show **Codex (ChatGPT sign-in)**. If sign-in later expires, run `codex login` and choose ChatGPT. There is no silent provider fallback when a limit is reached.
