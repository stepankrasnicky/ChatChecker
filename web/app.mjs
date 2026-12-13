import { renderReport, addRetryControls, canRetryReport } from './report-view.mjs';
import { exampleGroups } from './examples.mjs';
import { initializeTheme } from './theme.mjs';
import { initializeConnections } from './connections.mjs';
import { initializeUsage } from './usage.mjs';

const byId = id => document.getElementById(id);
const form = byId('check-form'), answer = byId('answer'), model = byId('model');
const button = byId('check-button'), notice = byId('notice'), results = byId('results');
const progress = byId('progress'), message = byId('progress-message');
const theme = initializeTheme({ onChange: preference => {
  for (const option of byId('theme-options').querySelectorAll('input')) option.checked = option.value === preference;
} });
let settings;
let busy = false;
let timer;
let activeCheck;
const usage=initializeUsage({getSettings:()=>settings,getModel:()=>model.value});
const modeNotes = {
  1: 'One AI opinion. No web search or code execution.',
  2: 'Looks for sources and compares them with the answer.',
  3: 'Also runs pasted code in Docker and checks arithmetic. Matching an example is not proof.'
};
const effortLabels={default:'Model default',low:'Low',medium:'Medium',high:'High',xhigh:'Extra high',max:'Max'};
let effortModel='';
function renderReasoning(){
  const picker=byId('reasoning'),levels=settings?.reasoningOptions?.[model.value]??['default'];
  const previous=effortModel===model.value?picker.value:'default';
  effortModel=model.value;
  picker.replaceChildren();
  for(const [value,label] of Object.entries(effortLabels)){
    const option=document.createElement('option');
    option.value=value;option.textContent=label+(levels.includes(value)?'':' — unavailable');
    option.disabled=!levels.includes(value);
    picker.append(option);
  }
  picker.value=levels.includes(previous)?previous:'default';
  picker.disabled=busy || !settings || !model.value || levels.length===1;
  byId('reasoning-note').textContent=levels.length===1
    ? 'Custom reasoning is not configured for this model. Its own defaults apply.'
    : 'Higher levels can take longer and use more tokens. Extra high and Max are available only on supported models.';
}

