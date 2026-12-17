import {
  bindDialogCloseButtons,
  bindMobileNavigation,
  emptyState,
  formatDate,
  formatDateTime,
  getPortalClient,
  humanize,
  requirePortalRole,
  setFeedback,
  showDialog,
  escapeHTML
} from "./portal-core.js";

const loading = document.getElementById("dashboard-loading");
const errorBox = document.getElementById("dashboard-error");
const profileContent = document.getElementById("profile-content");
const privateVideoMimeTypes = new Set(["video/mp4", "video/quicktime", "video/webm"]);
let editingVideosLoading = false;
const state = {
  client: null,
  user: null,
  profile: null,
  projects: [],
  requests: [],
  notifications: [],
  selectedProjectId: null
};

function showError(message) {
  loading.hidden = true;
  errorBox.textContent = message;
  errorBox.hidden = false;
}

function renderProjectCard(project) {
  const progress = Number(project.progress) || 0;
  return `
    <article class="project-card">
      <div class="project-card-head">
        <div><h3>${escapeHTML(project.title)}</h3><span class="status-badge status-${escapeHTML(project.status)}">${escapeHTML(humanize(project.status))}</span></div>
      </div>
      <p>${escapeHTML(project.description || "Your project details and updates will appear here.")}</p>
      <div class="progress-track" role="progressbar" aria-label="Project progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}"><span style="width:${progress}%"></span></div>
      <div class="progress-caption"><span>Progress</span><strong>${progress}%</strong></div>
      <div class="project-card-footer">
        <small>Deadline: ${escapeHTML(formatDate(project.due_date))}</small>
        <button class="text-button project-open-button" type="button" data-project-id="${escapeHTML(project.id)}">Details <span aria-hidden="true">→</span></button>
      </div>
    </article>`;
}

function renderProjects() {
  const recent = document.getElementById("client-recent-projects");
  const all = document.getElementById("client-all-projects");
  const content = state.projects.length
    ? state.projects.map(renderProjectCard).join("")
    : emptyState("Your project space is ready. New projects will appear here.");
  recent.innerHTML = content;
  all.innerHTML = content;
}

function renderRequests() {
  const list = document.getElementById("client-requests-list");
  if (!state.requests.length) {
    list.innerHTML = emptyState("No service requests yet.");
    return;
  }
  list.innerHTML = state.requests.map((request) => `
    <article class="stack-item">
      <div class="stack-item-title"><span>${escapeHTML(request.service_type)}</span><span class="status-badge status-${escapeHTML(request.status)}">${escapeHTML(humanize(request.status))}</span></div>
      <p>${escapeHTML(request.brief)}</p>
      <small>Submitted ${escapeHTML(formatDate(request.created_at))}</small>
    </article>`).join("");
}

function renderNotifications() {
  const list = document.getElementById("client-notifications-list");
  const unread = state.notifications.filter((notification) => !notification.read_at).length;
  const counter = document.getElementById("client-unread-count");
  counter.textContent = String(unread);
  counter.hidden = unread === 0;

  if (!state.notifications.length) {
    list.innerHTML = emptyState("You’re all caught up. New project updates will appear here.");
    return;
  }
  list.innerHTML = state.notifications.map((notification) => `
    <article class="stack-item">
      <div class="stack-item-title"><span>${escapeHTML(notification.title)}</span>${notification.read_at ? '<span class="status-badge status-completed">Read</span>' : '<span class="status-badge status-pending">Unread</span>'}</div>
      <p>${escapeHTML(notification.body)}</p>
      <small>${escapeHTML(formatDateTime(notification.created_at))}</small>
    </article>`).join("");
}

function clearEditingVideoSources() {
  document.querySelectorAll("#client-editing-videos-grid video").forEach((video) => {
    video.pause();
    video.removeAttribute("src");
    video.load();
  });
}

function getDeliverableStorageLocation(item) {
  if (typeof item.storage_path !== "string") return null;
  const segments = item.storage_path.split("/");
  const projectIds = new Set(state.projects.map((project) => project.id));
  if (
    segments.length < 3
    || segments.some((segment) => !segment || segment === "." || segment === "..")
    || segments[0] !== state.user.id
    || !projectIds.has(segments[1])
  ) return null;

  return {
    directory: segments.slice(0, -1).join("/"),
    fileName: segments[segments.length - 1]
  };
}

