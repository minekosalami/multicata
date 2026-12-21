(async()=>{
    const {node,link,button,feedback,rpc,viewer,recording,reactBar,discussion}=MC;
    const root=document.querySelector("[data-library]");
    if(!root)return;
    const page=root.dataset.library, status=feedback();
    const list=node("div",null,"record-list");
    const params=new URLSearchParams(location.search);
    root.append(status);
    let user=null;
    try{user=await viewer();}catch{/* Guest catalogue still works. */}
    try {
        if(page==="track"){
            const id=params.get("id") || MC.bundled;
            const playbackRequest=MC.playbackDetails([id]);
            if(params.get("from")==="player"){
                const release=(await playbackRequest).get(id)?.release_id;
                if(release){location.replace("release.html?id="+release);return;}
                const canonical=new URL(location.href);
                canonical.searchParams.delete("from");
                history.replaceState(history.state,"",canonical);
            }
            const [row]=await rpc("music_page",{wanted:id});
            if(!row)throw Error("Recording unavailable.");
            document.title=row.title+" · Multi-Cata";
            const time=params.get("t"),point=/^[1-9]\d{0,5}$/.test(time||"")?Number(time):0;
            const trackRow=recording(row,true,false,point);
            root.append(node("h1",row.title),trackRow);
            if(point)root.append(node("p","Play to start at "+Math.floor(point/60)+":"+String(point%60).padStart(2,"0")+"."));
            const [{data:details},playback]=await Promise.all([
                supabaseClient.from("tracks").select("release_id,genre,description,duration_seconds").eq("id",id).maybeSingle(),
                playbackRequest
            ]);
            trackRow.querySelector(".record-text").append(MC.trackStats(id,details?.duration_seconds,playback.get(id)?.streams));
            if(details?.release_id)root.append(link("View release","release.html?id="+details.release_id));
            if(details?.description)root.append(node("p",details.description));
            if(details?.genre)root.append(node("p",details.genre));
            const secondary=[];
            if(user)secondary.push(MC.report("music",id));
            if(user && row.user_id===user.id)secondary.push(link("Edit song",details?.release_id?"release-editor.html?edit="+details.release_id:"release-editor.html?song="+id));
            if(row.credits)root.append(node("p",row.credits,"track-credits"));
            secondary.push(link("Read track liner notes","articles.html?track="+encodeURIComponent(id)),link("Write liner notes","writing.html?track="+id));
            const actions=node("div",null,"recording-tools");
            actions.append(MC.icon(link("","posts.html?track="+encodeURIComponent(id===MC.bundled?"grasscats-pop":id)),"share","Share in a post"),MC.moreActions(...secondary));
            root.append(reactBar(row,user),actions,discussion("track",id,user,row.user_id));return;
        }
        if(page==="notices"){
            if(!user){root.append(link("Sign in for notifications","account.html"));return;}
            const entries=(await rpc("notice_feed")).filter(entry=>entry.kind!=="message");
            if(!entries.length){root.append(node("p","No notifications yet."));return;}
            const labels={follow:"followed you",comment:"left a comment",reply:"replied",mention:"mentioned you"};
            const mark=button("Mark as read",async()=>{
                try{await rpc("mark_notices",{items:entries.filter(r=>!r.seen).map(r=>r.id)});mark.hidden=true;window.dispatchEvent(new Event("noticesread"));list.querySelectorAll(".unread").forEach(e=>e.classList.remove("unread"));}
                catch{status.textContent="Could not mark notifications as read.";}
            });
            mark.hidden=entries.every(r=>r.seen);root.append(mark,list);
            const officialKinds=["welcome","announcement","moderation","like","policy"];
            const official=entries.filter(n=>officialKinds.includes(n.kind));
            const details=new Map();
            if(official.length){
                const res=await supabaseClient.from("community_notices").select("id,headline,detail").in("id",official.map(n=>n.id));
                for(const n of res.data||[])details.set(String(n.id),n);
            }
            for(const n of entries){
                if(officialKinds.includes(n.kind)){
                    const d=details.get(String(n.id)),item=node("article",null,"notice"+(n.seen?"":" unread"));
                    item.append(node("strong",n.kind==="like"?"Someone liked your work":d?.headline||({welcome:"Welcome to MultiCata!",announcement:"Official announcement",moderation:"Moderation notice"})[n.kind]));
                    if(d?.detail)item.append(node("p",d.detail));
                    if(n.kind==="policy")item.append(link("Review policies","settings.html"));
                    list.append(item);continue;
                }
                const dest=n.topic==="article"?"article.html?id="+n.target:n.topic==="track"?MC.track(n.target):n.topic==="post"?"posts.html?post="+n.target:MC.profile(n.target);
                const a=link("@"+(n.username || "Member")+" "+labels[n.kind],dest+(n.entry?"#comment-"+n.entry:""));
                a.className="notice"+(n.seen?"":" unread");list.append(a);
            }
            return;
        }
        const fav=page==="favorites", pageSize=page==="home"?3:8;
        let mode=fav?"favorites":"recent",offset=0,generation=0;
        const format=params.get("type")==="releases";
        if(fav&&user)window.setupMusicLibrary?.(root,user);
        const bar=node("div",null,"catalogue-tools");
        const more=button("Load more music",()=>load(false));
        const sort=node("select");sort.setAttribute("aria-label","Show music");
        const catalog=page==="catalogue";
        const searchText=(catalog||fav)?(params.get("q")||"").trim().slice(0,160):"";
        const genre=node("select");genre.setAttribute("aria-label","Filter by genre");genre.add(new Option("All genres",""));
        for(const name of ["Alternative","Pop","Rap","Instrumental","Other"])genre.add(new Option(name,name));
        if(catalog&&params.get("view")!=="list")list.classList.add("catalogue-grid");
        genre.value=params.get("genre")||"";genre.onchange=()=>browse(searchText,mode);
        genre.toggleAttribute("data-active-filter",Boolean(genre.value));
        function browse(text,order){
            const destination=new URL("music.html",location.href);
            if(genre.value)destination.searchParams.set("genre",genre.value);
            if(text)destination.searchParams.set("q",text);
            if(order!=="recent")destination.searchParams.set("sort",order);
            for(const key of ["view","type"])if(params.has(key))destination.searchParams.set(key,params.get(key));
            if(!window.multiCataPlayer?.navigate(destination.href))location.assign(destination.href);
        }
        let shuffle, shuffling=false;
        if(!fav && page!=="home"){
            const options=node("div",null,"music-options search-fields"),modeLabel=node("label","Show music");
            for(const [key,label] of [["recent","Recent Music"],["liked","Most Liked Music"],...(user?[["following","From creators you follow"]]:[])])sort.add(new Option(label,key));
            if(catalog){
                if([...sort.options].some(o=>o.value===params.get("sort")))mode=params.get("sort");
                sort.value=mode;
                sort.toggleAttribute("data-active-filter",mode!=="recent");
                const form=node("form",null,"music-search search-primary");
                form.setAttribute("role","search");
                const label=node("label","Song, artist or release"),input=node("input");
                input.type="search";input.name="q";input.value=searchText;input.maxLength=160;
                label.append(input);form.append(label,node("button","Search music"));
                if(searchText)form.append(button("Clear search",()=>browse("",mode)));
                form.onsubmit=event=>{event.preventDefault();browse(input.value.trim(),mode);};
                const genreLabel=node("label","Genre");genreLabel.append(genre);
                options.append(genreLabel);
                bar.append(form);
            }
            sort.onchange=()=>{if(catalog)browse(searchText,sort.value);else{mode=sort.value;load(true);}};
            if(!format){modeLabel.append(sort);options.append(modeLabel);}
            if(user){const favorites=link("Favorite Music","favorites.html");favorites.className="collection-link";options.append(favorites);}
            bar.append(options);
        }else if(fav){
            if(!user){root.append(link("Sign in to view Favorite Music","account.html"));return;}
            const form=node("form",null,"music-search search-primary"),label=node("label","Find a favorite"),input=node("input");
            form.setAttribute("role","search");input.type="search";input.maxLength=160;input.value=searchText;
            const destination=text=>{
                const url=new URL("favorites.html",location.href);
                if(text)url.searchParams.set("q",text);
                if(!window.multiCataPlayer?.navigate(url.href))location.assign(url.href);
            };
            label.append(input);form.append(label,node("button","Search favorites"));
            if(searchText)form.append(button("Clear search",()=>destination("")));
            form.onsubmit=event=>{event.preventDefault();destination(input.value.trim());};
            bar.append(form);
            shuffle=button(searchText?"Shuffle matching favorites":"Shuffle favorites",async()=>{
                shuffling=true;shuffle.disabled=true;
                try{
                    const all=[];let batch;
                    do {
                        const args={mode:"favorites",start_at:all.length,take:100};
                        batch=searchText?await rpc("search_music",{...args,wanted:null,search_text:searchText}):await rpc("music_page",args);
                        all.push(...batch);
                    }while(batch.length===100);
                    for(let i=all.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[all[i],all[j]]=[all[j],all[i]];}
                    if(all.length)window.multiCataPlayer.playCollection(all.map(MC.media));
                    else status.textContent="Save a recording to shuffle your favorites.";
                }catch{status.textContent="Could not load favorites.";}finally{shuffling=false;shuffle.disabled=!list.childElementCount;}
            });
            shuffle.disabled=true;
            bar.append(shuffle);
        }
        if(page!=="home")root.append(bar);
        if(catalog){
            const tools=node("div",null,"catalogue-views");
            const alternate=(text,key,value)=>{
                const next=new URL(location.href);
                if(value)next.searchParams.set(key,value);else next.searchParams.delete(key);
                if(key==="type")next.searchParams.delete("sort");
                return link(text,next.href);
            };
            tools.append(alternate(format?"All Music":"Albums and EPs","type",format?"":"releases"),
                alternate(params.get("view")==="list"?"Grid view":"List view","view",params.get("view")==="list"?"":"list"),
                link("Discover a random artist","creators.html?random"));
            root.append(tools);
            if(!searchText&&!genre.value&&!format&&mode==="recent"){
                const weekly=node("details",null,"weekly-music");
                const chart=node("div",null,"record-list");
                weekly.append(node("summary","Popular this week"),chart);
                weekly.addEventListener("toggle",async()=>{
                    if(!weekly.open||weekly.dataset.loaded)return;
                    weekly.dataset.loaded="1";
                    try{
                        const ids=await rpc("popular_music_this_week");
                        const rows=await Promise.all(ids.map(({id})=>rpc("music_page",{wanted:id}).then(rows=>rows[0])));
                        chart.replaceChildren(...rows.filter(Boolean).map(row=>recording(row)));
                        if(!chart.childElementCount)chart.append(node("p","No recordings yet."));
                    }catch{delete weekly.dataset.loaded;chart.textContent="Music list unavailable.";}
                });
                root.append(weekly,node("h2","Recently Released"));
            }
        }
        root.append(list);
        if(page!=="home")root.append(more);
        async function load(reset){
            const turn=++generation;
            if(reset){offset=0;list.replaceChildren();if(shuffle)shuffle.disabled=true;}
            more.disabled=true;more.hidden=true;mcMotion.status(status,"Loading music…",true);
            const stopSkeleton=mcMotion.skeleton(list,"recording",reset?3:2);
            try{
                const request={mode,start_at:offset,take:pageSize+1};
                let rows;
                const groupedRecent=(page==="home" || catalog) && mode==="recent" && !searchText;
                if(catalog&&format){
                    rows=await rpc("album_catalog",{query_text:searchText,category:genre.value,start_at:offset,take:pageSize+1});
                }else if(groupedRecent || catalog && genre.value){
                    rows=await rpc("browse_music_cards",{section:groupedRecent?"Recent":"Tracks",query_text:searchText,category:genre.value,ordering:mode,start_at:offset,take:pageSize+1});
                }else rows=searchText?await rpc("search_music",{...request,wanted:null,search_text:searchText}):await rpc("music_page",request);
                if(turn!==generation)return;
                stopSkeleton();
                const batch=document.createDocumentFragment();
                for(const row of rows.slice(0,pageSize)){
                    if(row.kind==="Release"){batch.append(releaseCard(row));continue;}
                    const item=recording(row);
                    if(page==="home"){
                        const controls=item.querySelector(".row-actions");
                        controls.append(MC.moreActions(controls.lastElementChild,MC.copyLink("Share song",MC.track(row.id))));
                    }
                    if(fav){
                        window.musicPlaylistAction?.(item,row);
                        const remove=button("Remove favorite",async()=>{
                            remove.disabled=true;
                            try{await rpc("music_reaction",{rec:row.id,choice:"unsave"});await load(true);}
                            catch{status.textContent="Could not remove favorite.";remove.disabled=false;}
                        });item.querySelector(".row-actions").append(MC.icon(remove,"saved","Remove favorite"));
                    }
                    batch.append(item);
                }
                mcMotion.reveal(batch.children);list.append(batch);
                offset+=Math.min(rows.length,pageSize);more.hidden=rows.length<=pageSize;
                more.textContent="Load more music";
                const empty=searchText?(fav?"No favorites match “":"No music matched “")+searchText+"”.":
                    fav?"No favorites yet. Use Favorite on a track.":mode==="following"?"No recordings from people you follow yet.":"No recordings yet.";
                mcMotion.status(status,offset?"":empty);
                if(!offset && fav && !searchText)status.append(" ",MC.link("Browse music","music.html"));
            }catch{
                if(turn!==generation)return;
                mcMotion.status(status,"Music list unavailable.");more.textContent="Try again";more.hidden=false;
            }finally{
                stopSkeleton();
                if(turn===generation){
                    more.disabled=false;
                    if(shuffle)shuffle.disabled=shuffling || !list.childElementCount;
                }
            }
        }
        await load(true);
    }catch{status.textContent=page==="track"?"Recording unavailable.":"Could not load this page.";}
})();
