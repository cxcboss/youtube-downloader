'use strict';
(function(){
const V=window.VideoRules,$=id=>document.getElementById(id);
const base=(['localhost','127.0.0.1'].includes(location.hostname)&&location.port)?location.origin:'http://127.0.0.1:3001';
const state={method:'auto',token:'',connected:false,engines:null,jobs:[],busy:false,nextId:0};
const endStates=new Set(['ready','saved','error','cancelled','official','blocked']);
const labels={queued:'排队中',preparing:'准备中',downloading:'下载中',merging:'合并中',ready:'可保存',saved:'已交给浏览器',error:'未完成',cancelled:'已取消',official:'官方保存',blocked:'需要其他方式'};
const icon={douyin:'抖',x:'𝕏',tiktok:'T',youtube:'▶',bilibili:'B',direct:'↓'};
const MAX_DIRECT=256*1024**2;
const msg=text=>{$('message').textContent=text||''};
function readLinks(){return V.splitLinks($('links').value,location.origin)}
function updateCount(){const r=readLinks();$('count').textContent=r.items.length||r.errors.length?`${r.items.length} 个有效链接${r.duplicates?' · '+r.duplicates+' 条重复':''}${r.errors.length?' · '+r.errors.length+' 条需检查':''}`:'等待输入链接';return r}
function setMethod(method){state.method=method;document.querySelectorAll('[data-method]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.method===method)))}
$('methods').addEventListener('click',e=>{const target=e.target.closest('[data-method]');if(target)setMethod(target.dataset.method)});
$('links').addEventListener('input',()=>{msg('');$('authorized').checked=false;updateCount()});
$('clearButton').addEventListener('click',()=>{$('links').value='';$('authorized').checked=false;updateCount();msg('');$('links').focus()});
$('pasteButton').addEventListener('click',async()=>{try{const text=await navigator.clipboard.readText();$('links').value=text;$('authorized').checked=false;updateCount();msg('')}catch{msg('浏览器未授权读取剪贴板，请使用系统粘贴快捷键。');$('links').focus()}});
$('sampleButton').addEventListener('click',()=>{$('links').value=new URL('sample.mp4',location.href).href;setMethod('direct');$('authorized').checked=true;$('audio').checked=false;updateCount();msg('已填入本工具原创静音示例，320×180、2 秒。点击开始下载即可测试。');$('links').focus()});
function node(tag,cn,text){const e=document.createElement(tag);if(cn)e.className=cn;if(text!==undefined)e.textContent=text;return e}
function button(text,on,cls){const e=node('button',cls,text);e.type='button';e.addEventListener('click',on);return e}
function anchor(text,url,cls){const e=node('a',cls,text);e.href=url;if(!url.startsWith('#'))e.target='_blank';e.rel='noopener noreferrer';e.referrerPolicy='no-referrer';return e}
function updateConnection(){const badge=$('connectionBadge');badge.classList.toggle('connected',state.connected);$('connectionText').textContent=state.connected?'本机引擎已连接':'本机引擎未连接';$('engineTag').textContent=state.connected?'已连接':'离线';$('disconnectButton').hidden=!state.connected;$('connectButton').textContent=state.connected?'重新连接':'连接'}
async function api(p,{method='GET',body,timeout=6000}={}){
  const headers={Authorization:'Bearer '+state.token};if(body!==undefined)headers['Content-Type']='application/json';
  const ac=new AbortController(),t=setTimeout(()=>ac.abort(),timeout);
  try{const response=await fetch(base+'/api/v2/'+p,{method,headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:ac.signal,redirect:'error'});
    let json;try{json=await response.json()}catch{throw Error('本机引擎响应不正确，请使用 v2 版本')};
    if(!response.ok){const e=Error(json.error||('本机错误 '+response.status));e.status=response.status;throw e}return json
  }finally{clearTimeout(t)}
}
function disconnect(text){state.token='';state.connected=false;state.engines=null;updateConnection();$('pairCode').value='';$('engineMessage').textContent=text||'已断开配对；运行中的本机任务不会自动取消。重新配对后可恢复查看。';}
async function connect(){
  const code=$('pairCode').value.trim()||state.token;if(!/^[A-Za-z0-9_-]{32}$/.test(code)){$('engineMessage').textContent='请粘贴终端显示的完整 32 位本机配对码。';$('pairCode').focus();return}
  state.token=code;$('engineMessage').textContent='正在连接本人设备 127.0.0.1…';$('connectButton').disabled=true;
  try{const data=await api('status');if(data.service!=='local-video-bridge'||!data.paired)throw Error('未匹配本机引擎');
    state.connected=true;state.engines=data.engines;$('pairCode').value='';updateConnection();
    $('engineMessage').textContent='连接成功 · yt-dlp '+(data.engines.ytDlp?'可用':'未安装')+' · FFmpeg '+(data.engines.ffmpeg?'可用':'未安装')+'。链接不会被转发到第三方解析服务。';
    for(const serverJob of data.queue||[]){
      let j=state.jobs.find(x=>x.remoteId===serverJob.id);
      if(!j){j={id:++state.nextId,remoteId:serverJob.id,item:{platform:serverJob.platform,name:V.PLATFORMS[serverJob.platform]?.name||'本机任务',kind:'platform'},method:'local',status:'queued'};state.jobs.unshift(j)}
      applyRemote(j,serverJob);if(!endStates.has(j.status)&&!j.polling)poll(j)
    }
    render();
  }catch(e){disconnect(e.status===401?'配对码不正确或引擎已重启。请重新复制终端中的配对码。':'未能连接本机引擎。请确认已运行 npm start、浏览器允许访问本机网络；也可以打开本机版页面。')}
  finally{$('connectButton').disabled=false}
}
$('connectButton').addEventListener('click',connect);
$('pairCode').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();connect()}});
$('disconnectButton').addEventListener('click',()=>disconnect());
function render(){
  $('taskCount').textContent=String(state.jobs.length);$('empty').hidden=state.jobs.length>0;const queue=$('queue');queue.replaceChildren();
  for(const j of state.jobs){
    const row=node('article','task'),mark=node('span','task-icon',icon[j.item.platform]||'!'),content=node('div'),title=node('p','task-title'),controls=node('div','task-controls'),status=node('span','status-label '+j.status,labels[j.status]||j.status);
    title.append(node('strong','',j.item.name||'链接检查'),status);content.append(title,node('p','task-message',j.message||'正在处理'));
    if(j.name||j.size){content.append(node('div','task-name',[j.name, j.size?size(j.size):''].filter(Boolean).join(' · ')))}
    if(!endStates.has(j.status)){const pr=node('progress','task-progress');pr.max=100;if(Number.isFinite(j.progress))pr.value=j.progress;pr.setAttribute('aria-label','下载进度');content.append(pr);if(Number.isFinite(j.progress))content.append(node('span','muted',Math.round(j.progress)+'%'));controls.append(button('取消',()=>cancel(j)))}
    if(j.status==='ready'||j.status==='saved'){
      if(j.blobUrl)controls.append(button('保存文件',()=>saveBlob(j),'save'));
      if(j.downloadUrl){const a=anchor('保存文件',j.downloadUrl,'save');a.setAttribute('download',j.name||'video');controls.append(a)}
    }
    if(j.item.url&&j.item.kind==='platform'&&['official','blocked','error','cancelled'].includes(j.status)){
      controls.append(anchor('打开原视频',j.item.url));
      const p=V.PLATFORMS[j.item.platform];if(p)controls.append(anchor('官方入口 ↗',p.official));
      if(j.status==='blocked'&&!state.connected)controls.append(anchor('引擎设置','#engine'));
      else if(j.status==='blocked'&&state.connected)controls.append(button('用本机引擎',()=>retryLocal(j)));
    }
    if(j.item.url&&j.item.kind==='direct'&&['blocked','error'].includes(j.status))controls.append(anchor('打开源文件 ↗',j.item.url));
    row.append(mark,content,controls);queue.append(row);
  }
}
function newJob(item,method,quality,audio){const j={id:++state.nextId,item,method,quality,audio,status:'queued',message:'等待处理',progress:0};state.jobs.unshift(j);return j}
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
function applyRemote(j,data){j.remoteId=data.id;j.status=data.status;j.progress=data.progress;j.message=data.message;j.name=data.name||null;j.size=data.size||null;j.downloadUrl=data.downloadUrl||null}
async function retryLocal(j){if(!$('authorized').checked){msg('请先确认本次下载授权。');$('authorized').focus();return}j.method='local';j.quality=$('quality').value;j.audio=$('audio').checked;await local(j)}
async function local(j){
  if(j.item.kind!=='platform'){blocked(j,'直接视频文件无需本机引擎，请选择浏览器直下。');return}
  if(!state.connected){blocked(j,'此平台需要本机引擎获取获准下载的公开格式；请连接引擎或使用官方保存。');return}
  if(!state.engines?.ytDlp){blocked(j,'本机没有安装 yt-dlp，请安装后重启引擎；可先使用官方保存。');return}
  if(j.audio&&!state.engines?.ffmpeg){blocked(j,'保留原声需要本机 FFmpeg。安装后重启引擎。');return}
  j.progress=0;updateJob(j,'preparing','正在向你自己的本机引擎提交任务');
  try{const data=await api('jobs',{method:'POST',body:{url:j.item.url,quality:j.quality,audio:j.audio,authorized:true}});applyRemote(j,data);render();if(j.cancelled){await cancel(j)}else if(!endStates.has(j.status))poll(j)}
  catch(e){if(e.status===401)disconnect('本机配对已失效，请重新连接。');updateJob(j,'error',e.message||'本机请求失败')}
}
async function poll(j){
  if(j.polling)return;j.polling=true;
  try{while(!endStates.has(j.status)&&state.connected){
    await new Promise(resolve=>setTimeout(resolve,800));if(!state.connected)break;
    const data=await api('jobs/'+j.remoteId);applyRemote(j,data);render()
  }}catch(e){if(e.status===401)disconnect('本机配对已失效，请重新连接。');updateJob(j,'error','无法读取本机任务状态，重新配对可恢复查看。')}
  finally{j.polling=false}
}
async function cancel(j){
  j.cancelled=true;if(j.controller){j.controller.abort();return}
  if(j.remoteId&&state.connected){try{applyRemote(j,await api('jobs/'+j.remoteId+'/cancel',{method:'POST'}));if(!endStates.has(j.status))j.message='正在取消任务…';render();if(!j.polling&&!endStates.has(j.status))poll(j)}catch{updateJob(j,'error','未能确认取消，请重新连接本机引擎查看')}}else if(j.method==='local'&&j.status==='preparing'){j.message='等待任务 ID 后取消…';render()}else updateJob(j,'cancelled','已取消');
}
async function run(){
  if(state.busy)return;const parsed=updateCount();msg('');
  if(!parsed.items.length){msg(parsed.errors.length?parsed.errors[0].message:'请先粘贴视频链接。');return}
  if(!$('authorized').checked){msg('请先勾选下载授权确认。');$('authorized').focus();return}
  const ongoing=state.jobs.filter(x=>!endStates.has(x.status)).length;
  if(ongoing+parsed.items.length>10){msg('当前下载队列已有任务，一次最多同时安排 10 个，请等待或取消部分任务。');return}
  // Fix method/quality/audio at submission time; editing controls can't alter queued jobs.
  const method=state.method,quality=$('quality').value,audio=$('audio').checked;
  const items=parsed.items.map(item=>newJob(item,method,quality,audio));$('go').disabled=true;state.busy=true;render();
  if(parsed.errors.length)msg('已添加有效链接；另有 '+parsed.errors.length+' 条未识别：'+parsed.errors[0].message);
  for(const j of items){if(j.cancelled)continue;
    const use=method==='auto'?(j.item.kind==='direct'?'direct':'local'):method;
    j.method=use;
    if(use==='direct')await direct(j);else if(use==='official')official(j);else await local(j)
  }
  state.busy=false;$('go').disabled=false;render();
}
$('go').addEventListener('click',run);
$('links').addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();run()}});
$('clearFinished').addEventListener('click',()=>{state.jobs=state.jobs.filter(j=>{if(!endStates.has(j.status))return true;if(j.blobUrl)URL.revokeObjectURL(j.blobUrl);return false});render()});
window.addEventListener('pagehide',()=>{for(const j of state.jobs)if(j.blobUrl)URL.revokeObjectURL(j.blobUrl)});
updateCount();updateConnection();render();
})();
