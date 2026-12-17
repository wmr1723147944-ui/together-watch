/* Public comments are private to this viewer. Never emit them on the room socket. */
(function(root){
    'use strict';
    root.createRoomDanmaku=function(setRows){
        const doc=root.document,$=id=>doc.getElementById(id),matcher=root.TogetherWatchDanmakuMatch;
        const auto=$('danmakuAuto'),query=$('danmakuQuery'),picker=$('danmakuEpisode'),use=$('danmakuUse');
        const notice=value=>$('publicDanmakuStatus').textContent=value;
        let service=null,program=null,key='',metadata=null,manual=false,attempted=false,edited=false,closed=false;
        let active=null,autoEnabled=false;
        const mappingsKey=()=>service.custom?'tw_danmaku_matches_'+service.scope:'tw_danmaku_matches_v1';
        function mappings(){
            try{
                const data=JSON.parse(root.localStorage.getItem(mappingsKey()));
                if(data && typeof data==='object' && !Array.isArray(data))return data;
            }catch{}
            return {};
        }
        function remember(id,label){
            if(!key)return;
            const all=mappings();
            delete all[key];all[key]={id,label:label.slice(0,200)};
            for(const old of Object.keys(all).slice(0,-100))delete all[old];
            try{root.localStorage.setItem(mappingsKey(),JSON.stringify(all));}catch{}
        }
        function cancel(){
            active?.abort();active=null;
        }
        function clearPicker(){
            picker.replaceChildren();use.disabled=true;
            picker.hidden=use.hidden=true;
        }
        async function request(url,accept,fallback){
            cancel();
            const controller=active=new AbortController();
            const timer=root.setTimeout(()=>controller.abort(),service?.aggregate?30000:15000);
            controller.signal.addEventListener('abort',()=>root.clearTimeout(timer),{once:true});
            try{
                const response=await root.fetch(url,{signal:controller.signal,cache:'no-store'});
                const data=await response.json();
                if(closed || active!==controller)return;
                if(!response.ok)throw Error(data.error || '弹幕服务暂不可用');
                accept(data);
            }catch(e){
                if(!closed && active===controller){
                    if(fallback){fallback();return;}
                    notice(e.name==='AbortError'?'弹幕查询超时，可手动查找。':'弹幕加载失败，可手动查找，不影响播放。');
                }
            }finally{
                root.clearTimeout(timer);
                if(active===controller)active=null;
            }
        }
        const platforms=new Map([['tencent','腾讯视频'],['animeko','Animeko'],['bahamut','巴哈姆特动画疯']]);
        const describe=row=>[platforms.get(row.platform)||row.platform,row.title,row.year,row.category,row.episode].filter(Boolean).join(' · ');
        function load(id,label,save=false,rest=[]){
            const fallback=rest.length?()=>load(rest[0].id,describe(rest[0]),false,rest.slice(1)):null;
            notice('正在加载 '+label+' 的弹幕…');
            request('/api/danmaku/comments/'+encodeURIComponent(id),data=>{
                const rows=Array.isArray(data.comments)?data.comments.slice(0,10000):[];
                if(!rows.length && fallback){fallback();return;}
                setRows(rows);
                if(save && rows.length && !service.aggregate)remember(id,label);
                notice(rows.length?('已加载 '+rows.length+' 条弹幕 · '+label):label+' · 暂无弹幕，可手动查找其他版本');
            },fallback);
        }
        function search(name,target,broad=false){
            clearPicker();
            notice(target?'正在匹配 '+name+' 第'+target.number+'集…':'正在查找作品和集数…');
            const index=service.aggregate && matcher.seasonIndex(name);
            const url='/api/danmaku/search?q='+encodeURIComponent((index||name).slice(0,80))+(target&&!broad&&!index?'&episode='+target.number:'');
            request(url,data=>{
                const rows=(data.results||[]).slice(0,500).filter(row=>/^[1-9][0-9]{0,18}$/.test(row.id));
                const [match,...rest]=target?matcher.candidates(target,rows,service.aggregate):[];
                if(match){load(match.id,describe(match),false,rest);return;}
                // A provider may index the full series or a split season, not the
                // displayed episode number. Recheck the original target strictly.
                const retry=target && service.aggregate && !broad && !index && matcher.fallbackQuery(name);
                if(retry && retry!==name){search(retry,target,true);return;}
                for(const row of rows){
                    const option=doc.createElement('option');
                    option.value=row.id;option.textContent=describe(row);
                    picker.append(option);
                }
                picker.hidden=use.hidden=use.disabled=!rows.length;
                notice(rows.length?(target?'没能确认本集，请核对季度和集数后选择。':'请核对季度和集数，再加载所选弹幕。'):'当前来源没有匹配结果，可换片名再查。');
            });
        }
        function match(){
            if(!service?.available || !key || manual || attempted || closed)return;
            const saved=service.aggregate?null:mappings()[key];
            if((autoEnabled || !service.custom) && /^[1-9][0-9]{0,18}$/.test(saved?.id)){
                attempted=true;load(saved.id,saved.label);return;
            }
            if(!autoEnabled){notice('可按片名查找公共弹幕。');return;}
            if(!metadata?.query || !metadata.number){
                notice('等待确认片名和集数，也可手动查找。');return;
            }
            attempted=true;
            search(metadata.query,metadata);
        }
        function update(meta,context){
            if(!key || manual || attempted || closed)return;
            const next=matcher.identify(program,meta,context);
            if(!edited && next.query)query.value=next.query;
            metadata=next;match();
        }
        query.oninput=()=>{edited=true;};
        $('danmakuSearch').onclick=()=>{
            if(!service?.available || closed)return;
            const name=query.value.trim();
            if(name.length<2){notice('请输入至少两个字的片名');return;}
            manual=true;search(name);
        };
        use.onclick=()=>{
            if(!picker.value || closed)return;
            manual=true;load(picker.value,picker.selectedOptions[0].textContent,true);
        };
        auto.onchange=()=>{
            autoEnabled=auto.checked;
            try{root.localStorage.setItem('tw_danmaku_auto_v1',autoEnabled?'on':'off');}catch{}
            cancel();manual=attempted=edited=false;
            if(!autoEnabled){notice('已关闭自动匹配，仍可手动查找。');return;}
            clearPicker();match();
        };
        function unavailable(){
            notice(service?.custom?'弹幕服务配置有误，好友弹幕仍可用。':'尚未配置公共弹幕，好友弹幕仍可用。');
        }
        root.fetch('/api/danmaku/status',{cache:'no-store'}).then(r=>r.json()).then(data=>{
            if(closed)return;
            service=data;
            if(!service.available){unavailable();return;}
            $('danmakuSource').textContent=service.provider;
            auto.disabled=$('danmakuSearch').disabled=false;
            autoEnabled=service.custom===true;
            try{
                const value=root.localStorage.getItem('tw_danmaku_auto_v1');
                if(value!==null)autoEnabled=value==='on';
            }catch{}
            auto.checked=autoEnabled;
            notice('可按片名查找公共弹幕。');match();
        }).catch(()=>{if(!closed)notice('无法连接公共弹幕服务，好友弹幕仍可用。');});
        return {
            select(identity,value,meta){
                cancel();clearPicker();
                key=identity;program=value;metadata=null;
                manual=attempted=edited=false;
                query.value='';
                if(service?.available)notice('可按片名查找公共弹幕。');
                else if(service)unavailable();
                update(meta);
            },
            update,
            destroy(){closed=true;cancel();}
        };
    };
})(globalThis);
