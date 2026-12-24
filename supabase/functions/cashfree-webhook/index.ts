import {
  PORTAL_URL,
  constantTimeEqual,
  createAdminClient,
  finalizeCapturedCouponAndPaymentRequest,
  formatInrFromPaise,
  getCashfreeConfig,
  hmacSha256Base64,
  inrAmountToPaise,
  isRecord,
  jsonResponse,
  recalculateBookingPaymentTotals,
  sendAutomaticPaymentReceipt,
  sendIdempotentEmail,
  sha256Hex,
} from "../_shared/booking_helpers.ts";

function extractMethod(payment: Record<string, unknown>): string | null {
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
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, null);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: "Webhook configuration unavailable." }, 500, null);
  }

  const cfConfig = getCashfreeConfig();
  if (!cfConfig.ok) {
    console.error("cashfree-webhook: Cashfree configuration error.");
    return jsonResponse({ error: cfConfig.reason }, 500, null);
  }

  const signature = req.headers.get("x-webhook-signature")?.trim() || "";
  const timestamp = req.headers.get("x-webhook-timestamp")?.trim() || "";
  if (!signature || !timestamp) {
    return jsonResponse({ error: "Missing Cashfree webhook signature headers." }, 401, null);
  }

  const rawBody = await req.text();
  if (!rawBody || rawBody.length > 262144) {
    return jsonResponse({ error: "Invalid webhook body." }, 400, null);
  }

  // Cashfree Webhook HMAC-SHA256 verification: Base64(HMAC(secretKey, timestamp + rawBody))
  const expectedSig = await hmacSha256Base64(cfConfig.secretKey, `${timestamp}${rawBody}`);
  if (!constantTimeEqual(expectedSig, signature)) {
    return jsonResponse({ error: "Invalid Cashfree webhook signature." }, 401, null);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ error: "Malformed JSON webhook payload." }, 400, null);
  }
  if (!isRecord(payload) || typeof payload.type !== "string") {
    return jsonResponse({ error: "Unsupported webhook structure." }, 400, null);
  }

  const eventType = payload.type;
  const data = isRecord(payload.data) ? payload.data : {};
  const order = isRecord(data.order) ? data.order : null;
  const payment = isRecord(data.payment) ? data.payment : null;
  const refund = isRecord(data.refund) ? data.refund : null;
  const errorDetails = isRecord(data.error_details) ? data.error_details : null;

  const orderId = typeof order?.order_id === "string"
    ? order.order_id
    : (typeof refund?.order_id === "string" ? refund.order_id : null);
  const cfPaymentId = payment?.cf_payment_id ? String(payment.cf_payment_id) : (refund?.cf_payment_id ? String(refund.cf_payment_id) : null);
  const cfRefundId = refund?.cf_refund_id ? String(refund.cf_refund_id) : (typeof refund?.refund_id === "string" ? refund.refund_id : null);

  if (!orderId) {
    // Signature verified; acknowledge benign test pings cleanly.
    return jsonResponse({ ok: true, ignored: true }, 200, null);
  }

  const adminClient = createAdminClient(supabaseUrl, serviceRoleKey);
  const idempotencyHeader = req.headers.get("x-idempotency-key")?.trim();
  const payloadHash = await sha256Hex(rawBody);
  const eventKey = `cf_wh:${eventType}:${cfRefundId || cfPaymentId || orderId}:${idempotencyHeader || payloadHash.slice(0, 16)}`;

  const { data: claimed, error: claimErr } = await adminClient.rpc("claim_payment_event", {
    p_event_key: eventKey.slice(0, 240),
    p_event_type: eventType.slice(0, 80),
    p_payload_hash: payloadHash,
  });
  if (claimErr) {
    return jsonResponse({ error: "Webhook idempotency store error." }, 500, null);
  }
  if (claimed !== true) {
    return jsonResponse({ ok: true, duplicate: true }, 200, null);
  }

  const { data: paymentRow } = await adminClient
    .from("booking_payments")
    .select("*")
    .eq("gateway_order_id", orderId)
    .eq("payment_gateway", "cashfree")
    .maybeSingle();

  if (!paymentRow) {
    // Unknown order (e.g. Cashfree Dashboard webhook test ping); return 200 so webhook endpoint stays healthy.
    return jsonResponse({ ok: true, unmatched: true }, 200, null);
  }

  const { data: booking } = await adminClient
    .from("bookings")
    .select("*")
    .eq("id", paymentRow.booking_id)
    .maybeSingle();

  if (!booking) {
    return jsonResponse({ ok: true, unmatched_booking: true }, 200, null);
  }

  const prResp = paymentRow.payment_request_id
    ? await adminClient.from("payment_requests").select("*").eq("id", paymentRow.payment_request_id).maybeSingle()
    : { data: null };
  const pr = prResp?.data ?? null;

  if (eventType === "PAYMENT_SUCCESS_WEBHOOK") {
    const paidPaise = inrAmountToPaise(payment?.payment_amount ?? order?.order_amount);
    const currency = typeof payment?.payment_currency === "string"
      ? payment.payment_currency
      : (typeof order?.order_currency === "string" ? order.order_currency : "INR");

    if (!cfPaymentId || paidPaise !== paymentRow.amount_paise || currency !== "INR") {
      return jsonResponse({ error: "Webhook payment amount or currency mismatch." }, 400, null);
    }

    const method = payment ? extractMethod(payment) : null;
    const existingMeta = isRecord(paymentRow.raw_metadata) ? paymentRow.raw_metadata : {};
    await adminClient
      .from("booking_payments")
      .update({
        gateway_payment_id: cfPaymentId,
        method,
        status: "captured",
        failure_reason: null,
        verified_via: paymentRow.status === "captured" ? paymentRow.verified_via : "webhook",
        raw_metadata: {
          ...existingMeta,
          receipt: typeof existingMeta.receipt === "string" ? existingMeta.receipt : (pr?.request_code ?? booking.booking_code),
          method,
          captured: true,
          webhook_event: eventType,
          bank_reference: typeof payment?.bank_reference === "string" ? payment.bank_reference : null,
        },
      })
      .eq("id", paymentRow.id);

    const { effectiveTotalProjectPaise } = await finalizeCapturedCouponAndPaymentRequest({
      adminClient,
      paymentRow,
      pr,
    });

    const totals = await recalculateBookingPaymentTotals(
      adminClient,
      booking.id,
      effectiveTotalProjectPaise,
      pr?.id ?? null,
    );

    await adminClient
      .from("booking_payments")
      .update({
        total_project_paise: totals.totalQuotedPaise,
        remaining_balance_after_paise: totals.remainingPaise,
      })
      .eq("id", paymentRow.id);

    const paidAtIso = typeof payment?.payment_completion_time === "string"
      ? payment.payment_completion_time
      : typeof payment?.payment_time === "string"
        ? payment.payment_time
        : new Date().toISOString();

    await sendAutomaticPaymentReceipt({
      adminClient,
      resendApiKey,
      booking,
      paymentRow,
      paymentRequest: pr,
      amountPaidNowPaise: paymentRow.amount_paise,
      totalProjectPaise: totals.totalQuotedPaise,
      remainingBalancePaise: totals.remainingPaise,
      gatewayPaymentId: cfPaymentId,
      gatewayOrderId: orderId,
      paymentGateway: "cashfree",
      paymentMethod: method,
      paidAtIso,
      paymentStatusChanged: totals.paymentStatusChanged,
    });

    return jsonResponse({ ok: true, status: "captured" }, 200, null);
  }

  if (eventType === "PAYMENT_FAILED_WEBHOOK" || eventType === "PAYMENT_USER_DROPPED_WEBHOOK") {
    const reason = (
      typeof errorDetails?.error_description === "string"
        ? errorDetails.error_description
        : typeof payment?.payment_message === "string"
          ? payment.payment_message
          : (eventType === "PAYMENT_USER_DROPPED_WEBHOOK" ? "Checkout dropped by customer" : "Payment failed")
    ).slice(0, 350);

    await Promise.all([
      adminClient
        .from("booking_payments")
        .update({
          ...(cfPaymentId ? { gateway_payment_id: cfPaymentId } : {}),
          method: payment ? extractMethod(payment) : paymentRow.method,
          status: "failed",
          failure_reason: reason,
          verified_via: "webhook",
        })
        .eq("id", paymentRow.id)
        .neq("status", "captured"),
      adminClient.rpc("release_coupon_redemption", {
        p_gateway_order_id: orderId,
        p_next_status: "released",
      }),
    ]);

    if (pr && pr.status !== "paid") {
      await adminClient
        .from("payment_requests")
        .update({ status: "failed" })
        .eq("id", pr.id)
        .neq("status", "paid");
    }

    await recalculateBookingPaymentTotals(adminClient, booking.id);
    return jsonResponse({ ok: true, status: "failed" }, 200, null);
  }

  if (eventType === "REFUND_STATUS_WEBHOOK" && refund) {
    const refundStatus = typeof refund.refund_status === "string" ? refund.refund_status.toUpperCase() : "";
    if (refundStatus !== "SUCCESS") {
      return jsonResponse({ ok: true, refund_status: refundStatus || "PENDING" }, 200, null);
    }

    const refundPaise = inrAmountToPaise(refund.refund_amount);
    if (!Number.isInteger(refundPaise) || refundPaise <= 0) {
      return jsonResponse({ error: "Invalid refund amount in webhook." }, 400, null);
    }

    const existingMeta = isRecord(paymentRow.raw_metadata) ? paymentRow.raw_metadata : {};
    const prevIds = Array.isArray(existingMeta.applied_refund_ids)
      ? existingMeta.applied_refund_ids.filter((id): id is string => typeof id === "string")
      : [];
    const merchantRefundId = typeof refund.refund_id === "string" ? refund.refund_id : null;
    const refundCfId = refund.cf_refund_id ? String(refund.cf_refund_id) : null;
    const alreadyApplied =
      (refundCfId && prevIds.includes(refundCfId)) ||
      (merchantRefundId && prevIds.includes(merchantRefundId));

    const prevRefunded = Number.isFinite(Number(existingMeta.refunded_paise))
      ? Math.max(0, Math.round(Number(existingMeta.refunded_paise)))
      : 0;
    const nextRefunded = alreadyApplied
      ? prevRefunded
      : Math.min(Number(paymentRow.amount_paise || 0), prevRefunded + refundPaise);
    const nextIds = Array.from(new Set([...prevIds, ...(refundCfId ? [refundCfId] : []), ...(merchantRefundId ? [merchantRefundId] : [])]));
    const nextStatus = nextRefunded >= Number(paymentRow.amount_paise || 0) ? "refunded" : "partially_refunded";

    await adminClient
      .from("booking_payments")
      .update({
        status: nextStatus,
        gateway_refund_id: refundCfId || merchantRefundId || paymentRow.gateway_refund_id,
        verified_via: paymentRow.verified_via === "admin_refund" ? "admin_refund" : "webhook",
        raw_metadata: {
          ...existingMeta,
          refunded_paise: nextRefunded,
          applied_refund_ids: nextIds,
          refund_status: "SUCCESS",
        },
      })
      .eq("id", paymentRow.id);

    const totals = await recalculateBookingPaymentTotals(adminClient, booking.id);
    if (nextStatus === "refunded") {
      await adminClient.rpc("release_coupon_redemption", {
        p_gateway_order_id: orderId,
        p_next_status: "refunded",
      });
    }
    const refundKeyId = refundCfId || merchantRefundId || orderId;
    await sendIdempotentEmail({
      adminClient,
      resendApiKey,
      eventKey: `notify:refund:${refundKeyId}`,
      eventType: "booking_refunded",
      toEmail: booking.client_email,
      subject: `Refund completed — ${booking.booking_code}`,
      heading: nextStatus === "partially_refunded" ? "Partial refund processed" : "Refund processed",
      bookingCode: booking.booking_code,
      summaryLines: [
        `Project: ${booking.project_title}`,
        `Refund Amount: ${formatInrFromPaise(refundPaise)}`,
        `Remaining Net Paid: ${formatInrFromPaise(totals.amountPaidPaise)}`,
        `Cashfree Refund ID: ${refundKeyId}`,
      ],
      ctaUrl: PORTAL_URL,
      ctaLabel: "View Order Details",
    });

    return jsonResponse({ ok: true, status: nextStatus }, 200, null);
  }

  return jsonResponse({ ok: true, ignored_event: eventType }, 200, null);
});
