const assert=require('node:assert/strict');
const {database,asUser,ids}=require('./local-db.cjs');
(async()=>{
    const db=await database(),[member,artist]=ids;
    const run=(id,sql,params)=>asUser(db,id,tx=>tx.query(sql,params));
    try{
        for(const [table,limit,column] of [['posts',8,'content'],['messages',30,'message']]){
            const insert=id=>run(id,'insert into '+table+'(user_id,'+column+') values($1,$2)',[id,'Fixture note']);
            await insert(member);
            await db.query("update community_limits set minute=date_trunc('minute',clock_timestamp()),n=$2 where owner=$1 and action=$3",[member,limit,table]);
            await assert.rejects(insert(member),/Please wait a minute/);
            await insert(artist);
            assert.equal((await db.query('select count(*)::int n from '+table+' where user_id=$1',[member])).rows[0].n,1);
        }
        const upload=(bucket,name,owner,size)=>db.query('insert into storage.objects(bucket_id,name,owner_id,metadata) values($1,$2,$3,$4)',[bucket,name,owner,{size}]);
        const artwork=artist+'/community-images/'+artist+'.jpg';
        const insertArtwork=(tx, metadata)=>tx.query("insert into storage.objects(bucket_id,name,owner_id,metadata) values('media-staging',$1,$2,$3)",[artwork,artist,metadata]);
        await asUser(db,artist,async tx=>{
            // Storage rolls this probe back before uploading bytes and finalizing.
            await tx.exec('savepoint permission_probe');
            await insertArtwork(tx,{mimetype:'image/jpeg'});
            await tx.exec('rollback to savepoint permission_probe');
        });
        await assert.rejects(asUser(db,artist,tx=>insertArtwork(tx,{size:5242881})),/Image exceeds 5 MiB/);
        await asUser(db,artist,tx=>insertArtwork(tx,{size:5242880}));
        // Seed a near-full account, preserving the real per-object upload cap.
        for(let n=0;n<20;n++)await upload('creator-music',member+'/part'+n,member,50*1024*1024);
        await upload('post-images',member+'/last.jpg',member,4*1024*1024);
        await assert.rejects(upload('creator-music',member+'/extra',member,21*1024*1024),/Media storage limit/);
        await upload('creator-music',member+'/fits',member,20*1024*1024);
        await assert.rejects(db.query("update storage.objects set metadata='{\"size\":20971521}' where name=$1",[member+'/fits']),/Media storage limit/);
        await db.query("delete from storage.objects where name=$1",[member+'/fits']);
        await upload('avatars',member+'/avatar',member,5242880);
        await upload('creator-music',artist+'/small',artist,5);
        await db.query("update mc_internal.media_usage set upload_minute=date_trunc('minute',clock_timestamp()),uploads=30 where member=$1",[artist]);
        await assert.rejects(upload('avatars',artist+'/burst',artist,9),/Please wait a minute/);
        await db.query("update mc_internal.media_usage set upload_minute=now()-interval '2 minutes' where member=$1",[artist]);
        await upload('avatars',artist+'/retry',artist,9);
        await assert.rejects(run(member,'select * from mc_internal.media_usage'));
        await assert.rejects(run(member,'select * from mc_internal.feature_events'));
        const row=(await db.query("insert into articles(author,title,body,published) values($1,'Feature audit',repeat('draft ',20),true) returning id,revision",[member])).rows[0];
        const {owner}=require('../radio/station.cjs');
        await db.query('insert into auth.users(id) values($1)',[owner]);
        await db.query('insert into article_moderators values($1)',[owner]);
        await run(owner,'select set_article_feature($1,$2,true,$3)',[row.id,row.revision,'']);
        assert.equal((await db.query('select actor from mc_internal.feature_events where article=$1 and featured',[row.id])).rows[0].actor,owner);
        const exhaust=(action,limit)=>db.query("insert into community_limits values($1,$2,date_trunc('minute',clock_timestamp()),$3) on conflict(owner,action) do update set minute=excluded.minute,n=excluded.n",[member,action,limit]);
        await exhaust('writing_votes',90);
        await assert.rejects(run(member,'insert into writing_votes(article,value) values($1,1)',[row.id]),/Please wait a minute/);
        await exhaust('articles',30);
        await assert.rejects(run(member,"update articles set title='Uncommitted title' where id=$1",[row.id]),/Please wait a minute/);
        await exhaust('writing_reports',12);
        await assert.rejects(run(member,"insert into writing_reports(article,reason) values($1,'Fixture report')",[row.id]),/Please wait a minute/);
        const msg=(await run(artist,"insert into private_messages(sender,recipient,body) values($1,$2,'Fixture') returning id",[artist,member])).rows[0];
        await exhaust('message_reports',12);
        await assert.rejects(run(member,"insert into message_reports(message_id,reporter,reason) values($1,$2,'Fixture report')",[msg.id,member]),/Please wait a minute/);
        await db.query("update mc_internal.media_usage set objects=1000 where member=$1",[artist]);
        await assert.rejects(upload('avatars',artist+'/overflow',artist,1),/Media storage limit/);
        assert.equal((await db.query("select has_function_privilege('anon','public.set_article_feature(uuid,integer,boolean,text)','execute') ok")).rows[0].ok,false);
        assert.equal((await db.query("select has_function_privilege('authenticated','public.log_feature()','execute') ok")).rows[0].ok,false);
        await exhaust('profiles',30);
        await assert.rejects(run(member,"update profiles set bio='Over budget' where user_id=$1",[member]),/Please wait a minute/);
        await exhaust('music_favorites',90);
        await assert.rejects(run(member,"select music_reaction($1,'save')",[artist]),/Please wait a minute/);
        console.log('PASS independent chat/post limits, cross-bucket accounting, resizing, delete reclamation, private counters and moderation attribution');
    }finally{await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
