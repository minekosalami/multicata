const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { database, ids } = require('./local-db.cjs');
const { server, openVisitor } = require('./runtime.cjs');

(async () => {
    const db = await database();
    const browser = await chromium.launch({ channel: 'chrome' });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/html/`;
    const errors = [];
    const open = (id, width, context) => openVisitor(browser, db, errors, id, width, context, { welcome: true });
    const letter = page => page.getByRole('dialog', { name: 'Welcome to MultiCata!' });
    async function checkCat(image) {
        await image.evaluate(async icon => {
            await icon.decode();
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 32;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(icon, 0, 0, 32, 32);
            const data = ctx.getImageData(8, 8, 16, 16).data;
            const colors = new Set();
            for (let i = 0; i < data.length; i += 4) colors.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
            if (colors.size < 20) throw Error('The original artwork did not render in the cat crop');
        });
    }
    try {
        const desktop = await open(null, 1440);
        await desktop.goto(base + 'index.html');
        await letter(desktop).waitFor();
        assert.match(await desktop.locator('head link[rel=icon]').getAttribute('href'), /\/images\/mcata-cat\.svg$/);
        await checkCat(letter(desktop).locator('.welcome-letter-signature img'));
        const creator = letter(desktop).getByRole('link', { name: '@LLiosette' });
        assert.equal(await creator.getAttribute('href'), 'profile.html?user=lliosette');
        await letter(desktop).getByRole('button', { name: 'Close welcome letter' }).click();
        await letter(desktop).waitFor({ state: 'hidden' });
        await desktop.reload();
        await desktop.goto(base + 'music.html');
        await desktop.locator('.record-row').first().waitFor();
        assert.equal(await letter(desktop).count(), 0);
        const returningContext = await browser.newContext({ storageState: await desktop.context().storageState() });
        await desktop.context().close();
        const returning = await open(null, 1440, returningContext);
        await returning.goto(base + 'search.html');
        await returning.getByRole('searchbox').waitFor();
        assert.equal(await letter(returning).count(), 0);
        await returning.goto(base + 'index.html');
        await letter(returning).waitFor();
        await returning.context().close();

        const mobile = await open(null, 360);
        await mobile.emulateMedia({ reducedMotion: 'reduce' });
        await mobile.setViewportSize({ width: 320, height: 560 });
        await mobile.goto(base + 'index.html');
        await letter(mobile).waitFor();
        assert.equal(await letter(mobile).evaluate(dialog => getComputedStyle(dialog).animationName), 'none');
        const layout = await letter(mobile).evaluate(dialog => {
            const box = dialog.getBoundingClientRect();
            return box.x >= 0 && box.right <= innerWidth && box.y >= 0 && box.bottom <= innerHeight
                && dialog.scrollWidth <= dialog.clientWidth;
        });
        assert.ok(layout, 'mobile letter fits its viewport');
        await checkCat(letter(mobile).locator('.welcome-letter-signature img'));
        await letter(mobile).getByRole('link', { name: 'Create an account' }).click();
        await mobile.waitForURL('**/account.html?signup');
        await mobile.getByRole('button', { name: 'Create Account', exact: true }).waitFor();
        await mobile.context().close();

        const guest = await open(null, 360);
        await guest.goto(base + 'index.html');
        await letter(guest).getByRole('checkbox').check();
        await guest.keyboard.press('Escape');
        await letter(guest).waitFor({ state: 'hidden' });
        const context = await browser.newContext({ storageState: await guest.context().storageState() });
        const nextSession = await open(null, 360, context);
        await nextSession.goto(base + 'index.html');
        await nextSession.locator('.record-row').first().waitFor();
        assert.equal(await letter(nextSession).count(), 0);

        const listener = await open(null, 360);
        await listener.goto(base + 'index.html');
        await letter(listener).getByRole('button', { name: 'Explore MultiCata' }).click();
        await listener.locator('.player-toggle').click();
        await listener.getByText('Queue · 0', { exact: true }).click();
        await checkCat(listener.locator('.empty-queue-note img'));
        await listener.getByRole('button', { name: 'Close player controls' }).click();
        const firstTrack = listener.locator('.record-row').first();
        await firstTrack.locator('.music-more summary').click();
        await firstTrack.getByRole('button', { name: /^Queue / }).click();
        await listener.locator('.player-toggle').click();
        await listener.getByText('Queue · 1', { exact: true }).waitFor();
        assert.equal(await listener.locator('.empty-queue-note img').isVisible(), false);
        await listener.getByRole('button', { name: 'Close player controls' }).click();
        await listener.getByRole('button', { name: /^Play / }).first().click();
        await listener.waitForFunction(() => document.querySelector('audio')?.currentTime > 0.1);
        await listener.evaluate(() => sessionStorage.removeItem('multicata-welcome-seen'));
        const before = await listener.locator('audio').evaluate(audio => audio.currentTime);
        await listener.locator('.member-menu summary').click();
        await listener.getByRole('link', { name: 'Search MultiCata', exact: true }).click();
        const frame = listener.frameLocator('.player-page');
        await frame.getByRole('heading', { name: 'Search' }).waitFor();
        await listener.waitForFunction(time => document.querySelector('audio').currentTime > time, before);
        assert.equal(await letter(frame).count(), 0);

        const member = await open(ids[0], 1440);
        await member.goto(base + 'index.html');
        await member.locator('.member-menu summary').click();
        await member.getByRole('link', { name: 'Following' }).waitFor();
        assert.equal(await letter(member).count(), 0);
        assert.equal(await member.evaluate(() => sessionStorage.getItem('multicata-welcome-seen')), null);
        for (const width of [320, 1440]) {
            await member.setViewportSize({ width, height: 700 });
            await member.goto(new URL('/404.html', base).href);
            await member.getByRole('heading', { name: 'Page not found' }).waitFor();
            await checkCat(member.locator('main img'));
            assert.ok(await member.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            assert.equal(await member.getByRole('link', { name: 'Back to MultiCata' }).getAttribute('href'), '/');
        }
        assert.deepEqual(errors, []);
        console.log('Welcome letter desktop, mobile, signup, session, opt-out, signed-in and uninterrupted-playback checks passed.');
    } finally {
        await browser.close();
        server.close();
        await db.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