function updateRequestEstimate(){
  const costs=settings?.requestCosts;
  if(!costs)return;
  const selected=Number(form.querySelector('input[name="stage"]:checked')?.value);
  const check=costs.checks.find(item=>item.stage===selected);
  if(!check)return;
  const ai=check.ai+(byId('consistency').checked?costs.consistency.ai:0);
  byId('request-estimate').textContent='Up to '+ai+' AI request'+(ai===1?'':'s')+(check.search?' + '+check.search+' web searches.':'. No web searches.');
}
byId('consistency').addEventListener('change',updateRequestEstimate);
function updateInput() {
  updateRequestEstimate();
  const maximum = settings?.maxInputCharacters ?? 12000;
  byId('input-count').textContent = answer.value.length.toLocaleString() + ' / ' + maximum.toLocaleString();
  byId('input-count').classList.toggle('over-limit', answer.value.length > maximum);
  byId('sample-button').disabled = busy || !settings;
  button.disabled = busy || !settings || !model.value || (settings.accountsEnabled && (!settings.signedIn || !settings.models.length)) || !answer.value.trim() || answer.value.length > maximum;
}
function showError(text) {
  notice.textContent = text;
  notice.hidden = false;
}
function setBusy(value) {
  busy = value;
  document.body.classList.toggle('is-checking', value);
  byId('cancel-check').disabled = !value;
  answer.disabled = value;
  byId('settings-button').disabled = value;
  byId('connections-button').disabled = value;
  byId('new-check').disabled = value;
  for (const pick of document.querySelectorAll('[data-example-stage]')) pick.disabled = value;
  byId('consistency').disabled = value;
  renderReasoning();
  model.disabled = value || !settings || !model.value;
  byId('free-models').disabled = value;
  byId('check-modes').disabled = value;
  byId('sample-button').disabled = value;
  // Keep the live progress announcement outside the busy editor region.
  form.querySelector('.composer').setAttribute('aria-busy', String(value));
  progress.hidden = !value;
  button.replaceChildren(document.createTextNode(value ? 'Checking…' : 'Check answer'));
  if (!value) {
    const arrow = document.createElement('span');
    arrow.textContent = '→';
    arrow.setAttribute('aria-hidden', 'true');
    button.append(arrow);
  }
  updateInput();
}
answer.addEventListener('input', () => {
  byId('input-hint').textContent = 'Paste an answer, rather than a question.';
  updateInput();
});
function showExamples(stage) {
  const group = exampleGroups.find(group => group.stage === stage) ?? exampleGroups[1];
  for (const radio of byId('example-modes').querySelectorAll('input'))
    radio.checked = Number(radio.value) === group.stage;
  const list = byId('example-list');
  list.replaceChildren();
  for (const example of group.examples) {
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'example-option';
    const title = document.createElement('strong');
    title.textContent = example.title;
    const description = document.createElement('span');
    description.textContent = example.description;
    const action = document.createElement('small');
    action.textContent = 'Use example →';
    pick.append(title, description, action);
    pick.addEventListener('click', () => {
      if (busy || !settings) return;
      answer.value = example.text;
      const selected = form.querySelector('input[name="stage"][value="' + group.stage + '"]');
      selected.checked = true;
      byId('mode-note').textContent = modeNotes[group.stage];
      byId('input-hint').textContent = 'Practice text: ' + example.title;
      notice.hidden = true;
      results.hidden = true;
      results.replaceChildren();
      updateInput();
      byId('examples-dialog').close();
      answer.focus();
    });
    list.append(pick);
  }
}
for (const group of exampleGroups) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'example-stage';
  input.value = group.stage;
  const text = document.createElement('span');
  text.textContent = group.name;
  label.append(input, text);
  byId('example-modes').append(label);
}
byId('example-modes').addEventListener('change', event => showExamples(Number(event.target.value)));
byId('sample-button').addEventListener('click', () => {
  if (busy || !settings) return;
  showExamples(Number(form.querySelector('input[name="stage"]:checked').value));
  byId('examples-dialog').showModal();
});
byId('close-examples').addEventListener('click', () => byId('examples-dialog').close());
byId('settings-button').addEventListener('click', () => { byId('settings-dialog').showModal(); byId('settings-dialog').scrollTop=0; });
byId('close-settings').addEventListener('click', () => byId('settings-dialog').close());
byId('theme-options').addEventListener('change', event => {
  const saved = theme.setPreference(event.target.value);
  byId('theme-feedback').textContent = saved
    ? 'Theme saved in this browser. Answers and results are never saved.'
    : 'Theme changed for this tab. Your browser prevented saving the preference.';
});
byId('check-modes').addEventListener('change', event => {
  byId('mode-note').textContent = modeNotes[event.target.value];
  updateRequestEstimate();
});
byId('guide-button').addEventListener('click', () => byId('guide').showModal());
byId('close-guide').addEventListener('click', () => byId('guide').close());

byId('cancel-check').addEventListener('click', () => {
  if (!busy || !activeCheck) return;
  byId('cancel-check').disabled = true;
  activeCheck.abort();
});

function displayProgress(data) {
  message.textContent = data.message;
  const bar = byId('progress-bar');
  // An older running server may send only text: keep its bar indeterminate.
  if (Number.isFinite(data.percent)) bar.value = Math.max(0, Math.min(100, data.percent));
  else bar.removeAttribute('value');
}

form.addEventListener('submit', event => {
  event.preventDefault();
  void runCheck();
});

