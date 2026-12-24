import {
  bindDialogCloseButtons,
  bindMobileNavigation,
  emptyState,
  formatDate,
  formatDateTime,
  getPortalClient,
  humanize,
  renderAvatarBadge,
  requirePortalRole,
  setFeedback,
  showDialog,
  escapeHTML
} from "./portal-core.js";
import { formatAccountStatusLabel } from "./account-utils.js";

const PROJECT_URL = "https://fsigcsdmaerpvyqyszwx.supabase.co";
const loading = document.getElementById("dashboard-loading");
const errorBox = document.getElementById("dashboard-error");
const profileContent = document.getElementById("profile-content");
const privateVideoMimeTypes = new Set(["video/mp4", "video/quicktime", "video/webm"]);
let editingVideosLoading = false;
const state = {
  client: null,
  user: null,
  profile: null,
  bookings: [],
  paymentRequests: [],
  payments: [],
  bookingsSchemaPending: false,
  projects: [],
  requests: [],
  notifications: [],
  selectedProjectId: null,
  selectedBookingId: null,
  highlightedPayRequestId: null,
  appliedCoupons: new Map()
};

function showError(message) {
  loading.hidden = true;
  errorBox.textContent = message;
  errorBox.hidden = false;
}

function findBookingForProject(project) {
  if (!project) return null;
  const projectId = typeof project === "string" ? project : project.id;
  const sourceBookingId = typeof project === "object" ? project.source_booking_id : null;
  return state.bookings.find((b) =>
    b.project_id === projectId || (sourceBookingId && b.id === sourceBookingId)
  ) || null;
}

function shortProjectCode(project) {
  const linkedBooking = findBookingForProject(project);
  if (linkedBooking?.booking_code) return `PRJ-${linkedBooking.booking_code.replace(/^PE-/, "")}`;
  return `PRJ-${String(project?.id || "").slice(0, 8).toUpperCase()}`;
}

function resolveProjectServiceType(project) {
  if (project?.service_type) return project.service_type;
  const linkedBooking = findBookingForProject(project);
  if (linkedBooking?.service_type) return linkedBooking.service_type;
  const linkedSr = state.requests.find((r) =>
    r.project_id === project?.id || (project?.source_service_request_id && r.id === project.source_service_request_id)
  );
  return linkedSr?.service_type || "Video Editing";
}

function renderProjectCard(project) {
  const progress = Number(project.progress) || 0;
  const linkedBooking = findBookingForProject(project);
  const serviceLabel = resolveProjectServiceType(project);
  const projectCode = shortProjectCode(project);
  const paymentSummary = linkedBooking
    ? `<p class="payment-meta-line" style="margin-top:6px;"><strong>Quotation:</strong> ${escapeHTML(linkedBooking.total_quoted_paise ? formatCurrencyInr(linkedBooking.total_quoted_paise) : "Pending Quote")} &nbsp;|&nbsp; <span class="status-badge status-${escapeHTML(linkedBooking.payment_status)}">${escapeHTML(humanize(linkedBooking.payment_status))}</span></p>`
    : "";
  return `
    <article class="project-card">
      <div class="project-card-head">
        <div>
          <small class="eyebrow" style="display:block;margin-bottom:4px;">${escapeHTML(projectCode)} · ${escapeHTML(serviceLabel)}</small>
          <h3>${escapeHTML(project.title)}</h3>
          <span class="status-badge status-${escapeHTML(project.status)}">${escapeHTML(humanize(project.status))}</span>
        </div>
      </div>
      <p>${escapeHTML(project.description || "Your project details and updates will appear here.")}</p>
      ${paymentSummary}
      <div class="progress-track" role="progressbar" aria-label="Project progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}"><span style="width:${progress}%"></span></div>
      <div class="progress-caption"><span>Progress</span><strong>${progress}%</strong></div>
      <div class="project-card-footer">
        <small>Created: ${escapeHTML(formatDate(project.created_at))}${project.due_date ? ` · Due: ${escapeHTML(formatDate(project.due_date))}` : ""}</small>
        <button class="text-button project-open-button" type="button" data-project-id="${escapeHTML(project.id)}">Details <span aria-hidden="true">→</span></button>
      </div>
    </article>`;
}

