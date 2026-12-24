import { getPortalClient, humanize } from "./portal-core.js";

const params = new URLSearchParams(window.location.search);
const rawBookingId = params.get("booking_id") || "";
const rawPaymentRequestId = params.get("payment_request_id") || "";
const rawOrderId = params.get("order_id") || "";
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const orderIdRe = /^[A-Za-z0-9_-]{3,64}$/;
const bookingId = uuidRe.test(rawBookingId) ? rawBookingId : "";
const paymentRequestId = uuidRe.test(rawPaymentRequestId) ? rawPaymentRequestId : "";
const redirectOrderId = orderIdRe.test(rawOrderId) ? rawOrderId : "";

const badge = document.getElementById("result-badge");
const title = document.getElementById("result-title");
const message = document.getElementById("result-message");
const retryBtn = document.getElementById("result-retry-btn");

function formatInr(paise) {
  if (paise === null || paise === undefined) return "Pending Studio Quote";
  return `INR ${(Number(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function renderUnverifiedNotice(isSignedIn = false) {
  badge.dataset.status = "pending";
  badge.textContent = isSignedIn ? "Booking Not Found" : "Sign In Required";
  title.textContent = isSignedIn
    ? "Verified order record unavailable."
    : "Sign in to view verified status.";
  message.textContent = isSignedIn
    ? "Open My Payments or My Orders in your Client Portal to check your latest project and payment confirmation."
    : "Please sign in to your Priyatam Edits account to view verified project request and payment details.";
  retryBtn.hidden = true;

  document.getElementById("res-code").textContent = "—";
  document.getElementById("res-project").textContent = "—";
  document.getElementById("res-service").textContent = "—";
  document.getElementById("res-amount").textContent = "—";
  document.getElementById("res-total").textContent = "—";
  document.getElementById("res-remaining").textContent = "—";
  document.getElementById("res-payment-id").textContent = "—";
  document.getElementById("res-order-id").textContent = "—";
}

function renderVerifiedState(status, details) {
  const normalized = ["paid", "partial_paid", "failed", "quote_pending"].includes(status) ? status : "pending";
  badge.dataset.status = (normalized === "paid" || normalized === "partial_paid")
    ? "paid"
    : normalized === "failed"
      ? "failed"
      : normalized === "quote_pending"
        ? "custom_quote"
        : "pending";

  badge.textContent = normalized === "paid"
    ? "Payment Verified"
    : normalized === "partial_paid"
      ? "Advance Verified"
      : normalized === "failed"
        ? "Payment Failed"
        : normalized === "quote_pending"
          ? "Project Request Received"
          : "Awaiting Payment";

  if (normalized === "paid" || normalized === "partial_paid") {
    title.textContent = normalized === "partial_paid"
      ? "Advance payment verified — receipt emailed."
      : "Payment verified — receipt emailed.";
    message.textContent = "Your transaction is verified and an official receipt has been emailed to your registered address. View or download it anytime in My Payments.";
    retryBtn.hidden = true;
  } else if (normalized === "failed") {
    title.textContent = "Payment could not be completed.";
    message.textContent = "Your project quotation remains active in My Payments. You can safely retry checkout there.";
    retryBtn.href = paymentRequestId
      ? `dashboard.html?view=payments&pay_request=${encodeURIComponent(paymentRequestId)}`
      : "dashboard.html?view=payments";
    retryBtn.hidden = false;
  } else if (normalized === "quote_pending") {
    title.textContent = "Your project brief has been received.";
    message.textContent = "Priyatam Edits will review your footage and scope and send your private custom quotation via email and in-portal notification.";
    retryBtn.hidden = true;
  } else {
    title.textContent = "Awaiting quotation confirmation.";
    message.textContent = "Open My Payments in your dashboard to review quotations and complete payment when ready.";
    retryBtn.hidden = true;
  }

  document.getElementById("res-code").textContent = details.code || "—";
  document.getElementById("res-project").textContent = details.project || "—";
  document.getElementById("res-service").textContent = details.service || "—";
  document.getElementById("res-amount").textContent = details.amount || "—";
  document.getElementById("res-total").textContent = details.total || "Pending Studio Quote";
  document.getElementById("res-remaining").textContent = details.remaining || "—";
  document.getElementById("res-payment-id").textContent = details.paymentId || "—";
  document.getElementById("res-order-id").textContent = details.orderId || "—";
}

async function loadVerifiedState() {
  renderUnverifiedNotice(false);
  if (!bookingId) return;

  try {
    const client = getPortalClient({ reuseAuthClient: false });
    const [{ data: sessionData }, { data: userData, error: userErr }] = await Promise.all([
      client.auth.getSession(),
      client.auth.getUser()
    ]);
    if (!sessionData?.session || userErr || !userData?.user) {
      renderUnverifiedNotice(false);
      return;
    }

    // Reconcile server-side Cashfree payment state when redirected back with order_id.
    const cfg = window.PRIYATAM_SUPABASE_CONFIG;
    if (redirectOrderId && cfg?.url && cfg?.publishableKey && sessionData.session.access_token) {
      try {
        await fetch(`${cfg.url}/functions/v1/verify-payment`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${sessionData.session.access_token}`,
            "apikey": cfg.publishableKey
          },
          body: JSON.stringify({
            order_id: redirectOrderId,
            ...(paymentRequestId ? { payment_request_id: paymentRequestId } : {})
          })
        });
      } catch {
        // DB state check below still renders verified authoritative state or safe pending notice.
      }
    }

    const [{ data: booking }, { data: payments }] = await Promise.all([
      client.from("bookings").select("*").eq("id", bookingId).maybeSingle(),
      client.from("booking_payments")
        .select("amount_paise, status, payment_gateway, gateway_payment_id, gateway_order_id, razorpay_payment_id, razorpay_order_id, created_at")
        .eq("booking_id", bookingId)
        .order("created_at", { ascending: false })
        .limit(1)
    ]);

    if (!booking) {
      renderUnverifiedNotice(true);
      return;
    }

    const latestPay = payments?.[0] || null;
    const remainingPaise = booking.total_quoted_paise
      ? Math.max(0, Number(booking.total_quoted_paise) - Number(booking.amount_paid_paise || 0))
      : null;

    let liveStatus = "pending";
    if (booking.payment_status === "paid") {
      liveStatus = "paid";
    } else if (booking.payment_status === "partial_paid") {
      liveStatus = "partial_paid";
    } else if (latestPay?.status === "captured") {
      liveStatus = Number(booking.amount_paid_paise || 0) >= Number(booking.total_quoted_paise || 0) && Number(booking.total_quoted_paise || 0) > 0
        ? "paid"
        : "partial_paid";
    } else if (
      booking.payment_status === "failed" ||
      latestPay?.status === "failed" ||
      (params.get("status") === "failed" && booking.payment_status !== "paid" && booking.payment_status !== "partial_paid")
    ) {
      liveStatus = "failed";
    } else if (booking.payment_status === "quote_pending") {
      liveStatus = "quote_pending";
    }

    renderVerifiedState(liveStatus, {
      code: booking.booking_code,
      project: booking.project_title,
      service: `${booking.service_type} (${humanize(booking.order_status)})`,
      amount: latestPay?.amount_paise ? formatInr(latestPay.amount_paise) : "—",
      total: booking.total_quoted_paise ? formatInr(booking.total_quoted_paise) : "Pending Studio Quote",
      remaining: remainingPaise !== null ? formatInr(remainingPaise) : "—",
      paymentId: latestPay?.gateway_payment_id || latestPay?.razorpay_payment_id || "—",
      orderId: latestPay?.gateway_order_id || latestPay?.razorpay_order_id || "—"
    });
  } catch {
    renderUnverifiedNotice(false);
  }
}

void loadVerifiedState();
