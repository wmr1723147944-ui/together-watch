/* Both ends run inside the video WebView. A direct embedded player can
 * attest to ONE selected video. The parent never receives a media URL;
 * the app must match the digest to its own current document's requests. */
(function installFrameEvidence(install,scan) {
    const supported=/^https:\/\/(?:www\.xingchenys\.com|www\.pkavi\.com|www\.233dm\.com|www\.cupfox\.in|yhdmoe\.com|huarw\.com|video\.blender\.org)$/;
    const excluded=/(^|\.)(iqiyi\.com|youku\.com|qq\.com|mgtv\.com|bilibili\.com|youtube\.com|youtu\.be|netflix\.com|disneyplus\.com|douyin\.com|kuaishou\.com)\.?$/i;
    if (location.protocol!=='https:' || excluded.test(location.hostname)) return;
    if (window!==top) {
        const owner=location.ancestorOrigins?.[0];
        if (parent!==top || !supported.test(owner)) return;
        install();
        if (location.origin===owner || !crypto.subtle) return;
        let last=-Infinity;
        window.addEventListener('message', async e=>{
            if (e.source!==parent || e.origin!==owner || e.data?.type!=='tw:current-video'
                || !/^[a-f0-9]{32}$/.test(e.data.salt) || !e.ports[0] || performance.now()-last<150) return;
            last=performance.now();
            const port=e.ports[0];
            try {
                const data=scan();
                if (data.protectedVideo) {port.postMessage({protectedVideo:true});return;}
                const rows=data.candidates.filter(c=>c.featureSize && c.visible && c.attached && c.duration>=120);
                if (data.longFormPlayers!==1 || rows.length!==1) return;
                const {url,position,duration,mime}=rows[0];
                const u=new URL(url); u.hash='';
                if (u.protocol!=='https:' || u.username || u.password || excluded.test(u.hostname)) return;
                const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(e.data.salt+u.href));
                const hash=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
                port.postMessage({hash,position,duration,hls:mime==='application/x-mpegURL'});
            } catch (_) { /* Unsupported players stay in their own page. */ }
            finally { port.close(); }
        });
        return;
    }
    if (/^https:\/\/(?:www\.)?kanju\.ai$/.test(location.origin)) {install();return;}
    if (!supported.test(location.origin)) return;
    install();
    const records=new WeakMap();
    window.__twFrameEvidence=frame=>{
        const rect=frame.getBoundingClientRect();
        if (rect.width<240 || rect.height<130 || frame.checkVisibility?.({opacityProperty:true,visibilityProperty:true})===false) return;
        const u=new URL(frame.src);
        if (u.protocol!=='https:' || u.origin===location.origin || excluded.test(u.hostname) || u.username || u.password) return;
        let record=records.get(frame);
        if (!record || record.src!==frame.src) {
            const salt=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
            record={src:frame.src,salt,issued:-Infinity};
            records.set(frame,record);
            frame.addEventListener('load',()=>records.delete(frame),{once:true});
        }
        const now=performance.now();
        if (now-record.issued>=300) {
            record.issued=now;
            const channel=new MessageChannel(),port=channel.port1;
            const timer=setTimeout(()=>port.close(),1100);
            port.onmessage=({data})=>{
                clearTimeout(timer);port.close();
                if (record.issued!==now || !data) return;
                record.result={hash:data.hash,position:data.position,duration:data.duration,hls:data.hls,
                    protectedVideo:data.protectedVideo===true,salt:record.salt,at:now};
            };
            frame.contentWindow.postMessage({type:'tw:current-video',salt:record.salt},u.origin,[channel.port2]);
        }
        const row=record.result;
        if (row && now-row.at<2600) return row;
    };
})
