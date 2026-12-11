// Port the MIT-licensed restore and upscale graphs to standalone, offline GPU passes.
// Input: unmodified glsl/{Restore,Upscale} files from bloc97/Anime4K tag v4.0.1.
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const sizes = { efficiency: ['S','4c53ec2e287908f7ee7bcb266b0170421626d663576468b7d7dafc62962649a4'],
    quality: ['VL','5638fe31c37c151a3443fea3451a3ef91af073f4dbb9615f6c0d1e29db11493d'] };
function convert(text) {
    const [license,...blocks] = text.replace(/\r/g,'').split(/^\/\/!DESC /m);
    const graph = blocks.map(block => ({
        bind: [...block.matchAll(/^\/\/!BIND (\w+)/gm)].map(match => match[1]),
        save: block.match(/^\/\/!SAVE (\w+)/m)[1],
        body: block.split('\n').slice(1).filter(line=>!line.startsWith('//!')).join('\n').trim()
    }));
    const names = new Map([['MAIN',-1]]), free = [], passes = [];
    let slots = 0;
    for (const [index, {bind,save,body}] of graph.entries()) {
        const inputs = bind.map(name => {if(!names.has(name))throw Error('Missing dependency: '+name);return names.get(name);});
        const last = index === graph.length-1;
        if ((save==='MAIN')!==last) throw Error('Unexpected graph output');
        const output = last ? -1 : (free.pop() ?? slots++);
        const bindings = bind.map((n,i)=>`uniform sampler2D t${i};
#define ${n}_pos uv
#define ${n}_size srcSize
#define ${n}_pt (1.0/srcSize)
#define ${n}_tex(p) ${n==='MAIN'?'texture2D':'featureSample'}(t${i},p)
#define ${n}_texOff(d) ${n}_tex(uv+(d)/srcSize)`);
        passes.push({inputs,output,fragment: ['precision highp float;', 'varying vec2 uv; uniform vec2 srcSize;',
            '#ifdef PACKED_FEATURES',
            'vec4 featureSample(sampler2D t,vec2 p){vec4 v=(texture2D(t,p)*255.0-128.0)/127.0;return v/max(vec4(0.001),1.0-abs(v));}',
            'vec4 storeFeature(vec4 v){return (128.0+127.0*v/(1.0+abs(v)))/255.0;}',
            '#else','#define featureSample texture2D','#define storeFeature(v) (v)','#endif',
            'float channel(vec4 v,ivec2 i){return i.y==0?(i.x==0?v.r:v.g):(i.x==0?v.b:v.a);}',
            ...bindings, body.replace(/(\w+_tex\([^\n]+?\))\[(i\d+)\.y \* 2 \+ \2\.x\]/g,'channel($1,$2)'),
            last ? 'void main(){gl_FragColor=vec4(hook().rgb,1.0);}' : 'void main(){gl_FragColor=storeFeature(hook());}'].join('\n')});
        // Never render into a texture sampled by this pass.
        for(const n of bind) if(n!=='MAIN' && !graph.slice(index+1).some(p=>p.bind.includes(n))) free.push(names.get(n));
        names.set(save,output);
    }
    return {license:license.trim(),slots,passes};
}
function ultraGraph(raw,quality){
    if(crypto.createHash('sha256').update(raw).digest('hex')!=='67ea3ed26539e8de3b7d307688535d2ff17e8d147e11dda0247da7770dbecf41')throw Error('Unexpected Restore CNN M revision');
    const restore=convert(raw.toString());
    // The restored image is ordinary RGB, never a packed/signed CNN feature.
    // All other temporary slots can be recycled between the two networks.
    const colorSlot=Math.max(restore.slots,quality.slots);
    restore.passes.at(-1).output=colorSlot;
    return {license:restore.license,slots:colorSlot+1,colorSlot,passes:restore.passes.concat(
        quality.passes.map(p=>({...p,inputs:p.inputs.map(i=>i===-1?colorSlot:i)})))};
}
if(require.main===module) {
    const dir = path.join(__dirname,'../ui/enhancement');
    fs.mkdirSync(dir,{recursive:true});
    for(const [mode,[size,hash]] of Object.entries(process.argv[3]==='--ultra-only'?{}:sizes)) {
        const raw=fs.readFileSync(path.join(process.argv[2],`Anime4K_Upscale_CNN_x2_${size}.glsl`));
        if(crypto.createHash('sha256').update(raw).digest('hex')!==hash)throw Error('Unexpected model revision: '+size);
        fs.writeFileSync(path.join(dir,mode+'.json'),JSON.stringify(convert(raw.toString()),null,1)+'\n');
    }
    const ultra=ultraGraph(fs.readFileSync(path.join(process.argv[2],'Anime4K_Restore_CNN_M.glsl')),JSON.parse(fs.readFileSync(path.join(dir,'quality.json'),'utf8')));
    fs.writeFileSync(path.join(dir,'ultra.json'),JSON.stringify(ultra,null,1)+'\n');
}
