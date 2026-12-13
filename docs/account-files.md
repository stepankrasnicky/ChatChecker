# Account feature file guide

| File | What changed and why |
| --- | --- |
| accounts.mjs | Supabase account requests, email/Google flows, private sessions and encrypted connection storage. |
| account-routes.mjs | Account endpoints, rate limits and selection of the signed-in user's credentials. |
| credential-context.mjs | Keeps credentials separate while multiple asynchronous checks run. |
| http-json.mjs | Limits HTTP request duration/response size and withholds remote error bodies. |
| providers.mjs | Provider catalog plus Gemini, OpenAI, Claude, Groq and OpenRouter request/response adapters. |
| gemini.mjs | Accepts account-scoped credentials while preserving CLI .env behavior and strict report checks. |
| stage2.mjs, stage3.mjs | Extend secret protection to all saved provider keys in web/code results. |
| web-server.mjs | Serves account pages and routes; enforces sign-in for account mode; remains loopback-only. |
| web/login.html, web/login.mjs | Email login/registration, recovery/password change and Google entry point. |
| web/connections.mjs | Adds, replaces and removes per-user provider connections without revealing saved keys. |
| web/index.html, web/app.mjs | Adds Account/Connections to Settings, account navigation, and saved model choices. |
| web/style.css | Styles the login and connection screens in both light and dark themes. |
| supabase/connections.sql | Database table, restricted grants, and per-user row access policies. |
| .env.example | Commented account configuration names; no real secrets. |
| tests/accounts.test.mjs, tests/account-server.test.mjs | Offline encryption, isolation, auth, callback and provider tests. |
| tests/fixtures/accounts-preview.mjs | Explicit offline browser preview using fake identity and connections. |
| docs/accounts-setup.md | Supabase/Google configuration instructions and hosting limitations. |
| docs/superpowers/plans/2026-10-28-accounts.md | Implementation decisions and progress record. |
| README.md | Links account setup and clarifies current private-key storage. |

No packages installed. No public deployment or external account creation. No existing files deleted.
