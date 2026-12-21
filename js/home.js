(async()=>{
    const {node,link,viewer,rpc}=MC;
    const posts=document.querySelector("#recentPosts");
    const spotlight=document.querySelector(".home-spotlight"),artwork=document.querySelector("#spotlight-artwork");
    const week=Math.floor((Date.now()-Date.UTC(2026,11,14))/(7*86400000));
    if(spotlight && artwork && week%2!==0)spotlight.replaceChildren(artwork.content.cloneNode(true));
    function timestamp(value) {
        const t=node("time", new Date(value).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"}));
        t.dateTime=value;return t;
    }
    const user=await viewer();
    const grid=document.querySelector(".portal-grid"),widgets=[...grid.querySelectorAll(":scope > section")];
    const scope="mc-home:"+(user?.id||"guest")+":";
    const pinned=widgets.filter(w=>localStorage.getItem(scope+w.id+":pin"));
    grid.querySelector("[data-home-radio]").before(...pinned,...widgets.filter(w=>!pinned.includes(w)));
    for(const widget of widgets)widget.classList.toggle("collapsed-widget",Boolean(localStorage.getItem(scope+widget.id+":collapse")));
    supabaseClient.auth.onAuthStateChange((event,session)=>{
        if((event==="SIGNED_OUT" || event==="SIGNED_IN")&&(session?.user?.id||null)!==(user?.id||null)){
            posts.replaceChildren();
            document.querySelector("#posts").hidden=true;
            if(!document.querySelector(".player-page"))location.reload();
        }
    });
    const panel=document.querySelector("#posts");
    try{
        const result=user?null:await supabaseClient.from("posts").select("id,user_id,content,created_at")
            .eq("publicly_visible",true).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(2);
        if(result?.error)throw result.error;
        const rows=user?await rpc("home_posts"):result.data;
        panel.hidden=!user && !rows.length;
        for(const post of rows.slice(0, 2)){
            const entry=node("article",null,"home-entry"),dest="posts.html?post="+post.id;
            if(post.username&&post.author)entry.append(link("@"+post.username,MC.profile(post.author)));
            entry.append(timestamp(post.created_at),node("p",post.excerpt||post.content?.slice(0,180)||"Post with an attachment"),
                link(user?"View post and comments":"Read post",dest));
            posts.append(entry);
        }
        if(!rows.length)posts.append(node("p","No community posts yet."));
    }catch{if(user){panel.hidden=false;posts.append(node("p","Posts preview unavailable."));}}
})().catch(()=>{});
