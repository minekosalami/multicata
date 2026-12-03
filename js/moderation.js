(async()=>{
 const {node,button,link,rpc}=MC,root=document.querySelector("#moderation"),status=root.querySelector("[role=status]");
 if((await supabaseClient.rpc("support_moderator")).data!==true){status.textContent="Moderator access required.";return;}
 status.textContent="";const box=node("section"),tabs=node("select"),list=node("div"),previous=button("Previous",()=>load(-25)),next=button("Next",()=>load(25));
 tabs.setAttribute("aria-label","Review queue");for(const t of ["Reports","Contact","Appeals","Suspended users","History"])tabs.add(new Option(t,t));
 let offset=0,version=0;
 async function load(step){offset=Math.max(0,offset+step);const current=++version;try{const rows=await rpc("review_cases",{section:tabs.value,offset_rows:offset});if(current!==version)return;list.replaceChildren();
 for(const r of rows){const article=node("article");for(const [key,v] of Object.entries(r))if(key!=="id"&&v!=null){
   if(key==="evidence" || key==="explanation"){const details=node("details");details.append(node("summary","View "+key),node("p",v));article.append(details);}
   else article.append(node("p",key.replaceAll("_"," ")+": "+v));
 }
 if(tabs.value==="Reports")article.append(button("Escalate safety report",async()=>{try{await rpc("automod_review",{task:"Escalate report",subject:String(r.id)});status.textContent="Sent to priority review in AutoMod.";}catch{status.textContent="Could not escalate this report.";}}));
 if(["Contact","Reports","Appeals"].includes(tabs.value))article.append(button("Mark resolved",async()=>{try{await rpc(tabs.value==="Reports"?"resolve_report":"resolve_support",{ticket:r.id});await load(0);}catch{status.textContent="Could not resolve.";}}));list.append(article);}
 if(!rows.length)list.append(node("p","No entries."));previous.disabled=!offset;next.disabled=rows.length<25;
 }catch{status.textContent="Queue unavailable.";}}
 tabs.onchange=()=>{offset=0;load(0);};box.append(tabs,list,previous,next);root.append(box);await load(0);
 const auto=node("details"),picker=node("select"),items=node("div"),domain=node("input");
 const back=button("Previous",()=>showAuto(-25)),forward=button("Next",()=>showAuto(25));
 picker.setAttribute("aria-label","AutoMod section");
 for(const name of ["Flags","History","Restrictions","Rules","Blocked domains"])picker.add(new Option(name,name));
 let start=0,request=0;
 function control(label,task,subject,desired){
   return button(label,async event=>{
     const b=event.currentTarget;b.disabled=true;
     try{
       const result=await rpc("automod_review",{task,subject:String(subject),desired:desired??null});
       if(task==="Evidence"){b.replaceWith(node("p",result));return;}
       status.textContent=result;await showAuto(0);
     }catch{status.textContent="Could not complete AutoMod action.";}finally{b.disabled=false;}
   });
 }
 async function showAuto(step){
   const ticket=++request,section=picker.value;start=Math.max(0,start+step);
   try{
     const rows=await rpc("automod_queue",{section,offset_rows:start});if(ticket!==request)return;
     items.replaceChildren();domainForm.hidden=section!=="Blocked domains";
     for(const r of rows){
       const row=node("article");
       if(section==="Rules"){
         row.append(node("p",r.rule+" · "+(r.enabled?"Enabled":"Disabled")),control(r.enabled?"Disable":"Enable","Rule",r.rule,!r.enabled));
       }else if(section==="Blocked domains"){
         row.append(node("p",r.host),control("Remove domain","Domain",r.host,false));
       }else{
         row.append(node("h3",(r.priority?"Priority review · ":"")+r.reason));
         if(r.member)row.append(node("p","Account "+r.member));
         if(r.actor)row.append(node("p","Moderator "+r.actor));
         if(r.source)row.append(node("p",r.source+" · "+r.target));
         if(r.happened)row.append(node("p",r.action+" · "+new Date(r.happened).toLocaleString()));
         if(r.expires)row.append(node("p","Ends "+new Date(r.expires).toLocaleString()),control("Reverse restriction","Reverse",r.member));
         if(section==="Flags"){
           row.append(control("View text excerpt","Evidence",r.id),control("Dismiss flag","Dismiss",r.id));
           if(!r.priority)row.append(control("Prioritize flag","Escalate",r.id));
         }
       }
       items.append(row);
     }
     if(!rows.length)items.append(node("p","No entries."));
     back.disabled=start===0;forward.disabled=rows.length<25;
   }catch{if(ticket===request)items.replaceChildren(node("p","AutoMod unavailable."));}
 }
 const domainForm=node("form"),domainLabel=node("label","Domain to block");
 domainLabel.append(domain);domainForm.append(domainLabel,node("button","Block domain"));domainForm.hidden=true;
 domainForm.onsubmit=async e=>{e.preventDefault();try{await rpc("automod_review",{task:"Domain",subject:domain.value.trim().toLowerCase(),desired:true});domain.value="";await showAuto(0);}catch{status.textContent="Enter a valid domain name.";}};
 picker.onchange=()=>{start=0;showAuto(0);};auto.ontoggle=()=>{if(auto.open)showAuto(0);};
 auto.append(node("summary","AutoMod"),picker,domainForm,items,back,forward);root.append(auto);
 function form(title){const f=node("form");f.append(node("h2",title));root.append(f);return f;}
 function input(f,label,tag="input",options=[]){const l=node("label",label),i=node(tag);i.setAttribute("aria-label",label);if(tag==="select")for(const t of options)i.add(new Option(t,t));l.append(i);f.append(l);return i;}
 const admin=form("User management"),handle=input(admin,"Exact username"),type=input(admin,"Action","select",["Warning","Temporary suspension","Permanent ban","Lift suspension"]),note=input(admin,"Reason","textarea"),until=input(admin,"Suspension end");until.type="datetime-local";admin.append(node("button","Review action"));
 admin.onsubmit=async e=>{e.preventDefault();try{
 const {data,error}=await supabaseClient.from("profiles").select("user_id,username").eq("username",handle.value.trim().replace(/^@/,"")).limit(1).single();if(error||!data)throw Error("Username unavailable.");
 if(!await communityDialog(type.value+" for @"+data.username+"?","Confirm action"))return;
 await rpc("moderate_member",{target:data.user_id,action:type.value,note:note.value,until_at:type.value==="Temporary suspension"?new Date(until.value).toISOString():null});status.textContent="Action recorded.";await load(0);
 }catch(err){status.textContent=err.message||"Action failed.";}};
 const compose=form("Official announcement"),title=input(compose,"Title"),body=input(compose,"Message","textarea"),audience=input(compose,"Recipients","select",["All members","Featured creators","Staff only"]),email=input(compose,"Also email recipients who opted in");email.type="checkbox";title.maxLength=150;body.maxLength=3000;title.required=body.required=true;
 const preview=node("section");compose.append(node("button","Preview announcement"),preview);let key=crypto.randomUUID();
 compose.oninput=()=>{preview.replaceChildren();key=crypto.randomUUID();};
 compose.onsubmit=e=>{e.preventDefault();const draft={request_id:key,title:title.value,body:body.value,audience:audience.value,email_delivery:email.checked};
 preview.replaceChildren(node("h3",draft.title),node("p",draft.body),node("p",draft.audience+(draft.email_delivery?" · email enabled":" · site only")),button("Confirm and send",async e=>{const b=e.currentTarget;b.disabled=true;try{await rpc("send_announcement",draft);compose.reset();preview.replaceChildren();key=crypto.randomUUID();status.textContent="Announcement published.";}catch{status.textContent="Could not confirm delivery. Retry this announcement.";b.disabled=false;}}));};
})().catch(()=>{document.querySelector("#moderation [role=status]").textContent="Moderation unavailable.";});
