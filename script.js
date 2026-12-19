/* =========================================================
   PRIYATAM EDITS — MAIN SCRIPT
   Website + Portfolio + Feedback + FAQ + Chatbot
   ========================================================= */
const heroVideo = document.getElementById("heroVideo");
const soundBtn = document.getElementById("sound");

if (heroVideo) {

    heroVideo.muted = true;

    function playHeroVideo() {

        const promise = heroVideo.play();

        if (promise !== undefined) {
            promise.catch(() => {});
        }

    }

    playHeroVideo();

    document.addEventListener("visibilitychange", () => {

        if (!document.hidden) {
            playHeroVideo();
        }

    });

}

/* =========================================================
   HERO SOUND
========================================================= */

if (soundBtn && heroVideo) {

    soundBtn.addEventListener("click", () => {

        heroVideo.muted = !heroVideo.muted;

        if (heroVideo.muted) {

            soundBtn.textContent = "🔇 Sound Off";

        } else {

            heroVideo.volume = 0.7;

            soundBtn.textContent = "🔊 Sound On";

            const promise = heroVideo.play();

            if (promise !== undefined) {
                promise.catch(() => {});
            }

        }

    });

}

/* =========================================================
   MOBILE MENU
========================================================= */

/* =========================================================
   MOBILE MENU — FINAL
========================================================= */

const menuBtn = document.getElementById("menu");
const mobileMenu = document.getElementById("mobile");

if (menuBtn && mobileMenu) {

    function openMobileMenu() {
        mobileMenu.classList.add("open");
        menuBtn.setAttribute("aria-expanded", "true");
    }

    function closeMobileMenu() {
        mobileMenu.classList.remove("open");
        menuBtn.setAttribute("aria-expanded", "false");
    }

    menuBtn.addEventListener("click", function (event) {

        event.preventDefault();
        event.stopPropagation();

        if (mobileMenu.classList.contains("open")) {
            closeMobileMenu();
        } else {
            openMobileMenu();
        }

    });


    /* Menu links */

    mobileMenu.querySelectorAll("a").forEach(function (link) {

        link.addEventListener("click", function () {

            closeMobileMenu();

        });

    });


    /* Click outside */

    document.addEventListener("click", function (event) {

        if (
            !mobileMenu.contains(event.target) &&
            !menuBtn.contains(event.target)
        ) {

            closeMobileMenu();

        }

    });


    /* ESC */

    document.addEventListener("keydown", function (event) {

        if (event.key === "Escape") {

            closeMobileMenu();

        }

    });

}


    

/* =========================================================
   PORTFOLIO DATA
========================================================= */

const portfolioData = {
    client: {
        label: "CLIENT PROJECTS",
        title: "Edits built for real brands.",
        description: "Promotional reels, social media content and high-retention edits created for clients.",
        videos: []
    },
    agency: {
        label: "AGENCY WORK",
        title: "Social content made to stand out.",
        description: "Creative campaigns, advertisements and social media edits developed for agency projects.",
        videos: []
    },
    ai: {
        label: "AI - FACELESS",
        title: "AI content built for attention.",
        description: "AI character reels, faceless storytelling, captions, sound design and retention-focused editing.",
        videos: []
    }
};


/* =========================================================
   PORTFOLIO ELEMENTS
========================================================= */

const slider = document.getElementById("slider");

const portfolioTabs =
    document.querySelectorAll(".portfolio-tab");

const portfolioCategoryLabel =
    document.getElementById("portfolioCategoryLabel");

const portfolioCategoryTitle =
    document.getElementById("portfolioCategoryTitle");

const portfolioCategoryDescription =
    document.getElementById("portfolioCategoryDescription");

const portfolioCategoryCount =
    document.getElementById("portfolioCategoryCount");

const prevBtn =
    document.getElementById("prev");

const nextBtn =
    document.getElementById("next");


/* =========================================================
   ESCAPE HTML
========================================================= */

function escapeHTML(value) {

    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

}


/* =========================================================
   CREATE PORTFOLIO CARD
========================================================= */

function createPortfolioCard(video) {
    if (video?.locked || (video?.visibility === "MEMBERS_ONLY" && !video?.signedUrl)) {
        return createLockedPortfolioCard(video.category || currentCategory, video);
    }

    const card =
        document.createElement("article");

    card.className =
        "card drive-card";

    card.innerHTML = `

        <video
            class="drive-frame"
            controls
            playsinline
            preload="metadata"
        >

            <source
                src="${escapeHTML(video.signedUrl)}"
                type="${escapeHTML(video.mimeType || "video/mp4")}"
            >

            Your browser does not support HTML5 video.

        </video>


        <div class="info">

            <div class="portfolio-card-tags">
                <span class="tag">
                    ${escapeHTML(video.type)}
                </span>
                ${video.visibility === "MEMBERS_ONLY"
                    ? '<span class="tag tag-members">Members Only</span>'
                    : video.visibility === "SPECIFIC_CLIENT"
                        ? '<span class="tag tag-members">Client Exclusive</span>'
                        : ""}
            </div>

            <h3>
                ${escapeHTML(video.title)}
            </h3>

            <p>
                <strong>Created for:</strong>
                ${escapeHTML(video.createdFor)}
            </p>

            <p>
                ${escapeHTML(video.description)}
            </p>

            <a
                class="drive-open"
                href="${escapeHTML(video.signedUrl)}"
                target="_blank"
                rel="noopener noreferrer"
            >
                Open Full Video ↗
            </a>

        </div>

    `;

    return card;

}


/* =========================================================
   RENDER PORTFOLIO
========================================================= */

let currentCategory = (() => {
    try {
        const param = new URLSearchParams(window.location.search).get("category");
        return param && Object.prototype.hasOwnProperty.call(portfolioData, param)
            ? param
            : "client";
    } catch {
        return "client";
    }
})();
let portfolioStatus = "loading";
let portfolioViewerAuthenticated = false;
let portfolioErrorMessage = "Published videos are temporarily unavailable.";
let caseStudiesItems = [];

window.showPublicPortfolio = function (videosByCategory, viewerAuthenticated = false, orderedVideos = null) {
    Object.keys(portfolioData).forEach(category => {
        portfolioData[category].videos = Array.isArray(videosByCategory[category])
            ? videosByCategory[category]
            : [];
    });
    portfolioViewerAuthenticated = Boolean(viewerAuthenticated);
    caseStudiesItems = Array.isArray(orderedVideos)
        ? orderedVideos
        : Object.keys(portfolioData).flatMap(category =>
            (portfolioData[category]?.videos || []).map(video => ({ ...video, category }))
        );
    portfolioStatus = "ready";
    renderPortfolio(currentCategory);
    window.updateCaseStudiesShowcase?.();
};

window.showPublicPortfolioUnavailable = function (message) {
    Object.values(portfolioData).forEach(category => {
        category.videos = [];
    });
    caseStudiesItems = [];
    portfolioViewerAuthenticated = false;
    portfolioErrorMessage = typeof message === "string" && message.trim()
        ? message
        : "Published videos are temporarily unavailable.";
    portfolioStatus = "error";
    renderPortfolio(currentCategory);
    window.updateCaseStudiesShowcase?.();
};

const membersLoginModal = document.getElementById("membersLoginModal");
const membersLoginCard = document.getElementById("membersLoginCard");
const membersLoginClose = document.getElementById("membersLoginClose");
const membersLoginAction = document.getElementById("membersLoginAction");
let membersLoginLastTrigger = null;

function openMembersLoginPopup(category = currentCategory, trigger = null) {
    if (!membersLoginModal || !membersLoginCard) return;
    membersLoginLastTrigger = trigger || document.activeElement;
    if (membersLoginAction) {
        const safeCategory = Object.prototype.hasOwnProperty.call(portfolioData, category)
            ? category
            : "client";
        membersLoginAction.href = `login.html?next=portfolio&category=${encodeURIComponent(safeCategory)}`;
    }
    membersLoginModal.hidden = false;
    document.body.classList.add("members-modal-open");
    requestAnimationFrame(() => {
        membersLoginModal.classList.add("is-open");
    });
    membersLoginClose?.focus();
}

