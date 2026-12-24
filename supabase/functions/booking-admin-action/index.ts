import {
  ADMIN_EMAIL,
  PORTAL_URL,
  buildCashfreeOrderId,
  buildPaymentRequestEmail,
  callCashfreeApi,
  clampNotificationText,
  createAdminClient,
  formatInrFromPaise,
  getCashfreeConfig,
  handleCorsPreflightOrReject,
  isRecord,
  isUuid,
  jsonResponse,
  paiseToInrAmount,
  readBoundedJson,
  recalculateBookingPaymentTotals,
  requireActiveProfile,
  sendAutomaticPaymentReceipt,
  sendIdempotentEmail,
  verifyAuthenticatedUser,
} from "../_shared/booking_helpers.ts";

const CUSTOMER_ALLOWED_EVENTS = new Set(["booking_received", "revision_requested"]);
const ADMIN_ALLOWED_EVENTS = new Set([
  "booking_received",
  "order_confirmed",
  "work_started",
  "revision_requested",
  "project_completed",
  "deliverables_available",
]);

const VALID_BOOKING_SERVICE_TYPES = new Set([
  "Wedding Video Editing",
  "Cinematic Video Editing",
  "Instagram Reels Editing",
  "YouTube Video Editing",
  "Commercial Advertisement Editing",
  "Social Media Content Editing",
  "Color Grading",
  "AI Video Editing",
  "Custom Editing",
]);

function mapPortalServiceTypeToBooking(rawServiceType: unknown): string {
  const normalized = typeof rawServiceType === "string" ? rawServiceType.trim() : "";
  if (!normalized) return "Custom Editing";
  for (const valid of VALID_BOOKING_SERVICE_TYPES) {
    if (valid.toLowerCase() === normalized.toLowerCase()) return valid;
  }
  const lower = normalized.toLowerCase();
  if (lower.includes("short-form") || lower.includes("short form") || lower.includes("reel")) {
    return "Instagram Reels Editing";
  }
  if (lower.includes("youtube")) return "YouTube Video Editing";
  if (lower.includes("brand") || lower.includes("promotional") || lower.includes("commercial")) {
    return "Commercial Advertisement Editing";
  }
  if (lower.includes("color")) return "Color Grading";
  if (lower.includes("ai")) return "AI Video Editing";
  if (lower.includes("wedding")) return "Wedding Video Editing";
  if (lower.includes("cinematic")) return "Cinematic Video Editing";
  if (lower.includes("social")) return "Social Media Content Editing";
  return "Custom Editing";
}

async function resolveBookingForAdminQuote(
  adminClient: ReturnType<typeof createAdminClient>,
  input: Record<string, unknown>,
): Promise<
  | { ok: true; booking: Record<string, any> }
  | { ok: false; status: number; error: string }
