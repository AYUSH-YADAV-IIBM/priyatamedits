import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "../..");

function parseExports(src) {
  return [...src.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+([A-Za-z0-9_]+)/g)].map((m) => m[1]);
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  }

  await test("1. Static ES import/export integrity across portal-core.js and all consumer modules", () => {
    const accExports = parseExports(fs.readFileSync(path.join(repoRoot, "account-utils.js"), "utf8"));
    const coreExports = parseExports(fs.readFileSync(path.join(repoRoot, "portal-core.js"), "utf8"));
    const targets = ["portal-core.js", "portal-admin.js", "portal-client.js", "auth.js", "nav-auth.js", "profile.js"];

    for (const file of targets) {
      const src = fs.readFileSync(path.join(repoRoot, file), "utf8");
      const accMatch = src.match(/import\s*\{([^}]*)\}\s*from\s*["']\.\/account-utils\.js["']/);
      const accSet = new Set(accMatch ? accMatch[1].split(",").map((s) => s.trim()).filter(Boolean) : []);
      const coreMatch = src.match(/import\s*\{([^}]*)\}\s*from\s*["']\.\/portal-core\.js["']/);
      const coreSet = new Set(coreMatch ? coreMatch[1].split(",").map((s) => s.trim()).filter(Boolean) : []);

      for (const sym of accExports) {
        const used = new RegExp(`(?<![.\\w])${sym}(?!\\w)`).test(src);
        const declaredLocally = new RegExp(`\\b(?:function|const|let|var)\\s+${sym}\\b`).test(src);
        assert.equal(
          used && !declaredLocally && !accSet.has(sym),
          false,
          `${file} references "${sym}" without importing from ./account-utils.js`
        );
      }

      if (file !== "portal-core.js") {
        for (const sym of coreExports) {
          const used = new RegExp(`(?<![.\\w])${sym}(?!\\w)`).test(src);
          const declaredLocally = new RegExp(`\\b(?:function|const|let|var)\\s+${sym}\\b`).test(src);
          assert.equal(
            used && !declaredLocally && !coreSet.has(sym),
            false,
            `${file} references "${sym}" without importing from ./portal-core.js`
          );
        }
      }
    }
  });

  await test("2. Runtime ES module smoke tests for portal-core.js (requirePortalRole + renderAvatarBadge)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "priyatam-smoke-"));
    try {
      const coreRaw = fs.readFileSync(path.join(repoRoot, "portal-core.js"), "utf8");
      const accRaw = fs.readFileSync(path.join(repoRoot, "account-utils.js"), "utf8");
      fs.writeFileSync(path.join(tmpDir, "account-utils.js"), accRaw);
      fs.writeFileSync(
        path.join(tmpDir, "mock-supabase.mjs"),
        `export function createClient() { return {}; }\n`
      );
      fs.writeFileSync(
        path.join(tmpDir, "portal-core.js"),
        coreRaw.replace(
          /https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\/\+esm/,
          "./mock-supabase.mjs"
        )
      );

      const storageMap = new Map();
      const sessionMap = new Map();
      const prevWindow = globalThis.window;
      const prevLocal = globalThis.localStorage;
      const prevSession = globalThis.sessionStorage;
      const prevDocument = globalThis.document;

      globalThis.localStorage = {
        get length() { return storageMap.size; },
        key: (i) => [...storageMap.keys()][i] ?? null,
        getItem: (k) => storageMap.get(k) ?? null,
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k),
      };
      globalThis.sessionStorage = {
        getItem: (k) => sessionMap.get(k) ?? null,
        setItem: (k, v) => sessionMap.set(k, String(v)),
        removeItem: (k) => sessionMap.delete(k),
      };
      globalThis.window = {
        location: { replace() {} },
        dispatchEvent() {},
      };
      globalThis.document = {
        createElement: (tag) => ({
          tagName: tag.toUpperCase(),
          listeners: {},
          addEventListener(ev, fn) { this.listeners[ev] = fn; },
        }),
      };

      try {
        const coreMod = await import(pathToFileUrlHref(path.join(tmpDir, "portal-core.js")));

        const makeMockClient = (profileRow) => {
          let signedOut = false;
          return {
            get wasSignedOut() { return signedOut; },
            auth: {
              async getSession() {
                return { data: { session: { user: { id: profileRow.id } } }, error: null };
              },
              async getUser() {
                return { data: { user: { id: profileRow.id, email: profileRow.email } }, error: null };
              },
              async signOut() {
                signedOut = true;
                return { error: null };
              },
            },
            from() {
              return {
                select() { return this; },
                eq() { return this; },
                async maybeSingle() { return { data: profileRow, error: null }; },
              };
            },
            storage: {
              from() {
                return {
                  async createSignedUrl(avatarPath) {
                    return { data: { signedUrl: `https://example.test/${avatarPath}` }, error: null };
                  },
                };
              },
            },
          };
        };

        // Active admin role check must succeed cleanly with zero ReferenceError
        const adminProfile = {
          id: "6872e587-6993-4d01-ab4f-33c332899c4a",
          full_name: null,
          email: "priyatamkumar84@gmail.com",
          country_code: "+91",
          mobile_number: null,
          date_of_birth: null,
          avatar_path: null,
          role: "admin",
          account_status: "active",
          block_reason: "",
          created_at: "2026-12-16T00:00:00Z",
        };
        const adminErrEl = { textContent: "", hidden: true };
        const adminAccess = await coreMod.requirePortalRole(makeMockClient(adminProfile), "admin", adminErrEl);
        assert.equal(adminAccess?.profile?.role, "admin");
        assert.equal(adminErrEl.hidden, true);
        assert.ok(storageMap.has(`priyatam:nav-profile:${adminProfile.id}`));

        // Active customer role check must succeed cleanly with zero ReferenceError
        const clientProfile = {
          id: "24052976-1597-450e-81ae-883b0a92ec57",
          full_name: "ayush",
          email: "ayushkumar85890@gmail.com",
          country_code: "+91",
          mobile_number: null,
          date_of_birth: null,
          avatar_path: "24052976-1597-450e-81ae-883b0a92ec57/avatar.jpg",
          role: "customer",
          account_status: "active",
          block_reason: "",
          created_at: "2026-12-16T00:00:00Z",
        };
        const clientErrEl = { textContent: "", hidden: true };
        const clientClient = makeMockClient(clientProfile);
        const clientAccess = await coreMod.requirePortalRole(clientClient, "customer", clientErrEl);
        assert.equal(clientAccess?.profile?.role, "customer");
        assert.equal(clientErrEl.hidden, true);

        // renderAvatarBadge works with avatar_path cleanly
        const badgeEl = { textContent: "", children: [], replaceChildren(...nodes) { this.children = nodes; } };
        await coreMod.renderAvatarBadge(badgeEl, clientClient, clientProfile);
        assert.equal(badgeEl.children.length, 1);
        assert.equal(badgeEl.children[0].src, `https://example.test/${clientProfile.avatar_path}`);

        // Blocked user check signs out and shows notice cleanly
        const blockedClient = makeMockClient({ ...clientProfile, account_status: "blocked", block_reason: "Test" });
        const blockedErrEl = { textContent: "", hidden: true };
        const blockedAccess = await coreMod.requirePortalRole(blockedClient, "customer", blockedErrEl);
        assert.equal(blockedAccess, null);
        assert.equal(blockedClient.wasSignedOut, true);
        assert.equal(blockedErrEl.hidden, false);
        assert.match(blockedErrEl.textContent, /blocked by studio administration/i);
      } finally {
        globalThis.window = prevWindow;
        globalThis.localStorage = prevLocal;
        globalThis.sessionStorage = prevSession;
        globalThis.document = prevDocument;
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test("3. admin-user-action never calls .catch() on PostgrestFilterBuilder and uses admin-scoped client for get_admin_audit_logs", () => {
    const src = fs.readFileSync(path.join(repoRoot, "supabase/functions/admin-user-action/index.ts"), "utf8");
    assert.equal(/\.rpc\([^\)]+\)\s*\.catch\(/s.test(src), false, "Must not call .catch() directly on PostgrestFilterBuilder");
    assert.equal(/\.from\([^\)]+\)[^\n;]*\.catch\(/s.test(src), false, "Must not call .catch() directly on PostgrestFilterBuilder");
    assert.ok(src.includes("fetchAdminAuditLogsSafely"), "Missing admin-scoped audit log helper");
    assert.ok(src.includes("Authorization: authHeader"), "Audit log RPC client must forward admin Authorization header");
    assert.ok(src.includes('rpc("get_admin_audit_logs"'), "Audit log RPC call missing");
    assert.equal(/\{\s*data:\s*auditLogs\s*\}/.test(src), false, "Must destructure auditLogs array directly from fetchAdminAuditLogsSafely");
  });

  console.log(`\nALL ${passed} PORTAL MODULE & ADMIN ACTION TESTS PASSED.`);
}

function pathToFileUrlHref(filePath) {
  return new URL(`file:///${filePath.replace(/\\/g, "/").replace(/^\/+/, "")}`).href;
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
