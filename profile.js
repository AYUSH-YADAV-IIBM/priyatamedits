import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import {
  bindPasswordToggles,
  clearNavProfileCache,
  computeInitials,
  dispatchProfileUpdated,
  flushPendingAvatarForUser,
  formatAccountStatusLabel,
  getSignedAvatarUrl,
  getTodayIsoDate,
  normalizeMobileNumber,
  removeUserAvatar,
  uploadUserAvatar,
  validateCountryCode,
  validateDateOfBirth,
  writeNavProfileCache,
} from "./account-utils.js";

const PROJECT_URL = "https://fsigcsdmaerpvyqyszwx.supabase.co";
const LOGIN_URL = "login.html";

const loadingEl = document.getElementById("profile-loading");
const errorEl = document.getElementById("profile-page-error");
const workspaceEl = document.getElementById("profile-workspace");

const avatarImg = document.getElementById("profile-avatar-img");
const avatarInitials = document.getElementById("profile-avatar-initials");
const avatarInput = document.getElementById("profile-avatar-input");
const avatarRemoveBtn = document.getElementById("profile-avatar-remove");
const avatarFeedback = document.getElementById("avatar-feedback");

const summaryName = document.getElementById("summary-full-name");
const summaryEmail = document.getElementById("summary-email");
const summaryRole = document.getElementById("summary-role");
const summaryStatus = document.getElementById("summary-status");
const summaryCreated = document.getElementById("summary-created");
const backPortalLink = document.getElementById("back-portal-link");

const detailsForm = document.getElementById("profile-details-form");
const inputName = document.getElementById("profile-input-name");
const inputCode = document.getElementById("profile-input-code");
const inputMobile = document.getElementById("profile-input-mobile");
const inputDob = document.getElementById("profile-input-dob");
const inputEmailReadonly = document.getElementById("profile-input-email-readonly");
const saveProfileBtn = document.getElementById("save-profile-btn");
const detailsFeedback = document.getElementById("profile-details-feedback");

const changeEmailForm = document.getElementById("change-email-form");
const inputNewEmail = document.getElementById("profile-new-email");
const changeEmailBtn = document.getElementById("change-email-btn");
const changeEmailFeedback = document.getElementById("change-email-feedback");

const changePasswordForm = document.getElementById("change-password-form");
const inputCurrentPassword = document.getElementById("current-password");
const inputNewPassword = document.getElementById("profile-new-password");
const inputConfirmPassword = document.getElementById("profile-confirm-password");
const changePasswordBtn = document.getElementById("change-password-btn");
const changePasswordFeedback = document.getElementById("change-password-feedback");

let supabase = null;
let currentUser = null;
let currentProfile = null;

function setFeedback(el, message, state = "info") {
  if (!el) return;
  el.textContent = message;
  el.dataset.state = state;
}

function showFatalError(message) {
  if (loadingEl) loadingEl.hidden = true;
  if (workspaceEl) workspaceEl.hidden = true;
  if (errorEl) {
    errorEl.textContent = message;
    errorEl.hidden = false;
  }
}

function bindMobileMenuToggle() {
  const toggle = document.getElementById("nav-toggle");
  const menu = document.getElementById("mobile-menu");
  if (!toggle || !menu) return;
  toggle.addEventListener("click", () => {
    const isOpen = menu.classList.toggle("is-open");
    toggle.setAttribute("aria-expanded", String(isOpen));
    menu.setAttribute("aria-hidden", String(!isOpen));
  });
}

async function renderAvatarPreview(profile) {
  const initials = computeInitials(profile?.full_name, profile?.email || currentUser?.email);
  if (avatarInitials) {
    avatarInitials.textContent = initials;
    avatarInitials.hidden = false;
  }
  if (avatarImg) {
    avatarImg.hidden = true;
    avatarImg.removeAttribute("src");
  }
  if (avatarRemoveBtn) {
    avatarRemoveBtn.hidden = !profile?.avatar_path;
  }

  if (!profile?.avatar_path || !supabase) return;
  const signedUrl = await getSignedAvatarUrl(supabase, profile.avatar_path);
  if (!signedUrl || !avatarImg) return;

  avatarImg.src = signedUrl;
  avatarImg.hidden = false;
  if (avatarInitials) avatarInitials.hidden = true;
}

