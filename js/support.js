(() => {
    const form=document.querySelector("#support-form"), status=document.querySelector("#support-status");
    const inbox=document.querySelector("#support-inbox"), list=document.querySelector("#case-list");
    const filter=document.querySelector("#support-filter"), feedback=document.querySelector("#inbox-status");
    const previous=document.querySelector("#earlier"), next=document.querySelector("#later");
    let page=0, revision=0;
    form.onsubmit=async event=>{
        event.preventDefault();
        const submit=form.querySelector("button");
        if(submit.disabled)return;
        submit.disabled=true;
        try {
            const {error}=await supabaseClient.rpc("send_support",Object.fromEntries(new FormData(form)));
            if(error)throw error;
            form.reset();status.textContent="Message sent to @lliosette.";
            if(!inbox.hidden)await refresh();
        } catch(error){status.textContent=error?.message?.includes("many messages")?"Support is busy. Try again later.":"Could not send your message. Check your connection and try again.";}
        finally{submit.disabled=false;}
    };
    function clear(){revision++;list.replaceChildren();inbox.hidden=true;}
    async function refresh(){
        const version=++revision;
        previous.disabled=next.disabled=true;list.replaceChildren();
        try{
            const {data,error}=await supabaseClient.rpc("support_inbox",{archived:filter.value==="resolved",page_number:page});
            if(version!==revision)return;
            if(error)throw error;
            feedback.textContent=data.length?"":"No messages here.";
            for(const row of data){
                const article=document.createElement("article");
                for(const [tag,value] of [["h3",row.topic],["small",new Date(row.received_at).toLocaleString()],["p",row.body],["p",row.reply_to]]){
                    if(!value)continue;
                    const el=document.createElement(tag);el.textContent=value;article.append(el);
                }
                if(!row.resolved_at){
                    const resolve=document.createElement("button");resolve.type="button";resolve.textContent="Mark resolved";
                    resolve.onclick=async()=>{resolve.disabled=true;try{
                        const result=await supabaseClient.rpc("resolve_support",{ticket:row.id});if(result.error)throw result.error;
                        await refresh();
                    }catch{feedback.textContent="Could not resolve this message.";resolve.disabled=false;}};
                    article.append(resolve);
                }
                list.append(article);
            }
            previous.disabled=page===0;next.disabled=data.length<25;
        }catch{if(version===revision)feedback.textContent="Could not load support messages.";}
    }
    filter.onchange=()=>{page=0;refresh();};previous.onclick=()=>{page=Math.max(0,page-1);refresh();};next.onclick=()=>{page++;refresh();};
    supabaseClient.auth.onAuthStateChange((event)=>{if(event==="SIGNED_OUT"){clear();form.reset();}});
    (async()=>{const {data:{user}}=await supabaseClient.auth.getUser();
        if(user && (await supabaseClient.rpc("support_moderator")).data===true){inbox.hidden=false;await refresh();}
    })().catch(clear);
})();
