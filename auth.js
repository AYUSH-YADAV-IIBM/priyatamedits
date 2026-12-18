import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const PROJECT_URL = "https://fsigcsdmaerpvyqyszwx.supabase.co";
const SITE_URL = "https://priyatamedits.in";
const DASHBOARD_URL = `${SITE_URL}/dashboard.html`;
const LOGIN_URL = `${SITE_URL}/login.html`;
const LOGIN_NOTIFICATION_INTENT_KEY = "priyatam:login-notification-intent";
const LOGIN_RETURN_KEY = "priyatam:post-login-return";
const ALLOWED_RETURN_CATEGORIES = new Set(["client", "agency", "ai"]);
const config = window.PRIYATAM_SUPABASE_CONFIG;
const authMessage = document.getElementById("auth-message");
const authTabs = document.getElementById("auth-tabs");
const authDivider = document.getElementById("auth-divider");
const googleButton = document.getElementById("google-login");
const authTitle = document.getElementById("auth-title");
const authDescription = document.getElementById("auth-description");
const forms = {
  login: document.getElementById("login-form"),
  signup: document.getElementById("signup-form"),
  forgot: document.getElementById("forgot-form"),
  recovery: document.getElementById("recovery-form")
};

function showMessage(message, state = "info") {
  if (!authMessage) return;
  authMessage.textContent = message;
  authMessage.dataset.state = state;
  authMessage.hidden = false;
}

function getLoginErrorMessage(error) {
  if (error?.code === "invalid_credentials") {
    return "The email or password doesn't match an account. Check your details or use Forgot password to reset your password.";
  }
  if (error?.code === "email_not_confirmed") {
    return "Please confirm your email address using the link we sent before signing in.";
  }
  return error?.message || "Sign-in failed. Please try again.";
}

if (!config || config.url !== PROJECT_URL ||
    typeof config.publishableKey !== "string" ||
    !config.publishableKey.startsWith("sb_publishable_")) {
  const configError = authMessage || document.getElementById("dashboard-error");
  if (authMessage) {
    showMessage(
      "Authentication is not configured right now. Please try again shortly.",
      "error"
    );
  } else if (configError) {
    configError.textContent =
      "Authentication is not configured. Add the project's publishable key to the local config or GitHub Actions variable.";
    configError.hidden = false;
    document.getElementById("dashboard-loading").hidden = true;
  }
  document.querySelectorAll(".auth-form button, .google-button").forEach((button) => {
    button.disabled = true;
  });
  throw new Error("Missing or invalid Priyatam Edits Supabase publishable-key configuration.");
}

const supabase = createClient(PROJECT_URL, config.publishableKey, {
  auth: {
    autoRefreshToken: true,
    detectSessionInUrl: true,
    persistSession: true
  }
});
window.PRIYATAM_SUPABASE_CLIENT = supabase;

const loginEmail = document.getElementById("login-email");
const signupEmail = document.getElementById("signup-email");
const resetEmail = document.getElementById("reset-email");
const signupName = document.getElementById("signup-name");
const recoveryHash = new URLSearchParams(window.location.hash.slice(1));
let isRecoveryFlow = recoveryHash.get("type") === "recovery";
let passwordLoginPending = false;

function setLoginNotificationIntent() {
  try {
    sessionStorage.setItem(LOGIN_NOTIFICATION_INTENT_KEY, "pending");
    return true;
  } catch {
    console.error("Unable to save the login notification intent.");
    return false;
  }
}

function clearLoginNotificationIntent() {
  try {
    sessionStorage.removeItem(LOGIN_NOTIFICATION_INTENT_KEY);
    return true;
  } catch {
    console.error("Unable to clear the login notification intent.");
    return false;
  }
}

function consumeLoginNotificationIntent() {
  try {
    if (sessionStorage.getItem(LOGIN_NOTIFICATION_INTENT_KEY) !== "pending") {
      return false;
    }
    sessionStorage.removeItem(LOGIN_NOTIFICATION_INTENT_KEY);
    return true;
  } catch {
    console.error("Unable to consume the login notification intent.");
    return false;
  }
}

function buildPortfolioReturnUrl(category) {
  return category && ALLOWED_RETURN_CATEGORIES.has(category)
    ? `${SITE_URL}/?category=${encodeURIComponent(category)}#work`
    : `${SITE_URL}/#work`;
}

