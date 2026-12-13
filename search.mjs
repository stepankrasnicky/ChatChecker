import { throwIfCancelled } from './check-control.mjs';
import { config } from './config.mjs';
import { postJson, reserveAttempt } from './gemini.mjs';
import { normalizeSources } from './evidence.mjs';

export async function searchClaim(claim, { projectDir, key, date = new Date(), transport = postJson }) {
  const attempt = await reserveAttempt(projectDir, 'tavily-search', date, config.dailySearchAttemptLimit);
  let response;
  try {
    response = await transport('https://api.tavily.com/search', 'Bearer ' + key, {
      query: claim.text.slice(0, 400),
      search_depth: 'basic', auto_parameters: false, max_results: config.searchResultsPerClaim,
      include_answer: false, include_raw_content: 'text', topic: 'general', include_usage: true
    }, config.searchTimeoutSeconds, 'Authorization');
  } catch {
    throwIfCancelled();
    return { sources: [], attempt, error: 'Search failed or timed out. No automatic retry was made.', stop: true };
  }
  throwIfCancelled();
  if (response?.status !== 200) {
    const status = Number.isInteger(response?.status) ? response.status : 'unknown';
    return { sources: [], attempt, error: 'Tavily search failed (HTTP ' + status + '). Check its key or quota. No automatic retry.',
      stop: true };
  }
  try {
    return { sources: normalizeSources(response.body?.results, claim.id), attempt, error: '', stop: false };
  } catch {
    return { sources: [], attempt, error: 'Search returned an unreadable result list.', stop: true };
  }
}
