async function loadProfileShowcase(area,profile,user){
    const {node,link,button,artwork,feedback}=MC;
    const {data:featured,error}=await supabaseClient.from("profile_showcase").select("kind,target").eq("creator",profile.user_id).maybeSingle();
    if(error)return;
    const own=user?.id===profile.user_id;
    if(!featured&&!own)return;
    const section=node("section",null,"profile-showcase"),card=node("div");
    async function items(kind,id){
        const table={Release:"release_cards",Article:"articles",Post:"posts"}[kind];
        const owner={Release:"creator",Article:"author",Post:"user_id"}[kind];
        const fields={Release:"id,title,cover",Article:"id,title",Post:"id,content,image_path"}[kind];
        let query=supabaseClient.from(table).select(fields).eq(owner,profile.user_id);
        if(kind==="Article")query=query.eq("published",true);
        if(id)query=query.eq("id",id);
        const {data,error}=await query.order("id").limit(id?1:100);
        if(error)throw error;
        return kind==="Post"?data.filter(row=>row.image_path):data;
    }
    async function show(kind,id){
        if(!kind||!id){card.replaceChildren();return;}
        const [row]=await items(kind,id);
        if(!row){card.replaceChildren();return;}
        const path={Release:"release.html?id=",Article:"article.html?id=",Post:"posts.html?post="}[kind];
        const result=link(row.title||row.content||"Artwork",path+row.id);
        result.className="release-card";
        if(row.cover)result.prepend(artwork(publicMediaURL(supabaseClient,"community-images",row.cover)));
        if(row.image_path)renderPostMedia(result,{image_path:row.image_path});
        card.replaceChildren(result);
    }
    section.append(card);
    if(own){
        const controls=node("details"), status=feedback();
        const category=node("select"), identity=node("select"), categoryLabel=node("label","Featured work"), workLabel=node("label","Choose featured work");
        category.append(new Option("Release","Release"),new Option("Article","Article"),new Option("Art","Post"));
        categoryLabel.append(category);workLabel.append(identity);
        let generation=0;
        async function choices(){
            const token=++generation,kind=category.value;
            identity.disabled=true;
            save.disabled=true;
            try{
                const rows=await items(kind);
                if(token!==generation)return;
                identity.replaceChildren(new Option("Choose featured work",""),...rows.map(row=>new Option(row.title||row.content.slice(0,80)||"Artwork",row.id)));
                if(kind===featured?.kind)identity.value=featured.target;
                status.textContent="";
            }catch{if(token===generation)status.textContent="Could not load this page. Try again.";}
            finally{if(token===generation){identity.disabled=false;save.disabled=false;}}
        }
        category.value=featured?.kind||"Release";
        const save=button("Save",async()=>{
            if(!identity.value)return;
            save.disabled=true;
            try{
                const table=supabaseClient.from("profile_showcase");
                const probe=await table.select("creator").eq("creator",user.id).maybeSingle();
                if(probe.error)throw probe.error;
                const payload={kind:category.value,target:identity.value};
                const response=await (probe.data?table.update(payload).eq("creator",user.id):table.insert(payload));
                if(response.error)throw response.error;
                await show(payload.kind,payload.target);controls.open=false;
            }catch{status.textContent="Could not save.";}
            finally{save.disabled=false;}
        });
        const remove=button("Remove",async()=>{
            const {error}=await supabaseClient.from("profile_showcase").delete().eq("creator",user.id);
            if(error)status.textContent="Could not save.";
            else {card.replaceChildren();identity.value="";controls.open=false;}
        });
        category.onchange=choices;
        controls.ontoggle=()=>{if(controls.open)choices();};
        controls.append(node("summary","Featured work"),categoryLabel,workLabel,save,remove,status);
        section.append(controls);
    }
    if(featured)await show(featured.kind,featured.target).catch(()=>{});
    if(own||card.childElementCount)area.append(section);
}

