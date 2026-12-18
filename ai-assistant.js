/* =========================================================
   PRIYATAM AI ASSISTANT — FRONTEND CLIENT
   Uses Supabase Edge Function (/functions/v1/ai-assistant)
   Zero API keys in browser code; supports English / Hindi / Hinglish
========================================================= */

(() => {
  "use strict";

  const btn = document.getElementById("chatbotBtn");
  const box = document.getElementById("chatbotBox");
  const closeBtn = document.getElementById("chatbotClose");
  const clearBtn = document.getElementById("chatbotClear");
  const messagesEl = document.getElementById("chatbotMessages");
  const suggestionsEl = document.getElementById("chatbotSuggestions");
  const inputEl = document.getElementById("chatbotInput");
  const sendBtn = document.getElementById("chatbotSend");
  const langSelect = document.getElementById("assistantLanguage");
  const charCountEl = document.getElementById("chatbotCharCount");

  if (!btn || !box || !messagesEl || !inputEl || !sendBtn) {
    return;
  }

  const MAX_LEN = 800;
  const MIN_INTERVAL_MS = 1200;
  let history = [];
  let inFlight = false;
  let lastSentAt = 0;

  const SUGGESTED_QUESTIONS = [
    { label: "Custom Quote Process", prompt: "How does custom pricing work for a video project?" },
    { label: "Reels & YouTube Services", prompt: "Which editing service fits Instagram Reels and YouTube?" },
    { label: "Revisions & Delivery", prompt: "How do revisions and final deliverables work?" },
    { label: "My Orders & Payments", prompt: "How can I check my orders, quotations, and payment receipts?" },
    { label: "Hindi / Hinglish Help", prompt: "Mujhe apne video edit ke liye custom quote chahiye, process batao." },
    { label: "Portfolio & Contact", prompt: "Where can I watch your portfolio and contact Priyatam Edits?" }
  ];

  function escapeHtml(text) {
    return String(text || "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[ch]));
  }

  function formatSafeAssistantText(rawText) {
    let html = escapeHtml(rawText);
    // Highlight bold markdown safely after HTML escaping
    html = html.replace(/\*\*([^*]{1,120})\*\*/g, "<strong>$1</strong>");
    // Turn only verified site pages / verified contact links clickable
    const routeLinks = [
      { re: /\bbooking\.html\b/g, href: "booking.html", label: "booking.html" },
      { re: /\bdashboard\.html\?view=payments\b/g, href: "dashboard.html?view=payments", label: "My Payments" },
      { re: /\bdashboard\.html\?view=orders\b/g, href: "dashboard.html?view=orders", label: "My Orders" },
      { re: /\blogin\.html\b/g, href: "login.html", label: "login.html" },
      { re: /\bprivacy\.html\b/g, href: "privacy.html", label: "Privacy Policy" },
      { re: /\bterms\.html\b/g, href: "terms.html", label: "Terms & Conditions" },
      { re: /Priyatamkumar84@gmail\.com/gi, href: "mailto:Priyatamkumar84@gmail.com", label: "Priyatamkumar84@gmail.com" },
      { re: /https:\/\/wa\.me\/916205706883/g, href: "https://wa.me/916205706883", label: "WhatsApp Studio" }
    ];
    for (const rule of routeLinks) {
      const extraAttrs = rule.href.startsWith("http") ? ' target="_blank" rel="noopener noreferrer"' : "";
      html = html.replace(rule.re, `<a class="ai-inline-link" href="${rule.href}"${extraAttrs}>${rule.label}</a>`);
    }
    return html.replace(/\n/g, "<br>");
  }

  function updateCharCounter() {
    if (!charCountEl) return;
    charCountEl.textContent = `${inputEl.value.length} / ${MAX_LEN}`;
  }

  function renderWelcome() {
    messagesEl.innerHTML = "";
    appendBotMessage(
      "Welcome to **Priyatam Edits**. I am **PRIYATAM AI ASSISTANT**.\n\nAsk me in English, हिन्दी, or Hinglish about our editing services, portfolio, booking workflow, revisions, or your custom quotation & order status."
    );
  }

  function renderSuggestions() {
    if (!suggestionsEl) return;
    suggestionsEl.innerHTML = SUGGESTED_QUESTIONS.map((q) =>
      `<button type="button" class="ai-chip" data-prompt="${escapeHtml(q.prompt)}">${escapeHtml(q.label)}</button>`
    ).join("");
  }

  function appendUserMessage(text) {
    const bubble = document.createElement("div");
    bubble.className = "user-message";
    bubble.textContent = text;
    messagesEl.appendChild(bubble);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function appendBotMessage(text, isError = false) {
    const bubble = document.createElement("div");
    bubble.className = isError ? "bot-message ai-error-message" : "bot-message";
    bubble.innerHTML = formatSafeAssistantText(text);
    messagesEl.appendChild(bubble);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return bubble;
  }

  function showTypingIndicator() {
    const typing = document.createElement("div");
    typing.className = "bot-message ai-typing";
    typing.innerHTML = `
      <span>Thinking</span>
      <span class="ai-dots" aria-hidden="true"><i></i><i></i><i></i></span>
    `;
    messagesEl.appendChild(typing);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return typing;
  }

  function setBusy(busy) {
    inFlight = busy;
    sendBtn.disabled = busy;
    inputEl.disabled = busy;
  }

  async function sendToAiBackend(userText) {
    const cfg = window.PRIYATAM_SUPABASE_CONFIG;
    if (!cfg || !cfg.url || !cfg.publishableKey) {
      return { ok: false, status: 503, error: "Studio configuration is unavailable right now." };
    }

    const authState = window.PRIYATAM_AUTH_STATE;
    const accessToken = authState?.session?.access_token;
    const endpoint = `${cfg.url.replace(/\/+$/, "")}/functions/v1/ai-assistant`;
    const headers = {
      "Content-Type": "application/json",
      "apikey": cfg.publishableKey
    };
    if (typeof accessToken === "string" && accessToken && accessToken !== cfg.publishableKey) {
      headers["Authorization"] = `Bearer ${accessToken}`;
    }

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          message: userText,
          language: langSelect ? langSelect.value : "auto",
          history
        })
      });

      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (response.ok && body && typeof body.reply === "string" && body.reply.trim()) {
        return { ok: true, reply: body.reply.trim(), model: body.model };
      }

      return {
        ok: false,
        status: response.status,
        error: body?.error || (response.status === 404
          ? "PRIYATAM AI ASSISTANT backend is awaiting deployment. Submit a project brief at booking.html or message Priyatamkumar84@gmail.com."
          : "Unable to get a response right now. Please try again shortly.")
      };
    } catch {
      return {
        ok: false,
        status: 0,
        error: "Network connection interrupted. Please retry or open booking.html directly."
      };
    }
  }

  async function submitPrompt(rawText) {
    const cleanText = String(rawText || "").trim();
    if (!cleanText || inFlight) return;
    if (cleanText.length > MAX_LEN) {
      appendBotMessage(`Please keep messages within ${MAX_LEN} characters.`, true);
      return;
    }

    const now = Date.now();
    if (now - lastSentAt < MIN_INTERVAL_MS) {
      appendBotMessage("Please wait a moment before sending another message.", true);
      return;
    }
    lastSentAt = now;

    inputEl.value = "";
    updateCharCounter();
    appendUserMessage(cleanText);
    setBusy(true);
    const typingNode = showTypingIndicator();

    const result = await sendToAiBackend(cleanText);
    typingNode.remove();
    setBusy(false);

    if (result.ok) {
      history.push({ role: "user", text: cleanText });
      history.push({ role: "model", text: result.reply });
      if (history.length > 10) {
        history = history.slice(-10);
      }
      appendBotMessage(result.reply);
    } else {
      appendBotMessage(result.error, true);
    }
    inputEl.focus();
  }

  function openChat() {
    box.classList.add("active", "open");
    box.setAttribute("aria-hidden", "false");
    btn.setAttribute("aria-expanded", "true");
    inputEl.focus();
  }

  function closeChat() {
    box.classList.remove("active", "open");
    box.setAttribute("aria-hidden", "true");
    btn.setAttribute("aria-expanded", "false");
  }

  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    const isOpen = box.classList.contains("open") || box.classList.contains("active");
    if (isOpen) closeChat();
    else openChat();
  });

  if (closeBtn) {
    closeBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      closeChat();
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      history = [];
      renderWelcome();
      inputEl.focus();
    });
  }

  sendBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    void submitPrompt(inputEl.value);
  });

  inputEl.addEventListener("input", updateCharCounter);
  inputEl.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitPrompt(inputEl.value);
    }
  });

  if (suggestionsEl) {
    suggestionsEl.addEventListener("click", (event) => {
      const chip = event.target.closest(".ai-chip");
      if (!chip) return;
      void submitPrompt(chip.dataset.prompt || chip.textContent);
    });
  }

  document.addEventListener("click", (event) => {
    if (!box.contains(event.target) && !btn.contains(event.target)) {
      closeChat();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && (box.classList.contains("open") || box.classList.contains("active"))) {
      closeChat();
    }
  });

  renderWelcome();
  renderSuggestions();
  updateCharCounter();
})();
