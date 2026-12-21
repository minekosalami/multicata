const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {database, ids} = require('./local-db.cjs');
const {server, openVisitor} = require('./runtime.cjs');

function recording(seconds, amplitude, activeSeconds=seconds) {
    const rate=16000, frames=rate*seconds;
    const bytes=Buffer.alloc(44+frames*2);
    bytes.write('RIFF',0);bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);
    bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);
    bytes.writeUInt32LE(rate,24);bytes.writeUInt32LE(rate*2,28);
    bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);bytes.write('data',36);
    bytes.writeUInt32LE(frames*2,40);
    for(let i=0;i<rate*activeSeconds;i++)
        bytes.writeInt16LE(Math.round(32767*amplitude*Math.sin(2*Math.PI*440*i/rate)),44+i*2);
    return bytes;
}

async function main() {
    const db=await database(), browser=await chromium.launch({channel:'chrome'}),errors=[];
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    try {
        const page=await openVisitor(browser,db,errors,ids[0],360);
        await page.addInitScript(()=>{
            const create=AudioContext.prototype.createDynamicsCompressor;
            AudioContext.prototype.createDynamicsCompressor=function(){
                const limiter=create.call(this), meter=this.createAnalyser();
                limiter.connect(meter);
                limiter.connect=(destination)=>meter.connect(destination);
                window.readOutput=()=>{
                    const values=new Float32Array(meter.fftSize);
                    meter.getFloatTimeDomainData(values);
                    return Math.sqrt(values.reduce((sum,value)=>sum+value*value,0)/values.length);
                };
                return limiter;
            };
        });
        const audioFixtures=new Map([
            [ids[0],recording(43,.09,6)],
            [ids[1],recording(8,.55)],
            [ids[2],recording(6,.22)]
        ]);
        await page.route('**/creator-music/**',route=>{
            const id=route.request().url().split('/').at(-1).split('.')[0];
            const bytes=audioFixtures.get(id);
            const headers={'access-control-allow-origin':'*','accept-ranges':'bytes'};
            const range=/^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range||'');
            if(!range)return route.fulfill({contentType:'audio/wav',headers,body:bytes});
            const start=Number(range[1]), end=Math.min(Number(range[2]||bytes.length-1),bytes.length-1);
            return route.fulfill({contentType:'audio/wav',status:206,
                headers:{...headers,'content-range':`bytes ${start}-${end}/${bytes.length}`},
                body:bytes.subarray(start,end+1)});
        });
        const url='http://127.0.0.1:'+server.address().port+'/html/';
        await page.goto(url+'track.html?id='+ids[0]);
        const audio=page.locator('.player-panel audio');
        const play=id=>page.waitForFunction(id=>{
            const audio=document.querySelector('.player-panel audio');
            return audio?.currentSrc.endsWith('/'+id+'.mp3') && !audio.paused && audio.currentTime>1;
        },id);
        const close=()=>page.getByRole('button',{name:'Close player controls'}).click();
        await page.getByRole('button',{name:'Play Fixture recording 1'}).click();
        await play(ids[0]);
        await audio.evaluate((element,id)=>{
            const url=new URL(id+'.mp3',element.currentSrc);
            window.multiCataPlayer.enqueue({src:url.href,id,title:'Fixture recording 2'});
        },ids[1]);
        await page.waitForTimeout(950);
        const quiet=await page.evaluate(()=>window.readOutput());
        await audio.evaluate(audio=>{audio.currentTime=8.5;});
        try {await play(ids[1]);}
        catch(error){
            console.error(await audio.evaluate(a=>({
                time:a.currentTime,duration:a.duration,paused:a.paused,ready:a.readyState,
                queue:document.querySelector('.player-up-next').textContent,output:window.readOutput()
            })));
            throw error;
        }
        await page.waitForTimeout(950);
        const loud=await page.evaluate(()=>window.readOutput());
        assert(quiet>.07 && loud<.16 && loud/quiet<1.65,JSON.stringify({quiet,loud}));

        await page.getByText('Playback options',{exact:true}).click();
        await page.getByRole('checkbox',{name:'Balance volume between songs'}).uncheck();
        await page.getByRole('checkbox',{name:'Skip long silent endings'}).uncheck();
        await page.waitForTimeout(1550);
        const unbalanced=await page.evaluate(()=>({
            level:window.readOutput(),
            time:document.querySelector('audio').currentTime,
            src:document.querySelector('audio').currentSrc
        }));
        assert(unbalanced.level>.28,JSON.stringify({quiet,loud,unbalanced}));
        await close();
        await page.getByRole('button',{name:'Play Fixture recording 1'}).click();
        await play(ids[0]);
        await audio.evaluate(audio=>{audio.currentTime=18;});
        await page.waitForTimeout(3500);
        assert((await audio.evaluate(a=>a.currentSrc)).includes(ids[0]),'Disabled trim keeps the silent ending');

        await page.goto(url+'track.html?id='+ids[2]);
        await page.getByRole('button',{name:'Play Fixture recording 3'}).click();
        try {await page.getByText('1 stream',{exact:true}).waitFor();}
        catch(error){
            console.error(await audio.evaluate(a=>({time:a.currentTime,duration:a.duration,paused:a.paused,src:a.currentSrc})));
            console.error((await db.query('select * from mc_internal.track_stream_totals')).rows);
            throw error;
        }
        const {rows}=await db.query('select track,total from mc_internal.track_stream_totals');
        assert(!rows.some(row=>row.track===ids[0]),'Seeking into a long recording does not count a stream');
        assert.equal(Number(rows.find(row=>row.track===ids[2]).total),1);
        await page.getByText('Playback options',{exact:true}).click();
        assert.equal(await page.getByRole('checkbox',{name:'Skip long silent endings'}).isChecked(),false);
        assert.deepEqual(errors,[]);
        console.log('Volume balancing, 37-second silent tail, opt-outs, stream counting, and seek exclusion passed.');
    } finally {await browser.close();await db.close();server.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
