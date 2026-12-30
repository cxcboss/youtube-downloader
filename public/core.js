/* Shared, deterministic URL and format rules. No network or rendering. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.VideoRules=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const VIDEO_EXT=/\.(mp4|webm|mov|m4v|mkv|ogv)$/i;
  const PLATFORMS={
    douyin:{name:'抖音',official:'https://creator.douyin.com/',guide:'本人作品可通过创作者中心或 App 的保存本地选项导出；没有保存入口时，请勿规避权限。'},
    x:{name:'X / Twitter',official:'https://help.x.com/en/using-x/x-videos',guide:'查看视频菜单是否有下载选项（取决于作者设置、账户及平台条件）。'},
    tiktok:{name:'TikTok',official:'https://support.tiktok.com/en/using-tiktok/exploring-videos/video-downloads',guide:'打开分享菜单 → Save video（仅创作者允许下载时显示）。'},
    youtube:{name:'YouTube',official:'https://studio.youtube.com/',guide:'本人上传的视频可从 YouTube Studio 内容列表下载；平台限制的内容请使用官方离线功能或联系权利人。'},
    bilibili:{name:'哔哩哔哩',official:'https://member.bilibili.com/',guide:'本人稿件优先通过创作中心或本地原片管理；App 离线缓存不是可跨设备导出的文件。'}
  };
  function classify(value,localOrigin=''){
    if(typeof value!=='string'||value.length>4096)throw new Error('链接长度无效');
    let u;try{u=new URL(value)}catch{throw new Error('请输入完整的 HTTPS 视频链接')}
    const platformHost=/^(?:(?:www\.|m\.|mobile\.)?(?:youtube\.com|douyin\.com|tiktok\.com|bilibili\.com|x\.com|twitter\.com)|youtu\.be|v\.douyin\.com|vm\.tiktok\.com|vt\.tiktok\.com|b23\.tv)$/i;
    if(u.username||u.password||u.port&&u.protocol==='https:')throw new Error('不支持带账户凭据或非标准端口的链接');
    // The original YouTube tool also accepted legacy HTTP links; upgrade only known platform hosts.
    if(u.protocol==='http:'&&!u.port&&platformHost.test(u.hostname))u.protocol='https:';
    if(u.protocol!=='https:'&&!(localOrigin&&u.origin===localOrigin&&/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(localOrigin)))throw new Error('仅支持 HTTPS 及本页面的本机测试文件');
    const h=u.hostname.toLowerCase(),p=u.pathname;
    let platform='';
    if((['www.douyin.com','douyin.com'].includes(h)&&/^\/(video|share\/video)\/\d+\/?$/.test(p))||(h==='v.douyin.com'&&/^\/[A-Za-z0-9_-]+\/?$/.test(p)))platform='douyin';
    else if(['x.com','www.x.com','twitter.com','www.twitter.com','mobile.twitter.com'].includes(h)&&/^\/[A-Za-z0-9_]+\/status\/\d+(?:\/video\/\d+)?\/?$/.test(p))platform='x';
    else if((['www.tiktok.com','tiktok.com','m.tiktok.com'].includes(h)&&/^\/(?:@[\w.%-]+\/video\/\d+|t\/[A-Za-z0-9_-]+)\/?$/.test(p))||(['vm.tiktok.com','vt.tiktok.com'].includes(h)&&/^\/[A-Za-z0-9_-]+\/?$/.test(p)))platform='tiktok';
    else if((['www.youtube.com','youtube.com','m.youtube.com'].includes(h)&&((p==='/watch'&&/^[A-Za-z0-9_-]{11}$/.test(u.searchParams.get('v')||''))||/^\/(shorts|live)\/[A-Za-z0-9_-]{11}\/?$/.test(p)))||(h==='youtu.be'&&/^\/[A-Za-z0-9_-]{11}\/?$/.test(p)))platform='youtube';
    else if((['www.bilibili.com','bilibili.com','m.bilibili.com'].includes(h)&&/^\/video\/(?:BV[A-Za-z0-9]+|av\d+)\/?$/.test(p))||(h==='b23.tv'&&/^\/[A-Za-z0-9_-]+\/?$/.test(p)))platform='bilibili';
    if(platform){u.hash='';if(platform==='youtube'){const id=h==='youtu.be'?p.split('/')[1]:p==='/watch'?u.searchParams.get('v'):p.split('/')[2];u=new URL('https://www.youtube.com/watch?v='+id);}else{
      // Strip sharing/tracking queries, preserve Bilibili selected segment only.
      const part=platform==='bilibili'?u.searchParams.get('p'):null;u.search='';if(part&&/^\d{1,4}$/.test(part))u.searchParams.set('p',part);
    }return {kind:'platform',platform,url:u.href,name:PLATFORMS[platform].name};}
    if(!VIDEO_EXT.test(p))throw new Error('未识别到受支持的视频详情页或直接视频文件');
    if(!localOrigin||u.origin!==localOrigin){
      // Never turn this website into a local-network or credentialed fetch helper.
      if(h==='localhost'||h.includes(':')||/^\d+(?:\.\d+){0,3}$/.test(h)||!h.includes('.')||/\.(local|internal|localhost|home|lan|test|invalid)$/.test(h))throw new Error('不支持内网或本机链接');
    }
    u.hash='';return{kind:'direct',platform:'direct',url:u.href,name:'直接视频文件',ext:p.match(VIDEO_EXT)[1].toLowerCase()};
  }
  function splitLinks(value,localOrigin=''){
    const input=String(value||'');
    if(input.length>40000)return{items:[],errors:[{raw:'输入过长',message:'每批最多 10 个链接'}],duplicates:0};
    const fullPattern=/https?:\/\/[^\s<>"'，。！？；、（）\[\]【】]+/gi;
    const full=[...input.matchAll(fullPattern)].map(m=>({value:m[0],index:m.index}));
    // Mask full links before looking for a bare platform link, so a nested query or
    // a hostile hostname containing youtube.com is never treated as a separate URL.
    const masked=input.replace(fullPattern,m=>' '.repeat(m.length));
    const barePattern=/(?:^|[\s，。！？；、（【(])((?:(?:www\.|m\.|mobile\.)?(?:youtube\.com|douyin\.com|tiktok\.com|bilibili\.com|x\.com|twitter\.com)|youtu\.be|v\.douyin\.com|vm\.tiktok\.com|vt\.tiktok\.com|b23\.tv)\/[^\s<>"'，。！？；、（）\[\]【】]+)/gi;
    const bare=[...masked.matchAll(barePattern)].map(m=>({value:'https://'+m[1],index:m.index+m[0].length-m[1].length}));
    const candidates=[...full,...bare].sort((a,b)=>a.index-b.index).map(m=>m.value);
    const items=[],errors=[],seen=new Set();let duplicates=0;
    if(!candidates.length&&input.trim())errors.push({raw:input.slice(0,120),message:'没有找到 HTTPS 链接'});
    for(const c of candidates){const raw=c.replace(/[),.;!?]+$/,'');
      try{const item=classify(raw,localOrigin);if(seen.has(item.url)){duplicates++;continue}seen.add(item.url);if(items.length>=10)throw new Error('每批最多 10 个链接');items.push(item)}
      catch(e){errors.push({raw:raw.slice(0,100),message:e.message})}
    }
    return {items,errors,duplicates};
  }
  function formatSelector(quality='best',audio=false){
    if(!['best','2160','1440','1080','720','480','360'].includes(String(quality)))throw new Error('无效画质');
    const bound=quality==='best'?'':('[height<='+quality+']');
    // Never fall back to a combined stream in silent mode.
    return audio?'bestvideo'+bound+'+bestaudio/best'+bound:'bestvideo[acodec=none]'+bound;
  }
  function safeName(value,fallback='video.mp4'){
    const n=String(value||'').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').replace(/^\.+|[. ]+$/g,'').slice(0,160);
    return n||fallback;
  }
  return{PLATFORMS,classify,splitLinks,formatSelector,safeName};
});