function formatCurrencyInr(paise, fallback = "Pending Quote") {
  if (paise === null || paise === undefined) return fallback;
  const inr = Number(paise) / 100;
  return `INR ${inr.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function getPaymentTypeLabel(pr) {
  if (!pr) return "Custom Payment";
  if (pr.payment_type === "advance") {
    return pr.advance_percentage
      ? `Advance Payment (${Number(pr.advance_percentage)}%)`
      : "Advance Payment";
  }
  if (pr.payment_type === "balance") return "Remaining Balance";
  return "Full Payment";
}

function isRequestExpired(pr) {
  return Boolean(pr?.status === "expired" || (pr?.expires_at && new Date(pr.expires_at).getTime() <= Date.now()));
}

function renderOrders() {
  const table = document.getElementById("client-orders-table");
  const counter = document.getElementById("client-orders-count");
  const metric = document.getElementById("client-orders-metric");
  if (metric) metric.textContent = state.bookingsSchemaPending ? "—" : String(state.bookings.length);
  if (counter) {
    counter.textContent = String(state.bookings.length);
    counter.hidden = state.bookings.length === 0;
  }
  if (!table) return;

  if (state.bookingsSchemaPending) {
    table.innerHTML = '<tr><td class="table-empty" colspan="8">Online orders setup is pending activation.</td></tr>';
    return;
  }

  if (!state.bookings.length) {
    table.innerHTML = '<tr><td class="table-empty" colspan="8">No project requests yet. Click New Project Request to begin.</td></tr>';
    return;
  }

  table.innerHTML = state.bookings.map((booking) => {
    const quoted = booking.total_quoted_paise;
    const paid = Number(booking.amount_paid_paise || 0);
    const remaining = quoted ? Math.max(0, quoted - paid) : null;
    const amountHtml = quoted
      ? `<strong>${escapeHTML(formatCurrencyInr(quoted))}</strong><small class="table-subtext">Paid: ${escapeHTML(formatCurrencyInr(paid))} · Bal: ${escapeHTML(formatCurrencyInr(remaining))}</small>`
      : '<strong>Pending Quote</strong><small class="table-subtext">Studio will quote shortly</small>';

    return `
      <tr>
        <td><strong>${escapeHTML(booking.booking_code)}</strong></td>
        <td>${escapeHTML(booking.project_title)}</td>
        <td>${escapeHTML(booking.service_type)}</td>
        <td>${amountHtml}</td>
        <td><span class="status-badge status-${escapeHTML(booking.payment_status)}">${escapeHTML(humanize(booking.payment_status))}</span></td>
        <td><span class="status-badge status-${escapeHTML(booking.order_status)}">${escapeHTML(humanize(booking.order_status))}</span></td>
        <td>
          <small class="table-subtext">Requested: ${escapeHTML(formatDate(booking.created_at))}</small>
          <small class="table-subtext">Delivery: ${escapeHTML(booking.expected_delivery_date ? formatDate(booking.expected_delivery_date) : "Pending")}</small>
        </td>
        <td><button class="text-button order-open-button" type="button" data-order-id="${escapeHTML(booking.id)}">Manage / Details →</button></td>
      </tr>`;
  }).join("");
}

function renderPayments() {
  const reqList = document.getElementById("client-payment-requests-list");
  const historyTable = document.getElementById("client-payments-history-table");
  const payCount = document.getElementById("client-payments-count");
  const bookingsById = new Map(state.bookings.map((b) => [b.id, b]));
  const requestsById = new Map(state.paymentRequests.map((r) => [r.id, r]));

  const actionableCount = state.paymentRequests.filter((r) =>
    ["sent", "accepted", "failed"].includes(r.status) &&
    r.client_decision !== "rejected" &&
    !isRequestExpired(r)
  ).length;

  if (payCount) {
    payCount.textContent = String(actionableCount);
    payCount.hidden = actionableCount === 0;
  }

  if (reqList) {
    if (state.bookingsSchemaPending) {
      reqList.innerHTML = emptyState("Payment requests setup is pending activation.");
    } else if (!state.paymentRequests.length) {
      reqList.innerHTML = emptyState("No private quotations have been sent to your account yet.");
    } else {
      reqList.innerHTML = state.paymentRequests.map((pr) => {
        const booking = bookingsById.get(pr.booking_id);
        const expired = isRequestExpired(pr);
        const effectiveStatus = expired && !["paid", "cancelled", "rejected"].includes(pr.status) ? "expired" : pr.status;
        const canAct = !expired && ["sent", "accepted", "failed"].includes(pr.status) && pr.client_decision !== "rejected";
        const isHighlighted = state.highlightedPayRequestId === pr.id;
        const appliedCoupon = canAct ? state.appliedCoupons.get(pr.id) || null : null;
        const basePayablePaise = Number(pr.original_payable_amount_paise ?? pr.payable_amount_paise ?? 0);
        const baseTotalPaise = Number(pr.original_total_project_paise ?? pr.total_project_paise ?? 0);
        const activeDiscountPaise = appliedCoupon
          ? Number(appliedCoupon.discount_paise || 0)
          : Number(pr.discount_paise || 0);
        const activeCouponCode = appliedCoupon
          ? appliedCoupon.coupon_code
          : (pr.coupon_code || null);
        const displayTotalPaise = appliedCoupon
          ? Number(appliedCoupon.final_total_project_paise || pr.total_project_paise)
          : Number(pr.total_project_paise || 0);
        const displayPayablePaise = appliedCoupon
          ? Number(appliedCoupon.final_payable_paise || pr.payable_amount_paise)
          : Number(pr.payable_amount_paise || 0);
        const displayRemainingPaise = Number(pr.remaining_balance_paise || 0);
        return `
          <article class="stack-item payment-request-card${isHighlighted ? " is-highlighted" : ""}" id="pr-card-${escapeHTML(pr.id)}">
            <div class="stack-item-title">
              <span>${escapeHTML(pr.request_code)} · ${escapeHTML(booking?.project_title || "Editing Project")}</span>
              <span class="inline-badges">
                <span class="status-badge status-${escapeHTML(effectiveStatus)}">${escapeHTML(humanize(effectiveStatus))}</span>
                <span class="status-badge status-${escapeHTML(pr.client_decision === "accepted" ? "completed" : pr.client_decision === "rejected" ? "cancelled" : "pending")}">Client: ${escapeHTML(humanize(pr.client_decision))}</span>
              </span>
            </div>
            <p class="payment-meta-line">
              <strong>Booking ID:</strong> ${escapeHTML(booking?.booking_code || "—")}
              &nbsp;|&nbsp;
              <strong>Type:</strong> ${escapeHTML(getPaymentTypeLabel(pr))}
              &nbsp;|&nbsp;
              <strong>Expires:</strong> ${escapeHTML(formatDateTime(pr.expires_at))}
            </p>
            <div class="payment-breakdown-grid">
              <div><small>Total Quotation</small><strong>${escapeHTML(formatCurrencyInr(displayTotalPaise))}</strong>${activeDiscountPaise > 0 && baseTotalPaise > displayTotalPaise ? `<small class="table-subtext"><s>${escapeHTML(formatCurrencyInr(baseTotalPaise))}</s></small>` : ""}</div>
              <div><small>Payable Now</small><strong class="gold-amount">${escapeHTML(formatCurrencyInr(displayPayablePaise))}</strong>${activeDiscountPaise > 0 && basePayablePaise > displayPayablePaise ? `<small class="discount-text">Coupon ${escapeHTML(activeCouponCode || "")}: -${escapeHTML(formatCurrencyInr(activeDiscountPaise))}</small>` : ""}</div>
              <div><small>Remaining Balance After Pay</small><strong>${escapeHTML(formatCurrencyInr(displayRemainingPaise))}</strong></div>
            </div>
            ${pr.instructions ? `<p class="quotation-instructions"><strong>Studio Note:</strong> ${escapeHTML(pr.instructions)}</p>` : ""}
            ${canAct ? `
              <div class="pr-coupon-box">
                <label for="pr-coupon-input-${escapeHTML(pr.id)}">Have a coupon code?</label>
                <div class="coupon-apply-row">
                  <input id="pr-coupon-input-${escapeHTML(pr.id)}" type="text" maxlength="40" value="${escapeHTML(activeCouponCode || "")}" placeholder="Enter coupon code (e.g. SAVE10)" ${appliedCoupon ? "readonly" : ""}>
                  ${appliedCoupon
                    ? `<button class="button button-quiet pr-remove-coupon-btn" type="button" data-pr-id="${escapeHTML(pr.id)}">Remove</button>`
                    : `<button class="button button-quiet pr-apply-coupon-btn" type="button" data-pr-id="${escapeHTML(pr.id)}">Apply Coupon</button>`}
                </div>
                ${appliedCoupon
                  ? `<div class="coupon-applied-pill">✓ ${escapeHTML(appliedCoupon.coupon_code)} applied — You save ${escapeHTML(formatCurrencyInr(appliedCoupon.discount_paise))}</div>`
                  : ""}
              </div>
              <div class="dialog-actions" style="margin-top:10px;">
                ${pr.client_decision === "pending" ? `<button class="button button-quiet pr-decision-btn" type="button" data-pr-id="${escapeHTML(pr.id)}" data-decision="accepted">Accept Quotation</button>` : ""}
                <button class="button button-primary pr-pay-btn" type="button" data-pr-id="${escapeHTML(pr.id)}">Pay Now (${escapeHTML(formatCurrencyInr(displayPayablePaise))}) →</button>
                ${pr.client_decision === "pending" ? `<button class="button button-danger pr-decision-btn" type="button" data-pr-id="${escapeHTML(pr.id)}" data-decision="rejected">Reject</button>` : ""}
              </div>
            ` : ""}
          </article>`;
      }).join("");
    }
  }

  if (historyTable) {
    if (!state.payments.length) {
      historyTable.innerHTML = '<tr><td class="table-empty" colspan="9">No payment transactions recorded yet.</td></tr>';
      return;
    }

    historyTable.innerHTML = state.payments.map((pay) => {
      const booking = bookingsById.get(pay.booking_id);
      const pr = requestsById.get(pay.payment_request_id);
      const totalQuoted = pay.total_project_paise ?? booking?.total_quoted_paise;
      const remBalance = pay.remaining_balance_after_paise;
      const canDownloadReceipt = ["captured", "partially_refunded"].includes(pay.status);
      const gatewayPayId = pay.gateway_payment_id || pay.razorpay_payment_id;
      const gatewayOrderId = pay.gateway_order_id || pay.razorpay_order_id;
      return `
        <tr>
          <td>
            <strong>${escapeHTML(booking?.booking_code || "—")}</strong>
            <small class="table-subtext">${escapeHTML(booking?.project_title || "Editing Project")}</small>
          </td>
          <td>
            <strong>${escapeHTML(pr?.request_code || booking?.booking_code || "—")}</strong>
            <small class="table-subtext">${escapeHTML(getPaymentTypeLabel(pr))}</small>
          </td>
          <td><strong>${escapeHTML(formatCurrencyInr(pay.amount_paise))}</strong>${pay.discount_paise > 0 && pay.coupon_code ? `<small class="discount-text">Coupon ${escapeHTML(pay.coupon_code)} (-${escapeHTML(formatCurrencyInr(pay.discount_paise))})</small>` : ""}</td>
          <td>
            <span>${escapeHTML(formatCurrencyInr(totalQuoted))}</span>
            <small class="table-subtext">Bal: ${escapeHTML(remBalance !== null && remBalance !== undefined ? formatCurrencyInr(remBalance) : "—")}</small>
          </td>
          <td>
            <small class="table-subtext">Pay: ${escapeHTML(gatewayPayId || "Pending")}</small>
            <small class="table-subtext">Ord: ${escapeHTML(gatewayOrderId || "—")}</small>
          </td>
          <td>${escapeHTML(pay.method ? pay.method.toUpperCase() : "—")}</td>
          <td>${escapeHTML(formatDateTime(pay.created_at))}</td>
          <td>
            <span class="status-badge status-${escapeHTML(pay.status)}">${escapeHTML(humanize(pay.status))}</span>
            ${pay.failure_reason ? `<small class="table-subtext">${escapeHTML(pay.failure_reason)}</small>` : ""}
          </td>
          <td>
            ${canDownloadReceipt
              ? `<button class="text-button download-receipt-btn" type="button" data-payment-id="${escapeHTML(pay.id)}">Download Receipt ↓</button>`
              : "—"}
          </td>
        </tr>`;
    }).join("");
  }
}

function downloadPaymentReceipt(paymentId) {
  const pay = state.payments.find((p) => p.id === paymentId);
  if (!pay) return;
  const booking = state.bookings.find((b) => b.id === pay.booking_id);
  const pr = state.paymentRequests.find((r) => r.id === pay.payment_request_id);
  const paidDate = formatDateTime(pay.created_at);
  const bookingCode = booking?.booking_code || "PE";
  const reqRef = pr?.request_code || bookingCode;
  const methodRow = pay.method
    ? `<tr><td>Payment Method</td><td>${escapeHTML(pay.method.toUpperCase())}</td></tr>`
    : "";

  const receiptHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Payment Receipt - ${escapeHTML(bookingCode)}</title>
  <style>
    body { margin:0; padding:32px; background:#101820; color:#D0D5D8; font-family:Arial,sans-serif; }
    .card { max-width:640px; margin:0 auto; background:#192630; border:1px solid rgba(198,166,107,0.35); border-radius:16px; padding:32px; }
    .eyebrow { color:#C6A66B; font-size:11px; letter-spacing:0.16em; font-weight:700; margin:0 0 8px; }
    h1 { color:#F4F0E8; margin:0 0 18px; font-size:24px; }
    table { width:100%; border-collapse:collapse; margin:16px 0 22px; }
    td { padding:10px 4px; border-bottom:1px solid rgba(198,166,107,0.14); font-size:14px; }
    td:last-child { text-align:right; color:#F4F0E8; font-weight:600; }
    .total { color:#C6A66B !important; font-size:17px !important; }
    .foot { color:#84919A; font-size:12px; line-height:1.6; }
  </style>
</head>
<body>
  <div class="card">
    <p class="eyebrow">PRIYATAM EDITS &middot; OFFICIAL PAYMENT RECEIPT</p>
    <h1>Verified Transaction Receipt</h1>
    <table>
      <tr><td>Customer Name</td><td>${escapeHTML(booking?.client_name || state.profile?.full_name || "Client")}</td></tr>
      <tr><td>Customer Email</td><td>${escapeHTML(booking?.client_email || state.user?.email || "")}</td></tr>
      <tr><td>Project Name</td><td>${escapeHTML(booking?.project_title || "Editing Project")}</td></tr>
      <tr><td>Booking ID</td><td>${escapeHTML(bookingCode)}</td></tr>
      <tr><td>Transaction Reference</td><td>${escapeHTML(reqRef)}</td></tr>
      <tr><td>Payment Status</td><td>${escapeHTML(humanize(pay.status).toUpperCase())}</td></tr>
      ${pay.discount_paise > 0 && pay.original_amount_paise ? `<tr><td>Original Payable</td><td>${escapeHTML(formatCurrencyInr(pay.original_amount_paise))}</td></tr>` : ""}
      ${pay.discount_paise > 0 && pay.coupon_code ? `<tr><td>Coupon Discount (${escapeHTML(pay.coupon_code)})</td><td style="color:#9CE0A9;">-${escapeHTML(formatCurrencyInr(pay.discount_paise))}</td></tr>` : ""}
      <tr><td>Amount Paid</td><td class="total">${escapeHTML(formatCurrencyInr(pay.amount_paise))}</td></tr>
      <tr><td>Total Project Quotation</td><td>${escapeHTML(formatCurrencyInr(pay.total_project_paise ?? booking?.total_quoted_paise))}</td></tr>
      <tr><td>Remaining Balance</td><td>${escapeHTML(formatCurrencyInr(pay.remaining_balance_after_paise ?? 0))}</td></tr>
      <tr><td>Currency</td><td>${escapeHTML(pay.currency || "INR")}</td></tr>
      <tr><td>${escapeHTML(pay.payment_gateway === "razorpay" || (!pay.gateway_payment_id && pay.razorpay_payment_id) ? "Razorpay" : "Cashfree")} Payment ID</td><td>${escapeHTML(pay.gateway_payment_id || pay.razorpay_payment_id || "—")}</td></tr>
      <tr><td>${escapeHTML(pay.payment_gateway === "razorpay" || (!pay.gateway_order_id && pay.razorpay_order_id) ? "Razorpay" : "Cashfree")} Order ID</td><td>${escapeHTML(pay.gateway_order_id || pay.razorpay_order_id || "—")}</td></tr>
      ${methodRow}
      <tr><td>Payment Date &amp; Time</td><td>${escapeHTML(paidDate)}</td></tr>
    </table>
    <p class="foot">Priyatam Edits &middot; Owner: Priyatam Kumar &middot; Rohtak, Haryana<br>Support: Priyatamkumar84@gmail.com &middot; WhatsApp: +91 62057 06883</p>
  </div>
</body>
</html>`;

  const blob = new Blob([receiptHtml], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Priyatam_Edits_Receipt_${bookingCode}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function handlePaymentDecision(requestId, decision) {
  const feedback = document.getElementById("client-payments-feedback");
  setFeedback(feedback, decision === "accepted" ? "Accepting quotation…" : "Declining quotation…");
  const { error } = await state.client
    .from("payment_requests")
    .update({ client_decision: decision })
    .eq("id", requestId);

  if (error) {
    setFeedback(feedback, error.message || "Could not update quotation response.", "error");
    return;
  }
  setFeedback(feedback, decision === "accepted"
    ? "Quotation accepted. Click Pay Now to proceed with Cashfree checkout."
    : "Quotation declined. Our studio team has been notified.", "success");
  await loadPortalData();
}

async function callPaymentEdgeFunction(fnName, payload) {
  const { data: sessionData } = await state.client.auth.getSession();
  const token = sessionData?.session?.access_token;
  const pubKey = window.PRIYATAM_SUPABASE_CONFIG?.publishableKey;
  if (!token || !pubKey) {
    throw new Error("Session expired. Please sign in again.");
  }
  const response = await fetch(`${PROJECT_URL}/functions/v1/${fnName}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`,
      "apikey": pubKey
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
    const err = new Error(body?.error || `Payment request failed (${response.status}).`);
    err.status = response.status;
    err.body = body;
    throw err;
  }
  return body;
}

async function applyCouponToRequest(requestId) {
  const feedback = document.getElementById("client-payments-feedback");
  const input = document.getElementById(`pr-coupon-input-${requestId}`);
  const code = String(input?.value || "").trim().toUpperCase();
  if (!code) {
    setFeedback(feedback, "Enter a coupon code to apply.", "error");
    return;
  }
  try {
    setFeedback(feedback, `Validating coupon ${code}…`);
    const res = await callPaymentEdgeFunction("coupon-action", {
      action: "validate_coupon",
      payment_request_id: requestId,
      coupon_code: code
    });
    state.appliedCoupons.set(requestId, res);
    setFeedback(
      feedback,
      `${res.coupon_code} applied! Discount of ${formatCurrencyInr(res.discount_paise)} applied — new payable amount is ${formatCurrencyInr(res.final_payable_paise)}.`,
      "success"
    );
    renderPayments();
  } catch (err) {
    state.appliedCoupons.delete(requestId);
    setFeedback(feedback, err?.message || "Could not apply coupon code.", "error");
  }
}

function removeCouponFromRequest(requestId) {
  const feedback = document.getElementById("client-payments-feedback");
  state.appliedCoupons.delete(requestId);
  setFeedback(feedback, "Coupon removed. Showing original quotation amount.");
  renderPayments();
}

async function launchCashfreeCheckout(requestId) {
  const feedback = document.getElementById("client-payments-feedback");
  const pr = state.paymentRequests.find((r) => r.id === requestId);
  if (!pr) return;

  const applied = state.appliedCoupons.get(requestId);
  try {
    setFeedback(feedback, `Initializing secure Cashfree checkout for ${pr.request_code}…`);
    const orderData = await callPaymentEdgeFunction("create-payment-order", {
      payment_request_id: requestId,
      ...(applied?.coupon_code ? { coupon_code: applied.coupon_code } : {})
    });
    if (typeof window.Cashfree !== "function") {
      throw new Error("Cashfree Checkout SDK failed to load. Please refresh and try again.");
    }
    if (!orderData?.payment_session_id || !orderData?.order_id) {
      throw new Error("Invalid Cashfree payment session received.");
    }

    const cashfree = window.Cashfree({
      mode: orderData.cashfree_mode === "sandbox" ? "sandbox" : "production"
    });

    const result = await cashfree.checkout({
      paymentSessionId: orderData.payment_session_id,
      redirectTarget: "_modal"
    });

    if (result?.redirect) {
      return;
    }

    setFeedback(feedback, "Verifying Cashfree payment status with server…");
    try {
      const verified = await callPaymentEdgeFunction("verify-payment", {
        payment_request_id: requestId,
        order_id: orderData.order_id
      });
      if (verified?.verified) {
        const statusParams = new URLSearchParams({
          booking_id: orderData.booking_id,
          payment_request_id: requestId,
          code: orderData.booking_code,
          status: verified.payment_status === "partial_paid" ? "partial_paid" : "paid",
          payment_id: verified.payment_id || "",
          order_id: verified.order_id || orderData.order_id,
          gateway: "cashfree"
        });
        window.location.assign(`payment-status.html?${statusParams.toString()}`);
        return;
      }

      if (verified?.payment_status === "pending") {
        setFeedback(
          feedback,
          verified.message || `Payment for ${pr.request_code} is pending confirmation from your bank or UPI app.`
        );
      } else {
        const dismissMsg = result?.error?.message
          ? result.error.message
          : `Checkout closed for ${pr.request_code}. Your quotation stays open until expiry.`;
        setFeedback(feedback, dismissMsg, "error");
      }
      await loadPortalData();
    } catch (verifyErr) {
      setFeedback(
        feedback,
        verifyErr?.message || result?.error?.message || "Payment could not be completed. Please retry.",
        "error"
      );
      await loadPortalData();
    }
  } catch (err) {
    setFeedback(feedback, err?.message || "Unable to open Cashfree Checkout.", "error");
  }
}

function renderProjects() {
  const recent = document.getElementById("client-recent-projects");
  const all = document.getElementById("client-all-projects");
  const table = document.getElementById("client-projects-table");
  const content = state.projects.length
    ? state.projects.map(renderProjectCard).join("")
    : emptyState("Your project space is ready. New projects appear here once activated or paid.");
  recent.innerHTML = content;
  all.innerHTML = content;

  if (table) {
    table.innerHTML = state.projects.length
      ? state.projects.map((project) => {
        const linkedBooking = findBookingForProject(project);
        const payStatus = linkedBooking?.payment_status || "quote_pending";
        const serviceLabel = resolveProjectServiceType(project);
        return `
          <tr>
            <td><strong>${escapeHTML(project.title)}</strong></td>
            <td><strong>${escapeHTML(shortProjectCode(project))}</strong>${linkedBooking?.booking_code ? `<small class="table-subtext">${escapeHTML(linkedBooking.booking_code)}</small>` : ""}</td>
            <td>${escapeHTML(serviceLabel)}</td>
            <td><span class="status-badge status-${escapeHTML(project.status)}">${escapeHTML(humanize(project.status))}</span></td>
            <td><span class="status-badge status-${escapeHTML(payStatus)}">${escapeHTML(linkedBooking ? humanize(payStatus) : "No payment needed")}</span></td>
            <td>${escapeHTML(formatDate(project.created_at))}</td>
            <td><button class="text-button project-open-button" type="button" data-project-id="${escapeHTML(project.id)}">Open →</button></td>
          </tr>`;
      }).join("")
      : '<tr><td class="table-empty" colspan="7">No projects created for your account yet.</td></tr>';
  }
}

function buildUnifiedClientRequests() {
  const seenBookingIds = new Set();
  const rows = [];

  for (const request of state.requests) {
    const linkedBooking = state.bookings.find((b) =>
      b.service_request_id === request.id || (request.project_id && b.project_id === request.project_id)
    );
    if (linkedBooking) seenBookingIds.add(linkedBooking.id);
    rows.push({
      requestId: linkedBooking?.booking_code || `SR-${String(request.id).slice(0, 8).toUpperCase()}`,
      serviceName: linkedBooking?.project_title || request.service_type,
      serviceSub: linkedBooking ? request.service_type : "",
      requestDate: request.created_at,
      quotationPaise: linkedBooking?.total_quoted_paise ?? null,
      requestStatus: linkedBooking?.order_status || request.status,
      paymentStatus: linkedBooking?.payment_status || (request.status === "accepted" ? "quote_pending" : "not_quoted"),
      bookingId: linkedBooking?.id || null,
      projectId: request.project_id || linkedBooking?.project_id || null
    });
  }

  for (const booking of state.bookings) {
    if (seenBookingIds.has(booking.id)) continue;
    rows.push({
      requestId: booking.booking_code,
      serviceName: booking.project_title || booking.service_type,
      serviceSub: booking.service_type,
      requestDate: booking.created_at,
      quotationPaise: booking.total_quoted_paise ?? null,
      requestStatus: booking.order_status,
      paymentStatus: booking.payment_status,
      bookingId: booking.id,
      projectId: booking.project_id || null
    });
  }

  return rows.sort((a, b) => new Date(b.requestDate).getTime() - new Date(a.requestDate).getTime());
}

function renderRequests() {
  const reqTable = document.getElementById("client-requests-table");
  if (reqTable) {
    const unified = buildUnifiedClientRequests();
    reqTable.innerHTML = unified.length
      ? unified.map((row) => {
        const quoteText = row.quotationPaise ? formatCurrencyInr(row.quotationPaise) : "Pending Quote";
        const actionBtn = row.bookingId
          ? `<button class="text-button order-open-button" type="button" data-order-id="${escapeHTML(row.bookingId)}">View Details →</button>`
          : (row.projectId
            ? `<button class="text-button project-open-button" type="button" data-project-id="${escapeHTML(row.projectId)}">View Project →</button>`
            : "—");
        return `
          <tr>
            <td><strong>${escapeHTML(row.requestId)}</strong></td>
            <td><strong>${escapeHTML(row.serviceName)}</strong>${row.serviceSub ? `<small class="table-subtext">${escapeHTML(row.serviceSub)}</small>` : ""}</td>
            <td>${escapeHTML(formatDate(row.requestDate))}</td>
            <td>${escapeHTML(quoteText)}</td>
            <td><span class="status-badge status-${escapeHTML(row.requestStatus)}">${escapeHTML(humanize(row.requestStatus))}</span></td>
            <td><span class="status-badge status-${escapeHTML(row.paymentStatus)}">${escapeHTML(humanize(row.paymentStatus))}</span></td>
            <td>${actionBtn}</td>
          </tr>`;
      }).join("")
      : '<tr><td class="table-empty" colspan="7">No requests submitted yet.</td></tr>';
  }

  const list = document.getElementById("client-requests-list");
  if (!state.requests.length) {
    list.innerHTML = emptyState("No service requests yet.");
    return;
  }
  const projectsById = new Map(state.projects.map((p) => [p.id, p]));
  list.innerHTML = state.requests.map((request) => {
    const linkedProj = request.project_id ? projectsById.get(request.project_id) : null;
    const linkedBooking = state.bookings.find((b) =>
      b.service_request_id === request.id || (request.project_id && b.project_id === request.project_id)
    );
    const metaParts = [`Submitted ${formatDate(request.created_at)}`];
    if (linkedProj) metaParts.push(`Project: ${linkedProj.title}`);
    if (linkedBooking) {
      metaParts.push(
        `Quote: ${linkedBooking.total_quoted_paise ? formatCurrencyInr(linkedBooking.total_quoted_paise) : "Pending"} (${humanize(linkedBooking.payment_status)})`
      );
    }
    return `
      <article class="stack-item">
        <div class="stack-item-title"><span>${escapeHTML(request.service_type)}</span><span class="status-badge status-${escapeHTML(request.status)}">${escapeHTML(humanize(request.status))}</span></div>
        <p>${escapeHTML(request.brief)}</p>
        <small>${escapeHTML(metaParts.join(" · "))}</small>
      </article>`;
  }).join("");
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
        <div class="inline-badges" style="margin-bottom:6px;">
          ${video.badgeLabel ? `<span class="status-badge status-members_only">${escapeHTML(video.badgeLabel)}</span>` : ""}
        </div>
        <h3>${escapeHTML(video.title || video.fileName)}</h3>
        <p>${escapeHTML(video.subtitle || video.projectTitle || "")}</p>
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
    const projectsById = new Map(state.projects.map((project) => [project.id, project]));

    const [deliverablesRes, assignedPortfolioRes] = await Promise.all([
      projectIds.length
        ? state.client
            .from("project_deliverables")
            .select("id, project_id, file_name, storage_path, created_at")
            .in("project_id", projectIds)
            .order("created_at", { ascending: false })
        : Promise.resolve({ data: [], error: null }),
      state.client
        .from("portfolio_items")
        .select("id, title, category, description, created_for, storage_path, visibility, published, display_order, created_at")
        .eq("visibility", "SPECIFIC_CLIENT")
        .eq("published", true)
        .not("storage_path", "is", null)
        .order("display_order", { ascending: true })
        .order("created_at", { ascending: false })
    ]);

    if (deliverablesRes.error) throw deliverablesRes.error;
    if (assignedPortfolioRes.error && !["42703", "PGRST204"].includes(assignedPortfolioRes.error.code)) {
      throw assignedPortfolioRes.error;
    }

    const deliverableVideos = await Promise.all((deliverablesRes.data || []).map(async (item) => {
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
        title: item.file_name,
        fileName: item.file_name,
        subtitle: projectsById.get(item.project_id)?.title || "Client project",
        badgeLabel: "Project Deliverable",
        createdAt: item.created_at,
        signedUrl: signedUrlError ? null : signed?.signedUrl || null
      };
    }));

    const assignedVideos = await Promise.all((assignedPortfolioRes.data || []).map(async (item) => {
      if (typeof item.storage_path !== "string" || !item.storage_path.startsWith("portfolio/")) return null;
      const { data: signed, error: signedUrlError } = await state.client.storage
        .from("portfolio-media")
        .createSignedUrl(item.storage_path, 120);
      if (signedUrlError) {
        console.error("Could not create an assigned portfolio video link.", { code: signedUrlError.code });
      }
      const catLabel = humanize(item.category);
      const subtitle = item.created_for
        ? `${catLabel} · Created for ${item.created_for}`
        : `${catLabel} · Exclusive showcase`;
      return {
        title: item.title,
        fileName: item.title,
        subtitle,
        badgeLabel: "Client Exclusive",
        createdAt: item.created_at,
        signedUrl: signedUrlError ? null : signed?.signedUrl || null
      };
    }));

    const combined = [...assignedVideos.filter(Boolean), ...deliverableVideos.filter(Boolean)]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    renderEditingVideos(combined);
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

async function loadClientProjectsWithFallback() {
  const fullSelect = "id, client_id, title, description, service_type, status, progress, due_date, source_service_request_id, source_booking_id, source_payment_request_id, created_at, updated_at";
  const primary = await state.client.from("projects")
    .select(fullSelect)
    .eq("client_id", state.user.id)
    .order("created_at", { ascending: false });
  if (!primary.error) return primary;

  if (["42703", "PGRST204"].includes(primary.error.code)) {
    return state.client.from("projects")
      .select("id, client_id, title, description, status, progress, due_date, created_at, updated_at")
      .eq("client_id", state.user.id)
      .order("created_at", { ascending: false });
  }
  return primary;
}

async function loadPortalData() {
  const [projectResult, requestResult, notificationResult] = await Promise.all([
    loadClientProjectsWithFallback(),
    state.client.from("service_requests")
      .select("id, project_id, service_type, brief, status, created_at")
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

  const [bookingsResult, prResult, payResult] = await Promise.all([
    state.client.from("bookings").select("*").eq("client_id", state.user.id).order("created_at", { ascending: false }),
    state.client.from("payment_requests").select("*").eq("client_id", state.user.id).order("created_at", { ascending: false }),
    state.client.from("booking_payments").select("*").eq("client_id", state.user.id).order("created_at", { ascending: false })
  ]);

  if (bookingsResult.error && ["42P01", "PGRST205"].includes(bookingsResult.error.code)) {
    state.bookings = [];
    state.paymentRequests = [];
    state.payments = [];
    state.bookingsSchemaPending = true;
  } else {
    if (bookingsResult.error) throw bookingsResult.error;
    state.bookings = bookingsResult.data || [];
    state.paymentRequests = prResult.error ? [] : (prResult.data || []);
    state.payments = payResult.error ? [] : (payResult.data || []);
    state.bookingsSchemaPending = false;
  }

  const active = state.projects.filter((project) => ["planned", "in_progress", "review"].includes(project.status)).length;
  const completed = state.projects.filter((project) => project.status === "completed").length;
  const openRequests =
    state.requests.filter((request) => ["pending", "accepted", "in_progress"].includes(request.status)).length +
    state.bookings.filter((b) =>
      !b.service_request_id &&
      ["quote_pending", "payment_requested", "failed"].includes(String(b.payment_status || "")) &&
      !["cancelled", "refunded"].includes(String(b.order_status || ""))
    ).length;

  document.getElementById("client-active-count").textContent = String(active);
  document.getElementById("client-completed-count").textContent = String(completed);
  document.getElementById("client-request-count").textContent = String(openRequests);
  renderOrders();
  renderPayments();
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

async function loadOrderMessages(bookingId) {
  const list = document.getElementById("order-message-list");
  if (!list) return;
  list.innerHTML = emptyState("Loading conversation…");
  const { data, error } = await state.client
    .from("booking_messages")
    .select("id, sender_id, body, created_at")
    .eq("booking_id", bookingId)
    .order("created_at", { ascending: true });
  if (error) {
    list.innerHTML = emptyState("Order messages could not be loaded.");
    return;
  }
  list.innerHTML = data.length
    ? data.map((msg) => `
      <article class="message-bubble ${msg.sender_id === state.user.id ? "is-mine" : ""}">
        <p>${escapeHTML(msg.body)}</p>
        <time>${msg.sender_id === state.user.id ? "You" : "Priyatam Edits"} · ${escapeHTML(formatDateTime(msg.created_at))}</time>
      </article>`).join("")
    : emptyState("No messages yet. Ask a question or send feedback below.");
  list.scrollTop = list.scrollHeight;
}

async function showOrderDetails(bookingId) {
  const booking = state.bookings.find((item) => item.id === bookingId);
  if (!booking) return;

  state.selectedBookingId = booking.id;
  document.getElementById("order-detail-code").textContent = `ORDER ${booking.booking_code}`;
  document.getElementById("order-detail-title").textContent = booking.project_title;
  document.getElementById("order-message-booking-id").value = booking.id;
  document.getElementById("order-revision-booking-id").value = booking.id;
  setFeedback(document.getElementById("order-message-feedback"), "");
  setFeedback(document.getElementById("order-revision-feedback"), "");

  const payWrap = document.getElementById("order-pay-actions");
  const payBtn = document.getElementById("order-pay-now-btn");
  const activePr = state.paymentRequests.find((r) =>
    r.booking_id === booking.id &&
    ["sent", "accepted", "failed"].includes(r.status) &&
    r.client_decision !== "rejected" &&
    !isRequestExpired(r)
  );
  payWrap.hidden = !activePr;
  payBtn.onclick = () => {
    document.getElementById("order-detail-dialog").close();
    state.highlightedPayRequestId = activePr?.id || null;
    renderPayments();
    switchView("payments");
  };

  const revForm = document.getElementById("order-revision-form");
  revForm.hidden = booking.order_status !== "review";

  const detail = document.getElementById("order-detail-content");
  detail.innerHTML = '<div class="empty-state">Loading order files &amp; payment history…</div>';
  showDialog(document.getElementById("order-detail-dialog"));

  const [payRes, delivRes] = await Promise.all([
    state.client
      .from("booking_payments")
      .select("payment_gateway, gateway_order_id, gateway_payment_id, razorpay_order_id, razorpay_payment_id, amount_paise, method, status, created_at")
      .eq("booking_id", booking.id)
      .order("created_at", { ascending: false }),
    state.client
      .from("booking_deliverables")
      .select("id, file_name, storage_path, created_at")
      .eq("booking_id", booking.id)
      .order("created_at", { ascending: false })
  ]);

  const refList = Array.isArray(booking.reference_files) ? booking.reference_files : [];
  const signedRefs = await Promise.all(refList.map(async (ref) => {
    if (!ref?.storage_path) return "";
    const { data, error } = await state.client.storage
      .from("booking-files")
      .createSignedUrl(ref.storage_path, 120);
    return error || !data?.signedUrl
      ? `<li>${escapeHTML(ref.file_name || "Reference file")} <small>(unavailable)</small></li>`
      : `<li><a href="${escapeHTML(data.signedUrl)}" target="_blank" rel="noopener noreferrer">${escapeHTML(ref.file_name || "Reference")} ↗</a></li>`;
  }));

  const deliverables = delivRes.data || [];
  const signedDeliverables = await Promise.all(deliverables.map(async (item) => {
    const { data, error } = await state.client.storage
      .from("booking-files")
      .createSignedUrl(item.storage_path, 180);
    return error || !data?.signedUrl
      ? `<li>${escapeHTML(item.file_name)} <small>(download temporarily unavailable)</small></li>`
      : `<li><a href="${escapeHTML(data.signedUrl)}" target="_blank" rel="noopener noreferrer">${escapeHTML(item.file_name)} (Download ↗)</a></li>`;
  }));

  const payments = payRes.data || [];
  detail.innerHTML = `
    <div class="project-detail-block">
      <div class="inline-badges">
        <span class="status-badge status-${escapeHTML(booking.payment_status)}">Payment: ${escapeHTML(humanize(booking.payment_status))}</span>
        <span class="status-badge status-${escapeHTML(booking.order_status)}">Order: ${escapeHTML(humanize(booking.order_status))}</span>
      </div>
      <p><strong>Service:</strong> ${escapeHTML(booking.service_type)} &nbsp;|&nbsp; <strong>Total Quoted:</strong> ${escapeHTML(formatCurrencyInr(booking.total_quoted_paise))} &nbsp;|&nbsp; <strong>Paid:</strong> ${escapeHTML(formatCurrencyInr(booking.amount_paid_paise || 0))}</p>
      <p><strong>Booked:</strong> ${escapeHTML(formatDate(booking.created_at))} &nbsp;|&nbsp; <strong>Expected Delivery:</strong> ${escapeHTML(booking.expected_delivery_date ? formatDate(booking.expected_delivery_date) : "To be scheduled")}</p>
      <p>${escapeHTML(booking.project_description)}</p>
      ${booking.special_instructions ? `<p><strong>Special instructions:</strong> ${escapeHTML(booking.special_instructions)}</p>` : ""}

      <h3>Completed Deliverables</h3>
      ${signedDeliverables.length ? `<ul class="deliverable-list">${signedDeliverables.join("")}</ul>` : emptyState("No final deliverables uploaded yet.")}

      <h3>Uploaded Reference Files</h3>
      ${signedRefs.filter(Boolean).length ? `<ul class="deliverable-list">${signedRefs.join("")}</ul>` : emptyState("No reference files attached.")}

      <h3>Payment Transactions</h3>
      ${payments.length ? `<div class="stack-list">${payments.map((p) => `<article class="stack-item"><div class="stack-item-title"><span>${escapeHTML(formatCurrencyInr(p.amount_paise))} · ${escapeHTML(humanize(p.status))}</span><small>${escapeHTML(formatDateTime(p.created_at))}</small></div><small>Payment ID: ${escapeHTML(p.gateway_payment_id || p.razorpay_payment_id || "Pending")} · Order: ${escapeHTML(p.gateway_order_id || p.razorpay_order_id || "—")} ${p.method ? `· ${escapeHTML(p.method.toUpperCase())}` : ""}</small></article>`).join("")}</div>` : emptyState("No online payment attempts yet.")}
    </div>`;

  await loadOrderMessages(booking.id);
}

async function submitOrderMessage(event) {
  event.preventDefault();
  const bookingId = document.getElementById("order-message-booking-id").value;
  const body = document.getElementById("order-message-body").value.trim();
  const feedback = document.getElementById("order-message-feedback");
  const submit = event.currentTarget.querySelector('button[type="submit"]');
  if (!bookingId || !body) return;

  submit.disabled = true;
  setFeedback(feedback, "Sending message…");
  const { error } = await state.client
    .from("booking_messages")
    .insert({ booking_id: bookingId, sender_id: state.user.id, body });
  submit.disabled = false;
  if (error) {
    setFeedback(feedback, "Could not send message. Please try again.", "error");
    return;
  }
  document.getElementById("order-message-body").value = "";
  setFeedback(feedback, "Message sent.", "success");
  await loadOrderMessages(bookingId);
}

async function submitOrderRevision(event) {
  event.preventDefault();
  const bookingId = document.getElementById("order-revision-booking-id").value;
  const notes = document.getElementById("order-revision-notes").value.trim();
  const feedback = document.getElementById("order-revision-feedback");
  const submit = event.currentTarget.querySelector('button[type="submit"]');
  if (!bookingId || !notes) return;

  submit.disabled = true;
  setFeedback(feedback, "Submitting revision request…");

  const { error: msgErr } = await state.client
    .from("booking_messages")
    .insert({ booking_id: bookingId, sender_id: state.user.id, body: `[Revision Request]\n${notes}` });
  if (msgErr) {
    submit.disabled = false;
    setFeedback(feedback, "Could not save revision notes.", "error");
    return;
  }

  const { error: statusErr } = await state.client
    .from("bookings")
    .update({ order_status: "revision_requested" })
    .eq("id", bookingId);
  submit.disabled = false;
  if (statusErr) {
    setFeedback(feedback, "Revision notes saved, but status update failed.", "error");
    return;
  }

  try {
    const { data: sess } = await state.client.auth.getSession();
    const token = sess?.session?.access_token;
    const pubKey = window.PRIYATAM_SUPABASE_CONFIG?.publishableKey;
    if (token && pubKey) {
      await fetch("https://fsigcsdmaerpvyqyszwx.supabase.co/functions/v1/booking-admin-action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`,
          "apikey": pubKey
        },
        body: JSON.stringify({
          action: "notify_booking_event",
          booking_id: bookingId,
          event: "revision_requested",
          detail: notes,
          event_nonce: `${Date.now()}`
        })
      });
    }
  } catch {
    // non-fatal
  }

  document.getElementById("order-revision-notes").value = "";
  setFeedback(feedback, "Revision requested. Our team has been notified.", "success");
  await loadPortalData();
  await showOrderDetails(bookingId);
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
  const linkedBooking = findBookingForProject(project.id);
  const linkedPaymentHtml = linkedBooking
    ? `
      <h3>Quotation &amp; Payment</h3>
      <p>
        <strong>Order:</strong> ${escapeHTML(linkedBooking.booking_code)}
        &nbsp;|&nbsp; <strong>Total Quotation:</strong> ${escapeHTML(formatCurrencyInr(linkedBooking.total_quoted_paise))}
        &nbsp;|&nbsp; <strong>Paid:</strong> ${escapeHTML(formatCurrencyInr(linkedBooking.amount_paid_paise || 0, "INR 0.00"))}
        &nbsp;|&nbsp; <span class="status-badge status-${escapeHTML(linkedBooking.payment_status)}">${escapeHTML(humanize(linkedBooking.payment_status))}</span>
      </p>
      <div class="dialog-actions" style="justify-content:flex-start;margin-bottom:12px;">
        <button class="button button-quiet client-jump-view" type="button" data-jump-view="payments">Open My Payments →</button>
        <button class="button button-quiet order-open-button" type="button" data-order-id="${escapeHTML(linkedBooking.id)}">Open Order Details →</button>
      </div>`
    : "";
  detail.innerHTML = `
    <div class="project-detail-block">
      <span class="status-badge status-${escapeHTML(project.status)}">${escapeHTML(humanize(project.status))}</span>
      <p>${escapeHTML(project.description || "No additional brief was added.")}</p>
      <p><strong>Progress:</strong> ${Number(project.progress) || 0}% &nbsp; <strong>Deadline:</strong> ${escapeHTML(formatDate(project.due_date))}</p>
      ${linkedPaymentHtml}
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
    "order-message-form",
    "order-message-feedback",
    "Order message could not be sent.",
    submitOrderMessage
  );
  bindAsyncForm(
    "order-revision-form",
    "order-revision-feedback",
    "Revision request could not be submitted.",
    submitOrderRevision
  );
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
    const decisionBtn = event.target.closest(".pr-decision-btn");
    if (decisionBtn) {
      void handlePaymentDecision(decisionBtn.dataset.prId, decisionBtn.dataset.decision);
      return;
    }
    const applyCouponBtn = event.target.closest(".pr-apply-coupon-btn");
    if (applyCouponBtn) {
      void applyCouponToRequest(applyCouponBtn.dataset.prId);
      return;
    }
    const removeCouponBtn = event.target.closest(".pr-remove-coupon-btn");
    if (removeCouponBtn) {
      removeCouponFromRequest(removeCouponBtn.dataset.prId);
      return;
    }
    const prPayBtn = event.target.closest(".pr-pay-btn");
    if (prPayBtn) {
      void launchCashfreeCheckout(prPayBtn.dataset.prId);
      return;
    }
    const receiptBtn = event.target.closest(".download-receipt-btn");
    if (receiptBtn) {
      downloadPaymentReceipt(receiptBtn.dataset.paymentId);
      return;
    }
    const jumpBtn = event.target.closest(".client-jump-view");
    if (jumpBtn) {
      document.getElementById("project-detail-dialog")?.close();
      switchView(jumpBtn.dataset.jumpView);
      return;
    }
    const orderButton = event.target.closest(".order-open-button");
    if (orderButton) {
      document.getElementById("project-detail-dialog")?.close();
      void showOrderDetails(orderButton.dataset.orderId).catch((error) => {
        document.getElementById("order-detail-content").innerHTML =
          emptyState("Order details could not be loaded.");
        console.error("Could not open client order details.", { code: error?.code });
      });
      return;
    }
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
  const phoneEl = document.getElementById("profile-phone");
  if (phoneEl) {
    phoneEl.textContent = state.profile.mobile_number
      ? `${state.profile.country_code || "+91"} ${state.profile.mobile_number}`
      : "Not provided";
  }
  const dobEl = document.getElementById("profile-dob");
  if (dobEl) {
    dobEl.textContent = state.profile.date_of_birth
      ? formatDate(state.profile.date_of_birth, { year: "numeric", month: "long", day: "numeric" })
      : "Not provided";
  }
  const statusEl = document.getElementById("profile-status");
  if (statusEl) {
    statusEl.textContent = formatAccountStatusLabel(state.profile.account_status);
  }
  document.getElementById("profile-role").textContent = humanize(state.profile.role);
  document.getElementById("profile-created").textContent = formatDate(state.profile.created_at, {
    year: "numeric",
    month: "long",
    day: "numeric"
  });
  void renderAvatarBadge(document.getElementById("client-avatar"), state.client, state.profile);
  await loadPortalData();
  loading.hidden = true;
  errorBox.hidden = true;
  profileContent.hidden = false;
  const urlParams = new URLSearchParams(window.location.search);
  const viewParam = urlParams.get("view");
  const payRequestParam = urlParams.get("pay_request");
  if (payRequestParam) {
    state.highlightedPayRequestId = payRequestParam;
    renderPayments();
  }
  if (viewParam === "orders") {
    switchView("orders");
  } else if (viewParam === "payments" || payRequestParam) {
    switchView("payments");
    const targetCard = payRequestParam ? document.getElementById(`pr-card-${payRequestParam}`) : null;
    if (targetCard) {
      targetCard.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }
}

start().catch((error) => {
  showError("Your client workspace could not be loaded. Please refresh or contact support.");
  console.error("Client portal initialization failed.", { code: error?.code, message: error?.message });
});
