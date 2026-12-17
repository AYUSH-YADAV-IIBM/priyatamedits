(async function loadPublishedPortfolio() {
  const projectUrl = "https://fsigcsdmaerpvyqyszwx.supabase.co";
  const config = window.PRIYATAM_SUPABASE_CONFIG;
  if (!config || config.url !== projectUrl ||
      typeof config.publishableKey !== "string" ||
      !config.publishableKey.startsWith("sb_publishable_")) {
    console.warn("Live portfolio configuration is unavailable; showing the built-in work.");
    return;
  }

  try {
    const { createClient } = await import(
      "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm"
    );
    const supabase = createClient(projectUrl, config.publishableKey, {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false
      }
    });
    const { data, error } = await supabase
      .from("portfolio_items")
      .select("title, category, description, media_url")
      .eq("published", true)
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: false });

    if (error) {
      console.warn("Live portfolio unavailable; showing the built-in work.", {
        code: error.code,
        status: error.status
      });
      return;
    }

    const labels = {
      client: "Client Project",
      agency: "Agency Work",
      ai: "AI / Faceless"
    };
    const grouped = { client: [], agency: [], ai: [] };
    (data || []).forEach((item) => {
      if (!grouped[item.category]) return;
      grouped[item.category].push({
        title: item.title,
        type: labels[item.category],
        createdFor: "Featured work",
        description: item.description || "A selected Priyatam Edits project.",
        file: item.media_url
      });
    });

    Object.keys(grouped).forEach((category) => {
      if (grouped[category].length) {
        portfolioData[category].videos = grouped[category];
      }
    });
    renderPortfolio(currentCategory);
  } catch (error) {
    console.warn("Live portfolio could not be loaded; showing the built-in work.", {
      name: error?.name
    });
  }
})();
