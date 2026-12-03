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
            const [row]=await rpc("music_page",{wanted:id});
            if(!row)throw Error("Recording unavailable.");
            document.title=row.title+" · Multi-Cata";
            const time=params.get("t"),point=/^[1-9]\d{0,5}$/.test(time||"")?Number(time):0;
            root.append(node("h1",row.title),recording(row,true,false,point));
            if(point)root.append(node("p","Play to start at "+Math.floor(point/60)+":"+String(point%60).padStart(2,"0")+"."));
            const {data:details}=await supabaseClient.from("tracks").select("release_id,genre,description").eq("id",id).maybeSingle();
            if(details?.release_id)root.append(link("View release","release.html?id="+details.release_id));
            if(details?.description)root.append(node("p",details.description));
            if(details?.genre)root.append(node("p",details.genre));
            const secondary=[];
            if(user)secondary.push(MC.report("music",id));
            if(user && row.user_id===user.id){
                secondary.push(link("Edit song",details?.release_id?"release-editor.html?edit="+details.release_id:"release-editor.html?song="+id));
                const featured=await supabaseClient.from("featured_tracks").select("track").eq("creator",user.id).maybeSingle();
                if(!featured.error && id!==MC.bundled){
                    let pinned=featured.data?.track===id;
                    const feature=button(pinned?"Remove featured track":"Feature on my profile",async()=>{
                        feature.disabled=true;
                        try{
                            await rpc("feature_profile_track",{target:pinned?null:id});
                            pinned=!pinned;feature.textContent=pinned?"Remove featured track":"Feature on my profile";
                            status.textContent=pinned?"Featured on your profile.":"Featured track removed.";
                        }catch{status.textContent="Could not update your featured track.";}
                        finally{feature.disabled=false;}
                    });
                    secondary.push(feature);
                }
            }
            if(row.credits)root.append(node("p",row.credits,"track-credits"));
            if(row.release_name)root.append(link("Read release liner notes","articles.html?release="+id));
            secondary.push(link("Read liner notes","articles.html?q="+encodeURIComponent("[track:"+id+"]")),link("Write liner notes","writing.html?track="+id));
            root.append(reactBar(row,user),MC.icon(link("","posts.html?track="+encodeURIComponent(id===MC.bundled?"grasscats-pop":id)),"share","Share in a post"),MC.moreActions(...secondary),discussion("track",id,user,row.user_id));return;
        }
        if(page==="notices"){
            if(!user){root.append(link("Sign in for notifications","account.html"));return;}
            const entries=await rpc("notice_feed");
            if(!entries.length){root.append(node("p","No notifications yet."));return;}
            const labels={follow:"followed you",comment:"left a comment",reply:"replied",mention:"mentioned you"};
            const mark=button("Mark as read",async()=>{
                try{await rpc("mark_notices",{items:entries.filter(r=>!r.seen).map(r=>r.id)});mark.hidden=true;window.dispatchEvent(new Event("noticesread"));list.querySelectorAll(".unread").forEach(e=>e.classList.remove("unread"));}
                catch{status.textContent="Could not mark notifications as read.";}
            });
            mark.hidden=entries.every(r=>r.seen);root.append(mark,list);
            const official=entries.filter(n=>["welcome","announcement","moderation","like","message","policy"].includes(n.kind));
            const details=new Map();
            if(official.length){
                const res=await supabaseClient.from("community_notices").select("id,headline,detail").in("id",official.map(n=>n.id));
                for(const n of res.data||[])details.set(String(n.id),n);
            }
            for(const n of entries){
                if(["welcome","announcement","moderation","like","message","policy"].includes(n.kind)){
                    const d=details.get(String(n.id)),item=node("article",null,"notice"+(n.seen?"":" unread"));
                    item.append(node("strong",n.kind==="like"?"Someone liked your work":d?.headline||({welcome:"Welcome to MultiCata!",message:"New private message",announcement:"Official announcement",moderation:"Moderation notice"})[n.kind]));
                    if(d?.detail)item.append(node("p",d.detail));
                    if(n.kind==="policy")item.append(link("Review policies","settings.html"));
                    if(n.kind==="message")item.append(link("Open conversation","inbox.html?peer="+n.actor));list.append(item);continue;
                }
                const dest=n.topic==="article"?"article.html?id="+n.target:n.topic==="track"?MC.track(n.target):n.topic==="post"?"posts.html?post="+n.target:MC.profile(n.target);
                const a=link("@"+(n.username || "Member")+" "+labels[n.kind],dest+(n.entry?"#comment-"+n.entry:""));
                a.className="notice"+(n.seen?"":" unread");list.append(a);
            }
            return;
        }
        const fav=page==="favorites", pageSize=page==="home"?3:8;
        let mode=fav?"favorites":"recent",offset=0,generation=0;
        const bar=node("div",null,"catalogue-tools");
        const more=button("Load more music",()=>load(false));
        const sort=node("select");sort.setAttribute("aria-label","Sort music");
        const catalog=page==="catalogue";
        const searchText=catalog?(params.get("q")||"").trim():"";
        const genre=node("select");genre.setAttribute("aria-label","Filter by genre");genre.add(new Option("All genres",""));
        for(const name of ["Alternative","Pop","Rap","Instrumental","Other"])genre.add(new Option(name,name));
        genre.value=params.get("genre")||"";genre.onchange=()=>browse(searchText,mode);
        function browse(text,order){
            const destination=new URL("music.html",location.href);
            if(genre.value)destination.searchParams.set("genre",genre.value);
            if(text)destination.searchParams.set("q",text);
            if(order!=="recent")destination.searchParams.set("sort",order);
            if(!window.multiCataPlayer?.navigate(destination.href))location.assign(destination.href);
        }
        let shuffle, shuffling=false;
        if(!fav && page!=="home"){
            for(const [key,label] of [["recent","Recent Music"],["liked","Most Liked Music"],...(user?[["following","Following"]]:[])])sort.add(new Option(label,key));
            if(catalog){
                if([...sort.options].some(o=>o.value===params.get("sort")))mode=params.get("sort");
                sort.value=mode;
                const form=node("form",null,"music-search");
                form.setAttribute("role","search");
                const label=node("label","Song, artist or release"),input=node("input");
                input.type="search";input.name="q";input.value=searchText;input.maxLength=160;
                label.append(input);form.append(label,node("button","Search"));
                if(searchText)form.append(button("Clear",()=>browse("",mode)));
                form.onsubmit=event=>{event.preventDefault();browse(input.value.trim(),mode);};
                bar.append(form,genre);
            }
            sort.onchange=()=>{if(catalog)browse(searchText,sort.value);else{mode=sort.value;load(true);}};
            bar.append(sort,link("Favorite Music","favorites.html"));
        }else if(fav){
            if(!user){root.append(link("Sign in to view Favorite Music","account.html"));return;}
            shuffle=button("Shuffle favorites",async()=>{
                shuffling=true;shuffle.disabled=true;
                try{
                    const all=[];let batch;
                    do {batch=await rpc("music_page",{mode:"favorites",start_at:all.length,take:100});all.push(...batch);}while(batch.length===100);
                    for(let i=all.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[all[i],all[j]]=[all[j],all[i]];}
                    if(all.length)window.multiCataPlayer.playCollection(all.map(MC.media));
                    else status.textContent="Save a recording to shuffle your favorites.";
                }catch{status.textContent="Could not load favorites.";}finally{shuffling=false;shuffle.disabled=!list.childElementCount;}
            });
            shuffle.disabled=true;bar.append(shuffle,link("All Music","music.html"));
        }
        if(page!=="home")root.append(bar);
        if(catalog && mode==="recent" && !searchText)root.append(node("h2","Recently Released"));
        root.append(list);
        if(page!=="home")root.append(more);
        async function load(reset){
            const turn=++generation;
            if(reset){offset=0;list.replaceChildren();if(shuffle)shuffle.disabled=true;}
            more.disabled=true;more.hidden=true;status.textContent="Loading music…";
            try{
                const request={mode,start_at:offset,take:pageSize+1};
                let rows;
                const groupedRecent=(page==="home" || catalog) && mode==="recent" && !searchText;
                if(groupedRecent || catalog && genre.value){
                    rows=await rpc("browse_music_cards",{section:groupedRecent?"Recent":"Tracks",query_text:searchText,category:genre.value,ordering:mode,start_at:offset,take:pageSize+1});
                }else rows=searchText?await rpc("search_music",{...request,wanted:null,search_text:searchText}):await rpc("music_page",request);
                if(turn!==generation)return;
                for(const row of rows.slice(0,pageSize)){
                    if(row.kind==="Release"){list.append(releaseCard(row));continue;}
                    const item=recording(row);
                    if(page==="home"){
                        const controls=item.querySelector(".row-actions");
                        controls.append(MC.moreActions(controls.lastElementChild,MC.copyLink("Share song",MC.track(row.id))));
                    }
                    if(fav){
                        const remove=button("Remove favorite",async()=>{
                            remove.disabled=true;
                            try{await rpc("music_reaction",{rec:row.id,choice:"unsave"});await load(true);}
                            catch{status.textContent="Could not remove favorite.";remove.disabled=false;}
                        });item.querySelector(".row-actions").append(MC.icon(remove,"saved","Remove favorite"));
                    }
                    list.append(item);
                }
                offset+=Math.min(rows.length,pageSize);more.hidden=rows.length<=pageSize;
                more.textContent="Load more music";
                status.textContent=offset?"":searchText?"No music matched “"+searchText+"”.":fav?"No favorites yet. Use Favorite on a track.":mode==="following"?"No recordings from people you follow yet.":"No recordings yet.";
            }catch{
                if(turn!==generation)return;
                status.textContent="Music list unavailable.";more.textContent="Try again";more.hidden=false;
            }finally{
                if(turn===generation){
                    more.disabled=false;
                    if(shuffle)shuffle.disabled=shuffling || !list.childElementCount;
                }
            }
        }
        await load(true);
    }catch{status.textContent=page==="track"?"Recording unavailable.":"Could not load this page.";}
})();