async function runCheck(retryInput) {
  if (busy || !settings) return;
  if (retryInput) {
    if (!settings.models.includes(retryInput.model)) {
      showError('That model is no longer connected. Choose a model or update API connections.'); return;
    }
    answer.value = retryInput.answer;
    // A filter must never silently replace the model captured in the retry.
    if (retryInput.model.startsWith('gemini:') && settings.modelPricing?.[retryInput.model] !== 'free') byId('free-models').checked = false;
    renderModels(retryInput.model);
    byId('reasoning').value = (settings.reasoningOptions?.[retryInput.model] ?? ['default']).includes(retryInput.effort) ? retryInput.effort : 'default';
    byId('consistency').checked = retryInput.consistency;
    form.querySelector('input[name="stage"][value="' + retryInput.stage + '"]').checked = true;
    byId('mode-note').textContent = modeNotes[retryInput.stage];
    updateInput();
  }
  const selected = form.querySelector('input[name="stage"]:checked');
  if (!answer.value.trim() || answer.value.length > settings.maxInputCharacters || !selected) {
    showError('Paste an answer within ' + settings.maxInputCharacters.toLocaleString() + ' characters and choose a check.');
    return;
  }
  const submittedAnswer = answer.value;
  // Capture the actual request, so later editor/model changes cannot alter a retry.
  const input = { answer: submittedAnswer, model: model.value, stage: Number(selected.value),
    consistency: byId('consistency').checked, effort: byId('reasoning').value };
  const retryControls = (target, providerBusy = false) => addRetryControls(target,
    { settings, input, providerBusy, onRetry: next => { if (!busy) void runCheck(next); } });
  notice.hidden = true;
  results.hidden = true;
  results.replaceChildren();
  const controller = new AbortController();
  activeCheck = controller;
  displayProgress({ message: 'Preparing your check…' });
  byId('elapsed').textContent = '0s';
  setBusy(true);
  if (!window.matchMedia('(max-width: 600px)').matches) progress.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  const started = Date.now();
  timer = setInterval(() => { byId('elapsed').textContent = Math.floor((Date.now() - started) / 1000) + 's'; }, 1000);
  let reader;
  try {
    const response = await fetch('/api/check', { method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'X-ChatChecker-Token': settings.token },
      body: JSON.stringify(input) });
    if (!response.ok) {
      const body = await response.json();
      throw new Error(body.error || 'The check could not start.');
    }
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '', complete = false;
    function consume(line) {
      if (!line.trim()) return;
      const data = JSON.parse(line);
      if (controller.signal.aborted) return;
      if (data.type === 'progress') displayProgress(data);
      if (data.type === 'error') throw Object.assign(new Error(data.message), { providerBusy: data.providerBusy === true });
      if (data.type === 'result') {
        progress.hidden = true;
        renderReport(results, { ...data, answer: submittedAnswer });
        if (canRetryReport(data.report)) retryControls(results, data.report.providerBusy);
        complete = true;
      }
    }
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      if (pending.length > 4 * 1024 * 1024) throw new Error('The result was too large to display.');
      let newline;
      while ((newline = pending.indexOf('\n')) !== -1) {
        consume(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
      }
      if (done) { consume(pending); break; }
    }
    if (!complete) throw new Error('The connection ended before a complete result arrived.');

  } catch (error) {
    results.hidden = true;
    results.replaceChildren();
    showError(controller.signal.aborted
      ? 'Check cancelled. Your text is kept. Requests already sent may still count toward local and provider limits.'
      : (error instanceof TypeError ? 'Could not reach Chat Checker. Check your connection or try again later.' : error.message)
        + '\nYour text is kept. No automatic retry was made.');
    if (!controller.signal.aborted) retryControls(notice, error.providerBusy);
  } finally {
    await reader?.cancel().catch(() => {});
    clearInterval(timer);
    activeCheck = null;
    setBusy(false);
    // Remove the mobile strip before locating the final result or error.
    const destination = results.hidden ? notice : results;
    destination.focus({ preventScroll: true });
    destination.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
    usage.refreshIfOpen();
  }
}

