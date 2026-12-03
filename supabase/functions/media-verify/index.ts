import {createClient} from "npm:@supabase/supabase-js@2.119.2";
import {matches,expectedType} from "./formats.mjs";

Deno.serve(async request=>{
    const origin=request.headers.get("Origin");
    const headers=new Headers({Vary:"Origin","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS"});
    if(origin && !["https://multicata.com","https://www.multicata.com"].includes(origin))return new Response(null,{status:403});
    if(origin)headers.set("Access-Control-Allow-Origin",origin);
    const reply=(status:number,message:string)=>Response.json({message},{status,headers});
    if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(request.method!=="POST")return reply(405,"Use POST.");
    try{
        const base=Deno.env.get("SUPABASE_URL")!, secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
        const token=request.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
        if(!token)return reply(403,"Sign in to upload.");
        const client=createClient(base,secret,{auth:{persistSession:false,autoRefreshToken:false}});
        const {data:{user}}=await client.auth.getUser(token);
        if(!user)return reply(403,"Sign in to upload.");
        const {bucket,path}=await request.json();
        if(!["avatars","community-images","creator-music"].includes(bucket)||typeof path!=="string")return reply(400,"Invalid upload.");
        const parts=path.split("/");
        const file=parts[1]||"", ext=file.split(".").pop()!, type=expectedType(ext);
        const uuid="[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
        if(parts.length!==2||parts[0]!==user.id||!new RegExp("^"+(bucket==="avatars"?"avatar-":"")+uuid+"\\.[a-z0-9]+$").test(file)
            ||!type||type.startsWith("audio/")!==(bucket==="creator-music"))return reply(400,"Invalid recording or image path.");
        const stage=client.storage.from("media-staging"), dest=client.storage.from(bucket),key=user.id+"/"+bucket+"/"+file;
        const info=await stage.info(key);
        if(info.error){
            if((await dest.info(path)).data)return reply(200,"Already published.");
            return reply(409,"Upload not available. Try again.");
        }
        const size=Number(info.data.size ?? info.data.metadata?.size);
        const content=info.data.contentType ?? info.data.metadata?.mimetype;
        let block=new Uint8Array(), offset=-1, reads=0;
        async function read(at:number){
            if(offset>=0 && at>=offset && Math.min(at+32,size)<=offset+block.length)return block.subarray(at-offset);
            if(at>=size)return new Uint8Array();
            if(++reads>12)throw new RangeError("Container exceeds inspection budget");
            const end=Math.min(size-1,at+65535);
            const res=await fetch(base+"/storage/v1/object/authenticated/media-staging/"+key,{headers:{Authorization:"Bearer "+secret,apikey:secret,Range:"bytes="+at+"-"+end}});
            if(!res.body||!res.ok||(res.status!==206 && (at!==0||size>65536))){await res.body?.cancel();throw Error("Range unavailable");}
            if(res.status===206 && res.headers.get("content-range")!=="bytes "+at+"-"+end+"/"+size){await res.body.cancel();throw Error("Invalid range");}
            const reader=res.body.getReader(), bytes=new Uint8Array(end-at+1);let used=0;
            try{while(used<bytes.length){const {done,value}=await reader.read();if(done)break;const part=value.subarray(0,bytes.length-used);bytes.set(part,used);used+=part.length;}}
            finally{await reader.cancel();}
            if(used!==bytes.length)throw Error("Incomplete read");
            offset=at;block=bytes;return block;
        }
        let valid=false;
        try{valid=Number.isSafeInteger(size)&&size>0&&size<=(bucket==="creator-music"?50:5)*1048576&&content===type&&await matches(ext,size,read);}
        catch(error){if(!(error instanceof RangeError))throw error;}
        if(!valid){const cleanup=await stage.remove([key]);return reply(cleanup.error?503:415,cleanup.error?"Could not finish verification.":"Unsupported or invalid media.");}
        const moved=await stage.move(key,path,{destinationBucket:bucket});
        if(moved.error && !(await dest.info(path)).data)return reply(503,"Could not finish publishing.");
        return reply(200,"Verified.");
    }catch{return reply(503,"Could not verify this upload. Try again.");}
});
