// Disposable PostgreSQL model. Real Storage deletion uses its API, never metadata SQL.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {database,ids}=require('./local-db.cjs');
(async()=>{
    const db=await database(),[reader,artist]=ids;
    try{
        // These two managed base-table FKs are present in the linked project's metadata.
        await db.exec('alter table profiles add foreign key(user_id) references auth.users(id) on delete cascade; alter table posts add foreign key(user_id) references auth.users(id) on delete cascade');
        const {id:draft}=(await db.query("insert into articles(author,title,body) values($1,'Private recording',repeat('Draft ',24)) returning id",[artist])).rows[0];
        const derivative='radio-streams-v1/streams/'+reader+'.mp3';
        const files=[['article-images',draft+'/art.png'],['creator-music',derivative],['avatars',artist+'/photo.jpg']];
        for(const [bucket,key] of files)await db.query('insert into storage.objects(bucket_id,name,metadata) values($1,$2,$3)',[bucket,key,{size:48}]);
        await db.query('update mc_radio.assets set stream_path=$1 where music=$2',[derivative,reader]);
        await db.query("insert into private_messages(sender,recipient,body) values($1,$2,'Fixture')",[artist,reader]);
        await db.query("insert into messages(user_id,message) values($1,'Chat fixture')",[artist]);
        await db.query("insert into storage.objects(bucket_id,name,metadata) values('avatars',$1,$2)",[reader+'/untouched.jpg',{size:8}]);
        const query=fs.readFileSync('ops/account-cleanup-inventory.sql','utf8').replaceAll(":'member_id'","$1");
        const before=await db.query(query,[artist]);
        assert.deepEqual(Object.fromEntries(before.rows.map(r=>[r.bucket_id,Number(r.objects)])),{'creator-music':4,avatars:1,'article-images':1});
        const candidateKeys=query.slice(0,query.indexOf('select bucket_id,count'))+'select bucket_id,name '+query.slice(query.indexOf('from storage.objects,subject'),query.indexOf('group by bucket_id;'));
        const objects=(await db.query('select bucket as bucket_id,path as name from erasure_files($1)',[artist])).rows;
        assert.equal(objects.length,(await db.query(candidateKeys,[artist])).rows.length);
        // Simulate successful Storage API deletions of exactly the inventoried fixture objects.
        for(const {bucket_id,name} of objects)await db.query('delete from storage.objects where bucket_id=$1 and name=$2',[bucket_id,name]);
        await db.query('select erasure_finish($1)',[artist]);
        await db.query('delete from auth.users where id=$1',[artist]);
        for(const [table,where] of [['profiles','user_id'],['posts','user_id'],['articles','author'],['tracks','user_id'],['private_messages','sender']]){
            assert.equal((await db.query('select 1 from '+table+' where '+where+'=$1',[artist])).rows.length,0);
        }
        assert.equal((await db.query(query,[artist])).rows.length,0);
        assert.equal((await db.query('select name from storage.objects where name=$1',[reader+'/untouched.jpg'])).rows.length,1);
        assert.equal((await db.query('select 1 from messages where user_id=$1',[artist])).rows.length,0);
        console.log('PASS disposable erasure rehearsal: six owned objects, draft/art/derivative, relational cascades, unrelated file preserved; owned shared-chat messages removed');
    }finally{await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
