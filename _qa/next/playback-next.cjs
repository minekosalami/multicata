const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright');
const { asUser, database, ids } = require('./local-db.cjs');
const { openVisitor, server } = require('./runtime.cjs');

async function main() {
    const db = await database();
    const browser = await chromium.launch({channel:'chrome'});
    const errors = [];
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/html/`;
    try {
        const release = randomUUID();
        const [first, middle, last] = ids;
        const art=middle+'/playback-cover.jpg';
        await db.query("insert into storage.objects values('community-images',$1)",[art]);
        await asUser(db, middle, tx => tx.query('select publish_release($1,0,$2,$3)', [
            release, {title:'Playback album',genre:'Pop',release_format:'Album',cover:art},
            ids.map((id,i) => ({id,title:'Album track '+(i+1)}))
        ]));
        async function createTrack(title, genre) {
            const id = randomUUID(), path = middle+'/'+id+'.mp3';
            await db.query("insert into storage.objects values('creator-music',$1)",[path]);
            await db.query(
                "insert into public.tracks(id,user_id,title,genre,audio_path,duration_seconds) values ($1,$2,$3,$4,$5,100)",
                [id,middle,title,genre,path]
            );
            return id;
        }
        const genreMatch = await createTrack('Another pop song','Pop');
        const popular = await createTrack('Popular recording','Rap');
        const queued = await createTrack('Manually queued','Other');
        await asUser(db, first, tx => tx.query("select music_reaction($1,'like')",[popular]));
        const recommendations = async id => (await asUser(db,null,tx => tx.query(
            "select kind,id from playback_suggestions($1,true)",[id]
        ))).rows;
        assert.deepEqual((await recommendations(middle)).filter(row=>row.kind==='release').map(row=>row.id),[last]);
        assert.equal((await recommendations(queued)).find(row=>row.kind==='popular').id,popular);
        const total=async (member,recording)=>(await asUser(db,member,tx=>
            tx.query('select streams from count_music_stream($1)',[recording]))).rows[0].streams;
        assert.equal(Number(await total(first,first)),1);
        assert.equal(Number(await total(first,first)),1);
        assert.equal(Number(await total(middle,first)),2);
        await assert.rejects(total(null,first),/permission denied/);
        await assert.rejects(asUser(db,first,tx=>tx.query('select * from mc_internal.track_stream_totals')),/permission denied/);

        for(const width of [360,1440]){
            const page = await openVisitor(browser,db,errors,first,width);
            const requested = [];
            page.on('request',request=>{
                if(request.url().includes('/creator-music/'))requested.push(request.url());
            });
            const next = expected => page.locator('.player-up-next').filter({hasText:expected}).waitFor();
            const playing = id => page.waitForFunction(id => {
                const audio = document.querySelector('.player-panel audio');
                return audio?.currentSrc.includes(id) && !audio.paused && audio.currentTime>0.1;
            },id);
            async function endTrack() {
                await page.locator('.player-panel audio').evaluate(audio => {audio.currentTime=audio.duration-.06;});
            }
            await page.goto(base+'release.html?id='+release);
            await page.getByText('2 streams',{exact:true}).waitFor();
            const cover=page.getByRole('button',{name:'Enlarge cover artwork for Playback album'});
            assert.ok((await cover.boundingBox()).width>210);
            await cover.click();
            await page.getByRole('dialog',{name:'Cover artwork for Playback album'}).getByRole('img').waitFor();
            await page.keyboard.press('Escape');
            await page.getByRole('button',{name:'Play All'}).click();await playing(first);
            await page.locator('.release-tracklist li[data-playback="playing"]').getByText('Playing',{exact:true}).waitFor();
            await page.getByRole('button',{name:'Close player controls'}).click();
            await page.getByRole('button',{name:/^Pause Album track 1/}).click();
            await page.locator('.release-tracklist li[data-playback="paused"]').getByText('Paused',{exact:true}).waitFor();
            await page.evaluate(()=>window.multiCataPlayer.openQueue());
            await page.getByRole('button',{name:/Remove Album track 2/}).click();
            await page.getByRole('button',{name:'Undo',exact:true}).click();
            await page.getByRole('button',{name:/Remove Album track 2/}).waitFor();
            await page.locator('.player-panel details>summary').getByText(/^Queue · \d+$/).click();
            await page.getByRole('button',{name:'Close player controls'}).click();
            await page.getByRole('button',{name:'Play Album track 2',exact:true}).click();
            await playing(middle);
            assert.ok(await page.locator('.player-artwork img').evaluate(async img=>{await img.decode();return img.naturalWidth>0;}));
            await next('Album track 3');
            assert.equal(await page.locator('.player-panel ol li').count(),1);
            assert.ok(!requested.some(url=>url.includes(last)),'Up Next loads metadata without fetching audio');
            await endTrack();
            await playing(last);
            await next('Another pop song');
            await endTrack();
            await playing(genreMatch);
            assert.equal(await page.locator('.player-artwork img').count(),0);

            await page.goto(base+'music.html?q=Manually+queued');
            await page.getByRole('button',{name:'Queue Manually queued',exact:true}).click();
            await page.goto(base+'release.html?id='+release);
            await page.getByRole('button',{name:'Play All',exact:true}).click();
            await playing(first);
            for(const [id,title] of [[middle,'Album track 2'],[last,'Album track 3'],[queued,'Manually queued']]){
                await next(title);
                await page.getByRole('button',{name:'Next',exact:true}).click();
                await playing(id);
            }
            await next('Popular recording');
            await endTrack();
            await playing(popular);
            await page.locator('.player-track-link').click();
            await page.frameLocator('.player-page').getByRole('heading',{name:'Popular recording'}).waitFor();
            await playing(popular);
            await page.frameLocator('.player-page').locator('.player-toggle').click();
            await page.locator('.player-track-link').waitFor();
            await page.locator('.player-panel').getByRole('button',{name:'Previous',exact:true}).click();
            await playing(queued);
            await page.locator('.player-panel').getByRole('button',{name:'Previous',exact:true}).click();
            await playing(last);
            await page.locator('.player-track-link').click();
            await page.frameLocator('.player-page').getByRole('heading',{name:'Playback album'}).waitFor();
            await playing(last);
            await page.context().close();
        }
        const fallback = await openVisitor(browser,db,errors,null,390);
        await fallback.route('**/creator-music/**/'+last+'.mp3',route=>route.fulfill({status:404}));
        let failed = 0;
        fallback.on('response',res=>{if(res.url().includes(last)&&res.status()===404)failed++;});
        await fallback.goto(base+'release.html?id='+release);
        await fallback.getByRole('button',{name:'Play Album track 2',exact:true}).click();
        await fallback.locator('.player-up-next').filter({hasText:'Album track 3'}).waitFor();
        await fallback.getByRole('button',{name:'Next',exact:true}).click();
        await fallback.waitForFunction(id=>{
            const audio=document.querySelector('audio');
            return audio.currentSrc.includes(id)&&audio.currentTime>.1;
        },genreMatch);
        assert.equal(failed,1,'The unavailable track is attempted once before advancing');
        await fallback.context().close();
        assert.deepEqual(errors,[]);
        console.log('Passed ordered albums, direct track starts, manual queue, same-genre and most-liked autoplay, unavailable-track recovery, and persistent playback at 360px and 1440px.');
    } finally {
        await browser.close();
        server.close();
        await db.close();
    }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
