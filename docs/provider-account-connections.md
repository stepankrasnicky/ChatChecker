# Connecting a chat subscription

Status checked October 29, 2026. Subscription connections are not enabled in Chat Checker. Existing API-key connections still work. Signing in to Chat Checker with Supabase is separate from authorizing a model provider.

## ChatGPT / OpenAI

For the planned shared website, OpenAI requires registration for Chat Checker itself. A client ID identifies the application; it is not your personal ChatGPT login or an API key. Identity sign-in and permission to use a ChatGPT plan are distinct.

1. Start with OpenAI's [Request a client ID](https://developers.openai.com/siwc/request-client-id) page and its official interest form.
2. Describe the shared website and request eligible ChatGPT plan usage, not identity-only sign-in.
3. After approval, obtain the registered application details, allowed callback addresses and plan-usage instructions. Keep any client secret private.
4. Implement the approved connection flow, encrypted token storage/refresh, account linking, model discovery and disconnect/revocation. Test with an approved account before enabling the button.

These steps are pending; no application was submitted and no fake connection button was added. The [website integration guide](https://developers.openai.com/siwc/website) describes registration requirements. OpenAI also documents a separate [open-source/local application route](https://developers.openai.com/siwc/token-sharing-open-source). That route must not be assumed to authorize a paid or remotely hosted website.

## Gemini / Google

Google documents [OAuth access to the Gemini API](https://ai.google.dev/gemini-api/docs/oauth). OAuth means the provider asks users to authorize the app instead of giving it a password. This setup needs a Google Cloud project, API enablement, a consent screen and application credentials. The documented flow authorizes API access; it does not establish that a consumer Gemini subscription supplies API usage. A Google login for Chat Checker accounts would also be a separate feature.

## Claude

Anthropic's [authentication rules](https://code.claude.com/docs/en/legal-and-compliance) say third-party products should use API keys or supported cloud providers and may not offer Claude.ai subscription login on behalf of users. Chat Checker therefore keeps its existing Claude API connection.

## Other providers

Account login support must be verified with each provider. A general social sign-in does not grant model access. No provider browser cookies, passwords, Codex credentials, or Claude session tokens are imported.
