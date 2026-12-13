# Set up Chat Checker accounts

The account screens and server integration are implemented. They stay unavailable until you configure your own Supabase project. No Supabase project, Google OAuth app, or public deployment has been created automatically.

## 1. Create your Supabase project

Create a project at https://supabase.com/dashboard. Keep email/password sign-in and email confirmation enabled. Copy its project URL and publishable key (or legacy anon key). Do not use a service-role or secret key.

Open `supabase/connections.sql` in your code editor and copy its entire contents. Paste those SQL commands into a new query in your Supabase project's SQL editor, then click Run once. Typing the filename into the SQL editor does not run the file. It creates the connections table and Row Level Security (RLS): database rules that restrict each row to its owner. The application also filters every request by the user ID verified by Supabase.

## 2. Configure the server privately

Add these to your existing .env without removing your Gemini/Tavily settings:

```dotenv
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
CHATCHECKER_ENCRYPTION_KEY=YOUR_RANDOM_64_CHARACTER_HEX_KEY
CHATCHECKER_ORIGIN=http://127.0.0.1:4318
CHATCHECKER_GOOGLE_ENABLED=false
```

Generate the encryption key in your own terminal:
```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```
Keep that key private and back it up in a password manager. Losing/changing it makes existing saved connections unreadable; users would need to reconnect. This is a server key, never a browser setting.

Restart `chat checker --web`. Without account configuration, the current local CLI and local browser checks continue using .env. With account configuration, browser checks require sign-in and the user's own saved keys; the server owner's keys are never a fallback. The CLI continues using .env.

## 3. Configure email redirects

In Supabase Authentication URL Configuration, set Site URL to the exact CHATCHECKER_ORIGIN and allow this redirect URL:
`http://127.0.0.1:4318/auth/callback`

Use the HTTPS equivalent after choosing your public domain. Do not add wildcard redirect URLs for production.

Google sign-in is currently removed from the interface. The backend is retained for future use; the following Google setup is optional and is not needed for email sign-in.

For future Google support, follow [Supabase's Google guide](https://supabase.com/docs/guides/auth/social-sign-in/auth-google):
1. Create a Google OAuth web client and configure its consent screen.
2. Set the Google client's authorized callback to the Supabase callback URL shown in its dashboard (not Chat Checker's callback).
3. Enter the Google client ID and secret in Supabase's Google provider settings.
4. Enable the provider, then set CHATCHECKER_GOOGLE_ENABLED=true and restart.

Google identifies the Chat Checker user; it does not grant Gemini model access. Google credentials and passwords are never entered in Chat Checker. Supabase manages the provider redirect.

Registration confirmation and password recovery use PKCE, a proof that ties the emailed link to the browser that requested it. Open those links in the same browser within 15 minutes; otherwise request a new link. Configure your production SMTP sender and Supabase abuse/rate limits before inviting users.

## 4. Add API connections

Sign in, open Settings, then AI connections. Supported adapters:
- Google Gemini: paste your API key to discover text models, choose a default, and switch models from the main picker.
- OpenAI: OpenAI API key and a Responses API model supporting structured JSON. GPT and supported Codex API models use this same connection.
- Anthropic Claude: Claude Console key and an available Claude model ID.
- Groq: key and an available JSON-capable text model.
- OpenRouter: key and a JSON-capable provider/model ID.
- Tavily: search key, needed for Web Check and Code & Math.

One key per provider is stored. Gemini discovers multiple models using the same key; the saved model is only the default. Manage connection lets you change that default without re-entering the key. Other providers still use one configured model. Keys are password-masked on entry and never returned after saving. Gemini lookup validates the model catalog, not generation permission or available quota. Saving does not call inference; checking may incur provider charges. There are no automatic application retries or model fallbacks.

Gemini's free-tier filter uses reviewed public pricing, not automatic detection of your billing tier. Google does not provide billing tier or remaining quota through model discovery. Free-tier models can still incur charges on paid projects. See [Gemini model discovery](gemini-model-discovery.md) for details.

OpenAI keys do not represent a ChatGPT subscription. [Official Sign in with ChatGPT](https://developers.openai.com/siwc) requires an application client registration; this integration is **not implemented/enabled**. It must be completed after obtaining a client ID and choosing the supported identity/plan-use flow. Claude consumer account sign-in is not offered; [Anthropic directs product developers to API authentication](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account).

## Storage and hosting boundaries

- Supabase stores users and encrypted API connections; Chat Checker does not save answers or reports.
- Passwords go to Supabase over HTTPS. API keys are encrypted with AES-256-GCM and tied to the account/provider before database storage.
- Browser cookies contain only random session IDs, with HttpOnly and SameSite=Lax. HTTPS configuration adds Secure and a __Host- prefix. Provider keys and auth tokens are never put in browser localStorage.
- Sessions live in one Node process for up to 8 hours. Restarting logs users out. Connections persist and can be used from another device after sign-in.
- The listener remains bound to **127.0.0.1**. Public hosting is a separate, unperformed step: use a same-host HTTPS reverse proxy, preserve the exact Host header, configure CHATCHECKER_ORIGIN to the public HTTPS origin, and add per-client rate limiting at the proxy. The app intentionally ignores untrusted forwarded-IP headers.
- Application limits: 30 account operations per email or signed-in user per minute and a separate global 500-operation ceiling; four checks total at once, one per user. Configure upstream anonymous auth abuse limits too.
- Use a single persistent server and persistent private disk for quota counters. Multiple replicas need shared sessions, counters, locks, and distributed rate limiting before scaling.
- Code execution is disabled when configured with an HTTPS public origin. Arithmetic and web checks still run, with a visible skipped-code explanation. Public multi-tenant code execution needs a separate hardened execution service.
- The database migration and live auth have not been run in your account yet. Unit/integration tests use fake services, not live credentials.

## Verify before sharing

1. Confirm email signup, email confirmation, login, password reset, Google sign-in, and logout using test accounts.
2. In two separate browser profiles, save different fake keys and verify each user sees only their own connections. Check database RLS with authenticated users and the anonymous role; anonymous access and cross-user writes must fail.
3. Replace a fake key with your own real provider key and run one short Confidence check deliberately. Then connect Tavily and verify Web Check.
4. Confirm no API key, password, session token, or pasted answer appears in reverse-proxy logs. Do not log request bodies or OAuth query parameters.
5. Validate public HTTPS and Secure cookies on the deployed hostname. Do not expose the Node port directly.

## Troubleshooting connections setup

If sign-in succeeds but the page says the connections database is not ready, confirm that the SQL setup above completed in the same Supabase project configured in .env. The required table is `public.provider_connections`. A missing table used to hide the account behind a generic loading error; the app now keeps account controls available and explains the storage problem. Checks and connection editing stay disabled until connections can be loaded. After completing setup, reload Chat Checker.
