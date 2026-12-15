'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=name=>fs.readFileSync('android-app/app/src/main/assets/'+name+'.js','utf8');
const setup=read('frame-evidence'),guard=read('episode-media-guard'),discover=read('media-discovery');

function embedded(delay){
    let now=0,load,reply={hash:'a'.repeat(64),position:30,duration:1430,hls:true};
    const messages=[],program={source:'xingchen',item:'1',episode:'1-2'};
    const window={TogetherWatchCatalogAdapters:{historyContext:()=>({program})}};
    const frame={src:'https://video.example/feature',getBoundingClientRect:()=>({width:640,height:360}),
        addEventListener:(name,fn)=>{load=fn;},contentWindow:{postMessage(m,o,ports){
            messages.push({at:now+delay,port:ports[0]});
        }}};
    const promo={currentSrc:'https://cdn.example/ad.mp4',readyState:4,currentTime:1,paused:false,duration:135,
        getBoundingClientRect:()=>({width:160,height:90}),querySelectorAll:()=>[]};
    const ctx=vm.createContext({window,top:window,location:new URL('https://www.xingchenys.com/watch/1-1-2/'),
        URL,crypto:require('node:crypto').webcrypto,Date:{now:()=>now},performance:{now:()=>now,getEntriesByType:()=>[]},
        MessageChannel:class{constructor(){this.port1=this.port2={close(){}};}},setTimeout(){},clearTimeout(){},
        document:{defaultView:window,querySelectorAll:q=>q==='iframe'?[frame]:q==='video'?[promo]:[]}});
    vm.runInContext(setup+'(()=>{},()=>{})',ctx);
    vm.runInContext(guard,ctx);
    return {reload:()=>load(),reply:r=>{reply=r;},read(t){
        while(messages.length && messages[0].at<=t){
            const m=messages.shift();now=m.at;m.port.onmessage({data:reply});
        }
        now=t;
        return window.__twEpisodeMediaGuard.read(program,()=>vm.runInContext(discover,ctx));
    }};
}

test('Android: a delayed reply survives rechecks, never selecting the 135s corner promo',()=>{
    for(const delay of [50,290,350,600,900,1250,1500,1750]){
        const h=embedded(delay);
        let hits=0,confirmed=false;
        for(let t=0;t<18000;t+=1300){
            const c=h.read(t).candidates[0];
            if(!c){hits=0;continue;}
            assert.match(c.url,/^tw-frame:/);
            if(++hits<2)continue;
            for(let n=0;n<9;n++){
                const next=h.read(t+160+n*230).candidates[0];
                if(!next)break;
                if(next.url===c.url && next.salt===c.salt && next.frameSample>c.frameSample){confirmed=true;break;}
            }
            break;
        }
        assert.ok(confirmed,'delay '+delay);
    }
});
test('Android: reload, empty, expired or encrypted reports invalidate earlier evidence',()=>{
    for(const change of [h=>h.reload(),h=>h.reply(null),h=>h.reply({protectedVideo:true})]){
        const h=embedded(600);
        for(let t=0;t<=3900;t+=1300)h.read(t);
        change(h);
        assert.equal(h.read(4550).candidates.length,0);
    }
    const slow=embedded(1900);
    slow.read(0);assert.equal(slow.read(2000).longFormPlayers,0);
});
