if (!document.querySelector('link[rel~="icon"]')) {
    const icon = document.createElement("link");
    icon.rel = "icon";
    icon.type = "image/svg+xml";
    icon.href = new URL("../images/mcata-cat.svg", document.currentScript.src).href;
    document.head.append(icon);
}

function suspendPageEffects() {
    document.documentElement.classList.toggle("effects-suspended",document.hidden || Boolean(document.querySelector(".player-page")));
}
document.addEventListener("visibilitychange",suspendPageEffects);
window.addEventListener("playerhost",suspendPageEffects);
suspendPageEffects();
const mainContent = document.querySelector("main");
if(mainContent?.hasAttribute("data-session-view") && typeof supabaseClient!=="undefined"){
    let member;
    supabaseClient.auth.onAuthStateChange((event,session)=>{
        const next=session?.user?.id||null;
        if(event==="INITIAL_SESSION"){member=next;return;}
        if(event!=="SIGNED_IN" && event!=="SIGNED_OUT")return;
        if(member===next)return;
        const known=member!==undefined;
        member=next;
        if(!known && event==="SIGNED_IN")return;
        // Pending requests may finish after logout. Detach their original DOM.
        mainContent.replaceWith(mainContent.cloneNode(false));
        document.querySelectorAll("dialog[open]").forEach(dialog=>dialog.close());
        if(!document.querySelector(".player-page"))location.reload();
    });
}
if (mainContent) {
    const skip = document.createElement("a");
    mainContent.id ||= "main-content";
    mainContent.tabIndex = -1;
    skip.className = "skip-link";
    skip.href = "#" + mainContent.id;
    skip.textContent = "Skip to content";
    document.body.prepend(skip);
}

document.addEventListener("click", function (event) {
    const link = event.target.closest("a[data-back-button]");

    if (!link) {
        return;
    }

    const referrer = document.referrer;

    if (window.history.length > 1 && referrer) {
        try {
            if (new URL(referrer).origin === window.location.origin) {
                event.preventDefault();
                window.history.back();
            }
        } catch (error) {
            console.error("Could not determine the previous page:", error);
        }
    }
});


