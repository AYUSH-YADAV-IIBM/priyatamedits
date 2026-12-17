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
const maxRequestBytes = 8192;

type AudienceType = "all_customers" | "customer" | "project";

type BroadcastContent = {
  audience_type: AudienceType;
  audience_id: string | null;
  title: string;
  message: string;
};

type BroadcastRequest =
  | (BroadcastContent & { action: "preview" })
  | (BroadcastContent & {
    action: "send";
    request_key: string;
    expected_recipient_count: number;
    confirmed: true;
  });

type BroadcastJob = {
  delivery_id: string;
  recipient_id: string;
  email: string;
};

type DeliveryResult = {
  delivery_id: string;
  sent: boolean;
  resend_id?: string;
  error_code?: string;
};

type ResendEmailRequest = {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
};

type DatabaseJson =
  | string
  | number
  | boolean
  | null
  | { [key: string]: DatabaseJson | undefined }
  | DatabaseJson[];

type Database = {
  public: {
    Tables: {
      profiles: {
        Row: { id: string; role: string };
        Insert: { id?: string; role?: string };
        Update: { id?: string; role?: string };
        Relationships: [];
      };
      projects: {
        Row: { id: string; client_id: string };
        Insert: { id?: string; client_id: string };
        Update: { id?: string; client_id?: string };
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      claim_admin_broadcast: {
        Args: {
          p_actor_id: string;
          p_request_key: string;
          p_audience_type: string;
          p_audience_id: string | null;
          p_expected_recipient_count: number;
          p_title: string;
          p_body: string;
        };
        Returns: DatabaseJson;
      };
      finish_admin_broadcast: {
        Args: {
          p_actor_id: string;
          p_broadcast_id: string;
          p_results: DatabaseJson;
        };
        Returns: DatabaseJson;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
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

function parseRequest(value: unknown): BroadcastRequest | null {
  if (!isRecord(value)) return null;
  const permittedKeys = new Set([
    "action",
    "audience_type",
    "audience_id",
    "title",
    "message",
    "request_key",
    "expected_recipient_count",
    "confirmed",
  ]);
  if (Object.keys(value).some((key) => !permittedKeys.has(key))) return null;

  if (value.action !== "preview" && value.action !== "send") return null;
  if (
    value.audience_type !== "all_customers"
    && value.audience_type !== "customer"
    && value.audience_type !== "project"
  ) return null;

  if (
    typeof value.title !== "string"
    || value.title.trim().length < 1
    || value.title.trim().length > 160
    || /[\r\n]/.test(value.title)
    || typeof value.message !== "string"
    || value.message.trim().length < 1
    || value.message.trim().length > 1000
  ) return null;

  const needsAudienceId = value.audience_type !== "all_customers";
  let audienceId: string | null = null;
  if (needsAudienceId) {
    if (!isUuid(value.audience_id)) return null;
    audienceId = value.audience_id;
  } else if (value.audience_id !== undefined && value.audience_id !== null) {
    return null;
  }

  const content: BroadcastContent = {
    audience_type: value.audience_type,
    audience_id: audienceId,
    title: value.title.trim(),
    message: value.message.trim(),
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

async function getRecipientCount(
  adminClient: SupabaseClient<Database>,
  audienceType: AudienceType,
  audienceId: string | null,
): Promise<number> {
  if (audienceType === "all_customers") {
    const { count, error } = await adminClient
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("role", "customer");
    if (error) throw new Error(`recipient_query_${error.code ?? "failed"}`);
    return count ?? 0;
  }

  if (!audienceId) return 0;

  let customerId: string | null = audienceId;
  if (audienceType === "project") {
    const { data: project, error } = await adminClient
      .from("projects")
      .select("client_id")
      .eq("id", audienceId)
      .maybeSingle();
    if (error) throw new Error(`project_query_${error.code ?? "failed"}`);
    customerId = project?.client_id ?? null;
  }

  if (!customerId) return 0;
  const { count, error } = await adminClient
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("id", customerId)
    .eq("role", "customer");
  if (error) throw new Error(`recipient_query_${error.code ?? "failed"}`);
  return count ?? 0;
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

async function sendEmail(
  job: BroadcastJob,
  broadcastId: string,
  title: string,
  message: string,
  resendKey: string,
): Promise<DeliveryResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  const email: ResendEmailRequest = {
    from: sender,
    to: [job.email],
    subject: title,
    text: `${message}\n\nView your updates: ${dashboardUrl}`,
    html: `<p>${escapeHtml(message).replace(/\r?\n/g, "<br>")}</p><p><a href="${dashboardUrl}">View your updates</a></p>`,
  };

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Authorization": `Bearer ${resendKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `admin-broadcast/${broadcastId}/${job.delivery_id}`,
      },
      body: JSON.stringify(email),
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
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !resendKey) {
    console.error("admin-broadcast-notifications: required runtime configuration is missing");
    return jsonResponse({ ok: false, error: "server_configuration_error" }, 500, origin);
  }

  const authorization = request.headers.get("authorization") ?? "";
  const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) {
    return jsonResponse({ ok: false, error: "authentication_required" }, 401, origin);
  }

  let input: BroadcastRequest | null;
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

  const authClient = createClient<Database>(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adminClient = createClient<Database>(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await authClient.auth.getUser(tokenMatch[1]);
  if (userError || !userData.user) {
    return jsonResponse({ ok: false, error: "authentication_required" }, 401, origin);
  }

  const { data: profile, error: profileError } = await adminClient
    .from("profiles")
    .select("role")
    .eq("id", userData.user.id)
    .maybeSingle();
  if (profileError) {
    console.error("admin-broadcast-notifications: role lookup failed", profileError.code ?? "unknown");
    return jsonResponse({ ok: false, error: "authorization_check_failed" }, 503, origin);
  }
  if (profile?.role !== "admin") {
    return jsonResponse({ ok: false, error: "administrator_required" }, 403, origin);
  }

  if (input.action === "preview") {
    try {
      const recipientCount = await getRecipientCount(
        adminClient,
        input.audience_type,
        input.audience_id ?? null,
      );
      if (recipientCount < 1) {
        return jsonResponse({ ok: false, error: "no_customer_recipients" }, 422, origin);
      }
      return jsonResponse({ ok: true, recipient_count: recipientCount }, 200, origin);
    } catch (error) {
      console.error(
        "admin-broadcast-notifications: recipient preview failed",
        error instanceof Error ? error.message : "unknown",
      );
      return jsonResponse({ ok: false, error: "recipient_preview_failed" }, 503, origin);
    }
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
    && typeof job.recipient_id === "string"
    && typeof job.email === "string"
  );
  if (!broadcastId) {
    console.error("admin-broadcast-notifications: claim returned no broadcast identifier");
    return jsonResponse({ ok: false, error: "broadcast_claim_failed" }, 503, origin);
  }

  let summary: Record<string, unknown> = claimedData;
  let processedJobs = 0;
  if (jobs.length > 0) {
    const results = await Promise.all(
      jobs.map((job) =>
        sendEmail(job, broadcastId, input.title, input.message, resendKey)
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
