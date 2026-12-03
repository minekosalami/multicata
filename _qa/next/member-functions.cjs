// Exercise the actual Edge handlers with synthetic Auth, Storage and mail transports.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),{stripTypeScriptTypes}=require('node:module');
function handler(name,client,env,fetch){
 let fn;const src=fs.readFileSync('supabase/functions/'+name+'/index.ts','utf8').replace(/^import .*;$/gm,'');
 vm.runInNewContext(stripTypeScriptTypes(src),{createClient:client,Deno:{serve:f=>fn=f,env:{get:k=>env[k]}},Headers,Response,fetch,Set});
 return (body,auth='fixture')=>fn(new Request('http://localhost',{method:'POST',headers:{authorization:'Bearer '+auth},body:JSON.stringify(body)}));
}
(async()=>{
 let passwordOK=false,removed=[],finished=false,deleted=false,temporaryError=true;
 const db={auth:{getUser:async()=>({data:{user:{id:'owner',email:'fixture@example.invalid'}}}),admin:{deleteUser:async id=>{assert.equal(id,'owner');assert(finished);deleted=true;return {};}}},
 rpc:async(name,{subject})=>{assert.equal(subject,'owner');if(name==='erasure_finish'){finished=true;return {};}return {data:removed.length?[]:[{bucket:'creator-music',path:'owner/song'}]};},
 storage:{from:()=>({remove:async names=>{if(temporaryError){temporaryError=false;return {error:Error()};}removed.push(...names);return {};}})}};
 const proof={auth:{signInWithPassword:async()=>({data:{user:{id:passwordOK?'owner':'other'}},error:null}),signOut:async()=>({})}};
 const erase=handler('delete-account',(_,key)=>key==='service'?db:proof,{SUPABASE_SERVICE_ROLE_KEY:'service'});
 const body={confirmation:'DELETE',password:'fixture',subject:'other'};
 assert.equal((await erase(body)).status,403);passwordOK=true;assert.equal((await erase({...body,confirmation:'no'})).status,400);
 assert.equal((await erase(body)).status,503);assert(!deleted);assert.equal((await erase(body)).status,200);assert.deepEqual(removed,['owner/song']);assert(deleted);
 let mail=0,consented=false,acked=false,limited=false,sameKey;
 const sender={rpc:async name=>name==='claim_announcement_mail'?{data:acked?[]:[{member:'fixture',announcement:'notice',token:'fixture-code',title:'QA',body:'Fixture note'}]}:name==='defer_announcement_mail'?{}:(acked=true,{}),
 auth:{admin:{getUserById:async()=>({data:{user:{email:'fixture@example.invalid'}}})}},
 from:()=>({select:()=>({eq:()=>({single:async()=>({data:{announcement_email:consented}})})})})};
 const send=handler('announcement-mail',()=>sender,{ANNOUNCEMENT_WORKER_SECRET:'worker',RESEND_API_KEY:'test',ANNOUNCEMENT_FROM:'test@example.invalid'},async(url,options)=>{
 assert.equal(url,'https://api.resend.com/emails');const payload=JSON.parse(options.body);assert(payload.text.includes('#unsubscribe=fixture-code'));
 sameKey??=options.headers['Idempotency-Key'];assert.equal(options.headers['Idempotency-Key'],sameKey);mail++;return new Response(null,{status:limited?429:200});});
 assert.equal((await send({})).status,403);assert.equal((await send({},'worker')).status,204);assert.equal(mail,0);
 consented=true;limited=true;assert.equal((await send({},'worker')).status,429);assert(!acked);limited=false;assert.equal((await send({},'worker')).status,200);
 assert.equal((await send({},'worker')).status,204);assert.equal(mail,2);
 console.log('PASS actual deletion handler identity, confirmation, interrupted retry and own files only; actual mail worker consent check, rate limit, retry key and no repeat after receipt');
})().catch(e=>{console.error(e);process.exitCode=1;});
