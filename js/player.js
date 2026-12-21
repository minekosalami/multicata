(() => {
    const nav = document.querySelector(".site-nav");
    const defaultName="GrassCats Pop", defaultArtist="LLiosette";
    const defaultTitle = defaultName+" · "+defaultArtist+" (Unmixed & Unmastered)";
    const source = new URL("../audio/GrassCatsPopM.mp3", document.currentScript.src);
    const bundledId="00000000-0000-4000-8000-000000000041";
    let trackId=bundledId;
    let host;
    try { host = parent !== window && parent.multiCataPlayer; } catch { /* External embed. */ }

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "player-toggle";
    toggle.textContent = "Player ▾";
    toggle.setAttribute("aria-expanded", "false");
    (document.querySelector(".site-masthead")||nav)?.append(toggle);

    let frame, panel, audio, caption, artwork, trackLink, artKey, releaseId, library, playerSkeleton, playButton;
    let detailsRequested;
    let focusToggle, focusBar, normalTransport, speedControl, media, focusTitle, focusArtist, focusTools, playerFooter;
    let focused=false, trackName=defaultName, artistName=defaultArtist;
    let artSource,focusShimmer;
    let mini, miniTitle, miniPlay, miniMeter, miniArtwork;
    const compactPlayer=matchMedia("(max-width: 850px)");
    let finishArrival;
    const scriptBase = document.currentScript.src;
    let radio, radioReady;
    async function getRadio() {
        const {radioEnabled}=await import(new URL("radio-availability.js", scriptBase));
        if (!radioEnabled) throw new Error("Radio disabled.");
        if (!radioReady) radioReady = import(new URL("radio-host.js", scriptBase)).then(async module => {
            radio = await module.station(scriptBase, () => {
                setup();
                audio.pause();
                started = true;
                show(false);
                channel?.postMessage("playing");
            });
            return radio;
        }).catch(error => { radioReady = null; throw error; });
        return radioReady;
    }
    let started = false;
    let speed = 1;
    const soundPrefs = {level:true, trim:true};
    try {
        const saved=JSON.parse(localStorage.getItem("multicata-playback-options"));
        for (const key of Object.keys(soundPrefs)) if (typeof saved?.[key]==="boolean") soundPrefs[key]=saved[key];
    } catch { /* Default playback options apply. */ }
    let context, analyser, gain, limiter, samples, monitor, gainTarget=1;
    let visualBins, lastVisualTrack;
    const visualBands=new Float32Array(24);
    const visualEdges=Array.from({length:visualBands.length+1},(_,i)=>35*Math.pow(215,i/visualBands.length));
    function visualSignal(){
        if(!analyser||context.state!=="running"||!audio||audio.paused||audio.ended||audio.seeking||
            audio.muted||!audio.volume||audio.readyState<3)return null;
        visualBins ??= new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(visualBins);
        const resolution=context.sampleRate/analyser.fftSize;
        const band=(low,high)=>{
            const start=Math.max(1,Math.ceil(low/resolution));
            const end=Math.min(visualBins.length,Math.ceil(high/resolution));
            let total=0;
            for(let i=start;i<end;i++)total+=visualBins[i];
            return total/Math.max(1,end-start)/255;
        };
        for(let i=0;i<visualBands.length;i++){
            const low=visualEdges[i], high=visualEdges[i+1];
            visualBands[i]=band(low,Math.max(low+resolution,high));
        }
        return {bass:band(27,140),middle:band(140,1800),treble:band(1800,8500),bands:visualBands};
    }
    function visualTrackChange(){
        if(lastVisualTrack===audio.src)return;
        lastVisualTrack=audio.src;
        window.mcMode?.effect("track");
        if(frame?.contentWindow)frame.contentWindow.mcMode?.effect("track");
    }
    let averageLevel=0, lastSignal, hasSignal, priorSample, samplingTrack;
    let listened=0, lastPosition, lastClock, streamSubmitted=false;

    function resetSamples() {
        lastSignal=priorSample=null;
    }
    function resetListening() {
        listened=0;
        streamSubmitted=false;
        averageLevel=0;
        hasSignal=false;
        resetSamples();
        lastPosition=lastClock=null;
        updateGain();
    }
    function updateGain() {
        if (!gain) return;
        const target=soundPrefs.level && averageLevel
            ? Math.max(.25,Math.min(1.6,.105/averageLevel)) : 1;
        if (Math.abs(gainTarget-target)<.015) return;
        gainTarget=target;
        gain.gain.setTargetAtTime(target,context.currentTime,.65);
    }
    function syncAudioOptions() {
        if (limiter) {
            limiter.threshold.value=soundPrefs.level?-1:0;
            limiter.ratio.value=soundPrefs.level?20:1;
        }
        updateGain();
        resetSamples();
    }
    function playAudio() {
        const AudioContextType=window.AudioContext || window.webkitAudioContext;
        if (!context && AudioContextType) {
            try {
                context=new AudioContextType();
                analyser=context.createAnalyser();
                analyser.fftSize=8192;
                analyser.smoothingTimeConstant=.48;
                samples=new Float32Array(analyser.fftSize);
                gain=context.createGain();
                limiter=context.createDynamicsCompressor();
                limiter.knee.value=0;
                limiter.attack.value=.003;
                limiter.release.value=.16;
                context.createMediaElementSource(audio).connect(analyser);
                analyser.connect(gain).connect(limiter).connect(context.destination);
                syncAudioOptions();
            } catch { /* Leave native playback available if processing cannot be set up. */ }
        }
        if (context?.state==="suspended") context.resume().catch(()=>{});
        return audio.play();
    }
    function inspectSignal() {
        if (!analyser || context.state!=="running" || audio.paused || audio.seeking ||
            audio.muted || !audio.volume || audio.readyState<3) return;
        const position=audio.currentTime;
        if (samplingTrack!==audio.src) {
            samplingTrack=audio.src;
            resetSamples();
        }
        if (priorSample!=null && (position<=priorSample || position-priorSample>1)) {
            resetSamples();
            return;
        }
        priorSample=position;
        analyser.getFloatTimeDomainData(samples);
        let energy=0, peak=0;
        for (const sample of samples) {
            energy+=sample*sample;
            peak=Math.max(peak,Math.abs(sample));
        }
        const level=Math.sqrt(energy/samples.length);
        if (level>.004) {
            averageLevel=averageLevel ? averageLevel*.9+level*.1 : level;
            hasSignal=true;
            updateGain();
        }
        if (peak>.0004 || lastSignal==null) lastSignal=position;
        const remaining=audio.duration-position;
        if (soundPrefs.trim && hasSignal && nextTrack() && remaining>0 && remaining<=35 && position-lastSignal>=3)
            nextSong(true,true);
    }
    function observeListening() {
        const position=audio.currentTime, now=performance.now();
        if (!audio.paused && !audio.seeking && !audio.muted && audio.volume>0 && lastPosition!=null) {
            const advance=position-lastPosition, elapsed=(now-lastClock)/1000;
            if (advance>0 && advance<=elapsed*audio.playbackRate+.15) listened+=Math.min(advance/audio.playbackRate,elapsed);
        }
        lastPosition=position;
        lastClock=now;
        if (!trackId || streamSubmitted || !Number.isFinite(audio.duration) || audio.duration<=0 ||
            listened<Math.min(30,audio.duration/2)) return;
        streamSubmitted=true;
        const id=trackId;
        getCatalog().then(async client=>{
            const {data}=await client.auth.getSession();
            if (!data?.session) return;
            const result=await client.rpc("count_music_stream",{recording:id});
            const streams=result.data?.[0]?.streams;
            if (streams==null) return;
            for (const view of [window,frame?.contentWindow]) {
                if (view) view.dispatchEvent(new CustomEvent("musicstream",{detail:{id,streams}}));
            }
        }).catch(()=>{});
    }
    function slowDial() {
        const group = document.createElement("div");
        group.className = "slow-control";
        const dial = document.createElement("div");
        dial.className = "slow-dial";
        dial.tabIndex = 0;
        dial.setAttribute("role", "slider");
        dial.setAttribute("aria-label", "Playback speed");
        dial.setAttribute("aria-valuemin", "0.50");
        dial.setAttribute("aria-valuemax", "1.50");
        dial.title = "Turn to change speed and pitch. Arrow keys adjust by 0.01. Double-click to reset to 1.00×.";
        const label = document.createElement("strong");
        label.textContent = "SPEED";
        const value = document.createElement("output");
        value.setAttribute("aria-hidden", "true");
        function setSpeed(next) {
            speed = Math.max(.5, Math.min(1.5, Math.round(next * 100) / 100));
            audio.preservesPitch = false;
            if ("webkitPreservesPitch" in audio) audio.webkitPreservesPitch = false;
            if (audio.defaultPlaybackRate !== speed) audio.defaultPlaybackRate = speed;
            if (audio.playbackRate !== speed) audio.playbackRate = speed;
            value.textContent = speed.toFixed(2) + "×";
            dial.setAttribute("aria-valuenow", speed.toFixed(2));
            dial.setAttribute("aria-valuetext", value.textContent + " normal speed");
            dial.style.setProperty("--angle", ((speed - 1) * 270) + "deg");
        }
        function angle(e) {
            const r = dial.getBoundingClientRect();
            return Math.atan2(e.clientX - r.left - r.width/2, r.top + r.height/2 - e.clientY) * 180 / Math.PI;
        }
        let pointer = null, lastAngle, previousSpeed, moved, frame;
        function flush() { cancelAnimationFrame(frame); setSpeed(previousSpeed); }
        dial.onpointerdown = e => {
            if (pointer !== null || e.button !== 0) return;
            pointer = e.pointerId; lastAngle = angle(e); previousSpeed = speed; moved = false;
            dial.setPointerCapture(pointer); dial.focus({preventScroll:true});
        };
        dial.onpointermove = e => {
            if (pointer !== e.pointerId) return;
            const now = angle(e), delta = (now - lastAngle + 540) % 360 - 180;
            if (Math.abs(delta) < 1) return;
            moved = true; lastAngle = now;
            previousSpeed = Math.min(1.5, Math.max(.5, previousSpeed + delta / 270));
            cancelAnimationFrame(frame); frame = requestAnimationFrame(flush);
        };
        dial.onpointerup = e => {
            if (pointer !== e.pointerId) return;
            if (!moved) previousSpeed = 1 + Math.min(135, Math.max(-135, angle(e))) / 270;
            flush(); pointer = null; remember();
        };
        dial.onlostpointercapture = () => { pointer = null; };
        const reset = document.createElement("button");
        reset.type = "button";reset.textContent = "Reset";reset.className = "speed-reset";
        reset.setAttribute("aria-label","Reset playback speed");
        reset.onclick = dial.ondblclick = () => {setSpeed(1);remember();};
        dial.onkeydown = e => {
            const steps = {ArrowLeft:-.01, ArrowDown:-.01, ArrowRight:.01, ArrowUp:.01, PageUp:.05, PageDown:-.05};
            if (!(e.key in steps) && e.key !== "Home" && e.key !== "End") return;
            e.preventDefault(); setSpeed(e.key === "Home" ? .5 : e.key === "End" ? 1.5 : speed + steps[e.key]); remember();
        };
        setSpeed(speed);
        group.append(label,dial,value,reset);
        return group;
    }
    function mediaControls() {
        const controls = document.createElement("div");
        controls.className = "player-media-controls";
        playButton = document.createElement("button");
        playButton.type = "button";playButton.className = "player-play";
        const glyph = document.createElement("span");
        glyph.setAttribute("aria-hidden","true");playButton.append(glyph);
        playButton.onclick = () => {
            if (audio.paused) playAudio().catch(()=>{});
            else audio.pause();
        };
        const seek = document.createElement("input"), volume = document.createElement("input");
        seek.className = "player-seek";volume.className = "player-volume";
        seek.type = volume.type = "range";
        seek.min = volume.min = "0";seek.step = ".1";volume.step = ".01";volume.max = "1";
        seek.setAttribute("aria-label","Seek");volume.setAttribute("aria-label","Volume");
        const elapsed = document.createElement("span"), duration = document.createElement("span");
        const timeline = document.createElement("div"), times = document.createElement("div");
        timeline.className = "player-timeline";times.className = "player-times";
        elapsed.setAttribute("aria-hidden","true");duration.setAttribute("aria-hidden","true");
        times.append(elapsed,duration);timeline.append(seek,times);
        const format = seconds => {
            const total = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
            return Math.floor(total / 60) + ":" + String(total % 60).padStart(2,"0");
        };
        const time = () => {
            const end = Number.isFinite(audio.duration) ? audio.duration : 0;
            seek.disabled = !end;
            seek.max = end || "1";seek.value = end ? audio.currentTime : 0;
            seek.style.setProperty("--fill",(end ? audio.currentTime / end * 100 : 0) + "%");
            elapsed.textContent = format(audio.currentTime);
            duration.textContent = end ? format(end) : "–:––";
            seek.setAttribute("aria-valuetext",elapsed.textContent+" of "+duration.textContent);
        };
        seek.oninput = () => {audio.currentTime = Number(seek.value);time();};
        seek.onchange = remember;
        const mute = document.createElement("button");
        mute.type = "button";mute.className = "player-mute";
        mute.setAttribute("aria-label","Mute");
        mute.onclick = () => {audio.muted = !audio.muted;};
        volume.oninput = () => {audio.volume = Number(volume.value);audio.muted = false;};
        const sound = () => {
            const level = audio.muted ? 0 : audio.volume;
            mute.textContent = audio.muted ? "Muted" : "Sound";
            mute.setAttribute("aria-pressed",String(audio.muted));
            volume.value = level;volume.style.setProperty("--fill",(level * 100)+"%");
        };
        const playback = event => {
            const playing = !audio.paused && !audio.ended;
            glyph.textContent = playing ? "Ⅱ" : "▶";
            playButton.setAttribute("aria-label",playing ? "Pause playback" : "Play");
            if(event?.type==="play" && mcMotion.enabled())glyph.animate([{scale:.75},{scale:1}],{duration:140,easing:"ease-out"});
        };
        for(const event of ["loadedmetadata","durationchange","timeupdate","emptied","seeking"])audio.addEventListener(event,time);
        for(const event of ["play","pause","ended","emptied"])audio.addEventListener(event,playback);
        audio.addEventListener("volumechange",()=>{sound();remember();});
        time();sound();playback();
        const soundControls = document.createElement("div");
        soundControls.className = "player-sound";soundControls.append(mute,volume);
        controls.append(playButton,timeline,soundControls);
        return controls;
    }
    let previous=[], upcoming=[], releaseQueue=[], queueBox, queueLabel, queueItems, queueHint, queueUndo, prevButton, nextButton, nextLabel;
    let removedTrack;
    let suggestion, pendingSuggestions, catalogClient, advancing, followRelease=true, suggestionsChecked=false;
    let trackGeneration=0;
    const unavailable=new Set();
    const channel=(!host && "BroadcastChannel" in window) ? new BroadcastChannel("multicata-audio") : null;
    if(channel) channel.onmessage=()=>{if(audio && !audio.paused)audio.pause();radio?.power(false);};
    function validTrack(t) {
        if (!t || typeof t.title!=="string" || typeof t.src!=="string") return false;
        try {
            const url = new URL(t.src,source);
            return url.href===source.href || (url.origin==="https://ncmizvdipzjwiknslohn.supabase.co" && url.pathname.startsWith("/storage/v1/object/public/creator-music/"));
        } catch {return false;}
    }
    function current() {
        return {src:audio.src,title:caption.textContent,name:trackName,artist:artistName,id:trackId,art:artKey,release:releaseId};
    }
    function identifyTrack(id,src){
        return src===source.href?bundledId:/^[a-f0-9-]{36}$/i.test(id||"")?id:null;
    }
    function trackHref(id,release) {
        if (!identifyTrack(id)) return null;
        const album=identifyTrack(release);
        const url=new URL("../html/"+(album?"release":"track")+".html?id="+(album||id),scriptBase);
        if(release===undefined)url.searchParams.set("from","player");
        return url.href;
    }
    function linkCurrent() {
        const href=trackHref(trackId,releaseId);
        if (href) trackLink.href=href;
        else trackLink.removeAttribute("href");
    }
    function refreshPlayingDetails() {
        const generation=trackGeneration, id=trackId;
        const request=generation+":"+id;
        if (!id || detailsRequested===request) return;
        detailsRequested=request;
        getCatalog().then(async client=>{
            const {data}=await client.rpc("playback_details",{recordings:[id]});
            if (trackGeneration!==generation || trackId!==id || !data?.length) return;
            releaseId=data[0].release_id;
            setCaption(caption.textContent,data[0].cover||artKey,trackName,artistName);
            linkCurrent();
            updateMini();
            remember();
        }).catch(()=>{});
    }
    function nextTrack(){return releaseQueue[0] || upcoming[0] || suggestion;}
    function showNextTrack(){
        const next=nextTrack();
        const basis=!next?"":next===suggestion?(next.kind==="genre"?"Same genre":"Most-liked songs"):
            next===releaseQueue[0]?(next.release||next.kind==="release"?"From this release":"From this collection"):"Added to queue";
        const link=next && trackHref(next.id,next.release);
        if (link) {
            const title=document.createElement("a");
            title.href=link;
            title.textContent=next.title;
            nextLabel.replaceChildren("Up next: ",title,basis?" · "+basis:"");
        } else {
            nextLabel.textContent=next?"Up next: "+next.title+(basis?" · "+basis:""):pendingSuggestions?"Finding the next song…":"";
        }
        nextLabel.hidden=!nextLabel.textContent || (queueBox.open && Boolean(releaseQueue.length || upcoming.length));
        nextButton.disabled=!next && !pendingSuggestions;
    }
    async function getCatalog(){
        if(typeof supabaseClient!=="undefined")return supabaseClient;
        if(!catalogClient)catalogClient=(async()=>{
            for(const src of ["https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2",new URL("backend.js",scriptBase).href]){
                await new Promise((resolve,reject)=>{
                    const script=document.createElement("script");
                    script.src=src;script.onload=resolve;script.onerror=reject;document.head.append(script);
                });
            }
            return supabaseClient;
        })().catch(error=>{catalogClient=null;throw error;});
        return catalogClient;
    }
    function prepareNext(){
        if(pendingSuggestions || suggestionsChecked || (!followRelease && nextTrack()))return pendingSuggestions;
        const generation=trackGeneration, recording=trackId, continueRelease=followRelease;
        let addedReleaseTracks=false;
        pendingSuggestions=(async()=>{
            const client=await getCatalog();
            if(generation!==trackGeneration)return;
            let response=await client.rpc("playback_suggestions",{recording,continue_release:continueRelease});
            if(response.error){
                response=await client.rpc("music_page",{mode:"liked",start_at:0,take:10});
                if(response.error)throw response.error;
            }
            if(generation!==trackGeneration)return;
            const recordings=(response.data||[]).map(row=>({
                kind:row.kind||"popular",id:row.id,title:row.title+" · "+row.artist,name:row.title,artist:row.artist,art:row.art||null,
                src:row.id===bundledId?source.href:row.audio_path && client.storage.from("creator-music").getPublicUrl(row.audio_path).data.publicUrl
            })).filter(track=>validTrack(track)&&!unavailable.has(track.src));
            const remaining=recordings.filter(track=>track.kind==="release");
            addedReleaseTracks=remaining.length>0;
            releaseQueue.push(...remaining);
            const candidates=recordings.filter(track=>track.kind!=="release");
            const recent=new Set(previous.slice(-8).map(track=>track.src));
            const alternatives=candidates.filter(track=>track.id!==trackId && track.src!==audio.src);
            const matching=alternatives.filter(track=>track.kind==="genre");
            const pool=matching.length?matching:alternatives;
            suggestion=pool.find(track=>!recent.has(track.src)) || pool[0] || candidates[0];
            followRelease=false;suggestionsChecked=true;
        })().catch(()=>{}).finally(()=>{
            if(generation!==trackGeneration)return;
            pendingSuggestions=null;
            if(addedReleaseTracks)drawQueue();
            else showNextTrack();
            remember();
        });
        showNextTrack();
        return pendingSuggestions;
    }
    function resetNext(continueRelease){
        trackGeneration++;
        followRelease=continueRelease;
        suggestion=null;pendingSuggestions=null;suggestionsChecked=false;
    }
    function drawQueue(){
        if(!queueItems)return;
        const queued=[...releaseQueue,...upcoming];
        queueLabel.textContent="Queue · "+queued.length;
        queueItems.replaceChildren();
        queueHint.hidden=queued.length>0;
        queued.forEach((song,i)=>{
            const fromRelease=i<releaseQueue.length;
            const list=fromRelease?releaseQueue:upcoming;
            const index=fromRelease?i:i-releaseQueue.length;
            const item=document.createElement("li");
            const url=trackHref(song.id,song.release);
            const name=document.createElement(url?"a":"span");name.textContent=song.title;
            if(url)name.href=url;
            else name.tabIndex=-1;
            item.append(name);
            if(index>0){
                const earlier=document.createElement("button");earlier.textContent="Move up";
                earlier.setAttribute("aria-label","Move "+song.title+" earlier");
                earlier.dataset.moveEarlier="";
                earlier.onclick=()=>{
                    [list[index-1],list[index]]=[list[index],list[index-1]];
                    drawQueue();remember();
                    const moved=queueItems.children[i-1];
                    (moved.querySelector("[data-move-earlier]")||moved.firstElementChild).focus();
                };
                item.append(earlier);
            }
            const remove=document.createElement("button");
            remove.textContent="Remove";remove.setAttribute("aria-label","Remove "+song.title+" from queue");
            remove.onclick=()=>{
                removedTrack={list,index,song,following:list[index+1]};
                list.splice(index,1);drawQueue();remember();
                queueUndo.firstElementChild.textContent="Removed "+song.title+".";
                queueUndo.hidden=false;
                if(started)prepareNext();
                const next=queueItems.children[Math.min(i,queueItems.children.length-1)]?.lastElementChild || queueLabel;
                next.focus();
            };
            item.append(remove);queueItems.append(item);
        });
        prevButton.disabled=!previous.length && !started;
        showNextTrack();
    }
    function startSong(song) {
        resetNext(false);
        resetListening();
        const src=new URL(song.src,source).href;
        if(audio.src!==src)audio.src=src;
        audio.currentTime=0;
        trackId=identifyTrack(song.id,src);
        releaseId=song.release;
        linkCurrent();
        setCaption(song.title,song.art,song.name,song.artist);
        updateIndicator();
        drawQueue();prepareNext();playAudio().then(remember).catch(()=>{if(!audio.error)show(true);});
    }
    async function nextSong(automatic=false,trimmed=false){
        const generation=trackGeneration;
        if(advancing===generation)return;
        advancing=generation;
        try{
            if(followRelease || !nextTrack())await prepareNext();
            if(generation!==trackGeneration || radio?.tuned ||
                (trimmed && (audio.paused || audio.seeking)) ||
                (automatic && !trimmed && !audio.ended && !audio.error))return;
            const next=releaseQueue.shift() || upcoming.shift() || suggestion;
            if(!next)return;
            if(!audio.error)previous.push(current());
            startSong(next);
        }finally{if(advancing===generation)advancing=null;}
    }
    function queueTrail(origin){
        if(!origin?.isConnected || !mcMotion.enabled() || document.hidden)return;
        const from=origin.getBoundingClientRect(),to=activeToggle().getBoundingClientRect();
        const x=from.left+from.width/2,y=from.top+from.height/2;
        const dx=to.left+to.width/2-x,dy=to.top+to.height/2-y;
        if(!to.width || to.bottom<0 || to.top>innerHeight)return;
        const trail=document.createElement("div");
        trail.className="player-particle-trail queue-particle-trail";
        trail.setAttribute("aria-hidden","true");
        trail.style.left=x+"px";trail.style.top=y+"px";
        document.body.append(trail);
        const colors=window.mcMode?.colors(["#f64e94","#ff843c","#ffcb38","#53d883","#34c8df","#7087ff","#ba62fa"]) || ["#f64e94","#ff843c","#ffcb38","#53d883","#34c8df","#7087ff","#ba62fa"];
        const mode=window.mcMode.settings;
        const count=mode.enabled&&mode.intensity==="overdrive"?39:colors.length;
        const animation=Array.from({length:count},(_,i)=>{
            const color=colors[i%colors.length];
            const dot=document.createElement("i");
            dot.style.setProperty("--particle",color);
            trail.append(dot);
            return dot.animate([
                {transform:"translate(0,0)",opacity:0},
                {transform:`translate(${dx*.47+(i-(count-1)/2)*(count>10?4:7)}px,${dy*.45-22}px)`,opacity:1},
                {transform:`translate(${dx}px,${dy}px) scale(.4)`,opacity:0}
            ],{duration:385,delay:i*12,fill:"both",easing:"ease-in-out"});
        });
        Promise.allSettled(animation.map(dot=>dot.finished)).then(()=>trail.remove());
    }
    function enqueue(song,origin){
        setup();upcoming.push(song);drawQueue();remember();
        queueTrail(origin);
        if(!panel.hidden && mcMotion.enabled())queueLabel.animate(
            [{backgroundColor:"#e3c7f3"},{backgroundColor:"transparent"}],
            {duration:320,easing:"ease-out"}
        );
    }
    function playCollection(songs){
        if(!songs.length)return;
        setup();releaseQueue=songs.slice(1);startSong(songs[0]);show(true);
    }
    function activeToggle() {
        return frame?.contentDocument?.querySelector(".player-toggle") || toggle;
    }
    function fitPlayer() {
        if (!panel || panel.hidden) return;
        const header = activeToggle().closest("header");
        const top = Math.max(0, header?.getBoundingClientRect().bottom || 0);
        panel.style.setProperty("--player-top", top + "px");
    }
    function reflectFocusInPage(){
        frame?.contentDocument?.documentElement?.toggleAttribute("data-player-obscured",focused);
    }
    function shimmerFocus(open,oldBounds){
        focusShimmer?.remove();
        if(!mcMotion.enabled()||document.hidden)return;
        const shimmer=document.createElement("div");
        shimmer.className="player-focus-shimmer";
        shimmer.setAttribute("aria-hidden","true");
        panel.append(shimmer);
        focusShimmer=shimmer;
        const distance=Math.max(innerWidth*1.2,650);
        const direction=open?-1:1;
        const ribbons=Array.from({length:3},(_,i)=>{
            const ribbon=document.createElement("span");
            shimmer.append(ribbon);
            return ribbon.animate([
                {transform:"translate(-50%,-50%) translateX("+(-distance*direction)+"px) rotate(19deg)",opacity:0},
                {opacity:i===0?.54:.34,offset:.35},
                {opacity:i===0?.4:.23,offset:.67},
                {transform:"translate(-50%,-50%) translateX("+(distance*direction)+"px) rotate(19deg)",opacity:0}
            ],{duration:565,delay:i*46,fill:"both",easing:"cubic-bezier(.25,.7,.4,1)"});
        });
        Promise.allSettled(ribbons.map(animation=>animation.finished)).then(()=>{
            shimmer.remove();
            if(focusShimmer===shimmer)focusShimmer=null;
        });
        if(oldBounds){
            const bounds=trackLink.getBoundingClientRect();
            const room=Math.max(0,Math.min(110,bounds.left,innerWidth-bounds.right));
            const shift=Math.max(-room,Math.min(room,oldBounds.left-bounds.left));
            trackLink.animate([{translate:shift+"px 0",opacity:.72},{translate:"0 0",opacity:1}],
                {duration:310,easing:"ease-out"});
        }
    }
    function setFocused(on,{animate=false}={}){
        if(on===focused)return;
        finishArrival?.();
        const oldBounds=animate?focusTitle.closest(".player-track-link").getBoundingClientRect():null;
        focused=on;
        panel.toggleAttribute("data-focused",on);
        document.body.toggleAttribute("data-player-focus",on);
        reflectFocusInPage();
        focusToggle.textContent=on?"→":"←";
        const label=on?"Return to site":"Open centered player";
        focusToggle.setAttribute("aria-label",label);
        focusToggle.title=label;
        focusToggle.setAttribute("aria-pressed",String(on));
        if(on){
            panel.setAttribute("role","dialog");
            panel.setAttribute("aria-modal","true");
            prevButton.textContent="⏮";
            nextButton.textContent="⏭";
            focusBar.append(prevButton,playButton,nextButton,speedControl);
            focusTools.append(nextLabel,queueBox,playerFooter);
            focusTools.open=false;
            focusTools.hidden=false;
            focusBar.hidden=false;
            panel.scrollTop=0;
        }else{
            panel.removeAttribute("role");
            panel.removeAttribute("aria-modal");
            prevButton.textContent="Previous";
            nextButton.textContent="Next";
            media.prepend(playButton);
            normalTransport.append(prevButton,nextButton,speedControl);
            focusTools.before(nextLabel,queueBox,playerFooter);
            focusTools.hidden=true;
            focusBar.hidden=true;
            fitPlayer();
        }
        window.dispatchEvent(new Event("cmodepanelchange"));
        if(animate)shimmerFocus(on,oldBounds);
        else{focusShimmer?.remove();focusShimmer=null;}
    }
    function makeFocusToggle(){
        const button=document.createElement("button");
        button.type="button";
        button.className="player-focus-toggle";
        button.textContent="←";
        button.title="Open centered player";
        button.setAttribute("aria-label",button.title);
        button.setAttribute("aria-pressed","false");
        button.onclick=()=>{
            setFocused(!focused,{animate:true});
            button.focus({preventScroll:true});
        };
        return button;
    }
    function show(open) {
        finishArrival?.();
        if(!open&&focused)setFocused(false);
        panel.hidden = !open;
        updateMini();
        activeToggle().setAttribute("aria-expanded", String(open));
        window.dispatchEvent(new Event("cmodepanelchange"));
        if (open) {
            library.hidden = /\/(?:music|favorites)\.html$/.test(location.pathname);
            fitPlayer();
        }
    }
    function animateArrival() {
        if (document.hidden || typeof mcMotion === "undefined" || !mcMotion.enabled()) return false;
        const trigger = activeToggle();
        const from = trigger.getBoundingClientRect(), to = panel.getBoundingClientRect();
        if (!from.width || to.height < 24) return false;
        const offset = trigger.ownerDocument === document ? null : frame.getBoundingClientRect();
        const startX = from.left + from.width / 2 + (offset?.left || 0);
        const startY = from.top + from.height / 2 + (offset?.top || 0);
        const dx = to.left + to.width * .45 - startX;
        const dy = to.top + 5 - startY;
        const trail = document.createElement("div");
        trail.className = "player-particle-trail";
        trail.setAttribute("aria-hidden", "true");
        trail.style.left = startX + "px";
        trail.style.top = startY + "px";
        const focus = document.activeElement, triggerFocus = trigger.ownerDocument.activeElement;
        panel.scrollTop = 0;
        panel.inert = true;
        panel.setAttribute("aria-busy", "true");
        panel.setAttribute("data-opening","");
        playerSkeleton.hidden = false;
        document.body.append(trail);
        const particles = [];
        const lettering = [...panel.children].filter(node=>node!==playerSkeleton && !node.hidden)
            .map((node,index)=>node.animate([
                {opacity:0,transform:"translateY(4px)"},
                {opacity:.44,transform:"translateY(2px)",offset:.56},
                {opacity:1,transform:"translateY(0)"}
            ],{duration:380,delay:125+index*16,fill:"both",easing:"ease-out"}));
        const placeholder = playerSkeleton.animate([
            {opacity:1},{opacity:.7,offset:.42},{opacity:0}
        ],{duration:380,delay:115,fill:"both",easing:"ease-in-out"});
        const rise = Math.min(68, Math.max(12, startY - 10));
        const dip = 54 + dy * .25;
        const bow = Math.abs(dx) < 130 ? (startX < innerWidth / 2 ? 48 : -48) : 0;
        const palette = window.mcMode.colors(["#f64e94","#ff843c","#ffcb38","#53d883","#34c8df","#7087ff","#ba62fa"]);
        const mode=window.mcMode.settings;
        const count=mode.enabled&&mode.intensity==="overdrive"?70:28;
        for (let i = 0; i < count; i++) {
            const piece = document.createElement("i");
            piece.style.setProperty("--particle",palette[i % palette.length]);
            trail.append(piece);
            const spread = (i % 7 - 3) * (count>28?26:17);
            const lift = (i/count-.5)*(count>28?112:52);
            const path = Array.from({length:17}, (_, step) => {
                const t = step / 16;
                const envelope = Math.sin(Math.PI * t);
                const wave = Math.sin(2 * Math.PI * t);
                const x = dx * t + (bow + spread) * envelope;
                const y = Math.max(6 - startY, dy * t - wave * (wave >= 0 ? rise + dy * .24 : dip) + (spread * .5 + lift) * envelope);
                const direction = Math.atan2(
                    dy - 2 * Math.PI * Math.cos(2 * Math.PI * t) * (wave >= 0 ? rise + dy * .24 : dip) + Math.PI * Math.cos(Math.PI * t) * (spread * .5 + lift),
                    dx + Math.PI * Math.cos(Math.PI * t) * (bow + spread)
                );
                return {
                    transform:`translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${direction.toFixed(2)}rad) scale(${(.45 + envelope * .85).toFixed(2)})`,
                    opacity:Math.min(1,t * 10,(1 - t) * 11)
                };
            });
            particles.push(piece.animate(path, {duration:445, delay:i * (count>28?3:7), fill:"both"}));
        }
        let charge;
        function finish() {
            if (finishArrival !== finish) return;
            finishArrival = null;
            for (const particle of particles) particle.cancel();
            for (const animation of lettering) animation.cancel();
            placeholder.cancel();
            trail.remove();
            if(charge){
                charge.getAnimations({subtree:true}).forEach(animation=>animation.cancel());
                charge.remove();
            }
            playerSkeleton.hidden = true;
            panel.inert = false;
            panel.removeAttribute("aria-busy");
            panel.removeAttribute("data-opening");
        }
        finishArrival = finish;
        particles.at(-1).finished.then(() => {
            if(finishArrival !== finish)return;
            trail.remove();
            playerSkeleton.hidden = true;
            panel.inert = false;
            panel.removeAttribute("aria-busy");
            panel.removeAttribute("data-opening");
            for (const animation of lettering) animation.cancel();
            placeholder.cancel();
            if (document.activeElement === focus && trigger.ownerDocument.activeElement === triggerFocus) {
                playButton.focus({preventScroll:true});
            }
            if(!mcMotion.enabled() || document.hidden){finish();return;}
            charge = tracePlayer(to,palette,finish);
        }, () => {});
        return true;
    }
    function tracePlayer(bounds,palette,finish) {
        const trace = document.createElement("div");
        trace.className = "player-edge-trace";
        trace.setAttribute("aria-hidden","true");
        const width = Math.round(bounds.width) - 10, height = Math.round(bounds.height) - 10;
        trace.style.left = bounds.left + 5 + "px";
        trace.style.top = bounds.top + 5 + "px";
        trace.style.width = width + "px";
        trace.style.height = height + "px";
        const start = Math.round(bounds.width * .45) - 5, r = 9;
        const path = `path("M ${start} 0 H ${width-r} Q ${width} 0 ${width} ${r} V ${height-r} Q ${width} ${height} ${width-r} ${height} H ${r} Q 0 ${height} 0 ${height-r} V ${r} Q 0 0 ${r} 0 H ${start}")`;
        const halo = document.createElement("span");
        halo.className = "player-edge-charge";
        halo.style.setProperty("--charge-origin",start+"px");
        trace.append(halo);
        const impact = document.createElement("div");
        impact.className = "player-edge-impact";
        impact.style.left = start+"px";
        const ring = document.createElement("span");
        ring.className = "player-impact-ring";
        impact.append(ring);
        trace.append(impact);
        document.body.append(trace);
        halo.animate([{opacity:0},{opacity:1,offset:.16},{opacity:.27,offset:.55},{opacity:0}],
            {duration:740,fill:"both",easing:"ease-out"});
        ring.animate([
            {opacity:0,scale:.35},{opacity:.9,scale:.8,offset:.24},{opacity:0,scale:2.15}
        ],{duration:350,fill:"both",easing:"ease-out"});
        const mode=window.mcMode.settings;
        const overdrive=mode.enabled&&mode.intensity==="overdrive";
        const sparkCount=overdrive?32:14, traceCount=overdrive?58:26;
        for(let i=0;i<sparkCount;i++){
            const spark = document.createElement("b");
            spark.style.setProperty("--particle",palette[i%palette.length]);
            impact.append(spark);
            const angle = Math.PI * 2 * i / sparkCount - .35;
            const distance = (overdrive?45:30) + i % 5 * 7;
            spark.animate([
                {translate:"0 0",opacity:0,scale:.3},
                {opacity:1,scale:1,offset:.21},
                {translate:`${Math.cos(angle)*distance}px ${Math.sin(angle)*distance}px`,opacity:0,scale:.25}
            ],{duration:330,delay:(i%3)*12,fill:"both",easing:"ease-out"});
        }
        let last;
        for(let i=0;i<traceCount;i++){
            const spark = document.createElement("i");
            spark.style.offsetPath = path;
            spark.style.setProperty("--particle",palette[i%palette.length]);
            trace.append(spark);
            const clockwise = i%2===0;
            last = spark.animate([
                {offsetDistance:clockwise?"0%":"100%",opacity:0},
                {offsetDistance:clockwise?"9%":"91%",opacity:1,offset:.09},
                {offsetDistance:clockwise?"92%":"8%",opacity:.9,offset:.92},
                {offsetDistance:clockwise?"100%":"0%",opacity:0}
            ],{duration:565,delay:70+Math.floor(i/2)*(overdrive?4:8),fill:"both"});
        }
        last.finished.then(finish,()=>{});
        return trace;
    }
    function closePanel(restoreFocus=true) {
        if (!panel || panel.hidden) return;
        if(focused&&restoreFocus){
            setFocused(false,{animate:true});
            focusToggle.focus({preventScroll:true});
            return;
        }
        show(false);
        if(restoreFocus)activeToggle().focus();
    }
    function remember() {
        if (!audio) return;
        try {
            sessionStorage.setItem("multicata-listening", JSON.stringify({
                ...current(),time:audio.currentTime,speed,volume:audio.volume,muted:audio.muted,previous,upcoming,releaseQueue,followRelease
            }));
        } catch { /* Storage can be disabled by the browser. */ }
    }
    function restore() {
        try {
            const saved = JSON.parse(sessionStorage.getItem("multicata-listening"));
            if (!saved) return;
            const url = new URL(saved.src);
            const uploaded = url.origin === "https://ncmizvdipzjwiknslohn.supabase.co"
                && url.pathname.startsWith("/storage/v1/object/public/creator-music/");
            if (url.href !== source.href && !uploaded) return;
            if (typeof saved.title !== "string" || !Number.isFinite(saved.time)) return;
            previous=Array.isArray(saved.previous)?saved.previous.filter(validTrack):[];
            upcoming=Array.isArray(saved.upcoming)?saved.upcoming.filter(validTrack):[];
            releaseQueue=Array.isArray(saved.releaseQueue)?saved.releaseQueue.filter(validTrack):[];
            followRelease=saved.followRelease ?? !releaseQueue.length;
            if (Number.isFinite(saved.speed)) speed = Math.max(.5, Math.min(1.5, saved.speed));
            if (Number.isFinite(saved.volume)) audio.volume = Math.max(0, Math.min(1, saved.volume));
            audio.muted = saved.muted === true;
            audio.src = url.href;
            trackId=identifyTrack(saved.id,url.href);
            releaseId=saved.release;
            linkCurrent();
            setCaption(saved.title,saved.art,saved.name,saved.artist);
            audio.currentTime = Math.max(0,saved.time);
        } catch { /* Start with the featured track if the session expired. */ }
    }
    function updateMini() {
        if(!mini)return;
        const visible=compactPlayer.matches && started && panel.hidden && !radio?.tuned;
        mini.hidden=!visible;
        document.body.classList.toggle("has-mini-player",visible);
        frame?.contentDocument?.body?.classList.toggle("has-mini-player",visible);
        if(!visible)return;
        miniTitle.textContent=caption.textContent;
        miniTitle.href=trackLink.href;
        miniPlay.textContent=audio.paused?"▶":"❚❚";
        miniPlay.setAttribute("aria-label",audio.paused?"Play":"Pause");
        miniMeter.value=Number.isFinite(audio.duration)&&audio.duration>0?audio.currentTime/audio.duration:0;
        if(miniArtwork.dataset.key!==(artSource||"")){
            miniArtwork.dataset.key=artSource||"";
            miniArtwork.replaceChildren(...Array.from(artwork.children,image=>image.cloneNode()));
        }
    }
    function miniButton(label,text,action){
        const button=document.createElement("button");
        button.type="button";
        button.setAttribute("aria-label",label);
        button.textContent=text;
        button.onclick=action;
        return button;
    }
    function createMini(){
        mini=document.createElement("aside");
        mini.className="mini-player";
        mini.hidden=true;
        mini.setAttribute("aria-label","Music player");
        miniArtwork=document.createElement("span");
        miniArtwork.className="mini-artwork";
        miniTitle=document.createElement("a");
        miniPlay=miniButton("Pause","❚❚",()=>audio.paused?playAudio():audio.pause());
        const next=miniButton("Next","⏭",()=>nextSong());
        const expand=miniButton("Open player controls","⌃",()=>openPlayer(false));
        miniMeter=document.createElement("progress");
        miniMeter.max=1;miniMeter.setAttribute("aria-label","Track progress");
        mini.append(miniArtwork,miniTitle,miniPlay,next,expand,miniMeter);
        document.body.append(mini);
        compactPlayer.addEventListener("change",updateMini);
    }
    async function saveListen(){
        const id=trackId;
        if(!id)return;
        try {
            const {data:{session}}=await (await getCatalog()).auth.getSession();
            const owner=session?.user?.id;
            if(!owner || localStorage.getItem("multicata-history-off:"+owner)==="1")return;
            const key="multicata-recent-tracks:"+owner;
            const saved=JSON.parse(localStorage.getItem(key)||"[]");
            localStorage.setItem(key,JSON.stringify([id,...saved.filter(track=>track!==id)].slice(0,50)));
        } catch { /* Listening works with storage disabled. */ }
    }
    function updateIndicator() {
        updateMini();
        const button = frame?.contentDocument?.querySelector(".player-toggle") || toggle;
        button.dataset.playing = String(!audio.error && !audio.paused);
        button.title = caption.textContent;
        window.dispatchEvent(new Event("recordplayback"));
        frame?.contentWindow?.dispatchEvent(new Event("recordplayback"));
    }
    function setCaption(title,art,name,artist) {
        if (typeof mcMotion==="undefined") caption.textContent=title;
        else mcMotion.status(caption,title);
        const split=title.lastIndexOf(" · ");
        trackName=typeof name==="string"?name:split<0?title:title.slice(0,split);
        artistName=typeof artist==="string"?artist:split<0?"":title.slice(split+3);
        focusTitle.textContent=trackName;
        focusArtist.textContent=artistName;
        focusArtist.hidden=!artistName;
        if(miniTitle)miniTitle.textContent=title;
        const key=typeof art==="string" && /^[0-9a-z_-]+\/[0-9a-z_.-]+$/i.test(art)?art:null;
        const nextArt=key?"https://ncmizvdipzjwiknslohn.supabase.co/storage/v1/object/public/community-images/"+key:
            trackId===bundledId?new URL("../landingimages/mc0.4.1.png",scriptBase).href:null;
        artKey=key;
        if(nextArt===artSource)return;
        artSource=nextArt;
        artwork.replaceChildren();
        if(!artSource){updateMini();return;}
        const image=document.createElement("img");
        image.alt="";image.width=54;image.height=54;
        image.onload=()=>{
            if(image.isConnected && typeof mcMotion!=="undefined" && mcMotion.enabled())
                image.animate([{opacity:0},{opacity:1}],{duration:160});
        };
        image.onerror=()=>image.remove();
        image.src=artSource;
        artwork.append(image);
        updateMini();
    }
    function setup() {
        if (panel) return;
        panel = document.createElement("section");
        panel.className = "player-panel";
        panel.id = "music-player";
        toggle.setAttribute("aria-controls", panel.id);
        panel.setAttribute("aria-label", "Music player");
        caption = document.createElement("span");
        caption.className = "player-caption";
        artwork = document.createElement("span");
        artwork.className = "player-artwork";
        trackLink = document.createElement("a");
        trackLink.className = "player-track-link";
        const focusMetadata=document.createElement("span");
        focusMetadata.className="player-focus-metadata";
        focusTitle=document.createElement("strong");
        focusTitle.className="player-focus-title";
        focusArtist=document.createElement("span");
        focusArtist.className="player-focus-artist";
        focusMetadata.append(focusTitle,focusArtist);
        trackLink.append(artwork,caption,focusMetadata);
        linkCurrent();
        const nowPlaying = document.createElement("div");
        nowPlaying.className = "player-now-playing";
        setCaption(defaultTitle,null,trackName,artistName);
        audio = document.createElement("audio");
        audio.hidden = true;
        audio.preload = "none";
        if (window.AudioContext || window.webkitAudioContext) audio.crossOrigin="anonymous";
        audio.src = source.href;
        restore();
        media = mediaControls();
        focusBar=document.createElement("div");
        focusBar.className="player-focus-transport";
        focusBar.hidden=true;
        media.querySelector(".player-timeline").after(focusBar);
        const controls=document.createElement("div");
        controls.className="player-sticky-controls";
        audio.addEventListener("play", () => {
            radio?.power(false);
            started=true;
            channel?.postMessage("playing");
            updateIndicator();drawQueue();prepareNext();remember();
            refreshPlayingDetails();
            saveListen();
        });
        audio.addEventListener("playing",()=>{
            visualTrackChange();
            resetSamples();
            clearInterval(monitor);
            monitor=setInterval(inspectSignal,200);
        });
        for (const event of ["pause","waiting","ended","emptied","error"]) audio.addEventListener(event,()=>{
            clearInterval(monitor);
            resetSamples();
            lastPosition=lastClock=null;
        });
        audio.addEventListener("seeking",()=>{
            resetSamples();
            lastPosition=lastClock=null;
        });
        audio.addEventListener("volumechange",()=>{resetSamples();lastPosition=lastClock=null;});
        audio.addEventListener("timeupdate",()=>{
            observeListening();
            if(mini&&!mini.hidden)miniMeter.value=Number.isFinite(audio.duration)&&audio.duration>0?audio.currentTime/audio.duration:0;
        });
        audio.addEventListener("pause", () => { updateIndicator(); remember(); });
        audio.addEventListener("ended",()=>nextSong(true));
        window.addEventListener("pagehide", remember);
        audio.addEventListener("error", () => {
            unavailable.add(audio.src);
            caption.textContent = "Recording could not be loaded.";
            focusTitle.textContent = caption.textContent;
            updateIndicator();
            if(started || pendingSuggestions || nextTrack())nextSong(true);
        });
        const close = document.createElement("button");
        close.type="button";
        close.textContent = "×";
        close.className="player-close";
        close.setAttribute("aria-label","Close player controls");
        close.onclick = ()=>closePanel();
        focusToggle=makeFocusToggle();
        nowPlaying.append(trackLink,focusToggle,close);
        normalTransport=document.createElement("div");
        normalTransport.className="queue-transport";
        prevButton=document.createElement("button");prevButton.textContent="Previous";prevButton.setAttribute("aria-label","Previous");
        prevButton.onclick=()=>{
            if(previous.length){
                (releaseQueue.length?releaseQueue:upcoming).unshift(current());
                startSong(previous.pop());
            }
            else audio.currentTime=0;
        };
        nextButton=document.createElement("button");nextButton.textContent="Next";nextButton.setAttribute("aria-label","Next");nextButton.onclick=()=>nextSong();
        speedControl=slowDial();
        normalTransport.append(prevButton,nextButton,speedControl);
        nextLabel=document.createElement("p");nextLabel.className="player-up-next";
        queueBox=document.createElement("details");queueLabel=document.createElement("summary");queueItems=document.createElement("ol");
        queueBox.addEventListener("toggle",showNextTrack);
        queueHint=document.createElement("p");queueHint.className="empty-queue-note";
        const cat=document.createElement("img");
        cat.src=new URL("../images/mcata-cat.svg",scriptBase).href;
        cat.alt="";cat.loading="lazy";cat.width=36;cat.height=36;
        queueHint.append(cat,"Use Queue beside a track to add it here.");
        queueUndo=document.createElement("div");queueUndo.className="queue-undo";queueUndo.hidden=true;
        const removedNotice=document.createElement("span"),undo=document.createElement("button");
        removedNotice.setAttribute("role","status");undo.type="button";undo.textContent="Undo";
        undo.onclick=()=>{
            if(!removedTrack)return;
            const {list,index,song,following}=removedTrack;
            const target=list===releaseQueue || list===upcoming ? list : upcoming;
            const before=target.indexOf(following);
            target.splice(before<0?Math.min(index,target.length):before,0,song);
            removedTrack=null;queueUndo.hidden=true;drawQueue();remember();
            if(started)prepareNext();
            queueLabel.focus();
        };
        queueUndo.append(removedNotice,undo);
        queueBox.append(queueLabel,queueHint,queueItems,queueUndo);drawQueue();
        library=document.createElement("a");
        library.href=new URL("../html/favorites.html",source).href;
        library.textContent="Favorite Music";
        playerFooter=document.createElement("footer");
        const copy=document.createElement("button"),fallback=document.createElement("input");
        copy.type="button";copy.textContent="Copy time link";
        fallback.readOnly=true;fallback.hidden=true;fallback.setAttribute("aria-label","Track link at current time");
        copy.onclick=async()=>{
            if(!trackId){copy.textContent="Play a track from its page to share it";return;}
            const url=new URL("../html/track.html",scriptBase);
            url.searchParams.set("id",trackId);
            url.searchParams.set("t",Math.floor(audio.currentTime));
            try{await navigator.clipboard.writeText(url.href);mcMotion.status(copy,"Link copied");}
            catch{fallback.value=url.href;fallback.hidden=false;fallback.select();}
        };
        playerFooter.append(library,copy,fallback);
        focusTools=document.createElement("details");
        focusTools.className="player-focus-tools";
        focusTools.hidden=true;
        const toolsLabel=document.createElement("summary");
        toolsLabel.textContent="Queue and sharing";
        focusTools.append(toolsLabel);
        const options=document.createElement("details"), optionsTitle=document.createElement("summary");
        options.className="player-options";
        optionsTitle.textContent="Playback options";
        options.append(optionsTitle);
        for (const [key,label] of [["level","Balance volume between songs"],["trim","Skip long silent endings"]]) {
            const row=document.createElement("label"), check=document.createElement("input");
            check.type="checkbox";
            check.checked=soundPrefs[key];
            check.onchange=()=>{
                soundPrefs[key]=check.checked;
                syncAudioOptions();
                try { localStorage.setItem("multicata-playback-options",JSON.stringify(soundPrefs)); } catch {}
            };
            row.append(check,label);
            options.append(row);
        }
        playerSkeleton = document.createElement("div");
        playerSkeleton.className = "player-arrival-skeleton";
        playerSkeleton.setAttribute("aria-hidden", "true");
        playerSkeleton.hidden = true;
        for (let i = 0; i < 6; i++) playerSkeleton.append(document.createElement("span"));
        controls.append(nowPlaying,media);
        const meter=document.createElement("canvas");
        meter.className="c-mode-meter";
        meter.width=480;meter.height=82;
        meter.setAttribute("aria-hidden","true");
        panel.append(controls,audio,meter,normalTransport,nextLabel,queueBox,playerFooter,focusTools,options,playerSkeleton);
        document.body.append(panel);
        panel.hidden = true;
        createMini();
        window.addEventListener("resize",()=>{
            finishArrival?.();
            fitPlayer();
        });
    }
    // Keep the current page and any draft inputs intact until the listener navigates.
    function createFrame() {
        frame = document.createElement("iframe");
        frame.title = "Multi-Cata";
        frame.className = "player-page";
        frame.onload = () => {
            try {
                const page = frame.contentWindow.location;
                if (page.origin !== location.origin) return;
                const position=history.state?.readingPosition;
                history.replaceState(history.state, "", page.href);
                if(position>0){
                    const view=frame.contentWindow;
                    const restore=()=>view.scrollTo(0,position);
                    restore();
                    const observer=new ResizeObserver(()=>{restore();if(Math.abs(view.scrollY-position)<2)observer.disconnect();});
                    observer.observe(frame.contentDocument.body);
                    const stop=()=>observer.disconnect();
                    view.addEventListener("wheel",stop,{once:true});view.addEventListener("touchstart",stop,{once:true});
                    view.setTimeout(stop,2500);
                }
                document.title = frame.contentDocument.title;
                reflectFocusInPage();
                updateIndicator();
                show(!panel.hidden);
            } catch { /* External navigation. */ }
        };
        document.body.prepend(frame);
        for (const element of document.body.children) {
            if (element !== frame && element !== panel && element !== mini && element !== radio?.bar &&
                !element.classList.contains("c-mode-space")) element.hidden = true;
        }
        window.dispatchEvent(new Event("playerhost"));
    }
    function navigate(href) {
        if (!started) return false;
        history.replaceState({...history.state,readingPosition:frame?frame.contentWindow.scrollY:window.scrollY},"");
        if (!frame) createFrame();
        show(false);
        history.pushState(null, "", href);
        frame.contentWindow.location.replace(href);
        return true;
    }
    window.addEventListener("popstate", () => {
        if (frame && frame.contentWindow.location.href !== location.href) {
            frame.contentWindow.location.replace(location.href);
        }
    });
    function openPlayer(play, track) {
        if (!play && radio?.tuned) {
            navigate(new URL("../html/radio.html",scriptBase).href);
            return;
        }
        setup();
        show(play || panel.hidden);
        if (!panel.hidden && (play || !animateArrival())) {
            playButton.focus({preventScroll:true});
        }
        if (play) {
            const src = track?.src || source.href;
            if (audio.src !== new URL(src,source).href) {
                if(started) previous.push(current());
                releaseQueue=[];
                resetNext(true);
                resetListening();
                releaseId=undefined;
                audio.src=src;
                audio.currentTime=0;
            }
            trackId=identifyTrack(track?.id,audio.src);
            if (track?.release!==undefined) releaseId=track.release;
            linkCurrent();
            if(track)setCaption(track.title||defaultTitle,track.art,track.name,track.artist);
            else setCaption(defaultTitle,null,defaultName,defaultArtist);
            updateIndicator();
            if (audio.readyState && audio.currentTime >= audio.duration) {
                audio.currentTime = 0;
                resetListening();
            }
            if(Number.isFinite(track?.startTime) && track.startTime>0){
                const target=audio.src;
                const seek=()=>{
                    if(audio.src===target && Number.isFinite(audio.duration))
                        audio.currentTime=Math.min(track.startTime,Math.max(0,audio.duration-.25));
                };
                if(audio.readyState)seek();else audio.addEventListener("loadedmetadata",seek,{once:true});
            }
            prepareNext();
            playAudio().then(remember).catch(() => {if(!audio.error)show(true);});
        }
    }
    function openQueue(){setup();show(true);if(queueBox){queueBox.open=true;queueLabel.focus();}}
    function playingSource(){return audio && !audio.error && !audio.paused ? audio.src : null;}
    function activeSource(){return started && !radio?.tuned && !audio?.error && !audio?.ended ? audio?.src : null;}
    function toggleRecording(track){
        if(playingSource()===track.src)audio.pause();
        else openPlayer(true,track);
    }
    window.multiCataPlayer = host || {playingSource,activeSource,toggleRecording,openPlayer,openQueue,navigate,closePanel,enqueue,playCollection,getRadio,visualSignal};
    document.addEventListener("keydown", event => {
        if(event.defaultPrevented)return;
        if(event.key==="Escape"){
            if(focused)event.preventDefault();
            window.multiCataPlayer.closePanel();
        }
        if(focused&&event.key==="Tab"){
            const items=[...panel.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),summary,[tabindex="0"]')]
                .filter(item=>item.getClientRects().length);
            const end=event.shiftKey?items[0]:items.at(-1);
            if(items.length&&document.activeElement===end){
                event.preventDefault();
                (event.shiftKey?items.at(-1):items[0]).focus();
            }
        }
    });
    toggle.onclick = () => window.multiCataPlayer.openPlayer(false);
    document.querySelectorAll("[data-play-grasscats]").forEach(button => {
        button.onclick = () => window.multiCataPlayer.openPlayer(true);
    });
    document.addEventListener("click", event => {
        const link = event.target.closest("a[href]");
        if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
            event.shiftKey || event.altKey || link.hasAttribute("download") || link.target) return;
        if (link.origin !== location.origin) {
            if (host) link.target = "_top";
            return;
        }
        if (link.pathname === location.pathname && link.search === location.search && link.hash) return;
        if (window.multiCataPlayer.navigate(link.href)) event.preventDefault();
    });
})();
