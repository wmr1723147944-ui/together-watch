'use strict';
// Local layouts only. Never contact a provider or interact with a real challenge.
const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const focus=fs.readFileSync(path.resolve(__dirname,'../src/verification-focus.js'),'utf8');
app.setPath('userData',path.join(app.getPath('temp'),'tw-verification-layout-'+process.pid));

async function checkLayout(win,width,height) {
    win.setContentSize(width,height);
    const wc=win.webContents;
    const js=expression=>wc.executeJavaScript(expression);
    const apply=enabled=>js('('+focus+')('+enabled+')');
    const visible=selector=>js('!!document.querySelector('+JSON.stringify(selector)+')?.getClientRects().length');
    const layout=async(title,body)=>{
        const html='<!doctype html><meta charset="utf-8"><title>'+title+'</title><style>'+
            '.ad-banner{position:fixed;inset:0;z-index:20;background:black}</style><body>'+
            '<header>推荐</header>'+body+'<div class="ad-banner">广告</div></body>';
        await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
        await apply(true);
    };

    // 233dm uses a DIV and an input button, without a form or text field.
    const panel='<div class="mx-mac_msg_jump"><h1 class="msg_jump_tit">验证</h1>'+
        '<div class="form"><div class="jump item"><input type="button" class="verify_submit btnverify" value="验证"></div></div></div>';
    await layout('系统安全验证',panel+'<aside><input type="button" class="verify_submit" value="刷新验证"></aside>');
    assert.equal(await visible('header'),false,'standalone verification must not leave navigation visible');
    assert.equal(await visible('aside input'),true,'separate verification action stays visible');
    assert.equal(await js(`(()=>{const button=document.querySelector('.btnverify'),r=button.getBoundingClientRect();
        return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===button})()`),true,'button is not covered');
    await apply(false);
    assert.equal(await visible('.ad-banner'),true);

    // A security check can start with just a status panel and no input.
    const check='<div class="main-wrapper"><div class="main-content"><h1>检查中</h1></div></div>'+
        '<div class="footer"><div id="ray-id">诊断信息</div><a>隐私</a></div>';
    await layout('请稍候…',check+'<div><div class="ads"><iframe></iframe></div></div>');
    assert.equal(await visible('header'),false);
    assert.equal(await visible('.ads iframe'),false);
    assert.equal(await visible('.footer a'),true,'verification provider notices are preserved');
    await js('document.querySelector(".main-content").insertAdjacentHTML("beforeend",\'<iframe title="验证滑块"></iframe>\')');
    await apply(true);
    assert.equal(await visible('.main-content iframe'),true);
    await js('document.title="目录";document.querySelector(".main-wrapper").remove()');
    await apply(true);
    assert.equal(await visible('header'),true,'restore original layout when verification finishes');
    await layout('普通搜索',check);
    assert.equal(await visible('header'),true,'generic wrappers alone do not trigger compact view');
    await layout('系统安全验证','<input type="text" name="verify"><div>未知结构</div>');
    assert.equal(await visible('header'),true,'never isolate a lone input');
    console.log('PASS verification focus '+width+'x'+height);
}
app.whenReady().then(async()=>{
    const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
    try {
        await checkLayout(win,390,844);
        await checkLayout(win,1000,740);
    } finally {win.destroy();}
}).then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1)});
