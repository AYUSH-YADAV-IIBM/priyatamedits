import { createClient } from "npm:@supabase/supabase-js@2";

const MAX_BODY_BYTES = 1024;
const SENDER = "Priyatam Edits <notifications@priyatamedits.in>";
const ADMIN_EMAIL = "Priyatamkumar84@gmail.com";
const ALLOWED_ORIGINS = new Set([
  "https://priyatamedits.in",
  "https://www.priyatamedits.in"
]);

type JsonReadResult =
  | { ok: true; value: unknown }
  | { ok: false; status: 400 | 413 };

type EmailMessage = {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeDiagnostic(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;

  return value
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(?:re|rk)_[A-Za-z0-9_-]+\b/gi, "[redacted-key]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[redacted]")
    .slice(0, 200);
}

function response(
  req: Request,
  status: number,
  body?: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): Response {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Vary": "Origin",
    ...extraHeaders
  });
  const origin = req.headers.get("origin");

  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }

  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers
  });
}

async function readLimitedJson(req: Request): Promise<JsonReadResult> {
  const contentLength = req.headers.get("content-length");

  if (contentLength !== null) {
    const declaredLength = Number(contentLength);
    if (!Number.isSafeInteger(declaredLength) || declaredLength < 0) {
      return { ok: false, status: 400 };
    }
    if (declaredLength > MAX_BODY_BYTES) {
      return { ok: false, status: 413 };
    }
  }

  if (!req.body) {
    return { ok: false, status: 400 };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // The size limit has already been enforced.
        }
        return { ok: false, status: 413 };
      }

      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400 };
  }

  const bodyBytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bodyBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const value: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes)
    );
    return { ok: true, value };
  } catch {
    return { ok: false, status: 400 };
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };
    return entities[character];
  });
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value);
}

