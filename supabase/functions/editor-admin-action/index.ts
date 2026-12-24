import { createClient } from "npm:@supabase/supabase-js@2";
import {
  createAdminClient,
  handleCorsPreflightOrReject,
  isRecord,
  isUuid,
  jsonResponse,
  readBoundedJson,
  requireActiveProfile,
  verifyAuthenticatedUser,
} from "../_shared/booking_helpers.ts";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EDITOR_LOGIN_REDIRECT = "https://priyatamedits.in/editor-login.html";
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const ALLOWED_AVATAR_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

function generateTempPassword(length = 16): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%^&*-_";
  const all = upper + lower + digits + symbols;

  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);

  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];
  for (let i = 4; i < length; i += 1) {
    chars.push(all[bytes[i] % all.length]);
  }
  // Fisher-Yates shuffle using CSPRNG bytes
  const shuffle = new Uint8Array(chars.length);
  crypto.getRandomValues(shuffle);
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = shuffle[i] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join("");
}

function parseAvatarDataUrl(raw: unknown): { ok: true; bytes: Uint8Array; contentType: string; ext: string } | { ok: false; error: string } | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") return { ok: false, error: "Invalid profile photo format." };
  const match = raw.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return { ok: false, error: "Profile photo must be PNG, JPEG, or WebP." };
  const contentType = match[1];
  const ext = ALLOWED_AVATAR_MIME[contentType];
  let binary: string;
  try {
    binary = atob(match[2]);
  } catch {
    return { ok: false, error: "Invalid profile photo encoding." };
  }
  if (binary.length === 0 || binary.length > MAX_AVATAR_BYTES) {
    return { ok: false, error: "Profile photo must be under 2 MB." };
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { ok: true, bytes, contentType, ext };
}

