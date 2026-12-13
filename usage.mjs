import {readdir,stat} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {config} from './config.mjs';

export function usageDay(date=new Date()){
  return new Intl.DateTimeFormat('en-CA',{timeZone:config.quotaTimeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
}
export function nextUsageReset(date=new Date()){
  const day=usageDay(date);
  let low=date.getTime(),high=low+30*60*60*1000;
  // Find the next local midnight without assuming every day lasts 24 hours.
  while(high-low>1){
    const middle=Math.floor((low+high)/2);
    if(usageDay(new Date(middle))===day)low=middle;else high=middle;
  }
  return new Date(high).toISOString();
}
export function counterName(model,provider){
  if(typeof model!=='string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(model))
    throw new Error('Invalid model.');
  if(provider!==undefined){
    if(typeof provider!=='string' || !/^[a-z][a-z0-9]{0,30}$/.test(provider))throw new Error('Invalid provider.');
    return provider+'-'+createHash('sha256').update(model).digest('hex').slice(0,24);
  }
  if(!/^[a-zA-Z0-9._-]+$/.test(model))throw new Error('Invalid local model.');
  return model;
}
async function missingCounterIsEmpty(directory){
  // Windows can report ENOENT when an ancestor is a file, not a missing folder.
  for(let parent=dirname(directory);;parent=dirname(parent)){
    try{return (await stat(parent)).isDirectory();}
    catch(error){if(error.code!=='ENOENT' || dirname(parent)===parent)return false;}
  }
}
async function readCounter(directory,limit){
  try {
    const entries=await readdir(directory,{withFileTypes:true});
    let used=0,occupied=0;
    for(const entry of entries){
      if(!/^[1-9]\d*\.json$/.test(entry.name))continue;
      if(!entry.isFile())throw new Error('Unreadable counter slot.');
      used++;
      if(Number(entry.name.slice(0,-5))<=limit)occupied++;
    }
    return {available:true,used,limit,remaining:Math.max(0,limit-occupied)};
  }catch(error){
    if(error.code==='ENOENT' && await missingCounterIsEmpty(directory))return {available:true,used:0,limit,remaining:limit};
    return {available:false,used:null,limit,remaining:null};
  }
}
export function requestCosts(){
  return {
    checks:[
      {stage:1,name:'Confidence',ai:1,search:0,note:'One model opinion.'},
      {stage:2,name:'Web Check',ai:2,search:config.maxWebClaims,note:'Claim extraction, then evidence review if sources are found.'},
      {stage:3,name:'Code & Math',ai:2,search:config.maxWebClaims,note:'Same as Web Check. Code and arithmetic add no AI or search requests.'}
    ],
    consistency:{name:'Consistency',ai:2,search:0,note:'Optional: adds up to two AI requests on the selected model.'}
  };
}
export async function readUsage({projectDir,model,provider,date=new Date()}){
  const day=usageDay(date),root=join(projectDir,'.chatchecker','usage',day);
  const [ai,search]=await Promise.all([
    readCounter(join(root,counterName(model,provider)),config.dailyAttemptLimitPerModel),
    readCounter(join(root,'tavily-search'),config.dailySearchAttemptLimit)
  ]);
  return {day,timeZone:config.quotaTimeZone,resetAt:nextUsageReset(date),checkedAt:date.toISOString(),
    model,provider:provider??'gemini',ai,search,costs:requestCosts(),
    providerQuota:{remaining:null,limit:null,status:'unknown'},
    note:'Local attempts are counted before sending. Failed or timed-out requests count too. Provider quotas, credits and usage outside this server are not available here.'};
}