function populateProfileView(profile, user) {
  currentProfile = profile;
  currentUser = user;

  const displayEmail = profile.email || user.email || "";
  if (summaryName) summaryName.textContent = profile.full_name || "Member Profile";
  if (summaryEmail) summaryEmail.textContent = displayEmail;
  if (summaryRole) summaryRole.textContent = profile.role === "admin" ? "Admin" : "Customer";
  if (summaryStatus) summaryStatus.textContent = formatAccountStatusLabel(profile.account_status);
  if (summaryCreated) {
    const createdDate = new Date(profile.created_at);
    summaryCreated.textContent = Number.isNaN(createdDate.getTime())
      ? "Member since —"
      : `Member since ${createdDate.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}`;
  }
  if (backPortalLink) {
    backPortalLink.href = profile.role === "admin" ? "admin.html" : "dashboard.html";
    backPortalLink.textContent = profile.role === "admin" ? "Open Admin Dashboard ↗" : "Open Client Dashboard ↗";
  }

  if (inputName) inputName.value = profile.full_name || "";
  if (inputCode) inputCode.value = profile.country_code || "+91";
  if (inputMobile) inputMobile.value = profile.mobile_number || "";
  if (inputDob) {
    inputDob.max = getTodayIsoDate();
    inputDob.value = profile.date_of_birth || "";
  }
  if (inputEmailReadonly) inputEmailReadonly.value = displayEmail;

  void renderAvatarPreview(profile);
}

async function initProfilePage() {
  bindMobileMenuToggle();
  bindPasswordToggles(document);

  const config = window.PRIYATAM_SUPABASE_CONFIG;
  if (!config || config.url !== PROJECT_URL || !config.publishableKey?.startsWith("sb_publishable_")) {
    showFatalError("Account service configuration is unavailable right now.");
    return;
  }

  supabase = createClient(PROJECT_URL, config.publishableKey, {
    auth: {
      autoRefreshToken: true,
      detectSessionInUrl: true,
      persistSession: true,
    },
  });

  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  if (sessionErr || !sessionData?.session?.user) {
    clearNavProfileCache();
    window.location.replace(LOGIN_URL);
    return;
  }

  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData?.user) {
    clearNavProfileCache();
    window.location.replace(LOGIN_URL);
    return;
  }

  const user = userData.user;
  const { data: profile, error: profErr } = await supabase
    .from("profiles")
    .select("id, full_name, email, country_code, mobile_number, date_of_birth, avatar_path, role, account_status, block_reason, created_at")
    .eq("id", user.id)
    .maybeSingle();

  if (profErr || !profile) {
    showFatalError(profErr?.message || "Your account profile could not be loaded.");
    return;
  }

  if (profile.account_status && profile.account_status !== "active") {
    clearNavProfileCache(user.id);
    await supabase.auth.signOut().catch(() => {});
    const reasonText = profile.account_status === "deleted"
      ? "This account has been deleted."
      : `Your account has been blocked by studio administration.${profile.block_reason ? ` Reason: ${profile.block_reason}` : ""}`;
    showFatalError(reasonText);
    return;
  }

  const uploaded = await flushPendingAvatarForUser(supabase, user, profile.avatar_path);
  const activeProfile = uploaded?.profile || profile;
  writeNavProfileCache(user.id, activeProfile);

  populateProfileView(activeProfile, user);
  if (loadingEl) loadingEl.hidden = true;
  if (workspaceEl) workspaceEl.hidden = false;

  supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") {
      clearNavProfileCache();
      window.location.replace(LOGIN_URL);
    }
  });
}

avatarInput?.addEventListener("change", async () => {
  const file = avatarInput.files?.[0];
  avatarInput.value = "";
  if (!file || !currentUser) return;

  setFeedback(avatarFeedback, "Uploading private profile photo…", "info");
  try {
    const result = await uploadUserAvatar(supabase, currentUser.id, file);
    populateProfileView(result.profile, currentUser);
    setFeedback(avatarFeedback, "Profile photo updated.", "success");
  } catch (err) {
    setFeedback(avatarFeedback, err?.message || "Could not upload profile photo.", "error");
  }
});

avatarRemoveBtn?.addEventListener("click", async () => {
  if (!currentUser || !currentProfile?.avatar_path) return;
  avatarRemoveBtn.disabled = true;
  setFeedback(avatarFeedback, "Removing photo…", "info");
  try {
    const updated = await removeUserAvatar(supabase, currentUser.id);
    populateProfileView(updated, currentUser);
    setFeedback(avatarFeedback, "Profile photo removed.", "success");
  } catch (err) {
    setFeedback(avatarFeedback, err?.message || "Could not remove profile photo.", "error");
  } finally {
    avatarRemoveBtn.disabled = false;
  }
});

detailsForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentUser) return;

  const fullName = String(inputName?.value || "").trim();
  if (fullName.length < 2 || fullName.length > 120) {
    setFeedback(detailsFeedback, "Full name must be between 2 and 120 characters.", "error");
    inputName?.focus();
    return;
  }

  const codeCheck = validateCountryCode(inputCode?.value);
  if (!codeCheck.ok) {
    setFeedback(detailsFeedback, codeCheck.error, "error");
    inputCode?.focus();
    return;
  }

  const mobileCheck = normalizeMobileNumber(inputMobile?.value);
  if (!mobileCheck.ok) {
    setFeedback(detailsFeedback, mobileCheck.error, "error");
    inputMobile?.focus();
    return;
  }

  const dobCheck = validateDateOfBirth(inputDob?.value);
  if (!dobCheck.ok) {
    setFeedback(detailsFeedback, dobCheck.error, "error");
    inputDob?.focus();
    return;
  }

  saveProfileBtn.disabled = true;
  saveProfileBtn.textContent = "Saving…";
  setFeedback(detailsFeedback, "", "info");

  try {
    const { data: updated, error } = await supabase
      .from("profiles")
      .update({
        full_name: fullName,
        country_code: codeCheck.value,
        mobile_number: mobileCheck.value,
        date_of_birth: dobCheck.value,
      })
      .eq("id", currentUser.id)
      .select("id, full_name, email, country_code, mobile_number, date_of_birth, avatar_path, role, account_status, created_at")
      .single();

    if (error) throw error;

    await supabase.auth.updateUser({
      data: {
        full_name: fullName,
        country_code: codeCheck.value,
        mobile_number: mobileCheck.value,
        date_of_birth: dobCheck.value,
      },
    }).catch(() => {});

    populateProfileView(updated, currentUser);
    writeNavProfileCache(currentUser.id, updated);
    dispatchProfileUpdated(updated);
    setFeedback(detailsFeedback, "Profile details saved and synced.", "success");
  } catch (err) {
    setFeedback(detailsFeedback, err?.message || "Could not save profile changes.", "error");
  } finally {
    saveProfileBtn.disabled = false;
    saveProfileBtn.textContent = "Save Profile Changes";
  }
});

changeEmailForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentUser) return;
  if (!changeEmailForm.reportValidity()) return;

  const nextEmail = String(inputNewEmail?.value || "").trim().toLowerCase();
  const currentEmail = String(currentUser.email || "").trim().toLowerCase();
  if (!nextEmail || nextEmail === currentEmail) {
    setFeedback(changeEmailFeedback, "Enter a different email address to update.", "error");
    return;
  }

  changeEmailBtn.disabled = true;
  changeEmailBtn.textContent = "Sending verification…";
  setFeedback(changeEmailFeedback, "", "info");

  try {
    const { error } = await supabase.auth.updateUser({ email: nextEmail });
    if (error) throw error;
    setFeedback(
      changeEmailFeedback,
      "Verification email sent. Confirm the change from your inbox to update your login and profile email.",
      "success"
    );
    changeEmailForm.reset();
  } catch (err) {
    setFeedback(changeEmailFeedback, err?.message || "Could not request email update.", "error");
  } finally {
    changeEmailBtn.disabled = false;
    changeEmailBtn.textContent = "Send Verification Email";
  }
});

changePasswordForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentUser) return;
  if (!changePasswordForm.reportValidity()) return;

  const currentPassword = inputCurrentPassword?.value || "";
  const newPassword = inputNewPassword?.value || "";
  const confirmPassword = inputConfirmPassword?.value || "";

  if (!currentPassword) {
    setFeedback(changePasswordFeedback, "Enter your current password to verify your identity.", "error");
    inputCurrentPassword?.focus();
    return;
  }
  if (newPassword.length < 8) {
    setFeedback(changePasswordFeedback, "New password must be at least 8 characters long.", "error");
    inputNewPassword?.focus();
    return;
  }
  if (newPassword !== confirmPassword) {
    setFeedback(changePasswordFeedback, "New password and Confirm New Password do not match.", "error");
    inputConfirmPassword?.focus();
    return;
  }
  if (currentPassword === newPassword) {
    setFeedback(changePasswordFeedback, "New password must be different from your current password.", "error");
    return;
  }

  changePasswordBtn.disabled = true;
  changePasswordBtn.textContent = "Updating password…";
  setFeedback(changePasswordFeedback, "", "info");

  try {
    // Re-authenticate with current password before updating credentials
    const { error: verifyErr } = await supabase.auth.signInWithPassword({
      email: currentUser.email,
      password: currentPassword,
    });
    if (verifyErr) {
      throw new Error("Current password is incorrect.");
    }

    const { error: updateErr } = await supabase.auth.updateUser({
      password: newPassword,
    });
    if (updateErr) throw updateErr;

    changePasswordForm.reset();
    setFeedback(changePasswordFeedback, "Password updated successfully.", "success");
  } catch (err) {
    setFeedback(changePasswordFeedback, err?.message || "Could not update password.", "error");
  } finally {
    changePasswordBtn.disabled = false;
    changePasswordBtn.textContent = "Update Password";
  }
});

initProfilePage().catch((err) => {
  showFatalError(err?.message || "Could not initialize profile page.");
});
