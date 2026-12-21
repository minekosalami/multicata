(async()=>{
 const el=id=>document.getElementById(id), form=el("release-form"), status=el("editor-status"), fields=form.elements;
 const params=new URLSearchParams(location.search);
 const newAlbum=params.get("mode")==="album";
 let singleOrEp=params.get("mode")==="tracks" && !params.has("draft");
 let album=newAlbum;
 if(newAlbum)el("editor-heading").textContent="Create album";
 else if(singleOrEp)el("editor-heading").textContent="Publish single or EP";
 const me=await MC.viewer();
 status.removeAttribute("data-loading-text");
 if(!me){status.replaceChildren(MC.link(newAlbum?"Sign in to create an album":"Sign in to create a release","account.html?next="+(newAlbum?"album":singleOrEp?"tracks":"release")));return;}
 let id=params.get("edit")||crypto.randomUUID(),revision=0,cover=null,pendingCover=false,coverUploadPath=null,songs=[],files={},hasDraft=false,catalog=[],busy=false;
 const uploadStates=new Map();
 const uploadErrors=new Map();
 const singles=new Set();
 const genres=["Alternative","Pop","Rap","Instrumental","Other"];
 fields.genre.add(new Option("Choose a genre",""));for(const genre of genres)fields.genre.add(new Option(genre,genre));
 const source=async request=>{const {data,error}=await request;if(error)throw error;return data;};
 async function cleanAbandoned(){
    const {data,error}=await supabaseClient.rpc("abandoned_release_files");if(error)return;
    for(const row of data||[]){const removed=await supabaseClient.storage.from(row.bucket).remove([row.path]);
        if(!removed.error)await supabaseClient.rpc("finish_release_cleanup",{bucket_name:row.bucket,object_path:row.path});}
 }
 const localFiles=(mode,payload)=>draftFiles(me.id,id,mode,payload);
 const coverPreview=el("release-cover-preview");
 let previewUrl=null, coverBeforeEdit=null;
 function rememberCover(){
    coverBeforeEdit ??= {cover,pendingCover,coverUploadPath,file:files.cover};
    el("undo-cover").hidden=false;
 }
 function updateCoverPreview(){
    if(previewUrl)URL.revokeObjectURL(previewUrl);
    previewUrl=files.cover?URL.createObjectURL(files.cover):null;
    const src=previewUrl || (cover && publicMediaURL(supabaseClient,"community-images",cover));
    if(src)coverPreview.src=src;
    else coverPreview.removeAttribute("src");
    coverPreview.hidden=!src;
    el("cover-label").textContent=revision && cover?"Change cover artwork":"Cover artwork";
    el("undo-cover").hidden=!coverBeforeEdit;
 }
 coverPreview.onerror=()=>{coverPreview.hidden=true;};
 function navigate(path){const href=new URL(path,location.href).href;if(!window.multiCataPlayer?.navigate(href))location.replace(href);}
 function blank(){return {id:crypto.randomUUID(),title:"",credits:"",description:""};}
 const selected=new Set();
 function fileSize(bytes){
    return new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(bytes/1048576)+" MB";
 }
 function selectFiles(values){
    const accepted=[],errors=[];
    for(const file of values){
        try{recordingFileType(file);accepted.push(file);}
        catch(error){errors.push(file.name+". "+error.message);}
    }
    el("recording-feedback").textContent=errors.join(" ");
    return accepted;
 }
 function renderSources(){
    const choices=el("existing"),query=el("track-filter").value.trim().toLowerCase();
    const added=new Set(songs.map(song=>song.id));
    const available=catalog.filter(t=>!added.has(t.id)&&(!t.release_id||t.release_id===id||album&&singles.has(t.release_id)));
    const updateSelection=()=>{
        el("add-existing").disabled=!selected.size;
        el("selected-count").textContent=selected.size?selected.size+" selected":"";
    };
    choices.replaceChildren();
    for(const track of available.filter(t=>(t.title+" "+(t.release_name||"")).toLowerCase().includes(query))){
        const label=MC.node("label"),box=MC.node("input"),name=MC.node("span",track.title);
        name.id="pick-"+track.id;box.setAttribute("aria-labelledby",name.id);
        box.type="checkbox";box.checked=selected.has(track.id);
        box.onchange=()=>{
            if(box.checked)selected.add(track.id);else selected.delete(track.id);
            updateSelection();
        };
        label.append(box,name);
        if(album&&singles.has(track.release_id)&&track.release_id!==id){
            const note=MC.node("small","Moves from a single release");
            note.id="source-"+track.id;box.setAttribute("aria-describedby",note.id);
            label.append(note);
        }
        choices.append(label);
    }
    if(!choices.childElementCount)choices.append(MC.node("p",available.length?"No matching tracks.":"No eligible tracks yet. Upload new tracks to get started."));
    updateSelection();
 }
 function tracksInEditor(){return [...el("songs").children];}
 function render(animateOrder=false){
    const box=el("songs"),previous=tracksInEditor();
    const expanded=new Set(previous.filter(row=>row.querySelector("details[open]")).map(row=>row.dataset.trackId));
    const positions=animateOrder&&mcMotion.enabled()?new Map(previous.map(row=>[row.dataset.trackId,row.offsetTop])):null;
    box.replaceChildren();
    const editing=revision>0;
    el("editor-heading").textContent=album?(editing?"Edit album":"Create album"):(editing?"Edit release":singleOrEp?"Publish single or EP":"Release editor");
    el("album-start").hidden=!album||songs.length>0;
    el("existing-picker").querySelector("summary").textContent=album?"Use existing songs":"Add from my music";
    el("title-label").textContent=album?"Album title":"Release title";
    el("publish-release").textContent=editing?"Save changes":album?"Publish album":singleOrEp?"Publish single or EP":"Publish release";
    el("blank").hidden=album;
    el("delete-draft").hidden=!hasDraft;
    const count=songs.length;
    const requiresConversion=singleOrEp&&!album&&count>5;
    el("convert-album").hidden=!requiresConversion;
    el("publish-release").disabled=requiresConversion||(album&&count===0);
    el("classification").textContent=count?count+(count===1?" track":" tracks")+" · "+(requiresConversion?"Single or EP (up to 5 tracks)":album?"Album":count<3?"Single":count<6?"EP":"Album"):"No songs yet";
    const pending=songs.filter(song=>!song.audio_path&&!song.existing&&files[song.id]);
    const bytes=pending.reduce((sum,song)=>sum+files[song.id].size,0);
    el("recording-total").textContent=pending.length?fileSize(bytes)+" to upload across "+pending.length+(pending.length===1?" track.":" tracks."):"";
    el("remove-cover").hidden=!cover&&!pendingCover;
    el("undo-cover").hidden=!coverBeforeEdit;
    for(const [i,song] of songs.entries()){
        const row=MC.node("fieldset");row.append(MC.node("legend",(album?"Track ":"Song ")+(i+1)));
        row.dataset.trackId=song.id;
        const badge=MC.node("small",uploadStates.get(song.id)||(song.existing||song.audio_path?"Ready":files[song.id]?"Waiting to upload":"Choose audio"),"track-upload-state");
        badge.dataset.trackState=song.id;badge.toggleAttribute("data-failed",uploadErrors.has(song.id));row.append(badge);
        const compact=album||editing||count>5;
        const details=compact?MC.node("details",null,"album-track-details"):row;
        const summary=compact?MC.node("summary",song.title||"Untitled track"):null;
        if(summary){
            details.open=expanded.has(song.id)||(!song.audio_path&&!song.existing&&!files[song.id]);
            details.append(summary);row.append(details);row.classList.add("compact-track-editor");
        }
        for(const [key,label,max] of [["title","Track title",150],["description","Track description",2000],["credits","Credits",1000]]){
            const wrap=MC.node("label",label),input=MC.node(key==="title"?"input":"textarea");input.maxLength=max;input.value=song[key]||"";
            input.oninput=()=>{song[key]=input.value;if(summary&&key==="title")summary.textContent=input.value||"Untitled track";};
            wrap.append(input);details.append(wrap);
        }
        if(!song.existing&&!song.audio_path){const label=MC.node("label",files[song.id]?files[song.id].name+" · "+fileSize(files[song.id].size):hasDraft?"Choose audio again":"Choose audio"),input=MC.node("input");input.type="file";input.accept=fields.files.accept;
            input.onchange=()=>{const [file]=selectFiles(input.files);input.value="";if(file){uploadStates.delete(song.id);uploadErrors.delete(song.id);files[song.id]=file;song.title||=file.name.replace(/\.[^.]+$/,"");render();}};label.append(input);details.append(label);}
        const recovery=MC.node("div",null,"track-recovery"),retry=MC.button("Retry upload",()=>form.requestSubmit());
        const explanation=MC.node("p",uploadErrors.get(song.id)||"");
        explanation.id="upload-error-"+song.id;retry.setAttribute("aria-describedby",explanation.id);
        recovery.hidden=!uploadErrors.has(song.id);recovery.append(explanation,retry);row.append(recovery);
        const controls=MC.node("div",null,"release-track-actions");
        for(const [text,step] of [["Move up",-1],["Move down",1]]){
            const b=MC.button(text,()=>{
                [songs[i],songs[i+step]]=[songs[i+step],songs[i]];render(true);
                box.children[i+step].querySelector(".release-track-actions button:enabled")?.focus();
            });
            b.disabled=!songs[i+step];controls.append(b);
        }
        controls.append(MC.button("Remove song",async()=>{if((song.title||files[song.id]||song.existing)&&!await communityDialog("Remove this song from the release?","Remove song"))return;songs.splice(i,1);delete files[song.id];render();}));
        details.append(controls);
        box.append(row);
    }
    if(positions) for(const row of tracksInEditor()){
        const distance=positions.get(row.dataset.trackId)-row.offsetTop;
        if(distance)row.animate([{transform:"translateY("+distance+"px)"},{transform:"none"}],{duration:160,easing:"ease-out"});
    }
    renderSources();
 }
 function setTrackState(track,text,error=""){
    uploadStates.set(track.id,text);
    if(error)uploadErrors.set(track.id,error);
    else uploadErrors.delete(track.id);
    const row=tracksInEditor().find(row=>row.dataset.trackId===track.id);
    if(!row)return;
    const label=row.querySelector(".track-upload-state"),recovery=row.querySelector(".track-recovery");
    label.textContent=text;label.toggleAttribute("data-failed",Boolean(error));
    recovery.firstElementChild.textContent=error;recovery.hidden=!error;
 }
 function data(){return {title:fields.title.value.trim(),description:fields.description.value,genre:fields.genre.value,cover,pendingCover,coverUploadPath,mode:singleOrEp?"tracks":null,release_format:album?"Album":null,revision,songs};}
 function readDraft(draftId){
    return source(supabaseClient.from("creator_drafts").select("id,content").eq("kind","release").eq("owner",me.id).eq("id",draftId).maybeSingle());
 }
 function restoreCoverInput(file){
    const selection=new DataTransfer();
    if(file instanceof File)selection.items.add(file);
    fields.art.files=selection.files;
 }
 async function saveDraft(saveFiles=true){
    if(saveFiles)await localFiles("put",files);
    const result=await supabaseClient.from("creator_drafts").select("id").eq("id",id).maybeSingle();if(result.error)throw result.error;
    const table=supabaseClient.from("creator_drafts");
    await source(result.data?table.update({content:data(),updated_at:new Date().toISOString()}).eq("id",id):table.insert({id,kind:"release",content:data()}));
    hasDraft=true;el("delete-draft").hidden=false;
 }
 function populate(x){
    revision=x.revision||0;songs=x.songs||[];
    coverBeforeEdit=null;
    album=x.release_format==="Album"||newAlbum||(revision>0&&songs.length>=6);
    fields.title.value=x.title||"";fields.description.value=x.description||"";fields.genre.value=x.genre||"";
    cover=x.cover||null;pendingCover=Boolean(x.pendingCover);coverUploadPath=pendingCover?x.coverUploadPath||null:null;
    restoreCoverInput(files.cover);
    render();updateCoverPreview();
 }
 async function openDraft(draft){
    id=draft.id;hasDraft=true;selected.clear();uploadStates.clear();uploadErrors.clear();files=await localFiles("get")||{};
    if(!draft.content.pendingCover)delete files.cover;
    singleOrEp=draft.content.mode==="tracks";
    populate(draft.content);
    const missing=songs.filter(song=>!song.existing&&!song.audio_path&&!files[song.id]).map(song=>song.title||"Untitled track");
    if(draft.content.pendingCover&&!files.cover)missing.push("Cover artwork");
    status.textContent=missing.length?"Reselect files that aren’t on this device: "+missing.join(", ")+".":"Draft opened.";
 }
 function run(task){return async event=>{event?.preventDefault();if(busy)return;busy=true;form.inert=true;
    try{await task();}catch(e){
        mcMotion.status(status,e.message||"Could not save. Please try again.");
        if(e.track){
            form.inert=false;
            tracksInEditor().find(row=>row.dataset.trackId===e.track)?.querySelector(".track-recovery button").focus();
        }else if(!e.field)status.scrollIntoView({block:"nearest"});
    }finally{busy=false;form.inert=false;}};}
 function invalidField(field,message){
    form.inert=false;
    field.closest("details")?.setAttribute("open","");
    mcMotion.invalid(field,true,status);
    throw Object.assign(Error(message),{field});
 }
 fields.art.onchange=()=>{
    const file=fields.art.files[0];
    if(!file)return;
    rememberCover();
    const type=/\.png$/i.test(file.name)?"image/png":/\.jpe?g$/i.test(file.name)?"image/jpeg":"";
    files.cover=type&&(!file.type||file.type==="application/octet-stream")?new File([file],file.name,{type,lastModified:file.lastModified}):file;
    if(files.cover!==file)restoreCoverInput(files.cover);
    pendingCover=true;coverUploadPath=null;
    el("remove-cover").hidden=!cover&&!pendingCover;
    updateCoverPreview();
    status.textContent="Cover selected. "+(revision?"Save changes to update the published cover.":"It will be added when you publish.");
 };
 el("remove-cover").onclick=()=>{
    rememberCover();
    cover=null;pendingCover=false;coverUploadPath=null;delete files.cover;fields.art.value="";
    updateCoverPreview();
    el("remove-cover").hidden=true;fields.art.focus();
    status.textContent=revision?"Cover marked for removal. Save changes to update the release.":"Cover removed from this draft.";
 };
 el("undo-cover").onclick=()=>{
    if(!coverBeforeEdit)return;
    ({cover,pendingCover,coverUploadPath}=coverBeforeEdit);
    if(coverBeforeEdit.file)files.cover=coverBeforeEdit.file;
    else delete files.cover;
    coverBeforeEdit=null;
    restoreCoverInput(files.cover);
    updateCoverPreview();
    render();
    fields.art.focus();
    status.textContent="";
 };
 el("convert-album").onclick=()=>{
    album=true;
    singleOrEp=false;
    status.textContent="";
    render();
    el("publish-release").focus();
 };
 el("preview-release").onclick=()=>{
    const dialog=el("release-preview"),content=dialog.querySelector("article");
    const heading=MC.node("div",null,"release-heading");
    if(!coverPreview.hidden){
        const cover=coverPreview.cloneNode();
        cover.removeAttribute("id");
        heading.append(cover);
    }
    const title=MC.node("div");
    title.append(MC.node("small",el("classification").textContent),MC.node("h2",fields.title.value.trim()||"Untitled release"));
    heading.append(title);
    const tracks=MC.node("ol",null,"release-tracks");
    for(const song of songs)tracks.append(MC.node("li",song.title||"Untitled track"));
    content.replaceChildren(heading,tracks);
    if(fields.description.value.trim())content.append(MC.node("h3","Liner notes"),MC.node("p",fields.description.value));
    dialog.showModal();
 };
 fields.files.onchange=()=>{for(const f of selectFiles(fields.files.files)){const s=blank();s.title=f.name.replace(/\.[^.]+$/,"").slice(0,150);songs.push(s);files[s.id]=f;}fields.files.value="";render();};
 el("blank").onclick=()=>{songs.push(blank());render();};el("track-filter").oninput=renderSources;
 el("add-existing").onclick=()=>{
    const tracks=new Map(catalog.map(track=>[track.id,track]));
    for(const key of selected){const track=tracks.get(key);if(track)songs.push({...track,existing:true});}
    selected.clear();el("existing-picker").open=false;render();
 };
 el("save-draft").onclick=run(async()=>{
    mcMotion.status(status,"Saving draft…",true);
    await saveDraft();
    const url=new URL(location.href);
    if(!url.searchParams.has("edit")){
        url.searchParams.set("draft",id);
        history.replaceState(history.state,"",url.href);
        if(window.frameElement?.classList.contains("player-page"))parent.history.replaceState(parent.history.state,"",url.href);
    }
    mcMotion.status(status,"Draft saved. Unpublished audio files stay on this device.");
 });
 el("delete-draft").onclick=run(async()=>{
    if(!await communityDialog("Delete this release draft?","Delete draft"))return;
    await source(supabaseClient.from("creator_drafts").delete().eq("id",id));
    await localFiles("delete");
    navigate(revision?"release-editor.html?edit="+id:"release-editor.html"+(album?"?mode=album":singleOrEp?"?mode=tracks":""));
 });
 form.onsubmit=run(async()=>{
    if(album&&songs.length<2)throw Error("Add at least two songs to create an album.");
    if(singleOrEp&&!album&&songs.length>5)throw Error("A single or EP can have up to five tracks. Use Create album for a longer release.");
    if(!fields.title.value.trim())invalidField(fields.title,"Enter a release title.");
    if(!fields.genre.value)invalidField(fields.genre,"Choose a genre.");
    if(!songs.length)invalidField(fields.files,"Add at least one track.");
    const invalid=songs.findIndex(song=>!song.title.trim()||(!song.audio_path&&!song.existing&&!files[song.id]));
    if(invalid>=0){
        const selector=songs[invalid].title.trim()?"input[type=file]":"input:not([type=file])";
        invalidField(tracksInEditor()[invalid].querySelector(selector),"Add a title and recording for track "+(invalid+1)+".");
    }
    if(songs.length>100)throw Error("Choose up to 100 songs per release.");
    if(pendingCover&&!files.cover)invalidField(fields.art,"Reselect the cover artwork or choose Remove cover artwork.");
    const ready=new Map();
    if(files.cover){
        try{await validateImage(files.cover);}
        catch(error){invalidField(fields.art,"Cover artwork: "+error.message);}
    }
    for(const [i,song] of songs.entries()){
        if(song.audio_path||song.existing)continue;
        status.textContent="Checking song "+(i+1)+" of "+songs.length+"…";
        try{
            const recording=await recordingUpload(files[song.id]);
            if(!Number.isFinite(recording.seconds)||recording.seconds<1)throw Error("Choose a readable recording at least one second long.");
            ready.set(song.id,recording);
        }catch(error){
            invalidField(tracksInEditor()[i].querySelector("input[type=file]"),"Song "+(i+1)+" ("+song.title+"). "+error.message);
        }
    }
    if(files.cover&&!coverUploadPath)coverUploadPath=me.id+"/"+crypto.randomUUID()+(files.cover.type==="image/png"?".png":".jpg");
    await saveDraft();
    if(files.cover){
        const art=coverUploadPath;
        status.textContent="Uploading cover artwork…";
        try{
            await MC.rpc("reserve_release_file",{target:id,bucket_name:"community-images",object_path:art});
            const {error}=await uploadPublicMedia("community-images",art,files.cover,{cacheControl:"86400",contentType:files.cover.type});
            if(error){
                const retry=await supabaseClient.functions.invoke("media-verify",{body:{bucket:"community-images",path:art}});
                if(retry.error)throw error;
            }
        }catch(error){
            const message=communityError(error,"Cover artwork could not be uploaded. Your draft is saved. Try again or choose a different cover.");
            invalidField(fields.art,message);
        }
        cover=art;pendingCover=false;coverUploadPath=null;delete files.cover;await saveDraft(false);
    }
    for(const [i,s] of songs.entries()){
        const recording=ready.get(s.id);if(!recording)continue;
        const path=me.id+"/"+s.id+"."+recording.extension;
        status.textContent="Uploading track "+(i+1)+" of "+songs.length+": "+s.title;
        const meter=el("upload-progress"),url=SUPABASE_URL+"/storage/v1/object/media-staging/"+stagedMediaPath("creator-music",path);
        meter.hidden=false;meter.value=0;songUploadProgress.set(url,f=>meter.value=f*100);
        setTrackState(s,"Uploading");
        try{
            await MC.rpc("reserve_release_file",{target:id,bucket_name:"creator-music",object_path:path});
            const {error}=await uploadPublicMedia("creator-music",path,recording.body,{contentType:recording.mime,cacheControl:"86400"});
            if(error){const retry=await supabaseClient.functions.invoke("media-verify",{body:{bucket:"creator-music",path}});if(retry.error)throw error;}}
        catch(error){
            const message=communityError(error,"Try uploading this track again.");
            setTrackState(s,"Upload interrupted",message+" Your draft and completed uploads are saved.");
            throw Object.assign(Error("Could not upload “"+s.title+"”."),{track:s.id,cause:error});
        }
        finally{songUploadProgress.delete(url);meter.hidden=true;}
        s.audio_path=path;s.seconds=recording.seconds;delete files[s.id];setTrackState(s,"Ready");await saveDraft(false);
    }
    await MC.rpc("publish_release",{target:id,expected:revision,details:{title:fields.title.value.trim(),genre:fields.genre.value,description:fields.description.value,cover,release_format:album?"Album":null},songs});
    if(revision===0)mcMotion.celebrateRelease(id);
    try{await localFiles("delete");}finally{navigate("release.html?id="+id);}
 });
 try{
    await cleanAbandoned();
    let batch;do{batch=await source(supabaseClient.from("tracks").select("*").eq("user_id",me.id).order("id").range(catalog.length,catalog.length+99));catalog.push(...batch);}while(batch.length===100);
    catalog.sort((a,b)=>a.title.localeCompare(b.title)||a.id.localeCompare(b.id));
    const sourceReleases=[...new Set(catalog.map(track=>track.release_id).filter(Boolean))];
    for(let offset=0;offset<sourceReleases.length;offset+=50){
        const rows=await source(supabaseClient.from("release_cards").select("id").eq("creator",me.id).eq("song_count",1).eq("classification","Single").in("id",sourceReleases.slice(offset,offset+50)));
        for(const row of rows)singles.add(row.id);
    }
    status.textContent="";
    if(params.has("song")){
       const t=catalog.find(x=>x.id===params.get("song"));if(!t||t.release_id)throw Error("Song unavailable.");
       el("title-label").textContent="Song title";fields.title.value=t.title;fields.genre.value=t.genre||"";fields.description.value=t.description||"";
       const label=MC.node("label","Credits"),credits=MC.node("textarea");credits.maxLength=1000;credits.value=t.credits||"";label.append(credits);
       const title=fields.title,description=fields.description,genre=fields.genre;
       form.replaceChildren(title.closest("label"),description.closest("label"),genre.closest("label"),label,MC.node("button","Save song"));el("draft-library").hidden=true;el("draft-files-note").hidden=true;
       form.onsubmit=run(async()=>{await MC.rpc("edit_song",{target:t.id,new_title:title.value,new_description:description.value,new_genre:genre.value||null,new_credits:credits.value});navigate("track.html?id="+t.id);});
    }else if(params.has("edit")){
        const r=await source(supabaseClient.from("releases").select("*").eq("id",id).eq("creator",me.id).single());
        if(r.moved_to_track){navigate(MC.track(r.moved_to_track));return;}
        const draft=await readDraft(id);
        if(draft?.content.revision===r.revision)await openDraft(draft);
        else{
            populate({...r,songs:catalog.filter(t=>t.release_id===id).sort((a,b)=>a.position-b.position).map(t=>({...t,existing:true}))});
            if(draft)status.append("This release changed after the draft was saved. Editing the current version. ",MC.link("Open the older draft","release-editor.html?draft="+id));
        }
    }
    else if(params.has("draft")){
        const draft=await readDraft(params.get("draft"));
        if(!draft)throw Error("Draft unavailable.");
        await openDraft(draft);
    }else render();
    if(params.has("edit")){
        const ungroup=MC.button("Ungroup release",run(async()=>{
            if(!await communityDialog("Remove this release page and keep every song published separately?","Ungroup release"))return;
            await MC.rpc("ungroup_release",{target:id,expected:revision});
            try{await localFiles("delete");}finally{navigate("profile.html?id="+me.id);}
        }));
        form.append(ungroup);
    }
    el("editor").hidden=false;
 }catch(e){status.textContent=e.message||"Could not load editor.";}
})().catch(()=>{document.getElementById("editor-status").textContent="Could not open the release editor.";});