> {
  if (isUuid(input.booking_id)) {
    const { data: booking } = await adminClient
      .from("bookings")
      .select("*")
      .eq("id", input.booking_id)
      .maybeSingle();
    if (!booking) return { ok: false, status: 404, error: "Booking not found." };
    return { ok: true, booking };
  }

  const sourceType = typeof input.source_type === "string" ? input.source_type : "";
  const sourceId = typeof input.source_id === "string" ? input.source_id : "";
  const expectedCustomerId = isUuid(input.customer_id) ? input.customer_id : null;

  if (!["service_request", "project"].includes(sourceType) || !isUuid(sourceId)) {
    return { ok: false, status: 400, error: "A valid booking_id or accepted project / service request is required." };
  }

  let sr: Record<string, any> | null = null;
  let proj: Record<string, any> | null = null;

  if (sourceType === "service_request") {
    const { data } = await adminClient
      .from("service_requests")
      .select("*")
      .eq("id", sourceId)
      .maybeSingle();
    if (!data) return { ok: false, status: 404, error: "Service request not found." };
    if (expectedCustomerId && data.client_id !== expectedCustomerId) {
      return { ok: false, status: 403, error: "Selected customer does not match this service request." };
    }
    const { data: existingBySr } = await adminClient
      .from("bookings")
      .select("*")
      .eq("service_request_id", data.id)
      .maybeSingle();
    if (existingBySr) {
      if (existingBySr.client_id !== data.client_id) {
        return { ok: false, status: 403, error: "Linked booking ownership mismatch." };
      }
      return { ok: true, booking: existingBySr };
    }
    if (!["accepted", "in_progress"].includes(String(data.status || ""))) {
      return { ok: false, status: 409, error: "Accept this service request before creating a payment quotation." };
    }
    sr = data;
    if (sr.project_id) {
      const { data: existingByProj } = await adminClient
        .from("bookings")
        .select("*")
        .eq("project_id", sr.project_id)
        .maybeSingle();
      if (existingByProj && existingByProj.client_id === sr.client_id) {
        return { ok: true, booking: existingByProj };
      }
      const { data: linkedProj } = await adminClient
        .from("projects")
        .select("*")
        .eq("id", sr.project_id)
        .maybeSingle();
      proj = linkedProj ?? null;
    } else {
      const { data: existingProjBySr } = await adminClient
        .from("projects")
        .select("*")
        .eq("source_service_request_id", sr.id)
        .maybeSingle();
      if (existingProjBySr) {
        proj = existingProjBySr;
      } else {
        const { data: createdProj, error: projErr } = await adminClient
          .from("projects")
          .insert({
            client_id: sr.client_id,
            title: String(sr.service_type || "Editing Project").trim().slice(0, 160) || "Editing Project",
            description: String(sr.brief || ""),
            status: sr.status === "in_progress" ? "in_progress" : "planned",
            progress: 0,
            source_service_request_id: sr.id,
          })
          .select("*")
          .single();
        if (projErr?.code === "23505") {
          const { data: racedProj } = await adminClient
            .from("projects")
            .select("*")
            .eq("source_service_request_id", sr.id)
            .maybeSingle();
          proj = racedProj ?? null;
        } else {
          proj = createdProj ?? null;
        }
      }
      if (proj?.id) {
        await adminClient
          .from("service_requests")
          .update({ project_id: proj.id })
          .eq("id", sr.id)
          .is("project_id", null);
      }
    }
  } else {
    const { data } = await adminClient
      .from("projects")
      .select("*")
      .eq("id", sourceId)
      .maybeSingle();
    if (!data) return { ok: false, status: 404, error: "Project not found." };
    if (expectedCustomerId && data.client_id !== expectedCustomerId) {
      return { ok: false, status: 403, error: "Selected customer does not match this project." };
    }
    const { data: existingByProj } = await adminClient
      .from("bookings")
      .select("*")
      .eq("project_id", data.id)
      .maybeSingle();
    if (existingByProj) {
      if (existingByProj.client_id !== data.client_id) {
        return { ok: false, status: 403, error: "Linked booking ownership mismatch." };
      }
      return { ok: true, booking: existingByProj };
    }
    proj = data;
    const { data: linkedSr } = proj.source_service_request_id
      ? await adminClient
          .from("service_requests")
          .select("*")
          .eq("id", proj.source_service_request_id)
          .maybeSingle()
      : await adminClient
          .from("service_requests")
          .select("*")
          .eq("project_id", proj.id)
          .in("status", ["accepted", "in_progress"])
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
    if (linkedSr) {
      const { data: existingBySr } = await adminClient
        .from("bookings")
        .select("*")
        .eq("service_request_id", linkedSr.id)
        .maybeSingle();
      if (existingBySr && existingBySr.client_id === proj.client_id) {
        return { ok: true, booking: existingBySr };
      }
      sr = linkedSr;
    }
  }

  const clientId = String(sr?.client_id ?? proj?.client_id ?? "");
  const [{ data: profile }, authUserRes] = await Promise.all([
    adminClient.from("profiles").select("id, full_name, email").eq("id", clientId).maybeSingle(),
    adminClient.auth.admin.getUserById(clientId).catch(() => ({ data: { user: null } })),
  ]);

  const rawEmail = String(profile?.email || authUserRes?.data?.user?.email || "").trim().slice(0, 254);
  if (rawEmail.length < 3 || !rawEmail.includes("@")) {
    return { ok: false, status: 400, error: "Customer profile is missing a verified email address." };
  }
  const rawName = String(
    profile?.full_name ||
    authUserRes?.data?.user?.user_metadata?.full_name ||
    rawEmail.split("@")[0] ||
    "Client",
  ).trim().slice(0, 120);
  const clientName = rawName.length >= 2 ? rawName : "Client";

  const rawTitle = String(proj?.title || sr?.service_type || "Custom Editing Project").trim().slice(0, 160);
  const projectTitle = rawTitle.length >= 2 ? rawTitle : "Custom Editing Project";

  const rawDesc = String(sr?.brief || proj?.description || sr?.service_type || proj?.title || "").trim();
  const projectDescription = (rawDesc.length >= 5 ? rawDesc : `${projectTitle} — ${rawDesc || "Client project"}`).slice(0, 5000);

  const serviceType = sr ? mapPortalServiceTypeToBooking(sr.service_type) : "Custom Editing";
  const specialInstructions = sr
    ? (proj
      ? `Linked from accepted Client Portal service request (${sr.service_type}) and project "${proj.title}".`
      : `Linked from accepted Client Portal service request (${sr.service_type}).`)
    : `Linked from Client Portal project "${projectTitle}".`;

  const { data: created, error: createErr } = await adminClient
    .from("bookings")
    .insert({
      client_id: clientId,
      service_request_id: sr?.id ?? null,
      project_id: proj?.id ?? null,
      client_name: clientName,
      client_email: rawEmail,
      whatsapp_number: "",
      service_type: serviceType,
      project_title: projectTitle,
      project_description: projectDescription,
      preferred_deadline: proj?.due_date ?? null,
      special_instructions: specialInstructions.slice(0, 3000),
      payment_status: "quote_pending",
      order_status: "quote_requested",
    })
    .select("*")
    .single();

  if (createErr) {
    if (createErr.code === "23505") {
      if (sr?.id) {
        const { data: raced } = await adminClient.from("bookings").select("*").eq("service_request_id", sr.id).maybeSingle();
        if (raced) return { ok: true, booking: raced };
      }
      if (proj?.id) {
        const { data: raced } = await adminClient.from("bookings").select("*").eq("project_id", proj.id).maybeSingle();
        if (raced) return { ok: true, booking: raced };
      }
    }
    console.error("booking-admin-action: failed to link portal source to booking", { code: createErr.code });
    return { ok: false, status: 500, error: "Could not create linked booking for this request." };
  }

  return { ok: true, booking: created };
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
    return jsonResponse({ error: "Service unavailable." }, 500, origin);
  }

  const auth = await verifyAuthenticatedUser(req, supabaseUrl, publicKey);
  if (!auth.ok) {
    return jsonResponse({ error: "Authentication required." }, 401, origin);
  }

  const adminClient = createAdminClient(supabaseUrl, serviceRoleKey);
  const actorCheck = await requireActiveProfile(adminClient, auth.user.id);
  if (!actorCheck.ok) {
    return jsonResponse({ error: actorCheck.error }, actorCheck.status, origin);
  }

  const isAdmin = actorCheck.profile.role === "admin";
  const body = await readBoundedJson(req, 16384);
  if (!body.ok) {
    return jsonResponse({ error: "Invalid request payload." }, body.status, origin);
  }
  const input = body.value;
  if (!isRecord(input) || typeof input.action !== "string") {
    return jsonResponse({ error: "Invalid action request." }, 400, origin);
  }

  // 1. Admin creates and dispatches a custom Payment Request / Quotation.
  // Supports both existing bookings (booking_id) and accepted portal service_requests / projects (source_type + source_id).
  if (input.action === "send_payment_request") {
    if (!isAdmin) {
      return jsonResponse({ error: "Only administrators can create payment requests." }, 403, origin);
    }

    const resolved = await resolveBookingForAdminQuote(adminClient, input);
    if (!resolved.ok) {
      return jsonResponse({ error: resolved.error }, resolved.status, origin);
    }
    const booking = resolved.booking;

    const totalProjectPaise = Number(input.total_project_paise);
    const payableAmountPaise = Number(input.payable_amount_paise);
    const paymentType = typeof input.payment_type === "string" ? input.payment_type : "";
    const advancePct = input.advance_percentage === null || input.advance_percentage === undefined
      ? null
      : Number(input.advance_percentage);
    const instructions = typeof input.instructions === "string" ? input.instructions.trim().slice(0, 2000) : "";
    const expiresAtRaw = typeof input.expires_at === "string" ? input.expires_at : "";
    const expiresDate = new Date(expiresAtRaw);

    if (
      !Number.isInteger(totalProjectPaise) ||
      totalProjectPaise < 100 ||
      !Number.isInteger(payableAmountPaise) ||
      payableAmountPaise < 100 ||
      !["full", "advance", "balance"].includes(paymentType)
    ) {
      return jsonResponse({ error: "Valid total project amount, payable amount, and payment type are required." }, 400, origin);
    }
    if (Number.isNaN(expiresDate.getTime()) || expiresDate.getTime() <= Date.now()) {
      return jsonResponse({ error: "Quotation expiration date must be in the future." }, 400, origin);
    }

    const alreadyPaidPaise = Math.max(0, Number(booking.amount_paid_paise || 0));
    if (totalProjectPaise <= alreadyPaidPaise) {
      return jsonResponse({
        error: `Total project quotation must exceed already paid balance (${formatInrFromPaise(alreadyPaidPaise)}).`,
      }, 400, origin);
    }
    const maxPayableRemaining = totalProjectPaise - alreadyPaidPaise;
    if (payableAmountPaise > maxPayableRemaining) {
      return jsonResponse({
        error: `Payable amount exceeds remaining project balance (${formatInrFromPaise(maxPayableRemaining)}).`,
      }, 400, origin);
    }

    // Supersede any older unpaid payment requests on this booking so at most one active request exists.
    // Completed ('paid'), rejected, expired requests and all payment transaction rows are preserved untouched.
    const { error: cancelErr } = await adminClient
      .from("payment_requests")
      .update({ status: "cancelled" })
      .eq("booking_id", booking.id)
      .in("status", ["sent", "accepted", "failed"]);

    if (cancelErr) {
      console.error("booking-admin-action: failed to supersede prior active payment requests", { code: cancelErr.code });
      return jsonResponse({ error: "Could not supersede existing unpaid payment request. Please retry." }, 500, origin);
    }

    const remainingAfterThisPaise = Math.max(0, totalProjectPaise - alreadyPaidPaise - payableAmountPaise);
    const requestCode = `PR-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

    const { data: insertedPr, error: insertErr } = await adminClient
      .from("payment_requests")
      .insert({
        request_code: requestCode,
        booking_id: booking.id,
        client_id: booking.client_id,
        created_by: auth.user.id,
        total_project_paise: totalProjectPaise,
        original_total_project_paise: totalProjectPaise,
        payment_type: paymentType,
        advance_percentage: advancePct !== null && Number.isFinite(advancePct) ? Number(advancePct.toFixed(2)) : null,
        payable_amount_paise: payableAmountPaise,
        original_payable_amount_paise: payableAmountPaise,
        discount_paise: 0,
        remaining_balance_paise: remainingAfterThisPaise,
        currency: "INR",
        instructions,
        expires_at: expiresDate.toISOString(),
        client_decision: "pending",
        status: "sent",
        email_status: "pending",
      })
      .select("*")
      .single();

    if (insertErr || !insertedPr) {
      console.error("booking-admin-action: payment_request insert failed", { code: insertErr?.code });
      return jsonResponse({ error: "Could not save payment request." }, 500, origin);
    }

    await recalculateBookingPaymentTotals(adminClient, booking.id, totalProjectPaise);

    // Create in-portal notification targeted strictly to selected customer, safely clamped to schema limits.
    await adminClient.from("notifications").insert({
      recipient_id: booking.client_id,
      project_id: booking.project_id ?? null,
      title: clampNotificationText(`Payment request ${requestCode} — ${booking.project_title}`, 160),
      body: clampNotificationText(
        `Custom quotation: Total ${formatInrFromPaise(totalProjectPaise)} | Payable Now: ${formatInrFromPaise(payableAmountPaise)} | Remaining Balance: ${formatInrFromPaise(remainingAfterThisPaise)}. Open My Payments to review and pay.`,
        1000,
      ),
    });

    const emailDoc = buildPaymentRequestEmail({
      clientName: booking.client_name,
      bookingCode: booking.booking_code,
      requestCode,
      projectTitle: booking.project_title,
      serviceType: booking.service_type,
      paymentType,
      advancePercentage: insertedPr.advance_percentage,
      totalProjectPaise,
      payableAmountPaise,
      remainingBalancePaise: remainingAfterThisPaise,
      instructions,
      expiresAtIso: expiresDate.toISOString(),
      requestId: insertedPr.id,
    });

    let emailStatus: "sent" | "failed" = "failed";
    if (resendApiKey && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(booking.client_email)) {
      const resendRes = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: "Priyatam Edits <notifications@priyatamedits.in>",
          to: [booking.client_email],
          subject: emailDoc.subject,
          text: emailDoc.text,
          html: emailDoc.html,
        }),
      });
      emailStatus = resendRes.ok ? "sent" : "failed";
    }

    await adminClient
      .from("payment_requests")
      .update({
        email_status: emailStatus,
        email_sent_at: emailStatus === "sent" ? new Date().toISOString() : null,
      })
      .eq("id", insertedPr.id);

    return jsonResponse({
      ok: true,
      booking_id: booking.id,
      booking_code: booking.booking_code,
      payment_request: { ...insertedPr, email_status: emailStatus },
      email_status: emailStatus,
    }, 200, origin);
  }

  if (!isUuid(input.booking_id)) {
    return jsonResponse({ error: "A valid booking_id is required." }, 400, origin);
  }
  const { data: booking } = await adminClient
    .from("bookings")
    .select("*")
    .eq("id", input.booking_id)
    .maybeSingle();
  if (!booking) {
    return jsonResponse({ error: "Booking not found." }, 404, origin);
  }

  // 2. Admin manual resend of a payment receipt email.
  if (input.action === "resend_receipt") {
    if (!isAdmin) {
      return jsonResponse({ error: "Administrator access required." }, 403, origin);
    }
    if (!isUuid(input.payment_id)) {
      return jsonResponse({ error: "A valid payment_id is required." }, 400, origin);
    }
    const { data: paymentRow } = await adminClient
      .from("booking_payments")
      .select("*")
      .eq("id", input.payment_id)
      .eq("booking_id", booking.id)
      .maybeSingle();

    const gatewayPayId = paymentRow?.gateway_payment_id || paymentRow?.razorpay_payment_id;
    const gatewayOrderId = paymentRow?.gateway_order_id || paymentRow?.razorpay_order_id;
    if (!paymentRow || !gatewayPayId || !gatewayOrderId || !["captured", "partially_refunded"].includes(paymentRow.status)) {
      return jsonResponse({ error: "Verified captured payment not found for receipt." }, 404, origin);
    }

    const prResp = paymentRow.payment_request_id
      ? await adminClient.from("payment_requests").select("*").eq("id", paymentRow.payment_request_id).maybeSingle()
      : { data: null };

    const totals = await recalculateBookingPaymentTotals(adminClient, booking.id, paymentRow.total_project_paise);
    const receiptRes = await sendAutomaticPaymentReceipt({
      adminClient,
      resendApiKey,
      booking,
      paymentRow,
      paymentRequest: prResp?.data ?? null,
      amountPaidNowPaise: paymentRow.amount_paise,
      totalProjectPaise: totals.totalQuotedPaise,
      remainingBalancePaise: paymentRow.remaining_balance_after_paise ?? totals.remainingPaise,
      gatewayPaymentId: String(gatewayPayId),
      gatewayOrderId: String(gatewayOrderId),
      paymentGateway: typeof paymentRow.payment_gateway === "string"
        ? paymentRow.payment_gateway
        : (paymentRow.razorpay_payment_id && !paymentRow.gateway_payment_id ? "razorpay" : "cashfree"),
      paymentMethod: paymentRow.method,
      paidAtIso: paymentRow.created_at,
      forceResend: true,
    });

    return jsonResponse({
      ok: receiptRes.receiptStatus === "sent",
      receipt_email_status: receiptRes.receiptStatus,
      resend_id: receiptRes.resendId ?? null,
    }, receiptRes.receiptStatus === "sent" ? 200 : 502, origin);
  }

  // 3. Project lifecycle & deliverable notification emails.
  if (input.action === "notify_booking_event") {
    const eventName = typeof input.event === "string" ? input.event : "";
    const detail = typeof input.detail === "string" ? input.detail.trim().slice(0, 600) : "";

    if (!isAdmin) {
      if (booking.client_id !== auth.user.id || !CUSTOMER_ALLOWED_EVENTS.has(eventName)) {
        return jsonResponse({ error: "Not authorized for this notification." }, 403, origin);
      }
    } else if (!ADMIN_ALLOWED_EVENTS.has(eventName)) {
      return jsonResponse({ error: "Unknown notification event." }, 400, origin);
    }

    const nonce = typeof input.event_nonce === "string" && input.event_nonce.length >= 6
      ? input.event_nonce.slice(0, 48)
      : booking.updated_at;

    const eventSpecs: Record<string, { subject: string; heading: string; lines: string[]; adminCopy?: boolean }> = {
      booking_received: {
        subject: `Project request received — ${booking.booking_code}`,
        heading: "We received your project brief",
        lines: [
          `Project: ${booking.project_title}`,
          `Service: ${booking.service_type}`,
          "Pricing: Custom studio quotation will be prepared after brief review.",
        ],
        adminCopy: true,
      },
      order_confirmed: {
        subject: `Order confirmed — ${booking.booking_code}`,
        heading: "Your order is confirmed",
        lines: [
          `Project: ${booking.project_title}`,
          booking.expected_delivery_date
            ? `Expected delivery: ${booking.expected_delivery_date}`
            : "Production schedule is now confirmed.",
        ],
      },
      work_started: {
        subject: `Editing started — ${booking.booking_code}`,
        heading: "Work has started on your edit",
        lines: [
          `Project: ${booking.project_title}`,
          "Your project is now actively in editing.",
        ],
      },
      revision_requested: {
        subject: `Revision requested — ${booking.booking_code}`,
        heading: "Revision request logged",
        lines: [
          `Project: ${booking.project_title}`,
          detail ? `Notes: ${detail}` : "A revision request has been received.",
        ],
        adminCopy: true,
      },
      project_completed: {
        subject: `Project completed — ${booking.booking_code}`,
        heading: "Your project is marked complete",
        lines: [
          `Project: ${booking.project_title}`,
          "Thank you for working with Priyatam Edits.",
        ],
      },
      deliverables_available: {
        subject: `Deliverables ready — ${booking.booking_code}`,
        heading: "Final deliverables are available",
        lines: [
          `Project: ${booking.project_title}`,
          detail ? `File: ${detail}` : "Open My Orders in your Client Portal to download your files.",
        ],
      },
    };

    const spec = eventSpecs[eventName];
    const results = await Promise.all([
      sendIdempotentEmail({
        adminClient,
        resendApiKey,
        eventKey: `notify:${eventName}:${booking.id}:${nonce}`,
        eventType: eventName,
        toEmail: booking.client_email,
        subject: spec.subject,
        heading: spec.heading,
        bookingCode: booking.booking_code,
        summaryLines: spec.lines,
        ctaUrl: PORTAL_URL,
        ctaLabel: "Open My Orders",
      }),
      spec.adminCopy
        ? sendIdempotentEmail({
          adminClient,
          resendApiKey,
          eventKey: `notify:admin_${eventName}:${booking.id}:${nonce}`,
          eventType: `admin_${eventName}`,
          toEmail: ADMIN_EMAIL,
          subject: `[Admin] ${spec.subject}`,
          heading: spec.heading,
          bookingCode: booking.booking_code,
          summaryLines: [`Client: ${booking.client_name} (${booking.client_email})`, `WhatsApp: ${booking.whatsapp_number || "Not provided"}`, ...spec.lines],
          ctaUrl: "https://priyatamedits.in/admin.html",
          ctaLabel: "Review & Send Quotation",
        })
        : Promise.resolve({ sent: false, skipped: "not_needed" }),
    ]);

    return jsonResponse({ ok: true, customer_email: results[0] }, 200, origin);
  }

  // 4. Admin server-side refund via Cashfree PG API with explicit confirmation.
  if (input.action === "refund") {
    if (!isAdmin) {
      return jsonResponse({ error: "Administrator access required." }, 403, origin);
    }
    const cfConfig = getCashfreeConfig();
    if (!cfConfig.ok) {
      return jsonResponse({ error: cfConfig.reason }, 500, origin);
    }
    if (input.confirmed !== true) {
      return jsonResponse({ error: "Explicit refund confirmation is required." }, 400, origin);
    }

    const paymentQuery = adminClient
      .from("booking_payments")
      .select("*")
      .eq("booking_id", booking.id)
      .in("status", ["captured", "partially_refunded"])
      .order("created_at", { ascending: false })
      .limit(1);

    const { data: paymentRow } = isUuid(input.payment_id)
      ? await adminClient
          .from("booking_payments")
          .select("*")
          .eq("id", input.payment_id)
          .eq("booking_id", booking.id)
          .maybeSingle()
      : await paymentQuery.maybeSingle();

    const gatewayOrderId = paymentRow?.gateway_order_id;
    const gatewayPayId = paymentRow?.gateway_payment_id || paymentRow?.razorpay_payment_id;
    if (!paymentRow || !gatewayPayId) {
      return jsonResponse({ error: "No captured payment found for refund." }, 409, origin);
    }
    if (paymentRow.payment_gateway !== "cashfree" || !gatewayOrderId) {
      return jsonResponse({ error: "Only Cashfree transactions can be refunded via Cashfree API." }, 409, origin);
    }

    const alreadyRefunded = isRecord(paymentRow.raw_metadata) && Number.isFinite(Number(paymentRow.raw_metadata.refunded_paise))
      ? Math.max(0, Math.round(Number(paymentRow.raw_metadata.refunded_paise)))
      : 0;
    const refundablePaise = Math.max(0, Number(paymentRow.amount_paise || 0) - alreadyRefunded);

    const refundAmountPaise = typeof input.amount_paise === "number" && Number.isInteger(input.amount_paise)
      ? input.amount_paise
      : refundablePaise;
    const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 200) : "Admin initiated refund";

    if (refundAmountPaise < 100 || refundAmountPaise > refundablePaise) {
      return jsonResponse({ error: "Invalid refund amount." }, 400, origin);
    }

    const merchantRefundId = `RF_${buildCashfreeOrderId(booking.booking_code).replace(/^PE_/, "")}`.slice(0, 40);
    const cfRefund = await callCashfreeApi(
      cfConfig,
      "POST",
      `/orders/${encodeURIComponent(gatewayOrderId)}/refunds`,
      {
        refund_amount: paiseToInrAmount(refundAmountPaise),
        refund_id: merchantRefundId,
        refund_note: reason,
        refund_speed: "STANDARD",
      },
    );

    const refundData = isRecord(cfRefund.data) ? cfRefund.data : null;
    const cfRefundId = typeof refundData?.cf_refund_id === "string"
      ? refundData.cf_refund_id
      : (typeof refundData?.refund_id === "string" ? refundData.refund_id : null);
    if (!cfRefund.ok || !cfRefundId) {
      const errMsg = typeof refundData?.message === "string"
        ? refundData.message
        : "Cashfree refund request failed.";
      return jsonResponse({ error: errMsg }, 502, origin);
    }

    const cumulativeRefunded = alreadyRefunded + refundAmountPaise;
    const isPartial = cumulativeRefunded < paymentRow.amount_paise;
    const nextPayRowStatus = isPartial ? "partially_refunded" : "refunded";
    const existingMeta = isRecord(paymentRow.raw_metadata) ? paymentRow.raw_metadata : {};
    const prevIds = Array.isArray(existingMeta.applied_refund_ids)
      ? existingMeta.applied_refund_ids.filter((v): v is string => typeof v === "string")
      : [];
    const appliedRefundIds = Array.from(new Set([...prevIds, cfRefundId, merchantRefundId]));

    await adminClient
      .from("booking_payments")
      .update({
        status: nextPayRowStatus,
        gateway_refund_id: cfRefundId,
        verified_via: "admin_refund",
        failure_reason: reason,
        raw_metadata: {
          ...existingMeta,
          refunded_paise: cumulativeRefunded,
          applied_refund_ids: appliedRefundIds,
          refund_status: typeof refundData?.refund_status === "string" ? refundData.refund_status : "PENDING",
        },
      })
      .eq("id", paymentRow.id);

    const totals = await recalculateBookingPaymentTotals(adminClient, booking.id);
    if (nextPayRowStatus === "refunded") {
      await adminClient.rpc("release_coupon_redemption", {
        p_gateway_order_id: gatewayOrderId,
        p_next_status: "refunded",
      });
    }

    await sendIdempotentEmail({
      adminClient,
      resendApiKey,
      eventKey: `notify:refund:${cfRefundId}`,
      eventType: "booking_refunded",
      toEmail: booking.client_email,
      subject: `Refund initiated — ${booking.booking_code}`,
      heading: isPartial ? "Partial refund processed" : "Refund processed",
      bookingCode: booking.booking_code,
      summaryLines: [
        `Project: ${booking.project_title}`,
        `Refund Amount: ${formatInrFromPaise(refundAmountPaise)}`,
        `Remaining Net Paid: ${formatInrFromPaise(totals.amountPaidPaise)}`,
        `Cashfree Refund ID: ${cfRefundId}`,
        `Reason: ${reason}`,
      ],
      ctaUrl: PORTAL_URL,
      ctaLabel: "View Order Details",
    });

    return jsonResponse({
      ok: true,
      refund_id: cfRefundId,
      payment_status: totals.paymentStatus,
      order_status: totals.orderStatus,
    }, 200, origin);
  }

  return jsonResponse({ error: "Unsupported action." }, 400, origin);
});
