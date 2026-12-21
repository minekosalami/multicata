const MC = (() => {
    const bundled = "00000000-0000-4000-8000-000000000041";
    function node(tag, text, cls) {
        const element = document.createElement(tag);
        if (text != null) element.textContent = text;
        if (cls) element.className = cls;
        return element;
    }
    function link(title, href) {
        const a = node("a",title); a.href = href; return a;
    }
    function button(title, action) {
        const b = node("button",title); b.type = "button"; b.onclick = action; return b;
    }
    function feedback() {
        const el = node("p","","social-status"); el.setAttribute("role","status"); return el;
    }
    async function rpc(name,args={}) {
        const {data,error} = await supabaseClient.rpc(name,args);
        if (error) throw error;
        return data;
    }
    const viewer = async () => (await supabaseClient.auth.getUser()).data.user;
    const profile = id => "profile.html?id=" + encodeURIComponent(id);
    const track = id => "track.html?id=" + encodeURIComponent(id);
    function mentions(container, text) {
        let last=0;
        for (const match of String(text || "").matchAll(/(^|[^a-zA-Z0-9_@])@([a-zA-Z0-9_]{1,20})(?![a-zA-Z0-9_])/g)) {
            container.append(text.slice(last,match.index)+match[1],link("@"+match[2],"profile.html?user="+encodeURIComponent(match[2])));
            last=match.index+match[0].length;
        }
        container.append((text || "").slice(last));
    }
    function media(row) {
        const src = row.id === bundled ? new URL("../audio/GrassCatsPopM.mp3", location.href).href :
            publicMediaURL(supabaseClient,"creator-music",row.audio_path);
        return {src,title:row.title+" · "+row.artist,name:row.title,artist:row.artist,id:row.id,art:row.art||null,release:row.playbackRelease};
    }
    async function playbackDetails(ids) {
        if (!ids.length) return new Map();
        try {
            return new Map((await rpc("playback_details",{recordings:ids})).map(row=>[row.id,row]));
        } catch { return new Map(); }
    }
    function trackStats(id, seconds, count) {
        const line=node("small",null,"track-stats");
        if (seconds != null) {
            const duration=Math.floor(seconds/60)+":"+String(Math.floor(seconds%60)).padStart(2,"0");
            line.append(node("span",duration));
        }
        const streams=node("span",null,"track-streams");
        streams.dataset.streamTrack=id;
        renderStreamCount(streams,count);
        line.append(streams);
        return line;
    }
    function renderStreamCount(label, count) {
        label.hidden=count==null;
        if (count!=null) label.textContent=Number(count).toLocaleString()+" "+(Number(count)===1?"stream":"streams");
    }
    window.addEventListener("musicstream",event=>{
        const {id,streams}=event.detail;
        for (const label of document.querySelectorAll("[data-stream-track]"))
            if (label.dataset.streamTrack===id) renderStreamCount(label,streams);
    });
    const glyphs = {play:"▶",pause:"Ⅱ",queue:"≡+",like:"↑",dislike:"↓",favorite:"♡",saved:"♥",more:"•••",share:"↗",edit:"✎",copy:"⧉",copied:"✓",reply:"↩"};
    function icon(control, kind, label, count) {
        control.classList.add("music-icon");
        control.dataset.icon=kind;
        control.title=label;
        control.setAttribute("aria-label",label);
        const mark=node("span",glyphs[kind],"action-glyph");
        mark.setAttribute("aria-hidden","true");
        control.replaceChildren(mark);
        if(count!=null)control.append(node("span",String(count),"action-count"));
        return control;
    }
    function artwork(src) {
        const sleeve=node("span",null,"music-art");
        sleeve.setAttribute("aria-hidden","true");
        if(src){
            const image=node("img");
            image.alt=""; image.loading="lazy"; image.decoding="async";
            image.width=96;image.height=96;
            image.onerror=()=>image.remove();
            image.src=src;sleeve.append(image);
        }
        return sleeve;
    }
    function moreActions(...items) {
        const menu=node("details",null,"music-more");
        const trigger=icon(node("summary"),"more","More actions");
        const choices=node("div");choices.append(...items);menu.append(trigger,choices);
        return menu;
    }
    function syncPlayback(scope=document) {
        const playing=window.multiCataPlayer?.playingSource?.();
        const active=window.multiCataPlayer?.activeSource?.();
        for(const b of scope.querySelectorAll("[data-record-src]")){
            const kind=playing===b.dataset.recordSrc?"pause":"play";
            if(b.dataset.icon!==kind)icon(b,kind,(kind==="pause"?"Pause ":"Play ")+b.dataset.recordTitle);
            const row=b.closest(".music-row"),label=row.querySelector(".track-playback");
            if(!label)continue;
            const state=kind==="pause"?"Playing":active===b.dataset.recordSrc?"Paused":"";
            label.hidden=!state;
            if(label.textContent!==state)label.textContent=state;
            const item=row.closest("li");
            if(state)item?.setAttribute("data-playback",state.toLowerCase());
            else item?.removeAttribute("data-playback");
        }
    }
    window.addEventListener("recordplayback",()=>syncPlayback());
    function recording(row, detailed=false, inRelease=false, startTime=0, onArtistProfile=false) {
        const el=node("article",null,"record-row music-row");
        const text=node("div",null,"record-text");
        const title=link(row.title,track(row.id)); title.className="record-name";
        if(!detailed)text.append(title);
        if(inRelease){const state=node("small","","track-playback");state.hidden=true;text.append(state);}
        if(!inRelease){
            const credit=node("div",null,"record-credit");
            if(!onArtistProfile)credit.append(link(row.artist,row.user_id ? profile(row.user_id) : "lliosette.html"));
            if(row.release_name)credit.append(credit.childNodes.length?" · ":"",row.release_id?link(row.release_name,"release.html?id="+row.release_id):row.release_name);
            if(credit.childNodes.length)text.append(credit);
            el.append(artwork(row.art?publicMediaURL(supabaseClient,"community-images",row.art):row.id===bundled && !document.querySelector(".orbit-home")?"../landingimages/mc0.4.1.png":null));
        }
        const controls=node("div",null,"row-actions"),status=feedback(),song=media(row);
        const play=button("",()=>{
            const player=window.multiCataPlayer;
            if(startTime){player.openPlayer(true,{...song,startTime});startTime=0;}
            else if(player.toggleRecording)player.toggleRecording(song);
            else player.openPlayer(true,song);
        });
        play.dataset.recordSrc=song.src;play.dataset.recordTitle=row.title;
        let clearFeedback;
        const enqueue=icon(button("",()=>{
            window.multiCataPlayer.enqueue(song,enqueue);
            status.textContent="Added to queue.";
            if(mcMotion.enabled()){
                const mark=enqueue.querySelector(".action-glyph");
                mark.getAnimations().forEach(animation=>animation.cancel());
                mark.animate([{transform:"translateY(0)"},{transform:"translateY(-3px)"},{transform:"translateY(0)"}],{duration:210,easing:"ease-out"});
            }
            clearTimeout(clearFeedback);
            clearFeedback=setTimeout(()=>{status.textContent="";},3500);
        }),"queue","Queue "+row.title);
        controls.append(play,enqueue);el.append(text,controls,status);
        syncPlayback(el);
        if(!detailed && !inRelease && Number(row.likes)>0 && !document.querySelector(".orbit-home"))text.append(node("small",row.likes+(Number(row.likes)===1?" like":" likes")));
        return el;
    }
    function reactBar(row,user,onChange) {
        const area=node("div",null,"reaction-bar");
        const state=feedback();
        if(!user) {area.append(node("span",row.likes+" likes"),link("Sign in to vote or save","account.html"));return area;}
        const like=button("",()=>change(row.my_vote===1?"unvote":"like"));
        const dislike=button("Dislike",()=>change(row.my_vote===-1?"unvote":"dislike"));
        const heart=button("",()=>change(row.saved?"unsave":"save"));
        function paint() {
            icon(like,"like","Like · "+row.likes,row.likes);
            icon(dislike,"dislike","Dislike");
            icon(heart,row.saved?"saved":"favorite",row.saved?"Saved":"Favorite");
            for(const [b,active] of [[like,row.my_vote===1],[dislike,row.my_vote===-1],[heart,row.saved]]) b.setAttribute("aria-pressed",String(active));
        }
        async function change(choice) {
            like.disabled=dislike.disabled=heart.disabled=true;
            area.setAttribute("aria-busy","true");onChange?.();
            try {
                const [updated]=await rpc("update_music_reaction",{rec:row.id,choice});
                Object.assign(row,updated);
                paint();
                if(choice==="save"&&row.saved)window.mcMode?.effect("save",heart);
                state.textContent=choice==="save"?"Saved to Favorite Music.":choice==="unsave"?"Removed from Favorite Music.":"Vote updated.";
            } catch(error) {state.textContent=communityError(error,"Could not update this recording. Try again.");}
            finally {
                area.removeAttribute("aria-busy");like.disabled=dislike.disabled=heart.disabled=false;onChange?.();
            }
        }
        paint();area.append(like,dislike,heart,state);return area;
    }
    async function voting(kind, ids, user) {
        const read = async targets => {
            const [counts, mine] = await Promise.all([
                rpc("writing_vote_counts",{kind,targets}),
                user ? rpc("my_writing_votes",{kind,targets}) : []
            ]);
            const state=new Map(targets.map(id=>[id,{choice:0}]));
            for(const row of counts)Object.assign(state.get(row.target),row);
            for(const row of mine)state.get(row.target).choice=row.value;
            return state;
        };
        if (!ids.length) return () => document.createDocumentFragment();
        let state;
        try { state = await read(ids); }
        catch {
            // Reactions are optional. Keep the article and its discussion readable.
            return () => document.createDocumentFragment();
        }
        return id => {
            const bar=node("div",null,"reaction-bar"),status=feedback();
            const buttons=[1,-1].map(value=>button("",async()=>{
                buttons.forEach(b=>b.disabled=true);
                try {
                    await rpc("set_writing_vote",{kind,target:id,choice:state.get(id).choice===value?0:value});
                    state.set(id,(await read([id])).get(id));status.textContent="";
                } catch(error) {status.textContent=communityError(error,"Vote could not be updated. Try again.");}
                paint();
            }));
            function paint() {
                const row=state.get(id);
                buttons.forEach((b,i)=>{
                    const count=i?row.dislikes||0:row.likes||0;
                    icon(b,i?"dislike":"like",(i?"Dislike":"Like")+" · "+count,count);
                    b.setAttribute("aria-pressed",String(row.choice===(i?-1:1)));b.disabled=!user;
                });
            }
            paint();bar.append(...buttons,status);return bar;
        };
    }
    function report(kind,id) {
        return button("Report",async e=>{
            const b=e.currentTarget;
            const reason=await communityDialog("Report "+kind,"Continue",{label:"Reason for reporting",limit:500});
            if(!reason?.trim())return;
            const explanation=await communityDialog("Report "+kind,"Submit report",{label:"Additional information (optional)",limit:1500});
            if(explanation===null)return;
            b.disabled=true;
            const {error}=await supabaseClient.rpc("report_content",{kind,target:id,reason:reason.trim(),explanation});
            b.textContent=!error || error.code==="23505"?"Reported":communityError(error,"Try reporting again");b.disabled=b.textContent==="Reported";
        });
    }
    function copyLink(label,href) {
        return icon(button("",async e=>{
            const b=e.currentTarget;
            try {await navigator.clipboard.writeText(new URL(href,location.href).href);icon(b,"copied","Link copied");}
            catch {const a=link("Open link",href);b.replaceWith(a);}
        }),"copy",label);
    }

    async function postCommentCounts(scope,ids) {
        if (!ids.length) return;
        const entries=new Map([...scope.querySelectorAll(".discussion[data-discussion-target]")].map(row=>[row.dataset.discussionTarget,row]));
        try {
            for(let offset=0;offset<ids.length;offset+=100){
                const counts=await rpc("post_comment_counts",{posts:ids.slice(offset,offset+100)});
                for(const row of counts){
                    const entry=entries.get(row.post_id);
                    if(entry?.isConnected && !entry.open && !entry.hasAttribute("data-loaded"))
                        entry.firstElementChild.textContent="Comments ("+row.total+")";
                }
            }
        } catch { /* Discussions remain accessible if counts are unavailable. */ }
    }
    function discussion(topic,target,user,owner,count) {
        const details=node("details",null,"discussion");
        const heading=topic==="guestbook"?"Guestbook":"Comments";
        const summary=node("summary",heading);
        function showCount(count){
            summary.textContent=count==null?heading:heading+" ("+count+")";
        }
        if(topic==="post")showCount(count);
        details.append(summary);
        details.dataset.discussionTarget=target;
        const list=node("div"),status=feedback();
        const form=node("form",null,"comment-form"),label=node("label","Your message");
        const input=node("textarea"); input.required=true; input.maxLength=1500; input.rows=2;
        const send=node("button",topic==="guestbook"?"Sign guestbook":"Comment");
        const cancel=button("Cancel reply",()=>choose(null));
        let parent=null;
        const expanded=new Set();
        const context=node("blockquote");context.hidden=true;form.prepend(context);
        function choose(entry) {
            parent=entry?.id || null; cancel.hidden=!parent;
            label.firstChild.textContent=parent?"Reply to @"+(entry.username || "Member"):"Your message";
            send.textContent=parent?"Send reply":topic==="guestbook"?"Sign guestbook":"Comment";
            context.hidden=!entry;context.textContent=entry?.body || "";
            if(entry) input.focus();
        }
        cancel.hidden=true;label.append(input);form.append(label,send,cancel);
        form.onsubmit=async e=>{
            e.preventDefault(); if(!input.value.trim() || send.disabled) return;
            send.disabled=true;
            try {
                const submitted=input.value;
                await rpc("leave_comment",{topic,target,message:submitted.trim(),parent});
                if(parent)expanded.add(parent);
                if(input.value===submitted){input.value="";choose(null);}await load();status.textContent="Posted.";
            } catch(e){status.textContent=communityError(e,"Could not post this message.");}
            finally {send.disabled=false;}
        };
        async function load(){
            try {
                const rows=await rpc("thread_entries",{topic,target});
                details.setAttribute("data-loaded","");
                if(topic==="post")showCount(rows.length);
                const votes=await voting("comment",rows.map(r=>r.id),user);
                const replies=new Map();
                for(const row of rows.filter(r=>r.parent_id)) {
                    if(!replies.has(row.parent_id)) replies.set(row.parent_id,[]);
                    replies.get(row.parent_id).push(row);
                }
                const fragment=document.createDocumentFragment();
                function entry(row) {
                    const el=node("article",null,row.parent_id?"comment reply":"comment");el.id="comment-"+row.id;
                    const head=node("header");head.append(link("@"+(row.username || "Member"),profile(row.author))," · ",node("time",new Date(row.created_at).toLocaleString()));
                    const body=node("p");mentions(body,row.body);el.append(head,body);
                    if(user && !row.parent_id) el.append(icon(button("",()=>choose(row)),"reply","Reply"));
                    if(user && (row.author===user.id || (topic==="guestbook" && owner===user.id))) {
                        el.append(button("Remove",async()=>{
                            if(!await communityDialog("Remove this comment and its replies?","Remove")) return;
                            try {await rpc("remove_comment",{entry:row.id});await load();} catch {status.textContent="Could not remove comment.";}
                        }));
                    }
                    el.append(votes(row.id),copyLink("Copy link","#comment-"+row.id));
                    if(user && row.author!==user.id)el.append(report("comment",row.id));
                    if(user?.id===row.author)el.append(icon(button("",async()=>{
                        const text=await communityDialog("Edit message","Save",{label:"Message",limit:1500,value:row.body});
                        if(!text?.trim())return;
                        const {error}=await supabaseClient.from("community_comments").update({body:text.trim()}).eq("id",row.id);
                        if(error)status.textContent=communityError(error,"Could not save this edit.");else await load();
                    }),"edit","Edit"));
                    if(row.edited_at)head.append(" (edited)");
                    return el;
                }
                for(const row of rows.filter(r=>!r.parent_id)) {
                    fragment.append(entry(row));
                    const children=replies.get(row.id);
                    if(!children?.length)continue;
                    const thread=node("details");
                    thread.append(node("summary","View replies ("+children.length+")"),...children.map(entry));
                    thread.open=expanded.has(row.id)||children.some(r=>location.hash==="#comment-"+r.id);
                    thread.ontoggle=()=>thread.open?expanded.add(row.id):expanded.delete(row.id);
                    fragment.append(thread);
                }
                if(!rows.length)fragment.append(node("p",topic==="guestbook"?"No guestbook entries yet.":"No comments yet.","quiet"));
                list.replaceChildren(fragment);status.textContent="";
                if(location.hash.startsWith("#comment-"))document.getElementById(location.hash.slice(1))?.scrollIntoView();
            }catch {status.textContent="Discussion unavailable. Close and reopen to retry.";}
        }
        details.append(list,user?form:link(topic==="guestbook"?"Sign in to sign the guestbook":"Sign in to comment","account.html"),status);
        if(user){
            const prefs=()=>supabaseClient.from("muted_discussions");
            const mute=button("Mute discussion",async()=>{
                mute.disabled=true;
                const active=mute.getAttribute("aria-pressed")==="true";
                const {error}=await (active?prefs().delete().eq("member",user.id).eq("topic",topic).eq("target",target):prefs().insert({topic,target}));
                if(error)status.textContent="Could not update notifications.";else paint(!active);
                mute.disabled=false;
            });
            function paint(active){mute.textContent=active?"Unmute discussion":"Mute discussion";mute.setAttribute("aria-pressed",String(active));}
            prefs().select("target").eq("member",user.id).eq("topic",topic).eq("target",target).maybeSingle().then(({data,error})=>{if(!error){paint(Boolean(data));details.append(mute);}});
        }
        details.ontoggle=()=>{if(details.open)load();};
        if(topic==="article" || topic==="guestbook" || topic==="track" || location.hash.startsWith("#comment-"))details.open=true;
        return details;
    }
    async function relationships(area,person,user) {
        const section=node("section",null,"relationships"),status=feedback();
        const controls=node("div",null,"row-actions"),directory=node("div");
        section.append(controls,directory,status);area.append(section);
        async function render(){
            const [followers,following]=await Promise.all(["followers","following"].map(direction=>rpc("community_people",{person,direction})));
            controls.replaceChildren();
            if(user && user.id!==person){
                const followed=followers.some(p=>p.user_id===user.id);
                const follow=button(followed?"Unfollow":"Follow",async()=>{
                    follow.disabled=true;
                    try {await rpc("change_follow",{person,desired:!followed});await render();}catch(error){status.textContent=communityError(error,"Could not change follow status.");follow.disabled=false;}
                });controls.append(follow);
            }
            for(const [name,people] of [["Followers",followers],["Following",following]]) {
                controls.append(button(name+" · "+people.length,()=>{
                    directory.replaceChildren();
                    for(const p of people)directory.append(link("@"+(p.username || "Member"),profile(p.user_id))," ");
                    if(!people.length)directory.textContent="No "+name.toLowerCase()+" yet.";
                }));
            }
        }
        try{await render();}catch{status.textContent="Follow information unavailable.";}
    }
    return {bundled,node,link,button,artwork,icon,moreActions,feedback,rpc,viewer,profile,track,mentions,media,playbackDetails,trackStats,renderStreamCount,recording,reactBar,discussion,postCommentCounts,relationships,voting,report,copyLink};
})();
