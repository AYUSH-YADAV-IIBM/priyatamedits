import { getPortalClient } from "./portal-core.js";

const desktopSlot = document.getElementById("nav-auth-desktop");
const mobileSlot = document.getElementById("nav-auth-mobile");
const mobileMenu = document.getElementById("mobile");

if (desktopSlot || mobileSlot) {
  let client = null;
  let authCheckId = 0;
  let currentKey = "logged-out";

  function createProfileIcon() {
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

  function closeMobileMenu() {
    mobileMenu?.classList.remove("open");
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
    link.append(createProfileIcon(), label);
    link.addEventListener("click", closeMobileMenu);
    return link;
  }

  function publishAuthState(detail) {
    window.PRIYATAM_AUTH_STATE = detail;
    window.dispatchEvent(new CustomEvent("priyatam:auth-changed", { detail }));
  }

  function renderLoggedOut() {
    publishAuthState({ session: null, profile: null });
    if (currentKey === "logged-out" &&
        (!desktopSlot || desktopSlot.querySelector(".login-link")) &&
        (!mobileSlot || mobileSlot.querySelector(".login-link"))) {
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
      const { error } = await client.auth.signOut();
      if (error) throw error;
      closeDesktopMenu();
      closeMobileMenu();
      renderLoggedOut();
    } catch (error) {
      console.error("Navbar sign-out failed.", { code: error?.code });
      logoutButtons.forEach((button) => {
        button.disabled = false;
        button.textContent = "Logout";
      });
    }
  }

  function buildProfileWidget({ name, role, variant }) {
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
    nameSpan.textContent = name;

    trigger.append(createProfileIcon(), nameSpan);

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

    const dashboardLink = document.createElement("a");
    dashboardLink.className = `${prefix}__item`;
    dashboardLink.href = isAdmin ? "admin.html" : "dashboard.html";
    dashboardLink.textContent = isAdmin ? "Admin Dashboard" : "My Dashboard";
    if (isDesktop) {
      dashboardLink.setAttribute("role", "menuitem");
    }
    dashboardLink.addEventListener("click", () => {
      closeDesktopMenu();
      closeMobileMenu();
    });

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

    menu.append(dashboardLink, logoutButton);

    trigger.addEventListener("click", (event) => {
      event.stopPropagation();
      const willOpen = menu.hidden;
      menu.hidden = !willOpen;
      trigger.setAttribute("aria-expanded", String(willOpen));
    });

    container.append(trigger, menu);
    return container;
  }

  function renderAuthenticated({ name, role }) {
    const nextKey = `${role}:${name}`;
    if (currentKey === nextKey &&
        (!desktopSlot || desktopSlot.querySelector(".nav-profile")) &&
        (!mobileSlot || mobileSlot.querySelector(".mobile-profile"))) {
      return;
    }
    currentKey = nextKey;

    if (desktopSlot) {
      desktopSlot.replaceChildren(
        buildProfileWidget({ name, role, variant: "desktop" })
      );
    }
    if (mobileSlot) {
      mobileSlot.replaceChildren(
        buildProfileWidget({ name, role, variant: "mobile" })
      );
    }
  }

  async function syncAuthUi(session) {
    const requestId = ++authCheckId;
    if (!session?.user?.id) {
      renderLoggedOut();
      return;
    }

    try {
      const { data: userData, error: userError } = await client.auth.getUser();
      if (requestId !== authCheckId) return;
      if (userError || !userData?.user || userData.user.id !== session.user.id) {
        renderLoggedOut();
        return;
      }

      const { data: profile, error: profileError } = await client
        .from("profiles")
        .select("id, full_name, email, role")
        .eq("id", userData.user.id)
        .maybeSingle();
      if (requestId !== authCheckId) return;

      if (profileError || !profile || !["customer", "admin"].includes(profile.role)) {
        renderLoggedOut();
        return;
      }

      const rawName = profile.full_name ||
        userData.user.user_metadata?.full_name ||
        profile.email ||
        userData.user.email ||
        "";
      const displayName = String(rawName).trim() ||
        (profile.role === "admin" ? "Admin" : "Account");

      renderAuthenticated({ name: displayName, role: profile.role });
      publishAuthState({ session, profile: { ...profile, displayName } });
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

  try {
    client = getPortalClient({ reuseAuthClient: true });
    let initialHandled = false;

    client.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") {
        initialHandled = true;
      }
      if (event === "SIGNED_OUT" || !session?.user) {
        authCheckId += 1;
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
