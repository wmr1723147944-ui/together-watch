'use strict';
const {contextBridge,ipcRenderer}=require('electron');
// Only the packaged player gets this single-purpose bridge. No URL, room
// capability, source-site cookie, or arbitrary shell action crosses it.
if(location.href==='tw-app://desktop/player.html') {
    contextBridge.exposeInMainWorld('twPlayer',Object.freeze({episodes:()=>ipcRenderer.invoke('desktop:player-control','episodes'),
        toggleFullscreen:()=>ipcRenderer.invoke('desktop:player-control','fullscreen'),
        fit:()=>ipcRenderer.invoke('desktop:player-control','fit'),
        getEnhancement:()=>ipcRenderer.invoke('desktop:player-enhancement'),
        setEnhancement:mode=>ipcRenderer.invoke('desktop:player-enhancement',mode)}));
}
