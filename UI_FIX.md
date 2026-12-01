# Window size and quit controls — 2026-11-01

Fixed the reported floating-bar growth and added visible ways to quit Rey.

The growth was reproduced on this PC: 100 moves enlarged the bar by roughly 100 pixels. Reusing rounded native window dimensions accumulated Windows/Electron rounding; `setPosition()` also reproduced it. Dragging and recentering now always use the canonical bar size. A first move corrects creation-time frame rounding; subsequent moves retain the same size.

Some hidden card sections still occupied layout space because their CSS overrode the hidden attribute. They now collapse correctly. The header stays accessible, and height reports are coalesced and sent only when their value changes.

- The floating bar's rightmost **✕** now quits Rey completely. The bar is slightly wider to fit it.
- The panel header has **Quit Rey**. Its separate **✕** hides only the panel.
- Existing right-click/tray **Quit Rey** remains available. Quit IPC accepts only trusted Rey island/card frames and uses the existing application shutdown path.

Verified: **9/9 UI checks**, **104/104 unit tests**, **22/22 synthetic drawing/renderer checks**. UI checks cover 100 moves without growth, actual repositioning, reply height 167 → 601 → 167 pixels, stable height reports, hidden sections, working quit controls and panel hiding. [UI results](artifacts/ui-regression/results.json), [bar screenshot](artifacts/ui-regression/floating-bar.png).

Tests use fixture windows and intercept quit; the user's live app was not closed or restarted. To load the fix: right-click Rey → **Quit Rey**, then open `Start Rey.cmd` again.
