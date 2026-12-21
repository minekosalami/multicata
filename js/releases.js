function releaseCard(row){
 const file={Release:"release.html?id=",Song:"track.html?id=",User:"profile.html?id=",Article:"article.html?id=",Post:"posts.html?post="};
 const card=MC.link("",file[row.kind]+encodeURIComponent(row.id));card.className="release-card";
 if(row.kind==="Release"||row.kind==="Song")card.append(MC.artwork(row.cover && publicMediaURL(supabaseClient,"community-images",row.cover)));
 card.dataset.kind=row.kind;
 const details=MC.node("div",null,"discovery-card-text");
 const label=row.kind==="User"?"Creator":row.kind==="Release"?row.classification||"Release":row.kind;
 details.append(MC.node("span",label,"discovery-kind"),MC.node("strong",row.title||"Untitled"));
 if(row.artist)details.append(MC.node("small","@"+row.artist));
 card.append(details);return card;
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
            const query=draft?supabaseClient.from("creator_drafts").select("id,content,updated_at").eq("kind","release").eq("owner",user.id).order("updated_at",{ascending:false}):
                supabaseClient.from("release_cards").select("id,title,classification,cover,song_count").eq("creator",user.id).order("published_at",{ascending:false});
            const {data,error}=await query.order("id").range(offset,offset+12);
            if(error){more.textContent="Try again";message.textContent="Could not load this list.";more.disabled=false;return;}
            for(const row of data.slice(0,12)){
                const name=draft?row.content.title||"Untitled release":row.title;
                const item=MC.node("li"),link=MC.link(name,draft?"release-editor.html?draft="+row.id:"release.html?id="+row.id);
                const details=MC.node("div"),count=draft?row.content.songs?.length||0:row.song_count;
                const cover=draft?row.content.cover:row.cover;
                const state=draft?"Draft":row.classification||"Published";
                const updated=draft?" · Updated "+new Date(row.updated_at).toLocaleDateString():"";
                details.append(draft?MC.node("strong",name):link,
                    MC.node("small",state+" · "+count+(count===1?" track":" tracks")+updated));
                const edit=MC.link(draft?"Continue draft":"Edit","release-editor.html?"+(draft?"draft":"edit")+"="+row.id);
                edit.setAttribute("aria-label",(draft?"Continue draft ":"Edit ")+name);
                item.append(MC.artwork(cover && publicMediaURL(supabaseClient,"community-images",cover)),details,edit);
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
    const fields=search.elements,musicFilters=document.querySelector("#music-search-filters"),clear=document.querySelector("#clear-search-filters");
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
    if(fields.genre.value||fields.type.value)musicFilters.open=true;
    function showMusicFilters(){
        const show=["All","Music"].includes(fields.section.value);
        fields.genre.disabled=fields.type.disabled=musicFilters.hidden=!show;
        return show;
    }
    function markFilters(){
        fields.section.toggleAttribute("data-active-filter",fields.section.value!=="All");
        for(const key of ["genre","type"])fields[key].toggleAttribute("data-active-filter",!fields[key].disabled&&Boolean(fields[key].value));
        const active=filters.filter(key=>!fields[key].disabled && fields[key].value.trim()!==defaults[key]);
        clear.hidden=!active.length;
        const summary=document.querySelector("#active-search-filters");
        summary.hidden=!active.length;
        summary.textContent=active.map(key=>key==="q"?"“"+fields.q.value.trim()+"”":fields[key].selectedOptions[0]?.textContent).join(" · ");
    }
    let retryReset=null;
    async function load(reset){const token=++turn;if(reset){offset=0;out.replaceChildren();}more.disabled=true;
      retryReset=null;
      const musical=showMusicFilters(),format=musical?fields.type.value:"";markFilters();
      const section=format==="Single"?"Tracks":format?"Releases":fields.section.value;
      if(reset)save();mcMotion.status(status,"Loading search results…",true);
      const stopSkeleton=mcMotion.skeleton(out,"recording",reset?3:2);
      try{const rows=await MC.rpc("discover",{query_text:fields.q.value.trim(),section,category:musical?fields.genre.value:"",format,start_at:offset,take:17});
        if(token!==turn)return;
        const visible=rows.slice(0,16);
        const relations=await MC.playbackDetails(visible.filter(row=>row.kind==="Song").map(row=>row.id));
        if(token!==turn)return;
        const sections=new Map();
        const releases=new Map();
        const isMatch=row=>row.title.toLowerCase()===fields.q.value.trim().toLowerCase();
        visible.sort((a,b)=>Number(isMatch(b))-Number(isMatch(a)));
        for(const row of visible){
            const kind=row.kind;
            if(kind==="Release"){
                const card=releaseCard(row);
                releases.set(row.id,card);
                card.dataset.searchRelease=row.id;
            }
            if(!sections.has(kind))sections.set(kind,[]);
            sections.get(kind).push(row);
        }
        stopSkeleton();
        const labels={Release:"Releases",Song:"Songs",Article:"Articles",Post:"Posts",User:"Creators"};
        for(const [kind,items] of [...sections].sort(([first],[second])=>Number(second==="Release")-Number(first==="Release"))){
            for(const row of items){
                const album=row.kind==="Song"&&relations.get(row.id)?.release_id;
                const parent=album&&(releases.get(album)||out.querySelector('[data-search-release="'+album+'"]'));
                if(parent){
                    const link=MC.link(row.title,MC.track(row.id));
                    link.className="search-release-track";
                    let group=parent.parentElement?.classList.contains("search-release-group")?parent.parentElement:null;
                    if(!group){
                        group=MC.node("div",null,"search-release-group");
                        parent.before(group);group.append(parent);
                    }
                    group.append(link);
                    continue;
                }
                const card=releases.get(row.id)||releaseCard(row);
                let section=out.querySelector("[data-result-kind="+kind+"]");
                if(!section){
                    section=MC.node("section",null,"search-result-group");
                    section.dataset.resultKind=kind;section.append(MC.node("h2",labels[kind]));
                    out.append(section);
                }
                // Put release cards in a container before matching child tracks are attached.
                if(kind==="Release"){
                    const group=card.parentElement||MC.node("div",null,"search-release-group");
                    if(!card.parentElement)group.append(card);
                    section.append(group);
                }else section.append(card);
            }
        }
        offset+=Math.min(16,rows.length);more.hidden=rows.length<=16;more.textContent="Load more";mcMotion.status(status,offset?"":"No matches.");
      }catch{
          if(token===turn){
              mcMotion.status(status,"Search unavailable. Try again.");
              retryReset=reset;
              more.textContent="Try again";
              more.hidden=false;
          }
      }finally{stopSkeleton();if(token===turn)more.disabled=false;}}
    function change(){showMusicFilters();markFilters();turn++;clearTimeout(timer);timer=setTimeout(()=>load(true),250);}
    clear.onclick=()=>{for(const key of filters)fields[key].value=defaults[key];fields.q.focus();change();};
    search.oninput=change;search.onsubmit=e=>{e.preventDefault();clearTimeout(timer);load(true);};more.onclick=()=>load(retryReset ?? false);await load(true);return;
 }
 const listing=document.querySelector("[data-discovery]");
 if(listing){
    const following=listing.dataset.discovery==="following";
    const status=listing.querySelector("[role=status]"),out=listing.querySelector("[data-results]");
    const more=listing.querySelector(":scope .station > button");
    const creatorSearch=listing.querySelector("#creator-search");
    const params=new URLSearchParams(location.search);
    const query=(params.get("q")||"").trim().slice(0,160);
    if(creatorSearch){
        const input=creatorSearch.elements.q;
        input.value=query;
        creatorSearch.onsubmit=event=>{
            event.preventDefault();
            const destination=new URL("creators.html",location.href),value=input.value.trim();
            if(value)destination.searchParams.set("q",value);
            if(!window.multiCataPlayer?.navigate(destination.href))location.assign(destination.href);
        };
    }
    if(following&&!await MC.viewer()){
        status.replaceChildren(MC.link("Sign in to view Following","account.html?next=following"));return;
    }
    let offset=0;
    async function load(){
        more.disabled=true;
        const stopSkeleton=mcMotion.skeleton(out,following?"recording":"creator",3);
        try{
            const page={start_at:offset,take:17};
            const random=creatorSearch&&params.has("random")&&!query;
            const rows=await (random?MC.rpc("random_creator"):query&&creatorSearch?
                MC.rpc("discover",{...page,section:"Users",query_text:query}):
                MC.rpc(following?"following_activity":"creator_directory",page));
            const entries=following?rows:rows.map(creator=>({kind:"User",id:creator.user_id||creator.id,title:"@"+(creator.username||creator.title)}));
            const cards=entries.slice(0,16).map(releaseCard);stopSkeleton();mcMotion.reveal(cards);out.append(...cards);
            offset+=Math.min(16,entries.length);more.hidden=entries.length<=16;
            status.textContent=offset?"":following?"Follow a creator to see their new music, articles, and posts here.":query?"No matching creators.":"No creators yet.";
        }catch{status.textContent="Could not load this page. Try again.";more.hidden=false;}
        finally{stopSkeleton();more.disabled=false;}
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
 const coverURL=r.cover && publicMediaURL(supabaseClient,"community-images",r.cover);
 const cover=MC.artwork(coverURL);
 let coverSlot=cover;
 if(coverURL){
    const dialog=MC.node("dialog",null,"release-cover-dialog");
    dialog.setAttribute("aria-label","Cover artwork for "+r.title);
    const close=MC.button("Close artwork",()=>dialog.close()),full=MC.node("img");
    full.alt="Cover artwork for "+r.title;
    dialog.append(close,full);
    const zoom=MC.button("",()=>{
        if(!full.src)full.src=coverURL;
        dialog.showModal();
        close.focus();
    });
    zoom.className="release-cover";zoom.setAttribute("aria-label","Enlarge cover artwork for "+r.title);
    zoom.append(cover);
    cover.querySelector("img").loading="eager";
    root.after(dialog);
    coverSlot=zoom;
 }
 const header=MC.node("header",null,"release-heading"),info=MC.node("div");
 info.append(MC.node("small",[r.classification,r.genre].join(" · ")),MC.node("h1",r.title),MC.link("@"+(r.username||"Creator"),MC.profile(r.creator)),MC.node("p",[new Date(r.published_at).toLocaleDateString(),r.song_count+(r.song_count===1?" track":" tracks"),duration(r.seconds)].join(" · ")));
 header.append(coverSlot,info);root.replaceChildren(header);document.title=r.title+" · MultiCata";
 mcMotion.showReleaseCelebration(id,info.querySelector("h1"),coverSlot);
 const play=shuffle=>{
    const copy=[...rows];
    if(shuffle)for(let i=copy.length-1;i>0;i--){
        const j=Math.floor(Math.random()*(i+1));[copy[i],copy[j]]=[copy[j],copy[i]];
    }
    if(copy.length)window.mcMode?.effect("album",coverSlot,document.querySelector(".player-toggle"));
    window.multiCataPlayer.playCollection(copy.map(MC.media));
 };
 const tools=MC.node("div",null,"release-tools");
 const secondary=[MC.copyLink("Copy release link","release.html?id="+id)];
 if(rows[0])secondary.push(MC.link("Share in a post","posts.html?track="+encodeURIComponent(rows[0].id)));
 const playAll=MC.button("Play All",()=>play(false));playAll.classList.add("primary-action");
 tools.append(playAll,MC.button("Shuffle",()=>play(true)));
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
        window.mcMode?.effect("save",saveAll);
    }catch{saveAll.textContent="Try saving again";saveAll.disabled=false;}
    finally{list.inert=false;}
 });
 saveAll.classList.add("save-release");
 function syncSaved(){
    const allSaved=rows.every(song=>song.saved);
    saveAll.disabled=allSaved || !!list.querySelector('[aria-busy="true"]');
    saveAll.textContent=allSaved?"Saved all tracks":"Save All";
 }
 if(user){syncSaved();tools.append(saveAll);secondary.push(MC.report("release",id));}
 if(user?.id===r.creator)secondary.unshift(MC.link("Edit release","release-editor.html?edit="+id));
 if(secondary.length)tools.append(MC.moreActions(...secondary));
 root.append(tools);
 const playbackRelease=r.classification==="Single"?null:id;
 const tally=new Map();
 for(const song of rows){
    song.playbackRelease=playbackRelease;
    const li=MC.node("li"),row=MC.recording(song,false,true);
    const stats=MC.trackStats(song.id,song.seconds);
    row.querySelector(".record-text").append(stats);
    tally.set(song.id,stats.querySelector("[data-stream-track]"));
    li.append(row);
    const details=MC.node("details",null,"track-details");
    details.append(MC.node("summary","Track details"));
    if(song.description)details.append(MC.node("p",song.description));
    details.append(MC.reactBar(song,user,syncSaved));
    li.append(details);list.append(li);
 }
 root.append(list);
 MC.playbackDetails(rows.map(song=>song.id)).then(details=>{
    for(const [track,stat] of details){
        const label=tally.get(track);
        if(!label.hidden)continue;
        MC.renderStreamCount(label,stat.streams);
    }
 });
 if(rows.length || r.description){
    const notes=MC.node("section",null,"release-notes"),heading=MC.node("h2","Liner notes");
    heading.id="liner-notes";notes.setAttribute("aria-labelledby",heading.id);notes.append(heading);
    if(r.description)notes.append(MC.node("p",r.description));
    const credits=MC.node("dl",null,"release-credits");
    for(const song of rows.filter(song=>song.credits?.trim())){
        const entry=MC.node("dd");MC.mentions(entry,song.credits);credits.append(MC.node("dt",song.title),entry);
    }
    if(credits.childElementCount)notes.append(credits);
    if(rows[0])notes.append(MC.link("Find articles about this release","articles.html?release="+encodeURIComponent(rows[0].id)));
    root.append(notes);
 }
 const more=await supabaseClient.from("release_cards").select("*").eq("creator",r.creator).order("published_at",{ascending:false}).limit(9);
 const others=(more.data||[]).filter(x=>x.id!==id);if(others.length){root.append(MC.node("h2","More from this creator"));const cards=MC.node("div",null,"release-grid");for(const x of others)cards.append(releaseCard({...x,kind:"Release",artist:x.username}));root.append(cards);}
})().catch(()=>{const p=document.querySelector("main [role=status]");if(p)p.textContent="Could not load this page. Try again.";});
