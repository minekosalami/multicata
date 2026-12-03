const seenKey = "multicata-welcome-seen";
const preferenceKey = "multicata-welcome-dismissed";

function read(storage, key) {
    try { return window[storage].getItem(key); } catch { return null; }
}

function remember(storage, key) {
    try { window[storage].setItem(key, "1"); } catch { /* Storage can be disabled. */ }
}

function isPlaying() {
    return Boolean(window.multiCataPlayer?.playingSource?.() || document.querySelector(".radio-mini:not([hidden])"));
}

export async function showWelcomeLetter(auth) {
    if (window !== window.top || isPlaying() || read("localStorage", preferenceKey) || read("sessionStorage", seenKey)) return;
    if (auth) {
        const {data,error} = await auth.getSession();
        if (error || data.session?.user) return;
    } else if (read("localStorage", "sb-ncmizvdipzjwiknslohn-auth-token")) {
        // Static artwork pages do not initialize Supabase. Honor the saved session there too.
        return;
    }
    if (isPlaying() || document.querySelector("dialog[open]")) return;

    const letter = document.createElement("dialog");
    letter.className = "welcome-letter";
    letter.setAttribute("aria-labelledby", "welcome-letter-title");
    letter.innerHTML = `
        <button type="button" class="welcome-letter-close" aria-label="Close welcome letter" autofocus>×</button>
        <h1 id="welcome-letter-title">Welcome to MultiCata!</h1>
        <p>Hello!</p>
        <p>If you’re unfamiliar with this website, this message is for you. MultiCata is a website where you can share your art, music, and more in an active community. We are dedicated to human-made art and music. Post albums, collaborate, and do whatever your heart desires. We currently have around twenty accounts (crazy, I know) since we are still in our beta/development stage. Thanks for sticking around while we [you and me!] grow to unimaginable popularity and ultimate success.</p>
        <p>There is no tutorial yet, so please just feel free to explore and meet some members in the Chat or Posts section. Thanks once again, and happy creating!</p>
        <p class="welcome-letter-signature"><em>– <a href="profile.html?user=lliosette">@LLiosette</a>, creator of MultiCata</em><img src="../images/mcata-cat.svg" width="56" height="56" alt=""></p>
        <label class="welcome-letter-preference"><input type="checkbox"> Don't show this again</label>
        <div class="welcome-letter-actions">
            <button type="button" data-explore>Explore MultiCata</button>
            <a href="account.html#signupUsername">Create an account</a>
        </div>`;

    const preference = letter.querySelector("input");
    function savePreference() {
        if (preference.checked) remember("localStorage", preferenceKey);
    }
    letter.querySelector(".welcome-letter-close").onclick = () => letter.close();
    letter.querySelector("[data-explore]").onclick = () => {
        letter.close();
        document.querySelector("main")?.focus({preventScroll:true});
    };
    for (const link of letter.querySelectorAll("a")) link.addEventListener("click",savePreference);
    letter.addEventListener("close",()=>{savePreference();letter.remove();},{once:true});
    document.body.append(letter);
    letter.showModal();
    remember("sessionStorage", seenKey);
}
