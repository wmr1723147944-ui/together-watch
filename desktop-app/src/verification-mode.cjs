'use strict';

const {app,dialog,Menu,Tray}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const policy=require('./policy.cjs');
const choice=fs.readFileSync(path.join(__dirname,'verification-choice.js'),'utf8');

// Store a boolean only. The source's own tab and cookies stay in Chromium.
function verificationMode(win,server,{park,reopen,smoke=false}) {
    const file=path.join(app.getPath('userData'),'keep-verification.txt');
    let enabled=false,parked=false,quitting=false,asking=false,tray=null;
    if(!smoke)try {enabled=fs.readFileSync(file,'utf8').trim()==='on';}catch{}
    function render(wc) {
        if(wc.isDestroyed() || !policy.isDiscoveryUrl(wc.getURL(),server))return;
        wc.executeJavaScript(choice+'('+JSON.stringify(server)+','+enabled+')').catch(()=>{});
    }
    async function confirm(wc) {
        if(asking || parked || quitting || wc.isDestroyed() || !policy.isDiscoveryUrl(wc.getURL(),server))return;
        asking=true;
        try {
            const result=await dialog.showMessageBox(win,{
                type:'question',title:'一起看 · 保留验证',message:enabled?'关闭保留验证？':'开启保留验证？',
                detail:'开启后，点 × 会离开房间、停止视频和语音，软件留在系统托盘，保留找片时的验证窗口。右键托盘图标可彻底退出。\n\n仅建议在个人电脑上开启。彻底退出或原站验证过期后，可能需要重新验证。',
                buttons:[enabled?'关闭保留':'开启保留','取消'],defaultId:1,cancelId:1
            });
            if(result.response!==0 || parked || quitting || win.isDestroyed() || wc.isDestroyed())return;
            if(!smoke)fs.writeFileSync(file,enabled?'off':'on','utf8');
            enabled=!enabled;
            render(wc);
        } catch {
            if(!win.isDestroyed())dialog.showErrorBox('一起看','设置未保存，请检查本机存储是否可用。');
        } finally {asking=false;}
    }
    function restore() {
        if(quitting || win.isDestroyed())return;
        if(parked) {
            parked=false;
            tray?.destroy();tray=null;
            reopen();
        }
        if(!smoke){if(win.isMinimized())win.restore();win.show();win.focus();}
    }
    function quit() {quitting=true;win.close();}
    function onClose(event) {
        if(!enabled || quitting)return false;
        if(!parked) {
            try {
                if(!smoke) {
                    tray=new Tray(path.join(__dirname,'../assets/app.ico'));
                    tray.setToolTip('一起看 · 正在保留验证');
                    tray.setContextMenu(Menu.buildFromTemplate([
                        {label:'打开一起看',click:restore},{type:'separator'},{label:'彻底退出',click:quit}
                    ]));
                    tray.on('click',restore);
                }
            } catch {
                // Never leave the user without a way back into the app.
                tray?.destroy();tray=null;return false;
            }
            parked=true;
            win.hide();
            park();
        }
        event.preventDefault();
        return true;
    }
    const markQuitting=()=>{quitting=true;};
    app.on('before-quit',markQuitting);
    app.on('second-instance',restore);
    win.on('closed',()=>{
        app.removeListener('before-quit',markQuitting);
        app.removeListener('second-instance',restore);
        tray?.destroy();tray=null;
    });
    return {render,confirm,onClose,restore,quit,get parked(){return parked;}};
}
module.exports={verificationMode};