async function loadDiscography(area, profile) {
    const {node,link,button,artwork,rpc,recording}=MC;
    const [featured,user]=await Promise.all([
        supabaseClient.from("featured_tracks").select("track").eq("creator",profile.user_id).maybeSingle(),MC.viewer()
    ]);
    let featuredId=featured.data?.track||"";
    const own=user?.id===profile.user_id,spot=node("section",null,"profile-featured-track"),featuredTrack=node("div");
    async function showFeatured(){
        featuredTrack.replaceChildren();
        if(!featuredId)return;
        try{
            const [track]=await rpc("music_page",{wanted:featuredId});
            if(track)featuredTrack.append(recording(track,false,false,0,true));
        }catch{/* The rest of the discography is still available. */}
    }
    if(own||featuredId){
        spot.append(node("h2","Featured track"),featuredTrack);
        await showFeatured();
        if(own){
            const picker=node("details",null,"featured-track-picker"),label=node("label","Your published tracks"),select=node("select"),status=node("p");
            status.setAttribute("role","status");label.append(select);
            const save=button("Save featured track",async()=>{
                save.disabled=true;
                try{
                    await rpc("feature_profile_track",{target:select.value||null});
                    featuredId=select.value;await showFeatured();picker.open=false;
                    status.textContent=featuredId?"Featured track saved.":"Featured track removed.";
                }catch{status.textContent="Could not save the featured track.";}
                finally{save.disabled=false;}
            });
            let loaded=false,loading=false;
            picker.append(node("summary","Choose featured track"),label,save);
            picker.ontoggle=async()=>{
                if(!picker.open||loaded||loading)return;
                loading=true;save.disabled=true;status.textContent="Loading your tracks…";
                try{
                    const tracks=[];
                    for(let from=0;;from+=100){
                        const {data,error}=await supabaseClient.from("tracks").select("id,title").eq("user_id",profile.user_id).order("title").order("id").range(from,from+99);
                        if(error)throw error;
                        tracks.push(...data);if(data.length<100)break;
                    }
                    select.replaceChildren(new Option("No featured track",""),...tracks.map(track=>new Option(track.title,track.id)));
                    select.value=featuredId;loaded=true;status.textContent="";save.disabled=false;
                }catch{status.textContent="Could not load tracks. Reopen the picker to try again.";}
                finally{loading=false;}
            };
            spot.append(picker,status);
        }
        if(own||featuredTrack.childElementCount)area.append(spot);
    }
    const section=node("section",null,"discography");
    const albums=node("div",null,"album-grid"), singles=node("div",null,"record-list");
    const albumHeading=node("h3","Albums and EPs"), singleHeading=node("h3","Singles");
    const divider=node("hr"),more=button("Load more songs",loadPage);
    section.append(node("h2","Music"),albumHeading,albums,divider,singleHeading,singles,more);
    let offset=0, spotlight;
    const rendered=new Set();
    function append(row){
        if(rendered.has(row.id))return;
        rendered.add(row.id);
        if(spotlight && (spotlight.dataset.release===row.id || spotlight.id==="track-"+row.id))spotlight.remove();
        if(row.classification==="Album"||row.classification==="EP"){
            const card=link("","release.html?id="+row.id);card.className="release-card";
            card.append(artwork(row.art && publicMediaURL(supabaseClient,"community-images",row.art)),
                node("strong",row.title),node("small",row.classification+" · "+row.song_count+" tracks"));
            albums.append(card);
        }else{
            const track={...row,user_id:profile.user_id,artist:profile.display_name||profile.username};
            const el=recording(track,false,false,0,true);
            el.id="track-"+row.id;
            if(row.credits)el.querySelector(".record-text").append(node("small",row.credits));
            el.querySelector(".row-actions").append(MC.moreActions(link("Share in a post","posts.html?track="+row.id),MC.copyLink("Copy track link",MC.track(row.id))));
            singles.append(el);
        }
    }
    async function loadPage(){
        more.disabled=true;
        try{
            const rows=await rpc("artist_discography",{artist_id:profile.user_id,start_at:offset});
            for(const row of rows.slice(0,24))append(row);
            offset+=Math.min(rows.length,24);more.hidden=rows.length<=24;more.textContent="Load more songs";
        }catch{more.hidden=false;more.textContent="Try loading songs again";}
        more.disabled=false;
        albumHeading.hidden=albums.hidden=!albums.childElementCount;
        singleHeading.hidden=singles.hidden=!singles.childElementCount;
        divider.hidden=albums.hidden||singles.hidden;
        if((rendered.size||!more.hidden)&&!section.isConnected)area.append(section);
    }
    await loadPage();
    const focus=/^#track-([a-f0-9-]{36})$/i.exec(location.hash)?.[1];
    if(focus&&!document.getElementById("track-"+focus)){
        const {data:t}=await supabaseClient.from("tracks").select("id,title,release_id,release_name,audio_path,credits,art_path").eq("id",focus).eq("user_id",profile.user_id).maybeSingle();
        if(t){
            const card=t.release_id && Array.from(albums.children).find(a=>new URL(a.href).searchParams.get("id")===t.release_id);
            if(card)card.id="track-"+focus;
            else {const item=recording({...t,art:t.art_path,user_id:profile.user_id,artist:profile.username},false,false,0,true);item.id="track-"+focus;item.dataset.release=t.release_id||"";section.firstElementChild.after(item);spotlight=item;}
        }
    }
    if(focus)document.getElementById("track-"+focus)?.scrollIntoView();
}

