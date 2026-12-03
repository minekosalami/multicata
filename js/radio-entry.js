import {radioEnabled} from "./radio-availability.js";

if (radioEnabled) {
    const root = document.querySelector("[data-radio], .radio-desk");
    // An old static page may outlive a database shutdown.
    const {data} = await supabaseClient.rpc("radio_preview");
    if (data && !data.disabled) {
        const fallback = root.cloneNode(true);
        const template = root.querySelector("template[data-radio-content]");
        if (template) template.replaceWith(template.content);
        const desk = root.matches(".radio-desk");
        if (desk) root.querySelector("[data-disabled-receiver]").remove();
        window.addEventListener("mc-radio-shutdown", () => {
            root.hidden = true;
            root.inert = true;
            root.before(fallback);
            const paused=document.querySelector("[data-paused-radio]");
            if(paused)paused.hidden=false;
        }, {once:true});
        await import(desk ? "./radio-control.js" : "./radio-view.js");
        const paused=document.querySelector("[data-paused-radio]");
        if(paused){paused.hidden=true;root.hidden=false;}
    } else if (!data) {
        root.querySelector(".radio-screen").textContent = "Radio connection unavailable.";
    }
}
