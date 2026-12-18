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
                ${video.visibility === "MEMBERS_ONLY" ? '<span class="tag tag-members">Members Only</span>' : ""}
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

window.showPublicPortfolio = function (videosByCategory, viewerAuthenticated = false) {
    Object.keys(portfolioData).forEach(category => {
        portfolioData[category].videos = Array.isArray(videosByCategory[category])
            ? videosByCategory[category]
            : [];
    });
    portfolioViewerAuthenticated = Boolean(viewerAuthenticated);
    portfolioStatus = "ready";
    renderPortfolio(currentCategory);
};

window.showPublicPortfolioUnavailable = function (message) {
    Object.values(portfolioData).forEach(category => {
        category.videos = [];
    });
    portfolioViewerAuthenticated = false;
    portfolioErrorMessage = typeof message === "string" && message.trim()
        ? message
        : "Published videos are temporarily unavailable.";
    portfolioStatus = "error";
    renderPortfolio(currentCategory);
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
            portfolioCategoryCount.textContent = portfolioViewerAuthenticated
                ? `${count} ${count === 1 ? "Video" : "Videos"}`
                : `${count} Public · Members Vault`;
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
   FEEDBACK SYSTEM
========================================================= */

const feedbackForm = document.getElementById("feedbackForm");
const nameInput = document.getElementById("name");
const emailInput = document.getElementById("feedbackEmail");
const categorySelect = document.getElementById("feedbackCategory");
const feedbackText = document.getElementById("text");
const websiteHoneypot = document.getElementById("feedbackWebsite");
const feedbackCharCount = document.getElementById("feedbackCharCount");
const feedbackStatus = document.getElementById("feedbackStatus");
const submitFeedback = document.getElementById("submit");
const submitLabel = submitFeedback
    ? submitFeedback.querySelector("[data-feedback-submit-label]")
    : null;
const reviews = document.getElementById("reviews");
const stars = document.querySelectorAll(".star");
const ratingLabel = document.getElementById("feedbackRatingLabel");

const FEEDBACK_COOLDOWN_KEY = "priyatam_feedback_cooldown_until";
const FEEDBACK_COOLDOWN_MS = 30000;
const FEEDBACK_MIN_DWELL_MS = 1500;
const feedbackLoadedAt = Date.now();
let selectedRating = 5;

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

function showFeedbackStatus(type, text, emailFallbackHref = "") {
    if (!feedbackStatus) return;
    feedbackStatus.dataset.state = type;
    feedbackStatus.innerHTML = "";
    const msgEl = document.createElement("p");
    msgEl.textContent = text;
    feedbackStatus.appendChild(msgEl);

    if (emailFallbackHref) {
        const fallbackLink = document.createElement("a");
        fallbackLink.className = "feedback-fallback-link";
        fallbackLink.href = emailFallbackHref;
        fallbackLink.textContent = "Send Feedback via Email →";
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

function buildFeedbackEmailHref(payload) {
    const subject = encodeURIComponent(`Website Feedback — ${payload.category}`);
    const body = encodeURIComponent(
        `Name: ${payload.name}\nEmail: ${payload.email}\nCategory: ${payload.category}\nRating: ${payload.rating}/5\n\nFeedback:\n${payload.message}`
    );
    return `mailto:Priyatamkumar84@gmail.com?subject=${subject}&body=${body}`;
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
                Verified client feedback will appear here once review publishing is enabled.
            </p>
        `;
        return;
    }

    reviews.innerHTML = headerHTML;
    list.forEach(item => {
        const box = document.createElement("article");
        box.className = "feedback-item";
        const rating = Math.min(5, Math.max(1, Number(item.rating) || 5));
        const category = item.category ? `<span class="feedback-item-category">${escapeHTML(item.category)}</span>` : "";
        box.innerHTML = `
            <div class="feedback-item-top">
                <div class="feedback-name">${escapeHTML(item.name || "Client")}</div>
                <div class="feedback-stars" aria-label="${rating} out of 5 stars">${"★".repeat(rating)}</div>
            </div>
            ${category}
            <p>${escapeHTML(item.message || "")}</p>
        `;
        reviews.appendChild(box);
    });
}

async function submitFeedbackToBackend(payload) {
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
                "Authorization": `Bearer ${cfg.publishableKey}`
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

        if (websiteHoneypot && websiteHoneypot.value.trim() !== "") {
            showFeedbackStatus("error", "Submission rejected by spam protection.");
            return;
        }

        if (Date.now() - feedbackLoadedAt < FEEDBACK_MIN_DWELL_MS) {
            showFeedbackStatus("error", "Please review your details before submitting.");
            return;
        }

        try {
            const cooldownUntil = Number(sessionStorage.getItem(FEEDBACK_COOLDOWN_KEY) || "0");
            if (cooldownUntil > Date.now()) {
                const waitSec = Math.ceil((cooldownUntil - Date.now()) / 1000);
                showFeedbackStatus("info", `Please wait ${waitSec}s before sending another message.`);
                return;
            }
        } catch {
            // sessionStorage optional
        }

        const name = nameInput ? nameInput.value.trim() : "";
        const email = emailInput ? emailInput.value.trim() : "";
        const category = categorySelect ? categorySelect.value.trim() : "";
        const message = feedbackText ? feedbackText.value.trim() : "";

        if (name.length < 2 || name.length > 60) {
            showFeedbackStatus("error", "Please enter your name (2 to 60 characters).");
            if (nameInput) nameInput.focus();
            return;
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
            showFeedbackStatus("error", "Please enter a valid email address.");
            if (emailInput) emailInput.focus();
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

        const payload = {
            name,
            email,
            category,
            rating: selectedRating,
            message
        };

        setFeedbackLoading(true);
        const result = await submitFeedbackToBackend(payload);
        setFeedbackLoading(false);

        if (result.ok) {
            try {
                sessionStorage.setItem(FEEDBACK_COOLDOWN_KEY, String(Date.now() + FEEDBACK_COOLDOWN_MS));
            } catch {
                // ignore storage errors
            }
            feedbackForm.reset();
            selectedRating = 5;
            updateStars();
            updateFeedbackCharCount();
            showFeedbackStatus("success", "Thank you. Your feedback has been submitted for review.");
            if (Array.isArray(result.body?.reviews)) {
                renderApprovedReviews(result.body.reviews);
            }
            return;
        }

        const mailtoHref = buildFeedbackEmailHref(payload);
        if (result.reason === "backend_not_deployed" || result.reason === "config_missing") {
            showFeedbackStatus(
                "info",
                "Online feedback submission is temporarily unavailable. You can send your feedback directly via email below.",
                mailtoHref
            );
            return;
        }

        showFeedbackStatus(
            "error",
            `${result.message || "Feedback could not be submitted right now."} You can send it directly via email below instead.`,
            mailtoHref
        );
    });
}

renderApprovedReviews([]);


/* =========================================================
   FAQ ACCORDION
========================================================= */

const faqItems =
    document.querySelectorAll(".faq-item");


faqItems.forEach(item => {

    const question =
        item.querySelector(".faq-question");


    if (!question) return;


    question.addEventListener(
        "click",
        () => {

            const isOpen =
                item.classList.contains("active");


            faqItems.forEach(otherItem => {

                otherItem.classList.remove(
                    "active"
                );

            });


            if (!isOpen) {

                item.classList.add("active");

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


window.addEventListener(
    "scroll",
    updateBackToTop,
    { passive: true }
);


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



/* =========================================================
   SHrii PREMIUM CHATBOT — PRIYATAM EDITS
   Multilingual | Welcome Popup | Developer | Enquiry
   AG Digital Hub removed
   ========================================================= */

(() => {
  "use strict";

  // Existing website HTML IDs
  const btn = document.getElementById("chatbotBtn");
  const box = document.getElementById("chatbotBox");
  const close = document.getElementById("chatbotClose");
  const messages = document.getElementById("chatbotMessages");
  const input = document.getElementById("chatbotInput");
  const send = document.getElementById("chatbotSend");

  if (!box || !messages || !input) {
    console.error("Shrii: Chatbot HTML elements not found.");
    return;
  }

  // Business details
  const WHATSAPP = "916205706883";
  const EMAIL = "Priyatamkumar84@gmail.com";
  const INSTAGRAM = "https://www.instagram.com/priyatam.cuts/";

  // Developer details
  const DEVELOPER = "Ayush Yadav";
  const DEVELOPER_EMAIL = "ayushkumar85890@gmail.com";
  const DEVELOPER_INSTAGRAM =
    "https://www.instagram.com/ayush_yadav1_/";

  let language = "hinglish";
  let enquiry = null;
  let welcomeShown = false;
  let welcomePopup = null;
  let developerPopup = null;

  const languageNames = {
    en: "English",
    hi: "हिन्दी",
    hinglish: "Hinglish",
    es: "Español",
    fr: "Français"
  };

  // ---------------------------------------------------------
  // TRANSLATIONS
  // ---------------------------------------------------------

  const translations = {
    en: {
      choose: "Choose your language",
      welcomeTitle: "Meet Shrii ✨",
      welcome: "Your personal assistant at Priyatam Edits. Explore services, pricing, portfolio or start a video project.",
      start: "Start chatting",
      cancel: "Close",
      greet: "Hey! Welcome to Priyatam Edits ✨ I'm Shrii. I can help you with pricing, services, portfolio, revisions and video project enquiries.",
pricing: "<strong>Our Editing Packages ✨</strong><br><br>Starter — Essential editing for short-form content.<br><br>Creator — Advanced editing with motion and color grading.<br><br>Pro — Premium cinematic editing for brands and creators.<br><br>Contact us for a custom quote.",      services: "<strong>Our Services 🎬</strong><br><br>• Instagram Reels<br>• YouTube Shorts and videos<br>• Captions and subtitles<br>• Motion graphics<br>• Color grading<br>• Sound design<br>• AI / faceless video editing",
      portfolio: "Visit the Portfolio section on our website to explore our available video samples and editing styles. 🎥",
      process: "<strong>How It Works</strong><br><br>1. Share your video requirements.<br>2. Discuss style, footage and budget.<br>3. Confirm the price and deadline.<br>4. We edit and share a preview.<br>5. Final delivery after agreed revisions. ✅",
      revisions: "Starter includes 2 revisions. Creator includes 3 revisions. Please confirm the revision terms for Pro before starting your project.",
      contact: "Contact Priyatam Edits:<br><br><a href='https://wa.me/916205706883' target='_blank' rel='noopener noreferrer'>💬 WhatsApp</a><br><br><a href='mailto:Priyatamkumar84@gmail.com'>📧 Email</a><br><br><a href='https://www.instagram.com/priyatam.cuts/' target='_blank' rel='noopener noreferrer'>📸 Instagram</a>",
      enquiry: "Let's plan your video project! 🎬<br><br>What type of video do you need? For example: Reel, YouTube Short, long video, cinematic or faceless video.",
      quantity: "How many videos do you need? Example: 1 Reel, 3 Shorts or 10 videos.",
      deadline: "When do you need the videos delivered? Example: 2 days, 1 week or a specific date.",
      budget: "Do you have a budget in mind? You can also discuss a custom quote.",
      ready: "Your project brief is ready! 🎉 Review the details in WhatsApp and press Send when you're ready.",
      unknown: "I can help with pricing, services, portfolio, revisions, contact details and project enquiries. Try asking about one of these!",
      typing: "Shrii is typing",
      devTitle: "Meet the Developer",
      devText: "Website Developer & Digital Creator",
      devClose: "Back to chat",
      developer: "About Developer",
      cancelEnquiry: "Enquiry cancelled. You can start again whenever you're ready.",
      footer: "Website developed by",
      sendWhatsApp: "💬 Continue on WhatsApp",
      cancelProject: "Type 'cancel' to stop this enquiry."
    },

    hi: {
      choose: "अपनी भाषा चुनें",
      welcomeTitle: "Shrii से मिलिए ✨",
      welcome: "Priyatam Edits की आपकी निजी सहायक। सर्विस, कीमत, पोर्टफोलियो देखें या अपना वीडियो प्रोजेक्ट शुरू करें।",
      start: "चैट शुरू करें",
      cancel: "बंद करें",
      greet: "नमस्ते! Priyatam Edits में आपका स्वागत है ✨ मैं Shrii हूँ। मैं आपको कीमत, वीडियो एडिटिंग सर्विस, पोर्टफोलियो और प्रोजेक्ट पूछताछ में मदद कर सकती हूँ।",
pricing: "<strong>हमारे एडिटिंग पैकेज ✨</strong><br><br>Starter — जरूरी वीडियो एडिटिंग सुविधाएं।<br><br>Creator — एडवांस एडिटिंग, मोशन और कलर ग्रेडिंग।<br><br>Pro — ब्रांड और क्रिएटर्स के लिए प्रीमियम सिनेमैटिक एडिटिंग।<br><br>कस्टम कोटेशन के लिए हमसे संपर्क करें।",      services: "<strong>हमारी सर्विसेज 🎬</strong><br><br>• Instagram Reels<br>• YouTube Shorts और वीडियो<br>• कैप्शन और सबटाइटल<br>• मोशन ग्राफिक्स<br>• कलर ग्रेडिंग<br>• साउंड डिजाइन<br>• AI / Faceless वीडियो एडिटिंग",
      portfolio: "हमारी वेबसाइट के Portfolio सेक्शन में जाकर वीडियो सैंपल और एडिटिंग स्टाइल देखें। 🎥",
      process: "<strong>काम करने का तरीका</strong><br><br>1. वीडियो की जरूरत बताएं।<br>2. स्टाइल, फुटेज और बजट पर बात करें।<br>3. कीमत और समय तय करें।<br>4. एडिटिंग और प्रीव्यू मिलेगा।<br>5. तय रिवीजन के बाद फाइनल वीडियो। ✅",
      revisions: "Starter में 2 और Creator में 3 रिवीजन शामिल हैं। Pro के रिवीजन की शर्तें प्रोजेक्ट शुरू करने से पहले कन्फर्म करें।",
      contact: "Priyatam Edits से संपर्क करें:<br><br><a href='https://wa.me/916205706883' target='_blank' rel='noopener noreferrer'>💬 WhatsApp</a><br><br><a href='mailto:Priyatamkumar84@gmail.com'>📧 Email</a><br><br><a href='https://www.instagram.com/priyatam.cuts/' target='_blank' rel='noopener noreferrer'>📸 Instagram</a>",
      enquiry: "चलिए आपका वीडियो प्रोजेक्ट शुरू करते हैं! 🎬<br><br>किस तरह का वीडियो एडिट करवाना है? जैसे Reel, YouTube Short, लंबा वीडियो या Cinematic वीडियो।",
      quantity: "कितने वीडियो एडिट करवाने हैं? जैसे 1 Reel, 3 Shorts या 10 वीडियो।",
      deadline: "वीडियो कब तक चाहिए? जैसे 2 दिन, 1 हफ्ता या कोई खास तारीख।",
      budget: "क्या आपके मन में कोई बजट है? आप custom quote के लिए भी बात कर सकते हैं।",
      ready: "आपकी प्रोजेक्ट डिटेल तैयार है! 🎉 WhatsApp पर जानकारी देखें और तैयार होने पर Send दबाएं।",
      unknown: "मैं कीमत, सर्विस, पोर्टफोलियो, रिवीजन, संपर्क और प्रोजेक्ट की जानकारी दे सकती हूँ। 😊",
      typing: "Shrii जवाब लिख रही है",
      devTitle: "डेवलपर से मिलिए",
      devText: "वेबसाइट डेवलपर और डिजिटल क्रिएटर",
      devClose: "चैट पर वापस जाएं",
      developer: "डेवलपर के बारे में",
      cancelEnquiry: "पूछताछ रद्द कर दी गई है। आप चाहें तो दोबारा शुरू कर सकते हैं।",
      footer: "वेबसाइट डेवलपर",
      sendWhatsApp: "💬 WhatsApp पर आगे बढ़ें",
      cancelProject: "पूछताछ रोकने के लिए 'cancel' लिखें।"
    },

    hinglish: {
      choose: "Apni language select karo",
      welcomeTitle: "Meet Shrii ✨",
      welcome: "Priyatam Edits ki personal assistant. Pricing, services, portfolio dekho ya apna video project start karo.",
      start: "Chat start karo",
      cancel: "Close",
      greet: "Hey! Priyatam Edits mein welcome hai ✨ Main Shrii hoon. Pricing, editing services, portfolio, revisions aur project enquiry mein help karungi.",
pricing: "<strong>Our Editing Packages ✨</strong><br><br>Starter — Essential video editing.<br><br>Creator — Advanced editing, motion aur color grading.<br><br>Pro — Premium cinematic editing for brands and creators.<br><br>Custom quote ke liye contact karo.",      services: "<strong>Our Services 🎬</strong><br><br>• Instagram Reels<br>• YouTube Shorts aur videos<br>• Captions & subtitles<br>• Motion graphics<br>• Color grading<br>• Sound design<br>• AI / Faceless editing",
      portfolio: "Website ke Portfolio section mein available samples aur editing styles explore karo. 🎥",
      process: "<strong>Project Process</strong><br><br>1. Video requirements batao.<br>2. Style, footage aur budget discuss karo.<br>3. Price aur deadline confirm karo.<br>4. Editing aur preview milega.<br>5. Agreed revisions ke baad final delivery. ✅",
      revisions: "Starter mein 2 aur Creator mein 3 revisions hain. Pro ke revision terms project start hone se pehle confirm kar lena.",
      contact: "Priyatam Edits se connect karo:<br><br><a href='https://wa.me/916205706883' target='_blank' rel='noopener noreferrer'>💬 WhatsApp</a><br><br><a href='mailto:Priyatamkumar84@gmail.com'>📧 Email</a><br><br><a href='https://www.instagram.com/priyatam.cuts/' target='_blank' rel='noopener noreferrer'>📸 Instagram</a>",
      enquiry: "Chalo tumhara video project plan karte hain! 🎬<br><br>Kis type ka video edit karwana hai? Reel, YouTube Short, long video, cinematic ya faceless video?",
      quantity: "Kitne videos chahiye? Example: 1 Reel, 3 Shorts ya 10 videos.",
      deadline: "Delivery kab tak chahiye? Example: 2 din, 1 week ya specific date.",
      budget: "Kya aapke mind mein koi budget hai? Aap custom quote ke liye bhi discuss kar sakte hain.",
      ready: "Project brief ready hai! 🎉 WhatsApp par details check karo aur Send button dabao.",
      unknown: "Main pricing, services, portfolio, revisions, contact aur project enquiry mein help kar sakti hoon. 😊",
      typing: "Shrii type kar rahi hai",
      devTitle: "Meet the Developer",
      devText: "Website Developer & Digital Creator",
      devClose: "Chat par wapas jao",
      developer: "About Developer",
      cancelEnquiry: "Enquiry cancel ho gayi. Jab chaho dobara start kar sakte ho.",
      footer: "Website developed by",
      sendWhatsApp: "💬 WhatsApp par continue karo",
      cancelProject: "Enquiry cancel karne ke liye 'cancel' type karo."
    },

    es: {
      choose: "Elige tu idioma",
      welcomeTitle: "Conoce a Shrii ✨",
      welcome: "Tu asistente personal de Priyatam Edits. Consulta servicios, precios, portafolio o inicia un proyecto.",
      start: "Comenzar chat",
      cancel: "Cerrar",
      greet: "¡Hola! Bienvenido a Priyatam Edits ✨ Soy Shrii. Puedo ayudarte con precios, servicios, portafolio y proyectos.",
      pricing: "<strong>Paquetes de edición 💰</strong><br><br><strong>Starter — ₹249 / vídeo</strong><br>Cortes básicos, subtítulos, sonido y 2 revisiones.<br><br><strong>Creator — ₹1,499 / 3 vídeos</strong><br>Edición avanzada, gráficos, color y 3 revisiones.<br><br><strong>Pro — ₹2,999 / 5 vídeos</strong><br>Edición premium y entrega prioritaria.",
      services: "Servicios: Reels de Instagram, YouTube Shorts, subtítulos, motion graphics, corrección de color, sonido y edición AI.",
      portfolio: "Visita la sección Portfolio de nuestra web para ver los ejemplos disponibles. 🎥",
      process: "Comparte tus requisitos, confirma estilo y precio, revisa la vista previa y recibe el vídeo final tras las revisiones acordadas.",
      revisions: "Starter incluye 2 revisiones y Creator incluye 3. Confirma las condiciones de Pro antes de comenzar.",
      contact: "Contacta con Priyatam Edits:<br><br><a href='https://wa.me/916205706883' target='_blank' rel='noopener noreferrer'>💬 WhatsApp</a><br><br><a href='mailto:Priyatamkumar84@gmail.com'>📧 Email</a><br><br><a href='https://www.instagram.com/priyatam.cuts/' target='_blank' rel='noopener noreferrer'>📸 Instagram</a>",
      enquiry: "¿Qué tipo de vídeo necesitas? Por ejemplo, Reel, YouTube Short o vídeo largo.",
      quantity: "¿Cuántos vídeos necesitas?",
      deadline: "¿Cuándo necesitas la entrega?",
      budget: "¿Cuál es tu presupuesto aproximado?",
      ready: "¡Tu resumen está listo! Revisa el mensaje de WhatsApp y pulsa Enviar.",
      unknown: "Puedo ayudarte con precios, servicios, portafolio, revisiones y proyectos.",
      typing: "Shrii está escribiendo",
      devTitle: "Conoce al desarrollador",
      devText: "Desarrollador web y creador digital",
      devClose: "Volver al chat",
      developer: "Sobre el desarrollador",
      cancelEnquiry: "Consulta cancelada. Puedes comenzar de nuevo.",
      footer: "Desarrollado por",
      sendWhatsApp: "💬 Continuar en WhatsApp",
      cancelProject: "Escribe 'cancel' para detener la consulta."
    },

    fr: {
      choose: "Choisissez votre langue",
      welcomeTitle: "Découvrez Shrii ✨",
      welcome: "Votre assistante personnelle chez Priyatam Edits. Découvrez les services, les tarifs ou démarrez un projet.",
      start: "Commencer la discussion",
      cancel: "Fermer",
      greet: "Bonjour et bienvenue chez Priyatam Edits ✨ Je suis Shrii. Je peux vous aider avec les tarifs, les services et les projets.",
      pricing: "<strong>Forfaits de montage 💰</strong><br><br><strong>Starter — ₹249 / vidéo</strong><br>Coupes simples, sous-titres, son et 2 révisions.<br><br><strong>Creator — ₹1,499 / 3 vidéos</strong><br>Montage avancé, animations, étalonnage et 3 révisions.<br><br><strong>Pro — ₹2,999 / 5 vidéos</strong><br>Montage premium et livraison prioritaire.",
      services: "Services : Reels Instagram, YouTube Shorts, sous-titres, motion design, étalonnage, design sonore et montage AI.",
      portfolio: "Consultez la section Portfolio de notre site pour découvrir les exemples disponibles. 🎥",
      process: "Partagez vos besoins, confirmez le style et le prix, vérifiez l'aperçu et recevez la vidéo finale après les révisions convenues.",
      revisions: "Starter comprend 2 révisions et Creator en comprend 3. Confirmez les conditions de Pro avant de commencer.",
      contact: "Contactez Priyatam Edits :<br><br><a href='https://wa.me/916205706883' target='_blank' rel='noopener noreferrer'>💬 WhatsApp</a><br><br><a href='mailto:Priyatamkumar84@gmail.com'>📧 Email</a><br><br><a href='https://www.instagram.com/priyatam.cuts/' target='_blank' rel='noopener noreferrer'>📸 Instagram</a>",
      enquiry: "Quel type de vidéo souhaitez-vous ? Par exemple, Reel, YouTube Short ou vidéo longue.",
      quantity: "Combien de vidéos souhaitez-vous ?",
      deadline: "Pour quand souhaitez-vous la livraison ?",
      budget: "Quel est votre budget approximatif ?",
      ready: "Votre demande est prête ! Vérifiez le message WhatsApp et appuyez sur Envoyer.",
      unknown: "Je peux vous aider avec les tarifs, les services, le portfolio, les révisions et les projets.",
      typing: "Shrii écrit",
      devTitle: "Rencontrez le développeur",
      devText: "Développeur web et créateur numérique",
      devClose: "Retour au chat",
      developer: "À propos du développeur",
      cancelEnquiry: "Demande annulée. Vous pouvez recommencer.",
      footer: "Développé par",
      sendWhatsApp: "💬 Continuer sur WhatsApp",
      cancelProject: "Écrivez 'cancel' pour arrêter la demande."
    }
  };

  const t = key =>
    (translations[language] && translations[language][key]) ||
    translations.en[key] || "";

  // ---------------------------------------------------------
  // PREMIUM BLACK & GOLD DESIGN
  // ---------------------------------------------------------

  if (!document.getElementById("shrii-premium-styles")) {
    const style = document.createElement("style");
    style.id = "shrii-premium-styles";

    style.textContent = `
      #chatbotBox {
        overflow: hidden !important;
        border: 1px solid rgba(255,210,28,.35) !important;
        border-radius: 20px !important;
        box-shadow: 0 22px 75px rgba(0,0,0,.42),
                    0 0 28px rgba(255,210,28,.08) !important;
        backdrop-filter: blur(18px);
      }

      #chatbotBox .shrii-toolbar {
        display:flex;
        align-items:center;
        justify-content:space-between;
        gap:8px;
        padding:10px 13px;
        background:linear-gradient(135deg,#171717,#292619);
        border-bottom:1px solid rgba(255,210,28,.2);
      }

      #chatbotBox .shrii-toolbar label {
        color:#f8d84c;
        font-size:12px;
        font-weight:700;
      }

      #chatbotBox .shrii-language {
        max-width:145px;
        padding:8px 10px;
        border-radius:10px;
        color:#fff;
        background:#242424;
        border:1px solid rgba(255,210,28,.35);
        font-size:12px;
      }

      #chatbotBox #chatbotMessages {
        scroll-behavior:smooth;
      }

      #chatbotBox .bot-message,
      #chatbotBox .user-message {
        box-sizing:border-box;
        max-width:90%;
        width:fit-content;
        padding:12px 14px;
        margin:10px 0;
        line-height:1.65;
        overflow-wrap:anywhere;
        font-size:14px;
        border-radius:16px;
        animation:shriiAppear .22s ease-out;
      }

      #chatbotBox .bot-message {
        border:1px solid rgba(255,210,28,.16);
        border-bottom-left-radius:5px;
      }

      #chatbotBox .user-message {
        margin-left:auto;
        border:1px solid rgba(255,210,28,.35);
        border-bottom-right-radius:5px;
      }

      #chatbotBox .bot-message a {
        color:#ffd21c;
        overflow-wrap:anywhere;
      }

      #chatbotBox .shrii-typing {
        color:#ffd21c;
        font-style:italic;
      }

      #chatbotBox .shrii-dots {
        display:inline-flex;
        gap:4px;
        margin-left:6px;
      }

      #chatbotBox .shrii-dots i {
        width:5px;
        height:5px;
        display:inline-block;
        border-radius:50%;
        background:#ffd21c;
        animation:shriiBounce .8s infinite alternate;
      }

      #chatbotBox .shrii-dots i:nth-child(2) {
        animation-delay:.2s;
      }

      #chatbotBox .shrii-dots i:nth-child(3) {
        animation-delay:.4s;
      }

      #chatbotBox .shrii-project-button {
        display:inline-block;
        padding:11px 15px;
        border-radius:11px;
        text-decoration:none;
        font-weight:800;
        color:#171717 !important;
        background:linear-gradient(135deg,#ffe66b,#ffc800);
      }

      #chatbotBox .shrii-footer {
        display:flex;
        justify-content:center;
        align-items:center;
        flex-wrap:wrap;
        gap:5px;
        padding:9px 8px;
        border-top:1px solid rgba(255,210,28,.13);
        color:#aaa;
        font-size:10px;
        text-align:center;
      }

      #chatbotBox .shrii-footer button {
        padding:3px 5px;
        border:0;
        background:none;
        color:#ffd21c;
        cursor:pointer;
        font-size:10px;
      }

      .shrii-overlay {
        position:fixed;
        inset:0;
        z-index:2147483000;
        display:flex;
        align-items:center;
        justify-content:center;
        padding:18px;
        background:rgba(4,4,4,.78);
        backdrop-filter:blur(10px);
        animation:shriiAppear .2s ease-out;
      }

      .shrii-modal {
        box-sizing:border-box;
        width:min(100%,410px);
        max-height:90vh;
        overflow:auto;
        padding:27px 23px;
        color:#f7f7f7;
        text-align:center;
        background:linear-gradient(145deg,#1c1c1c,#101010);
        border:1px solid rgba(255,210,28,.4);
        border-radius:24px;
        box-shadow:0 25px 90px rgba(0,0,0,.55);
      }

      .shrii-modal .shrii-logo {
        width:58px;
        height:58px;
        margin:0 auto 15px;
        display:flex;
        align-items:center;
        justify-content:center;
        border-radius:18px;
        color:#171717;
        font-size:27px;
        background:linear-gradient(135deg,#ffe875,#ffca05);
      }

      .shrii-modal h2 {
        margin:0 0 10px;
        font-size:25px;
        color:#fff;
      }

      .shrii-modal p {
        margin:8px 0 18px;
        color:#c3c3c3;
        line-height:1.65;
        font-size:14px;
      }

      .shrii-modal label {
        display:block;
        margin:15px 0 7px;
        text-align:left;
        color:#f6d85b;
        font-size:12px;
        font-weight:700;
      }

      .shrii-modal select {
        box-sizing:border-box;
        width:100%;
        padding:13px;
        color:#fff;
        background:#252525;
        border:1px solid #484848;
        border-radius:11px;
        font-size:14px;
      }

      .shrii-modal .shrii-primary {
        display:block;
        width:100%;
        margin-top:17px;
        padding:13px;
        border:0;
        border-radius:12px;
        background:linear-gradient(135deg,#ffe875,#ffc800);
        color:#171717;
        font-size:14px;
        font-weight:800;
        cursor:pointer;
      }

      .shrii-modal .shrii-secondary {
        margin-top:12px;
        padding:9px 12px;
        border:1px solid #454545;
        border-radius:10px;
        background:transparent;
        color:#ddd;
        cursor:pointer;
      }

      .shrii-modal .shrii-dev-name {
        color:#ffdc42;
        font-weight:800;
        font-size:20px;
      }

      .shrii-modal .shrii-dev-link {
        display:inline-block;
        margin:5px;
        color:#ffd21c;
        overflow-wrap:anywhere;
      }

      @keyframes shriiAppear {
        from { opacity:0; transform:translateY(7px); }
        to { opacity:1; transform:translateY(0); }
      }

      @keyframes shriiBounce {
        from { transform:translateY(0); opacity:.45; }
        to { transform:translateY(-4px); opacity:1; }
      }

      @media(max-width:480px) {
        #chatbotBox { border-radius:18px !important; }
        #chatbotBox .shrii-toolbar { padding:9px; }
        .shrii-modal { padding:23px 18px; }
        .shrii-modal h2 { font-size:23px; }
      }

      @media(prefers-reduced-motion:reduce) {
        #chatbotBox .bot-message,
        #chatbotBox .user-message,
        .shrii-overlay {
          animation:none !important;
        }
      }
    `;

    document.head.appendChild(style);
  }

  // ---------------------------------------------------------
  // TOOLBAR
  // ---------------------------------------------------------

  let toolbar = box.querySelector(".shrii-toolbar");

  if (!toolbar) {
    toolbar = document.createElement("div");
    toolbar.className = "shrii-toolbar";
    toolbar.innerHTML = `
      <label for="shriiLanguage">
        🌐 <span class="shrii-language-label"></span>
      </label>
      <select class="shrii-language" id="shriiLanguage"
              aria-label="Choose chat language">
        <option value="en">English</option>
        <option value="hi">हिन्दी</option>
        <option value="hinglish">Hinglish</option>
        <option value="es">Español</option>
        <option value="fr">Français</option>
      </select>
    `;
    box.insertBefore(toolbar, messages);
  }

  const languageSelect = toolbar.querySelector("select");

  let footer = box.querySelector(".shrii-footer");

  if (!footer) {
    footer = document.createElement("div");
    footer.className = "shrii-footer";
    footer.innerHTML = `
      <span class="shrii-footer-label"></span>
      <strong class="shrii-footer-name"></strong>
      <button type="button" class="shrii-developer-open"></button>
    `;
    box.appendChild(footer);
  }

  // ---------------------------------------------------------
  // CHAT MESSAGES
  // ---------------------------------------------------------

  function addBotMessage(html) {
    const div = document.createElement("div");
    div.className = "bot-message";
    div.innerHTML = html;
    messages.appendChild(div);
    messages.scrollTop = messages.scrollHeight;
  }

  function addUserMessage(text) {
    const div = document.createElement("div");
    div.className = "user-message";
    div.textContent = text;
    messages.appendChild(div);
    messages.scrollTop = messages.scrollHeight;
  }

  function botRespond(html, delay = 1000) {
    const typing = document.createElement("div");
    typing.className = "bot-message shrii-typing";
    typing.innerHTML = `
      ${t("typing")}
      <span class="shrii-dots" aria-hidden="true">
        <i></i><i></i><i></i>
      </span>
    `;

    messages.appendChild(typing);
    messages.scrollTop = messages.scrollHeight;

    window.setTimeout(() => {
      typing.remove();
      addBotMessage(html);
    }, delay);
  }

  function updateToolbar() {
    const label = toolbar.querySelector(".shrii-language-label");
    if (label) label.textContent = t("choose");

    footer.querySelector(".shrii-footer-label").textContent =
      t("footer");

    footer.querySelector(".shrii-footer-name").textContent =
      DEVELOPER;

    footer.querySelector(".shrii-developer-open").textContent =
      t("developer");

    languageSelect.value = language;
  }

  // ---------------------------------------------------------
  // WELCOME POPUP
  // ---------------------------------------------------------

  function buildWelcomePopup() {
    if (welcomePopup) welcomePopup.remove();

    welcomePopup = document.createElement("div");
    welcomePopup.className = "shrii-overlay";
    welcomePopup.setAttribute("role", "dialog");
    welcomePopup.setAttribute("aria-modal", "true");

    welcomePopup.innerHTML = `
      <div class="shrii-modal">
        <div class="shrii-logo">✦</div>
        <h2 class="shrii-welcome-title"></h2>
        <p class="shrii-welcome-text"></p>
        <label for="shriiWelcomeLanguage"></label>
        <select id="shriiWelcomeLanguage">
          <option value="en">🇬🇧 English</option>
          <option value="hi">🇮🇳 हिन्दी</option>
          <option value="hinglish">💬 Hinglish</option>
          <option value="es">🇪🇸 Español</option>
          <option value="fr">🇫🇷 Français</option>
        </select>
        <button type="button" class="shrii-primary"></button>
        <button type="button" class="shrii-secondary"></button>
      </div>
    `;

    document.body.appendChild(welcomePopup);

    const select = welcomePopup.querySelector("select");

    function updateWelcome() {
      language = select.value;
      welcomePopup.querySelector(".shrii-welcome-title").textContent =
        t("welcomeTitle");
      welcomePopup.querySelector(".shrii-welcome-text").textContent =
        t("welcome");
      welcomePopup.querySelector("label").textContent = t("choose");
      welcomePopup.querySelector(".shrii-primary").textContent =
        t("start");
      welcomePopup.querySelector(".shrii-secondary").textContent =
        t("cancel");
      updateToolbar();
    }

    select.addEventListener("change", updateWelcome);

    welcomePopup.querySelector(".shrii-primary").addEventListener(
      "click",
      () => {
        language = select.value;
        welcomeShown = true;
        updateToolbar();
        welcomePopup.remove();
        welcomePopup = null;

        botRespond(t("greet"), 150);
        input.focus();
      }
    );

    welcomePopup.querySelector(".shrii-secondary").addEventListener(
      "click",
      () => {
        welcomePopup.remove();
        welcomePopup = null;
      }
    );

    updateWelcome();
  }

  // ---------------------------------------------------------
  // DEVELOPER POPUP — AG DIGITAL HUB REMOVED
  // ---------------------------------------------------------

  function showDeveloper() {
    if (developerPopup) developerPopup.remove();

    developerPopup = document.createElement("div");
    developerPopup.className = "shrii-overlay";
    developerPopup.setAttribute("role", "dialog");
    developerPopup.setAttribute("aria-modal", "true");

    developerPopup.innerHTML = `
      <div class="shrii-modal">
        <div class="shrii-logo">✦</div>
        <h2>${t("devTitle")}</h2>
        <p>${t("devText")}</p>
        <div class="shrii-dev-name">${DEVELOPER}</div>
        <p>Website Developer & Digital Creator</p>
        <p>
          <a class="shrii-dev-link"
             href="mailto:${DEVELOPER_EMAIL}">
            ✉ Developer Email
          </a>
          <br>
          <a class="shrii-dev-link"
             href="${DEVELOPER_INSTAGRAM}"
             target="_blank" rel="noopener noreferrer">
            📸 Developer Instagram
          </a>
        </p>
        <button type="button" class="shrii-primary shrii-dev-email">
          Contact Developer
        </button>
        <button type="button" class="shrii-secondary shrii-dev-close">
          ${t("devClose")}
        </button>
      </div>
    `;

    document.body.appendChild(developerPopup);

    developerPopup.querySelector(".shrii-dev-email").addEventListener(
      "click",
      () => {
        window.location.href =
          "mailto:" + DEVELOPER_EMAIL +
          "?subject=" +
          encodeURIComponent("Website enquiry — Priyatam Edits");
      }
    );

    function closeDeveloper() {
      if (developerPopup) {
        developerPopup.remove();
        developerPopup = null;
      }
    }

    developerPopup.querySelector(".shrii-dev-close")
      .addEventListener("click", closeDeveloper);

    developerPopup.addEventListener("click", event => {
      if (event.target === developerPopup) closeDeveloper();
    });
  }

  footer.querySelector(".shrii-developer-open")
    .addEventListener("click", showDeveloper);

  // ---------------------------------------------------------
  // PROJECT ENQUIRY FLOW
  // ---------------------------------------------------------

  function startEnquiry() {
    enquiry = {
      step: "type",
      type: "",
      quantity: "",
      deadline: "",
      budget: ""
    };

    botRespond(t("enquiry"));
  }

  function handleEnquiry(answer) {
    if (!enquiry) return false;

    const normalized = answer.toLowerCase().trim();

    if (["cancel", "stop", "cancel enquiry", "band karo", "रद्द"]
      .includes(normalized)) {
      enquiry = null;
      botRespond(t("cancelEnquiry"));
      return true;
    }

    if (enquiry.step === "type") {
      enquiry.type = answer;
      enquiry.step = "quantity";
      botRespond(t("quantity"));
      return true;
    }

    if (enquiry.step === "quantity") {
      enquiry.quantity = answer;
      enquiry.step = "deadline";
      botRespond(t("deadline"));
      return true;
    }

    if (enquiry.step === "deadline") {
      enquiry.deadline = answer;
      enquiry.step = "budget";
      botRespond(t("budget"));
      return true;
    }

    if (enquiry.step === "budget") {
      enquiry.budget = answer;

      const details = [
        "Hello Priyatam Edits!",
        "",
        "Video type: " + enquiry.type,
        "Quantity: " + enquiry.quantity,
        "Deadline: " + enquiry.deadline,
        "Budget: " + enquiry.budget,
        "Preferred language: " + languageNames[language],
        "Please share the final quote and next steps."
      ].join("\n");

      const whatsappURL =
        "https://wa.me/" + WHATSAPP +
        "?text=" + encodeURIComponent(details);

      enquiry = null;

      botRespond(
        t("ready") +
        "<br><br><a class='shrii-project-button' href='" +
        whatsappURL +
        "' target='_blank' rel='noopener noreferrer'>" +
        t("sendWhatsApp") +
        "</a>"
      );

      return true;
    }

    return false;
  }

  // ---------------------------------------------------------
  // SMART KEYWORD REPLIES
  // ---------------------------------------------------------

  function replyFor(message) {
    const s = message.toLowerCase().trim();

    if (
      ["hi", "hello", "hey", "namaste", "namaskar"].includes(s) ||
      s.includes("good morning") ||
      s.includes("kaise ho") ||
      s.includes("नमस्ते")
    ) return t("greet");

    if (
      s.includes("thank") ||
      s.includes("shukriya") ||
      s.includes("धन्यवाद")
    ) {
      if (language === "hi") {
        return "आपका स्वागत है! 😊 और कुछ पूछना हो तो बताइए।";
      }
      if (language === "hinglish") {
        return "Welcome! 😊 Aur kuch poochna ho toh batao.";
      }
      return "You're welcome! 😊 What else can I help you with?";
    }

    if (
      s.includes("developer") ||
      s.includes("who made") ||
      s.includes("kisne banaya") ||
      s.includes("ayush") ||
      s.includes("website kisne")
    ) {
      showDeveloper();
      return null;
    }

    if (
      s.includes("cancel enquiry") ||
      s === "cancel" ||
      s === "stop"
    ) {
      enquiry = null;
      return t("cancelEnquiry");
    }

    if (
      s.includes("enquiry") ||
      s.includes("inquiry") ||
      s.includes("project") ||
      s.includes("order") ||
      s.includes("book") ||
      s.includes("hire") ||
      s.includes("करवाना") ||
      s.includes("edit karwana")
    ) {
      startEnquiry();
      return null;
    }

    if (
      s.includes("price") ||
      s.includes("pricing") ||
      s.includes("cost") ||
      s.includes("rate") ||
      s.includes("package") ||
      s.includes("budget") ||
      s.includes("kitna") ||
      s.includes("kitne") ||
      s.includes("paisa") ||
      s.includes("paise") ||
      s.includes("कीमत") ||
      s.includes("कितना")
    ) return t("pricing");

    if (
      s.includes("portfolio") ||
      s.includes("sample") ||
      s.includes("your work") ||
      s.includes("work dikhao") ||
      s.includes("काम दिखाओ")
    ) return t("portfolio");

    if (
      s.includes("service") ||
      s.includes("editing") ||
      s.includes("edit") ||
      s.includes("reel") ||
      s.includes("short") ||
      s.includes("youtube") ||
      s.includes("caption") ||
      s.includes("subtitle") ||
      s.includes("motion") ||
      s.includes("color") ||
      s.includes("sound") ||
      s.includes("सेवा")
    ) return t("services");

    if (
      s.includes("revision") ||
      s.includes("change") ||
      s.includes("correction") ||
      s.includes("रिवीजन")
    ) return t("revisions");

    if (
      s.includes("process") ||
      s.includes("how to") ||
      s.includes("kaise") ||
      s.includes("कैसे")
    ) return t("process");

    if (
      s.includes("contact") ||
      s.includes("whatsapp") ||
      s.includes("email") ||
      s.includes("instagram") ||
      s.includes("number") ||
      s.includes("संपर्क")
    ) return t("contact");

    return t("unknown");
  }

  // ---------------------------------------------------------
  // SEND MESSAGE
  // ---------------------------------------------------------

  function sendMessage() {
    const message = input.value.trim();
    if (!message) return;

    addUserMessage(message);
    input.value = "";

    if (handleEnquiry(message)) return;

    const reply = replyFor(message);
    if (reply) botRespond(reply);
  }

  if (send) {
    send.addEventListener("click", event => {
      event.stopPropagation();
      sendMessage();
    });
  }

  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });

  // Keep existing quick-reply buttons compatible:
  // botReply('pricing'), botReply('services'), etc.
  window.botReply = function(type) {
    const key = String(type || "").toLowerCase();

    if (key === "enquiry" || key === "project") {
      startEnquiry();
      return;
    }

    const validKeys = [
      "pricing", "services", "portfolio",
      "process", "revisions", "contact"
    ];

    if (validKeys.includes(key)) {
      botRespond(t(key), 200);
      return;
    }

    const response = replyFor(key);
    if (response) botRespond(response, 200);
  };

  // ---------------------------------------------------------
  // OPEN / CLOSE — SUPPORTS BOTH CSS CLASS NAMES
  // ---------------------------------------------------------

  function openChat() {
    box.classList.add("active");
    box.classList.add("open");

    if (!welcomeShown) {
      if (!welcomePopup) buildWelcomePopup();
    } else {
      input.focus();
    }
  }

  function closeChat() {
    box.classList.remove("active");
    box.classList.remove("open");
  }

  if (btn) {
    btn.addEventListener("click", event => {
      event.stopPropagation();

      const isOpen =
        box.classList.contains("active") ||
        box.classList.contains("open");

      if (isOpen) {
        closeChat();
      } else {
        openChat();
      }
    });
  }

  if (close) {
    close.addEventListener("click", event => {
      event.stopPropagation();
      closeChat();
    });
  }

  document.addEventListener("click", event => {
    if (
      !box.contains(event.target) &&
      btn &&
      !btn.contains(event.target)
    ) {
      closeChat();
    }
  });

  // Update existing chatbot heading, if present
  const brand = box.querySelector(".chatbot-brand strong");
  const status = box.querySelector(".chatbot-brand small");

  if (brand) brand.textContent = "Shrii";

  if (status) {
    status.innerHTML =
      '<span class="online-dot"></span> Online · Multilingual Assistant';
  }

  updateToolbar();

})();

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
   PROJECT CASE STUDIES - SCROLL REVEAL
===================================== */

document.addEventListener("DOMContentLoaded", function () {

    const caseCards = document.querySelectorAll(".case-card");

    if (!caseCards.length) return;

    // Browser does not support IntersectionObserver
    if (!("IntersectionObserver" in window)) {
        caseCards.forEach(card => {
            card.classList.add("case-visible");
            card.style.opacity = "1";
            card.style.transform = "translateY(0)";
        });
        return;
    }

    const caseObserver = new IntersectionObserver(
        (entries, observer) => {

            entries.forEach(entry => {

                if (entry.isIntersecting) {

                    entry.target.classList.add("case-visible");

                    observer.unobserve(entry.target);
                }

            });

        },
        {
            threshold: 0.15
        }
    );

    caseCards.forEach((card, index) => {

        card.style.transitionDelay = `${Math.min(index * 45, 180)}ms`;

        caseObserver.observe(card);

    });

});

/* =========================================================
   MOBILE UNIFIED PROJECT SHOWCASE CARD (<= 768px)
========================================================= */

document.addEventListener("DOMContentLoaded", function () {
    const caseGrid = document.querySelector("#case-studies .case-grid");
    if (!caseGrid) return;

    const desktopNodes = Array.from(caseGrid.querySelectorAll(".case-card"));
    if (desktopNodes.length === 0) return;

    const projects = desktopNodes.map((node, idx) => {
        const details = node.querySelectorAll(".case-detail");
        const linkEl = node.querySelector(".case-link");
        return {
            number: (node.querySelector(".case-number")?.textContent || `PROJECT ${String(idx + 1).padStart(2, "0")}`).trim(),
            tag: (node.querySelector(".case-tag")?.textContent || "").trim(),
            title: (node.querySelector("h3")?.textContent || "").trim(),
            subtitle: (node.querySelector(".case-subtitle")?.textContent || "").trim(),
            goalTitle: (details[0]?.querySelector("strong")?.textContent || "THE GOAL").trim(),
            goalText: (details[0]?.querySelector("p")?.textContent || "").trim(),
            editTitle: (details[1]?.querySelector("strong")?.textContent || "THE EDIT").trim(),
            editText: (details[1]?.querySelector("p")?.textContent || "").trim(),
            linkHref: linkEl?.getAttribute("href") || "#work",
            linkText: (linkEl?.textContent || "Explore Portfolio →").trim()
        };
    });

    const mobileQuery = window.matchMedia("(max-width: 768px)");
    let activeIndex = 0;
    let unifiedCard = null;
    let touchStartX = 0;
    let touchStartY = 0;

    function buildUnifiedCard() {
        const article = document.createElement("article");
        article.className = "case-card case-visible case-mobile-unified";
        article.id = "mobileUnifiedCaseCard";
        article.setAttribute("aria-live", "polite");

        const dotsHtml = projects.map((_, idx) =>
            `<button type="button" class="case-mobile-dot" data-case-dot="${idx}" aria-label="View project ${idx + 1}" aria-pressed="false"></button>`
        ).join("");

        article.innerHTML = `
            <div class="case-mobile-top">
                <div class="case-number" id="mobileCaseNumber"></div>
                <span class="case-mobile-counter" id="mobileCaseCounter"></span>
            </div>
            <div class="case-content">
                <span class="case-tag" id="mobileCaseTag"></span>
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
            <div class="case-mobile-controls">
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

        prevBtn.addEventListener("click", () => {
            if (activeIndex > 0) {
                activeIndex -= 1;
                renderUnifiedProject();
            }
        });

        nextBtn.addEventListener("click", () => {
            if (activeIndex < projects.length - 1) {
                activeIndex += 1;
                renderUnifiedProject();
            }
        });

        dotBtns.forEach((dot) => {
            dot.addEventListener("click", () => {
                const idx = Number(dot.dataset.caseDot);
                if (!Number.isNaN(idx) && idx >= 0 && idx < projects.length) {
                    activeIndex = idx;
                    renderUnifiedProject();
                }
            });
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
            if (deltaX < 0 && activeIndex < projects.length - 1) {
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
        if (!unifiedCard) return;
        const p = projects[activeIndex];
        const totalStr = String(projects.length).padStart(2, "0");
        const currStr = String(activeIndex + 1).padStart(2, "0");

        unifiedCard.querySelector("#mobileCaseNumber").textContent = p.number;
        unifiedCard.querySelector("#mobileCaseCounter").textContent = `${currStr} / ${totalStr}`;
        unifiedCard.querySelector("#mobileCaseTag").textContent = p.tag;
        unifiedCard.querySelector("#mobileCaseTitle").textContent = p.title;
        unifiedCard.querySelector("#mobileCaseSubtitle").textContent = p.subtitle;
        unifiedCard.querySelector("#mobileCaseGoalTitle").textContent = p.goalTitle;
        unifiedCard.querySelector("#mobileCaseGoalText").textContent = p.goalText;
        unifiedCard.querySelector("#mobileCaseEditTitle").textContent = p.editTitle;
        unifiedCard.querySelector("#mobileCaseEditText").textContent = p.editText;

        const link = unifiedCard.querySelector("#mobileCaseLink");
        link.setAttribute("href", p.linkHref);
        link.textContent = p.linkText;

        unifiedCard.querySelector("#mobileCasePrev").disabled = activeIndex === 0;
        unifiedCard.querySelector("#mobileCaseNext").disabled = activeIndex === projects.length - 1;

        unifiedCard.querySelectorAll("[data-case-dot]").forEach((dot, idx) => {
            const isActive = idx === activeIndex;
            dot.classList.toggle("is-active", isActive);
            dot.setAttribute("aria-pressed", String(isActive));
        });
    }

    function applyShowcaseLayout() {
        if (mobileQuery.matches) {
            if (!unifiedCard) {
                unifiedCard = buildUnifiedCard();
            }
            caseGrid.classList.add("case-grid--mobile-unified");
            caseGrid.replaceChildren(unifiedCard);
            renderUnifiedProject();
        } else {
            caseGrid.classList.remove("case-grid--mobile-unified");
            desktopNodes.forEach((node) => node.classList.add("case-visible"));
            caseGrid.replaceChildren(...desktopNodes);
        }
    }

    applyShowcaseLayout();
    if (typeof mobileQuery.addEventListener === "function") {
        mobileQuery.addEventListener("change", applyShowcaseLayout);
    } else if (typeof mobileQuery.addListener === "function") {
        mobileQuery.addListener(applyShowcaseLayout);
    }
});