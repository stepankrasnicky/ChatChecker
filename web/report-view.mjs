export function safeSourceUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function claimSegments(answer, claims) {
  const ranges = claims.filter(claim => Number.isInteger(claim.start) && Number.isInteger(claim.end)
    && claim.start >= 0 && claim.end > claim.start && claim.end <= answer.length
    && answer.slice(claim.start, claim.end) === claim.excerpt).sort((a, b) => a.start - b.start);
  const segments = [];
  let cursor = 0;
  for (const claim of ranges) {
    // Overlapping excerpts remain in the claim list; never duplicate the pasted answer.
    if (claim.start < cursor) continue;
    if (claim.start > cursor) segments.push({ text: answer.slice(cursor, claim.start) });
    segments.push({ text: answer.slice(claim.start, claim.end), claim });
    cursor = claim.end;
  }
  if (cursor < answer.length) segments.push({ text: answer.slice(cursor) });
  return segments;
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  // All provider, source and code content is text, never executable HTML.
  if (text !== undefined) element.textContent = String(text);
  return element;
}
const statusLabels = { verified: 'Supported', contradicted: 'Contradicted', uncertain: 'Uncertain',
  unverified: 'Unverified', high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence',
  matched: 'Matched', mismatch: 'Mismatch', executed: 'Ran · no expected output', error: 'Error',
  stopped: 'Stopped', 'output-limit': 'Output limit', skipped: 'Skipped' };
function claimStatus(claim, stage) {
  if (stage === 1) return ['high', 'medium', 'low'].includes(claim.confidence) ? claim.confidence : 'medium';
  return ['verified', 'contradicted', 'uncertain', 'unverified'].includes(claim.status) ? claim.status : 'unverified';
}
function card(title, status) {
  const item = node('details', 'claim');
  const heading = node('summary');
  heading.append(node('span', 'claim-title', title), node('span', 'badge ' + status, statusLabels[status]));
  const body = node('div', 'claim-body');
  item.append(heading, body);
  return { item, body };
}
function codeSection(parent, label, text) {
  if (text === undefined) return;
  parent.append(node('p', '', label), node('pre', 'code-output', text === '' ? '(empty)' : text));
}


