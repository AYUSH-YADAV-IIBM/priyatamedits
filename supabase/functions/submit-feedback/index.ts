import {
  ADMIN_EMAIL,
  clampNotificationText,
  createAdminClient,
  handleCorsPreflightOrReject,
  isRecord,
  jsonResponse,
  readBoundedJson,
  requireActiveProfile,
  sendIdempotentEmail,
  sha256Hex,
  verifyAuthenticatedUser,
} from "../_shared/booking_helpers.ts";

const ALLOWED_CATEGORIES = new Set([
  "Client Project",
  "Reels & Shorts Edit",
  "YouTube Video Edit",
  "Agency Collaboration",
  "Website Experience",
]);

Deno.serve(async (req: Request): Promise<Response> => {
  // Require an allowed browser Origin on all preflight and POST feedback requests.
  const preflight = handleCorsPreflightOrReject(req, true);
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
    return jsonResponse({ error: "Feedback service is temporarily unavailable." }, 500, origin);
  }

  const auth = await verifyAuthenticatedUser(req, supabaseUrl, publicKey);
  if (!auth.ok) {
    return jsonResponse(
      { error: "Please sign in with your Priyatam Edits client account to submit feedback." },
      401,
      origin,
    );
  }

  const parsed = await readBoundedJson(req, 4096);
  if (!parsed.ok) {
    return jsonResponse({ error: "Invalid feedback payload." }, parsed.status, origin);
  }
  if (!isRecord(parsed.value)) {
    return jsonResponse({ error: "Malformed feedback payload." }, 400, origin);
  }

  // Honeypot check
  if (typeof parsed.value.website === "string" && parsed.value.website.trim() !== "") {
    return jsonResponse({ error: "Submission rejected by spam protection." }, 400, origin);
  }

  const adminClient = createAdminClient(supabaseUrl, serviceRoleKey);
  const activeCheck = await requireActiveProfile(adminClient, auth.user.id);
  if (!activeCheck.ok) {
    return jsonResponse({ error: activeCheck.error }, activeCheck.status, origin);
  }
  const profile = activeCheck.profile;

  const rawName = typeof parsed.value.name === "string" ? parsed.value.name.trim() : "";
  const fallbackName = typeof profile.full_name === "string" ? profile.full_name.trim() : "";
  const displayName = rawName || fallbackName;
  const category = typeof parsed.value.category === "string" ? parsed.value.category.trim() : "";
  const rating = Number(parsed.value.rating);
  const message = typeof parsed.value.message === "string" ? parsed.value.message.trim() : "";

  if (displayName.length < 2 || displayName.length > 60) {
    return jsonResponse({ error: "Please enter a display name between 2 and 60 characters." }, 400, origin);
  }
  if (!ALLOWED_CATEGORIES.has(category)) {
    return jsonResponse({ error: "Please select a valid feedback category." }, 400, origin);
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return jsonResponse({ error: "Please choose a rating between 1 and 5 stars." }, 400, origin);
  }
  if (message.length < 10 || message.length > 600) {
    return jsonResponse({ error: "Feedback message must be between 10 and 600 characters." }, 400, origin);
  }

  const normalizedMsg = message.replace(/\s+/g, " ").toLowerCase();
  const messageHash = await sha256Hex(`${auth.user.id}|${normalizedMsg}`);

  const { data: inserted, error: insertError } = await adminClient
    .from("client_feedback")
    .insert({
      customer_id: auth.user.id,
      display_name: displayName,
      category,
      rating,
      message,
      message_hash: messageHash,
      status: "pending",
    })
    .select("id, display_name, category, rating, message, status, created_at")
    .single();

  if (insertError) {
    if (insertError.code === "23505") {
      return jsonResponse(
        { error: "You have already submitted this exact feedback. Thank you!" },
        409,
        origin,
      );
    }
    if (insertError.code === "P0001") {
      return jsonResponse(
        { error: insertError.message || "Please wait 60 seconds before submitting again." },
        429,
        origin,
      );
    }
    console.error("submit-feedback insert failed", { code: insertError.code });
    return jsonResponse({ error: "Could not save your feedback right now." }, 500, origin);
  }

  // Send idempotent email alert to Admin for moderation (without changing pending status).
  if (resendApiKey) {
    await sendIdempotentEmail({
      adminClient,
      resendApiKey,
      eventKey: `feedback_submitted:${inserted.id}`,
      eventType: "client_feedback_submitted",
      toEmail: ADMIN_EMAIL,
      subject: clampNotificationText(`New Feedback (${rating}★) — ${displayName}`, 140),
      heading: "New Verified Client Feedback Awaiting Review",
      summaryLines: [
        `Account: ${profile.full_name || "Customer"} (${profile.email || auth.user.email || "verified"})`,
        `Display Name: ${displayName}`,
        `Category: ${category}`,
        `Rating: ${rating} / 5`,
        `Feedback: "${message}"`,
      ],
      ctaUrl: "https://priyatamedits.in/admin.html",
      ctaLabel: "Review & Moderate in Admin",
    });
  }

  return jsonResponse({
    saved: true,
    feedback: {
      id: inserted.id,
      status: inserted.status,
    },
  }, 201, origin);
});
