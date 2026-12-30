'use strict';
// Local companion only. Do not bind this service to a public interface.
const http=require('node:http'), fs=require('node:fs'), fsp=require('node:fs/promises');
const path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {spawn,spawnSync}=require('node:child_process');
const {classify,formatSelector,safeName}=require('./public/core.js');
const VERSION='2.0.1', MAX_FILES=12, LIMIT=2*1024**3, TTL=30*60*1000;
const ACTIVE=new Set(['queued','preparing','downloading','merging']);
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.mp4':'video/mp4','.webm':'video/webm','.mkv':'video/x-matroska','.mov':'video/quicktime','.m4v':'video/mp4','.ogv':'video/ogg'};
function timingEqual(a,b){const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length===y.length&&crypto.timingSafeEqual(x,y)}
function availability(cmd){return spawnSync(cmd,['--version'],{stdio:'ignore',timeout:5000}).status===0}
function ffmpegAvailable(){return spawnSync('ffmpeg',['-version'],{stdio:'ignore',timeout:5000}).status===0}
function downloadArgs(job){
  return ['--ignore-config','--no-cookies','--no-cookies-from-browser','--no-playlist','--no-cache-dir','--no-mtime','--no-write-info-json','--no-write-comments','--no-write-thumbnail','--no-write-subs','--no-write-auto-subs','--no-overwrites','--no-color','--socket-timeout','20','--retries','2','--fragment-retries','2',
    '--max-filesize','1G','--no-live-from-start','--format',formatSelector(job.quality,job.audio),'--format-sort','res,fps,vbr','--merge-output-format','mp4/mkv',...(job.transport==='ffmpeg'?['--downloader','ffmpeg']:[]),'--progress','--newline','--progress-template','download:PROGRESS %(progress._percent_str)s','--output',path.join(job.dir,'video.%(ext)s'),'--',job.url];
}
function cleanError(stderr,audio){
  if(/drm|protected content/i.test(stderr))return '平台标记此内容受保护，已停止';
  if(/sign.?in|login|private video|members.only|captcha|not a bot|age.restrict|429|403|forbidden/i.test(stderr))return '该链接需要登录、权限或被平台限制；请使用官方导出，不会尝试绕过';
  if(/requested format|no video formats|no suitable formats/i.test(stderr))return audio?'该来源没有可用的所选画质':'没有独立无音频视频流；如拥有全部音频下载权可选择含原声，或使用官方保存方式';
  if(/ffmpeg/i.test(stderr))return '本机 FFmpeg 不可用或合并失败，请核对安装';
  if(/file is larger|max.?filesize/i.test(stderr))return '文件超过本机下载上限（1 GB）';
  return '无法取得授权格式，可能是平台变化、来源限制或网络问题；请尝试官方导出';
}
function createBridge(options={}){
  const token=options.token||crypto.randomBytes(24).toString('base64url');
  const root=options.root||fs.mkdtempSync(path.join(os.tmpdir(),'video-bridge-'));
  fs.chmodSync(root,0o700);
  const engines=options.engines||{ytDlp:availability('yt-dlp'),ffmpeg:ffmpegAvailable()};
  const spawnImpl=options.spawnImpl||spawn;
  const jobs=new Map();
  let active=null,port=options.port||3001,closing=false;
  const localOrigin=()=>`http://127.0.0.1:${port}`;
  const hosts=()=>new Set([`127.0.0.1:${port}`,`localhost:${port}`]);
  const allowedOrigins=()=>new Set([localOrigin(),`http://localhost:${port}`]);
  function view(j){return {id:j.id,platform:j.platform,status:j.status,progress:j.progress,message:j.message,name:j.name||null,size:j.size||null,downloadUrl:j.status==='ready'?`${localOrigin()}/files/${j.id}/${j.ticket}`:null}}
  function clean(j){try{fs.rmSync(j.dir,{recursive:true,force:true})}catch{}}
  function finish(j,state,message){j.status=state;j.message=message;j.updated=Date.now();if(state!=='ready')clean(j)}
  function stop(j,why='cancelled'){
    if(!ACTIVE.has(j.status))return;
    if(j.child){j.stopState=why;
      try{if(process.platform!=='win32'&&j.child.pid&&!options.spawnImpl)process.kill(-j.child.pid,'SIGTERM');else if(process.platform==='win32'&&j.child.pid&&!options.spawnImpl)spawn('taskkill',['/pid',String(j.child.pid),'/t','/f'],{stdio:'ignore',windowsHide:true});else j.child.kill('SIGTERM')}catch{}
      const t=setTimeout(()=>{try{if(process.platform!=='win32'&&j.child.pid&&!options.spawnImpl)process.kill(-j.child.pid,'SIGKILL');else j.child.kill('SIGKILL')}catch{}},3000);t.unref();return;
    }
    finish(j,why==='cancelled'?'cancelled':'error',why==='cancelled'?'已取消':'文件超过资源限制或超时');
  }
  function usage(){let size=0;for(const j of jobs.values()){try{for(const n of fs.readdirSync(j.dir)){const stat=fs.lstatSync(path.join(j.dir,n));if(stat.isFile())size+=stat.size}}catch{}}return size}
  function sweep(){const now=Date.now();for(const [id,j] of jobs){if(ACTIVE.has(j.status)){if(j===active&&(now-j.started>20*60*1000||usage()>LIMIT))stop(j,'limit')}else if(!j.streams&&now-j.updated>TTL){clean(j);jobs.delete(id)}}pump()}
  const timer=setInterval(sweep,2000);timer.unref();
  function pump(){
    if(active||closing)return;
    const j=[...jobs.values()].find(x=>x.status==='queued');if(!j)return;
    active=j;j.status='preparing';j.progress=0;j.message='正在读取可用的授权清晰度';j.started=Date.now();
    let stderr='',stdout='',ended=false;
    const done=(code,err)=>{
      if(ended)return;ended=true;
      if(j.stopState)finish(j,j.stopState==='cancelled'?'cancelled':'error',j.stopState==='cancelled'?'已取消':'文件超过资源限制或超时');
      else if(err||code!==0)finish(j,'error',err?'本机 yt-dlp 无法启动，请检查安装':cleanError(stderr,j.audio));
      else{
        try{
          const names=fs.readdirSync(j.dir).filter(n=>/^video\.(mp4|webm|mkv|mov|m4v|ogv)$/i.test(n));
          if(names.length!==1)throw Error('没有生成可识别的完整视频文件');
          const file=path.join(j.dir,names[0]),st=fs.lstatSync(file);
          if(!st.isFile()||!st.size||st.size>LIMIT)throw Error('文件无效或超过本机资源上限');
          j.file=file;j.size=st.size;j.name=safeName(`${j.platform}_${new Date().toISOString().replace(/[-:T.]/g,'').slice(0,14)}_${j.id.slice(0,6)}${path.extname(file)}`);j.ticket=crypto.randomBytes(24).toString('base64url');j.progress=100;finish(j,'ready','视频文件已生成，可保存');
        }catch(e){finish(j,'error',e.message)}
      }
      // Clear child reference before making the next job active.
      j.child=null;active=null;pump();
    };
    try{
      const child=spawnImpl('yt-dlp',downloadArgs(j),{cwd:j.dir,shell:false,windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});
      j.child=child;
      const progressLine=(line)=>{if(j.stopState)return;const m=line.match(/PROGRESS\s+(\d+(?:\.\d+)?)%/);if(m){j.status='downloading';j.progress=Math.max(j.progress,Math.min(98,Number(m[1])));j.message='正在下载媒体流'}else if(/Merging formats|Merger/i.test(line)){j.status='merging';j.message='正在合并已授权音视频';j.progress=99}};
      child.stdout.on('data',b=>{stdout+=String(b);const lines=stdout.split(/\r?\n/);stdout=lines.pop().slice(-2000);lines.forEach(progressLine)});
      child.stderr.on('data',b=>{stderr=(stderr+String(b)).slice(-16384)});
      child.on('error',e=>done(1,e));child.on('close',code=>{if(stdout)progressLine(stdout);done(code)});
    }catch(e){done(1,e)}
  }
  function json(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body))}
  async function readJson(req){
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw Error('仅支持 JSON 请求');
    let raw='',bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>8192)throw Error('请求过大');raw+=chunk}
    const obj=JSON.parse(raw);if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error('无效请求');return obj
  }
  const server=http.createServer(async(req,res)=>{
    const origin=req.headers.origin||'';
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"frame-ancestors 'none'");res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');
    if(!hosts().has(req.headers.host))return json(res,403,{error:'拒绝非回环地址'});
    if(origin&&!allowedOrigins().has(origin))return json(res,403,{error:'拒绝未授权来源'});
    if(origin){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');if(req.headers['access-control-request-private-network']==='true')res.setHeader('Access-Control-Allow-Private-Network','true')}
    if(req.method==='OPTIONS'){res.writeHead(204);return res.end()}
    let p;try{p=new URL(req.url,localOrigin()).pathname}catch{return json(res,400,{error:'无效请求'})}
    if(req.method==='GET'&&['/','/index.html','/core.js','/app.js','/style.css','/sample.mp4'].includes(p)){
      const name=p==='/'?'index.html':p.slice(1);
      try{const b=await fsp.readFile(path.join(__dirname,'public',name));res.writeHead(200,{'Content-Type':MIME[path.extname(name)]||'application/octet-stream','Content-Length':b.length});return res.end(b)}catch{return json(res,404,{error:'文件不存在'})}
    }
    const fileMatch=p.match(/^\/files\/([a-f0-9-]{36})\/([A-Za-z0-9_-]{32})$/);
    if(req.method==='GET'&&fileMatch){
      const j=jobs.get(fileMatch[1]);if(!j||j.status!=='ready'||!timingEqual(fileMatch[2],j.ticket))return json(res,404,{error:'文件不存在或访问凭据已过期'});
      try{
        const st=fs.statSync(j.file);j.streams=(j.streams||0)+1;j.updated=Date.now();
        res.writeHead(200,{'Content-Type':MIME[path.extname(j.file)]||'application/octet-stream','Content-Length':st.size,'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(j.name)});
        const stream=fs.createReadStream(j.file);stream.on('error',()=>res.destroy());let ended=false;const end=()=>{if(ended)return;ended=true;j.streams--;j.updated=Date.now();stream.destroy()};res.on('close',end);stream.pipe(res);return;
      }catch{return json(res,404,{error:'文件已过期'})}
    }
    if(!p.startsWith('/api/v2/'))return json(res,404,{error:'接口不存在，请更新网页和本机引擎'});
    if(req.method==='GET'&&p==='/api/v2/health')return json(res,200,{service:'local-video-bridge',version:VERSION,paired:false,engines});
    // The original local website is same-origin. Give that page an ephemeral
    // session automatically, without permitting a cross-origin page to read it.
    if(req.method==='POST'&&p==='/api/v2/local-session'){
      const expected='http://'+req.headers.host,site=req.headers['sec-fetch-site'];
      if(origin!==expected||req.headers['x-video-session']!=='1'||(site&&site!=='same-origin'))return json(res,403,{error:'仅本机同源页面可建立会话'});
      return json(res,200,{service:'local-video-bridge',version:VERSION,token,engines});
    }

    if(!timingEqual(req.headers.authorization,'Bearer '+token))return json(res,401,{error:'下载会话已失效'});
    if(req.method==='GET'&&p==='/api/v2/status')return json(res,200,{service:'local-video-bridge',version:VERSION,paired:true,engines,queue:[...jobs.values()].map(view)});
    if(req.method==='POST'&&p==='/api/v2/jobs'){
      try{
        const input=await readJson(req);
        if(input.requested!==true||typeof input.audio!=='boolean')throw Error('无效下载请求');
        if(!engines.ytDlp)throw Error('未安装 yt-dlp，按网页的本机引擎说明安装后重启');
        if(input.audio&&!engines.ffmpeg)throw Error('合并原声需要 FFmpeg');
        const transport=input.transport||'native';if(!['native','ffmpeg'].includes(transport))throw Error('不支持的下载模式');if(transport==='ffmpeg'&&!engines.ffmpeg)throw Error('兼容模式需要 FFmpeg');if(transport==='ffmpeg'&&!input.audio)throw Error('兼容模式可能读取混合音轨；无原声授权时请选择自动下载。');
        const item=classify(input.url);if(item.kind!=='platform')throw Error('本机引擎仅接受已识别平台的视频详情链接，直接文件可使用浏览器模式');
        const quality=input.quality||'best';formatSelector(quality,input.audio);
        sweep();if(jobs.size>=MAX_FILES||usage()>LIMIT)throw Error('本机队列已满，请取消旧任务或等待文件过期');
        const dupe=[...jobs.values()].find(j=>j.url===item.url&&j.quality===quality&&j.audio===input.audio&&j.transport===transport&&(ACTIVE.has(j.status)||j.status==='ready'));if(dupe)return json(res,200,view(dupe));
        const id=crypto.randomUUID(),dir=path.join(root,id);fs.mkdirSync(dir,{mode:0o700});
        const j={id,dir,url:item.url,platform:item.platform,quality,audio:input.audio,transport,status:'queued',message:'加入下载队列',progress:0,updated:Date.now()};
        jobs.set(id,j);pump();return json(res,202,view(j));
      }catch(e){return json(res,400,{error:e.message||'无效请求'})}
    }
    const match=p.match(/^\/api\/v2\/jobs\/([a-f0-9-]{36})(\/cancel)?$/);
    if(match){const j=jobs.get(match[1]);if(!j)return json(res,404,{error:'任务不存在或已过期'});
      if(req.method==='GET'&&!match[2])return json(res,200,view(j));
      if(req.method==='POST'&&match[2]){stop(j);return json(res,200,view(j))}
    }
    return json(res,404,{error:'接口不存在'});
  });
  server.requestTimeout=10000; server.headersTimeout=10000;
  return {server,token,engines,root,listen:(n=port)=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(n,'127.0.0.1',()=>{port=server.address().port;resolve(port)})}),
    close:async()=>{closing=true;clearInterval(timer);for(const j of jobs.values())stop(j);if(server.listening)await new Promise(resolve=>server.close(resolve));if(!active)fs.rmSync(root,{recursive:true,force:true});else{const t=setInterval(()=>{if(!active){clearInterval(t);fs.rmSync(root,{recursive:true,force:true})}},200);t.unref()}}};
}
if(require.main===module){
  const bridge=createBridge();bridge.listen().then(port=>{console.log(`视频下载器 v${VERSION} · http://127.0.0.1:${port}/\n直接打开上述本机网页即可使用，无需配对。\nyt-dlp: ${bridge.engines.ytDlp?'已安装':'未安装'} · FFmpeg: ${bridge.engines.ffmpeg?'已安装':'未安装'}\n仅监听本机；停止请按 Ctrl+C。`)},err=>{console.error('无法监听本机端口：'+err.message);process.exitCode=1});
  for(const sig of ['SIGINT','SIGTERM'])process.once(sig,async()=>{await bridge.close();process.exitCode=0});
}
module.exports={createBridge,downloadArgs,cleanError};
