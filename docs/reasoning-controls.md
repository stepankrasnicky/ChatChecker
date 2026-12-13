# Reasoning controls

Choose **Reasoning** beneath the model picker in the browser. Model default preserves the provider's existing behavior. Low, Medium, High, Extra high and Max are enabled only where Chat Checker has verified support for that exact model. Unknown models use Model default. Switching models resets the choice; reloading also resets it.

Higher reasoning can use more tokens and take longer. It does not increase the number of checks or local daily allowances. The existing 60-second request timeout and 6,000-token output cap still apply. At high effort, a model can hit either cap before completing its report; Max does not mean unlimited tokens or unlimited requests. This control is currently in the browser, not the terminal menu.

The choice applies to extraction, evidence assessment and optional Consistency reviews. Local code, arithmetic and search do not receive reasoning settings. Unsupported selections are rejected before reserving a local attempt. Provider defaults are used when the setting is omitted.

## Provider mappings

| Provider | Request field | Availability |
| --- | --- | --- |
| Gemini | generationConfig.thinkingConfig.thinkingLevel | Low/Medium/High on reviewed text models |
| OpenAI | reasoning.effort | Depends on model; reviewed GPT-6 models include xhigh and max |
| Claude | output_config.effort | Depends on model; some support max without xhigh |
| Other or unreviewed model IDs | No override | Model default |

The reviewed list is in reasoning.mjs. Exact IDs avoid guessing capabilities for future, specialized, or preview models. Account access and model availability are still controlled by the provider.

## Files changed

| File | Purpose |
| --- | --- |
| reasoning.mjs | Reviewed capabilities, strict validation, native payload fields and settings metadata. |
| providers.mjs | Apply reasoning to each provider's native request after conversion. |
| gemini.mjs | Validate before counting; apply settings for local Gemini requests. |
| stage2.mjs | Carry the choice through extraction and evidence assessment. |
| account-routes.mjs | Pass the selected effort to the authenticated account transport. |
| web-server.mjs | Advertise capabilities and reject invalid selections before checking. |
| web/index.html | Clickable Reasoning selector and guide explanation. |
| web/app.mjs | Populate choices, reset when changing models, lock during requests and submit selection. |
| web/style.css | Fit the control into the existing responsive layout. |
| tests/reasoning.test.mjs | Capability, validation, payload and account transport coverage. |
| tests/reasoning-pipeline.test.mjs | All four AI calls, original counters, local/account paths and early rejection. |
| tests/web-server.test.mjs | Settings and HTTP validation/forwarding coverage. |
| docs/provider-account-connections.md | Account connection availability and setup requirements. |
| docs/superpowers/plans/2026-10-29-reasoning-and-connections.md | Implementation design and plan. |
| README.md | Links to these guides. |

## Verification

190 offline tests passed. Browser verification used fake account connections and fake responses: Gemini disabled Extra high/Max, OpenAI offered all levels and submitted Max, an unknown model reset to Model default and disabled customization, and the selector was locked during a check. A 390-pixel viewport had no horizontal overflow. No real AI or search requests were made.

## References reviewed October 29, 2026

- [OpenAI reasoning](https://developers.openai.com/api/docs/guides/reasoning)
- [OpenAI GPT-6 deployment guidance](https://developers.openai.com/api/docs/guides/deployment-checklist)
- [GPT-5.2](https://developers.openai.com/api/docs/models/gpt-5.2)
- [GPT-5](https://developers.openai.com/api/docs/models/gpt-5)
- [Gemini thinking](https://ai.google.dev/gemini-api/docs/generate-content/thinking)
- [Claude effort](https://platform.claude.com/docs/en/build-with-claude/effort)
