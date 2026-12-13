# ChatChecker

ChatChecker is a tool that checks AI answers for mistakes. Anyone can paste in an AI answer and get a clear report showing which parts look solid, which are uncertain, and which need checking.

## Accounts and AI connections

The web app includes email login, registration and per-user API connections for Gemini, OpenAI, Claude, Groq, OpenRouter and Tavily. Supabase configuration is required before sign-in works. The Google sign-in option has been removed for now. See [account setup](docs/accounts-setup.md) and the [file-by-file change guide](docs/account-files.md). ChatGPT account sign-in requires separate app registration and is not enabled yet. No public deployment has been performed.

Local CLI settings remain in .env; signed-in browser users use their own encrypted connections in Supabase.

## How it works

1. A person pastes an AI answer into a box and clicks a button.
2. The tool splits the answer into separate claims.
3. Each claim goes through the checks below.
4. The result shows the original answer with colored marks, each with a short reason:
   - **Green:** verified
   - **Yellow:** uncertain
   - **Red:** unverified

It is for everyone, not one specific audience. Whatever the person pastes in is what gets checked.

## The four checks

1. **Fact check:** search the web for each claim and compare it with real sources. Show a link to the source used. A claim is only "verified" if a real source supports it. If no source is found, mark it unverified. Never invent a source or a link.
2. **Run check:** if the answer contains code or math, run it safely and see whether the result matches what the answer claims.
3. **Consistency check:** ask the AI model the same question in a few different ways. If the answers disagree, lower the confidence and say why.
4. **Confidence labels:** combine the results of the checks into the green, yellow, or red label for each claim.

## Technical setup

- A simple web page that runs on my own computer (Windows).
- Uses the free Gemini API. Primary model: `gemini-3.8-flash`.
- For local CLI mode, the API key lives in the `.env` file and is never printed or put in code. `.env` is listed in `.gitignore`, and `.env.example` shows the variable names with placeholders.
- Model names, the fallback list, and limits go in one config file so they are easy to change.
- Local safety cap: 20 attempts per day per model, configurable in `config.mjs`. Actual Google quotas depend on your project and model.

## Build plan

Build one stage at a time. After each stage, stop and wait for me to test it.

- **Confidence:** Split a pasted answer into claims and give each a confidence label. Be honest that at this stage nothing is checked against sources, so these are the model's own confidence labels. Do not use "verified" yet.
- **Web Check:** Fact check with web search and source links. Now the green label can be used.
- **Code & Math:** Run check for code and math.
- **Web App:** The simple web page with a paste box, a check button, and colored results.
- **Consistency:** Consistency check, with a switch to turn it off.

## Status

Confidence and Web Check have been tested and accepted. Code & Math and the local Web App are implemented and ready for your testing. Both the terminal and browser use the same checking engine. Consistency is implemented as an optional switch alongside any check, off by default. See [Consistency (Stage 5)](docs/stage5-consistency.md).

## Browser app

