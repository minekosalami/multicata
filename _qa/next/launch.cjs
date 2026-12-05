const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {database,asUser,ids}=require('./local-db.cjs');
const {openVisitor,server}=require('./runtime.cjs');
const {randomUUID}=require('node:crypto');
const check=assert.ok;
(async()=>{
    const db=await database();
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    let browser;
    try{
        browser=await chromium.launch({channel:'chrome'});
        const errors=[],p=await openVisitor(browser,db,errors,ids[0],390);
        await p.addInitScript(()=>{
            window.gridMoves=0;
            const before=Element.prototype.before;
            Element.prototype.before=function(...children){
                if(this.matches('[data-home-radio]'))window.gridMoves++;
                return before.apply(this,children);
            };
        });
        await p.goto(base+'/html/index.html');
        await p.getByText('Customize homepage',{exact:true}).waitFor();
        const gridMoves=await p.evaluate(()=>window.gridMoves);
        const hero=await p.locator('.welcome-print img').evaluate(async img=>{
            await img.decode();
            return {bytes:performance.getEntriesByName(img.currentSrc)[0]?.encodedBodySize,
                decoded:img.naturalWidth===Number(img.getAttribute('width'))};
        });
        await p.locator('.member-menu summary').click();
        await p.locator('.member-menu button').focus();
        await p.keyboard.press('Tab');
        const menuClosed=await p.locator('.member-menu').evaluate(menu=>!menu.open);
        await p.setViewportSize({width:568,height:320});
        await p.locator('.member-menu summary').click();
        await p.waitForFunction(()=>document.querySelector('.member-menu[open] > div')?.getBoundingClientRect().bottom<=innerHeight);
        await p.keyboard.press('Escape');
        assert(await p.locator('.member-menu summary').evaluate(el=>el===document.activeElement));
        const id=(await db.query("insert into articles(author,title,body,published) values($1,'Read through an outage',repeat('Fixture body. ',12),true) returning id",[ids[1]])).rows[0].id;
        for(const table of ['profiles','article_moderators']){
            await p.route('**/js/backend.js',async route=>{
                const res=await route.fetch();
                const shim="\nconst originalFrom=supabaseClient.from;supabaseClient.from=(name)=>{const q=originalFrom(name);if(name==="+JSON.stringify(table)+")q.maybeSingle=async()=>({error:{message:'Temporary fixture outage'}});return q;};";
                await route.fulfill({response:res,body:await res.text()+shim});
            });
            await p.goto(base+'/html/article.html?id='+id);
            await p.waitForFunction(()=>document.querySelector('#article-detail')?.textContent.match(/try again|More by this author/i));
            // Wait for the role lookup, which follows the first render.
            await p.waitForFunction(()=>document.querySelector('#article-detail')?.textContent.match(/try again|comments|replies|discussion/i));
            const readable=await p.locator('.article-prose').count()===1;
            console.log(JSON.stringify({table,readable}));
            check(readable,'Article body should survive an optional lookup failure');
            await p.unroute('**/js/backend.js');
        }
        console.log(JSON.stringify({gridMoves,menuClosed,hero,errors}));
        check(gridMoves===1 && menuClosed && hero.decoded && !errors.length,'Homepage layout, menu and decoded artwork');
        await p.route('**/js/backend.js',async route=>{
            const res=await route.fetch();
            const shim=`
                const events=[];
                supabaseClient.auth.onAuthStateChange=fn=>{
                    events.push(fn);
                    queueMicrotask(()=>fn('INITIAL_SESSION',localStorage.fixtureUser?{user:{id:localStorage.fixtureUser}}:null));
                    return {data:{subscription:{unsubscribe(){}}}};
                };
                window.changeAccount=id=>{if(id)localStorage.fixtureUser=id;else delete localStorage.fixtureUser;for(const fn of events)fn(id?'SIGNED_IN':'SIGNED_OUT',id?{user:{id}}:null);};
                supabaseClient.auth.resetPasswordForEmail=async()=>({error:null});
                supabaseClient.auth.verifyOtp=async({token})=>token==='123456'?{data:{session:{user:{id:localStorage.fixtureUser}}}}:{error:{message:'Expired fixture code'}};
                supabaseClient.auth.updateUser=async()=>{window.fixtureUpdates=(window.fixtureUpdates||0)+1;return {error:null};};
            `;
            await route.fulfill({response:res,body:await res.text()+shim});
        });
        await p.goto(base+'/html/reset.html#error=access_denied&error_code=otp_expired');
        await p.getByText('This reset link is invalid or expired. Request a new one.').waitFor();
        assert.equal(await p.evaluate(()=>location.hash),'');
        assert(await p.locator('#setPassword').isHidden());
        await p.goto(base+'/html/reset.html');
        await p.locator('#recoveryEmail').fill('sample@example.test');
        await p.getByRole('button',{name:'Send reset email'}).click();
        await p.locator('#recoveryCode').fill('000000');
        await p.getByRole('button',{name:'Verify code'}).click();
        await p.getByText(/Could not verify the code/).waitFor();
        async function verify(){
            await p.locator('#recoveryCode').fill('123456');
            await p.getByRole('button',{name:'Verify code'}).click();
            await p.locator('#newPassword').fill('fixture-only');
        }
        await verify();
        await p.locator('#repeatPassword').fill('different');
        await p.getByRole('button',{name:'Save new password'}).click();
        await p.getByText('The passwords do not match.').waitFor();
        await p.evaluate(id=>window.changeAccount(id),ids[1]);
        assert(await p.locator('#setPassword').isHidden());
        assert.equal(await p.locator('#newPassword').inputValue(),'');
        assert(!await p.evaluate(()=>window.fixtureUpdates));
        await p.locator('#haveCode').click();
        await verify();
        await p.locator('#repeatPassword').fill('fixture-only');
        await p.getByRole('button',{name:'Save new password'}).click();
        await p.getByText('Your password has been updated.').waitFor();
        assert.equal(await p.evaluate(()=>window.fixtureUpdates),1);
        await p.reload();
        await p.locator('#haveCode').click();
        await p.locator('#codeEmail').fill('sample@example.test');
        await verify();
        await p.locator('#repeatPassword').fill('fixture-only');
        await p.evaluate(id=>{localStorage.fixtureUser=id;},ids[1]);
        await p.getByRole('button',{name:'Save new password'}).click();
        assert(await p.locator('#setPassword').isHidden());
        assert.equal(await p.locator('#newPassword').inputValue(),'');
        assert(!await p.evaluate(()=>window.fixtureUpdates));
        await p.goto(base+'/html/writing.html');
        await p.getByLabel('Title',{exact:true}).fill('Private fixture');
        const reload=p.waitForEvent('domcontentloaded');
        await p.evaluate(()=>window.changeAccount(null));
        await reload;
        await p.getByLabel('Title',{exact:true}).waitFor();
        assert.equal(await p.getByLabel('Title',{exact:true}).inputValue(),'');
        console.log('Passed recovery request, rejected code, mismatch, account switch, update and writing-session invalidation');
        let voters=0;
        for(const count of [1,10,25,50,100]){
            const users=Array.from({length:count},()=>randomUUID());
            for(const user of users)await db.query('insert into auth.users(id) values($1)',[user]);
            const start=performance.now();
            const times=await Promise.all(users.map(async user=>{
                const begin=performance.now();
                await asUser(db,user,async tx=>{
                    assert((await tx.query('select * from music_page()')).rows.length);
                    await tx.query('select radio_state()');
                    assert.equal((await tx.query('select * from home_posts()')).rows.length,1);
                    await tx.query("select music_reaction($1,'like')",[ids[0]]);
                });
                const res=await fetch(base+'/audio/GrassCatsPopM.mp3',{headers:{Range:'bytes=0-8191'}});
                assert.equal(res.status,206);
                assert.equal((await res.arrayBuffer()).byteLength,8192);
                return performance.now()-begin;
            }));
            times.sort((a,b)=>a-b);
            voters+=count;
            const votes=await db.query('select count(*)::int as n from music_votes where record_id=$1',[ids[0]]);
            assert.equal(votes.rows[0].n,voters);
            console.log(JSON.stringify({users:count,p50ms:Math.round(times[Math.ceil(count*.5)-1]),p95ms:Math.round(times[Math.ceil(count*.95)-1]),totalMs:Math.round(performance.now()-start),rssMiB:Math.round(process.memoryUsage().rss/1048576)}));
            assert(performance.now()-start<30000,'Local stage exceeded safety budget');
        }
        const [writer,recipient]=ids;
        const {owner:moderator}=require('../radio/station.cjs');
        await db.query('insert into auth.users(id) values($1)',[moderator]);
        const act=(user,sql,args=[])=>asUser(db,user,tx=>tx.query(sql,args));
        await db.query('insert into article_moderators(member) values($1)',[moderator]);
        const article=(await act(writer,"insert into articles(title,body,published) values('Studio note',repeat('Music ',20),true) returning id,revision")).rows[0];
        const key=writer+'/creator-music/'+randomUUID()+'.mp3';
        await Promise.all([
            act(writer,"insert into posts(user_id,content) values($1,'Mixed workflow fixture')",[writer]),
            act(writer,"insert into private_messages(sender,recipient,body) values($1,$2,'Mixed workflow fixture')",[writer,recipient]),
            act(writer,"insert into storage.objects(bucket_id,name,owner_id,metadata) values('media-staging',$1,$2,$3)",[key,writer,{size:8192}]),
            act(moderator,'select set_article_feature($1,$2,true,$3)',[article.id,article.revision,'']),
            act(null,'select radio_preview()'),
            fetch(base+'/audio/GrassCatsPopM.mp3',{headers:{Range:'bytes=0-8191'}}).then(async r=>assert.equal((await r.arrayBuffer()).byteLength,8192))
        ]);
        assert.equal((await act(recipient,"select id from private_messages where body='Mixed workflow fixture'")).rows.length,1);
        assert.equal((await act(moderator,"select id from private_messages where body='Mixed workflow fixture'")).rows.length,0);
        assert.equal((await db.query('select actor from mc_internal.feature_events where article=$1 and featured',[article.id])).rows[0].actor,moderator);
        assert.equal((await db.query('select name from storage.objects where name=$1',[key])).rows.length,1);
        console.log('PASS overlapping post, message, media metadata, station read, audio range and moderator approval');
    }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));await db.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
