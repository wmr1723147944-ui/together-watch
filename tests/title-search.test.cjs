const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createIndex,sourceRank,sourceTerms} = require('../static/js/title-search.js');
const {cleanTitle} = require('../static/js/catalog-adapters.js');

test('clean the player and old history titles, keeping editions and numbers',()=>{
    for(const [page,title] of [
        ['正在播放：《Re:从零开始的异世界生活 第四季》第14集在线播放 - 七味网','Re:从零开始的异世界生活 第四季'],
        ['斗破苍穹 年番1在线播放-看剧 AI','斗破苍穹 年番'],
        ['【233 动漫】测试影片 第二季_第02话','测试影片 第二季'],
        ['新世纪-剧场版 - 星辰影院 - 在线观看','新世纪-剧场版'],
        ['流浪地球2 | www.xingchenys.com','流浪地球2'],
        ['星辰大海','星辰大海'],['2001:太空漫游','2001:太空漫游'],
        ['海贼王 S02E04 - 樱花动漫','海贼王 S02'],['https://example.org/watch?id=1',''],
        ['名侦探柯南 第3季 第15集_茶杯狐 · cupfox.in','名侦探柯南 第3季'],
    ])assert.equal(cleanTitle(page),title,page);
});

test('switch searches keep exact, alternate, typo and wrong editions distinct',()=>{
    const index=createIndex();
    assert.equal(sourceRank('海贼王 第二季','海贼王 S02'),0);
    assert.equal(sourceRank('海贼王 第二季','航海王 S02'),1);
    assert.equal(sourceRank('斗破仓穹 年番','斗破苍穹 年番'),2);
    assert.equal(sourceRank('从零开始的异世界生活第四季','Re：从零开始的异世界生活 第4季'),1);
    for(const other of ['海贼王 第一季','海贼王 第2部','航海王 第二季 剧场版','海贼王 第二季 国语'])
        assert.equal(sourceRank('海贼王 第二季',other),-1);
    assert.equal(sourceTerms('斗破仓穹 年番',index)[1],'斗破苍穹 年番');
    assert.ok(sourceTerms('海贼王 第二季',index).includes('航海王'));
    assert.deepEqual(sourceTerms('远山旧梦',index),['远山旧梦','远山','旧梦']);
    assert.deepEqual(sourceTerms('远山旧梦 第二季',index),['远山旧梦 第二季','远山','旧梦']);
});

test('one changed, missing or extra character and pinyin resolve to searchable titles', () => {
    const index = createIndex();
    for (const q of ['斗破仓穹','斗破苍弯','斗破穹','斗破苍天穹','DPCQ','ｄｐｃｑ','doupo cangqiong']) {
        assert.equal(index.suggest(q)[0], '斗破苍穹', q);
        const [step] = index.plan(q);
        assert.equal(step.q, '斗破苍穹', q);
        assert.ok(step.accept('斗破苍穹 年番'));
        assert.ok(!step.accept('斗罗大陆'));
    }
    assert.equal(index.plan('fanrenxiuxianzhuan')[0].q,'凡人修仙传');
    assert.equal(index.plan('海贼王')[0].q,'航海王');
    assert.equal(index.plan('航海王')[0].q,'海贼王');
    assert.equal(index.plan('名探偵柯南')[0].q,'名侦探柯南');
    assert.deepEqual(index.plan('斗破苍穹'),[]);
    assert.deepEqual(index.plan('斗破'),[]);
});

test('in-memory feed additions support initial letters, partial spellings, reset and ambiguous titles', () => {
    const index = createIndex();
    index.add('孤城夜雨');
    assert.equal(index.suggest('GCYY')[0], '孤城夜雨');
    assert.equal(index.suggest('guchengye')[0], '孤城夜雨');
    assert.equal(index.plan('孤城夜语')[0].q, '孤城夜雨');
    index.add('孤城夜曲');
    assert.deepEqual(index.suggest('孤城夜语'),['孤城夜雨','孤城夜曲']);
    assert.deepEqual(index.plan('孤城夜语').map(s=>s.q),['孤城','夜语']);
    index.reset();
    assert.deepEqual(index.suggest('GCYY'),[]);
});

test('split searches reject unrelated titles, other seasons, numbered sequels and film editions', () => {
    const index = createIndex();
    const [step] = index.plan('风间旧梦 第二季');
    assert.ok(index.plan('风间旧梦')[0].accept('风中旧梦 第一季'));
    assert.ok(step.accept('风中旧梦 第2季'));
    for(const other of ['风间奇谈','风间旧梦 第一季','风中旧梦 第3季','风中旧梦剧场版'])
        assert.equal(step.accept(other),false,other);
    assert.ok(!index.plan('天空之城2')[0].accept('天空之城3'));
    assert.ok(!index.plan('天空之城剧场版')[0].accept('天空之城剧场篇'));
    assert.deepEqual(index.plan('2026'),[]);
});