Run `chat checker --web` to start the local server and open your browser. Alternatives: `node web-server.mjs` or `npm.cmd run web`. The page is at [Chat Checker](http://127.0.0.1:4318).

1. Paste an AI answer into the text box, or open **Try an example** to choose from five examples each for Confidence, Web Check, and Code & Math (15 total). Choosing one fills the box and selects its matching check without making a request. Some examples deliberately contain mistakes.
2. Choose **Confidence**, **Web Check**, or **Code & Math** and an AI model.
3. Optionally turn on **Consistency check** (up to two extra AI requests), then click **Check answer**. Read the short summary, then expand **Explore the full report** for highlighted original text, reasons, quoted sources, and code output.

Progress appears directly below the paste box with numbered steps, a bar, elapsed time, and **Cancel**. On phones it stays at the top while checking. Results replace progress and scroll into view. Cancelling keeps your text and stops later work; requests already sent may still count. See [progress, cancellation, and changed files](docs/check-progress.md).

**Settings** opens appearance options: **System**, **Light**, and **Dark**. System follows your device. Only this theme preference is saved in the browser; answers, reports, keys, and model choices are never saved there. If browser storage is blocked, the theme still works for the current tab.

**How it works** explains the modes and result labels. Enter adds a new line in the browser paste box; the button starts the check. The model and check controls work with the mouse and keyboard. There is no automatic retry or model switching.

The browser uses the existing keys in `.env`; keys stay on the server. Only code execution needs Docker. Confidence, web searches, and local arithmetic do not require it. Code & Math runs supported pasted programs using the existing isolated Docker runner.

Keep the launch terminal open while using the page. Ctrl+C stops the server. Only one check runs at a time, including across tabs. If you close or reload a tab during a check, server work may continue; wait for it to finish before trying again. Answers and results are not saved, and reloading clears the view. On a failed check, your pasted text is kept for an explicit retry.

This version binds only to `127.0.0.1` on your computer. It is not a hosted or shared service. It serves a fixed list of public assets, validates same-origin requests, and requires a per-process request token. A busy port means an earlier server or another app is using port 4318; close that process before starting another copy.

## Terminal app

New here? Run `chat checker`, then type `/guide`. Chat Checker checks statements in an AI answer; it is not a question-answering chatbot.

After you submit text, choose Confidence, Web Check, or Code & Math with ↑/↓, then press Enter to start. Web Check is highlighted initially. `/stage` changes your preferred mode without sending a request. Web App is the browser interface (`--web`), not a checking mode. Consistency is an optional switch: /consistency on or /consistency off. It adds up to two AI requests; it is not a separate mode.

Requirements: Node.js 24 or newer and curl (both are already available on this computer). No package installation is needed.

1. Open PowerShell in this project folder:

   ```powershell
   cd "C:\Users\pc\Workspace\Projects\AI Verification Tool"
   ```

2. Keep your saved keys in `.env`. Web Check needs a [Tavily free-plan key](https://app.tavily.com/) as well as Gemini:

   ```dotenv
   GEMINI_API_KEY=your_actual_gemini_key_here
   TAVILY_API_KEY=your_actual_tavily_key_here
   ```

   Do not replace an existing working key with the placeholder. `.env.example` is only a shareable template.

3. Reopen your terminal once to load the registered shortcut, then start the checker from any folder:

   ```powershell
   chat checker
   ```

4. A Chat Checker wordmark, the selected model, and a compact `cc ›` prompt appear. Start with `/check`, or use `/guide` for a short walkthrough. Type a slash command and press Enter. Tab completes commands and model names in capable terminals. Basic terminals (`TERM=dumb`) accept typed commands.

   | Command | What it does |
   |---|---|
   | `/check` | Open the bordered paste box, type or paste your text, then press Enter to choose a checking mode; `/cancel` discards it. |
   | `/check Paris is the capital of France.` | Check text directly from the command line. |
   | `/model` | Open the model picker: ↑/↓ moves, Enter selects, Esc cancels. |
   | `/model 3.5-flash` | Select a model without making a request. Full model IDs work too. |
   | `/stage` | Pick a preferred checking mode. Shortcuts: `/stage confidence`, `/stage web`, `/stage code`. |
   | `/retry` | Choose a mode and check the previous answer again. Also restores text kept after cancelling mode selection. |
   | `/consistency on` or `/consistency off` | Toggle two extra model reviews; off by default. |
   | `/status` | Show settings and local caps. |
   | `/guide` | Read the quick-start walkthrough, check types, and result explanations. |
   | `/help` | Show a short command list. |
   | `/clear` | Clear the display while keeping this session. |
   | `/exit` | Close the app. |

   Ctrl+C exits the app, including during a check; a request already sent may still count toward provider quota. The prompt returns after each result or error. Your selected model, stage and previous answer stay in memory until exit. Requests are never retried automatically.

   Cyan highlights mark commands and headings. The live progress line shows the current step and elapsed seconds. Narrow terminals use a compact title; redirected output stays plain. Set the `NO_COLOR` environment variable to disable colors. Green is reserved for verified evidence labels.

For a quick example, enter `/check` first:

```text
Paris is the capital of France. Berlin is the capital of Spain.
```

Press Enter to leave the paste box, use ↑/↓ to select a checking mode, then press Enter to start. Nothing is sent or executed before that selection. Esc cancels and keeps your submitted text for `/retry`. You do not need `/done`. Single-check (`--once`, `--json`) and piped modes use the mode supplied by `--stage` without an extra picker.

Multiline pastes stay together in terminals that support bracketed paste (markers that distinguish pasted line breaks from pressing Enter). Older terminals can keep a paragraph together when it arrives in one chunk; for reliable multiline input there, pipe a saved text file into the checker.

Interactive checks start with a short summary: result counts, up to three items worth a closer look, and any limits or failures. Type `/details` to read the full report, including reasons, original excerpts, source links and quotes, and code output. “Supported” in the summary corresponds to “Verified” in the detailed web report; it reflects the model’s assessment of retrieved evidence, not proof.

`/details` reuses the latest result in this session without any new AI requests, web searches, or code runs. It is not saved to a file and disappears when you exit. Starting another check replaces it; if that check fails, an older result will not be shown by mistake. One-time (`--once`), piped and JSON reports still contain the full result.

The full Web Check report shows each claim, its original excerpt, an evidence assessment, and quoted source links:

- **Verified (green):** the model judged the claim supported by retrieved page text and supplied an exact matching quotation.
- **Contradicted (red):** the model judged that retrieved page text contradicts the claim.
- **Uncertain (yellow):** relevant evidence is weak, incomplete, dated, or conflicting.
- **Unverified (red):** no usable evidence, a failed check, invalid citations, or the claim was beyond the search limit. This does not mean the claim is false.

URLs come only from Tavily results, never from model-generated links. Citation IDs must match the claim's sources and quotations must exist in the retrieved text. Search snippets alone cannot produce verified or contradicted labels. The program compares evidence using Gemini; it does not independently prove the model's interpretation or source reliability. Sources may include non-primary websites, so inspect the links before relying on a result.

Confidence still shows the model's confidence without searching:

- **High model confidence:** the model believes the claim is accurate.
- **Medium model confidence:** the model is unsure.
- **Low model confidence:** the model believes it is inaccurate or cannot support it.

Confidence labels are not measured probabilities or evidence. Even a high-confidence claim may be wrong. No green verification label is used in Confidence. These base modes do not execute pasted code. The optional Consistency switch adds separate model-opinion comparisons.

The pasted answer and retrieved source text are sent to Google's Gemini API. Web Check sends claim text as search queries to Tavily. Avoid pasting private information. The application does not save answers or reports automatically. It saves only local request-attempt timestamps in the ignored `.chatchecker/usage/` folder.

## Short command

The Windows shortcut is `chat checker`. Its `bin` folder is registered in your user PATH (the list of folders Windows searches for commands). Reopen your terminal app after this first setup. Options still work, for example `chat checker --help` or `chat checker --json`.

The shortcut does not install packages. If you move the project again, update its entry in your Windows user PATH. You can always run `node cli.mjs` from the project folder.

## Reasoning controls

Choose Reasoning beneath the browser model picker. Supported levels vary by model; higher levels can take longer and use more tokens without raising request limits. See [Reasoning controls and changes](docs/reasoning-controls.md). Personal subscription sign-in is not enabled; see [provider account connection requirements](docs/provider-account-connections.md).

## Usage dashboard

Open **Usage** in the sidebar to see attempts counted for the selected model, remaining local AI/search allowances, and the next reset. Provider quotas and billing credits are separate and are not reported as local remaining requests. The check form also shows the maximum requests for the chosen mode and optional Consistency check. See [Usage dashboard](docs/usage-dashboard.md).

## Settings and request limits

Edit `config.mjs` to change the primary model, manual fallback list, input limit, claim limit, request timeout, or daily attempt cap.

- Confidence: one Gemini request per check.
- Optional Consistency adds at most two AI requests for the first five claims, within the same daily limit. Agreement is not evidence. Disagreement can lower confidence; source and run results remain visible. Use the browser checkbox, /consistency on, or --consistency. See [details and validation](docs/stage5-consistency.md).
- Web Check: one Gemini request to extract claims, up to ten Tavily basic searches, then at most one Gemini request to compare the evidence. Empty claim lists skip searches; no usable sources skips the second Gemini request.
- Only the first ten extracted claims are eligible for search by default. Other claims remain visible as unverified; check shorter sections to cover them.
- Search settings in `config.mjs`: up to three results per claim, up to 4,000 characters per source, 30-second search timeout, and 50 local search attempts per Pacific day.
- Tavily free-plan credits are separate from Gemini quota. Basic searches cost one credit; the current free plan includes 1,000 monthly credits. This app never changes your billing plan or enables paid overages. [Tavily pricing](https://www.tavily.com/pricing).
- No automatic retry or automatic model switching.
- Default local cap: 20 attempts per model per Pacific day. Failed requests count conservatively.
- Google's real limits depend on the project/model and may be lower. Requests made in other apps are not included in the local counter.
- Daily counters follow midnight Pacific time, matching Google's daily quota reset.
- Default input limit: 12,000 characters; claim limit: 20. If the model reports omitted claims, the report is marked partial.
- A free-tier-eligible model does not make a paid-tier project free.

Choose another configured model with `/model`, then ↑/↓ and Enter, or preselect it when opening the prompt:

```powershell
node cli.mjs --model gemini-3.7-flash
```

### Additional manual fallbacks

These four models were added after checking Google's [API pricing](https://ai.google.dev/gemini-api/docs/pricing) and model documentation on 2026-10-24. Each is listed with free-tier text input/output and structured-output support:

| Model ID | Model documentation |
|---|---|
| `gemini-3.5-flash-lite` | [3.5 Flash-Lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite) |
| `gemini-3.1-flash-lite` | [3.1 Flash-Lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite) |
| `gemini-3.6-flash` | [3.6 Flash](https://ai.google.dev/gemini-api/docs/models/gemini-3.6-flash) |
| `gemini-3-flash-preview` | [3 Flash Preview](https://ai.google.dev/gemini-api/docs/models/gemini-3-flash-preview) |

Try the 3.5 Flash-Lite option:

```powershell
node cli.mjs --model gemini-3.5-flash-lite
```

Replace the model name with any other ID in the table to select it. The existing 3.7 Flash and 3.5 Flash fallbacks remain configured; the primary model remains 3.8 Flash.

These additions were checked against documentation and local command handling, not live generation with your key. Free-tier eligibility does not guarantee access for your project or availability during high demand. Switching remains manual and does not change the project's billing tier.

The older 2.5 models are excluded because Google [restricts them to previous users](https://ai.google.dev/gemini-api/docs/models), and the earlier 2.5 Flash test was rejected for this project. Audio/image-only models are not suitable for this text-report workflow.

Keep the original confidence-only behavior:

```powershell
chat checker --stage 1
```

Select web evidence explicitly with `chat checker --stage 2`, or use `/stage 2`.

See available models and options:

```powershell
node cli.mjs --help
```

To paste and check just once without the interactive prompt:

```powershell
node cli.mjs --once
```

For a structured JSON report (a standard format that other code can read), which also skips the interactive prompt:

```powershell
node cli.mjs --json
```

You can also pipe a saved text file into the checker:

```powershell
Get-Content -Raw -Encoding utf8 .\answer.txt | node cli.mjs
```

Piped input automatically runs a single check without the interactive prompt. Piped files are read through the end of the file; a legacy `/done` line is still accepted for scripts. Interactive text goes to the mode picker after Enter. In the interactive prompt, an unfinished paste is cancelled when input ends.

## If a request fails

- **Missing Tavily key:** save `TAVILY_API_KEY` in `.env`, or switch to Confidence. Web Check checks both keys before spending quota.
- **Search failure or limit:** no automatic retry; subsequent searches stop, and affected claims stay unverified.
- **Evidence assessment failure:** extracted claims remain visible and unverified. The warning includes the counted Gemini attempt where a request was made.

- **High demand / 503:** try again later or manually select another configured model.
- **Quota / 429:** check your limits in AI Studio and wait for the relevant limit to reset.
- **Billing / 402:** check your project's billing tier and credits. Choosing a different model does not change the billing tier.
- **Key denied:** confirm the key in `.env` belongs to the intended project and has API access.
- **Timeout:** the request did not finish within the configured deadline (60 seconds by default). This alone does not prove your internet connection failed. Wait and retry, or manually select another configured model. You can change `requestTimeoutSeconds` in `config.mjs` if you want to allow longer responses.
- **Connection:** check connectivity and curl availability. The program does not retry automatically.
- **Unreadable HTTP 200 response:** the server responded successfully, but the returned body was not valid JSON. No report is accepted.
- Request failures show the model and local attempt number. HTTP errors remain identifiable even if the server returns an HTML error page. Raw error bodies and credentials are never displayed.
- **Incomplete or malformed model response:** no report is accepted. You can try again with a shorter input.

The application uses curl for API requests because it reached Google's endpoint during setup while PowerShell's HTTP requests timed out. It passes the key privately through standard input, never through a URL or command-line argument.

## Files and learning guide

- `cli.mjs`: the entry point; handles command options and single-check or piped input.
- `web-server.mjs`: local web server, public asset allowlist, request validation and streaming check results.
- `web/index.html`: accessible browser form, guide and results area.
- `web/style.css`: responsive blue-and-white browser design.
- `web/app.mjs`: model/mode selection, submitting text, progress and error recovery.
- `web/report-view.mjs`: safe text rendering, highlights, source links and expandable evidence.
- `web/examples.mjs`: the 15 practice examples, grouped by checking mode.
- `web/theme.mjs`: light, dark and system preferences, with safe browser-storage fallback.
- `terminal.mjs`: the slash-command prompt, Tab completion, arrow-key model selection, paste flow, and explicit retry.
- `terminal-paste-box.mjs`: draws the bordered editor, wraps text and scrolls around the cursor.
- `terminal-input.mjs`: keeps pasted paragraphs together until Enter and restores normal input on exit.
- `terminal-style.mjs`: the wordmark, restrained colors and live progress display.
- `report-summary.mjs`: concise result counts, important limitations, and up to three items needing attention; full evidence stays available through `/details`.
- `mouse-input.mjs`: the previous menu mouse helper, retained but no longer used by the command interface.
- `launch.mjs` and `bin/chat.cmd`: the Windows `chat checker` shortcut.
- `checker.mjs`: asks for individual claims, validates Gemini's response, and formats the report.
- `gemini.mjs`: shared Gemini transport, private key protection and attempt counting.
- `stage2.mjs`: coordinates extraction, bounded searches and evidence assessment.
- `stage3.mjs`: finds original fenced programs, combines run and web reports, and keeps their verdicts separate.
- `code-runner.mjs`: runs JavaScript/Python in restricted local Docker containers and cleans them up.
- `math-check.mjs`: parses arithmetic as exact fractions without executing pasted expressions as code.
- `search.mjs`: sends Tavily basic searches and counts local search attempts.
- `evidence.mjs`: validates source records and quotations and formats Web Check reports.
- `stages.mjs`: names and descriptions of available modes and planned milestones; numeric IDs remain compatible with scripts.
- `config.mjs`: public model names and limits in one place.
- `package.json`: optional shortcuts for starting the program and running tests; no dependencies.
- `tests/stage1.test.mjs`: offline tests, including a local HTTP server that checks the real curl request.
- `tests/stage2.test.mjs`: citation provenance, search failures, caps, attempt accounting and key protection.
- `tests/terminal.test.mjs`: offline slash-command, paste, summary/details, styling and compatibility tests; no Gemini requests.
- `tests/report-summary.test.mjs`: confidence, web and code summary coverage, incomplete results, and bounded previews.
- `tests/mouse-input.test.mjs`: checks click decoding, invalid clicks, resizing, and cleanup.
- `.env.example`: shareable settings template, with no real key.
- `.gitignore`: excludes private settings and local request counters.

An `.mjs` file is a JavaScript module: it can import functions from other files.

Run the offline tests without spending Gemini requests:

```powershell
node --test
```

Alternatively, use `npm.cmd start` and `npm.cmd test` on Windows.

## API references

- [Gemini generateContent API](https://ai.google.dev/api/generate-content)
- [Structured model output](https://ai.google.dev/gemini-api/docs/structured-output)
- [Current rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)
- [Billing tiers](https://ai.google.dev/gemini-api/docs/billing)

## Confidence validation

- 45 offline tests pass, including the complete menu flow using simulated terminal mouse events. Arrow-key model selection and exit were also verified in a real PowerShell terminal. Physical mouse clicks in the user's terminal still need confirmation; the available test terminal does not forward those events.

- Offline tests cover the interactive menu, model switching, cancellation, explicit retries, single-check compatibility, timeouts, busy responses with HTML bodies, and unreadable successful responses. They do not use Gemini quota.
- A live check with `gemini-3.5-flash` labeled "Paris is the capital of France" high and "Two plus two equals five" low, explaining that the sum is four.
- `gemini-3.8-flash` remains the primary model as requested. Its retest after the confidence-prompt correction timed out, so the corrected prompt has been demonstrated live on the fallback model only.
- These sample results demonstrate the workflow, not general fact-checking accuracy.
- Confidence was accepted before Web Check work began.

Terminal mouse implementation follows the [xterm SGR mouse protocol](https://invisible-island.net/xterm/ctlseqs/ctlseqs.html) and [cursor-position queries documented by Microsoft](https://learn.microsoft.com/en-us/windows/console/console-virtual-terminal-sequences#query-state).

## Web Check validation

- One live check on 2026-10-25 with `gemini-3.5-flash` used two Gemini requests and two Tavily searches. Paris as France's capital was verified; Berlin as Spain's capital was contradicted, with real source links and matching quotes.
- This demonstrates the workflow, not general fact-checking accuracy. The live sources included a non-primary blog.
- Offline tests cover missing keys, invented citations, mismatched quotes, snippet-only evidence, failed second requests, search errors and the five-claim cap.
- Web Check has been accepted. Code & Math is implemented; Web App is now implemented; Consistency remains planned.

Search uses [Tavily's documented API](https://docs.tavily.com/documentation/api-reference/endpoint/search). It is separate from Gemini's built-in Google Search, which [is not listed as available on the free tier for the primary model](https://ai.google.dev/gemini-api/docs/pricing).

## Terminal redesign validation

- 70 offline tests pass, including slash commands, model and stage changes, explicit retries, invalid commands, long Windows pastes, cancellation, and clean JSON output. Arrow-key selection, Escape cancellation, resizing, and closing the picker are also covered.
- The command interface replaces the previous numbered menus. Earlier mouse-menu validation above describes the previous interface.
- No additional API requests or package installations were needed for the redesign.

## Code & Math: code and arithmetic checks

Start with `chat checker`, use `/check`, submit your text, then choose **Code & Math** with the arrows. `--stage code` or `/stage code` makes it the initially highlighted option. Enter opens the mode picker from the paste box; `/cancel` discards it. The box wraps long lines and scrolls through long answers; basic terminals retain a plain prompt.

Try this text (also saved in `examples/stage3.txt`):

~~~~text
2 + 2 = 5

```javascript
console.log(2 + 2)
```
```output
4
```

```python
print(sum([1, 2, 3]))
```
```output
6
```
~~~~

The arithmetic statement should be a mismatch. Both code examples should match their supplied output. Code & Math also performs the existing web check; its source assessments remain separate from execution results.

- Code must be in a fenced `javascript`/`js`/`node` or `python`/`py` block. These are the original programs from your answer, not replacements generated by Gemini. Markdown fence indentation is removed before execution.
- An immediately following `output`, `stdout`, `text`, or `plaintext` fence supplies expected stdout. Separate the fences with whitespace only. Expected output is supplied by the pasted answer, so matching it is a reproducible example check, not proof that every claim or every input is correct.
- `MATCHED`: output matches, ignoring CRLF versus LF and one final newline. `MISMATCH`: output differs. `EXECUTED`: exited successfully but had no expected output. `ERROR`, `STOPPED`, `OUTPUT-LIMIT`, and `SKIPPED` are never successful verification labels.
- Standard input to each program contains its source only. Interactive programs, browser code, external packages, file-dependent programs and internet requests are not supported. Unsupported languages and unclosed fences are shown as skipped. Network calls are blocked.
- Arithmetic checks support standalone numeric equalities such as `(2 + 3) * 4 = 20`, with decimal/scientific numbers, parentheses, +, -, *, /, %, and integer powers using ^ or **. Computation uses exact fractions (BigInt integers: integers that retain all digits), so decimal cancellation does not silently change a verdict. The report includes exact values; rounded decimal approximations may differ from an exact fraction.
- Variables, units, prose-only math and symbolic notation are skipped. Fractional powers, zero division and calculations exceeding the size/depth limits are reported as errors rather than guessed.
- The first 10 arithmetic candidates and at most 3 supported code blocks are checked per answer. Remaining code blocks are visible as skipped. Keep answers short for full coverage.
- Run checks make no additional Gemini requests. If the web provider fails, local checks can still run, with the web failure clearly shown. Code & Math still requires both saved API keys for its web portion.

### Runtime setup and limits

Docker Desktop was started and these official images were installed with your approval:

~~~powershell
docker pull node:24-bookworm-slim
docker pull python:3.13-slim-bookworm
~~~

Keep Docker Desktop running with Linux containers. The app uses only a local Docker context and images already present; it never downloads images automatically or falls back to executing pasted code directly on Windows. Each run resolves its image to an immutable ID and includes that ID in the result.

Containers have no network, no host-folder mounts or API keys passed in, a read-only root filesystem, an unprivileged user, dropped capabilities and no privilege escalation. Limits: 5 seconds of program runtime, 192 MiB memory, 0.5 CPU, 32 processes, 16 MiB temporary space and 32 KiB combined stdout/stderr. A separate host timeout also bounds startup/transport. Only uniquely named ChatChecker containers are removed; Ctrl+C attempts cleanup too. See [Docker runtime controls](https://docs.docker.com/engine/containers/run/).

Docker isolation reduces the program's access but is not an absolute security guarantee. Keep Docker updated. The app does not use Node's VM or permission flags as a security boundary; [Node explicitly says VM is not a security mechanism](https://nodejs.org/api/vm.html).

### Code & Math validation

All 131 offline tests pass, covering the existing stages, CLI, paste box, arithmetic, Docker command restrictions and Code & Math reports.

Local Docker tests passed for JavaScript/Python output matching, wrong expected output, syntax errors, missing container API-key variables, unprivileged execution, blocked root writes, blocked networking, an infinite loop, and an output flood. No ChatChecker containers remained after those tests.

The paste box and a combined arithmetic/code example were checked in a real terminal with an offline web response. Existing Web Check web behavior is covered by regression tests; no extra live Gemini or Tavily calls were spent on this stage's tests. Code & Math is ready for your testing. The local Web App is also implemented.

## Web App validation

Offline server tests cover private-file protection, Host/Origin/token validation, allowed model and check choices, input caps, progress streams, provider failures, and concurrent requests. View tests cover safe source URLs and exact excerpt highlighting. Launch tests preserve the existing CLI and JSON behavior.

Browser testing uses `node tests/fixtures/web-preview.mjs` at port 4319 with explicitly simulated responses. This fixture makes no Gemini, Tavily or Docker calls and is not part of normal startup. The normal app uses port 4318 and the real checking engine.

Validation on 2026-10-27: all 126 offline tests passed. Chrome checks covered example insertion without a request, model/mode changes, live progress, summary and evidence expansion, safe rendering of HTML-like source/code content, guide keyboard dismissal, retained input after an error, oversized-input blocking, and a 390-pixel mobile layout with no horizontal overflow. No live Gemini, Tavily or Docker calls were used for Web App validation. A separate code review reported no actionable findings.

Examples and appearance validation on 2026-10-28: all 131 offline tests passed. Browser checks selected all 15 examples without any check requests, confirmed matching mode selection, switched light/dark themes, retained a saved theme after reload, and followed emulated system appearance changes. Both dialogs were inspected at 390-pixel mobile width without horizontal overflow. No provider quota was used.
