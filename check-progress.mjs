// These are work stages, not equal amounts of time or a countdown.
export function createCheckProgress(stage, consistency = false) {
  const steps = [{ id: 'claims', label: stage === 1 ? 'Reviewing claims' : 'Extracting claims' }];
  if (stage !== 1) steps.push({ id: 'sources', label: 'Searching sources' }, { id: 'evidence', label: 'Comparing evidence' });
  if (stage === 3) steps.push({ id: 'runs', label: 'Checking code & math' });
  if (consistency) steps.push({ id: 'consistency', label: 'Comparing model reviews' });
  steps.push({ id: 'results', label: 'Preparing results' });
  let index = 0, percent = 0;
  return (detail = {}) => {
    const next = steps.findIndex(step => step.id === detail.phase);
    if (next >= index) index = next;
    const step = steps[index];
    const hasCount = Number.isInteger(detail.current) && Number.isInteger(detail.total)
      && detail.current >= 1 && detail.current <= detail.total && next === index;
    const fraction = hasCount ? (detail.current - 1) / detail.total : 0;
    percent = Math.max(percent, Math.floor(100 * (index + fraction) / steps.length));
    const unit = step.id === 'sources' ? 'claim' : step.id === 'consistency' ? 'review' : 'example';
    const count = hasCount ? ' (' + unit + ' ' + detail.current + ' of ' + detail.total + ')' : '';
    return { step: index + 1, totalSteps: steps.length, phase: step.id, percent,
      message: 'Step ' + (index + 1) + ' of ' + steps.length + ': ' + step.label + count };
  };
}
