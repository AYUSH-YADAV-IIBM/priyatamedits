import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import {
  bindPasswordToggles,
  clearNavProfileCache,
  computeInitials,
  flushPendingAvatarForUser,
  getTodayIsoDate,
  normalizeMobileNumber,
  stagePendingAvatar,
  uploadUserAvatar,
  validateAvatarFile,
  validateCountryCode,
  validateDateOfBirth,
  writeNavProfileCache,
} from "./account-utils.js";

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
const signupCountryCode = document.getElementById("signup-country-code");
const signupMobile = document.getElementById("signup-mobile");
const signupDob = document.getElementById("signup-dob");
const signupPassword = document.getElementById("signup-password");
const signupConfirmPassword = document.getElementById("signup-confirm-password");
const signupAvatarInput = document.getElementById("signup-avatar");
const signupAvatarImg = document.getElementById("signup-avatar-img");
const signupAvatarInitials = document.getElementById("signup-avatar-initials");
const signupAvatarClear = document.getElementById("signup-avatar-clear");
const recoveryHash = new URLSearchParams(window.location.hash.slice(1));
let isRecoveryFlow = recoveryHash.get("type") === "recovery";
let passwordLoginPending = false;
let selectedSignupAvatarFile = null;
let selectedSignupAvatarObjectUrl = null;

function clearSelectedSignupAvatar() {
  selectedSignupAvatarFile = null;
  if (selectedSignupAvatarObjectUrl) {
    URL.revokeObjectURL(selectedSignupAvatarObjectUrl);
    selectedSignupAvatarObjectUrl = null;
  }
  if (signupAvatarInput) signupAvatarInput.value = "";
  if (signupAvatarImg) {
    signupAvatarImg.hidden = true;
    signupAvatarImg.removeAttribute("src");
  }
  if (signupAvatarInitials) signupAvatarInitials.hidden = false;
  if (signupAvatarClear) signupAvatarClear.hidden = true;
}

function updateSignupAvatarPreviewInitials() {
  if (!signupAvatarInitials) return;
  signupAvatarInitials.textContent = computeInitials(
    signupName?.value,
    signupEmail?.value
  );
}

