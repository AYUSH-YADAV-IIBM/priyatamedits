import {
  bindDialogCloseButtons,
  bindMobileNavigation,
  closeDialog,
  emptyState,
  escapeHTML,
  formatDate,
  formatDateTime,
  getPortalClient,
  humanize,
  requirePortalRole,
  setFeedback,
  showDialog
} from "./portal-core.js";

const state = {
  client: null,
  user: null,
  profile: null,
  clients: [],
  projects: [],
  requests: [],
  revisions: [],
  portfolio: [],
  portfolioSchemaPending: false,
  notifications: [],
  currentView: "overview",
  messageProjectId: null
};

const pageTitles = {
  overview: "Studio overview",
  clients: "Client directory",
  projects: "Project management",
  requests: "Service requests",
  revisions: "Revisions & messages",
  portfolio: "Portfolio content",
  notifications: "Studio notifications",
  broadcasts: "Broadcast notifications",
  settings: "Account settings"
};
const projectStatuses = ["planned", "in_progress", "review", "completed", "on_hold"];
const requestStatuses = ["pending", "accepted", "declined", "in_progress", "completed", "cancelled"];
const revisionStatuses = ["pending", "in_progress", "completed", "declined"];
const BROADCAST_RECOVERY_KEY = "priyatam:admin-broadcast-recovery:v1";
const BROADCAST_RECOVERY_VERSION = 1;
let pendingBroadcast = null;
let broadcastInFlight = false;
let broadcastRecoveryBlocked = false;
const allowedFileTypes = new Set([
  "application/pdf",
  "application/zip",
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/quicktime",
  "video/webm"
]);
const allowedPortfolioVideoTypes = new Set(["video/mp4", "video/quicktime", "video/webm"]);
const portfolioMimeByExtension = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm"
};
const portfolioSimpleUploadLimit = 6 * 1024 * 1024;
const portfolioTusChunkSize = 6 * 1024 * 1024;
const portfolioPreviewTtlSeconds = 120;
let portfolioPreviewRequestId = 0;

function showNotice(message, stateName = "success") {
  const notice = document.getElementById("admin-notice");
  notice.textContent = message;
  notice.className = `portal-alert ${stateName === "error" ? "portal-alert-error" : "portal-alert-success"}`;
  notice.hidden = false;
  window.clearTimeout(showNotice.timeoutId);
  showNotice.timeoutId = window.setTimeout(() => {
    notice.hidden = true;
  }, 4500);
}

function reportError(error) {
  const errorBox = document.getElementById("admin-error");
  errorBox.textContent = "The requested action could not be completed. Please try again.";
  errorBox.hidden = false;
  console.error("Admin portal operation failed.", {
    code: error?.code,
    message: error?.message
  });
}

function matchesSearch(...values) {
  const query = document.getElementById("admin-search").value.trim().toLowerCase();
  return !query || values.some((value) => String(value ?? "").toLowerCase().includes(query));
}

function clientById(id) {
  return state.clients.find((client) => client.id === id);
}

function projectById(id) {
  return state.projects.find((project) => project.id === id);
}

function statusBadge(status) {
  return `<span class="status-badge status-${escapeHTML(status)}">${escapeHTML(humanize(status))}</span>`;
}

function noRows(message, columns) {
  return `<tr><td class="table-empty" colspan="${columns}">${escapeHTML(message)}</td></tr>`;
}

function renderOverview() {
  const active = state.projects.filter((project) =>
    ["in_progress", "review"].includes(project.status)
  ).length;
  document.getElementById("metric-clients").textContent = String(state.clients.length);
  document.getElementById("metric-active").textContent = String(active);
  document.getElementById("metric-completed").textContent =
    String(state.projects.filter((project) => project.status === "completed").length);
  document.getElementById("metric-requests").textContent =
    String(state.requests.filter((request) => request.status === "pending").length);

  const statusChart = document.getElementById("project-status-chart");
  if (!state.projects.length) {
    statusChart.innerHTML = emptyState("Project activity will appear here.");
  } else {
    statusChart.innerHTML = projectStatuses.map((status) => {
      const count = state.projects.filter((project) => project.status === status).length;
      const width = Math.round((count / state.projects.length) * 100);
      return `<div class="chart-row"><span>${escapeHTML(humanize(status))}</span><div class="chart-track"><span style="width:${width}%"></span></div><strong>${count}</strong></div>`;
    }).join("");
    statusChart.setAttribute(
      "aria-label",
      `${state.projects.length} projects grouped by status`
    );
  }

  const recentProjects = state.projects.slice(0, 6);
  document.getElementById("overview-projects").innerHTML = recentProjects.length
    ? recentProjects.map((project) => {
      const owner = clientById(project.client_id);
      return `<tr><td><strong>${escapeHTML(project.title)}</strong></td><td>${escapeHTML(owner?.full_name || owner?.email || "Client")}</td><td>${statusBadge(project.status)}</td><td>${escapeHTML(formatDate(project.due_date))}</td></tr>`;
    }).join("")
    : noRows("No projects have been created yet.", 4);

  const latestRequests = state.requests.filter((request) => request.status === "pending").slice(0, 5);
  document.getElementById("overview-requests").innerHTML = latestRequests.length
    ? latestRequests.map((request) => {
      const owner = clientById(request.client_id);
      return `<article class="stack-item"><div class="stack-item-title"><span>${escapeHTML(request.service_type)}</span>${statusBadge(request.status)}</div><p>${escapeHTML(owner?.full_name || owner?.email || "Client")} · ${escapeHTML(formatDate(request.created_at))}</p><small>${escapeHTML(request.brief)}</small></article>`;
    }).join("")
    : emptyState("No pending requests. Your inbox is clear.");
}

function renderClients() {
  const rows = state.clients.filter((client) => matchesSearch(client.full_name, client.email));
  document.getElementById("clients-table").innerHTML = rows.length
    ? rows.map((client) => {
      const projects = state.projects.filter((project) => project.client_id === client.id).length;
      const requests = state.requests.filter((request) =>
        request.client_id === client.id &&
        ["pending", "accepted", "in_progress"].includes(request.status)
      ).length;
      return `<tr><td><strong>${escapeHTML(client.full_name || "Client")}</strong></td><td>${escapeHTML(client.email || "—")}</td><td>${escapeHTML(formatDate(client.created_at))}</td><td>${projects}</td><td>${requests}</td><td><button class="text-button" type="button" data-action="view-client" data-id="${escapeHTML(client.id)}">View profile</button></td></tr>`;
    }).join("")
    : noRows("No client profiles match this search.", 6);
}

function renderProjects() {
  const statusFilter = document.getElementById("project-status-filter").value;
  const rows = state.projects.filter((project) => {
    const owner = clientById(project.client_id);
    return (!statusFilter || project.status === statusFilter) &&
      matchesSearch(project.title, project.description, owner?.full_name, owner?.email);
  });
  document.getElementById("projects-table").innerHTML = rows.length
    ? rows.map((project) => {
      const owner = clientById(project.client_id);
      const progress = Number(project.progress) || 0;
      return `<tr><td><strong>${escapeHTML(project.title)}</strong><small class="table-subtext">${escapeHTML(project.description || "")}</small></td><td>${escapeHTML(owner?.full_name || owner?.email || "Client")}</td><td>${statusBadge(project.status)}</td><td><span>${progress}%</span><div class="mini-progress"><span style="width:${progress}%"></span></div></td><td>${escapeHTML(formatDate(project.due_date))}</td><td class="table-actions"><button class="text-button" type="button" data-action="edit-project" data-id="${escapeHTML(project.id)}">Edit</button><button class="text-button" type="button" data-action="manage-files" data-id="${escapeHTML(project.id)}">Files</button></td></tr>`;
    }).join("")
    : noRows("No projects match these filters.", 6);
}

function renderRequests() {
  const statusFilter = document.getElementById("request-status-filter").value;
  const rows = state.requests.filter((request) => {
    const owner = clientById(request.client_id);
    return (!statusFilter || request.status === statusFilter) &&
      matchesSearch(request.service_type, request.brief, owner?.full_name, owner?.email);
  });
  document.getElementById("requests-table").innerHTML = rows.length
    ? rows.map((request) => {
      const owner = clientById(request.client_id);
      return `<tr><td><strong>${escapeHTML(request.service_type)}</strong><small class="table-subtext">${escapeHTML(request.brief)}</small></td><td>${escapeHTML(owner?.full_name || owner?.email || "Client")}</td><td>${escapeHTML(formatDate(request.created_at))}</td><td>${statusBadge(request.status)}</td><td><div class="inline-action"><label class="sr-only" for="request-status-${escapeHTML(request.id)}">Update request status</label><select id="request-status-${escapeHTML(request.id)}" data-request-status="${escapeHTML(request.id)}">${requestStatuses.map((status) => `<option value="${status}" ${status === request.status ? "selected" : ""}>${escapeHTML(humanize(status))}</option>`).join("")}</select><button class="text-button" type="button" data-action="save-request-status" data-id="${escapeHTML(request.id)}">Save</button></div></td></tr>`;
    }).join("")
    : noRows("No service requests match these filters.", 5);
}

