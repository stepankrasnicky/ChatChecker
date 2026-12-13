# Gemini model discovery

## What changes for users

1. Open Settings, then connect Google Gemini.
2. Paste a Gemini API key. Pasting starts model discovery automatically; a typed key is looked up when you leave the field. Find models can also start lookup.
3. Choose a default from the discovered list, then save.
4. The main AI model picker offers the discovered Gemini text models using the same saved key.
5. Manage connection reloads models using the saved key. Leave the key field blank to keep it while changing the default.

The connection dialog initially filters to models with a reviewed free tier. Turn off that filter to see paid or unknown-pricing models. The main picker has its own Gemini free-tier filter; other providers remain visible. Choosing a model never starts a check.

## What Google can and cannot tell us

Google's [models.list API](https://ai.google.dev/api/models) provides model names and generation methods. It does not return the key's billing tier, remaining quota, or a guarantee that a generation request will succeed. Check the project's tier and limits in [AI Studio](https://aistudio.google.com/projects).

Pricing labels come from the [official pricing page](https://ai.google.dev/gemini-api/docs/pricing), reviewed on 2026-10-29. Only exact reviewed IDs receive Free tier available or Paid tier labels. Unreviewed IDs and labels older than 30 days show Check pricing. A free-tier label does not make requests free on a paid project. Before refreshing the reviewed date, recheck every classified model.

Discovery filters out known image, speech, live, embedding, robotics and other specialized models. The model-list response does not advertise JSON-schema compatibility; generation can still fail for a listed model or an exhausted/restricted project.

## Behavior and privacy

- Discovery makes GET requests to Google's fixed models endpoint using the key in a header. It does not generate content, run test prompts, or consume the app's local AI-attempt allowance.
- Results are cached for five minutes using a key fingerprint. Concurrent lookups share the request. Failed lookups are cached for 30 seconds; there are no automatic retries.
- Pagination is bounded to three pages of at most 1,000 entries, with a shared 20-second lookup deadline and the existing response-size limit.
- Model lookup requires sign-in and the same request protection and rate limits as connection updates.
- Keys remain encrypted in the existing database table. Discovery does not add columns or store a list in the database.
- The stored model is a default. A different Gemini model is checked against the discovered list before using the saved key. Other providers retain their existing single-model behavior.
- A discovery outage keeps the existing default available and shows a message. Missing connection storage still disables checking.
- Saving validates Gemini model discovery, not generation permission or sufficient quota. No key is returned to the browser.

## Files changed

| File | Change |
| --- | --- |
| gemini-models.mjs | Bounded catalog lookup, caching, model filtering and dated pricing labels. |
| accounts.mjs | Discover models with a new or saved key; validate and save a default. |
| account-routes.mjs | Authenticated lookup endpoint, expanded model picker data and selected-model validation. |
| web/index.html | Connection discovery controls, default picker, filter and billing explanation. |
| web/connections.mjs | Automatic paste lookup, saved-key management, filtering and stale-response handling. |
| web/app.mjs | Multiple Gemini choices in the main picker, pricing labels and filtering. |
| web/style.css | Responsive model-discovery controls. |
| tests/gemini-models.test.mjs | Pagination, filtering, key privacy, cache isolation and failure tests. |
| tests/account-server.test.mjs | Authentication, shared-key model switching, default updates and outage coverage. |
| docs/accounts-setup.md | Updated connection instructions. |

## Validation

The full suite passed with 174 tests, including the saved-default regression assertion. Browser checks used a fake account/key and covered initial discovery, free/all filtering, saving, main-picker expansion, saved-key default changes, invalid keys and a 390-pixel viewport. One live metadata lookup returned 17 suitable model candidates with the existing local key; no inference request was sent.