const nav = document.querySelector(".site-nav");
if(nav && /\/(?:index|music|track|release|articles|article|posts|profile|creators|characters|search|radio|lliosette|dorianhallow)\.html$/.test(location.pathname)){
    const script=document.currentScript;
    import(new URL("welcome-letter.js",script.src).href).then(({showWelcomeLetter})=>{
        const auth=typeof supabaseClient==="undefined"?null:supabaseClient.auth;
        return showWelcomeLetter(auth);
    }).catch(()=>{});
}
if (!nav) {
    try {document.documentElement.classList.toggle("motion-off",localStorage.getItem("multicata-motion")==="off");} catch {}
}
if (nav) {
    const brand = document.querySelector(".site-header .site-brand");
    if (brand) {
        const group = document.createElement("div");
        group.className = "brand-tools";
        const create = document.createElement("details");
        create.className = "create-menu";
        const trigger = document.createElement("summary");
        trigger.setAttribute("aria-label", "Create");
        trigger.title = "Create";
        const label=document.createElement("span");label.textContent="Create";trigger.append(label);
        const choices = document.createElement("div");
        choices.className = "create-choices";
        for (const [label, mark, destination] of [
            ["Write a post", "✎", "posts.html?compose=post"],
            ["Post an image", "▧", "posts.html?compose=image"],
            ["Publish music", "♫", "release-editor.html"],
            ["Write an article", "¶", "writing.html?compose=article"]
        ]) {
            const a = document.createElement("a");
            a.href = new URL("../html/" + destination, document.currentScript.src).href;
            const icon = document.createElement("span");
            icon.className = "create-icon";
            icon.setAttribute("aria-hidden", "true");
            icon.textContent = mark;
            a.append(icon, label);
            choices.append(a);
        }
        create.append(trigger, choices);
        brand.before(group);
        group.append(brand, create);
        const introCreate=document.querySelector("[data-open-create]");
        introCreate?.addEventListener("click",()=>{create.open=true;trigger.focus();});
        document.addEventListener("click", e => {
            if ((!create.contains(e.target) && !introCreate?.contains(e.target)) || choices.contains(e.target)) create.open = false;
        });
        document.addEventListener("focusin", e => {
            if (!create.contains(e.target)) create.open = false;
        });
        document.addEventListener("keydown", e => {
            if (create.open && e.key === "Escape") { create.open = false; trigger.focus(); }
        });
    }
    const menu = document.createElement("details");
    menu.className = "member-menu";
    const summary = document.createElement("summary");
    summary.textContent = "Menu";
    const panel = document.createElement("div");
    const route=file=>new URL("../html/"+file+".html",document.currentScript.src).href;
    const search=document.createElement("a");search.href=route("search");search.textContent="Search";nav.append(search);
    const messages=document.createElement("a"), notices=document.createElement("a");
    messages.href=route("inbox");notices.href=route("notices");
    messages.textContent="Messages";notices.textContent="Notifications";
    messages.hidden=notices.hidden=true;
    nav.append(messages,notices);
    const following=document.createElement("a");following.href=route("following");following.textContent="Following";following.hidden=true;nav.append(following);
    const onHome=document.body.classList.contains("orbit-home");
    const destinations=[["All Music","music"],["Favorite Music","favorites"],["My articles & drafts","writing"],["Contact","support"],["Settings","settings"]];
    if(!onHome)destinations.push(["All Creators","creators"],["Characters","characters"],["Radio","radio"]);
    for(const [name,file] of destinations){
        const a=document.createElement("a");a.href=route(file);a.textContent=name;panel.append(a);
    }
    if(typeof supabaseClient!=="undefined"){
        async function unread(){
            try{
                const {data:{user}}=await supabaseClient.auth.getUser();
                messages.hidden=notices.hidden=following.hidden=!user;
                if(!user)return;
                const [inbox,result]=await Promise.all([
                    supabaseClient.rpc("unread_message_count"),
                    supabaseClient.from("community_notices").select("id",{count:"exact",head:true}).eq("seen",false)
                ]);
                const privateCount=Number(inbox.data)||0;
                messages.textContent=privateCount?"Messages ("+privateCount+")":"Messages";
                notices.textContent=result.count?"Notifications ("+result.count+")":"Notifications";
            }catch{/* Account links stay usable if counts are unavailable. */}
        }
        unread();window.addEventListener("noticesread",unread);window.addEventListener("messagesread",unread);
    }
    const motion=document.createElement("button");
    motion.type="button";
    const reduced=matchMedia("(prefers-reduced-motion: reduce)");
    function syncMotion(){
        let paused=reduced.matches;
        try {paused ||= localStorage.getItem("multicata-motion")==="off";} catch {}
        document.documentElement.classList.toggle("motion-off",paused);
        motion.textContent=reduced.matches?"Reduce effects · system preference":"Reduce effects";
        motion.setAttribute("aria-pressed",String(paused));
        motion.disabled=reduced.matches;
    }
    motion.onclick=()=>{
        try {localStorage.setItem("multicata-motion",document.documentElement.classList.contains("motion-off")?"on":"off");} catch {}
        syncMotion();
    };
    window.addEventListener("storage",syncMotion);reduced.addEventListener("change",syncMotion);
    syncMotion();panel.append(motion);
    const field=document.createElement("div");field.className="star-field";field.setAttribute("aria-hidden","true");
    const pattern=document.createElement("div");field.append(pattern);document.body.prepend(field);
    menu.append(summary,panel);nav.append(menu);
    for(const link of nav.querySelectorAll("a"))if(new URL(link.href).pathname===location.pathname)link.setAttribute("aria-current","page");
    function fitMenu(){
        if(menu.open)panel.style.maxHeight=Math.max(0,window.innerHeight-menu.getBoundingClientRect().bottom-8)+"px";
    }
    menu.addEventListener("toggle",()=>{
        if(menu.open){
            fitMenu();
            window.addEventListener("resize",fitMenu);
            window.addEventListener("scroll",fitMenu,{passive:true});
        }else{
            window.removeEventListener("resize",fitMenu);
            window.removeEventListener("scroll",fitMenu);
        }
    });
    document.addEventListener("focusin",e=>{if(!menu.contains(e.target))menu.open=false;});
    document.addEventListener("click",e=>{if(!menu.contains(e.target))menu.open=false;});
    document.addEventListener("keydown",e=>{if(e.key==="Escape" && menu.open){menu.open=false;summary.focus();}});
}

// Native modal semantics keep keyboard focus inside the prompt and support Escape.
function communityDialog(title, action, options) {
    return new Promise(resolve=>{
        const previous=document.activeElement, modal=document.createElement("dialog");
        modal.className="community-dialog";
        const heading=document.createElement("h2");
        heading.id="community-dialog-title";heading.textContent=title;
        modal.setAttribute("aria-labelledby",heading.id);
        const form=document.createElement("form");form.method="dialog";
        form.append(heading);
        let input;
        if(options){
            const label=document.createElement("label");label.textContent=options.label;
            input=document.createElement("textarea");input.value=options.value || "";
            input.maxLength=options.limit;input.rows=4;label.append(input);form.append(label);
        }
        const cancel=document.createElement("button"),submit=document.createElement("button");
        cancel.type="button";cancel.textContent="Cancel";cancel.onclick=()=>modal.close();
        submit.value="accept";submit.textContent=action;
        form.append(cancel,submit);modal.append(form);document.body.append(modal);
        modal.addEventListener("close",()=>{
            const result=modal.returnValue==="accept"?(input?input.value:true):null;
            modal.remove();if(previous?.isConnected)previous.focus();resolve(result);
        },{once:true});
        modal.showModal();(input || cancel).focus();
    });
}

if(document.querySelector(".site-header") && !document.querySelector(".community-footer")){
    const footer=document.createElement("footer");footer.className="community-footer";
    for(const [group,links] of [["Community",[["Rules","rules"],["Contact","support"]]],["Information",[["About MultiCata","about"],["Credits","credits"]]],["Legal",[["Privacy Policy","privacy"],["Terms of Service","terms"]]]]){
        const section=document.createElement("section"), heading=document.createElement("strong");
        heading.textContent=group;section.append(heading);
        for(const [name,file] of links){const a=document.createElement("a");a.textContent=name;a.href=new URL("../html/"+file+".html",document.currentScript.src);section.append(a);}
        footer.append(section);
    }
    document.body.append(footer);
}