// Dates are formatted in the viewer's locale. A publication day is not a time zone instant.
export function friendlyDate(value, { publication = false, locale, timeZone } = {}) {
  if (!value || typeof value !== 'string') return null;
  // A year or month alone must not turn into an invented publication day.
  if (publication && /^(?:\d{1,4}|\d{4}-\d{2})$/.test(value.trim())) return null;
  const day = publication && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(day ? value + 'T00:00:00Z' : value);
  if (!Number.isFinite(date.getTime())) return null;
  if (day && date.toISOString().slice(0, 10) !== value) return null;
  return new Intl.DateTimeFormat(locale, publication
    ? { dateStyle: 'medium', timeZone: day ? 'UTC' : timeZone }
    : { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(date);
}

export function requestEstimate(settings, input) {
  const check = settings?.requestCosts?.checks.find(item => item.stage === input.stage);
  if (!check) return null;
  const ai = check.ai + (input.consistency ? settings.requestCosts.consistency.ai : 0);
  return 'Up to ' + ai + ' AI request' + (ai === 1 ? '' : 's')
    + (check.search ? ' + ' + check.search + ' web searches' : ' · no web searches');
}

export function freeAlternatives(settings, current) {
  // Unknown pricing is never treated as free, including other connected providers.
  return settings.models.filter(name => name !== current && settings.modelPricing?.[name] === 'free');
}

export function canRetryReport(report) {
  return !!(report.partial || report.truncated || report.warnings?.length
    || report.consistency?.status === 'incomplete');
}

function explanation(short, full) {
  const box = node('div', 'explanation');
  box.append(node('p', 'explanation-short', short));
  const disclosure = node('details', 'explanation-details');
  disclosure.append(node('summary', '', 'What does this mean?'), node('p', '', full || short));
  box.append(disclosure);
  return box;
}

const statusPaths = {
  verified: 'M4 8l3 3 5-6', contradicted: 'M4 4l8 8M12 4l-8 8',
  uncertain: 'M6 5a2 2 0 0 1 4 0c0 2-2 2-2 4M8 12v.1',
  unverified: 'M4 8h8', high: 'M4 10l4-4 4 4', medium: 'M4 8h8', low: 'M4 6l4 4 4-4'
};
function countChip(status, label, count) {
  const chip = node('span', 'count-chip ' + status);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', statusPaths[status] || statusPaths.uncertain); svg.append(path);
  chip.append(svg, node('span', '', count + ' ' + label));
  return chip;
}

export function addRetryControls(parent, { settings, input, providerBusy = false, onRetry }) {
  const estimate = requestEstimate(settings, input);
  if (!estimate) return;
  const box = node('div', 'retry-controls');
  box.append(node('p', 'retry-cost', estimate + '. Rechecks the original text and settings.'));
  const retry = node('button', 'quiet-button', 'Try again');
  retry.type = 'button';
  retry.addEventListener('click', () => onRetry({ ...input }));
  box.append(retry);
  if (providerBusy) {
    const options = node('details', 'retry-models');
    options.append(node('summary', '', 'Try with another model'));
    const models = freeAlternatives(settings, input.model);
    if (models.length) {
      const label = node('label', '', 'Other free-tier models');
      const select = node('select');
      for (const name of models) {
        const option = node('option', '', settings.modelLabels?.[name] || name);
        option.value = name; select.append(option);
      }
      label.append(select);
      const cost = node('p', 'retry-cost', estimate + '. Model default reasoning.');
      const start = node('button', 'quiet-button', 'Start check');
      start.type = 'button';
      start.addEventListener('click', () => onRetry({ ...input, model: select.value, effort: 'default' }));
      options.append(label, cost, start,
        node('p', 'retry-cost', 'Free-tier eligibility does not reveal your billing plan or remaining provider quota.'));
    } else options.append(node('p', 'retry-cost', 'No other connected model is currently identified as free-tier eligible. Check API connections in Settings.'));
    box.append(options);
  }
  parent.append(box);
}

export function renderReport(container, { report, summary, answer }) {
  const stage = report.stage ?? 1;
  container.replaceChildren();
  const header = node('div', 'result-heading');
  const title = node('h2', '', 'Your answer, examined.');
  title.id = 'result-heading';
  header.append(title, node('p', '', 'Checked with ' + report.model));
  const overview = node('div', 'panel summary-panel');
  const statuses = stage === 1 ? ['high', 'medium', 'low'] : ['verified', 'contradicted', 'uncertain', 'unverified'];
  const chips = node('div', 'summary-counts');
  chips.setAttribute('aria-label', 'Statement counts');
  for (const status of statuses) chips.append(countChip(status, statusLabels[status],
    report.claims.filter(claim => claimStatus(claim, stage) === status).length));
  overview.append(chips);
  if (report.runChecks?.length) {
    const runs = node('div', 'summary-counts');
    runs.setAttribute('aria-label', 'Code and math counts');
    for (const status of [...new Set(report.runChecks.map(run => run.status))]) {
      const icon = status === 'matched' ? 'verified' : status === 'mismatch' ? 'contradicted' : 'uncertain';
      runs.append(countChip(icon, statusLabels[status] || 'Skipped', report.runChecks.filter(run => run.status === status).length));
    }
    overview.append(runs);
  }
  const brief = canRetryReport(report) ? 'Incomplete check — some results are missing.'
    : !report.claims.length ? 'No factual claims identified.'
    : stage === 1 ? 'AI opinion only — no sources checked.' : 'Source assessments are not guarantees.';
  overview.append(explanation(brief, summary));
  const details = node('details', 'panel report-details');
  details.append(node('summary', '', 'Explore the full report'));
  details.append(explanation('Read the evidence before relying on a result.', report.disclaimer || (stage === 1
    ? 'AI opinion only. No sources were checked.'
    : 'Evidence is assessed by the AI model. Read the sources; labels are not guarantees.')));
  if (report.consistency) {
    const reviews = node('div', 'summary-counts');
    reviews.setAttribute('aria-label', 'Consistency counts');
    const labels = { agreement: 'AI agreement', disagreement: 'AI disagreement', uncertain: 'Review uncertain', incomplete: 'Review incomplete', skipped: 'Review skipped' };
    for (const [status, label] of Object.entries(labels)) {
      const count = report.claims.filter(claim => claim.consistency?.status === status).length;
      if (count) reviews.append(countChip(status === 'disagreement' ? 'contradicted' : 'uncertain', label, count));
    }
    overview.append(reviews, explanation('Consistency: ' + report.consistency.completedPasses + '/2 reviews completed.', report.consistency.note));
  }
  const checkedAt = friendlyDate(report.checkedAt);
  if (checkedAt) header.append(node('p', 'checked-at', 'Checked at: ' + checkedAt));
  if (report.truncated) details.append(node('p', 'error-box', 'Some claims were omitted. Check a shorter answer for fuller coverage.'));
  for (const warning of report.warnings ?? []) details.append(node('p', 'error-box', warning));
  details.append(node('h2', '', 'Your original answer'));
  const original = node('div', 'original');
  for (const segment of claimSegments(answer, report.claims)) {
    if (!segment.claim) original.append(document.createTextNode(segment.text));
    else {
      const status = claimStatus(segment.claim, stage);
      const mark = node('mark', status, segment.text);
      mark.title = statusLabels[status] + ': ' + (segment.claim.verificationReason || segment.claim.reason || '');
      original.append(mark);
    }
  }
  details.append(original);
  details.append(node('h2', '', 'Statements & sources'));
  if (!report.claims.length) details.append(node('p', 'disclaimer', report.noClaimsReason || 'No factual claims identified.'));
  for (const claim of report.claims) {
    const { item, body } = card(claim.text, claimStatus(claim, stage));
    body.append(node('p', '', claim.verificationReason || claim.reason || 'No assessment available.'));
    body.append(node('p', 'disclaimer', 'Original: “' + claim.excerpt + '”'));
    if (claim.consistency) {
      if (['disagreement','uncertain','incomplete','skipped'].includes(claim.consistency.status))
        item.querySelector('summary').append(node('span', 'badge uncertain', claim.consistency.status === 'disagreement' ? 'AI disagreement' : 'Consistency: ' + claim.consistency.status));
      const review = node('section', 'consistency-result');
      review.append(node('strong', '', 'Consistency: ' + claim.consistency.status),
        node('p', '', claim.consistency.reason));
      if (claim.consistency.confidenceNote) review.append(node('p', '', claim.consistency.confidenceNote));
      for (const item of claim.consistency.reviews) review.append(node('p', '',
        item.name + ': ' + item.verdict.replaceAll('_',' ') + ' — ' + item.reason));
      body.append(review);
    }
    for (const source of claim.sources ?? []) {
      const box = node('div', 'source');
      const href = safeSourceUrl(source.url);
      if (href) {
        const link = node('a', '', (source.title || new URL(href).hostname) + ' ↗');
        link.href = href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        const heading = node('div', 'source-heading');
        const site = new URL(href).hostname.replace(/^www\./, '');
        const published = friendlyDate(source.publishedDate, { publication: true });
        heading.append(link, node('span', 'source-meta', site + (published ? ' · Published ' + published : '')));
        box.append(heading);
      } else box.append(node('span', '', 'Source link unavailable'));
      box.append(node('blockquote', '', '“' + source.quote + '”'));
      if (source.kind === 'search-excerpt') box.append(node('p', 'disclaimer', 'Search excerpt only; full page text unavailable.'));

      body.append(box);
    }
    details.append(item);
  }
  if (stage === 3) {
    details.append(node('h2', 'run-heading', 'Code & math'));
    if (!report.runChecks?.length) details.append(node('p', 'disclaimer', 'No runnable code or supported arithmetic found.'));
    for (const [index, run] of (report.runChecks ?? []).entries()) {
      const status = Object.hasOwn(statusLabels, run.status) ? run.status : 'skipped';
      const { item, body } = card(run.kind === 'math' ? run.excerpt : (run.language || 'Code') + ' example ' + (index + 1), status);
      body.append(node('p', '', run.reason));
      if (run.kind === 'math') {
        if (run.actual !== undefined) body.append(node('p', '', 'Calculated: ' + (run.actualExact ?? run.actual)
          + ' · Expected: ' + (run.expectedExact ?? run.expected)));
      } else {
        codeSection(body, 'Code', run.code);
        codeSection(body, 'Expected output', run.expectedOutput);
        codeSection(body, 'Actual output', run.stdout);
        if (run.stderr) codeSection(body, 'Error output', run.stderr);
        if (run.exitCode !== undefined) body.append(node('p', 'disclaimer', 'Exit code: ' + run.exitCode));
        if (run.runtimeImage) body.append(node('p', 'disclaimer', 'Runtime image: ' + run.runtimeImage));
      }
      if (run.cleanupWarning) body.append(node('p', 'error-box', run.cleanupWarning));
      details.append(item);
    }
  }
  container.append(header, overview, details);
  container.hidden = false;
}
