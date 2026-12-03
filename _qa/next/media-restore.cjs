const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const {database,asUser,ids}=require('./local-db.cjs');

(async()=>{
    const source=await database();
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'multicata-restore-'));
    const media=path.join(dir,'source'), recovered=path.join(dir,'recovered');
    const [reader,artist,third]=ids;
    let target;
    try{
        const recording=await fs.readFile('audio/GrassCatsPopM.mp3');
        const artwork=await fs.readFile('images/amanda.jpg');
        const known=new Map();
        async function save(bucket,key,bytes,existing=false){
            const relative=bucket+'/'+key, filename=path.join(media,relative);
            await fs.mkdir(path.dirname(filename),{recursive:true});
            await fs.writeFile(filename,bytes);
            known.set(relative,createHash('sha256').update(bytes).digest('hex'));
            if(existing)await source.query('update storage.objects set metadata=$3 where bucket_id=$1 and name=$2',[bucket,key,{size:bytes.length}]);
            else await source.query('insert into storage.objects(bucket_id,name,metadata) values($1,$2,$3)',[bucket,key,{size:bytes.length}]);
        }
        for(const {audio_path} of (await source.query('select audio_path from tracks')).rows)await save('creator-music',audio_path,recording,true);
        const cover=artist+'/cover.jpg', stream='radio-streams-v1/streams/'+reader+'.mp3', announcement=artist+'/notice.mp3';
        await save('community-images',cover,artwork);
        await save('creator-music',stream,recording);
        await save('radio-announcements',announcement,recording);
        await source.query('update tracks set art_path=$1 where id=$2',[cover,reader]);
        await source.query('update mc_radio.assets set stream_path=$1 where music=$2',[stream,reader]);
        await source.query("insert into mc_radio.assets(path,title,artist,provider,seconds) values($1,'Notice','Fixture','announcement',104)",[announcement]);
        const {id:draft}=(await source.query("insert into articles(author,title,body) values($1,'Offline draft',repeat('Private fixture ',10)) returning id",[artist])).rows[0];
        const illustration=draft+'/'+reader+'.jpg';
        await save('article-images',illustration,artwork);
        await source.query("update articles set body=body||$2 where id=$1",[draft,'\n\n![Photo](image:'+illustration+')']);
        await source.query("insert into private_messages(sender,recipient,body) values($1,$2,'Fixture note')",[artist,reader]);
        // Supply just the scheduler catalog that the managed backend normally owns.
        await source.exec('create schema cron; create table cron.job(jobname text,schedule text,command text,active boolean)');
        const definitions=await source.exec(await fs.readFile('ops/managed-schema.sql','utf8'));
        const managedSql=definitions.flatMap(result=>result.rows.map(row=>Object.values(row)[0])).join('\n');
        assert(managedSql.includes('mc_signup_username') && managedSql.includes('account_multicata_media') && managedSql.includes('create policy'));
        await source.exec('reset search_path');
        const {seed,owner,rpc}=require('../radio/station.cjs');
        await seed(source);
        const supportCase=await rpc(source,null,"send_support('Privacy','Private restore fixture','')");
        const announced=(await source.query("select id from mc_radio.assets where provider='announcement'")).rows[0].id;
        await rpc(source,owner,'radio_manage($1,$2)',['enqueue',{id:announced,timing:'exact',due:new Date(Date.now()+3600000).toISOString()}]);
        await rpc(source,reader,'music_reaction($1,$2)',[artist,'save']);
        await rpc(source,reader,'leave_comment($1,$2,$3,$4)',['track',artist,'Fixture comment',null]);
        await source.query("insert into articles(author,title,body,published) values($1,'Published fixture',repeat('Published fixture ',10),true)",[reader]);
        const audit=await fs.readFile('ops/recovery-checks.sql','utf8');
        const expected=(await source.query(audit)).rows[0].json_build_object;
        const inventory=await fs.readFile('ops/storage-inventory.sql','utf8');
        await fs.writeFile(path.join(dir,'storage.json'),JSON.stringify((await source.query(inventory)).rows[0].json_build_object));
        await fs.writeFile(path.join(dir,'database.gz'),Buffer.from(await (await source.dumpDataDir('gzip')).arrayBuffer()));
        await source.close();
        let recoveredDb=path.join(dir,'database.gz');
        if(process.env.MC_AGE_BIN){
            const {execFileSync}=require('node:child_process');
            const suffix=process.platform==='win32'?'.exe':'';
            const age=path.join(process.env.MC_AGE_BIN,'age'+suffix);
            const keygen=path.join(process.env.MC_AGE_BIN,'age-keygen'+suffix);
            const exec=(program,args)=>execFileSync(program,args,{cwd:dir,stdio:'pipe',encoding:'utf8'});
            exec(keygen,['-o','fixture-key']);
            const recipient=exec(keygen,['-y','fixture-key']).trim();
            exec('tar',['-cf','payload.tar','database.gz','source','storage.json']);
            exec(age,['-r',recipient,'-o','backup.age','payload.tar']);
            exec(age,['-d','-i','fixture-key','-o','verified.tar','backup.age']);
            await fs.mkdir(path.join(dir,'restored'));
            exec('tar',['-xf','verified.tar','-C','restored']);
            await fs.rename(path.join(dir,'restored/source'),recovered);
            recoveredDb=path.join(dir,'restored/database.gz');
            console.log('PASS independently decrypted database and media archive with an ephemeral fixture key');
        }else await fs.cp(media,recovered,{recursive:true,errorOnExist:true});
        target=new PGlite({loadDataDir:new Blob([await fs.readFile(recoveredDb)])});
        await target.exec(managedSql);
        assert.deepEqual((await target.query(audit)).rows[0].json_build_object,expected);
        const cases=await rpc(target,owner,'support_inbox()');
        assert(cases.some(item=>item.id===supportCase && item.body==='Private restore fixture'));
        for(const visitor of [null,reader,third])await assert.rejects(rpc(target,visitor,'support_inbox()'));
        await rpc(target,owner,'resolve_support($1)',[supportCase]);
        assert.equal((await rpc(target,owner,'support_inbox(true,0)'))[0].id,supportCase);
        console.log('PASS restored fixture preserved support case privacy, resolution and guest/member denial');
        assert.equal(await rpc(target,owner,'radio_can_edit()'),true);
        assert.equal(await rpc(target,third,'radio_can_edit()'),false);
        assert.equal((await target.query("select count(*)::int n from mc_radio.queue where asset=$1 and timing='exact'",[announced])).rows[0].n,1);
        assert.equal((await target.query('select count(*)::int n from music_favorites where owner=$1',[reader])).rows[0].n,1);
        const keys=(await target.query(`select 'creator-music/'||audio_path k from tracks
          union all select 'community-images/'||art_path from tracks where art_path is not null
          union all select 'creator-music/'||stream_path from mc_radio.assets where stream_path is not null
          union all select 'radio-announcements/'||path from mc_radio.assets where provider='announcement'
          union all select 'article-images/'||substring(body from 'image:([^)]+)') from articles where body like '%(image:%'`)).rows.map(x=>x.k);
        assert.deepEqual(keys.sort(),[...known.keys()].sort());
        for(const key of keys)assert.equal(createHash('sha256').update(await fs.readFile(path.join(recovered,key))).digest('hex'),known.get(key));
        const usageSql='select member,bytes,objects from mc_internal.media_usage order by member';
        const usage=(await target.query(usageSql)).rows;
        await target.exec(await fs.readFile('ops/rebuild-usage.sql','utf8'));
        assert.deepEqual((await target.query(usageSql)).rows,usage);
        for(const [user,drafts,messages] of [[artist,1,1],[reader,0,1],[third,0,0],[null,0,0]]){
            assert.equal((await asUser(target,user,tx=>tx.query('select id from articles where id=$1',[draft]))).rows.length,drafts);
            if(user)assert.equal((await asUser(target,user,tx=>tx.query('select id from private_messages'))).rows.length,messages);
        }
        if(process.env.MC_PYTHON){
            const {execFileSync}=require('node:child_process');
            const manifest=path.join(dir,'manifest.json'), catalog=path.join(dir,'storage.json');
            const check=(action,folder)=>execFileSync(process.env.MC_PYTHON,['ops/media-manifest.py',action,folder,manifest,'--database-inventory',catalog],{stdio:'pipe'});
            execFileSync(process.env.MC_PYTHON,['-B','_qa/next/backup-operations.py'],{stdio:'inherit'});
            if(process.platform==='win32' && process.env.MC_RCLONE_BIN && process.env.MC_AGE_BIN)
                execFileSync(process.env.MC_PYTHON,['-B','_qa/next/windows-backup.py'],{stdio:'inherit'});
            check('create',media);check('verify',recovered);
            const file=path.join(recovered,keys[0]), bytes=await fs.readFile(file);
            bytes[0]^=1;await fs.writeFile(file,bytes);
            assert.throws(()=>check('verify',recovered),/checksum mismatch/);
            console.log('PASS same-length file corruption detected by backup manifest');
        }
        console.log('PASS fresh database and seven media objects, radio references, artwork, draft ownership and private messages');
    }finally{
        if(!source.closed)await source.close();
        if(target)await target.close();
        // mkdtemp above created this uniquely named test-owned directory.
        await fs.rm(dir,{recursive:true,force:true});
    }
})().catch(error=>{console.error(error);process.exitCode=1;});
