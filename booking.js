import {
  escapeHTML,
  getPortalClient
} from "./portal-core.js";

const PROJECT_URL = "https://fsigcsdmaerpvyqyszwx.supabase.co";
const DRAFT_STORAGE_KEY = "priyatam:project-request-draft:v2";
const SIMPLE_UPLOAD_LIMIT = 6 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/zip",
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/quicktime",
  "video/webm"
]);

const SCOPE_GUIDES = [
  {
    slug: "essential",
    name: "Essential Edit",
    quantity: "Suggested scope: 1 video",
    revisions: "Clean cuts & smooth transitions",
    description: "Focused short-form polish crafted for standalone Reels, Shorts, and creator highlights.",
    notes: "Clean cuts, smooth transitions, and professional finishing."
  },
  {
    slug: "cinematic",
    name: "Cinematic Studio",
    quantity: "Multiple video projects",
    revisions: "Storytelling, grading & sound",
    description: "Story-first editing with atmospheric pacing, color grading, and multi-layered audio.",
    notes: "Cinematic storytelling, color grading, and sound design."
  },
  {
    slug: "creative",
    name: "Creative Pro",
    quantity: "Custom video quantity",
    revisions: "Effects & motion graphics",
    description: "High-impact visual post-production built for brands, launches, and campaigns.",
    notes: "Advanced effects, motion graphics, and premium editing."
  },
  {
    slug: "bespoke",
    name: "Bespoke Projects",
    quantity: "Tailored workflow & deliverables",
    revisions: "Confirmed with quotation",
    description: "End-to-end custom post-production designed around unique project requirements.",
    notes: "Unique project requirements, personalized creative workflow, and custom deliverables."
  }
];

const SCOPE_ALIAS_MAP = {
  basic: "essential",
  standard: "cinematic",
  premium: "creative",
  custom: "bespoke",
  "custom-quote": "bespoke"
};

const state = {
  client: null,
  user: null,
  profile: null,
  selectedScope: "cinematic",
  busy: false
};

const form = document.getElementById("booking-form");
const statusBox = document.getElementById("booking-status");
const submitBtn = document.getElementById("booking-submit-btn");
const authBanner = document.getElementById("booking-auth-banner");
const loginBtn = document.getElementById("booking-login-btn");
const fileInput = document.getElementById("booking-reference-files");
const fileListEl = document.getElementById("booking-file-list");
const deadlineInput = document.getElementById("booking-deadline");

if (deadlineInput) {
  deadlineInput.min = new Date().toISOString().split("T")[0];
}

function showStatus(type, message) {
  if (!statusBox) return;
  statusBox.dataset.state = type;
  statusBox.textContent = message;
  statusBox.hidden = false;
}

function clearStatus() {
  if (!statusBox) return;
  statusBox.hidden = true;
  statusBox.textContent = "";
  delete statusBox.dataset.state;
}

function getSelectedScope() {
  return SCOPE_GUIDES.find((item) => item.slug === state.selectedScope) || SCOPE_GUIDES[1];
}

function updateSummary() {
  const scope = getSelectedScope();
  if (!scope) return;

  document.getElementById("summary-name").textContent = scope.name;
  document.getElementById("summary-scope-desc").textContent = scope.description;
  document.getElementById("summary-duration").textContent = scope.quantity;
  document.getElementById("summary-revisions").textContent = scope.revisions;
  document.getElementById("summary-delivery").textContent = "Private Admin Quotation";

  document.querySelectorAll(".package-option").forEach((btn) => {
    const selected = btn.dataset.scopeSlug === scope.slug;
    btn.classList.toggle("is-selected", selected);
    btn.setAttribute("aria-checked", String(selected));
  });

  if (loginBtn) {
    const selectedService = form?.elements?.namedItem("service_type")?.value || "";
    const qs = new URLSearchParams({ next: "booking", scope: scope.slug });
    if (selectedService) qs.set("service", selectedService);
    loginBtn.href = `login.html?${qs.toString()}`;
  }
}

