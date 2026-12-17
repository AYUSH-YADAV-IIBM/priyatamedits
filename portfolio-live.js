(async function initializePrivatePortfolio() {
  const projectUrl = "https://fsigcsdmaerpvyqyszwx.supabase.co";
  const bucketName = "portfolio-media";
  const categories = new Set(["client", "agency", "ai"]);
  let supabase;
  let loadId = 0;

  const lockPortfolio = (message) => {
    window.showLockedPortfolio?.(message);
  };

  async function loadAuthorizedPortfolio(session) {
    const currentLoadId = ++loadId;
    if (!session?.user?.id) {
      lockPortfolio();
      return;
    }

    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;
    if (!userData.user || userData.user.id !== session.user.id) {
      lockPortfolio("Your sign-in could not be verified. Please sign in again.");
      return;
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", userData.user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!profile || !["customer", "admin"].includes(profile.role)) {
      lockPortfolio("This account does not have access to the portfolio.");
      return;
    }

    const { data: items, error: itemsError } = await supabase
      .from("portfolio_items")
      .select("title, category, description, created_for, storage_path, display_order, created_at")
      .eq("published", true)
      .not("storage_path", "is", null)
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: false });
    if (itemsError) throw itemsError;

    const grouped = { client: [], agency: [], ai: [] };
    for (const item of items || []) {
      if (!categories.has(item.category) ||
          typeof item.storage_path !== "string" ||
          !item.storage_path.startsWith("portfolio/") ||
          item.storage_path.split("/").some((part) => !part || part === "." || part === "..")) {
        continue;
      }

      const { data: signed, error: signedError } = await supabase.storage
        .from(bucketName)
        .createSignedUrl(item.storage_path, 120);
      if (signedError) {
        console.error("Could not create a private portfolio link.", { code: signedError.code });
        continue;
      }

      grouped[item.category].push({
        title: item.title,
        type: item.category === "client" ? "Client Project"
          : item.category === "agency" ? "Agency Work" : "AI / Faceless",
        createdFor: item.created_for,
        description: item.description,
        signedUrl: signed.signedUrl
      });
    }

    if (currentLoadId === loadId) {
      window.showAuthorizedPortfolio?.(grouped);
    }
  }

  try {
    lockPortfolio();
    const config = window.PRIYATAM_SUPABASE_CONFIG;
    if (!config || config.url !== projectUrl ||
        typeof config.publishableKey !== "string" ||
        !config.publishableKey.startsWith("sb_publishable_")) {
      throw new Error("Portfolio configuration is unavailable.");
    }

    const { createClient } = await import(
      "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm"
    );
    supabase = createClient(projectUrl, config.publishableKey, {
      auth: {
        autoRefreshToken: true,
        detectSessionInUrl: false,
        persistSession: true
      }
    });

    supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        loadId += 1;
        lockPortfolio();
      } else if (session && ["SIGNED_IN", "TOKEN_REFRESHED", "USER_UPDATED"].includes(event)) {
        window.setTimeout(() => {
          loadAuthorizedPortfolio(session).catch((error) => {
            lockPortfolio("The private portfolio could not be loaded. Please try again later.");
            console.error("Could not load the private portfolio.", { code: error?.code });
          });
        }, 0);
      }
    });

    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (sessionData.session) {
      await loadAuthorizedPortfolio(sessionData.session);
    } else {
      lockPortfolio();
    }
  } catch (error) {
    lockPortfolio("The private portfolio could not be loaded. Please try again later.");
    console.error("Private portfolio initialization failed.", { code: error?.code });
  }
})();
