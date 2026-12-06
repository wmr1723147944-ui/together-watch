'use strict';
// Opt-in visual check: set TW_PUBLIC_CATALOG_HTML to a saved public YHD
// catalogue page. The normal renderer, not an image proxy, loads its covers.
const {app, BrowserWindow}=require('electron');
const {spawn}=require('node:child_process');
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const root=path.resolve(__dirname,'../..');
let backend,win;
async function run(){
    const fixture=process.env.TW_PUBLIC_CATALOG_HTML;
    assert.ok(/\.html$/i.test(fixture) && fs.statSync(fixture).size<4_000_000,'supply one public YHD catalogue page');
    console.log('Opening local test catalogue');
    backend=spawn(process.env.TW_SMOKE_PYTHON||'python',['-u','-c',`
from pathlib import Path
import os, app as m, catalog_recommendations as feed, source_search
from werkzeug.serving import make_server
rows,_=feed.parse_page('yhdmoe','all',1,Path(os.environ['TW_PUBLIC_CATALOG_HTML']).read_text(encoding='utf-8-sig'))
names=('无职转生','进击的巨人','斗破苍穹 年番','斗罗大陆2','咒术回战','神印王座')
chosen=[r for r in rows if any(r['title']==s or r['title'].startswith(s) and s in ('无职转生','斗罗大陆2') for s in names)]
assert len(chosen)>=3
m.enabled_search_sources=lambda:[dict(source_search.PROVIDERS['yhdmoe'])]
feed.load_page=lambda source,category,page:dict(source_id=source,category=category,page=page,status='ok',results=chosen,has_more=False,next_page=None)
server=make_server('127.0.0.1',0,m.app,threaded=True)
print(server.server_port,flush=True)
server.serve_forever()`],{cwd:root,stdio:['ignore','pipe','pipe'],windowsHide:true,
        env:{...process.env,APP_ENV:'development',SECRET_KEY:'local-cover-preview'}});
    let diagnostics='';backend.stderr.on('data',b=>{diagnostics=(diagnostics+b).slice(-1200);});
    const port=await new Promise((resolve,reject)=>{
        backend.stdout.once('data',b=>resolve(Number(b.toString().trim())));
        backend.once('exit',()=>reject(Error('local server stopped: '+diagnostics)));
        backend.once('error',reject);
    });assert.ok(port>0 && port<=65535);
    win=new BrowserWindow({width:360,height:780,useContentSize:true,show:false,webPreferences:{
        offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,partition:'poster-preview-'+process.pid}});
    const wc=win.webContents,js=s=>wc.executeJavaScript(s);
    console.log('Rendering mobile catalogue');
    await win.loadURL('http://127.0.0.1:'+port+'/discover');
    win.setContentSize(1080,2340);
    wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:360,height:780,deviceScaleFactor:3,mobile:true});
    await delay(250);
    const viewport=await js('({w:innerWidth,h:innerHeight,dpr:devicePixelRatio})');
    console.log('viewport',viewport);
    assert.equal(viewport.w,360);assert.equal(viewport.h,780);assert.equal(viewport.dpr,3);
    const metrics=()=>js(`[...document.querySelectorAll('#catalogFeedGrid .catalog-feed-film')].map(card=>{
        const box=card.querySelector('.catalog-film-poster'), img=box.querySelector('img[data-loading="false"]');
        const r=box.getBoundingClientRect();
        return {title:card.querySelector('.catalog-title').textContent,box:r.width/r.height,src:img?.currentSrc,
            w:img?.naturalWidth,h:img?.naturalHeight,fit:img && getComputedStyle(img).objectFit};
    })`);
    let result=[];
    for(let i=0;i<50;i++){result=await metrics();if(result.length>=3)break;await delay(200);}
    // The app intentionally defers off-screen artwork. Scroll each row into
    // view just as on a handset before asserting its decoded size.
    for(let i=0;i<result.length;i+=2){
        await js(`document.querySelectorAll('#catalogFeedGrid .catalog-feed-film')[${i}].scrollIntoView({block:'center'})`);
        for(let j=0;j<45;j++){result=await metrics();if(result.slice(i,i+2).every(r=>r.w))break;await delay(250);}
    }
    console.log(JSON.stringify(result));
    assert.ok(result.length>=3);
    for(const r of result){
        assert.match(r.src||'',/^https:\/\/yhdmoe\.com\/static\/img0?\/poster\//,r.title);
        assert.ok(Math.abs(r.box-r.w/r.h)<.015,r.title+' frame fits the complete cover');
        assert.equal(r.fit,'scale-down');
    }
    await js(`window.scrollTo(0,scrollY+document.querySelector('#catalogFeedGrid').getBoundingClientRect().top-document.querySelector('.site-nav-catalog').offsetHeight-document.querySelector('.catalog-channel-bar').offsetHeight-6)`);
    await delay(300);
    const {data}=await wc.debugger.sendCommand('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    const directory=path.join(root,'.review-artifacts','handset-full-covers');
    fs.mkdirSync(directory,{recursive:true});
    const png=Buffer.from(data,'base64');
    assert.equal(png.readUInt32BE(16),1080);assert.equal(png.readUInt32BE(20),2340);
    fs.writeFileSync(path.join(directory,'recommendations-1080.png'),png);
    console.log('Saved mobile feed preview');
    // A legacy record storing just poster_s must upgrade without a migration.
    await js(`(()=>{
        const h=TogetherWatchHistory.store,p={source:'yhdmoe',item:'20220001',episode:'EP210'};
        h.remember(p,{title:'斗破苍穹 年番',label:'第210集',poster:'https://yhdmoe.com/static/img/poster_s/345781.jpg'});
        h.record(p,{ready:true,time:848,duration:1290});
        window.dispatchEvent(new Event('tw-history-change'));
        const next=[...document.querySelectorAll('.programme-choice')].find(b=>b.getAttribute('aria-label').includes('斗罗大陆2'));
        next?.click();window.scrollTo(0,0);
    })()`);
    for(let j=0;j<50;j++){
        if(await js("document.querySelector('#continueWatchingList img[data-loading=false]')?.naturalWidth>=500 && document.querySelector('#catalogHeroWash:not([hidden])')?.naturalWidth>0"))break;
        await delay(200);
    }
    const actual=await js(`(()=>{
        const s=document.querySelector('#continueWatching'),i=s.querySelector('img[data-loading=false]');
        return [i?.naturalWidth,i?.naturalHeight,s.querySelector('progress')?.value,s.querySelector('a')?.pathname,
            s.getBoundingClientRect().top>=document.querySelector('.catalog-spotlight').getBoundingClientRect().bottom,
            document.querySelector('#catalogHeroWash:not([hidden])')?.currentSrc===document.querySelector('#catalogHeroImage img[data-loading=false]')?.currentSrc];
    })()`);
    assert.deepEqual(actual,[512,731,848,'/discover/play/yhdmoe/20220001/EP210',true,true]);
    const home=await wc.debugger.sendCommand('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync(path.join(directory,'history-feature-1080.png'),Buffer.from(home.data,'base64'));
}
app.whenReady().then(run).then(()=>0,err=>{console.error(err);return 1;}).then(code=>{
    win?.destroy(); backend?.kill(); app.exit(code);
});