function closeMembersLoginPopup() {
    if (!membersLoginModal || membersLoginModal.hidden) return;
    membersLoginModal.classList.remove("is-open");
    membersLoginModal.hidden = true;
    document.body.classList.remove("members-modal-open");
    if (membersLoginCard) {
        membersLoginCard.style.transform = "";
    }
    if (membersLoginLastTrigger && typeof membersLoginLastTrigger.focus === "function") {
        membersLoginLastTrigger.focus();
    }
    membersLoginLastTrigger = null;
}

if (membersLoginModal) {
    membersLoginClose?.addEventListener("click", closeMembersLoginPopup);
    membersLoginModal.addEventListener("click", (event) => {
        if (event.target === membersLoginModal) {
            closeMembersLoginPopup();
        }
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !membersLoginModal.hidden) {
            closeMembersLoginPopup();
        }
    });
    if (membersLoginCard && window.matchMedia && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        membersLoginCard.addEventListener("mousemove", (event) => {
            if (window.innerWidth <= 768) return;
            const rect = membersLoginCard.getBoundingClientRect();
            const relX = (event.clientX - rect.left) / rect.width - 0.5;
            const relY = (event.clientY - rect.top) / rect.height - 0.5;
            membersLoginCard.style.transform =
                `perspective(900px) rotateX(${(-relY * 5).toFixed(2)}deg) rotateY(${(relX * 5).toFixed(2)}deg)`;
        });
        membersLoginCard.addEventListener("mouseleave", () => {
            membersLoginCard.style.transform = "";
        });
    }
}

function createLockedPortfolioCard(category, item = null) {
    const card = document.createElement("article");
    card.className = "card drive-card drive-card--locked";
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-label", "Members only video. Open login popup to watch.");
    card.dataset.membersLockCard = "true";

    const label = portfolioData[category]?.label || "MEMBERS SHOWCASE";
    const title = item?.title || "Private Member Showcase";
    const createdFor = item?.createdFor || "Registered Members";
    const description = item?.description ||
        "Exclusive client and member edits are available after signing in.";
    card.innerHTML = `
        <div class="drive-frame drive-frame--locked">
            <span class="locked-frame-glow" aria-hidden="true"></span>
            <div class="locked-frame-orb" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false">
                    <rect x="4" y="11" width="16" height="10" rx="2.5"></rect>
                    <path d="M8 11V7.5a4 4 0 0 1 8 0V11"></path>
                    <circle cx="12" cy="16" r="1.2" fill="currentColor" stroke="none"></circle>
                </svg>
            </div>
            <span class="locked-frame-badge">🔒 MEMBERS ONLY</span>
            <p class="locked-frame-hint">Click to unlock member showcase</p>
        </div>

        <div class="info">
            <div class="portfolio-card-tags">
                <span class="tag">${escapeHTML(label)}</span>
                <span class="tag tag-members">Members Only</span>
            </div>
            <h3>${escapeHTML(title)}</h3>
            <p>
                <strong>Access:</strong> ${escapeHTML(createdFor)}
            </p>
            <p>
                ${escapeHTML(description)}
            </p>
            <span class="drive-open drive-open--locked">
                Login to Watch →
            </span>
        </div>
    `;

    const triggerPopup = (event) => {
        event.preventDefault();
        openMembersLoginPopup(category, card);
    };
    card.addEventListener("click", triggerPopup);
    card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
            triggerPopup(event);
        }
    });
    return card;
}

function renderPortfolio(category = "client") {

    if (!slider) return;

    const data =
        portfolioData[category];

    if (!data) return;

    currentCategory = category;
    portfolioTabs.forEach(item => {
        item.classList.toggle("active", item.dataset.category === category);
    });


    if (portfolioCategoryLabel) {

        portfolioCategoryLabel.textContent =
            data.label;

    }


    if (portfolioCategoryTitle) {

        portfolioCategoryTitle.textContent =
            data.title;

    }


    if (portfolioCategoryDescription) {

        portfolioCategoryDescription.textContent =
            data.description;

    }

    if (portfolioCategoryCount) {
        if (portfolioStatus !== "ready") {
            portfolioCategoryCount.textContent = "";
        } else if (data.videos.length > 0) {
            const count = data.videos.length;
            if (portfolioViewerAuthenticated && typeof animateVerifiedPortfolioCount === "function") {
                animateVerifiedPortfolioCount(portfolioCategoryCount, count);
            } else {
                portfolioCategoryCount.textContent = portfolioViewerAuthenticated
                    ? `${count} ${count === 1 ? "Video" : "Videos"}`
                    : `${count} Public · Members Vault`;
            }
        } else {
            portfolioCategoryCount.textContent = portfolioViewerAuthenticated
                ? "0 Videos"
                : "Members Only Vault";
        }
    }


    slider.innerHTML = "";


    if (portfolioStatus !== "ready") {
        const status = document.createElement("div");
        status.className = "portfolio-empty-state";
        if (portfolioStatus === "loading") {
            status.classList.add("is-loading-state");
        }
        status.setAttribute("role", "status");
        status.textContent = portfolioStatus === "loading"
            ? "Loading published showcase videos…"
            : portfolioErrorMessage;
        slider.appendChild(status);
        slider.scrollLeft = 0;
        updatePortfolioButtons();
        return;
    }

    if (!data.videos.length) {
        if (!portfolioViewerAuthenticated) {
            slider.appendChild(createLockedPortfolioCard(category));
        } else {
            slider.innerHTML = '<div class="portfolio-empty-state">No approved videos are available in this category yet.</div>';
        }
        slider.scrollLeft = 0;
        updatePortfolioButtons();
        return;
    }

    let hasLockedCard = false;
    data.videos.forEach(video => {
        if (video?.locked || (video?.visibility === "MEMBERS_ONLY" && !video?.signedUrl)) {
            hasLockedCard = true;
        }
        slider.appendChild(createPortfolioCard(video));
    });
    if (!portfolioViewerAuthenticated && !hasLockedCard) {
        slider.appendChild(createLockedPortfolioCard(category));
    }


    slider.scrollTo({

        left: 0,

        behavior: "smooth"

    });


    updatePortfolioButtons();

}


/* =========================================================
   PORTFOLIO TABS
========================================================= */

portfolioTabs.forEach(tab => {

    tab.addEventListener("click", () => {

        portfolioTabs.forEach(item => {

            item.classList.remove("active");

        });

        tab.classList.add("active");


        const category =
            tab.dataset.category;

        renderPortfolio(category);

    });

});


/* =========================================================
   PORTFOLIO SLIDER
========================================================= */

function getScrollAmount() {

    if (!slider) return 0;


    const firstCard =
        slider.querySelector(".card");


    if (!firstCard) {

        return 330;

    }


    const cardWidth =
        firstCard.getBoundingClientRect().width;


    return cardWidth + 20;

}


if (nextBtn && slider) {

    nextBtn.addEventListener("click", () => {

        slider.scrollBy({

            left: getScrollAmount(),

            behavior: "smooth"

        });

    });

}


if (prevBtn && slider) {

    prevBtn.addEventListener("click", () => {

        slider.scrollBy({

            left: -getScrollAmount(),

            behavior: "smooth"

        });

    });

}


/* =========================================================
   UPDATE SLIDER BUTTONS
========================================================= */

function updatePortfolioButtons() {

    if (!slider) return;


    if (prevBtn) {

        prevBtn.disabled =
            slider.scrollLeft <= 5;

    }


    if (nextBtn) {

        const maxScroll =
            slider.scrollWidth -
            slider.clientWidth;

        nextBtn.disabled =
            slider.scrollLeft >= maxScroll - 5;

    }

}


if (slider) {

    slider.addEventListener(
        "scroll",
        updatePortfolioButtons
    );

    window.addEventListener(
        "resize",
        updatePortfolioButtons
    );

}


/* =========================================================
   INITIAL PORTFOLIO
========================================================= */

renderPortfolio(currentCategory);


/* =========================================================
   FOOTER YEAR
========================================================= */

const footerYearEl = document.getElementById("footerYear");
if (footerYearEl) {
    footerYearEl.textContent = String(new Date().getFullYear());
}


/* =========================================================
   FEEDBACK SYSTEM (AUTHENTICATED + MODERATED)
========================================================= */

