(() => {
    const limit = 5 * 1024 * 1024;
    const formats = ["image/jpeg", "image/png", "image/webp"];
    const shapes = { avatar: [1, "profile picture"], banner: [3, "banner"], background: [16 / 9, "background"], cover: [1, "cover artwork"] };

    async function crop(input, file, shape) {
        if (!formats.includes(file.type) || !file.size || file.size > limit) {
            throw Error("Choose an image in an accepted format, up to 5 MB.");
        }
        if (typeof validateImage === "function") await validateImage(file);
        const bitmap = await createImageBitmap(file);
        const aspect = shapes[shape]?.[0] || bitmap.width / bitmap.height;
        const dialog = document.createElement("dialog");
        dialog.className = "image-crop";
        dialog.setAttribute("aria-label", "Crop image");
        dialog.innerHTML = `
            <form method="dialog">
                <h2>Crop image</h2>
                <p id="crop-instructions">Drag the image to reposition it, or use the arrow keys. Zoom in to crop closer.</p>
                <canvas tabindex="0" aria-label="Crop preview" aria-describedby="crop-instructions"></canvas>
                <label>Zoom <input type="range" min="1" max="4" step="0.01" value="1"></label>
                <p role="status"></p>
                <div class="crop-actions"><button value="cancel" autofocus>Cancel</button><button value="apply">Use crop</button></div>
            </form>`;
        const canvas = dialog.querySelector("canvas"), context = canvas.getContext("2d");
        const slider = dialog.querySelector("input"), status = dialog.querySelector("[role=status]");
        const apply = dialog.querySelector('[value="apply"]');
        const baseWidth = Math.min(bitmap.width, bitmap.height * aspect);
        const baseHeight = baseWidth / aspect;
        const maxEdge = shape === "avatar" ? 512 : 1600;
        let centerX = bitmap.width / 2, centerY = bitmap.height / 2, drag;

        function selection() {
            const width = baseWidth / Number(slider.value), height = baseHeight / Number(slider.value);
            centerX = Math.max(width / 2, Math.min(bitmap.width - width / 2, centerX));
            centerY = Math.max(height / 2, Math.min(bitmap.height - height / 2, centerY));
            return [centerX - width / 2, centerY - height / 2, width, height];
        }
        function paint() {
            context.clearRect(0, 0, canvas.width, canvas.height);
            context.drawImage(bitmap, ...selection(), 0, 0, canvas.width, canvas.height);
        }
        const previewRatio=Math.min(640 / baseWidth, 400 / baseHeight);
        canvas.width = Math.max(1, Math.round(baseWidth * previewRatio));
        canvas.height = Math.max(1, Math.round(baseHeight * previewRatio));
        slider.oninput = paint;
        canvas.onpointerdown = event => {
            if (drag || event.button !== 0) return;
            canvas.setPointerCapture(event.pointerId);
            drag = event;
        };
        canvas.onpointermove = event => {
            if (drag?.pointerId !== event.pointerId) return;
            const [, , width, height] = selection(), bounds = canvas.getBoundingClientRect();
            centerX -= (event.clientX - drag.clientX) * width / bounds.width;
            centerY -= (event.clientY - drag.clientY) * height / bounds.height;
            drag = event;
            paint();
        };
        canvas.onlostpointercapture = () => { drag = null; };
        canvas.onkeydown = event => {
            const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
            if (!step) return;
            event.preventDefault();
            const [, , width, height] = selection();
            centerX += step[0] * width * .04;
            centerY += step[1] * height * .04;
            paint();
        };

        dialog.querySelector("form").onsubmit = async event => {
            if (event.submitter !== apply) return;
            event.preventDefault();
            if (apply.disabled) return;
            apply.disabled = true;
            try {
                const output = document.createElement("canvas"), target = output.getContext("2d");
                const region = selection();
                let scale = Math.min(1, maxEdge / Math.max(region[2], region[3]));
                let blob;
                do {
                    output.width = Math.max(1, Math.round(region[2] * scale));
                    output.height = Math.max(1, Math.round(region[3] * scale));
                    target.drawImage(bitmap, ...region, 0, 0, output.width, output.height);
                    blob = await new Promise(resolve => output.toBlob(resolve, file.type, .92));
                    scale *= .75;
                } while (blob?.size > limit);
                if (!dialog.open || input.files[0] !== file) return;
                if (!blob || blob.type !== file.type) throw Error("Could not save this crop. You can still use the original.");
                const transfer = new DataTransfer();
                transfer.items.add(new File([blob], file.name, { type: file.type }));
                input.files = transfer.files;
                input.dispatchEvent(new Event("change", { bubbles: true }));
                dialog.close();
            } catch (error) {
                status.textContent = error.message;
            } finally { apply.disabled = false; }
        };
        dialog.addEventListener("close", () => { bitmap.close(); dialog.remove(); }, { once: true });
        document.body.append(dialog);
        paint();
        if (input.files[0] !== file || !input.isConnected) { bitmap.close(); dialog.remove(); return; }
        dialog.showModal();
    }

    function attach(input, shape) {
        if (!input) return;
        const box = document.createElement("div"), button = document.createElement("button"), status = document.createElement("span");
        box.className = "crop-tools";
        button.type = "button";
        button.textContent = `Crop ${shapes[shape]?.[1] || "image"}`;
        status.setAttribute("role", "status");
        button.onclick = async () => {
            const file = input.files[0];
            if (!file) { status.textContent = "Choose an image first."; input.focus(); return; }
            button.disabled = true;
            status.textContent = "";
            try { await crop(input, file, shape); }
            catch (error) { status.textContent = error.message || "Could not open this image."; }
            finally { button.disabled = false; }
        };
        input.addEventListener("change", () => { status.textContent = ""; });
        box.append(button, status);
        (input.closest("label") || input).after(box);
    }
    window.attachImageCrop = attach;
    document.addEventListener("DOMContentLoaded", () => {
        for (const [selector, shape] of [["#profilePictureFile","avatar"], ["#banner_path","banner"], ["#background_path","background"], ["#postImage"], ["#release-form [name=art]","cover"]]) {
            attach(document.querySelector(selector), shape);
        }
    });
})();
