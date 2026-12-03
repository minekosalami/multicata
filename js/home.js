(async()=>{
    const {node,link,viewer,rpc}=MC;
    const posts=document.querySelector("#recentPosts");
    function timestamp(value) {
        const t=node("time", new Date(value).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"}));
        t.dateTime=value;return t;
    }
    const user=await viewer();
    const grid=document.querySelector(".portal-grid"),widgets=[...grid.querySelectorAll(user?":scope > section":":scope > section:not([hidden])")];
    const scope="mc-home:"+(user?.id||"guest")+":";
    const settings=node("details"),choices=node("div");settings.append(node("summary","Customize homepage"),choices);
    document.querySelector(".home-settings").append(settings);
    function arrange(){
        const pinned=widgets.filter(w=>localStorage.getItem(scope+w.id+":pin"));
        const ordered=[...pinned,...widgets.filter(w=>!pinned.includes(w))];
        grid.querySelector("[data-home-radio]").before(...ordered);
    }
    for(const w of widgets){
        const title=w.querySelector("h2").textContent;
        for(const [action,label] of [["pin","Pin"],["collapse","Collapse"]]){
            const key=scope+w.id+":"+action,field=node("label"),box=node("input");
            box.type="checkbox";box.checked=Boolean(localStorage.getItem(key));field.append(box," "+label+" "+title);choices.append(field);
            function apply(){if(action==="collapse")w.classList.toggle("collapsed-widget",box.checked);else arrange();}
            box.onchange=()=>{if(box.checked)localStorage.setItem(key,"1");else localStorage.removeItem(key);apply();};
            if(action==="collapse")apply();
        }
    }
    arrange();
    const account=document.querySelector("#accountButton");
    if(!user)account.textContent="Sign In";
    supabaseClient.auth.onAuthStateChange((event,session)=>{
        if((event==="SIGNED_OUT" || event==="SIGNED_IN")&&(session?.user?.id||null)!==(user?.id||null)){
            posts.replaceChildren();
            document.querySelector("#posts").hidden=true;
            if(!document.querySelector(".player-page"))location.reload();
        }
    });
    if(!user)return;
    document.querySelector("#posts").hidden=false;
    for(const item of document.querySelectorAll("[data-guest-posts],[data-guest-messages],[data-guest-note]"))item.hidden=true;
    try{
        const rows=await rpc("home_posts");
        for(const post of rows.slice(0, 2)){
            const entry=node("article",null,"home-entry"),dest="posts.html?post="+post.id;
            entry.append(link(post.username?"@"+post.username:"Member profile",MC.profile(post.author)),timestamp(post.created_at),
                node("p",post.excerpt||"Post with an attachment"),link("View post and comments",dest));posts.append(entry);
        }
        if(!rows.length)posts.append(node("p","No community posts yet."));
    }catch{posts.append(node("p","Posts preview unavailable."));}
})().catch(()=>{});
