# Screen-evidence error fixed — 2026-11-01

The reported failure was traced to the request **“right angle triangle.”** That short phrase was not recognized by the local shape recipe, so the screenshot went to Codex and the response was treated as a screen-reconstruction answer. The source validator then rejected missing evidence. Its repair prompt focused on geometry rather than the missing evidence.

Changes:

- Recognize bare right-triangle requests and “right angle,” “right-angle” and “right angled” phrasing. They build exact local geometry without a provider call, including with a screenshot attached. Contextual requests such as “from this diagram” still use the source-based path.
- Explicitly request observation entities and normalized bounds for screen explanations and marks, as well as models.
- Give source errors their own repair instructions, preserving the same image and including bounded prior-response data. The repair must not invent evidence or force a model when the target is absent.
- After the single repair budget is exhausted, return a clear request to select the relevant region. Discard the unverified answer, model, screen marks and task instead of exposing internal validator text. Source validation remains enforced.
- Prevent an `unclear` status from allowing marks with no source evidence. The live screen test now enables the same grounding requirement used by the app.

Verified: **116/116 unit tests**, **24/24 synthetic renderer checks**, and live Codex checks for a generated screen, a missing X-ray target and the exact reported request. The right triangle rendered with perpendicular edges; the reported phrase took about 2 ms locally in the final live fixture. For the missing target, Codex truthfully described the visible form and explicitly said no X-ray was shown. An `observed` status can describe those genuine visible entities, so the negative fixture checks the answer rather than requiring only a `notVisible` label.

[Live results](artifacts/grounding/live-results.json), [unit output](artifacts/grounding/unit-tests.tap), [renderer results](artifacts/visual-regression/results.json), [triangle screenshot](artifacts/visual-regression/right-angle-triangle.png).

The running app has **not** been reloaded. Computer-use reconnection failed with: `Computer Use native pipe is unavailable: failed to connect native pipe: The system cannot find the file specified. (os error 2)`. No app input was sent. To load the fix, right-click Rey → **Quit Rey**, then open **Start Rey.cmd** again.
