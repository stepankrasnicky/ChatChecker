const clean=value=>String(value??'').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,'');
export function formatConsistency(report) {
  const result=report.consistency;
  if(!result)return '';
  const lines=['','CONSISTENCY',result.completedPasses+'/2 extra reviews completed. '+result.note];
  if(result.attempts.length) lines.push('Extra AI attempt slots: '+result.attempts.join(', ')+'.');
  for(const claim of report.claims){
    const item=claim.consistency;if(!item)continue;
    lines.push('',claim.id+'. ['+item.status.toUpperCase()+'] '+claim.text,item.reason);
    if(item.confidenceNote)lines.push(item.confidenceNote);
    for(const review of item.reviews)lines.push('  '+review.name+': '+review.verdict.replaceAll('_',' ')+' — '+review.reason);
  }
  return clean(lines.join('\n'));
}
