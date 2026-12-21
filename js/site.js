// C-Mode is a browser preference shared by the persistent player and its pages.
const mcMode = (() => {
    const key="multicata-c-mode";
    const script=document.currentScript.src;
    const palettes={
        rainbow:["#ff5cb7","#ff9867","#ffe462","#68f5ae","#65e6ff","#9e9cff","#d98dff"],
        green:["#72ffdc","#bdfc78","#10d799","#daffe6","#2cff75","#54d7ad","#92ffbe"]
    };
    let settings={enabled:false,palette:"rainbow",intensity:"full"};
    let effects,loading,sheet;
    function read(){
        let saved;
        try{saved=JSON.parse(localStorage.getItem(key));}catch{}
        return {
            enabled:saved?.enabled===true,
            palette:saved?.palette==="green"?"green":"rainbow",
            intensity:["subtle","full","overdrive"].includes(saved?.intensity)?saved.intensity:"full"
        };
    }
    function sync(){
        settings=read();
        const root=document.documentElement;
        if(settings.enabled){
            root.dataset.cMode=settings.palette;
            root.dataset.cIntensity=settings.intensity;
            if(!sheet){
                sheet=document.createElement("link");
                sheet.rel="stylesheet";
                sheet.href=new URL("../css/c-mode.css",script).href;
                document.head.append(sheet);
            }
            if(!loading){
                loading=import(new URL("c-mode.js",script)).then(module=>{
                    effects=module;
                    effects.refresh();
                }).catch(()=>{loading=null;});
            }
        }else{
            delete root.dataset.cMode;
            delete root.dataset.cIntensity;
        }
        effects?.refresh();
        window.dispatchEvent(new Event("cmodechange"));
    }
    function save(patch){
        try{localStorage.setItem(key,JSON.stringify({...settings,...patch}));}
        catch{return false;}
        sync();
        return true;
    }
    window.addEventListener("storage",event=>{if(event.key===key||event.key===null)sync();});
    sync();
    return {
        save,
        get settings(){return {...settings};},
        colors(fallback){return settings.enabled?palettes[settings.palette]:fallback;},
        animated(){return settings.enabled&&!document.hidden&&mcMotion.enabled();},
        effect(kind,source,target){effects?.effect(kind,source,target);}
    };
})();
window.mcMode=mcMode;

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

