// These settings are public. Keep the API key only in .env.
export const config = {
  defaultStage: 2,
  maxConsistencyClaims: 5, // Two additional AI requests only when explicitly enabled.
  maxCodeRuns: 3,
  maxMathChecks: 10,
  codeTimeoutSeconds: 5,
  maxCodeOutputBytes: 32768,
  codeRunnerImages: { javascript: 'node:24-bookworm-slim', python: 'python:3.13-slim-bookworm' },
  maxWebClaims: 10,
  searchResultsPerClaim: 3,
  maxSourceCharacters: 4000,
  searchTimeoutSeconds: 30,
  dailySearchAttemptLimit: 50,
  primaryModel: 'gemini-3.8-flash',
  // Choose through the menu or --model; the program never switches automatically.
  // Free-tier eligibility checked against Google's API docs on 2026-10-24.
  // Account quotas and service availability still apply.
  fallbackModels: [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-3.7-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3-flash-preview' // Older preview; try the stable models first.
  ],
  maxInputCharacters: 12000,
  maxClaims: 20,
  maxOutputTokens: 6000,
  requestTimeoutSeconds: 60,
  maxResponseBytes: 2 * 1024 * 1024,
  dailyAttemptLimitPerModel: 20,
  // Google's daily quotas reset at midnight Pacific time.
  quotaTimeZone: 'America/Los_Angeles'
};
