import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const PROJECT_URL = "https://fsigcsdmaerpvyqyszwx.supabase.co";
let standaloneClient;

export function getPortalClient({ reuseAuthClient = true } = {}) {
  if (reuseAuthClient && window.PRIYATAM_SUPABASE_CLIENT) {
    return window.PRIYATAM_SUPABASE_CLIENT;
  }
  if (standaloneClient) return standaloneClient;

  const config = window.PRIYATAM_SUPABASE_CONFIG;
  if (!config || config.url !== PROJECT_URL ||
      typeof config.publishableKey !== "string" ||
      !config.publishableKey.startsWith("sb_publishable_")) {
    throw new Error("Supabase portal configuration is missing or invalid.");
  }

  standaloneClient = createClient(PROJECT_URL, config.publishableKey, {
    auth: {
      autoRefreshToken: true,
      detectSessionInUrl: false,
      persistSession: true
    }
  });
  return standaloneClient;
}

export async function requirePortalRole(client, role, errorElement) {
  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (sessionError) throw sessionError;
  if (!sessionData.session) {
    window.location.replace("login.html");
    return null;
  }

  const { data: userData, error: userError } = await client.auth.getUser();
  if (userError) throw userError;
  if (!userData.user || userData.user.id !== sessionData.session.user.id) {
    window.location.replace("login.html");
    return null;
  }

  const { data: profile, error: profileError } = await client
    .from("profiles")
    .select("id, full_name, email, role, created_at")
    .eq("id", userData.user.id)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile) {
    throw new Error("Your account profile is unavailable. Please contact support.");
  }
  if (profile.role !== role) {
    if (errorElement) {
      errorElement.textContent = role === "admin"
        ? "This page is restricted to verified administrators."
        : "This account does not have client portal access.";
      errorElement.hidden = false;
    }
    return null;
  }

  return { user: userData.user, profile };
}

export function escapeHTML(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function formatDate(value, options = { year: "numeric", month: "short", day: "numeric" }) {
  if (!value) return "Not set";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not available" : date.toLocaleDateString(undefined, options);
}

export function formatDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function humanize(value) {
  return String(value ?? "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function setFeedback(element, message, state = "") {
  if (!element) return;
  element.textContent = message;
  element.dataset.state = state;
}

export function emptyState(message) {
  return `<div class="empty-state">${escapeHTML(message)}</div>`;
}

export function showDialog(dialog) {
  if (dialog && typeof dialog.showModal === "function") dialog.showModal();
}

export function closeDialog(dialog) {
  if (dialog?.open) dialog.close();
}

export function bindDialogCloseButtons() {
  document.querySelectorAll("[data-close-dialog]").forEach((button) => {
    button.addEventListener("click", () => closeDialog(button.closest("dialog")));
  });
}

export function bindMobileNavigation() {
  const toggle = document.querySelector(".mobile-nav-toggle");
  const sidebar = document.querySelector(".portal-sidebar");
  if (!toggle || !sidebar) return;

  toggle.addEventListener("click", () => {
    const expanded = toggle.getAttribute("aria-expanded") === "true";
    toggle.setAttribute("aria-expanded", String(!expanded));
    sidebar.classList.toggle("is-open", !expanded);
  });

  sidebar.querySelectorAll("button[data-client-view], button[data-admin-view]").forEach((button) => {
    button.addEventListener("click", () => {
      toggle.setAttribute("aria-expanded", "false");
      sidebar.classList.remove("is-open");
    });
  });
}
