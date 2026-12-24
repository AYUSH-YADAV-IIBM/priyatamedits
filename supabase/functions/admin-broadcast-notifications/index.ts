import {
  createClient,
  type SupabaseClient,
} from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://priyatamedits.in",
  "https://www.priyatamedits.in",
]);
const sender = "Priyatam Edits <notifications@priyatamedits.in>";
const dashboardUrl = "https://priyatamedits.in/dashboard.html";
const websiteUrl = "https://priyatamedits.in/";
const maxRequestBytes = 65536;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type AudienceType =
  | "all_customers"
  | "customer"
  | "project"
  | "selected_customers"
  | "external_emails"
  | "mixed";

export type CommunicationCategory =
  | "general"
  | "festival_wishes"
  | "announcement"
  | "promotional_offer"
  | "project_update";

export type ExternalRecipientInput = {
  email: string;
  name?: string | null;
  external_contact_id?: string | null;
};

type CommunicationContent = {
  audience_type: AudienceType;
  audience_id: string | null;
  recipient_ids: string[];
  external_recipients: ExternalRecipientInput[];
  category: CommunicationCategory;
  title: string;
  message: string;
  send_email: boolean;
  send_notification: boolean;
};

type CommunicationRequest =
  | (CommunicationContent & { action: "preview" })
  | (CommunicationContent & {
    action: "send";
    request_key: string;
    expected_recipient_count: number;
    confirmed: true;
  })
  | {
    action: "history";
    limit?: number;
    broadcast_id?: string | null;
  };

type BroadcastJob = {
  delivery_id: string;
  recipient_id: string | null;
  recipient_type: "customer" | "external";
  email: string;
  name: string | null;
};

type DeliveryResult = {
  delivery_id: string;
  sent: boolean;
  resend_id?: string;
  error_code?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (origin && allowedOrigins.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function jsonResponse(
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

async function readJson(request: Request): Promise<unknown> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxRequestBytes) {
    throw new Error("request_too_large");
  }

  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxRequestBytes) {
    throw new Error("request_too_large");
  }
  return JSON.parse(text);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function normalizeExternalRecipients(raw: unknown): ExternalRecipientInput[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 500) return null;

  const deduped = new Map<string, ExternalRecipientInput>();
  for (const entry of raw) {
    if (typeof entry === "string") {
      const email = entry.trim().toLowerCase();
      if (!email || email.length > 254 || /[\r\n]/.test(email) || !EMAIL_REGEX.test(email)) {
        return null;
      }
      if (!deduped.has(email)) {
        deduped.set(email, { email, name: null, external_contact_id: null });
      }
      continue;
    }
    if (!isRecord(entry) || typeof entry.email !== "string") return null;
    const email = entry.email.trim().toLowerCase();
    if (!email || email.length > 254 || /[\r\n]/.test(email) || !EMAIL_REGEX.test(email)) {
      return null;
    }
    const name = typeof entry.name === "string"
      ? entry.name.replace(/[\r\n]+/g, " ").trim().slice(0, 120) || null
      : null;
    const contactId = isUuid(entry.external_contact_id) ? entry.external_contact_id : null;
    if (!deduped.has(email)) {
      deduped.set(email, { email, name, external_contact_id: contactId });
    }
  }
  return Array.from(deduped.values());
}