function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const trimmed = raw.trim().slice(0, 1000);
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.toString();
    return null;
  } catch {
    return null;
  }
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

  if (!supabaseUrl || !publicKey || !serviceRoleKey) {
    return jsonResponse({ error: "Editor provisioning service unavailable." }, 500, origin);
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
  if (actorCheck.profile.role !== "admin") {
    return jsonResponse({ error: "Administrator access required." }, 403, origin);
  }

  // Allow up to ~3.2 MB JSON when an admin uploads an optional <=2 MB avatar data URL
  const body = await readBoundedJson(req, 3_400_000);
  if (!body.ok) {
    return jsonResponse({ error: "Invalid request payload." }, body.status, origin);
  }
  const input = body.value;
  if (!isRecord(input) || typeof input.action !== "string") {
    return jsonResponse({ error: "Invalid editor management action." }, 400, origin);
  }

  // ---------------------------------------------------------------------------
  // 1. List Editors, Projects & Assignments (Admin only)
  // ---------------------------------------------------------------------------
  if (input.action === "list_editors") {
    const [{ data: profiles, error: pErr }, { data: editorMeta }, { data: projects }, { data: assignments }] = await Promise.all([
      adminClient
        .from("profiles")
        .select("id, full_name, email, avatar_path, role, account_status, created_at, updated_at")
        .eq("role", "editor")
        .order("created_at", { ascending: false }),
      adminClient.from("editor_profiles").select("*"),
      adminClient
        .from("projects")
        .select("id, title, service_type, status, due_date, created_at")
        .order("created_at", { ascending: false })
        .limit(200),
      adminClient
        .from("editor_assignments")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(500),
    ]);

    if (pErr) {
      return jsonResponse({ error: "Could not load editor accounts." }, 503, origin);
    }

    const metaMap = new Map<string, Record<string, unknown>>();
    for (const m of editorMeta ?? []) metaMap.set(m.user_id, m);

    const enriched = await Promise.all((profiles ?? []).map(async (p) => {
      const meta = metaMap.get(p.id) ?? {};
      let avatarUrl: string | null = null;
      if (typeof p.avatar_path === "string" && p.avatar_path) {
        const { data: signed } = await adminClient.storage.from("avatars").createSignedUrl(p.avatar_path, 900);
        avatarUrl = signed?.signedUrl ?? null;
      }
      const edAssignments = (assignments ?? []).filter((a) => a.editor_id === p.id);
      return {
        id: p.id,
        full_name: p.full_name,
        email: p.email,
        avatar_path: p.avatar_path,
        avatar_url: avatarUrl,
        profile_account_status: p.account_status,
        specialization: meta.specialization ?? "",
        bio: meta.bio ?? "",
        portfolio_url: meta.portfolio_url ?? null,
        instagram_handle: meta.instagram_handle ?? null,
        per_video_rate_paise: Number(meta.per_video_rate_paise ?? 0),
        per_project_rate_paise: Number(meta.per_project_rate_paise ?? 0),
        availability_status: meta.availability_status ?? "available",
        account_status: meta.account_status ?? (p.account_status === "active" ? "active" : "suspended"),
        must_change_password: Boolean(meta.must_change_password),
        password_changed_at: meta.password_changed_at ?? null,
        created_at: p.created_at,
        assigned_count: edAssignments.length,
        completed_count: edAssignments.filter((a) => a.status === "completed" || a.status === "approved").length,
      };
    }));

    return jsonResponse({
      ok: true,
      editors: enriched,
      projects: projects ?? [],
      assignments: assignments ?? [],
    }, 200, origin);
  }

  // ---------------------------------------------------------------------------
  // 2. Create Editor Account via Supabase Auth Admin API (No public signup)
  // ---------------------------------------------------------------------------
  if (input.action === "create_editor") {
    const fullName = typeof input.full_name === "string" ? input.full_name.trim().slice(0, 120) : "";
    const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    const specialization = typeof input.specialization === "string" ? input.specialization.trim().slice(0, 120) : "";
    const bio = typeof input.bio === "string" ? input.bio.trim().slice(0, 1000) : "";
    const portfolioUrl = safeHttpsUrl(input.portfolio_url);
    const instagram = typeof input.instagram_handle === "string" ? input.instagram_handle.trim().slice(0, 80) : null;
    const perVideoPaise = Math.max(0, Math.round(Number(input.per_video_rate_paise ?? 0)));
    const perProjectPaise = Math.max(0, Math.round(Number(input.per_project_rate_paise ?? 0)));
    const availability = ["available", "busy", "inactive"].includes(String(input.availability_status))
      ? String(input.availability_status)
      : "available";
    const editorStatus = ["active", "inactive", "suspended"].includes(String(input.account_status))
      ? String(input.account_status)
      : "active";
    const provisionMode = input.provision_mode === "invite" ? "invite" : "temp_password";

    if (fullName.length < 2) {
      return jsonResponse({ error: "Editor full name must be at least 2 characters." }, 400, origin);
    }
    if (!EMAIL_REGEX.test(email) || email.length > 254) {
      return jsonResponse({ error: "Enter a valid email address for the editor." }, 400, origin);
    }
    if (specialization.length < 2) {
      return jsonResponse({ error: "Editor specialization is required." }, 400, origin);
    }
    const avatarParsed = parseAvatarDataUrl(input.avatar_data_url);
    if (avatarParsed && !avatarParsed.ok) {
      return jsonResponse({ error: avatarParsed.error }, 400, origin);
    }

    // Never store or log the generated temporary password anywhere.
    let tempPassword: string | null = null;
    let newUserId: string | null = null;

    if (provisionMode === "invite") {
      const { data: inviteData, error: inviteErr } = await adminClient.auth.admin.inviteUserByEmail(email, {
        redirectTo: EDITOR_LOGIN_REDIRECT,
        data: { full_name: fullName, provisioned_role: "editor" },
      });
      if (inviteErr || !inviteData?.user?.id) {
        console.error("editor-admin-action: invite failed", { code: inviteErr?.code ?? "unknown" });
        return jsonResponse({
          error: inviteErr?.message?.includes("already")
            ? "An account with this email already exists."
            : "Could not send editor invitation.",
        }, inviteErr?.status === 422 ? 409 : 500, origin);
      }
      newUserId = inviteData.user.id;
    } else {
      tempPassword = generateTempPassword(16);
      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email,
        password: tempPassword,
        email_confirm: true,
        user_metadata: { full_name: fullName, provisioned_role: "editor" },
        ...(editorStatus !== "active" ? { ban_duration: "876000h" } : {}),
      });
      if (createErr || !created?.user?.id) {
        tempPassword = null;
        console.error("editor-admin-action: createUser failed", { code: createErr?.code ?? "unknown" });
        return jsonResponse({
          error: createErr?.message?.includes("already")
            ? "An account with this email already exists."
            : "Could not create editor auth account.",
        }, createErr?.status === 422 ? 409 : 500, origin);
      }
      newUserId = created.user.id;
    }

    let avatarPath: string | null = null;
    if (avatarParsed && avatarParsed.ok) {
      const candidatePath = `${newUserId}/editor-profile.${avatarParsed.ext}`;
      const { error: uploadErr } = await adminClient.storage
        .from("avatars")
        .upload(candidatePath, avatarParsed.bytes, {
          contentType: avatarParsed.contentType,
          upsert: true,
        });
      if (!uploadErr) avatarPath = candidatePath;
    }

    const profileAccountStatus = editorStatus === "active" ? "active" : "blocked";
    const { error: profileErr } = await adminClient.from("profiles").upsert({
      id: newUserId,
      full_name: fullName,
      email,
      role: "editor",
      account_status: profileAccountStatus,
      ...(avatarPath ? { avatar_path: avatarPath } : {}),
    }, { onConflict: "id" });

    if (profileErr) {
      await adminClient.auth.admin.deleteUser(newUserId).catch(() => {});
      return jsonResponse({ error: "Could not initialize editor profile record." }, 500, origin);
    }

    const { error: epErr } = await adminClient.from("editor_profiles").insert({
      user_id: newUserId,
      specialization,
      bio,
      portfolio_url: portfolioUrl,
      instagram_handle: instagram,
      per_video_rate_paise: perVideoPaise,
      per_project_rate_paise: perProjectPaise,
      availability_status: availability,
      account_status: editorStatus,
      must_change_password: provisionMode === "temp_password",
      created_by: auth.user.id,
    });

    if (epErr) {
      await adminClient.auth.admin.deleteUser(newUserId).catch(() => {});
      return jsonResponse({ error: "Could not save editor metadata record." }, 500, origin);
    }

    // One-time return of generated password only in this HTTPS admin response; never saved in DB or logged.
    return jsonResponse({
      ok: true,
      editor_id: newUserId,
      email,
      full_name: fullName,
      provision_mode: provisionMode,
      must_change_password: provisionMode === "temp_password",
      ...(tempPassword ? { temporary_password_once: tempPassword } : {}),
    }, 200, origin);
  }

  // ---------------------------------------------------------------------------
  // 3. Update Editor Profile & Pricing
  // ---------------------------------------------------------------------------
  if (input.action === "update_editor") {
    if (!isUuid(input.editor_id)) {
      return jsonResponse({ error: "Valid editor_id is required." }, 400, origin);
    }
    const avatarParsed = parseAvatarDataUrl(input.avatar_data_url);
    if (avatarParsed && !avatarParsed.ok) {
      return jsonResponse({ error: avatarParsed.error }, 400, origin);
    }

    const profileUpdates: Record<string, unknown> = {};
    if (typeof input.full_name === "string" && input.full_name.trim().length >= 2) {
      profileUpdates.full_name = input.full_name.trim().slice(0, 120);
    }
    if (avatarParsed && avatarParsed.ok) {
      const path = `${input.editor_id}/editor-profile.${avatarParsed.ext}`;
      const { error: upErr } = await adminClient.storage.from("avatars").upload(path, avatarParsed.bytes, {
        contentType: avatarParsed.contentType,
        upsert: true,
      });
      if (!upErr) profileUpdates.avatar_path = path;
    }

    if (Object.keys(profileUpdates).length > 0) {
      await adminClient.from("profiles").update(profileUpdates).eq("id", input.editor_id).eq("role", "editor");
    }

    const metaUpdates: Record<string, unknown> = {};
    if (typeof input.specialization === "string" && input.specialization.trim().length >= 2) {
      metaUpdates.specialization = input.specialization.trim().slice(0, 120);
    }
    if (typeof input.bio === "string") metaUpdates.bio = input.bio.trim().slice(0, 1000);
    if (input.portfolio_url !== undefined) metaUpdates.portfolio_url = safeHttpsUrl(input.portfolio_url);
    if (input.instagram_handle !== undefined) {
      metaUpdates.instagram_handle = typeof input.instagram_handle === "string"
        ? input.instagram_handle.trim().slice(0, 80) || null
        : null;
    }
    if (input.per_video_rate_paise !== undefined) {
      metaUpdates.per_video_rate_paise = Math.max(0, Math.round(Number(input.per_video_rate_paise || 0)));
    }
    if (input.per_project_rate_paise !== undefined) {
      metaUpdates.per_project_rate_paise = Math.max(0, Math.round(Number(input.per_project_rate_paise || 0)));
    }
    if (["available", "busy", "inactive"].includes(String(input.availability_status))) {
      metaUpdates.availability_status = String(input.availability_status);
    }

    const { error: updErr } = await adminClient
      .from("editor_profiles")
      .update(metaUpdates)
      .eq("user_id", input.editor_id);

    if (updErr) {
      return jsonResponse({ error: "Could not update editor profile." }, 500, origin);
    }
    return jsonResponse({ ok: true }, 200, origin);
  }

  // ---------------------------------------------------------------------------
  // 4. Activate / Deactivate / Suspend Editor Account
  // ---------------------------------------------------------------------------
  if (input.action === "set_editor_status") {
    if (!isUuid(input.editor_id)) {
      return jsonResponse({ error: "Valid editor_id is required." }, 400, origin);
    }
    const nextStatus = String(input.account_status || "");
    if (!["active", "inactive", "suspended"].includes(nextStatus)) {
      return jsonResponse({ error: "Status must be active, inactive, or suspended." }, 400, origin);
    }
    const banDuration = nextStatus === "active" ? "none" : "876000h";
    const profileStatus = nextStatus === "active" ? "active" : "blocked";

    const [{ error: banErr }, { error: profErr }, { error: epErr }] = await Promise.all([
      adminClient.auth.admin.updateUserById(input.editor_id, { ban_duration: banDuration }),
      adminClient.from("profiles").update({
        account_status: profileStatus,
        block_reason: nextStatus === "active" ? null : `Editor account ${nextStatus} by studio administration.`,
      }).eq("id", input.editor_id).eq("role", "editor"),
      adminClient.from("editor_profiles").update({ account_status: nextStatus }).eq("user_id", input.editor_id),
    ]);

    if (banErr || profErr || epErr) {
      return jsonResponse({ error: "Could not update editor account status." }, 500, origin);
    }
    return jsonResponse({ ok: true, account_status: nextStatus }, 200, origin);
  }

  // ---------------------------------------------------------------------------
  // 5. Secure Password Reset via Supabase Auth Recovery Email
  // ---------------------------------------------------------------------------
  if (input.action === "send_password_reset") {
    if (!isUuid(input.editor_id)) {
      return jsonResponse({ error: "Valid editor_id is required." }, 400, origin);
    }
    const { data: editorProfile } = await adminClient
      .from("profiles")
      .select("email, role")
      .eq("id", input.editor_id)
      .maybeSingle();

    if (!editorProfile || editorProfile.role !== "editor" || !editorProfile.email) {
      return jsonResponse({ error: "Editor account not found." }, 404, origin);
    }

    const anonClient = createClient(supabaseUrl, publicKey, {
      auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
    });
    const { error: resetErr } = await anonClient.auth.resetPasswordForEmail(editorProfile.email, {
      redirectTo: EDITOR_LOGIN_REDIRECT,
    });
    if (resetErr) {
      console.error("editor-admin-action: resetPasswordForEmail failed", { code: resetErr.code ?? "unknown" });
      return jsonResponse({ error: "Could not send password recovery email." }, 500, origin);
    }
    return jsonResponse({ ok: true, email: editorProfile.email }, 200, origin);
  }

  // ---------------------------------------------------------------------------
  // 6. Assign Project to Editor (Curated brief — zero private client leaks)
  // ---------------------------------------------------------------------------
  if (input.action === "assign_project") {
    if (!isUuid(input.project_id) || !isUuid(input.editor_id)) {
      return jsonResponse({ error: "Valid project_id and editor_id are required." }, 400, origin);
    }
    const payoutPaise = Math.max(0, Math.round(Number(input.editor_payout_paise ?? 0)));
    const brief = typeof input.brief_for_editor === "string" ? input.brief_for_editor.trim().slice(0, 4000) : "";
    const roleLabel = typeof input.role_label === "string" && input.role_label.trim().length >= 2
      ? input.role_label.trim().slice(0, 80)
      : "Lead Editor";
    const sourceUrl = safeHttpsUrl(input.source_url);
    const dueDate = typeof input.due_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.due_date)
      ? input.due_date
      : null;

    const { data: saved, error: assignErr } = await adminClient
      .from("editor_assignments")
      .upsert({
        project_id: input.project_id,
        editor_id: input.editor_id,
        assigned_by: auth.user.id,
        role_label: roleLabel,
        brief_for_editor: brief,
        source_url: sourceUrl,
        due_date: dueDate,
        editor_payout_paise: payoutPaise,
      }, { onConflict: "project_id,editor_id" })
      .select("*")
      .single();

    if (assignErr) {
      return jsonResponse({ error: "Could not save project assignment." }, 500, origin);
    }
    return jsonResponse({ ok: true, assignment: saved }, 200, origin);
  }

  // ---------------------------------------------------------------------------
  // 7. Admin Review Delivery (Approve / Complete / Revision Requested)
  // ---------------------------------------------------------------------------
  if (input.action === "review_assignment") {
    if (!isUuid(input.assignment_id)) {
      return jsonResponse({ error: "Valid assignment_id is required." }, 400, origin);
    }
    const decision = String(input.decision || "");
    if (!["approved", "completed", "revision_requested"].includes(decision)) {
      return jsonResponse({ error: "Invalid review decision." }, 400, origin);
    }
    const updates: Record<string, unknown> = { status: decision };
    if (decision === "revision_requested") {
      updates.revision_note = typeof input.revision_note === "string"
        ? input.revision_note.trim().slice(0, 2000) || "Please address requested refinements."
        : "Please address requested refinements.";
    } else {
      updates.revision_note = null;
      updates.approved_at = new Date().toISOString();
    }
    const { data: updated, error: revErr } = await adminClient
      .from("editor_assignments")
      .update(updates)
      .eq("id", input.assignment_id)
      .select("*")
      .maybeSingle();

    if (revErr || !updated) {
      return jsonResponse({ error: "Could not update assignment review status." }, 500, origin);
    }
    return jsonResponse({ ok: true, assignment: updated }, 200, origin);
  }

  // ---------------------------------------------------------------------------
  // 8. Toggle Editor Assignment Payout (Pending <-> Paid)
  // ---------------------------------------------------------------------------
  if (input.action === "toggle_payout") {
    if (!isUuid(input.assignment_id)) {
      return jsonResponse({ error: "Valid assignment_id is required." }, 400, origin);
    }
    const nextStatus = input.payout_status === "paid" ? "paid" : "pending";
    const { data: updated, error: payErr } = await adminClient
      .from("editor_assignments")
      .update({
        payout_status: nextStatus,
        paid_at: nextStatus === "paid" ? new Date().toISOString() : null,
      })
      .eq("id", input.assignment_id)
      .select("*")
      .maybeSingle();

    if (payErr || !updated) {
      return jsonResponse({ error: "Could not update payout status." }, 500, origin);
    }
    return jsonResponse({ ok: true, assignment: updated }, 200, origin);
  }

  return jsonResponse({ error: "Unsupported editor management action." }, 400, origin);
});