async function loadTrackChoices() {
    const select = document.getElementById("postTrack");
    const {data} = await supabaseClient.from("tracks").select("id,title").order("title");
    for (const track of data || []) select.add(new Option(track.title,track.id));
    const selected = new URLSearchParams(location.search).get("track");
    if (Array.from(select.options).some(option => option.value === selected)) select.value = selected;
}

async function validateAudioContainer(blob) {
    // Measure the local file before uploading, without downloading the published song.
    const media = document.createElement("video");
    const url = URL.createObjectURL(blob);
    let timeout;
    try {
        await new Promise((resolve, reject) => {
            const unreadable = () => reject(new Error("This browser could not read the recording. Try another audio export."));
            timeout = setTimeout(unreadable, 15000);
            media.onloadedmetadata = resolve;
            media.onerror = unreadable;
            media.preload = "metadata";
            media.src = url;
        });
        if (media.videoWidth || media.videoHeight) throw new Error("Choose an audio-only recording.");
        return media.duration;
    } finally {
        clearTimeout(timeout);
        media.onloadedmetadata = media.onerror = null;
        media.removeAttribute("src");
        media.load();
        URL.revokeObjectURL(url);
    }
}

function recordingFileType(file) {
    const extension = /\.([a-z0-9]+)$/i.exec(file?.name || "")?.[1].toLowerCase();
    const mimeTypes = {mp3:"audio/mpeg", wav:"audio/wav", flac:"audio/flac", m4a:"audio/mp4",
        ogg:"audio/ogg", oga:"audio/ogg", opus:"audio/ogg"};
    if (!Object.hasOwn(mimeTypes, extension)) throw new Error("Choose an MP3, WAV, FLAC, M4A, or Ogg audio file.");
    if (file.size > 50 * 1024 * 1024) throw new Error("Choose a song that is 50 MB or smaller.");

    if (!file.size) throw new Error("This audio file is empty.");
    return {extension,mime:mimeTypes[extension]};
}

async function recordingUpload(file) {
    const {extension,mime}=recordingFileType(file);
    const bytes = new Uint8Array(await file.slice(0, 300).arrayBuffer());
    const header = String.fromCharCode(...bytes);
    let matches;
    switch (mime) {
        case "audio/mpeg":
            matches = header.startsWith("ID3") || (bytes[0] === 255 && (bytes[1] & 224) === 224);
            break;
        case "audio/wav":
            matches = header.startsWith("RIFF") && header.startsWith("WAVE", 8);
            break;
        case "audio/flac":
            matches = header.startsWith("fLaC");
            break;
        case "audio/mp4":
            matches = header.startsWith("ftyp", 4);
            break;
        case "audio/ogg": {
            // The first packet follows the Ogg page header and its segment table.
            const packet = 27 + bytes[26];
            matches = header.startsWith("OggS") && (header.startsWith("OpusHead", packet) ||
                (extension !== "opus" && header.startsWith("\x01vorbis", packet)));
            break;
        }
    }
    if (!matches) throw new Error("The file contents do not match the ." + extension + " extension.");

    // Multipart storage uploads use the Blob MIME type, which file pickers may omit or mislabel.
    const body = file.slice(0, file.size, mime);
    const seconds=await validateAudioContainer(body);
    return {extension, mime, body, seconds};
}
