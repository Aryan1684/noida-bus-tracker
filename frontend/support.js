(() => {
    "use strict";

    const egg = document.querySelector(".support-egg");
    // Native Fleet Map uses bundled assets; the remote support card remains the native entry point.
    if (location.protocol === "file:" || new URLSearchParams(location.search).has("appAnalytics")) {
        if (egg) egg.hidden = true;
        return;
    }

    // Update only after reconciling this campaign's receipts in Sygil.
    // After editing this total, run node scripts/sync-fundraiser.mjs to refresh Android cards.
    const confirmedINR = 100;
    const goalINR = 2500;
    const funded = confirmedINR >= goalINR;
    const money = value => "₹" + value.toLocaleString("en-IN");
    const goal = money(goalINR);

    document.querySelectorAll("[data-play-meter]").forEach(meter => {
        meter.innerHTML = `
            <span class="play-totals"><span><bdi>${money(confirmedINR)}</bdi> confirmed</span>
                <span>${funded ? "Goal reached" : "Goal"} · ${goal}</span></span>
            <progress aria-label="Google Play fundraiser" max="${goalINR}" value="${Math.min(confirmedINR, goalINR)}"></progress>
            <span class="play-caption">Updated manually after payment confirmation</span>`;
    });
    if (funded) {
        const title = document.querySelector("[data-play-title]");
        const message = document.querySelector("[data-play-message]");
        if (title) title.textContent = "Thank you for funding our Google Play registration!";
        if (message) message.textContent = "The community reached our goal.";
        document.querySelector("[data-play-ask]")?.remove();
    }
    const nearby = document.querySelector(".nearby-fundraiser");
    if (nearby && !funded) {
        nearby.querySelector("[data-nearby-total]").textContent = money(confirmedINR) + " / " + goal;
        const bar = nearby.querySelector("progress");
        if (bar) {
            bar.max = goalINR;
            bar.value = confirmedINR;
            bar.setAttribute("aria-valuetext", money(confirmedINR) + " confirmed of " + goal);
        }
        nearby.hidden = false;
    }
    if (!egg) return;
    egg.hidden = false;

    const DELAY = 45000;
    const COOLDOWN = 24 * 60 * 60 * 1000;
    const seenKey = "noidaSupportPromptSeenV1";
    const elapsedKey = "noidaSupportVisibleMsV1";
    function read(storage, key) {
        try { return Number(window[storage].getItem(key)) || 0; } catch (_) { return 0; }
    }
    function write(storage, key, value) {
        try { window[storage].setItem(key, String(value)); } catch (_) { /* private browsing */ }
    }

    let elapsed = Math.max(0, Math.min(DELAY, read("sessionStorage", elapsedKey)));
    let last = performance.now();
    let wasVisible = !document.hidden;
    let shown = false;
    let manual = false;

    const card = document.createElement("aside");
    card.setAttribute("aria-live", "polite");
    card.id = "support-prompt";
    card.className = "support-prompt";
    card.hidden = true;
    card.setAttribute("aria-labelledby", "support-prompt-title");
    card.innerHTML = '<button type="button" class="support-dismiss" aria-label="Dismiss contribution reminder">×</button>' +
        '<div class="support-prompt-content"><span class="support-card-icon" aria-hidden="true">♥</span>' +
        '<div><h2 id="support-prompt-title"></h2><p class="support-prompt-copy"></p></div></div>' +
        '<a class="support-prompt-action" href="support.html" target="_blank" rel="noopener noreferrer">View fundraiser <span aria-hidden="true">↗</span></a>';
    document.body.appendChild(card);
    egg.setAttribute("aria-controls", card.id);
    egg.setAttribute("aria-expanded", "false");

    function remember() {
        shown = true;
        write("localStorage", seenKey, Date.now());
        write("sessionStorage", elapsedKey, 0);
    }

    function close() {
        const restore = card.contains(document.activeElement) && manual;
        card.hidden = true;
        egg.setAttribute("aria-expanded", "false");
        if (restore) egg.focus({preventScroll: true});
    }

    function show(fromEgg) {
        manual = fromEgg;
        card.querySelector("h2").textContent = fromEgg ? "You found a little heart!" : "Help us reach Google Play";
        card.querySelector(".support-prompt-copy").textContent = fromEgg
            ? "Help bring our free bus tracker to Google Play."
            : `${money(confirmedINR)} of ${goal} confirmed. Tracking stays free.`;
        if (funded) {
            card.querySelector("h2").textContent = "We reached our goal!";
            card.querySelector(".support-prompt-copy").textContent = "Thank you for helping fund Google Play registration.";
        }
        remember();
        card.hidden = false;
        egg.setAttribute("aria-expanded", "true");
        if (fromEgg) {
            card.querySelector(".support-dismiss").focus({preventScroll: true});
        }
    }

    function modalVisible() {
        return [...document.querySelectorAll('dialog[open], [aria-modal="true"]')].some(node =>
            !node.hidden && node.getClientRects().length && getComputedStyle(node).visibility !== "hidden");
    }

    // Use the same card and daily limit whether the rider sees the welcome screen or skips it.
    function eligible() {
        const seen = read("localStorage", seenKey);
        return !funded && !shown && !(seen > 0 && Date.now() - seen < COOLDOWN);
    }

    // The welcome buttons hide their dialog before the click bubbles to the document.
    // Leave the feedback path alone so the prompt never covers the feedback form.
    const welcome = document.getElementById("warningModal");
    if (welcome) document.addEventListener("click", event => {
        if (!event.target.closest?.("#warningAcceptBtn, #warningCloseBtn") ||
            !welcome.classList.contains("hidden") || document.hidden || !eligible() || modalVisible()) return;
        show(false);
    });

    function tick() {
        const now = performance.now();
        const visible = !document.hidden;
        if (wasVisible && visible) elapsed = Math.min(DELAY, elapsed + Math.max(0, now - last));
        wasVisible = visible;
        last = now;
        if (!eligible()) return;
        write("sessionStorage", elapsedKey, elapsed);
        if (!visible || elapsed < DELAY || modalVisible() ||
            document.activeElement?.matches("input, textarea, select, [contenteditable=true]")) return;
        show(false);
    }

    egg.addEventListener("click", () => {
        if (!card.hidden && manual) close();
        else if (!modalVisible()) show(true);
    });
    card.querySelector(".support-dismiss").addEventListener("click", close);
    card.querySelector("a").addEventListener("click", close);
    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && !card.hidden && !modalVisible()) close();
    });
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pagehide", () => {
        if (!shown && !document.hidden) {
            elapsed = Math.min(DELAY, elapsed + Math.max(0, performance.now() - last));
            write("sessionStorage", elapsedKey, elapsed);
        }
    });
    setInterval(tick, 1000);
})();
