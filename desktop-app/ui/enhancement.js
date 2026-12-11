'use strict';
// Display only: the original <video> remains the sole media clock and owns all controls.
(() => {
    const video = document.getElementById('video'), canvas = document.getElementById('enhanced');
    const menu = document.getElementById('enhancement'), hint = document.getElementById('enhancement-status');
    const vertex = 'attribute vec2 xy; varying vec2 uv; void main(){uv=xy*.5+.5;gl_Position=vec4(xy,0.,1.);}';
    let generation = 0, frame = 0, pipeline = null, model = null, didChoose = false;
    const graphs = new Map();
    const compare=document.getElementById('compare');
    function peek(original){document.body.classList.toggle('compare-original',original && !compare.disabled);}
    compare.onpointerdown=e=>{if(e.button!==0 || !e.isPrimary)return;e.preventDefault();compare.setPointerCapture(e.pointerId);peek(true);};
    compare.onpointerup=compare.onpointercancel=compare.onlostpointercapture=compare.onblur=()=>peek(false);
    compare.onkeydown=e=>{if(e.key===' ' || e.key==='Enter'){e.preventDefault();peek(true);}};
    compare.onkeyup=e=>{if(e.key===' ' || e.key==='Enter'){e.preventDefault();peek(false);}};
    window.addEventListener('blur',()=>peek(false));
    document.addEventListener('visibilitychange',()=>{if(document.hidden)peek(false);});
    function reset() {
        peek(false);compare.disabled=true;
        if (frame) video.cancelVideoFrameCallback(frame);
        frame = 0;
        document.body.classList.remove('enhanced');
        pipeline?.dispose(); pipeline = null;
        canvas.width = canvas.height = 1;
    }
    function stop(message) { ++generation; reset(); hint.textContent = message; }
    function makePipeline(graph, w, h) {
        const gl = canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false});
        if (!gl) throw Error('此设备不支持 WebGL 2');
        const packed=!gl.getExtension('EXT_color_buffer_float') || graph.slots*w*h*8>160*1024*1024;
        if (Math.max(w,h)*2 > gl.getParameter(gl.MAX_TEXTURE_SIZE)
            || graph.slots*w*h*4 > 160*1024*1024 || w*h>2073600) throw Error('此分辨率超出本机增强预算');
        const owned = [];
        const take = (item,release) => {if(!item)throw Error('显存不足');owned.push(()=>release.call(gl,item));return item;};
        const dispose = () => {gl.useProgram(null);gl.bindFramebuffer(gl.FRAMEBUFFER,null);while(owned.length)owned.pop()();};
        try {
            const compile = (type,source) => {
                const s=take(gl.createShader(type),gl.deleteShader); gl.shaderSource(s,source); gl.compileShader(s);
                if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error('显卡无法编译增强模型');
                return s;
            };
            const vs=compile(gl.VERTEX_SHADER,vertex), buffer=take(gl.createBuffer(),gl.deleteBuffer);
            gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
            gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
            const texture = feature => {
                const t=take(gl.createTexture(),gl.deleteTexture); gl.bindTexture(gl.TEXTURE_2D,t);
                for (const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
                for (const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,k,feature?gl.NEAREST:gl.LINEAR);
                const fp=feature && !packed;
                gl.texImage2D(gl.TEXTURE_2D,0,fp?gl.RGBA16F:gl.RGBA,w,h,0,gl.RGBA,fp?gl.HALF_FLOAT:gl.UNSIGNED_BYTE,null);
                return t;
            };
            const input=texture(false), features=Array.from({length:graph.slots},(_,i)=>texture(i!==graph.colorSlot));
            const fb=features.map(t=>{
                const f=take(gl.createFramebuffer(),gl.deleteFramebuffer);gl.bindFramebuffer(gl.FRAMEBUFFER,f);
                gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);
                if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('显存或渲染格式不支持');
                return f;
            });
            const programs=graph.passes.map(pass=>{
                const p=take(gl.createProgram(),gl.deleteProgram);gl.attachShader(p,vs);gl.attachShader(p,compile(gl.FRAGMENT_SHADER,(packed?'#define PACKED_FEATURES\n':'')+pass.fragment));
                gl.bindAttribLocation(p,0,'xy');gl.linkProgram(p);
                if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('显卡不支持这个档位');
                gl.useProgram(p);gl.uniform2f(gl.getUniformLocation(p,'srcSize'),w,h);
                pass.inputs.forEach((_,i)=>gl.uniform1i(gl.getUniformLocation(p,'t'+i),i));
                return {p,inputs:pass.inputs.map(i=>i<0?input:features[i]),target:fb[pass.output] || null};
            });
            canvas.width=w*2; canvas.height=h*2;
            gl.disable(gl.DITHER);
            if(gl.getError()!==gl.NO_ERROR)throw Error('显存不足');
            return {w,h,dispose,draw(){
                gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,input);
                gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
                gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,video);
                gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
                for(const pass of programs) {
                    gl.useProgram(pass.p);gl.bindFramebuffer(gl.FRAMEBUFFER,pass.target);
                    gl.viewport(0,0,pass.target?w:w*2,pass.target?h:h*2);
                    pass.inputs.forEach((t,i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);});
                    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
                }
            }};
        } catch(e) {dispose();throw e;}
    }
    function paint() {
        if(!model || menu.value==='off')return;
        try {
            if(video.readyState>=2 && video.videoWidth && video.videoHeight) {
                if(!pipeline || pipeline.w!==video.videoWidth || pipeline.h!==video.videoHeight) {
                    reset();pipeline=makePipeline(model,video.videoWidth,video.videoHeight);
                }
                pipeline.draw(); document.body.classList.add('enhanced'); compare.disabled=false;hint.textContent='';
            }
            if(!frame)frame=video.requestVideoFrameCallback(()=>{frame=0;paint();});
        } catch(e) {model=null;stop('已显示原画：'+(e.name==='SecurityError'?'画面不可读取':e.message));}
    }
    async function select(mode) {
        const id=++generation;reset();model=null;hint.textContent='';
        if(!['efficiency','quality','ultra'].includes(mode)){menu.value='off';return;}
        menu.value=mode;
        try {
            if(!graphs.has(mode)){
                const r=await fetch('enhancement/'+mode+'.json');if(!r.ok)throw Error();
                graphs.set(mode,await r.json());
            }
            if(id!==generation)return;
            model=graphs.get(mode);paint();
        } catch {if(id===generation)stop('增强模型不可用，已显示原画');}
    }
    menu.onchange=()=>{didChoose=true;const mode=menu.value;select(mode);window.twPlayer?.setEnhancement(mode).catch(()=>{});};
    window.twPlayer?.getEnhancement().then(mode=>{if(!didChoose)select(mode);}).catch(()=>{});
    video.addEventListener('emptied',reset);
    video.addEventListener('loadeddata',()=>select(menu.value));
    video.addEventListener('seeked',paint);
    canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();model=null;stop('图形设备中断，已显示原画');});
    canvas.addEventListener('webglcontextrestored',()=>select(menu.value));
    window.addEventListener('pagehide',()=>{model=null;stop('');});
})();
