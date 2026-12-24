import {
  ADMIN_EMAIL,
  PORTAL_URL,
  constantTimeEqual,
  createAdminClient,
  formatInrFromPaise,
  hmacSha256Hex,
  isRecord,
  jsonResponse,
  recalculateBookingPaymentTotals,
  sendAutomaticPaymentReceipt,
  sendIdempotentEmail,
  sha256Hex,
} from "../_shared/booking_helpers.ts";

function validateRazorpayTestMode(): { ok: true } | { ok: false; reason: string } {
  const rawMode = Deno.env.get("RAZORPAY_MODE")?.trim().toLowerCase();
  if (rawMode !== "test") {
    return {
      ok: false,
      reason: "Razorpay TEST MODE lock: RAZORPAY_MODE must be set strictly to 'test'.",
    };
  }
  return { ok: true };
}

function validateRazorpayKeyForMode(keyId: string | undefined): { ok: true } | { ok: false; reason: string } {
  const modeCheck = validateRazorpayTestMode();
  if (!modeCheck.ok) return modeCheck;
  const trimmedKey = (keyId ?? "").trim();
  if (!trimmedKey || trimmedKey.startsWith("rzp_live_") || !trimmedKey.startsWith("rzp_test_")) {
    return {
      ok: false,
      reason: "Razorpay TEST MODE lock: only rzp_test_ keys are permitted.",
    };
  }
  return { ok: true };
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, null);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const webhookSecret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET");
  const rzpKeyId = Deno.env.get("RAZORPAY_KEY_ID");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");

  if (!supabaseUrl || !serviceRoleKey || !webhookSecret) {
    console.error("razorpay-webhook: missing webhook configuration.");
    return jsonResponse({ error: "Webhook endpoint unavailable." }, 500, null);
  }
  const signature = req.headers.get("x-razorpay-signature");
  if (!signature) {
    return jsonResponse({ error: "Missing webhook signature." }, 401, null);
  }

  const rawBody = await req.text();
  if (!rawBody || new TextEncoder().encode(rawBody).byteLength > 131072) {
    return jsonResponse({ error: "Invalid webhook payload size." }, 400, null);
  }

  const expectedSig = await hmacSha256Hex(webhookSecret, rawBody);
  if (!constantTimeEqual(expectedSig, signature.trim())) {
    return jsonResponse({ error: "Invalid webhook signature." }, 401, null);
  }

  const modeCheck = rzpKeyId !== undefined
    ? validateRazorpayKeyForMode(rzpKeyId)
    : validateRazorpayTestMode();
  if (!modeCheck.ok) {
    console.error("razorpay-webhook: Razorpay TEST MODE guard blocked request.");
    return jsonResponse({ error: modeCheck.reason }, 500, null);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ error: "Malformed JSON webhook body." }, 400, null);
  }

  if (!isRecord(parsed) || typeof parsed.event !== "string") {
    return jsonResponse({ error: "Unrecognized webhook payload." }, 400, null);
  }

  const eventName = parsed.event;
  const payload = isRecord(parsed.payload) ? parsed.payload : {};
  const paymentEntity = isRecord(payload.payment) && isRecord(payload.payment.entity) ? payload.payment.entity : null;
  const orderEntity = isRecord(payload.order) && isRecord(payload.order.entity) ? payload.order.entity : null;
  const refundEntity = isRecord(payload.refund) && isRecord(payload.refund.entity) ? payload.refund.entity : null;

  const entityId = String(
    refundEntity?.id || paymentEntity?.id || orderEntity?.id || await sha256Hex(rawBody),
  );
  const headerEventId = req.headers.get("x-razorpay-event-id");
  const eventKey = headerEventId
    ? `rzp_evt:${headerEventId}`
    : `rzp_hook:${eventName}:${entityId}`;

  const adminClient = createAdminClient(supabaseUrl, serviceRoleKey);
  const { data: claimed, error: claimError } = await adminClient.rpc("claim_payment_event", {
    p_event_key: eventKey,
    p_event_type: eventName,
    p_payload_hash: await sha256Hex(rawBody),
  });

  if (claimError) {
    console.error("razorpay-webhook: failed to claim event", { code: claimError.code });
    return jsonResponse({ error: "Idempotency check failed." }, 500, null);
  }

  if (claimed !== true) {
    return jsonResponse({ ok: true, duplicate: true }, 200, null);
  }

  const rzpOrderId = typeof (paymentEntity?.order_id ?? orderEntity?.id) === "string"
    ? String(paymentEntity?.order_id ?? orderEntity?.id)
    : null;
  const rzpPaymentId = typeof (paymentEntity?.id ?? refundEntity?.payment_id) === "string"
    ? String(paymentEntity?.id ?? refundEntity?.payment_id)
    : null;

  if (eventName === "payment.captured" || eventName === "order.paid") {
    if (!rzpOrderId || !rzpPaymentId) {
      return jsonResponse({ ok: true, ignored: "missing_ids" }, 200, null);
    }

    const { data: paymentRow } = await adminClient
      .from("booking_payments")
      .select("*")
      .eq("razorpay_order_id", rzpOrderId)
      .maybeSingle();

    if (!paymentRow) {
      return jsonResponse({ ok: true, ignored: "unknown_order" }, 200, null);
    }

    const [{ data: booking }, prResp] = await Promise.all([
      adminClient.from("bookings").select("*").eq("id", paymentRow.booking_id).maybeSingle(),
      paymentRow.payment_request_id
        ? adminClient.from("payment_requests").select("*").eq("id", paymentRow.payment_request_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    if (!booking) {
      return jsonResponse({ ok: true, ignored: "unknown_booking" }, 200, null);
    }

    const paidAmount = Number(paymentEntity?.amount ?? orderEntity?.amount_paid ?? 0);
    const paidCurrency = String(paymentEntity?.currency ?? orderEntity?.currency ?? "INR");
    if (paidAmount !== paymentRow.amount_paise || paidCurrency !== "INR") {
      console.error("razorpay-webhook: amount mismatch", { rzpOrderId, paidAmount, expected: paymentRow.amount_paise });
      return jsonResponse({ ok: true, flagged: "amount_mismatch" }, 200, null);
    }

    const method = typeof paymentEntity?.method === "string" && paymentEntity.method.trim()
      ? paymentEntity.method.trim()
      : (paymentRow.method ?? null);

    if (prResp?.data?.id) {
      await adminClient
        .from("payment_requests")
        .update({ status: "paid", client_decision: "accepted" })
        .eq("id", prResp.data.id);
    }

    const existingMeta = isRecord(paymentRow.raw_metadata) ? paymentRow.raw_metadata : {};

    await adminClient
      .from("booking_payments")
      .update({
        razorpay_payment_id: rzpPaymentId,
        method,
        status: "captured",
        failure_reason: null,
        verified_via: "webhook",
        raw_metadata: {
          ...existingMeta,
          receipt: typeof existingMeta.receipt === "string"
            ? existingMeta.receipt
            : (prResp?.data?.request_code ?? booking.booking_code ?? null),
          method,
          captured: true,
        },
      })
      .eq("id", paymentRow.id);

    const totals = await recalculateBookingPaymentTotals(
      adminClient,
      booking.id,
      prResp?.data?.total_project_paise ?? paymentRow.total_project_paise,
      prResp?.data?.id ?? paymentRow.payment_request_id ?? null,
    );

    await adminClient
      .from("booking_payments")
      .update({
        total_project_paise: totals.totalQuotedPaise,
        remaining_balance_after_paise: totals.remainingPaise,
      })
      .eq("id", paymentRow.id);

    const paidAtIso = typeof paymentEntity?.created_at === "number"
      ? new Date(paymentEntity.created_at * 1000).toISOString()
      : new Date().toISOString();

    await sendAutomaticPaymentReceipt({
      adminClient,
      resendApiKey,
      booking,
      paymentRow,
      paymentRequest: prResp?.data ?? null,
      amountPaidNowPaise: paymentRow.amount_paise,
      totalProjectPaise: totals.totalQuotedPaise,
      remainingBalancePaise: totals.remainingPaise,
      gatewayPaymentId: rzpPaymentId,
      gatewayOrderId: rzpOrderId,
      paymentGateway: "razorpay",
      paymentMethod: method,
      paidAtIso,
      paymentStatusChanged: totals.paymentStatusChanged,
    });

    return jsonResponse({ ok: true, processed: eventName }, 200, null);
  }

  if (eventName === "payment.failed" && rzpOrderId) {
    const { data: paymentRow } = await adminClient
      .from("booking_payments")
      .select("*")
      .eq("razorpay_order_id", rzpOrderId)
      .maybeSingle();

    if (paymentRow && paymentRow.status !== "captured" && paymentRow.status !== "refunded" && paymentRow.status !== "partially_refunded") {
      const reason = typeof paymentEntity?.error_description === "string"
        ? paymentEntity.error_description.slice(0, 350)
        : "Payment failed";
      await Promise.all([
        adminClient
          .from("booking_payments")
          .update({
            razorpay_payment_id: rzpPaymentId,
            method: typeof paymentEntity?.method === "string" ? paymentEntity.method : null,
            status: "failed",
            failure_reason: reason,
            verified_via: "webhook",
          })
          .eq("id", paymentRow.id),
        paymentRow.payment_request_id
          ? adminClient
              .from("payment_requests")
              .update({ status: "failed" })
              .eq("id", paymentRow.payment_request_id)
              .neq("status", "paid")
          : Promise.resolve(),
      ]);

      await recalculateBookingPaymentTotals(adminClient, paymentRow.booking_id);
    }
    return jsonResponse({ ok: true, processed: eventName }, 200, null);
  }

  if ((eventName === "refund.processed" || eventName === "refund.created") && rzpPaymentId) {
    const { data: paymentRow } = await adminClient
      .from("booking_payments")
      .select("*")
      .eq("razorpay_payment_id", rzpPaymentId)
      .maybeSingle();

    if (paymentRow) {
      const refundId = typeof refundEntity?.id === "string" ? refundEntity.id : null;
      const refundAmount = Number(refundEntity?.amount ?? paymentRow.amount_paise);
      const isPartial = refundAmount > 0 && refundAmount < paymentRow.amount_paise;
      const nextStatus = isPartial ? "partially_refunded" : "refunded";
      const existingMeta = isRecord(paymentRow.raw_metadata) ? paymentRow.raw_metadata : {};

      await adminClient
        .from("booking_payments")
        .update({
          status: nextStatus,
          razorpay_refund_id: refundId,
          verified_via: "webhook",
          raw_metadata: {
            ...existingMeta,
            refunded_paise: refundAmount,
          },
        })
        .eq("id", paymentRow.id);

      const totals = await recalculateBookingPaymentTotals(adminClient, paymentRow.booking_id);
      const { data: booking } = await adminClient
        .from("bookings")
        .select("*")
        .eq("id", paymentRow.booking_id)
        .maybeSingle();

      if (booking) {
        await Promise.all([
          sendIdempotentEmail({
            adminClient,
            resendApiKey,
            eventKey: `notify:refund:${refundId || rzpPaymentId}`,
            eventType: "booking_refunded",
            toEmail: booking.client_email,
            subject: `Refund update — ${booking.booking_code}`,
            heading: isPartial ? "Partial refund processed" : "Refund processed",
            bookingCode: booking.booking_code,
            summaryLines: [
              `Project: ${booking.project_title}`,
              `Refund amount: ${formatInrFromPaise(refundAmount)}`,
              `Remaining paid balance: ${formatInrFromPaise(totals.amountPaidPaise)}`,
              refundId ? `Refund ID: ${refundId}` : "",
            ].filter(Boolean),
            ctaUrl: PORTAL_URL,
            ctaLabel: "View Order Status",
          }),
          sendIdempotentEmail({
            adminClient,
            resendApiKey,
            eventKey: `notify:admin_refund:${refundId || rzpPaymentId}`,
            eventType: "admin_booking_refunded",
            toEmail: ADMIN_EMAIL,
            subject: `[Admin] Refund synced — ${booking.booking_code}`,
            heading: isPartial ? "Partial refund webhook processed" : "Full refund webhook processed",
            bookingCode: booking.booking_code,
            summaryLines: [
              `Customer: ${booking.client_name}`,
              `Refund amount: ${formatInrFromPaise(refundAmount)}`,
              refundId ? `Refund ID: ${refundId}` : "",
            ].filter(Boolean),
          }),
        ]);
      }
    }
    return jsonResponse({ ok: true, processed: eventName }, 200, null);
  }

  return jsonResponse({ ok: true, ignored: eventName }, 200, null);
});
