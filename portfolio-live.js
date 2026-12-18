import { escapeHTML, getPortalClient } from "./portal-core.js";

(async function initializePublicPortfolio() {
  const projectUrl = "https://fsigcsdmaerpvyqyszwx.supabase.co";
  const projectOrigin = new URL(projectUrl).origin;
  const categories = new Set(["client", "agency", "ai"]);
  const mimeTypes = new Set(["video/mp4", "video/quicktime", "video/webm"]);
  const categoryLabels = {
    client: "Client Project",
    agency: "Agency Work",
    ai: "AI - Faceless"
  };

  let client = null;
  let loadSequenceId = 0;
  let currentViewerId = null;
  let initialized = false;

  async function getValidAccessToken() {
    if (!client) return null;
    try {
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      if (sessionError) return null;

      let session = sessionData?.session || null;
      if (!session?.access_token || !session?.user?.id) return null;

      const nowSeconds = Math.floor(Date.now() / 1000);
      const expiresSoon = !session.expires_at || session.expires_at - nowSeconds < 60;
      if (expiresSoon) {
        const { data: refreshed, error: refreshError } = await client.auth.refreshSession();
        if (refreshError || !refreshed?.session?.access_token) return null;
        session = refreshed.session;
      }

      return session.access_token;
    } catch {
      return null;
    }
  }

  async function requestPortfolio(config, accessToken) {
    const headers = { apikey: config.publishableKey };
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
    return fetch(`${projectUrl}/functions/v1/public-portfolio`, {
      method: "GET",
      headers,
      cache: "no-store"
    });
  }

  async function loadPortfolio() {
    const requestId = ++loadSequenceId;

    try {
      const config = window.PRIYATAM_SUPABASE_CONFIG;
      if (!config || config.url !== projectUrl ||
          typeof config.publishableKey !== "string" ||
          !config.publishableKey.startsWith("sb_publishable_")) {
        throw new Error("Portfolio configuration is unavailable.");
      }
      if (typeof window.showPublicPortfolio !== "function" ||
          typeof window.showPublicPortfolioUnavailable !== "function") {
        throw new Error("Portfolio rendering is unavailable.");
      }

      let accessToken = await getValidAccessToken();
      if (requestId !== loadSequenceId) return;

      let response = await requestPortfolio(config, accessToken);
      if (requestId !== loadSequenceId) return;

      if (response.status === 401 && accessToken && client) {
        let nextToken = null;
        try {
          const { data: refreshed, error: refreshError } = await client.auth.refreshSession();
          if (!refreshError && refreshed?.session?.access_token &&
              refreshed.session.access_token !== accessToken) {
            nextToken = refreshed.session.access_token;
          }
        } catch {
          nextToken = null;
        }
        if (requestId !== loadSequenceId) return;

        accessToken = nextToken;
        response = await requestPortfolio(config, accessToken);
        if (requestId !== loadSequenceId) return;
      }

      if (!response.ok) {
        const error = new Error("The public portfolio request failed.");
        error.status = response.status;
        throw error;
      }

      const result = await response.json();
      if (requestId !== loadSequenceId) return;
      if (!result || !Array.isArray(result.videos) || result.videos.length > 60) {
        throw new Error("The public portfolio response is invalid.");
      }

      const allowMembersOnly = Boolean(accessToken && result.viewerAuthenticated === true);
      const grouped = { client: [], agency: [], ai: [] };
      const orderedVideos = [];
      for (const item of result.videos) {
        const visibility = item?.visibility === "MEMBERS_ONLY"
          ? "MEMBERS_ONLY"
          : item?.visibility === "SPECIFIC_CLIENT"
            ? "SPECIFIC_CLIENT"
            : item?.visibility === "PUBLIC"
              ? "PUBLIC"
              : null;
        if (!item || typeof item !== "object" ||
            !categories.has(item.category) ||
            typeof item.title !== "string" ||
            item.title.length > 160 ||
            typeof item.description !== "string" ||
            item.description.length > 2000 ||
            typeof item.createdFor !== "string" ||
            item.createdFor.length > 160 ||
            !visibility ||
            ((visibility === "MEMBERS_ONLY" || visibility === "SPECIFIC_CLIENT") && !allowMembersOnly) ||
            !mimeTypes.has(item.mimeType) ||
            typeof item.signedUrl !== "string") {
          throw new Error("The public portfolio response contains an invalid item.");
        }

        let signedUrl;
        try {
          signedUrl = new URL(item.signedUrl);
        } catch {
          throw new Error("The public portfolio response contains an invalid URL.");
        }
        if (signedUrl.origin !== projectOrigin ||
            !signedUrl.pathname.startsWith("/storage/v1/object/sign/portfolio-media/")) {
          throw new Error("The public portfolio response contains an unauthorized URL.");
        }

        const entry = {
          title: item.title,
          category: item.category,
          type: categoryLabels[item.category],
          createdFor: item.createdFor,
          description: item.description,
          visibility,
          displayOrder: Number.isSafeInteger(item.displayOrder) ? item.displayOrder : 0,
          mimeType: item.mimeType,
          signedUrl: signedUrl.href
        };
        grouped[item.category].push(entry);
        orderedVideos.push(entry);
      }

      window.showPublicPortfolio(grouped, allowMembersOnly, orderedVideos);
    } catch (error) {
      if (requestId !== loadSequenceId) return;
      window.showPublicPortfolioUnavailable?.();
      console.error("Could not load the portfolio.", {
        code: error?.code,
        status: error?.status
      });
    }
  }

  try {
    client = getPortalClient({ reuseAuthClient: true });
    const { data: initialSessionData } = await client.auth.getSession();
    currentViewerId = initialSessionData?.session?.user?.id || null;

    client.auth.onAuthStateChange((event, session) => {
      const nextViewerId = session?.user?.id || null;
      if (!initialized && event === "INITIAL_SESSION") {
        initialized = true;
        currentViewerId = nextViewerId;
        void loadPortfolio();
        return;
      }
      if (event === "SIGNED_OUT") {
        currentViewerId = null;
        void loadPortfolio();
        return;
      }
      if (event === "SIGNED_IN" || event === "USER_UPDATED" ||
          (event === "TOKEN_REFRESHED" && nextViewerId !== currentViewerId)) {
        currentViewerId = nextViewerId;
        void loadPortfolio();
      }
    });
  } catch {
    client = null;
  }

  if (!initialized) {
    initialized = true;
    await loadPortfolio();
  }
})();
