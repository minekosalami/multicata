(async()=>{
 const root=document.querySelector("#settings"),status=root.querySelector("[role=status]"),{node,link,rpc,viewer,button}=MC;
 const code=new URLSearchParams(location.hash.slice(1)).get("unsubscribe");
 function action(label,task){return button(label,async e=>{const b=e.currentTarget;b.disabled=true;try{await task();}catch(err){status.textContent=err.message||"Could not save. Try again.";}finally{b.disabled=false;}});}
 const jumps=node("nav",null,"settings-jumps");
 jumps.setAttribute("aria-label","Settings sections");
 status.after(jumps);
 const sectionsWithLinks=new Set(["Appearance","Notifications","Privacy","Security"]);
 function group(title){
    const section=node("div",null,"settings-group-content");
    const details=node("details",null,"settings-group");
    details.open=["Appearance","Updated policies"].includes(title);
    details.append(node("summary",title),section);root.append(details);
    if(sectionsWithLinks.has(title)){
        details.id="settings-"+title.toLowerCase();
        const jump=link(title,"#"+details.id);
        jump.addEventListener("click",()=>{details.open=true;});
        jumps.append(jump);
        if(location.hash==="#"+details.id)details.open=true;
    }
    return section;
 }
 function field(parent,title,type){
    const wrap=node("label",null,type==="checkbox"?"settings-choice":"settings-field"),input=node("input");
    input.type=type;wrap.append(node("span",title),input);parent.append(wrap);return input;
 }
 function deviceSettings(user){
    const appearance=group("Appearance"),motion=field(appearance,"Reduce animations","checkbox");
    const mode=field(appearance,"C-Mode","checkbox");
    const menu=node("fieldset",null,"c-mode-options");
    menu.append(node("legend","C-Mode"));
    function select(title,values){
        const label=node("label",title),input=node("select");
        for(const [key,text] of values)input.add(new Option(text,key));
        label.append(input);menu.append(label);return input;
    }
    const palette=select("Color",[["rainbow","Rainbow"],["green","Green"]]);
    const intensity=select("Intensity",[["subtle","Subtle"],["full","Full"],["overdrive","Overdrive"]]);
    appearance.append(menu);
    mode.setAttribute("aria-controls","c-mode-menu");menu.id="c-mode-menu";
    function refreshMode(){
        const current=window.mcMode.settings;
        mode.checked=current.enabled;
        menu.hidden=!current.enabled;
        palette.value=current.palette;
        intensity.value=current.intensity;
    }
    function changeMode(patch){
        if(!window.mcMode.save(patch)){status.textContent="Could not save preference.";refreshMode();}
    }
    mode.onchange=()=>changeMode({enabled:mode.checked});
    palette.onchange=()=>changeMode({palette:palette.value});
    intensity.onchange=()=>changeMode({intensity:intensity.value});
    window.addEventListener("cmodechange",refreshMode);refreshMode();
    const help=node("p",null,"settings-note");appearance.append(help);
    function refresh(){
        syncMotion();
        motion.checked=document.documentElement.classList.contains("motion-off");
        motion.disabled=reducedMotion.matches;
        help.textContent=reducedMotion.matches?"Your device’s reduced-motion preference is active.":"Applies to this browser, including the homepage and player.";
    }
    motion.onchange=()=>{localStorage.setItem("multicata-motion",motion.checked?"off":"on");refresh();};
    window.addEventListener("storage",refresh);
    reducedMotion.addEventListener("change",refresh);refresh();
    const homepage=group("Customize homepage");
    homepage.append(node("p","Pin sections to the top of the widget grid or collapse their previews.","settings-note"));
    const scope="mc-home:"+(user?.id||"guest")+":";
    for(const [id,title] of [["music","Music"],["reading","Articles"],...(user?[["posts","Posts"]]:[])]){
        const row=node("fieldset",null,"settings-widget");row.append(node("legend",title));homepage.append(row);
        for(const [key,label] of [["pin","Pin"],["collapse","Collapse"]]){
            const box=field(row,label,"checkbox"),name=scope+id+":"+key;
            box.setAttribute("aria-label",label+" "+title);
            box.checked=Boolean(localStorage.getItem(name));
            box.onchange=()=>{if(box.checked)localStorage.setItem(name,"1");else localStorage.removeItem(name);};
        }
    }
 }
 if(code){history.replaceState(null,"",location.pathname);root.append(action("Unsubscribe from announcement emails",async()=>{await rpc("unsubscribe_announcements",{code});root.replaceChildren(node("h1","Unsubscribed"),node("p","Optional announcement emails are turned off for this subscription."));}));status.textContent="Confirm to stop optional announcement emails.";return;}
 const user=await viewer();deviceSettings(user);
 if(!user){status.replaceChildren(link("Sign in for account settings","account.html"));return;}status.textContent="";
 const policies=await rpc("policy_status");if(policies[0]&&!policies[0].accepted){const area=group("Updated policies");
 for(const [name,url] of [["Terms","terms"],["Community Rules","rules"],["Privacy Policy","privacy"]])area.append(link(name,url+".html")," ");
 const age=field(area,"I am at least 13","checkbox"),accept=field(area,"I accept the Terms and Rules and acknowledge the Privacy Policy","checkbox");
 area.append(action("Confirm",async()=>{await rpc("accept_policy",{revision:policies[0].version,age_ok:age.checked,accepted:accept.checked});area.parentElement.remove();status.textContent="Policies accepted."; }));}
 const account=group("Sign-in details"),email=field(account,"New email address","email");
 email.autocomplete="email";
 const signInActions=node("div",null,"settings-actions");account.append(signInActions);
 signInActions.append(action("Change email",async()=>{if(!email.value||!email.reportValidity())return;const {error}=await supabaseClient.auth.updateUser({email:email.value.trim()});if(error)throw error;status.textContent="Check your email to confirm the change.";email.value="";}),link("Reset password by email","reset.html"));
 const prefs=await supabaseClient.from("member_preferences").select("*").eq("member",user.id).single();
 const sections=[group("Notifications"),group("Email preferences")];
 for(const [k,label] of [["likes","Likes"],["replies","Comments and replies"],["followers","New followers"],["announcement_email","Optional email announcements"]]){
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
 manage.classList.add("settings-danger");
 manage.append(action("Permanently delete account",async()=>{const confirmation=await communityDialog("Permanently delete your account, uploads and posts?","Permanently delete",{label:"Type DELETE to confirm",limit:6});
 if(confirmation!=="DELETE"||!pass.value)return;const result=await supabaseClient.functions.invoke("delete-account",{body:{confirmation,password:pass.value}});pass.value="";
 if(result.error)throw Error("Could not finish deletion. Check your password and retry.");if(result.data.message!=="Account deleted."){status.textContent=result.data.message;return;}
 try{await draftFiles(user.id,"","purge");for(const k of Object.keys(localStorage))if(k.startsWith("mc-writing:"+user.id+":"))localStorage.removeItem(k);}catch{}
 await supabaseClient.auth.signOut({scope:"local"});location.replace("index.html");}));
})().catch(()=>{document.querySelector("#settings [role=status]").textContent="Settings unavailable. Contact is available through the footer.";});