const feedbackForm = document.getElementById("feedbackForm");
const nameInput = document.getElementById("name");
const emailInput = document.getElementById("feedbackEmail");
const categorySelect = document.getElementById("feedbackCategory");
const feedbackText = document.getElementById("text");
const websiteHoneypot = document.getElementById("feedbackWebsite");
const feedbackCharCount = document.getElementById("feedbackCharCount");
const feedbackStatus = document.getElementById("feedbackStatus");
const feedbackAuthGate = document.getElementById("feedbackAuthGate");
const feedbackVerifiedChip = document.getElementById("feedbackVerifiedChip");
const feedbackVerifiedText = document.getElementById("feedbackVerifiedText");
const submitFeedback = document.getElementById("submit");
const submitLabel = submitFeedback
    ? submitFeedback.querySelector("[data-feedback-submit-label]")
    : null;
const reviews = document.getElementById("reviews");
const stars = document.querySelectorAll(".star");
const ratingLabel = document.getElementById("feedbackRatingLabel");

const FEEDBACK_COOLDOWN_KEY = "priyatam_feedback_cooldown_until";
const FEEDBACK_DUP_GUARD_KEY = "priyatam_feedback_recent_hashes";
const FEEDBACK_COOLDOWN_MS = 60000;
const FEEDBACK_MIN_DWELL_MS = 1200;
const feedbackLoadedAt = Date.now();
let selectedRating = 5;
let feedbackAuthState = window.PRIYATAM_AUTH_STATE || { session: null, profile: null };

function updateStars() {
    stars.forEach(star => {
        const rating = Number(star.dataset.r);
        const isActive = rating <= selectedRating;
        star.classList.toggle("active", isActive);
        star.setAttribute("aria-pressed", String(rating === selectedRating));
    });
    if (ratingLabel) {
        ratingLabel.textContent = `${selectedRating} / 5 ${selectedRating === 1 ? "star" : "stars"}`;
    }
}

stars.forEach(star => {
    star.addEventListener("click", () => {
        selectedRating = Number(star.dataset.r) || 5;
        updateStars();
    });
});

updateStars();

function updateFeedbackCharCount() {
    if (!feedbackText || !feedbackCharCount) return;
    const len = feedbackText.value.length;
    feedbackCharCount.textContent = `${len} / 600`;
}

if (feedbackText) {
    feedbackText.addEventListener("input", updateFeedbackCharCount);
    updateFeedbackCharCount();
}

function setFeedbackLoading(isLoading) {
    if (!submitFeedback) return;
    submitFeedback.disabled = isLoading;
    submitFeedback.classList.toggle("is-loading", isLoading);
    if (submitLabel) {
        submitLabel.textContent = isLoading
            ? "Submitting..."
            : (submitFeedback.dataset.defaultLabel || "Submit Feedback →");
    }
}

function showFeedbackStatus(type, text, actionHref = "", actionLabel = "Send Feedback via Email →") {
    if (!feedbackStatus) return;
    feedbackStatus.dataset.state = type;
    feedbackStatus.innerHTML = "";
    const msgEl = document.createElement("p");
    msgEl.textContent = text;
    feedbackStatus.appendChild(msgEl);

    if (actionHref) {
        const fallbackLink = document.createElement("a");
        fallbackLink.className = "feedback-fallback-link";
        fallbackLink.href = actionHref;
        if (actionHref.startsWith("mailto:")) {
            fallbackLink.rel = "noopener noreferrer";
        }
        fallbackLink.textContent = actionLabel;
        feedbackStatus.appendChild(fallbackLink);
    }

    feedbackStatus.hidden = false;
}

function clearFeedbackStatus() {
    if (!feedbackStatus) return;
    feedbackStatus.hidden = true;
    feedbackStatus.innerHTML = "";
    delete feedbackStatus.dataset.state;
}

function applyFeedbackAuthState(nextState) {
    feedbackAuthState = nextState && nextState.session?.user ? nextState : { session: null, profile: null };
    const isAuthenticated = Boolean(feedbackAuthState.session?.access_token && feedbackAuthState.profile);

    if (feedbackAuthGate) feedbackAuthGate.hidden = isAuthenticated;
    if (feedbackVerifiedChip) feedbackVerifiedChip.hidden = !isAuthenticated;

    if (isAuthenticated) {
        const verifiedName = feedbackAuthState.profile.full_name || feedbackAuthState.profile.displayName || "";
        const verifiedEmail = feedbackAuthState.profile.email || feedbackAuthState.session.user.email || "";
        if (feedbackVerifiedText) {
            feedbackVerifiedText.textContent = `Signed in as ${verifiedName || "Client"}${verifiedEmail ? ` (${verifiedEmail})` : ""}`;
        }
        if (nameInput && !nameInput.value.trim() && verifiedName) {
            nameInput.value = verifiedName;
        }
        if (emailInput) {
            emailInput.value = verifiedEmail;
        }
    } else if (emailInput) {
        emailInput.value = "";
    }
}

window.addEventListener("priyatam:auth-changed", (event) => {
    applyFeedbackAuthState(event.detail);
});
applyFeedbackAuthState(feedbackAuthState);

function buildFeedbackEmailHref(payload) {
    const subject = encodeURIComponent(`Website Feedback — ${payload.category}`);
    const body = encodeURIComponent(
        `Name: ${payload.name}\nAccount Email: ${payload.email || "Unauthenticated visitor"}\nCategory: ${payload.category}\nRating: ${payload.rating}/5\n\nFeedback:\n${payload.message}`
    );
    return `mailto:Priyatamkumar84@gmail.com?subject=${subject}&body=${body}`;
}

function formatReviewDate(iso) {
    if (!iso) return "";
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return "";
    return dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function renderApprovedReviews(items) {
    if (!reviews) return;
    const list = Array.isArray(items) ? items : [];
    const headerHTML = `
        <div class="reviews-head">
            <span class="reviews-eyebrow">VERIFIED CLIENT REVIEWS</span>
            <h3>Client Experiences</h3>
        </div>
    `;

    if (list.length === 0) {
        reviews.innerHTML = `
            ${headerHTML}
            <p class="none">
                No verified client reviews have been published yet. Approved client feedback appears here after studio review.
            </p>
        `;
        return;
    }

    reviews.innerHTML = headerHTML;
    list.forEach(item => {
        const box = document.createElement("article");
        box.className = "feedback-item";
        const rating = Math.min(5, Math.max(1, Number(item.rating) || 5));
        const displayName = item.display_name || item.name || "Verified Client";
        const category = item.category ? `<span class="feedback-item-category">${escapeHTML(item.category)}</span>` : "";
        const dateLabel = formatReviewDate(item.created_at);
        box.innerHTML = `
            <div class="feedback-item-top">
                <div>
                    <div class="feedback-name">${escapeHTML(displayName)}</div>
                    ${dateLabel ? `<small class="feedback-date">Verified Client · ${escapeHTML(dateLabel)}</small>` : ""}
                </div>
                <div class="feedback-stars" aria-label="${rating} out of 5 stars">${"★".repeat(rating)}${"☆".repeat(5 - rating)}</div>
            </div>
            ${category}
            <p>${escapeHTML(item.message || "")}</p>
        `;
        reviews.appendChild(box);
    });
}

async function loadApprovedFeedback() {
    if (!reviews) return;
    const cfg = window.PRIYATAM_SUPABASE_CONFIG;
    if (!cfg || !cfg.url || !cfg.publishableKey) {
        renderApprovedReviews([]);
        return;
    }
    try {
        const res = await fetch(
            `${cfg.url.replace(/\/+$/, "")}/rest/v1/client_feedback?select=id,display_name,category,rating,message,created_at&status=eq.approved&order=created_at.desc&limit=24`,
            {
                headers: {
                    "apikey": cfg.publishableKey,
                    "Authorization": `Bearer ${cfg.publishableKey}`,
                    "Accept": "application/json"
                }
            }
        );
        if (!res.ok) {
            renderApprovedReviews([]);
            return;
        }
        const rows = await res.json();
        renderApprovedReviews(Array.isArray(rows) ? rows : []);
    } catch {
        renderApprovedReviews([]);
    }
}

async function submitFeedbackToBackend(payload, accessToken) {
    const cfg = window.PRIYATAM_SUPABASE_CONFIG;
    if (!cfg || !cfg.url || !cfg.publishableKey) {
        return { ok: false, reason: "config_missing" };
    }

    const endpoint = `${cfg.url.replace(/\/+$/, "")}/functions/v1/submit-feedback`;
    try {
        const response = await fetch(endpoint, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "apikey": cfg.publishableKey,
                "Authorization": `Bearer ${accessToken}`
            },
            body: JSON.stringify(payload)
        });

        let body = null;
        try {
            body = await response.json();
        } catch {
            body = null;
        }

        if (response.ok && body && body.saved === true) {
            return { ok: true, body };
        }

        if (response.status === 401 || response.status === 403) {
            return {
                ok: false,
                reason: "auth_required",
                status: response.status,
                message: body?.error || "Please sign in with your client account before submitting feedback."
            };
        }

        if (response.status === 409) {
            return {
                ok: false,
                reason: "duplicate",
                status: 409,
                message: body?.error || "You have already submitted this feedback."
            };
        }

        if (response.status === 404 || response.status === 501) {
            return { ok: false, reason: "backend_not_deployed", status: response.status };
        }

        return {
            ok: false,
            reason: "server_error",
            status: response.status,
            message: body?.error || "Unable to submit feedback right now."
        };
    } catch {
        return { ok: false, reason: "network_error" };
    }
}