function buildBookingReturnUrl(packageSlug, serviceName, scopeSlug) {
  const qs = new URLSearchParams();
  if (serviceName) qs.set("service", serviceName);
  if (scopeSlug && /^[a-z0-9-]+$/i.test(scopeSlug)) qs.set("scope", scopeSlug);
  else if (packageSlug && /^[a-z0-9-]+$/i.test(packageSlug)) qs.set("scope", packageSlug);
  const query = qs.toString();
  return query ? `${SITE_URL}/booking.html?${query}` : `${SITE_URL}/booking.html`;
}

function buildFeedbackReturnUrl() {
  return `${SITE_URL}/#feedback`;
}

function syncReturnTargetFromLocation() {
  try {
    const params = new URLSearchParams(window.location.search);
    const next = params.get("next");
    if (next === "portfolio") {
      const rawCategory = params.get("category");
      const safeCategory = ALLOWED_RETURN_CATEGORIES.has(rawCategory) ? rawCategory : "";
      sessionStorage.setItem(LOGIN_RETURN_KEY, JSON.stringify({ next: "portfolio", category: safeCategory }));
    } else if (next === "booking") {
      const rawPkg = params.get("package");
      const safePkg = rawPkg && /^[a-z0-9-]+$/i.test(rawPkg) ? rawPkg : "";
      const rawScope = params.get("scope");
      const safeScope = rawScope && /^[a-z0-9-]+$/i.test(rawScope) ? rawScope : "";
      const rawService = params.get("service");
      const safeService = rawService ? rawService.slice(0, 80) : "";
      sessionStorage.setItem(LOGIN_RETURN_KEY, JSON.stringify({ next: "booking", pkg: safePkg, scope: safeScope, service: safeService }));
    } else if (next === "feedback") {
      sessionStorage.setItem(LOGIN_RETURN_KEY, JSON.stringify({ next: "feedback" }));
    }
  } catch {
    // Ignore storage errors and preserve default dashboard redirect.
  }
}

