const assert = require('node:assert/strict');
const {database, asUser, ids} = require('./local-db.cjs');
const {owner} = require('../radio/station.cjs');

(async () => {
    const db = await database();
    const [member, other] = ids;
    const run = (user, sql, params=[]) => asUser(db,user,tx=>tx.query(sql,params));
    const queue = async section => (await run(owner,'select automod_queue($1) rows',[section])).rows[0].rows;
    const action = (task,subject,desired=null) => run(owner,'select automod_review($1,$2,$3) v',[task,String(subject),desired]);
    const post = text => run(member,'insert into posts(user_id,content) values($1,$2) returning id',[member,text]);
    const chat = text => run(member,'insert into messages(user_id,message) values($1,$2)',[member,text]);
    const prohibited = 'ki'+'kes';
    try {
        await db.query('insert into auth.users(id) values($1)',[owner]);
        await db.query('insert into article_moderators values($1)',[owner]);
        for (const user of [null,member]) {
            await assert.rejects(run(user,"select automod_queue('History')"));
            await assert.rejects(run(user,"select automod_review('Rule','Duplicate spam',false)"));
            await assert.rejects(run(user,'select * from mc_internal.automod_events'));
        }
        const legit=await post("I disagree with that religion and that policy. This update is damn clumsy. The armor has chinks in it.");
        await post('I like spike art and spicy music. https://example.org/archive/warzone.ws');
        assert.equal((await queue('Flags')).length,0);
        await assert.rejects(post(prohibited),/AutoMod: Remove/);
        await assert.rejects(run(member,'update posts set content=$1 where id=$2',[prohibited,legit.rows[0].id]),/AutoMod:/);
        await assert.rejects(run(member,'update profiles set bio=$1 where user_id=$2',[prohibited,member]),/AutoMod:/);
        await assert.rejects(run(member,"select leave_comment('track',$1,$2)",[ids[0],prohibited]),/AutoMod:/);
        await assert.rejects(run(other,"select edit_song($1,'A title',$2,'Me','Pop')",[ids[0],prohibited]),/AutoMod:/);
        await assert.rejects(run(other,"select publish_release(gen_random_uuid(),0,$1,$2)",[
            {title:prohibited,genre:'Pop'}, JSON.stringify([{id:ids[0],title:'A song'}])
        ]),/AutoMod:/);
        await assert.rejects(chat('https://www.warzone.ws/test'),/blocked domain/);
        await action('Domain','unsafe.example',true);
        await assert.rejects(post('Visit https://music.unsafe.example:443'),/blocked domain/);
        await assert.rejects(post('Visit https://%75nsafe.example./page'),/blocked domain/);
        await action('Domain','unsafe.example',false);
        await action('Rule','Discriminatory slurs',false);await chat(prohibited);await action('Rule','Discriminatory slurs',true);
        const draft=(await run(member,'insert into articles(title,body) values($1,repeat($2,35)) returning id',[prohibited,'text '])).rows[0].id;
        await assert.rejects(run(member,'update articles set published=true where id=$1',[draft]),/AutoMod:/);
        await chat('In the play, the villain says "I will hurt you."');
        await chat('A shortened link: https://bit.ly/fixture');
        const flags=await queue('Flags');assert.equal(flags.length,2);assert(flags[0].priority);
        const evidence=await action('Evidence',flags[0].id);assert.match(evidence.rows[0].v,/in the play/);
        assert(!('sample' in flags[0]));assert.equal((await queue('Restrictions')).length,0);
        await action('Escalate',flags[1].id);await action('Dismiss',flags[0].id);
        const repeated='Subscription giveaway! Join my promotion today.';
        for(let i=0;i<3;i++)await chat(repeated);
        await assert.rejects(post('A fourth submission'),/Posting is paused/);
        await run(member,"select send_support('Appeal a ban','Please review my posting restriction.','')");
        assert.equal((await run(owner,"select review_cases('Appeals') as r")).rows[0].r.length,1);
        assert.equal((await queue('Restrictions')).length,1);
        await action('Reverse',member);await chat('Thanks!');
        // An expired automatic pause never needs moderator intervention.
        await db.query("insert into mc_internal.automod_limits values($1,now()-interval '1 second','Expired fixture')",[member]);
        await chat('Back after expiry');
        assert.equal((await queue('Restrictions')).length,0);
        for(let i=0;i<20;i++)await chat('Fixture conversation '+i);
        assert((await queue('Flags')).some(r=>r.reason.startsWith('High posting volume')));
        const before=(await queue('Flags')).length;
        const msg=(await run(member,'insert into private_messages(sender,recipient,body) values($1,$2,$3) returning id',[member,other,prohibited+' I will hurt you'])).rows[0].id;
        assert.equal((await queue('Flags')).length,before);
        await run(other,"select report_content('message',$1,'Serious safety report','Please review')",[msg]);
        const safety=(await queue('Flags')).find(r=>r.source==='report');assert(safety.priority);
        assert.match((await action('Evidence',safety.id)).rows[0].v,/Please review/);
        await run(owner,"select automod_review('Escalate report',$1)",[safety.target]);
        await db.query("update community_limits set minute=date_trunc('minute',now()),n=24 where owner=$1 and action='private_messages'",[member]);
        await run(member,"insert into private_messages(sender,recipient,body) values($1,$2,'Private fixture')",[member,other]);
        assert((await queue('Flags')).some(r=>r.reason==='High one-minute activity: private_messages'));
        const activeRules=await queue('Rules');assert(activeRules.every(r=>r.enabled));
        const firstPage=await queue('History');
        assert(firstPage.length<=25);
        const after=await run(owner,"select automod_queue('History',25) page");
        assert(after.rows[0].page.every(r=>!firstPage.some(first=>first.id===r.id)));
        assert((await queue('History')).some(r=>r.actor===owner));
        console.log('PASS public edits, draft publication, contextual flags, domain controls, moderator isolation, abuse limits, reversals, appeals, private messages and deliberate report escalation');
    } finally { await db.close(); }
})().catch(error=>{ console.error(error); process.exitCode=1; });
