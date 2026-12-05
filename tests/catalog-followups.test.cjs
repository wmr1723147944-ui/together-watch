const {test}=require('node:test'),assert=require('node:assert/strict');
const A=require('../static/js/catalog-adapters.js'),P=require('../desktop-app/src/policy.cjs');
test('season aliases work in search filtering and exact film keys without merging editions',()=>{
    for(const t of ['测试片 S02','测试片第2季','测试片 第二季','测试片 Season 2']){
        assert.equal(A.filmKey(t),'测试片第2季');
        const req=A.request('search',{source:'kanju',q:t});
        assert.equal(A.normalizeResult(req,{status:'ok',results:[{title:'测试片 第二季',page_url:'https://www.kanju.ai/player/show'}]}).results.length,1);
    }
    assert.equal(A.matchesTitle('测试片 第20季','测试片 S2'),false);
    for(const s of ['测试片 第一季','测试片 第2部','测试片 S2 下部','测试片 第二季 剧场版','测试片 S2E1'])
        assert.notEqual(A.filmKey(s),A.filmKey('测试片 S2'));
});
test('invitations preserve only a validated line, not other navigation parameters',()=>{
    const page='https://www.kanju.ai/player/show?episode=id';
    const descriptor=P.programSelection(page+'&line=public%3A2&resume=123');
    assert.deepEqual(descriptor,{source:'kanju',item:'show',episode:'ep-id',line:'public:2'});
    const target=line=>P.programTarget({revision:2,program:{...descriptor,page,exact_episode:true,line}});
    assert.equal(target('public:2').page,page+'&line=public%3A2');
    assert.equal(target('public:1').page,page+'&line=public%3A1');
    for(const line of [null,{},'https://example.org/a','a&resume=2'])assert.equal(target(line),null);
    assert.equal(P.programSelection(page+'&line=a&line=b'),null);
});
