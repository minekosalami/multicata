import {createClient} from "npm:@supabase/supabase-js@2.119.2";
// Invoke from an authorized operator worker. One delivery per call keeps retries bounded.
Deno.serve(async req=>{
 const worker=Deno.env.get("ANNOUNCEMENT_WORKER_SECRET"), key=Deno.env.get("RESEND_API_KEY"),from=Deno.env.get("ANNOUNCEMENT_FROM");
 if(req.method!=="POST"||!worker||req.headers.get("Authorization")!=="Bearer "+worker)return new Response(null,{status:403});
 if(!from||!key)return new Response(null,{status:503});
 const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
 const {data,error}=await db.rpc("claim_announcement_mail");if(error)return new Response(null,{status:503});
 const job=data?.[0];if(!job)return new Response(null,{status:204});
 const {data:{user}}=await db.auth.admin.getUserById(job.member);
 const prefs=await db.from("member_preferences").select("announcement_email").eq("member",job.member).single();
 if(prefs.error)return new Response(null,{status:503});
 if(!user?.email||!prefs.data.announcement_email)return new Response(null,{status:204});
 const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":job.announcement+"-"+job.member},
 body:JSON.stringify({from,to:[user.email],subject:job.title,text:job.body+"\n\nUnsubscribe: https://multicata.com/html/settings.html#unsubscribe="+job.token})});
 if(response.status===429){
   const retry=response.headers.get("Retry-After");
   const wait=retry && /^\d+$/.test(retry)?Number(retry):retry?Math.ceil((Date.parse(retry)-Date.now())/1000):120;
   await db.rpc("defer_announcement_mail",{wait_seconds:Math.max(120,Math.min(2147483647,Number.isFinite(wait)?wait:120))});
 }
 if(!response.ok)return new Response(null,{status:response.status===429?429:503,headers:{"Retry-After":response.headers.get("Retry-After")||"120"}});
 const done=await db.rpc("complete_announcement_mail",{item:job.announcement,recipient:job.member});
 return new Response(null,{status:done.error?503:200});
});