function parseRequest(value: unknown): CommunicationRequest | null {
  if (!isRecord(value)) return null;

  if (value.action === "history") {
    const limit = typeof value.limit === "number" && Number.isInteger(value.limit)
      ? Math.min(Math.max(value.limit, 1), 100)
      : 30;
    const broadcastId = value.broadcast_id === undefined || value.broadcast_id === null
      ? null
      : (isUuid(value.broadcast_id) ? value.broadcast_id : "invalid");
    if (broadcastId === "invalid") return null;
    return { action: "history", limit, broadcast_id: broadcastId };
  }

  const permittedKeys = new Set([
    "action",
    "audience_type",
    "audience_id",
    "recipient_ids",
    "external_recipients",
    "category",
    "title",
    "message",
    "send_email",
    "send_notification",
    "request_key",
    "expected_recipient_count",
    "confirmed",
  ]);
  if (Object.keys(value).some((key) => !permittedKeys.has(key))) return null;

  if (value.action !== "preview" && value.action !== "send") return null;

  const validAudiences = new Set<AudienceType>([
    "all_customers",
    "customer",
    "project",
    "selected_customers",
    "external_emails",
    "mixed",
  ]);
  if (typeof value.audience_type !== "string" || !validAudiences.has(value.audience_type as AudienceType)) {
    return null;
  }
  const audienceType = value.audience_type as AudienceType;

  const validCategories = new Set<CommunicationCategory>([
    "general",
    "festival_wishes",
    "announcement",
    "promotional_offer",
    "project_update",
  ]);
  const category: CommunicationCategory = value.category === undefined
    ? "general"
    : (typeof value.category === "string" && validCategories.has(value.category as CommunicationCategory)
      ? (value.category as CommunicationCategory)
      : (null as never));
  if (!category) return null;

  if (
    typeof value.title !== "string"
    || value.title.trim().length < 1
    || value.title.trim().length > 160
    || /[\r\n]/.test(value.title)
    || typeof value.message !== "string"
    || value.message.trim().length < 1
    || value.message.trim().length > 4000
  ) return null;

  const needsAudienceId = audienceType === "customer" || audienceType === "project";
  let audienceId: string | null = null;
  if (needsAudienceId) {
    if (!isUuid(value.audience_id)) return null;
    audienceId = value.audience_id;
  } else if (value.audience_id !== undefined && value.audience_id !== null && value.audience_id !== "") {
    return null;
  }

  let recipientIds: string[] = [];
  if (value.recipient_ids !== undefined && value.recipient_ids !== null) {
    if (!Array.isArray(value.recipient_ids) || value.recipient_ids.length > 500) return null;
    const unique = new Set<string>();
    for (const id of value.recipient_ids) {
      if (!isUuid(id)) return null;
      unique.add(id);
    }
    recipientIds = Array.from(unique);
  }
  if (audienceType === "selected_customers" && recipientIds.length === 0) return null;

  const externalRecipients = normalizeExternalRecipients(value.external_recipients);
  if (!externalRecipients) return null;
  if (audienceType === "external_emails" && externalRecipients.length === 0) return null;
  if (audienceType === "mixed" && recipientIds.length === 0 && externalRecipients.length === 0) return null;

  const sendEmail = value.send_email === undefined ? true : value.send_email === true;
  const sendNotification = audienceType === "external_emails"
    ? false
    : (value.send_notification === undefined ? true : value.send_notification === true);
  if (!sendEmail && !sendNotification) return null;
  if (audienceType === "external_emails" && !sendEmail) return null;

  const content: CommunicationContent = {
    audience_type: audienceType,
    audience_id: audienceId,
    recipient_ids: recipientIds,
    external_recipients: externalRecipients,
    category,
    title: value.title.trim(),
    message: value.message.trim(),
    send_email: sendEmail,
    send_notification: sendNotification,
  };

  if (value.action === "preview") {
    if (
      value.request_key !== undefined
      || value.expected_recipient_count !== undefined
      || value.confirmed !== undefined
    ) return null;
    return { action: "preview", ...content };
  }

  if (
    !isUuid(value.request_key)
    || typeof value.expected_recipient_count !== "number"
    || !Number.isInteger(value.expected_recipient_count)
    || value.expected_recipient_count < 1
    || value.confirmed !== true
  ) return null;

  return {
    action: "send",
    ...content,
    request_key: value.request_key,
    expected_recipient_count: value.expected_recipient_count,
    confirmed: true,
  };
}