if (feedbackForm) {
    feedbackForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        clearFeedbackStatus();

        if (!feedbackAuthState.session?.access_token || !feedbackAuthState.profile) {
            showFeedbackStatus(
                "error",
                "Please sign in with your Priyatam Edits client account to submit verified feedback.",
                "login.html?next=feedback",
                "Sign In to Submit Feedback →"
            );
            return;
        }

        if (websiteHoneypot && websiteHoneypot.value.trim() !== "") {
            showFeedbackStatus("error", "Submission rejected by spam protection.");
            return;
        }

        if (Date.now() - feedbackLoadedAt < FEEDBACK_MIN_DWELL_MS) {
            showFeedbackStatus("error", "Please take a moment to review your feedback before submitting.");
            return;
        }

        try {
            const cooldownUntil = Number(sessionStorage.getItem(FEEDBACK_COOLDOWN_KEY) || "0");
            if (cooldownUntil > Date.now()) {
                const waitSec = Math.ceil((cooldownUntil - Date.now()) / 1000);
                showFeedbackStatus("info", `Please wait ${waitSec}s before submitting another review.`);
                return;
            }
        } catch {
            // sessionStorage optional
        }

        const name = nameInput ? nameInput.value.trim() : "";
        const category = categorySelect ? categorySelect.value.trim() : "";
        const message = feedbackText ? feedbackText.value.trim() : "";
        const accountEmail = feedbackAuthState.profile.email || feedbackAuthState.session.user.email || "";

        if (name.length < 2 || name.length > 60) {
            showFeedbackStatus("error", "Please enter your name (2 to 60 characters).");
            if (nameInput) nameInput.focus();
            return;
        }

        if (!category) {
            showFeedbackStatus("error", "Please choose a feedback category.");
            if (categorySelect) categorySelect.focus();
            return;
        }

        if (message.length < 10 || message.length > 600) {
            showFeedbackStatus("error", "Please write at least 10 characters of feedback (max 600).");
            if (feedbackText) feedbackText.focus();
            return;
        }

        const normalizedMsgKey = message.replace(/\s+/g, " ").toLowerCase();
        try {
            const prev = JSON.parse(sessionStorage.getItem(FEEDBACK_DUP_GUARD_KEY) || "[]");
            if (Array.isArray(prev) && prev.includes(normalizedMsgKey)) {
                showFeedbackStatus("error", "Duplicate submission blocked — you already submitted this feedback.");
                return;
            }
        } catch {
            // ignore storage errors
        }

        const payload = {
            name,
            category,
            rating: selectedRating,
            message,
            website: websiteHoneypot ? websiteHoneypot.value : ""
        };

        setFeedbackLoading(true);
        const result = await submitFeedbackToBackend(payload, feedbackAuthState.session.access_token);
        setFeedbackLoading(false);

        if (result.ok) {
            try {
                sessionStorage.setItem(FEEDBACK_COOLDOWN_KEY, String(Date.now() + FEEDBACK_COOLDOWN_MS));
                const prev = JSON.parse(sessionStorage.getItem(FEEDBACK_DUP_GUARD_KEY) || "[]");
                const updated = Array.isArray(prev) ? prev.slice(-10) : [];
                updated.push(normalizedMsgKey);
                sessionStorage.setItem(FEEDBACK_DUP_GUARD_KEY, JSON.stringify(updated));
            } catch {
                // ignore storage errors
            }
            if (feedbackText) feedbackText.value = "";
            selectedRating = 5;
            updateStars();
            updateFeedbackCharCount();
            showFeedbackStatus("success", "Thank you! Your feedback has been submitted for moderation and will appear once approved.");
            return;
        }

        if (result.reason === "auth_required") {
            showFeedbackStatus("error", result.message, "login.html?next=feedback", "Sign In Again →");
            return;
        }

        if (result.reason === "duplicate") {
            showFeedbackStatus("error", result.message);
            return;
        }

        const mailtoHref = buildFeedbackEmailHref({ ...payload, email: accountEmail });
        if (result.reason === "backend_not_deployed" || result.reason === "config_missing") {
            showFeedbackStatus(
                "info",
                "Online feedback storage is pending activation. You can also send your review directly via email below.",
                mailtoHref
            );
            return;
        }

        showFeedbackStatus(
            "error",
            `${result.message || "Feedback could not be submitted right now."}`,
            mailtoHref
        );
    });
}

void loadApprovedFeedback();


/* =========================================================
   FAQ ACCORDION
========================================================= */

const faqItems =
    document.querySelectorAll(".faq-item");


faqItems.forEach(item => {

    const question =
        item.querySelector(".faq-question");


    if (!question) return;

    question.setAttribute(
        "aria-expanded",
        item.classList.contains("active") ? "true" : "false"
    );

    question.addEventListener(
        "click",
        () => {

            const isOpen =
                item.classList.contains("active");


            faqItems.forEach(otherItem => {

                otherItem.classList.remove("active");
                otherItem.querySelector(".faq-question")?.setAttribute("aria-expanded", "false");

            });


            if (!isOpen) {

                item.classList.add("active");
                question.setAttribute("aria-expanded", "true");

            }

        }
    );

});


/* =========================================================
   SCROLL PROGRESS
========================================================= */

const scrollProgress =
    document.getElementById("progress");


function updateScrollProgress() {

    if (!scrollProgress) return;


    const scrollTop =
        window.scrollY;


    const documentHeight =
        document.documentElement.scrollHeight -
        window.innerHeight;


    if (documentHeight <= 0) {

        scrollProgress.style.width =
            "0%";

        return;

    }


    const percentage =
        (scrollTop / documentHeight) * 100;


    scrollProgress.style.width =
        `${Math.min(
            100,
            Math.max(0, percentage)
        )}%`;

}


window.addEventListener(
    "scroll",
    updateScrollProgress,
    { passive: true }
);


updateScrollProgress();


/* =========================================================
   BACK TO TOP
========================================================= */

const backToTop =
    document.getElementById("top");


if (backToTop) {

    backToTop.addEventListener(
        "click",
        () => {

            window.scrollTo({

                top: 0,

                behavior: "smooth"

            });

        }
    );

}


function updateBackToTop() {

    if (!backToTop) return;


    if (window.scrollY > 500) {

        backToTop.classList.add("show");

    } else {

        backToTop.classList.remove("show");

    }

}


const siteHeaderEl =
    document.querySelector(".header");

function updateHeaderScrollState() {
    if (!siteHeaderEl) return;
    siteHeaderEl.classList.toggle("is-scrolled", window.scrollY > 24);
}

window.addEventListener(
    "scroll",
    () => {
        updateBackToTop();
        updateHeaderScrollState();
    },
    { passive: true }
);

updateHeaderScrollState();


updateBackToTop();


/* =========================================================
   SMOOTH SCROLL
========================================================= */

