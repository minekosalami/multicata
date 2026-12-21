(() => {
    const {node,link,button,rpc,recording}=MC;
    const idPattern=/^[0-9a-f-]{36}$/i;
    function read(key,fallback){
        try{return JSON.parse(localStorage.getItem(key))??fallback;}
        catch{return fallback;}
    }
    function save(key,value){
        try{localStorage.setItem(key,JSON.stringify(value));return true;}
        catch{return false;}
    }
    async function tracks(ids){
        const result=await Promise.all(ids.filter(id=>idPattern.test(id)).map(id=>
            rpc("music_page",{wanted:id}).then(rows=>rows[0])));
        return result.filter(Boolean);
    }
    function section(label){
        const details=node("details",null,"library-section");
        const layout=node("div",null,"library-content");
        details.append(node("summary",label),layout);
        return [details,layout];
    }
    window.setupMusicLibrary=(root,user)=>{
        const playKey="multicata-playlists:"+user.id;
        const recentKey="multicata-recent-tracks:"+user.id, historyPref="multicata-history-off:"+user.id;
        let playlists=read(playKey,[]);
        if(!Array.isArray(playlists))playlists=[];
        const [albums,albumList]=section("Saved albums");
        const [history,historyList]=section("Recently played");
        const [lists,listContent]=section("Personal playlists");
        const controls=node("div",null,"library-sections");
        controls.append(albums,history,lists);
        root.append(controls);

        let offset=0, loading=false;
        const more=button("Load more",loadAlbums);
        albums.append(more);more.hidden=true;
        async function loadAlbums(){
            if(loading)return;
            loading=true;more.disabled=true;
            try{
                const rows=await rpc("saved_albums",{start_at:offset});
                for(const row of rows.slice(0,16)){
                    const item=link("","release.html?id="+row.id);
                    item.className="release-card";
                    item.append(MC.artwork(row.cover&&publicMediaURL(supabaseClient,"community-images",row.cover)),
                        node("strong",row.title),node("small",row.song_count+" tracks"));
                    albumList.append(item);
                }
                offset+=Math.min(rows.length,16);
                more.hidden=rows.length<=16;
                if(!offset)albumList.append(link("Browse music","music.html"));
            }catch{more.hidden=false;more.textContent="Try again";}
            finally{loading=false;more.disabled=false;}
        }
        albums.ontoggle=()=>{if(albums.open&&!albumList.childElementCount)loadAlbums();};

        const historyRows=node("div",null,"record-list");
        const historyControls=node("div",null,"row-actions");
        const label=node("label","Listening history"), active=node("input");
        active.type="checkbox";active.checked=localStorage.getItem(historyPref)!=="1";
        active.onchange=()=>localStorage.setItem(historyPref,active.checked?"0":"1");
        label.prepend(active);
        const clear=button("Clear history",()=>{
            if(save(recentKey,[]))historyRows.replaceChildren();
        });
        historyControls.append(label,clear);
        historyList.append(historyControls,historyRows);
        history.ontoggle=async()=>{
            if(!history.open)return;
            try{
                const ids=read(recentKey,[]);
                const rows=await tracks(Array.isArray(ids)?ids.slice(0,20):[]);
                historyRows.replaceChildren(...rows.map(row=>recording(row)));
            }catch{historyRows.textContent="Music list unavailable.";}
        };

        const chooser=node("select"),labelList=node("label","Playlist"),titleLabel=node("label","Playlist name"),title=node("input");
        title.maxLength=80;titleLabel.append(title);labelList.append(chooser);
        const message=MC.feedback(),songs=node("ol");
        const picker=node("dialog",null,"playlist-picker");
        const pickerTitle=node("h2","Add to playlist"),pickerLabel=node("label","Playlist"),target=node("select");
        pickerTitle.id="playlist-picker-title";picker.setAttribute("aria-labelledby",pickerTitle.id);
        pickerLabel.append(target);
        const pickerStatus=MC.feedback();
        let pendingSong, pendingStatus, addAfterCreate=false;
        function addSong(list,row,status){
            if(list.songs.some(song=>song.id===row.id)){
                status.textContent="Already in "+list.name+".";
                return false;
            }
            if(list.songs.length>=100){status.textContent="This playlist has 100 songs.";return false;}
            list.songs.push({id:row.id,title:row.title});
            if(!save(playKey,playlists)){
                list.songs.pop();status.textContent="Could not save.";return false;
            }
            status.textContent="Added to "+list.name+".";
            renderLists(list.id);
            return true;
        }
        const addToSelected=button("Add",()=>{
            const list=playlists.find(candidate=>candidate.id===target.value);
            if(list&&addSong(list,pendingSong,pendingStatus))picker.close();
            else if(list)pickerStatus.textContent=pendingStatus.textContent;
        });
        addToSelected.disabled=true;
        target.onchange=()=>{addToSelected.disabled=!target.value;pickerStatus.textContent="";};
        picker.append(pickerTitle,pickerLabel,addToSelected,button("Cancel",()=>picker.close()),pickerStatus);
        root.append(picker);
        const create=button("Create playlist",()=>{
            const name=title.value.trim();
            if(!name||playlists.length>=30)return;
            const list={id:crypto.randomUUID(),name,songs:[]};
            playlists.push(list);
            if(!save(playKey,playlists)){playlists.pop();message.textContent="Could not save.";return;}
            title.value="";renderLists(list.id);
            if(addAfterCreate&&pendingSong){
                addSong(list,pendingSong,message);
                addAfterCreate=false;
                pendingSong=null;
            }
        });
        const play=button("Play All",async()=>{
            const playlist=activeList();
            if(!playlist?.songs.length)return;
            play.disabled=true;
            try{
                const rows=await tracks(playlist.songs.map(song=>song.id));
                if(rows.length)window.multiCataPlayer.playCollection(rows.map(MC.media));
            }catch{message.textContent="Music list unavailable.";}
            finally{play.disabled=false;}
        });
        const remove=button("Delete playlist",async()=>{
            const playlist=activeList();
            if(!playlist||!await communityDialog("Delete playlist","Delete playlist"))return;
            const remaining=playlists.filter(list=>list!==playlist);
            if(save(playKey,remaining)){playlists=remaining;renderLists();}
        });
        listContent.append(titleLabel,create,labelList,songs,play,remove,message);
        const activeList=()=>playlists.find(list=>list.id===chooser.value);
        function renderSongs(){
            const playlist=activeList();
            play.disabled=!playlist?.songs.length;
            remove.disabled=!playlist;
            songs.replaceChildren();
            (playlist?.songs||[]).forEach((song,index)=>{
                const item=node("li");
                const erase=button("Remove song",()=>{
                    const old=playlist.songs.splice(index,1);
                    if(!save(playKey,playlists))playlist.songs.splice(index,0,...old);
                    renderSongs();
                });
                const earlier=button("Move up",()=>{
                    const preceding=playlist.songs[index-1];
                    playlist.songs.splice(index-1,2,song,preceding);
                    if(!save(playKey,playlists))playlist.songs.splice(index-1,2,preceding,song);
                    renderSongs();
                });
                earlier.disabled=index===0;
                item.append(link(song.title,MC.track(song.id)),earlier,erase);songs.append(item);
            });
        }
        function renderLists(id){
            chooser.replaceChildren(...playlists.map(list=>new Option(list.name,list.id)));
            if(id)chooser.value=id;
            renderSongs();
        }
        chooser.onchange=renderSongs;
        renderLists();
        window.musicPlaylistAction=(item,row)=>{
            const result=MC.feedback();
            const add=button("Add to playlist",()=>{
                pendingSong=row;pendingStatus=result;addAfterCreate=false;
                if(!playlists.length){
                    addAfterCreate=true;
                    lists.open=true;
                    message.textContent="Create a playlist for “"+row.title+"”.";
                    title.focus();return;
                }
                if(playlists.length===1){addSong(playlists[0],row,result);return;}
                target.replaceChildren(new Option("Choose a playlist",""),...playlists.map(list=>new Option(list.name,list.id)));
                pickerStatus.textContent="";
                addToSelected.disabled=true;
                picker.showModal();
                target.focus();
            });
            add.className="playlist-add";
            item.querySelector(".row-actions").append(add);
            item.append(result);
        };
    };
})();
