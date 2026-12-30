const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
const {createBridge,downloadArgs}=require('../server.js');
const fixture=path.join(__dirname,'../public/sample.mp4');
const token='abcdefghijklmnopqrstuvwx12345678';
const delay=n=>new Promise(r=>setTimeout(r,n));
const synthetic='https://www.youtube.com/watch?v=dQw4w9WgXcQ';
// The fake subprocess never contacts any external video service. It writes the original silent fixture.
function engineFactory({hold=false,fail=false}={}){
 return (cmd,args,opts)=>{
   assert.equal(cmd,'yt-dlp');assert.equal(opts.shell,false);assert.ok(args.includes('--ignore-config'));assert.ok(args.includes('--no-cookies-from-browser'));assert.equal(args.at(-2),'--');
   const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();
   let timer;child.kill=()=>{clearTimeout(timer);setImmediate(()=>child.emit('close',1))};
   timer=setTimeout(()=>{
     if(fail){child.stderr.write('ERROR: Sign in to confirm you are not a bot');child.emit('close',1);return}
     child.stdout.write('PROGRESS 35.0%\n');
     fs.copyFileSync(fixture,path.join(opts.cwd,'video.mp4'));child.stdout.write('PROGRESS 100%\n');child.emit('close',0)
   },hold?1500:20);return child
 }
}
async function bridge(t,options={}){
 const b=createBridge({token,engines:{ytDlp:true,ffmpeg:true},spawnImpl:engineFactory(options)}),p=await b.listen(0);
 t.after(()=>b.close());const url='http://127.0.0.1:'+p;
 const req=(endpoint,opts={})=>fetch(url+endpoint,{...opts,headers:{Origin:url,Authorization:'Bearer '+token,...opts.headers}});
 const post=(input)=>req('/api/v2/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
 return {b,url,req,post};
}
test('fixed command arguments, no shell interpolation or client-controlled paths',()=>{
 const args=downloadArgs({quality:'best',audio:false,url:synthetic,dir:'/tmp/safe'});
 assert.ok(args.includes('bestvideo[acodec=none]'));
 assert.ok(args.includes('/tmp/safe/video.%(ext)s'));
 assert.ok(args.includes('--no-cookies'));assert.ok(args.includes('mp4/mkv'));assert.equal(args.at(-1),synthetic);
 const compatible=downloadArgs({quality:'best',audio:true,transport:'ffmpeg',url:synthetic,dir:'/tmp/safe'});assert.equal(compatible[compatible.indexOf('--downloader')+1],'ffmpeg')
 assert.throws(()=>downloadArgs({quality:'$(touch /tmp/x)',audio:false,url:synthetic,dir:'/tmp/safe'}))
});
test('origin, pairing and POST controls reject CSRF, private and unsupported inputs',async t=>{
 const {url,req,post}=await bridge(t);
 assert.equal((await fetch(url+'/api/v2/status')).status,401);
 assert.equal((await fetch(url+'/api/v2/health',{headers:{Origin:'https://evil.example'}})).status,403);
 assert.equal((await req('/api/download?url=x')).status,404);
 assert.equal((await post({url:synthetic,quality:'best',audio:false,requested:false})).status,400);
 assert.equal((await post({url:synthetic,quality:'best',audio:false,transport:'ffmpeg',requested:true})).status,400);
 assert.equal((await post({url:'https://127.0.0.1/video.mp4',quality:'best',audio:false,requested:true})).status,400);
 assert.equal((await post({url:synthetic+';touch /tmp/evil',quality:'best',audio:false,requested:true})).status,400);
 assert.equal((await req('/api/v2/jobs/../../etc/passwd')).status,404);
 assert.equal((await req('/api/v2/jobs',{method:'POST',body:'x'})).status,400)
});
test('real file serving: ready only after file exists, ticket and repeat save, no audio fetched',async t=>{
 const {post,req,url}=await bridge(t);
 const response=await post({url:synthetic,quality:'best',audio:false,requested:true});assert.equal(response.status,202);
 let job=await response.json();assert.equal(job.status,'preparing');assert.equal(job.downloadUrl,null);
 for(let i=0;i<30&&job.status!=='ready';i++){await delay(25);job=await(await req('/api/v2/jobs/'+job.id)).json()}
 assert.equal(job.status,'ready');assert.equal(job.progress,100);assert.ok(job.size>0);
 assert.equal((await fetch(url+'/files/'+job.id+'/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx')).status,404);
 for(let k=0;k<2;k++){const r=await fetch(job.downloadUrl);assert.equal(r.status,200);assert.match(r.headers.get('Content-Disposition'),/attachment/);assert.deepEqual(Buffer.from(await r.arrayBuffer()),fs.readFileSync(fixture))}
 const dupe=await post({url:synthetic,quality:'best',audio:false,requested:true});assert.equal(dupe.status,200);assert.equal((await dupe.json()).id,job.id)
});
test('queued and active job cancellation',async t=>{
 const {post,req}=await bridge(t,{hold:true});const one=await(await post({url:synthetic,quality:'best',audio:false,requested:true})).json();
 const two=await(await post({url:'https://v.douyin.com/Example/',quality:'best',audio:false,requested:true})).json();assert.equal(two.status,'queued');
 await req('/api/v2/jobs/'+two.id+'/cancel',{method:'POST'});
 await req('/api/v2/jobs/'+one.id+'/cancel',{method:'POST'});
 let j=await(await req('/api/v2/jobs/'+one.id)).json();for(let i=0;i<20&&j.status!=='cancelled';i++){await delay(30);j=await(await req('/api/v2/jobs/'+one.id)).json()}
 assert.equal(j.status,'cancelled');assert.equal((await(await req('/api/v2/jobs/'+two.id)).json()).status,'cancelled');
});
test('platform login restriction is explicit and no file offered',async t=>{
 const {post,req}=await bridge(t,{fail:true});let j=await(await post({url:synthetic,quality:'best',audio:false,requested:true})).json();
 for(let i=0;i<30&&j.status!=='error';i++){await delay(25);j=await(await req('/api/v2/jobs/'+j.id)).json()}
 assert.equal(j.status,'error');assert.match(j.message,/不会尝试绕过/);assert.equal(j.downloadUrl,null)
});

test('automatic local session only for exact same-origin browser, not public Pages or absent intent',async t=>{
 const {url,req}=await bridge(t);
 const headers={'X-Video-Session':'1','Sec-Fetch-Site':'same-origin'};
 const own=await req('/api/v2/local-session',{method:'POST',headers});
 assert.equal(own.status,200);assert.equal((await own.json()).token,token);
 for(const h of [{...headers,Origin:'https://cxcboss.github.io'},{...headers,Origin:'https://evil.example'},{...headers,'Sec-Fetch-Site':'cross-site'},{Origin:url}])assert.equal((await req('/api/v2/local-session',{method:'POST',headers:h})).status,403);
 assert.equal((await fetch(url+'/api/v2/local-session',{method:'POST',headers})).status,403);
 const ok=await req('/api/v2/status');assert.equal(ok.status,200)
});
