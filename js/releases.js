function releaseCard(row){
 const file={Release:"release.html?id=",Song:"track.html?id=",User:"profile.html?id=",Article:"article.html?id=",Post:"posts.html?post="};
 const card=MC.link("",file[row.kind]+encodeURIComponent(row.id));card.className="release-card";
 if(row.kind==="Release"||row.kind==="Song")card.append(MC.artwork(row.cover && publicMediaURL(supabaseClient,"community-images",row.cover)));
 card.append(MC.node("strong",row.title||"Untitled"),MC.node("small",[row.kind==="Song"?"Song":row.classification||row.kind,row.artist&&"@"+row.artist].filter(Boolean).join(" · ")));return card;
}
(async()=>{
 const library=document.querySelector("[data-my-releases] .station");
 if(library){
    const status=library.querySelector("[role=status]"),user=await MC.viewer();
    if(!user){status.replaceChildren(MC.link("Sign in to view your releases and drafts","account.html?next=my-releases"));return;}
    status.textContent="";
    for(const draft of [true,false]){
        const section=MC.node("section",null,"creator-release-list"),list=MC.node("ul");
        section.append(MC.node("h2",draft?"Drafts":"Published releases"),list);library.append(section);
        let offset=0;
        const more=MC.button("Load more",load),message=MC.node("p");message.setAttribute("role","status");section.append(message,more);
        async function load(){
            more.disabled=true;
            const query=draft?supabaseClient.from("creator_drafts").select("id,content").eq("kind","release").eq("owner",user.id).order("updated_at",{ascending:false}):
                supabaseClient.from("release_cards").select("id,title,classification").eq("creator",user.id).order("published_at",{ascending:false});
            const {data,error}=await query.order("id").range(offset,offset+12);
            if(error){more.textContent="Try again";message.textContent="Could not load this list.";more.disabled=false;return;}
            for(const row of data.slice(0,12)){
                const name=draft?row.content.title||"Untitled release":row.title;
                const item=MC.node("li"),link=MC.link(name,draft?"release-editor.html?draft="+row.id:"release.html?id="+row.id);
                item.append(link);
                if(!draft){const edit=MC.link("Edit","release-editor.html?edit="+row.id);edit.setAttribute("aria-label","Edit "+name);item.append(edit);}
                list.append(item);
            }
            offset+=Math.min(12,data.length);more.hidden=data.length<=12;more.textContent="Load more";more.disabled=false;
            message.textContent=offset?"":draft?"No release drafts yet.":"No published releases yet.";
        }
        await load();
    }
    return;
 }
 const root=document.querySelector("#release"),search=document.querySelector("#global-search");
 if(search){
    const out=document.querySelector("#results"),more=document.querySelector("#more"),status=document.querySelector("main [role=status]");
    let turn=0,timer,offset=0;
    const fields=search.elements,musicFilters=document.querySelector("#music-search-filters");
    const filters=["q","section","genre","type"];
    const defaults={q:"",section:"All",genre:"",type:""};
    function restore(){
        const params=new URLSearchParams(location.search);
        for(const key of filters){
            const value=params.get(key)??defaults[key],field=fields[key];
            field.value=(field.options&&!Array.from(field.options).some(option=>option.value===value))?defaults[key]:value;
        }
    }
    function save(){
        const url=new URL(location.href);
        for(const key of filters){
            const value=fields[key].disabled?"":fields[key].value.trim();
            if(value&&value!==defaults[key])url.searchParams.set(key,value);
            else url.searchParams.delete(key);
        }
        if(url.href!==location.href){
            history.replaceState(history.state,"",url);
            if(window.frameElement?.classList.contains("player-page"))
                window.parent.history.replaceState(window.parent.history.state,"",url);
        }
    }
    restore();
    function showMusicFilters(){
        const show=["All","Music"].includes(fields.section.value);
        fields.genre.disabled=fields.type.disabled=musicFilters.hidden=!show;
        return show;
    }
    async function load(reset){const token=++turn;if(reset){offset=0;out.replaceChildren();}more.disabled=true;
      const musical=showMusicFilters(),format=musical?fields.type.value:"";
      const section=format==="Single"?"Tracks":format?"Releases":fields.section.value;
      if(reset)save();try{const rows=await MC.rpc("discover",{query_text:fields.q.value.trim(),section,category:musical?fields.genre.value:"",format,start_at:offset,take:17});
        if(token!==turn)return;out.append(...rows.slice(0,16).map(releaseCard));offset+=Math.min(16,rows.length);more.hidden=rows.length<=16;status.textContent=offset?"":"No matches.";
      }catch{if(token===turn)status.textContent="Search unavailable. Try again.";}finally{if(token===turn)more.disabled=false;}}
    function change(){showMusicFilters();turn++;clearTimeout(timer);timer=setTimeout(()=>load(true),250);}
    search.oninput=change;search.onsubmit=e=>{e.preventDefault();clearTimeout(timer);load(true);};more.onclick=()=>load(false);await load(true);return;
 }
 const listing=document.querySelector("[data-discovery]");
 if(listing){
    const following=listing.dataset.discovery==="following";
    const status=listing.querySelector("[role=status]"),out=listing.querySelector("[data-results]");
    const more=listing.querySelector("button");
    if(following&&!await MC.viewer()){
        status.replaceChildren(MC.link("Sign in to view Following","account.html?next=following"));return;
    }
    let offset=0;
    async function load(){
        more.disabled=true;
        try{
            const rows=await MC.rpc(following?"following_activity":"creator_directory",{start_at:offset,take:17});
            const entries=following?rows:rows.map(creator=>({kind:"User",id:creator.user_id,title:"@"+creator.username}));
            out.append(...entries.slice(0,16).map(releaseCard));
            offset+=Math.min(16,entries.length);more.hidden=entries.length<=16;
            status.textContent=offset?"":following?"Follow a creator to see their new music, articles, and posts here.":"No creators yet.";
        }catch{status.textContent="Could not load this page. Try again.";more.hidden=false;}
        finally{more.disabled=false;}
    }
    more.onclick=load;await load();return;
 }
 if(!root)return;
 const id=new URLSearchParams(location.search).get("id");
 const result=await supabaseClient.from("release_cards").select("*").eq("id",id).maybeSingle();if(!result.data){
    const {data:moved}=await supabaseClient.from("releases").select("moved_to_track").eq("id",id).maybeSingle();
    if(moved?.moved_to_track){location.replace(MC.track(moved.moved_to_track));return;}
    root.querySelector("p").textContent="Release unavailable.";return;
 }
 const r=result.data,[rows,user]=await Promise.all([MC.rpc("release_songs",{target:id}),MC.viewer()]);
 const duration=n=>n==null?"Duration unavailable":Math.floor(n/60)+":"+String(Math.floor(n%60)).padStart(2,"0");
 const cover=MC.artwork(r.cover && publicMediaURL(supabaseClient,"community-images",r.cover));
 const header=MC.node("header",null,"release-heading"),info=MC.node("div");
 info.append(MC.node("small",[r.classification,r.genre].join(" · ")),MC.node("h1",r.title),MC.link("@"+(r.username||"Creator"),MC.profile(r.creator)),MC.node("p",[new Date(r.published_at).toLocaleDateString(),r.song_count+(r.song_count===1?" track":" tracks"),duration(r.seconds)].join(" · ")));
 header.append(cover,info);root.replaceChildren(header);document.title=r.title+" · MultiCata";
 if(r.description)root.append(MC.node("p",r.description));
 const play=shuffle=>{const copy=[...rows];if(shuffle)for(let i=copy.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[copy[i],copy[j]]=[copy[j],copy[i]];}window.multiCataPlayer.playCollection(copy.map(MC.media));};
 const tools=MC.node("div",null,"release-tools");
 const secondary=[];
 tools.append(MC.button("Play All",()=>play(false)),MC.button("Shuffle",()=>play(true)));
 if(rows[0])tools.append(MC.link("Release liner notes","articles.html?release="+encodeURIComponent(rows[0].id)));
 const list=MC.node("ol",null,"release-tracklist");
 const saveAll=MC.button("Save All",async()=>{
    saveAll.disabled=true;
    list.inert=true;
    try{
        await MC.rpc("save_release",{target:id});
        for(const song of rows)song.saved=true;
        for(const fav of list.querySelectorAll('[data-icon="favorite"]')){
            MC.icon(fav,"saved","Saved");fav.setAttribute("aria-pressed","true");
        }
        syncSaved();
    }catch{saveAll.textContent="Try saving again";saveAll.disabled=false;}
    finally{list.inert=false;}
 });
 function syncSaved(){
    const allSaved=rows.every(song=>song.saved);
    saveAll.disabled=allSaved || !!list.querySelector('[aria-busy="true"]');
    saveAll.textContent=allSaved?"Saved all tracks":"Save All";
 }
 if(user){syncSaved();tools.insertBefore(saveAll,tools.querySelector("a"));secondary.push(MC.report("release",id));}
 if(user?.id===r.creator)secondary.unshift(MC.link("Edit release","release-editor.html?edit="+id));
 if(secondary.length)tools.append(MC.moreActions(...secondary));
 root.append(tools);
 for(const song of rows){
    const li=MC.node("li"),row=MC.recording(song,false,true);
    row.querySelector(".record-text").append(MC.node("small",duration(song.seconds)));
    li.append(row);
    if(song.description)li.append(MC.node("p",song.description));
    li.append(MC.reactBar(song,user,syncSaved));list.append(li);
 }
 root.append(list);
 const more=await supabaseClient.from("release_cards").select("*").eq("creator",r.creator).order("published_at",{ascending:false}).limit(9);
 const others=(more.data||[]).filter(x=>x.id!==id);if(others.length){root.append(MC.node("h2","More from this creator"));const cards=MC.node("div",null,"release-grid");for(const x of others)cards.append(releaseCard({...x,kind:"Release",artist:x.username}));root.append(cards);}
})().catch(()=>{const p=document.querySelector("main [role=status]");if(p)p.textContent="Could not load this page. Try again.";});
