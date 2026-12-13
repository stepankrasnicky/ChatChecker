import { throwIfCancelled } from './check-control.mjs';
import { currentCredentials } from './credential-context.mjs';
import { config } from './config.mjs';
import { buildRequest } from './checker.mjs';
import { analyze, readApiKey, requestAnalysis } from './gemini.mjs';
import { searchClaim } from './search.mjs';
import { buildEvidenceRequest, parseEvidenceReport, webDisclaimer } from './evidence.mjs';

export async function checkAnswer(answer, options = {}) {
  throwIfCancelled();
  if (options.consistency !== undefined && typeof options.consistency !== 'boolean')
    throw new Error('Consistency must be on or off (a boolean).');
  const stage = options.stage ?? config.defaultStage;
  let report;
  if (stage === 1) {
    options.onProgress?.('Reviewing factual claims...', { phase: 'claims' });
    report = await analyze(answer, options);
  }
  else if (stage === 2) report = await checkWithSources(answer, options);
  else if (stage === 3) {
    const { checkWithRuns } = await import('./stage3.mjs');
    report = await checkWithRuns(answer, options);
  } else throw new Error('Choose stage 1, 2 or 3.');
  throwIfCancelled();
  if (!options.consistency) return report;
  const { addConsistency } = await import('./consistency.mjs');
  return addConsistency(answer, report, options);
}

export async function checkWithSources(answer, {
  projectDir, model = config.primaryModel, date = new Date(), transport, searchTransport,
  effort = 'default', onProgress = () => {}
} = {}) {
  buildRequest(answer);
  // Both keys are checked before spending any request quota.
  const geminiKey = await readApiKey(projectDir);
  const searchKey = await readApiKey(projectDir, 'TAVILY_API_KEY');
  const secrets = [geminiKey, searchKey, ...(currentCredentials()?.secrets ?? [])];
  const containsSecret = value => secrets.some(key => JSON.stringify(value).includes(key));
  if (containsSecret(answer)) throw new Error('Your answer contains an API key. Remove it before checking.');
  onProgress('Extracting factual claims with Gemini...', { phase: 'claims' });
  const extracted = await analyze(answer, { projectDir, model, date, transport, effort, additionalSecrets: [searchKey] });
  const report = { ...extracted, stage: 2, disclaimer: webDisclaimer, checkedAt: date.toISOString(),
    geminiAttempts: [extracted.attempt], searchAttempts: 0, searchesCompleted: 0,
    webClaimLimit: config.maxWebClaims, warnings: [],
    claims: extracted.claims.map(claim => ({ ...claim, status: 'unverified', sources: [],
      verificationReason: 'Not searched: the per-check web claim limit is ' + config.maxWebClaims + '.' })) };
  const items = [];
  let searchStopped = false;
  const searchable = report.claims.slice(0, config.maxWebClaims);
  let searchIndex = 0;
  for (const claim of searchable) {
    throwIfCancelled();
    if (searchStopped) {
      claim.verificationReason = 'Not searched because an earlier search failed or reached a limit.';
      continue;
    }
    onProgress('Searching web sources for claim ' + claim.id + '...', { phase: 'sources', current: ++searchIndex, total: searchable.length });
    let result;
    try {
      result = await searchClaim(claim, { projectDir, key: searchKey, date, transport: searchTransport });
    } catch {
      throwIfCancelled();
      claim.verificationReason = 'Search could not start. Check the local search limit and usage-folder access.';
      searchStopped = true;
      continue;
    }
    report.searchAttempts++;
    report.lastSearchAttempt = result.attempt;
    if (containsSecret(result)) {
      result = { ...result, sources: [], error: 'Search returned sensitive content; its results were withheld.', stop: true };
    }
    if (!result.error) report.searchesCompleted++;
    claim.verificationReason = result.error || 'No usable source text was found.';
    searchStopped = result.stop;
    if (result.sources.length) {
      items.push({ claim, sources: result.sources });
      claim.verificationReason = 'Sources found, but their relationship to this claim has not been assessed.';
    }
  }
  if (items.length) {
    onProgress('Comparing claims with retrieved evidence...', { phase: 'evidence' });
    try {
      const checked = await requestAnalysis(answer,
        { projectDir, model, date, transport, effort, additionalSecrets: [searchKey] },
        buildEvidenceRequest(items, date),
        body => ({ assessments: parseEvidenceReport(body, items) }));
      report.geminiAttempts.push(checked.attempt);
      report.attempt = checked.attempt;
      for (const assessment of checked.assessments) {
        const claim = report.claims.find(entry => entry.id === assessment.id);
        Object.assign(claim, assessment);
      }
    } catch (error) {
      throwIfCancelled();
      if (Number.isInteger(error.attempt)) {
        report.geminiAttempts.push(error.attempt);
        report.attempt = error.attempt;
      }
      if (error.providerStatus === 503) report.providerBusy = true;
      // Never promote extraction confidence into verification when the evidence check fails.
      report.warnings.push('Evidence assessment failed. Claims remain unverified. ' +
        (containsSecret(error.message) ? 'Sensitive details withheld.' : error.message));
    }
  }
  if (report.claims.length > config.maxWebClaims)
    report.warnings.push('Only the first ' + config.maxWebClaims + ' claims were eligible for web search. Check shorter sections for the rest.');
  report.partial = extracted.truncated || report.claims.some(claim => claim.status === 'unverified') || report.warnings.length > 0;
  if (containsSecret(report)) throw new Error('The report contained sensitive content and was withheld.');
  return report;
}
