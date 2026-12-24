(function () {
  var STORAGE_KEY = "sb-fsigcsdmaerpvyqyszwx-auth-token";
  var CACHE_PREFIX = "priyatam:nav-profile:";
  var state = "anonymous";

  try {
    var raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      var parsed = JSON.parse(raw);
      var session = parsed && (parsed.currentSession || parsed.session || parsed);
      var userId = session && session.user && session.user.id;
      var hasToken = Boolean(session && (session.access_token || session.refresh_token));
      var notExpired = !session || !session.expires_at || (Number(session.expires_at) * 1000 > Date.now() - 30000) || Boolean(session.refresh_token);

      if (userId && hasToken && notExpired) {
        var cachedRaw = window.localStorage.getItem(CACHE_PREFIX + userId);
        if (cachedRaw) {
          var cached = JSON.parse(cachedRaw);
          if (!cached || !cached.accountStatus || cached.accountStatus === "active") {
            state = "authenticated";
          }
        } else {
          state = "authenticated";
        }
      }
    }
  } catch (_err) {
    state = "anonymous";
  }

  document.documentElement.dataset.authState = state;
})();