async function getRecipientPreviewCounts(
  adminClient: SupabaseClient,
  input: CommunicationContent,
): Promise<{ totalCount: number; customerCount: number; externalCount: number }> {
  let customerRows: Array<{ id: string; email: string | null }> = [];

  if (input.audience_type === "all_customers") {
    const { data, error } = await adminClient
      .from("profiles")
      .select("id, email")
      .eq("role", "customer")
      .eq("account_status", "active");
    if (error) throw new Error(`recipient_query_${error.code ?? "failed"}`);
    customerRows = data ?? [];
  } else if (input.audience_type === "customer" && input.audience_id) {
    const { data, error } = await adminClient
      .from("profiles")
      .select("id, email")
      .eq("id", input.audience_id)
      .eq("role", "customer")
      .eq("account_status", "active");
    if (error) throw new Error(`recipient_query_${error.code ?? "failed"}`);
    customerRows = data ?? [];
  } else if (input.audience_type === "project" && input.audience_id) {
    const { data: project, error: projErr } = await adminClient
      .from("projects")
      .select("client_id")
      .eq("id", input.audience_id)
      .maybeSingle();
    if (projErr) throw new Error(`project_query_${projErr.code ?? "failed"}`);
    if (project?.client_id) {
      const { data, error } = await adminClient
        .from("profiles")
        .select("id, email")
        .eq("id", project.client_id)
        .eq("role", "customer")
        .eq("account_status", "active");
      if (error) throw new Error(`recipient_query_${error.code ?? "failed"}`);
      customerRows = data ?? [];
    }
  } else if (
    (input.audience_type === "selected_customers" || input.audience_type === "mixed")
    && input.recipient_ids.length > 0
  ) {
    const { data, error } = await adminClient
      .from("profiles")
      .select("id, email")
      .in("id", input.recipient_ids)
      .eq("role", "customer")
      .eq("account_status", "active");
    if (error) throw new Error(`recipient_query_${error.code ?? "failed"}`);
    customerRows = data ?? [];
  }

  const customerEmails = new Set(
    customerRows
      .map((row) => (typeof row.email === "string" ? row.email.trim().toLowerCase() : ""))
      .filter(Boolean),
  );

  const uniqueExternal = input.audience_type === "external_emails" || input.audience_type === "mixed"
    ? input.external_recipients.filter((ext) => !customerEmails.has(ext.email.toLowerCase()))
    : [];

  return {
    customerCount: customerRows.length,
    externalCount: uniqueExternal.length,
    totalCount: customerRows.length + uniqueExternal.length,
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function categoryEyebrow(category: CommunicationCategory): string {
  switch (category) {
    case "festival_wishes":
      return "FESTIVAL GREETINGS &middot; PRIYATAM EDITS";
    case "announcement":
      return "STUDIO ANNOUNCEMENT &middot; PRIYATAM EDITS";
    case "promotional_offer":
      return "EXCLUSIVE STUDIO OFFER &middot; PRIYATAM EDITS";
    case "project_update":
      return "PROJECT UPDATE &middot; PRIYATAM EDITS";
    default:
      return "STUDIO MESSAGE &middot; PRIYATAM EDITS";
  }
}

function safeResendCode(value: unknown, status: number): string {
  if (
    isRecord(value)
    && typeof value.name === "string"
    && /^[a-z0-9_-]{1,80}$/i.test(value.name)
  ) {
    return value.name;
  }
  return `resend_http_${status}`;
}

export function buildCommunicationEmailDocument(params: {
  recipientType: "customer" | "external";
  recipientName: string | null;
  category: CommunicationCategory;
  title: string;
  message: string;
}): { subject: string; text: string; html: string } {
  const safeName = params.recipientName ? params.recipientName.replace(/[\r\n]+/g, " ").trim() : "";
  const greeting = safeName ? `Hi ${safeName},` : "Hello,";
  const ctaUrl = params.recipientType === "customer" ? dashboardUrl : websiteUrl;
  const ctaLabel = params.recipientType === "customer" ? "Open Client Dashboard" : "Visit Priyatam Edits";

  const text = `${greeting}\n\n${params.message}\n\n${ctaLabel}: ${ctaUrl}\n\nWarm regards,\nPriyatam Edits — Post-Production Studio`;
  const html = `
  <div style="background:#101820;padding:28px 16px;font-family:Arial,sans-serif;color:#D0D5D8;">
    <div style="max-width:600px;margin:0 auto;background:#192630;border:1px solid rgba(198,166,107,0.34);border-radius:16px;padding:28px;">
      <p style="margin:0 0 8px;color:#C6A66B;font-size:11px;font-weight:700;letter-spacing:0.16em;">${categoryEyebrow(params.category)}</p>
      <h1 style="margin:0 0 14px;color:#F4F0E8;font-size:22px;line-height:1.3;">${escapeHtml(params.title)}</h1>
      <p style="margin:0 0 14px;color:#D0D5D8;font-size:14.5px;line-height:1.6;">${escapeHtml(greeting)}</p>
      <div style="background:#243746;border:1px solid rgba(198,166,107,0.2);border-radius:12px;padding:18px;margin-bottom:20px;color:#E8E3D9;font-size:14.5px;line-height:1.65;">
        ${escapeHtml(params.message).replace(/\r?\n/g, "<br>")}
      </div>
      <p style="margin:0 0 18px;"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:11px 22px;border-radius:999px;background:#C6A66B;color:#101820;font-weight:700;font-size:13px;text-decoration:none;">${escapeHtml(ctaLabel)}</a></p>
      <hr style="border:none;border-top:1px solid rgba(198,166,107,0.18);margin:18px 0 12px;" />
      <p style="margin:0;color:#84919A;font-size:12px;line-height:1.5;">Priyatam Edits &middot; Rohtak, Haryana &middot; Priyatamkumar84@gmail.com</p>
    </div>
  </div>`;

  return {
    subject: params.title,
    text,
    html,
  };
}

async function sendEmail(
  job: BroadcastJob,
  broadcastId: string,
  category: CommunicationCategory,
  title: string,
  message: string,
  resendKey: string,
): Promise<DeliveryResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  const emailDoc = buildCommunicationEmailDocument({
    recipientType: job.recipient_type,
    recipientName: job.name,
    category,
    title,
    message,
  });

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Authorization": `Bearer ${resendKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `admin-broadcast/${broadcastId}/${job.delivery_id}`,
      },
      body: JSON.stringify({
        from: sender,
        to: [job.email],
        subject: emailDoc.subject,
        text: emailDoc.text,
        html: emailDoc.html,
      }),
    });

    let responseBody: unknown = null;
    try {
      responseBody = await response.json();
    } catch {
      responseBody = null;
    }

    if (!response.ok) {
      return {
        delivery_id: job.delivery_id,
        sent: false,
        error_code: safeResendCode(responseBody, response.status),
      };
    }

    const resendId = isRecord(responseBody) && typeof responseBody.id === "string"
      ? responseBody.id.slice(0, 200)
      : undefined;
    return {
      delivery_id: job.delivery_id,
      sent: true,
      ...(resendId ? { resend_id: resendId } : {}),
    };
  } catch (error) {
    const errorCode = error instanceof DOMException && error.name === "AbortError"
      ? "resend_timeout"
      : "resend_network_error";
    return {
      delivery_id: job.delivery_id,
      sent: false,
      error_code: errorCode,
    };
  } finally {
    clearTimeout(timeout);
  }
}

