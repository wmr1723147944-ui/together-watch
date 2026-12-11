// Run with Electron (not node --test): check both desktop and mobile shader variants.
'use strict';
const {app,BrowserWindow}=require('electron'),path=require('node:path');
app.whenReady().then(async()=>{
    const win=new BrowserWindow({show:false,webPreferences:{sandbox:true}});
    await win.loadURL('about:blank');
    try {
        for(const mode of ['efficiency','quality','ultra']){
            const graph=require(path.join('../ui/enhancement',mode+'.json'));
            for(const packed of [false,true]){
                const passed=await win.webContents.executeJavaScript(`(()=>{try{
                    const gl=window.gl ||= document.createElement('canvas').getContext('webgl2');
                    return ${JSON.stringify(graph.passes.map(p=>p.fragment))}.map((source,i)=>{
                        const shader=gl.createShader(gl.FRAGMENT_SHADER);
                        gl.shaderSource(shader,(${packed}?'#define PACKED_FEATURES\\n':'')+source);
                        gl.compileShader(shader);
                        const ok=gl.getShaderParameter(shader,gl.COMPILE_STATUS),error=gl.getShaderInfoLog(shader);
                        gl.deleteShader(shader);if(!ok)throw Error('pass '+i+': '+error);
                        return true;
                    }).length;
                }catch(e){return String(e)}})()`);
                if(typeof passed!=='number')throw Error(mode+' '+passed);
                console.log(mode,packed?'packed':'float',passed,'GPU passes compiled');
            }
        }app.exit(0);
    }catch(error){console.error(error);app.exit(1);}
}).catch(e=>{console.error(e);app.exit(1);});
