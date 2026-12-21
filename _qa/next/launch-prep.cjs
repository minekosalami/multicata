const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {database,asUser,ids}=require('./local-db.cjs');
const {rpc,owner}=require('../radio/station.cjs');
const {server,openVisitor}=require('./runtime.cjs');
const notice='The mCata radio is disabled until data is migrated to Cloudflare R2. Sorry for the inconvenience.';
(async()=>{
    const db=await database();
    await db.query('insert into auth.users(id) values($1)',[owner]);
    await db.query('insert into article_moderators values($1)',[owner]);
    await assert.rejects(db.query('insert into article_moderators values($1)',[ids[2]]),{code:'23514'});
    const count=async sql=>(await db.query(sql)).rows[0].n;
    const history=()=>count('select count(*)::int n from mc_radio.history');
    const before=await history();
    for(const id of [null,ids[0],owner])assert((await rpc(db,id,'radio_state()')).disabled);
    await db.query('select mc_radio.tick()');
    assert.equal(await history(),before);
    await assert.rejects(rpc(db,owner,"radio_manage('list','{}')"));
    await assert.rejects(rpc(db,owner,'radio_announce_next($1,$2,2)',['unused','Fixture']));
    await assert.rejects(rpc(db,ids[0],'radio_vote($1,$2)',ids.slice(0,2)));
    await assert.rejects(db.query("select radio_verify_object('fixture')"));
    assert.equal(await rpc(db,owner,'radio_can_edit()'),false);
    await assert.rejects(asUser(db,owner,tx=>tx.query('select mc_radio.set_available(true)')));
    const act=(id,sql,args=[])=>asUser(db,id,tx=>tx.query(sql,args));
    const key=ids[0]+'/creator-music/'+ids[1]+'.wav';
    await act(ids[0],"insert into storage.objects(bucket_id,name,metadata) values('media-staging',$1,$2)",[key,{size:100}]);
    assert.equal((await act(ids[0],"select * from storage.objects where bucket_id='media-staging'")).rows.length,0);
    await assert.rejects(act(ids[1],"insert into storage.objects(bucket_id,name) values('media-staging',$1)",[key]));
    await db.query("delete from storage.objects where bucket_id='media-staging' and name=$1",[key]);
    await assert.rejects(act(ids[0],"insert into storage.objects(bucket_id,name) values('media-staging',$1)",[key]));
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const base='http://127.0.0.1:'+server.address().port+'/html/';
    const browser=await chromium.launch({channel:'chrome'});
    try{
        const errors=[],guest=await openVisitor(browser,db,errors,null);
        let activity=0;
        guest.on('request',r=>{if(/radio-(host|view|control|media)\.js|\/rpc\/radio_|\/realtime\/|radio-announcements\/|radio-streams-v1\/|\.(mp3|wav)(\?|$)/.test(r.url()))activity++;});
        await guest.addInitScript(()=>{window.radioTasks=0;});
        await guest.route('**/js/backend.js',async route=>{
            const response=await route.fetch();
            await route.fulfill({response,body:await response.text()+`
              const savedRpc=supabaseClient.rpc;supabaseClient.rpc=(name,...args)=>{if(name.startsWith('radio_'))window.radioTasks++;return savedRpc(name,...args)};
              const channel=supabaseClient.channel;supabaseClient.channel=(name,...args)=>{if(name.includes('radio'))window.radioTasks++;return channel?.(name,...args)};
            `});
        });
        for(const width of [320,390,1280]){
            await guest.setViewportSize({width,height:720});
            for(const file of ['index','radio','radio-control']){
                await guest.goto(base+file+'.html');
                if(file==='index'){
                    assert(await guest.locator('[data-home-radio]').isHidden());
                    await guest.locator('.member-menu summary').click();
                    assert.equal(await guest.getByRole('link',{name:'mCata Radio',exact:true}).count(),0);
                    await guest.keyboard.press('Escape');
                }else{
                    const panel=guest.getByText(notice,{exact:true});await panel.waitFor();
                    await panel.scrollIntoViewIfNeeded();
                    assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
                }
                assert.equal(await guest.locator('[data-power],#record,[data-air]').count(),0);
                await guest.evaluate(()=>window.dispatchEvent(new Event('online')));
                assert.equal(await guest.evaluate(()=>window.radioTasks),0);
            }
        }
        assert.equal(activity,0);
        await guest.goto(base+'support.html');
        await guest.getByLabel('What do you need help with?').selectOption('Report a user or content');
        await guest.getByLabel('Message',{exact:true}).fill('Private synthetic report.');
        await guest.getByRole('button',{name:'Send message'}).click();
        await guest.getByText('Message sent to @lliosette.').waitFor();
        const ticket=(await rpc(db,owner,'support_inbox()'))[0].id;
        for(const id of [null,ids[0],ids[2]]){
            await assert.rejects(rpc(db,id,'support_inbox()'));
            await assert.rejects(rpc(db,id,'resolve_support($1)',[ticket]));
        }
        const mod=await openVisitor(browser,db,errors,owner,390);
        await mod.goto(base+'moderation.html');
        const review=mod.getByRole('combobox',{name:'Review queue'});
        await review.selectOption('Contact');
        await mod.getByText('Private synthetic report.',{exact:false}).waitFor();
        await mod.getByRole('button',{name:'Mark resolved'}).click();
        await mod.getByText('No entries.',{exact:true}).waitFor();
        await review.selectOption('Resolved contact');
        await mod.getByText('Private synthetic report.',{exact:false}).waitFor();
        await db.query('delete from article_moderators where member=$1',[owner]);
        await assert.rejects(rpc(db,owner,'support_inbox()'));
        // Simulate a verified deletion on fixture rows only. Storage is a separate service.
        await rpc(db,ids[0],"send_support('Account deletion','Remove my fixture account','')");
        await act(ids[0],"insert into private_messages(sender,recipient,body) values($1,$2,'Fixture')",ids.slice(0,2));
        await db.query('delete from auth.users where id=$1',[ids[0]]);
        assert.equal(await count('select count(*)::int n from private_messages'),0);
        assert.equal(await count("select count(*)::int n from mc_internal.support_cases where topic='Account deletion' and member is null"),1);
        assert.deepEqual(errors,[]);
        await db.query("insert into mc_radio.queue(asset,timing,due,position) values($1,'exact',now()-interval '2 days',1),($1,'queue',null,2),($1,'exact',now()+interval '2 days',3)",[ids[1]]);
        // PGlite has no cron worker. Model its catalog and public scheduling contract.
        await db.exec(`create schema cron;
            create table cron.job(jobid bigint generated always as identity,jobname text unique,schedule text,command text);
            create function cron.schedule(text,text,text) returns bigint language sql as $$
                insert into cron.job(jobname,schedule,command) values($1,$2,$3) returning jobid $$;
            create function cron.unschedule(bigint) returns boolean language sql as $$
                delete from cron.job where jobid=$1 returning true $$;`);
        await db.query('select mc_radio.set_available(true)');
        await db.query('select mc_radio.set_available(true)');
        assert.equal(await count("select count(*)::int n from cron.job where jobname='mc-radio-clock' and command='select mc_radio.tick()'"),1);
        assert.equal((await db.query("select public from storage.buckets where id='radio-announcements'")).rows[0].public,true);
        assert.equal(await count('select count(*)::int n from mc_radio.suspended_queue'),2);
        assert.equal(await count('select count(*)::int n from mc_radio.queue'),1);
        assert((await rpc(db,null,'radio_state()')).current);
        db.radioFixtureEnabled=true;
        const live=await openVisitor(browser,db,errors,null);
        await live.goto(base+'radio.html');
        await live.locator('[data-air].on').waitFor();
        await db.query('select mc_radio.set_available(false)');
        await live.evaluate(async()=>{const radio=await multiCataPlayer.getRadio();await radio.refresh();await radio.power(true);if(radio.tuned)throw Error('Disabled host tuned in');});
        await live.getByText(notice,{exact:true}).waitFor();
        assert.equal(await live.getByRole('button',{name:'Radio power'}).count(),0);
        for(const file of ['index','radio','radio-control']){
            await guest.goto(base+file+'.html');
            await guest.waitForFunction(()=>window.radioTasks===1);
            if(file==='index')assert(await guest.locator('[data-home-radio]').isHidden());
            else await guest.getByText(notice,{exact:true}).waitFor();
            await guest.evaluate(()=>window.dispatchEvent(new Event('online')));
            assert.equal(await guest.evaluate(()=>window.radioTasks),1);
            assert.equal(await guest.locator('[data-power],#record').count(),0);
        }
        assert.deepEqual(errors,[]);
        await db.query('select mc_radio.set_available(false)');
        assert.equal(await count('select count(*)::int n from cron.job'),0);
        assert.equal((await db.query("select public from storage.buckets where id='radio-announcements'")).rows[0].public,false);
        assert((await rpc(db,null,'radio_preview()')).disabled);
        const send=(id,body)=>rpc(db,id,"send_support('Privacy',$1,'')",[body]);
        const message=await send(ids[1],'Fixture intake limit one');
        assert.equal(await send(ids[1],'Fixture intake limit one'),message);
        await send(ids[1],'Fixture intake limit two');
        await send(ids[1],'Fixture intake limit three');
        await assert.rejects(send(ids[1],'Fixture intake limit four'),/many messages/);
        await db.query("update mc_internal.support_cases set received_at=now()-interval '2 hours'");
        for(let i=0;i<20;i++)await send(null,'Guest limit fixture '+i);
        await assert.rejects(send(null,'Guest over minute limit'),/many messages/);
        await db.query("update mc_internal.support_cases set received_at=now()-interval '2 hours'");
        await db.query("insert into mc_internal.support_cases(topic,body,received_at) select 'Other','Daily fixture limit',now()-interval '2 hours' from generate_series(1,500-(select count(*)::int from mc_internal.support_cases))");
        await assert.rejects(send(null,'Guest over daily limit'),/many messages/);
        console.log('PASS support intake limits, duplicate handling, and idempotent radio clock registration and removal');
        console.log('PASS disabled receiver on 9 route/width pairs, zero radio requests/subscriptions, parked clock, suspended queue, guest intake, exclusive moderator review and disposable deletion');
    }finally{await browser.close();server.close();await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