async function verifyActiveAccountOrSignOut(user) {
  if (!user?.id) return { ok: false, reason: "Session could not be verified." };
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, full_name, email, country_code, mobile_number, date_of_birth, avatar_path, role, account_status, block_reason")
    .eq("id", user.id)
    .maybeSingle();

  if (error || !profile) {
    return { ok: true, profile: null };
  }

  if (profile.account_status === "blocked") {
    clearNavProfileCache(user.id);
    await supabase.auth.signOut().catch(() => {});
    const reasonText = profile.block_reason
      ? ` Reason: ${profile.block_reason}`
      : "";
    return {
      ok: false,
      reason: `Your account has been blocked by studio administration.${reasonText} Contact Priyatamkumar84@gmail.com for assistance.`,
    };
  }

  if (profile.account_status === "deleted") {
    clearNavProfileCache(user.id);
    await supabase.auth.signOut().catch(() => {});
    return {
      ok: false,
      reason: "This account is no longer active. Please contact Priyatamkumar84@gmail.com if you need help.",
    };
  }

  const uploaded = await flushPendingAvatarForUser(supabase, user, profile.avatar_path);
  const resolvedProfile = uploaded?.profile || profile;
  writeNavProfileCache(user.id, resolvedProfile);
  return { ok: true, profile: resolvedProfile };
}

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
  bindPasswordToggles(document);
  syncReturnTargetFromLocation();

  if (signupDob) {
    signupDob.max = getTodayIsoDate();
  }
  const initialTab = new URLSearchParams(window.location.search).get("screen") ||
    new URLSearchParams(window.location.search).get("tab");
  if (initialTab === "signup" && !isRecoveryFlow) {
    setScreen("signup");
  }

  signupName?.addEventListener("input", updateSignupAvatarPreviewInitials);
  signupEmail?.addEventListener("input", updateSignupAvatarPreviewInitials);

  signupAvatarInput?.addEventListener("change", () => {
    const file = signupAvatarInput.files?.[0];
    if (!file) {
      clearSelectedSignupAvatar();
      return;
    }
    const check = validateAvatarFile(file);
    if (!check.ok) {
      clearSelectedSignupAvatar();
      showMessage(check.error, "error");
      return;
    }
    if (selectedSignupAvatarObjectUrl) {
      URL.revokeObjectURL(selectedSignupAvatarObjectUrl);
    }
    selectedSignupAvatarObjectUrl = URL.createObjectURL(file);
    selectedSignupAvatarFile = file;
    if (signupAvatarImg) {
      signupAvatarImg.src = selectedSignupAvatarObjectUrl;
      signupAvatarImg.hidden = false;
    }
    if (signupAvatarInitials) signupAvatarInitials.hidden = true;
    if (signupAvatarClear) signupAvatarClear.hidden = false;
    if (authMessage?.dataset?.state === "error") authMessage.hidden = true;
  });

  signupAvatarClear?.addEventListener("click", () => {
    clearSelectedSignupAvatar();
  });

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
      const { data, error } = await supabase.auth.signInWithPassword({
        email: loginEmail.value.trim(),
        password: document.getElementById("login-password").value
      });
      if (error) throw error;

      const gate = await verifyActiveAccountOrSignOut(data?.user);
      if (!gate.ok) {
        passwordLoginPending = false;
        showMessage(gate.reason, "error");
        return;
      }

      setLoginNotificationIntent();
      showMessage("Signed in successfully. Opening your account…", "success");
      window.location.replace(consumePostLoginReturnUrl() || DASHBOARD_URL);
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

    const fullNameValue = signupName.value.trim();
    if (fullNameValue.length < 2) {
      showMessage("Please enter your full name (at least 2 characters).", "error");
      signupName.focus();
      return;
    }

    const codeCheck = validateCountryCode(signupCountryCode?.value);
    if (!codeCheck.ok) {
      showMessage(codeCheck.error, "error");
      signupCountryCode?.focus();
      return;
    }

    const mobileCheck = normalizeMobileNumber(signupMobile?.value);
    if (!mobileCheck.ok) {
      showMessage(mobileCheck.error, "error");
      signupMobile?.focus();
      return;
    }

    const dobCheck = validateDateOfBirth(signupDob?.value);
    if (!dobCheck.ok) {
      showMessage(dobCheck.error, "error");
      signupDob?.focus();
      return;
    }

    const passwordValue = signupPassword?.value || "";
    const confirmValue = signupConfirmPassword?.value || "";
    if (passwordValue.length < 8) {
      showMessage("Password must be at least 8 characters long.", "error");
      signupPassword?.focus();
      return;
    }
    if (passwordValue !== confirmValue) {
      showMessage("Password and Confirm Password do not match.", "error");
      signupConfirmPassword?.focus();
      return;
    }

    if (selectedSignupAvatarFile) {
      const avatarCheck = validateAvatarFile(selectedSignupAvatarFile);
      if (!avatarCheck.ok) {
        showMessage(avatarCheck.error, "error");
        return;
      }
    }

    clearLoginNotificationIntent();
    setBusy(forms.signup, true, "Creating account…");
    try {
      const cleanEmail = signupEmail.value.trim();
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password: passwordValue,
        options: {
          data: {
            full_name: fullNameValue,
            country_code: codeCheck.value,
            mobile_number: mobileCheck.value,
            date_of_birth: dobCheck.value
          },
          emailRedirectTo: DASHBOARD_URL
        }
      });
      if (error) throw error;

      if (data.session && data.user) {
        if (selectedSignupAvatarFile) {
          try {
            await uploadUserAvatar(supabase, data.user.id, selectedSignupAvatarFile);
          } catch {
            // Account created; avatar can be uploaded anytime in My Profile
          }
        }
        writeNavProfileCache(data.user.id, {
          full_name: fullNameValue,
          email: cleanEmail,
          role: "customer",
          account_status: "active",
        });
        showMessage("Your account is ready. Opening your dashboard…", "success");
        window.location.replace(consumePostLoginReturnUrl() || DASHBOARD_URL);
      } else {
        if (selectedSignupAvatarFile) {
          await stagePendingAvatar(cleanEmail, selectedSignupAvatarFile).catch(() => {});
        }
        showMessage(
          "Account created. Check your email to confirm your address, then sign in.",
          "success"
        );
        clearSelectedSignupAvatar();
        forms.signup.reset();
        if (signupCountryCode) signupCountryCode.value = "+91";
        updateSignupAvatarPreviewInitials();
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
      void verifyActiveAccountOrSignOut(session.user).then((gate) => {
        if (!gate.ok) {
          showMessage(gate.reason, "error");
          return;
        }
        window.location.replace(consumePostLoginReturnUrl() || DASHBOARD_URL);
      });
    }
  });

  if (isRecoveryFlow) {
    clearLoginNotificationIntent();
    setScreen("recovery");
  } else {
    supabase.auth.getSession().then(async ({ data, error }) => {
      if (error) {
        showMessage(error.message || "Could not check your session.", "error");
        return;
      }
      if (data.session) {
        const gate = await verifyActiveAccountOrSignOut(data.session.user);
        if (!gate.ok) {
          showMessage(gate.reason, "error");
          return;
        }
        window.location.replace(consumePostLoginReturnUrl() || DASHBOARD_URL);
      }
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
      .select("full_name, email, country_code, mobile_number, date_of_birth, avatar_path, role, account_status, block_reason, created_at")
      .eq("id", user.id)
      .single();

    if (error) {
      showDashboardError(
        error.message || "Your profile could not be loaded. Please try again later."
      );
      return;
    }

    if (profile.account_status && profile.account_status !== "active") {
      clearNavProfileCache(user.id);
      await supabase.auth.signOut().catch(() => {});
      const message = profile.account_status === "deleted"
        ? "This account has been deactivated."
        : `Your account has been blocked by studio administration.${profile.block_reason ? ` Reason: ${profile.block_reason}` : ""}`;
      showDashboardError(message);
      return;
    }

    const uploaded = await flushPendingAvatarForUser(supabase, user, profile.avatar_path);
    const activeProfile = uploaded?.profile || profile;
    writeNavProfileCache(user.id, activeProfile);

    document.getElementById("profile-name").textContent =
      activeProfile.full_name || user.user_metadata?.full_name || "Not provided";
    document.getElementById("profile-email").textContent =
      activeProfile.email || user.email || "Not provided";
    document.getElementById("profile-role").textContent = activeProfile.role;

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
    clearNavProfileCache();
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
