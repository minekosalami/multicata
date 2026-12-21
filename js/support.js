(() => {
    const form=document.querySelector("#support-form"), status=document.querySelector("#support-status");
    form.onsubmit=async event=>{
        event.preventDefault();
        const submit=form.querySelector("button");
        if(submit.disabled)return;
        submit.disabled=true;
        mcMotion.status(status,"Sending your message…",true);
        try {
            const {error}=await supabaseClient.rpc("send_support",Object.fromEntries(new FormData(form)));
            if(error)throw error;
            form.reset();mcMotion.status(status,"Message sent to @lliosette.");
        } catch(error){mcMotion.status(status,error?.message?.includes("many messages")?"Support is busy. Try again later.":"Could not send your message. Check your connection and try again.");}
        finally{submit.disabled=false;}
    };
    supabaseClient.auth.onAuthStateChange(event=>{if(event==="SIGNED_OUT")form.reset();});
})();