function renderRevisions() {
  const statusFilter = document.getElementById("revision-status-filter").value;
  const rows = state.revisions.filter((revision) => {
    const project = projectById(revision.project_id);
    const owner = clientById(revision.requested_by);
    return (!statusFilter || revision.status === statusFilter) &&
      matchesSearch(project?.title, revision.details, owner?.full_name, owner?.email);
  });
  document.getElementById("revisions-table").innerHTML = rows.length
    ? rows.map((revision) => {
      const project = projectById(revision.project_id);
      const owner = clientById(revision.requested_by);
      return `<tr><td><strong>${escapeHTML(project?.title || "Project")}</strong></td><td>${escapeHTML(owner?.full_name || owner?.email || "Client")}</td><td>${escapeHTML(revision.details)}</td><td>${statusBadge(revision.status)}</td><td><button class="text-button" type="button" data-action="review-revision" data-id="${escapeHTML(revision.id)}">Review</button></td></tr>`;
    }).join("")
    : noRows("No revision requests match this filter.", 5);

  const messageProjects = state.projects;
  document.getElementById("admin-message-projects").innerHTML = messageProjects.length
    ? messageProjects.map((project) => {
      const owner = clientById(project.client_id);
      return `<button type="button" data-action="select-message-project" data-id="${escapeHTML(project.id)}" class="${state.messageProjectId === project.id ? "is-active" : ""}"><strong>${escapeHTML(project.title)}</strong><small>${escapeHTML(owner?.full_name || owner?.email || "Client")}</small></button>`;
    }).join("")
    : emptyState("Project conversations will appear here.");
}

function resolvePortfolioVisibility(item) {
  if (["DRAFT", "MEMBERS_ONLY", "PUBLIC"].includes(item?.visibility)) {
    return item.visibility;
  }
  return item?.published ? "PUBLIC" : "DRAFT";
}

function portfolioVisibilityBadge(visibility) {
  if (visibility === "PUBLIC") {
    return '<span class="status-badge status-completed">PUBLIC</span>';
  }
  if (visibility === "MEMBERS_ONLY") {
    return '<span class="status-badge status-members_only">MEMBERS_ONLY</span>';
  }
  return '<span class="status-badge">DRAFT / UNPUBLISHED</span>';
}

function renderPortfolio() {
  const warning = document.getElementById("portfolio-schema-warning");
  const addButton = document.getElementById("portfolio-add-button");
  warning.hidden = !state.portfolioSchemaPending;
  addButton.disabled = state.portfolioSchemaPending;
  if (state.portfolioSchemaPending) {
    document.getElementById("portfolio-table").innerHTML =
      noRows("Private portfolio migration is pending.", 6);
    return;
  }

  const rows = state.portfolio.filter((item) =>
    matchesSearch(item.title, item.description, item.category, resolvePortfolioVisibility(item))
  );
  document.getElementById("portfolio-table").innerHTML = rows.length
    ? rows.map((item) => {
      const visibility = resolvePortfolioVisibility(item);
      return `<tr><td><strong>${escapeHTML(item.title)}</strong><small class="table-subtext">${escapeHTML(item.description || "")}</small></td><td>${escapeHTML(humanize(item.category))}</td><td>${item.storage_path ? '<span class="status-badge status-completed">Private video ready</span>' : '<span class="status-badge">Upload needed</span>'}</td><td>${portfolioVisibilityBadge(visibility)}</td><td>${Number(item.display_order) || 0}</td><td class="table-actions"><button class="text-button" type="button" data-action="edit-portfolio" data-id="${escapeHTML(item.id)}">Edit</button>${visibility !== "DRAFT" ? `<button class="text-button danger-text" type="button" data-action="archive-portfolio" data-id="${escapeHTML(item.id)}">Set Draft</button>` : ""}</td></tr>`;
    }).join("")
    : noRows("No portfolio items match this search.", 6);
}

function renderNotifications() {
  const unread = state.notifications.filter((notification) => !notification.read_at).length;
  const badge = document.getElementById("admin-unread-count");
  badge.textContent = String(unread);
  badge.hidden = unread === 0;
  const list = document.getElementById("admin-notifications-list");
  list.innerHTML = state.notifications.length
    ? state.notifications.map((notification) => `<article class="stack-item"><div class="stack-item-title"><span>${escapeHTML(notification.title)}</span>${notification.read_at ? "" : `<button class="text-button" type="button" data-action="read-notification" data-id="${escapeHTML(notification.id)}">Mark read</button>`}</div><p>${escapeHTML(notification.body)}</p><small>${escapeHTML(formatDateTime(notification.created_at))}</small></article>`).join("")
    : emptyState("Studio updates will appear here.");
}

function renderBroadcastTargets() {
  const customerSelect = document.getElementById("broadcast-customer");
  const projectSelect = document.getElementById("broadcast-project");
  const selectedCustomerId = customerSelect.value;
  const selectedProjectId = projectSelect.value;

  customerSelect.innerHTML = '<option value="">Choose a customer</option>' +
    state.clients.map((client) =>
      `<option value="${escapeHTML(client.id)}">${escapeHTML(client.full_name || client.email || "Customer")} · ${escapeHTML(client.email || "")}</option>`
    ).join("");
  projectSelect.innerHTML = '<option value="">Choose a project</option>' +
    state.projects
      .filter((project) => state.clients.some((client) => client.id === project.client_id))
      .map((project) => {
        const client = state.clients.find((item) => item.id === project.client_id);
        const clientName = client?.full_name || client?.email || "Customer";
        return `<option value="${escapeHTML(project.id)}">${escapeHTML(project.title)} · ${escapeHTML(clientName)}</option>`;
      })
      .join("");

  if (state.clients.some((client) => client.id === selectedCustomerId)) {
    customerSelect.value = selectedCustomerId;
  }
  if (state.projects.some((project) => project.id === selectedProjectId)) {
    projectSelect.value = selectedProjectId;
  }
  updateBroadcastAudienceControls();
}

function updateBroadcastAudienceControls() {
  const audience = document.getElementById("broadcast-audience").value;
  const customerWrap = document.getElementById("broadcast-customer-wrap");
  const projectWrap = document.getElementById("broadcast-project-wrap");
  const customerSelect = document.getElementById("broadcast-customer");
  const projectSelect = document.getElementById("broadcast-project");
  const needsCustomer = audience === "customer";
  const needsProject = audience === "project";

  customerWrap.hidden = !needsCustomer;
  projectWrap.hidden = !needsProject;
  customerSelect.disabled = !needsCustomer;
  customerSelect.required = needsCustomer;
  projectSelect.disabled = !needsProject;
  projectSelect.required = needsProject;
}

function renderAll() {
  renderOverview();
  renderClients();
  renderProjects();
  renderRequests();
  renderRevisions();
  renderPortfolio();
  renderNotifications();
  renderBroadcastTargets();
}

async function loadData() {
  const results = await Promise.all([
    state.client.from("profiles")
      .select("id, full_name, email, role, created_at")
      .eq("role", "customer")
      .order("created_at", { ascending: false }),
    state.client.from("projects")
      .select("id, client_id, title, description, status, progress, due_date, created_at, updated_at")
      .order("created_at", { ascending: false }),
    state.client.from("service_requests")
      .select("id, client_id, project_id, service_type, brief, status, created_at, updated_at")
      .order("created_at", { ascending: false })
      .limit(250),
    state.client.from("revision_requests")
      .select("id, project_id, requested_by, details, status, response, created_at, updated_at")
      .order("created_at", { ascending: false })
      .limit(250),
    state.client.from("notifications")
      .select("id, title, body, project_id, read_at, created_at")
      .eq("recipient_id", state.user.id)
      .order("created_at", { ascending: false })
      .limit(100)
  ]);
  const failed = results.find((result) => result.error);
  if (failed) throw failed.error;

  state.clients = results[0].data || [];
  state.projects = results[1].data || [];
  state.requests = results[2].data || [];
  state.revisions = results[3].data || [];
  state.notifications = results[4].data || [];

  const portfolioResult = await state.client.from("portfolio_items")
    .select("id, title, category, description, created_for, storage_path, published, visibility, display_order, created_at, updated_at")
    .order("display_order", { ascending: true })
    .order("created_at", { ascending: false });
  if (portfolioResult.error && ["42703", "PGRST204"].includes(portfolioResult.error.code)) {
    state.portfolio = [];
    state.portfolioSchemaPending = true;
  } else {
    if (portfolioResult.error) throw portfolioResult.error;
    state.portfolio = portfolioResult.data || [];
    state.portfolioSchemaPending = false;
  }
  renderAll();
}

