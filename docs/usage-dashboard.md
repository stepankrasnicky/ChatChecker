# Usage dashboard

Open **Usage** in the header and select an AI model. The two cards show:

- **AI requests:** attempts counted for that model, the configured daily limit, and remaining local slots.
- **Web searches:** Tavily attempts shared across the models in the same local/account scope.

The initial defaults are 20 AI attempts per model and 50 search attempts per day. The dashboard reads the actual limits from config.mjs. Counts reset at midnight in the configured counting time zone (America/Los_Angeles by default). The next reset is also shown in the browser's own time zone.

## Local counters and provider quotas

These are Chat Checker's counters on this server, not provider quota, credits, tokens, or charges. Requests from another application or another Chat Checker server are not included. The same provider key can therefore have a provider limit reached while the local dashboard still shows remaining allowance.

Signed-in browser accounts use their own verified account's usage folder. Local browser mode shares the project's counters with the CLI. Account-mode browser usage and the local CLI are separate even if they use the same API key.

Attempts are reserved before sending. Failed requests and timeouts count. Opening Usage, changing its model selector, or pressing Refresh does not reserve attempts or look up models. Authentication may still contact the account service.

A missing day's counter is zero usage. An unreadable counter displays Unavailable instead of guessing zero. No counter files are reset or deleted by the dashboard.

## Requests per check

| Check | Maximum AI requests | Maximum searches |
| --- | ---: | ---: |
| Confidence | 1 | 0 |
| Web Check | 2 | 10 |
| Code & Math | 2 | 10 |
| Optional Consistency | +2 | +0 |

The search maximum follows maxWebClaims in config.mjs. Web checking first extracts claims, then may review evidence in a second AI request. Local code and arithmetic do not add AI or search requests. Actual request counts can be smaller if no claims or usable sources are found, or a limit/failure stops the check.

The main check form displays the maximum for the selected check and Consistency setting before submission.

## Implementation

| File | Change |
| --- | --- |
| usage.mjs | Read-only counter snapshots, model counter names, counting day/reset time and per-check request costs. |
| gemini.mjs | Share counter naming and counting-day helpers with the dashboard; existing counter paths are preserved. |
| account-routes.mjs | Resolve usage scope from the authenticated user, never a browser-supplied user ID. |
| web-server.mjs | Serve the protected usage endpoint and UI module; expose request-cost settings. |
| web/usage.mjs | Dashboard fetching, model selection, cards, refresh, and clear loading/error/unavailable states. |
| web/index.html | Usage button/dialog and pre-check request estimate. |
| web/app.mjs | Connect Usage to current model settings and refresh estimates when options change. |
| web/style.css | Responsive cards, controls, and request-cost table using the existing theme. |
| tests/usage.test.mjs | Existing counters, provider isolation, exhaustion, damaged paths, and daylight-saving reset tests. |
| tests/usage-server.test.mjs | Local/account scope isolation, authentication, invalid models, and cross-site protection. |
| README.md | Link to this guide. |

## Validation

All 182 tests passed. Browser checks used temporary offline counters and verified 7/20 AI attempts, 12/50 searches, exhausted and unavailable states, refresh without increasing counters, and a simulated failed check advancing AI usage to 8/20. The estimate changed from 2 to 4 AI requests when Consistency was enabled. A 390-pixel viewport had no horizontal overflow. No real AI generation or search requests were made for this feature.
