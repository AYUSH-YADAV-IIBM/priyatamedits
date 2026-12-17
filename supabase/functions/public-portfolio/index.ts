import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://priyatamedits.in",
  "https://www.priyatamedits.in",
]);
const categories = new Set(["client", "agency", "ai"]);
const mediaTypes: Record<string, string> = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};
const signedUrlLifetimeSeconds = 600;
const maxPublicItems = 60;

type PortfolioRow = {
  title: string;
  category: string;
  description: string;
  created_for: string;
  storage_path: string;
  display_order: number;
  created_at: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePortfolioRow(value: unknown): PortfolioRow | null {
  if (!isRecord(value)) return null;

  const { title, category, description, created_for, storage_path, display_order, created_at } = value;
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
      typeof display_order !== "number" ||
      !Number.isSafeInteger(display_order) ||
      typeof created_at !== "string") {
    return null;
  }
  return { title, category, description, created_for, storage_path, display_order, created_at };
}

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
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
      "Cache-Control": "no-store",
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
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("Public portfolio service configuration is unavailable.");
    return jsonResponse({ error: "portfolio_unavailable" }, 500, origin);
  }

  try {
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await supabase
      .from("portfolio_items")
      .select("title, category, description, created_for, storage_path, display_order, created_at")
      .eq("published", true)
      .not("storage_path", "is", null)
      .in("category", [...categories])
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: false })
      .limit(maxPublicItems);

    if (error) {
      console.error("Could not read published portfolio items.", { code: error.code });
      return jsonResponse({ error: "portfolio_unavailable" }, 500, origin);
    }

    const parsedRows = (data || []).map(parsePortfolioRow);
    if (parsedRows.some((row) => row === null)) {
      console.error("A published portfolio record failed validation.");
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

      const { data: signed, error: signedError } = await supabase.storage
        .from("portfolio-media")
        .createSignedUrl(row.storage_path, signedUrlLifetimeSeconds);
      if (signedError || !signed?.signedUrl) {
        console.error("Could not sign a published portfolio video.", {
          code: signedError?.code,
        });
        return null;
      }

      return {
        title: row.title,
        category: row.category,
        description: row.description,
        createdFor: row.created_for,
        displayOrder: row.display_order,
        mimeType,
        signedUrl: signed.signedUrl,
      };
    }));

    const videos = settledVideos.flatMap((result) => {
      if (result.status === "rejected") {
        console.error("Unexpected error preparing a published portfolio video.");
        return [];
      }
      return result.value ? [result.value] : [];
    });

    return jsonResponse({ videos }, 200, origin);
  } catch (error) {
    console.error("Public portfolio request failed.", {
      code: error instanceof Error ? error.message : "unknown_error",
    });
    return jsonResponse({ error: "portfolio_unavailable" }, 500, origin);
  }
});