function switchView(viewName) {
  if (!pageTitles[viewName]) return;
  state.currentView = viewName;
  document.getElementById("admin-page-title").textContent = `${pageTitles[viewName]}.`;
  document.querySelectorAll('[id^="admin-view-"]').forEach((view) => {
    const active = view.id === `admin-view-${viewName}`;
    view.hidden = !active;
    view.classList.toggle("is-visible", active);
  });
  document.querySelectorAll(".portal-nav [data-admin-view]").forEach((button) => {
    const active = button.dataset.adminView === viewName;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
}

function populateProjectClientOptions(selectedId = "") {
  const select = document.getElementById("project-client");
  select.innerHTML = '<option value="">Choose a client</option>' +
    state.clients.map((client) =>
      `<option value="${escapeHTML(client.id)}" ${client.id === selectedId ? "selected" : ""}>${escapeHTML(client.full_name || client.email || "Client")} · ${escapeHTML(client.email || "")}</option>`
    ).join("");
}

function openProjectDialog(project = null) {
  const form = document.getElementById("project-form");
  form.reset();
  const fields = ["id", "title", "description", "status", "progress", "due_date"];
  fields.forEach((field) => {
    const input = form.elements.namedItem(field);
    input.value = project?.[field] ?? (field === "status" ? "planned" : field === "progress" ? "0" : "");
  });
  populateProjectClientOptions(project?.client_id || "");
  document.getElementById("project-dialog-title").textContent = project ? "Edit project" : "Create project";
  setFeedback(document.getElementById("project-form-feedback"), "");
  showDialog(document.getElementById("project-dialog"));
}

function clearPortfolioPreview() {
  portfolioPreviewRequestId += 1;
  const panel = document.getElementById("portfolio-preview-panel");
  const video = document.getElementById("portfolio-preview-video");
  const status = document.getElementById("portfolio-preview-status");
  const refreshButton = document.getElementById("portfolio-preview-refresh");

  if (video) {
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.hidden = true;
  }
  if (status) {
    setFeedback(status, "");
  }
  if (refreshButton) {
    refreshButton.disabled = false;
  }
  if (panel) {
    delete panel.dataset.storagePath;
    panel.hidden = true;
  }
}

function isValidPortfolioStoragePath(storagePath) {
  return typeof storagePath === "string" &&
    /^portfolio\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(storagePath) &&
    !storagePath.split("/").some((part) => !part || part === "." || part === "..");
}

async function loadPortfolioPreview(storagePath) {
  const panel = document.getElementById("portfolio-preview-panel");
  const video = document.getElementById("portfolio-preview-video");
  const status = document.getElementById("portfolio-preview-status");
  const refreshButton = document.getElementById("portfolio-preview-refresh");
  const dialog = document.getElementById("portfolio-dialog");
  if (!panel || !video || !status || !refreshButton || !isValidPortfolioStoragePath(storagePath)) {
    clearPortfolioPreview();
    return;
  }

  const requestId = ++portfolioPreviewRequestId;
  panel.hidden = false;
  panel.dataset.storagePath = storagePath;
  refreshButton.disabled = true;
  video.pause();
  video.removeAttribute("src");
  video.load();
  video.hidden = true;
  setFeedback(status, "Generating short-lived private preview…");

  try {
    await ensureValidUploadAccessToken();
    if (requestId !== portfolioPreviewRequestId || !dialog?.open) return;

    const { data: signed, error } = await state.client.storage
      .from("portfolio-media")
      .createSignedUrl(storagePath, portfolioPreviewTtlSeconds);
    if (requestId !== portfolioPreviewRequestId || !dialog?.open) return;
    if (error || !signed?.signedUrl) {
      setFeedback(
        status,
        "Private preview could not be loaded. Click Refresh preview or verify your admin session.",
        "error"
      );
      console.error("Could not create private portfolio preview URL.", { code: error?.code });
      return;
    }

    const config = window.PRIYATAM_SUPABASE_CONFIG;
    const expectedOrigin = config?.url ? new URL(config.url).origin : "";
    const signedUrl = new URL(signed.signedUrl);
    if (!expectedOrigin ||
        signedUrl.origin !== expectedOrigin ||
        !signedUrl.pathname.startsWith("/storage/v1/object/sign/portfolio-media/")) {
      setFeedback(
        status,
        "Private preview URL could not be verified. Click Refresh preview to try again.",
        "error"
      );
      return;
    }

    video.src = signedUrl.href;
    video.hidden = false;
    setFeedback(
      status,
      "Private 2-minute preview link active. Click Refresh preview if the link expires."
    );
  } catch (error) {
    if (requestId !== portfolioPreviewRequestId) return;
    const isAuthError = error?.code === "portfolio_upload_session_missing";
    setFeedback(
      status,
      isAuthError
        ? "Your admin session expired. Sign in again to preview this private video."
        : "Private preview could not be loaded. Click Refresh preview to try again.",
      "error"
    );
    console.error("Portfolio admin preview failed.", {
      code: error?.code,
      status: error?.status
    });
  } finally {
    if (requestId === portfolioPreviewRequestId) {
      refreshButton.disabled = false;
    }
  }
}

function openPortfolioDialog(item = null) {
  const form = document.getElementById("portfolio-form");
  form.reset();
  delete form.dataset.uploadedPath;
  delete form.dataset.uploadedFileSignature;
  clearPortfolioPreview();
  form.elements.namedItem("id").value = item?.id || "";
  form.elements.namedItem("title").value = item?.title || "";
  form.elements.namedItem("category").value = item?.category || "client";
  form.elements.namedItem("created_for").value = item?.created_for || "";
  form.elements.namedItem("description").value = item?.description || "";
  form.elements.namedItem("display_order").value = String(item?.display_order ?? 0);
  form.elements.namedItem("visibility").value = resolvePortfolioVisibility(item);
  form.elements.namedItem("video_file").required = !item?.storage_path;
  document.getElementById("portfolio-media-status").textContent = item?.storage_path
    ? "A private video is already stored. Replacements are uploaded as new files; the existing file is retained."
    : "Choose an MP4, MOV or WebM file (bucket limit 1 GB; Free Supabase plans cap files at 50 MB). Large uploads (> 6 MB) use resumable transfers to private Storage.";
  document.getElementById("portfolio-dialog-title").textContent = item ? "Edit selected work" : "Add selected work";
  setFeedback(document.getElementById("portfolio-form-feedback"), "");
  showDialog(document.getElementById("portfolio-dialog"));
  if (item?.storage_path) {
    void loadPortfolioPreview(item.storage_path);
  }
}

async function saveProject(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  const feedback = document.getElementById("project-form-feedback");
  const fields = new FormData(form);
  const id = String(fields.get("id") || "");
  const project = {
    client_id: String(fields.get("client_id") || ""),
    title: String(fields.get("title") || "").trim(),
    description: String(fields.get("description") || "").trim(),
    status: String(fields.get("status") || "planned"),
    progress: Number(fields.get("progress")),
    due_date: String(fields.get("due_date") || "") || null
  };
  if (!project.client_id || !project.title || !Number.isInteger(project.progress) ||
      project.progress < 0 || project.progress > 100) {
    setFeedback(feedback, "Choose a client, project name, and valid progress from 0 to 100.", "error");
    return;
  }
  submit.disabled = true;
  setFeedback(feedback, "Saving project…");
  const query = id
    ? state.client.from("projects").update(project).eq("id", id)
    : state.client.from("projects").insert({ ...project, created_by: state.user.id });
  const { error } = await query;
  submit.disabled = false;
  if (error) {
    setFeedback(feedback, "Project could not be saved. Please try again.", "error");
    console.error("Could not save admin project.", { code: error.code });
    return;
  }
  closeDialog(document.getElementById("project-dialog"));
  showNotice(id ? "Project updated." : "Project created.");
  await loadData();
}

async function updateRequestStatus(id) {
  const select = Array.from(document.querySelectorAll("[data-request-status]"))
    .find((item) => item.dataset.requestStatus === id);
  if (!select) return;
  const { error } = await state.client.from("service_requests")
    .update({ status: select.value })
    .eq("id", id);
  if (error) throw error;
  showNotice("Request status updated.");
  await loadData();
}

function openClientProfile(id) {
  const client = clientById(id);
  if (!client) return;
  document.getElementById("client-profile-title").textContent = client.full_name || "Client profile";
  document.getElementById("client-profile-name").textContent = client.full_name || "Not provided";
  document.getElementById("client-profile-email").textContent = client.email || "Not provided";
  document.getElementById("client-profile-role").textContent = humanize(client.role);
  document.getElementById("client-profile-created").textContent = formatDate(client.created_at);
  const projects = state.projects.filter((project) => project.client_id === client.id);
  document.getElementById("client-profile-projects").innerHTML = projects.length
    ? projects.map((project) => `<article class="stack-item"><div class="stack-item-title"><span>${escapeHTML(project.title)}</span>${statusBadge(project.status)}</div><p>${escapeHTML(project.description || "No project brief.")}</p><small>Deadline: ${escapeHTML(formatDate(project.due_date))}</small></article>`).join("")
    : emptyState("No projects assigned yet.");
  showDialog(document.getElementById("client-profile-dialog"));
}

function openRevisionDialog(id) {
  const revision = state.revisions.find((item) => item.id === id);
  if (!revision) return;
  const project = projectById(revision.project_id);
  document.getElementById("revision-dialog-title").textContent = project?.title || "Review revision";
  document.getElementById("revision-detail").innerHTML = `<div class="project-detail-block"><span class="status-badge status-${escapeHTML(revision.status)}">${escapeHTML(humanize(revision.status))}</span><p>${escapeHTML(revision.details)}</p><small>${escapeHTML(formatDateTime(revision.created_at))}</small></div>`;
  const form = document.getElementById("revision-review-form");
  form.elements.namedItem("id").value = revision.id;
  form.elements.namedItem("status").value = revision.status;
  form.elements.namedItem("response").value = revision.response || "";
  setFeedback(document.getElementById("revision-form-feedback"), "");
  showDialog(document.getElementById("revision-dialog"));
}

async function saveRevisionReview(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const feedback = document.getElementById("revision-form-feedback");
  const submit = form.querySelector('button[type="submit"]');
  const fields = new FormData(form);
  submit.disabled = true;
  setFeedback(feedback, "Saving update…");
  const { error } = await state.client.from("revision_requests")
    .update({
      status: fields.get("status"),
      response: String(fields.get("response") || "").trim() || null
    })
    .eq("id", fields.get("id"));
  submit.disabled = false;
  if (error) {
    setFeedback(feedback, "Revision update could not be saved.", "error");
    console.error("Could not save revision review.", { code: error.code });
    return;
  }
  closeDialog(document.getElementById("revision-dialog"));
  showNotice("Revision response saved.");
  await loadData();
}

async function loadAdminMessages(projectId) {
  state.messageProjectId = projectId;
  renderRevisions();
  const list = document.getElementById("admin-message-list");
  list.innerHTML = emptyState("Loading conversation…");
  const { data, error } = await state.client.from("project_messages")
    .select("id, project_id, sender_id, body, created_at")
    .eq("project_id", projectId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  list.innerHTML = data.length ? data.map((message) => `
    <article class="message-bubble ${message.sender_id === state.user.id ? "is-mine" : ""}">
      <p>${escapeHTML(message.body)}</p>
      <time>${message.sender_id === state.user.id ? "Priyatam Edits" : "Client"} · ${escapeHTML(formatDateTime(message.created_at))}</time>
    </article>`).join("") : emptyState("No messages in this project yet.");
  list.scrollTop = list.scrollHeight;
}

async function sendAdminMessage(event) {
  event.preventDefault();
  const projectId = state.messageProjectId;
  const bodyInput = document.getElementById("admin-message-body");
  const submit = event.currentTarget.querySelector('button[type="submit"]');
  if (!projectId) {
    showNotice("Choose a project conversation first.", "error");
    return;
  }
  const body = bodyInput.value.trim();
  if (!body) return;
  submit.disabled = true;
  const { error } = await state.client.from("project_messages").insert({
    project_id: projectId,
    sender_id: state.user.id,
    body
  });
  submit.disabled = false;
  if (error) throw error;
  event.currentTarget.reset();
  await Promise.all([loadAdminMessages(projectId), loadData()]);
  showNotice("Reply sent.");
}

async function openDeliverablesDialog(projectId) {
  const project = projectById(projectId);
  if (!project) return;
  document.getElementById("deliverable-dialog-title").textContent = `${project.title} · Deliverables`;
  document.getElementById("deliverable-project-id").value = project.id;
  document.getElementById("deliverable-file").value = "";
  setFeedback(document.getElementById("deliverable-feedback"), "");
  showDialog(document.getElementById("deliverable-dialog"));
  await loadDeliverables(project);
}

async function loadDeliverables(project) {
  const list = document.getElementById("deliverables-list");
  list.innerHTML = emptyState("Loading secure files…");
  const { data, error } = await state.client.from("project_deliverables")
    .select("id, file_name, storage_path, created_at")
    .eq("project_id", project.id)
    .order("created_at", { ascending: false });
  if (error) throw error;
  if (!data.length) {
    list.innerHTML = emptyState("No deliverables have been uploaded yet.");
    return;
  }
  const rows = await Promise.all(data.map(async (item) => {
    const { data: signed, error: signedError } = await state.client.storage
      .from("client-deliverables")
      .createSignedUrl(item.storage_path, 120);
    const link = signedError
      ? `<span class="form-note">Temporary link unavailable</span>`
      : `<a href="${escapeHTML(signed.signedUrl)}" target="_blank" rel="noopener noreferrer">Open</a>`;
    return `<article class="stack-item"><div class="stack-item-title"><span>${escapeHTML(item.file_name)}</span><span>${link}</span></div><small>${escapeHTML(formatDate(item.created_at))}</small><button class="text-button danger-text" type="button" data-action="delete-deliverable" data-id="${escapeHTML(item.id)}" data-path="${escapeHTML(item.storage_path)}" data-project-id="${escapeHTML(project.id)}">Remove file</button></article>`;
  }));
  list.innerHTML = rows.join("");
}

async function uploadDeliverable(event) {
  event.preventDefault();
  const project = projectById(document.getElementById("deliverable-project-id").value);
  const fileInput = document.getElementById("deliverable-file");
  const file = fileInput.files?.[0];
  const feedback = document.getElementById("deliverable-feedback");
  const submit = event.currentTarget.querySelector('button[type="submit"]');
  if (!project || !file) {
    setFeedback(feedback, "Choose a project file to upload.", "error");
    return;
  }
  if (!allowedFileTypes.has(file.type) || file.size > 1073741824) {
    setFeedback(feedback, "Choose a supported file type smaller than 1 GB.", "error");
    return;
  }

  submit.disabled = true;
  setFeedback(feedback, "Uploading private file…");
  try {
    let accessToken;
    try {
      accessToken = await ensureValidUploadAccessToken();
    } catch (authError) {
      const isSessionError = authError?.code === "portfolio_upload_session_missing";
      setFeedback(
        feedback,
        isSessionError
          ? "Your admin session expired. Please sign in again before uploading."
          : "Could not verify your admin session. Please refresh or sign in again.",
        "error"
      );
      console.error("Could not verify session for deliverable upload.", {
        code: authError?.code,
        status: authError?.status
      });
      return;
    }

    const cleanName = file.name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^\.+/, "").slice(0, 120) || "deliverable";
    const path = `${project.client_id}/${project.id}/${crypto.randomUUID()}-${cleanName}`;
    let { error: uploadError } = await state.client.storage
      .from("client-deliverables")
      .upload(path, file, { upsert: false, contentType: file.type });
    if (uploadError && (uploadError.statusCode === "401" || uploadError.status === 401)) {
      try {
        accessToken = await refreshTusAccessToken(accessToken, 401);
        ({ error: uploadError } = await state.client.storage
          .from("client-deliverables")
          .upload(path, file, { upsert: false, contentType: file.type }));
      } catch (refreshError) {
        setFeedback(
          feedback,
          "Your admin session expired. Please sign in again and retry.",
          "error"
        );
        console.error("Could not refresh session for deliverable upload.", {
          code: refreshError?.code,
          status: refreshError?.status
        });
        return;
      }
    }
    if (uploadError) {
      setFeedback(feedback, "Upload failed. Check file size/type and try again.", "error");
      console.error("Could not upload project deliverable.", { code: uploadError.code });
      return;
    }

    const { error: metadataError } = await state.client.from("project_deliverables").insert({
      project_id: project.id,
      file_name: file.name,
      storage_path: path,
      created_by: state.user.id
    });
    if (metadataError) {
      const { error: cleanupError } = await state.client.storage
        .from("client-deliverables")
        .remove([path]);
      setFeedback(feedback, cleanupError
        ? "File metadata failed and temporary storage cleanup also failed. Contact support before retrying."
        : "File metadata could not be saved; the uploaded file was removed. Please try again.", "error");
      console.error("Could not save deliverable metadata.", {
        code: metadataError.code,
        cleanupCode: cleanupError?.code
      });
      return;
    }

    fileInput.value = "";
    setFeedback(feedback, "Private deliverable uploaded.", "success");
    await loadDeliverables(project);
  } finally {
    submit.disabled = false;
  }
}

async function deleteDeliverable(button) {
  if (!window.confirm("Remove this deliverable from the client portal?")) return;
  const { error: rowError } = await state.client.from("project_deliverables")
    .delete()
    .eq("id", button.dataset.id);
  if (rowError) throw rowError;
  const { error: storageError } = await state.client.storage
    .from("client-deliverables")
    .remove([button.dataset.path]);
  if (storageError) {
    showNotice("The metadata was removed, but the private file could not be deleted. Please retry cleanup.", "error");
    console.error("Could not remove private deliverable object.", { code: storageError.code });
  } else {
    showNotice("Deliverable removed.");
  }
  const project = projectById(button.dataset.projectId);
  if (project) await loadDeliverables(project);
}

function isPortfolioTooLargeError(error) {
  const status = Number(error?.status ?? error?.statusCode);
  return error?.code === "portfolio_file_too_large" ||
    status === 413 ||
    /maximum size exceeded|payload too large/i.test(String(error?.message || ""));
}

function getPortfolioUploadErrorMessage(uploadError) {
  if (["portfolio_upload_session_missing", "tus_session_expired"].includes(uploadError?.code)) {
    return "Your admin session expired. Please sign in again and retry; existing stored files were retained.";
  }
  if (isPortfolioTooLargeError(uploadError)) {
    return "This video exceeds the active Supabase Storage file size limit (50 MB max on the Free plan). Upgrade your Supabase plan or Global file size limit, or use a smaller file; existing stored files were retained.";
  }
  if (Number(uploadError?.status ?? uploadError?.statusCode) === 403) {
    return "Storage denied this upload (HTTP 403). Confirm you are signed in as an admin and retry; existing stored files were retained.";
  }
  return "Upload failed. Confirm you are signed in as an admin and retry; existing stored files were retained.";
}

function portfolioUploadError(code, status) {
  const error = new Error(code);
  error.code = code;
  error.status = status;
  return error;
}

function resolvePortfolioVideoType(file) {
  if (!file) return "";
  const rawType = String(file.type || "").toLowerCase().split(";")[0].trim();
  if (allowedPortfolioVideoTypes.has(rawType)) return rawType;
  if (rawType === "video/x-quicktime") return "video/quicktime";
  if (!rawType || rawType === "application/octet-stream") {
    const extension = String(file.name || "").split(".").pop()?.toLowerCase() || "";
    return portfolioMimeByExtension[extension] || "";
  }
  return "";
}

function getPortfolioFileSignature(file) {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function encodeTusMetadataValue(value) {
  const bytes = new TextEncoder().encode(String(value));
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

async function ensureValidUploadAccessToken() {
  const { data: sessionData, error: sessionError } = await state.client.auth.getSession();
  if (sessionError) throw sessionError;

  let session = sessionData.session;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const expiresSoon = !session?.expires_at || session.expires_at - nowSeconds < 120;

  if (!session?.access_token || expiresSoon) {
    const { data: refreshed, error: refreshError } = await state.client.auth.refreshSession();
    if (refreshError) throw refreshError;
    session = refreshed.session;
  }

  if (!session?.access_token) {
    throw portfolioUploadError("portfolio_upload_session_missing");
  }

  return session.access_token;
}

async function refreshTusAccessToken(previousToken, status) {
  const { data: refreshed, error: refreshError } = await state.client.auth.refreshSession();
  if (refreshError) throw refreshError;
  const nextToken = refreshed.session?.access_token;
  if (!nextToken || nextToken === previousToken) {
    throw portfolioUploadError("tus_session_expired", status);
  }
  return nextToken;
}

async function getPortfolioTusOffset(uploadUrl, headers, fileSize, onRefreshAuth) {
  let response = await fetch(uploadUrl, {
    method: "HEAD",
    headers: { ...headers, "Tus-Resumable": "1.0.0" }
  });
  if (response.status === 401 && typeof onRefreshAuth === "function") {
    await onRefreshAuth(response.status);
    response = await fetch(uploadUrl, {
      method: "HEAD",
      headers: { ...headers, "Tus-Resumable": "1.0.0" }
    });
  }
  if (!response.ok) {
    throw portfolioUploadError("tus_offset_unavailable", response.status);
  }

  const rawOffset = response.headers.get("Upload-Offset");
  const offset = Number(rawOffset);
  if (rawOffset === null || !Number.isSafeInteger(offset) || offset < 0 || offset > fileSize) {
    throw portfolioUploadError("tus_offset_invalid");
  }
  return offset;
}

async function uploadPrivatePortfolioVideo(path, file, contentType, onProgress) {
  let accessToken = await ensureValidUploadAccessToken();

  if (file.size <= portfolioSimpleUploadLimit) {
    let { error } = await state.client.storage
      .from("portfolio-media")
      .upload(path, file, { upsert: false, contentType });
    if (error && (error.statusCode === "401" || error.status === 401)) {
      accessToken = await refreshTusAccessToken(accessToken, 401);
      ({ error } = await state.client.storage
        .from("portfolio-media")
        .upload(path, file, { upsert: false, contentType }));
    }
    if (error) throw error;
    onProgress(file.size);
    return;
  }

  const config = window.PRIYATAM_SUPABASE_CONFIG;
  if (!config || typeof config.url !== "string" ||
      typeof config.publishableKey !== "string" ||
      !config.publishableKey.startsWith("sb_publishable_")) {
    throw portfolioUploadError("portfolio_upload_config_invalid");
  }

  const projectUrl = new URL(config.url);
  const projectRef = projectUrl.hostname.split(".")[0];
  if (!projectRef || !projectUrl.hostname.endsWith(".supabase.co")) {
    throw portfolioUploadError("portfolio_upload_project_invalid");
  }

  const endpoint = `https://${projectRef}.storage.supabase.co/storage/v1/upload/resumable`;
  const headers = {
    authorization: `Bearer ${accessToken}`,
    apikey: config.publishableKey
  };
  const metadata = [
    ["bucketName", "portfolio-media"],
    ["objectName", path],
    ["contentType", contentType],
    ["cacheControl", "3600"]
  ].map(([key, value]) => `${key} ${encodeTusMetadataValue(value)}`).join(",");
  const startRequestInit = () => ({
    method: "POST",
    headers: {
      ...headers,
      "Tus-Resumable": "1.0.0",
      "Upload-Length": String(file.size),
      "Upload-Metadata": metadata,
      "x-upsert": "false"
    }
  });
  let start = await fetch(endpoint, startRequestInit());
  if (start.status === 401) {
    accessToken = await refreshTusAccessToken(accessToken, start.status);
    headers.authorization = `Bearer ${accessToken}`;
    start = await fetch(endpoint, startRequestInit());
  }
  if (!start.ok) {
    throw portfolioUploadError(
      start.status === 413 ? "portfolio_file_too_large" : "tus_start_failed",
      start.status
    );
  }

  const location = start.headers.get("Location");
  if (!location) throw portfolioUploadError("tus_location_missing");

  const uploadUrl = new URL(location, endpoint);
  if (uploadUrl.protocol !== "https:" || uploadUrl.origin !== new URL(endpoint).origin) {
    throw portfolioUploadError("tus_location_invalid");
  }

  let offset = Number(start.headers.get("Upload-Offset") || "0");
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > file.size) {
    throw portfolioUploadError("tus_offset_invalid");
  }

  let retries = 0;
  onProgress(offset);
  while (offset < file.size) {
    const end = Math.min(offset + portfolioTusChunkSize, file.size);
    const response = await fetch(uploadUrl, {
      method: "PATCH",
      headers: {
        ...headers,
        "Tus-Resumable": "1.0.0",
        "Upload-Offset": String(offset),
        "Content-Type": "application/offset+octet-stream"
      },
      body: file.slice(offset, end)
    }).catch(() => null);

    if (response?.ok) {
      const responseOffset = response.headers.get("Upload-Offset");
      const nextOffset = responseOffset === null ? end : Number(responseOffset);
      if (!Number.isSafeInteger(nextOffset) ||
          nextOffset <= offset ||
          nextOffset > end) {
        throw portfolioUploadError("tus_offset_invalid");
      }
      offset = nextOffset;
      retries = 0;
      onProgress(offset);
      continue;
    }

    if (response && ![408, 409, 429, 500, 502, 503, 504].includes(response.status)) {
      if (response.status === 401 && retries < 3) {
        accessToken = await refreshTusAccessToken(accessToken, response.status);
        headers.authorization = `Bearer ${accessToken}`;
        retries += 1;
        continue;
      }
      throw portfolioUploadError(
        response.status === 413 ? "portfolio_file_too_large" : "tus_chunk_failed",
        response.status
      );
    }

    const serverOffset = await getPortfolioTusOffset(
      uploadUrl,
      headers,
      file.size,
      async (status) => {
        accessToken = await refreshTusAccessToken(accessToken, status);
        headers.authorization = `Bearer ${accessToken}`;
      }
    );
    if (serverOffset > offset && serverOffset <= end) {
      offset = serverOffset;
      retries = 0;
      onProgress(offset);
      continue;
    }
    if (serverOffset !== offset || retries >= 3) {
      throw portfolioUploadError("tus_chunk_retry_exhausted", response?.status);
    }

    await new Promise((resolve) => window.setTimeout(resolve, 500 * (2 ** retries)));
    retries += 1;
  }
}

async function savePortfolioItem(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const feedback = document.getElementById("portfolio-form-feedback");
  const submit = form.querySelector('button[type="submit"]');
  const fields = new FormData(form);
  const id = String(fields.get("id") || "");
  const existing = state.portfolio.find((item) => item.id === id);
  const file = form.elements.namedItem("video_file").files?.[0] || null;
  const videoMimeType = resolvePortfolioVideoType(file);
  if (!file && !existing?.storage_path) {
    setFeedback(feedback, "Choose a video before saving this portfolio item.", "error");
    return;
  }
  if (file && (!videoMimeType || file.size === 0 || file.size > 1073741824)) {
    setFeedback(feedback, "Choose an MP4, MOV or WebM video smaller than 1 GB.", "error");
    return;
  }

  const rawVisibility = String(fields.get("visibility") || "DRAFT");
  const visibility = ["DRAFT", "MEMBERS_ONLY", "PUBLIC"].includes(rawVisibility) ? rawVisibility : "DRAFT";
  const published = visibility !== "DRAFT";
  const previousVisibility = resolvePortfolioVisibility(existing);
  let storagePath = existing?.storage_path || null;
  const item = {
    title: String(fields.get("title") || "").trim(),
    category: String(fields.get("category") || "client"),
    description: String(fields.get("description") || "").trim(),
    created_for: String(fields.get("created_for") || "").trim(),
    visibility,
    published,
    display_order: Number(fields.get("display_order")) || 0
  };
  if (visibility !== "DRAFT" && !file && !storagePath) {
    setFeedback(feedback, "Upload a private video before making this item visible.", "error");
    return;
  }
  if (visibility === "PUBLIC" && previousVisibility !== "PUBLIC" &&
      !window.confirm("Set visibility to PUBLIC? Anyone visiting the homepage will be able to watch it. Keep client-confidential work in MEMBERS_ONLY or DRAFT.")) {
    return;
  }
  if (visibility === "MEMBERS_ONLY" && previousVisibility !== "MEMBERS_ONLY" &&
      !window.confirm("Set visibility to MEMBERS_ONLY? Every signed-in Priyatam Edits user will be able to watch it.")) {
    return;
  }
  if (visibility !== "DRAFT" && previousVisibility !== "DRAFT" && file &&
      !window.confirm("Replace this active video now? The existing private file will be retained as a backup.")) {
    return;
  }

  submit.disabled = true;
  let uploadedPath = null;
  try {
    if (file) {
      const fileSignature = getPortfolioFileSignature(file);
      if (form.dataset.uploadedPath && form.dataset.uploadedFileSignature === fileSignature) {
        storagePath = form.dataset.uploadedPath;
        uploadedPath = storagePath;
      } else {
        setFeedback(feedback, "Uploading video to private storage…");
        const extension = {
          "video/mp4": "mp4",
          "video/quicktime": "mov",
          "video/webm": "webm"
        }[videoMimeType];
        let cleanName = file.name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^\.+/, "").slice(0, 120) || "portfolio-video";
        if (!cleanName.toLowerCase().endsWith(`.${extension}`)) {
          cleanName = `${cleanName}.${extension}`;
        }
        storagePath = `portfolio/${crypto.randomUUID()}/${cleanName}`;
        try {
          await uploadPrivatePortfolioVideo(storagePath, file, videoMimeType, (uploadedBytes) => {
            const progress = Math.floor((uploadedBytes / file.size) * 100);
            setFeedback(feedback, `Uploading video to private storage… ${progress}%`);
          });
        } catch (uploadError) {
          setFeedback(feedback, getPortfolioUploadErrorMessage(uploadError), "error");
          console.error("Could not upload a private portfolio video.", {
            code: uploadError?.code,
            status: uploadError?.status ?? uploadError?.statusCode
          });
          return;
        }
        uploadedPath = storagePath;
        form.dataset.uploadedPath = storagePath;
        form.dataset.uploadedFileSignature = fileSignature;
      }
    }

    setFeedback(feedback, "Saving portfolio details…");
    const itemWithPath = { ...item, storage_path: storagePath };
    const query = id
      ? state.client.from("portfolio_items").update(itemWithPath).eq("id", id)
      : state.client.from("portfolio_items").insert({ ...itemWithPath, created_by: state.user.id });
    const { error } = await query;
    if (error) {
      setFeedback(feedback, uploadedPath
        ? "Video uploaded privately, but its details were not saved. The file was retained; click Save work to retry without re-uploading."
        : "Portfolio details could not be saved. Please try again.", "error");
      console.error("Could not save portfolio metadata.", { code: error.code });
      return;
    }

    delete form.dataset.uploadedPath;
    delete form.dataset.uploadedFileSignature;
    closeDialog(document.getElementById("portfolio-dialog"));
    showNotice(id ? "Portfolio item updated." : "Portfolio item added.");
    await loadData();
  } finally {
    submit.disabled = false;
  }
}

async function archivePortfolioItem(id) {
  if (!window.confirm("Move this video to DRAFT / UNPUBLISHED? It will be hidden from everyone, while its metadata and private Storage file will be retained.")) return;
  const { error } = await state.client.from("portfolio_items")
    .update({ visibility: "DRAFT", published: false })
    .eq("id", id);
  if (error) throw error;
  showNotice("Portfolio item set to DRAFT / UNPUBLISHED; its video and metadata were retained.");
  await loadData();
}

async function markNotificationRead(id) {
  const { error } = await state.client.from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", id)
    .eq("recipient_id", state.user.id);
  if (error) throw error;
  await loadData();
}

function createBroadcastRequestKey() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isBroadcastUuid(value) {
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isValidBroadcastRecovery(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const allowedKeys = new Set([
    "version",
    "actor_id",
    "request_key",
    "audience_type",
    "audience_id",
    "title",
    "message",
    "expected_recipient_count",
    "started"
  ]);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false;
  if (
    value.version !== BROADCAST_RECOVERY_VERSION
    || !isBroadcastUuid(value.actor_id)
    || !isBroadcastUuid(value.request_key)
    || !["all_customers", "customer", "project"].includes(value.audience_type)
    || typeof value.title !== "string"
    || value.title !== value.title.trim()
    || value.title.length < 1
    || value.title.length > 160
    || /[\r\n]/.test(value.title)
    || typeof value.message !== "string"
    || value.message !== value.message.trim()
    || value.message.length < 1
    || value.message.length > 1000
    || !Number.isInteger(value.expected_recipient_count)
    || value.expected_recipient_count < 1
    || typeof value.started !== "boolean"
  ) return false;

  if (value.audience_type === "all_customers") {
    return value.audience_id === null;
  }
  return isBroadcastUuid(value.audience_id);
}

function persistPendingBroadcast() {
  if (!pendingBroadcast || !state.user?.id) return false;

  const recoveryState = {
    version: BROADCAST_RECOVERY_VERSION,
    actor_id: state.user.id,
    request_key: pendingBroadcast.request_key,
    audience_type: pendingBroadcast.audience_type,
    audience_id: pendingBroadcast.audience_id,
    title: pendingBroadcast.title,
    message: pendingBroadcast.message,
    expected_recipient_count: pendingBroadcast.expected_recipient_count,
    started: pendingBroadcast.started
  };
  if (!isValidBroadcastRecovery(recoveryState)) return false;

  try {
    window.sessionStorage.setItem(BROADCAST_RECOVERY_KEY, JSON.stringify(recoveryState));
    return true;
  } catch (error) {
    console.error("Could not persist broadcast recovery state.", { name: error?.name });
    return false;
  }
}

function clearPendingBroadcast() {
  try {
    window.sessionStorage.removeItem(BROADCAST_RECOVERY_KEY);
  } catch (error) {
    console.error("Could not clear broadcast recovery state.", { name: error?.name });
    return false;
  }
  pendingBroadcast = null;
  broadcastRecoveryBlocked = false;
  document.getElementById("broadcast-resume-button").hidden = true;
  return true;
}

function blockBroadcastRecovery(message) {
  broadcastRecoveryBlocked = true;
  pendingBroadcast = null;
  document.getElementById("broadcast-resume-button").hidden = true;
  setFeedback(document.getElementById("broadcast-feedback"), message, "error");
  switchView("broadcasts");
  showNotice("Broadcast recovery requires administrator review. No new broadcast can be started.", "error");
}

function populateBroadcastConfirmation(broadcast, recovered = false) {
  const customer = state.clients.find((client) => client.id === broadcast.audience_id);
  const project = state.projects.find((item) => item.id === broadcast.audience_id);
  const audienceLabel = broadcast.audience_type === "all_customers"
    ? "All registered customers"
    : broadcast.audience_type === "customer"
    ? customer?.full_name || customer?.email || "Selected customer"
    : `${project?.title || "Selected project"} — ${state.clients.find((client) => client.id === project?.client_id)?.full_name || "Project client"}`;

  document.getElementById("broadcast-confirm-audience").textContent = audienceLabel;
  document.getElementById("broadcast-confirm-count").textContent =
    String(broadcast.expected_recipient_count);
  document.getElementById("broadcast-confirm-message-title").textContent = broadcast.title;
  document.getElementById("broadcast-confirm-message").textContent = broadcast.message;

  const description = document.getElementById("broadcast-confirm-description");
  if (broadcast.started) {
    description.textContent =
      "A previous send may have reached the server. Review these saved details; continuing reuses the same request key and content.";
    setBroadcastConfirmationFeedback(
      recovered
        ? "Nothing is being sent automatically. Resume only after reviewing this broadcast."
        : "This is the existing broadcast. Continuing reuses its request key and original content.",
      "error"
    );
  } else if (recovered) {
    description.textContent =
      "This saved preview has not been sent. Review the original details before confirming.";
    setBroadcastConfirmationFeedback(
      "The saved confirmation uses its original request key.",
      "error"
    );
  } else {
    description.textContent = "Review the audience and notification details before sending.";
    setBroadcastConfirmationFeedback("");
  }

  const confirmButton = document.getElementById("broadcast-confirm-send");
  confirmButton.textContent = broadcast.started
    ? recovered ? "Resume existing broadcast" : "Continue broadcast"
    : recovered ? "Review and confirm" : "Confirm and send";
  confirmButton.disabled = false;
  document.getElementById("broadcast-resume-button").hidden = false;
  showDialog(document.getElementById("broadcast-confirm-dialog"));
}

function restorePendingBroadcast() {
  let serialized;
  try {
    serialized = window.sessionStorage.getItem(BROADCAST_RECOVERY_KEY);
  } catch (error) {
    console.error("Could not read broadcast recovery state.", { name: error?.name });
    blockBroadcastRecovery(
      "A prior broadcast may be unresolved, but its saved recovery state cannot be read. Review it with an administrator before starting another broadcast."
    );
    return;
  }
  if (serialized === null) return;

  let recoveryState;
  try {
    recoveryState = JSON.parse(serialized);
  } catch {
    blockBroadcastRecovery(
      "A saved broadcast recovery record is invalid. Review the previous broadcast with an administrator before starting another."
    );
    return;
  }

  if (!isValidBroadcastRecovery(recoveryState) || recoveryState.actor_id !== state.user.id) {
    blockBroadcastRecovery(
      "A saved broadcast cannot be safely matched to this administrator. Review the previous request before starting another broadcast."
    );
    return;
  }

  pendingBroadcast = {
    audience_type: recoveryState.audience_type,
    audience_id: recoveryState.audience_id,
    title: recoveryState.title,
    message: recoveryState.message,
    expected_recipient_count: recoveryState.expected_recipient_count,
    request_key: recoveryState.request_key,
    started: recoveryState.started,
    recovered: true,
    terminal: false
  };

  const form = document.getElementById("broadcast-form");
  form.elements.namedItem("audience_type").value = pendingBroadcast.audience_type;
  if (pendingBroadcast.audience_type === "customer") {
    form.elements.namedItem("customer_id").value = pendingBroadcast.audience_id;
  } else if (pendingBroadcast.audience_type === "project") {
    form.elements.namedItem("project_id").value = pendingBroadcast.audience_id;
  }
  form.elements.namedItem("title").value = pendingBroadcast.title;
  form.elements.namedItem("message").value = pendingBroadcast.message;
  updateBroadcastAudienceControls();
  populateBroadcastConfirmation(pendingBroadcast, true);
}

async function callBroadcastFunction(body) {
  const { data, error } = await state.client.functions.invoke(
    "admin-broadcast-notifications",
    { body }
  );
  if (error) {
    console.error("Broadcast notification request failed.", { code: error.code });
    throw new Error("broadcast_request_failed");
  }
  if (!data || data.ok !== true) throw new Error(data?.error || "broadcast_request_failed");
  return data;
}

function setBroadcastConfirmationFeedback(message, stateName = "") {
  setFeedback(
    document.getElementById("broadcast-confirm-feedback"),
    message,
    stateName
  );
}

async function previewBroadcast(event) {
  event.preventDefault();
  if (broadcastInFlight) return;

  if (broadcastRecoveryBlocked) {
    setFeedback(
      document.getElementById("broadcast-feedback"),
      "A previous broadcast could not be safely recovered. Review its status before starting another.",
      "error"
    );
    return;
  }

  if (pendingBroadcast) {
    setFeedback(
      document.getElementById("broadcast-feedback"),
      "Review or resume the existing broadcast before preparing another.",
      "error"
    );
    if (!document.getElementById("broadcast-confirm-dialog").open) {
      populateBroadcastConfirmation(pendingBroadcast, pendingBroadcast.recovered);
    }
    return;
  }

  const form = event.currentTarget;
  const audienceType = form.elements.namedItem("audience_type").value;
  const audienceId = audienceType === "customer"
    ? form.elements.namedItem("customer_id").value
    : audienceType === "project"
    ? form.elements.namedItem("project_id").value
    : null;
  const title = form.elements.namedItem("title").value.trim();
  const message = form.elements.namedItem("message").value.trim();
  const feedback = document.getElementById("broadcast-feedback");
  const button = document.getElementById("broadcast-review-button");

  setFeedback(feedback, "Checking recipient count…");
  broadcastInFlight = true;
  button.disabled = true;
  try {
    const preview = await callBroadcastFunction({
      action: "preview",
      audience_type: audienceType,
      audience_id: audienceId,
      title,
      message
    });
    if (!Number.isInteger(preview.recipient_count) || preview.recipient_count < 1) {
      throw new Error("recipient_preview_invalid");
    }

    pendingBroadcast = {
      actor_id: state.user.id,
      audience_type: audienceType,
      audience_id: audienceId,
      title,
      message,
      expected_recipient_count: preview.recipient_count,
      request_key: createBroadcastRequestKey(),
      started: false
    };

    if (!persistPendingBroadcast()) {
      pendingBroadcast = null;
      setFeedback(
        feedback,
        "The confirmation could not be saved for safe recovery. No broadcast was sent; check browser session storage before trying again.",
        "error"
      );
      return;
    }

    setFeedback(feedback, "");
    populateBroadcastConfirmation(pendingBroadcast);
  } catch (error) {
    setFeedback(
      feedback,
      error?.message === "broadcast_request_failed"
        ? "The recipient preview could not be completed. Check your connection and try again."
        : "The recipient preview returned an invalid result. Please try again.",
      "error"
    );
  } finally {
    broadcastInFlight = false;
    button.disabled = false;
  }
}

async function confirmBroadcast() {
  if (!pendingBroadcast || broadcastInFlight || broadcastRecoveryBlocked) return;

  broadcastInFlight = true;
  const button = document.getElementById("broadcast-confirm-send");
  const closeButtons = document
    .getElementById("broadcast-confirm-dialog")
    .querySelectorAll("[data-close-dialog]");
  button.disabled = true;
  closeButtons.forEach((closeButton) => {
    closeButton.disabled = true;
  });
  const wasStarted = pendingBroadcast.started;
  pendingBroadcast.started = true;
  if (!persistPendingBroadcast()) {
    pendingBroadcast.started = wasStarted;
    setBroadcastConfirmationFeedback(
      "The recovery state could not be saved, so this send was not started. Check browser session storage before continuing.",
      "error"
    );
    button.textContent = wasStarted ? "Resume existing broadcast" : "Confirm and send";
    button.disabled = false;
    closeButtons.forEach((closeButton) => {
      closeButton.disabled = false;
    });
    broadcastInFlight = false;
    return;
  }
  pendingBroadcast.recovered = false;
  setBroadcastConfirmationFeedback("Saving notifications and sending verified-email alerts…");

  let summary = null;
  try {
    for (let round = 0; round < 4; round += 1) {
      summary = await callBroadcastFunction({
        action: "send",
        audience_type: pendingBroadcast.audience_type,
        audience_id: pendingBroadcast.audience_id,
        title: pendingBroadcast.title,
        message: pendingBroadcast.message,
        request_key: pendingBroadcast.request_key,
        expected_recipient_count: pendingBroadcast.expected_recipient_count,
        confirmed: true
      });
      if (
        summary.status !== "processing"
        || !Number.isInteger(summary.jobs_processed)
        || summary.jobs_processed < 1
      ) break;
    }
  } catch (error) {
    setBroadcastConfirmationFeedback(
      error?.message === "broadcast_request_failed"
        ? "Completion could not be confirmed. Retry safely; this confirmation key prevents duplicate notification rows."
        : "The broadcast could not be completed. Retry with this same confirmation to avoid duplicate notification rows.",
      "error"
    );
    button.textContent = "Retry safely";
    button.disabled = false;
    closeButtons.forEach((closeButton) => {
      closeButton.disabled = false;
    });
    broadcastInFlight = false;
    return;
  }

  const status = summary?.status;
  const sentCount = Number(summary?.sent_count) || 0;
  const failedCount = Number(summary?.failed_count) || 0;
  const retryableFailedCount = Number(summary?.retryable_failed_count) || 0;
  const skippedCount = Number(summary?.skipped_count) || 0;
  if (status === "sent") {
    if (summary.pending_count !== 0) {
      setBroadcastConfirmationFeedback(
        "The server returned an incomplete completion status. Keep this recovery record and review the broadcast before starting another.",
        "error"
      );
      button.textContent = "Retry safely";
      button.disabled = false;
      closeButtons.forEach((closeButton) => {
        closeButton.disabled = false;
      });
      broadcastInFlight = false;
      return;
    }

    const expectedRecipientCount = pendingBroadcast.expected_recipient_count;
    if (!clearPendingBroadcast()) {
      setBroadcastConfirmationFeedback(
        "The server completed this broadcast, but its recovery record could not be cleared. Do not start another broadcast; retry this same confirmation or review the saved state.",
        "error"
      );
      button.textContent = "Retry safely";
      button.disabled = false;
      closeButtons.forEach((closeButton) => {
        closeButton.disabled = false;
      });
      broadcastInFlight = false;
      return;
    }

    closeButtons.forEach((closeButton) => {
      closeButton.disabled = false;
    });
    closeDialog(document.getElementById("broadcast-confirm-dialog"));
    showNotice(
      `${expectedRecipientCount} customer notification(s) saved. Emails sent: ${sentCount}; skipped for unverified addresses: ${skippedCount}.`
    );
    document.getElementById("broadcast-form").reset();
    setFeedback(document.getElementById("broadcast-feedback"), "");
    updateBroadcastAudienceControls();
  } else if (status === "partial") {
    setBroadcastConfirmationFeedback(
      `${pendingBroadcast.expected_recipient_count} customer notification(s) are saved. ${failedCount} email delivery/deliveries failed; successful sends will not be duplicated.${retryableFailedCount ? " Retryable email deliveries can be attempted again." : " The retry limit has been reached; check Resend delivery logs before sending a separate update."}`,
      "error"
    );
    button.textContent = retryableFailedCount ? "Retry failed emails" : "Retries exhausted";
    button.disabled = retryableFailedCount === 0;
    pendingBroadcast.terminal =
      summary.pending_count === 0 && summary.retryable_failed_count === 0;
    closeButtons.forEach((closeButton) => {
      closeButton.disabled = false;
    });
  } else {
    setBroadcastConfirmationFeedback(
      "The broadcast is still processing. Continue shortly; the same confirmation key prevents duplicate notification rows."
    );
    button.textContent = "Continue broadcast";
    button.disabled = false;
    closeButtons.forEach((closeButton) => {
      closeButton.disabled = false;
    });
  }
  broadcastInFlight = false;
}

function bindActions() {
  document.querySelectorAll("[data-admin-view]").forEach((button) => {
    button.addEventListener("click", () => switchView(button.dataset.adminView));
  });
  document.querySelectorAll("[data-open-project]").forEach((button) => {
    button.addEventListener("click", () => openProjectDialog());
  });
  document.querySelectorAll("[data-open-portfolio]").forEach((button) => {
    button.addEventListener("click", () => openPortfolioDialog());
  });

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const id = button.dataset.id;
    const actions = {
      "view-client": () => openClientProfile(id),
      "edit-project": () => openProjectDialog(projectById(id)),
      "manage-files": () => openDeliverablesDialog(id),
      "save-request-status": () => updateRequestStatus(id),
      "review-revision": () => openRevisionDialog(id),
      "select-message-project": () => loadAdminMessages(id),
      "edit-portfolio": () => openPortfolioDialog(state.portfolio.find((item) => item.id === id)),
      "archive-portfolio": () => archivePortfolioItem(id),
      "read-notification": () => markNotificationRead(id),
      "delete-deliverable": () => deleteDeliverable(button)
    };
    const action = actions[button.dataset.action];
    if (action) void Promise.resolve(action()).catch(reportError);
  });

  document.getElementById("admin-search").addEventListener("input", () => {
    renderClients();
    renderProjects();
    renderRequests();
    renderRevisions();
    renderPortfolio();
  });
  document.getElementById("project-status-filter").addEventListener("change", renderProjects);
  document.getElementById("request-status-filter").addEventListener("change", renderRequests);
  document.getElementById("revision-status-filter").addEventListener("change", renderRevisions);
  document.getElementById("project-form").addEventListener("submit", (event) => {
    void saveProject(event).catch(reportError);
  });
  document.getElementById("revision-review-form").addEventListener("submit", (event) => {
    void saveRevisionReview(event).catch(reportError);
  });
  document.getElementById("admin-message-form").addEventListener("submit", (event) => {
    void sendAdminMessage(event).catch(reportError);
  });
  document.getElementById("deliverable-form").addEventListener("submit", (event) => {
    void uploadDeliverable(event).catch(reportError);
  });
  document.getElementById("portfolio-form").addEventListener("submit", (event) => {
    void savePortfolioItem(event).catch(reportError);
  });
  document.getElementById("portfolio-dialog").addEventListener("close", () => {
    clearPortfolioPreview();
  });
  document.getElementById("portfolio-preview-refresh").addEventListener("click", () => {
    const storagePath = document.getElementById("portfolio-preview-panel")?.dataset.storagePath;
    if (storagePath) {
      void loadPortfolioPreview(storagePath);
    }
  });
  document.getElementById("portfolio-preview-video").addEventListener("error", (event) => {
    const video = event.currentTarget;
    if (video.hidden || !video.getAttribute("src")) return;
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.hidden = true;
    setFeedback(
      document.getElementById("portfolio-preview-status"),
      "Preview link expired or could not be played. Click Refresh preview to generate a new link.",
      "error"
    );
  });
  document.getElementById("broadcast-audience").addEventListener("change", updateBroadcastAudienceControls);
  document.getElementById("broadcast-form").addEventListener("submit", (event) => {
    void previewBroadcast(event);
  });
  document.getElementById("broadcast-confirm-send").addEventListener("click", () => {
    void confirmBroadcast();
  });
  document.getElementById("broadcast-confirm-dialog").addEventListener("close", () => {
    if (pendingBroadcast && (!pendingBroadcast.started || pendingBroadcast.terminal)) {
      if (!clearPendingBroadcast()) {
        setFeedback(
          document.getElementById("broadcast-feedback"),
          "The saved recovery state could not be cleared. Review it before starting another broadcast.",
          "error"
        );
      }
    }
  });
  document.getElementById("broadcast-resume-button").addEventListener("click", () => {
    if (pendingBroadcast && !broadcastRecoveryBlocked) {
      populateBroadcastConfirmation(pendingBroadcast, pendingBroadcast.recovered);
    }
  });
}

async function start() {
  const loading = document.getElementById("admin-loading");
  const errorBox = document.getElementById("admin-error");
  const app = document.getElementById("admin-app");
  bindDialogCloseButtons();
  bindMobileNavigation();
  bindActions();

  state.client = getPortalClient({ reuseAuthClient: false });
  document.getElementById("admin-signout").addEventListener("click", (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    void state.client.auth.signOut().then(({ error }) => {
      if (error) throw error;
      window.location.replace("login.html");
    }).catch((error) => {
      button.disabled = false;
      reportError(error);
    });
  });

  const access = await requirePortalRole(state.client, "admin", errorBox);
  loading.hidden = true;
  if (!access) return;

  state.user = access.user;
  state.profile = access.profile;
  const name = state.profile.full_name || "Administrator";
  document.getElementById("admin-name").textContent = name;
  document.getElementById("admin-email").textContent = state.profile.email || state.user.email || "";
  document.getElementById("admin-avatar").textContent = name.slice(0, 1).toUpperCase();
  document.getElementById("settings-name").textContent = state.profile.full_name || "Not provided";
  document.getElementById("settings-email").textContent = state.profile.email || state.user.email || "Not provided";
  document.getElementById("settings-role").textContent = humanize(state.profile.role);
  document.getElementById("settings-created").textContent = formatDate(state.profile.created_at);

  await loadData();
  loading.hidden = true;
  errorBox.hidden = true;
  app.hidden = false;
  restorePendingBroadcast();
}

start().catch((error) => {
  const loading = document.getElementById("admin-loading");
  const errorBox = document.getElementById("admin-error");
  loading.hidden = true;
  errorBox.textContent = error?.message === "Supabase portal configuration is missing or invalid."
    ? "Authentication is not configured for this website."
    : "Administrator portal could not be initialized. Verify your account access or contact support.";
  errorBox.hidden = false;
  console.error("Admin portal initialization failed.", {
    code: error?.code,
    message: error?.message
  });
});
