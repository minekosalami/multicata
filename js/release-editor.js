(async()=>{
 const el=id=>document.getElementById(id), form=el("release-form"), status=el("editor-status"), fields=form.elements;
 const me=await MC.viewer();if(!me){status.replaceChildren(MC.link("Sign in to create a release","account.html?next=release"));return;}
 const params=new URLSearchParams(location.search);
 let id=params.get("edit")||crypto.randomUUID(),revision=0,cover=null,songs=[],files={},draftRows=[],catalog=[],busy=false;
 const genres=["Alternative","Pop","Rap","Instrumental","Other"];
 fields.genre.add(new Option("Choose a genre",""));for(const genre of genres)fields.genre.add(new Option(genre,genre));
 const source=async request=>{const {data,error}=await request;if(error)throw error;return data;};
 async function cleanAbandoned(){
    const {data,error}=await supabaseClient.rpc("abandoned_release_files");if(error)return;
    for(const row of data||[]){const removed=await supabaseClient.storage.from(row.bucket).remove([row.path]);
        if(!removed.error)await supabaseClient.rpc("finish_release_cleanup",{bucket_name:row.bucket,object_path:row.path});}
 }
 const localFiles=(mode,payload)=>draftFiles(me.id,id,mode,payload);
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
    const available=catalog.filter(t=>!songs.some(s=>s.id===t.id)&&(!t.release_id||t.release_id===id));
    choices.replaceChildren();
    for(const track of available.filter(t=>t.title.toLowerCase().includes(query))){
        const label=MC.node("label"),box=MC.node("input");
        box.type="checkbox";box.checked=selected.has(track.id);
        box.onchange=()=>{
            if(box.checked)selected.add(track.id);else selected.delete(track.id);
            el("add-existing").disabled=!selected.size;
        };
        label.append(box,track.title);choices.append(label);
    }
    if(!choices.childElementCount)choices.append(MC.node("p",available.length?"No matching tracks.":"No published tracks available to add."));
    el("add-existing").disabled=!selected.size;
 }
 function render(){
    const box=el("songs");box.replaceChildren();
    el("classification").textContent=songs.length?songs.length+" tracks · "+(songs.length<3?"Single":songs.length<6?"EP":"Album"):"No songs yet";
    const pending=songs.filter(song=>!song.audio_path&&!song.existing&&files[song.id]);
    const bytes=pending.reduce((sum,song)=>sum+files[song.id].size,0);
    el("recording-total").textContent=pending.length?fileSize(bytes)+" to upload across "+pending.length+(pending.length===1?" track.":" tracks."):"";
    el("remove-cover").hidden=!cover&&!files.cover;
    for(const [i,song] of songs.entries()){
        const row=MC.node("fieldset");row.append(MC.node("legend","Song "+(i+1)));
        for(const [key,label,max] of [["title","Track title",150],["description","Track description",2000],["credits","Credits",1000]]){
            const wrap=MC.node("label",label),input=MC.node(key==="title"?"input":"textarea");input.maxLength=max;input.value=song[key]||"";input.oninput=()=>song[key]=input.value;wrap.append(input);row.append(wrap);
        }
        if(song.existing||song.audio_path)row.append(MC.node("small","Recording attached"));
        else {const label=MC.node("label",files[song.id]?files[song.id].name+" · "+fileSize(files[song.id].size):"Choose audio"),input=MC.node("input");input.type="file";input.accept=fields.files.accept;
            input.onchange=()=>{const [file]=selectFiles(input.files);input.value="";if(file){files[song.id]=file;song.title||=file.name.replace(/\.[^.]+$/,"");render();}};label.append(input);row.append(label);}
        for(const [text,step] of [["Move up",-1],["Move down",1]]){const b=MC.button(text,()=>{[songs[i],songs[i+step]]=[songs[i+step],songs[i]];render();});b.disabled=!songs[i+step];row.append(b);}
        row.append(MC.button("Remove song",async()=>{if((song.title||files[song.id]||song.existing)&&!await communityDialog("Remove this song from the release?","Remove song"))return;songs.splice(i,1);delete files[song.id];render();}));
        box.append(row);
    }
    renderSources();
 }
 function data(){return {title:fields.title.value.trim(),description:fields.description.value,genre:fields.genre.value,cover,pendingCover:Boolean(files.cover),revision,songs};}
 async function saveDraft(saveFiles=true){
    if(saveFiles)await localFiles("put",files);
    const result=await supabaseClient.from("creator_drafts").select("id").eq("id",id).maybeSingle();if(result.error)throw result.error;
    const table=supabaseClient.from("creator_drafts");await source(result.data?table.update({content:data(),updated_at:new Date().toISOString()}).eq("id",id):table.insert({id,kind:"release",content:data()}));await refreshDrafts();
 }
 async function refreshDrafts(){draftRows=await source(supabaseClient.from("creator_drafts").select("id,content").eq("kind","release").eq("owner",me.id).order("updated_at",{ascending:false}));
    el("drafts").replaceChildren(new Option("Choose a draft",""));for(const d of draftRows)el("drafts").add(new Option(d.content.title||"Untitled draft",d.id));}
 function populate(x){fields.title.value=x.title||"";fields.description.value=x.description||"";fields.genre.value=x.genre||"";cover=x.cover||null;revision=x.revision||0;songs=x.songs||[];fields.art.value="";render();}
 function run(task){return async event=>{event?.preventDefault();if(busy)return;busy=true;form.inert=true;el("drafts").disabled=true;
    try{await task();}catch(e){status.textContent=e.message||"Could not save. Please try again.";}finally{busy=false;form.inert=false;el("drafts").disabled=false;}};}
 fields.art.onchange=()=>{
    if(fields.art.files[0])files.cover=fields.art.files[0];
    el("remove-cover").hidden=!cover&&!files.cover;
 };
 el("remove-cover").onclick=()=>{
    cover=null;delete files.cover;fields.art.value="";
    el("remove-cover").hidden=true;fields.art.focus();
    status.textContent="Cover removed from this draft.";
 };
 fields.files.onchange=()=>{for(const f of selectFiles(fields.files.files)){const s=blank();s.title=f.name.replace(/\.[^.]+$/,"");songs.push(s);files[s.id]=f;}fields.files.value="";render();};
 el("blank").onclick=()=>{songs.push(blank());render();};el("track-filter").oninput=renderSources;
 el("add-existing").onclick=()=>{
    for(const track of catalog)if(selected.has(track.id))songs.push({...track,existing:true});
    selected.clear();el("existing-picker").open=false;render();
 };
 el("save-draft").onclick=run(async()=>{await saveDraft();status.textContent="Draft saved. Unpublished audio files stay on this device.";});
 el("drafts").onchange=run(async()=>{const d=draftRows.find(x=>x.id===el("drafts").value);if(!d)return;id=d.id;selected.clear();files=await localFiles("get")||{};populate(d.content);if(d.content.cover&&!d.content.pendingCover)delete files.cover;status.textContent="Draft opened.";});
 el("delete-draft").onclick=run(async()=>{if(!await communityDialog("Delete this release draft?","Delete draft"))return;await source(supabaseClient.from("creator_drafts").delete().eq("id",id));await localFiles("delete");navigate("release-editor.html");});
 form.onsubmit=run(async()=>{
    if(!fields.title.value.trim()||!fields.genre.value||!songs.length||songs.some(s=>!s.title.trim()||(!s.audio_path&&!s.existing&&!files[s.id])))throw Error("Enter the release title, genre and a title and recording for each song.");
    if(songs.length>100)throw Error("Choose up to 100 songs per release.");
    const ready=new Map();
    if(files.cover){
        try{await validateImage(files.cover);}
        catch(error){throw Error("Cover artwork: "+error.message);}
    }
    for(const [i,song] of songs.entries()){
        if(song.audio_path||song.existing)continue;
        status.textContent="Checking song "+(i+1)+" of "+songs.length+"…";
        try{
            const recording=await recordingUpload(files[song.id]);
            if(!Number.isFinite(recording.seconds)||recording.seconds<1)throw Error("Choose a readable recording at least one second long.");
            ready.set(song.id,recording);
        }catch(error){throw Error("Song "+(i+1)+" ("+song.title+"). "+error.message);}
    }
    await saveDraft();
    if(files.cover){
        const art=me.id+"/"+crypto.randomUUID()+(files.cover.type==="image/png"?".png":".jpg");
        status.textContent="Uploading cover artwork…";
        await MC.rpc("reserve_release_file",{target:id,bucket_name:"community-images",object_path:art});
        const {error}=await uploadPublicMedia("community-images",art,files.cover,{cacheControl:"86400",contentType:files.cover.type});
        if(error)throw Error(communityError(error,"Cover artwork could not be uploaded. Your draft is saved. Try again or remove the cover to publish the tracks."));
        cover=art;delete files.cover;await saveDraft(false);
    }
    for(const [i,s] of songs.entries()){
        const recording=ready.get(s.id);if(!recording)continue;
        const path=me.id+"/"+s.id+"."+recording.extension;
        await MC.rpc("reserve_release_file",{target:id,bucket_name:"creator-music",object_path:path});
        status.textContent="Uploading song "+(i+1)+" of "+songs.length+"…";
        const meter=el("upload-progress"),url=SUPABASE_URL+"/storage/v1/object/media-staging/"+stagedMediaPath("creator-music",path);
        meter.hidden=false;meter.value=0;songUploadProgress.set(url,f=>meter.value=f*100);
        try{const {error}=await uploadPublicMedia("creator-music",path,recording.body,{contentType:recording.mime,cacheControl:"86400"});
            if(error){const retry=await supabaseClient.functions.invoke("media-verify",{body:{bucket:"creator-music",path}});if(retry.error)throw Error(communityError(error,"Could not upload “"+s.title+"”. Your draft is saved. Try again."));}}
        finally{songUploadProgress.delete(url);meter.hidden=true;}
        s.audio_path=path;s.seconds=recording.seconds;delete files[s.id];await saveDraft(false);
    }
    await MC.rpc("publish_release",{target:id,expected:revision,details:{title:fields.title.value.trim(),genre:fields.genre.value,description:fields.description.value,cover},songs});
    await localFiles("delete");navigate("release.html?id="+id);
 });
 try{
    await cleanAbandoned();
    let batch;do{batch=await source(supabaseClient.from("tracks").select("*").eq("user_id",me.id).order("id").range(catalog.length,catalog.length+99));catalog.push(...batch);}while(batch.length===100);
    await refreshDrafts();
    if(params.has("song")){
       const t=catalog.find(x=>x.id===params.get("song"));if(!t||t.release_id)throw Error("Song unavailable.");
       fields.title.closest("label").firstChild.textContent="Song title";fields.title.value=t.title;fields.genre.value=t.genre||"";fields.description.value=t.description||"";
       const label=MC.node("label","Credits"),credits=MC.node("textarea");credits.maxLength=1000;credits.value=t.credits||"";label.append(credits);
       form.replaceChildren(fields.title.closest("label"),fields.description.closest("label"),fields.genre.closest("label"),label,MC.node("button","Save song"));el("drafts").closest("label").hidden=true;
       form.onsubmit=run(async()=>{await MC.rpc("edit_song",{target:t.id,new_title:fields.title.value,new_description:fields.description.value,new_genre:fields.genre.value,new_credits:credits.value});navigate("track.html?id="+t.id);});
    }else if(params.has("edit")){const r=await source(supabaseClient.from("releases").select("*").eq("id",id).eq("creator",me.id).single());populate({...r,songs:catalog.filter(t=>t.release_id===id).sort((a,b)=>a.position-b.position).map(t=>({...t,existing:true}))});}
    else render();
    if(params.has("edit")){
        const ungroup=MC.button("Ungroup release",run(async()=>{
            if(!await communityDialog("Remove this release page and keep every song published separately?","Ungroup release"))return;
            await MC.rpc("ungroup_release",{target:id,expected:revision});
            try{await localFiles("delete");}finally{navigate("profile.html?id="+me.id);}
        }));
        form.append(ungroup);
    }
    el("editor").hidden=false;status.textContent="";
 }catch(e){status.textContent=e.message||"Could not load editor.";}
})().catch(()=>{document.getElementById("editor-status").textContent="Could not open the release editor.";});
