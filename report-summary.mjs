import { stageName } from './stages.mjs';

// Keep previews on one line and prevent pasted/model text from controlling the terminal.
const clean = value => String(value ?? '').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').replace(/\s+/g, ' ').trim();
function preview(value, limit = 110) {
  const text = clean(value);
  return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
}
const countLabel = (count, noun) => count + ' ' + noun + (count === 1 ? '' : 's');

export function formatSummary(report) {
  const web = report.stage === 2 || report.stage === 3;
  const claims = report.claims;
  const runs = report.runChecks ?? [];
  const warnings = report.warnings ?? [];
  const lines = [stageName(report.stage ?? 1)];
  const attention = [];
  if (web) {
    lines.push("Source labels reflect the model's assessment, not a guarantee.");
    if (claims.length) {
      const counts = { verified: 0, contradicted: 0, uncertain: 0, unverified: 0 };
      const labels = { contradicted: 'Contradicted', uncertain: 'Uncertain', unverified: 'Unverified' };
      for (const claim of claims) {
        const status = Object.hasOwn(counts, claim.status) ? claim.status : 'unverified';
        counts[status]++;
        if (status !== 'verified') attention.push({ priority: status === 'contradicted' ? 0 : 2,
          label: labels[status], text: claim.text, reason: claim.verificationReason });
      }
      lines.push(countLabel(claims.length, 'claim') + ': ' + counts.verified + ' supported · '
        + counts.contradicted + ' contradicted · ' + counts.uncertain + ' uncertain · '
        + counts.unverified + ' unverified');
      if (counts.unverified) lines.push('Unverified does not mean false.');
    }
  } else {
    lines.push('NOT FACT-CHECKED — AI opinion only; no sources were checked.');
    if (claims.length) {
      const counts = { high: 0, medium: 0, low: 0 };
      for (const claim of claims) {
        counts[claim.confidence]++;
        if (claim.confidence !== 'high') attention.push({ priority: claim.confidence === 'low' ? 0 : 2,
          label: claim.confidence === 'low' ? 'Low confidence' : 'Medium confidence',
          text: claim.text, reason: claim.reason });
      }
      lines.push(countLabel(claims.length, 'claim') + ': ' + counts.high + ' high · '
        + counts.medium + ' medium · ' + counts.low + ' low model confidence');
    }
  }
  if (!claims.length) {
    // A failed web extraction is different from successfully finding no claims.
    lines.push(web && warnings.length ? 'No factual claims assessed.' : 'No factual claims identified.');
    if (report.noClaimsReason) lines.push(preview(report.noClaimsReason, 160));
  }
  if (report.stage === 3) {
    const labels = { matched: 'matched', mismatch: 'mismatched', executed: 'ran without expected output',
      error: 'error', stopped: 'stopped', 'output-limit': 'output limit', skipped: 'skipped' };
    const counts = Object.fromEntries(Object.keys(labels).map(status => [status, 0]));
    for (const [index, item] of runs.entries()) {
      const status = Object.hasOwn(labels, item.status) ? item.status : 'skipped';
      counts[status]++;
      if (status !== 'matched') attention.push({
        priority: status === 'mismatch' ? 0 : status === 'error' ? 1 : 2,
        label: labels[status][0].toUpperCase() + labels[status].slice(1),
        text: item.kind === 'math' ? item.excerpt : (item.language || 'Code') + ' example ' + (index + 1),
        reason: item.reason
      });
    }
    lines.push(runs.length ? 'Code & math: ' + Object.entries(counts).filter(([, count]) => count)
      .map(([status, count]) => count + ' ' + labels[status]).join(' · ') : 'No code or arithmetic checks found.');
    if (runs.length) lines.push('Matching examples do not prove the whole answer is correct.');
  }
  if (report.consistency) {
    const counts = { agreement:0, disagreement:0, uncertain:0, incomplete:0, skipped:0 };
    for (const claim of claims) {
      const item = claim.consistency;
      if (!item) continue;
      if (Object.hasOwn(counts,item.status)) counts[item.status]++;
      if (item.status === 'disagreement') attention.push({priority:0,label:'AI disagreement',
        text:claim.text,reason:item.confidenceNote || item.reason});
    }
    lines.push('Consistency: '+report.consistency.completedPasses+'/2 extra reviews completed.');
    if (claims.length) lines.push(Object.entries(counts).filter(([,count])=>count)
      .map(([status,count])=>count+' '+status).join(' · '));
    lines.push(report.consistency.note);
  }
  if (report.partial || report.truncated || warnings.length)
    lines.push('Incomplete check — some results are missing or limited. See /details.');
  if (report.truncated) lines.push('Some claims were omitted. Try a shorter answer.');
  if (warnings.length) {
    lines.push('Note: ' + preview(warnings[0], 160));
    if (warnings.length > 1) lines.push(countLabel(warnings.length - 1, 'more note') + ' in /details.');
  }
  // Cleanup failures need immediate visibility, even when the program's output matched.
  for (const item of runs) if (item.cleanupWarning) lines.push('Note: ' + clean(item.cleanupWarning));
  if (attention.length) {
    lines.push('', 'Worth a closer look:');
    attention.sort((left, right) => left.priority - right.priority);
    for (const item of attention.slice(0, 3)) {
      lines.push('  ' + item.label + ' — ' + preview(item.text));
      if (item.reason) lines.push('    ' + preview(item.reason, 130));
    }
    if (attention.length > 3) lines.push('  ' + (attention.length - 3) + ' more items in /details.');
  }
  return lines.join('\n');
}