Deno.serve(async (request: Request): Promise<Response> => {
  const origin = request.headers.get("origin");
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders(origin),
    });
  }
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "method_not_allowed" }, 405, origin);
  }
  if (origin && !allowedOrigins.has(origin)) {
    return jsonResponse({ ok: false, error: "origin_not_allowed" }, 403, origin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")
    ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendKey = Deno.env.get("RESEND_API_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error("admin-broadcast-notifications: required runtime configuration is missing");
    return jsonResponse({ ok: false, error: "server_configuration_error" }, 500, origin);
  }

  const authorization = request.headers.get("authorization") ?? "";
  const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) {
    return jsonResponse({ ok: false, error: "authentication_required" }, 401, origin);
  }

  let input: CommunicationRequest | null;
  try {
    input = parseRequest(await readJson(request));
  } catch (error) {
    const tooLarge = error instanceof Error && error.message === "request_too_large";
    return jsonResponse(
      { ok: false, error: tooLarge ? "request_too_large" : "invalid_json" },
      tooLarge ? 413 : 400,
      origin,
    );
  }
  if (!input) {
    return jsonResponse({ ok: false, error: "invalid_request" }, 400, origin);
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await authClient.auth.getUser(tokenMatch[1]);
  if (userError || !userData.user) {
    return jsonResponse({ ok: false, error: "authentication_required" }, 401, origin);
  }

  const { data: profile, error: profileError } = await adminClient
    .from("profiles")
    .select("role, account_status")
    .eq("id", userData.user.id)
    .maybeSingle();
  if (profileError) {
    console.error("admin-broadcast-notifications: role lookup failed", profileError.code ?? "unknown");
    return jsonResponse({ ok: false, error: "authorization_check_failed" }, 503, origin);
  }
  if (profile?.role !== "admin" || profile?.account_status !== "active") {
    return jsonResponse({ ok: false, error: "administrator_required" }, 403, origin);
  }

  if (input.action === "history") {
    const userScopedClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: historyData, error: historyErr } = await userScopedClient.rpc("get_admin_communication_history", {
      p_limit: input.limit ?? 30,
      p_broadcast_id: input.broadcast_id ?? null,
    });
    if (historyErr || !isRecord(historyData)) {
      console.error("admin-broadcast-notifications: history query failed", historyErr?.code ?? "unknown");
      return jsonResponse({ ok: false, error: "history_query_failed" }, 503, origin);
    }
    return jsonResponse({ ok: true, ...historyData }, 200, origin);
  }

  if (input.action === "preview") {
    try {
      const counts = await getRecipientPreviewCounts(adminClient, input);
      if (counts.totalCount < 1) {
        return jsonResponse({ ok: false, error: "no_customer_recipients" }, 422, origin);
      }
      if (counts.totalCount > 500) {
        return jsonResponse({ ok: false, error: "too_many_recipients" }, 422, origin);
      }
      return jsonResponse({
        ok: true,
        recipient_count: counts.totalCount,
        customer_count: counts.customerCount,
        external_count: counts.externalCount,
      }, 200, origin);
    } catch (error) {
      console.error(
        "admin-broadcast-notifications: recipient preview failed",
        error instanceof Error ? error.message : "unknown",
      );
      return jsonResponse({ ok: false, error: "recipient_preview_failed" }, 503, origin);
    }
  }

  if (input.send_email && !resendKey) {
    console.error("admin-broadcast-notifications: RESEND_API_KEY missing");
    return jsonResponse({ ok: false, error: "server_configuration_error" }, 500, origin);
  }

  const { data: claimedData, error: claimError } = await adminClient.rpc(
    "claim_admin_broadcast",
    {
      p_actor_id: userData.user.id,
      p_request_key: input.request_key,
      p_audience_type: input.audience_type,
      p_audience_id: input.audience_id ?? null,
      p_expected_recipient_count: input.expected_recipient_count,
      p_title: input.title,
      p_body: input.message,
      p_category: input.category,
      p_recipient_ids: input.recipient_ids.length ? input.recipient_ids : null,
      p_external_recipients: input.external_recipients,
      p_send_email: input.send_email,
      p_send_notification: input.send_notification,
    },
  );
  if (claimError || !isRecord(claimedData)) {
    console.error("admin-broadcast-notifications: broadcast claim failed", claimError?.code ?? "invalid_result");
    if (claimError?.code === "42501") {
      return jsonResponse({ ok: false, error: "administrator_required" }, 403, origin);
    }
    if (claimError?.code === "22023") {
      return jsonResponse(
        { ok: false, error: "broadcast_precondition_failed" },
        409,
        origin,
      );
    }
    return jsonResponse({ ok: false, error: "broadcast_claim_failed" }, 503, origin);
  }

  const broadcastId = typeof claimedData.broadcast_id === "string"
    ? claimedData.broadcast_id
    : "";
  const rawJobs = Array.isArray(claimedData.jobs) ? claimedData.jobs : [];
  const jobs = rawJobs.filter((job): job is BroadcastJob =>
    isRecord(job)
    && typeof job.delivery_id === "string"
    && typeof job.email === "string"
    && (job.recipient_type === "customer" || job.recipient_type === "external")
  );
  if (!broadcastId) {
    console.error("admin-broadcast-notifications: claim returned no broadcast identifier");
    return jsonResponse({ ok: false, error: "broadcast_claim_failed" }, 503, origin);
  }

  let summary: Record<string, unknown> = claimedData;
  let processedJobs = 0;
  if (jobs.length > 0 && resendKey) {
    const results = await Promise.all(
      jobs.map((job) =>
        sendEmail(job, broadcastId, input.category, input.title, input.message, resendKey)
      ),
    );
    processedJobs += results.length;

    const { data: finishData, error: finishError } = await adminClient.rpc(
      "finish_admin_broadcast",
      {
        p_actor_id: userData.user.id,
        p_broadcast_id: broadcastId,
        p_results: results,
      },
    );
    if (finishError || !isRecord(finishData)) {
      console.error(
        "admin-broadcast-notifications: delivery finalization failed",
        finishError?.code ?? "invalid_result",
      );
      return jsonResponse(
        { ok: false, error: "delivery_finalization_failed", broadcast_id: broadcastId },
        503,
        origin,
      );
    }
    summary = finishData;
  }

  const responseBody = {
    ok: true,
    broadcast_id: broadcastId,
    status: summary.status,
    category: input.category,
    recipient_count: summary.recipient_count,
    pending_count: summary.pending_count,
    failed_count: summary.failed_count,
    retryable_failed_count: summary.retryable_failed_count,
    sent_count: summary.sent_count,
    skipped_count: summary.skipped_count,
    jobs_processed: processedJobs,
  };
  return jsonResponse(
    responseBody,
    summary.status === "processing" && processedJobs === 0 ? 202 : 200,
    origin,
  );
});
