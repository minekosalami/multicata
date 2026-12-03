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
    try {
        const desktop = await open(null, 1440);
        await desktop.goto(base + 'index.html');
        await letter(desktop).waitFor();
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
        await letter(returning).waitFor();
        await returning.context().close();

        const mobile = await open(null, 360);
        await mobile.emulateMedia({ reducedMotion: 'reduce' });
        await mobile.setViewportSize({ width: 320, height: 560 });
        await mobile.goto(base + 'articles.html');
        await letter(mobile).waitFor();
        assert.equal(await letter(mobile).evaluate(dialog => getComputedStyle(dialog).animationName), 'none');
        const layout = await letter(mobile).evaluate(dialog => {
            const box = dialog.getBoundingClientRect();
            return box.x >= 0 && box.right <= innerWidth && box.y >= 0 && box.bottom <= innerHeight
                && dialog.scrollWidth <= dialog.clientWidth;
        });
        assert.ok(layout, 'mobile letter fits its viewport');
        await letter(mobile).getByRole('link', { name: 'Create an account' }).click();
        await mobile.waitForURL('**/account.html#signupUsername');
        await mobile.getByRole('button', { name: 'Create Account' }).waitFor();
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
        await listener.getByRole('button', { name: /^Play / }).first().click();
        await listener.waitForFunction(() => document.querySelector('audio')?.currentTime > 0.1);
        await listener.evaluate(() => sessionStorage.removeItem('multicata-welcome-seen'));
        const before = await listener.locator('audio').evaluate(audio => audio.currentTime);
        await listener.getByRole('link', { name: 'Search', exact: true }).click();
        const frame = listener.frameLocator('.player-page');
        await frame.getByRole('heading', { name: 'Search' }).waitFor();
        await listener.waitForFunction(time => document.querySelector('audio').currentTime > time, before);
        assert.equal(await letter(frame).count(), 0);

        const member = await open(ids[0], 1440);
        await member.goto(base + 'index.html');
        await member.getByRole('link', { name: 'Following' }).waitFor();
        assert.equal(await letter(member).count(), 0);
        assert.equal(await member.evaluate(() => sessionStorage.getItem('multicata-welcome-seen')), null);
        assert.deepEqual(errors, []);
        console.log('Welcome letter desktop, mobile, signup, session, opt-out, signed-in and uninterrupted-playback checks passed.');
    } finally {
        await browser.close();
        server.close();
        await db.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
