# Result display and retry controls

Updated 31 October 2026.

The result view now formats check times in the viewer's locale and time zone. Source links show their website domain and a readable publication date when the search provider supplied a usable date. Missing dates are omitted; publication days without a time do not shift across time zones.

Incomplete reports and failed checks offer Try again. This reruns the original text, mode, model, reasoning and Consistency selection, even if the editor has since changed. The request estimate is a maximum, including optional Consistency and web searches. Actual use can be lower if a check stops early. Existing local limits still apply.

A provider HTTP 503 (service busy) also offers Try with another model. Opening this list or selecting a model sends no check. Start check uses the chosen model with its default reasoning. Only connected/configured alternatives explicitly identified as free-tier eligible appear; paid and unknown pricing are excluded. Eligibility does not determine the user's billing plan or remaining provider quota.

Summary counts use outline icons, words and numbers. Brief explanations expand through What does this mean? The full report still includes source quotations and warnings. No evidence-validation rule was weakened.

## File-by-file changes

| File | Change |
| --- | --- |
| web/report-view.mjs | Local date formatting, website/publication metadata, count chips, expandable explanations, request estimates and retry controls. |
| web/app.mjs | Captures the submitted request, handles explicit retries and model changes, prevents overlapping clicks and preserves busy-error details. |
| web/style.css | Responsive source metadata, count chips, disclosures and retry buttons in the existing palette. |
| gemini.mjs | Preserves the provider HTTP status as structured error information. |
| stage2.mjs | Keeps the busy-model flag when evidence assessment fails. |
| stage3.mjs | Keeps the busy-model flag when web checking fails but local checks continue. |
| consistency.mjs | Keeps the busy-model flag when an optional review fails. |
| web-server.mjs | Sends busy-error information to the browser and exposes existing model-pricing classifications for local mode. |
| tests/result-controls.test.mjs | Covers time zones, invalid dates, request estimates, pricing exclusions and retry eligibility. |
| tests/stage2.test.mjs | Verifies that a 503 survives extraction/evidence handling without automatic retries. |
| tests/web-server.test.mjs | Verifies busy-error information reaches the browser with exactly one check invocation. |
| docs/result-controls.md | Records behavior, file changes and validation. |

## Validation

- All 204 Node tests passed.
- Five simulated checks in isolated Chrome verified explicit retry/switch actions, unchanged original input, cost estimates, rapid double-click protection, source escaping and date display.
- Inspected result and retry screenshots at widths 1440, 768 and 390; no horizontal overflow.
- UI lint and page inspection: 0 failures, 0 warnings. All six page-inspection screenshots were reviewed.
- No live AI or Tavily requests were made for this work. Browser source/report content was test data only.

## Visual review

ROUND 1
Seen in one second: labeled result totals, then the explanation and next action.
Idea (one sentence): Let people understand an incomplete result and choose whether to spend another request.
Live thing: expandable details and explicit retry/model-switch controls.
Layout words by section: result=counts / evidence=disclosure / recovery=actions.
Scores: design 7.5 · usability 8 · creativity 7 · content 8 → overall 7.6 (self-assessment).
Caps applied: app-screen conventions; no photography or marketing-page requirement.
Direction: retained True-black flat; no new draw or redesign.
Remaining limitation: opening all source and claim details produces a long report on a phone; disclosures keep the initial view compact.

Restart the web server and reload the browser to load both the UI and server-side error changes.
