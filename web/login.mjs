import { initializeTheme } from './theme.mjs';
initializeTheme();
const byId=id=>document.getElementById(id);
let mode=new URLSearchParams(location.search).has('reset')?'password':'login';
let config,token,busy=false;
function display(text){byId('auth-message').textContent=text;}
function update(){
  const titles={login:'Welcome back',signup:'Create your account',recover:'Reset your password',password:'Choose a new password'};
  const labels={login:'Sign in →',signup:'Create account →',recover:'Send reset link →',password:'Save password →'};
  byId('auth-title').textContent=titles[mode];
  byId('auth-description').textContent=mode==='signup'?'Your AI connections, together in one place.':mode==='recover'?'We’ll email you a link. Open it in this browser.':mode==='password'?'Choose a password you haven’t used elsewhere.':'Sign in to manage your AI connections.';
  byId('auth-submit').textContent=busy?'Please wait…':labels[mode];
  byId('password').required=mode!=='recover';
  byId('password').hidden=byId('password-label').hidden=byId('password-help').hidden=mode==='recover';
  byId('email').required=mode!=='password';
  byId('email').hidden=byId('email-label').hidden=mode==='password';
  byId('password').autocomplete=mode==='login'?'current-password':'new-password';
  byId('switch-auth').textContent=mode==='login'?'Create an account':'Back to sign in';
  byId('forgot-password').hidden=mode!=='login';
  for(const element of byId('auth-form').elements) element.disabled=busy || !config?.enabled;
  byId('switch-auth').disabled=byId('forgot-password').disabled=busy;
}
async function post(action,body){
  const response=await fetch('/api/auth/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-ChatChecker-Token':token},body:JSON.stringify(body)});
  const value=await response.json();
  if(!response.ok)throw new Error(value.error || 'Could not complete sign-in.');
  return value;
}
byId('switch-auth').onclick=()=>{mode=mode==='login'?'signup':'login';byId('password').value='';update();};
byId('forgot-password').onclick=()=>{mode='recover';byId('password').value='';update();};
byId('auth-form').onsubmit=async event=>{
  event.preventDefault();if(busy || !config?.enabled)return;
  busy=true;update();
  try{
    const result=await post(mode,{email:byId('email').value.trim(),password:byId('password').value});
    byId('password').value='';
    if(result.signedIn || mode==='password') location.assign('/');
    else display(result.message);
  }catch(error){display(error instanceof TypeError?'Could not reach Chat Checker. Please try later.':error.message);}
  finally{busy=false;update();}
};
try{
  const response=await fetch('/api/session-config');
  if(!response.ok)throw new Error('Account options could not load.');
  config=await response.json();token=config.token;
  display(config.enabled?'Your password is handled by Supabase, our account service.':'Account setup is not finished yet. The owner needs to configure Supabase before registration and sign-in are available.');
  if(new URLSearchParams(location.search).has('error'))display('Sign-in was cancelled or expired. Start again in this browser.');
}catch(error){display(error.message);}
update();
