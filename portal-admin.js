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
  renderAvatarBadge,
  requirePortalRole,
  setFeedback,
  showDialog
} from "./portal-core.js";
import {
  clearNavProfileCache,
  computeInitials,
  formatAccountStatusLabel,
} from "./account-utils.js";

const state = {
  client: null,
  user: null,
  profile: null,
  clients: [],
  userDirectory: [],
  userStats: null,
  userPagination: { page: 1, page_size: 20, total_items: 0, total_pages: 1 },
  userAuditLogs: [],
  userDirectoryUsingFallback: false,
  bookings: [],
  paymentRequests: [],
  paymentHistory: [],
  bookingsSchemaPending: false,
  projects: [],
  requests: [],
  revisions: [],
  portfolio: [],
  portfolioClientAccess: [],
  portfolioSchemaPending: false,
  feedback: [],
  feedbackSchemaPending: false,
  notifications: [],
  externalContacts: [],
  externalContactsSchemaPending: false,
  communicationHistory: [],
  coupons: [],
  couponRedemptions: [],
  couponsSchemaPending: false,
  commSelectedClientIds: new Set(),
  commSelectedExternalIds: new Set(),
  couponSelectedClientIds: new Set(),
  currentView: "overview",
  messageProjectId: null,
  activeBookingId: null,
  selectedClientProfileId: null
};

const pageTitles = {
  overview: "Studio overview",
  bookings: "Project requests & orders",
  "payment-requests": "Create payment request",
  "payment-history": "Payment history",
  coupons: "Coupons & offers",
  clients: "Users & client directory",
  projects: "Project management",
  requests: "Service requests",
  revisions: "Revisions & messages",
  portfolio: "Portfolio content",
  feedback: "Client feedback",
  notifications: "Studio notifications",
  broadcasts: "Communication center",
  settings: "Account settings"
};
const projectStatuses = ["planned", "in_progress", "review", "completed", "on_hold"];
const requestStatuses = ["pending", "accepted", "declined", "in_progress", "completed", "cancelled"];
const revisionStatuses = ["pending", "in_progress", "completed", "declined"];
const BROADCAST_RECOVERY_KEY = "priyatam:admin-broadcast-recovery:v2";
const BROADCAST_RECOVERY_VERSION = 2;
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
let portfolioSelectedClientIds = new Set();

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
  const bookingMetric = document.getElementById("metric-bookings");
  if (bookingMetric) {
    bookingMetric.textContent = state.bookingsSchemaPending
      ? "—"
      : String(state.bookings.filter((b) => !["cancelled", "refunded"].includes(b.order_status)).length);
  }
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

function formatClientMobile(client) {
  if (!client?.mobile_number) return "—";
  return `${client.country_code || "+91"} ${client.mobile_number}`;
}

function accountStatusBadge(status) {
  const clean = String(status || "active").toLowerCase();
  const label = formatAccountStatusLabel(clean);
  return `<span class="status-badge status-${escapeHTML(clean)}">${escapeHTML(label)}</span>`;
}

function buildUserTableAvatar(userRow) {
  const initials = computeInitials(userRow.full_name, userRow.email);
  if (userRow.avatar_url) {
    return `<span class="um-table-avatar"><img src="${escapeHTML(userRow.avatar_url)}" alt=""></span>`;
  }
  return `<span class="um-table-avatar">${escapeHTML(initials)}</span>`;
}

async function callAdminUserAction(payload) {
  const { data: sessionData } = await state.client.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error("Administrator session expired. Please sign in again.");

  const { data, error } = await state.client.functions.invoke("admin-user-action", {
    body: payload,
    headers: { Authorization: `Bearer ${token}` }
  });
  if (error) {
    let msg = error.message || "User management action failed.";
    if (error.context) {
      try {
        const errBody = await error.context.json();
        if (errBody?.error) msg = errBody.error;
      } catch {
        // Keep fallback
      }
    }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

async function loadUserDirectory({ page = state.userPagination?.page || 1, quiet = false } = {}) {
  const umFeedback = document.getElementById("um-feedback");
  const umSearchEl = document.getElementById("um-search");
  const umFilterEl = document.getElementById("um-status-filter");
  const search = (umSearchEl?.value || document.getElementById("admin-search")?.value || "").trim();
  const statusFilter = umFilterEl?.value || "";

  if (!quiet && umFeedback) {
    setFeedback(umFeedback, "Loading user directory…");
  }

  try {
    const res = await callAdminUserAction({
      action: "list_users",
      page,
      page_size: 20,
      search,
      status_filter: statusFilter
    });
    state.userDirectory = Array.isArray(res.users) ? res.users : [];
    state.userStats = res.stats || null;
    state.userPagination = res.pagination || { page: 1, page_size: 20, total_items: state.userDirectory.length, total_pages: 1 };
    state.userAuditLogs = Array.isArray(res.audit_logs) ? res.audit_logs : [];
    state.userDirectoryUsingFallback = false;
    if (!quiet && umFeedback) setFeedback(umFeedback, "");
  } catch (err) {
    state.userDirectoryUsingFallback = true;
    const thirtyDaysAgo = Date.now() - 30 * 86400 * 1000;
    const allCustomers = state.clients;
    state.userStats = {
      total_users: allCustomers.length,
      active_users: allCustomers.filter((u) => (u.account_status || "active") === "active").length,
      blocked_users: allCustomers.filter((u) => u.account_status === "blocked").length,
      deleted_users: allCustomers.filter((u) => u.account_status === "deleted").length,
      new_registrations: allCustomers.filter((u) => new Date(u.created_at).getTime() >= thirtyDaysAgo).length
    };
    const filtered = allCustomers.filter((u) => {
      const status = u.account_status || "active";
      if (statusFilter && status !== statusFilter) return false;
      if (!search) return true;
      const needle = search.toLowerCase();
      return [u.full_name, u.email, u.mobile_number, formatClientMobile(u)].some((v) =>
        String(v || "").toLowerCase().includes(needle)
      );
    });
    state.userDirectory = filtered.map((u) => ({
      ...u,
      avatar_url: null,
      booking_count: state.bookings.filter((b) => b.client_id === u.id).length,
      bookings: state.bookings.filter((b) => b.client_id === u.id)
    }));
    state.userPagination = {
      page: 1,
      page_size: 20,
      total_items: filtered.length,
      total_pages: 1
    };
    if (!quiet && umFeedback) {
      setFeedback(umFeedback, "Showing cached directory view (server user-management Edge Function unavailable from this origin).");
    }
  }
  renderClients();
}

function computeClientMetricsLocal(clientId) {
  const userBookings = state.bookings.filter((b) => b.client_id === clientId);
  const userRequests = state.requests.filter((r) => r.client_id === clientId);
  const userProjects = state.projects.filter((p) => p.client_id === clientId);
  const userPayments = state.paymentHistory.filter((p) => p.client_id === clientId);

  const unlinkedBookings = userBookings.filter((b) => !b.service_request_id);
  const totalRequests = userRequests.length + unlinkedBookings.length;
  const pendingRequests =
    userRequests.filter((r) => ["pending", "accepted"].includes(String(r.status || ""))).length +
    unlinkedBookings.filter((b) =>
      ["quote_pending", "payment_requested", "failed"].includes(String(b.payment_status || "")) &&
      !["cancelled", "refunded"].includes(String(b.order_status || ""))
    ).length;
  const totalProjects = userProjects.length;
  const completedProjects = userProjects.filter((p) => p.status === "completed").length;
  const activeProjects = userProjects.filter((p) =>
    ["planned", "in_progress", "review"].includes(String(p.status || ""))
  ).length;

  let totalPaidPaise = 0;
  for (const pay of userPayments) {
    if (pay.status === "captured" || pay.status === "partially_refunded") {
      const refunded = pay.raw_metadata && Number.isFinite(Number(pay.raw_metadata.refunded_paise))
        ? Math.max(0, Math.round(Number(pay.raw_metadata.refunded_paise)))
        : 0;
      totalPaidPaise += Math.max(0, Number(pay.amount_paise || 0) - refunded);
    }
  }
  if (totalPaidPaise === 0 && userBookings.length) {
    totalPaidPaise = userBookings.reduce((acc, b) => acc + Math.max(0, Number(b.amount_paid_paise || 0)), 0);
  }

  const recentActivity = [
    ...userBookings.map((b) => ({
      type: "booking",
      label: `Booking ${b.booking_code} · ${b.project_title}`,
      status: b.payment_status,
      at: b.created_at
    })),
    ...userRequests.map((r) => ({
      type: "service_request",
      label: `Request · ${r.service_type}`,
      status: r.status,
      at: r.created_at
    })),
    ...userProjects.map((p) => ({
      type: "project",
      label: `Project · ${p.title}`,
      status: p.status,
      at: p.created_at
    })),
    ...userPayments
      .filter((p) => p.status === "captured" || p.status === "partially_refunded")
      .map((p) => ({
        type: "payment",
        label: `Payment ${formatInrPaise(p.amount_paise)}`,
        status: p.status,
        at: p.created_at
      }))
  ]
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, 8);

  return {
    total_requests: totalRequests,
    pending_requests: pendingRequests,
    total_projects: totalProjects,
    active_projects: activeProjects,
    completed_projects: completedProjects,
    total_paid_paise: totalPaidPaise,
    recent_activity: recentActivity
  };
}

function renderClients() {
  const umSearch = (document.getElementById("um-search")?.value || "").trim().toLowerCase();
  const umStatusFilter = document.getElementById("um-status-filter")?.value || "";
  const sourceList = state.userDirectory.length || state.userStats
    ? state.userDirectory
    : state.clients;

  const stats = state.userStats || {
    total_users: state.clients.length,
    active_users: state.clients.filter((u) => (u.account_status || "active") === "active").length,
    blocked_users: state.clients.filter((u) => u.account_status === "blocked").length,
    new_registrations: state.clients.filter((u) => Date.now() - new Date(u.created_at).getTime() <= 30 * 86400 * 1000).length
  };

  const setStatText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val ?? "—");
  };
  setStatText("um-total-users", stats.total_users);
  setStatText("um-active-users", stats.active_users);
  setStatText("um-blocked-users", stats.blocked_users);
  setStatText("um-new-users", stats.new_registrations);

  const rows = sourceList.filter((client) => {
    const status = client.account_status || "active";
    if (umStatusFilter && status !== umStatusFilter) return false;
    if (umSearch) {
      const hay = [client.full_name, client.email, client.mobile_number, formatClientMobile(client)]
        .some((v) => String(v || "").toLowerCase().includes(umSearch));
      if (!hay) return false;
    }
    return matchesSearch(client.full_name, client.email, client.mobile_number, formatClientMobile(client));
  });

  document.getElementById("clients-table").innerHTML = rows.length
    ? rows.map((client) => {
      const status = client.account_status || "active";
      const isSelf = client.id === state.user?.id;
      const isAdminRow = client.role === "admin";
      const canModerate = !isSelf && !isAdminRow && status !== "deleted";
      const metrics = client.profile_stats || computeClientMetricsLocal(client.id);

      const blockBtn = canModerate
        ? (status === "blocked"
          ? `<button class="text-button" type="button" data-action="unblock-user" data-id="${escapeHTML(client.id)}">Unblock</button>`
          : `<button class="text-button" type="button" data-action="block-user" data-id="${escapeHTML(client.id)}">Block</button>`)
        : "";
      const deleteBtn = canModerate
        ? `<button class="text-button text-button-danger" type="button" data-action="delete-user" data-id="${escapeHTML(client.id)}">Delete</button>`
        : "";

      return `<tr>
        <td>
          <div class="um-user-cell">
            ${buildUserTableAvatar(client)}
            <div>
              <strong>${escapeHTML(client.full_name || "User")}</strong>
              <small class="table-subtext">${escapeHTML(humanize(client.role || "customer"))}</small>
            </div>
          </div>
        </td>
        <td>${escapeHTML(client.email || "—")}</td>
        <td>${escapeHTML(formatClientMobile(client))}</td>
        <td>
          <strong>${metrics.total_requests} req · ${metrics.total_projects} proj</strong>
          <small class="table-subtext">${escapeHTML(formatInrPaise(metrics.total_paid_paise, "INR 0.00"))} paid</small>
        </td>
        <td>${escapeHTML(formatDate(client.created_at))}</td>
        <td>${accountStatusBadge(status)}</td>
        <td class="table-actions">
          <button class="text-button" type="button" data-action="view-client" data-id="${escapeHTML(client.id)}">View</button>
          ${blockBtn}
          ${deleteBtn}
        </td>
      </tr>`;
    }).join("")
    : noRows("No user profiles match this filter.", 7);

  const page = state.userPagination?.page || 1;
  const totalPages = state.userPagination?.total_pages || 1;
  const pageInfo = document.getElementById("um-page-info");
  const prevBtn = document.getElementById("um-prev-page");
  const nextBtn = document.getElementById("um-next-page");
  if (pageInfo) pageInfo.textContent = `Page ${page} of ${totalPages}`;
  if (prevBtn) prevBtn.disabled = page <= 1;
  if (nextBtn) nextBtn.disabled = page >= totalPages;

  const auditEl = document.getElementById("um-audit-list");
  if (auditEl) {
    auditEl.innerHTML = state.userAuditLogs.length
      ? state.userAuditLogs.slice(0, 15).map((log) => {
        const snapshot = log.target_snapshot || {};
        const label = snapshot.email || snapshot.full_name || log.target_user_id || "User";
        return `<article class="stack-item">
          <div class="stack-item-title">
            <span>${escapeHTML(humanize(log.action))} · ${escapeHTML(label)}</span>
            <small>${escapeHTML(formatDateTime(log.created_at))}</small>
          </div>
          ${log.reason ? `<p>${escapeHTML(log.reason)}</p>` : ""}
        </article>`;
      }).join("")
      : emptyState("Account moderation actions will be recorded here once deployed.");
  }
}

