import {
  PORTAL_URL,
  buildCashfreeOrderId,
  callCashfreeApi,
  clampNotificationText,
  createAdminClient,
  formatInrFromPaise,
  getCashfreeConfig,
  handleCorsPreflightOrReject,
  inrAmountToPaise,
  isRecord,
  isUuid,
  jsonResponse,
  normalizeCashfreePhone,
  paiseToInrAmount,
  paymentTypeLabel,
  readBoundedJson,
  requireActiveProfile,
  sanitizeCashfreeCustomerName,
  verifyAuthenticatedUser,
} from "../_shared/booking_helpers.ts";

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

  if (!supabaseUrl || !publicKey || !serviceRoleKey) {
    console.error("create-payment-order: missing auth server configuration.");
    return jsonResponse({ error: "Payment service is currently unavailable." }, 500, origin);
  }

  const auth = await verifyAuthenticatedUser(req, supabaseUrl, publicKey);
  if (!auth.ok) {
    return jsonResponse({ error: "Authentication required." }, 401, origin);
  }

  const cfConfig = getCashfreeConfig();
  if (!cfConfig.ok) {
    console.error("create-payment-order: Cashfree configuration error.");
    return jsonResponse({ error: cfConfig.reason }, 500, origin);
  }

  const body = await readBoundedJson(req, 4096);
  if (!body.ok) {
    return jsonResponse({ error: "Invalid request payload." }, body.status, origin);
  }
  if (!isRecord(body.value) || !isUuid(body.value.payment_request_id)) {
    return jsonResponse({ error: "A valid payment_request_id is required." }, 400, origin);
  }

  const paymentRequestId = body.value.payment_request_id;
  const adminClient = createAdminClient(supabaseUrl, serviceRoleKey);
  const activeCheck = await requireActiveProfile(adminClient, auth.user.id);
  if (!activeCheck.ok) {
    return jsonResponse({ error: activeCheck.error }, activeCheck.status, origin);
  }

  const { data: pr, error: prError } = await adminClient
    .from("payment_requests")
    .select("*, booking:bookings(*)")
    .eq("id", paymentRequestId)
    .maybeSingle();

  if (prError || !pr || !pr.booking) {
    return jsonResponse({ error: "Payment quotation not found." }, 404, origin);
  }

  if (pr.client_id !== auth.user.id || pr.booking.client_id !== auth.user.id) {
    return jsonResponse({ error: "You are not authorized to access this payment quotation." }, 403, origin);
  }

  if (pr.status === "paid") {
    return jsonResponse({ error: "This payment request has already been paid." }, 409, origin);
  }
  if (pr.status === "cancelled" || pr.status === "rejected" || pr.client_decision === "rejected") {
    return jsonResponse({ error: "Rejected or cancelled quotations cannot be paid." }, 409, origin);
  }
  if (pr.status === "expired" || (pr.expires_at && new Date(pr.expires_at).getTime() <= Date.now())) {
    if (pr.status !== "expired") {
      await adminClient.from("payment_requests").update({ status: "expired" }).eq("id", pr.id);
    }
    return jsonResponse({ error: "This quotation has expired. Please request a fresh quotation from studio." }, 409, origin);
  }
  if (pr.booking.order_status === "cancelled" || pr.booking.payment_status === "refunded") {
    return jsonResponse({ error: "Cancelled or refunded projects cannot accept payment." }, 409, origin);
  }

  // Authoritative base amounts come strictly from DB quotation, never browser input.
  const basePayablePaise = Number(pr.original_payable_amount_paise ?? pr.payable_amount_paise ?? 0);
  const baseTotalProjectPaise = Number(pr.original_total_project_paise ?? pr.total_project_paise ?? 0);
  if (!Number.isInteger(basePayablePaise) || basePayablePaise < 100) {
    return jsonResponse({ error: "Invalid server quotation amount." }, 400, origin);
  }

  // Server-side remaining-balance / overpayment guard computed live from captured payment history.
  const { data: paidRows } = await adminClient
    .from("booking_payments")
    .select("amount_paise, discount_paise, status, raw_metadata")
    .eq("booking_id", pr.booking.id)
    .in("status", ["captured", "partially_refunded"]);

  let netAlreadyPaidPaise = 0;
  let priorDiscountsPaise = 0;
  for (const row of paidRows ?? []) {
    const refunded = isRecord(row.raw_metadata) && Number.isFinite(Number(row.raw_metadata.refunded_paise))
      ? Math.max(0, Math.round(Number(row.raw_metadata.refunded_paise)))
      : 0;
    netAlreadyPaidPaise += Math.max(0, Number(row.amount_paise || 0) - refunded);
    priorDiscountsPaise += Math.max(0, Number(row.discount_paise || 0));
  }

  const remainingAllowedPaise = Math.max(0, baseTotalProjectPaise - netAlreadyPaidPaise);
  if (remainingAllowedPaise <= 0) {
    return jsonResponse({ error: "This project has no remaining unpaid balance." }, 409, origin);
  }
  if (basePayablePaise > remainingAllowedPaise) {
    return jsonResponse({
      error: `Payment request exceeds remaining unpaid project balance (${formatInrFromPaise(remainingAllowedPaise)}). Request an updated quotation from studio.`,
    }, 409, origin);
  }

  const rawCouponCode = typeof body.value.coupon_code === "string"
    ? body.value.coupon_code.trim().toUpperCase()
    : "";
  if (rawCouponCode && !/^[A-Z0-9_-]{3,40}$/.test(rawCouponCode)) {
    return jsonResponse({ error: "Invalid coupon code format." }, 400, origin);
  }

  let couponId: string | null = null;
  let couponCode: string | null = null;
  let discountPaise = 0;
  let payablePaise = basePayablePaise;
  let totalProjectPaise = baseTotalProjectPaise;
  const customerEmail = String(activeCheck.profile.email || auth.user.email || pr.booking.client_email || "");

  if (rawCouponCode) {
    const { data: previewCoupon, error: couponErr } = await adminClient.rpc("validate_or_reserve_coupon", {
      p_coupon_code: rawCouponCode,
      p_client_id: pr.client_id,
      p_client_email: customerEmail,
      p_payment_request_id: pr.id,
      p_booking_id: pr.booking.id,
      p_original_payable_paise: basePayablePaise,
      p_gateway_order_id: null,
      p_reserve: false,
    });
    if (couponErr || !isRecord(previewCoupon)) {
      return jsonResponse({ error: "Could not validate coupon right now." }, 503, origin);
    }
    if (previewCoupon.ok !== true) {
      return jsonResponse({ error: String(previewCoupon.error || "Coupon cannot be applied.") }, 422, origin);
    }
    couponId = typeof previewCoupon.coupon_id === "string" ? previewCoupon.coupon_id : null;
    couponCode = typeof previewCoupon.coupon_code === "string" ? previewCoupon.coupon_code : rawCouponCode;
    discountPaise = Number(previewCoupon.discount_paise || 0);
    payablePaise = Number(previewCoupon.final_payable_paise || basePayablePaise);
    totalProjectPaise = Math.max(payablePaise, baseTotalProjectPaise - discountPaise);
  }

  const remainingBalancePaise = Math.max(0, Math.max(payablePaise, totalProjectPaise - netAlreadyPaidPaise) - payablePaise);

  // Prevent duplicate orders ONLY if exact same quotation, amount, and coupon match cleanly.
  const { data: existingOrder } = await adminClient
    .from("booking_payments")
    .select("id, gateway_order_id, payment_session_id, amount_paise, coupon_code, status")
    .eq("payment_request_id", pr.id)
    .eq("payment_gateway", "cashfree")
    .eq("amount_paise", payablePaise)
    .eq("status", "created")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const existingOrderMatchesCoupon = existingOrder &&
    ((existingOrder.coupon_code ? String(existingOrder.coupon_code).toUpperCase() : null) === (couponCode || null));

  if (existingOrder?.gateway_order_id && existingOrderMatchesCoupon) {
    let reservationValid = !couponCode;
    if (couponCode) {
      const { data: resRow } = await adminClient
        .from("coupon_redemptions")
        .select("id, status, reserved_expires_at")
        .eq("gateway_order_id", existingOrder.gateway_order_id)
        .maybeSingle();
      reservationValid = Boolean(
        resRow &&
        resRow.status === "reserved" &&
        (!resRow.reserved_expires_at || new Date(resRow.reserved_expires_at).getTime() > Date.now()),
      );
    }

    if (reservationValid) {
      const check = await callCashfreeApi(
        cfConfig,
        "GET",
        `/orders/${encodeURIComponent(existingOrder.gateway_order_id)}`,
      );
      const cfOrder = isRecord(check.data) ? check.data : null;
      if (check.ok && cfOrder) {
        if (cfOrder.order_status === "PAID") {
          return jsonResponse({
            error: "This quotation already has a completed payment pending confirmation. Refresh payment status to view receipt.",
            order_id: existingOrder.gateway_order_id,
          }, 409, origin);
        }
        const sessionId = typeof cfOrder.payment_session_id === "string"
          ? cfOrder.payment_session_id
          : existingOrder.payment_session_id;
        if (
          cfOrder.order_status === "ACTIVE" &&
          typeof sessionId === "string" &&
          sessionId.length > 0 &&
          inrAmountToPaise(cfOrder.order_amount) === payablePaise &&
          cfOrder.order_currency === "INR"
        ) {
          if (!existingOrder.payment_session_id) {
            await adminClient
              .from("booking_payments")
              .update({ payment_session_id: sessionId })
              .eq("id", existingOrder.id);
          }
          if (pr.client_decision === "pending" || pr.status === "sent") {
            await adminClient
              .from("payment_requests")
              .update({ client_decision: "accepted", status: "accepted" })
              .eq("id", pr.id);
          }
          return jsonResponse({
            order_id: existingOrder.gateway_order_id,
            cf_order_id: cfOrder.cf_order_id ? String(cfOrder.cf_order_id) : null,
            payment_session_id: sessionId,
            cashfree_mode: cfConfig.mode,
            amount_paise: payablePaise,
            original_amount_paise: basePayablePaise,
            discount_paise: discountPaise,
            coupon_code: couponCode,
            currency: "INR",
            payment_request_id: pr.id,
            request_code: pr.request_code,
            booking_id: pr.booking.id,
            booking_code: pr.booking.booking_code,
            project_title: pr.booking.project_title,
            payment_type_label: paymentTypeLabel(pr.payment_type, pr.advance_percentage),
            reused: true,
          }, 200, origin);
        }
      }
    }
  }

  const cfOrderIdInput = buildCashfreeOrderId(pr.request_code);

  // Atomically reserve coupon BEFORE calling Cashfree so concurrent tabs cannot oversubscribe usage limits.
  if (couponCode) {
    const { data: reserved, error: resErr } = await adminClient.rpc("validate_or_reserve_coupon", {
      p_coupon_code: couponCode,
      p_client_id: pr.client_id,
      p_client_email: customerEmail,
      p_payment_request_id: pr.id,
      p_booking_id: pr.booking.id,
      p_original_payable_paise: basePayablePaise,
      p_gateway_order_id: cfOrderIdInput,
      p_reserve: true,
    });
    if (resErr || !isRecord(reserved) || reserved.ok !== true) {
      return jsonResponse({
        error: isRecord(reserved) && typeof reserved.error === "string"
          ? reserved.error
          : "Coupon could not be reserved.",
      }, 422, origin);
    }
  } else {
    // Release any previous unused coupon reservation if user switched back to full un-discounted checkout
    await adminClient
      .from("coupon_redemptions")
      .update({ status: "released", released_at: new Date().toISOString() })
      .eq("payment_request_id", pr.id)
      .eq("status", "reserved");
  }

  const returnBase = PORTAL_URL.replace(/dashboard\.html$/, "payment-status.html");
  const returnUrl = `${returnBase}?booking_id=${encodeURIComponent(pr.booking.id)}&payment_request_id=${encodeURIComponent(pr.id)}&order_id={order_id}&gateway=cashfree`;
  const notifyUrl = `${supabaseUrl.replace(/\/$/, "")}/functions/v1/cashfree-webhook`;

  const orderResult = await callCashfreeApi(cfConfig, "POST", "/orders", {
    order_id: cfOrderIdInput,
    order_amount: paiseToInrAmount(payablePaise),
    order_currency: "INR",
    customer_details: {
      customer_id: String(pr.client_id),
      customer_name: sanitizeCashfreeCustomerName(pr.booking.client_name),
      customer_email: String(pr.booking.client_email),
      customer_phone: normalizeCashfreePhone(pr.booking.whatsapp_number),
    },
    order_meta: {
      return_url: returnUrl,
      notify_url: notifyUrl,
    },
    order_note: clampNotificationText(
      couponCode ? `${pr.request_code} (${couponCode}) - ${pr.booking.project_title}` : `${pr.request_code} - ${pr.booking.project_title}`,
      200,
    ),
    order_tags: {
      payment_request_id: String(pr.id),
      booking_id: String(pr.booking.id),
      booking_code: String(pr.booking.booking_code),
      request_code: String(pr.request_code),
      ...(couponCode ? { coupon_code: couponCode } : {}),
    },
  });

  const orderData = isRecord(orderResult.data) ? orderResult.data : null;
  const orderId = typeof orderData?.order_id === "string" ? orderData.order_id : null;
  const paymentSessionId = typeof orderData?.payment_session_id === "string" ? orderData.payment_session_id : null;
  const cfInternalOrderId = orderData?.cf_order_id ? String(orderData.cf_order_id) : null;

  if (!orderResult.ok || !orderId || !paymentSessionId) {
    if (couponCode) {
      await adminClient.rpc("release_coupon_redemption", {
        p_gateway_order_id: cfOrderIdInput,
        p_next_status: "released",
      });
    }
    console.error("create-payment-order: Cashfree order creation failed", {
      status: orderResult.status,
      code: typeof orderData?.code === "string" ? orderData.code : "unknown",
    });
    return jsonResponse({ error: "Unable to initiate Cashfree order. Please try again." }, 502, origin);
  }

  const { error: insertPayErr } = await adminClient.from("booking_payments").insert({
    booking_id: pr.booking.id,
    payment_request_id: pr.id,
    client_id: pr.client_id,
    payment_gateway: "cashfree",
    gateway_order_id: orderId,
    payment_session_id: paymentSessionId,
    amount_paise: payablePaise,
    original_amount_paise: basePayablePaise,
    coupon_id: couponId,
    coupon_code: couponCode,
    discount_paise: discountPaise,
    total_project_paise: totalProjectPaise,
    remaining_balance_after_paise: remainingBalancePaise,
    currency: "INR",
    status: "created",
    receipt_email_status: "pending",
    raw_metadata: {
      receipt: pr.request_code,
      payment_type: pr.payment_type,
      cf_order_id: cfInternalOrderId,
      cashfree_env: cfConfig.env,
      ...(couponCode ? { coupon_code: couponCode, discount_paise: discountPaise, original_amount_paise: basePayablePaise } : {}),
    },
  });

  if (insertPayErr) {
    if (couponCode) {
      await adminClient.rpc("release_coupon_redemption", {
        p_gateway_order_id: orderId,
        p_next_status: "released",
      });
    }
    console.error("create-payment-order: failed to persist order record", { code: insertPayErr.code });
    return jsonResponse({ error: "Could not save payment order. Please try again." }, 500, origin);
  }

  // Record implicit acceptance only after Cashfree order creation & DB persistence succeed.
  if (pr.client_decision === "pending" || pr.status === "sent") {
    await adminClient
      .from("payment_requests")
      .update({ client_decision: "accepted", status: "accepted" })
      .eq("id", pr.id);
  }

  return jsonResponse({
    order_id: orderId,
    cf_order_id: cfInternalOrderId,
    payment_session_id: paymentSessionId,
    cashfree_mode: cfConfig.mode,
    amount_paise: payablePaise,
    original_amount_paise: basePayablePaise,
    discount_paise: discountPaise,
    coupon_code: couponCode,
    currency: "INR",
    payment_request_id: pr.id,
    request_code: pr.request_code,
    booking_id: pr.booking.id,
    booking_code: pr.booking.booking_code,
    project_title: pr.booking.project_title,
    payment_type_label: paymentTypeLabel(pr.payment_type, pr.advance_percentage),
    reused: false,
  }, 200, origin);
});
