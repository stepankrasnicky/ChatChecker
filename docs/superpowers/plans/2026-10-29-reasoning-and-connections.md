# Reasoning selector and account connections — 2026-10-29

## Design
Add a native clickable Reasoning select beside the browser model picker: Model default, Low, Medium, High, Extra high, Max. Only verified levels for the selected provider/model can be chosen. Default preserves existing requests. Changing model resets effort to Model default. Higher effort can take longer/use more tokens, but does not add checks or change local limits. Keep existing output/time caps and explain this. No packages, database changes, or credential migration.

Shared-site account connections need provider support. OpenAI documents approved website clients and separate plan-usage scopes; an approved client is not yet supplied. Google's OAuth documentation concerns API access, not consumer Gemini subscription access. Claude explicitly does not allow third-party subscription login. Do not create misleading login buttons or reuse CLI/browser credentials.

## Implementation plan
1. Add reasoning.mjs with reviewed capability mapping, strict validation and actual provider payload settings. Test unsupported levels, unchanged defaults and no mutation.
2. Pass effort through web server, account transport, extraction, evidence and consistency; reject invalid selections before counters/requests. Test HTTP validation and all pipeline calls using fixtures.
3. Add selector and explanatory copy to browser. Publish per-model capabilities in settings; reset on model changes; disable while checking.
4. Run full offline test suite and browser checks. Document files, provider setup requirements, sources and validation.

## Sources reviewed
- https://developers.openai.com/siwc/website
- https://developers.openai.com/siwc/quickstart
- https://developers.openai.com/api/docs/guides/deployment-checklist
- https://developers.openai.com/api/docs/models/gpt-5.2
- https://developers.openai.com/api/docs/models/gpt-5
- https://ai.google.dev/gemini-api/docs/generate-content/thinking
- https://ai.google.dev/gemini-api/docs/oauth
- https://platform.claude.com/docs/en/build-with-claude/effort
- https://code.claude.com/docs/en/legal-and-compliance
