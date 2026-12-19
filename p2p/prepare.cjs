'use strict';
// Run with JDK 17. The same Maven artifacts are consumed by Gradle and the Windows helper.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const version='2.1.0-39', cache=path.resolve(__dirname,'../.review-artifacts/tw-bt-'+version);
const pins={
    '':'F3CC58C318C7BCB680C9E20FD69695DD149602F33CCD953F932790DC771A4E35',
    '-windows':'98B94BAA899C0A92019BF61F360D1D4FFD9DA4F3BC7F6C1076FA8E639A96346E',
    '-android-arm':'914157778F514661AABE4D3E72451C1D3004401CE6659407AB7CE94A3F273FBC',
    '-android-arm64':'59AA4C32C0DC62C95E24C2E3FDF805624625A1F8214E2442FAE492E381ECBBDC',
    '-android-x86':'F25B3B60F3AD59C20E45ADAD0D161D3FC36D34DC32DF33518B6330B79AC570BB',
    '-android-x86_64':'07ED97A0CBFFBD8573A838E42549AA139B04D00AE2769EEEF1A6A5402ABA0CF3'
};
async function dependency(id){
    const name='libtorrent4j'+id, file=name+'-'+version+'.jar', dst=path.join(cache,file);
    let data;
    if(fs.existsSync(dst))data=fs.readFileSync(dst);
    else{
        const res=await fetch('https://repo.maven.apache.org/maven2/org/libtorrent4j/'+name+'/'+version+'/'+file);
        if(!res.ok)throw Error('Maven: '+res.status);
        data=Buffer.from(await res.arrayBuffer());
    }
    if(crypto.createHash('sha256').update(data).digest('hex').toUpperCase()!==pins[id])throw Error('Checksum: '+file);
    if(!fs.existsSync(dst))fs.writeFileSync(dst,data);
    return dst;
}
async function build(){
    fs.mkdirSync(cache,{recursive:true});
    const jar=await dependency('');
    if(process.argv.includes('--android')){
        await Promise.all(Object.keys(pins).filter(s=>s.startsWith('-android')).map(dependency));return;
    }
    const out=path.resolve(__dirname,'../.review-artifacts/tw-peer');
    const native=await dependency('-windows');
    fs.mkdirSync(out,{recursive:true});
    const tool=(name,...args)=>execFileSync(process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',name+'.exe'):name,args,{cwd:out,stdio:'inherit'});
    fs.copyFileSync(jar,path.join(out,'torrent.jar'));
    tool('jar','xf',path.relative(out,native),'lib/x86_64/libtorrent4j.dll');
    const src=path.join(__dirname,'src/cloud/watchtogethernow/peer');
    tool('javac','-encoding','UTF-8','-cp','torrent.jar','-d','classes',...fs.readdirSync(src).filter(f=>f.endsWith('.java')).map(f=>path.relative(out,path.join(src,f))),path.relative(out,path.join(__dirname,'windows/Worker.java')));
    if(!fs.existsSync(path.join(out,'runtime/bin/java.exe')))
        tool('jlink','--add-modules','java.base,java.logging,jdk.crypto.ec,jdk.crypto.mscapi','--output','runtime','--strip-debug','--no-header-files','--no-man-pages');
}
build().catch(err=>{console.error(err);process.exitCode=1;});
