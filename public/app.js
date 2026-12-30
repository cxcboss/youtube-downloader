'use strict';
(function(){
const V=window.VideoRules,$=id=>document.getElementById(id);
const isLocal=['localhost','127.0.0.1'].includes(location.hostname)&&location.protocol==='http:';
const base=isLocal?location.origin:'http://127.0.0.1:3001';
const state={method:'auto',quality:'best',audio:false,token:'',connected:false,engines:null,jobs:[],busy:false,nextId:0};
const endStates=new Set(['ready','saved','error','cancelled','official','blocked']);
const labels={queued:'等待下载',preparing:'准备下载',downloading:'下载中',merging:'合并中',ready:'✓ 准备就绪',saved:'✓ 已交给浏览器',error:'未完成',cancelled:'已取消',official:'官方保存',blocked:'需要其他方式'};
const icon={douyin:'抖',x:'𝕏',tiktok:'T',youtube:'▶',bilibili:'B',direct:'↓'};
const MAX_DIRECT=256*1024**2,SETTINGS_KEY='video-downloader-settings-v2';
let snackbarTimer=null;
function msg(text){const el=$('snackbar');clearTimeout(snackbarTimer);el.textContent=text||'';el.classList.toggle('active',Boolean(text));if(text)snackbarTimer=setTimeout(()=>el.classList.remove('active'),3200)}
function readLinks(){return V.splitLinks($('urlInput').value,location.origin)}
function updateCount(){const r=readLinks();$('linkCount').textContent=r.items.length||r.errors.length?`已识别 ${r.items.length} 个链接${r.duplicates?' · '+r.duplicates+' 条重复':''}${r.errors.length?' · '+r.errors.length+' 条需检查':''}`:'';return r}
const qualityValues=['best','2160','1440','1080','720','480','360'],methodValues=['auto','direct','local','compatible','official'];
function loadSettings(){
  try { const saved=JSON.parse(localStorage.getItem(SETTINGS_KEY)||localStorage.getItem('yt-downloader-settings')||'{}');
    const q=saved.quality||String(saved.defaultQuality||'').replace(/^highest$/,'best').replace(/p$/,'');
    if(qualityValues.includes(q))state.quality=q;
    if(methodValues.includes(saved.method))state.method=saved.method;
    // Always start silent; audio rights are selected explicitly per session.
  } catch {}
}
function openSettings(openEngine=false){
  $('defaultQuality').value=state.quality;$('downloadMethod').value=state.method;$('audioMode').value=state.audio?'original':'silent';
  if(openEngine)$('engineDetails').open=true;
  if(!$('settingsDialog').open)$('settingsDialog').showModal();
}
function saveSettings(){
  state.quality=$('defaultQuality').value;state.method=$('downloadMethod').value;state.audio=$('audioMode').value==='original';
  try { localStorage.setItem(SETTINGS_KEY,JSON.stringify({quality:state.quality,method:state.method})) }catch{}
  $('settingsDialog').close();msg('设置已保存');
}
$('settingsBtn').addEventListener('click',()=>openSettings());
$('cancelSettings').addEventListener('click',()=>$('settingsDialog').close());
$('saveSettings').addEventListener('click',saveSettings);
$('settingsDialog').addEventListener('click',e=>{if(e.target!==$('settingsDialog'))return;const b=$('settingsDialog').getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)$('settingsDialog').close()});
$('urlInput').addEventListener('input',()=>{msg('');updateCount()});
$('clearButton').addEventListener('click',clearAll);
$('sampleButton').addEventListener('click',()=>{$('urlInput').value=new URL('sample.mp4',location.href).href;$('settingsDialog').close();updateCount();msg('已填入原创静音示例');$('urlInput').focus()});
function node(tag,cn,text){const e=document.createElement(tag);if(cn)e.className=cn;if(text!==undefined)e.textContent=text;return e}
function button(text,on,cls){const e=node('button',cls,text);e.type='button';e.addEventListener('click',on);return e}
function anchor(text,url,cls){const e=node('a',cls,text);e.href=url;if(!url.startsWith('#'))e.target='_blank';e.rel='noopener noreferrer';e.referrerPolicy='no-referrer';return e}
function updateConnection(){$('connectionText').textContent=state.connected?'已连接':'未连接';if(isLocal)$('engineMessage').textContent=state.connected?'下载服务已就绪。':'本机下载服务尚未就绪。'}
async function api(p,{method='GET',body,timeout=6000}={}){
  const headers={Authorization:'Bearer '+state.token};if(body!==undefined)headers['Content-Type']='application/json';
  const ac=new AbortController(),t=setTimeout(()=>ac.abort(),timeout);
  try{const response=await fetch(base+'/api/v2/'+p,{method,headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:ac.signal,redirect:'error'});
    let json;try{json=await response.json()}catch{throw Error('本机引擎响应不正确，请使用 v2 版本')};
    if(!response.ok){const e=Error(json.error||('本机错误 '+response.status));e.status=response.status;throw e}return json
  }finally{clearTimeout(t)}
}
let sessionPromise=null;
function disconnect(text){state.token='';state.connected=false;state.engines=null;updateConnection();if(text)$('engineMessage').textContent=text}
async function connectLocal(){
  if(!isLocal)return false;if(sessionPromise)return sessionPromise;if(state.connected)return true;
  sessionPromise=(async()=>{
    try{
      const ac=new AbortController(),timeout=setTimeout(()=>ac.abort(),2500);let response;
      try{response=await fetch(base+'/api/v2/local-session',{method:'POST',headers:{'X-Video-Session':'1'},credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',signal:ac.signal})}finally{clearTimeout(timeout)}
      if(!response.ok)throw Error('服务未就绪');const data=await response.json();
      if(data.service!=='local-video-bridge'||typeof data.token!=='string')throw Error('服务版本不匹配');
      state.token=data.token;state.engines=data.engines;
      const status=await api('status');state.connected=true;updateConnection();
      for(const serverJob of status.queue||[]){
        let j=state.jobs.find(x=>x.remoteId===serverJob.id);
        if(!j){j={id:++state.nextId,remoteId:serverJob.id,item:{platform:serverJob.platform,name:V.PLATFORMS[serverJob.platform]?.name||'下载任务',kind:'platform'},method:'local',status:'queued'};state.jobs.unshift(j)}
        applyRemote(j,serverJob);if(!endStates.has(j.status)&&!j.polling)poll(j)
      }
      render();return true
    }catch{disconnect('下载服务未就绪，请启动项目的 npm start。');return false}
    finally{sessionPromise=null}
  })();return sessionPromise
}
function localUrl(items){
  const values=items.filter(x=>x?.kind==='platform').map(x=>x.url);
  return 'http://127.0.0.1:3001/'+(values.length?'#links='+encodeURIComponent(values.join('\n')):'')
}
function render(){
  state.jobs=state.jobs.filter(j=>{if(!j.clearWhenEnded||!endStates.has(j.status))return true;if(j.blobUrl)URL.revokeObjectURL(j.blobUrl);return false});
  $('downloadList').hidden=state.jobs.length===0;const queue=$('downloadListContent');queue.replaceChildren();
  for(const j of state.jobs){
    const row=node('article','download-item '+j.status),mark=node('span','platform-icon',icon[j.item.platform]||'!'),content=node('div','download-info'),title=node('div','download-title',j.item.name||'链接检查'),controls=node('div','download-actions'),status=node('span','download-status '+(['ready','saved'].includes(j.status)?'success':j.status==='error'?'error':j.status==='cancelled'?'duplicate':'pending'),labels[j.status]||j.status);
    content.append(title,status,node('div','download-meta',j.message||'正在处理'));
    if(j.name||j.size)content.append(node('div','download-meta',[j.name,j.size?size(j.size):''].filter(Boolean).join(' · ')));
    if(!endStates.has(j.status)){const pr=node('progress','task-progress');pr.max=100;if(Number.isFinite(j.progress))pr.value=j.progress;pr.setAttribute('aria-label','下载进度');content.append(pr);if(Number.isFinite(j.progress))content.append(node('div','progress-text',Math.round(j.progress)+'%'));controls.append(button('取消',()=>cancel(j),'btn-download-small secondary-action'))}
    if(j.status==='ready'||j.status==='saved'){
      if(j.blobUrl)controls.append(button('保存文件',()=>saveBlob(j),'btn-download-small'));
      if(j.downloadUrl){const a=anchor('保存文件',j.downloadUrl,'btn-download-small');a.setAttribute('download',j.name||'video');controls.append(a)}
    }
    if(j.item.url&&j.item.kind==='platform'&&['official','blocked','error','cancelled'].includes(j.status)){
      const platform=V.PLATFORMS[j.item.platform];
      if(j.status==='blocked'&&!isLocal)controls.append(anchor('打开下载器',localUrl(j.batchLinks||[j.item]),'btn-download-small'));
      else if(j.status==='blocked'&&isLocal)controls.append(button('重新下载',()=>retryLocal(j),'btn-download-small'));
      controls.append(anchor('打开原视频',j.item.url,'btn-download-small secondary-action'));
      if(platform)controls.append(anchor('官方保存',platform.official,'btn-download-small secondary-action'));
    }
    if(j.item.url&&j.item.kind==='direct'&&['blocked','error'].includes(j.status))controls.append(anchor('打开源文件',j.item.url,'btn-download-small secondary-action'));
    row.append(mark,content,controls);queue.append(row);
  }
}
function newJob(item,method,quality,audio){const j={id:++state.nextId,item,method,quality,audio,status:'queued',message:'等待处理',progress:0};state.jobs.push(j);return j}
function size(n){return n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(2)+' MB'}
function official(j){const p=V.PLATFORMS[j.item.platform];j.status='official';j.message=p?p.guide:'直接文件请选择浏览器直下。';render()}
function blocked(j,text){j.status='blocked';j.message=text;render()}
function updateJob(j,stateName,text){j.status=stateName;j.message=text;render()}
function saveBlob(j){if(!j.blobUrl)return;const el=document.createElement('a');el.href=j.blobUrl;el.download=j.name;el.hidden=true;document.body.append(el);el.click();el.remove();j.status='saved';j.message='文件已交给浏览器保存；如果系统阻止自动保存，请再次点击。';render()}
async function direct(j){
  if(j.item.kind!=='direct'){blocked(j,'此链接是平台详情页，不是直接视频文件。请选择本机引擎或官方保存。');return}
  j.controller=new AbortController();j.status='downloading';j.message='正在向原始文件来源请求视频（无凭据）';j.progress=null;render();
  const timeout=setTimeout(()=>j.controller.abort('timeout'),180000);
  try{
    const response=await fetch(j.item.url,{signal:j.controller.signal,credentials:'omit',mode:'cors',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store'});
    if(!response.ok)throw Error('来源返回 HTTP '+response.status);
    const mime=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
    if(!mime.startsWith('video/')&&mime!=='application/octet-stream')throw Error('来源不是视频文件（'+(mime||'未标注类型')+'）');
    const len=Number(response.headers.get('content-length')||0);
    if(len>MAX_DIRECT)throw Error('超过浏览器内存安全上限（256 MB）；可以直接打开来源使用浏览器自身下载能力');
    const chunks=[];let total=0;
    const reader=response.body.getReader();
    try{while(true){const{done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_DIRECT){await reader.cancel();throw Error('超过浏览器内存安全上限（256 MB）')}chunks.push(value);j.size=total;j.progress=len?Math.min(99,total/len*100):null;j.message='正在接收原始视频 · '+size(total);render()}}finally{reader.releaseLock()}
    if(!total)throw Error('源文件为空');
    if(len&&total!==len)throw Error('文件接收不完整，请重试');
    const blob=new Blob(chunks,{type:mime==='application/octet-stream'?'video/'+j.item.ext:mime});j.blobUrl=URL.createObjectURL(blob);j.size=blob.size;
    let name=new URL(j.item.url).pathname.split('/').pop();try{name=decodeURIComponent(name)}catch{}
    j.name=V.safeName(name,'video.'+j.item.ext);j.progress=100;j.status='ready';j.message='原始视频已完整接收';render();saveBlob(j);
  }catch(e){
    if(j.cancelled){updateJob(j,'cancelled','本次下载已取消')}
    else if(j.controller.signal.aborted){updateJob(j,'error','下载超时，请重试或使用官方保存')}
    else if(e instanceof TypeError){blocked(j,'浏览器无法读取原始文件，可能是跨域、重定向或网络限制。请尝试打开来源的保存功能。')}
    else updateJob(j,'error',e.message||'下载失败');
  }finally{clearTimeout(timeout);j.controller=null}
}
function applyRemote(j,data){
  j.remoteId=data.id;j.status=data.status;j.progress=data.progress;j.message=data.message;j.name=data.name||null;j.size=data.size||null;j.downloadUrl=data.downloadUrl||null;
  if(data.status==='ready'&&j.autoSave&&!j.didAutoSave&&j.downloadUrl&&!j.cancelled){
    j.didAutoSave=true;const a=document.createElement('a');a.href=j.downloadUrl;a.download=j.name||'video';a.rel='noopener noreferrer';a.referrerPolicy='no-referrer';a.hidden=true;document.body.append(a);a.click();a.remove();
    j.message='已准备文件；如未自动保存，可点击保存文件。'
  }
}
async function retryLocal(j){j.method=state.method==='compatible'?'compatible':'local';j.quality=state.quality;j.audio=state.audio;j.cancelled=false;j.didAutoSave=false;j.remoteId=null;await local(j)}
async function local(j){
  if(j.item.kind!=='platform'){blocked(j,'直接视频文件无需本机引擎，请选择浏览器直下。');return}
  if(!isLocal){blocked(j,'平台视频需用原版下载服务。');return}
  if(!state.connected&&!await connectLocal()){blocked(j,'下载服务尚未运行，请先启动 npm start。');return}
  if(!state.engines?.ytDlp){blocked(j,'尚未安装 yt-dlp，请按设置中的说明安装。');return}
  if(j.method==='compatible'&&!j.audio){blocked(j,'兼容模式可能读取混合音轨；无原声授权时请选择自动下载。');return}
  if((j.audio||j.method==='compatible')&&!state.engines?.ffmpeg){blocked(j,'当前模式需要 FFmpeg。');return}
  j.progress=0;j.autoSave=true;updateJob(j,'preparing','正在准备下载');
  try{const data=await api('jobs',{method:'POST',body:{url:j.item.url,quality:j.quality,audio:j.audio,transport:j.method==='compatible'?'ffmpeg':'native',requested:true}});applyRemote(j,data);render();if(j.cancelled){await cancel(j)}else if(!endStates.has(j.status))poll(j)}
  catch(e){if(e.status===401)disconnect('下载服务已重启，请重试。');updateJob(j,'error',e.message||'本机请求失败')}
}
async function poll(j){
  if(j.polling)return;j.polling=true;
  try{while(!endStates.has(j.status)&&state.connected){
    await new Promise(resolve=>setTimeout(resolve,800));if(!state.connected)break;
    const data=await api('jobs/'+j.remoteId);applyRemote(j,data);render()
  }}catch(e){if(e.status===401)disconnect('下载服务已重启，请重试。');updateJob(j,'error','无法读取任务状态，请重试。')}
  finally{j.polling=false}
}
async function cancel(j){
  j.cancelled=true;if(j.controller){j.controller.abort();return}
  if(j.remoteId&&state.connected){try{applyRemote(j,await api('jobs/'+j.remoteId+'/cancel',{method:'POST'}));if(!endStates.has(j.status))j.message='正在取消任务…';render();if(!j.polling&&!endStates.has(j.status))poll(j)}catch{updateJob(j,'error','未能确认取消，请重试')}}else if(['local','compatible'].includes(j.method)&&j.status==='preparing'){j.message='等待任务 ID 后取消…';render()}else updateJob(j,'cancelled','已取消');
}
async function clearAll(){
  $('urlInput').value='';updateCount();
  const active=state.jobs.filter(j=>!endStates.has(j.status));
  for(const j of active){j.clearWhenEnded=true;j.cancelled=true;await cancel(j)}
  state.jobs=state.jobs.filter(j=>{if(!endStates.has(j.status))return true;if(j.blobUrl)URL.revokeObjectURL(j.blobUrl);return false});
  render();msg(active.length&&state.jobs.length?'已清空输入；正在停止下载':'已清空');$('urlInput').focus()
}
async function run(){
  if(state.busy)return;const parsed=updateCount();msg('');
  if(!parsed.items.length){msg(parsed.errors.length?parsed.errors[0].message:'请输入有效的视频链接');return}
  const ongoing=state.jobs.filter(x=>!endStates.has(x.status)).length;
  if(ongoing+parsed.items.length>10){msg('一次最多安排 10 个下载任务');return}
  const isSample=parsed.items.length===1&&parsed.items[0].url===new URL('sample.mp4',location.href).href;
  const method=isSample?'direct':state.method,quality=state.quality,audio=state.audio;
  // As in the old interface, completed records are replaced when starting a new batch.
  // Retain any in-flight records so the user can still cancel them.
  state.jobs=state.jobs.filter(j=>{if(!endStates.has(j.status))return true;if(j.blobUrl)URL.revokeObjectURL(j.blobUrl);return false});
  const items=parsed.items.map(item=>newJob(item,method,quality,audio));const batchLinks=parsed.items.filter(item=>item.kind==='platform');for(const j of items)j.batchLinks=batchLinks;$('downloadBtn').disabled=true;state.busy=true;render();
  if(parsed.errors.length)msg('已添加有效链接；另有 '+parsed.errors.length+' 条未识别');
  for(const j of items){if(j.cancelled)continue;
    const use=method==='auto'?(j.item.kind==='direct'?'direct':'local'):method;j.method=use;
    if(use==='direct')await direct(j);else if(use==='official')official(j);else await local(j)
  }
  state.busy=false;$('downloadBtn').disabled=false;render();
}
$('downloadBtn').addEventListener('click',run);
$('urlInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();run()}});
window.addEventListener('pagehide',()=>{for(const j of state.jobs)if(j.blobUrl)URL.revokeObjectURL(j.blobUrl)});
loadSettings();
if(isLocal&&location.hash.startsWith('#links=')){
  try{const text=decodeURIComponent(location.hash.slice(7));if(text.length<=40000)$('urlInput').value=text}catch{}
  // Only prefill; never start a download just because an external page opened this URL.
  history.replaceState(null,'',location.pathname+location.search)
}
updateCount();updateConnection();render();if(isLocal)connectLocal();

})();