function renderScopeSelector() {
  const container = document.getElementById("booking-scope-list");
  if (!container) return;

  container.innerHTML = SCOPE_GUIDES.map((scope) => `
    <button type="button" class="package-option" role="radio" aria-checked="false" data-scope-slug="${escapeHTML(scope.slug)}">
      <strong>${escapeHTML(scope.name)}</strong>
      <span>${escapeHTML(scope.quantity)}</span>
    </button>
  `).join("");

  container.querySelectorAll(".package-option").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedScope = btn.dataset.scopeSlug;
      updateSummary();
    });
  });

  updateSummary();
}

function saveDraftToSession() {
  if (!form) return;
  try {
    const draft = {
      scopeSlug: state.selectedScope,
      client_name: form.elements.namedItem("client_name").value,
      client_email: form.elements.namedItem("client_email").value,
      whatsapp_number: form.elements.namedItem("whatsapp_number").value,
      service_type: form.elements.namedItem("service_type").value,
      project_title: form.elements.namedItem("project_title").value,
      project_description: form.elements.namedItem("project_description").value,
      preferred_deadline: form.elements.namedItem("preferred_deadline").value,
      special_instructions: form.elements.namedItem("special_instructions").value
    };
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // ignore storage errors
  }
}

function restoreDraftFromSession() {
  if (!form) return;
  try {
    const raw = sessionStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return;
    const draft = JSON.parse(raw);
    if (draft?.scopeSlug && SCOPE_GUIDES.some((s) => s.slug === draft.scopeSlug)) {
      state.selectedScope = draft.scopeSlug;
    }
    const fields = [
      "client_name", "client_email", "whatsapp_number", "service_type",
      "project_title", "project_description", "preferred_deadline", "special_instructions"
    ];
    fields.forEach((key) => {
      const input = form.elements.namedItem(key);
      if (input && typeof draft[key] === "string" && draft[key] && !input.value) {
        input.value = draft[key];
      }
    });
  } catch {
    // ignore parse failure
  }
}

