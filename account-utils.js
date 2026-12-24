export const PROJECT_URL = "https://fsigcsdmaerpvyqyszwx.supabase.co";
export const AVATAR_BUCKET = "avatars";
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
export const ALLOWED_AVATAR_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export const COUNTRY_CODES = [
  { code: "+91", label: "India (+91)" },
  { code: "+1", label: "USA / Canada (+1)" },
  { code: "+44", label: "United Kingdom (+44)" },
  { code: "+971", label: "UAE (+971)" },
  { code: "+61", label: "Australia (+61)" },
  { code: "+65", label: "Singapore (+65)" },
  { code: "+49", label: "Germany (+49)" },
  { code: "+33", label: "France (+33)" },
  { code: "+81", label: "Japan (+81)" },
  { code: "+977", label: "Nepal (+977)" },
  { code: "+880", label: "Bangladesh (+880)" },
  { code: "+94", label: "Sri Lanka (+94)" },
  { code: "+60", label: "Malaysia (+60)" },
];

export const NAV_CACHE_PREFIX = "priyatam:nav-profile:";
const SIGNED_URL_CACHE_PREFIX = "priyatam:avatar-signed:";
const PENDING_DB_NAME = "priyatam_account_db";
const PENDING_STORE_NAME = "pending_avatars";

export function computeInitials(fullName, email) {
  const cleanedName = String(fullName || "").trim();
  if (cleanedName) {
    const parts = cleanedName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return cleanedName.slice(0, 2).toUpperCase();
  }
  const emailLocal = String(email || "").split("@")[0].trim();
  return emailLocal ? emailLocal.slice(0, 2).toUpperCase() : "PE";
}

export function extractFirstName(fullName, email, role) {
  const cleanedName = String(fullName || "").trim();
  if (cleanedName) {
    return cleanedName.split(/\s+/)[0].slice(0, 24);
  }
  if (role === "admin") return "Admin";
  const local = String(email || "").split("@")[0].trim();
  return local ? local.slice(0, 20) : "Member";
}

export function validateCountryCode(rawCode) {
  const code = String(rawCode || "+91").trim();
  if (!/^\+\d{1,4}$/.test(code)) {
    return { ok: false, error: "Select a valid country code." };
  }
  return { ok: true, value: code };
}

export function normalizeMobileNumber(rawPhone) {
  const digits = String(rawPhone || "").replace(/[^\d]/g, "");
  if (digits.length < 7 || digits.length > 15) {
    return { ok: false, error: "Enter a valid mobile number (7 to 15 digits)." };
  }
  return { ok: true, value: digits };
}

export function getTodayIsoDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function validateDateOfBirth(rawDob) {
  const dob = String(rawDob || "").trim();
  if (!dob) {
    return { ok: false, error: "Date of birth is required." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
    return { ok: false, error: "Enter a valid date of birth (YYYY-MM-DD)." };
  }
  const [y, m, d] = dob.split("-").map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    return { ok: false, error: "Enter a valid calendar date of birth." };
  }
  if (y < 1900) {
    return { ok: false, error: "Date of birth cannot be earlier than 1900." };
  }
  const todayIso = getTodayIsoDate();
  if (dob > todayIso) {
    return { ok: false, error: "Date of birth cannot be in the future." };
  }
  return { ok: true, value: dob };
}

export function validateAvatarFile(file) {
  if (!file) {
    return { ok: false, error: "Please choose an image file." };
  }
  const type = String(file.type || "").toLowerCase();
  if (!ALLOWED_AVATAR_MIME_TYPES.has(type)) {
    return { ok: false, error: "Profile photo must be a JPG, PNG, or WebP image." };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: "Selected image file is empty." };
  }
  if (file.size > MAX_AVATAR_BYTES) {
    return { ok: false, error: "Profile photo must be 5 MB or smaller." };
  }
  return { ok: true, value: file };
}

export function extensionForAvatarMime(mimeType) {
  const normalized = String(mimeType || "").toLowerCase();
  if (normalized === "image/png") return "png";
  if (normalized === "image/webp") return "webp";
  return "jpg";
}

