const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright');
const { database, asUser, ids } = require('./local-db.cjs');
const { server, openVisitor } = require('./runtime.cjs');

async function main() {
    const db = await database();
    const browser = await chromium.launch({ channel: 'chrome' });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = "http://127.0.0.1:" + server.address().port + "/html/";
    const errors = [];
    try {
        const release = randomUUID();
        await asUser(db, ids[1], tx => tx.query('select publish_release($1,0,$2,$3)', [
            release, { title: 'C-Mode fixture', genre: 'Pop' },
            JSON.stringify(ids.map((id, i) => ({ id, title: 'Fixture recording ' + (i + 1) })))
        ]));
        const page = await openVisitor(browser, db, errors, null, 360);
        await page.goto(base + 'settings.html');
        const toggle = page.getByRole('checkbox', { name: 'C-Mode', exact: true });
        await toggle.waitFor();
        assert.equal(await toggle.isChecked(), false);
        assert.equal(await page.locator('.c-mode-space').count(), 0);

        let galaxyRequests=0;
        page.on('request',request=>{if(request.url().includes('/cmodeasset/'))galaxyRequests++;});
        await toggle.check();
        await page.locator('canvas.c-mode-space').waitFor();
        assert.equal(galaxyRequests,0);
        const galaxy=page.waitForResponse(response=>response.url().includes('/cmodeasset/')&&response.ok());
        await page.getByLabel('Intensity').selectOption('overdrive');
        const background=await galaxy;
        assert.match(background.headers()['content-type'],/^image\/avif/);
        await page.getByLabel('Color').selectOption('Green');
        await page.locator('html[data-c-mode=green][data-c-intensity=overdrive]').waitFor();
        await page.locator('canvas.c-mode-space').waitFor();
        await page.getByLabel('Color').selectOption('Rainbow');
        await page.goto(base + 'index.html');
        await page.locator('html[data-c-mode=rainbow]').waitFor();

        for (const width of [320, 360, 768, 1440]) {
            await page.setViewportSize({ width, height: 850 });
            const [print, orbit] = await Promise.all([
                page.locator('.welcome-print').boundingBox(),
                page.locator('.orbit-window').boundingBox()
            ]);
            if (width < 741) assert.ok(print.y + print.height <= orbit.y);
            else {
                assert.ok(print.x + print.width <= orbit.x);
                assert.ok(Math.abs(print.y - orbit.y) < 1);
            }
            assert.ok(await page.locator('.welcome-print img').evaluate(image =>
                Math.abs(image.width / image.height - image.naturalWidth / image.naturalHeight) < .02));
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        }
        await page.locator('.create-menu summary').click();
        const burst = page.locator('.c-mode-burst');
        await burst.waitFor({ state: "attached" });
        assert.ok(await burst.locator('i').count() >= 40);
        assert.equal(await burst.evaluate(layer => getComputedStyle(layer).pointerEvents), 'none');
        await page.keyboard.press('Escape');

        await page.goto(base + 'release.html?id=' + release);
        await page.getByRole('button', { name: 'Play All' }).click();
        await page.waitForFunction(() => window.multiCataPlayer.visualSignal()?.bands.some(value => value > 0));
        const meter=page.locator('.c-mode-meter');
        await meter.waitFor();
        await page.waitForFunction(()=>Array.from(document.querySelector('.c-mode-meter').getContext('2d')
            .getImageData(0,0,480,82).data).some((value,index)=>index%4===3&&value>210));
        const firstFrame=await meter.evaluate(canvas=>canvas.toDataURL());
        await page.waitForFunction(previous=>document.querySelector('.c-mode-meter').toDataURL()!==previous,firstFrame);
        const position = await page.locator('audio').evaluate(audio => audio.currentTime);
        await page.getByRole('link', { name: 'Posts', exact: true }).click();
        const frame = page.frameLocator('iframe.player-page');
        await frame.getByRole('heading', { name: 'All Posts' }).waitFor();
        const canvas = frame.locator('canvas.c-mode-space');
        await canvas.waitFor();
        await page.waitForFunction(time => document.querySelector('audio').currentTime > time, position);

        await page.emulateMedia({ reducedMotion: 'reduce' });
        await frame.locator('html.motion-off').waitFor();
        const still = await canvas.evaluate(element => element.toDataURL());
        await page.waitForTimeout(350);
        assert.equal(await canvas.evaluate(element => element.toDataURL()), still);
        await frame.locator('.player-toggle').click();
        await meter.waitFor();
        const stopped=await meter.evaluate(element=>element.toDataURL());
        await page.waitForTimeout(150);
        assert.equal(await meter.evaluate(element=>element.toDataURL()),stopped);
        const preferences = await page.context().newPage();
        await preferences.goto(base + 'settings.html');
        await preferences.getByRole('checkbox', { name: 'C-Mode', exact: true }).uncheck();
        await frame.locator('html:not([data-c-mode])').waitFor();
        await canvas.waitFor({ state: 'detached' });
        assert.equal(await page.locator('audio').evaluate(audio => audio.paused), false);
        assert.deepEqual(errors, []);
        console.log('Passed C-Mode preferences, palettes, Overdrive effects and real audio spectrum, responsive homepage, reduced motion, and playback across navigation.');
    } finally {
        await browser.close();
        server.close();
        await db.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