function consumePostLoginReturnUrl() {
  try {
    const raw = sessionStorage.getItem(LOGIN_RETURN_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(LOGIN_RETURN_KEY);
    const parsed = JSON.parse(raw);
    if (!parsed) return null;
    if (parsed.next === "portfolio") return buildPortfolioReturnUrl(parsed.category);
    if (parsed.next === "booking") return buildBookingReturnUrl(parsed.pkg, parsed.service, parsed.scope);
    if (parsed.next === "feedback") return buildFeedbackReturnUrl();
    return null;
  } catch {
    return null;
  }
}

function setBusy(form, busy, busyLabel = "Please wait…") {
  const button = form.querySelector('button[type="submit"]');
  if (!button) return;
  button.disabled = busy;
  form.setAttribute("aria-busy", String(busy));
  button.querySelector("[data-submit-label]").textContent =
    busy ? busyLabel : button.dataset.defaultLabel;
}

function setScreen(screen) {
  Object.entries(forms).forEach(([name, form]) => {
    form.hidden = name !== screen;
  });

  const isAccountScreen = screen === "login" || screen === "signup";
  authTabs.hidden = !isAccountScreen;
  authDivider.hidden = !isAccountScreen;
  googleButton.hidden = !isAccountScreen;

  document.querySelectorAll(".auth-tab").forEach((tab) => {
    const active = tab.dataset.screen === screen;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
  });

  if (screen === "login") {
    authTitle.innerHTML = 'Welcome back<span class="brand-accent">.</span>';
    authDescription.textContent = "Sign in to continue to your Priyatam Edits account.";
  } else if (screen === "signup") {
    authTitle.innerHTML = 'Create your account<span class="brand-accent">.</span>';
    authDescription.textContent = "Join Priyatam Edits to keep your customer profile in one place.";
  } else if (screen === "forgot") {
    authTitle.innerHTML = 'Reset your password<span class="brand-accent">.</span>';
    authDescription.textContent = "We’ll email you a secure link to choose a new password.";
  } else {
    authTitle.innerHTML = 'Choose a new password<span class="brand-accent">.</span>';
    authDescription.textContent = "Set a new password for your Priyatam Edits account.";
  }

  authMessage.hidden = true;
}

if (forms.login) {
  syncReturnTargetFromLocation();
  document.querySelectorAll("[data-screen]").forEach((button) => {
    button.addEventListener("click", () => setScreen(button.dataset.screen));
  });

  document.getElementById("forgot-link").addEventListener("click", () => {
    resetEmail.value = loginEmail.value.trim();
    setScreen("forgot");
    resetEmail.focus();
  });

  forms.login.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!forms.login.reportValidity()) return;

    setBusy(forms.login, true, "Signing in…");
    passwordLoginPending = true;
    clearLoginNotificationIntent();
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: loginEmail.value.trim(),
        password: document.getElementById("login-password").value
      });
      if (error) throw error;

      setLoginNotificationIntent();
      showMessage("Signed in successfully. Opening your account…", "success");
      window.location.replace(DASHBOARD_URL);
    } catch (error) {
      passwordLoginPending = false;
      clearLoginNotificationIntent();
      showMessage(getLoginErrorMessage(error), "error");
    } finally {
      setBusy(forms.login, false);
    }
  });

  forms.signup.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!forms.signup.reportValidity()) return;

    clearLoginNotificationIntent();
    setBusy(forms.signup, true, "Creating account…");
    try {
      const { data, error } = await supabase.auth.signUp({
        email: signupEmail.value.trim(),
        password: document.getElementById("signup-password").value,
        options: {
          data: {
            full_name: signupName.value.trim()
          },
          emailRedirectTo: DASHBOARD_URL
        }
      });
      if (error) throw error;

      if (data.session) {
        showMessage("Your account is ready. Opening your dashboard…", "success");
        window.location.replace(DASHBOARD_URL);
      } else {
        showMessage(
          "Account created. Check your email to confirm your address, then sign in.",
          "success"
        );
        forms.signup.reset();
      }
    } catch (error) {
      showMessage(error.message || "Account creation failed. Please try again.", "error");
    } finally {
      setBusy(forms.signup, false);
    }
  });

  forms.forgot.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!forms.forgot.reportValidity()) return;

    clearLoginNotificationIntent();
    setBusy(forms.forgot, true, "Sending link…");
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(
        resetEmail.value.trim(),
        { redirectTo: LOGIN_URL }
      );
      if (error) throw error;
      showMessage(
        "If an account exists for that email, a password-reset link is on its way.",
        "success"
      );
    } catch (error) {
      showMessage(error.message || "Could not send the reset link. Please try again.", "error");
    } finally {
      setBusy(forms.forgot, false);
    }
  });

  forms.recovery.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!forms.recovery.reportValidity()) return;

    clearLoginNotificationIntent();
    setBusy(forms.recovery, true, "Updating password…");
    try {
      const { error } = await supabase.auth.updateUser({
        password: document.getElementById("new-password").value
      });
      if (error) throw error;

      showMessage("Password updated. Opening your account…", "success");
      window.setTimeout(() => window.location.replace(DASHBOARD_URL), 900);
    } catch (error) {
      showMessage(error.message || "Could not update your password. Please try again.", "error");
    } finally {
      setBusy(forms.recovery, false);
    }
  });

  googleButton.addEventListener("click", async () => {
    googleButton.disabled = true;
    googleButton.setAttribute("aria-busy", "true");
    clearLoginNotificationIntent();
    if (!setLoginNotificationIntent()) {
      showMessage("Google sign-in could not be started. Please try again.", "error");
      googleButton.disabled = false;
      googleButton.removeAttribute("aria-busy");
      return;
    }

    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: DASHBOARD_URL
        }
      });
      if (error) throw error;
    } catch (error) {
      clearLoginNotificationIntent();
      showMessage(error.message || "Google sign-in failed. Please try again.", "error");
      googleButton.disabled = false;
      googleButton.removeAttribute("aria-busy");
    }
  });

  const authError = new URLSearchParams(window.location.hash.slice(1)).get("error_description");
  if (authError) {
    clearLoginNotificationIntent();
    showMessage("This sign-in or password-reset link is invalid or expired. Please try again.", "error");
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }

  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") {
      clearLoginNotificationIntent();
      isRecoveryFlow = true;
      setScreen("recovery");
      return;
    }

    if (session && !isRecoveryFlow &&
        (event === "INITIAL_SESSION" ||
          (event === "SIGNED_IN" && !passwordLoginPending))) {
      window.location.replace(consumePostLoginReturnUrl() || DASHBOARD_URL);
    }
  });

  if (isRecoveryFlow) {
    clearLoginNotificationIntent();
    setScreen("recovery");
  } else {
    supabase.auth.getSession().then(({ data, error }) => {
      if (error) {
        showMessage(error.message || "Could not check your session.", "error");
        return;
      }
      if (data.session) window.location.replace(consumePostLoginReturnUrl() || DASHBOARD_URL);
    }).catch((error) => {
      showMessage(error.message || "Could not check your session.", "error");
    });
  }
}

