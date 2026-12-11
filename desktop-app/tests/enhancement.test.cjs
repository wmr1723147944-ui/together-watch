'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
for(const [mode,expectedPasses] of [['efficiency',5],['quality',18],['ultra',26]]){
    test('packaged Anime4K graph: '+mode,()=>{
        const graph=require('../ui/enhancement/'+mode+'.json');
        assert.match(graph.license,/Copyright.*bloc97/);
        assert.equal(graph.passes.length,expectedPasses);
        const ready=new Set([-1]);
        for(const [i,{inputs,output,fragment}] of graph.passes.entries()){
            assert.ok(inputs.every(id=>ready.has(id)),'only original or prior pass textures');
            assert.equal(output===-1,i===expectedPasses-1);
            if(output!==-1){
                assert.ok(output>=0 && output<graph.slots);
                assert.ok(!inputs.includes(output),'must not sample draw target');
            }
            assert.match(fragment,/void main\(/);
            assert.doesNotMatch(fragment,/\[i\d+\.y/,'portable GLES2 vector channels');
            ready.add(output);
        }
    });
}
test('ultra upscales restored color, not stale source or packed CNN features',()=>{
    const ultra=require('../ui/enhancement/ultra.json'),quality=require('../ui/enhancement/quality.json');
    assert.equal(ultra.passes[7].output,ultra.colorSlot);
    assert.match(ultra.passes[7].fragment,/gl_FragColor=vec4\(hook\(\).rgb,1.0\)/);
    assert.deepEqual(ultra.passes.slice(8),quality.passes.map(p=>({...p,inputs:p.inputs.map(i=>i===-1?ultra.colorSlot:i)})));
});
