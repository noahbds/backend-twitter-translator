// ==UserScript==
// @name         Twitter Polyglot V3 (Smart Batching)
// @namespace    http://tampermonkey.net/
// @version      3.1
// @description  Efficiently translates visible tweets using local backend.
// @author       You
// @match        https://twitter.com/*
// @match        https://x.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @run-at       document-end
// ==/UserScript==

(() => {
    "use strict";

    // --- Config ---
    const CONFIG = {
        API_URL: "http://localhost:3000/translate",
        TARGET_LANG: "en", // Translate into English
        ALLOWED_LANGS: ["en", "fr"], // Do NOT translate these source languages
        BATCH_DELAY: 250,  // Wait 250ms to group tweets
        ROOT_MARGIN: "200px" // Pre-translate tweets 200px before they enter view
    };

    // --- Styling ---
    GM_addStyle(`
       .tm-translated-text {
            font-family: TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            font-size: 15px;
            line-height: 20px;
            margin-top: 8px;
            padding: 8px 12px;
            background: rgba(29, 155, 240, 0.1); /* Twitter Blue Tint */
            border-left: 3px solid rgb(29, 155, 240);
            border-radius: 4px;
            color: var(--twitter-text-color, inherit);
        }
       .tm-meta {
            font-size: 11px;
            font-weight: 700;
            opacity: 0.7;
            margin-bottom: 4px;
            display: block;
            text-transform: uppercase;
        }
    `);

    // --- State ---
    const State = {
        observed: new WeakSet(),
        processed: new WeakSet(),
        queue: new Map(), // Map<Element, String>
        timer: null
    };

    // --- Batch Processor ---
    function processBatch() {
        if (State.queue.size === 0) return;

        const batch = new Map(State.queue);
        State.queue.clear();
        State.timer = null;

        const elements = Array.from(batch.keys());
        const texts = Array.from(batch.values());

        console.log(`[Polyglot] Batching ${texts.length} tweets...`);

        GM_xmlhttpRequest({
            method: "POST",
            url: CONFIG.API_URL,
            headers: { "Content-Type": "application/json" },
            data: JSON.stringify({ text: texts, targetLang: CONFIG.TARGET_LANG }),
            onload: (res) => {
                try {
                    const data = JSON.parse(res.responseText);
                    if (data.translations) {
                        data.translations.forEach((result, i) => {
                            injectTranslation(elements[i], result);
                        });
                    }
                } catch (e) {
                    console.error("[Polyglot] JSON Parse error", e);
                }
            },
            onerror: (err) => console.error("[Polyglot] Network error", err)
        });
    }

    function queueTranslation(element) {
        const text = element.innerText.replace(/\n/g, ' ').trim();
        if (!text || text.length < 2) return;

        // Skip if tweet is already in an allowed language (en/fr)
        const lang = element.getAttribute("lang");
        if (lang) {
            const normalized = lang.toLowerCase();
            if (CONFIG.ALLOWED_LANGS.some(l => normalized.startsWith(l))) return;
        }

        State.queue.set(element, text);

        if (State.timer) clearTimeout(State.timer);
        State.timer = setTimeout(processBatch, CONFIG.BATCH_DELAY);
    }

    // --- UI Injection ---
    function injectTranslation(element, result) {
        if (State.processed.has(element)) return;

        // If translation is identical to source (or error), skip
        if (!result.translated || result.translated === result.original) return;

        const container = document.createElement("div");
        container.className = "tm-translated-text";

        // Use Twitter's CSS variables for text color if available
        // Note: Twitter uses specific RGB vars, we try to inherit
        container.innerHTML = `
            <span class="tm-meta">
                ${result.provider} • ${result.fromLang? result.fromLang.toUpperCase() : '?'}
            </span>
            <div>${result.translated}</div>
        `;

        element.parentElement.appendChild(container);
        State.processed.add(element);
    }

    // --- Observers ---

    // 1. IntersectionObserver: Triggers when tweet enters viewport
    const viewportObserver = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                const el = entry.target;
                viewportObserver.unobserve(el); // Only process once
                queueTranslation(el);
            }
        });
    }, { rootMargin: CONFIG.ROOT_MARGIN, threshold: 0.1 });

    // 2. MutationObserver: Watches for NEW tweets added to DOM
    const domObserver = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            for (const node of mutation.addedNodes) {
                if (node.nodeType === 1) { // Element
                    // Find tweet text divs inside the new node - ONLY target actual tweet text!
                    const tweetTexts = node.querySelectorAll('[data-testid="tweetText"]');
                    tweetTexts.forEach(el => {
                        if (!State.observed.has(el)) {
                            viewportObserver.observe(el);
                            State.observed.add(el);
                        }
                    });
                    // Also check if the node itself is a tweet text
                    if (node.matches && node.matches('[data-testid="tweetText"]') && !State.observed.has(node)) {
                        viewportObserver.observe(node);
                        State.observed.add(node);
                    }
                }
            }
        }
    });

    // --- Init ---
    function init() {
        console.log("🚀 Twitter Polyglot V3 Started");

        // Observe body for new tweets appearing
        domObserver.observe(document.body, { childList: true, subtree: true });

        // Catch initial tweets - ONLY target actual tweet text!
        document.querySelectorAll('[data-testid="tweetText"]').forEach(el => {
            viewportObserver.observe(el);
            State.observed.add(el);
        });
    }

    // Wait for page load
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();