// Optional integration test: a pinned, separately installed danmu_api checkout.
// Use the actual request handler, ID allocator, search, local storage and comments.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {installLimits} from '../deploy/danmu-timeouts.mjs';

const project=process.cwd();
const live=process.argv.includes('--live');
const season4=process.argv.includes('--season4');
const electron=createRequire(resolve('desktop-app/package.json'))('electron');
const checkout=resolve(process.argv[2], 'danmu_api');
const source=name=>import(pathToFileURL(join(checkout,name)));
await mkdir('.review-artifacts',{recursive:true});
process.chdir(await mkdtemp(resolve('.review-artifacts','tw-local-danmu-')));
const {handleRequest}=await source('worker.js');
installLimits((await source('sources/registry.js')).getSourceByKey);
const {Globals}=await source('configs/globals.js');
const {saveLocalDanmu}=await source('utils/local-danmu-store.js');
const {buildLocalDanmuResourceKey}=await source('utils/local-danmu-parser.js');
const env={SOURCE_ORDER:'local',TOKEN:'test-only',LOG_LEVEL:'error',GROUP_MINUTE:'0',RATE_LIMIT_MAX_REQUESTS:'30',VOD_REQUEST_TIMEOUT:'5000'};
Globals.init(env);
Globals.deployPlatform='node';
async function seed(title,season,episode,text){
    const row={title,season,episode,year:2026,type:'tv',status:'ready'};
    await saveLocalDanmu({...row,resourceKey:buildLocalDanmuResourceKey(row),
        count:1,comments:[{p:'85,1,16777215',m:text}]});
}
await seed('集成测试影片',1,1,'公共弹幕测试');
await seed('集成测试影片',1,2,'第二集弹幕');
await seed('集成测试影片',2,1,'不同季弹幕');
await seed('测试年番',1,210,'年番测试');

const worker=path=>handleRequest(new Request('http://localhost/test-only/api/v2/'+path),env,'node','127.0.0.1');
const results=await (await worker('search/episodes?anime=测试年番&episode=210')).json();
const item=results.animes[0].episodes[0];
assert.match(item.episodeTitle,/第210集/);
const comments=await (await worker('comment/'+item.episodeId+'?format=json')).json();
assert.equal(comments.comments[0].m,'年番测试');
console.log('PASS danmu_api:',results.animes[0].animeTitle,item.episodeTitle);
const server=createServer(async(req,res)=>{
    try{
        const request=new Request('http://localhost'+req.url);
        const query=new URL(request.url).searchParams.get('anime');
        if(live && query?.replaceAll(' ','')==='斗破苍穹年番'){
            Object.assign(env,{SOURCE_ORDER:'tencent',TENCENT_CONCURRENCY:'2',DANMU_LIMIT:'2'});
        }
        if(season4 && query==='Re:从零开始的异世界生活 第四季'){
            Object.assign(env,{SOURCE_ORDER:'tencent,animeko,bahamut',TENCENT_CONCURRENCY:'2',DANMU_LIMIT:'8'});
        }
        const response=await handleRequest(request,env,'node','127.0.0.1');
        res.writeHead(response.status,{'Content-Type':'application/json'});
        res.end(await response.text());
    }catch(err){console.error(err);res.writeHead(500);res.end('{}');}
});
server.listen(0,'127.0.0.1',()=>{
    const child=spawn(electron,['--headless','--disable-gpu','desktop-app/tests/experience-smoke.cjs'],{
        cwd:project,windowsHide:true,stdio:'inherit',
        env:{...process.env,TW_TEST_DANMU_PORT:String(server.address().port),TW_TEST_DANMU_LIVE:season4?'season4':live?'1':''}
    });
    child.on('exit',code=>server.close(()=>process.exit(code??1)));
});
