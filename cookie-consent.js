(function () {
  "use strict";

  const STORAGE_KEY = "pe_cookie_preferences";
  const GA_ID = "G-V8J6WF4EVN";

  const root = document.getElementById("pe-consent");
  const acceptBtn = document.getElementById("pe-cookie-accept");
  const declineBtn = document.getElementById("pe-cookie-decline");
  const customizeBtn = document.getElementById("pe-cookie-customize");
  const saveBtn = document.getElementById("pe-cookie-save");
  const preferences = document.getElementById("pe-cookie-preferences");
  const analyticsCheckbox = document.getElementById("pe-cookie-analytics");

  if (
    !root ||
    !acceptBtn ||
    !declineBtn ||
    !customizeBtn ||
    !saveBtn ||
    !preferences ||
    !analyticsCheckbox
  ) {
    return;
  }

  let analyticsLoaded = false;

  function readChoice() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;

      const choice = JSON.parse(raw);

      if (
        !choice ||
        typeof choice.analytics !== "boolean"
      ) {
        return null;
      }

      return choice;
    } catch (error) {
      return null;
    }
  }

  function saveChoice(analytics) {
    const choice = {
      essential: true,
      analytics: Boolean(analytics),
      savedAt: new Date().toISOString()
    };

    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(choice)
      );
    } catch (error) {
      console.warn(
        "Cookie preference could not be saved.",
        error
      );
    }

    return choice;
  }

  function loadAnalytics() {
    if (analyticsLoaded) return;

    analyticsLoaded = true;

    window.dataLayer = window.dataLayer || [];

    window.gtag = function () {
      window.dataLayer.push(arguments);
    };

    window.gtag("consent", "default", {
      analytics_storage: "granted"
    });

    window.gtag("js", new Date());
    window.gtag("config", GA_ID);

    const script = document.createElement("script");
    script.async = true;
    script.src =
      "https://www.googletagmanager.com/gtag/js?id=" +
      encodeURIComponent(GA_ID);

    script.onerror = function () {
      analyticsLoaded = false;
    };

    document.head.appendChild(script);
  }

  function applyChoice(analytics) {
    if (analytics) {
      loadAnalytics();
    }
  }

  function closePopup() {
    root.style.display = "none";
    root.setAttribute("aria-hidden", "true");
  }

  function finishChoice(analytics) {
    saveChoice(analytics);
    applyChoice(analytics);
    closePopup();
  }

  acceptBtn.addEventListener("click", function () {
    finishChoice(true);
  });

  declineBtn.addEventListener("click", function () {
    finishChoice(false);
  });

  customizeBtn.addEventListener("click", function () {
    const isOpen = preferences.classList.toggle("is-open");

    customizeBtn.setAttribute(
      "aria-expanded",
      String(isOpen)
    );

    saveBtn.style.display = isOpen ? "block" : "none";
    customizeBtn.textContent = isOpen
      ? "Hide Preferences"
      : "Customize Preferences";
  });

  saveBtn.addEventListener("click", function () {
    finishChoice(analyticsCheckbox.checked);
  });

  const saved = readChoice();

  if (saved) {
    applyChoice(saved.analytics);
    closePopup();
  } else {
    root.style.display = "flex";
    root.setAttribute("aria-hidden", "false");
    acceptBtn.focus();
  }
})();
