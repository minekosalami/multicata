const assert=require('node:assert/strict'), fs=require('node:fs'),vm=require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
const {ids}=require('./local-db.cjs');
(async()=>{
    const {matches,expectedType}=await import('../../supabase/functions/media-verify/formats.mjs');
    let handler,bytes,mime,published,readCount=0,removed=0;
    const identity=ids[0],stage={
        info:async()=>published?{error:{}}:{data:{size:bytes.length,contentType:mime}},
        remove:async()=>{removed++;return {error:null};},
        move:async(key,path,opts)=>{assert.equal(key,identity+'/'+opts.destinationBucket+'/'+path.split('/')[1]);published=Buffer.from(bytes);return {error:null};}
    };
    const client={auth:{getUser:async token=>({data:{user:token==='fixture'?{id:identity}:null}})},
        storage:{from:b=>b==='media-staging'?stage:{info:async()=>({data:published?{}:null})}}};
    const ctx={Response,Headers,Uint8Array,RangeError,createClient:()=>client,matches,expectedType,
        Deno:{env:{get:()=>''},serve:fn=>{handler=fn;}},
        fetch:async(url,opts)=>{assert(url.includes('/authenticated/media-staging/'));readCount++;
            const [,a,b]=opts.headers.Range.match(/^bytes=(\d+)-(\d+)$/).map(Number);
            assert(b-a<65536);return new Response(bytes.subarray(a,b+1),{status:206,headers:{'content-range':'bytes '+a+'-'+b+'/'+bytes.length}});}
    };
    vm.runInNewContext(stripTypeScriptTypes(fs.readFileSync('supabase/functions/media-verify/index.ts','utf8').replace(/^import .*;$/gm,'')),ctx);
    const request=(bucket,file,token='fixture')=>handler(new Request('http://localhost',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({bucket,path:file})}));
    const path=identity+'/'+ids[1];
    for(const [file,bucket,ext] of [['audio/GrassCatsPopM.mp3','creator-music','mp3'],['images/amanda.jpg','community-images','jpg']]){
        published=null;bytes=fs.readFileSync(file);mime=expectedType(ext);
        assert.equal((await request(bucket,path+'.'+ext)).status,200);assert.deepEqual(bytes,published);
        const n=readCount;assert.equal((await request(bucket,path+'.'+ext)).status,200);assert.equal(readCount,n);
    }
    const wav=Buffer.alloc(64);wav.write('RIFF');wav.writeUInt32LE(56,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);
    wav.write('data',36);wav.writeUInt32LE(20,40);
    assert(await matches('wav',wav.length,async i=>wav.subarray(i)));
    published=null;bytes=wav;mime='audio/mpeg';
    assert.equal((await request('creator-music',path+'.mp3')).status,415);assert.equal(removed,1);assert.equal(published,null);
    assert.equal((await request('creator-music',ids[2]+'/'+ids[1]+'.mp3')).status,400);
    assert.equal((await request('creator-music',path+'.mp3','expired')).status,403);
    console.log('PASS actual public-media handler: ownership, bounded ranges, MIME/container, rejected cleanup, unchanged bytes and idempotent retry');
})().catch(e=>{console.error(e);process.exitCode=1});
