import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

export const ALLOWED_ORIGINS = new Set([
  "https://priyatamedits.in",
  "https://www.priyatamedits.in",
]);

export const SENDER = "Priyatam Edits <notifications@priyatamedits.in>";
export const ADMIN_EMAIL = "Priyatamkumar84@gmail.com";
export const SUPPORT_PHONE = "+91 62057 06883";
export const PORTAL_URL = "https://priyatamedits.in/dashboard.html";
export const PAYMENTS_PORTAL_URL = "https://priyatamedits.in/dashboard.html?view=payments";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export const CASHFREE_API_VERSION = "2025-01-01";

export function getCashfreeConfig():
  | { ok: true; env: "PRODUCTION" | "SANDBOX"; mode: "production" | "sandbox"; baseUrl: string; appId: string; secretKey: string }
  | { ok: false; reason: string } {
  const rawEnv = Deno.env.get("CASHFREE_ENV")?.trim().toUpperCase();
  const appId = Deno.env.get("CASHFREE_APP_ID")?.trim();
  const secretKey = Deno.env.get("CASHFREE_SECRET_KEY")?.trim();

  if (rawEnv !== "PRODUCTION" && rawEnv !== "SANDBOX") {
    return {
      ok: false,
      reason: "Cashfree gateway is misconfigured: CASHFREE_ENV must be PRODUCTION or SANDBOX.",
    };
  }
  if (!appId || !secretKey) {
    return {
      ok: false,
      reason: "Cashfree API credentials (CASHFREE_APP_ID / CASHFREE_SECRET_KEY) are missing on server.",
    };
  }
  const isProd = rawEnv === "PRODUCTION";
  return {
    ok: true,
    env: rawEnv,
    mode: isProd ? "production" : "sandbox",
    baseUrl: isProd ? "https://api.cashfree.com/pg" : "https://sandbox.cashfree.com/pg",
    appId,
    secretKey,
  };
}

export function paiseToInrAmount(paise: number): number {
  return Number((Math.round(paise) / 100).toFixed(2));
}

export function inrAmountToPaise(inrAmount: unknown): number {
  const n = Number(inrAmount);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
}

export function normalizeCashfreePhone(rawPhone: unknown): string {
  const digits = String(rawPhone ?? "").replace(/[^\d]/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return digits.slice(1);
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return digits;
  }
  return "9999999999";
}

export function sanitizeCashfreeCustomerName(rawName: unknown): string {
  const cleaned = String(rawName ?? "Client").replace(/[^\w\s.-]/g, " ").replace(/\s+/g, " ").trim();
  return (cleaned || "Client").slice(0, 80);
}

export function buildCashfreeOrderId(requestCode: string): string {
  const base = String(requestCode || "REQ").replace(/[^A-Za-z0-9]/g, "").slice(0, 20) || "REQ";
  const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase();
  return `PE_${base}_${Date.now().toString(36).toUpperCase()}_${rand}`.slice(0, 48);
}

export function clampNotificationText(value: string, maxLen: number): string {
  const cleaned = String(value || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "Update";
  if (cleaned.length <= maxLen) return cleaned;
  return maxLen > 1 ? `${cleaned.slice(0, maxLen - 1).trimEnd()}…` : cleaned.slice(0, maxLen);
}

export function calculateCouponDiscountPaise(params: {
  discountType: "percentage" | "fixed" | string;
  discountPercent?: number | null;
  discountAmountPaise?: number | null;
  maxDiscountPaise?: number | null;
  minOrderPaise?: number | null;
  originalPayablePaise: number;
}): { ok: true; discountPaise: number; finalPayablePaise: number } | { ok: false; error: string } {
  const payable = Number(params.originalPayablePaise || 0);
  if (!Number.isInteger(payable) || payable < 100) {
    return { ok: false, error: "Invalid payable amount." };
  }
  const minOrder = Math.max(0, Number(params.minOrderPaise || 0));
  if (payable < minOrder) {
    return {
      ok: false,
      error: `Minimum payable amount of ${formatInrFromPaise(minOrder)} required for this coupon.`,
    };
  }
  let rawDiscount = 0;
  if (params.discountType === "percentage") {
    const pct = Number(params.discountPercent || 0);
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
      return { ok: false, error: "Invalid coupon percentage." };
    }
    rawDiscount = Math.round((payable * pct) / 100);
  } else if (params.discountType === "fixed") {
    const amt = Number(params.discountAmountPaise || 0);
    if (!Number.isFinite(amt) || amt < 100) {
      return { ok: false, error: "Invalid fixed coupon amount." };
    }
    rawDiscount = Math.round(amt);
  } else {
    return { ok: false, error: "Unsupported coupon discount type." };
  }

  if (params.maxDiscountPaise !== null && params.maxDiscountPaise !== undefined) {
    const maxCap = Number(params.maxDiscountPaise);
    if (Number.isFinite(maxCap) && maxCap >= 100) {
      rawDiscount = Math.min(rawDiscount, Math.round(maxCap));
    }
  }

  // Cashfree requires >= 100 paise (INR 1.00) minimum gateway charge
  const discountPaise = Math.max(0, Math.min(rawDiscount, payable - 100));
  if (discountPaise <= 0) {
    return { ok: false, error: "Coupon discount cannot reduce payable amount below INR 1.00." };
  }

  return {
    ok: true,
    discountPaise,
    finalPayablePaise: payable - discountPaise,
  };
}