document
    .querySelectorAll('a[href^="#"]')
    .forEach(link => {

        link.addEventListener(
            "click",
            event => {

                const targetId =
                    link.getAttribute("href");


                if (
                    !targetId ||
                    targetId === "#"
                ) {
                    return;
                }


                const target =
                    document.querySelector(
                        targetId
                    );


                if (!target) return;


                event.preventDefault();


                target.scrollIntoView({

                    behavior: "smooth",

                    block: "start"

                });

            }
        );

    });


/* =========================================================
   IMAGE LAZY LOADING
========================================================= */

document
    .querySelectorAll("img")
    .forEach(img => {

        if (!img.hasAttribute("loading")) {

            img.setAttribute(
                "loading",
                "lazy"
            );

        }

    });



/* PRIYATAM AI ASSISTANT loaded via ai-assistant.js */

/* =========================================================
   PRICING 3D MOUSE TILT
========================================================= */

const pricingVisual = document.querySelector(".pricing-3d-visual");
const pricingAvatar = document.querySelector(".pricing-3d-avatar");

if (pricingVisual && pricingAvatar && window.innerWidth > 700) {

    pricingVisual.addEventListener("mousemove", function (event) {

        const rect = pricingVisual.getBoundingClientRect();

        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;

        const centerX = rect.width / 2;
        const centerY = rect.height / 2;

        const rotateY = ((x - centerX) / centerX) * 6;
        const rotateX = ((centerY - y) / centerY) * 5;

        pricingAvatar.style.transform =
            `translateY(-5px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) scale(1.02)`;

    });

    pricingVisual.addEventListener("mouseleave", function () {

        pricingAvatar.style.transform =
            "translateY(0) rotateX(0deg) rotateY(0deg) scale(1)";

    });

}
/* =========================================================
   PREMIUM PRICING POPUP
========================================================= */

document.addEventListener("DOMContentLoaded", function () {

    const pricingModal = document.getElementById("pricingModal");
    const pricingModalBackdrop =
        document.getElementById("pricingModalBackdrop");

    const pricingModalClose =
        document.getElementById("pricingModalClose");

    const modalPackageName =
        document.getElementById("modalPackageName");

    const modalPackageDescription =
        document.getElementById("modalPackageDescription");

    const modalPrice =
        document.getElementById("modalPrice");

    const modalPriceUnit =
        document.getElementById("modalPriceUnit");

    const modalFeatures =
        document.getElementById("modalFeatures");

    const modalStartBtn =
        document.getElementById("modalStartBtn");


    /* =====================================================
       PACKAGE DATA
    ===================================================== */

    const packages = {

    starter: {
        name: "Starter",
        description:
            "Perfect for creators who want clean and engaging short-form content.",
        price: "CUSTOM QUOTE",
        unit: "",
        features: [
            "1 Reel / Short",
            "Clean cuts",
            "Basic captions",
            "Basic sound design",
            "2 revisions"
        ]
    },

    creator: {
        name: "Creator",
        description:
            "Built for creators who want consistent, polished and engaging content.",
        price: "CUSTOM QUOTE",
        unit: "",
        features: [
            "Advanced editing",
            "Captions + motion",
            "Sound design",
            "Color grading",
            "3 revisions"
        ]
    },

    pro: {
        name: "Pro",
        description:
            "For creators and brands who want premium cinematic editing and stronger visual impact.",
        price: "CUSTOM QUOTE",
        unit: "",
        features: [
            "Premium editing",
            "Advanced motion graphics",
            "Cinematic color",
            "Professional sound design",
            "Priority delivery"
        ]
    }

};


    /* =====================================================
       OPEN POPUP
    ===================================================== */

    function openPricingModal(packageType) {

        const selectedPackage = packages[packageType];

        if (!selectedPackage || !pricingModal) return;


        /* Update content */

        if (modalPackageName) {
            modalPackageName.textContent =
                selectedPackage.name;
        }

        if (modalPackageDescription) {
            modalPackageDescription.textContent =
                selectedPackage.description;
        }

        if (modalPrice) {
            modalPrice.textContent =
                selectedPackage.price;
        }

        if (modalPriceUnit) {
            modalPriceUnit.textContent =
                selectedPackage.unit;
        }


        /* Update features */

        if (modalFeatures) {

            modalFeatures.innerHTML = "";

            selectedPackage.features.forEach(function (feature) {

                const featureElement =
                    document.createElement("div");

                featureElement.className =
                    "modal-feature";

                featureElement.innerHTML = `
                    <span>✓</span>
                    ${feature}
                `;

                modalFeatures.appendChild(
                    featureElement
                );

            });

        }


        /* Open */

        pricingModal.classList.add("active");

        document.body.classList.add(
            "pricing-modal-open"
        );

    }


    /* =====================================================
       CLOSE POPUP
    ===================================================== */

    function closePricingModal() {

        if (!pricingModal) return;

        pricingModal.classList.remove("active");

        document.body.classList.remove(
            "pricing-modal-open"
        );

    }


    /* =====================================================
       PRICING BUTTONS
    ===================================================== */

    const pricingButtons =
        document.querySelectorAll(
            '#pricing .price .btn'
        );


    pricingButtons.forEach(function (button, index) {

        button.addEventListener("click", function (event) {

            const href = button.getAttribute("href") || "";
            if (href.startsWith("booking.html")) {
                return;
            }

            event.preventDefault();

            let packageType;

            if (index === 0) {
                packageType = "starter";
            }

            else if (index === 1) {
                packageType = "creator";
            }

            else if (index === 2) {
                packageType = "pro";
            }

            openPricingModal(packageType);

        });

    });


    /* =====================================================
       CLOSE BUTTON
    ===================================================== */

    if (pricingModalClose) {

        pricingModalClose.addEventListener(
            "click",
            closePricingModal
        );

    }


    /* =====================================================
       BACKDROP CLICK
    ===================================================== */

    if (pricingModalBackdrop) {

        pricingModalBackdrop.addEventListener(
            "click",
            closePricingModal
        );

    }


    /* =====================================================
       ESC KEY
    ===================================================== */

    document.addEventListener(
        "keydown",
        function (event) {

            if (
                event.key === "Escape" &&
                pricingModal.classList.contains("active")
            ) {
                closePricingModal();
            }

        }
    );


    /* =====================================================
       PREVENT BACKGROUND SCROLL
    ===================================================== */

    const pricingModalStyle =
        document.createElement("style");

    pricingModalStyle.innerHTML = `
        body.pricing-modal-open {
            overflow: hidden !important;
        }
    `;

    document.head.appendChild(
        pricingModalStyle
    );

});
/* =========================================================
   PRICING POPUP — 3D MOUSE TILT
========================================================= */

document.addEventListener("DOMContentLoaded", function () {

    const modalCard =
        document.getElementById("pricingModalCard");

    const modalVisual =
        document.querySelector(".pricing-modal-visual");

    const modalAvatar =
        document.querySelector(".pricing-modal-avatar");

    if (!modalCard || !modalVisual || !modalAvatar) return;


    /* Desktop only */

    if (window.innerWidth <= 760) return;


    modalVisual.addEventListener(
        "mousemove",
        function (event) {

            const rect =
                modalVisual.getBoundingClientRect();

            const x =
                event.clientX - rect.left;

            const y =
                event.clientY - rect.top;


            const centerX =
                rect.width / 2;

            const centerY =
                rect.height / 2;


            const rotateY =
                ((x - centerX) / centerX) * 8;

            const rotateX =
                ((centerY - y) / centerY) * 6;


            modalAvatar.style.animation =
                "none";

            modalAvatar.style.transform =
                `
                translateY(-5px)
                rotateX(${rotateX}deg)
                rotateY(${rotateY}deg)
                scale(1.04)
                `;
        }
    );


    /* Reset when mouse leaves */

    modalVisual.addEventListener(
        "mouseleave",
        function () {

            modalAvatar.style.transform =
                "translateY(0) rotateX(0deg) rotateY(0deg) scale(1)";

            modalAvatar.style.animation =
                "modalAvatarFloat 5s ease-in-out infinite";

        }
    );

});
/* =========================================================
   PREMIUM PRICING POPUP — 3D PARALLAX DEPTH
========================================================= */

