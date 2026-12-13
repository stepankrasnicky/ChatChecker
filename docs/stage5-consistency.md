# Consistency (Stage 5)

Consistency is an optional addition to any existing check, off by default. It is not another mode in the picker.

## Use it

- Browser: tick **Consistency check** before clicking **Check answer**. Untick it to disable the extra review; reloading resets it to off.
- Terminal: use /consistency on or /consistency off. /consistency and /status show the current setting.
- One-time checks: add --consistency; --no-consistency disables it. The last flag wins.
- Example: chat checker --once --stage confidence --consistency

## How it works

After the base check, two fresh requests ask the selected model about the first five extracted claims in different ways. Both see the original text and claims, but not the earlier judgments, source verdicts, or the other review.

Each response says likely true, likely false, or uncertain and gives a short reason. Every selected claim must appear exactly once; incomplete or malformed responses are rejected.

- Agreement: both definite answers match. This never proves correctness or raises confidence.
- Disagreement: one answer is likely true and the other likely false. High confidence drops to medium.
- Uncertain: at least one review is unsure. High confidence drops to medium.
- Incomplete: both reviews were not obtained; original confidence stays unchanged.
- Skipped: a claim is outside the cap, or there are no extracted claims.

Two likely-false reviews lower confidence to low. Existing low confidence is never increased. Source verdicts, quotations, original excerpts and code/math results stay unchanged. A supported source verdict can appear beside an AI disagreement badge: both signals are visible.

This compares opinions, not independent evidence. The same model can repeat a mistake. Framing and assumptions can change an answer; read both reasons.

## Limits and failures

At most two extra AI requests, no extra Tavily searches or Docker runs:
- Confidence: up to three AI requests total.
- Web Check and Code & Math: up to four total.
- Empty claim lists: no extra requests.
- More than five claims: the remainder are visibly skipped and the comparison is marked incomplete.

The existing per-model daily cap applies. Failed requests count before sending. A failed extra request stops comparison without retrying or switching models. The original report and any successful first review remain visible. If the base check fails without producing a report, consistency does not start.

The claim cap is maxConsistencyClaims in config.mjs. Credential isolation and secret withholding use the existing shared request path. No new API key or package is needed. The preference lasts only for the current browser page or CLI session.

## Files changed

| File | Purpose |
| --- | --- |
| consistency.mjs | Builds and validates the reviews, compares results and handles failures. |
| consistency-report.mjs | Formats detailed terminal comparisons. |
| stage2.mjs | Runs the optional review after the base check. |
| config.mjs | Adds the five-claim default cap. |
| stages.mjs | Marks Stage 5 as an implemented optional feature. |
| checker.mjs | Includes comparison details while preserving terminal colors. |
| report-summary.mjs | Adds counts and flags disagreements. |
| cli.mjs | Adds --consistency and --no-consistency. |
| terminal.mjs | Adds /consistency, help/status and request-cost notices. |
| web-server.mjs | Validates and forwards the optional boolean switch. |
| web/index.html | Adds the unchecked switch and guide text. |
| web/app.mjs | Sends the switch value and disables it while checking. |
| web/report-view.mjs | Shows each review and a separate disagreement badge. |
| web/style.css | Styles the switch and comparison details. |
| tests/consistency.test.mjs | Tests parsing, comparisons, failure, limits, secrets and colors. |
| tests/terminal.test.mjs | Tests commands and flags. |
| tests/web-server.test.mjs | Tests validation, forwarding and default-off markup. |
| tests/fixtures/consistency-preview.mjs | Offline browser preview with simulated responses. |
| README.md | Documents the completed stage and usage. |

## Validation

164 automated tests passed. Offline browser checks verified default-off behavior, disagreement, preserved sources, safe rendering of HTML-like text, disabled controls while running, a partial result after the second review failed, and a 390-pixel layout without horizontal overflow. Independent review found a terminal-color issue and a notice-timing issue; both were fixed.

No live AI-provider, Tavily or Docker calls were used for validation. Ready for your own trial with an existing model.
