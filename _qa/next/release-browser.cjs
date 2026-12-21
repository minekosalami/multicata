const {chromium}=require('playwright'),assert=require('node:assert/strict');
const {database,ids}=require('./local-db.cjs'),{server,openVisitor}=require('./runtime.cjs'),{owner}=require('../radio/station.cjs');
(async()=>{
 const db=await database(),errors=[];let browser;
 try{
 await db.query('insert into auth.users(id) values($1)',[owner]);await db.query('insert into article_moderators values($1)',[owner]);
 await db.query("insert into profiles(user_id,username) values($1,'lliosette')",[owner]);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port+'/html/';
 browser=await chromium.launch({channel:'chrome'});const p=await openVisitor(browser,db,errors,ids[1],390);
 let audio=0;p.on('request',r=>{if(/\/audio\/|\/object\/public\/creator-music\//.test(r.url()))audio++;});
 await p.goto(base+'release-editor.html');const form=p.locator('#release-form');
 await form.getByLabel('Release title').fill('Batch fixture');await form.getByLabel('Genre').selectOption('Pop');
 await form.getByRole('button',{name:'Add Song',exact:true}).click();await form.getByRole('button',{name:'Remove song'}).click();
 await form.getByText('No songs yet').waitFor();
 const sample=require('node:fs').readFileSync('audio/GrassCatsPopM.mp3');
 const conversion=await openVisitor(browser,db,errors,ids[1],360);
 await conversion.goto(base+'release-editor.html?mode=tracks');
 const converted=conversion.locator('#release-form');
 await converted.getByLabel('Release title').fill('Keep these files');
 await converted.locator('[name=files]').setInputFiles(Array.from({length:6},(_,i)=>({
    name:'track-'+i+'.mp3',mimeType:'audio/mpeg',buffer:sample
 })));
 await converted.getByRole('button',{name:'Convert to album'}).click();
 assert.equal(await converted.getByLabel('Album title').inputValue(),'Keep these files');
 assert.equal(await converted.locator('#songs fieldset').count(),6);
 assert.match(await converted.locator('#recording-total').innerText(),/6 tracks/);
 await converted.getByRole('button',{name:'Preview',exact:true}).click();
 await conversion.locator('#release-preview[open] h2').getByText('Keep these files').waitFor();
 await conversion.context().close();
 await form.locator('[name=files]').setInputFiles(['first.mp3','second.mp3'].map(name=>({name,mimeType:'audio/mpeg',buffer:sample})));
 await form.locator('fieldset').nth(1).waitFor();
 await form.getByLabel('Track title').first().fill('First batch recording');await form.getByLabel('Track title').last().fill('Second batch recording');
 await form.getByText('Add from my music',{exact:true}).click();await form.getByRole('checkbox',{name:'Fixture recording 1',exact:true}).check();
 await p.locator('#add-existing').click();await p.locator('fieldset').nth(2).waitFor();assert.match(await p.locator('#classification').innerText(),/3 tracks.*EP/);
 await p.getByRole('button',{name:'Move up'}).last().click();await p.locator('#save-draft').click();await p.getByText(/^Draft saved/).waitFor();
 await p.reload();await p.getByText('Draft opened.').waitFor();
 assert.equal(await form.getByLabel('Track title').nth(1).inputValue(),'Fixture recording 1');
 await form.getByLabel('Cover artwork',{exact:true}).setInputFiles('images/amanda.jpg');
 await form.getByLabel('Credits',{exact:true}).first().fill('Mixed by @lliosette');
 await p.evaluate(()=>{
   const upload=window.uploadPublicMedia;
   const audioPaths=[];
   window.uploadPublicMedia=(bucket,path,...args)=>{
     if(bucket==='creator-music'){
       audioPaths.push(path);
       sessionStorage.setItem('fixture-upload-attempts',JSON.stringify(audioPaths));
       if(audioPaths.length===2)
         return Promise.resolve({error:{message:'Fixture connection interrupted'}});
     }
     return upload(bucket,path,...args);
   };
 });
 await form.getByRole('button',{name:'Publish release'}).click();
 const retry=form.getByRole('button',{name:'Retry upload'});
 await retry.waitFor();assert(await retry.evaluate(button=>button===document.activeElement));
 await retry.click();await p.getByRole('heading',{name:'Batch fixture'}).waitFor();
 const url=p.url();assert.equal(await p.locator('#release ol li').count(),3);assert.equal(audio,0);
 const attempts=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-upload-attempts')));
 assert.equal(attempts.length,3);assert.notEqual(attempts[0],attempts[1]);assert.equal(attempts[1],attempts[2]);
 await p.locator('.release-heading .music-art img').waitFor();
 await p.locator('.release-notes').getByRole('link',{name:'@lliosette'}).waitFor();
 await p.getByText('Release published.',{exact:true}).waitFor();
 await p.getByRole('button',{name:'Save All'}).click();await p.getByRole('button',{name:'Saved all tracks'}).waitFor();
 await p.getByRole('button',{name:'Shuffle',exact:true}).click();await p.waitForFunction(()=>document.querySelector('audio')?.currentTime>.05);
 await p.evaluate(url=>window.multiCataPlayer.navigate(url),base+'search.html');const frame=p.frameLocator('.player-page');
 await frame.getByRole('searchbox').fill('Batch fixture');await frame.getByText('Music filters',{exact:true}).click();await frame.getByLabel('Genre').selectOption('Pop');await frame.getByLabel('Release type').selectOption('EP');
 await frame.getByRole('link',{name:/Batch fixture/}).first().waitFor();
 await frame.getByRole('button',{name:'Clear filters'}).click();
 assert.equal(await frame.getByRole('searchbox').inputValue(),'');
 assert.equal(await frame.getByLabel('Genre').inputValue(),'');
 assert(await p.locator('audio').evaluate(a=>!a.paused));await p.goto(url);
 await p.getByRole('button',{name:'Play All'}).click();await p.waitForFunction(()=>document.querySelector('audio')?.currentTime>.05);
 await p.goto(base+'settings.html');await p.getByText('Account management',{exact:true}).waitFor();await p.getByText('Email preferences',{exact:true}).click();
 const email=p.getByRole('checkbox',{name:'Optional email announcements'});assert.equal(await email.isChecked(),false);
 await email.check();await p.getByText('Preference saved.').waitFor();await p.reload();await p.getByText('Email preferences',{exact:true}).click();await email.waitFor();assert(await email.isChecked());
 await p.goto(base+'posts.html');await p.locator('#compose-post').click();await p.locator('#postContent').fill('Saved from the browser');await p.locator('#draft-attachment summary').click();await p.locator('#draft-save').click();
 await p.getByText(/^Post draft saved/).waitFor();await p.reload();await p.locator('#compose-post').click();await p.locator('#draft-attachment summary').click();await p.locator('#post-drafts').selectOption({label:'Saved from the browser'});
 assert.equal(await p.locator('#postContent').inputValue(),'Saved from the browser');await p.locator('#postButton').click();await p.getByText('Your post has been published.').waitFor();
 const entry=p.locator('article,.post').filter({has:p.locator('.post-content',{hasText:'Saved from the browser'})}).first();
 await entry.locator('.post-header .music-more > summary').click();await entry.getByRole('button',{name:'Pin to profile'}).click();
 await entry.locator('.post-header .music-more > summary').click();await entry.getByRole('button',{name:'Unpin post'}).waitFor();
 const guest=await openVisitor(browser,db,errors,null,320);for(const file of ['support','privacy','terms','rules','about','credits','release-editor','search','settings','moderation']){
 await guest.goto(base+file+'.html');assert.equal(await guest.locator('.community-footer a').count(),6);
 assert(await guest.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),file);}
 await guest.getByText('Moderator access required.').waitFor();
 await guest.goto(base+'dev.html');await guest.getByText('Owner access required.').waitFor();
 await p.goto(base+'dev.html');await p.getByText('Owner access required.').waitFor();
 const mod=await openVisitor(browser,db,errors,owner,390);await mod.goto(base+'account.html');
 await mod.getByRole('link',{name:'DEV',exact:true}).click();await mod.getByRole('heading',{name:'Official announcement'}).waitFor();
 await db.query('update member_preferences set announcement_email=true where member=$1',[owner]);
 await mod.getByLabel('Title',{exact:true}).fill('Test announcement');await mod.getByLabel('Message',{exact:true}).fill('Test notice');await mod.getByLabel('Recipients',{exact:true}).selectOption('Staff only');
 await mod.getByRole('checkbox',{name:'Also email recipients who opted in'}).check();
 await mod.getByRole('button',{name:'Preview announcement'}).click();await mod.getByRole('button',{name:'Confirm and send'}).click();await mod.getByText(/Email queued for opted-in recipients/).waitFor();
 assert.equal((await db.query("select count(*)::int n from mc_internal.mail_queue where member=$1",[owner])).rows[0].n,1);
 await mod.goto(base+'notices.html');await mod.getByText('Test notice',{exact:true}).waitFor();await mod.getByText('Welcome to MultiCata!').waitFor();
 const editor=await openVisitor(browser,db,errors,ids[1],390);
 const releaseId=new URL(url).searchParams.get('id');
 await editor.goto(base+'release-editor.html?edit='+releaseId);
 const originalCover=(await db.query('select cover from releases where id=$1',[releaseId])).rows[0].cover;
 const coverField=editor.locator('input[name=art]');
 await coverField.setInputFiles('images/amanda.jpg');
 await editor.getByRole('button',{name:'Save draft'}).click();
 await editor.getByText(/^Draft saved/).waitFor();
 assert.equal((await db.query('select cover from releases where id=$1',[releaseId])).rows[0].cover,originalCover);
 await editor.reload();
 await editor.getByText('Draft opened.').waitFor();
 assert.equal(await coverField.evaluate(input=>input.files[0]?.name),'amanda.jpg');
 await editor.getByRole('button',{name:'Crop cover artwork'}).click();
 const crop=editor.getByRole('dialog',{name:'Crop image'});
 await crop.getByRole('button',{name:'Use crop'}).click();
 await crop.waitFor({state:'hidden'});
 await editor.evaluate(()=>{
   const upload=window.uploadPublicMedia;
   window.uploadPublicMedia=(bucket,path,...args)=>{
      if(bucket!=='community-images')return upload(bucket,path,...args);
      const attempts=JSON.parse(sessionStorage.getItem('fixture-cover-attempts')||'[]');
      attempts.push(path);sessionStorage.setItem('fixture-cover-attempts',JSON.stringify(attempts));
      if(attempts.length===1)return Promise.resolve({error:new Error('Fixture cover upload interruption')});
      return upload(bucket,path,...args);
   };
 });
 await editor.getByRole('button',{name:'Save changes'}).click();
 await editor.getByText(/Cover artwork could not be uploaded/).waitFor();
 assert.equal((await db.query('select cover from releases where id=$1',[releaseId])).rows[0].cover,originalCover);
 await editor.getByRole('button',{name:'Save changes'}).click();
 await editor.waitForURL(url);
 const coverAttempts=await editor.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-cover-attempts')));
 assert.equal(coverAttempts.length,2);assert.equal(coverAttempts[0],coverAttempts[1]);
 const editedCover=(await db.query('select cover from releases where id=$1',[releaseId])).rows[0].cover;
 assert.ok(editedCover && editedCover!==originalCover);
 assert.equal((await db.query('select count(*)::int n from tracks where release_id=$1 and art_path=$2',[releaseId,editedCover])).rows[0].n,3);
 await editor.goto(base+'release-editor.html?edit='+releaseId);
 await editor.getByRole('button',{name:'Remove cover artwork'}).click();
 await editor.getByRole('button',{name:'Save changes'}).click();
 await editor.waitForURL(url);
 assert.equal((await db.query('select cover from releases where id=$1',[releaseId])).rows[0].cover,null);
 await editor.goto(base+'release-editor.html?edit='+releaseId);
 await editor.getByRole('button',{name:'Ungroup release'}).click();
 await editor.locator('dialog button[value=accept]').click();
 await editor.waitForURL('**/profile.html?id='+ids[1]);
 await editor.getByRole('button',{name:'Play First batch recording'}).waitFor();
 // A member can reach older recordings from a large profile and via the original shared link.
 await db.query("update mc_internal.media_usage set upload_minute=now()-interval '1 minute' where member=$1",[ids[1]]);
 const uuid=require('node:crypto').randomUUID;let oldest;
 for(let i=0;i<25;i++){
    const song=uuid(),path=ids[1]+'/'+song+'.mp3';oldest=song;
    await db.query("insert into storage.objects(bucket_id,name,metadata) values('creator-music',$1,jsonb_build_object('size',256))",[path]);
    await db.query("insert into tracks(id,user_id,title,audio_path,duration_seconds,created_at) values($1,$2,$3,$4,60,now()-$5::int*interval '1 day')",[song,ids[1],'Profile song '+i,path,i+1]);
 }
 await editor.reload();await editor.getByRole('button',{name:'Load more songs'}).click();
 await editor.getByRole('button',{name:'Play Profile song 24'}).waitFor();
 await editor.goto(base+'profile.html?id='+ids[1]+'#track-'+oldest);await editor.reload();
 await editor.locator('#track-'+oldest).waitFor();
 await editor.getByRole('button',{name:'Load more songs'}).click();
 assert.equal(await editor.locator('#track-'+oldest).count(),1);
 await editor.goto(base+'profile.html?id='+ids[2]);
 await editor.locator('.discussion').first().waitFor({state:'attached'});
 assert.equal(await editor.locator('.discography').count(),0);
 const titles=['A'.repeat(150),'Fixture EP','Second fixture EP'];
 await db.query('update profiles set username=$1 where user_id=$2',['a'.repeat(20),ids[2]]);
 for(const [index,title] of titles.entries()){
    const id=uuid();
    await db.query("insert into releases(id,creator,title,description,genre) values($1,$2,$3,'','Other')",[id,ids[2],title]);
    for(let n=1;n<=(index?3:6);n++){
        const song=uuid(),path=ids[2]+'/'+song+'.mp3';
        await db.query("insert into storage.objects(bucket_id,name,metadata) values('creator-music',$1,jsonb_build_object('size',256))",[path]);
        await db.query("insert into tracks(id,user_id,title,audio_path,duration_seconds,release_id,position) values($1,$2,$3,$4,60,$5,$6)",[song,ids[2],index+' mix '+n,path,id,n]);
    }
 }
 for(const width of [320,360,390,430,768,1024,1440]){
    await editor.setViewportSize({width,height:850});await editor.reload();
    const grid=editor.locator('.album-grid');await grid.locator('a').nth(2).waitFor();
    assert.equal(await grid.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),2);
    assert.equal(await grid.locator('.music-art:not(:has(img))').count(),3);
    assert(await editor.locator('.discography hr').isHidden());
    assert(await editor.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 }
 await editor.getByRole('link',{name:/Album.*6 tracks/}).click();
 await editor.getByRole('heading',{name:titles[0]}).waitFor();
 assert.equal(await editor.locator('.release-tracklist .music-art').count(),0);
 for(const page of ['index','music']){
    await editor.goto(base+page+'.html');const recent=editor.locator('[data-library] .release-card');
    await recent.nth(2).waitFor();assert.equal(await recent.count(),3);
    assert.equal(await editor.locator('.record-name').filter({hasText:' mix '}).count(),0);
 }
 await db.query("update tracks set release_id=null,position=null,created_at=now()+interval '1 second' where user_id=$1 and title='2 mix 3'",[ids[2]]);
 await editor.setViewportSize({width:360,height:780});
 await editor.goto(base+'index.html');
 const homeRow=editor.locator('.music-station .music-row').first();await homeRow.waitFor();
 const [titleBox,actionsBox]=await Promise.all([homeRow.locator('.record-text').boundingBox(),homeRow.locator('.row-actions').boundingBox()]);
 assert(titleBox.x+titleBox.width<=actionsBox.x+1,'Home: controls overlap the title');
 assert(actionsBox.width>=88,'Home: allow room for both touch targets');
 await editor.goto(base+'profile.html?id='+ids[2]);await editor.locator('.discography hr').waitFor();
 assert(await editor.locator('.album-grid').evaluate(el=>el.getBoundingClientRect().bottom<=el.parentElement.querySelector('hr').getBoundingClientRect().top));
 await editor.goto(base+'music.html?q=0+mix+3');await editor.getByRole('link',{name:'0 mix 3',exact:true}).waitFor();
 await editor.goto(base+'profile.html?id='+ids[1]);const first=editor.locator('.discography .music-row').first();
 const menu=first.locator('summary');await menu.focus();await editor.keyboard.press('Enter');
 await first.getByRole('link',{name:'Share in a post'}).waitFor();await editor.keyboard.press('Escape');
 assert(await menu.evaluate(s=>document.activeElement===s && !s.parentElement.open));
 await first.getByRole('button',{name:/^Play /}).click();
 await editor.waitForFunction(()=>document.querySelector('audio')?.currentTime>.05);
 await editor.getByRole('button',{name:'Close player controls'}).click();
 await first.getByRole('button',{name:/^Pause /}).click();
 assert(await editor.locator('audio').evaluate(a=>a.paused));
 await first.getByRole('button',{name:/^Play /}).waitFor();
 assert.deepEqual(errors,[]);console.log('PASS two-file batch, blank removal, track order, draft reload, zero browse audio, Play All, Shuffle, Save All, continuing playback, search filters, 10 mobile routes, dashboard, announcement and welcome; paginated and empty profiles, two-column EPs and albums, long metadata, artwork fallbacks, grouped recent releases, keyboard menu and row play/pause');
 }finally{await browser?.close();server.close();await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