document.addEventListener("DOMContentLoaded", function () {

    const visual = document.querySelector(".pricing-modal-visual");

    if (!visual || window.innerWidth <= 760) return;

    const avatar = visual.querySelector(".pricing-modal-avatar");
    const orbitOne = visual.querySelector(".orbit-one");
    const orbitTwo = visual.querySelector(".orbit-two");

    const chipOne = visual.querySelector(".chip-one");
    const chipTwo = visual.querySelector(".chip-two");
    const chipThree = visual.querySelector(".chip-three");

    const light = visual.querySelector(".modal-3d-light");


    visual.addEventListener("mousemove", function (event) {

        const rect = visual.getBoundingClientRect();

        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;

        const mouseX =
            (x - rect.width / 2) /
            (rect.width / 2);

        const mouseY =
            (y - rect.height / 2) /
            (rect.height / 2);


        /* ---------------------------------------------
           MAIN CHARACTER — deepest visual
        --------------------------------------------- */

        if (avatar) {

            avatar.style.animation = "none";

            avatar.style.transform = `
                translate3d(
                    ${mouseX * 10}px,
                    ${mouseY * 7}px,
                    35px
                )
                rotateX(${-mouseY * 6}deg)
                rotateY(${mouseX * 9}deg)
                scale(1.04)
            `;
        }


        /* ---------------------------------------------
           ORBIT 1
        --------------------------------------------- */

        if (orbitOne) {

            orbitOne.style.animation = "none";

            orbitOne.style.transform = `
                translate3d(
                    ${mouseX * 8}px,
                    ${mouseY * 5}px,
                    15px
                )
                rotateX(66deg)
                rotateZ(${mouseX * 12 - 18}deg)
            `;
        }


        /* ---------------------------------------------
           ORBIT 2
        --------------------------------------------- */

        if (orbitTwo) {

            orbitTwo.style.animation = "none";

            orbitTwo.style.transform = `
                translate3d(
                    ${mouseX * -6}px,
                    ${mouseY * -4}px,
                    5px
                )
                rotateX(66deg)
                rotateZ(${mouseX * -10 + 38}deg)
            `;
        }


        /* ---------------------------------------------
           FLOATING CHIP 1
        --------------------------------------------- */

        if (chipOne) {

            chipOne.style.animation = "none";

            chipOne.style.transform = `
                translate3d(
                    ${mouseX * -14}px,
                    ${mouseY * -10}px,
                    45px
                )
                rotate(-6deg)
            `;
        }


        /* ---------------------------------------------
           FLOATING CHIP 2
        --------------------------------------------- */

        if (chipTwo) {

            chipTwo.style.animation = "none";

            chipTwo.style.transform = `
                translate3d(
                    ${mouseX * 18}px,
                    ${mouseY * 12}px,
                    65px
                )
                rotate(5deg)
            `;
        }


        /* ---------------------------------------------
           FLOATING CHIP 3
        --------------------------------------------- */

        if (chipThree) {

            chipThree.style.animation = "none";

            chipThree.style.transform = `
                translate3d(
                    ${mouseX * -10}px,
                    ${mouseY * 15}px,
                    30px
                )
                rotate(4deg)
            `;
        }


        /* ---------------------------------------------
           LIGHT
        --------------------------------------------- */

        if (light) {

            light.style.animation = "none";

            light.style.transform = `
                translate3d(
                    ${mouseX * 30}px,
                    ${mouseY * 20}px,
                    80px
                )
            `;
        }

    });


    /* =====================================================
       RESET WHEN MOUSE LEAVES
    ===================================================== */

    visual.addEventListener("mouseleave", function () {

        if (avatar) {
            avatar.style.animation =
                "modalAvatarFloat 5s ease-in-out infinite";

            avatar.style.transform =
                "";
        }

        if (orbitOne) {
            orbitOne.style.animation =
                "orbitSpin 12s linear infinite";

            orbitOne.style.transform =
                "";
        }

        if (orbitTwo) {
            orbitTwo.style.animation =
                "orbitSpinReverse 17s linear infinite";

            orbitTwo.style.transform =
                "";
        }

        if (chipOne) {
            chipOne.style.animation =
                "chipFloatOne 4s ease-in-out infinite";

            chipOne.style.transform =
                "";
        }

        if (chipTwo) {
            chipTwo.style.animation =
                "chipFloatTwo 4.5s ease-in-out infinite";

            chipTwo.style.transform =
                "";
        }

        if (chipThree) {
            chipThree.style.animation =
                "chipFloatThree 5s ease-in-out infinite";

            chipThree.style.transform =
                "";
        }

        if (light) {
            light.style.animation =
                "lightOrbit 6s linear infinite";

            light.style.transform =
                "";
        }

    });

});
/* =========================================================
   PRICING POPUP — PACKAGE SPECIFIC WHATSAPP
========================================================= */

document.addEventListener("DOMContentLoaded", function () {

    const startBtn =
        document.getElementById("modalStartBtn");

    const packageName =
        document.getElementById("modalPackageName");

    const packagePrice =
        document.getElementById("modalPrice");

    const packageUnit =
        document.getElementById("modalPriceUnit");


    if (!startBtn) return;


    startBtn.addEventListener("click", function (event) {

        event.preventDefault();


        const selectedPackage =
            packageName
                ? packageName.textContent.trim()
                : "Video Editing";


        const selectedPrice =
            packagePrice
                ? packagePrice.textContent.trim()
                : "";


        const selectedUnit =
            packageUnit
                ? packageUnit.textContent.trim()
                : "";


        const message =
`Hello Priyatam Edits 👋

I want to discuss the ${selectedPackage} package.

Package: ${selectedPackage}
Price: ${selectedPrice} ${selectedUnit}

I would like to know more about the editing process and delivery.

Thank you!`;


        const whatsappURL =
            "https://wa.me/916205706883?text=" +
            encodeURIComponent(message);


        window.open(
            whatsappURL,
            "_blank",
            "noopener,noreferrer"
        );

    });

});
/* =========================================================
   BEFORE / AFTER SLIDER FUNCTION
========================================================= */

document.addEventListener("DOMContentLoaded", function () {

    const slider = document.querySelector(".before-after");
    const range = document.querySelector(".before-after-range");
    const beforeImage = document.querySelector(".before-image");
    const sliderLine = document.querySelector(".slider-line");

    if (!slider || !range || !beforeImage || !sliderLine) return;

    function updateBeforeAfter(value) {

        beforeImage.style.width = value + "%";
        sliderLine.style.left = value + "%";

    }

    range.addEventListener("input", function () {

        updateBeforeAfter(this.value);

    });

    updateBeforeAfter(range.value);

});

/* =====================================
   PORTFOLIO-BACKED PROJECT SHOWCASE
   (DESKTOP GRID + MOBILE UNIFIED CARD)
===================================== */

