import { getPortalClient } from "./portal-core.js";
import {
  clearNavProfileCache,
  computeInitials,
  extractFirstName,
  flushPendingAvatarForUser,
  getSignedAvatarUrl,
  readNavProfileCache,
  writeNavProfileCache,
} from "./account-utils.js";

const desktopSlot = document.getElementById("nav-auth-desktop");
const mobileSlot = document.getElementById("nav-auth-mobile");
const mobileDrawer = document.getElementById("mobile") || document.getElementById("mobile-menu");

if (desktopSlot || mobileSlot) {
  let client = null;
  let authCheckId = 0;
  let currentKey = "";
  let activeProfileState = null;

  function setHtmlAuthState(value) {
    document.documentElement.dataset.authState = value;
  }

  function createFallbackUserSvg() {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");

    const outer = document.createElementNS(svgNS, "circle");
    outer.setAttribute("cx", "12");
    outer.setAttribute("cy", "12");
    outer.setAttribute("r", "9");

    const head = document.createElementNS(svgNS, "circle");
    head.setAttribute("cx", "12");
    head.setAttribute("cy", "9");
    head.setAttribute("r", "3");

    const shoulders = document.createElementNS(svgNS, "path");
    shoulders.setAttribute("d", "M6.5 19c.9-3.1 3-4.7 5.5-4.7s4.6 1.6 5.5 4.7");

    svg.append(outer, head, shoulders);
    return svg;
  }

  function createChevronIcon() {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.classList.add("nav-profile__chevron");

    const path = document.createElementNS(svgNS, "path");
    path.setAttribute("d", "M4 6l4 4 4-4");
    svg.appendChild(path);
    return svg;
  }

  function closeMobileDrawer() {
    if (!mobileDrawer) return;
    mobileDrawer.classList.remove("open", "is-open");
    if (mobileDrawer.id === "mobile-menu") {
      mobileDrawer.setAttribute("aria-hidden", "true");
      const toggle = document.getElementById("nav-toggle");
      toggle?.setAttribute("aria-expanded", "false");
    } else {
      const menuBtn = document.getElementById("menu");
      menuBtn?.setAttribute("aria-expanded", "false");
    }
  }

  function closeDesktopMenu() {
    const trigger = desktopSlot?.querySelector(".nav-profile__trigger");
    const menu = desktopSlot?.querySelector(".nav-profile__menu");
    if (trigger) trigger.setAttribute("aria-expanded", "false");
    if (menu) menu.hidden = true;
  }

  function createLoginLink() {
    const link = document.createElement("a");
    link.className = "login-link";
    link.href = "login.html";

    const label = document.createElement("span");
    label.textContent = "Login";
    link.append(createFallbackUserSvg(), label);
    link.addEventListener("click", closeMobileDrawer);
    return link;
  }

  function createAvatarBadge({ initials, avatarUrl }) {
    const badge = document.createElement("span");
    badge.className = "nav-avatar-badge";
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = initials || "PE";

    if (avatarUrl) {
      const img = document.createElement("img");
      img.src = avatarUrl;
      img.alt = "";
      img.decoding = "async";
      img.addEventListener("error", () => {
        badge.textContent = initials || "PE";
      });
      badge.replaceChildren(img);
    }
    return badge;
  }

  function publishAuthState(detail) {
    window.PRIYATAM_AUTH_STATE = detail;
    window.dispatchEvent(new CustomEvent("priyatam:auth-changed", { detail }));
  }

  function renderLoggedOut() {
    setHtmlAuthState("anonymous");
    activeProfileState = null;
    publishAuthState({ session: null, profile: null });

    if (
      currentKey === "logged-out" &&
      (!desktopSlot || desktopSlot.querySelector(".login-link")) &&
      (!mobileSlot || mobileSlot.querySelector(".login-link"))
    ) {
      return;
    }
    currentKey = "logged-out";
    if (desktopSlot) {
      desktopSlot.replaceChildren(createLoginLink());
    }
    if (mobileSlot) {
      mobileSlot.replaceChildren(createLoginLink());
    }
  }

  async function handleLogout() {
    if (!client) return;
    const logoutButtons = document.querySelectorAll("[data-nav-logout]");
    logoutButtons.forEach((button) => {
      button.disabled = true;
      button.textContent = "Logging out…";
    });

    try {
      clearNavProfileCache();
      const { error } = await client.auth.signOut();
      if (error) throw error;
      closeDesktopMenu();
      closeMobileDrawer();
      renderLoggedOut();

      const fileName = window.location.pathname.split("/").pop()?.toLowerCase() || "";
      if (["profile.html", "dashboard.html", "admin.html"].includes(fileName)) {
        window.location.replace("login.html");
      }
    } catch (error) {
      console.error("Navbar sign-out failed.", { code: error?.code });
      logoutButtons.forEach((button) => {
        button.disabled = false;
        button.textContent = "Logout";
      });
    }
  }

  function buildMenuItem({ label, href, prefix, isDesktop }) {
    const item = document.createElement("a");
    item.className = `${prefix}__item`;
    item.href = href;
    item.textContent = label;
    if (isDesktop) item.setAttribute("role", "menuitem");
    item.addEventListener("click", () => {
      closeDesktopMenu();
      closeMobileDrawer();
    });
    return item;
  }

  function buildProfileWidget({ fullName, firstName, email, initials, role, avatarUrl, variant }) {
    const isAdmin = role === "admin";
    const isDesktop = variant === "desktop";
    const prefix = isDesktop ? "nav-profile" : "mobile-profile";
    const menuId = isDesktop ? "nav-profile-menu" : "mobile-profile-menu";

    const container = document.createElement("div");
    container.className = prefix;

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = `${prefix}__trigger`;
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", menuId);
    if (isDesktop) {
      trigger.setAttribute("aria-haspopup", "menu");
    }

    const nameSpan = document.createElement("span");
    nameSpan.className = `${prefix}__name`;
    nameSpan.textContent = isDesktop ? firstName : (fullName || firstName);

    trigger.append(createAvatarBadge({ initials, avatarUrl }), nameSpan);

    if (isAdmin) {
      const badge = document.createElement("span");
      badge.className = "nav-profile__badge";
      badge.textContent = "Admin";
      trigger.appendChild(badge);
    }

    trigger.appendChild(createChevronIcon());

    const menu = document.createElement("div");
    menu.className = `${prefix}__menu`;
    menu.id = menuId;
    menu.hidden = true;
    if (isDesktop) {
      menu.setAttribute("role", "menu");
    }

    if (isDesktop) {
      const header = document.createElement("div");
      header.className = "nav-profile__header";
      const strongName = document.createElement("strong");
      strongName.textContent = fullName || firstName;
      const smallEmail = document.createElement("span");
      smallEmail.textContent = email || (isAdmin ? "Studio Admin" : "Customer Account");
      header.append(strongName, smallEmail);
      menu.appendChild(header);
    }

    const links = [
      buildMenuItem({ label: "My Profile", href: "profile.html", prefix, isDesktop }),
      buildMenuItem({ label: "My Bookings", href: "dashboard.html?view=orders", prefix, isDesktop }),
      buildMenuItem({ label: "Account Settings", href: "profile.html#settings", prefix, isDesktop }),
    ];

    if (isAdmin) {
      links.unshift(
        buildMenuItem({ label: "Admin Dashboard", href: "admin.html", prefix, isDesktop })
      );
    }

    const logoutButton = document.createElement("button");
    logoutButton.type = "button";
    logoutButton.className = `${prefix}__item ${prefix}__logout`;
    logoutButton.dataset.navLogout = "true";
    logoutButton.textContent = "Logout";
    if (isDesktop) {
      logoutButton.setAttribute("role", "menuitem");
    }
    logoutButton.addEventListener("click", () => {
      void handleLogout();
    });

    menu.append(...links, logoutButton);

    trigger.addEventListener("click", (event) => {
      event.stopPropagation();
      const willOpen = menu.hidden;
      menu.hidden = !willOpen;
      trigger.setAttribute("aria-expanded", String(willOpen));
    });

    container.append(trigger, menu);
    return container;
  }

  function renderAuthenticated(data) {
    setHtmlAuthState("authenticated");
    const nextKey = `${data.role}:${data.firstName}:${data.fullName}:${data.avatarUrl || "initials"}`;
    if (
      currentKey === nextKey &&
      (!desktopSlot || desktopSlot.querySelector(".nav-profile")) &&
      (!mobileSlot || mobileSlot.querySelector(".mobile-profile"))
    ) {
      return;
    }
    currentKey = nextKey;

    if (desktopSlot) {
      desktopSlot.replaceChildren(
        buildProfileWidget({ ...data, variant: "desktop" })
      );
    }
    if (mobileSlot) {
      mobileSlot.replaceChildren(
        buildProfileWidget({ ...data, variant: "mobile" })
      );
    }
  }

  function tryOptimisticCacheRender() {
    try {
      const raw = localStorage.getItem("sb-fsigcsdmaerpvyqyszwx-auth-token");
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const session = parsed?.currentSession || parsed?.session || parsed;
      const userId = session?.user?.id;
      if (!userId) return;

      const cached = readNavProfileCache(userId);
      if (!cached || (cached.accountStatus && cached.accountStatus !== "active")) return;

      const viewData = {
        fullName: cached.fullName || cached.firstName || "Account",
        firstName: cached.firstName || "Account",
        email: session.user.email || "",
        initials: cached.initials || computeInitials(cached.fullName, session.user.email),
        role: cached.role || "customer",
        avatarUrl: null,
      };
      activeProfileState = viewData;
      renderAuthenticated(viewData);
    } catch {
      // Fall back to live verification cleanly
    }
  }

  async function syncAuthUi(session) {
    const requestId = ++authCheckId;
    if (!session?.user?.id) {
      clearNavProfileCache();
      renderLoggedOut();
      return;
    }

    try {
      const { data: userData, error: userError } = await client.auth.getUser();
      if (requestId !== authCheckId) return;
      if (userError || !userData?.user || userData.user.id !== session.user.id) {
        clearNavProfileCache(session.user.id);
        renderLoggedOut();
        return;
      }

      const { data: profile, error: profileError } = await client
        .from("profiles")
        .select("id, full_name, email, avatar_path, role, account_status")
        .eq("id", userData.user.id)
        .maybeSingle();
      if (requestId !== authCheckId) return;

      if (profileError || !profile || !["customer", "admin"].includes(profile.role)) {
        renderLoggedOut();
        return;
      }

      if (profile.account_status && profile.account_status !== "active") {
        clearNavProfileCache(userData.user.id);
        await client.auth.signOut().catch(() => {});
        renderLoggedOut();
        return;
      }

      const uploaded = await flushPendingAvatarForUser(client, userData.user, profile.avatar_path);
      if (requestId !== authCheckId) return;
      const activeProfile = uploaded?.profile || profile;

      writeNavProfileCache(userData.user.id, activeProfile);

      const fullName = String(
        activeProfile.full_name ||
        userData.user.user_metadata?.full_name ||
        activeProfile.email ||
        userData.user.email ||
        ""
      ).trim() || (activeProfile.role === "admin" ? "Admin" : "Member");
      const email = activeProfile.email || userData.user.email || "";
      const firstName = extractFirstName(fullName, email, activeProfile.role);
      const initials = computeInitials(fullName, email);

      const avatarUrl = uploaded?.signedUrl ||
        (activeProfile.avatar_path ? await getSignedAvatarUrl(client, activeProfile.avatar_path) : null);
      if (requestId !== authCheckId) return;

      const viewData = {
        fullName,
        firstName,
        email,
        initials,
        role: activeProfile.role,
        avatarUrl,
      };
      activeProfileState = viewData;
      renderAuthenticated(viewData);
      publishAuthState({
        session,
        profile: { ...activeProfile, displayName: fullName, firstName },
      });
    } catch (error) {
      if (requestId !== authCheckId) return;
      console.error("Could not verify navbar auth state.", { code: error?.code });
      renderLoggedOut();
    }
  }

  document.addEventListener("click", (event) => {
    if (desktopSlot && !desktopSlot.contains(event.target)) {
      closeDesktopMenu();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      const menu = desktopSlot?.querySelector(".nav-profile__menu");
      const trigger = desktopSlot?.querySelector(".nav-profile__trigger");
      const wasOpen = Boolean(menu && !menu.hidden);
      closeDesktopMenu();
      if (wasOpen && trigger && menu.contains(document.activeElement)) {
        trigger.focus();
      }
    }
  });

  window.addEventListener("priyatam:profile-updated", async (event) => {
    const updated = event?.detail?.profile;
    if (!updated) return;
    const avatarUrl =
      event.detail.signedAvatarUrl !== undefined
        ? event.detail.signedAvatarUrl
        : (updated.avatar_path && client ? await getSignedAvatarUrl(client, updated.avatar_path) : null);
    const email = updated.email || activeProfileState?.email || "";
    const fullName = String(updated.full_name || "").trim() || activeProfileState?.fullName || "Member";
    const viewData = {
      fullName,
      firstName: extractFirstName(fullName, email, updated.role),
      email,
      initials: computeInitials(fullName, email),
      role: updated.role || activeProfileState?.role || "customer",
      avatarUrl,
    };
    activeProfileState = viewData;
    renderAuthenticated(viewData);
  });

  window.addEventListener("storage", (event) => {
    if (event.key === "sb-fsigcsdmaerpvyqyszwx-auth-token" && !event.newValue) {
      clearNavProfileCache();
      renderLoggedOut();
      return;
    }
    if (event.key && event.key.startsWith("priyatam:nav-profile:")) {
      client?.auth.getSession().then(({ data }) => {
        if (data?.session) void syncAuthUi(data.session);
      }).catch(() => {});
    }
  });

  // Synchronously paint cached profile pill if already logged in (eliminates Login flash)
  tryOptimisticCacheRender();

  try {
    client = getPortalClient({ reuseAuthClient: true });
    let initialHandled = false;

    client.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") {
        initialHandled = true;
      }
      if (event === "SIGNED_OUT" || !session?.user) {
        authCheckId += 1;
        clearNavProfileCache();
        renderLoggedOut();
        return;
      }
      if (["INITIAL_SESSION", "SIGNED_IN", "TOKEN_REFRESHED", "USER_UPDATED"].includes(event)) {
        void syncAuthUi(session);
      }
    });

    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    if (!initialHandled) {
      await syncAuthUi(sessionData?.session || null);
    }
  } catch (error) {
    console.error("Navbar auth initialization failed.", { code: error?.code });
    renderLoggedOut();
  }
}
