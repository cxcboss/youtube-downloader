const test=require('node:test'),assert=require('node:assert/strict');
const {classify,splitLinks,formatSelector,safeName}=require('../public/core.js');
test('recognizes five platforms and short/long forms without trackers',()=>{
 const examples=[
 ['https://v.douyin.com/MD47gieBKx4/','douyin'],
 ['https://www.douyin.com/video/7723241825796645609?share=1','douyin'],
 ['https://x.com/test/status/1234567?s=19','x'],
 ['https://twitter.com/test/status/1234567','x'],
 ['https://vm.tiktok.com/ABCdef/','tiktok'],
 ['https://www.tiktok.com/@example/video/12345678','tiktok'],
 ['https://youtu.be/dQw4w9WgXcQ?t=20','youtube'],
 ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=xyz','youtube'],
 ['https://www.youtube.com/shorts/dQw4w9WgXcQ','youtube'],
 ['https://b23.tv/Test123','bilibili'],
 ['https://www.bilibili.com/video/BV1abc012345?p=2&foo=bar','bilibili']
 ];
 for(const [url,p] of examples)assert.equal(classify(url).platform,p,url);
 assert.equal(classify(examples[6][0]).url,'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
 assert.equal(classify(examples[10][0]).url,'https://www.bilibili.com/video/BV1abc012345?p=2')
});
test('share text, canonical deduplication, invalid URL and per-batch cap',()=>{
 const out=splitLinks('复制打开抖音 https://v.douyin.com/Abc123/ ： 5pm\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ。https://youtu.be/dQw4w9WgXcQ\nhttps://unknown.example/page');
 assert.equal(out.items.length,2);assert.equal(out.duplicates,1);assert.equal(out.errors.length,1);
 const many=splitLinks(Array.from({length:12},(_,i)=>'https://v.douyin.com/Abc'+i).join('\n'));
 assert.equal(many.items.length,10);assert.equal(many.errors.length,2)
});
test('blocks private, non-video, arbitrary path, credentials and unsafe scheme',()=>{
 for(const url of ['file:///etc/passwd','javascript:alert(1)','https://localhost/video.mp4','https://127.0.0.1/video.mp4','https://192.168.1.22/video.mp4','https://[::1]/video.mp4','https://router.local/video.mp4','https://www.youtube.com@evil.example/watch?v=dQw4w9WgXcQ','https://www.youtube.com/redirect?q=http://localhost','https://www.youtube.com.evil.com/watch?v=dQw4w9WgXcQ','https://example.com/test.m3u8','https://example.com/test.mp3','https://example.com/file.mp4/../../','https://evil.example:8443/file.mp4','https://u:p@evil.example/file.mp4','http://example.com/file.mp4'])assert.throws(()=>classify(url),url);
 assert.equal(classify('https://cdn.example.org/media/clip.mp4?sig=abc').url,'https://cdn.example.org/media/clip.mp4?sig=abc');
 assert.equal(classify('http://127.0.0.1:3001/sample.mp4','http://127.0.0.1:3001').kind,'direct');
});
test('silent format never chooses multiplexed audio; resolution bounded',()=>{
 assert.equal(formatSelector(),'bestvideo[acodec=none]');
 assert.equal(formatSelector('1080',true),'bestvideo[height<=1080]+bestaudio/best[height<=1080]');
 assert.throws(()=>formatSelector('best;rm'));
 assert.equal(safeName('../evil.mp4'),'_evil.mp4')
});

test('preserves original schemeless and HTTP YouTube input without matching embedded hostile links',()=>{
 const r=splitLinks(`youtu.be/dQw4w9WgXcQ
http://youtube.com/watch?v=dQw4w9WgXcQ
抖音 v.douyin.com/Example/`);
 assert.equal(r.items.length,2);assert.equal(r.duplicates,1);
 assert.equal(r.items[0].url,'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
 const bad=splitLinks('https://evil.example/?q=youtube.com/watch?v=dQw4w9WgXcQ evil.example/youtu.be/dQw4w9WgXcQ');
 assert.equal(bad.items.length,0);
});