(function initializeCaseStudiesShowcase() {
    const caseCategoryLabels = {
        client: "CLIENT PROJECT",
        agency: "AGENCY WORK",
        ai: "AI / FACELESS"
    };
    const caseCategorySubtitles = {
        client: "Client Video Editing",
        agency: "Agency Promotional Reel",
        ai: "AI / Faceless Showcase"
    };

    const mobileQuery = window.matchMedia("(max-width: 768px)");
    let activeIndex = 0;
    let unifiedCard = null;
    let touchStartX = 0;
    let touchStartY = 0;
    let showcaseProjects = [];

    function parseCaseTitleAndSubtitle(rawTitle, category) {
        const cleanTitle = String(rawTitle || "").trim();
        const fallbackSubtitle = caseCategorySubtitles[category] || "Video Editing Showcase";
        const enDashIndex = cleanTitle.indexOf(" – ");
        if (enDashIndex > 0) {
            const left = cleanTitle.slice(0, enDashIndex).trim();
            const right = cleanTitle.slice(enDashIndex + 3).trim();
            if (left && right) {
                return { title: left, subtitle: right };
            }
        }
        return {
            title: cleanTitle || "Featured Project",
            subtitle: fallbackSubtitle
        };
    }

    function visibilityBadgeText(visibility) {
        if (visibility === "MEMBERS_ONLY") return "MEMBERS ONLY";
        if (visibility === "SPECIFIC_CLIENT") return "CLIENT EXCLUSIVE";
        return "";
    }

    function buildShowcaseModels() {
        return caseStudiesItems.map((item, idx) => {
            const category = Object.prototype.hasOwnProperty.call(portfolioData, item?.category)
                ? item.category
                : "client";
            const parsed = parseCaseTitleAndSubtitle(item?.title, category);
            return {
                number: `PROJECT ${String(idx + 1).padStart(2, "0")}`,
                tag: caseCategoryLabels[category] || "CLIENT PROJECT",
                visibilityBadge: visibilityBadgeText(item?.visibility),
                title: parsed.title,
                subtitle: parsed.subtitle,
                goalTitle: "CREATED FOR",
                goalText: (item?.createdFor || "").trim() || parsed.subtitle,
                editTitle: "THE EDIT",
                editText: (item?.description || "").trim() || "Precision editing, clean pacing and audience-focused storytelling.",
                category,
                linkHref: `#work?category=${encodeURIComponent(category)}`,
                linkText: "Explore Portfolio →"
            };
        });
    }

    function navigateToCategory(category) {
        const targetCategory = Object.prototype.hasOwnProperty.call(portfolioData, category)
            ? category
            : "client";
        renderPortfolio(targetCategory);
        const workSection = document.getElementById("work");
        workSection?.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    function createDesktopCaseCard(model) {
        const article = document.createElement("article");
        article.className = "case-card case-visible";

        const badgeMarkup = model.visibilityBadge
            ? `<span class="case-visibility-badge">${escapeHTML(model.visibilityBadge)}</span>`
            : "";

        article.innerHTML = `
            <div class="case-number">${escapeHTML(model.number)}</div>
            <div class="case-content">
                <div class="case-tag-row">
                    <span class="case-tag">${escapeHTML(model.tag)}</span>
                    ${badgeMarkup}
                </div>
                <h3>${escapeHTML(model.title)}</h3>
                <p class="case-subtitle">${escapeHTML(model.subtitle)}</p>
                <div class="case-detail">
                    <strong>${escapeHTML(model.goalTitle)}</strong>
                    <p>${escapeHTML(model.goalText)}</p>
                </div>
                <div class="case-detail">
                    <strong>${escapeHTML(model.editTitle)}</strong>
                    <p>${escapeHTML(model.editText)}</p>
                </div>
                <a href="#work" class="case-link" data-case-category="${escapeHTML(model.category)}">${escapeHTML(model.linkText)}</a>
            </div>
        `;

        const link = article.querySelector(".case-link");
        link?.addEventListener("click", (event) => {
            event.preventDefault();
            navigateToCategory(model.category);
        });
        return article;
    }

    function createLockedCaseCard() {
        const article = document.createElement("article");
        article.className = "case-card case-visible case-locked-card";
        article.innerHTML = `
            <div class="case-number">MEMBERS ONLY</div>
            <div class="case-content">
                <div class="case-tag-row">
                    <span class="case-tag">CLIENT &amp; MEMBER VAULT</span>
                    <span class="case-visibility-badge">🔒 MEMBERS ONLY</span>
                </div>
                <h3>Private Project Showcase</h3>
                <p class="case-subtitle">Client &amp; Agency Case Studies</p>
                <div class="case-detail">
                    <strong>THE ACCESS</strong>
                    <p>Client project cards and showcase breakdowns are restricted to authorized signed-in accounts.</p>
                </div>
                <div class="case-detail">
                    <strong>THE EDIT</strong>
                    <p>Sign in to view authorized client reels, agency campaigns and AI projects.</p>
                </div>
                <button type="button" class="case-link case-unlock-btn">Login to Watch →</button>
            </div>
        `;

        const btn = article.querySelector(".case-unlock-btn");
        btn?.addEventListener("click", () => {
            openMembersLoginPopup("client", btn);
        });
        return article;
    }

    function buildUnifiedCard(totalProjects) {
        const article = document.createElement("article");
        article.className = "case-card case-visible case-mobile-unified";
        article.id = "mobileUnifiedCaseCard";
        article.setAttribute("aria-live", "polite");

        const dotsHtml = Array.from({ length: totalProjects }, (_, idx) =>
            `<button type="button" class="case-mobile-dot" data-case-dot="${idx}" aria-label="View project ${idx + 1}" aria-pressed="false"></button>`
        ).join("");

        const showControls = totalProjects > 1;
        article.innerHTML = `
            <div class="case-mobile-top">
                <div class="case-number" id="mobileCaseNumber"></div>
                <span class="case-mobile-counter" id="mobileCaseCounter"></span>
            </div>
            <div class="case-content">
                <div class="case-tag-row">
                    <span class="case-tag" id="mobileCaseTag"></span>
                    <span class="case-visibility-badge" id="mobileCaseVisibility" hidden></span>
                </div>
                <h3 id="mobileCaseTitle"></h3>
                <p class="case-subtitle" id="mobileCaseSubtitle"></p>
                <div class="case-detail">
                    <strong id="mobileCaseGoalTitle"></strong>
                    <p id="mobileCaseGoalText"></p>
                </div>
                <div class="case-detail">
                    <strong id="mobileCaseEditTitle"></strong>
                    <p id="mobileCaseEditText"></p>
                </div>
                <a class="case-link" id="mobileCaseLink" href="#work"></a>
            </div>
            <div class="case-mobile-controls" ${showControls ? "" : "hidden"}>
                <button type="button" class="case-mobile-btn" id="mobileCasePrev" aria-label="Previous project">←</button>
                <div class="case-mobile-dots" id="mobileCaseDots" role="group" aria-label="Project selector">
                    ${dotsHtml}
                </div>
                <button type="button" class="case-mobile-btn" id="mobileCaseNext" aria-label="Next project">→</button>
            </div>
        `;

        const prevBtn = article.querySelector("#mobileCasePrev");
        const nextBtn = article.querySelector("#mobileCaseNext");
        const dotBtns = article.querySelectorAll("[data-case-dot]");
        const link = article.querySelector("#mobileCaseLink");

        prevBtn?.addEventListener("click", () => {
            if (activeIndex > 0) {
                activeIndex -= 1;
                renderUnifiedProject();
            }
        });

        nextBtn?.addEventListener("click", () => {
            if (activeIndex < showcaseProjects.length - 1) {
                activeIndex += 1;
                renderUnifiedProject();
            }
        });

        dotBtns.forEach((dot) => {
            dot.addEventListener("click", () => {
                const idx = Number(dot.dataset.caseDot);
                if (!Number.isNaN(idx) && idx >= 0 && idx < showcaseProjects.length) {
                    activeIndex = idx;
                    renderUnifiedProject();
                }
            });
        });

        link?.addEventListener("click", (event) => {
            event.preventDefault();
            const current = showcaseProjects[activeIndex];
            navigateToCategory(current?.category || "client");
        });

        article.addEventListener("touchstart", (event) => {
            const touch = event.changedTouches?.[0];
            if (!touch) return;
            touchStartX = touch.clientX;
            touchStartY = touch.clientY;
        }, { passive: true });

        article.addEventListener("touchend", (event) => {
            const touch = event.changedTouches?.[0];
            if (!touch) return;
            const deltaX = touch.clientX - touchStartX;
            const deltaY = touch.clientY - touchStartY;
            if (Math.abs(deltaX) < 40 || Math.abs(deltaX) < Math.abs(deltaY)) return;
            if (deltaX < 0 && activeIndex < showcaseProjects.length - 1) {
                activeIndex += 1;
                renderUnifiedProject();
            } else if (deltaX > 0 && activeIndex > 0) {
                activeIndex -= 1;
                renderUnifiedProject();
            }
        }, { passive: true });

        return article;
    }

    function renderUnifiedProject() {
        if (!unifiedCard || !showcaseProjects.length) return;
        if (activeIndex >= showcaseProjects.length) activeIndex = 0;
        if (activeIndex < 0) activeIndex = 0;

        const p = showcaseProjects[activeIndex];
        const totalStr = String(showcaseProjects.length).padStart(2, "0");
        const currStr = String(activeIndex + 1).padStart(2, "0");

        unifiedCard.querySelector("#mobileCaseNumber").textContent = p.number;
        unifiedCard.querySelector("#mobileCaseCounter").textContent = `${currStr} / ${totalStr}`;
        unifiedCard.querySelector("#mobileCaseTag").textContent = p.tag;

        const visibilityEl = unifiedCard.querySelector("#mobileCaseVisibility");
        if (visibilityEl) {
            visibilityEl.textContent = p.visibilityBadge || "";
            visibilityEl.hidden = !p.visibilityBadge;
        }

        unifiedCard.querySelector("#mobileCaseTitle").textContent = p.title;
        unifiedCard.querySelector("#mobileCaseSubtitle").textContent = p.subtitle;
        unifiedCard.querySelector("#mobileCaseGoalTitle").textContent = p.goalTitle;
        unifiedCard.querySelector("#mobileCaseGoalText").textContent = p.goalText;
        unifiedCard.querySelector("#mobileCaseEditTitle").textContent = p.editTitle;
        unifiedCard.querySelector("#mobileCaseEditText").textContent = p.editText;

        const link = unifiedCard.querySelector("#mobileCaseLink");
        if (link) {
            link.setAttribute("href", "#work");
            link.textContent = p.linkText;
        }

        const prevBtn = unifiedCard.querySelector("#mobileCasePrev");
        const nextBtn = unifiedCard.querySelector("#mobileCaseNext");
        if (prevBtn) prevBtn.disabled = activeIndex === 0;
        if (nextBtn) nextBtn.disabled = activeIndex === showcaseProjects.length - 1;

        unifiedCard.querySelectorAll("[data-case-dot]").forEach((dot, idx) => {
            const isActive = idx === activeIndex;
            dot.classList.toggle("is-active", isActive);
            dot.setAttribute("aria-pressed", String(isActive));
        });
    }

    function updateCaseStudiesShowcase() {
        const caseGrid = document.querySelector("#case-studies .case-grid");
        if (!caseGrid) return;

        if (portfolioStatus !== "ready") {
            caseGrid.classList.remove("case-grid--mobile-unified");
            const statusEl = document.createElement("div");
            statusEl.className = "portfolio-empty-state";
            if (portfolioStatus === "loading") {
                statusEl.classList.add("is-loading-state");
            }
            statusEl.setAttribute("role", "status");
            statusEl.textContent = portfolioStatus === "loading"
                ? "Loading project showcase…"
                : portfolioErrorMessage;
            caseGrid.replaceChildren(statusEl);
            return;
        }

        showcaseProjects = buildShowcaseModels();

        if (!showcaseProjects.length) {
            caseGrid.classList.toggle("case-grid--mobile-unified", mobileQuery.matches);
            if (!portfolioViewerAuthenticated) {
                caseGrid.replaceChildren(createLockedCaseCard());
            } else {
                caseGrid.classList.remove("case-grid--mobile-unified");
                const emptyEl = document.createElement("div");
                emptyEl.className = "portfolio-empty-state";
                emptyEl.setAttribute("role", "status");
                emptyEl.textContent = "No published project highlights are currently assigned to your account.";
                caseGrid.replaceChildren(emptyEl);
            }
            return;
        }

        if (mobileQuery.matches) {
            unifiedCard = buildUnifiedCard(showcaseProjects.length);
            caseGrid.classList.add("case-grid--mobile-unified");
            caseGrid.replaceChildren(unifiedCard);
            renderUnifiedProject();
        } else {
            caseGrid.classList.remove("case-grid--mobile-unified");
            caseGrid.replaceChildren(...showcaseProjects.map(createDesktopCaseCard));
        }
    }

    window.updateCaseStudiesShowcase = updateCaseStudiesShowcase;

    document.addEventListener("DOMContentLoaded", () => {
        updateCaseStudiesShowcase();
        if (typeof mobileQuery.addEventListener === "function") {
            mobileQuery.addEventListener("change", updateCaseStudiesShowcase);
        } else if (typeof mobileQuery.addListener === "function") {
            mobileQuery.addListener(updateCaseStudiesShowcase);
        }
    });
})();

/* =====================================
   EDITORIAL MOTION & LOADING HELPERS
===================================== */

function prefersReducedMotion() {
    return typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function animateVerifiedPortfolioCount(el, targetCount) {
    if (!el || !Number.isInteger(targetCount) || targetCount <= 0) return;
    const suffix = targetCount === 1 ? "Video" : "Videos";
    if (prefersReducedMotion() || el.dataset.animatedCount === String(targetCount)) {
        el.textContent = `${targetCount} ${suffix}`;
        el.dataset.animatedCount = String(targetCount);
        return;
    }

    el.dataset.animatedCount = String(targetCount);
    const start = performance.now();
    const duration = 380;

    function tick(now) {
        const progress = Math.min(1, (now - start) / duration);
        const eased = 1 - ((1 - progress) ** 3);
        const current = Math.max(1, Math.round(eased * targetCount));
        el.textContent = `${current} ${current === 1 ? "Video" : "Videos"}`;
        if (progress < 1) {
            requestAnimationFrame(tick);
        } else {
            el.textContent = `${targetCount} ${suffix}`;
        }
    }

    requestAnimationFrame(tick);
}

document.addEventListener("DOMContentLoaded", () => {
    const reviewsPending = document.querySelector("#reviews .none");
    if (reviewsPending && reviewsPending.textContent.includes("Loading")) {
        reviewsPending.classList.add("is-loading-state");
    }

    if (prefersReducedMotion() || !("IntersectionObserver" in window)) {
        return;
    }

    const dividerSelectors = [
        "#work",
        "#services",
        "#pricing",
        "#about",
        "#process",
        "#why-choose",
        "#trust-transparency",
        "#faq",
        "#contact",
        "#feedback",
        ".cta"
    ];

    const dividerSections = dividerSelectors
        .map((sel) => document.querySelector(sel))
        .filter(Boolean);

    dividerSections.forEach((sec) => {
        sec.classList.add("pe-divider-section");
    });

    const soloRevealSelectors = [
        ".section-head",
        "#about .about-brand-banner",
        "#about .editor-profile-card",
        "#pricing .pricing-3d-visual",
        "#faq .container > .title",
        "#contact .container > .title",
        "#feedback .container > .title",
        ".cta .container",
        ".trust-heading"
    ];

    const staggerGroups = [
        ".grid2 .service",
        ".creative-grid .creative-card",
        ".process-grid .process-card",
        ".why-grid .why-card",
        ".transparency-grid .transparency-card",
        ".contact-grid .contact-box",
        ".faq .faq-item",
        ".trust-points > div"
    ];

    const revealTargets = [];
    soloRevealSelectors.forEach((sel) => {
        document.querySelectorAll(sel).forEach((el) => {
            el.classList.add("pe-reveal");
            revealTargets.push(el);
        });
    });

    staggerGroups.forEach((sel) => {
        document.querySelectorAll(sel).forEach((el, idx) => {
            el.classList.add("pe-reveal");
            el.style.transitionDelay = `${Math.min((idx % 4) * 55, 165)}ms`;
            revealTargets.push(el);
        });
    });

    document.documentElement.classList.add("pe-motion-ready");

    function revealElement(el) {
        if (el.classList.contains("pe-reveal")) el.classList.add("is-visible");
        if (el.classList.contains("pe-divider-section")) el.classList.add("is-divider-visible");
    }

    const pendingNodes = new Set([...revealTargets, ...dividerSections]);

    const revealObserver = new IntersectionObserver(
        (entries, observer) => {
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                revealElement(entry.target);
                pendingNodes.delete(entry.target);
                observer.unobserve(entry.target);
            });
        },
        {
            threshold: 0.08,
            rootMargin: "0px 0px -24px 0px"
        }
    );

    function flushVisibleOnScroll() {
        const vh = window.innerHeight || 900;
        pendingNodes.forEach((el) => {
            if (el.getBoundingClientRect().top < vh * 0.96) {
                revealElement(el);
                pendingNodes.delete(el);
                revealObserver.unobserve(el);
            }
        });
    }

    flushVisibleOnScroll();
    pendingNodes.forEach((el) => revealObserver.observe(el));
    window.addEventListener("scroll", flushVisibleOnScroll, { passive: true });
});