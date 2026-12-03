(async()=>{
 const root=document.querySelector("#settings"),status=root.querySelector("[role=status]"),{node,link,rpc,viewer,button}=MC;
 const code=new URLSearchParams(location.hash.slice(1)).get("unsubscribe");
 function action(label,task){return button(label,async e=>{const b=e.currentTarget;b.disabled=true;try{await task();}catch(err){status.textContent=err.message||"Could not save. Try again.";}finally{b.disabled=false;}});}
 function group(title){const section=node("section");section.append(node("h2",title));root.append(section);return section;}
 function field(parent,title,type){const wrap=node("label",title),input=node("input");input.type=type;wrap.append(input);parent.append(wrap);return input;}
 if(code){history.replaceState(null,"",location.pathname);root.append(action("Unsubscribe from announcement emails",async()=>{await rpc("unsubscribe_announcements",{code});root.replaceChildren(node("h1","Unsubscribed"),node("p","Optional announcement emails are turned off for this subscription."));}));status.textContent="Confirm to stop optional announcement emails.";return;}
 const user=await viewer();if(!user){status.replaceChildren(link("Sign in to open settings","account.html"));return;}status.textContent="";
 const policies=await rpc("policy_status");if(policies[0]&&!policies[0].accepted){const area=group("Updated policies");
 for(const [name,url] of [["Terms","terms"],["Community Rules","rules"],["Privacy Policy","privacy"]])area.append(link(name,url+".html")," ");
 const age=field(area,"I am at least 13","checkbox"),accept=field(area,"I accept the Terms and Rules and acknowledge the Privacy Policy","checkbox");
 area.append(action("Confirm",async()=>{await rpc("accept_policy",{revision:policies[0].version,age_ok:age.checked,accepted:accept.checked});area.remove();status.textContent="Policies accepted."; }));}
 const account=group("Account");account.append(link("Change username","account.html?edit=username"));const email=field(account,"New email address","email");
 account.append(action("Change email",async()=>{if(!email.value||!email.reportValidity())return;const {error}=await supabaseClient.auth.updateUser({email:email.value.trim()});if(error)throw error;status.textContent="Check your email to confirm the change.";email.value="";}),link("Change password","reset.html"));
 group("Profile").append(link("Edit profile and appearance","account.html?edit=profile"));
 const prefs=await supabaseClient.from("member_preferences").select("*").eq("member",user.id).single();
 const sections=[group("Notifications"),group("Email preferences")];
 for(const [k,label] of [["likes","Likes"],["replies","Comments and replies"],["followers","New followers"],["messages","Private messages"],["announcement_email","Optional email announcements"]]){
    const input=field(sections[k==="announcement_email"?1:0],label,"checkbox");input.checked=prefs.data?.[k]===true;input.disabled=Boolean(prefs.error);
    input.onchange=async()=>{input.disabled=true;const {error}=await supabaseClient.from("member_preferences").update({[k]:input.checked}).eq("member",user.id);if(error)input.checked=!input.checked;status.textContent=error?"Could not save preference.":"Preference saved.";input.disabled=false;};
 }
 const privacy=group("Privacy");privacy.append(link("Request personal information","support.html"),node("h3","Blocked users"));
 const blockHandle=field(privacy,"Username to block","text");
 privacy.append(action("Block user",async()=>{
    const handle=blockHandle.value.trim().replace(/^@/,"");
    const profile=await supabaseClient.from("profiles").select("user_id").eq("username",handle).limit(1).maybeSingle();
    if(!profile.data||profile.data.user_id===user.id)throw Error("Choose another member’s username.");
    const result=await supabaseClient.from("message_blocks").insert({blocker:user.id,blocked:profile.data.user_id});
    if(result.error&&result.error.code!=="23505")throw result.error;location.reload();
 }));
 const blocks=await supabaseClient.from("message_blocks").select("blocked").eq("blocker",user.id);if(!blocks.data?.length)privacy.append(node("p",blocks.error?"Block list unavailable.":"No blocked users."));
 for(const {blocked} of blocks.data||[]){const p=await supabaseClient.from("profiles").select("username").eq("user_id",blocked).limit(1).maybeSingle();const row=node("p","@"+(p.data?.username||blocked)+" ");
 row.append(action("Unblock",async()=>{const {error}=await supabaseClient.from("message_blocks").delete().eq("blocker",user.id).eq("blocked",blocked);if(error)throw error;row.remove();}));privacy.append(row);}
 const security=group("Security");security.append(action("View active sessions",async()=>{const list=node("ul"),sessions=await rpc("account_sessions");for(const s of sessions)list.append(node("li",new Date(s.created_at).toLocaleString()+" · "+(s.user_agent||"Device information unavailable")));if(!sessions.length)list.append(node("li","Session details unavailable."));security.querySelector("ul")?.remove();security.append(list);}),
 action("Sign out other devices",async()=>{if(!await communityDialog("Sign out other devices?","Sign out other devices"))return;const {error}=await supabaseClient.auth.signOut({scope:"others"});if(error)throw error;status.textContent="Other sessions can no longer refresh. Existing access tokens expire normally.";}));
 const manage=group("Account management"),pass=field(manage,"Current password","password");pass.autocomplete="current-password";
 manage.append(action("Permanently delete account",async()=>{const confirmation=await communityDialog("Permanently delete your account, uploads and posts?","Permanently delete",{label:"Type DELETE to confirm",limit:6});
 if(confirmation!=="DELETE"||!pass.value)return;const result=await supabaseClient.functions.invoke("delete-account",{body:{confirmation,password:pass.value}});pass.value="";
 if(result.error)throw Error("Could not finish deletion. Check your password and retry.");if(result.data.message!=="Account deleted."){status.textContent=result.data.message;return;}
 try{await draftFiles(user.id,"","purge");for(const k of Object.keys(localStorage))if(k.startsWith("mc-writing:"+user.id+":"))localStorage.removeItem(k);}catch{}
 await supabaseClient.auth.signOut({scope:"local"});location.replace("index.html");}));
 if((await supabaseClient.rpc("support_moderator")).data)root.append(link("Moderator dashboard","moderation.html"));
})().catch(()=>{document.querySelector("#settings [role=status]").textContent="Settings unavailable. Contact is available through the footer.";});
