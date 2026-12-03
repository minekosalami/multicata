const SUPABASE_URL = "https://ncmizvdipzjwiknslohn.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_l2Bi2NHypj5wHzOqE2U_nw_CFXaF1T-";

// Keep the SDK's authenticated request. Only active song uploads need XHR's
// upload progress events. All other requests use the browser's normal fetch.
const songUploadProgress = new Map();
// Keep stored bucket keys independent of the public delivery location.
function publicMediaURL(client,bucket,path) {
    return client.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}
function stagedMediaPath(bucket,path) {
    const [owner,file]=path.split("/");
    return owner+"/"+bucket+"/"+file;
}
async function uploadPublicMedia(bucket,path,file,options={}) {
    const pending=stagedMediaPath(bucket,path);
    const staged=await supabaseClient.storage.from("media-staging").upload(pending,file,{...options,upsert:false});
    if(staged.error)return staged;
    // Retrying the verification uses the same immutable object. No second file transfer.
    const verify=()=>supabaseClient.functions.invoke("media-verify",{body:{bucket,path}});
    let verified=await verify();
    if(verified.error && !(verified.error.context?.status>=400 && verified.error.context.status<500))verified=await verify();
    if(verified.error?.context?.status===415)return {error:new Error("The file contents could not be verified.")};
    return verified;
}
function communityError(error, fallback) {
    const message=error?.message || "";
    if(message.startsWith("AutoMod: "))return message.slice(9);
    if(message.includes("Please wait a minute"))return "You’re doing that quickly. Try again in a minute.";
    if(message.includes("Media storage limit reached"))return "Your media storage is full (1 GiB or 1,000 files). Contact @lliosette for help.";
    return fallback;
}
function fetchWithSongProgress(input, init) {
    const url = typeof input === "string" ? input : input.url || input.href;
    const progress = songUploadProgress.get(url);
    if (!progress || init?.method !== "POST") return fetch(input, init);
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.upload.onprogress = event => {
            if (event.lengthComputable) progress(event.loaded / event.total);
        };
        xhr.open("POST", url);
        new Headers(init.headers).forEach((value, name) => xhr.setRequestHeader(name, value));
        xhr.onload = () => resolve(new Response(xhr.responseText, {status:xhr.status, statusText:xhr.statusText}));
        xhr.onerror = () => reject(new TypeError("Recording upload connection failed."));
        xhr.onabort = () => reject(new DOMException("Upload aborted.", "AbortError"));
        const abort = () => xhr.abort();
        if (init.signal?.aborted) { reject(init.signal.reason); return; }
        init.signal?.addEventListener("abort", abort, {once:true});
        xhr.onloadend = () => init.signal?.removeEventListener("abort", abort);
        xhr.send(init.body);
    });
}

const supabaseClient = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY,
    {global:{fetch:fetchWithSongProgress}}
);

// Store one file at a time as original bytes. WebKit may reject File objects and
// Firefox may invalidate their handles when an earlier draft version is removed.
async function draftFiles(member, draft, mode, payload) {
    const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("multicata-release-files", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("files");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    const key = member + "/" + draft;
    const prefixRange = prefix => IDBKeyRange.bound(prefix, prefix + "\uffff");
    function transact(mode, operation) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction("files", mode);
            tx.onabort = () => reject(tx.error || new Error("Could not save the local draft."));
            const request = operation(tx.objectStore("files"));
            tx.oncomplete = () => resolve(request?.result);
        });
    }
    const read = name => transact("readonly", store => store.get(name));
    try {
        if (mode === "get") {
            const saved = await read(key);
            if (saved?.version !== 2) return saved;
            const result = {};
            for (const [slot, location] of saved.attachments) {
                const item = await read(location);
                if (!item) continue;
                result[slot] = item instanceof Blob ? item :
                    new File([item.bytes], item.name, {type:item.type, lastModified:item.lastModified});
            }
            return result;
        }
        if (mode === "delete" || mode === "purge") {
            return await transact("readwrite", store => {
                if (mode === "delete") store.delete(key);
                return store.delete(prefixRange((mode === "purge" ? member : key) + "/"));
            });
        }
        const generation = key + "/" + crypto.randomUUID() + "/";
        const attachments = [];
        try {
            for (const [slot, file] of Object.entries(payload)) {
                if (file == null) continue;
                const location = generation + slot;
                const item = {name:file.name, type:file.type, lastModified:file.lastModified, bytes:await file.arrayBuffer()};
                await transact("readwrite", store => store.put(item, location));
                attachments.push([slot, location]);
            }
            await transact("readwrite", store => {
                const previous = store.get(key);
                previous.onsuccess = () => {
                    for (const [, location] of previous.result?.attachments || []) store.delete(location);
                    store.put({version:2, attachments}, key);
                };
                return previous;
            });
        } catch (error) {
            await transact("readwrite", store => store.delete(prefixRange(generation)));
            throw error;
        }
    } finally { db.close(); }
}