export async function finalizeCapturedCouponAndPaymentRequest(params: {
  adminClient: SupabaseClient;
  paymentRow: Record<string, unknown>;
  pr: Record<string, unknown> | null;
}): Promise<{ effectiveTotalProjectPaise: number | null; discountPaise: number }> {
  const { adminClient, paymentRow, pr } = params;
  const gatewayOrderId = typeof paymentRow.gateway_order_id === "string" ? paymentRow.gateway_order_id : null;
  if (gatewayOrderId && paymentRow.coupon_id) {
    await adminClient.rpc("confirm_coupon_redemption", {
      p_gateway_order_id: gatewayOrderId,
      p_booking_payment_id: String(paymentRow.id),
    });
  }

  const discountPaise = Math.max(0, Number(paymentRow.discount_paise || 0));
  const amountPaidNow = Math.max(0, Number(paymentRow.amount_paise || 0));
  const origPayable = Number(
    pr?.original_payable_amount_paise ?? pr?.payable_amount_paise ?? paymentRow.original_amount_paise ?? amountPaidNow,
  );
  const origTotal = Number(
    pr?.original_total_project_paise ?? pr?.total_project_paise ?? paymentRow.total_project_paise ?? 0,
  );
  const effectiveTotalProjectPaise = discountPaise > 0 && origTotal > 0
    ? Math.max(amountPaidNow, origTotal - discountPaise)
    : (pr?.total_project_paise ? Number(pr.total_project_paise) : (origTotal > 0 ? origTotal : null));

  if (pr?.id) {
    const nextRemaining = Math.max(0, Number(pr.remaining_balance_paise ?? 0));
    const prUpdate: Record<string, unknown> = {
      status: "paid",
      client_decision: "accepted",
    };
    if (discountPaise > 0 && paymentRow.coupon_id) {
      prUpdate.coupon_id = paymentRow.coupon_id;
      prUpdate.coupon_code = paymentRow.coupon_code ?? null;
      prUpdate.discount_paise = discountPaise;
      prUpdate.original_payable_amount_paise = origPayable;
      prUpdate.original_total_project_paise = origTotal > 0 ? origTotal : origPayable;
      prUpdate.payable_amount_paise = amountPaidNow;
      if (effectiveTotalProjectPaise && effectiveTotalProjectPaise >= amountPaidNow) {
        prUpdate.total_project_paise = effectiveTotalProjectPaise;
      }
      prUpdate.remaining_balance_paise = nextRemaining;
    }
    await adminClient
      .from("payment_requests")
      .update(prUpdate)
      .eq("id", String(pr.id));
  }

  return { effectiveTotalProjectPaise, discountPaise };
}