export function readNavProfileCache(userId) {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(`${NAV_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeNavProfileCache(userId, profile) {
  if (!userId || !profile) return;
  try {
    const payload = {
      userId,
      fullName: String(profile.full_name || profile.fullName || "").trim(),
      firstName: extractFirstName(
        profile.full_name || profile.fullName,
        profile.email,
        profile.role
      ),
      initials: computeInitials(
        profile.full_name || profile.fullName,
        profile.email
      ),
      role: String(profile.role || "customer"),
      avatarPath: profile.avatar_path || profile.avatarPath || null,
      accountStatus: profile.account_status || profile.accountStatus || "active",
      updatedAt: Date.now(),
    };
    localStorage.setItem(`${NAV_CACHE_PREFIX}${userId}`, JSON.stringify(payload));
  } catch {
    // Ignore storage limits
  }
}

export function clearNavProfileCache(userId) {
  try {
    if (userId) {
      localStorage.removeItem(`${NAV_CACHE_PREFIX}${userId}`);
      return;
    }
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(NAV_CACHE_PREFIX) || k.startsWith(SIGNED_URL_CACHE_PREFIX))) {
        keys.push(k);
      }
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore
  }
}

export async function getSignedAvatarUrl(supabase, avatarPath, forceRefresh = false) {
  const path = String(avatarPath || "").trim();
  if (!supabase || !path) return null;

  const cacheKey = `${SIGNED_URL_CACHE_PREFIX}${path}`;
  if (!forceRefresh) {
    try {
      const raw = sessionStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.url && Number(parsed.expiresAt) > Date.now() + 60_000) {
          return parsed.url;
        }
      }
    } catch {
      // Ignore cache error
    }
  }

  try {
    const { data, error } = await supabase.storage
      .from(AVATAR_BUCKET)
      .createSignedUrl(path, 3600);
    if (error || !data?.signedUrl) return null;

    try {
      sessionStorage.setItem(
        cacheKey,
        JSON.stringify({ url: data.signedUrl, expiresAt: Date.now() + 45 * 60_000 })
      );
    } catch {
      // Ignore cache error
    }
    return data.signedUrl;
  } catch {
    return null;
  }
}

export async function uploadUserAvatar(supabase, userId, file) {
  if (!supabase || !userId) throw new Error("Sign in is required to upload a profile photo.");
  const check = validateAvatarFile(file);
  if (!check.ok) throw new Error(check.error);

  const ext = extensionForAvatarMime(file.type);
  const objectPath = `${userId}/avatar-${Date.now()}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(AVATAR_BUCKET)
    .upload(objectPath, file, {
      contentType: file.type,
      cacheControl: "3600",
      upsert: true,
    });
  if (uploadError) throw uploadError;

  const { data: updatedProfile, error: profileError } = await supabase
    .from("profiles")
    .update({ avatar_path: objectPath })
    .eq("id", userId)
    .select("id, full_name, email, country_code, mobile_number, date_of_birth, avatar_path, role, account_status, created_at")
    .single();

  if (profileError) {
    // Clean up orphaned object if profile update failed
    await supabase.storage.from(AVATAR_BUCKET).remove([objectPath]).catch(() => {});
    throw profileError;
  }

  // Clean up previous avatar objects under userId/
  try {
    const { data: existingFiles } = await supabase.storage.from(AVATAR_BUCKET).list(userId, { limit: 50 });
    const toRemove = (existingFiles || [])
      .filter((f) => f?.name && `${userId}/${f.name}` !== objectPath)
      .map((f) => `${userId}/${f.name}`);
    if (toRemove.length > 0) {
      await supabase.storage.from(AVATAR_BUCKET).remove(toRemove);
    }
  } catch {
    // Non-fatal old avatar cleanup
  }

  const signedUrl = await getSignedAvatarUrl(supabase, objectPath, true);
  writeNavProfileCache(userId, updatedProfile);
  dispatchProfileUpdated(updatedProfile, signedUrl);
  return { profile: updatedProfile, avatarPath: objectPath, signedUrl };
}

export async function removeUserAvatar(supabase, userId) {
  if (!supabase || !userId) throw new Error("Sign in is required to remove your profile photo.");

  const { data: updatedProfile, error: profileError } = await supabase
    .from("profiles")
    .update({ avatar_path: null })
    .eq("id", userId)
    .select("id, full_name, email, country_code, mobile_number, date_of_birth, avatar_path, role, account_status, created_at")
    .single();
  if (profileError) throw profileError;

  try {
    const { data: files } = await supabase.storage.from(AVATAR_BUCKET).list(userId, { limit: 50 });
    const paths = (files || [])
      .filter((f) => f?.name)
      .map((f) => `${userId}/${f.name}`);
    if (paths.length > 0) {
      await supabase.storage.from(AVATAR_BUCKET).remove(paths);
    }
  } catch {
    // Non-fatal storage cleanup
  }

  writeNavProfileCache(userId, updatedProfile);
  dispatchProfileUpdated(updatedProfile, null);
  return updatedProfile;
}

export function dispatchProfileUpdated(profile, signedAvatarUrl = undefined) {
  try {
    window.dispatchEvent(
      new CustomEvent("priyatam:profile-updated", {
        detail: {
          profile,
          signedAvatarUrl,
        },
      })
    );
  } catch {
    // Ignore
  }
}

export function formatAccountStatusLabel(status) {
  const clean = String(status || "active").toLowerCase();
  if (clean === "blocked") return "Blocked";
  if (clean === "deleted") return "Deleted";
  return "Active";
}

function openPendingAvatarDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(PENDING_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PENDING_STORE_NAME)) {
        db.createObjectStore(PENDING_STORE_NAME, { keyPath: "email" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
  });
}