const skeletonRequests = new WeakMap();
const mcMotion = {
    enabled() {
        return !document.documentElement.classList.contains("motion-off")
            && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    },
    status(element, text, loading = false) {
        const changed = element.textContent !== text;
        if (changed) element.textContent = text;
        element.toggleAttribute("data-loading-text", loading);
        if (changed && text && !loading && this.enabled()) {
            element.getAnimations().filter(animation=>animation.id==="state-swap").forEach(animation=>animation.cancel());
            const swap=element.animate([{opacity:.62},{opacity:1}],{duration:140});
            swap.id="state-swap";
        }
    },
    skeleton(container, kind, count = 3) {
        const placeholder = document.createElement("div");
        placeholder.className = "skeleton-list";
        placeholder.dataset.shape = kind;
        placeholder.setAttribute("aria-hidden","true");
        for (let i = 0; i < count; i++) {
            const row = document.createElement("div");
            row.className = "skeleton-row";
            row.append(document.createElement("span"),document.createElement("span"));
            placeholder.append(row);
        }
        skeletonRequests.get(container)?.();
        container.setAttribute("aria-busy","true");
        const timer = setTimeout(()=>{
            if(container.isConnected)container.append(placeholder);
        },180);
        const stop=()=>{
            clearTimeout(timer);
            placeholder.remove();
            if(skeletonRequests.get(container)===stop){
                skeletonRequests.delete(container);
                container.removeAttribute("aria-busy");
            }
        };
        skeletonRequests.set(container,stop);
        return stop;
    },
    reveal(elements) {
        if(!this.enabled() || document.hidden)return;
        for(const [index,element] of Array.from(elements).slice(0,6).entries()){
            element.animate([
                {opacity:.58,translate:"0 4px"},
                {opacity:1,translate:"0 0"}
            ],{duration:180,delay:index*22,easing:"ease-out",fill:"backwards"});
        }
    },
    confetti(anchor) {
        if(!this.enabled() || document.hidden || !anchor?.isConnected)return;
        document.querySelector(".confetti-burst")?.remove();
        const burst=document.createElement("div"),bounds=anchor.getBoundingClientRect();
        burst.className="confetti-burst";
        burst.setAttribute("aria-hidden","true");
        burst.style.left=Math.max(48,Math.min(innerWidth-48,bounds.left+bounds.width/2))+"px";
        burst.style.top=Math.max(74,Math.min(innerHeight-74,bounds.top+bounds.height/2))+"px";
        const colors=mcMode.colors(["#ffd883","#a9dcd2","#dabbef","#f1a7bb","#bfdeef"]);
        const intensity=mcMode.settings.enabled?mcMode.settings.intensity:null;
        const count=intensity==="overdrive"?72:intensity==="full"?28:intensity==="subtle"?12:18;
        for(let index=0;index<count;index++){
            const piece=document.createElement("span");
            const angle=(index/count)*Math.PI*2, distance=44+(index%5)*18;
            piece.style.setProperty("--piece-color",colors[index%colors.length]);
            piece.style.setProperty("--burst-x",Math.round(Math.cos(angle)*distance)+"px");
            piece.style.setProperty("--burst-y",Math.round(Math.sin(angle)*distance)-32+"px");
            piece.style.setProperty("--burst-spin",(index%2?-1:1)*(90+index*25)+"deg");
            piece.style.setProperty("--burst-delay",index%4*20+"ms");
            burst.append(piece);
        }
        document.body.append(burst);
        setTimeout(()=>burst.remove(),980);
    },
    published(status, message, anchor = status) {
        this.status(status,message);
        const cat=document.createElement("img");
        cat.src="../images/mcata-cat.svg";cat.alt="";cat.width=24;cat.height=24;
        const notice=document.createElement("span");
        notice.className="publish-success";
        notice.append(cat,message);
        status.replaceChildren(notice);
        this.confetti(anchor);
    },
    celebrateRelease(id) {
        try{sessionStorage.setItem("mc-release-celebration",JSON.stringify({id,time:Date.now()}));}catch{}
    },
    showReleaseCelebration(id, anchor, cover = anchor) {
        try{
            const event=JSON.parse(sessionStorage.getItem("mc-release-celebration"));
            if(!event)return;
            const recent=Date.now()-event.time<30000;
            if(!recent || event.id===id)sessionStorage.removeItem("mc-release-celebration");
            if(recent && event.id===id){
                const status=document.createElement("p");
                status.setAttribute("role","status");anchor.after(status);
                this.published(status,"Release published.",mcMode.settings.enabled?cover:anchor);
            }
        }catch{}
    },
    invalid(field, focus = true, message = null) {
        if (!field) return;
        const descriptions=(field.getAttribute("aria-describedby")||"").split(/\s+/).filter(Boolean);
        const attached=message?.id && !descriptions.includes(message.id);
        if(attached)field.setAttribute("aria-describedby",[...descriptions,message.id].join(" "));
        field.setAttribute("aria-invalid","true");
        const clear = () => {
            field.removeAttribute("aria-invalid");
            if(attached){
                const remaining=field.getAttribute("aria-describedby").split(/\s+/).filter(id=>id!==message.id).join(" ");
                if(remaining)field.setAttribute("aria-describedby",remaining);
                else field.removeAttribute("aria-describedby");
            }
        };
        field.addEventListener("input",clear,{once:true});
        if (focus) field.focus();
        if (this.enabled()) {
            field.getAnimations().filter(animation=>animation.id==="field-error").forEach(animation=>animation.cancel());
            const shake=field.animate([{translate:"0"},{translate:"-3px"},{translate:"3px"},{translate:"-2px"},{translate:"0"}],{duration:180});
            shake.id="field-error";
        }
    }
};
document.addEventListener("invalid", event=>mcMotion.invalid(event.target,false),true);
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
    if (menu.closest(".site-header") && matchMedia("(max-width: 680px)").matches)
        window.multiCataPlayer?.closePanel(false);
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
    const menu = event.target.closest(disclosureSelector);
    if (menu?.open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        const trigger = menu.firstElementChild;
        if (event.target !== trigger && !event.target.matches("a[href],button")) return;
        const choices = Array.from(trigger.nextElementSibling.querySelectorAll("a[href],button:enabled"))
            .filter(choice => choice.getClientRects().length);
        if (!choices.length) return;
        const current = choices.indexOf(event.target);
        const next = event.key === "ArrowDown" ? current + 1 : (current < 0 ? choices.length - 1 : current - 1);
        event.preventDefault();
        choices[(next + choices.length) % choices.length].focus();
        return;
    }
    if (event.key !== "Escape") return;
    const current=menu?.open?menu:openDisclosure;
    if(!current?.open)return;
    event.preventDefault();
    current.open = false;
    current.firstElementChild.focus();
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
if(nav && /\/index\.html$/.test(location.pathname)){
    const script=document.currentScript;
    import(new URL("welcome-letter.js",script.src).href).then(({showWelcomeLetter})=>{
        const auth=typeof supabaseClient==="undefined"?null:supabaseClient.auth;
        return showWelcomeLetter(auth);
    }).catch(()=>{});
}
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
function syncMotion() {
    let paused = reducedMotion.matches;
    try {paused ||= localStorage.getItem("multicata-motion")==="off";} catch {}
    document.documentElement.classList.toggle("motion-off",paused);
}
window.addEventListener("storage",syncMotion);
reducedMotion.addEventListener("change",syncMotion);
syncMotion();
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
    const plus=document.createElement("span");
    plus.className="create-plus";plus.setAttribute("aria-hidden","true");
    plus.append(document.createElement("i"));
    create.summary.prepend(plus);
    create.menu.addEventListener("toggle",()=>{if(create.menu.open)mcMode.effect("menu",create.summary);});
    const createSections=[
        ["Publish",[
            ["Write a post or share an image","✎","post","posts.html?compose=post"],
            ["Publish single or EP","♫","recording","release-editor.html?mode=tracks"],
            ["Create album","▤","album","release-editor.html?mode=album"],
            ["Write an article","¶","article","writing.html?compose=article"]
        ]],
        ["Manage your work",[
            ["My releases & drafts","♫","recording","my-releases.html"],
            ["My articles & drafts","¶","article","writing.html"]
        ]]
    ];
    for(const [heading,choices] of createSections){
        const group=document.createElement("section"),title=document.createElement("p");
        title.textContent=heading;group.className="create-group";group.append(title);
        create.panel.append(group);
        for(const [label,mark,kind,path] of choices){
            const link=addLink(group,label,path),icon=document.createElement("span");
            icon.className="create-icon";icon.dataset.kind=kind;icon.setAttribute("aria-hidden","true");
            icon.textContent=mark;link.prepend(icon);
            link.dataset.createDestination=({post:"post",recording:path.includes("mode=")?"tracks":"releases",album:"album",article:path.includes("?")?"article":"writing"})[kind];
            link.dataset.originalHref=link.href;
            const target=new URL(link.href);
            if(target.pathname===location.pathname && target.search===location.search)link.setAttribute("aria-current","page");
            else link.removeAttribute("aria-current");
        }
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
    addLink(community.panel,"Art","art.html");
    addLink(community.panel,"Creators","creators.html");
    addLink(community.panel,"Characters","characters.html");
    const radioLink=addLink(community.panel,"mCata Radio","radio.html");
    radioLink.hidden=true;
    import(new URL("radio-availability.js",scriptPath)).then(({radioEnabled})=>{radioLink.hidden=!radioEnabled;}).catch(()=>{});
    const following=addLink(community.panel,"Following","following.html");following.hidden=true;
    const inbox=dropdown(nav,"Inbox","inbox-menu compact-dropdown");
    inbox.menu.hidden=true;
    const messages=addLink(inbox.panel,"Messages","inbox.html"),notices=addLink(inbox.panel,"Notifications","notices.html");
    const account=addLink(nav,oldAccount?.textContent?.trim()||"Account","account.html");
    if(oldAccount?.id)account.id=oldAccount.id;
    const moderator=addLink(community.panel,"Moderation","moderation.html");moderator.hidden=true;
    const dev=document.querySelector("[data-dev-link]");
    const guestSettings=addLink(community.panel,"Settings","settings.html");
    guestSettings.classList.add("guest-settings");
    const compactNav=matchMedia("(max-width: 680px)");
    function arrangeNav(){
        const mobile=compactNav.matches;
        community.summary.textContent=mobile?"More":"Community";
        updateMobileUnread();
        inbox.menu.toggleAttribute("data-mobile-nav",mobile);
        if(mobile)community.panel.prepend(search,account,messages,notices);
        else{
            nav.insertBefore(search,community.menu);
            nav.append(account);
            inbox.panel.append(messages,notices);
        }
        for(const item of [messages,notices])item.hidden=inbox.menu.hidden;
    }
    function updateMobileUnread(){
        if(compactNav.matches && community.summary.hasAttribute("data-unread"))
            community.summary.setAttribute("aria-label","More, unread inbox activity");
        else community.summary.removeAttribute("aria-label");
    }
    arrangeNav();
    compactNav.addEventListener("change",arrangeNav);
    if(typeof supabaseClient!=="undefined"){
        async function refreshInbox(){
            try{
                const {data:{user}}=await supabaseClient.auth.getUser();
                inbox.menu.hidden=following.hidden=!user;
                account.textContent=user?"Account":"Sign In";
                for(const link of create.panel.querySelectorAll("[data-create-destination]")){
                    link.href=user?link.dataset.originalHref:route("account.html?next="+link.dataset.createDestination);
                }
                for(const item of [messages,notices])item.hidden=!user;
                if(location.pathname.endsWith("/settings.html")){
                    if(user){account.setAttribute("aria-current","page");guestSettings.removeAttribute("aria-current");}
                    else{account.removeAttribute("aria-current");guestSettings.setAttribute("aria-current","page");}
                }
                community.menu.classList.toggle("signed-in",Boolean(user));
                if(!user){community.summary.removeAttribute("data-unread");updateMobileUnread();moderator.hidden=true;if(dev)dev.hidden=true;return;}
                const [threads,alerts,role]=await Promise.all([
                    supabaseClient.rpc("unread_message_count"),
                    supabaseClient.from("community_notices").select("id",{count:"exact",head:true}).eq("seen",false)
                        .in("kind",["follow","comment","reply","mention","welcome","announcement","moderation","like","policy"]),
                    supabaseClient.rpc("support_moderator")
                ]);
                const unread=Number(threads.data)||0,count=Number(alerts.count)||0;
                messages.textContent=unread?"Messages ("+unread+")":"Messages";
                notices.textContent=count?"Notifications ("+count+")":"Notifications";
                inbox.summary.toggleAttribute("data-unread",Boolean(unread||count));
                community.summary.toggleAttribute("data-unread",Boolean(unread||count));
                updateMobileUnread();
                inbox.summary.setAttribute("aria-label",unread||count?"Inbox, unread activity":"Inbox");
                moderator.hidden=role.data!==true;
                if(dev)dev.hidden=role.data!==true;
            }catch{/* Navigation remains available if counts cannot load. */}
        }
        refreshInbox();
        window.addEventListener("noticesread",refreshInbox);
        window.addEventListener("messagesread",refreshInbox);
        supabaseClient.auth.onAuthStateChange((event)=>{
            if(event==="SIGNED_IN"||event==="SIGNED_OUT")setTimeout(refreshInbox,0);
        });
    }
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
