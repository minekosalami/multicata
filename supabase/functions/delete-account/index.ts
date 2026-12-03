import {createClient} from "npm:@supabase/supabase-js@2.119.2";
Deno.serve(async req=>{
 const origin=req.headers.get("Origin"),headers=new Headers({"Vary":"Origin","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info"});
 if(origin&&!["https://multicata.com","https://www.multicata.com"].includes(origin))return new Response(null,{status:403});if(origin)headers.set("Access-Control-Allow-Origin",origin);
 const respond=(status:number,message:string)=>Response.json({message},{status,headers});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});if(req.method!=="POST")return respond(405,"Use POST.");
 try{
 const url=Deno.env.get("SUPABASE_URL")!,key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,opts={auth:{persistSession:false,autoRefreshToken:false}};
 const admin=createClient(url,key,opts),auth=createClient(url,Deno.env.get("SUPABASE_ANON_KEY")!,opts);
 const token=req.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];if(!token)return respond(403,"Sign in again.");
 const {data:{user}}=await admin.auth.getUser(token);if(!user?.email)return respond(403,"Sign in again.");
 const {confirmation,password}=await req.json();if(confirmation!=="DELETE"||typeof password!=="string"||!password)return respond(400,"Enter your password and DELETE.");
 if(user.factors?.some(f=>f.status==="verified")){
   const claims=await admin.auth.getClaims(token);if(claims.data?.claims.aal!=="aal2")return respond(403,"Verify your second factor first.");
 }
 const proof=await auth.auth.signInWithPassword({email:user.email,password});if(proof.error||proof.data.user?.id!==user.id)return respond(403,"Password verification failed.");
 await auth.auth.signOut({scope:"local"});
 for(let batch=0;batch<15;batch++){
   const files=await admin.rpc("erasure_files",{subject:user.id});if(files.error)throw files.error;
   if(!files.data.length){
     const final=await admin.rpc("erasure_finish",{subject:user.id});if(final.error)throw final.error;
     const deleted=await admin.auth.admin.deleteUser(user.id);if(deleted.error)throw deleted.error;
     return respond(200,"Account deleted.");
   }
   for(const bucket of new Set<string>(files.data.map((f:{bucket:string})=>f.bucket))){
     const removed=await admin.storage.from(bucket).remove(files.data.filter((f:{bucket:string})=>f.bucket===bucket).map((f:{path:string})=>f.path));if(removed.error)throw removed.error;
   }
 }
 return respond(202,"Cleanup is still in progress. Submit again to continue.");
 }catch{return respond(503,"Deletion was interrupted. Retry to continue safely.");}
});