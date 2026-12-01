# Implemented changes: geometry, privacy and safe operation

> Historical implementation/audit snapshot. See [REVIEW.md](REVIEW.md) for the latest functional fixes, actual verification and current policy state.

1 November 2026. These are source changes, not a verified owner-facing release. See [audit status](../security-audit/rey/run-1/REPORT.md).

- Added polygon faces, extrusions with actual holes and endpoint-defined rods. Literal triangle/square, right-triangle and plate-with-hole requests use local constructors. Screen/model requests bypass ordinary streamed talk.
- Added typed source observations and bounds, checked entity/part references and geometric constraints, explicit unknowns, strict numeric/identity validation, and vertex/part/triangle budgets. Failed source/scene data gets one bounded repair. Full source-facing vision comparison remains unimplemented.
- Preserved full geometry precision, stable mesh keys, color/order-independent geometry revisions and compatible legacy saves. Mismatched ink is not silently placed on new geometry. Rejected project opens cannot change the save destination.
- Blocked autonomous driving in all production entry paths and blocked unconfined Codex exec inference. Retained local drawing and official Claude Code integration. These gates remain until confinement, native stop and target grants are independently verified.
- Restricted IPC to exact main frames/pages; restricted mic permission to audio on the island; bounded PNG headers/bytes/pixels before decode; bounded provider/helper streams and allowlisted child environment variables.
- Separated saved history from session context, exposed effective settings/defaults/provenance and fixed policy, fixed mic-only capture, rapid dictation release, stale asynchronous completion and helper timeout handling.

Static checks passed: 64 JavaScript files, 117 relative imports, 5 HTML pages, 2 PowerShell helpers. New regression tests were written, not executed: the audit skill's complete OS isolation contract is unavailable, and its formal ledger validator rejects this Windows host. Historical 49/16 results do not apply to these changes. No live provider request, tablet test, performance comparison or HeyClicky parity result was produced. The app was not restarted.

Local examples after validation/restart: `Draw a rotatable triangle and square`, `Draw a right triangle`, `Draw a plate with a centered circular hole`. Source-derived depth/scale remain assumptions, not exact CAD reconstruction.
