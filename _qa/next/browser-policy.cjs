const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const engines=require('playwright');
const {server,openVisitor}=require('./runtime.cjs');
const {database,ids}=require('./local-db.cjs');

for(const file of ['index.html',...['html','secrets'].flatMap(dir=>fs.readdirSync(dir).filter(f=>f.endsWith('.html')).map(f=>dir+'/'+f))]){
    const html=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
    const policy=html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
    assert(policy?.includes("object-src 'none'") && policy.includes("base-uri 'none'"),file);
    assert(!/<[a-z][^>]*\son[a-z]+\s*=\s*["']/i.test(html),file);
    const scripts=policy.match(/script-src ([^;]+)/)[1];
    assert(!/unsafe-inline|unsafe-eval/.test(scripts),file);
    for(const [,body] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)){
        const hash=crypto.createHash('sha256').update(body).digest('base64');
        assert(scripts.includes("'sha256-"+hash+"'"),file+' inline script changed');
    }
}
(async()=>{
    const db=await database();
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port+'/html/';
    try{
        for(const name of ['chromium','firefox','webkit']){
            const browser=await engines[name].launch(name==='chromium'?{channel:'chrome'}:{});
            try{
                const errors=[],page=await openVisitor(browser,db,errors,ids[1]);
                const first='Original '+name, second='Revised '+name;
                const {id}=(await db.query("insert into articles(author,title,body,published) values($1,$2,$3,true) returning id",[ids[1],first,'## A section\n\n'+'Test writing. '.repeat(12)])).rows[0];
                await db.query('update articles set title=$1 where id=$2',[second,id]);
                await page.goto(base+'writing.html?edit='+id);
                await page.getByText('Version history',{exact:true}).click();
                await page.getByRole('button',{name:new RegExp('Restore revision .*'+first)}).click();
                assert.equal(await page.getByLabel('Title',{exact:true}).inputValue(),first);
                await page.getByRole('button',{name:'Save changes',exact:true}).click();
                await page.getByRole('link',{name:'Read article'}).waitFor();
                assert.equal((await db.query('select title from articles where id=$1',[id])).rows[0].title,first);
                await page.goto(base+'article.html?id='+id+'#section-1');
                await page.locator('h2#section-1').waitFor();
                assert.equal(await page.locator('#section-1').textContent(),'A section');
                if(name==='chromium'){
                    await page.emulateMedia({forcedColors:'active',reducedMotion:'reduce'});
                    for(const [width,height] of [[375,480],[667,320],[853,480],[1024,600]]){
                        await page.setViewportSize({width,height});await page.goto(base+'index.html');
                        await page.locator('.member-menu summary').click();
                        await page.waitForFunction(()=>document.querySelector('.member-menu[open]>div')?.getBoundingClientRect().bottom<=innerHeight);
                        await page.keyboard.press('Escape');
                        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
                    }
                }
                assert.deepEqual(errors,[]);
                console.log('PASS '+name+' revision restore/save and direct section permalink');
            }finally{await browser.close();}
        }
    }finally{await db.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