const priceLabels = {free:'Free tier available',paid:'Paid tier',unknown:'Check pricing'};
function renderModelNote() {
  const note=byId('model-access-note');
  note.replaceChildren();
  note.hidden=!model.value.startsWith('gemini:') && !settings?.modelDiscoveryError;
  if(note.hidden)return;
  if(settings.modelDiscoveryError)note.append(document.createTextNode(settings.modelDiscoveryError+' Using your saved model. '));
  note.append(document.createTextNode('Billing tier and quota are not detected. Free-tier models can still be billed on paid projects. '));
  const link=document.createElement('a');
  link.href='https://aistudio.google.com/projects';link.target='_blank';link.rel='noopener noreferrer';
  link.textContent='Check in AI Studio ↗';note.append(link);
}
function renderModels(preferred) {
  model.replaceChildren();
  byId('free-models-row').hidden=!settings.models.some(name=>name.startsWith('gemini:'));
  const names=settings.models.filter(name=>!byId('free-models').checked || !name.startsWith('gemini:') || settings.modelPricing?.[name]==='free');
  for(const name of names){
    const option=document.createElement('option');option.value=name;
    option.textContent=settings.modelLabels?.[name] ?? 'Gemini '+name.replace(/^gemini-/,'').replaceAll('-',' ');
    if(name.startsWith('gemini:'))option.textContent+=' · '+priceLabels[settings.modelPricing?.[name]??'unknown'];
    model.append(option);
  }
  if(!names.length){
    const empty=document.createElement('option');empty.value='';
    empty.textContent=settings.connectionsError?'Connections unavailable':settings.models.length?'No models match this filter':'Connect a provider in Settings';
    model.append(empty);
  }else if(names.includes(preferred))model.value=preferred;
  model.disabled=busy || !names.length;
  renderModelNote();
  renderReasoning();
}
byId('free-models').addEventListener('change',()=>{if(settings){renderModels(model.value);updateInput();}});
model.addEventListener('change',()=>{renderModelNote();renderReasoning();updateInput();});
async function loadSettings() {
  try {
    const response = await fetch('/api/settings');
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      throw new Error(failure.error || 'Chat Checker settings could not load.');
    }
    const previousModel = model.value;
    const previousStage = Number(form.querySelector('input[name="stage"]:checked')?.value);
    settings = await response.json();
    if (settings.models.includes(previousModel)) settings.defaultModel = previousModel;
    if (settings.stages.some(stage => stage.id === previousStage)) settings.defaultStage = previousStage;
    const banner = byId('account-banner');
    banner.replaceChildren();
    banner.hidden = !settings.accountsEnabled || (settings.signedIn && settings.models.length > 0);
    if (!banner.hidden) {
      banner.append(document.createTextNode(settings.connectionsError || (settings.signedIn ? 'Connect an AI provider in Settings to start checking.' : 'Sign in to use your own AI connections. ')));
      if (!settings.signedIn) { const link=document.createElement('a');link.href='/login';link.textContent='Sign in or create an account →';banner.append(link); }
    }
    document.querySelector('footer span:last-child').textContent = 'Answers aren’t saved by Chat Checker';
    renderModels(settings.defaultModel);
    byId('check-modes').replaceChildren();
    for (const stage of settings.stages) {
      const label = document.createElement('label');
      label.className = 'mode-card';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'stage';
      input.value = stage.id;
      input.checked = stage.id === settings.defaultStage;
      const text = document.createElement('span');
      const title = document.createElement('strong');
      title.textContent = stage.name;
      const description = document.createElement('small');
      description.textContent = stage.description;
      text.append(title, description);
      label.append(input, text);
      byId('check-modes').append(label);
    }
    byId('mode-note').textContent = modeNotes[settings.defaultStage];
    model.disabled = !model.value;
    updateInput();
  } catch (error) {
    settings = null;
    renderReasoning();
    model.disabled = true;
    updateInput();
    showError((error instanceof TypeError ? 'Could not reach Chat Checker. Make sure the app is running.' : error.message) + ' Reload this page to try again.');
  }
}
loadSettings();
initializeConnections({onChange:loadSettings});


// Navigation only changes the workspace; checks and account data use the existing modules.
const sidebar=byId('sidebar'), menu=byId('open-navigation');
const narrow=window.matchMedia('(max-width: 900px)');
function closeNavigation(restoreFocus=false){
  document.body.classList.remove('nav-open');
  menu.setAttribute('aria-expanded','false');
  byId('nav-scrim').hidden=true;
  sidebar.inert=narrow.matches;
  if(restoreFocus)menu.focus();
}
menu.onclick=()=>{
  sidebar.inert=false;
  document.body.classList.add('nav-open');
  menu.setAttribute('aria-expanded','true');
  byId('nav-scrim').hidden=false;
  byId('close-navigation').focus();
};
byId('close-navigation').onclick=()=>closeNavigation(true);
byId('nav-scrim').onclick=()=>closeNavigation(true);
narrow.addEventListener('change',()=>closeNavigation());
closeNavigation();
sidebar.addEventListener('click',event=>{
  if(event.target.closest('button,a') && !event.target.closest('#close-navigation'))closeNavigation();
});
sidebar.addEventListener('keydown',event=>{
  if(!narrow.matches || !document.body.classList.contains('nav-open'))return;
  if(event.key==='Escape'){event.preventDefault();closeNavigation(true);}
  if(event.key==='Tab'){
    const items=[...sidebar.querySelectorAll('button:not(:disabled),a[href]')].filter(el=>el.getClientRects().length);
    const first=items[0],last=items.at(-1);
    if(event.shiftKey && document.activeElement===first){event.preventDefault();last.focus();}
    else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first.focus();}
  }
});
byId('connections-button').onclick=()=>{
  byId('settings-dialog').showModal();
  byId('connections-heading').scrollIntoView({block:'start'});
};
byId('new-check').onclick=()=>{
  if(busy)return;
  answer.value='';notice.hidden=true;results.hidden=true;results.replaceChildren();
  byId('input-hint').textContent='Paste an answer, rather than a question.';
  updateInput();answer.focus();window.scrollTo({top:0});
};
for(const pick of document.querySelectorAll('[data-example-stage]')){
  pick.onclick=()=>{
    if(busy || !settings)return;
    showExamples(Number(pick.dataset.exampleStage));
    byId('examples-dialog').showModal();
  };
}
