const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const engines=require('playwright'),{database,ids}=require('../next/local-db.cjs');
const {openVisitor,server}=require('../next/runtime.cjs');
(async()=>{
    const label=process.argv[2]||'local';
    if(!/^[\w-]+$/.test(label))throw Error('Invalid round name');
    const out=path.join(__dirname,label);
    fs.mkdirSync(out,{recursive:true});
    const db=await database(), results=[];
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const base='http://127.0.0.1:'+server.address().port+'/html/';
    try{
        for(let n=1;n<=15;n++)await db.query("insert into articles(title,author,body,published) values($1,$2,repeat('Local QA. ',15),true)",['QA article '+n,ids[n%2]]);
        for(const name of (process.env.MC_ENGINES||'chromium,firefox,webkit').split(',')){
            const checks=[],errors=[],result={name,checks,errors};results.push(result);
            let browser;
            try{
                browser=await engines[name].launch({timeout:20000,...(name==='chromium'?{channel:'chrome'}:{})});
                result.version=browser.version();
                const p=await openVisitor(browser,db,errors,null,390);
                async function check(task,fn){
                    try{const observation=await fn();checks.push({task,pass:true,observation});}
                    catch(e){checks.push({task,pass:false,message:e.message.slice(0,450)});process.exitCode=1;}
                }
                await check('Guest gallery, articles, keyboard menu and reduced motion',async()=>{
                    await p.emulateMedia({reducedMotion:'reduce'});await p.goto(base+'index.html');
                    assert.equal(await p.locator('.rotor').first().evaluate(el=>getComputedStyle(el).animationName),'none');
                    await p.locator('.member-menu summary').focus();await p.keyboard.press('Enter');
                    await p.getByRole('link',{name:'Characters',exact:true}).click();
                    await p.getByRole('button',{name:'Nart',exact:true}).click();
                    await p.goBack();await p.locator('.site-nav a').filter({hasText:'Articles'}).click();
                    await p.locator('.article-list h3 a').first().click();await p.locator('.article-prose').waitFor();
                    return await p.locator('h1').innerText();
                });
                await check('Streaming MP3 after a failed source',async()=>{
                    // Native WebKit media loads can bypass browser request routing.
                    // Supply real loopback URLs for both the 404 and the playable MP3.
                    await p.route('**/js/backend.js',async r=>{
                        const response=await r.fetch();
                        const setup=`\nconst assetBucket=supabaseClient.storage.from;
                        supabaseClient.storage.from=name=>{
                            const bucket=assetBucket(name);
                            if(name==='creator-music')bucket.getPublicUrl=path=>{
                                const broken=path.endsWith('${ids[0]}.mp3');
                                const url=new URL(broken?'../audio/qa-missing.mp3':'../audio/GrassCatsPopM.mp3',location.href);
                                url.searchParams.set('fixture',path);
                                return {data:{publicUrl:url.href}};
                            };
                            return bucket;
                        };`;
                        await r.fulfill({response,body:await response.text()+setup});
                    });
                    await p.goto(base+'music.html');
                    await p.evaluate(()=>{
                        window.failedMediaSources=[];
                        document.addEventListener('error',event=>{
                            if(event.target instanceof HTMLAudioElement)window.failedMediaSources.push(event.target.currentSrc);
                        },true);
                    });
                    await p.getByRole('button',{name:'Play Fixture recording 1',exact:true}).click();
                    await p.waitForFunction(()=>{
                        const audio=document.querySelector('audio');
                        return audio?.currentSrc.includes('GrassCatsPopM.mp3')&&audio.currentTime>.1;
                    },null,{timeout:10000});
                    const failures=await p.evaluate(()=>window.failedMediaSources);
                    assert.equal(failures.length,1);
                    assert.match(failures[0],/qa-missing\.mp3/);
                    return 'Skipped the failed source and advanced on a playable MP3';
                });
                const writer=await openVisitor(browser,db,errors,ids[1],360);
                await check('Local draft restores selected file bytes and deletes them', async()=>{
                    await writer.goto(base+'release-editor.html');
                    const roundTrip=await writer.evaluate(async()=>{
                        const id=crypto.randomUUID();
                        const file=new File([new Uint8Array([82,73,70,70])],'original.wav',{type:'audio/wav'});
                        await draftFiles('fixture-member',id,'put',{song:file});
                        const first=await draftFiles('fixture-member',id,'get');
                        await draftFiles('fixture-member',id,'put',{cover:new File(['image'],'cover.jpg',{type:'image/jpeg'})});
                        const next=await draftFiles('fixture-member',id,'get');
                        await draftFiles('fixture-member',id,'delete');
                        return [first.song.name,await first.song.text(),Object.keys(next),await draftFiles('fixture-member',id,'get')||null];
                    });
                    assert.deepEqual(roundTrip,['original.wav','RIFF',['cover'],null]);
                });
                await check('Invalid upload retains title and enables retry',async()=>{
                    await writer.goto(base+'account.html');await writer.locator('.create-menu summary').click();
                    await writer.getByRole('link',{name:'Publish single or EP',exact:true}).click();
                    await writer.locator('[name=title]').fill('QA rejected recording');
                    await writer.getByLabel('Genre').selectOption('Other');await writer.locator('[name=files]').setInputFiles({name:'sample.mp3',mimeType:'audio/mpeg',buffer:Buffer.from('invalid audio')});
                    await writer.getByRole('button',{name:'Publish single or EP'}).click();
                    await writer.getByText(/The file contents do not match the \.mp3 extension/).waitFor();
                    assert.equal(await writer.locator('[name=title]').inputValue(),'QA rejected recording');
                    assert(await writer.getByRole('button',{name:'Publish single or EP'}).isEnabled());
                });
                await check('Retry page two without duplicating previously loaded articles',async()=>{
                    await p.context().close();
                    const q=await openVisitor(browser,db,errors,null);
                    await q.route('**/js/backend.js',async r=>{
                        const res=await r.fetch();
                        const fault="\nconst rpc=supabaseClient.rpc;let failed=false;supabaseClient.rpc=(name,args)=>{if(name==='browse_articles' && args.start_at===12 && !failed){failed=true;return Promise.resolve({error:{message:'Temporary fixture outage'}});}return rpc(name,args);};";
                        await r.fulfill({response:res,body:await res.text()+fault});
                    });
                    await q.goto(base+'articles.html');await q.locator('.article-list h3').nth(11).waitFor();
                    await q.getByText('Load more articles',{exact:true}).click();
                    await q.getByText('Try loading articles again',{exact:true}).click();
                    await q.locator('.article-list h3').nth(14).waitFor();
                    const titles=await q.locator('.article-list h3').allTextContents();
                    assert.equal(titles.length,15);assert.equal(new Set(titles).size,15);return titles.length;
                });
            }catch(e){result.blocked=e.message.slice(0,450);process.exitCode=1;}
            finally{fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(result,null,2));if(browser)await browser.close();}
        }
    }finally{fs.writeFileSync(path.join(out,'engines.json'),JSON.stringify(results,null,2));server.close();await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