const dashboardLoading = document.getElementById("dashboard-loading");
if (dashboardLoading) {
  const dashboardError = document.getElementById("dashboard-error");
  const profileContent = document.getElementById("profile-content");
  const signoutButton = document.getElementById("signout-button");

  function showDashboardError(message) {
    dashboardLoading.hidden = true;
    dashboardError.textContent = message;
    dashboardError.hidden = false;
  }

  async function loadProfile() {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) {
      showDashboardError(sessionError.message || "Could not verify your session.");
      return;
    }

    const user = sessionData.session && sessionData.session.user;
    if (!user) {
      clearLoginNotificationIntent();
      window.location.replace(LOGIN_URL);
      return;
    }

    const postLoginReturnUrl = consumePostLoginReturnUrl();
    if (consumeLoginNotificationIntent()) {
      if (postLoginReturnUrl) {
        await notifyLogin(user.id);
      } else {
        void notifyLogin(user.id);
      }
    }
    if (postLoginReturnUrl) {
      window.location.replace(postLoginReturnUrl);
      return null;
    }

    const { data: profile, error } = await supabase
      .from("profiles")
      .select("full_name, email, role, created_at")
      .eq("id", user.id)
      .single();

    if (error) {
      showDashboardError(
        error.message || "Your profile could not be loaded. Please try again later."
      );
      return;
    }

    document.getElementById("profile-name").textContent =
      profile.full_name || user.user_metadata?.full_name || "Not provided";
    document.getElementById("profile-email").textContent =
      profile.email || user.email || "Not provided";
    document.getElementById("profile-role").textContent = profile.role;

    const createdAt = new Date(profile.created_at);
    document.getElementById("profile-created").textContent =
      Number.isNaN(createdAt.getTime())
        ? "Not available"
        : createdAt.toLocaleDateString(undefined, {
            year: "numeric",
            month: "long",
            day: "numeric"
          });

    dashboardLoading.hidden = true;
    profileContent.hidden = false;
    return { user, profile };
  }

  async function notifyLogin(sessionUserId) {
    let user;
    try {
      const { data, error } = await supabase.auth.getUser();
      if (error) {
        console.error("Could not verify the session for login notification.", {
          status: error.status
        });
        return;
      }
      user = data.user;
    } catch (error) {
      console.error("Could not verify the session for login notification.", {
        status: error?.status
      });
      return;
    }

    if (!user || user.id !== sessionUserId) {
      console.error("The verified session did not match the login session.");
      return;
    }

    try {
      const { error } = await supabase.functions.invoke("login-notification", {
        body: { event: "login" }
      });
      if (error) {
        console.error("Login notification delivery failed.", {
          status: error.status
        });
      }
    } catch (error) {
      console.error("Login notification delivery failed.", {
        status: error?.status
      });
    }
  }

  signoutButton.addEventListener("click", async () => {
    signoutButton.disabled = true;
    signoutButton.textContent = "Signing out…";
    const { error } = await supabase.auth.signOut();
    if (error) {
      signoutButton.disabled = false;
      signoutButton.textContent = "Sign out";
      showDashboardError(error.message || "Sign-out failed. Please try again.");
      return;
    }
    window.location.replace(LOGIN_URL);
  });

  supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") window.location.replace(LOGIN_URL);
  });

  window.PRIYATAM_DASHBOARD_READY = loadProfile().catch((error) => {
    showDashboardError(error.message || "Your profile could not be loaded.");
    return null;
  }).finally(() => {
    window.dispatchEvent(new Event("priyatam:dashboard-ready"));
  });
}
