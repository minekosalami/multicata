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

const disclosureSelector = ".compact-dropdown,.music-more";
let openDisclosure = null, disclosureFrame = 0;
function fitDisclosure(menu) {
    const trigger = menu.firstElementChild, panel = trigger.nextElementSibling;
    const anchor = trigger.getBoundingClientRect();
    const viewport = document.documentElement.clientWidth;
    const above = anchor.top - 12, below = window.innerHeight - anchor.bottom - 12;
    const opensAbove = below < panel.scrollHeight && above > below;
    menu.toggleAttribute("data-opens-above", opensAbove);
    panel.style.maxHeight = Math.max(0, opensAbove ? above : below) + "px";
    panel.style.transform = "";
    const bounds = panel.getBoundingClientRect();
    const shift = bounds.left < 8 ? 8 - bounds.left : Math.min(0, viewport - 8 - bounds.right);
    if (shift) panel.style.transform = "translateX(" + shift + "px)";
}
document.addEventListener("toggle", event => {
    const menu = event.target;
    if (!menu.matches(disclosureSelector)) return;
    if (!menu.open) {
        if (openDisclosure === menu) openDisclosure = null;
        return;
    }
    if (openDisclosure && openDisclosure !== menu) openDisclosure.open = false;
    openDisclosure = menu;
    fitDisclosure(menu);
}, true);
document.addEventListener("focusin", event => {
    for (const menu of document.querySelectorAll("details.compact-dropdown[open],details.music-more[open]")) {
        if (!menu.contains(event.target)) menu.open = false;
    }
});
document.addEventListener("click", event => {
    if (!openDisclosure) return;
    const link = event.target.closest("a[href]");
    if (!openDisclosure.contains(event.target) || link) openDisclosure.open = false;
});
document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !openDisclosure?.open) return;
    event.preventDefault();
    openDisclosure.open = false;
    openDisclosure.firstElementChild.focus();
});
function placeOpenDisclosure() {
    if (!openDisclosure?.open || disclosureFrame) return;
    disclosureFrame = requestAnimationFrame(() => {
        disclosureFrame = 0;
        if (openDisclosure?.open) fitDisclosure(openDisclosure);
    });
}
window.addEventListener("resize", placeOpenDisclosure);
window.addEventListener("scroll", placeOpenDisclosure, {passive:true});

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
    const scriptPath=document.currentScript.src;
    const route=path=>new URL("../html/"+path,scriptPath).href;
    const header=nav.closest("header");
    const masthead=document.createElement("div");masthead.className="site-masthead";
    header.classList.add("compact-header");
    const brand=header.querySelector(".site-brand");
    if(brand){brand.href=route("index.html");brand.setAttribute("aria-label","Multi-Cata home");masthead.append(brand);}
    const back=header.querySelector(":scope > .back-button");
    if(back && mainContent)mainContent.prepend(back);
    nav.before(masthead);
    function addLink(parent,text,path){
        const link=document.createElement("a");
        link.href=route(path);link.textContent=text;
        if(new URL(link.href).pathname===location.pathname)link.setAttribute("aria-current","page");
        parent.append(link);return link;
    }
    function dropdown(parent,label,className){
        const menu=document.createElement("details"), summary=document.createElement("summary"), panel=document.createElement("div");
        menu.className=className;summary.textContent=label;menu.append(summary,panel);parent.append(menu);
        return {menu,panel,summary};
    }
    const create=dropdown(masthead,"Create","create-menu compact-dropdown");
    create.panel.className="create-choices";
    for(const [label,mark,path] of [
        ["Write a post or share an image","✎","posts.html?compose=post"],
        ["Publish single or EP","♫","release-editor.html?mode=tracks"],
        ["Create album","▤","release-editor.html?mode=album"],
        ["Write an article","¶","writing.html?compose=article"],
        ["My releases & drafts","♫","my-releases.html"],
        ["My articles & drafts","¶","writing.html"]
    ]){
        const link=addLink(create.panel,label,path),icon=document.createElement("span");
        icon.className="create-icon";icon.setAttribute("aria-hidden","true");icon.textContent=mark;link.prepend(icon);
    }
    const oldAccount=nav.querySelector('a[href$="account.html"]');
    nav.replaceChildren();
    addLink(nav,"Music","music.html");
    addLink(nav,"Articles","articles.html");
    addLink(nav,"Posts","posts.html");
    const search=addLink(nav,"Search","search.html");
    search.setAttribute("aria-label","Search MultiCata");search.title="Search MultiCata";
    const community=dropdown(nav,"Community","member-menu compact-dropdown");
    addLink(community.panel,"Community Chat","chat.html");
    addLink(community.panel,"Creators","creators.html");
    addLink(community.panel,"Characters","characters.html");
    addLink(community.panel,"mCata Radio","radio.html");
    const following=addLink(community.panel,"Following","following.html");following.hidden=true;
    const inbox=dropdown(nav,"Inbox","inbox-menu compact-dropdown");
    inbox.menu.hidden=true;
    const messages=addLink(inbox.panel,"Messages","inbox.html"),notices=addLink(inbox.panel,"Notifications","notices.html");
    const account=addLink(nav,oldAccount?.textContent?.trim()||"Account","account.html");
    if(oldAccount?.id)account.id=oldAccount.id;
    const moderator=addLink(community.panel,"Moderation","moderation.html");moderator.hidden=true;
    if(typeof supabaseClient!=="undefined"){
        async function refreshInbox(){
            try{
                const {data:{user}}=await supabaseClient.auth.getUser();
                inbox.menu.hidden=following.hidden=!user;
                account.textContent=user?"Account":"Sign In";
                if(!user){moderator.hidden=true;return;}
                const [threads,alerts,role]=await Promise.all([
                    supabaseClient.rpc("unread_message_count"),
                    supabaseClient.from("community_notices").select("id",{count:"exact",head:true}).eq("seen",false),
                    supabaseClient.rpc("support_moderator")
                ]);
                const unread=Number(threads.data)||0,count=Number(alerts.count)||0;
                messages.textContent=unread?"Messages ("+unread+")":"Messages";
                notices.textContent=count?"Notifications ("+count+")":"Notifications";
                inbox.summary.toggleAttribute("data-unread",Boolean(unread||count));
                inbox.summary.setAttribute("aria-label",unread||count?"Inbox, unread activity":"Inbox");
                moderator.hidden=role.data!==true;
            }catch{/* Navigation remains available if counts cannot load. */}
        }
        refreshInbox();
        window.addEventListener("noticesread",refreshInbox);
        window.addEventListener("messagesread",refreshInbox);
        supabaseClient.auth.onAuthStateChange((event)=>{
            if(event==="SIGNED_IN"||event==="SIGNED_OUT")setTimeout(refreshInbox,0);
        });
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
    syncMotion();community.panel.append(motion);
    const field=document.createElement("div");field.className="star-field";field.setAttribute("aria-hidden","true");
    field.append(document.createElement("div"));document.body.prepend(field);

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
