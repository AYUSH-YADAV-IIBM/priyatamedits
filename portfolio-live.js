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

    const response = await fetch(`${projectUrl}/functions/v1/public-portfolio`, {
      method: "GET",
      headers: { apikey: config.publishableKey },
      cache: "no-store"
    });
    if (!response.ok) {
      const error = new Error("The public portfolio request failed.");
      error.status = response.status;
      throw error;
    }

    const result = await response.json();
    if (!result || !Array.isArray(result.videos) || result.videos.length > 60) {
      throw new Error("The public portfolio response is invalid.");
    }

    const grouped = { client: [], agency: [], ai: [] };
    for (const item of result.videos) {
      if (!item || typeof item !== "object" ||
          !categories.has(item.category) ||
          typeof item.title !== "string" ||
          item.title.length > 160 ||
          typeof item.description !== "string" ||
          item.description.length > 2000 ||
          typeof item.createdFor !== "string" ||
          item.createdFor.length > 160 ||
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

      grouped[item.category].push({
        title: item.title,
        type: categoryLabels[item.category],
        createdFor: item.createdFor,
        description: item.description,
        mimeType: item.mimeType,
        signedUrl: signedUrl.href
      });
    }

    window.showPublicPortfolio(grouped);
  } catch (error) {
    window.showPublicPortfolioUnavailable?.();
    console.error("Could not load the public portfolio.", {
      code: error?.code,
      status: error?.status
    });
  }
})();
