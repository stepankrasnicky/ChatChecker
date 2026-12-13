# Progress and cancellation

Progress appears between the paste box and mode tabs. Examples and privacy copy hide while a check runs. The result or error replaces that progress area, receives keyboard focus, and scrolls into view. On phones, progress and Cancel stay fixed at the top until the check ends.

The bar measures completed work stages, not remaining time. Web Check has four stages: extract claims, search sources, compare evidence, prepare results. Confidence needs fewer stages. Code & Math and optional Consistency add stages. Search counts come from the actual eligible claim list, bounded by the configured web limit.

Cancel aborts the browser connection. The server cancels that check's active curl/fetch connection, prevents later requests, and attempts cleanup of its own Docker container. It keeps the check lock until cleanup finishes. Closing the page also cancels the check. Providers may continue processing an already received request; cancellation does not refund usage. A reserved local attempt stays counted conservatively.

Your pasted text remains available after cancellation or failure. There is no automatic retry.

## Files changed

| File | What changed |
| --- | --- |
| web/index.html | Shared progress/result area directly after the editor, step bar, timer and Cancel button. |
| web/app.mjs | Cancels the request, updates progress, hides clutter, restores controls, and focuses/scrolls to the outcome. |
| web/style.css | Compact desktop progress and a fixed mobile strip. |
| check-progress.mjs | Builds the step plan for each checking mode and optional Consistency. |
| check-control.mjs | Keeps each check's cancellation signal separate using AsyncLocalStorage (request-specific state across asynchronous work). |
| web-server.mjs | Sends structured progress and cancels a check when its browser stream closes. |
| gemini.mjs | Stops curl and checks cancellation before reserving attempts and accepting responses. |
| http-json.mjs | Combines per-check cancellation with the existing fetch timeout. |
| search.mjs | Propagates cancellation instead of treating it as a failed search. |
| stage2.mjs | Reports claim totals and prevents later searches or evidence review after cancellation. |
| stage3.mjs | Reports run progress and prevents cancellation from falling through to more work. |
| consistency.mjs | Reports the two reviews and stops before starting another after cancellation. |
| code-runner.mjs | Stops the Docker client and keeps container cleanup active even after cancellation. |
| tests/check-control.test.mjs | Tests plans, transport aborts, pipeline stopping, request isolation and container cleanup. |
| tests/web-server.test.mjs | Tests structured events and cancellation while preserving the cleanup lock. |
| README.md | Documents the progress and Cancel workflow. |

## Validation

- All 198 Node tests pass.
- Real loopback curl and fetch requests stop on cancellation.
- Isolated Chrome checks verify desktop, tablet and phone layouts, timer, step counts, hidden clutter, cancellation, error recovery, light/dark appearance, and result focus/scrolling.
- Browser tests use fake responses and do not spend AI or search quota.
