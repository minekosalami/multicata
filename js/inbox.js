(async () => {
    const status = document.getElementById("status");
    const threads = document.getElementById("threads");
    const history = document.getElementById("history");
    const form = document.getElementById("send");
    const block = document.getElementById("block");
    const older = document.getElementById("older");
    const peer = new URLSearchParams(location.search).get("peer");
    const {data: {user}} = await supabaseClient.auth.getUser();
    if (!user) {
        const link = document.createElement("a");
        link.href = "account.html?next=inbox";
        link.textContent = "Sign in to view private messages";
        status.replaceChildren(link);
        return;
    }
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (peer && (!uuid.test(peer) || peer === user.id)) {status.textContent = "Invalid recipient."; return;}
    const {data: authListener} = supabaseClient.auth.onAuthStateChange((event, session) => {
        if (event === "SIGNED_OUT" || (session && session.user.id !== user.id)) {
            document.body.replaceChildren();
            location.replace("account.html");
        }
    });
    document.querySelector(".inbox-layout").classList.toggle("has-conversation",Boolean(peer));
    let limit = 50;
    let blocked = false;
    let conversations = [];
    const filters = document.getElementById("thread-filters");
    const search = document.getElementById("thread-query");
    const unreadOnly = document.getElementById("thread-unread");
    function renderThreads() {
        const query = search.value.trim().toLowerCase().replace(/^@/,"");
        threads.replaceChildren();
        filters.hidden = !conversations.length;
        for (const row of conversations) {
            if (!row.name.toLowerCase().includes(query) || (unreadOnly.checked && !row.unread)) continue;
            const link = document.createElement("a");
            link.href = "inbox.html?peer=" + row.peer;
            const name=document.createElement("strong");
            name.textContent=row.name+(row.unread?" ("+row.unread+" unread)":"");
            const avatar=document.createElement("span");
            avatar.className="conversation-avatar";avatar.setAttribute("aria-hidden","true");
            avatar.textContent=row.name.charAt(0).toUpperCase();
            if(row.avatar){
                const img=document.createElement("img");img.alt="";img.loading="lazy";img.src=row.avatar;
                img.onerror=()=>img.remove();avatar.append(img);
            }
            link.append(avatar,name);
            if(row.preview){
                const snippet=document.createElement("small");
                snippet.textContent=row.preview;
                link.append(snippet);
            }
            if (row.peer === peer) link.setAttribute("aria-current","page");
            threads.append(link);
        }
        if (!conversations.length && !peer) threads.textContent = "No conversations yet. Open a member’s profile to message them.";
        else if (!threads.childElementCount && conversations.length) threads.textContent = "No matching conversations.";
    }
    search.oninput = unreadOnly.onchange = renderThreads;
    async function result(query) {
        const {data, error} = await query;
        if (error) throw error;
        return data;
    }
    async function refresh() {
        if (peer) {
            const messages = await result(supabaseClient.from("private_messages").select("*")
                .or("and(sender.eq." + user.id + ",recipient.eq." + peer + "),and(sender.eq." + peer + ",recipient.eq." + user.id + ")")
                .order("created_at",{ascending:false}).order("id",{ascending:false}).limit(limit + 1));
            older.hidden = messages.length <= limit;
            const visible = messages.slice(0,limit).reverse();
            const list = document.createDocumentFragment();
            let previousMessage;
            for (const m of visible) {
                const item = document.createElement("li");
                item.dataset.id = m.id;
                item.classList.toggle("outgoing",m.sender===user.id);
                const grouped=previousMessage?.sender===m.sender &&
                    new Date(m.created_at)-new Date(previousMessage.created_at)<300000;
                item.classList.toggle("message-continuation",grouped);
                previousMessage=m;
                const time = document.createElement("small");
                time.textContent = (m.sender === user.id ? "You" : "Them") + " · " + new Date(m.created_at).toLocaleString();
                const body = document.createElement("p");
                body.textContent = m.body;
                item.append(time,body);
                if (m.recipient === user.id) {
                    const report = document.createElement("button");
                    report.textContent = "Report";
                    report.onclick = async () => {
                        const reason = (await communityDialog("Report message","Submit report",{label:"Reason for reporting (up to 500 characters)",limit:500}))?.trim();
                        if (!reason) return;
                        if (reason.length > 500) {status.textContent = "Use 500 characters or fewer."; return;}
                        const explanation=await communityDialog("Report message","Send report",{label:"Additional information (optional)",limit:1500});if(explanation===null)return;
                        const {error}=await supabaseClient.rpc("report_content",{kind:"message",target:m.id,reason,explanation});
                        status.textContent = !error ? "Reported." : error.code === "23505" ? "Already reported." : communityError(error,"Could not submit report.");
                    };
                    item.append(MC.moreActions(report));
                }
                list.append(item);
            }
            const previous = [...history.children].find(item => item.getBoundingClientRect().bottom > history.getBoundingClientRect().top);
            const offset = previous?.getBoundingClientRect().top;
            const loadingEarlier = previous && visible.some(m => m.id === history.firstElementChild.dataset.id) && visible[0]?.id !== history.firstElementChild.dataset.id;
            const follow = !loadingEarlier && history.scrollHeight - history.clientHeight - history.scrollTop < 48;
            history.replaceChildren(list);
            if (follow) history.scrollTop = history.scrollHeight;
            else if (previous) {
                const anchor = [...history.children].find(item => item.dataset.id === previous.dataset.id);
                if (anchor) history.scrollTop += anchor.getBoundingClientRect().top - offset;
            }
            const unread = visible.filter(m => m.recipient === user.id && !m.is_read).map(m => m.id);
            if (unread.length && !document.hidden) {
                await result(supabaseClient.from("private_messages").update({is_read:true}).in("id",unread));
                window.dispatchEvent(new Event("messagesread"));
            }
            blocked = Boolean(await result(supabaseClient.from("message_blocks").select("blocked").eq("blocker",user.id).eq("blocked",peer).maybeSingle()));
            block.hidden = false;
            block.textContent = blocked ? "Unblock" : "Block";
            form.hidden = !await result(supabaseClient.rpc("can_message",{peer}));
        }
        const [rows,previews]=await Promise.all([
            result(supabaseClient.rpc("inbox_threads")),
            result(supabaseClient.rpc("inbox_previews")).catch(()=>[])
        ]);
        const excerpts=new Map(previews.map(row=>[row.peer,row.body]));
        const ids = [...new Set([...rows.map(row => row.peer), ...(peer ? [peer] : [])])];
        const profiles = ids.length ? await result(supabaseClient.from("profiles").select("user_id,username,profile_picture").in("user_id",ids)) : [];
        const name = id => profiles.find(p => p.user_id === id)?.username || "Member";
        conversations = rows.map(row=>({
            ...row,name:name(row.peer),unread:Number(row.unread)||0,preview:excerpts.get(row.peer),
            avatar:profiles.find(profile=>profile.user_id===row.peer)?.profile_picture
        }));
        renderThreads();
        if (peer) document.getElementById("conversation").textContent = "Conversation with " + name(peer);
    }
    let refreshing = false;
    let refreshAgain = false;
    async function reload() {
        if (refreshing) {refreshAgain = true; return;}
        refreshing = true;
        try {
            do {
                refreshAgain = false;
                await refresh();
            } while (refreshAgain);
        }
        catch { status.textContent = "Private messages are unavailable. Try again later."; }
        finally {refreshing = false;}
    }
    older.onclick = () => {limit += 50; reload();};
    block.onclick = async () => {
        block.disabled = true;
        const table = supabaseClient.from("message_blocks");
        const {error} = await (blocked ? table.delete().eq("blocker",user.id).eq("blocked",peer) : table.insert({blocker:user.id,blocked:peer}));
        status.textContent = error ? "Could not update block." : "";
        await reload();
        block.disabled = false;
    };
    form.onsubmit = async event => {
        event.preventDefault();
        const body = form.elements.body.value.trim();
        if (!body || form.elements.submitButton.disabled) return;
        form.elements.submitButton.disabled = true;
        try {
            await result(supabaseClient.from("private_messages").insert({sender:user.id,recipient:peer,body}));
            if(form.elements.body.value.trim()===body)form.elements.body.value="";
            status.textContent="Sent.";
            await reload();
        } catch(error) {
            status.textContent=error?.message==="Please wait a minute before trying again."
                ? "You’ve sent several messages. Try again in a minute."
                : "Message could not be sent. Your text is still here.";
        } finally {form.elements.submitButton.disabled=false;}
    };
    await reload();
    window.addEventListener("focus",reload);
    const timer = setInterval(() => { if (!document.hidden) reload(); },30000);
    window.addEventListener("playerhost", () => {
        clearInterval(timer);
        authListener.subscription.unsubscribe();
        window.removeEventListener("focus",reload);
    }, {once:true});
})().catch(() => {document.getElementById("status").textContent = "Could not open private messages.";});
