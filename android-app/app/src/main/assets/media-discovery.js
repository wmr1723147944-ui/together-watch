/* Returns data to evaluateJavascript; exposes no Android methods to the page. */
(function discoverMedia() {
    const candidates = new Map();
    const visited = new Set();
    let protectedVideo = false;
    let longFormPlayers = 0;
    let playingPreview = false;
    const playerSources=[];
    const players=[];
    const embedded=[];
    let visiblePlayers=0, opaquePlayers=0, readyBlobPlayers=0, inaccessibleFrames=0;
    let waitingStart=false,decodedFeature=false;
    function add(raw, active = false, position = 0, duration = 0, visible = false, base = location.href, attached=false, mime='') {
        try {
            if (!raw || typeof raw !== 'string') return;
            const url = new URL(raw, base);
            if (url.protocol !== 'https:' || url.username || url.password) return;
            const leaf=url.pathname.split('/').pop();
            // A decoded, visible <video>'s own currentSrc is media evidence;
            // a similarly named request, inactive <source> or poster is not.
            // Kanju CDN examples include both opaque IDs and a ".image" alias
            // on a stream the browser has actually decoded as a long video.
            const confirmed=!!(attached && visible && duration>0 && leaf && (mime==='application/x-mpegURL' || !leaf.includes('.') || /\.image$/i.test(leaf)));
            if (!confirmed && !/\.(mp4|m4v|webm|m3u8|mpd)$/i.test(url.pathname)) return;
            const prior = candidates.get(url.href);
            if (!prior || active || visible) candidates.set(url.href, { url: url.href, active, position, duration, visible, confirmed, mime, attached });
        } catch (_) { }
    }
    function scan(root, depth = 0) {
        if (!root || visited.has(root) || depth > 5) return;
        visited.add(root);
        for (const video of root.querySelectorAll('video')) {
            if (!video.__twEncryptionWatch && video.addEventListener) {
                video.__twEncryptionWatch = true;
                video.addEventListener('encrypted', () => { video.__twEncrypted = true; });
            }
            if (video.mediaKeys || video.__twEncrypted) { protectedVideo = true; continue; }
            const rect = video.getBoundingClientRect();
            const visible = rect.width >= 240 && rect.height >= 130 && !video.ended && !video.error
                && !video.closest?.('[data-ad="true"],[data-advertisement],.video-ad,.preroll,.vjs-ad-playing,.ima-ad-container')
                && video.checkVisibility?.({opacityProperty:true,visibilityProperty:true})!==false;
            if(visible)visiblePlayers++;
            const active = visible && video.readyState >= 1 && !video.paused;
            const decoded=video.readyState>=2 && video.videoWidth>0 && !!video.currentSrc && !video.srcObject;
            const short=video.duration>30 && video.duration<120 && active && decoded && !video.loop
                && video.currentTime>0 && video.currentTime<video.duration;
            const feature=visible && video.readyState>=1 && Number.isFinite(video.duration) && (video.duration>=120 || short);
            if(visible && video.paused && !video.currentTime && (!decoded || !feature))waitingStart=true;
            if(feature && decoded)decodedFeature=true;
            if(feature)longFormPlayers++;
            else if(active)playingPreview=true;
            const base=video.ownerDocument?.baseURI || location.href;
            const sources=Array.from(video.querySelectorAll('source[src]'));
            const attached=video.currentSrc || video.src || (sources.length===1 ? sources[0].src : '');
            const urls=new Set();
            if(feature){
                if(attached)playerSources.push(attached);
                players.push({active, attached, urls, area:rect.width*rect.height, position:video.currentTime,
                    short,decoded});
            }
            const record=(raw,bound,mime='')=>{
                add(raw,active,video.currentTime || 0,Number.isFinite(video.duration)?video.duration:0,visible && video.readyState>=1,base,bound,mime);
                try {
                    const url=new URL(raw,base).href,c=candidates.get(url);
                    if(c && visible && video.readyState>=1){
                        urls.add(url);c.referrerPolicy=video.getAttribute?.('referrerpolicy') || '';
                        c.featureSize=true;c.feature=feature;c.decoded=decoded;
                        c.progressive=bound && !mime && raw===video.currentSrc && video.readyState>=2 && video.videoWidth>0;
                    }
                } catch (_) { }
            };
            record(attached,!!video.currentSrc && !video.srcObject);
            if (String(attached).startsWith('blob:')) {
                if(visible)opaquePlayers++;
                if(feature)readyBlobPlayers++;
                // A blob is not playable outside this WebView. Only trust a
                // manifest from an HLS instance attached to this exact video.
                try {
                    const win=video.ownerDocument?.defaultView;
                    if (win?.__twMediaBindings?.read) {
                        for (const binding of win.__twMediaBindings.read(video)) record(binding.url,true,binding.mime);
                    } else for (const hls of [video.hls,win?.hls,win?.dp?.plugins?.hls]) {
                        if (hls?.media===video && hls.mediaSource?.readyState!=='closed' && typeof hls.url==='string') record(hls.url,true,'application/x-mpegURL');
                    }
                } catch (_) { }
            }
            if (visible && video.readyState===0 && video.preload==='none' && attached && !video.__twMetadataRequested) {
                // Request metadata, not playback: never autoplay the hidden site.
                video.__twMetadataRequested=true;
                video.preload='metadata';
            }
            for (const source of sources) add(source.src,false,0,0,false,base);
        }
        for (const frame of root.querySelectorAll('iframe')) {
            try {
                const box=frame.getBoundingClientRect?.();
                if((box && (box.width<240 || box.height<130)) || frame.checkVisibility?.({opacityProperty:true,visibilityProperty:true})===false)continue;
                if(frame.contentDocument)scan(frame.contentDocument, depth + 1);
                else {
                    inaccessibleFrames++;
                    if (depth===0 && inaccessibleFrames<=12) {
                        const row=root.defaultView?.__twFrameEvidence?.(frame);
                        if (row?.protectedVideo) protectedVideo=true;
                        else if (row && /^[0-9a-f]{64}$/.test(row.hash) && /^[0-9a-f]{32}$/.test(row.salt) &&
                            Number.isFinite(row.duration) && (row.duration>=120 || (row.short && row.duration>30 && row.position>0)) && row.duration<=604800 &&
                            Number.isFinite(row.position) && row.position>=0 && row.position<=row.duration) embedded.push(row);
                    }
                }
            } catch (_) { inaccessibleFrames++; }
        }
        for (const element of Array.from(root.querySelectorAll('*')).slice(0, 3000)) {
            if (element.shadowRoot) scan(element.shadowRoot, depth + 1);
        }
    }
    scan(document);
    // Only collapse competing players when the decoded feature is provable.
    // Retain ambiguity for two active full-size videos or a paused previous episode.
    if (!protectedVideo && players.length>1) {
        const playing=players.filter(p=>p.active);
        const feature=playing[0];
        if(playing.length===1 && !feature.short && feature.decoded && feature.position>0 && feature.urls.size===1 &&
            players.every(p=>p===feature || (!p.active && p.position===0 && p.area<=feature.area))) {
            for(const p of players)for(const url of p.urls)if(!feature.urls.has(url))candidates.delete(url);
            longFormPlayers=1;
            playerSources.splice(0,playerSources.length,feature.attached);
            readyBlobPlayers=String(feature.attached).startsWith('blob:')?1:0;
        }
    }
    if (!protectedVideo && embedded.length===1 && (!players.length || players.every(p=>!p.active && p.position===0) && embedded[0].duration>=120 && embedded[0].position>0)) {
        for(const p of players)for(const url of p.urls)candidates.delete(url);
        const {hash,salt,position,duration,hls,progressive,active,decoded,at}=embedded[0];
        const id='tw-frame:'+hash;
        candidates.set(id,{url:id,salt,frameSample:at,position,duration,visible:true,attached:true,confirmed:true,feature:true,
            active:active===true,decoded:decoded===true,progressive:progressive===true,mime:hls===true?'application/x-mpegURL':''});
        playerSources.splice(0,playerSources.length,id);longFormPlayers=1;readyBlobPlayers=0;
    } else longFormPlayers+=embedded.length;
    // A full-size teaser is running while the next episode is only preloaded.
    // Do not select that idle player before the actual feature starts.
    if(playingPreview && !embedded.length && players.length && players.every(p=>!p.active && !p.position)){
        longFormPlayers=0;readyBlobPlayers=0;playerSources.length=0;
        for(const p of players)for(const url of p.urls)candidates.delete(url);
    }
    for (const entry of performance.getEntriesByType('resource').slice(-200)) add(entry.name);
    // Never mix recognized protected playback with a captured network URL.
    const all=Array.from(candidates.values());
    const playerUrls=all.filter(c=>c.visible);
    return { protectedVideo, longFormPlayers, visiblePlayers, opaquePlayers, readyBlobPlayers, inaccessibleFrames,
        waitingStart, decodedFeature:decodedFeature && players.length===1 && !embedded.length && !protectedVideo,
        playerSources:protectedVideo?[]:playerSources, candidates: protectedVideo ? [] : playerUrls.concat(all.filter(c=>!c.visible).reverse()).slice(0,24) };
})()
