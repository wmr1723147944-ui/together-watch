/* Canvas overlay only: text never becomes markup; no network or native bridge. */
(() => {
    if (window.__twDanmakuOverlay) return;
    let video=null,canvas=null,frame=0,packet=null;
    function hide() { if(canvas)canvas.remove();canvas=null;cancelAnimationFrame(frame);frame=0; }
    function draw() {
        frame=0;
        if(!video?.isConnected || !packet?.enabled || !packet.items.length){hide();return;}
        const full=document.fullscreenElement;
        // Browsers do not allow children over native video-only fullscreen.
        const parent=full && full!==video ? full : document.body;
        if(!canvas){canvas=document.createElement('canvas');canvas.setAttribute('aria-hidden','true');canvas.style.cssText='position:fixed!important;pointer-events:none!important;z-index:2147483647!important;';}
        canvas.setAttribute('data-tw-overlay',video.getAttribute('data-tw-inline')||'');
        if(canvas.parentNode!==parent)parent.appendChild(canvas);
        const rect=video.getBoundingClientRect();
        let width=rect.width,height=rect.height,left=rect.left,top=rect.top;
        if(video.videoWidth && video.videoHeight && getComputedStyle(video).objectFit!=='cover'){
            const scale=Math.min(width/video.videoWidth,height/video.videoHeight);
            const w=video.videoWidth*scale,h=video.videoHeight*scale;
            left+=(width-w)/2;top+=(height-h)/2;width=w;height=h;
        }
        const ratio=Math.min(2,window.devicePixelRatio||1);
        canvas.style.left=left+'px';canvas.style.top=top+'px';canvas.style.width=width+'px';canvas.style.height=height+'px';
        if(canvas.width!==Math.round(width*ratio))canvas.width=Math.round(width*ratio);
        if(canvas.height!==Math.round(height*ratio))canvas.height=Math.round(height*ratio);
        const ctx=canvas.getContext('2d');if(!ctx)return;
        ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,width,height);
        const band=height*(packet.area??50)/100;
        const size=Math.min(band/1.35,Math.max(9,(packet.size??22)*Math.min(1,height/308)));
        if(size<=0){frame=requestAnimationFrame(draw);return;}
        const rows=Math.max(1,Math.min(12,Math.floor(band/(size*1.35))));
        ctx.font=`600 ${size}px system-ui,sans-serif`;ctx.textBaseline='middle';ctx.globalAlpha=packet.opacity??.85;
        ctx.lineWidth=Math.min(3,size*.15);ctx.strokeStyle='#000b';ctx.lineJoin='round';
        // On a short viewport give friends the last visible lines, not a clipped lane.
        let used=0;
        for(const friends of [true,false])for(const item of packet.items){
            if((item.kind==='room')!==friends)continue;
            const age=video.currentTime-item.time;if(age<0||age>=8)continue;
            const lane=friends && item.lane>=rows?Math.max(0,rows-1-(11-item.lane)%2):item.lane;
            if(lane>=rows || used&(1<<lane))continue;
            used|=1<<lane;
            const text=item.text,tw=ctx.measureText(text).width,x=width-(width+tw)*age/8,y=(lane+.5)*band/rows;
            ctx.fillStyle=item.kind==='room'?'#9feaff':'#fff';ctx.strokeText(text,x,y);ctx.fillText(text,x,y);}
        frame=requestAnimationFrame(draw);
    }
    window.__twDanmakuOverlay={set(target,data){video=target;packet=data;if(!data?.enabled){hide();return;}if(!frame)draw();},clear(){packet=null;hide();}};
})();