export function formatInrFromPaise(paise: number | null | undefined): string {
  const safePaise = Number.isFinite(Number(paise)) ? Math.max(0, Math.round(Number(paise))) : 0;
  const rupees = safePaise / 100;
  return `INR ${rupees.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatDateTimeIst(isoOrNull?: string | null): string {
  const dt = isoOrNull ? new Date(isoOrNull) : new Date();
  if (Number.isNaN(dt.getTime())) return new Date().toISOString();
  try {
    return `${dt.toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    })} IST`;
  } catch {
    return dt.toISOString();
  }
}

export function paymentTypeLabel(type: string | null | undefined, percentage?: number | null): string {
  if (type === "advance") {
    return percentage ? `Advance Payment (${Number(percentage)}%)` : "Advance Payment";
  }
  if (type === "balance") return "Remaining Balance Payment";
  return "Full Payment";
}

export function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

export function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  origin: string | null,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(origin),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export function handleCorsPreflightOrReject(req: Request, requireOrigin = false): Response | null {
  const origin = req.headers.get("origin");
  if ((requireOrigin && !origin) || (origin && !ALLOWED_ORIGINS.has(origin))) {
    return jsonResponse({ error: "Origin not allowed." }, 403, origin);
  }
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...corsHeaders(origin),
        "Access-Control-Max-Age": "86400",
      },
    });
  }
  return null;
}

export async function readBoundedJson(req: Request, maxBytes = 16384): Promise<
  | { ok: true; raw: string; value: unknown }
  | { ok: false; status: 400 | 413 }
> {
  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, status: 413 };
  }
  const raw = await req.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) {
    return { ok: false, status: 413 };
  }
  try {
    return { ok: true, raw, value: JSON.parse(raw) };
  } catch {
    return { ok: false, status: 400 };
  }
}

export async function verifyAuthenticatedUser(
  req: Request,
  supabaseUrl: string,
  publicKey: string,
): Promise<{ ok: true; user: { id: string; email?: string | null } } | { ok: false; status: 401 }> {
  const authHeader = req.headers.get("authorization");
  const match = authHeader?.match(/^Bearer\s+([^\s]+)$/i);
  if (!match || match[1].length > 8192) {
    return { ok: false, status: 401 };
  }
  const token = match[1];
  const authClient = createClient(supabaseUrl, publicKey, {
    auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
  });
  const [{ data: userData, error: userErr }, { data: claimData, error: claimErr }] = await Promise.all([
    authClient.auth.getUser(token),
    authClient.auth.getClaims(token),
  ]);
  const claimSub = (claimData?.claims as Record<string, unknown> | undefined)?.sub;
  if (userErr || claimErr || !userData?.user || userData.user.id !== claimSub) {
    return { ok: false, status: 401 };
  }
  return { ok: true, user: userData.user };
}

export function createAdminClient(supabaseUrl: string, serviceRoleKey: string): SupabaseClient {
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
  });
}

export async function requireActiveProfile(
  adminClient: SupabaseClient,
  userId: string,
): Promise<
  | { ok: true; profile: { id: string; role: string; account_status: string; full_name?: string | null; email?: string | null } }
  | { ok: false; status: 403; error: string }
> {
  const { data: profile, error } = await adminClient
    .from("profiles")
    .select("id, role, account_status, full_name, email")
    .eq("id", userId)
    .maybeSingle();

  if (error || !profile) {
    return { ok: false, status: 403, error: "Verified account profile is required." };
  }
  if (profile.account_status !== "active") {
    return {
      ok: false,
      status: 403,
      error: profile.account_status === "deleted"
        ? "This account has been deleted."
        : "Your account is currently blocked by studio administration. Contact Priyatamkumar84@gmail.com for assistance.",
    };
  }
  return { ok: true, profile };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return bytesToHex(new Uint8Array(digest));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

export async function hmacSha256Base64(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
  let binary = "";
  for (const byte of sig) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length || a.length === 0) {
    return false;
  }
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  let diff = 0;
  for (let i = 0; i < aBytes.length; i += 1) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

export async function callCashfreeApi(
  config: { baseUrl: string; appId: string; secretKey: string },
  method: "GET" | "POST",
  path: string,
  payload?: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const response = await fetch(`${config.baseUrl}${path}`, {
    method,
    headers: {
      "Accept": "application/json",
      "x-api-version": CASHFREE_API_VERSION,
      "x-client-id": config.appId,
      "x-client-secret": config.secretKey,
      ...(payload ? { "Content-Type": "application/json" } : {}),
      ...(extraHeaders ?? {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { ok: response.ok, status: response.status, data };
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    const map: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return map[ch];
  });
}

async function sendResendEmail(params: {
  resendApiKey: string;
  toEmail: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{ ok: boolean; resendId?: string; status?: number }> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${params.resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: SENDER,
      to: [params.toEmail],
      subject: params.subject,
      text: params.text,
      html: params.html,
    }),
  });
  let resendId: string | undefined;
  try {
    const body = await res.json();
    if (isRecord(body) && typeof body.id === "string") {
      resendId = body.id;
    }
  } catch {
    resendId = undefined;
  }
  if (!res.ok) {
    return { ok: false, status: res.status };
  }
  return { ok: true, resendId };
}

export async function sendIdempotentEmail(params: {
  adminClient: SupabaseClient;
  resendApiKey: string | undefined;
  eventKey: string;
  eventType: string;
  toEmail: string;
  subject: string;
  heading: string;
  summaryLines: string[];
  bookingCode?: string;
  ctaUrl?: string;
  ctaLabel?: string;
}): Promise<{ sent: boolean; resendId?: string; skipped?: string }> {
  if (!params.resendApiKey) {
    return { sent: false, skipped: "missing_resend_key" };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(params.toEmail)) {
    return { sent: false, skipped: "invalid_recipient" };
  }

  const payloadHash = await sha256Hex(`${params.eventKey}:${params.toEmail}:${params.subject}`);
  const { data: claimed, error: claimErr } = await params.adminClient.rpc("claim_payment_event", {
    p_event_key: params.eventKey,
    p_event_type: params.eventType,
    p_payload_hash: payloadHash,
  });
  if (claimErr || claimed !== true) {
    return { sent: false, skipped: "duplicate_or_claim_failed" };
  }

  const textBody = [
    params.heading,
    params.bookingCode ? `Booking ID: ${params.bookingCode}` : "",
    ...params.summaryLines,
    params.ctaUrl ? `${params.ctaLabel || "Open Portal"}: ${params.ctaUrl}` : "",
    `Support: ${ADMIN_EMAIL} | ${SUPPORT_PHONE}`,
  ].filter(Boolean).join("\n\n");

  const listItems = params.summaryLines
    .map((line) => `<p style="margin:0 0 10px;color:#D0D5D8;font-size:14px;line-height:1.6;">${escapeHtml(line)}</p>`)
    .join("");

  const htmlBody = `
  <div style="background:#101820;padding:28px 16px;font-family:Arial,sans-serif;color:#D0D5D8;">
    <div style="max-width:580px;margin:0 auto;background:#192630;border:1px solid rgba(198,166,107,0.3);border-radius:14px;padding:28px;">
      <p style="margin:0 0 8px;color:#C6A66B;font-size:11px;font-weight:700;letter-spacing:0.16em;">PRIYATAM EDITS</p>
      <h1 style="margin:0 0 16px;color:#F4F0E8;font-size:22px;line-height:1.3;">${escapeHtml(params.heading)}</h1>
      ${params.bookingCode ? `<p style="margin:0 0 16px;color:#C6A66B;font-size:13px;font-weight:700;">Booking ID: ${escapeHtml(params.bookingCode)}</p>` : ""}
      ${listItems}
      ${params.ctaUrl ? `<p style="margin:22px 0 0;"><a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;padding:11px 20px;border-radius:999px;background:#C6A66B;color:#101820;font-weight:700;font-size:13px;text-decoration:none;">${escapeHtml(params.ctaLabel || "Open Client Dashboard")}</a></p>` : ""}
      <hr style="border:none;border-top:1px solid rgba(198,166,107,0.18);margin:24px 0 14px;" />
      <p style="margin:0;color:#84919A;font-size:12px;">Priyatam Edits &middot; ${escapeHtml(ADMIN_EMAIL)} &middot; ${escapeHtml(SUPPORT_PHONE)}</p>
    </div>
  </div>`;

  const result = await sendResendEmail({
    resendApiKey: params.resendApiKey,
    toEmail: params.toEmail,
    subject: params.subject,
    text: textBody,
    html: htmlBody,
  });

  if (!result.ok) {
    console.error("Resend email failed", { status: result.status, eventType: params.eventType });
    return { sent: false, skipped: `resend_${result.status ?? "err"}` };
  }
  return { sent: true, resendId: result.resendId };
}

export async function recalculateBookingPaymentTotals(
  adminClient: SupabaseClient,
  bookingId: string,
  explicitTotalPaise?: number | null,
  paymentRequestId?: string | null,
): Promise<{
  totalQuotedPaise: number;
  amountPaidPaise: number;
  remainingPaise: number;
  paymentStatus: string;
  orderStatus: string;
  paymentStatusChanged: boolean;
  projectId: string | null;
}> {
  const [{ data: booking }, { data: payments }, { data: openRequests }] = await Promise.all([
    adminClient.from("bookings").select("*").eq("id", bookingId).single(),
    adminClient.from("booking_payments").select("*").eq("booking_id", bookingId),
    adminClient
      .from("payment_requests")
      .select("id, status, total_project_paise, expires_at, created_at")
      .eq("booking_id", bookingId)
      .in("status", ["sent", "accepted"])
      .order("created_at", { ascending: false }),
  ]);

  const paymentRows = Array.isArray(payments) ? payments : [];

  let netPaidPaise = 0;
  let couponDiscountPaise = 0;
  let hasCapturedOrPartial = false;
  let hasPartialRefund = false;
  let hasFullRefund = false;
  let hasFailed = false;

  for (const row of paymentRows) {
    const refunded = isRecord(row.raw_metadata) && Number.isFinite(Number(row.raw_metadata.refunded_paise))
      ? Math.max(0, Math.round(Number(row.raw_metadata.refunded_paise)))
      : 0;
    const rowDiscount = Number.isFinite(Number(row.discount_paise))
      ? Math.max(0, Math.round(Number(row.discount_paise)))
      : 0;
    if (row.status === "captured") {
      netPaidPaise += Math.max(0, Number(row.amount_paise || 0) - refunded);
      couponDiscountPaise += rowDiscount;
      hasCapturedOrPartial = true;
    } else if (row.status === "partially_refunded") {
      netPaidPaise += Math.max(0, Number(row.amount_paise || 0) - refunded);
      couponDiscountPaise += rowDiscount;
      hasCapturedOrPartial = true;
      hasPartialRefund = true;
    } else if (row.status === "refunded") {
      hasFullRefund = true;
    } else if (row.status === "failed") {
      hasFailed = true;
    }
  }

  // Allow authorized Admin quotation revisions downward (while never going below net amount already paid).
  const latestOpenTotal = Array.isArray(openRequests) && openRequests.length > 0
    ? Number(openRequests[0].total_project_paise || 0)
    : 0;
  const candidateTotal = Number(explicitTotalPaise || 0) > 0
    ? Number(explicitTotalPaise)
    : (latestOpenTotal > 0 ? latestOpenTotal : Number(booking?.total_quoted_paise || 0));
  const latestTotal = candidateTotal > 0
    ? Math.max(candidateTotal, netPaidPaise)
    : netPaidPaise;

  const remainingPaise = Math.max(0, latestTotal - netPaidPaise);
  const nowMs = Date.now();
  const hasActiveRequest = (openRequests ?? []).some((reqRow) =>
    !reqRow.expires_at || new Date(reqRow.expires_at).getTime() > nowMs
  );

  let nextPaymentStatus = String(booking?.payment_status || "quote_pending");
  if (hasFullRefund && netPaidPaise <= 0 && !hasCapturedOrPartial) {
    nextPaymentStatus = "refunded";
  } else if (hasPartialRefund || (hasFullRefund && netPaidPaise > 0)) {
    nextPaymentStatus = "partially_refunded";
  } else if (latestTotal > 0 && netPaidPaise >= latestTotal) {
    nextPaymentStatus = "paid";
  } else if (netPaidPaise > 0) {
    nextPaymentStatus = "partial_paid";
  } else if (hasActiveRequest) {
    nextPaymentStatus = "payment_requested";
  } else if (hasFailed) {
    nextPaymentStatus = "failed";
  } else {
    nextPaymentStatus = "quote_pending";
  }

  let nextOrderStatus = String(booking?.order_status || "quote_requested");
  if (netPaidPaise > 0 && (nextOrderStatus === "quote_requested" || nextOrderStatus === "pending_payment")) {
    nextOrderStatus = "payment_received";
  } else if (nextPaymentStatus === "refunded") {
    nextOrderStatus = "refunded";
  }

  const prevStatus = String(booking?.payment_status || "");
  await adminClient
    .from("bookings")
    .update({
      total_quoted_paise: latestTotal > 0 ? latestTotal : null,
      amount_paid_paise: netPaidPaise,
      coupon_discount_paise: couponDiscountPaise,
      payment_status: nextPaymentStatus,
      order_status: nextOrderStatus,
    })
    .eq("id", bookingId);

  let ensuredProjectId: string | null = typeof booking?.project_id === "string" ? booking.project_id : null;
  if (netPaidPaise > 0 && ["paid", "partial_paid", "partially_refunded"].includes(nextPaymentStatus)) {
    const { data: rpcProjectId, error: rpcErr } = await adminClient.rpc("ensure_project_for_paid_booking", {
      p_booking_id: bookingId,
      p_payment_request_id: paymentRequestId ?? null,
    });
    if (!rpcErr && typeof rpcProjectId === "string" && rpcProjectId) {
      ensuredProjectId = rpcProjectId;
    } else if (!ensuredProjectId && booking) {
      // Idempotent JS fallback if migration RPC is not yet active or returned null
      const { data: existingByBooking } = await adminClient
        .from("projects")
        .select("id")
        .eq("source_booking_id", bookingId)
        .maybeSingle();
      if (existingByBooking?.id) {
        ensuredProjectId = existingByBooking.id;
      } else {
        const title = String(booking.project_title || booking.service_type || "Editing Project").trim().slice(0, 160) || "Editing Project";
        const { data: insertedProj, error: projInsertErr } = await adminClient
          .from("projects")
          .insert({
            client_id: booking.client_id,
            title,
            description: String(booking.project_description || ""),
            service_type: booking.service_type || "Custom Editing",
            status: nextOrderStatus === "completed" ? "completed" : "in_progress",
            progress: nextOrderStatus === "completed" ? 100 : 10,
            due_date: booking.expected_delivery_date || booking.preferred_deadline || null,
            source_service_request_id: booking.service_request_id ?? null,
            source_booking_id: bookingId,
            source_payment_request_id: paymentRequestId ?? null,
          })
          .select("id")
          .single();
        if (projInsertErr?.code === "23505") {
          const { data: racedProj } = await adminClient
            .from("projects")
            .select("id")
            .eq("source_booking_id", bookingId)
            .maybeSingle();
          ensuredProjectId = racedProj?.id ?? null;
        } else if (!projInsertErr && insertedProj?.id) {
          ensuredProjectId = insertedProj.id;
        }
      }
      if (ensuredProjectId) {
        await adminClient
          .from("bookings")
          .update({ project_id: ensuredProjectId })
          .eq("id", bookingId)
          .is("project_id", null);
      }
    }
  }

  return {
    totalQuotedPaise: latestTotal,
    amountPaidPaise: netPaidPaise,
    remainingPaise,
    paymentStatus: nextPaymentStatus,
    orderStatus: nextOrderStatus,
    paymentStatusChanged: prevStatus !== nextPaymentStatus,
    projectId: ensuredProjectId,
  };
}

export function buildPaymentRequestEmail(params: {
  clientName: string;
  bookingCode: string;
  requestCode: string;
  projectTitle: string;
  serviceType: string;
  paymentType: string;
  advancePercentage?: number | null;
  totalProjectPaise: number;
  payableAmountPaise: number;
  remainingBalancePaise: number;
  instructions?: string | null;
  expiresAtIso: string;
  requestId: string;
}) {
  const payUrl = `${PAYMENTS_PORTAL_URL}&pay_request=${encodeURIComponent(params.requestId)}`;
  const typeText = paymentTypeLabel(params.paymentType, params.advancePercentage);
  const expiresLabel = formatDateTimeIst(params.expiresAtIso);
  const totalFormatted = formatInrFromPaise(params.totalProjectPaise);
  const payableFormatted = formatInrFromPaise(params.payableAmountPaise);
  const remainingFormatted = formatInrFromPaise(params.remainingBalancePaise);
  const subject = `Payment Request (${params.requestCode}) — ${params.projectTitle}`;

  const text = [
    `Hello ${params.clientName},`,
    `Priyatam Edits has prepared your custom project quotation for "${params.projectTitle}" (${params.serviceType}).`,
    `Booking ID: ${params.bookingCode}`,
    `Quotation Ref: ${params.requestCode}`,
    `Payment Type: ${typeText}`,
    `Total Project Quotation: ${totalFormatted}`,
    `Amount Payable Now: ${payableFormatted}`,
    `Remaining Balance After Payment: ${remainingFormatted}`,
    `Valid Until: ${expiresLabel}`,
    params.instructions ? `Studio Instructions: ${params.instructions}` : "",
    `Review & Pay Securely: ${payUrl}`,
    `Support: ${ADMIN_EMAIL} | ${SUPPORT_PHONE}`,
  ].filter(Boolean).join("\n\n");

  const html = `
  <div style="background:#101820;padding:28px 16px;font-family:Arial,sans-serif;color:#D0D5D8;">
    <div style="max-width:600px;margin:0 auto;background:#192630;border:1px solid rgba(198,166,107,0.32);border-radius:16px;padding:28px;">
      <p style="margin:0 0 8px;color:#C6A66B;font-size:11px;font-weight:700;letter-spacing:0.16em;">PRIYATAM EDITS &middot; CUSTOM QUOTATION</p>
      <h1 style="margin:0 0 10px;color:#F4F0E8;font-size:22px;line-height:1.3;">Your project quotation is ready</h1>
      <p style="margin:0 0 20px;color:#AAB4BC;font-size:14px;line-height:1.6;">Hello ${escapeHtml(params.clientName)}, review your custom pricing breakdown below and proceed to secure online checkout.</p>
      <div style="background:#243746;border:1px solid rgba(198,166,107,0.22);border-radius:12px;padding:18px;margin-bottom:20px;">
        <table style="width:100%;border-collapse:collapse;font-size:13.5px;">
          <tr><td style="padding:6px 0;color:#AAB4BC;">Project</td><td style="padding:6px 0;color:#F4F0E8;font-weight:700;text-align:right;">${escapeHtml(params.projectTitle)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">Booking ID</td><td style="padding:6px 0;color:#F4F0E8;text-align:right;">${escapeHtml(params.bookingCode)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">Quotation Ref</td><td style="padding:6px 0;color:#C6A66B;font-weight:700;text-align:right;">${escapeHtml(params.requestCode)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">Payment Type</td><td style="padding:6px 0;color:#F4F0E8;text-align:right;">${escapeHtml(typeText)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">Total Project Quotation</td><td style="padding:6px 0;color:#F4F0E8;text-align:right;">${escapeHtml(totalFormatted)}</td></tr>
          <tr><td style="padding:8px 0;color:#C6A66B;font-weight:700;border-top:1px solid rgba(198,166,107,0.18);">Amount Payable Now</td><td style="padding:8px 0;color:#C6A66B;font-weight:700;font-size:16px;text-align:right;border-top:1px solid rgba(198,166,107,0.18);">${escapeHtml(payableFormatted)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">Remaining Balance After Payment</td><td style="padding:6px 0;color:#F4F0E8;text-align:right;">${escapeHtml(remainingFormatted)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">Valid Until</td><td style="padding:6px 0;color:#D0D5D8;text-align:right;">${escapeHtml(expiresLabel)}</td></tr>
        </table>
      </div>
      ${params.instructions ? `<div style="background:#101820;border-left:3px solid #C6A66B;border-radius:8px;padding:12px 14px;margin-bottom:20px;"><p style="margin:0 0 4px;color:#C6A66B;font-size:11px;font-weight:700;letter-spacing:0.1em;">STUDIO INSTRUCTIONS</p><p style="margin:0;color:#D0D5D8;font-size:13.5px;line-height:1.55;">${escapeHtml(params.instructions)}</p></div>` : ""}
      <p style="margin:0 0 14px;"><a href="${escapeHtml(payUrl)}" style="display:inline-block;padding:12px 24px;border-radius:999px;background:#C6A66B;color:#101820;font-weight:700;font-size:14px;text-decoration:none;">Pay Now</a></p>
      <p style="margin:0;color:#84919A;font-size:12px;line-height:1.55;">Only your authenticated Priyatam Edits client account can view and pay this quotation. Need help? Write to ${escapeHtml(ADMIN_EMAIL)} or WhatsApp ${escapeHtml(SUPPORT_PHONE)}.</p>
    </div>
  </div>`;

  return { subject, text, html, payUrl };
}

export async function sendAutomaticPaymentReceipt(params: {
  adminClient: SupabaseClient;
  resendApiKey: string | undefined;
  booking: Record<string, unknown>;
  paymentRow: Record<string, unknown>;
  paymentRequest?: Record<string, unknown> | null;
  amountPaidNowPaise: number;
  totalProjectPaise: number;
  remainingBalancePaise: number;
  gatewayPaymentId: string;
  gatewayOrderId: string;
  paymentGateway?: string | null;
  paymentMethod?: string | null;
  paidAtIso?: string | null;
  paymentStatusChanged?: boolean;
  forceResend?: boolean;
}): Promise<{ receiptStatus: "sent" | "failed" | "skipped"; resendId?: string }> {
  const bookingCode = String(params.booking.booking_code || "");
  const clientId = String(params.booking.client_id || "");
  const clientName = String(params.booking.client_name || "Client");
  const clientEmail = String(params.booking.client_email || "");
  const projectTitle = String(params.booking.project_title || "Editing Project");
  const paymentRowId = String(params.paymentRow.id);
  const requestCode = typeof params.paymentRequest?.request_code === "string"
    ? params.paymentRequest.request_code
    : bookingCode;
  const gatewayLabel = params.paymentGateway === "razorpay"
    ? "Razorpay"
    : params.paymentGateway === "manual"
      ? "Manual Payment"
      : params.paymentGateway === "legacy_unknown"
        ? "Payment Gateway"
        : "Cashfree";

  if (!params.forceResend) {
    if (params.paymentRow.receipt_email_status === "sent") {
      return { receiptStatus: "skipped" };
    }
    const claimKey = `receipt:${params.gatewayPaymentId}`;
    const { data: claimed, error: claimErr } = await params.adminClient.rpc("claim_payment_event", {
      p_event_key: claimKey,
      p_event_type: "payment_receipt_email",
      p_payload_hash: await sha256Hex(`${claimKey}:${params.gatewayOrderId}:${params.amountPaidNowPaise}`),
    });
    if (claimErr || claimed !== true) {
      return { receiptStatus: "skipped" };
    }
  }

  // Ensure sequential/subsequent payments also produce an in-portal confirmation notification without duplicating status-change triggers.
  if (params.paymentStatusChanged === false && clientId) {
    const { data: notifClaimed } = await params.adminClient.rpc("claim_payment_event", {
      p_event_key: `inapp_receipt:${params.gatewayPaymentId}`,
      p_event_type: "inapp_payment_notification",
      p_payload_hash: await sha256Hex(`inapp:${params.gatewayPaymentId}`),
    });
    if (notifClaimed === true) {
      await Promise.all([
        params.adminClient.from("notifications").insert({
          recipient_id: clientId,
          title: clampNotificationText(`Payment received (${bookingCode})`, 160),
          body: clampNotificationText(
            `${formatInrFromPaise(params.amountPaidNowPaise)} verified for "${projectTitle}". Remaining balance: ${formatInrFromPaise(params.remainingBalancePaise)}. Receipt emailed.`,
            1000,
          ),
        }),
      ]);
    }
  }

  if (!params.resendApiKey || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) {
    await params.adminClient
      .from("booking_payments")
      .update({ receipt_email_status: "failed" })
      .eq("id", paymentRowId);
    return { receiptStatus: "failed" };
  }

  const paidWhen = formatDateTimeIst(params.paidAtIso);
  const amountText = formatInrFromPaise(params.amountPaidNowPaise);
  const totalText = formatInrFromPaise(params.totalProjectPaise);
  const remainingText = formatInrFromPaise(params.remainingBalancePaise);
  const couponCode = typeof params.paymentRow.coupon_code === "string" && params.paymentRow.coupon_code.trim()
    ? params.paymentRow.coupon_code.trim()
    : (typeof params.paymentRequest?.coupon_code === "string" ? params.paymentRequest.coupon_code.trim() : "");
  const discountPaise = Math.max(
    0,
    Number(params.paymentRow.discount_paise ?? params.paymentRequest?.discount_paise ?? 0),
  );
  const originalAmountPaise = Number(
    params.paymentRow.original_amount_paise ?? params.paymentRequest?.original_payable_amount_paise ?? 0,
  );
  const hasDiscount = discountPaise > 0 && Boolean(couponCode);
  const verifiedMethod = typeof params.paymentMethod === "string" && params.paymentMethod.trim()
    ? params.paymentMethod.trim().toUpperCase()
    : null;

  const subject = `Payment Receipt — ${bookingCode} (${amountText})`;
  const textLines = [
    `PRIYATAM EDITS — OFFICIAL PAYMENT RECEIPT`,
    `Customer Name: ${clientName}`,
    `Project Name: ${projectTitle}`,
    `Booking ID: ${bookingCode}`,
    `Payment Status: Captured / Verified`,
    hasDiscount && originalAmountPaise > 0 ? `Original Amount: ${formatInrFromPaise(originalAmountPaise)}` : "",
    hasDiscount ? `Coupon Applied (${couponCode}): -${formatInrFromPaise(discountPaise)}` : "",
    `Amount Paid: ${amountText}`,
    `Total Project Amount: ${totalText}`,
    `Remaining Balance: ${remainingText}`,
    `Currency: INR`,
    `Transaction Reference: ${requestCode}`,
    `${gatewayLabel} Payment ID: ${params.gatewayPaymentId}`,
    `${gatewayLabel} Order ID: ${params.gatewayOrderId}`,
    `Payment Date & Time: ${paidWhen}`,
    verifiedMethod ? `Payment Method: ${verifiedMethod}` : "",
    `Dashboard & Printable Receipt: ${PAYMENTS_PORTAL_URL}`,
    `Support: ${ADMIN_EMAIL} | ${SUPPORT_PHONE}`,
  ].filter(Boolean);

  const methodRowHtml = verifiedMethod
    ? `<tr><td style="padding:6px 0;color:#AAB4BC;">Payment Method</td><td style="padding:6px 0;color:#F4F0E8;text-align:right;">${escapeHtml(verifiedMethod)}</td></tr>`
    : "";
  const couponRowsHtml = hasDiscount
    ? `${originalAmountPaise > 0 ? `<tr><td style="padding:6px 0;color:#AAB4BC;">Original Amount</td><td style="padding:6px 0;color:#D0D5D8;text-align:right;">${escapeHtml(formatInrFromPaise(originalAmountPaise))}</td></tr>` : ""}<tr><td style="padding:6px 0;color:#AAB4BC;">Coupon Discount (${escapeHtml(couponCode)})</td><td style="padding:6px 0;color:#9CE0A9;font-weight:700;text-align:right;">-${escapeHtml(formatInrFromPaise(discountPaise))}</td></tr>`
    : "";

  const html = `
  <div style="background:#101820;padding:28px 16px;font-family:Arial,sans-serif;color:#D0D5D8;">
    <div style="max-width:600px;margin:0 auto;background:#192630;border:1px solid rgba(198,166,107,0.34);border-radius:16px;padding:28px;">
      <p style="margin:0 0 8px;color:#C6A66B;font-size:11px;font-weight:700;letter-spacing:0.16em;">PRIYATAM EDITS &middot; PAYMENT RECEIPT</p>
      <h1 style="margin:0 0 8px;color:#F4F0E8;font-size:22px;line-height:1.3;">Payment Received &mdash; Thank You</h1>
      <p style="margin:0 0 20px;color:#AAB4BC;font-size:13.5px;line-height:1.55;">This automated receipt confirms your verified ${escapeHtml(gatewayLabel)} transaction for ${escapeHtml(projectTitle)}.</p>
      <div style="background:#243746;border:1px solid rgba(198,166,107,0.22);border-radius:12px;padding:18px;margin-bottom:20px;">
        <table style="width:100%;border-collapse:collapse;font-size:13.5px;">
          <tr><td style="padding:6px 0;color:#AAB4BC;">Customer Name</td><td style="padding:6px 0;color:#F4F0E8;font-weight:700;text-align:right;">${escapeHtml(clientName)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">Project Name</td><td style="padding:6px 0;color:#F4F0E8;text-align:right;">${escapeHtml(projectTitle)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">Booking ID</td><td style="padding:6px 0;color:#F4F0E8;text-align:right;">${escapeHtml(bookingCode)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">Transaction Reference</td><td style="padding:6px 0;color:#C6A66B;text-align:right;">${escapeHtml(requestCode)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">Payment Status</td><td style="padding:6px 0;color:#9CE0A9;font-weight:700;text-align:right;">CAPTURED (PAID)</td></tr>
          ${couponRowsHtml}
          <tr><td style="padding:8px 0;color:#C6A66B;font-weight:700;border-top:1px solid rgba(198,166,107,0.18);">Amount Paid</td><td style="padding:8px 0;color:#C6A66B;font-weight:700;font-size:16px;text-align:right;border-top:1px solid rgba(198,166,107,0.18);">${escapeHtml(amountText)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">Total Project Amount</td><td style="padding:6px 0;color:#F4F0E8;text-align:right;">${escapeHtml(totalText)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">Remaining Balance</td><td style="padding:6px 0;color:#F4F0E8;text-align:right;">${escapeHtml(remainingText)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">Currency</td><td style="padding:6px 0;color:#F4F0E8;text-align:right;">INR</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">${escapeHtml(gatewayLabel)} Payment ID</td><td style="padding:6px 0;color:#D0D5D8;font-family:monospace;text-align:right;">${escapeHtml(params.gatewayPaymentId)}</td></tr>
          <tr><td style="padding:6px 0;color:#AAB4BC;">${escapeHtml(gatewayLabel)} Order ID</td><td style="padding:6px 0;color:#D0D5D8;font-family:monospace;text-align:right;">${escapeHtml(params.gatewayOrderId)}</td></tr>
          ${methodRowHtml}
          <tr><td style="padding:6px 0;color:#AAB4BC;">Payment Date &amp; Time</td><td style="padding:6px 0;color:#D0D5D8;text-align:right;">${escapeHtml(paidWhen)}</td></tr>
        </table>
      </div>
      <p style="margin:0 0 18px;"><a href="${escapeHtml(PAYMENTS_PORTAL_URL)}" style="display:inline-block;padding:11px 22px;border-radius:999px;background:#C6A66B;color:#101820;font-weight:700;font-size:13px;text-decoration:none;">View Receipt in My Payments</a></p>
      <hr style="border:none;border-top:1px solid rgba(198,166,107,0.18);margin:20px 0 14px;" />
      <p style="margin:0;color:#84919A;font-size:12px;line-height:1.55;">Priyatam Edits &middot; Support: ${escapeHtml(ADMIN_EMAIL)} &middot; WhatsApp: ${escapeHtml(SUPPORT_PHONE)}</p>
    </div>
  </div>`;

  const clientSend = await sendResendEmail({
    resendApiKey: params.resendApiKey,
    toEmail: clientEmail,
    subject,
    text: textLines.join("\n"),
    html,
  });

  if (!clientSend.ok) {
    await params.adminClient
      .from("booking_payments")
      .update({ receipt_email_status: "failed" })
      .eq("id", paymentRowId);
    return { receiptStatus: "failed" };
  }

  await params.adminClient
    .from("booking_payments")
    .update({
      receipt_email_status: "sent",
      receipt_sent_at: new Date().toISOString(),
      receipt_resend_id: clientSend.resendId ?? null,
    })
    .eq("id", paymentRowId);

  // Also send single admin confirmation email idempotently.
  await sendIdempotentEmail({
    adminClient: params.adminClient,
    resendApiKey: params.resendApiKey,
    eventKey: `notify:admin_payment_paid:${params.gatewayPaymentId}`,
    eventType: "admin_payment_successful",
    toEmail: ADMIN_EMAIL,
    subject: `Payment Received: ${bookingCode} (${amountText})`,
    heading: "Client Payment Verified & Receipt Sent",
    bookingCode,
    summaryLines: [
      `Customer: ${clientName} (${clientEmail})`,
      `Project: ${projectTitle}`,
      `Amount Paid: ${amountText} (Remaining: ${remainingText})`,
      `${gatewayLabel} Payment ID: ${params.gatewayPaymentId}`,
      `${gatewayLabel} Order ID: ${params.gatewayOrderId}`,
      verifiedMethod ? `Method: ${verifiedMethod}` : "",
    ].filter(Boolean),
    ctaUrl: "https://priyatamedits.in/admin.html",
    ctaLabel: "Open Payment History",
  });

  return { receiptStatus: "sent", resendId: clientSend.resendId };
}
