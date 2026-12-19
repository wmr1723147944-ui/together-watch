'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');

function range(value,size){
    if(!value)return [0,size-1];
    const m=/^bytes=(\d*)-(\d*)$/.exec(value);
    if(!m || (!m[1] && !m[2]))return null;
    const start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
    const end=m[1] && m[2]?Math.min(size-1,Number(m[2])):size-1;
    return Number.isSafeInteger(start) && start<=end?[start,end]:null;
}

const encode=s=>Buffer.from(s,'utf8').toString('base64');
class PeerPlayer{
    constructor(root,tmp,onFailure){
        this.root=root;
        this.tmp=tmp;
        this.onFailure=onFailure;
        this.queue=Promise.resolve();
        this.url='tw-app://desktop/media/peer/'+randomUUID();
    }
    async start({title,label}){
        const exe=path.join(this.root,'runtime/bin/java.exe');
        if(!fs.existsSync(exe))throw Error('missing engine');
        const p=this.proc=spawn(exe,['-Xmx96m','-Djava.library.path=lib/x86_64','-cp','classes;torrent.jar',
            'cloud.watchtogethernow.peer.Worker',this.tmp],{windowsHide:true,cwd:this.root,stdio:['pipe','pipe','ignore']});
        const error=()=>{if(!this.closed)this.onFailure();};
        p.once('error',error);
        p.once('exit',error);
        p.stdin.on('error',error);
        p.stdout.on('error',error);
        this.input=p.stdout[Symbol.asyncIterator]();
        this.bytes=Buffer.alloc(0);
        p.stdin.write(encode(title)+'\n'+encode(label)+'\n');
        const header=await this.take(10);
        this.size=Number(header.readBigInt64BE());
        const length=header.readUInt16BE(8);
        if(!Number.isSafeInteger(this.size)||this.size<=0||length>4)throw Error('bad header');
        const ext=(await this.take(length)).toString();
        this.mime=({mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',mkv:'video/x-matroska'})[ext];
        if(!this.mime)throw Error('unsupported');
        // Don't replace the web player until the first verified bytes arrive.
        await this.read(0,1);
        return this.url;
    }
    offer(title,magnet){
        if(!this.closed && this.proc && !this.size)this.proc.stdin.write('m '+encode(title)+' '+encode(magnet)+'\n');
    }
    async take(n){
        while(this.bytes.length<n){
            const next=await this.input.next();
            if(next.done || this.closed)throw Error('peer stopped');
            this.bytes=Buffer.concat([this.bytes,next.value]);
        }
        const data=this.bytes.subarray(0,n);
        this.bytes=this.bytes.subarray(n);
        return data;
    }
    read(offset,size){
        const job=this.queue.then(async()=>{
            if(this.closed)throw Error('peer stopped');
            this.proc.stdin.write(offset+' '+size+'\n');
            const n=(await this.take(4)).readUInt32BE();
            if(!n||n>size||n>131072)throw Error('bad block');
            return this.take(n);
        });
        this.queue=job.catch(()=>{if(!this.closed)this.onFailure();});
        return job;
    }

    handle(request){
        if(request.url!==this.url || !this.mime || this.closed || !['HEAD','GET'].includes(request.method))
            return new Response(null,{status:404});
        const raw=request.headers.get('range'),r=range(raw,this.size);
        if(!r)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+this.size}});
        const [start,end]=r;
        let offset=start;
        const headers={'Content-Type':this.mime,'Accept-Ranges':'bytes','Content-Length':String(end-start+1),'Cache-Control':'no-store'};
        if(raw)headers['Content-Range']='bytes '+start+'-'+end+'/'+this.size;
        let cancelled=false;
        const body=request.method==='HEAD'?null:new ReadableStream({
            pull:async controller=>{
                const data=await this.read(offset,Math.min(131072,end-offset+1));
                if(cancelled)return;
                controller.enqueue(new Uint8Array(data));
                offset+=data.length;
                if(offset>end)controller.close();
            },
            cancel(){cancelled=true;}
        });
        return new Response(body,{status:raw?206:200,headers});
    }
    close(){
        if(this.closed)return;
        this.closed=true;
        clearTimeout(this.timer);
        this.stopIndex?.();
        if(this.proc){
            this.proc.stdin.end();
            if(this.proc.exitCode!==null || this.proc.signalCode!==null)return;
            const force=setTimeout(()=>this.proc.kill(),8500);
            force.unref();
            this.proc.once('exit',()=>clearTimeout(force));
        }
    }
}
module.exports={PeerPlayer,range};
