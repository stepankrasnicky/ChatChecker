const byId=id=>document.getElementById(id);
function node(tag,text,className){const element=document.createElement(tag);element.textContent=text;if(className)element.className=className;return element;}
export function initializeConnections({onChange=()=>{}}={}){
  let state,token,busy=false;
  let catalog=null,loadingModels=false,lookupVersion=0,editingSaved=false,preferredModel='';
  const priceLabels={free:'Free tier available',paid:'Paid tier',unknown:'Check pricing'};
  const isGemini=()=>byId('connection-provider').value==='gemini';
  function updateControls(){
    byId('save-connection').disabled=busy || (isGemini() && (loadingModels || !byId('gemini-model').value));
    byId('close-connection').disabled=busy;
    byId('discover-models').disabled=busy || loadingModels;
    byId('discover-models').textContent=loadingModels?'Finding models…':'Find models';
    byId('gemini-free-only').disabled=busy || loadingModels;
  }
  function renderGeminiModels(){
    const picker=byId('gemini-model'),previous=picker.value;
    picker.replaceChildren();
    const models=(catalog?.models??[]).filter(item=>!byId('gemini-free-only').checked || item.priceTier==='free');
    for(const item of models){
      const option=node('option',item.name+' · '+priceLabels[item.priceTier??'unknown']);
      option.value=item.id;picker.append(option);
    }
    if(!models.length){
      const empty=node('option',loadingModels?'Finding models…':catalog?'No matching models. Try showing all models.':'Paste a key or click Find models');
      empty.value='';picker.append(empty);
    }else if(models.some(item=>item.id===previous))picker.value=previous;
    else if(models.some(item=>item.id===preferredModel))picker.value=preferredModel;
    else if(models.some(item=>item.id==='gemini-3.5-flash-lite'))picker.value='gemini-3.5-flash-lite';
    picker.disabled=busy || loadingModels || !models.length;
    updateControls();
  }
  function clearModelLookup(){
    // Ignore replies belonging to an old key or a closed connection dialog.
    lookupVersion++;loadingModels=false;catalog=null;
    byId('connection-key-error').hidden=true;
    byId('connection-key-error').textContent='';
    byId('gemini-model').replaceChildren();
    renderGeminiModels();
  }
  async function loadGeminiModels(){
    if(busy || loadingModels || !isGemini() || !byId('connection-dialog').open)return;
    const key=byId('connection-key').value.trim();
    if(!key && !editingSaved){byId('connection-form-message').textContent='Paste your Gemini API key first.';return;}
    byId('connection-key-error').hidden=true;
    const version=++lookupVersion;
    loadingModels=true;catalog=null;renderGeminiModels();
    byId('connection-form-message').textContent='Finding Gemini models. This does not generate an AI response.';
    try{
      const found=await request('/api/connections/models',{provider:'gemini',...(key?{key}:{})});
      if(version!==lookupVersion)return;
      catalog=found;
      if(preferredModel && found.models.some(item=>item.id===preferredModel && item.priceTier!=='free'))byId('gemini-free-only').checked=false;
      byId('connection-form-message').textContent=found.models.length+' text models found. Pricing labels reviewed '+found.pricingCheckedAt+'. Model access still depends on your Google project and quota.';
    }catch(error){
      if(version!==lookupVersion)return;
      const detail=error instanceof TypeError?'Could not reach Chat Checker. Please try again.':error.message;
      byId('connection-key-error').textContent=detail+(error.status===400?' Copy the full API key value from Google AI Studio, not the key name.':'');
      byId('connection-key-error').hidden=false;
      byId('connection-form-message').textContent='No models loaded. Check the message above, then choose Find models.';
    }finally{
      if(version===lookupVersion){loadingModels=false;renderGeminiModels();}
    }
  }
  const feedback=text=>{byId('connection-feedback').textContent=text;};
  async function request(path,body){
    const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-ChatChecker-Token':token},body:JSON.stringify(body)});
    const data=await response.json();
    if(!response.ok){const error=new Error(data.error || 'Could not save this change.');error.status=response.status;throw error;}
    return data;
  }
  async function refresh(){
    const configResponse=await fetch('/api/session-config');
    if(!configResponse.ok)throw new Error('Account options could not load.');
    token=(await configResponse.json()).token;
    const response=await fetch('/api/account');
    if(!response.ok){
      const failure=await response.json().catch(()=>({}));
      throw new Error(failure.error || 'Could not load your account. Please try again later.');
    }
    state=await response.json();
    feedback(state.connectionsError || '');
    byId('account-description').textContent=state.user?'Signed in as '+state.user.email:state.enabled?'Sign in to save your AI connections across devices.':'Accounts are not configured yet. Local checking still uses the project’s private settings.';
    byId('account-link').hidden=!!state.user;
    byId('sign-out').hidden=!state.user;
    byId('password-link').hidden=!state.user;
    byId('account-nav').textContent=state.user?'Your account':'Sign in';
    byId('account-nav').href=state.user?'#settings':'/login';
    const list=byId('provider-connections');list.replaceChildren();
    for(const provider of state.providers){
      const saved=state.connections.find(item=>item.provider===provider.id);
      const card=node('article','', 'connection-card');
      const heading=node('div','', 'connection-heading');
      heading.append(node('h3',provider.name),node('span',state.connectionsError?'Unavailable':saved?'Saved':'Not connected',saved?'connection-status connected':'connection-status'));
      card.append(heading,node('p',provider.hint,'guide-note'));
      if(saved)card.append(node('p',provider.id==='gemini'?'Default: '+saved.model+' · Switch models in the main picker':saved.model || 'Search enabled','saved-model'));
      const link=node('a','Get an API key ↗','text-button');link.href=provider.link;link.target='_blank';link.rel='noopener noreferrer';
      const actions=node('div','', 'connection-actions');
      const edit=node('button',saved?(provider.id==='gemini'?'Manage connection':'Replace connection'):'Connect','secondary-button');edit.type='button';edit.disabled=!state.user || !!state.connectionsError;
      edit.onclick=()=>editConnection(provider,saved);
      actions.append(link,edit);
      if(saved){
        const remove=node('button','Remove','text-button');remove.type='button';
        remove.onclick=async()=>{
          if(busy)return;busy=true;remove.disabled=true;edit.disabled=true;
          try{await request('/api/connections/remove',{provider:provider.id});await refresh();await onChange();feedback(state.connectionsError || provider.name+' removed.');}
          catch(error){feedback(error.message);}finally{busy=false;remove.disabled=false;edit.disabled=false;}
        };
        actions.append(remove);
      }
      card.append(actions);list.append(card);
    }
  }
  function editConnection(provider,saved){
    if(busy || !state?.user || state.connectionsError)return;
    byId('connection-provider').value=provider.id;
    editingSaved=!!saved;preferredModel=saved?.model??'';
    byId('gemini-free-only').checked=true;
    clearModelLookup();
    byId('connection-title').textContent=(saved?(provider.id==='gemini'?'Manage ':'Replace '):'Connect ')+provider.name;
    byId('connection-key').value='';
    byId('connection-key').required=!(isGemini() && saved);
    byId('connection-key').placeholder=isGemini() && saved?'Leave blank to keep your saved key':'';
    byId('connection-model').value=saved?.model??(provider.id==='gemini'?provider.modelHint:'');
    byId('connection-model').placeholder=provider.modelHint;
    byId('connection-model').required=provider.id!=='tavily' && !isGemini();
    byId('connection-model-row').hidden=provider.id==='tavily' || isGemini();
    byId('gemini-models-row').hidden=!isGemini();
    byId('gemini-model').required=isGemini();
    byId('connection-form-message').textContent=isGemini()?'Paste your key to find models automatically. No AI generation requests are made.':'Your key is encrypted before it is saved. Saving does not test the key or spend AI quota.';
    byId('connection-dialog').showModal();
    updateControls();
    if(isGemini() && saved)loadGeminiModels();
  }
  byId('close-connection').onclick=()=>{if(!busy)byId('connection-dialog').close();};
  byId('connection-dialog').addEventListener('close',()=>{byId('connection-key').value='';clearModelLookup();});
  byId('connection-dialog').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  byId('discover-models').onclick=loadGeminiModels;
  byId('gemini-free-only').onchange=()=>{preferredModel='';renderGeminiModels();};
  byId('gemini-model').onchange=updateControls;
  byId('connection-key').addEventListener('input',()=>{if(isGemini()){clearModelLookup();preferredModel='';}});
  byId('connection-key').addEventListener('paste',()=>{setTimeout(()=>{if(isGemini())loadGeminiModels();},0);});
  byId('connection-key').addEventListener('change',()=>{if(isGemini() && !catalog)loadGeminiModels();});
  byId('connection-form').onsubmit=async event=>{
    event.preventDefault();if(busy || loadingModels || (isGemini() && !byId('gemini-model').value))return;busy=true;
    byId('save-connection').disabled=true;byId('close-connection').disabled=true;
    try{
      const result=await request('/api/connections/save',{provider:byId('connection-provider').value,
        key:byId('connection-key').value.trim(),model:isGemini()?byId('gemini-model').value:byId('connection-model').value.trim()});
      byId('connection-key').value='';
      byId('connection-dialog').close();await refresh();await onChange();feedback(state.connectionsError || result.message);
    }catch(error){byId('connection-form-message').textContent=error instanceof TypeError?'Could not reach Chat Checker. Please try later.':error.message;}
    finally{busy=false;updateControls();}
  };
  byId('sign-out').onclick=async()=>{
    if(busy)return;busy=true;
    try{await request('/api/auth/logout',{});location.assign('/login');}
    catch(error){feedback(error.message);busy=false;}
  };
  byId('account-nav').onclick=event=>{
    if(state?.user){event.preventDefault();byId('settings-dialog').showModal();byId('account-section').scrollIntoView();}
  };
  refresh().catch(error=>feedback(error.message));
}
