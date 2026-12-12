const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createIndex} = require('../static/js/title-search.js');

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
