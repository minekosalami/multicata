const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {database,ids}=require('./local-db.cjs');
const {server,openVisitor}=require('./runtime.cjs');

(async()=>{
    const db=await database();
    const browser=await chromium.launch({channel:'chrome'});
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    try{
        const p=await openVisitor(browser,db,[],ids[0]);
        const base='http://127.0.0.1:'+server.address().port+'/html/';
        await p.goto(base+'account.html?compose=music');
        const form=p.locator('#release-form');
        const wav=Buffer.alloc(44+16000);
        wav.write('RIFF');
        wav.writeUInt32LE(wav.length-8,4);
        wav.write('WAVEfmt ',8);
        wav.writeUInt32LE(16,16);
        wav.writeUInt16LE(1,20);
        wav.writeUInt16LE(1,22);
        wav.writeUInt32LE(8000,24);
        wav.writeUInt32LE(16000,28);
        wav.writeUInt16LE(2,32);
        wav.writeUInt16LE(16,34);
        wav.write('data',36);
        wav.writeUInt32LE(16000,40);
        await form.getByLabel('Release title').fill('PCM single');await form.getByLabel('Genre').selectOption('Other');
        await form.locator('[name=files]').setInputFiles({name:'test.WAV',mimeType:'audio/x-wav',buffer:wav});
        await form.getByLabel('Track title').fill('PCM fixture');
        await form.getByRole('button',{name:'Publish release'}).click();
        await p.getByRole('button',{name:'Play PCM fixture'}).waitFor();
        assert.equal((await db.query("select count(*)::int n from tracks where title='PCM fixture' and duration_seconds>0 and audio_path like '%.wav'")).rows[0].n,1);
        console.log('Real one-second PCM WAV decoded and published in Chrome with uppercase extension and alternate MIME.');
    }finally{
        await browser.close();
        server.close();
        await db.close();
    }
})().catch(error=>{console.error(error);process.exitCode=1;});
