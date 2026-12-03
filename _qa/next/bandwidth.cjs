const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright');
const {server,openVisitor}=require('./runtime.cjs');
const {database,ids}=require('./local-db.cjs');
(async()=>{
    const db=await database();
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const browser=await chromium.launch({channel:'chrome'});
    try{
        const page=await openVisitor(browser,db,[],null);
        const base='http://127.0.0.1:'+server.address().port;
        const src='https://ncmizvdipzjwiknslohn.supabase.co/storage/v1/object/public/creator-music/'+ids[1]+'/'+ids[0]+'.mp3';
        const bytes=fs.readFileSync('audio/GrassCatsPopM.mp3');
        let requests=0,served=0;
        await page.route(src,route=>{
            const range=/^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range||'');
            const start=Number(range?.[1]||0),end=Math.min(Number(range?.[2]||bytes.length-1),bytes.length-1);
            const body=bytes.subarray(start,end+1);requests++;served+=body.length;
            return route.fulfill({status:range?206:200,contentType:'audio/mpeg',body,headers:{
                'accept-ranges':'bytes',...(range?{'content-range':'bytes '+start+'-'+end+'/'+bytes.length}:{})
            }});
        });
        await page.goto(base+'/html/index.html');
        await page.evaluate(src=>sessionStorage.setItem('multicata-listening',JSON.stringify({src,title:'Fixture',time:37,speed:.75})),src);
        for(const route of ['index','music','radio']){
            await page.goto(base+'/html/'+route+'.html');
            await page.locator('.player-toggle').click();
            await page.waitForTimeout(600);
            await page.getByRole('button',{name:'Close player controls'}).click();
        }
        console.log(JSON.stringify({idleAudioRequests:requests,idleFixtureBodyBytes:served}));
        if(!process.env.MC_MEASURE_BASE)assert.equal(requests,0,'Opening paused controls requested audio');
        await page.locator('.player-toggle').click();
        await page.locator('audio').evaluate(a=>a.play());
        await page.waitForFunction(()=>document.querySelector('audio').currentTime>.1);
        assert(requests>0);
        await page.waitForFunction(()=>document.querySelector('audio').currentTime>=37);
        const position=()=>page.locator('audio').evaluate(a=>({time:a.currentTime,rate:a.playbackRate,paused:a.paused}));
        assert.equal((await position()).rate,.75);
        for(const file of ['support','articles']){
            await page.evaluate(url=>window.multiCataPlayer.navigate(url),base+'/html/'+file+'.html');
            await page.frameLocator('.player-page').getByRole('heading',{name:file==='support'?'Contact':'All Articles',exact:true}).first().waitFor();
        }
        await page.evaluate(()=>history.back());
        await page.frameLocator('.player-page').getByRole('heading',{name:'Contact',exact:true}).waitFor();
        await page.evaluate(()=>history.forward());
        await page.frameLocator('.player-page').getByRole('heading',{name:'All Articles',exact:true}).first().waitFor();
        await page.context().setOffline(true);
        await page.context().setOffline(false);
        assert.equal((await position()).paused,false);
        assert((await position()).time>=37);
        const state=async name=>JSON.stringify((await db.query('select '+name+'() as s')).rows[0].s);
        await db.query('select mc_radio.set_available(true)');
        await state('radio_state');
        const full=Buffer.byteLength(await state('radio_state'));
        if(!process.env.MC_MEASURE_BASE){
            const small=Buffer.byteLength(await state('radio_preview'));
            assert(small<full);
            console.log(JSON.stringify({fullStationBytes:full,widgetStationBytes:small}));
        }
    }finally{await browser.close();server.close();await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
