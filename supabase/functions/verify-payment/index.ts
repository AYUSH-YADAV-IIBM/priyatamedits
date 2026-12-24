import {
  callCashfreeApi,
  createAdminClient,
  finalizeCapturedCouponAndPaymentRequest,
  getCashfreeConfig,
  handleCorsPreflightOrReject,
  inrAmountToPaise,
  isRecord,
  isUuid,
  jsonResponse,
  readBoundedJson,
  recalculateBookingPaymentTotals,
  requireActiveProfile,
  sendAutomaticPaymentReceipt,
  verifyAuthenticatedUser,
} from "../_shared/booking_helpers.ts";

function extractCashfreeMethod(payment: Record<string, unknown>): string | null {
  if (typeof payment.payment_group === "string" && payment.payment_group.trim()) {
    return payment.payment_group.trim().slice(0, 40);
  }
  if (isRecord(payment.payment_method)) {
    const firstKey = Object.keys(payment.payment_method)[0];
    if (firstKey) return firstKey.slice(0, 40);
  }
  return null;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflightOrReject(req);
  if (preflight) return preflight;

  const origin = req.headers.get("origin");
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, origin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");

  if (!supabaseUrl || !publicKey || !serviceRoleKey) {
    return jsonResponse({ error: "Payment verification unavailable." }, 500, origin);
  }

  const auth = await verifyAuthenticatedUser(req, supabaseUrl, publicKey);
  if (!auth.ok) {
    return jsonResponse({ error: "Authentication required." }, 401, origin);
  }

  const cfConfig = getCashfreeConfig();
  if (!cfConfig.ok) {
    return jsonResponse({ error: cfConfig.reason }, 500, origin);
  }

  const body = await readBoundedJson(req, 4096);
  if (!body.ok) {
    return jsonResponse({ error: "Invalid verification request." }, body.status, origin);
  }
  const v = body.value;
  if (!isRecord(v) || typeof v.order_id !== "string") {
    return jsonResponse({ error: "A valid Cashfree order_id is required." }, 400, origin);
  }

  const orderId = v.order_id.trim();
  const paymentRequestId = isUuid(v.payment_request_id) ? v.payment_request_id : null;
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(orderId)) {
    return jsonResponse({ error: "Malformed Cashfree order_id." }, 400, origin);
  }

  const adminClient = createAdminClient(supabaseUrl, serviceRoleKey);
  const activeCheck = await requireActiveProfile(adminClient, auth.user.id);
  if (!activeCheck.ok) {
    return jsonResponse({ error: activeCheck.error }, activeCheck.status, origin);
  }

  let payRowQuery = adminClient
    .from("booking_payments")
    .select("*")
    .eq("gateway_order_id", orderId)
    .eq("payment_gateway", "cashfree");
  if (paymentRequestId) {
    payRowQuery = payRowQuery.eq("payment_request_id", paymentRequestId);
  }
  const { data: paymentRow } = await payRowQuery.maybeSingle();

  if (!paymentRow || paymentRow.client_id !== auth.user.id || !paymentRow.payment_request_id) {
    return jsonResponse({ error: "Payment order not found or access denied." }, 403, origin);
  }

  const { data: pr } = await adminClient
    .from("payment_requests")
    .select("*, booking:bookings(*)")
    .eq("id", paymentRow.payment_request_id)
    .maybeSingle();

  if (!pr || !pr.booking || pr.client_id !== auth.user.id || pr.booking.client_id !== auth.user.id) {
    return jsonResponse({ error: "Payment quotation not found or access denied." }, 403, origin);
  }

  // Idempotent return if this payment was already verified and captured.
  if (paymentRow.status === "captured" && paymentRow.gateway_payment_id) {
    const totals = await recalculateBookingPaymentTotals(adminClient, pr.booking.id, pr.total_project_paise, pr.id);
    return jsonResponse({
      verified: true,
      payment_status: totals.paymentStatus,
      order_status: totals.orderStatus,
      booking_code: pr.booking.booking_code,
      project_id: totals.projectId,
      request_code: pr.request_code,
      payment_id: paymentRow.gateway_payment_id,
      order_id: orderId,
      amount_paise: paymentRow.amount_paise,
      total_project_paise: totals.totalQuotedPaise,
      remaining_balance_paise: totals.remainingPaise,
      method: paymentRow.method,
      receipt_email_status: paymentRow.receipt_email_status,
    }, 200, origin);
  }

  // Live server-side verification against Cashfree Orders + Order Payments APIs (never trust client status alone).
  const [orderCheck, paymentsCheck] = await Promise.all([
    callCashfreeApi(cfConfig, "GET", `/orders/${encodeURIComponent(orderId)}`),
    callCashfreeApi(cfConfig, "GET", `/orders/${encodeURIComponent(orderId)}/payments`),
  ]);

  if (!orderCheck.ok || !isRecord(orderCheck.data) || !paymentsCheck.ok) {
    return jsonResponse({ error: "Could not verify payment status with Cashfree." }, 502, origin);
  }

  const cfOrder = orderCheck.data;
  if (
    cfOrder.order_id !== orderId ||
    inrAmountToPaise(cfOrder.order_amount) !== paymentRow.amount_paise ||
    cfOrder.order_currency !== "INR"
  ) {
    return jsonResponse({ error: "Payment amount, currency, or order mismatch." }, 400, origin);
  }

  const rawPayments = Array.isArray(paymentsCheck.data) ? paymentsCheck.data.filter(isRecord) : [];
  const successPayment = rawPayments.find((p) =>
    p.payment_status === "SUCCESS" &&
    inrAmountToPaise(p.payment_amount) === paymentRow.amount_paise &&
    p.payment_currency === "INR"
  );
  const pendingPayment = rawPayments.find((p) => p.payment_status === "PENDING");
  const latestPayment = successPayment ?? pendingPayment ?? rawPayments[0] ?? null;

  if (!latestPayment) {
    // Checkout opened or closed without completing an attempt.
    return jsonResponse({
      verified: false,
      payment_status: cfOrder.order_status === "EXPIRED" ? "expired" : "pending",
      order_id: orderId,
      booking_code: pr.booking.booking_code,
      message: "No payment attempt completed for this Cashfree session yet.",
    }, 202, origin);
  }

  const cfPaymentId = latestPayment.cf_payment_id ? String(latestPayment.cf_payment_id) : null;
  const cfStatus = typeof latestPayment.payment_status === "string" ? latestPayment.payment_status.toUpperCase() : "";
  const cfMethod = extractCashfreeMethod(latestPayment);

  if (cfStatus === "PENDING" || cfStatus === "NOT_ATTEMPTED") {
    if (cfPaymentId) {
      await adminClient
        .from("booking_payments")
        .update({
          gateway_payment_id: cfPaymentId,
          method: cfMethod,
          status: "authorized",
          verified_via: "api_recheck",
        })
        .eq("id", paymentRow.id)
        .neq("status", "captured");
    }
    return jsonResponse({
      verified: false,
      payment_status: "pending",
      booking_code: pr.booking.booking_code,
      payment_id: cfPaymentId,
      order_id: orderId,
      message: "Payment is awaiting final confirmation from your bank or UPI app.",
    }, 202, origin);
  }

  if (cfStatus === "FAILED" || cfStatus === "CANCELLED" || cfStatus === "VOID" || cfStatus === "USER_DROPPED") {
    const errDetails = isRecord(latestPayment.error_details) ? latestPayment.error_details : null;
    const reason = (
      typeof errDetails?.error_description === "string"
        ? errDetails.error_description
        : typeof latestPayment.payment_message === "string"
          ? latestPayment.payment_message
          : (cfStatus === "USER_DROPPED" ? "Checkout closed before completion" : "Payment failed")
    ).slice(0, 350);

    await Promise.all([
      adminClient
        .from("booking_payments")
        .update({
          ...(cfPaymentId ? { gateway_payment_id: cfPaymentId } : {}),
          method: cfMethod,
          status: "failed",
          failure_reason: reason,
          verified_via: "api_recheck",
        })
        .eq("id", paymentRow.id)
        .neq("status", "captured"),
      adminClient
        .from("payment_requests")
        .update({ status: "failed" })
        .eq("id", pr.id)
        .neq("status", "paid"),
      adminClient.rpc("release_coupon_redemption", {
        p_gateway_order_id: orderId,
        p_next_status: "released",
      }),
    ]);
    await recalculateBookingPaymentTotals(adminClient, pr.booking.id, pr.total_project_paise);
    return jsonResponse({
      verified: false,
      payment_status: "failed",
      payment_id: cfPaymentId,
      order_id: orderId,
      error: reason,
    }, 402, origin);
  }

  if (cfStatus !== "SUCCESS" || !cfPaymentId || !successPayment) {
    return jsonResponse({
      verified: false,
      payment_status: cfStatus || "pending",
      order_id: orderId,
      error: "Payment is not verified as successful yet.",
    }, 409, origin);
  }

  const existingMeta = isRecord(paymentRow.raw_metadata) ? paymentRow.raw_metadata : {};

  await adminClient
    .from("booking_payments")
    .update({
      gateway_payment_id: cfPaymentId,
      method: cfMethod,
      status: "captured",
      failure_reason: null,
      verified_via: "api_recheck",
      raw_metadata: {
        ...existingMeta,
        receipt: typeof existingMeta.receipt === "string" ? existingMeta.receipt : pr.request_code,
        method: cfMethod,
        captured: true,
        payment_type: pr.payment_type,
        bank_reference: typeof successPayment.bank_reference === "string" ? successPayment.bank_reference : null,
      },
    })
    .eq("id", paymentRow.id);

  const { effectiveTotalProjectPaise } = await finalizeCapturedCouponAndPaymentRequest({
    adminClient,
    paymentRow,
    pr,
  });

  const totals = await recalculateBookingPaymentTotals(adminClient, pr.booking.id, effectiveTotalProjectPaise, pr.id);

  await adminClient
    .from("booking_payments")
    .update({
      total_project_paise: totals.totalQuotedPaise,
      remaining_balance_after_paise: totals.remainingPaise,
    })
    .eq("id", paymentRow.id);

  const paidAtIso = typeof successPayment.payment_completion_time === "string"
    ? successPayment.payment_completion_time
    : typeof successPayment.payment_time === "string"
      ? successPayment.payment_time
      : new Date().toISOString();

  const receiptResult = await sendAutomaticPaymentReceipt({
    adminClient,
    resendApiKey,
    booking: pr.booking,
    paymentRow,
    paymentRequest: pr,
    amountPaidNowPaise: paymentRow.amount_paise,
    totalProjectPaise: totals.totalQuotedPaise,
    remainingBalancePaise: totals.remainingPaise,
    gatewayPaymentId: cfPaymentId,
    gatewayOrderId: orderId,
    paymentGateway: "cashfree",
    paymentMethod: cfMethod,
    paidAtIso,
    paymentStatusChanged: totals.paymentStatusChanged,
  });

  return jsonResponse({
    verified: true,
    payment_status: totals.paymentStatus,
    order_status: totals.orderStatus,
    booking_code: pr.booking.booking_code,
    request_code: pr.request_code,
    payment_id: cfPaymentId,
    order_id: orderId,
    amount_paise: paymentRow.amount_paise,
    original_amount_paise: paymentRow.original_amount_paise ?? paymentRow.amount_paise,
    discount_paise: paymentRow.discount_paise ?? 0,
    coupon_code: paymentRow.coupon_code ?? null,
    total_project_paise: totals.totalQuotedPaise,
    remaining_balance_paise: totals.remainingPaise,
    method: cfMethod,
    receipt_email_status: receiptResult.receiptStatus,
  }, 200, origin);
});