function renderEditingVideos(videos) {
  const grid = document.getElementById("client-editing-videos-grid");
  if (!videos.length) {
    grid.innerHTML = emptyState("No verified editing videos have been shared yet.");
    return;
  }

  grid.innerHTML = videos.map((video) => `
    <article class="client-editing-video-card">
      ${video.signedUrl
        ? `<video controls playsinline preload="metadata" src="${escapeHTML(video.signedUrl)}" aria-label="${escapeHTML(video.fileName)}"></video>`
        : '<div class="client-editing-video-unavailable">Video temporarily unavailable</div>'}
      <div class="client-editing-video-details">
        <h3>${escapeHTML(video.fileName)}</h3>
        <p>${escapeHTML(video.projectTitle)}</p>
        <small>Shared ${escapeHTML(formatDate(video.createdAt))}</small>
      </div>
    </article>`).join("");
}

async function loadClientEditingVideos() {
  if (!state.user || !state.client || editingVideosLoading) return;

  editingVideosLoading = true;
  const refreshButton = document.getElementById("client-editing-videos-refresh");
  const feedback = document.getElementById("client-editing-videos-feedback");
  const grid = document.getElementById("client-editing-videos-grid");
  refreshButton.disabled = true;
  clearEditingVideoSources();
  grid.innerHTML = emptyState("Loading your private videos…");
  setFeedback(feedback, "");

  try {
    const projectIds = state.projects.map((project) => project.id);
    if (!projectIds.length) {
      renderEditingVideos([]);
      return;
    }

    const { data: deliverables, error: deliverablesError } = await state.client
      .from("project_deliverables")
      .select("id, project_id, file_name, storage_path, created_at")
      .in("project_id", projectIds)
      .order("created_at", { ascending: false });
    if (deliverablesError) throw deliverablesError;

    const projectsById = new Map(state.projects.map((project) => [project.id, project]));
    const videos = await Promise.all((deliverables || []).map(async (item) => {
      const location = getDeliverableStorageLocation(item);
      if (!location) return null;

      const { data: objects, error: listError } = await state.client.storage
        .from("client-deliverables")
        .list(location.directory, { search: location.fileName, limit: 100 });
      if (listError) throw listError;

      const storageObject = (objects || []).find((object) => object.name === location.fileName);
      const mimeType = storageObject?.metadata?.mimetype;
      if (!privateVideoMimeTypes.has(mimeType)) return null;

      const { data: signed, error: signedUrlError } = await state.client.storage
        .from("client-deliverables")
        .createSignedUrl(item.storage_path, 120);
      if (signedUrlError) {
        console.error("Could not create a private video link.", { code: signedUrlError.code });
      }

      return {
        fileName: item.file_name,
        projectTitle: projectsById.get(item.project_id)?.title || "Client project",
        createdAt: item.created_at,
        signedUrl: signedUrlError ? null : signed?.signedUrl || null
      };
    }));

    renderEditingVideos(videos.filter(Boolean));
  } finally {
    editingVideosLoading = false;
    refreshButton.disabled = false;
  }
}

