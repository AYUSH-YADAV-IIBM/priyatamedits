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

async function fetchAdminAuditLogsSafely(
  supabaseUrl: string,
  publicKey: string,
  authHeader: string | null,
): Promise<unknown[]> {
  if (!authHeader) return [];
  try {
    const userClient = createClient(supabaseUrl, publicKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
    });
    const { data, error } = await userClient.rpc("get_admin_audit_logs", { p_limit: 50 });
    return !error && Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

async function hasBusinessHistory(
  adminClient: ReturnType<typeof createAdminClient>,
  userId: string,
): Promise<boolean> {
  const checks = await Promise.all([
    adminClient.from("bookings").select("id", { count: "exact", head: true }).eq("client_id", userId),
    adminClient.from("booking_payments").select("id", { count: "exact", head: true }).eq("client_id", userId),
    adminClient.from("payment_requests").select("id", { count: "exact", head: true }).eq("client_id", userId),
    adminClient.from("projects").select("id", { count: "exact", head: true }).eq("client_id", userId),
    adminClient.from("service_requests").select("id", { count: "exact", head: true }).eq("client_id", userId),
    adminClient.from("booking_messages").select("id", { count: "exact", head: true }).eq("sender_id", userId),
    adminClient.from("project_messages").select("id", { count: "exact", head: true }).eq("sender_id", userId),
    adminClient.from("revision_requests").select("id", { count: "exact", head: true }).eq("requested_by", userId),
  ]);

  return checks.some((res) => (res.count ?? 0) > 0);
}

async function removeUserAvatars(
  adminClient: ReturnType<typeof createAdminClient>,
  userId: string,
): Promise<void> {
  try {
    const { data: files } = await adminClient.storage.from("avatars").list(userId, { limit: 100 });
    const paths = (files ?? [])
      .filter((f) => typeof f?.name === "string" && f.name.length > 0)
      .map((f) => `${userId}/${f.name}`);
    if (paths.length > 0) {
      await adminClient.storage.from("avatars").remove(paths);
    }
  } catch {
    // Non-fatal cleanup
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
    return jsonResponse({ error: "User management service unavailable." }, 500, origin);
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

  const body = await readBoundedJson(req, 8192);
  if (!body.ok) {
    return jsonResponse({ error: "Invalid request payload." }, body.status, origin);
  }
  const input = body.value;
  if (!isRecord(input) || typeof input.action !== "string") {
    return jsonResponse({ error: "Invalid action request." }, 400, origin);
  }

  // 1. Paginated directory + search + signed avatar URLs + stats
  if (input.action === "list_users") {
    const rawPage = Number(input.page ?? 1);
    const rawSize = Number(input.page_size ?? 20);
    const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
    const pageSize = Number.isInteger(rawSize) && rawSize >= 1 && rawSize <= 100 ? rawSize : 20;
    const search = typeof input.search === "string" ? input.search.trim().toLowerCase() : "";
    const statusFilter = typeof input.status_filter === "string" ? input.status_filter.trim().toLowerCase() : "";

    const [
      { data: profiles, error: profErr },
      { data: bookings },
      { data: projects },
      { data: serviceRequests },
      { data: bookingPayments },
      auditLogs,
    ] = await Promise.all([
      adminClient
        .from("profiles")
        .select("id, full_name, email, country_code, mobile_number, date_of_birth, avatar_path, role, account_status, blocked_at, block_reason, deleted_at, deletion_reason, created_at, updated_at")
        .order("created_at", { ascending: false }),
      adminClient
        .from("bookings")
        .select("id, client_id, service_request_id, project_id, booking_code, project_title, service_type, payment_status, order_status, total_quoted_paise, amount_paid_paise, created_at")
        .order("created_at", { ascending: false }),
      adminClient
        .from("projects")
        .select("id, client_id, title, status, progress, due_date, source_service_request_id, created_at")
        .order("created_at", { ascending: false }),
      adminClient
        .from("service_requests")
        .select("id, client_id, project_id, service_type, status, created_at")
        .order("created_at", { ascending: false }),
      adminClient
        .from("booking_payments")
        .select("id, client_id, booking_id, amount_paise, status, payment_gateway, raw_metadata, created_at")
        .order("created_at", { ascending: false }),
      fetchAdminAuditLogsSafely(supabaseUrl, publicKey, req.headers.get("authorization")),
    ]);

    if (profErr) {
      return jsonResponse({ error: "Could not load user directory." }, 500, origin);
    }

    const allUsers = profiles ?? [];
    const thirtyDaysAgo = Date.now() - 30 * 86400 * 1000;
    const stats = {
      total_users: allUsers.length,
      active_users: allUsers.filter((u) => u.account_status === "active").length,
      blocked_users: allUsers.filter((u) => u.account_status === "blocked").length,
      deleted_users: allUsers.filter((u) => u.account_status === "deleted").length,
      new_registrations: allUsers.filter((u) => new Date(u.created_at).getTime() >= thirtyDaysAgo).length,
    };

    const filtered = allUsers.filter((u) => {
      if (statusFilter && u.account_status !== statusFilter) return false;
      if (!search) return true;
      const fullMobile = `${u.country_code || ""}${u.mobile_number || ""}`.toLowerCase();
      return [
        u.full_name || "",
        u.email || "",
        u.mobile_number || "",
        fullMobile,
      ].some((val) => val.toLowerCase().includes(search));
    });

    const totalFiltered = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
    const safePage = Math.min(page, totalPages);
    const slice = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

    const groupByClient = <T extends { client_id?: string | null }>(rows: T[] | null | undefined) => {
      const map = new Map<string, T[]>();
      for (const row of rows ?? []) {
        if (!row?.client_id) continue;
        const arr = map.get(row.client_id) ?? [];
        arr.push(row);
        map.set(row.client_id, arr);
      }
      return map;
    };

    const bookingsByClient = groupByClient(bookings);
    const projectsByClient = groupByClient(projects);
    const requestsByClient = groupByClient(serviceRequests);
    const paymentsByClient = groupByClient(bookingPayments);

    const enriched = await Promise.all(slice.map(async (u) => {
      let avatarUrl: string | null = null;
      if (typeof u.avatar_path === "string" && u.avatar_path) {
        const { data: signed } = await adminClient.storage.from("avatars").createSignedUrl(u.avatar_path, 900);
        avatarUrl = signed?.signedUrl ?? null;
      }
      const userBookings = bookingsByClient.get(u.id) ?? [];
      const userProjects = projectsByClient.get(u.id) ?? [];
      const userRequests = requestsByClient.get(u.id) ?? [];
      const userPayments = paymentsByClient.get(u.id) ?? [];

      const unlinkedBookingsCount = userBookings.filter((b) => !b.service_request_id).length;
      const totalRequests = userRequests.length + unlinkedBookingsCount;
      const pendingRequests =
        userRequests.filter((r) => ["pending", "accepted"].includes(String(r.status || ""))).length +
        userBookings.filter((b) =>
          !b.service_request_id &&
          ["quote_pending", "payment_requested", "failed"].includes(String(b.payment_status || "")) &&
          !["cancelled", "refunded"].includes(String(b.order_status || ""))
        ).length;

      const totalProjects = userProjects.length;
      const completedProjects = userProjects.filter((p) => p.status === "completed").length;
      const activeProjects = userProjects.filter((p) => ["planned", "in_progress", "review"].includes(String(p.status || ""))).length;

      let totalPaidPaise = 0;
      for (const p of userPayments) {
        if (p.status === "captured" || p.status === "partially_refunded") {
          const refunded = isRecord(p.raw_metadata) && Number.isFinite(Number(p.raw_metadata.refunded_paise))
            ? Math.max(0, Math.round(Number(p.raw_metadata.refunded_paise)))
            : 0;
          totalPaidPaise += Math.max(0, Number(p.amount_paise || 0) - refunded);
        }
      }

      const recentActivity = [
        ...userBookings.map((b) => ({
          type: "booking",
          label: `Booking ${b.booking_code} · ${b.project_title}`,
          status: b.payment_status,
          at: b.created_at,
        })),
        ...userRequests.map((r) => ({
          type: "service_request",
          label: `Request · ${r.service_type}`,
          status: r.status,
          at: r.created_at,
        })),
        ...userProjects.map((p) => ({
          type: "project",
          label: `Project · ${p.title}`,
          status: p.status,
          at: p.created_at,
        })),
        ...userPayments
          .filter((p) => p.status === "captured" || p.status === "partially_refunded")
          .map((p) => ({
            type: "payment",
            label: `Payment ₹${(Number(p.amount_paise || 0) / 100).toLocaleString("en-IN")}`,
            status: p.status,
            at: p.created_at,
          })),
      ]
        .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
        .slice(0, 8);

      return {
        ...u,
        avatar_url: avatarUrl,
        booking_count: userBookings.length,
        bookings: userBookings.slice(0, 20),
        profile_stats: {
          total_requests: totalRequests,
          pending_requests: pendingRequests,
          total_projects: totalProjects,
          active_projects: activeProjects,
          completed_projects: completedProjects,
          total_paid_paise: totalPaidPaise,
        },
        recent_activity: recentActivity,
      };
    }));

    return jsonResponse({
      stats,
      users: enriched,
      pagination: {
        page: safePage,
        page_size: pageSize,
        total_items: totalFiltered,
        total_pages: totalPages,
      },
      audit_logs: Array.isArray(auditLogs) ? auditLogs : [],
    }, 200, origin);
  }

  // Remaining actions require target_user_id and prohibit self-targeting or admin-targeting.
  if (!isUuid(input.target_user_id)) {
    return jsonResponse({ error: "A valid target_user_id is required." }, 400, origin);
  }
  const targetUserId = input.target_user_id;
  if (targetUserId === auth.user.id) {
    return jsonResponse({ error: "Administrators cannot block or delete their own account." }, 403, origin);
  }

  const { data: targetProfile, error: targetErr } = await adminClient
    .from("profiles")
    .select("*")
    .eq("id", targetUserId)
    .maybeSingle();

  if (targetErr || !targetProfile) {
    return jsonResponse({ error: "Target user account not found." }, 404, origin);
  }
  if (targetProfile.role === "admin") {
    return jsonResponse({ error: "Administrator accounts cannot be blocked or deleted here." }, 403, origin);
  }

  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";

  // 2. Block customer account
  if (input.action === "block_user") {
    if (targetProfile.account_status === "deleted") {
      return jsonResponse({ error: "Deleted accounts cannot be blocked." }, 409, origin);
    }
    const { error: updErr } = await adminClient
      .from("profiles")
      .update({
        account_status: "blocked",
        blocked_at: new Date().toISOString(),
        blocked_by: auth.user.id,
        block_reason: reason || "Blocked by studio administration",
      })
      .eq("id", targetUserId);

    if (updErr) {
      return jsonResponse({ error: "Could not block user account." }, 500, origin);
    }

    await adminClient.rpc("record_admin_audit_log", {
      p_admin_id: auth.user.id,
      p_target_user_id: targetUserId,
      p_action: "block_user",
      p_reason: reason || "Blocked by studio administration",
      p_target_snapshot: {
        email: targetProfile.email,
        full_name: targetProfile.full_name,
        previous_status: targetProfile.account_status,
      },
    });

    return jsonResponse({ ok: true, account_status: "blocked", target_user_id: targetUserId }, 200, origin);
  }

  // 3. Unblock customer account
  if (input.action === "unblock_user") {
    if (targetProfile.account_status === "deleted") {
      return jsonResponse({ error: "Deleted accounts cannot be unblocked." }, 409, origin);
    }
    await adminClient.auth.admin.updateUserById(targetUserId, { ban_duration: "none" }).catch(() => null);

    const { error: updErr } = await adminClient
      .from("profiles")
      .update({
        account_status: "active",
        blocked_at: null,
        blocked_by: null,
        block_reason: "",
      })
      .eq("id", targetUserId);

    if (updErr) {
      return jsonResponse({ error: "Could not unblock user account." }, 500, origin);
    }

    await adminClient.rpc("record_admin_audit_log", {
      p_admin_id: auth.user.id,
      p_target_user_id: targetUserId,
      p_action: "unblock_user",
      p_reason: reason || "Unblocked by studio administration",
      p_target_snapshot: {
        email: targetProfile.email,
        full_name: targetProfile.full_name,
        previous_status: targetProfile.account_status,
      },
    });

    return jsonResponse({ ok: true, account_status: "active", target_user_id: targetUserId }, 200, origin);
  }

  // 4. Permanently delete bot/spam account OR safely anonymize if business history exists
  if (input.action === "delete_user") {
    if (input.confirmed !== true) {
      return jsonResponse({ error: "Explicit deletion confirmation is required." }, 400, origin);
    }

    await removeUserAvatars(adminClient, targetUserId);
    const hasHistory = await hasBusinessHistory(adminClient, targetUserId);

    if (!hasHistory) {
      // Bot / zero-history account: record audit entry first, then hard-delete via Auth Admin API.
      const { error: auditErr } = await adminClient.rpc("record_admin_audit_log", {
        p_admin_id: auth.user.id,
        p_target_user_id: targetUserId,
        p_action: "delete_user",
        p_reason: reason || "Deleted spam/unused account by studio administration",
        p_target_snapshot: {
          email: targetProfile.email,
          full_name: targetProfile.full_name,
          had_business_history: false,
        },
      });
      if (auditErr) {
        return jsonResponse({ error: "Could not write audit log before deletion." }, 500, origin);
      }

      const { error: delAuthErr } = await adminClient.auth.admin.deleteUser(targetUserId);
      if (delAuthErr) {
        return jsonResponse({ error: "Auth user deletion failed." }, 502, origin);
      }

      return jsonResponse({ ok: true, mode: "hard_deleted", target_user_id: targetUserId }, 200, origin);
    }

    // Account has bookings, payments, projects, or messages: preserve financial/business history & anonymize PII.
    const anonymizedEmail = `deleted+${targetUserId.slice(0, 8)}@deleted.invalid`;
    const { error: banErr } = await adminClient.auth.admin.updateUserById(targetUserId, {
      email: anonymizedEmail,
      email_confirm: true,
      ban_duration: "876600h",
      user_metadata: { full_name: "Deleted User", deleted: true },
    });
    if (banErr) {
      return jsonResponse({ error: "Could not disable auth credentials for user deletion." }, 502, origin);
    }

    const { error: anonErr } = await adminClient
      .from("profiles")
      .update({
        account_status: "deleted",
        deleted_at: new Date().toISOString(),
        deleted_by: auth.user.id,
        deletion_reason: reason || "Account deleted (business history preserved)",
        full_name: "Deleted User",
        email: anonymizedEmail,
        mobile_number: null,
        date_of_birth: null,
        avatar_path: null,
        blocked_at: null,
        blocked_by: null,
        block_reason: "",
      })
      .eq("id", targetUserId);

    if (anonErr) {
      return jsonResponse({ error: "Could not finalize deleted user anonymization." }, 500, origin);
    }

    await adminClient.rpc("record_admin_audit_log", {
      p_admin_id: auth.user.id,
      p_target_user_id: targetUserId,
      p_action: "anonymize_deleted_user",
      p_reason: reason || "Account deleted (business history preserved)",
      p_target_snapshot: {
        had_business_history: true,
        previous_status: targetProfile.account_status,
      },
    });

    return jsonResponse({ ok: true, mode: "anonymized_preserved_history", target_user_id: targetUserId }, 200, origin);
  }

  return jsonResponse({ error: "Unsupported user management action." }, 400, origin);
});