function renderProjects() {
  const statusFilter = document.getElementById("project-status-filter").value;
  const rows = state.projects.filter((project) => {
    const owner = clientById(project.client_id);
    const linkedBooking = state.bookings.find((b) =>
      b.project_id === project.id || (project.source_booking_id && b.id === project.source_booking_id)
    );
    return (!statusFilter || project.status === statusFilter) &&
      matchesSearch(
        project.title,
        project.description,
        project.service_type,
        linkedBooking?.booking_code,
        owner?.full_name,
        owner?.email
      );
  });
  document.getElementById("projects-table").innerHTML = rows.length
    ? rows.map((project) => {
      const owner = clientById(project.client_id);
      const progress = Number(project.progress) || 0;
      const linkedBooking = state.bookings.find((b) =>
        b.project_id === project.id || (project.source_booking_id && b.id === project.source_booking_id)
      );
      const serviceLabel = project.service_type || linkedBooking?.service_type || "";
      const bookingBadge = linkedBooking
        ? `${escapeHTML(linkedBooking.booking_code)} · ${escapeHTML(humanize(linkedBooking.payment_status))}`
        : "";
      const subParts = [serviceLabel, bookingBadge, project.description || ""].filter(Boolean);
      const quoteBtn = linkedBooking
        ? `<button class="text-button" type="button" data-action="quote-booking" data-id="${escapeHTML(linkedBooking.id)}">Send Quote</button>`
        : `<button class="text-button" type="button" data-action="quote-project" data-id="${escapeHTML(project.id)}">Create Quote</button>`;
      return `<tr><td><strong>${escapeHTML(project.title)}</strong><small class="table-subtext">${subParts.map((s) => escapeHTML(s)).join(" · ")}</small></td><td>${escapeHTML(owner?.full_name || owner?.email || "Client")}</td><td>${statusBadge(project.status)}</td><td><span>${progress}%</span><div class="mini-progress"><span style="width:${progress}%"></span></div></td><td>${escapeHTML(formatDate(project.due_date))}</td><td class="table-actions"><button class="text-button" type="button" data-action="edit-project" data-id="${escapeHTML(project.id)}">Edit</button><button class="text-button" type="button" data-action="manage-files" data-id="${escapeHTML(project.id)}">Files</button>${quoteBtn}</td></tr>`;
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
      const linkedBooking = findLinkedBookingForRequest(request);
      const canQuote = ["accepted", "in_progress"].includes(request.status);
      const quoteButton = linkedBooking
        ? `<button class="text-button" type="button" data-action="quote-booking" data-id="${escapeHTML(linkedBooking.id)}">Send Quote →</button>`
        : canQuote
          ? `<button class="text-button" type="button" data-action="quote-service-request" data-id="${escapeHTML(request.id)}">Create Quote →</button>`
          : "";
      return `<tr><td><strong>${escapeHTML(request.service_type)}</strong><small class="table-subtext">${escapeHTML(request.brief)}</small></td><td>${escapeHTML(owner?.full_name || owner?.email || "Client")}</td><td>${escapeHTML(formatDate(request.created_at))}</td><td>${statusBadge(request.status)}</td><td><div class="inline-action"><label class="sr-only" for="request-status-${escapeHTML(request.id)}">Update request status</label><select id="request-status-${escapeHTML(request.id)}" data-request-status="${escapeHTML(request.id)}">${requestStatuses.map((status) => `<option value="${status}" ${status === request.status ? "selected" : ""}>${escapeHTML(humanize(status))}</option>`).join("")}</select><button class="text-button" type="button" data-action="save-request-status" data-id="${escapeHTML(request.id)}">Save</button>${quoteButton}</div></td></tr>`;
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
  if (["DRAFT", "PRIVATE", "MEMBERS_ONLY", "SPECIFIC_CLIENT", "PUBLIC"].includes(item?.visibility)) {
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
  if (visibility === "SPECIFIC_CLIENT") {
    return '<span class="status-badge status-specific_client">SPECIFIC CLIENT</span>';
  }
  if (visibility === "PRIVATE") {
    return '<span class="status-badge status-private">PRIVATE</span>';
  }
  return '<span class="status-badge">DRAFT / UNPUBLISHED</span>';
}

function assignedClientsForPortfolioItem(portfolioItemId) {
  if (!portfolioItemId || !Array.isArray(state.portfolioClientAccess)) return [];
  const clientIds = new Set(
    state.portfolioClientAccess
      .filter((row) => row.portfolio_item_id === portfolioItemId)
      .map((row) => row.client_id)
  );
  return state.clients.filter((client) => clientIds.has(client.id));
}

function renderPortfolioClientSelector() {
  const list = document.getElementById("portfolio-client-list");
  const countEl = document.getElementById("portfolio-client-access-count");
  const searchInput = document.getElementById("portfolio-client-search");
  if (!list || !countEl) return;

  const query = String(searchInput?.value || "").trim().toLowerCase();
  const customers = state.clients.filter((client) => client.role === "customer");
  const validCustomerIds = new Set(customers.map((client) => client.id));
  for (const id of Array.from(portfolioSelectedClientIds)) {
    if (!validCustomerIds.has(id)) portfolioSelectedClientIds.delete(id);
  }

  countEl.textContent = `${portfolioSelectedClientIds.size} selected`;

  const filtered = customers.filter((client) => {
    if (!query) return true;
    const haystack = `${client.full_name || ""} ${client.email || ""}`.toLowerCase();
    return haystack.includes(query);
  });

  if (!customers.length) {
    list.innerHTML = emptyState("No customer accounts are available yet.");
    return;
  }
  if (!filtered.length) {
    list.innerHTML = emptyState("No customers match that search.");
    return;
  }

  list.innerHTML = filtered.map((client) => {
    const checked = portfolioSelectedClientIds.has(client.id) ? "checked" : "";
    const label = client.full_name || client.email || "Client";
    return `
      <label class="portfolio-client-option">
        <input type="checkbox" value="${escapeHTML(client.id)}" ${checked}>
        <span>
          <strong>${escapeHTML(label)}</strong>
          <small>${escapeHTML(client.email || "")}</small>
        </span>
      </label>`;
  }).join("");
}

function syncPortfolioClientAccessVisibility() {
  const visibilitySelect = document.getElementById("portfolio-visibility");
  const panel = document.getElementById("portfolio-client-access-panel");
  if (!visibilitySelect || !panel) return;
  panel.hidden = visibilitySelect.value !== "SPECIFIC_CLIENT";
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

  const rows = state.portfolio.filter((item) => {
    const assigned = assignedClientsForPortfolioItem(item.id)
      .map((client) => `${client.full_name || ""} ${client.email || ""}`)
      .join(" ");
    return matchesSearch(item.title, item.description, item.category, resolvePortfolioVisibility(item), assigned);
  });
  document.getElementById("portfolio-table").innerHTML = rows.length
    ? rows.map((item) => {
      const visibility = resolvePortfolioVisibility(item);
      const assigned = visibility === "SPECIFIC_CLIENT" ? assignedClientsForPortfolioItem(item.id) : [];
      const accessNote = visibility === "SPECIFIC_CLIENT"
        ? `<small class="table-subtext">${assigned.length
          ? `Access: ${escapeHTML(assigned.map((c) => c.full_name ? `${c.full_name} (${c.email})` : (c.email || "Client")).join(", "))}`
          : "Access: No clients selected"}</small>`
        : visibility === "PRIVATE"
          ? '<small class="table-subtext">Admin only</small>'
          : "";
      return `<tr><td><strong>${escapeHTML(item.title)}</strong><small class="table-subtext">${escapeHTML(item.description || "")}</small></td><td>${escapeHTML(humanize(item.category))}</td><td>${item.storage_path ? '<span class="status-badge status-completed">Private video ready</span>' : '<span class="status-badge">Upload needed</span>'}</td><td>${portfolioVisibilityBadge(visibility)}${accessNote}</td><td>${Number(item.display_order) || 0}</td><td class="table-actions"><button class="text-button" type="button" data-action="edit-portfolio" data-id="${escapeHTML(item.id)}">Edit</button>${!["DRAFT", "PRIVATE"].includes(visibility) ? `<button class="text-button danger-text" type="button" data-action="archive-portfolio" data-id="${escapeHTML(item.id)}">Set Draft</button>` : ""}</td></tr>`;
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
  const activeClients = state.clients.filter((c) => c.account_status !== "deleted" && c.account_status !== "blocked");

  customerSelect.innerHTML = '<option value="">Choose a customer</option>' +
    activeClients.map((client) =>
      `<option value="${escapeHTML(client.id)}">${escapeHTML(client.full_name || client.email || "Customer")} · ${escapeHTML(client.email || "")}</option>`
    ).join("");
  projectSelect.innerHTML = '<option value="">Choose a project</option>' +
    state.projects
      .filter((project) => activeClients.some((client) => client.id === project.client_id))
      .map((project) => {
        const client = activeClients.find((item) => item.id === project.client_id);
        const clientName = client?.full_name || client?.email || "Customer";
        return `<option value="${escapeHTML(project.id)}">${escapeHTML(project.title)} · ${escapeHTML(clientName)}</option>`;
      })
      .join("");

  if (activeClients.some((client) => client.id === selectedCustomerId)) {
    customerSelect.value = selectedCustomerId;
  }
  if (state.projects.some((project) => project.id === selectedProjectId)) {
    projectSelect.value = selectedProjectId;
  }
  renderBroadcastClientChecklist();
  renderBroadcastExternalChecklist();
  updateBroadcastAudienceControls();
}

function renderBroadcastClientChecklist() {
  const container = document.getElementById("broadcast-client-checklist");
  if (!container) return;
  const query = (document.getElementById("broadcast-client-search")?.value || "").trim().toLowerCase();
  const activeClients = state.clients.filter((c) => c.account_status !== "deleted" && c.account_status !== "blocked");
  const filtered = activeClients.filter((c) =>
    !query || `${c.full_name || ""} ${c.email || ""}`.toLowerCase().includes(query)
  );
  if (!filtered.length) {
    container.innerHTML = '<p class="form-note">No active registered clients match this filter.</p>';
    return;
  }
  container.innerHTML = filtered.map((client) => {
    const checked = state.commSelectedClientIds.has(client.id) ? "checked" : "";
    return `
      <label class="comm-check-option">
        <input type="checkbox" class="comm-client-checkbox" value="${escapeHTML(client.id)}" ${checked}>
        <span><strong>${escapeHTML(client.full_name || "Client")}</strong><small>${escapeHTML(client.email || "")}</small></span>
      </label>`;
  }).join("");
}

function renderBroadcastExternalChecklist() {
  const container = document.getElementById("broadcast-external-checklist");
  if (!container) return;
  const activeContacts = state.externalContacts.filter((c) => c.is_active !== false);
  if (state.externalContactsSchemaPending) {
    container.innerHTML = '<p class="form-note">External contacts database migration pending — manual emails still work once deployed.</p>';
    return;
  }
  if (!activeContacts.length) {
    container.innerHTML = '<p class="form-note">No saved active external contacts yet. Add contacts on the right or enter emails below.</p>';
    return;
  }
  container.innerHTML = activeContacts.map((contact) => {
    const checked = state.commSelectedExternalIds.has(contact.id) ? "checked" : "";
    return `
      <label class="comm-check-option">
        <input type="checkbox" class="comm-external-checkbox" value="${escapeHTML(contact.id)}" ${checked}>
        <span><strong>${escapeHTML(contact.full_name || contact.email)}</strong><small>${escapeHTML(contact.email)}${contact.company ? ` · ${escapeHTML(contact.company)}` : ""}</small></span>
      </label>`;
  }).join("");
}

function updateBroadcastAudienceControls() {
  const audience = document.getElementById("broadcast-audience").value;
  const customerWrap = document.getElementById("broadcast-customer-wrap");
  const projectWrap = document.getElementById("broadcast-project-wrap");
  const selectedClientsWrap = document.getElementById("broadcast-selected-clients-wrap");
  const externalWrap = document.getElementById("broadcast-external-wrap");
  const customerSelect = document.getElementById("broadcast-customer");
  const projectSelect = document.getElementById("broadcast-project");
  const sendEmailChk = document.getElementById("broadcast-send-email");
  const sendNotifChk = document.getElementById("broadcast-send-notification");

  const needsCustomer = audience === "customer";
  const needsProject = audience === "project";
  const needsMultiClients = audience === "selected_customers" || audience === "mixed";
  const needsExternal = audience === "external_emails" || audience === "mixed";

  customerWrap.hidden = !needsCustomer;
  projectWrap.hidden = !needsProject;
  if (selectedClientsWrap) selectedClientsWrap.hidden = !needsMultiClients;
  if (externalWrap) externalWrap.hidden = !needsExternal;

  customerSelect.disabled = !needsCustomer;
  customerSelect.required = needsCustomer;
  projectSelect.disabled = !needsProject;
  projectSelect.required = needsProject;

  if (sendNotifChk) {
    if (audience === "external_emails") {
      sendNotifChk.checked = false;
      sendNotifChk.disabled = true;
    } else {
      sendNotifChk.disabled = false;
    }
  }
  if (sendEmailChk && audience === "external_emails") {
    sendEmailChk.checked = true;
  }
}

function formatInrPaise(paise, fallback = "Pending Quote") {
  if (paise === null || paise === undefined) return fallback;
  return `INR ${(Number(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function getPaymentTypeLabel(pr) {
  if (!pr) return "Custom Payment";
  if (pr.payment_type === "advance") {
    return pr.advance_percentage ? `Advance (${Number(pr.advance_percentage)}%)` : "Advance Payment";
  }
  if (pr.payment_type === "balance") return "Remaining Balance";
  return "Full Payment";
}

function defaultExpirationLocalInput() {
  const dt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function findLinkedBookingForRequest(request) {
  if (!request) return null;
  return state.bookings.find((b) =>
    b.service_request_id === request.id ||
    (request.project_id && b.project_id === request.project_id)
  ) || null;
}

function buildSyntheticPreviewTarget(clientId, projectTitle, subtitle) {
  const owner = clientById(clientId);
  return {
    client_id: clientId,
    client_name: owner?.full_name || owner?.email || "Client",
    client_email: owner?.email || "",
    booking_code: "AUTO-LINK ON SEND",
    project_title: projectTitle || subtitle || "Custom Editing Project",
    total_quoted_paise: null,
    amount_paid_paise: 0
  };
}

function resolveSelectedPaymentTarget() {
  const rawVal = document.getElementById("pr-booking-select")?.value || "";
  const selectedCustomerId = document.getElementById("pr-customer-select")?.value || "";
  if (!rawVal) return null;

  let target = null;
  if (rawVal.startsWith("sr:")) {
    const reqId = rawVal.slice(3);
    const req = state.requests.find((r) => r.id === reqId);
    if (!req || !["accepted", "in_progress"].includes(req.status)) return null;
    const existing = findLinkedBookingForRequest(req);
    if (existing) {
      target = {
        kind: "booking",
        booking: existing,
        bookingId: existing.id,
        clientId: existing.client_id,
        totalQuotedPaise: existing.total_quoted_paise,
        amountPaidPaise: Math.max(0, Number(existing.amount_paid_paise || 0)),
        previewBooking: existing
      };
    } else {
      const linkedProj = req.project_id ? projectById(req.project_id) : null;
      const previewBooking = buildSyntheticPreviewTarget(
        req.client_id,
        linkedProj?.title || req.service_type,
        req.service_type
      );
      target = {
        kind: "service_request",
        sourceType: "service_request",
        sourceId: req.id,
        clientId: req.client_id,
        totalQuotedPaise: null,
        amountPaidPaise: 0,
        previewBooking
      };
    }
  } else if (rawVal.startsWith("proj:")) {
    const projId = rawVal.slice(5);
    const proj = projectById(projId);
    if (!proj) return null;
    const existing = state.bookings.find((b) => b.project_id === proj.id);
    if (existing) {
      target = {
        kind: "booking",
        booking: existing,
        bookingId: existing.id,
        clientId: existing.client_id,
        totalQuotedPaise: existing.total_quoted_paise,
        amountPaidPaise: Math.max(0, Number(existing.amount_paid_paise || 0)),
        previewBooking: existing
      };
    } else {
      const previewBooking = buildSyntheticPreviewTarget(proj.client_id, proj.title, "Client Project");
      target = {
        kind: "project",
        sourceType: "project",
        sourceId: proj.id,
        clientId: proj.client_id,
        totalQuotedPaise: null,
        amountPaidPaise: 0,
        previewBooking
      };
    }
  } else {
    const bookingId = rawVal.startsWith("booking:") ? rawVal.slice(8) : rawVal;
    const booking = state.bookings.find((b) => b.id === bookingId);
    if (!booking) return null;
    target = {
      kind: "booking",
      booking,
      bookingId: booking.id,
      clientId: booking.client_id,
      totalQuotedPaise: booking.total_quoted_paise,
      amountPaidPaise: Math.max(0, Number(booking.amount_paid_paise || 0)),
      previewBooking: booking
    };
  }

  if (selectedCustomerId && target.clientId !== selectedCustomerId) {
    return null;
  }
  return target;
}

function syncPaymentRequestSelectionNote(target) {
  const noteEl = document.getElementById("pr-selection-note");
  if (!noteEl) return;
  if (!target || target.kind === "booking") {
    noteEl.hidden = true;
    noteEl.textContent = "";
    return;
  }
  noteEl.hidden = false;
  noteEl.textContent = target.kind === "service_request"
    ? "Accepted service request selected — sending this quotation will link it to a single customer booking record automatically."
    : "Client project selected — sending this quotation will link it to a customer booking record automatically.";
}

function computePaymentRequestBreakdown() {
  const target = resolveSelectedPaymentTarget();
  const booking = target?.previewBooking || null;
  const totalInr = Number(document.getElementById("pr-total-inr")?.value || 0);
  const totalPaise = Number.isFinite(totalInr) && totalInr > 0 ? Math.round(totalInr * 100) : 0;
  const alreadyPaidPaise = target ? target.amountPaidPaise : 0;
  const maxRemainingPaise = Math.max(0, totalPaise - alreadyPaidPaise);
  const paymentType = document.getElementById("pr-payment-type")?.value || "full";
  const advMode = document.getElementById("pr-advance-mode")?.value || "amount";
  const advVal = Number(document.getElementById("pr-advance-value")?.value || 0);

  let payablePaise = 0;
  let advancePct = null;

  if (paymentType === "full") {
    payablePaise = maxRemainingPaise || totalPaise;
  } else if (paymentType === "balance") {
    payablePaise = maxRemainingPaise;
  } else if (paymentType === "advance") {
    if (advMode === "percent") {
      const clampedPct = Number.isFinite(advVal) && advVal > 0 ? Math.min(100, advVal) : 0;
      advancePct = clampedPct || null;
      payablePaise = Math.round((totalPaise * clampedPct) / 100);
    } else {
      payablePaise = Number.isFinite(advVal) && advVal > 0 ? Math.round(advVal * 100) : 0;
      if (totalPaise > 0 && payablePaise > 0) {
        advancePct = Number(((payablePaise / totalPaise) * 100).toFixed(2));
      }
    }
    if (maxRemainingPaise > 0 && payablePaise > maxRemainingPaise) {
      payablePaise = maxRemainingPaise;
    }
  }

  const remainingAfterPaise = Math.max(0, totalPaise - alreadyPaidPaise - payablePaise);
  return {
    target,
    booking,
    paymentType,
    advancePct,
    totalPaise,
    alreadyPaidPaise,
    payablePaise,
    remainingAfterPaise
  };
}

function updatePaymentRequestPreviewMetrics() {
  const typeEl = document.getElementById("pr-payment-type");
  const advControls = document.getElementById("pr-advance-controls");
  const advMode = document.getElementById("pr-advance-mode")?.value || "amount";
  const advLabel = document.getElementById("pr-advance-value-label");
  if (advControls && typeEl) {
    advControls.hidden = typeEl.value !== "advance";
  }
  if (advLabel) {
    advLabel.textContent = advMode === "percent" ? "Advance Percentage (%)" : "Advance Amount (INR)";
  }

  const calc = computePaymentRequestBreakdown();
  syncPaymentRequestSelectionNote(calc.target);
  const totalEl = document.getElementById("pr-summary-total");
  const paidEl = document.getElementById("pr-summary-paid");
  const payableEl = document.getElementById("pr-summary-payable");
  const remEl = document.getElementById("pr-summary-remaining");

  if (totalEl) totalEl.textContent = formatInrPaise(calc.totalPaise, "INR 0.00");
  if (paidEl) paidEl.textContent = formatInrPaise(calc.alreadyPaidPaise, "INR 0.00");
  if (payableEl) payableEl.textContent = formatInrPaise(calc.payablePaise, "INR 0.00");
  if (remEl) remEl.textContent = formatInrPaise(calc.remainingAfterPaise, "INR 0.00");
}

function populatePaymentRequestSelectors(preferredTarget = null) {
  const custSelect = document.getElementById("pr-customer-select");
  const bookSelect = document.getElementById("pr-booking-select");
  const expInput = document.getElementById("pr-expires-at");
  if (!custSelect || !bookSelect) return;

  if (expInput && !expInput.value) {
    expInput.value = defaultExpirationLocalInput();
  }

  const targetObj = typeof preferredTarget === "string"
    ? { bookingId: preferredTarget }
    : preferredTarget;

  if (targetObj?.bookingId) {
    const matchedBooking = state.bookings.find((b) => b.id === targetObj.bookingId);
    if (matchedBooking) {
      custSelect.dataset.pendingCustomer = matchedBooking.client_id;
      bookSelect.dataset.pendingBooking = `booking:${matchedBooking.id}`;
    }
  } else if (targetObj?.sourceType === "service_request" && targetObj?.sourceId) {
    const req = state.requests.find((r) => r.id === targetObj.sourceId);
    if (req) {
      const existing = findLinkedBookingForRequest(req);
      custSelect.dataset.pendingCustomer = req.client_id;
      bookSelect.dataset.pendingBooking = existing ? `booking:${existing.id}` : `sr:${req.id}`;
    }
  } else if (targetObj?.sourceType === "project" && targetObj?.sourceId) {
    const proj = projectById(targetObj.sourceId);
    if (proj) {
      const existing = state.bookings.find((b) => b.project_id === proj.id);
      custSelect.dataset.pendingCustomer = proj.client_id;
      bookSelect.dataset.pendingBooking = existing ? `booking:${existing.id}` : `proj:${proj.id}`;
    }
  }

  const prevCustomer = custSelect.dataset.pendingCustomer || custSelect.value || "";
  delete custSelect.dataset.pendingCustomer;

  const customerMap = new Map();
  state.clients.forEach((c) => customerMap.set(c.id, { id: c.id, name: c.full_name || c.email || "Client", email: c.email || "" }));
  state.bookings.forEach((b) => {
    if (!customerMap.has(b.client_id)) {
      customerMap.set(b.client_id, { id: b.client_id, name: b.client_name || b.client_email, email: b.client_email || "" });
    }
  });
  state.requests.forEach((r) => {
    if (!customerMap.has(r.client_id)) {
      const owner = clientById(r.client_id);
      customerMap.set(r.client_id, { id: r.client_id, name: owner?.full_name || owner?.email || "Client", email: owner?.email || "" });
    }
  });
  state.projects.forEach((p) => {
    if (!customerMap.has(p.client_id)) {
      const owner = clientById(p.client_id);
      customerMap.set(p.client_id, { id: p.client_id, name: owner?.full_name || owner?.email || "Client", email: owner?.email || "" });
    }
  });

  const customers = Array.from(customerMap.values());
  custSelect.innerHTML = '<option value="">Select customer account</option>' + customers
    .map((c) => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}${c.email ? ` (${escapeHTML(c.email)})` : ""}</option>`)
    .join("");

  if (prevCustomer && customerMap.has(prevCustomer)) {
    custSelect.value = prevCustomer;
  }

  const selectedCustomerId = custSelect.value;
  const linkedSrIds = new Set(state.bookings.map((b) => b.service_request_id).filter(Boolean));
  const linkedProjIds = new Set(state.bookings.map((b) => b.project_id).filter(Boolean));

  const projectIdsSet = new Set(state.projects.map((p) => p.id));
  const linkedRequestByProjectId = new Map();
  state.requests.forEach((r) => {
    if (r.project_id && !linkedRequestByProjectId.has(r.project_id)) {
      linkedRequestByProjectId.set(r.project_id, r);
    }
  });

  const eligibleBookings = selectedCustomerId
    ? state.bookings.filter((b) => b.client_id === selectedCustomerId)
    : state.bookings;

  const eligibleRequests = (selectedCustomerId
    ? state.requests.filter((r) => r.client_id === selectedCustomerId)
    : state.requests
  ).filter((r) =>
    ["accepted", "in_progress"].includes(r.status) &&
    !linkedSrIds.has(r.id) &&
    !(r.project_id && linkedProjIds.has(r.project_id)) &&
    !(r.project_id && projectIdsSet.has(r.project_id))
  );

  const eligibleProjects = (selectedCustomerId
    ? state.projects.filter((p) => p.client_id === selectedCustomerId)
    : state.projects
  ).filter((p) => !linkedProjIds.has(p.id));

  const prevBooking = bookSelect.dataset.pendingBooking || bookSelect.value || "";
  delete bookSelect.dataset.pendingBooking;

  const optionParts = ['<option value="">Select customer project request</option>'];
  const validValues = new Set();

  if (eligibleBookings.length) {
    optionParts.push(
      `<optgroup label="Bookings &amp; Quoted Projects">${eligibleBookings.map((b) => {
        const val = `booking:${b.id}`;
        validValues.add(val);
        const quoteStr = b.total_quoted_paise ? formatInrPaise(b.total_quoted_paise) : "Unquoted";
        return `<option value="${escapeHTML(val)}">${escapeHTML(b.booking_code)} · ${escapeHTML(b.project_title)} (${escapeHTML(quoteStr)})</option>`;
      }).join("")}</optgroup>`
    );
  }

  if (eligibleRequests.length) {
    optionParts.push(
      `<optgroup label="Accepted Service Requests (Ready to Link)">${eligibleRequests.map((r) => {
        const val = `sr:${r.id}`;
        validValues.add(val);
        const ownerLabel = !selectedCustomerId ? `${clientById(r.client_id)?.full_name || "Client"} · ` : "";
        const briefShort = String(r.brief || "").trim().slice(0, 48);
        return `<option value="${escapeHTML(val)}">${escapeHTML(ownerLabel)}${escapeHTML(r.service_type)} (${escapeHTML(humanize(r.status))}${briefShort ? ` — ${escapeHTML(briefShort)}` : ""})</option>`;
      }).join("")}</optgroup>`
    );
  }

  if (eligibleProjects.length) {
    optionParts.push(
      `<optgroup label="Client Portal Projects (Ready to Link)">${eligibleProjects.map((p) => {
        const val = `proj:${p.id}`;
        validValues.add(val);
        const ownerLabel = !selectedCustomerId ? `${clientById(p.client_id)?.full_name || "Client"} · ` : "";
        const linkedReq = linkedRequestByProjectId.get(p.id);
        const reqSuffix = linkedReq ? ` · Req: ${humanize(linkedReq.status)}` : "";
        return `<option value="${escapeHTML(val)}">${escapeHTML(ownerLabel)}${escapeHTML(p.title)} (${escapeHTML(humanize(p.status))}${escapeHTML(reqSuffix)})</option>`;
      }).join("")}</optgroup>`
    );
  }

  if (selectedCustomerId && validValues.size === 0) {
    optionParts.push('<option value="" disabled>No bookings, accepted service requests, or projects for this customer yet</option>');
  }

  bookSelect.innerHTML = optionParts.join("");

  const normalizedPrev = validValues.has(prevBooking)
    ? prevBooking
    : (!prevBooking.includes(":") && validValues.has(`booking:${prevBooking}`) ? `booking:${prevBooking}` : "");

  if (normalizedPrev) {
    bookSelect.value = normalizedPrev;
  }

  const currentTarget = resolveSelectedPaymentTarget();
  const totalInput = document.getElementById("pr-total-inr");
  if (currentTarget?.totalQuotedPaise && totalInput && !totalInput.value) {
    totalInput.value = Math.round(currentTarget.totalQuotedPaise / 100);
  }
  updatePaymentRequestPreviewMetrics();
}

function renderBookings() {
  const warning = document.getElementById("bookings-schema-warning");
  const countBadge = document.getElementById("admin-bookings-count");
  const table = document.getElementById("bookings-table");
  if (warning) warning.hidden = !state.bookingsSchemaPending;

  const activeBookings = state.bookings.filter((b) => !["completed", "cancelled", "refunded"].includes(b.order_status));
  if (countBadge) {
    countBadge.textContent = String(activeBookings.length);
    countBadge.hidden = activeBookings.length === 0;
  }
  if (!table) return;
  if (state.bookingsSchemaPending) {
    table.innerHTML = noRows("Booking system migration is pending.", 8);
    return;
  }

  const payFilter = document.getElementById("booking-payment-filter")?.value || "";
  const orderFilter = document.getElementById("booking-order-filter")?.value || "";
  const rows = state.bookings.filter((b) => {
    const matchesPay = !payFilter || b.payment_status === payFilter;
    const matchesOrder = !orderFilter || b.order_status === orderFilter;
    return matchesPay && matchesOrder && matchesSearch(
      b.booking_code, b.client_name, b.client_email, b.project_title, b.service_type, b.whatsapp_number
    );
  });

  table.innerHTML = rows.length
    ? rows.map((b) => {
      const quoted = b.total_quoted_paise;
      const paid = Number(b.amount_paid_paise || 0);
      const rem = quoted ? Math.max(0, quoted - paid) : null;
      return `
      <tr>
        <td><strong>${escapeHTML(b.booking_code)}</strong><small class="table-subtext">${escapeHTML(formatDate(b.created_at))}</small></td>
        <td><strong>${escapeHTML(b.client_name)}</strong><small class="table-subtext">${escapeHTML(b.client_email)}</small></td>
        <td><strong>${escapeHTML(b.project_title)}</strong><small class="table-subtext">${escapeHTML(b.service_type)}</small></td>
        <td>
          <strong>${escapeHTML(formatInrPaise(quoted))}</strong>
          <small class="table-subtext">Paid: ${escapeHTML(formatInrPaise(paid, "INR 0.00"))} ${rem !== null ? `· Bal: ${escapeHTML(formatInrPaise(rem))}` : ""}</small>
        </td>
        <td>${statusBadge(b.payment_status)}</td>
        <td>${statusBadge(b.order_status)}</td>
        <td>
          <small class="table-subtext">Pref: ${escapeHTML(b.preferred_deadline ? formatDate(b.preferred_deadline) : "Flexible")}</small>
          <small class="table-subtext">Exp: ${escapeHTML(b.expected_delivery_date ? formatDate(b.expected_delivery_date) : "Unset")}</small>
        </td>
        <td class="table-actions">
          <button class="text-button" type="button" data-action="manage-booking" data-id="${escapeHTML(b.id)}">Manage</button>
          <button class="text-button" type="button" data-action="quote-booking" data-id="${escapeHTML(b.id)}">Send Quote</button>
        </td>
      </tr>`;
    }).join("")
    : noRows("No project requests match these filters.", 8);
}

function renderPaymentRequests() {
  const warning = document.getElementById("pr-schema-warning");
  const table = document.getElementById("payment-requests-table");
  const prBadge = document.getElementById("admin-pr-count");
  if (warning) warning.hidden = !state.bookingsSchemaPending;

  const openPrCount = state.paymentRequests.filter((r) => ["sent", "accepted", "failed"].includes(r.status)).length;
  if (prBadge) {
    prBadge.textContent = String(openPrCount);
    prBadge.hidden = openPrCount === 0;
  }

  populatePaymentRequestSelectors();
  if (!table) return;
  if (state.bookingsSchemaPending) {
    table.innerHTML = noRows("Payment requests table migration is pending.", 7);
    return;
  }

  const bookingsById = new Map(state.bookings.map((b) => [b.id, b]));
  const rows = state.paymentRequests.filter((r) => {
    const b = bookingsById.get(r.booking_id);
    return matchesSearch(r.request_code, b?.booking_code, b?.client_name, b?.client_email, b?.project_title, r.instructions);
  });

  table.innerHTML = rows.length
    ? rows.map((r) => {
      const b = bookingsById.get(r.booking_id);
      return `
        <tr>
          <td><strong>${escapeHTML(r.request_code)}</strong><small class="table-subtext">${escapeHTML(b?.booking_code || "—")} · ${escapeHTML(b?.project_title || "Project")}</small></td>
          <td><strong>${escapeHTML(b?.client_name || "Client")}</strong><small class="table-subtext">${escapeHTML(b?.client_email || "")}</small></td>
          <td><strong>${escapeHTML(formatInrPaise(r.payable_amount_paise))}</strong><small class="table-subtext">Total: ${escapeHTML(formatInrPaise(r.total_project_paise))}</small></td>
          <td>${escapeHTML(formatInrPaise(r.remaining_balance_paise))}</td>
          <td><strong>${escapeHTML(getPaymentTypeLabel(r))}</strong><small class="table-subtext">Exp: ${escapeHTML(formatDateTime(r.expires_at))}</small></td>
          <td>${statusBadge(r.status)}<small class="table-subtext">Client: ${escapeHTML(humanize(r.client_decision))}</small></td>
          <td>${statusBadge(r.email_status)}</td>
        </tr>`;
    }).join("")
    : noRows("No payment requests sent yet.", 7);
}

function renderPaymentHistory() {
  const table = document.getElementById("payment-history-table");
  if (!table) return;
  if (state.bookingsSchemaPending) {
    table.innerHTML = noRows("Payment history table migration is pending.", 10);
    return;
  }

  const statusFilter = document.getElementById("payment-history-status-filter")?.value || "";
  const receiptFilter = document.getElementById("payment-history-receipt-filter")?.value || "";
  const bookingsById = new Map(state.bookings.map((b) => [b.id, b]));
  const requestsById = new Map(state.paymentRequests.map((r) => [r.id, r]));

  const rows = state.paymentHistory.filter((p) => {
    const b = bookingsById.get(p.booking_id);
    const pr = requestsById.get(p.payment_request_id);
    const matchesStatus = !statusFilter || p.status === statusFilter;
    const matchesReceipt = !receiptFilter || p.receipt_email_status === receiptFilter;
    return matchesStatus && matchesReceipt && matchesSearch(
      b?.client_name, b?.client_email, b?.booking_code, b?.project_title,
      pr?.request_code, p.gateway_payment_id, p.gateway_order_id, p.razorpay_payment_id, p.razorpay_order_id
    );
  });

  table.innerHTML = rows.length
    ? rows.map((p) => {
      const b = bookingsById.get(p.booking_id);
      const totalQuoted = p.total_project_paise ?? b?.total_quoted_paise;
      const remBalance = p.remaining_balance_after_paise;
      const payId = p.gateway_payment_id || p.razorpay_payment_id;
      const orderId = p.gateway_order_id || p.razorpay_order_id;
      const canResend = ["captured", "partially_refunded"].includes(p.status) && Boolean(payId);
      return `
        <tr>
          <td><strong>${escapeHTML(b?.client_name || "Client")}</strong><small class="table-subtext">${escapeHTML(b?.client_email || "")}</small></td>
          <td><strong>${escapeHTML(b?.project_title || "Project")}</strong><small class="table-subtext">${escapeHTML(b?.booking_code || "—")}</small></td>
          <td>${escapeHTML(formatInrPaise(totalQuoted))}</td>
          <td><strong>${escapeHTML(formatInrPaise(p.amount_paise))}</strong>${p.discount_paise > 0 && p.coupon_code ? `<small class="discount-text">Coupon ${escapeHTML(p.coupon_code)} (-${escapeHTML(formatInrPaise(p.discount_paise))})</small>` : ""}</td>
          <td>${escapeHTML(remBalance !== null && remBalance !== undefined ? formatInrPaise(remBalance) : "—")}</td>
          <td><small class="mono-id">${escapeHTML(payId || "Pending")}</small></td>
          <td><small class="mono-id">${escapeHTML(orderId || "—")}</small></td>
          <td>${escapeHTML(formatDateTime(p.created_at))}</td>
          <td>${statusBadge(p.status)}${p.failure_reason ? `<small class="table-subtext">${escapeHTML(p.failure_reason)}</small>` : ""}</td>
          <td>
            ${statusBadge(p.receipt_email_status)}
            ${canResend ? `<button class="text-button" type="button" data-action="resend-receipt" data-id="${escapeHTML(p.id)}" data-booking="${escapeHTML(p.booking_id)}">Resend</button>` : ""}
          </td>
        </tr>`;
    }).join("")
    : noRows("No payment transactions match these filters.", 10);
}

function renderFeedbackModeration() {
  const warning = document.getElementById("feedback-schema-warning");
  const countBadge = document.getElementById("admin-feedback-count");
  const table = document.getElementById("feedback-moderation-table");
  if (warning) warning.hidden = !state.feedbackSchemaPending;

  const pendingCount = state.feedback.filter((f) => f.status === "pending").length;
  if (countBadge) {
    countBadge.textContent = String(pendingCount);
    countBadge.hidden = pendingCount === 0;
  }
  if (!table) return;
  if (state.feedbackSchemaPending) {
    table.innerHTML = noRows("Client feedback table migration is pending.", 7);
    return;
  }

  const filterStatus = document.getElementById("feedback-status-filter")?.value || "";
  const clientsById = new Map(state.clients.map((c) => [c.id, c]));
  const rows = state.feedback.filter((item) => {
    const profile = clientsById.get(item.customer_id);
    const matchesStatus = !filterStatus || item.status === filterStatus;
    return matchesStatus && matchesSearch(
      item.display_name, item.category, item.message, profile?.full_name, profile?.email
    );
  });

  table.innerHTML = rows.length
    ? rows.map((item) => {
      const profile = clientsById.get(item.customer_id);
      const starsText = "★".repeat(Math.min(5, Math.max(1, Number(item.rating) || 5)));
      return `
        <tr>
          <td><strong>${escapeHTML(profile?.full_name || "Verified Account")}</strong><small class="table-subtext">${escapeHTML(profile?.email || item.customer_id)}</small></td>
          <td><strong>${escapeHTML(item.display_name)}</strong><small class="table-subtext">${escapeHTML(item.category)}</small></td>
          <td><span style="color:var(--portal-gold);letter-spacing:1px;">${starsText}</span> <small>(${Number(item.rating)}/5)</small></td>
          <td style="max-width:340px;">${escapeHTML(item.message)}${item.moderation_note ? `<small class="table-subtext">Note: ${escapeHTML(item.moderation_note)}</small>` : ""}</td>
          <td>${escapeHTML(formatDateTime(item.created_at))}</td>
          <td>${statusBadge(item.status)}</td>
          <td class="table-actions">
            ${item.status !== "approved" ? `<button class="text-button" type="button" data-action="approve-feedback" data-id="${escapeHTML(item.id)}">Approve</button>` : ""}
            ${item.status !== "rejected" ? `<button class="text-button danger-text" type="button" data-action="reject-feedback" data-id="${escapeHTML(item.id)}">Reject</button>` : ""}
            <button class="text-button danger-text" type="button" data-action="delete-feedback" data-id="${escapeHTML(item.id)}">Delete</button>
          </td>
        </tr>`;
    }).join("")
    : noRows("No feedback entries match this filter.", 7);
}

async function moderateFeedback(feedbackId, nextStatus) {
  const item = state.feedback.find((f) => f.id === feedbackId);
  if (!item) return;
  let note = "";
  if (nextStatus === "rejected") {
    note = window.prompt("Optional moderation note (internal, hidden from public):", item.moderation_note || "") ?? "";
  }
  const { error } = await state.client
    .from("client_feedback")
    .update({
      status: nextStatus,
      moderation_note: note.trim().slice(0, 500),
      moderated_by: state.user.id,
      moderated_at: new Date().toISOString()
    })
    .eq("id", feedbackId);
  if (error) {
    showNotice(error.message || "Could not update feedback status.", "error");
    return;
  }
  showNotice(`Feedback marked ${nextStatus}.`);
  await loadData();
}

async function deleteFeedbackItem(feedbackId) {
  const item = state.feedback.find((f) => f.id === feedbackId);
  if (!item) return;
  if (!window.confirm(`Permanently delete feedback from "${item.display_name}"?`)) return;
  const { error } = await state.client.from("client_feedback").delete().eq("id", feedbackId);
  if (error) {
    showNotice(error.message || "Could not delete feedback.", "error");
    return;
  }
  showNotice("Feedback entry removed.");
  await loadData();
}

function renderAll() {
  renderOverview();
  renderBookings();
  renderPaymentRequests();
  renderPaymentHistory();
  renderClients();
  renderProjects();
  renderRequests();
  renderRevisions();
  renderPortfolio();
  renderFeedbackModeration();
  renderNotifications();
  renderBroadcastTargets();
  renderExternalContacts();
  renderCommunicationHistory();
  renderCoupons();
}

async function loadProfileRowsWithSchemaFallback() {
  const fullSelect = "id, full_name, email, country_code, mobile_number, date_of_birth, avatar_path, role, account_status, blocked_at, block_reason, deleted_at, deletion_reason, created_at, updated_at";
  const primary = await state.client.from("profiles")
    .select(fullSelect)
    .eq("role", "customer")
    .order("created_at", { ascending: false });
  if (!primary.error) return primary;

  if (["42703", "PGRST204"].includes(primary.error.code)) {
    return state.client.from("profiles")
      .select("id, full_name, email, role, created_at")
      .eq("role", "customer")
      .order("created_at", { ascending: false });
  }
  return primary;
}

async function loadProjectRowsWithSchemaFallback() {
  const fullSelect = "id, client_id, title, description, service_type, status, progress, due_date, source_service_request_id, source_booking_id, source_payment_request_id, created_at, updated_at";
  const primary = await state.client.from("projects")
    .select(fullSelect)
    .order("created_at", { ascending: false });
  if (!primary.error) return primary;

  if (["42703", "PGRST204"].includes(primary.error.code)) {
    return state.client.from("projects")
      .select("id, client_id, title, description, status, progress, due_date, created_at, updated_at")
      .order("created_at", { ascending: false });
  }
  return primary;
}

async function loadData() {
  const results = await Promise.all([
    loadProfileRowsWithSchemaFallback(),
    loadProjectRowsWithSchemaFallback(),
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

  const [portfolioResult, portfolioAccessResult] = await Promise.all([
    state.client.from("portfolio_items")
      .select("id, title, category, description, created_for, storage_path, published, visibility, display_order, created_at, updated_at")
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: false }),
    state.client.from("portfolio_client_access")
      .select("id, portfolio_item_id, client_id, created_at")
  ]);
  if (portfolioResult.error && ["42703", "PGRST204"].includes(portfolioResult.error.code)) {
    state.portfolio = [];
    state.portfolioClientAccess = [];
    state.portfolioSchemaPending = true;
  } else {
    if (portfolioResult.error) throw portfolioResult.error;
    state.portfolio = portfolioResult.data || [];
    state.portfolioClientAccess = portfolioAccessResult.error ? [] : (portfolioAccessResult.data || []);
    state.portfolioSchemaPending = false;
  }

  const [bookingsRes, prRes, phRes] = await Promise.all([
    state.client.from("bookings").select("*").order("created_at", { ascending: false }).limit(250),
    state.client.from("payment_requests").select("*").order("created_at", { ascending: false }).limit(250),
    state.client.from("booking_payments").select("*").order("created_at", { ascending: false }).limit(300)
  ]);

  if (bookingsRes.error && ["42P01", "PGRST205"].includes(bookingsRes.error.code)) {
    state.bookings = [];
    state.paymentRequests = [];
    state.paymentHistory = [];
    state.bookingsSchemaPending = true;
  } else if (bookingsRes.error) {
    throw bookingsRes.error;
  } else {
    state.bookings = bookingsRes.data || [];
    state.paymentRequests = prRes.error ? [] : (prRes.data || []);
    state.paymentHistory = phRes.error ? [] : (phRes.data || []);
    state.bookingsSchemaPending = false;
  }

  const fbRes = await state.client
    .from("client_feedback")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(250);
  if (fbRes.error && ["42P01", "PGRST205"].includes(fbRes.error.code)) {
    state.feedback = [];
    state.feedbackSchemaPending = true;
  } else if (fbRes.error) {
    throw fbRes.error;
  } else {
    state.feedback = fbRes.data || [];
    state.feedbackSchemaPending = false;
  }

  const extRes = await state.client
    .from("external_contacts")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(500);
  if (extRes.error && ["42P01", "PGRST205"].includes(extRes.error.code)) {
    state.externalContacts = [];
    state.externalContactsSchemaPending = true;
  } else if (extRes.error) {
    console.warn("Could not load external contacts.", { code: extRes.error.code });
    state.externalContacts = [];
  } else {
    state.externalContacts = extRes.data || [];
    state.externalContactsSchemaPending = false;
  }

  renderAll();
  void loadUserDirectory({ page: state.userPagination?.page || 1, quiet: true });
  void loadCoupons({ quiet: true });
  void loadCommunicationHistory({ quiet: true });
}

function switchView(viewName) {
  if (!pageTitles[viewName]) return;
  if (viewName === "clients") {
    void loadUserDirectory({ page: state.userPagination?.page || 1, quiet: true });
  } else if (viewName === "coupons") {
    void loadCoupons({ quiet: true });
  } else if (viewName === "broadcasts") {
    void loadCommunicationHistory({ quiet: true });
  }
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

async function callAdminEdgeAction(fnName, payload) {
  const token = await ensureValidUploadAccessToken();
  const publishableKey = window.PRIYATAM_SUPABASE_CONFIG?.publishableKey;
  if (!publishableKey) throw new Error("Missing configuration.");
  const res = await fetch(`https://fsigcsdmaerpvyqyszwx.supabase.co/functions/v1/${fnName}`, {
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
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) throw new Error(body?.error || `Operation failed (${res.status}).`);
  return body;
}

function validateAndBuildPaymentRequestPayload() {
  const feedback = document.getElementById("pr-form-feedback");
  const calc = computePaymentRequestBreakdown();
  if (!calc.target || !calc.booking) {
    setFeedback(feedback, "Select a customer and their project, booking, or accepted service request.", "error");
    return null;
  }
  if (!Number.isInteger(calc.totalPaise) || calc.totalPaise < 100) {
    setFeedback(feedback, "Enter a valid total project amount in INR (whole number).", "error");
    return null;
  }
  if (!Number.isInteger(calc.payablePaise) || calc.payablePaise < 100) {
    setFeedback(feedback, "Amount payable now must be at least INR 1.00.", "error");
    return null;
  }
  const expiresRaw = document.getElementById("pr-expires-at")?.value || "";
  const expiresDate = new Date(expiresRaw);
  if (Number.isNaN(expiresDate.getTime()) || expiresDate.getTime() <= Date.now()) {
    setFeedback(feedback, "Select a future quotation expiration date and time.", "error");
    return null;
  }
  const instructions = (document.getElementById("pr-instructions")?.value || "").trim();
  const targetRef = calc.target.kind === "booking"
    ? { booking_id: calc.target.bookingId }
    : {
      source_type: calc.target.sourceType,
      source_id: calc.target.sourceId,
      customer_id: calc.target.clientId
    };
  return {
    target: calc.target,
    booking: calc.booking,
    calc,
    payload: {
      action: "send_payment_request",
      ...targetRef,
      total_project_paise: calc.totalPaise,
      payment_type: calc.paymentType,
      advance_percentage: calc.advancePct,
      payable_amount_paise: calc.payablePaise,
      instructions: instructions || null,
      expires_at: expiresDate.toISOString()
    }
  };
}

function previewPaymentRequest() {
  setFeedback(document.getElementById("pr-form-feedback"), "");
  const built = validateAndBuildPaymentRequestPayload();
  if (!built) return;
  const { booking, calc, payload } = built;
  const expiresText = formatDateTime(payload.expires_at);
  const previewType = calc.paymentType === "advance"
    ? `Advance Payment${calc.advancePct ? ` (${calc.advancePct}%)` : ""}`
    : calc.paymentType === "balance"
      ? "Remaining Balance"
      : "Full Payment";

  const container = document.getElementById("pr-preview-content");
  if (container) {
    container.innerHTML = `
      <div class="preview-email-box">
        <span class="eyebrow">IN-APP NOTIFICATION PREVIEW (FOR ${escapeHTML(booking.client_name)})</span>
        <h4>Payment request — ${escapeHTML(booking.project_title)}</h4>
        <p>Custom quotation: Total ${escapeHTML(formatInrPaise(calc.totalPaise))} | Payable Now: ${escapeHTML(formatInrPaise(calc.payablePaise))} | Remaining Balance: ${escapeHTML(formatInrPaise(calc.remainingAfterPaise))}. Open My Payments to review and pay.</p>
      </div>
      <div class="preview-email-box">
        <span class="eyebrow">EMAIL PREVIEW (FROM: Priyatam Edits &lt;notifications@priyatamedits.in&gt; TO: ${escapeHTML(booking.client_email)})</span>
        <h4>Subject: Payment Request — ${escapeHTML(booking.project_title)}</h4>
        <p><strong>Booking ID:</strong> ${escapeHTML(booking.booking_code)} &nbsp;|&nbsp; <strong>Type:</strong> ${escapeHTML(previewType)}</p>
        <p><strong>Total Quotation:</strong> ${escapeHTML(formatInrPaise(calc.totalPaise))} &nbsp;|&nbsp; <strong>Payable Now:</strong> <span class="gold-amount">${escapeHTML(formatInrPaise(calc.payablePaise))}</span> &nbsp;|&nbsp; <strong>Remaining Balance:</strong> ${escapeHTML(formatInrPaise(calc.remainingAfterPaise))}</p>
        <p><strong>Expires:</strong> ${escapeHTML(expiresText)}</p>
        ${payload.instructions ? `<p><strong>Studio Instructions:</strong> ${escapeHTML(payload.instructions)}</p>` : ""}
        <p><span class="button button-primary" style="display:inline-flex;pointer-events:none;">Pay Now (Secure Dashboard Link) →</span></p>
      </div>`;
  }
  showDialog(document.getElementById("pr-preview-dialog"));
}

async function sendPaymentRequestSubmit() {
  const feedback = document.getElementById("pr-form-feedback");
  const built = validateAndBuildPaymentRequestPayload();
  if (!built) return;
  const submitBtn = document.getElementById("pr-send-btn");
  const confirmBtn = document.getElementById("pr-preview-confirm-send");
  if (submitBtn) submitBtn.disabled = true;
  if (confirmBtn) confirmBtn.disabled = true;
  setFeedback(feedback, "Saving custom quotation & sending client notification + email…");

  try {
    const res = await callAdminEdgeAction("booking-admin-action", built.payload);
    closeDialog(document.getElementById("pr-preview-dialog"));
    const emailMsg = res.email_status === "sent"
      ? "In-app notification & email sent to customer."
      : "In-app notification saved (email delivery skipped or pending Resend config).";
    setFeedback(feedback, `Payment request ${res.payment_request?.request_code || ""} created. ${emailMsg}`, "success");
    showNotice(`Payment request ${res.payment_request?.request_code || ""} dispatched.`);
    document.getElementById("pr-instructions").value = "";
    document.getElementById("pr-advance-value").value = "";
    await loadData();
    if (res.booking_id) {
      populatePaymentRequestSelectors(res.booking_id);
    }
  } catch (err) {
    setFeedback(feedback, err?.message || "Could not send payment request.", "error");
  } finally {
    if (submitBtn) submitBtn.disabled = false;
    if (confirmBtn) confirmBtn.disabled = false;
  }
}

async function resendPaymentReceipt(button) {
  const paymentId = button.dataset.id;
  const bookingId = button.dataset.booking;
  if (!paymentId || !bookingId) return;
  button.disabled = true;
  try {
    const res = await callAdminEdgeAction("booking-admin-action", {
      action: "resend_receipt",
      booking_id: bookingId,
      payment_id: paymentId
    });
    showNotice(res.ok ? "Payment receipt email re-sent." : "Receipt email delivery failed.");
    await loadData();
  } catch (err) {
    showNotice(err?.message || "Could not resend receipt.", "error");
  } finally {
    button.disabled = false;
  }
}

function openCreatePaymentRequestForBooking(bookingId) {
  closeDialog(document.getElementById("booking-manage-dialog"));
  switchView("payment-requests");
  populatePaymentRequestSelectors(bookingId);
  const booking = state.bookings.find((b) => b.id === bookingId);
  const totalInput = document.getElementById("pr-total-inr");
  const typeSelect = document.getElementById("pr-payment-type");
  if (booking && totalInput) {
    totalInput.value = booking.total_quoted_paise ? Math.round(booking.total_quoted_paise / 100) : "";
    if (typeSelect && Number(booking.amount_paid_paise || 0) > 0 && booking.total_quoted_paise) {
      typeSelect.value = "balance";
    } else if (typeSelect) {
      typeSelect.value = "full";
    }
  }
  updatePaymentRequestPreviewMetrics();
}

function openCreatePaymentRequestForProject(projectId) {
  closeDialog(document.getElementById("client-profile-dialog"));
  const proj = projectById(projectId);
  if (!proj) return;
  const linkedBooking = state.bookings.find((b) => b.project_id === proj.id);
  if (linkedBooking) {
    openCreatePaymentRequestForBooking(linkedBooking.id);
    return;
  }
  switchView("payment-requests");
  populatePaymentRequestSelectors({ sourceType: "project", sourceId: proj.id, clientId: proj.client_id });
  const totalInput = document.getElementById("pr-total-inr");
  const typeSelect = document.getElementById("pr-payment-type");
  if (totalInput) totalInput.value = "";
  if (typeSelect) typeSelect.value = "full";
  updatePaymentRequestPreviewMetrics();
}

function openCreatePaymentRequestForServiceRequest(requestId) {
  const req = state.requests.find((r) => r.id === requestId);
  if (!req) return;
  const linkedBooking = findLinkedBookingForRequest(req);
  if (linkedBooking) {
    openCreatePaymentRequestForBooking(linkedBooking.id);
    return;
  }
  if (req.project_id && projectById(req.project_id)) {
    openCreatePaymentRequestForProject(req.project_id);
    return;
  }
  switchView("payment-requests");
  populatePaymentRequestSelectors({ sourceType: "service_request", sourceId: req.id, clientId: req.client_id });
  const totalInput = document.getElementById("pr-total-inr");
  const typeSelect = document.getElementById("pr-payment-type");
  if (totalInput) totalInput.value = "";
  if (typeSelect) typeSelect.value = "full";
  updatePaymentRequestPreviewMetrics();
}

async function loadAdminBookingMessages(bookingId) {
  const list = document.getElementById("admin-booking-messages");
  if (!list) return;
  list.innerHTML = emptyState("Loading order conversation…");
  const { data, error } = await state.client
    .from("booking_messages")
    .select("id, sender_id, body, created_at")
    .eq("booking_id", bookingId)
    .order("created_at", { ascending: true });
  if (error) {
    list.innerHTML = emptyState("Could not load messages.");
    return;
  }
  list.innerHTML = data.length
    ? data.map((m) => `
      <article class="message-bubble ${m.sender_id === state.user.id ? "is-mine" : ""}">
        <p>${escapeHTML(m.body)}</p>
        <time>${m.sender_id === state.user.id ? "Priyatam Edits" : "Client"} · ${escapeHTML(formatDateTime(m.created_at))}</time>
      </article>`).join("")
    : emptyState("No messages on this order yet.");
  list.scrollTop = list.scrollHeight;
}

async function openBookingManageDialog(bookingId) {
  const booking = state.bookings.find((b) => b.id === bookingId);
  if (!booking) return;

  state.activeBookingId = booking.id;
  document.getElementById("booking-manage-code").textContent = `ORDER ${booking.booking_code}`;
  document.getElementById("booking-manage-title").textContent = `${booking.project_title}`;
  document.getElementById("manage-booking-id").value = booking.id;
  document.getElementById("manage-order-status").value = booking.order_status;
  document.getElementById("manage-delivery-date").value = booking.expected_delivery_date || "";
  const paidPaise = Number(booking.amount_paid_paise || 0);
  document.getElementById("manage-quote-readonly").value = booking.total_quoted_paise
    ? `${formatInrPaise(booking.total_quoted_paise)} (Paid: ${formatInrPaise(paidPaise, "INR 0.00")})`
    : "Custom Quote Pending";
  document.getElementById("manage-payment-status-readonly").value = humanize(booking.payment_status);
  document.getElementById("manage-admin-notes").value = "";
  document.getElementById("booking-deliverable-id").value = booking.id;
  document.getElementById("admin-booking-message-id").value = booking.id;
  document.getElementById("refund-booking-id").value = booking.id;
  setFeedback(document.getElementById("booking-update-feedback"), "");
  setFeedback(document.getElementById("booking-deliverable-feedback"), "");
  setFeedback(document.getElementById("admin-booking-message-feedback"), "");
  setFeedback(document.getElementById("booking-refund-feedback"), "");

  const summary = document.getElementById("booking-manage-summary");
  summary.innerHTML = '<div class="empty-state">Loading booking files &amp; transactions…</div>';
  showDialog(document.getElementById("booking-manage-dialog"));

  const [notesRes, delivRes, payRes] = await Promise.all([
    state.client.from("booking_admin_notes").select("notes").eq("booking_id", booking.id).maybeSingle(),
    state.client.from("booking_deliverables").select("id, file_name, storage_path, created_at").eq("booking_id", booking.id).order("created_at", { ascending: false }),
    state.client.from("booking_payments").select("*").eq("booking_id", booking.id).order("created_at", { ascending: false })
  ]);

  document.getElementById("manage-admin-notes").value = notesRes.data?.notes || "";

  const refList = Array.isArray(booking.reference_files) ? booking.reference_files : [];
  const signedRefs = await Promise.all(refList.map(async (ref) => {
    if (!ref?.storage_path) return "";
    const { data } = await state.client.storage.from("booking-files").createSignedUrl(ref.storage_path, 300);
    return data?.signedUrl
      ? `<li><a href="${escapeHTML(data.signedUrl)}" target="_blank" rel="noopener noreferrer">${escapeHTML(ref.file_name || "Reference")} ↗</a></li>`
      : `<li>${escapeHTML(ref.file_name || "Reference")}</li>`;
  }));

  const digits = String(booking.whatsapp_number || "").replace(/[^\d]/g, "");
  const waHref = digits ? `https://wa.me/${digits}` : "#";
  summary.innerHTML = `
    <div class="project-detail-block" style="margin-bottom:16px;">
      <p><strong>Client:</strong> ${escapeHTML(booking.client_name)} (${escapeHTML(booking.client_email)}) · <strong>WhatsApp:</strong> <a href="${escapeHTML(waHref)}" target="_blank" rel="noopener noreferrer">${escapeHTML(booking.whatsapp_number)} ↗</a></p>
      <p><strong>Service:</strong> ${escapeHTML(booking.service_type)} · <strong>Pref. Deadline:</strong> ${escapeHTML(formatDate(booking.preferred_deadline))}</p>
      <p>${escapeHTML(booking.project_description)}</p>
      ${booking.special_instructions ? `<p><strong>Instructions:</strong> ${escapeHTML(booking.special_instructions)}</p>` : ""}
      <h3>Client Reference Files</h3>
      ${signedRefs.filter(Boolean).length ? `<ul class="deliverable-list">${signedRefs.join("")}</ul>` : emptyState("No reference files uploaded.")}
    </div>`;

  const delivs = delivRes.data || [];
  const signedDelivLinks = await Promise.all(delivs.map(async (item) => {
    const { data } = await state.client.storage.from("booking-files").createSignedUrl(item.storage_path, 180);
    return `
      <div class="deliverable-row">
        <div>
          ${data?.signedUrl ? `<a href="${escapeHTML(data.signedUrl)}" target="_blank" rel="noopener noreferrer">${escapeHTML(item.file_name)} ↗</a>` : `<span>${escapeHTML(item.file_name)}</span>`}
          <small>Uploaded ${escapeHTML(formatDateTime(item.created_at))}</small>
        </div>
        <button class="text-button danger-text" type="button" data-action="delete-booking-deliverable" data-id="${escapeHTML(item.id)}" data-path="${escapeHTML(item.storage_path)}">Delete</button>
      </div>`;
  }));
  document.getElementById("booking-deliverables-list").innerHTML = signedDelivLinks.length
    ? signedDelivLinks.join("")
    : emptyState("No final deliverables uploaded for this order.");

  const payments = payRes.data || [];
  document.getElementById("admin-booking-payments").innerHTML = payments.length
    ? payments.map((p) => `
      <article class="stack-item">
        <div class="stack-item-title">
          <span>${escapeHTML(formatInrPaise(p.amount_paise))} · ${escapeHTML(humanize(p.status))}</span>
          <small>${escapeHTML(formatDateTime(p.created_at))}</small>
        </div>
        <small>Order: ${escapeHTML(p.gateway_order_id || p.razorpay_order_id || "—")} · Payment: ${escapeHTML(p.gateway_payment_id || p.razorpay_payment_id || "Pending")} ${p.method ? `· ${escapeHTML(p.method.toUpperCase())}` : ""} ${(p.gateway_refund_id || p.razorpay_refund_id) ? `· Refund: ${escapeHTML(p.gateway_refund_id || p.razorpay_refund_id)}` : ""}</small>
        ${p.failure_reason ? `<small style="color:var(--portal-red);">${escapeHTML(p.failure_reason)}</small>` : ""}
      </article>`).join("")
    : emptyState("No payment transactions yet.");

  const capturedPay = payments.find((p) => p.status === "captured");
  const refundForm = document.getElementById("booking-refund-form");
  refundForm.hidden = !capturedPay;
  if (capturedPay) {
    document.getElementById("refund-amount-inr").value = Math.round(capturedPay.amount_paise / 100);
    document.getElementById("refund-amount-inr").max = Math.round(capturedPay.amount_paise / 100);
    document.getElementById("refund-reason").value = "";
    document.getElementById("refund-confirm-check").checked = false;
  }

  await loadAdminBookingMessages(booking.id);
}

async function saveBookingUpdate(event) {
  event.preventDefault();
  const bookingId = document.getElementById("manage-booking-id").value;
  const booking = state.bookings.find((b) => b.id === bookingId);
  if (!booking) return;

  const feedback = document.getElementById("booking-update-feedback");
  const submit = event.currentTarget.querySelector('button[type="submit"]');
  const orderStatus = document.getElementById("manage-order-status").value;
  const deliveryDate = document.getElementById("manage-delivery-date").value || null;
  const notes = document.getElementById("manage-admin-notes").value;
  const sendEmail = document.getElementById("manage-send-email").checked;

  const updatePayload = {
    order_status: orderStatus,
    expected_delivery_date: deliveryDate
  };

  submit.disabled = true;
  setFeedback(feedback, "Saving order update…");

  const [{ error: updErr }, { error: noteErr }] = await Promise.all([
    state.client.from("bookings").update(updatePayload).eq("id", booking.id),
    state.client.from("booking_admin_notes").upsert({
      booking_id: booking.id,
      notes,
      updated_by: state.user.id
    })
  ]);

  if (updErr || noteErr) {
    submit.disabled = false;
    setFeedback(feedback, updErr?.message || noteErr?.message || "Could not update order.", "error");
    return;
  }

  if (booking.project_id) {
    const mappedProjectStatus = orderStatus === "completed"
      ? "completed"
      : (orderStatus === "review" || orderStatus === "revision_requested"
        ? "review"
        : (orderStatus === "in_progress" || orderStatus === "order_confirmed"
          ? "in_progress"
          : null));
    const projUpdates = {};
    if (mappedProjectStatus) projUpdates.status = mappedProjectStatus;
    if (mappedProjectStatus === "completed") projUpdates.progress = 100;
    if (deliveryDate) projUpdates.due_date = deliveryDate;
    if (Object.keys(projUpdates).length > 0) {
      await state.client.from("projects").update(projUpdates).eq("id", booking.project_id);
    }
  }

  if (sendEmail) {
    const eventMap = {
      order_confirmed: "order_confirmed",
      in_progress: "work_started",
      completed: "project_completed"
    };
    const mappedEvent = eventMap[orderStatus];
    if (mappedEvent) {
      try {
        await callAdminEdgeAction("booking-admin-action", {
          action: "notify_booking_event",
          booking_id: booking.id,
          event: mappedEvent,
          event_nonce: `${orderStatus}:${Date.now()}`
        });
      } catch {
        // DB update already succeeded
      }
    }
  }

  submit.disabled = false;
  setFeedback(feedback, "Order updated.", "success");
  showNotice(`Updated order ${booking.booking_code}.`);
  await loadData();
  await openBookingManageDialog(booking.id);
}

async function uploadBookingDeliverable(event) {
  event.preventDefault();
  const bookingId = document.getElementById("booking-deliverable-id").value;
  const booking = state.bookings.find((b) => b.id === bookingId);
  const input = document.getElementById("booking-deliverable-file");
  const feedback = document.getElementById("booking-deliverable-feedback");
  const submit = event.currentTarget.querySelector('button[type="submit"]');
  const file = input.files?.[0];
  if (!booking || !file) return;
  if (file.type && !allowedFileTypes.has(file.type)) {
    setFeedback(feedback, "Unsupported file type.", "error");
    return;
  }
  if (file.size > 1073741824) {
    setFeedback(feedback, "File exceeds 1 GB limit.", "error");
    return;
  }

  submit.disabled = true;
  setFeedback(feedback, "Uploading private deliverable…");
  try {
    const token = await ensureValidUploadAccessToken();
    const safeName = file.name.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 90) || "deliverable";
    const storagePath = `deliverables/${booking.client_id}/${booking.id}/${Date.now()}-${safeName}`;

    if (file.size > portfolioSimpleUploadLimit) {
      const endpoint = "https://fsigcsdmaerpvyqyszwx.supabase.co/storage/v1/upload/resumable";
      const pubKey = window.PRIYATAM_SUPABASE_CONFIG?.publishableKey || "";
      const meta = [
        `bucketName ${btoa("booking-files")}`,
        `objectName ${btoa(storagePath)}`,
        `contentType ${btoa(file.type || "application/octet-stream")}`
      ].join(",");
      const initRes = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`,
          "apikey": pubKey,
          "Tus-Resumable": "1.0.0",
          "Upload-Length": String(file.size),
          "Upload-Metadata": meta
        }
      });
      if (!initRes.ok) throw new Error(`Upload init failed (${initRes.status}).`);
      const uploadUrl = new URL(initRes.headers.get("Location"), "https://fsigcsdmaerpvyqyszwx.supabase.co").href;
      let offset = 0;
      while (offset < file.size) {
        const chunk = file.slice(offset, offset + portfolioTusChunkSize);
        const patchRes = await fetch(uploadUrl, {
          method: "PATCH",
          headers: {
            "Authorization": `Bearer ${token}`,
            "apikey": pubKey,
            "Tus-Resumable": "1.0.0",
            "Upload-Offset": String(offset),
            "Content-Type": "application/offset+octet-stream"
          },
          body: chunk
        });
        if (!patchRes.ok) throw new Error(`Chunk failed (${patchRes.status}).`);
        const nextOffset = Number(patchRes.headers.get("Upload-Offset"));
        offset = Number.isFinite(nextOffset) && nextOffset > offset ? nextOffset : offset + chunk.size;
      }
    } else {
      const { error } = await state.client.storage
        .from("booking-files")
        .upload(storagePath, file, { contentType: file.type || "application/octet-stream", upsert: false });
      if (error) throw error;
    }

    const { error: rowErr } = await state.client.from("booking_deliverables").insert({
      booking_id: booking.id,
      file_name: file.name,
      storage_path: storagePath,
      created_by: state.user.id
    });
    if (rowErr) throw rowErr;

    try {
      await callAdminEdgeAction("booking-admin-action", {
        action: "notify_booking_event",
        booking_id: booking.id,
        event: "deliverables_available",
        detail: file.name,
        event_nonce: `${Date.now()}`
      });
    } catch {
      // non-fatal
    }

    input.value = "";
    setFeedback(feedback, "Deliverable uploaded and customer notified.", "success");
    await openBookingManageDialog(booking.id);
  } catch (err) {
    setFeedback(feedback, err?.message || "Upload failed.", "error");
  } finally {
    submit.disabled = false;
  }
}

async function deleteBookingDeliverable(button) {
  const id = button.dataset.id;
  const path = button.dataset.path;
  if (!id || !path || !state.activeBookingId) return;
  await state.client.storage.from("booking-files").remove([path]);
  await state.client.from("booking_deliverables").delete().eq("id", id);
  showNotice("Booking deliverable removed.");
  await openBookingManageDialog(state.activeBookingId);
}

async function sendAdminBookingMessage(event) {
  event.preventDefault();
  const bookingId = document.getElementById("admin-booking-message-id").value;
  const body = document.getElementById("admin-booking-message-body").value.trim();
  const feedback = document.getElementById("admin-booking-message-feedback");
  const submit = event.currentTarget.querySelector('button[type="submit"]');
  if (!bookingId || !body) return;
  submit.disabled = true;
  const { error } = await state.client.from("booking_messages").insert({
    booking_id: bookingId,
    sender_id: state.user.id,
    body
  });
  submit.disabled = false;
  if (error) {
    setFeedback(feedback, "Could not send message.", "error");
    return;
  }
  document.getElementById("admin-booking-message-body").value = "";
  setFeedback(feedback, "Message sent to customer.", "success");
  await loadAdminBookingMessages(bookingId);
}

async function processBookingRefund(event) {
  event.preventDefault();
  const bookingId = document.getElementById("refund-booking-id").value;
  const amountInr = Number(document.getElementById("refund-amount-inr").value);
  const reason = document.getElementById("refund-reason").value.trim();
  const confirmed = document.getElementById("refund-confirm-check").checked;
  const feedback = document.getElementById("booking-refund-feedback");
  const submit = event.currentTarget.querySelector('button[type="submit"]');

  if (!confirmed || !Number.isInteger(amountInr) || amountInr < 1 || !reason) {
    setFeedback(feedback, "Confirm refund, valid whole INR amount, and reason.", "error");
    return;
  }

  submit.disabled = true;
  setFeedback(feedback, "Processing secure server-side Cashfree refund…");
  try {
    const res = await callAdminEdgeAction("booking-admin-action", {
      action: "refund",
      booking_id: bookingId,
      amount_paise: amountInr * 100,
      reason,
      confirmed: true
    });
    setFeedback(feedback, `Refund processed (${res.refund_id}).`, "success");
    showNotice("Cashfree refund issued.");
    await loadData();
    await openBookingManageDialog(bookingId);
  } catch (err) {
    setFeedback(feedback, err?.message || "Refund failed.", "error");
  } finally {
    submit.disabled = false;
  }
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
  portfolioSelectedClientIds = new Set(
    item?.id ? assignedClientsForPortfolioItem(item.id).map((client) => client.id) : []
  );
  const clientSearch = document.getElementById("portfolio-client-search");
  if (clientSearch) clientSearch.value = "";
  renderPortfolioClientSelector();
  syncPortfolioClientAccessVisibility();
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
  const nextStatus = select.value;
  const { error } = await state.client.from("service_requests")
    .update({ status: nextStatus })
    .eq("id", id);
  if (error) throw error;
  showNotice(
    ["accepted", "in_progress"].includes(nextStatus)
      ? "Request updated and linked to customer's Projects."
      : "Request status updated."
  );
  await loadData();
}

function resolveDirectoryUser(id) {
  return state.userDirectory.find((u) => u.id === id) || clientById(id);
}

function openClientProfile(id) {
  const client = resolveDirectoryUser(id);
  if (!client) return;
  state.selectedClientProfileId = client.id;
  const status = client.account_status || "active";

  document.getElementById("client-profile-title").textContent = client.full_name || "Client profile";
  document.getElementById("client-profile-name").textContent = client.full_name || "Not provided";
  document.getElementById("client-profile-email").textContent = client.email || "Not provided";
  const mobileEl = document.getElementById("client-profile-mobile");
  if (mobileEl) mobileEl.textContent = formatClientMobile(client);
  const dobEl = document.getElementById("client-profile-dob");
  if (dobEl) {
    dobEl.textContent = client.date_of_birth
      ? formatDate(client.date_of_birth, { year: "numeric", month: "long", day: "numeric" })
      : "Not provided";
  }
  document.getElementById("client-profile-role").textContent = humanize(client.role);
  const statusEl = document.getElementById("client-profile-status");
  if (statusEl) statusEl.textContent = formatAccountStatusLabel(status);
  const statusBadgeEl = document.getElementById("client-profile-status-badge");
  if (statusBadgeEl) statusBadgeEl.innerHTML = accountStatusBadge(status);
  document.getElementById("client-profile-created").textContent = formatDate(client.created_at);

  const noteRow = document.getElementById("client-profile-note-row");
  const noteEl = document.getElementById("client-profile-note");
  const moderationNote = client.deletion_reason || client.block_reason || "";
  if (noteRow && noteEl) {
    noteEl.textContent = moderationNote || "—";
    noteRow.hidden = !moderationNote;
  }

  const avatarBox = document.getElementById("client-profile-avatar");
  if (avatarBox) {
    const initials = computeInitials(client.full_name, client.email);
    if (client.avatar_url) {
      avatarBox.innerHTML = `<img src="${escapeHTML(client.avatar_url)}" alt="">`;
    } else if (client.avatar_path) {
      void renderAvatarBadge(avatarBox, state.client, client);
    } else {
      avatarBox.textContent = initials;
    }
  }

  const canModerate = client.id !== state.user?.id && client.role !== "admin" && status !== "deleted";
  const actionsWrap = document.getElementById("client-profile-actions");
  const blockBtn = document.getElementById("client-profile-block-btn");
  const deleteBtn = document.getElementById("client-profile-delete-btn");
  if (actionsWrap) actionsWrap.hidden = !canModerate;
  if (blockBtn) {
    blockBtn.textContent = status === "blocked" ? "Unblock User" : "Block User";
    blockBtn.dataset.mode = status === "blocked" ? "unblock_user" : "block_user";
    blockBtn.dataset.id = client.id;
  }
  if (deleteBtn) {
    deleteBtn.dataset.id = client.id;
  }

  const localMetrics = computeClientMetricsLocal(client.id);
  const metrics = client.profile_stats
    ? {
      total_requests: Math.max(client.profile_stats.total_requests || 0, localMetrics.total_requests),
      pending_requests: client.profile_stats.pending_requests ?? localMetrics.pending_requests,
      total_projects: Math.max(client.profile_stats.total_projects || 0, localMetrics.total_projects),
      active_projects: client.profile_stats.active_projects ?? localMetrics.active_projects,
      completed_projects: client.profile_stats.completed_projects ?? localMetrics.completed_projects,
      total_paid_paise: Math.max(client.profile_stats.total_paid_paise || 0, localMetrics.total_paid_paise),
      recent_activity: Array.isArray(client.recent_activity) && client.recent_activity.length
        ? client.recent_activity
        : localMetrics.recent_activity
    }
    : localMetrics;

  const setStat = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setStat("cp-stat-total-requests", metrics.total_requests);
  setStat("cp-stat-pending-requests", metrics.pending_requests);
  setStat("cp-stat-total-projects", metrics.total_projects);
  setStat("cp-stat-active-projects", metrics.active_projects);
  setStat("cp-stat-completed-projects", metrics.completed_projects);
  setStat("cp-stat-total-payments", formatInrPaise(metrics.total_paid_paise, "INR 0.00"));

  const activityEl = document.getElementById("client-profile-activity");
  if (activityEl) {
    activityEl.innerHTML = metrics.recent_activity.length
      ? metrics.recent_activity.map((item) => `
        <article class="stack-item">
          <div class="stack-item-title">
            <span>${escapeHTML(item.label)}</span>
            ${statusBadge(item.status || "active")}
          </div>
          <small>${escapeHTML(formatDateTime(item.at))}</small>
        </article>`).join("")
      : emptyState("No recorded activity for this client yet.");
  }

  const userBookings = Array.isArray(client.bookings) && client.bookings.length
    ? client.bookings
    : state.bookings.filter((b) => b.client_id === client.id);
  const bookingsEl = document.getElementById("client-profile-bookings");
  if (bookingsEl) {
    bookingsEl.innerHTML = userBookings.length
      ? userBookings.map((b) => `
        <article class="stack-item">
          <div class="stack-item-title">
            <span>${escapeHTML(b.project_title || b.service_type || "Booking")}</span>
            ${statusBadge(b.payment_status || b.order_status || "pending")}
          </div>
          <p>${escapeHTML(b.booking_code || "")} · ${escapeHTML(b.service_type || "")}</p>
          <small>Quoted: ${escapeHTML(formatInrPaise(b.total_quoted_paise))} · Paid: ${escapeHTML(formatInrPaise(b.amount_paid_paise))} · ${escapeHTML(formatDate(b.created_at))}</small>
        </article>`).join("")
      : emptyState("No bookings submitted by this user.");
  }

  const projects = state.projects.filter((project) => project.client_id === client.id);
  document.getElementById("client-profile-projects").innerHTML = projects.length
    ? projects.map((project) => {
      const linkedBooking = state.bookings.find((b) => b.project_id === project.id);
      const quoteMeta = linkedBooking
        ? `<small>${escapeHTML(linkedBooking.booking_code)} · Quote: ${escapeHTML(formatInrPaise(linkedBooking.total_quoted_paise))} (${escapeHTML(humanize(linkedBooking.payment_status))})</small>`
        : "";
      const quoteAction = linkedBooking
        ? `<button class="text-button" type="button" data-action="quote-booking" data-id="${escapeHTML(linkedBooking.id)}">Send Quote →</button>`
        : `<button class="text-button" type="button" data-action="quote-project" data-id="${escapeHTML(project.id)}">Create Quote →</button>`;
      return `<article class="stack-item"><div class="stack-item-title"><span>${escapeHTML(project.title)}</span>${statusBadge(project.status)}</div><p>${escapeHTML(project.description || "No project brief.")}</p><div class="stack-item-meta"><small>Deadline: ${escapeHTML(formatDate(project.due_date))}</small>${quoteMeta}</div><div class="inline-action" style="margin-top:8px;">${quoteAction}</div></article>`;
    }).join("")
    : emptyState("No projects assigned yet.");
  showDialog(document.getElementById("client-profile-dialog"));
}

function openUserBlockDialog(userId, mode) {
  const userRow = resolveDirectoryUser(userId);
  if (!userRow) return;
  const isUnblock = mode === "unblock_user";
  document.getElementById("user-block-target-id").value = userRow.id;
  document.getElementById("user-block-mode").value = isUnblock ? "unblock_user" : "block_user";
  document.getElementById("user-block-dialog-title").textContent = isUnblock ? "Unblock User Account" : "Block User Account";
  document.getElementById("user-block-summary").textContent = isUnblock
    ? `Restore active website, booking, payment, and portal access for ${userRow.full_name || userRow.email || "this user"}?`
    : `Block ${userRow.full_name || userRow.email || "this user"} from logging in, creating bookings, or making payments? Their existing bookings and payment history remain safely preserved.`;
  document.getElementById("user-block-submit-btn").textContent = isUnblock ? "Unblock User" : "Block User";
  document.getElementById("user-block-reason").value = "";
  setFeedback(document.getElementById("user-block-feedback"), "");
  showDialog(document.getElementById("user-block-dialog"));
}

function openUserDeleteDialog(userId) {
  const userRow = resolveDirectoryUser(userId);
  if (!userRow) return;
  document.getElementById("user-delete-target-id").value = userRow.id;
  document.getElementById("user-delete-summary").textContent =
    `Target account: ${userRow.full_name || "User"} (${userRow.email || userRow.id}). Zero-history spam/unused accounts are permanently deleted from Auth & profiles; accounts with bookings or payments are PII-anonymized and permanently locked to protect accounting history.`;
  document.getElementById("user-delete-reason").value = "";
  document.getElementById("user-delete-confirm").checked = false;
  setFeedback(document.getElementById("user-delete-feedback"), "");
  showDialog(document.getElementById("user-delete-dialog"));
}

async function submitUserBlockForm(event) {
  event.preventDefault();
  const targetUserId = document.getElementById("user-block-target-id").value;
  const actionMode = document.getElementById("user-block-mode").value;
  const reason = document.getElementById("user-block-reason").value.trim();
  const feedback = document.getElementById("user-block-feedback");
  const submitBtn = document.getElementById("user-block-submit-btn");

  submitBtn.disabled = true;
  setFeedback(feedback, "Applying account status update…");
  try {
    await callAdminUserAction({
      action: actionMode,
      target_user_id: targetUserId,
      reason
    });
    closeDialog(document.getElementById("user-block-dialog"));
    closeDialog(document.getElementById("client-profile-dialog"));
    showNotice(actionMode === "unblock_user" ? "User account unblocked." : "User account blocked.");
    await loadData();
    await loadUserDirectory({ page: state.userPagination?.page || 1 });
  } catch (err) {
    setFeedback(feedback, err?.message || "Could not update user status.", "error");
  } finally {
    submitBtn.disabled = false;
  }
}

async function submitUserDeleteForm(event) {
  event.preventDefault();
  const targetUserId = document.getElementById("user-delete-target-id").value;
  const reason = document.getElementById("user-delete-reason").value.trim();
  const confirmed = document.getElementById("user-delete-confirm").checked;
  const feedback = document.getElementById("user-delete-feedback");
  const submitBtn = document.getElementById("user-delete-submit-btn");

  if (!confirmed) {
    setFeedback(feedback, "Please confirm the permanent action checkbox before proceeding.", "error");
    return;
  }

  submitBtn.disabled = true;
  setFeedback(feedback, "Processing server-side account deletion…");
  try {
    const res = await callAdminUserAction({
      action: "delete_user",
      target_user_id: targetUserId,
      reason,
      confirmed: true
    });
    closeDialog(document.getElementById("user-delete-dialog"));
    closeDialog(document.getElementById("client-profile-dialog"));
    showNotice(
      res.mode === "hard_deleted"
        ? "Zero-history account permanently deleted."
        : "User personal information anonymized and login permanently locked (financial history preserved)."
    );
    await loadData();
    await loadUserDirectory({ page: 1 });
  } catch (err) {
    setFeedback(feedback, err?.message || "Could not complete user deletion.", "error");
  } finally {
    submitBtn.disabled = false;
  }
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
  const visibility = ["DRAFT", "PRIVATE", "MEMBERS_ONLY", "SPECIFIC_CLIENT", "PUBLIC"].includes(rawVisibility) ? rawVisibility : "DRAFT";
  const published = ["MEMBERS_ONLY", "SPECIFIC_CLIENT", "PUBLIC"].includes(visibility);
  const previousVisibility = resolvePortfolioVisibility(existing);
  const selectedClientIds = visibility === "SPECIFIC_CLIENT" ? Array.from(portfolioSelectedClientIds) : [];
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
  if (published && !file && !storagePath) {
    setFeedback(feedback, "Upload a private video before making this item visible.", "error");
    return;
  }
  if (visibility === "SPECIFIC_CLIENT" && selectedClientIds.length === 0) {
    setFeedback(feedback, "Select at least one customer when visibility is set to Specific Client.", "error");
    return;
  }
  if (visibility === "PUBLIC" && previousVisibility !== "PUBLIC" &&
      !window.confirm("Set visibility to PUBLIC? Anyone visiting the homepage will be able to watch it. Keep client-confidential work in SPECIFIC CLIENT, MEMBERS_ONLY, PRIVATE, or DRAFT.")) {
    return;
  }
  if (visibility === "MEMBERS_ONLY" && previousVisibility !== "MEMBERS_ONLY" &&
      !window.confirm("Set visibility to MEMBERS_ONLY? Every signed-in Priyatam Edits user will be able to watch it.")) {
    return;
  }
  if (visibility === "SPECIFIC_CLIENT" && previousVisibility !== "SPECIFIC_CLIENT" &&
      !window.confirm(`Restrict this video to ${selectedClientIds.length} selected client(s)? Only the selected customer(s) and Admin will be able to watch it.`)) {
    return;
  }
  if (published && !["DRAFT", "PRIVATE"].includes(previousVisibility) && file &&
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
      ? state.client.from("portfolio_items").update(itemWithPath).eq("id", id).select("id").single()
      : state.client.from("portfolio_items").insert({ ...itemWithPath, created_by: state.user.id }).select("id").single();
    const { data: savedRow, error } = await query;
    if (error || !savedRow?.id) {
      setFeedback(feedback, uploadedPath
        ? "Video uploaded privately, but its details were not saved. The file was retained; click Save work to retry without re-uploading."
        : "Portfolio details could not be saved. Please try again.", "error");
      console.error("Could not save portfolio metadata.", { code: error?.code });
      return;
    }

    const savedId = savedRow.id;
    const existingAccessRows = (state.portfolioClientAccess || []).filter((row) => row.portfolio_item_id === savedId);
    const keepSet = new Set(selectedClientIds);
    const revokeClientIds = existingAccessRows
      .filter((row) => !keepSet.has(row.client_id))
      .map((row) => row.client_id);

    if (revokeClientIds.length) {
      const { error: revokeErr } = await state.client
        .from("portfolio_client_access")
        .delete()
        .eq("portfolio_item_id", savedId)
        .in("client_id", revokeClientIds);
      if (revokeErr) {
        setFeedback(feedback, "Portfolio saved, but revoking old client access failed. Please open Edit and save again.", "error");
        console.error("Could not revoke portfolio client access.", { code: revokeErr.code });
        await loadData();
        return;
      }
    }

    if (visibility === "SPECIFIC_CLIENT" && selectedClientIds.length) {
      const upsertRows = selectedClientIds.map((clientId) => ({
        portfolio_item_id: savedId,
        client_id: clientId,
        granted_by: state.user.id
      }));
      const { error: grantErr } = await state.client
        .from("portfolio_client_access")
        .upsert(upsertRows, { onConflict: "portfolio_item_id,client_id" });
      if (grantErr) {
        setFeedback(feedback, "Portfolio saved, but granting selected client access failed. Please open Edit and save again.", "error");
        console.error("Could not save portfolio client access.", { code: grantErr.code });
        await loadData();
        return;
      }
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

function parseManualExternalEmails(rawText) {
  const tokens = String(rawText || "")
    .split(/[\n,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const parsed = [];
  const seen = new Set();
  for (const token of tokens) {
    if (/[\r\n]/.test(token)) {
      return { ok: false, error: "Invalid characters in external email list." };
    }
    let name = null;
    let email = token;
    const namedMatch = token.match(/^([^<>]{1,120})<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>$/);
    if (namedMatch) {
      name = namedMatch[1].trim().replace(/^["']|["']$/g, "").slice(0, 120) || null;
      email = namedMatch[2].trim();
    }
    email = email.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return { ok: false, error: `Invalid external email address: "${token.slice(0, 60)}"` };
    }
    if (!seen.has(email)) {
      seen.add(email);
      parsed.push({ email, name, external_contact_id: null });
    }
  }
  return { ok: true, recipients: parsed };
}

function collectSelectedExternalRecipients() {
  const map = new Map();
  for (const contactId of state.commSelectedExternalIds) {
    const contact = state.externalContacts.find((c) => c.id === contactId && c.is_active !== false);
    if (contact?.email) {
      const email = contact.email.trim().toLowerCase();
      if (!map.has(email)) {
        map.set(email, {
          email,
          name: contact.full_name || null,
          external_contact_id: contact.id
        });
      }
    }
  }
  const manualRaw = document.getElementById("broadcast-manual-emails")?.value || "";
  const manualRes = parseManualExternalEmails(manualRaw);
  if (!manualRes.ok) return manualRes;
  for (const item of manualRes.recipients) {
    if (!map.has(item.email)) {
      map.set(item.email, item);
    }
  }
  return { ok: true, recipients: Array.from(map.values()) };
}

function isValidBroadcastRecovery(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const allowedKeys = new Set([
    "version",
    "actor_id",
    "request_key",
    "audience_type",
    "audience_id",
    "recipient_ids",
    "external_recipients",
    "category",
    "title",
    "message",
    "send_email",
    "send_notification",
    "expected_recipient_count",
    "started"
  ]);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false;
  if (
    value.version !== BROADCAST_RECOVERY_VERSION
    || !isBroadcastUuid(value.actor_id)
    || !isBroadcastUuid(value.request_key)
    || !["all_customers", "customer", "project", "selected_customers", "external_emails", "mixed"].includes(value.audience_type)
    || !["general", "festival_wishes", "announcement", "promotional_offer", "project_update"].includes(value.category)
    || typeof value.title !== "string"
    || value.title !== value.title.trim()
    || value.title.length < 1
    || value.title.length > 160
    || /[\r\n]/.test(value.title)
    || typeof value.message !== "string"
    || value.message !== value.message.trim()
    || value.message.length < 1
    || value.message.length > 4000
    || !Array.isArray(value.recipient_ids)
    || !Array.isArray(value.external_recipients)
    || typeof value.send_email !== "boolean"
    || typeof value.send_notification !== "boolean"
    || !Number.isInteger(value.expected_recipient_count)
    || value.expected_recipient_count < 1
    || typeof value.started !== "boolean"
  ) return false;

  if (["customer", "project"].includes(value.audience_type)) {
    return isBroadcastUuid(value.audience_id);
  }
  return value.audience_id === null;
}

function persistPendingBroadcast() {
  if (!pendingBroadcast || !state.user?.id) return false;

  const recoveryState = {
    version: BROADCAST_RECOVERY_VERSION,
    actor_id: state.user.id,
    request_key: pendingBroadcast.request_key,
    audience_type: pendingBroadcast.audience_type,
    audience_id: pendingBroadcast.audience_id,
    recipient_ids: pendingBroadcast.recipient_ids || [],
    external_recipients: pendingBroadcast.external_recipients || [],
    category: pendingBroadcast.category || "general",
    title: pendingBroadcast.title,
    message: pendingBroadcast.message,
    send_email: Boolean(pendingBroadcast.send_email),
    send_notification: Boolean(pendingBroadcast.send_notification),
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
    ? "All active registered clients"
    : broadcast.audience_type === "selected_customers"
    ? `Selected clients (${(broadcast.recipient_ids || []).length})`
    : broadcast.audience_type === "external_emails"
    ? `External contacts / emails (${(broadcast.external_recipients || []).length})`
    : broadcast.audience_type === "mixed"
    ? `Selected clients (${(broadcast.recipient_ids || []).length}) + External (${(broadcast.external_recipients || []).length})`
    : broadcast.audience_type === "customer"
    ? customer?.full_name || customer?.email || "Selected customer"
    : `${project?.title || "Selected project"} — ${state.clients.find((client) => client.id === project?.client_id)?.full_name || "Project client"}`;

  const channels = [
    broadcast.send_email ? "Resend Email" : null,
    broadcast.send_notification ? "Dashboard Notification" : null
  ].filter(Boolean).join(" + ");

  document.getElementById("broadcast-confirm-audience").textContent = `${audienceLabel} [${humanize(broadcast.category || "general")} · ${channels}]`;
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
    recipient_ids: recoveryState.recipient_ids || [],
    external_recipients: recoveryState.external_recipients || [],
    category: recoveryState.category || "general",
    title: recoveryState.title,
    message: recoveryState.message,
    send_email: Boolean(recoveryState.send_email),
    send_notification: Boolean(recoveryState.send_notification),
    expected_recipient_count: recoveryState.expected_recipient_count,
    request_key: recoveryState.request_key,
    started: recoveryState.started,
    recovered: true,
    terminal: false
  };

  const form = document.getElementById("broadcast-form");
  form.elements.namedItem("audience_type").value = pendingBroadcast.audience_type;
  if (form.elements.namedItem("category")) {
    form.elements.namedItem("category").value = pendingBroadcast.category;
  }
  if (pendingBroadcast.audience_type === "customer") {
    form.elements.namedItem("customer_id").value = pendingBroadcast.audience_id;
  } else if (pendingBroadcast.audience_type === "project") {
    form.elements.namedItem("project_id").value = pendingBroadcast.audience_id;
  }
  form.elements.namedItem("title").value = pendingBroadcast.title;
  form.elements.namedItem("message").value = pendingBroadcast.message;
  if (form.elements.namedItem("send_email")) {
    form.elements.namedItem("send_email").checked = pendingBroadcast.send_email;
  }
  if (form.elements.namedItem("send_notification")) {
    form.elements.namedItem("send_notification").checked = pendingBroadcast.send_notification;
  }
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
  const category = form.elements.namedItem("category")?.value || "general";
  const audienceId = audienceType === "customer"
    ? form.elements.namedItem("customer_id").value
    : audienceType === "project"
    ? form.elements.namedItem("project_id").value
    : null;
  const recipientIds = (audienceType === "selected_customers" || audienceType === "mixed")
    ? Array.from(state.commSelectedClientIds)
    : [];
  const externalRes = (audienceType === "external_emails" || audienceType === "mixed")
    ? collectSelectedExternalRecipients()
    : { ok: true, recipients: [] };

  const feedback = document.getElementById("broadcast-feedback");
  if (!externalRes.ok) {
    setFeedback(feedback, externalRes.error, "error");
    return;
  }
  const externalRecipients = externalRes.recipients;

  if (audienceType === "selected_customers" && recipientIds.length === 0) {
    setFeedback(feedback, "Select at least one registered client.", "error");
    return;
  }
  if (audienceType === "external_emails" && externalRecipients.length === 0) {
    setFeedback(feedback, "Select saved external contacts or enter at least one external email.", "error");
    return;
  }
  if (audienceType === "mixed" && recipientIds.length === 0 && externalRecipients.length === 0) {
    setFeedback(feedback, "Select at least one registered client or external email recipient.", "error");
    return;
  }

  const sendEmail = Boolean(document.getElementById("broadcast-send-email")?.checked);
  const sendNotification = audienceType === "external_emails"
    ? false
    : Boolean(document.getElementById("broadcast-send-notification")?.checked);
  if (!sendEmail && !sendNotification) {
    setFeedback(feedback, "Enable Email delivery, Dashboard Notification, or both.", "error");
    return;
  }
  if (audienceType === "external_emails" && !sendEmail) {
    setFeedback(feedback, "External recipients can only receive Email delivery.", "error");
    return;
  }

  const title = form.elements.namedItem("title").value.trim();
  const message = form.elements.namedItem("message").value.trim();
  const button = document.getElementById("broadcast-review-button");

  setFeedback(feedback, "Checking recipient count…");
  broadcastInFlight = true;
  button.disabled = true;
  try {
    const preview = await callBroadcastFunction({
      action: "preview",
      audience_type: audienceType,
      audience_id: audienceId,
      recipient_ids: recipientIds,
      external_recipients: externalRecipients,
      category,
      title,
      message,
      send_email: sendEmail,
      send_notification: sendNotification
    });
    if (!Number.isInteger(preview.recipient_count) || preview.recipient_count < 1) {
      throw new Error("recipient_preview_invalid");
    }

    pendingBroadcast = {
      actor_id: state.user.id,
      audience_type: audienceType,
      audience_id: audienceId,
      recipient_ids: recipientIds,
      external_recipients: externalRecipients,
      category,
      title,
      message,
      send_email: sendEmail,
      send_notification: sendNotification,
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
    for (let round = 0; round < 20; round += 1) {
      summary = await callBroadcastFunction({
        action: "send",
        audience_type: pendingBroadcast.audience_type,
        audience_id: pendingBroadcast.audience_id,
        recipient_ids: pendingBroadcast.recipient_ids || [],
        external_recipients: pendingBroadcast.external_recipients || [],
        category: pendingBroadcast.category || "general",
        title: pendingBroadcast.title,
        message: pendingBroadcast.message,
        send_email: Boolean(pendingBroadcast.send_email),
        send_notification: Boolean(pendingBroadcast.send_notification),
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
      `Communication delivered to ${expectedRecipientCount} recipient(s). Emails sent: ${sentCount}; skipped: ${skippedCount}.`
    );
    document.getElementById("broadcast-form").reset();
    state.commSelectedClientIds.clear();
    state.commSelectedExternalIds.clear();
    renderBroadcastTargets();
    setFeedback(document.getElementById("broadcast-feedback"), "");
    updateBroadcastAudienceControls();
    void loadCommunicationHistory({ quiet: true });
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

// -----------------------------------------------------------------------------
// Admin Communication Center: External Contacts & Campaign History
// -----------------------------------------------------------------------------
function renderExternalContacts() {
  const table = document.getElementById("external-contacts-table");
  if (!table) return;
  if (state.externalContactsSchemaPending) {
    table.innerHTML = noRows("External contacts migration is pending activation.", 4);
    return;
  }
  const rows = state.externalContacts.filter((c) => matchesSearch(c.full_name, c.email, c.company, c.notes));
  table.innerHTML = rows.length
    ? rows.map((c) => `
      <tr>
        <td><strong>${escapeHTML(c.full_name || "Contact")}</strong><small class="table-subtext">${escapeHTML(c.email)}</small></td>
        <td>${escapeHTML(c.company || "—")}</td>
        <td>${statusBadge(c.is_active === false ? "inactive" : "active")}</td>
        <td class="table-actions">
          <button class="text-button" type="button" data-action="use-ext-contact" data-id="${escapeHTML(c.id)}">Select</button>
          <button class="text-button" type="button" data-action="edit-ext-contact" data-id="${escapeHTML(c.id)}">Edit</button>
          <button class="text-button" type="button" data-action="toggle-ext-contact" data-id="${escapeHTML(c.id)}">${c.is_active === false ? "Enable" : "Disable"}</button>
          <button class="text-button danger-text" type="button" data-action="delete-ext-contact" data-id="${escapeHTML(c.id)}">Delete</button>
        </td>
      </tr>`).join("")
    : noRows("No saved external contacts yet.", 4);
}

function resetExternalContactForm() {
  document.getElementById("ext-contact-id").value = "";
  document.getElementById("ext-contact-name").value = "";
  document.getElementById("ext-contact-email").value = "";
  document.getElementById("ext-contact-company").value = "";
  document.getElementById("ext-contact-notes").value = "";
  setFeedback(document.getElementById("ext-contact-feedback"), "");
}

function editExternalContact(id) {
  const contact = state.externalContacts.find((c) => c.id === id);
  if (!contact) return;
  document.getElementById("ext-contact-id").value = contact.id;
  document.getElementById("ext-contact-name").value = contact.full_name || "";
  document.getElementById("ext-contact-email").value = contact.email || "";
  document.getElementById("ext-contact-company").value = contact.company || "";
  document.getElementById("ext-contact-notes").value = contact.notes || "";
  setFeedback(document.getElementById("ext-contact-feedback"), `Editing ${contact.email}`);
}

function selectExternalContactForCampaign(id) {
  const contact = state.externalContacts.find((c) => c.id === id);
  if (!contact || contact.is_active === false) {
    showNotice("Enable this contact before selecting for email campaign.", "error");
    return;
  }
  state.commSelectedExternalIds.add(id);
  const audienceEl = document.getElementById("broadcast-audience");
  if (audienceEl && !["external_emails", "mixed"].includes(audienceEl.value)) {
    audienceEl.value = "external_emails";
  }
  renderBroadcastExternalChecklist();
  updateBroadcastAudienceControls();
  showNotice(`Added ${contact.email} to recipients.`);
}

async function saveExternalContactForm(event) {
  event.preventDefault();
  const feedback = document.getElementById("ext-contact-feedback");
  const id = document.getElementById("ext-contact-id").value.trim();
  const fullName = document.getElementById("ext-contact-name").value.trim();
  const email = document.getElementById("ext-contact-email").value.trim().toLowerCase();
  const company = document.getElementById("ext-contact-company").value.trim();
  const notes = document.getElementById("ext-contact-notes").value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    setFeedback(feedback, "Enter a valid email address.", "error");
    return;
  }
  setFeedback(feedback, "Saving contact…");
  const payload = {
    full_name: fullName,
    email,
    company,
    notes,
    ...(id ? {} : { created_by: state.user?.id || null })
  };
  const { error } = id
    ? await state.client.from("external_contacts").update(payload).eq("id", id)
    : await state.client.from("external_contacts").insert(payload);
  if (error) {
    setFeedback(
      feedback,
      error.code === "23505" ? "A saved contact with this email already exists." : (error.message || "Could not save contact."),
      "error"
    );
    return;
  }
  resetExternalContactForm();
  setFeedback(feedback, "External contact saved.", "success");
  await loadData();
}

async function toggleExternalContact(id) {
  const contact = state.externalContacts.find((c) => c.id === id);
  if (!contact) return;
  const { error } = await state.client
    .from("external_contacts")
    .update({ is_active: contact.is_active === false })
    .eq("id", id);
  if (error) throw error;
  await loadData();
}

async function deleteExternalContact(id) {
  const contact = state.externalContacts.find((c) => c.id === id);
  if (!contact) return;
  const { error } = await state.client.from("external_contacts").delete().eq("id", id);
  if (error) throw error;
  state.commSelectedExternalIds.delete(id);
  showNotice(`Deleted external contact ${contact.email}.`);
  await loadData();
}

function applyCommPreset(presetKey) {
  const presets = {
    festival_wishes: {
      category: "festival_wishes",
      title: "Warm Festive Wishes from Priyatam Edits",
      message: "Wishing you and your team joy, prosperity, and a wonderful festive season! Thank you for creating memorable stories with Priyatam Edits. Whenever you are ready for your next reel, brand film, or event edit, we are here for you."
    },
    announcement: {
      category: "announcement",
      title: "Studio Announcement — Priyatam Edits",
      message: "Hello! We have exciting new post-production slots and upgraded color-grading workflows open this week at Priyatam Edits. Log in to your Client Dashboard or reply to share your next project brief."
    },
    promotional_offer: {
      category: "promotional_offer",
      title: "Special Studio Offer for Your Next Edit",
      message: "Enjoy an exclusive studio offer on your next booking with Priyatam Edits! Apply your promo coupon inside the My Payments section of your Client Dashboard when settling your upcoming quotation."
    }
  };
  const preset = presets[presetKey];
  if (!preset) return;
  const catEl = document.getElementById("broadcast-category");
  const titleEl = document.getElementById("broadcast-title");
  const msgEl = document.getElementById("broadcast-message");
  if (catEl) catEl.value = preset.category;
  if (titleEl) titleEl.value = preset.title;
  if (msgEl) msgEl.value = preset.message;
}

async function loadCommunicationHistory({ quiet = false } = {}) {
  try {
    const res = await callBroadcastFunction({ action: "history", limit: 30 });
    state.communicationHistory = Array.isArray(res.campaigns) ? res.campaigns : [];
    renderCommunicationHistory();
  } catch (err) {
    if (!quiet) {
      showNotice("Could not refresh communication history right now.", "error");
    }
  }
}

function renderCommunicationHistory() {
  const table = document.getElementById("comm-history-table");
  if (!table) return;
  const rows = state.communicationHistory.filter((item) =>
    matchesSearch(item.title, item.category, item.audience_type, item.status)
  );
  table.innerHTML = rows.length
    ? rows.map((c) => `
      <tr>
        <td>${escapeHTML(formatDateTime(c.created_at))}</td>
        <td><span class="status-badge">${escapeHTML(humanize(c.category || "general"))}</span></td>
        <td><strong>${escapeHTML(c.title)}</strong><small class="table-subtext">${escapeHTML(humanize(c.audience_type))}</small></td>
        <td>${Number(c.recipient_count || 0)}</td>
        <td>
          <small class="table-subtext">Sent: ${Number(c.sent_count || 0)} · Failed: ${Number(c.failed_count || 0)} · Pending: ${Number(c.pending_count || 0)} · Skipped: ${Number(c.skipped_count || 0)}</small>
        </td>
        <td>${statusBadge(c.status === "sent" ? "completed" : c.status === "partial" ? "failed" : "in_progress")}</td>
        <td><button class="text-button" type="button" data-action="view-comm-history" data-id="${escapeHTML(c.id)}">Deliveries →</button></td>
      </tr>`).join("")
    : noRows("No communication campaigns recorded yet.", 7);
}

async function openCommunicationHistoryDetails(broadcastId) {
  const bodyEl = document.getElementById("comm-history-dialog-body");
  if (!bodyEl) return;
  bodyEl.innerHTML = '<div class="empty-state">Loading recipient delivery statuses…</div>';
  showDialog(document.getElementById("comm-history-dialog"));
  const res = await callBroadcastFunction({ action: "history", broadcast_id: broadcastId });
  const deliveries = Array.isArray(res.deliveries) ? res.deliveries : [];
  if (!deliveries.length) {
    bodyEl.innerHTML = emptyState("No recipient delivery rows found.");
    return;
  }
  bodyEl.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Recipient</th>
            <th>Type</th>
            <th>Email Status</th>
            <th>Attempts</th>
            <th>Resend / Error</th>
            <th>Updated</th>
          </tr>
        </thead>
        <tbody>
          ${deliveries.map((d) => `
            <tr>
              <td><strong>${escapeHTML(d.recipient_name || "Recipient")}</strong><small class="table-subtext">${escapeHTML(d.recipient_email || "No email")}</small></td>
              <td>${escapeHTML(humanize(d.recipient_type || "customer"))}</td>
              <td>${statusBadge(d.email_status)}</td>
              <td>${Number(d.attempts || 0)}</td>
              <td><small class="mono-id">${escapeHTML(d.resend_id || d.error_code || "—")}</small></td>
              <td>${escapeHTML(formatDateTime(d.updated_at))}</td>
            </tr>`).join("")}
        </tbody>
      </table>
    </div>`;
}

// -----------------------------------------------------------------------------
// Admin Coupon System Management
// -----------------------------------------------------------------------------
function renderCouponClientChecklist() {
  const list = document.getElementById("coupon-client-checklist");
  if (!list) return;
  const query = (document.getElementById("coupon-client-search")?.value || "").trim().toLowerCase();
  const activeClients = state.clients.filter((c) => c.account_status !== "deleted");
  const filtered = activeClients.filter((c) =>
    !query || `${c.full_name || ""} ${c.email || ""}`.toLowerCase().includes(query)
  );
  if (!filtered.length) {
    list.innerHTML = '<p class="form-note">No clients match this search.</p>';
    return;
  }
  list.innerHTML = filtered.map((client) => {
    const checked = state.couponSelectedClientIds.has(client.id) ? "checked" : "";
    return `
      <label class="comm-check-option">
        <input type="checkbox" class="coupon-client-checkbox" value="${escapeHTML(client.id)}" ${checked}>
        <span><strong>${escapeHTML(client.full_name || "Client")}</strong><small>${escapeHTML(client.email || "")}</small></span>
      </label>`;
  }).join("");
}

function syncCouponFormVisibility() {
  const vis = document.getElementById("coupon-visibility")?.value || "public";
  const privatePanel = document.getElementById("coupon-private-panel");
  if (privatePanel) privatePanel.hidden = vis !== "private";

  const type = document.getElementById("coupon-discount-type")?.value || "percentage";
  const label = document.getElementById("coupon-discount-value-label");
  const valInput = document.getElementById("coupon-discount-value");
  if (label) {
    label.innerHTML = type === "fixed"
      ? "Fixed Discount Amount (INR) <span>*</span>"
      : "Percentage Off (%) <span>*</span>";
  }
  if (valInput) {
    valInput.placeholder = type === "fixed" ? "e.g. 500" : "e.g. 20";
    valInput.max = type === "percentage" ? "100" : "";
  }
}

function resetCouponForm() {
  document.getElementById("coupon-id").value = "";
  document.getElementById("coupon-form").reset();
  document.getElementById("coupon-form-heading").textContent = "Create Coupon";
  document.getElementById("coupon-is-active").checked = true;
  document.getElementById("coupon-max-per-customer").value = "1";
  document.getElementById("coupon-min-order-inr").value = "0";
  state.couponSelectedClientIds.clear();
  document.getElementById("coupon-target-emails").value = "";
  renderCouponClientChecklist();
  syncCouponFormVisibility();
  setFeedback(document.getElementById("coupon-form-feedback"), "");
}

function editCoupon(id) {
  const c = state.coupons.find((item) => item.id === id);
  if (!c) return;
  document.getElementById("coupon-id").value = c.id;
  document.getElementById("coupon-form-heading").textContent = `Edit Coupon ${c.code}`;
  document.getElementById("coupon-code").value = c.code;
  document.getElementById("coupon-visibility").value = c.visibility;
  document.getElementById("coupon-title").value = c.title;
  document.getElementById("coupon-description").value = c.description || "";
  document.getElementById("coupon-discount-type").value = c.discount_type;
  document.getElementById("coupon-discount-value").value = c.discount_type === "percentage"
    ? String(c.discount_percent ?? "")
    : String(Math.round(Number(c.discount_amount_paise || 0) / 100));
  document.getElementById("coupon-min-order-inr").value = String(Math.round(Number(c.min_order_paise || 0) / 100));
  document.getElementById("coupon-max-discount-inr").value = c.max_discount_paise ? String(Math.round(Number(c.max_discount_paise) / 100)) : "";
  document.getElementById("coupon-starts-at").value = c.starts_at ? new Date(c.starts_at).toISOString().slice(0, 16) : "";
  document.getElementById("coupon-expires-at").value = c.expires_at ? new Date(c.expires_at).toISOString().slice(0, 16) : "";
  document.getElementById("coupon-max-total").value = c.max_total_uses ? String(c.max_total_uses) : "";
  document.getElementById("coupon-max-per-customer").value = String(c.max_uses_per_customer || 1);
  document.getElementById("coupon-is-active").checked = Boolean(c.is_active);

  state.couponSelectedClientIds.clear();
  const emails = [];
  for (const a of c.assignments || []) {
    if (a.client_id) state.couponSelectedClientIds.add(a.client_id);
    if (a.target_email) emails.push(a.target_email);
  }
  document.getElementById("coupon-target-emails").value = emails.join(", ");
  renderCouponClientChecklist();
  syncCouponFormVisibility();
  setFeedback(document.getElementById("coupon-form-feedback"), `Loaded ${c.code} for editing.`);
}

async function loadCoupons({ quiet = false } = {}) {
  try {
    const res = await callAdminEdgeAction("coupon-action", { action: "list_coupons" });
    state.coupons = Array.isArray(res.coupons) ? res.coupons : [];
    state.couponRedemptions = Array.isArray(res.redemptions) ? res.redemptions : [];
    state.couponsSchemaPending = false;
    renderCoupons();
    renderCouponClientChecklist();
  } catch (err) {
    state.couponsSchemaPending = true;
    renderCoupons();
    if (!quiet) {
      showNotice(err?.message || "Could not load coupons (deploy migration & Edge Function first).", "error");
    }
  }
}

function renderCoupons() {
  const table = document.getElementById("coupons-table");
  if (!table) return;
  if (state.couponsSchemaPending && !state.coupons.length) {
    table.innerHTML = noRows("Coupon database migration / Edge Function deployment pending.", 6);
    return;
  }
  const rows = state.coupons.filter((c) => matchesSearch(c.code, c.title, c.visibility, c.discount_type));
  table.innerHTML = rows.length
    ? rows.map((c) => {
      const discountLabel = c.discount_type === "percentage"
        ? `${Number(c.discount_percent)}% OFF${c.max_discount_paise ? ` (Max ${formatInrPaise(c.max_discount_paise)})` : ""}`
        : `${formatInrPaise(c.discount_amount_paise)} OFF`;
      const minLabel = c.min_order_paise > 0 ? `Min: ${formatInrPaise(c.min_order_paise)}` : "No min order";
      const usedLabel = `${Number(c.applied_count || 0)} / ${c.max_total_uses ?? "∞"} used (${c.max_uses_per_customer}/user)`;
      const expired = c.expires_at && new Date(c.expires_at).getTime() <= Date.now();
      const statusText = !c.is_active ? "inactive" : expired ? "expired" : "active";
      return `
        <tr>
          <td><strong>${escapeHTML(c.code)}</strong><small class="table-subtext">${escapeHTML(c.title)}</small></td>
          <td><strong>${escapeHTML(discountLabel)}</strong><small class="table-subtext">${escapeHTML(minLabel)}</small></td>
          <td>
            <span class="status-badge">${escapeHTML(humanize(c.visibility))}</span>
            <small class="table-subtext">${escapeHTML(usedLabel)}${c.visibility === "private" ? ` · ${(c.assignments || []).length} target(s)` : ""}</small>
          </td>
          <td>
            <small class="table-subtext">From: ${escapeHTML(c.starts_at ? formatDate(c.starts_at) : "Immediate")}</small>
            <small class="table-subtext">Ends: ${escapeHTML(c.expires_at ? formatDate(c.expires_at) : "No expiry")}</small>
          </td>
          <td>${statusBadge(statusText === "active" ? "completed" : statusText === "expired" ? "failed" : "cancelled")}</td>
          <td class="table-actions">
            <button class="text-button" type="button" data-action="edit-coupon" data-id="${escapeHTML(c.id)}">Edit</button>
            <button class="text-button" type="button" data-action="toggle-coupon" data-id="${escapeHTML(c.id)}">${c.is_active ? "Disable" : "Enable"}</button>
            <button class="text-button danger-text" type="button" data-action="delete-coupon" data-id="${escapeHTML(c.id)}">Delete</button>
          </td>
        </tr>`;
    }).join("")
    : noRows("No coupons created yet.", 6);
}

async function saveCouponForm(event) {
  event.preventDefault();
  const feedback = document.getElementById("coupon-form-feedback");
  const btn = document.getElementById("coupon-save-btn");
  const id = document.getElementById("coupon-id").value.trim() || null;
  const code = document.getElementById("coupon-code").value.trim().toUpperCase();
  const visibility = document.getElementById("coupon-visibility").value;
  const title = document.getElementById("coupon-title").value.trim();
  const description = document.getElementById("coupon-description").value.trim();
  const discountType = document.getElementById("coupon-discount-type").value;
  const discountVal = Number(document.getElementById("coupon-discount-value").value);
  const minOrderInr = Number(document.getElementById("coupon-min-order-inr").value || 0);
  const maxDiscountRaw = document.getElementById("coupon-max-discount-inr").value.trim();
  const startsAtRaw = document.getElementById("coupon-starts-at").value.trim();
  const expiresAtRaw = document.getElementById("coupon-expires-at").value.trim();
  const maxTotalRaw = document.getElementById("coupon-max-total").value.trim();
  const maxPerCustomer = Number(document.getElementById("coupon-max-per-customer").value || 1);
  const isActive = Boolean(document.getElementById("coupon-is-active").checked);

  const rawTargetEmails = document.getElementById("coupon-target-emails").value
    .split(/[\n,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  btn.disabled = true;
  setFeedback(feedback, "Validating and saving coupon…");
  try {
    await callAdminEdgeAction("coupon-action", {
      action: "save_coupon",
      ...(id ? { id } : {}),
      code,
      title,
      description,
      visibility,
      discount_type: discountType,
      discount_percent: discountType === "percentage" ? discountVal : null,
      discount_amount_paise: discountType === "fixed" ? Math.round(discountVal * 100) : null,
      min_order_paise: Math.round(Math.max(0, minOrderInr) * 100),
      max_discount_paise: maxDiscountRaw ? Math.round(Number(maxDiscountRaw) * 100) : null,
      starts_at: startsAtRaw ? new Date(startsAtRaw).toISOString() : null,
      expires_at: expiresAtRaw ? new Date(expiresAtRaw).toISOString() : null,
      max_total_uses: maxTotalRaw ? Number(maxTotalRaw) : null,
      max_uses_per_customer: maxPerCustomer,
      is_active: isActive,
      client_ids: visibility === "private" ? Array.from(state.couponSelectedClientIds) : [],
      target_emails: visibility === "private" ? rawTargetEmails : []
    });
    resetCouponForm();
    setFeedback(feedback, `Coupon ${code} saved cleanly.`, "success");
    await loadCoupons({ quiet: false });
  } catch (err) {
    setFeedback(feedback, err?.message || "Could not save coupon.", "error");
  } finally {
    btn.disabled = false;
  }
}

async function toggleCouponActive(id) {
  const coupon = state.coupons.find((c) => c.id === id);
  if (!coupon) return;
  await callAdminEdgeAction("coupon-action", {
    action: "toggle_coupon",
    id,
    is_active: !coupon.is_active
  });
  showNotice(`Coupon ${coupon.code} ${!coupon.is_active ? "enabled" : "disabled"}.`);
  await loadCoupons({ quiet: false });
}

async function deleteCoupon(id) {
  const coupon = state.coupons.find((c) => c.id === id);
  if (!coupon) return;
  await callAdminEdgeAction("coupon-action", {
    action: "delete_coupon",
    id
  });
  showNotice(`Coupon ${coupon.code} deleted.`);
  await loadCoupons({ quiet: false });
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
  document.getElementById("manage-open-payment-request")?.addEventListener("click", () => {
    if (state.activeBookingId) openCreatePaymentRequestForBooking(state.activeBookingId);
  });

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const id = button.dataset.id;
    const actions = {
      "manage-booking": () => openBookingManageDialog(id),
      "quote-booking": () => openCreatePaymentRequestForBooking(id),
      "quote-project": () => openCreatePaymentRequestForProject(id),
      "quote-service-request": () => openCreatePaymentRequestForServiceRequest(id),
      "resend-receipt": () => resendPaymentReceipt(button),
      "delete-booking-deliverable": () => deleteBookingDeliverable(button),
      "view-client": () => openClientProfile(id),
      "block-user": () => openUserBlockDialog(id, "block_user"),
      "unblock-user": () => openUserBlockDialog(id, "unblock_user"),
      "delete-user": () => openUserDeleteDialog(id),
      "edit-project": () => openProjectDialog(projectById(id)),
      "manage-files": () => openDeliverablesDialog(id),
      "save-request-status": () => updateRequestStatus(id),
      "review-revision": () => openRevisionDialog(id),
      "select-message-project": () => loadAdminMessages(id),
      "edit-portfolio": () => openPortfolioDialog(state.portfolio.find((item) => item.id === id)),
      "archive-portfolio": () => archivePortfolioItem(id),
      "approve-feedback": () => moderateFeedback(id, "approved"),
      "reject-feedback": () => moderateFeedback(id, "rejected"),
      "delete-feedback": () => deleteFeedbackItem(id),
      "read-notification": () => markNotificationRead(id),
      "delete-deliverable": () => deleteDeliverable(button),
      "use-ext-contact": () => selectExternalContactForCampaign(id),
      "edit-ext-contact": () => editExternalContact(id),
      "toggle-ext-contact": () => toggleExternalContact(id),
      "delete-ext-contact": () => deleteExternalContact(id),
      "view-comm-history": () => openCommunicationHistoryDetails(id),
      "edit-coupon": () => editCoupon(id),
      "toggle-coupon": () => toggleCouponActive(id),
      "delete-coupon": () => deleteCoupon(id)
    };
    const action = actions[button.dataset.action];
    if (action) void Promise.resolve(action()).catch(reportError);
  });

  document.getElementById("admin-search").addEventListener("input", () => {
    renderBookings();
    renderPaymentRequests();
    renderPaymentHistory();
    renderClients();
    renderProjects();
    renderRequests();
    renderRevisions();
    renderPortfolio();
    renderFeedbackModeration();
    renderExternalContacts();
    renderCommunicationHistory();
    renderCoupons();
  });
  document.getElementById("feedback-status-filter")?.addEventListener("change", renderFeedbackModeration);
  document.getElementById("um-search")?.addEventListener("input", () => {
    void loadUserDirectory({ page: 1, quiet: true });
  });
  document.getElementById("um-status-filter")?.addEventListener("change", () => {
    void loadUserDirectory({ page: 1, quiet: true });
  });
  document.getElementById("um-refresh-btn")?.addEventListener("click", () => {
    void loadUserDirectory({ page: state.userPagination?.page || 1 });
  });
  document.getElementById("um-prev-page")?.addEventListener("click", () => {
    const prev = Math.max(1, (state.userPagination?.page || 1) - 1);
    void loadUserDirectory({ page: prev });
  });
  document.getElementById("um-next-page")?.addEventListener("click", () => {
    const next = Math.min(state.userPagination?.total_pages || 1, (state.userPagination?.page || 1) + 1);
    void loadUserDirectory({ page: next });
  });
  document.getElementById("client-profile-block-btn")?.addEventListener("click", (event) => {
    const btn = event.currentTarget;
    if (btn.dataset.id) openUserBlockDialog(btn.dataset.id, btn.dataset.mode || "block_user");
  });
  document.getElementById("client-profile-delete-btn")?.addEventListener("click", (event) => {
    const btn = event.currentTarget;
    if (btn.dataset.id) openUserDeleteDialog(btn.dataset.id);
  });
  document.getElementById("user-block-form")?.addEventListener("submit", (event) => {
    void submitUserBlockForm(event).catch(reportError);
  });
  document.getElementById("user-delete-form")?.addEventListener("submit", (event) => {
    void submitUserDeleteForm(event).catch(reportError);
  });
  document.getElementById("booking-payment-filter")?.addEventListener("change", renderBookings);
  document.getElementById("booking-order-filter")?.addEventListener("change", renderBookings);
  document.getElementById("payment-history-status-filter")?.addEventListener("change", renderPaymentHistory);
  document.getElementById("payment-history-receipt-filter")?.addEventListener("change", renderPaymentHistory);
  document.getElementById("pr-customer-select")?.addEventListener("change", () => {
    populatePaymentRequestSelectors();
  });
  document.getElementById("pr-booking-select")?.addEventListener("change", (event) => {
    const selectedVal = event.currentTarget.value;
    const custSelect = document.getElementById("pr-customer-select");
    const target = resolveSelectedPaymentTarget();
    if (target && custSelect && custSelect.value !== target.clientId) {
      custSelect.dataset.pendingCustomer = target.clientId;
      document.getElementById("pr-booking-select").dataset.pendingBooking = selectedVal;
      populatePaymentRequestSelectors();
      return;
    }
    const totalInput = document.getElementById("pr-total-inr");
    if (target?.totalQuotedPaise && totalInput) {
      totalInput.value = Math.round(target.totalQuotedPaise / 100);
    }
    updatePaymentRequestPreviewMetrics();
  });
  ["pr-total-inr", "pr-payment-type", "pr-advance-mode", "pr-advance-value"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", updatePaymentRequestPreviewMetrics);
    document.getElementById(id)?.addEventListener("change", updatePaymentRequestPreviewMetrics);
  });
  document.getElementById("pr-preview-btn")?.addEventListener("click", previewPaymentRequest);
  document.getElementById("pr-preview-confirm-send")?.addEventListener("click", () => {
    void sendPaymentRequestSubmit().catch(reportError);
  });
  document.getElementById("payment-request-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    void sendPaymentRequestSubmit().catch(reportError);
  });
  document.getElementById("booking-update-form")?.addEventListener("submit", (event) => {
    void saveBookingUpdate(event).catch(reportError);
  });
  document.getElementById("booking-deliverable-form")?.addEventListener("submit", (event) => {
    void uploadBookingDeliverable(event).catch(reportError);
  });
  document.getElementById("admin-booking-message-form")?.addEventListener("submit", (event) => {
    void sendAdminBookingMessage(event).catch(reportError);
  });
  document.getElementById("booking-refund-form")?.addEventListener("submit", (event) => {
    void processBookingRefund(event).catch(reportError);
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
  document.getElementById("portfolio-visibility").addEventListener("change", () => {
    syncPortfolioClientAccessVisibility();
    if (document.getElementById("portfolio-visibility").value === "SPECIFIC_CLIENT") {
      renderPortfolioClientSelector();
    }
  });
  document.getElementById("portfolio-client-search").addEventListener("input", () => {
    renderPortfolioClientSelector();
  });
  document.getElementById("portfolio-client-list").addEventListener("change", (event) => {
    const checkbox = event.target.closest('input[type="checkbox"]');
    if (!checkbox) return;
    if (checkbox.checked) portfolioSelectedClientIds.add(checkbox.value);
    else portfolioSelectedClientIds.delete(checkbox.value);
    const countEl = document.getElementById("portfolio-client-access-count");
    if (countEl) countEl.textContent = `${portfolioSelectedClientIds.size} selected`;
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
  document.getElementById("broadcast-client-search")?.addEventListener("input", renderBroadcastClientChecklist);
  document.getElementById("broadcast-client-checklist")?.addEventListener("change", (event) => {
    const chk = event.target.closest(".comm-client-checkbox");
    if (!chk) return;
    if (chk.checked) state.commSelectedClientIds.add(chk.value);
    else state.commSelectedClientIds.delete(chk.value);
  });
  document.getElementById("broadcast-external-checklist")?.addEventListener("change", (event) => {
    const chk = event.target.closest(".comm-external-checkbox");
    if (!chk) return;
    if (chk.checked) state.commSelectedExternalIds.add(chk.value);
    else state.commSelectedExternalIds.delete(chk.value);
  });
  document.querySelectorAll(".comm-preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyCommPreset(btn.dataset.commPreset));
  });
  document.getElementById("external-contact-form")?.addEventListener("submit", (event) => {
    void saveExternalContactForm(event).catch(reportError);
  });
  document.getElementById("ext-contact-reset-btn")?.addEventListener("click", resetExternalContactForm);
  document.getElementById("comm-history-refresh-btn")?.addEventListener("click", () => {
    void loadCommunicationHistory({ quiet: false });
  });
  document.getElementById("coupons-refresh-btn")?.addEventListener("click", () => {
    void loadCoupons({ quiet: false });
  });
  document.getElementById("coupon-reset-btn")?.addEventListener("click", resetCouponForm);
  document.getElementById("coupon-visibility")?.addEventListener("change", syncCouponFormVisibility);
  document.getElementById("coupon-discount-type")?.addEventListener("change", syncCouponFormVisibility);
  document.getElementById("coupon-client-search")?.addEventListener("input", renderCouponClientChecklist);
  document.getElementById("coupon-client-checklist")?.addEventListener("change", (event) => {
    const chk = event.target.closest(".coupon-client-checkbox");
    if (!chk) return;
    if (chk.checked) state.couponSelectedClientIds.add(chk.value);
    else state.couponSelectedClientIds.delete(chk.value);
  });
  document.getElementById("coupon-form")?.addEventListener("submit", (event) => {
    void saveCouponForm(event).catch(reportError);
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
    clearNavProfileCache();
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
  void renderAvatarBadge(document.getElementById("admin-avatar"), state.client, state.profile);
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
