const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {database,ids,asUser} = require('./local-db.cjs');
const {openVisitor,server} = require('./runtime.cjs');
const {owner} = require('../radio/station.cjs');

(async()=>{
    const db=await database(), errors=[];
    let browser;
    try {
        await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
        const base='http://127.0.0.1:'+server.address().port+'/html/';
        await db.query('insert into auth.users(id) values($1)',[owner]);
        await db.query('insert into article_moderators values($1)',[owner]);
        browser=await chromium.launch({channel:'chrome'});
        const member=await openVisitor(browser,db,errors,ids[0],360);
        await member.goto(base+'posts.html');
        await member.locator('#compose-post').click();
        await member.locator('#postContent').fill('Link to https://warzone.ws/test');
        await member.evaluate(()=>{
            const send=window.qaDB;window.moderationRequests=[];window.postRequests=0;
            window.qaDB=(id,req)=>{
                if(req.name?.startsWith('automod_'))moderationRequests.push(req.name);
                if(req.op==='insert' && req.table==='posts')postRequests++;
                return send(id,req);
            };
        });
        await member.locator('#postButton').click();
        await member.getByText(/This submission links to a blocked domain/).waitFor();
        assert.deepEqual(await member.evaluate(()=>[postRequests,moderationRequests.length]),[1,0]);
        await member.goto(base+'moderation.html');
        await member.getByText('Moderator access required.').waitFor();
        assert.equal(await member.getByText('AutoMod',{exact:true}).count(),0);
        await asUser(db,ids[0],tx=>tx.query("insert into messages(user_id,message) values($1,$2)",[ids[0],'I will hurt you. Quoted for review.']));
        const mod=await openVisitor(browser,db,errors,owner,360);
        const media=[];mod.on('request',r=>{if(r.url().includes('/storage/') || r.resourceType()==='media')media.push(r.url());});
        await mod.goto(base+'moderation.html');
        await mod.getByText('AutoMod',{exact:true}).click();
        await mod.getByRole('button',{name:'View text excerpt'}).click();
        await mod.getByText(/Quoted for review/i).waitFor();
        await mod.getByRole('button',{name:'Dismiss flag'}).click();
        await mod.getByLabel('AutoMod section').selectOption('Rules');
        const rule=mod.locator('article').filter({hasText:'Threats and harassment'});
        await rule.getByRole('button',{name:'Disable',exact:true}).click();
        await rule.getByRole('button',{name:'Enable',exact:true}).click();
        await rule.getByRole('button',{name:'Disable',exact:true}).waitFor();
        assert.deepEqual(media,[]);assert.deepEqual(errors,[]);
        console.log('PASS mobile AutoMod dashboard, rejection explanation, one submission write, no extra moderation requests, explicit text review and zero remote media loads');
    } finally {await browser?.close();server.close();await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
