const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright');
const { database, asUser, ids: [listener, creator, other] } = require('./local-db.cjs');
const { server, openVisitor } = require('./runtime.cjs');

(async () => {
    const db = await database();
    const browser = await chromium.launch({ channel: 'chrome' });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/html/`;
    const errors = [];
    try {
        await asUser(db, listener, tx => tx.query('select change_follow($1,true)', [creator]));
        await db.query("insert into posts(user_id,content,publicly_visible) values($1,'Shared studio note',true),($2,'Other studio note',true)", [creator, other]);
        await asUser(db, creator, tx => tx.query("insert into private_messages(sender,recipient,body) values($1,$2,'Fixture unread')", [creator, listener]));

        const publicPosts = await asUser(db, null, tx => tx.query('select content from public.posts order by content'));
        assert.deepEqual(publicPosts.rows.map(row => row.content), ['Other studio note', 'Shared studio note']);
        await assert.rejects(asUser(db, null, tx => tx.query('select image_path from posts')), /permission denied/);
        await asUser(db, other, tx => tx.query("update posts set publicly_visible=false where content='Other studio note'"));
        const withdrawn = await asUser(db, null, tx => tx.query("select id from posts where content='Other studio note'"));
        assert.equal(withdrawn.rows.length, 0);
        await assert.rejects(asUser(db, null, tx => tx.query('select * from following_activity()')), /permission denied/);
        const feed = await asUser(db, listener, tx => tx.query('select kind,title from following_activity()'));
        assert.ok(feed.rows.some(row => row.kind === 'Song'));
        assert.ok(feed.rows.some(row => row.title === 'Disposable studio update'));
        assert.ok(!feed.rows.some(row => row.title === 'Other studio note'));
        await assert.rejects(asUser(db, listener, tx => tx.query('select feature_profile_track($1)', [listener])), /your published tracks/);
        await asUser(db, creator, tx => tx.query('select feature_profile_track($1)', [listener]));

        for (const width of [360, 1440]) {
            const guest = await openVisitor(browser, db, errors, null, width);
            await guest.goto(base + 'index.html');
            await guest.locator('.welcome-print img').evaluate(img => img.decode());
            await guest.locator('.record-list .record-row').nth(2).waitFor();
            assert.equal(await guest.locator('.record-list .record-row').count(), 3);
            assert.ok(await guest.locator('#posts').isHidden());
            assert.ok(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
            await guest.locator('[data-open-create]').click();
            await guest.getByRole('link', { name: 'Publish music' }).waitFor();
            await guest.keyboard.press('Escape');
            if (width === 360) {
                await guest.locator('[data-library=home]').getByRole('button', { name: /^Play / }).first().click();
                await guest.waitForFunction(() => document.querySelector('audio')?.currentTime > 0.1);
                const startedAt = await guest.locator('audio').evaluate(audio => audio.currentTime);
                await guest.getByRole('link', { name: 'Search', exact: true }).click();
                const frame = guest.frameLocator('.player-page');
                await frame.locator('[name=q]').fill('Fixture');
                await guest.waitForURL(/search\.html\?q=Fixture/);
                await guest.waitForFunction(started => document.querySelector('audio')?.currentTime > started, startedAt);
            }
            await guest.goto(base + 'posts.html');
            await guest.getByText('Shared studio note', { exact: true }).waitFor();
            assert.equal(await guest.getByText('Disposable studio update').count(), 0);
            await guest.goto(base + 'creators.html');
            await guest.getByRole('link', { name: /@creator/ }).waitFor();
            await guest.goto(base + 'search.html?q=studio&section=Posts');
            await guest.getByText('Shared studio note', { exact: true }).waitFor();
            assert.equal(await guest.getByText('Disposable studio update').count(), 0);
            await guest.close();
        }

        const member = await openVisitor(browser, db, errors, listener, 360);
        await member.goto(base + 'search.html?q=Fixture&section=Music&type=Single');
        await member.getByText('Fixture recording 1', { exact: true }).waitFor();
        assert.equal(await member.locator('[name=type]').inputValue(), 'Single');
        await member.locator('[name=q]').fill('Fixture recording 2');
        await member.waitForURL(/q=Fixture\+recording\+2/);
        await member.reload();
        assert.equal(await member.locator('[name=q]').inputValue(), 'Fixture recording 2');
        await member.getByRole('link', { name: 'Messages (1)', exact: true }).waitFor();
        await member.getByRole('link', { name: 'Following', exact: true }).click();
        await member.getByText('Shared studio note', { exact: true }).waitFor();
        assert.equal(await member.getByText('Other studio note').count(), 0);

        const guest = await openVisitor(browser, db, errors, null, 360);
        await guest.goto(base + 'profile.html?id=' + creator);
        const featured = guest.getByRole('heading', { name: 'Featured track' }).locator('..');
        await featured.getByRole('link', { name: 'Fixture recording 1', exact: true }).waitFor();
        await guest.goto(base + 'track.html?id=' + listener + '&t=12');
        await guest.getByText('Play to start at 0:12.').waitFor();
        assert.equal(await guest.locator('audio').count(), 0);
        await guest.getByRole('button', { name: 'Play Fixture recording 1' }).click();
        await guest.waitForFunction(() => document.querySelector('audio')?.currentTime >= 12);
        await guest.locator('.player-panel summary[aria-label="More player actions"]').click();
        await guest.getByRole('button', { name: 'Copy link at current time' }).click();
        await guest.getByText('Link copied', { exact: true }).or(guest.getByRole('textbox', { name: 'Track link at current time' })).waitFor();

        const editor = await openVisitor(browser, db, errors, creator, 360);
        await editor.goto(base + 'release-editor.html');
        await editor.locator('input[name=art]').setInputFiles('images/amanda.jpg');
        await editor.getByRole('button', { name: 'Crop cover artwork' }).click();
        const coverCrop = editor.getByRole('dialog', { name: 'Crop image' });
        await coverCrop.getByRole('slider', { name: 'Zoom' }).press('End');
        await coverCrop.getByRole('button', { name: 'Use crop' }).click();
        await coverCrop.waitFor({ state: 'hidden' });
        const coverSize = await editor.locator('input[name=art]').evaluate(async input => {
            const bitmap = await createImageBitmap(input.files[0]);
            const result = [bitmap.width, bitmap.height];
            bitmap.close();
            return result;
        });
        assert.equal(coverSize[0], coverSize[1]);
        await editor.getByText('Add from my music', { exact: true }).click();
        await editor.getByLabel('Fixture recording 1').check();
        await editor.getByLabel('Fixture recording 2').check();
        await editor.getByRole('button', { name: 'Add selected songs' }).click();
        assert.equal(await editor.locator('#songs fieldset').count(), 2);
        await editor.locator('input[name=files]').setInputFiles([
            { name: 'recording.mp3', mimeType: 'audio/mpeg', buffer: readFileSync('audio/GrassCatsPopM.mp3') },
            { name: 'bad.wav', mimeType: 'audio/wav', buffer: Buffer.from('not an audio file') }
        ]);
        await editor.getByLabel('Release title').fill('Upload validation example');
        await editor.getByLabel('Genre').selectOption('Other');
        const storage = () => db.query('select count(*) from storage.objects');
        const before = (await storage()).rows;
        await editor.getByRole('button', { name: 'Publish release' }).click();
        await editor.getByText(/Song 4 .*file contents do not match/).waitFor();
        assert.deepEqual((await storage()).rows, before);
        await editor.locator('#songs fieldset').last().locator('input[type=file]').setInputFiles('audio/GrassCatsPopM.mp3');
        await editor.evaluate(() => {
            const original = supabaseClient.storage.from.bind(supabaseClient.storage);
            supabaseClient.storage.from = bucket => {
                const adapter = original(bucket), upload = adapter.upload.bind(adapter);
                adapter.upload = (path, ...args) => {
                    if (bucket === 'media-staging' && path.includes('/community-images/')) {
                        supabaseClient.storage.from = original;
                        return Promise.resolve({ error: new Error('database error, code: P0001') });
                    }
                    return upload(path, ...args);
                };
                return adapter;
            };
        });
        await editor.getByRole('button', { name: 'Publish release' }).click();
        await editor.getByText(/Cover artwork could not be uploaded. Your draft is saved/).waitFor();
        assert.deepEqual((await storage()).rows, before);
        const removeCover = editor.getByRole('button', { name: 'Remove cover artwork' });
        await removeCover.click();
        await removeCover.waitFor({ state: 'hidden' });
        await editor.locator('input[name=art]').setInputFiles('images/amanda.jpg');
        await editor.getByRole('button', { name: 'Publish release' }).click();
        await editor.getByRole('heading', { name: 'Upload validation example' }).waitFor();
        assert.equal(await editor.locator('.record-row').count(), 4);
        assert.equal(Number((await storage()).rows[0].count) - Number(before[0].count), 3);
        const published = await db.query(`
            select count(*)::int as tracks_with_cover
            from public.releases r join public.tracks t on t.release_id=r.id and t.art_path=r.cover
            join storage.objects o on o.bucket_id='community-images' and o.name=r.cover
            where r.title='Upload validation example'
        `);
        assert.equal(published.rows[0].tracks_with_cover, 4);
        assert.deepEqual(errors, []);
        console.log('Guest browsing, post privacy, Following, filter URLs, unread badges and batch preflight passed.');
    } finally {
        await browser.close();
        server.close();
        await db.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