function switchView(viewName) {
  if (viewName === "editing-videos" && (profileContent.hidden || !state.user)) return;
  if (viewName !== "editing-videos") clearEditingVideoSources();

  document.querySelectorAll(".portal-view").forEach((view) => {
    const active = view.id === `client-view-${viewName}`;
    view.hidden = !active;
    view.classList.toggle("is-visible", active);
  });
  document.querySelectorAll(".portal-nav [data-client-view]").forEach((button) => {
    const active = button.dataset.clientView === viewName;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  if (viewName === "notifications") {
    void markNotificationsRead().catch((error) => {
      setFeedback(
        document.getElementById("client-notification-feedback"),
        "Notifications could not be marked as read. Please refresh and try again.",
        "error"
      );
      console.error("Could not update client notification state.", { code: error?.code });
    });
  }
  if (viewName === "editing-videos") {
    void loadClientEditingVideos().catch((error) => {
      setFeedback(
        document.getElementById("client-editing-videos-feedback"),
        "Your private videos could not be loaded. Please refresh and try again.",
        "error"
      );
      document.getElementById("client-editing-videos-grid").innerHTML =
        emptyState("Private videos could not be loaded.");
      console.error("Could not load client editing videos.", { code: error?.code });
    });
  }
}

async function loadPortalData() {
  const [projectResult, requestResult, notificationResult] = await Promise.all([
    state.client.from("projects")
      .select("id, title, description, status, progress, due_date, created_at, updated_at")
      .order("created_at", { ascending: false }),
    state.client.from("service_requests")
      .select("id, service_type, brief, status, created_at")
      .eq("client_id", state.user.id)
      .order("created_at", { ascending: false }),
    state.client.from("notifications")
      .select("id, title, body, project_id, read_at, created_at")
      .eq("recipient_id", state.user.id)
      .order("created_at", { ascending: false })
      .limit(50)
  ]);
  if (projectResult.error) throw projectResult.error;
  if (requestResult.error) throw requestResult.error;
  if (notificationResult.error) throw notificationResult.error;

  state.projects = projectResult.data || [];
  state.requests = requestResult.data || [];
  state.notifications = notificationResult.data || [];
  const active = state.projects.filter((project) => ["in_progress", "review"].includes(project.status)).length;
  const completed = state.projects.filter((project) => project.status === "completed").length;
  const openRequests = state.requests.filter((request) =>
    ["pending", "accepted", "in_progress"].includes(request.status)
  ).length;

  document.getElementById("client-active-count").textContent = String(active);
  document.getElementById("client-completed-count").textContent = String(completed);
  document.getElementById("client-request-count").textContent = String(openRequests);
  renderProjects();
  renderRequests();
  renderNotifications();
  populateMessageProjects();
}

function populateMessageProjects() {
  const select = document.getElementById("client-message-project");
  select.innerHTML = '<option value="">Select a project</option>' +
    state.projects.map((project) =>
      `<option value="${escapeHTML(project.id)}">${escapeHTML(project.title)}</option>`
    ).join("");
}

async function markNotificationsRead() {
  const unreadIds = state.notifications
    .filter((notification) => !notification.read_at)
    .map((notification) => notification.id);
  if (!unreadIds.length) return;

  const readAt = new Date().toISOString();
  const { error } = await state.client.from("notifications")
    .update({ read_at: readAt })
    .in("id", unreadIds);
  if (error) {
    setFeedback(
      document.getElementById("client-notification-feedback"),
      "Notifications could not be marked as read. Please refresh and try again.",
      "error"
    );
    console.error("Could not mark client notifications as read.", { code: error.code });
    return;
  }
  setFeedback(document.getElementById("client-notification-feedback"), "");
  state.notifications = state.notifications.map((notification) =>
    unreadIds.includes(notification.id) ? { ...notification, read_at: readAt } : notification
  );
  renderNotifications();
}

async function showProjectDetails(projectId) {
  const project = state.projects.find((item) => item.id === projectId);
  if (!project) return;

  state.selectedProjectId = project.id;
  document.getElementById("project-detail-title").textContent = project.title;
  document.getElementById("revision-project-id").value = project.id;
  document.getElementById("revision-details").value = "";
  setFeedback(document.getElementById("revision-feedback"), "");
  const detail = document.getElementById("project-detail-content");
  detail.innerHTML = `<div class="project-detail-block"><span class="status-badge status-${escapeHTML(project.status)}">${escapeHTML(humanize(project.status))}</span><p>${escapeHTML(project.description || "No additional brief was added.")}</p><p><strong>Progress:</strong> ${Number(project.progress) || 0}% &nbsp; <strong>Deadline:</strong> ${escapeHTML(formatDate(project.due_date))}</p><h3>Deliverables</h3><div class="empty-state">Loading secure files…</div></div>`;
  showDialog(document.getElementById("project-detail-dialog"));

  const [deliverableResult, revisionResult] = await Promise.all([
    state.client.from("project_deliverables")
      .select("id, file_name, storage_path, created_at")
      .eq("project_id", project.id)
      .order("created_at", { ascending: false }),
    state.client.from("revision_requests")
      .select("id, details, status, response, created_at")
      .eq("project_id", project.id)
      .order("created_at", { ascending: false })
  ]);

  if (deliverableResult.error || revisionResult.error) {
    detail.innerHTML = `<div class="project-detail-block"><p class="portal-alert-error">Project details could not be loaded. Please try again.</p></div>`;
    console.error("Could not load client project details.", {
      code: deliverableResult.error?.code || revisionResult.error?.code
    });
    return;
  }

  const links = await Promise.all((deliverableResult.data || []).map(async (item) => {
    const { data, error } = await state.client.storage
      .from("client-deliverables")
      .createSignedUrl(item.storage_path, 120);
    if (error) {
      console.error("Could not create a secure deliverable link.", { code: error.code });
      return `<li>${escapeHTML(item.file_name)} <span class="form-note">Download temporarily unavailable</span></li>`;
    }
    return `<li><a href="${escapeHTML(data.signedUrl)}" target="_blank" rel="noopener noreferrer">${escapeHTML(item.file_name)} <span aria-hidden="true">↗</span></a></li>`;
  }));
  const revisions = revisionResult.data || [];
  detail.innerHTML = `
    <div class="project-detail-block">
      <span class="status-badge status-${escapeHTML(project.status)}">${escapeHTML(humanize(project.status))}</span>
      <p>${escapeHTML(project.description || "No additional brief was added.")}</p>
      <p><strong>Progress:</strong> ${Number(project.progress) || 0}% &nbsp; <strong>Deadline:</strong> ${escapeHTML(formatDate(project.due_date))}</p>
      <h3>Deliverables</h3>
      ${links.length ? `<ul class="deliverable-list">${links.join("")}</ul>` : emptyState("No deliverables have been shared yet.")}
      <h3>Revision history</h3>
      ${revisions.length ? `<div class="stack-list">${revisions.map((revision) => `<article class="stack-item"><div class="stack-item-title"><span>${escapeHTML(humanize(revision.status))}</span><small>${escapeHTML(formatDate(revision.created_at))}</small></div><p>${escapeHTML(revision.details)}</p>${revision.response ? `<p><strong>Studio response:</strong> ${escapeHTML(revision.response)}</p>` : ""}</article>`).join("")}</div>` : emptyState("No revision requests for this project.")}
    </div>`;
}

async function loadMessages(projectId) {
  const list = document.getElementById("client-message-list");
  if (!projectId) {
    list.innerHTML = emptyState("Select a project to view its conversation.");
    return;
  }
  state.selectedProjectId = projectId;
  list.innerHTML = emptyState("Loading messages…");
  const { data, error } = await state.client.from("project_messages")
    .select("id, sender_id, body, created_at")
    .eq("project_id", projectId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  list.innerHTML = data.length ? data.map((message) => `
    <article class="message-bubble ${message.sender_id === state.user.id ? "is-mine" : ""}">
      <p>${escapeHTML(message.body)}</p>
      <time>${message.sender_id === state.user.id ? "You" : "Priyatam Edits"} · ${escapeHTML(formatDateTime(message.created_at))}</time>
    </article>`).join("") : emptyState("Start the conversation with your editing team.");
  list.scrollTop = list.scrollHeight;
}

async function submitServiceRequest(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  const feedback = document.getElementById("request-feedback");
  submit.disabled = true;
  setFeedback(feedback, "Sending your request…");
  const formData = new FormData(form);
  const { error } = await state.client.from("service_requests").insert({
    client_id: state.user.id,
    service_type: formData.get("service_type"),
    brief: String(formData.get("brief") || "").trim(),
    status: "pending"
  });
  submit.disabled = false;
  if (error) {
    setFeedback(feedback, "Your request could not be sent. Please check the details and try again.", "error");
    console.error("Could not create client service request.", { code: error.code });
    return;
  }
  form.reset();
  setFeedback(feedback, "Request sent. The studio will follow up here.", "success");
  await loadPortalData();
}

async function submitRevisionRequest(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  const feedback = document.getElementById("revision-feedback");
  submit.disabled = true;
  setFeedback(feedback, "Submitting revision…");
  const { error } = await state.client.from("revision_requests").insert({
    project_id: document.getElementById("revision-project-id").value,
    requested_by: state.user.id,
    details: document.getElementById("revision-details").value.trim()
  });
  submit.disabled = false;
  if (error) {
    setFeedback(feedback, "Your revision could not be submitted. Please try again.", "error");
    console.error("Could not create client revision request.", { code: error.code });
    return;
  }
  document.getElementById("revision-details").value = "";
  setFeedback(feedback, "Revision request submitted.", "success");
  await showProjectDetails(state.selectedProjectId);
}

async function submitClientMessage(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const projectId = document.getElementById("client-message-project").value;
  const body = document.getElementById("client-message-body").value.trim();
  const feedback = document.getElementById("message-feedback");
  const submit = form.querySelector('button[type="submit"]');
  if (!projectId) {
    setFeedback(feedback, "Choose a project before sending a message.", "error");
    return;
  }
  submit.disabled = true;
  setFeedback(feedback, "Sending message…");
  const { error } = await state.client.from("project_messages").insert({
    project_id: projectId,
    sender_id: state.user.id,
    body
  });
  submit.disabled = false;
  if (error) {
    setFeedback(feedback, "Your message could not be sent. Please try again.", "error");
    console.error("Could not send client project message.", { code: error.code });
    return;
  }
  form.reset();
  setFeedback(feedback, "Message sent.", "success");
  await loadMessages(projectId);
}

function bindAsyncForm(formId, feedbackId, errorMessage, handler) {
  document.getElementById(formId).addEventListener("submit", (event) => {
    void handler(event).catch((error) => {
      setFeedback(document.getElementById(feedbackId), errorMessage, "error");
      console.error("Client portal form failed.", { code: error?.code, message: error?.message });
    });
  });
}

function bindForms() {
  bindAsyncForm(
    "service-request-form",
    "request-feedback",
    "Your request could not be sent. Please try again.",
    submitServiceRequest
  );
  bindAsyncForm(
    "revision-request-form",
    "revision-feedback",
    "Your revision could not be submitted. Please try again.",
    submitRevisionRequest
  );
  bindAsyncForm(
    "client-message-form",
    "message-feedback",
    "Your message could not be sent. Please try again.",
    submitClientMessage
  );
}

function bindNavigation() {
  document.querySelectorAll("[data-client-view]").forEach((button) => {
    button.addEventListener("click", () => switchView(button.dataset.clientView));
  });
  document.getElementById("client-editing-videos-refresh").addEventListener("click", () => {
    void loadClientEditingVideos().catch((error) => {
      setFeedback(
        document.getElementById("client-editing-videos-feedback"),
        "Your private videos could not be loaded. Please refresh and try again.",
        "error"
      );
      document.getElementById("client-editing-videos-grid").innerHTML =
        emptyState("Private videos could not be loaded.");
      console.error("Could not refresh client editing videos.", { code: error?.code });
    });
  });
  document.addEventListener("click", (event) => {
    const projectButton = event.target.closest(".project-open-button");
    if (projectButton) {
      void showProjectDetails(projectButton.dataset.projectId).catch((error) => {
        document.getElementById("project-detail-content").innerHTML =
          emptyState("Project details could not be loaded.");
        console.error("Could not open client project details.", { code: error?.code });
      });
    }
  });
  document.getElementById("client-message-project").addEventListener("change", (event) => {
    void loadMessages(event.currentTarget.value).catch((error) => {
      document.getElementById("client-message-list").innerHTML = emptyState("Messages could not be loaded.");
      console.error("Could not load client project messages.", { code: error.code });
    });
  });
}

async function start() {
  bindDialogCloseButtons();
  bindMobileNavigation();
  bindForms();
  bindNavigation();

  const config = window.PRIYATAM_SUPABASE_CONFIG;
  if (!config || config.url !== "https://fsigcsdmaerpvyqyszwx.supabase.co" ||
      typeof config.publishableKey !== "string" ||
      !config.publishableKey.startsWith("sb_publishable_")) {
    loading.hidden = true;
    return;
  }

  let dashboardReady = window.PRIYATAM_DASHBOARD_READY;
  if (!dashboardReady) {
    dashboardReady = await new Promise((resolve) => {
      const timeout = window.setTimeout(() => resolve(null), 10000);
      window.addEventListener("priyatam:dashboard-ready", () => {
        window.clearTimeout(timeout);
        resolve(window.PRIYATAM_DASHBOARD_READY || null);
      }, { once: true });
    });
  }
  const dashboardAccess = await dashboardReady;
  if (!dashboardAccess) {
    loading.hidden = true;
    if (errorBox.hidden) {
      showError("Authentication could not be initialized. Please refresh or sign in again.");
    }
    return;
  }
  profileContent.hidden = true;
  if (dashboardAccess.profile?.role === "admin") {
    window.location.replace("admin.html");
    return;
  }

  state.client = getPortalClient();
  const access = await requirePortalRole(state.client, "customer", errorBox);
  if (!access) {
    loading.hidden = true;
    profileContent.hidden = true;
    return;
  }

  state.user = access.user;
  state.profile = access.profile;
  const name = state.profile.full_name || state.user.user_metadata?.full_name || "there";
  document.getElementById("client-greeting").textContent = `Welcome back, ${name}.`;
  document.getElementById("profile-name").textContent = state.profile.full_name || "Client";
  document.getElementById("profile-email").textContent = state.profile.email || state.user.email || "";
  document.getElementById("profile-full-name").textContent = state.profile.full_name || "Not provided";
  document.getElementById("profile-email-copy").textContent = state.profile.email || state.user.email || "Not provided";
  document.getElementById("profile-role").textContent = humanize(state.profile.role);
  document.getElementById("profile-created").textContent = formatDate(state.profile.created_at, {
    year: "numeric",
    month: "long",
    day: "numeric"
  });
  document.getElementById("client-avatar").textContent = name.slice(0, 1).toUpperCase();
  await loadPortalData();
  loading.hidden = true;
  errorBox.hidden = true;
  profileContent.hidden = false;
}

start().catch((error) => {
  showError("Your client workspace could not be loaded. Please refresh or contact support.");
  console.error("Client portal initialization failed.", { code: error?.code, message: error?.message });
});