export async function stagePendingAvatar(email, file) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail || !file) return false;
  const check = validateAvatarFile(file);
  if (!check.ok) throw new Error(check.error);

  const buffer = await file.arrayBuffer();
  const db = await openPendingAvatarDb();
  return new Promise((resolve) => {
    const tx = db.transaction(PENDING_STORE_NAME, "readwrite");
    const store = tx.objectStore(PENDING_STORE_NAME);
    store.put({
      email: cleanEmail,
      name: file.name || "avatar.jpg",
      type: file.type || "image/jpeg",
      buffer,
      createdAt: Date.now(),
    });
    tx.oncomplete = () => {
      db.close();
      resolve(true);
    };
    tx.onerror = () => {
      db.close();
      resolve(false);
    };
  });
}

export async function consumePendingAvatar(email) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail) return null;
  try {
    const db = await openPendingAvatarDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(PENDING_STORE_NAME, "readwrite");
      const store = tx.objectStore(PENDING_STORE_NAME);
      const getReq = store.get(cleanEmail);
      getReq.onsuccess = () => {
        const record = getReq.result;
        if (record) store.delete(cleanEmail);
        tx.oncomplete = () => {
          db.close();
          if (!record || !record.buffer) {
            resolve(null);
            return;
          }
          // Discard stale staged files older than 7 days
          if (Date.now() - Number(record.createdAt || 0) > 7 * 24 * 60 * 60 * 1000) {
            resolve(null);
            return;
          }
          const blob = new Blob([record.buffer], { type: record.type || "image/jpeg" });
          const file = new File([blob], record.name || "avatar.jpg", {
            type: record.type || "image/jpeg",
          });
          resolve(file);
        };
      };
      getReq.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

export async function flushPendingAvatarForUser(supabase, user, existingAvatarPath = null) {
  if (!supabase || !user?.id || !user?.email) return null;
  if (existingAvatarPath) {
    await consumePendingAvatar(user.email);
    return null;
  }
  const stagedFile = await consumePendingAvatar(user.email);
  if (!stagedFile) return null;
  try {
    const uploaded = await uploadUserAvatar(supabase, user.id, stagedFile);
    return uploaded;
  } catch {
    return null;
  }
}

export function bindPasswordToggles(root = document) {
  root.querySelectorAll("[data-password-toggle]").forEach((btn) => {
    if (btn.dataset.toggleBound === "true") return;
    btn.dataset.toggleBound = "true";
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("data-password-toggle");
      const input = targetId ? document.getElementById(targetId) : null;
      if (!input) return;
      const revealing = input.type === "password";
      input.type = revealing ? "text" : "password";
      btn.setAttribute("aria-pressed", String(revealing));
      btn.setAttribute("aria-label", revealing ? "Hide password" : "Show password");
      btn.textContent = revealing ? "Hide" : "Show";
    });
  });
}