function isValidEmail(value: unknown): value is string {
  return typeof value === "string" &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

async function resendErrorDetails(result: Response): Promise<{
  code?: string;
  message?: string;
}> {
  try {
    const payload: unknown = await result.json();
    if (!isRecord(payload)) return {};

    const details = isRecord(payload.error) ? payload.error : payload;
    return {
      code: safeDiagnostic(details.name) ?? safeDiagnostic(details.code),
      message: safeDiagnostic(details.message)
    };
  } catch {
    return {};
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  const origin = req.headers.get("origin");

  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return response(req, 403, { error: "Origin not allowed." });
  }

  if (req.method === "OPTIONS") {
    return response(req, 204, undefined, {
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers":
        "authorization, apikey, x-client-info, content-type",
      "Access-Control-Max-Age": "86400"
    });
  }

  if (req.method !== "POST") {
    return response(req, 405, { error: "Method not allowed." }, {
      "Allow": "POST, OPTIONS"
    });
  }

  if (req.headers.get("content-type")?.toLowerCase().split(";")[0].trim() !== "application/json") {
    return response(req, 415, { error: "Expected application/json." });
  }

  const bodyResult = await readLimitedJson(req);
  if (!bodyResult.ok) {
    return response(
      req,
      bodyResult.status,
      { error: bodyResult.status === 413 ? "Request body too large." : "Invalid JSON." }
    );
  }

  const input = bodyResult.value;
  if (
    !isRecord(input) ||
    Object.keys(input).length !== 1 ||
    !("event" in input) ||
    input.event !== "login"
  ) {
    return response(req, 400, { error: "Invalid request." });
  }

  const authorization = req.headers.get("authorization");
  const bearerMatch = authorization?.match(/^Bearer\s+([^\s]+)$/i);
  if (!bearerMatch || bearerMatch[1].length > 8192) {
    return response(req, 401, { error: "Authentication required." });
  }

  const accessToken = bearerMatch[1];
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publicKey =
    Deno.env.get("SUPABASE_ANON_KEY") ??
    Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");

  if (!supabaseUrl || !publicKey || !serviceRoleKey || !resendApiKey) {
    console.error("login-notification: required server configuration is missing.");
    return response(req, 500, { error: "Notification service unavailable." });
  }

  const authClient = createClient(supabaseUrl, publicKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false
    }
  });
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false
    }
  });

  let user: {
    id: string;
    email?: string | null;
    email_confirmed_at?: string | null;
  };
  let claims: Record<string, unknown>;

  try {
    const [
      { data: userData, error: userError },
      { data: claimsData, error: claimsError }
    ] = await Promise.all([
      authClient.auth.getUser(accessToken),
      authClient.auth.getClaims(accessToken)
    ]);

    if (userError || claimsError || !userData.user || !claimsData.claims) {
      return response(req, 401, { error: "Invalid authentication token." });
    }

    user = userData.user;
    claims = claimsData.claims;
  } catch {
    return response(req, 401, { error: "Invalid authentication token." });
  }

  const sessionId = claims.session_id;
  if (claims.sub !== user.id || !isUuid(sessionId)) {
    return response(req, 401, { error: "Invalid authentication token." });
  }

  const customerEmail = user.email;
  if (!isValidEmail(customerEmail) || !user.email_confirmed_at) {
    return response(req, 400, { error: "A verified authenticated email is required." });
  }

  let claimResult: string | null;
  try {
    const { data, error } = await adminClient.rpc("claim_login_notification", {
      p_user_id: user.id,
      p_session_id: sessionId
    });

    if (error) {
      console.error("login-notification: could not claim notification.");
      return response(req, 503, { error: "Notification service unavailable." });
    }

    claimResult = data;
  } catch {
    console.error("login-notification: could not claim notification.");
    return response(req, 503, { error: "Notification service unavailable." });
  }

  if (claimResult === "rate_limited") {
    return response(req, 429, { error: "Too many login notifications." }, {
      "Retry-After": "3600"
    });
  }

  if (claimResult === "pending") {
    return response(req, 202, { ok: true });
  }

  if (claimResult !== "claimed") {
    return response(req, 200, { ok: true });
  }

  const customerMessage: EmailMessage = {
    from: SENDER,
    to: [customerEmail],
    subject: "Welcome to Priyatam Edits",
    text: "Welcome to Priyatam Edits. Your account is ready to use.",
    html: "<p>Welcome to Priyatam Edits. Your account is ready to use.</p>"
  };
  const escapedEmail = escapeHtml(customerEmail);
  const adminMessage: EmailMessage = {
    from: SENDER,
    to: [ADMIN_EMAIL],
    subject: "Priyatam Edits first customer login",
    text: `A customer signed in for the first time using ${customerEmail}.`,
    html: `<p>A customer signed in for the first time using <strong>${escapedEmail}</strong>.</p>`
  };

  async function sendEmail(
    message: EmailMessage,
    idempotencyKey: string,
    recipientType: "customer" | "admin"
  ): Promise<boolean> {
    try {
      const result = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey
        },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(10000)
      });

      if (!result.ok) {
        const details = await resendErrorDetails(result);
        console.error("login-notification: email delivery failed.", {
          recipient: recipientType,
          status: result.status,
          code: details.code,
          message: details.message
        });
        return false;
      }

      return true;
    } catch {
      console.error("login-notification: email delivery request failed.", {
        recipient: recipientType
      });
      return false;
    }
  }

  const deliveryResults = await Promise.all([
    sendEmail(customerMessage, `first-login-${user.id}-customer`, "customer"),
    sendEmail(adminMessage, `first-login-${user.id}-admin`, "admin")
  ]);
  const delivered = deliveryResults.every(Boolean);

  try {
    const { data, error } = await adminClient.rpc("finish_login_notification", {
      p_session_id: sessionId,
      p_delivered: delivered
    });

    if (error || data !== true) {
      console.error("login-notification: could not finalize notification status.");
      return response(req, 503, { error: "Notification service unavailable." });
    }
  } catch {
    console.error("login-notification: could not finalize notification status.");
    return response(req, 503, { error: "Notification service unavailable." });
  }

  if (!delivered) {
    return response(req, 502, { error: "Email delivery failed." });
  }

  return response(req, 200, { ok: true });
});
