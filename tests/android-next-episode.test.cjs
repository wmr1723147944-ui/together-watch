const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const next = vm.runInNewContext(fs.readFileSync(path.join(__dirname,
    '../android-app/app/src/main/assets/next-episode.js'), 'utf8'), {URL});
const origin = 'https://watchtogethernow.cloud';
const program = {source:'kanju', item:'drama:hd', episode:'ep-xyz'};
const link = (episode, label, p=program) => ({
    href:origin+'/discover/play/'+p.source+'/'+encodeURIComponent(p.item)+'/'+episode,
    textContent:label
});
function catalogue(rows, opts={}) {
    const more={hidden:!opts.more,click(){ rows.push(...opts.more); this.hidden=true; }};
    const list={querySelectorAll:()=>rows, querySelector:()=>opts.retry || null};
    const controls={discoveryEpisodes:list,discoveryEpisodeFilter:{value:opts.filter || ''},discoveryEpisodeMore:more};
    return {location:new URL(origin+'/discover'),getElementById:id=>controls[id]};
}
test('星辰影视：前后集留在同一路线，不跳到另一条同集线路',()=>{
    const p={source:'xingchen',item:'9129',episode:'2-2'};
    const rows=['1-1','1-3','2-3','2-2','2-1'].map(id=>link(id,'正片',p));
    assert.equal(next(catalogue(rows),origin,p,false,1),rows[2].href);
    assert.equal(next(catalogue(rows),origin,p,false,-1),rows[4].href);
});
test('看剧 AI：按集数而非倒序列表位置或不透明 ID 选择',()=>{
    const correct=link('ep-abc','原站选集 · 第13集');
    const doc=catalogue([correct,link('ep-xyz','原站选集 · 第12集 · 正在看'),link('ep-zzz','原站选集 · 第11集')]);
    assert.equal(next(doc,origin,program,false),correct.href);
});
test('原站仅呈现一页时，两端边界都不能当作全剧首尾；中文百位可相邻',()=>{
    const current=link('ep-xyz','第一百零四集'),other=link('ep-next','第一百零五集');
    const d=catalogue([current]);d.getElementById('discoveryEpisodes').getAttribute=()=>'loaded_page';
    for(const direction of [-1,1])assert.equal(next(d,origin,program,false,direction),'incomplete');
    assert.equal(next(catalogue([other,current]),origin,program,false),other.href);
    assert.notEqual(next(catalogue([link('ep-xyz','第一百四集'),other]),origin,program,false),other.href);
});

test('第四集下一集是第五集，即使目录第一项为最后一集',()=>{
    const p={...program,episode:'ep-id4'};
    const rows=Array.from({length:30},(_,n)=>link('ep-id'+(30-n),'原站选集 · 第'+(30-n)+'集',p));
    assert.equal(next(catalogue(rows),origin,p,false),link('ep-id5','',p).href);
});
test('相同片名不同条目、外部地址或损坏的链接均不能冒充下一集',()=>{
    const current=link('ep-xyz','12'), good=link('ep-abc','13');
    const doc=catalogue([current,link('ep-wrong','13',{...program,item:'other'}),
        {...good,href:'https://example.org'+new URL(good.href).pathname}, {...good,href:good.href+'?token=private'},
        {...good,href:good.href+'/%'}, {...good,href:good.href.replace('ep-abc','%FF')},good]);
    assert.equal(next(doc,origin,program,false),good.href);
});
test('当前线路结束时，不能切到另一线路或回到第一集',()=>{
    const p={source:'pkavi',item:'99',episode:'1-2'};
    const doc=catalogue([link('1-1','正片',p),link('1-2','正片',p),link('2-3','正片',p)]);
    assert.equal(next(doc,origin,p,false),'end');
});
test('存在缺集、集数重复或筛选条件时，不猜测下一集',()=>{
    const a=link('ep-xyz','第2集'), b=link('ep-foo','第3集');
    assert.equal(next(catalogue([a,link('ep-gap','第5集')]),origin,program,false),'ambiguous');
    assert.equal(next(catalogue([a,b,link('ep-alt','第3集')]),origin,program,false),'ambiguous');
    assert.equal(next(catalogue([a,b],{filter:'3'}),origin,program,false),'missing');
    assert.equal(next(catalogue([b]),origin,program,false),'missing');
});
test('分页处可展开更多集；不会改动原搜索页的分页',()=>{
    const a=link('ep-xyz','100'), b=link('ep-abc','101');
    const doc=catalogue([a],{more:[b]});
    assert.equal(next(doc,origin,program,false),'missing');
    assert.equal(next(doc,origin,program,true),'more');
    assert.equal(next(doc,origin,program,true),b.href);
});
test('未取得目录时区分正在加载与需要手动重试',()=>{
    assert.equal(next(catalogue([]),origin,program,true),'waiting');
    assert.equal(next(catalogue([],{retry:true}),origin,program,true),'missing');
});

const previous=(doc,p=program,expand=false)=>next(doc,origin,p,expand,-1);
test('上一集按当前线路的编号向前，不重播当前集；正序和倒序一致',()=>{
    const p={source:'pkavi',item:'99',episode:'1-5'};
    const rows=[link('1-4','第4集',p),link('1-5','第5集 · 正在看',p),link('1-6','第6集',p),link('2-4','第4集',p)];
    for(const order of [rows,[...rows].reverse()])assert.equal(previous(catalogue(order),p),rows[0].href);
});
test('上一集只用已确认的相邻集：首集、缺集、重复集号、其他线路都不跳',()=>{
    const current=link('ep-xyz','第1集');
    assert.equal(previous(catalogue([current,link('ep-end','第30集')])),'start');
    const fifth=link('ep-xyz','第5集');
    assert.equal(previous(catalogue([fifth,link('ep-3','第3集')])),'ambiguous');
    assert.equal(previous(catalogue([fifth,link('ep-x','第4集'),link('ep-y','第4集')])),'ambiguous');
    const p={source:'pkavi',item:'99',episode:'1-5'};
    assert.ok(!previous(catalogue([link('1-5','正片',p),link('2-4','正片',p)]),p).startsWith('https:'));
});
test('上一集支持不透明编号、中文集号和抽屉翻页，不猜选集链接',()=>{
    const old=link('ep-opaque','原站选集 · 第四集'),current=link('ep-xyz','原站选集 · 第五集');
    const doc=catalogue([current],{more:[old]});
    assert.equal(previous(doc),'missing');
    assert.equal(previous(doc,program,true),'more');
    assert.equal(previous(doc,program,true),old.href);
    assert.equal(previous(catalogue([current,old],{filter:'四'})),'missing');
});
