import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://priyatamedits.in",
  "https://www.priyatamedits.in",
]);
const categories = new Set(["client", "agency", "ai"]);
const memberRoles = new Set(["customer", "admin"]);
const mediaTypes: Record<string, string> = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};
const publicSignedUrlLifetimeSeconds = 600;
const memberSignedUrlLifetimeSeconds = 120;
const maxPublicItems = 60;

type PortfolioVisibility = "PUBLIC" | "MEMBERS_ONLY";

type PortfolioRow = {
  title: string;
  category: string;
  description: string;
  created_for: string;
  storage_path: string;
  visibility: PortfolioVisibility;
  published: boolean;
  display_order: number;
  created_at: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePortfolioRow(value: unknown, isMember: boolean): PortfolioRow | null {
  if (!isRecord(value)) return null;

  const {
    title,
    category,
    description,
    created_for,
    storage_path,
    visibility,
    published,
    display_order,
    created_at,
  } = value;
  const isAllowedVisibility = visibility === "PUBLIC" || (isMember && visibility === "MEMBERS_ONLY");
  if (typeof title !== "string" ||
      title.length > 160 ||
      typeof category !== "string" ||
      !categories.has(category) ||
      typeof description !== "string" ||
      description.length > 2000 ||
      typeof created_for !== "string" ||
      created_for.length > 160 ||
      typeof storage_path !== "string" ||
      !/^portfolio\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(storage_path) ||
      storage_path.split("/").some((part) => !part || part === "." || part === "..") ||
      !isAllowedVisibility ||
      published !== true ||
      typeof display_order !== "number" ||
      !Number.isSafeInteger(display_order) ||
      typeof created_at !== "string") {
    return null;
  }
  return {
    title,
    category,
    description,
    created_for,
    storage_path,
    visibility,
    published,
    display_order,
    created_at,
  };
}

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Vary": "Origin, Authorization",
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
      "Cache-Control": "private, no-store",
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins.has(origin)) {
    return jsonResponse({ error: "origin_not_allowed" }, 403, origin);
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (request.method !== "GET") {
    return jsonResponse({ error: "method_not_allowed" }, 405, origin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")
    ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    console.error("Public portfolio service configuration is unavailable.");
    return jsonResponse({ error: "portfolio_unavailable" }, 500, origin);
  }

  try {
    const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const authHeader = request.headers.get("authorization");
    let userClient: ReturnType<typeof createClient> | null = null;
    if (authHeader !== null) {
      const tokenMatch = authHeader.match(/^Bearer\s+(\S+)$/i);
      if (!tokenMatch) {
        return jsonResponse({ error: "authentication_required" }, 401, origin);
      }

      const accessToken = tokenMatch[1];
      const authClient = createClient(supabaseUrl, anonKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data: userData, error: userError } = await authClient.auth.getUser(accessToken);
      if (userError || !userData?.user) {
        return jsonResponse({ error: "authentication_required" }, 401, origin);
      }

      const { data: profile, error: profileError } = await serviceClient
        .from("profiles")
        .select("role")
        .eq("id", userData.user.id)
        .maybeSingle();
      if (profileError) {
        console.error("Could not verify portfolio viewer profile.", { code: profileError.code });
        return jsonResponse({ error: "portfolio_unavailable" }, 500, origin);
      }
      if (!profile || !memberRoles.has(profile.role)) {
        return jsonResponse({ error: "access_denied" }, 403, origin);
      }

      userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: `Bearer ${accessToken}` } },
        auth: { autoRefreshToken: false, persistSession: false },
      });
    }

    const isMember = userClient !== null;
    const allowedVisibilities: PortfolioVisibility[] = isMember
      ? ["PUBLIC", "MEMBERS_ONLY"]
      : ["PUBLIC"];

    const { data, error } = await serviceClient
      .from("portfolio_items")
      .select("title, category, description, created_for, storage_path, visibility, published, display_order, created_at")
      .in("visibility", allowedVisibilities)
      .eq("published", true)
      .not("storage_path", "is", null)
      .in("category", [...categories])
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: false })
      .limit(maxPublicItems);

    if (error) {
      console.error("Could not read portfolio items.", { code: error.code });
      return jsonResponse({ error: "portfolio_unavailable" }, 500, origin);
    }

    const parsedRows = (data || []).map((row) => parsePortfolioRow(row, isMember));
    if (parsedRows.some((row) => row === null)) {
      console.error("A portfolio record failed validation.");
      return jsonResponse({ error: "portfolio_unavailable" }, 500, origin);
    }
    const rows = parsedRows.filter((row): row is PortfolioRow => row !== null);

    const settledVideos = await Promise.allSettled(rows.map(async (row) => {
      const extension = row.storage_path.split(".").pop()?.toLowerCase() || "";
      const mimeType = mediaTypes[extension];
      if (!mimeType) {
        console.error("Skipping portfolio video with unsupported media type.", {
          extension,
        });
        return null;
      }

      if (row.visibility === "MEMBERS_ONLY" && !userClient) {
        return null;
      }
      const signingClient = row.visibility === "MEMBERS_ONLY" ? userClient! : serviceClient;
      const ttlSeconds = row.visibility === "MEMBERS_ONLY"
        ? memberSignedUrlLifetimeSeconds
        : publicSignedUrlLifetimeSeconds;

      const { data: signed, error: signedError } = await signingClient.storage
        .from("portfolio-media")
        .createSignedUrl(row.storage_path, ttlSeconds);
      if (signedError || !signed?.signedUrl) {
        console.error("Could not sign a portfolio video.", {
          code: signedError?.code,
          visibility: row.visibility,
        });
        return null;
      }

      return {
        title: row.title,
        category: row.category,
        description: row.description,
        createdFor: row.created_for,
        visibility: row.visibility,
        displayOrder: row.display_order,
        mimeType,
        signedUrl: signed.signedUrl,
      };
    }));

    const videos = settledVideos.flatMap((result) => {
      if (result.status === "rejected") {
        console.error("Unexpected error preparing a portfolio video.");
        return [];
      }
      return result.value ? [result.value] : [];
    });

    return jsonResponse({ videos, viewerAuthenticated: isMember }, 200, origin);
  } catch (error) {
    console.error("Public portfolio request failed.", {
      code: error instanceof Error ? error.message : "unknown_error",
    });
    return jsonResponse({ error: "portfolio_unavailable" }, 500, origin);
  }
});