function clearDraftFromSession() {
  try {
    sessionStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function renderSelectedFiles() {
  if (!fileInput || !fileListEl) return;
  const files = Array.from(fileInput.files || []);
  if (!files.length) {
    fileListEl.hidden = true;
    fileListEl.innerHTML = "";
    return;
  }
  fileListEl.innerHTML = files.map((file) => {
    const mb = (file.size / (1024 * 1024)).toFixed(2);
    return `<li><span>${escapeHTML(file.name)}</span><span>${mb} MB</span></li>`;
  }).join("");
  fileListEl.hidden = false;
}

if (fileInput) {
  fileInput.addEventListener("change", renderSelectedFiles);
}

if (loginBtn) {
  loginBtn.addEventListener("click", () => {
    saveDraftToSession();
  });
}

function sanitizeFileName(name) {
  return String(name || "reference")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90) || "reference";
}

function encodeBase64Utf8(value) {
  const bytes = new TextEncoder().encode(String(value));
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

async function ensureFreshAccessToken() {
  const { data: sessionData } = await state.client.auth.getSession();
  let session = sessionData?.session;
  if (!session?.access_token) {
    throw new Error("Authentication session expired. Please sign in again.");
  }
  const expiresAt = Number(session.expires_at || 0) * 1000;
  if (expiresAt && expiresAt - Date.now() < 60000) {
    const { data: refreshed, error } = await state.client.auth.refreshSession();
    if (!error && refreshed?.session?.access_token) {
      session = refreshed.session;
    }
  }
  return session.access_token;
}

async function uploadTusReferenceFile(objectName, file, accessToken, publishableKey) {
  const endpoint = `${PROJECT_URL}/storage/v1/upload/resumable`;
  const metadata = [
    `bucketName ${encodeBase64Utf8("booking-files")}`,
    `objectName ${encodeBase64Utf8(objectName)}`,
    `contentType ${encodeBase64Utf8(file.type || "application/octet-stream")}`
  ].join(",");

  const createRes = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${accessToken}`,
      "apikey": publishableKey,
      "Tus-Resumable": "1.0.0",
      "Upload-Length": String(file.size),
      "Upload-Metadata": metadata
    }
  });
  if (!createRes.ok) {
    throw new Error(`Upload init failed (${createRes.status}).`);
  }
  const location = createRes.headers.get("Location");
  if (!location) throw new Error("Missing resumable upload URL.");
  const uploadUrl = new URL(location, PROJECT_URL).href;

  let offset = 0;
  const chunkSize = SIMPLE_UPLOAD_LIMIT;
  while (offset < file.size) {
    const chunk = file.slice(offset, offset + chunkSize);
    const patchRes = await fetch(uploadUrl, {
      method: "PATCH",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "apikey": publishableKey,
        "Tus-Resumable": "1.0.0",
        "Upload-Offset": String(offset),
        "Content-Type": "application/offset+octet-stream"
      },
      body: chunk
    });
    if (!patchRes.ok) {
      throw new Error(`Chunk upload failed (${patchRes.status}).`);
    }
    const nextOffset = Number(patchRes.headers.get("Upload-Offset"));
    offset = Number.isFinite(nextOffset) && nextOffset > offset ? nextOffset : offset + chunk.size;
  }
}

async function uploadReferenceFiles(bookingId, files) {
  if (!files.length) return [];
  const accessToken = await ensureFreshAccessToken();
  const publishableKey = window.PRIYATAM_SUPABASE_CONFIG?.publishableKey;
  if (!publishableKey) {
    throw new Error("Missing Supabase configuration for file uploads.");
  }

  const uploaded = [];
  for (const file of files) {
    const safeName = sanitizeFileName(file.name);
    const objectName = `refs/${state.user.id}/${bookingId}/${Date.now()}-${safeName}`;
    if (file.size > SIMPLE_UPLOAD_LIMIT) {
      await uploadTusReferenceFile(objectName, file, accessToken, publishableKey);
    } else {
      const { error } = await state.client.storage
        .from("booking-files")
        .upload(objectName, file, {
          contentType: file.type || "application/octet-stream",
          upsert: false
        });
      if (error) throw error;
    }
    uploaded.push({
      file_name: file.name,
      storage_path: objectName,
      mime_type: file.type || "application/octet-stream",
      size_bytes: file.size
    });
  }
  return uploaded;
}

async function callBookingEdgeFunction(fnName, payload) {
  const token = await ensureFreshAccessToken();
  const publishableKey = window.PRIYATAM_SUPABASE_CONFIG?.publishableKey;
  if (!token || !publishableKey) {
    throw new Error("Authentication session unavailable.");
  }
  const response = await fetch(`${PROJECT_URL}/functions/v1/${fnName}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`,
      "apikey": publishableKey
    },
    body: JSON.stringify(payload)
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    throw new Error(body?.error || `Request failed (${response.status}).`);
  }
  return body;
}

async function handleSubmit(event) {
  event.preventDefault();
  if (state.busy) return;
  clearStatus();

  const scope = getSelectedScope();

  if (!state.user) {
    saveDraftToSession();
    showStatus("error", "Please sign in or create a free client account before submitting your project brief.");
    window.setTimeout(() => {
      const selectedService = form?.elements?.namedItem("service_type")?.value || "";
      const qs = new URLSearchParams({ next: "booking", scope: scope.slug });
      if (selectedService) qs.set("service", selectedService);
      window.location.assign(`login.html?${qs.toString()}`);
    }, 750);
    return;
  }

  const name = form.elements.namedItem("client_name").value.trim();
  const email = form.elements.namedItem("client_email").value.trim();
  const whatsapp = form.elements.namedItem("whatsapp_number").value.trim();
  const serviceType = form.elements.namedItem("service_type").value.trim();
  const title = form.elements.namedItem("project_title").value.trim();
  const description = form.elements.namedItem("project_description").value.trim();
  const deadline = form.elements.namedItem("preferred_deadline").value || null;
  const rawInstructions = form.elements.namedItem("special_instructions").value.trim();
  const scopePrefix = scope ? `Scope reference: ${scope.name} (${scope.quantity})` : "";
  const combinedInstructions = [scopePrefix, rawInstructions].filter(Boolean).join("\n\n") || "";
  const files = Array.from(fileInput?.files || []);

  if (name.length < 2) return showStatus("error", "Please enter your full name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return showStatus("error", "Please enter a valid email address.");
  if (!/^[+\d\s()-]{7,25}$/.test(whatsapp)) return showStatus("error", "Please enter a valid WhatsApp number.");
  if (!serviceType) return showStatus("error", "Please select a video editing service.");
  if (title.length < 2) return showStatus("error", "Please enter a project title.");
  if (description.length < 5) return showStatus("error", "Please describe your project requirements.");

  for (const file of files) {
    if (file.type && !ALLOWED_MIME_TYPES.has(file.type)) {
      return showStatus("error", `Unsupported file type: ${file.name}. Allowed: MP4, MOV, WebM, JPG, PNG, WebP, PDF, ZIP.`);
    }
    if (file.size > 1073741824) {
      return showStatus("error", `${file.name} exceeds the 1 GB limit.`);
    }
  }

  state.busy = true;
  submitBtn.disabled = true;

  try {
    showStatus("success", "Saving your project request…");
    const { data: booking, error: insertError } = await state.client
      .from("bookings")
      .insert({
        client_id: state.user.id,
        client_name: name,
        client_email: email,
        whatsapp_number: whatsapp,
        service_type: serviceType,
        project_title: title,
        project_description: description,
        preferred_deadline: deadline,
        special_instructions: combinedInstructions
      })
      .select("*")
      .single();

    if (insertError || !booking) {
      throw new Error(insertError?.message || "Could not submit your project request.");
    }

    if (files.length) {
      showStatus("success", `Uploading ${files.length} reference file(s) securely…`);
      const uploadedRefs = await uploadReferenceFiles(booking.id, files);
      const { error: refErr } = await state.client
        .from("bookings")
        .update({ reference_files: uploadedRefs })
        .eq("id", booking.id);
      if (refErr) {
        console.error("Failed to attach uploaded reference files", refErr.code);
      }
    }

    try {
      await callBookingEdgeFunction("booking-admin-action", {
        action: "notify_booking_event",
        booking_id: booking.id,
        event: "booking_received",
        event_nonce: booking.id
      });
    } catch {
      // Email notification issue should not block saved booking confirmation.
    }

    clearDraftFromSession();
    const params = new URLSearchParams({
      booking_id: booking.id,
      code: booking.booking_code,
      status: "quote_pending"
    });
    window.location.assign(`payment-status.html?${params.toString()}`);
  } catch (err) {
    showStatus("error", err?.message || "Unable to submit your project request right now. Please try again.");
  } finally {
    state.busy = false;
    submitBtn.disabled = false;
  }
}

async function init() {
  const params = new URLSearchParams(window.location.search);
  const requestedScope = params.get("scope") || params.get("package");
  const normalizedScope = SCOPE_ALIAS_MAP[requestedScope] || requestedScope;
  if (normalizedScope && SCOPE_GUIDES.some((s) => s.slug === normalizedScope)) {
    state.selectedScope = normalizedScope;
  }
  const requestedService = params.get("service");
  const serviceSelect = form?.elements?.namedItem("service_type");
  if (requestedService && serviceSelect) {
    const matchingOpt = Array.from(serviceSelect.options).find((opt) => opt.value === requestedService);
    if (matchingOpt) {
      serviceSelect.value = requestedService;
    }
  }

  try {
    state.client = getPortalClient({ reuseAuthClient: false });
    const { data: sessionResult } = await state.client.auth.getSession();

    if (sessionResult?.session?.user) {
      state.user = sessionResult.session.user;
      const { data: profile } = await state.client
        .from("profiles")
        .select("id, full_name, email, role")
        .eq("id", state.user.id)
        .maybeSingle();
      state.profile = profile || null;
      if (authBanner) authBanner.hidden = true;
      if (form) {
        if (!form.elements.namedItem("client_name").value) {
          form.elements.namedItem("client_name").value = profile?.full_name || state.user.user_metadata?.full_name || "";
        }
        if (!form.elements.namedItem("client_email").value) {
          form.elements.namedItem("client_email").value = profile?.email || state.user.email || "";
        }
      }
    } else if (authBanner) {
      authBanner.hidden = false;
    }

    restoreDraftFromSession();
    renderScopeSelector();
  } catch (err) {
    renderScopeSelector();
    showStatus("error", err?.message || "Unable to initialize the project request form.");
  }
}

if (form) {
  form.addEventListener("submit", handleSubmit);
}

void init();
