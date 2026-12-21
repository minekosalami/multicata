(async()=>{
    const {node,button,icon,link,rpc,viewer,profile}=MC;
    const tools=document.querySelector("[data-art-tools]"), grid=document.querySelector(".art-grid");
    const status=document.querySelector("main [role=status]"),more=document.querySelector("#more-art");
    const dialog=document.querySelector("#full-art"),full=dialog.querySelector("img");
    const user=await viewer();
    if(!user){
        status.append(link("Sign in","account.html?next=art"));
        return;
    }
    tools.prepend(link("Write a post or share an image","posts.html?compose=image"));
    const key="multicata-saved-art:"+user.id;
    const favoriteIds=new Set();
    try{for(const id of JSON.parse(localStorage.getItem(key)||"[]"))favoriteIds.add(id);}catch{}
    let saved=false, offset=0, turn=0;
    const filter=button("Favorites",()=>{
        saved=!saved;
        filter.setAttribute("aria-pressed",String(saved));
        observer?.disconnect();grid.replaceChildren();offset=0;
        load();
    });
    filter.setAttribute("aria-pressed","false");
    tools.append(filter);
    const artist=new URLSearchParams(location.search).get("artist");
    if(artist)tools.append(link("All artwork","art.html"));
    const pending=new WeakMap();
    const observer=typeof IntersectionObserver==="function"?new IntersectionObserver(entries=>{
        for(const entry of entries){
            if(!entry.isIntersecting)continue;
            observer.unobserve(entry.target);
            pending.get(entry.target)?.();
            pending.delete(entry.target);
        }
    },{rootMargin:"180px"}):null;
    function showEmpty(){
        if(grid.childElementCount)return;
        status.textContent=saved?"No favorite artwork yet.":"No artwork to show yet.";
    }
    function card(row){
        const item=node("article",null,"art-piece"),picture=node("img");
        picture.alt=row.content||"Image attached to post";picture.loading="lazy";
        const open=button("",()=>{
            if(open.hasAttribute("data-unavailable")){loadPicture();return;}
            full.src=picture.src;full.alt=picture.alt;
            dialog.showModal();
        });
        open.disabled=true;
        open.className="art-preview";open.setAttribute("aria-label","Enlarge artwork");
        open.append(picture);
        const retry=node("span","Try loading artwork again");
        retry.hidden=true;open.append(retry);
        function failed(){
            picture.removeAttribute("src");picture.hidden=true;
            open.setAttribute("data-unavailable","");
            open.setAttribute("aria-label","Try loading artwork again");
            retry.hidden=false;open.disabled=false;
        }
        async function loadPicture(){
            if(!item.isConnected)return;
            retry.hidden=true;open.disabled=true;picture.hidden=false;
            open.removeAttribute("data-unavailable");
            open.setAttribute("aria-label","Enlarge artwork");
            try{
                const {data}=await supabaseClient.storage.from("post-images").createSignedUrl(row.image_path,3600);
                if(!data?.signedUrl){failed();return;}
                picture.src=data.signedUrl;
            }catch{failed();}
        }
        picture.onload=()=>{open.disabled=false;};
        picture.onerror=failed;
        pending.set(item,loadPicture);
        const favorite=button("",()=>{
            if(favoriteIds.has(row.id))favoriteIds.delete(row.id);
            else if(favoriteIds.size<100)favoriteIds.add(row.id);
            try{localStorage.setItem(key,JSON.stringify([...favoriteIds]));}
            catch{status.textContent="Could not save.";}
            paint();
            if(favoriteIds.has(row.id))window.mcMode?.effect("save",favorite);
            if(saved&&!favoriteIds.has(row.id)){observer?.unobserve(item);item.remove();showEmpty();}
        });
        function paint(){
            const active=favoriteIds.has(row.id);
            icon(favorite,active?"saved":"favorite",active?"Remove favorite":"Favorite");
            favorite.setAttribute("aria-pressed",String(active));
        }
        paint();
        item.append(open,link("@"+(row.username||"Member"),profile(row.user_id)));
        if(row.content)item.append(node("p",row.content));
        const actions=node("div",null,"row-actions");
        actions.append(link("Comments","posts.html?post="+row.id),favorite);item.append(actions);
        return item;
    }
    async function load(){
        const token=++turn;
        more.disabled=true;
        try{
            let rows;
            if(saved){
                const ids=[...favoriteIds];
                if(!ids.length){more.hidden=true;showEmpty();return;}
                const {data,error}=await supabaseClient.from("posts").select("id,user_id,content,image_path").in("id",ids);
                if(error)throw error;
                rows=data.filter(row=>row.image_path&&(!artist||row.user_id===artist));
                const authors=[...new Set(rows.map(row=>row.user_id))];
                if(authors.length){
                    const result=await supabaseClient.from("profiles").select("user_id,username").in("user_id",authors);
                    const names=new Map((result.data||[]).map(profile=>[profile.user_id,profile.username]));
                    for(const row of rows)row.username=names.get(row.user_id);
                }
            }else rows=await rpc("art_gallery",{artist,start_at:offset});
            if(token!==turn)return;
            const cards=(saved?rows:rows.slice(0,12)).map(card);
            grid.append(...cards);
            for(const item of cards){
                if(observer)observer.observe(item);else pending.get(item)?.();
            }
            offset+=Math.min(rows.length,12);
            more.hidden=saved||rows.length<=12;
            status.textContent="";showEmpty();
        }catch{if(token===turn){status.textContent="Could not load this page. Try again.";more.hidden=false;}}
        finally{if(token===turn)more.disabled=false;}
    }
    more.onclick=load;await load();
})().catch(()=>{document.querySelector("main [role=status]").textContent="Could not load this page. Try again.";});
