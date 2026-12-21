(async()=>{
    const form=document.querySelector("#announcement-form"),status=document.querySelector("#dev [role=status]");
    if((await supabaseClient.rpc("support_moderator")).data!==true){
        status.textContent="Owner access required.";
        return;
    }
    const {node,button,rpc}=MC,preview=form.querySelector(".announcement-preview"),fields=form.elements;
    let requestId=crypto.randomUUID();
    status.textContent="";form.hidden=false;
    form.oninput=()=>{
        preview.replaceChildren();
        requestId=crypto.randomUUID();
        status.textContent="";
    };
    form.onsubmit=event=>{
        event.preventDefault();
        const draft={request_id:requestId,title:fields.title.value.trim(),body:fields.message.value.trim(),
            audience:fields.audience.value,email_delivery:fields.email.checked};
        if(!draft.title||!draft.body){status.textContent="Enter a title and message.";return;}
        const send=button("Confirm and send",async()=>{
            form.inert=true;
            try{
                await rpc("send_announcement",draft);
                form.reset();preview.replaceChildren();requestId=crypto.randomUUID();
                status.textContent=draft.email_delivery?"Announcement published. Email queued for opted-in recipients.":"Announcement published.";
            }catch{status.textContent="Could not confirm publication. Retry this announcement.";}
            finally{form.inert=false;if(send.isConnected)send.focus();}
        });
        send.classList.add("primary-action");
        preview.replaceChildren(node("h3",draft.title),node("p",draft.body,"announcement-body"),
            node("p",draft.audience+(draft.email_delivery?" · site notification and opted-in email":" · site notification only")),send);
    };
    supabaseClient.auth.onAuthStateChange(event=>{
        if(event==="SIGNED_OUT"){form.reset();preview.replaceChildren();form.hidden=true;status.textContent="Owner access required.";}
    });
})().catch(()=>{document.querySelector("#dev [role=status]").textContent="Could not check owner access.";});
