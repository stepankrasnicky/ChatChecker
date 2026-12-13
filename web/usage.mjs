const byId=id=>document.getElementById(id);
const element=(tag,text,className)=>{const node=document.createElement(tag);node.textContent=text;if(className)node.className=className;return node;};
export function initializeUsage({getSettings,getModel}){
  const dialog=byId('usage-dialog'),picker=byId('usage-model'),status=byId('usage-status'),body=byId('usage-body');
  let version=0;
  function card(title,value,detail){
    const card=element('article','', 'usage-card');
    card.append(element('h3',title));
    if(!value.available){
      card.append(element('strong','Unavailable','usage-number'),element('p','The local counter could not be read. Try Refresh; this is not zero usage.','guide-note'));
      return card;
    }
    card.append(element('strong',value.used+' / '+value.limit,'usage-number'),element('p',value.remaining+' remaining','usage-remaining'));
    const meter=element('progress','');
    meter.max=value.limit;meter.value=Math.min(value.used,value.limit);meter.setAttribute('aria-label',title+': '+value.used+' counted out of '+value.limit);
    card.append(meter,element('p',detail,'guide-note'));
    if(value.remaining===0)card.append(element('p','Local limit reached','usage-limit'));
    return card;
  }
  function render(data){
    byId('usage-scope').textContent=data.scope==='account'?'Your account on this server. Local CLI usage is separate.':'This local project. Browser checks and the CLI share these counters.';
    const reset=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(data.resetAt));
    byId('usage-window').textContent='Counting day: '+data.day+' ('+data.timeZone+'). Next reset: '+reset+' in your time zone.';
    const cards=byId('usage-cards');cards.replaceChildren(
      card('AI requests',data.ai,'Attempts for the selected model.'),
      card('Web searches',data.search,'Tavily attempts shared across models.')
    );
    const rows=byId('usage-costs');rows.replaceChildren();
    for(const check of data.costs.checks){
      const row=document.createElement('tr');
      const heading=element('th',check.name);heading.scope='row';
      row.append(heading,element('td',String(check.ai)),element('td',String(check.search)));
      rows.append(row);
    }
    const extra=data.costs.consistency;
    const row=document.createElement('tr'),heading=element('th',extra.name+' (optional)');heading.scope='row';
    row.append(heading,element('td','+'+extra.ai),element('td','+'+extra.search));rows.append(row);
    byId('usage-explanation').textContent='Web Check uses one AI request to extract claims and may use another to review sources. Code & Math adds no AI requests for execution itself. Consistency adds up to '+extra.ai+' AI requests on the selected model. Actual usage may be lower when there are no claims or usable sources.';
    byId('usage-counting-note').textContent=data.note;
    byId('usage-updated').textContent='Updated '+new Intl.DateTimeFormat(undefined,{timeStyle:'short'}).format(new Date(data.checkedAt));
  }
  async function refresh(){
    if(!dialog.open)return;
    const current=++version;body.hidden=true;status.hidden=false;status.classList.remove('error-box');
    if(!picker.value){status.textContent='Connect an AI provider in Settings to view its model usage.';return;}
    status.textContent='Reading local counters…';byId('usage-refresh').disabled=true;
    try{
      const response=await fetch('/api/usage?model='+encodeURIComponent(picker.value));
      const data=await response.json();
      if(!response.ok)throw new Error(data.error || 'Could not load usage.');
      if(current!==version || !dialog.open)return;
      render(data);body.hidden=false;status.hidden=true;
    }catch(error){
      if(current!==version || !dialog.open)return;
      status.textContent=error instanceof TypeError?'Could not reach Chat Checker. Start the app, then choose Refresh.':error.message;
      status.classList.add('error-box');
    }finally{if(current===version)byId('usage-refresh').disabled=false;}
  }
  function show(){
    const settings=getSettings();
    picker.replaceChildren();
    for(const model of settings?.models??[]){
      const option=element('option',settings.modelLabels?.[model]??model);option.value=model;picker.append(option);
    }
    if(settings?.models.includes(getModel()))picker.value=getModel();
    picker.disabled=!picker.options.length;
    dialog.showModal();refresh();
  }
  byId('usage-button').addEventListener('click',show);
  byId('close-usage').addEventListener('click',()=>dialog.close());
  byId('usage-refresh').addEventListener('click',refresh);
  picker.addEventListener('change',refresh);
  dialog.addEventListener('close',()=>{version++;byId('usage-refresh').disabled=false;});
  return {refreshIfOpen:refresh};
}
