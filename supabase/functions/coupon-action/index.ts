import {
  calculateCouponDiscountPaise,
  createAdminClient,
  formatInrFromPaise,
  handleCorsPreflightOrReject,
  isRecord,
  isUuid,
  jsonResponse,
  readBoundedJson,
  requireActiveProfile,
  verifyAuthenticatedUser,
} from "../_shared/booking_helpers.ts";

const CODE_REGEX = /^[A-Z0-9_-]{3,40}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
    return jsonResponse({ error: "Coupon service unavailable." }, 500, origin);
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

  const body = await readBoundedJson(req, 16384);
  if (!body.ok) {
    return jsonResponse({ error: "Invalid request payload." }, body.status, origin);
  }
  const input = body.value;
  if (!isRecord(input) || typeof input.action !== "string") {
    return jsonResponse({ error: "Invalid coupon action." }, 400, origin);
  }

  const isAdmin = actorCheck.profile.role === "admin";

  // ---------------------------------------------------------------------------
  // 1. Customer & Admin Live Server-Side Coupon Validation for a Quotation
  // ---------------------------------------------------------------------------
  if (input.action === "validate_coupon") {
    if (!isUuid(input.payment_request_id)) {
      return jsonResponse({ error: "A valid payment_request_id is required." }, 400, origin);
    }
    const rawCode = typeof input.coupon_code === "string" ? input.coupon_code.trim().toUpperCase() : "";
    if (!CODE_REGEX.test(rawCode)) {
      return jsonResponse({ error: "Enter a valid coupon code (3-40 letters, numbers, - or _)." }, 400, origin);
    }

    const { data: pr } = await adminClient
      .from("payment_requests")
      .select("*, booking:bookings(*)")
      .eq("id", input.payment_request_id)
      .maybeSingle();

    if (!pr || !pr.booking) {
      return jsonResponse({ error: "Payment quotation not found." }, 404, origin);
    }
    if (!isAdmin && (pr.client_id !== auth.user.id || pr.booking.client_id !== auth.user.id)) {
      return jsonResponse({ error: "You are not authorized for this quotation." }, 403, origin);
    }
    if (pr.status === "paid" || pr.status === "cancelled" || pr.status === "rejected" || pr.client_decision === "rejected") {
      return jsonResponse({ error: "Coupons can only be applied to open unpaid quotations." }, 409, origin);
    }
    if (pr.status === "expired" || (pr.expires_at && new Date(pr.expires_at).getTime() <= Date.now())) {
      return jsonResponse({ error: "This quotation has expired." }, 409, origin);
    }

    const originalPayablePaise = Number(pr.original_payable_amount_paise ?? pr.payable_amount_paise ?? 0);
    const originalTotalPaise = Number(pr.original_total_project_paise ?? pr.total_project_paise ?? 0);
    const customerEmail = String(actorCheck.profile.email || auth.user.email || pr.booking.client_email || "");

    const { data: res, error: rpcErr } = await adminClient.rpc("validate_or_reserve_coupon", {
      p_coupon_code: rawCode,
      p_client_id: pr.client_id,
      p_client_email: customerEmail,
      p_payment_request_id: pr.id,
      p_booking_id: pr.booking.id,
      p_original_payable_paise: originalPayablePaise,
      p_gateway_order_id: null,
      p_reserve: false,
    });

    if (rpcErr || !isRecord(res)) {
      console.error("coupon-action: validate_or_reserve_coupon RPC error", { code: rpcErr?.code });
      return jsonResponse({ error: "Could not validate coupon right now." }, 503, origin);
    }
    if (res.ok !== true) {
      return jsonResponse({ error: String(res.error || "Coupon cannot be applied.") }, 422, origin);
    }

    const discountPaise = Number(res.discount_paise || 0);
    const finalPayablePaise = Number(res.final_payable_paise || originalPayablePaise);
    const finalTotalProjectPaise = originalTotalPaise > 0
      ? Math.max(finalPayablePaise, originalTotalPaise - discountPaise)
      : finalPayablePaise;

    return jsonResponse({
      ok: true,
      coupon_id: res.coupon_id,
      coupon_code: res.coupon_code,
      title: res.title,
      discount_type: res.discount_type,
      discount_percent: res.discount_percent,
      original_payable_paise: originalPayablePaise,
      discount_paise: discountPaise,
      final_payable_paise: finalPayablePaise,
      original_total_project_paise: originalTotalPaise,
      final_total_project_paise: finalTotalProjectPaise,
      remaining_after_paise: Math.max(0, Number(pr.remaining_balance_paise ?? 0)),
      summary_text: `${res.coupon_code} applied: ${formatInrFromPaise(discountPaise)} off`,
    }, 200, origin);
  }

  // ---------------------------------------------------------------------------
  // Admin-only Coupon Management Actions
  // ---------------------------------------------------------------------------
  if (!isAdmin) {
    return jsonResponse({ error: "Administrator access required." }, 403, origin);
  }

  if (input.action === "list_coupons") {
    const [{ data: coupons, error: cErr }, { data: assignments }, { data: redemptions }] = await Promise.all([
      adminClient.from("coupons").select("*").order("created_at", { ascending: false }).limit(200),
      adminClient.from("coupon_assignments").select("id, coupon_id, client_id, target_email, created_at"),
      adminClient
        .from("coupon_redemptions")
        .select("id, coupon_id, client_id, client_email, status, discount_paise, final_payable_paise, gateway_order_id, created_at, applied_at")
        .order("created_at", { ascending: false })
        .limit(500),
    ]);

    if (cErr) {
      return jsonResponse({ error: "Could not load coupons." }, 503, origin);
    }

    const assignMap = new Map<string, Array<Record<string, unknown>>>();
    for (const a of assignments ?? []) {
      const list = assignMap.get(a.coupon_id) ?? [];
      list.push(a);
      assignMap.set(a.coupon_id, list);
    }

    const statsMap = new Map<string, { applied: number; reserved: number; total_discount_paise: number }>();
    for (const r of redemptions ?? []) {
      const cur = statsMap.get(r.coupon_id) ?? { applied: 0, reserved: 0, total_discount_paise: 0 };
      if (r.status === "applied") {
        cur.applied += 1;
        cur.total_discount_paise += Number(r.discount_paise || 0);
      } else if (r.status === "reserved") {
        cur.reserved += 1;
      }
      statsMap.set(r.coupon_id, cur);
    }

    const enriched = (coupons ?? []).map((c) => {
      const stats = statsMap.get(c.id) ?? { applied: 0, reserved: 0, total_discount_paise: 0 };
      return {
        ...c,
        assignments: assignMap.get(c.id) ?? [],
        applied_count: stats.applied,
        reserved_count: stats.reserved,
        total_discount_paise: stats.total_discount_paise,
      };
    });

    return jsonResponse({ ok: true, coupons: enriched, redemptions: redemptions ?? [] }, 200, origin);
  }

  if (input.action === "save_coupon") {
    const couponId = isUuid(input.id) ? input.id : null;
    const code = typeof input.code === "string" ? input.code.trim().toUpperCase() : "";
    const title = typeof input.title === "string" ? input.title.trim() : "";
    const description = typeof input.description === "string" ? input.description.trim().slice(0, 500) : "";
    const visibility = input.visibility === "private" ? "private" : "public";
    const discountType = input.discount_type === "fixed" ? "fixed" : (input.discount_type === "percentage" ? "percentage" : "");

    if (!CODE_REGEX.test(code)) {
      return jsonResponse({ error: "Coupon code must be 3-40 uppercase letters, digits, '-' or '_'." }, 400, origin);
    }
    if (title.length < 2 || title.length > 120) {
      return jsonResponse({ error: "Coupon title must be 2-120 characters." }, 400, origin);
    }
    if (!discountType) {
      return jsonResponse({ error: "Choose percentage or fixed discount type." }, 400, origin);
    }

    let discountPercent: number | null = null;
    let discountAmountPaise: number | null = null;

    if (discountType === "percentage") {
      const pct = Number(input.discount_percent);
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
        return jsonResponse({ error: "Percentage discount must be between 0.01 and 100." }, 400, origin);
      }
      discountPercent = Number(pct.toFixed(2));
    } else {
      const amtPaise = Math.round(Number(input.discount_amount_paise));
      if (!Number.isInteger(amtPaise) || amtPaise < 100) {
        return jsonResponse({ error: "Fixed discount must be at least INR 1.00 (100 paise)." }, 400, origin);
      }
      discountAmountPaise = amtPaise;
    }

    let maxDiscountPaise: number | null = null;
    if (input.max_discount_paise !== null && input.max_discount_paise !== undefined && input.max_discount_paise !== "") {
      const cap = Math.round(Number(input.max_discount_paise));
      if (!Number.isInteger(cap) || cap < 100) {
        return jsonResponse({ error: "Maximum discount cap must be at least INR 1.00." }, 400, origin);
      }
      maxDiscountPaise = cap;
    }

    const minOrderPaise = input.min_order_paise === null || input.min_order_paise === undefined || input.min_order_paise === ""
      ? 0
      : Math.round(Number(input.min_order_paise));
    if (!Number.isInteger(minOrderPaise) || minOrderPaise < 0) {
      return jsonResponse({ error: "Minimum order amount cannot be negative." }, 400, origin);
    }

    const startsAt = typeof input.starts_at === "string" && input.starts_at.trim()
      ? new Date(input.starts_at.trim())
      : null;
    const expiresAt = typeof input.expires_at === "string" && input.expires_at.trim()
      ? new Date(input.expires_at.trim())
      : null;

    if ((startsAt && Number.isNaN(startsAt.getTime())) || (expiresAt && Number.isNaN(expiresAt.getTime()))) {
      return jsonResponse({ error: "Invalid coupon start or expiration date." }, 400, origin);
    }
    if (startsAt && expiresAt && expiresAt.getTime() <= startsAt.getTime()) {
      return jsonResponse({ error: "Coupon end date must be after start date." }, 400, origin);
    }

    let maxTotalUses: number | null = null;
    if (input.max_total_uses !== null && input.max_total_uses !== undefined && input.max_total_uses !== "") {
      const tot = Number(input.max_total_uses);
      if (!Number.isInteger(tot) || tot < 1) {
        return jsonResponse({ error: "Total usage limit must be at least 1." }, 400, origin);
      }
      maxTotalUses = tot;
    }

    const maxPerCustomer = input.max_uses_per_customer === null || input.max_uses_per_customer === undefined || input.max_uses_per_customer === ""
      ? 1
      : Number(input.max_uses_per_customer);
    if (!Number.isInteger(maxPerCustomer) || maxPerCustomer < 1) {
      return jsonResponse({ error: "Per-customer usage limit must be at least 1." }, 400, origin);
    }

    const isActive = input.is_active === undefined ? true : Boolean(input.is_active);

    const assignedClientIds: string[] = [];
    const assignedEmails: string[] = [];
    if (visibility === "private") {
      if (Array.isArray(input.client_ids)) {
        for (const cid of input.client_ids) {
          if (isUuid(cid) && !assignedClientIds.includes(cid)) assignedClientIds.push(cid);
        }
      }
      if (Array.isArray(input.target_emails)) {
        for (const rawEmail of input.target_emails) {
          if (typeof rawEmail !== "string") continue;
          const email = rawEmail.trim().toLowerCase();
          if (EMAIL_REGEX.test(email) && email.length <= 254 && !assignedEmails.includes(email)) {
            assignedEmails.push(email);
          }
        }
      }
      if (assignedClientIds.length === 0 && assignedEmails.length === 0) {
        return jsonResponse({ error: "Private coupons require at least one selected client or email address." }, 400, origin);
      }
    }

    // Dry-run discount sanity check
    const sanity = calculateCouponDiscountPaise({
      discountType,
      discountPercent,
      discountAmountPaise,
      maxDiscountPaise,
      minOrderPaise,
      originalPayablePaise: Math.max(minOrderPaise, discountAmountPaise ? discountAmountPaise + 100 : 10000),
    });
    if (!sanity.ok && discountType === "percentage") {
      return jsonResponse({ error: sanity.error }, 400, origin);
    }

    const payload = {
      code,
      title,
      description,
      visibility,
      discount_type: discountType,
      discount_percent: discountPercent,
      discount_amount_paise: discountAmountPaise,
      max_discount_paise: maxDiscountPaise,
      min_order_paise: minOrderPaise,
      starts_at: startsAt ? startsAt.toISOString() : null,
      expires_at: expiresAt ? expiresAt.toISOString() : null,
      max_total_uses: maxTotalUses,
      max_uses_per_customer: maxPerCustomer,
      is_active: isActive,
      ...(couponId ? {} : { created_by: auth.user.id }),
    };

    const { data: savedCoupon, error: saveErr } = couponId
      ? await adminClient.from("coupons").update(payload).eq("id", couponId).select("*").single()
      : await adminClient.from("coupons").insert(payload).select("*").single();

    if (saveErr || !savedCoupon) {
      if (saveErr?.code === "23505") {
        return jsonResponse({ error: `A coupon with code "${code}" already exists.` }, 409, origin);
      }
      return jsonResponse({ error: "Could not save coupon." }, 500, origin);
    }

    await adminClient.from("coupon_assignments").delete().eq("coupon_id", savedCoupon.id);
    if (visibility === "private") {
      const assignmentRows = [
        ...assignedClientIds.map((clientId) => ({ coupon_id: savedCoupon.id, client_id: clientId, target_email: null })),
        ...assignedEmails.map((email) => ({ coupon_id: savedCoupon.id, client_id: null, target_email: email })),
      ];
      if (assignmentRows.length > 0) {
        const { error: assignErr } = await adminClient.from("coupon_assignments").insert(assignmentRows);
        if (assignErr) {
          return jsonResponse({ error: "Coupon saved, but updating target assignments failed." }, 500, origin);
        }
      }
    }

    return jsonResponse({ ok: true, coupon: savedCoupon }, 200, origin);
  }

  if (input.action === "toggle_coupon") {
    if (!isUuid(input.id)) {
      return jsonResponse({ error: "A valid coupon id is required." }, 400, origin);
    }
    const nextActive = Boolean(input.is_active);
    const { data: updated, error: updErr } = await adminClient
      .from("coupons")
      .update({ is_active: nextActive })
      .eq("id", input.id)
      .select("*")
      .maybeSingle();
    if (updErr || !updated) {
      return jsonResponse({ error: "Could not update coupon status." }, 404, origin);
    }
    return jsonResponse({ ok: true, coupon: updated }, 200, origin);
  }

  if (input.action === "delete_coupon") {
    if (!isUuid(input.id)) {
      return jsonResponse({ error: "A valid coupon id is required." }, 400, origin);
    }
    const { count } = await adminClient
      .from("coupon_redemptions")
      .select("id", { count: "exact", head: true })
      .eq("coupon_id", input.id)
      .eq("status", "applied");
    if ((count ?? 0) > 0) {
      return jsonResponse({
        error: "Coupons already redeemed in completed payments cannot be deleted; deactivate instead.",
      }, 409, origin);
    }
    const { error: delErr } = await adminClient.from("coupons").delete().eq("id", input.id);
    if (delErr) {
      return jsonResponse({ error: "Could not delete coupon." }, 500, origin);
    }
    return jsonResponse({ ok: true }, 200, origin);
  }

  return jsonResponse({ error: "Unsupported coupon action." }, 400, origin);
});
