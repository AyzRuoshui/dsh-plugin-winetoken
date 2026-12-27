(() => {
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
    get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
  }) : x)(function(x) {
    if (typeof require !== "undefined") return require.apply(this, arguments);
    throw Error('Dynamic require of "' + x + '" is not supported');
  });
  var __commonJS = (cb, mod) => function __require2() {
    try {
      return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
    } catch (e) {
      throw mod = 0, e;
    }
  };

  // src/update-client.js
  var require_update_client = __commonJS({
    "src/update-client.js"(exports, module) {
      var VERSION_RE = /^\d+\.\d+\.\d+$/;
      var TAG_RE = /^v\d+\.\d+\.\d+$/;
      function compare(v1, v2) {
        const a = String(v1 || "").replace(/^v/, "").split(".").map(Number);
        const b = String(v2 || "").replace(/^v/, "").split(".").map(Number);
        for (let i = 0; i < 3; i++) {
          const x = Number.isFinite(a[i]) ? a[i] : 0;
          const y = Number.isFinite(b[i]) ? b[i] : 0;
          if (x > y) return 1;
          if (x < y) return -1;
        }
        return 0;
      }
      function shouldPrompt(status, prefs = {}, now = Date.now()) {
        if (!status || status.hasUpdate !== true) return false;
        const ver = String(status.latestVersion || "");
        if (!VERSION_RE.test(ver)) return false;
        const ignored = String(prefs.ignoredVersion || "");
        if (ignored && compare(ver, ignored) <= 0) return false;
        if (Number(prefs.snoozedUntil) > now) return false;
        return true;
      }
      function validateRemoteRelease(release, repoOwner, repoName, currentVersion = "") {
        if (!release || typeof release !== "object") return null;
        const tag = String(release.tag_name || "");
        if (!TAG_RE.test(tag)) return null;
        const prefix = "https://github.com/" + String(repoOwner || "") + "/" + String(repoName || "") + "/releases/";
        const url = String(release.html_url || "");
        if (!url.startsWith(prefix)) return null;
        const body = typeof release.body === "string" ? release.body : "";
        const flat = body.replace(/```[\s\S]*?```/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, " ").replace(/[#*_`>|~]/g, " ").replace(/\s+/g, " ").trim();
        return {
          hasUpdate: true,
          currentVersion: String(currentVersion || "").replace(/^v/, ""),
          latestVersion: tag.slice(1),
          tagName: tag,
          releaseNotes: flat.slice(0, 200),
          releaseUrl: url,
          channel: "web-fetch"
        };
      }
      function sanitizePrefs(prefs) {
        const p = prefs && typeof prefs === "object" ? prefs : {};
        return {
          ignoredVersion: typeof p.ignoredVersion === "string" ? p.ignoredVersion : null,
          snoozedUntil: Number(p.snoozedUntil) || 0
        };
      }
      function formatNotes(text, max = 200) {
        if (typeof text !== "string") return "";
        const flat = text.replace(/\s+/g, " ").trim();
        return flat.length > max ? flat.slice(0, max) + "\u2026" : flat;
      }
      function phaseLabel(phase, version) {
        const v = String(version || "");
        switch (phase) {
          case "downloading":
            return "\u4E0B\u8F7D\u4E2D\u2026";
          case "verifying":
            return "\u6821\u9A8C\u4E2D\u2026";
          case "installing":
            return "\u5B89\u88C5\u4E2D\u2026";
          case "done":
            return `\u5DF2\u66F4\u65B0\u5230 v${v}\uFF0C\u8BF7\u70B9\u51FB\u5BBF\u4E3B\u300C\u91CD\u8F7D\u7A97\u53E3\u300D\u6216\u91CD\u542F\u5BA2\u6237\u7AEF\u751F\u6548`;
          default:
            return "";
        }
      }
      function failureLabel(reason) {
        switch (reason) {
          case "checksum-mismatch":
            return "\u6821\u9A8C\u5931\u8D25\uFF0C\u5DF2\u53D6\u6D88\u5B89\u88C5\uFF0C\u539F\u6587\u4EF6\u672A\u6539\u52A8";
          case "checksum-missing":
            return "\u6821\u9A8C\u6587\u4EF6\u7F3A\u5931\u6216\u683C\u5F0F\u975E\u6CD5\uFF0C\u5DF2\u53D6\u6D88\u5B89\u88C5\uFF0C\u539F\u6587\u4EF6\u672A\u6539\u52A8";
          case "unsafe-package":
            return "\u5B89\u88C5\u5305\u8DEF\u5F84\u6821\u9A8C\u672A\u901A\u8FC7\uFF0C\u5DF2\u53D6\u6D88\u5B89\u88C5\uFF0C\u539F\u6587\u4EF6\u672A\u6539\u52A8";
          case "write-failed":
            return "\u5B89\u88C5\u5931\u8D25\uFF0C\u5DF2\u56DE\u6EDA\u5230\u539F\u6587\u4EF6\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5";
          case "download-failed":
          case "too-large":
            return "\u4E0B\u8F7D\u5931\u8D25\uFF0C\u672A\u4F5C\u4EFB\u4F55\u6539\u52A8\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5";
          case "invalid-version":
            return "\u7248\u672C\u4FE1\u606F\u975E\u6CD5\uFF0C\u5DF2\u53D6\u6D88\u5B89\u88C5";
          case "stale-command":
            return "\u672C\u5730\u68C0\u6D4B\u72B6\u6001\u5C1A\u672A\u5C31\u7EEA\u6216\u7248\u672C\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u8BD5";
          default:
            return "\u5B89\u88C5\u672A\u5B8C\u6210\uFF0C\u539F\u6587\u4EF6\u672A\u6539\u52A8";
        }
      }
      function createInstallCommand(version, nonce, now = Date.now()) {
        return { action: "install", version: String(version || ""), ts: now, nonce: String(nonce || "") };
      }
      function createSettingsCommandOps(version, nonce, now = Date.now()) {
        return [{
          op: "set",
          path: ["providers", "winetoken", "updateCommand"],
          value: { action: "install", version: String(version || ""), ts: now, nonce: String(nonce || "") }
        }];
      }
      module.exports = {
        compare,
        shouldPrompt,
        formatNotes,
        phaseLabel,
        failureLabel,
        createInstallCommand,
        VERSION_RE,
        validateRemoteRelease,
        sanitizePrefs,
        createSettingsCommandOps,
        TAG_RE
      };
    }
  });

  // src/vendor/node-builtin-stub.cjs
  var require_node_builtin_stub = __commonJS({
    "src/vendor/node-builtin-stub.cjs"(exports, module) {
      module.exports = {};
    }
  });

  // src/client.js
  var require_client = __commonJS({
    "src/client.js"(exports, module) {
      (function() {
        const DEFAULT_KEY = "";
        const BASE_ENTRY_PRESETS = {
          www: { label: "\u4E3B\u7AD9 www", origin: "https://www.winetoken.asia" },
          cn: { label: "\u5927\u9646", origin: "http://8.136.29.218" }
        };
        const BASE_URL_REF_KEY = "WINETOKEN_BASE_URL";
        function getBaseEntry() {
          try {
            const raw = String(typeof localStorage !== "undefined" && localStorage.getItem(BASE_URL_REF_KEY) || "").trim().replace(/\/+$/, "");
            for (const key of Object.keys(BASE_ENTRY_PRESETS)) {
              const origin = BASE_ENTRY_PRESETS[key].origin;
              if (raw === origin || raw === origin + "/v1") return key;
            }
          } catch (_) {
          }
          return "www";
        }
        function setBaseEntry(entry) {
          const key = Object.prototype.hasOwnProperty.call(BASE_ENTRY_PRESETS, entry) ? entry : "www";
          const url = BASE_ENTRY_PRESETS[key].origin;
          try {
            if (typeof localStorage !== "undefined") localStorage.setItem(BASE_URL_REF_KEY, url);
          } catch (_) {
          }
          try {
            if (typeof localStorage !== "undefined") localStorage.removeItem("WINETOKEN_MANIFEST_CACHE_V1");
          } catch (_) {
          }
          try {
            const credFace = typeof window !== "undefined" && window ? window.__winetoken_remote_credentials : null;
            if (credFace && typeof credFace.set === "function") credFace.set(BASE_URL_REF_KEY, url);
          } catch (_) {
          }
          BASE_URL = url;
          try {
            const pb = typeof window !== "undefined" && window ? window.__winetoken_provider_config_bridge : null;
            if (pb && typeof pb.setBaseURL === "function") {
              const pending = pb.setBaseURL(url + "/v1");
              if (pending && typeof pending.then === "function") {
                try {
                  if (typeof window !== "undefined") window.__WINETOKEN_BASE_URL_SYNC_PROMISE__ = pending;
                } catch (_) {
                }
                pending.then((r) => {
                  const rec = r && r.ok ? { ok: true, baseURL: r.baseURL, at: Date.now() } : { ok: false, reason: r && r.reason || "unknown", at: Date.now() };
                  try {
                    if (typeof window !== "undefined") window.__WINETOKEN_BASE_URL_SYNC__ = rec;
                  } catch (_) {
                  }
                  if (!rec.ok && typeof console !== "undefined" && console.warn) {
                    try {
                      console.warn("[WineToken] \u5165\u53E3\u5207\u6362\u672A\u5199\u5165\u5BBF\u4E3B\u914D\u7F6E:", rec.reason);
                    } catch (_) {
                    }
                  }
                }).catch(() => {
                });
              }
            }
          } catch (_) {
          }
          return key;
        }
        let BASE_URL = BASE_ENTRY_PRESETS[getBaseEntry()].origin;
        const CACHE_KEY = "WINETOKEN_BILLING_CACHE_V3";
        const outerRequire = typeof __require === "function" ? __require : null;
        function resolveRequireCandidates(options = {}) {
          const hasCustomPrimary = Object.prototype.hasOwnProperty.call(options, "primaryRequire");
          const hasCustomWindow = Object.prototype.hasOwnProperty.call(options, "windowObj");
          const primary = hasCustomPrimary ? options.primaryRequire : typeof __require === "function" ? __require : null;
          const win = hasCustomWindow ? options.windowObj : typeof window !== "undefined" ? window : null;
          const extra = options.extraRequire;
          const candidates = [];
          if (typeof primary === "function") {
            candidates.push(primary);
          }
          if (typeof extra === "function" && !candidates.includes(extra)) {
            candidates.push(extra);
          }
          if (win && typeof win.require === "function" && !candidates.includes(win.require)) {
            candidates.push(win.require);
          }
          return candidates;
        }
        function resolveNodeRequire(options = {}) {
          const candidates = resolveRequireCandidates(options);
          return candidates[0] || null;
        }
        function getBundledSiblings() {
          return typeof globalThis !== "undefined" && globalThis ? globalThis.__WINETOKEN_BUNDLED_SIBLINGS__ || null : null;
        }
        function loadSiblingModule(moduleId, options = {}) {
          const bundled = getBundledSiblings();
          if (bundled && Object.prototype.hasOwnProperty.call(bundled, moduleId)) {
            const mod = bundled[moduleId];
            if (mod !== void 0 && mod !== null) return { mod, error: null };
          }
          const candidates = resolveRequireCandidates(options);
          if (candidates.length === 0) {
            return { mod: null, error: null };
          }
          let lastError = null;
          for (const reqFn of candidates) {
            try {
              const mod = reqFn(moduleId);
              if (mod !== void 0 && mod !== null) {
                return { mod, error: null };
              }
            } catch (err) {
              lastError = err;
            }
          }
          return { mod: null, error: lastError };
        }
        const WT_SIBLING_ORDER = ["./update-client.js"];
        const WT_SIBLING_REGISTRY = { "./update-client.js": null };
        let WT_SIBLING_ERRORS = /* @__PURE__ */ new Map();
        let capturedFactoryRequire = null;
        let UpdateClient = null;
        function shimRequire(id) {
          const bundled = getBundledSiblings();
          if (bundled && Object.prototype.hasOwnProperty.call(bundled, id) && bundled[id]) {
            return bundled[id];
          }
          if (Object.prototype.hasOwnProperty.call(WT_SIBLING_REGISTRY, id) && WT_SIBLING_REGISTRY[id]) {
            return WT_SIBLING_REGISTRY[id];
          }
          const chain = [outerRequire];
          const winReq = typeof window !== "undefined" && window && typeof window.require === "function" ? window.require : null;
          if (winReq) chain.push(winReq);
          if (typeof capturedFactoryRequire === "function") chain.push(capturedFactoryRequire);
          for (const reqFn of chain) {
            if (typeof reqFn !== "function") continue;
            try {
              const mod = reqFn(id);
              if (mod !== void 0 && mod !== null) return mod;
            } catch (_) {
            }
          }
          return null;
        }
        function siblingsReady() {
          return WT_SIBLING_ORDER.every((id) => WT_SIBLING_REGISTRY[id] != null);
        }
        function loadSiblingModules(requireFn, { force = false } = {}) {
          if (typeof requireFn === "function") capturedFactoryRequire = requireFn;
          if (!force && siblingsReady()) {
            return { ready: true, errors: WT_SIBLING_ERRORS, registry: WT_SIBLING_REGISTRY };
          }
          if (force) WT_SIBLING_ERRORS = /* @__PURE__ */ new Map();
          for (const id of WT_SIBLING_ORDER) {
            if (!force && WT_SIBLING_REGISTRY[id] != null) continue;
            const res = loadSiblingModule(id, {
              primaryRequire: requireFn || null,
              extraRequire: shimRequire
            });
            WT_SIBLING_REGISTRY[id] = res.mod;
            if (res.error) WT_SIBLING_ERRORS.set(id, res.error);
            else WT_SIBLING_ERRORS.delete(id);
          }
          UpdateClient = WT_SIBLING_REGISTRY["./update-client.js"] || null;
          return { ready: siblingsReady(), errors: WT_SIBLING_ERRORS, registry: WT_SIBLING_REGISTRY };
        }
        function ensureSiblingModules(factoryRequire) {
          if (typeof globalThis !== "undefined" && globalThis && typeof factoryRequire === "function") {
            globalThis.__WINETOKEN_HOST_REQUIRE__ = factoryRequire;
          }
          return loadSiblingModules(factoryRequire, { force: false }).ready;
        }
        loadSiblingModules(outerRequire);
        function maskKey(value) {
          const s = String(value || "");
          if (!s) return "";
          if (s.length <= 6) return "******";
          if (s.length <= 12) return s.slice(0, 2) + "\xB7\xB7\xB7\xB7" + s.slice(-2);
          return s.slice(0, 7) + "\xB7\xB7\xB7\xB7\xB7\xB7\xB7\xB7" + s.slice(-4);
        }
        const WineTokenCredentialBridge = {
          getCredentialsPath() {
            try {
              const nodeRequire = resolveNodeRequire();
              if (!nodeRequire) return "";
              const path = nodeRequire("path");
              const os = nodeRequire("os");
              return path.join(os.homedir(), ".dsh", ".credentials.yaml");
            } catch (_) {
              return "";
            }
          },
          // 双轨读取：优先 localStorage，兜底 .credentials.yaml 与 process.env (多别名兼容 WINETOKEN_API_KEY / ZHAIZHU_API_KEY)
          readKey() {
            let key = "";
            try {
              if (typeof localStorage !== "undefined") {
                const local = localStorage.getItem("WINETOKEN_API_KEY") || localStorage.getItem("ZHAIZHU_API_KEY");
                if (local && local.trim()) key = local.trim();
              }
            } catch (_) {
            }
            if (!key) {
              try {
                const nodeRequire = resolveNodeRequire();
                const fs = nodeRequire ? nodeRequire("fs") : null;
                const credPath = this.getCredentialsPath();
                if (fs && credPath && fs.existsSync(credPath)) {
                  const content = fs.readFileSync(credPath, "utf8");
                  const m = content.match(/(?:^|\n)\s*(WINETOKEN_API_KEY|ZHAIZHU_API_KEY):\s*([^\r\n#]+)/);
                  if (m && m[2]) {
                    const fileKey = m[2].trim().replace(/^['"]|['"]$/g, "");
                    if (fileKey) {
                      key = fileKey;
                      try {
                        localStorage.setItem("WINETOKEN_API_KEY", key);
                      } catch (_) {
                      }
                    }
                  }
                }
              } catch (_) {
              }
            }
            if (!key && typeof process !== "undefined" && process.env) {
              const envKey = process.env.WINETOKEN_API_KEY || process.env.ZHAIZHU_API_KEY;
              if (envKey && envKey.trim()) {
                key = envKey.trim();
              }
            }
            return key;
          },
          // 全链路即时同步写入 (v2.5.41：主通道 = settings 字面 key + Node 镜像，creds 只读)。
          // 本地即时态写 localStorage / process.env；不写 credentials.yaml，apiKeyEnv 指针随主通道一并提交。
          async saveKey(key) {
            const trimmed = (key || "").trim();
            if (!trimmed) return { success: false, error: "Key \u4E0D\u80FD\u4E3A\u7A7A" };
            let localSaved = false;
            try {
              if (typeof localStorage !== "undefined") {
                localStorage.setItem("WINETOKEN_API_KEY", trimmed);
                localSaved = true;
              }
            } catch (_) {
            }
            if (typeof process !== "undefined" && process.env) {
              try {
                process.env.WINETOKEN_API_KEY = trimmed;
              } catch (_) {
              }
            }
            let saved = { ok: false, reason: "no-bridge" };
            let reasonMessage = "";
            try {
              const bridge = typeof window !== "undefined" && window ? window.__winetoken_provider_config_bridge : null;
              if (bridge && typeof bridge.setApiKey === "function") {
                saved = await bridge.setApiKey(trimmed);
              }
              if (saved && !saved.ok) reasonMessage = saved && saved.message || "";
            } catch (e) {
              saved = { ok: false, reason: "settings-rejected", message: e && e.message ? e.message : String(e) };
              reasonMessage = saved.message;
            }
            if (saved && saved.ok) {
              return {
                success: true,
                channel: "settings",
                hostReceived: true,
                hostKeyStillOld: false,
                reason: "ok",
                status: saved.status,
                revision: saved.settingsRevision
              };
            }
            const reason = saved && saved.reason || "no-host-channel";
            if (localSaved) {
              let warning;
              if (reason === "no-remote-namespace") {
                warning = "\u672C\u5730\u5DF2\u4FDD\u5B58\uFF0C\u4F46\u63D2\u4EF6\u672A\u83B7\u5F97\u5BBF\u4E3B remote \u547D\u540D\u7A7A\u95F4\uFF08inject \u53EF\u80FD\u672A\u751F\u6548\uFF09\uFF0C\u5BF9\u8BDD\u4E0D\u4F1A\u5207\u6362\u3002\n\u8865\u6551\uFF1A\u68C0\u67E5\u63D2\u4EF6 inject \u914D\u7F6E\u5E76\u91CD\u8F7D\u7A97\u53E3\uFF1B\u82E5\u4ECD\u4E0D\u751F\u6548\uFF0C\u8BF7\u68C0\u67E5\u5BBF\u4E3B\u51ED\u636E `WINETOKEN_API_KEY`\u3002";
              } else {
                warning = "\u672C\u5730\u5DF2\u4FDD\u5B58\uFF0C\u4F46\u5BBF\u4E3B\u914D\u7F6E\u672A\u786E\u8BA4\u5199\u5165\uFF0C\u5BF9\u8BDD\u4E0D\u4F1A\u5207\u6362\u3002\n\u8865\u6551\uFF1A\u91CD\u8F7D\u7A97\u53E3\u540E\u91CD\u8BD5\uFF1B\u82E5\u4ECD\u4E0D\u751F\u6548\uFF0C\u8BF7\u68C0\u67E5\u5BBF\u4E3B\u51ED\u636E `WINETOKEN_API_KEY`\u3002";
              }
              return {
                success: false,
                status: "local-only",
                localSaved: true,
                hostReceived: false,
                hostKeyStillOld: true,
                reason,
                reasonMessage,
                warning
              };
            }
            return { success: false, error: reasonMessage || reason };
          },
          // 清除凭据 (v2.5.41)：settings ops 写 apiKey:'' 且保留 apiKeyEnv；Node 镜像见空串删 file ref。
          async clearKey() {
            let localCleared = false;
            try {
              if (typeof localStorage !== "undefined") {
                localStorage.removeItem("WINETOKEN_API_KEY");
                localCleared = true;
              }
            } catch (_) {
            }
            if (typeof process !== "undefined" && process.env) {
              try {
                delete process.env.WINETOKEN_API_KEY;
              } catch (_) {
              }
            }
            let cleared = { ok: false, reason: "no-bridge" };
            let reasonMessage = "";
            try {
              const bridge = typeof window !== "undefined" && window ? window.__winetoken_provider_config_bridge : null;
              if (bridge && typeof bridge.clearApiKey === "function") {
                cleared = await bridge.clearApiKey();
              }
              if (cleared && !cleared.ok) reasonMessage = cleared && cleared.message || "";
            } catch (e) {
              cleared = { ok: false, reason: "settings-rejected", message: e && e.message ? e.message : String(e) };
              reasonMessage = cleared.message;
            }
            const hostCleared = Boolean(cleared && cleared.ok);
            const reason = hostCleared ? "ok" : cleared && cleared.reason || "no-host-channel";
            let warning = "";
            if (!hostCleared) {
              warning = reason === "no-remote-namespace" ? "\u672C\u5730\u5DF2\u6E05\u7A7A\uFF0C\u4F46\u63D2\u4EF6\u672A\u83B7\u5F97\u5BBF\u4E3B remote \u547D\u540D\u7A7A\u95F4\uFF08inject \u53EF\u80FD\u672A\u751F\u6548\uFF09\u3002\n\u8865\u6551\uFF1A\u68C0\u67E5\u63D2\u4EF6 inject \u914D\u7F6E\u5E76\u91CD\u8F7D\u7A97\u53E3\uFF1B\u82E5\u4ECD\u4E0D\u751F\u6548\uFF0C\u8BF7\u68C0\u67E5\u5BBF\u4E3B\u51ED\u636E `WINETOKEN_API_KEY`\u3002" : "\u672C\u5730\u5DF2\u6E05\u7A7A\uFF0C\u4F46\u5BBF\u4E3B\u914D\u7F6E\u672A\u786E\u8BA4\u6E05\u9664\u3002\n\u8865\u6551\uFF1A\u91CD\u8F7D\u7A97\u53E3\u540E\u91CD\u8BD5\uFF1B\u82E5\u4ECD\u4E0D\u751F\u6548\uFF0C\u8BF7\u68C0\u67E5\u5BBF\u4E3B\u914D\u7F6E `WINETOKEN_API_KEY`\u3002";
            }
            return {
              success: true,
              localCleared,
              hostCleared,
              hostKeyStillThere: !hostCleared,
              reason,
              reasonMessage,
              warning
            };
          },
          // 账户中心打开时的持续校验：宿主当前密钥 vs 本地当前密钥（脱敏则跳过，不误报）。
          async verifyHostKey() {
            let localKey = "";
            try {
              if (typeof localStorage !== "undefined") {
                localKey = (localStorage.getItem("WINETOKEN_API_KEY") || localStorage.getItem("ZHAIZHU_API_KEY") || "").trim();
              }
            } catch (_) {
            }
            const bridge = typeof window !== "undefined" && window ? window.__winetoken_provider_config_bridge : null;
            if (!bridge || typeof bridge.readHostKey !== "function") {
              return { status: "skipped", reason: "no-remote-namespace", localKey: maskKey(localKey) };
            }
            let host;
            try {
              host = await bridge.readHostKey();
            } catch (e) {
              return { status: "skipped", reason: "read-threw", localKey: maskKey(localKey) };
            }
            if (!host || host.status === "redacted") {
              return { status: "skipped", reason: "redacted", localKey: maskKey(localKey) };
            }
            if (!host.found || host.status === "no-provider" || host.status === "no-settings" || host.status === "no-remote-namespace" || host.status === "no-credentials" || host.status === "missing" || host.status === "error") {
              return { status: "skipped", reason: host && host.status ? host.status : "no-winetoken-provider", localKey: maskKey(localKey) };
            }
            const local = String(localKey || "").trim();
            const remote = String(host.apiKey || "").trim();
            if (!local && !remote) return { status: "ok", reason: "both-empty" };
            if (local === remote) return { status: "ok", reason: "ok" };
            return { status: "mismatch", reason: "key-differs", localKey: maskKey(local), hostKey: maskKey(remote) };
          }
        };
        function getKey() {
          return WineTokenCredentialBridge.readKey();
        }
        function convergeHostKey() {
          try {
            const bridge = typeof window !== "undefined" && window ? window.__winetoken_provider_config_bridge : null;
            if (bridge && typeof bridge.readHostKey === "function") {
              Promise.resolve(bridge.readHostKey()).then((host) => {
                try {
                  if (host && host.status === "ok" && host.found && host.apiKey) {
                    const mirrored = String(host.apiKey).trim();
                    if (mirrored) {
                      try {
                        if (typeof localStorage !== "undefined") localStorage.setItem("WINETOKEN_API_KEY", mirrored);
                      } catch (_) {
                      }
                      try {
                        updateBilling();
                      } catch (_) {
                      }
                    }
                  }
                } catch (_) {
                }
              }).catch(() => {
              });
            }
          } catch (_) {
          }
        }
        function formatCNY(val) {
          const n = Number(val);
          if (isNaN(n)) return "0.00";
          return n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        }
        function loadBillingCache() {
          try {
            if (typeof localStorage !== "undefined") {
              const raw = localStorage.getItem(CACHE_KEY);
              if (raw) return JSON.parse(raw);
            }
          } catch (_) {
          }
          return null;
        }
        function saveBillingCache(state) {
          try {
            if (typeof localStorage !== "undefined") {
              localStorage.setItem(CACHE_KEY, JSON.stringify({
                balanceText: state.balanceText,
                usedText: state.usedText,
                pillText: state.pillText,
                hasSubscription: state.hasSubscription,
                isSuper: Boolean(state.isSuper),
                userGroup: state.userGroup || "",
                walletBalanceCNY: state.walletBalanceCNY,
                totalUsedCNY: state.totalUsedCNY,
                subRemainAmountCNY: state.subRemainAmountCNY,
                subAmountTotalCNY: state.subAmountTotalCNY,
                subAmountUsedCNY: state.subAmountUsedCNY,
                subUsedPercent: state.subUsedPercent,
                remainDays: state.remainDays || 0,
                subPlanTitle: state.subPlanTitle || "",
                subGroup: state.subGroup || "",
                subEndTime: state.subEndTime || 0,
                tooltip: state.tooltip,
                cachedAt: Date.now()
              }));
            }
          } catch (_) {
          }
        }
        const MANIFEST_CACHE_KEY = "WINETOKEN_MANIFEST_CACHE_V1";
        const IMAGE_RESOLUTIONS_5 = [
          { label: "1:1 \u6B63\u65B9", icon: "ratio1_1", val: "1024x1024" },
          { label: "3:4 \u7AD6\u5C4F", icon: "ratio9_16", val: "1008x1344" },
          { label: "4:3 \u6A2A\u5C4F", icon: "ratio16_9", val: "1344x1008" },
          { label: "9:16 \u7AD6\u5C4F", icon: "ratio9_16", val: "1024x1792" },
          { label: "16:9 \u6A2A\u5C4F", icon: "ratio16_9", val: "1792x1024" }
        ];
        const BASE_IMAGE_MODELS_FALLBACK = [
          {
            id: "gpt-image-2.6-flare",
            name: "GPT-Image 2.6 Flare",
            tag: "\u8D85\u5FEB\u6781\u901F",
            price: 0.05,
            vipPrice: 0.045,
            enabled: true,
            singleNOnly: true,
            unit: "\u5F20",
            desc: "\u6781\u901F\u51FA\u56FE\u5F15\u64CE\uFF0C\u7EC6\u8282\u4E0E\u8272\u5F69\u8F83 2.5 \u7CFB\u5217\u8FDB\u4E00\u6B65\u5347\u7EA7",
            resolutions: IMAGE_RESOLUTIONS_5
          },
          {
            id: "gpt-image-2.6-sunburst",
            name: "GPT-Image 2.6 Sunburst",
            tag: "\u7EC6\u817B\u903C\u771F",
            price: 0.1,
            vipPrice: 0.09,
            enabled: true,
            singleNOnly: true,
            unit: "\u5F20",
            desc: "\u9AD8\u753B\u8D28\u5149\u5F71\u6E32\u67D3\uFF0C\u753B\u8D28\u4E0E\u6307\u4EE4\u9075\u5FAA\u8F83 2.5 \u7CFB\u5217\u8FDB\u4E00\u6B65\u5347\u7EA7",
            resolutions: IMAGE_RESOLUTIONS_5
          },
          {
            id: "grok-imagine-image-2.0",
            name: "Grok Imagine 2.0 \u65D7\u8230",
            tag: "\u521B\u610F\u5148\u950B",
            price: 0.5,
            vipPrice: 0.45,
            enabled: true,
            singleNOnly: true,
            unit: "\u5F20",
            desc: "\u5177\u5907\u9876\u7EA7\u53D1\u6563\u60F3\u8C61\u529B\u4E0E\u81EA\u7136\u6784\u56FE\uFF0C\u8272\u5F69\u6D53\u90C1\u5F20\u529B\u5341\u8DB3",
            resolutions: IMAGE_RESOLUTIONS_5
          },
          {
            id: "sensenova-u1.6-lite",
            name: "SenseNova U1.6 Lite",
            tag: "\u9650\u514D",
            price: 0,
            vipPrice: 0,
            enabled: true,
            singleNOnly: true,
            unit: "\u5F20",
            desc: "\u56FE\u7247\u521B\u4F5C\u6A21\u578B\uFF0C\u652F\u6301\u6587\u5B57\u6392\u7248\u4E0E\u81EA\u4FEE\u6B63\uFF0C\u9650\u65F6\u514D\u8D39\u4F53\u9A8C",
            resolutions: IMAGE_RESOLUTIONS_5
          },
          {
            id: "nano-banana-2.1",
            name: "Nano Banana 2.1",
            tag: "\u8C37\u6B4C\u51FA\u56FE",
            price: 0.03,
            vipPrice: 0.027,
            enabled: true,
            singleNOnly: true,
            unit: "\u5F20",
            desc: "\u63D0\u793A\u8BCD\u7406\u89E3\u4E0E\u6587\u5B57\u6E32\u67D3\u51FA\u8272\uFF0C\u7EC6\u8282\u4E30\u5BCC\u5149\u5F71\u81EA\u7136\uFF0C\u652F\u6301\u6587\u751F\u56FE\u4E0E\u5E26\u56FE\u7F16\u8F91\uFF0C\u4E94\u79CD\u753B\u5E45\u4E09\u6863\u5206\u8FA8\u7387",
            resolutions: IMAGE_RESOLUTIONS_5
          },
          {
            id: "nano-banana-3",
            name: "Nano Banana 3",
            tag: "\u8C37\u6B4C\u51FA\u56FE",
            price: 0.03,
            vipPrice: 0.027,
            enabled: true,
            singleNOnly: true,
            unit: "\u5F20",
            desc: "Nano Banana 3 \u662F Google \u65B0\u4E00\u4EE3\u56FE\u50CF\u521B\u4F5C\u6A21\u578B\u3002\u76F8\u6BD4\u4E0A\u4E00\u4EE3\uFF0C\u63D0\u793A\u8BCD\u7406\u89E3\u66F4\u51C6\u786E\u3001\u6587\u5B57\u6E32\u67D3\u66F4\u6E05\u6670\uFF0C\u753B\u9762\u7EC6\u8282\u4E30\u5BCC\u3001\u5149\u5F71\u81EA\u7136\uFF0C\u8272\u5F69\u4E0E\u6784\u56FE\u66F4\u7A33\u5B9A\uFF1B\u652F\u6301\u6587\u751F\u56FE\u4E0E\u5E26\u53C2\u8003\u56FE\u7684\u7F16\u8F91\uFF0C\u539F\u751F 1K/2K \u8F93\u51FA\u5E76\u53EF\u653E\u5927\u81F3 4K\uFF0C\u63D0\u4F9B\u591A\u79CD\u753B\u5E45\u6BD4\u4F8B\u4E0E\u4E09\u6863\u601D\u8003\u5F3A\u5EA6\uFF0C\u4FBF\u4E8E\u5728\u901F\u5EA6\u4E0E\u7CBE\u5EA6\u95F4\u53D6\u820D\u3002\u9002\u5408\u5E26\u6587\u5B57\u7684\u89C6\u89C9\u8BBE\u8BA1\u3001\u6D77\u62A5\u63D2\u753B\u3001\u7535\u5546\u4E3B\u56FE\u4E0E\u9700\u8981\u7CBE\u7EC6\u4FEE\u56FE\u7684\u521B\u4F5C\u5DE5\u4F5C\u3002",
            resolutions: IMAGE_RESOLUTIONS_5
          }
        ];
        const BASE_VIDEO_MODELS_FALLBACK = [
          {
            id: "MiniMax-H3",
            name: "MiniMax H3",
            tag: "\u7535\u5F71\u611F",
            pricePerSecond: 0.12,
            vipPricePerSecond: 0.108,
            priceText: "\u539F\xA50.12/\u79D2\u8D77 (768P\uFF1B2K \xA50.20/\u79D2)",
            vipPriceText: "\u4F1A\u5458 \xA50.108/\u79D2\u8D77 (768P\uFF1B2K \xA50.18/\u79D2)",
            unit: "\u79D2",
            durations: [
              { val: 4, label: "4 \u79D2", tag: "\u8F7B\u91CF" },
              { val: 5, label: "5 \u79D2", tag: "\u6807\u914D" },
              { val: 6, label: "6 \u79D2", tag: "\u5EF6\u5C55" },
              { val: 10, label: "10 \u79D2", tag: "\u957F\u7247" },
              { val: 15, label: "15 \u79D2", tag: "\u65D7\u8230" }
            ],
            desc: "\u7535\u5F71\u7EA7\u5149\u5F71\uFF0C\u9ED8\u8BA4 768P\uFF1B\u9009 2K \u5C3A\u5BF8\u5373\u51FA 2K \u8D85\u6E05\uFF08\xA50.20/\u79D2\uFF0C\u4F1A\u5458 \xA50.18/\u79D2\uFF09\u3002\u539F\u751F\u652F\u6301 4~15 \u79D2\u751F\u6210\u65F6\u957F\uFF0C\u652F\u6301\u9996\u5C3E\u5E27\u6216\u6700\u591A 9 \u5F20\u5168\u80FD\u591A\u56FE\u53C2\u8003\u9A71\u52A8\u52A8\u6001",
            resolutions: [
              { label: "720P \u6A2A\u5C4F", icon: "ratio16_9", val: "1280x720" },
              { label: "720P \u7AD6\u5C4F", icon: "ratio9_16", val: "720x1280" },
              { label: "2K \u6A2A\u5C4F", icon: "ratio16_9", val: "2560x1440" },
              { label: "2K \u7AD6\u5C4F", icon: "ratio9_16", val: "1440x2560" }
            ]
          },
          {
            id: "Kling-V3",
            name: "Kling V3",
            tag: "\u53EF\u7075",
            pricePerSecond: 0.12,
            vipPricePerSecond: 0.108,
            priceText: "\u539F\xA50.12/\u79D2\u8D77 (768P\uFF1B2K \xA50.20/\u79D2)",
            vipPriceText: "\u4F1A\u5458 \xA50.108/\u79D2\u8D77 (768P\uFF1B2K \xA50.18/\u79D2)",
            unit: "\u79D2",
            durations: [
              { val: 5, label: "5 \u79D2", tag: "\u6807\u914D" },
              { val: 6, label: "6 \u79D2", tag: "\u5EF6\u5C55" },
              { val: 10, label: "10 \u79D2", tag: "\u957F\u7247" },
              { val: 15, label: "15 \u79D2", tag: "\u65D7\u8230" }
            ],
            desc: "\u9ED8\u8BA4 768P\uFF1B\u6309 size \u77ED\u8FB9\u9009\u62E9\u6863\u4F4D\uFF08\u2264832 \u4E3A 768P\uFF0C\u66F4\u5927\u4E3A 2K\uFF09\uFF0C\u672A\u4F20 size \u9ED8\u8BA4 768P\u3002\u652F\u6301\u6587\u751F/\u9996\u5E27\u56FE\u751F\u89C6\u9891\u3001\u5C3E\u5E27\u4E0E\u53C2\u8003\u56FE\uFF0C\u6574\u6570\u79D2\u65F6\u957F",
            resolutions: [
              { label: "768P \u6A2A\u5C4F", icon: "ratio16_9", val: "1280x720" },
              { label: "768P \u7AD6\u5C4F", icon: "ratio9_16", val: "720x1280" },
              { label: "2K \u6A2A\u5C4F", icon: "ratio16_9", val: "2560x1440" },
              { label: "2K \u7AD6\u5C4F", icon: "ratio9_16", val: "1440x2560" }
            ]
          },
          {
            id: "grok-imagine-video-1.5",
            name: "Grok Imagine \u89C6\u9891\u65D7\u8230",
            tag: "\u7269\u7406\u8FDE\u8D2F",
            pricePerSecond: 0.2,
            vipPricePerSecond: 0.18,
            priceText: "\u539F\xA50.20/\u79D2 (5\u79D2\u57FA\u51C6 \xA51.00)",
            vipPriceText: "\u4F1A\u5458 \xA50.18/\u79D2 (5\u79D2\u57FA\u51C6 \xA50.90)",
            unit: "\u79D2",
            durations: [
              { val: 5, label: "5 \u79D2", tag: "\u6807\u914D" },
              { val: 10, label: "10 \u79D2", tag: "\u957F\u7247" }
            ],
            desc: "\u9876\u5C16\u81EA\u7136\u5149\u5F71\u6E32\u67D3\u4E0E\u7269\u7406\u4E00\u81F4\u6027\u6A21\u62DF\uFF0C\u8FD0\u955C\u5F20\u529B\u5341\u8DB3",
            resolutions: [
              { label: "720P \u6A2A\u5C4F", icon: "ratio16_9", val: "1280x720" },
              { label: "720P \u7AD6\u5C4F", icon: "ratio9_16", val: "720x1280" }
            ]
          },
          {
            id: "omni-1.2-flash",
            name: "Omni 1.2 Flash",
            tag: "\u539F\u751F\u97F3\u9891",
            pricePerSecond: 0.08,
            vipPricePerSecond: 0.072,
            priceText: "\u539F\xA50.08/\u79D2 (5\u79D2\u57FA\u51C6 \xA50.40)",
            vipPriceText: "\u4F1A\u5458 \xA50.072/\u79D2 (5\u79D2\u57FA\u51C6 \xA50.36)",
            unit: "\u79D2",
            durations: [
              { val: 3, label: "3 \u79D2", tag: "\u8F7B\u91CF" },
              { val: 4, label: "4 \u79D2", tag: "\u6807\u51C6" },
              { val: 5, label: "5 \u79D2", tag: "\u6807\u914D" },
              { val: 6, label: "6 \u79D2", tag: "\u5EF6\u5C55" },
              { val: 7, label: "7 \u79D2", tag: "\u5EF6\u5C55" },
              { val: 8, label: "8 \u79D2", tag: "\u957F\u7247" },
              { val: 9, label: "9 \u79D2", tag: "\u957F\u7247" },
              { val: 10, label: "10 \u79D2", tag: "\u957F\u7247" },
              { val: 11, label: "11 \u79D2", tag: "\u8FDB\u9636" },
              { val: 12, label: "12 \u79D2", tag: "\u8FDB\u9636" },
              { val: 13, label: "13 \u79D2", tag: "\u8FDB\u9636" },
              { val: 14, label: "14 \u79D2", tag: "\u8FDB\u9636" },
              { val: 15, label: "15 \u79D2", tag: "\u65D7\u8230" }
            ],
            desc: "\u539F\u751F\u5E26\u97F3\u9891\uFF0C\u8FD0\u52A8\u8FDE\u8D2F\u81EA\u7136\u3001\u955C\u5934\u8BED\u8A00\u4E30\u5BCC\uFF0C3~15 \u79D2\u4EFB\u610F\u65F6\u957F\uFF0C\u6A2A\u7AD6\u53CC\u753B\u5E45\uFF0C\u652F\u6301\u53C2\u8003\u56FE",
            resolutions: [
              { label: "720P \u6A2A\u5C4F", icon: "ratio16_9", val: "1280x720" },
              { label: "720P \u7AD6\u5C4F", icon: "ratio9_16", val: "720x1280" }
            ]
          },
          {
            id: "seedance-2.5",
            name: "Seedance 2.5",
            tag: "\u7535\u5F71\u611F",
            pricePerSecond: 0.45,
            vipPricePerSecond: 0.405,
            priceText: "\u539F\xA50.45/\u79D2",
            vipPriceText: "\u4F1A\u5458 \xA50.405/\u79D2",
            unit: "\u79D2",
            durations: [5, 6, 8, 10, 12, 15, 16, 20, 25, 30].map((v) => ({ val: v, label: `${v} \u79D2`, tag: v <= 10 ? "\u6807\u914D" : "\u957F\u7247" })),
            desc: "\u7535\u5F71\u611F\u89C6\u9891\u751F\u6210\u6A21\u578B\uFF0C\u9762\u5411\u9AD8\u8D28\u91CF\u77ED\u7247\u4E0E\u5206\u955C\u9884\u6F14\u573A\u666F\u3002\u652F\u6301 5 \u81F3 30 \u79D2\u65F6\u957F\u3001720p \u753B\u8D28\u4E0E\u9996\u5C3E\u5E27\u9A71\u52A8\uFF0C\u53EF\u7ED3\u5408\u53C2\u8003\u56FE\u63A7\u5236\u8FD0\u955C\u3001\u6784\u56FE\u4E0E\u4E3B\u4F53\u4E00\u81F4\u6027\uFF0C\u753B\u9762\u8FD0\u52A8\u8FDE\u8D2F\u3001\u5149\u5F71\u5C42\u6B21\u81EA\u7136\uFF0C\u9002\u5408\u5E7F\u544A\u5206\u955C\u3001\u5267\u60C5\u7247\u6BB5\u3001\u4EA7\u54C1\u6F14\u793A\u4E0E\u52A8\u6001\u6982\u5FF5\u7A3F\u5236\u4F5C\uFF1B\u5BF9\u591A\u7D20\u6750\u53C2\u8003\u4E0E\u955C\u5934\u8854\u63A5\u6709\u8F83\u597D\u652F\u6491\uFF0C\u6574\u4F53\u98CE\u683C\u53EF\u5728\u63D0\u793A\u8BCD\u4E2D\u7EC6\u8C03\uFF0C\u4FBF\u4E8E\u4FDD\u6301\u7CFB\u5217\u7D20\u6750\u7684\u4E00\u81F4\u6027\u3002\u53EF\u5728\u8F83\u77ED\u5468\u671F\u5185\u4EA7\u51FA\u53EF\u76F4\u63A5\u5BA1\u7247\u6216\u4E8C\u6B21\u7F16\u8F91\u7684\u6210\u7247\u7D20\u6750\u3002",
            resolutions: [
              { label: "720p \u6A2A\u5C4F", icon: "ratio16_9", val: "1280x720" },
              { label: "720p \u7AD6\u5C4F", icon: "ratio9_16", val: "720x1280" }
            ]
          },
          {
            id: "happywan",
            name: "Happywan",
            tag: "\u5168\u80FD\u753B\u8D28",
            pricePerSecond: 0.4,
            vipPricePerSecond: 0.36,
            priceText: "\u539F\xA50.40/\u79D2\u8D77",
            vipPriceText: "\u4F1A\u5458 \xA50.36/\u79D2\u8D77",
            unit: "\u79D2",
            durations: [4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 35, 40, 45].map((v) => ({ val: v, label: `${v} \u79D2`, tag: v <= 10 ? "\u6807\u914D" : v <= 25 ? "\u957F\u7247" : "\u65D7\u8230" })),
            desc: "\u5168\u80FD\u753B\u8D28\u89C6\u9891\u751F\u6210\u6A21\u578B\uFF0C\u9762\u5411\u591A\u89C4\u683C\u6210\u7247\u4E0E\u52A8\u6001\u5185\u5BB9\u6279\u91CF\u751F\u4EA7\u573A\u666F\u3002\u652F\u6301 4 \u81F3 45 \u79D2\u65F6\u957F\u4E0E 480p\u3001720p\u30011080p \u4E09\u6863\u753B\u8D28\uFF0C\u5177\u5907\u9996\u5C3E\u5E27\u9A71\u52A8\u3001\u53C2\u8003\u56FE\u63A7\u5236\u4E0E\u97F3\u6548\u5F00\u5173\uFF0C\u8FD0\u52A8\u81EA\u7136\u3001\u7EC6\u8282\u5B8C\u6574\uFF0C\u9002\u914D\u4ECE\u793E\u5A92\u77ED\u7247\u5230\u5BA3\u4F20\u7247\u7684\u591A\u79CD\u753B\u5E45\u4E0E\u6E05\u6670\u5EA6\u9700\u6C42\uFF1B\u9002\u5408\u5206\u955C\u9884\u6F14\u3001\u5E7F\u544A\u77ED\u89C6\u9891\u3001\u4EA7\u54C1\u5C55\u793A\u4E0E\u521B\u610F\u6982\u5FF5\u9A8C\u8BC1\uFF0C\u8F93\u51FA\u53EF\u76F4\u63A5\u7528\u4E8E\u540E\u671F\u526A\u8F91\u4E0E\u5305\u88C5\u3002\u53EF\u5728\u540C\u4E00\u5DE5\u4F5C\u6D41\u5185\u6309\u4EA4\u4ED8\u89C4\u683C\u7075\u6D3B\u5207\u6362\u6863\u4F4D\u3002",
            resolutions: [
              { label: "480p \u6A2A\u5C4F", icon: "ratio16_9", val: "854x480" },
              { label: "480p \u7AD6\u5C4F", icon: "ratio9_16", val: "480x854" },
              { label: "720p \u6A2A\u5C4F", icon: "ratio16_9", val: "1280x720" },
              { label: "720p \u7AD6\u5C4F", icon: "ratio9_16", val: "720x1280" },
              { label: "1080p \u6A2A\u5C4F", icon: "ratio16_9", val: "1920x1080" },
              { label: "1080p \u7AD6\u5C4F", icon: "ratio9_16", val: "1080x1920" }
            ]
          }
        ];
        function normalizeImageModel(raw) {
          if (!raw) return null;
          const isSquare = (s) => s.startsWith("1024x1024") || s.startsWith("512x512") || s.startsWith("2048x2048");
          const isHoriz = (s) => s.startsWith("1792") || s.startsWith("1280") || s.startsWith("1536") || s.startsWith("1344x1008");
          let resolutions = [];
          if (Array.isArray(raw.resolutions)) {
            resolutions = raw.resolutions.map((r) => {
              if (typeof r === "string") {
                return {
                  label: r,
                  icon: isSquare(r) ? "ratio1_1" : isHoriz(r) ? "ratio16_9" : "ratio9_16",
                  val: r
                };
              }
              return r;
            });
          }
          const displayName = raw.name || raw.id;
          return {
            id: raw.id,
            name: displayName,
            tag: raw.badge || raw.tag || "\u63A8\u8350",
            // 服务端未下发价格时保留 null（不再补 0），避免付费模型被误判为限免；展示层对 null 按「价待确认」处理。
            price: raw.price != null ? Number(raw.price) : null,
            vipPrice: raw.vipPrice != null ? Number(raw.vipPrice) : null,
            // enabled 由服务端按分组下发；undefined 视为可用（兼容旧 manifest / 静态兜底）
            enabled: raw.enabled !== false,
            singleNOnly: raw.singleNOnly !== void 0 ? Boolean(raw.singleNOnly) : raw.single_n_only !== void 0 ? Boolean(raw.single_n_only) : false,
            unit: "\u5F20",
            desc: raw.desc || "",
            resolutions: resolutions.length > 0 ? resolutions : [
              { label: "1:1 \u6B63\u65B9", icon: "ratio1_1", val: "1024x1024" },
              { label: "16:9 \u6A2A\u5C4F", icon: "ratio16_9", val: "1792x1024" },
              { label: "9:16 \u7AD6\u5C4F", icon: "ratio9_16", val: "1024x1792" }
            ]
          };
        }
        function normalizeVideoModel(raw) {
          if (!raw) return null;
          if (raw.id === "sensenova-6.8-flash" || raw.id === "sensenova-6.9-flash" || raw.name && raw.name.includes("\u5546\u6C64\u65E5\u65E5\u65B0 4K \u52A8\u6548")) {
            return null;
          }
          const isHoriz = (s) => s.startsWith("1280") || s.startsWith("1920") || s.startsWith("2560");
          let resolutions = [];
          if (Array.isArray(raw.resolutions)) {
            resolutions = raw.resolutions.map((r) => {
              if (typeof r === "string") {
                return {
                  label: r,
                  icon: isHoriz(r) ? "ratio16_9" : "ratio9_16",
                  val: r
                };
              }
              return r;
            });
          }
          let durations = [];
          if (Array.isArray(raw.durations)) {
            durations = raw.durations.map((d) => {
              if (typeof d === "number") {
                return { val: d, label: `${d} \u79D2`, tag: d <= 5 ? "\u6807\u914D" : d <= 10 ? "\u957F\u7247" : "\u65D7\u8230" };
              }
              return d;
            });
          }
          const costSec = raw.pricePerSecond != null ? Number(raw.pricePerSecond) : 0;
          const vipCostSec = raw.vipPricePerSecond != null ? Number(raw.vipPricePerSecond) : 0;
          let displayName = (raw.name || raw.id).replace(/[\(（]海螺视频[\)）]/g, "").trim();
          return {
            id: raw.id,
            name: displayName,
            tag: raw.badge || raw.tag || "\u63A8\u8350",
            enabled: raw.enabled !== false,
            pricePerSecond: costSec,
            vipPricePerSecond: vipCostSec,
            priceText: raw.priceText || (costSec === 0 ? "\u9650\u514D \xA50.00/\u79D2" : `\u539F\xA5${costSec.toFixed(2)}/\u79D2`),
            vipPriceText: raw.vipPriceText || (vipCostSec === 0 ? "\u9650\u514D \xA50.00/\u79D2" : `VIP \xA5${vipCostSec.toFixed(2)}/\u79D2`),
            unit: "\u79D2",
            durations: durations.length > 0 ? durations : [{ val: 5, label: "5 \u79D2", tag: "\u6807\u914D" }],
            desc: raw.desc || "",
            resolutions: resolutions.length > 0 ? resolutions : [
              { label: "720P \u6A2A\u5C4F", icon: "ratio16_9", val: "1280x720" },
              { label: "720P \u7AD6\u5C4F", icon: "ratio9_16", val: "720x1280" }
            ]
          };
        }
        const WineTokenManifestManager = {
          _listeners: /* @__PURE__ */ new Set(),
          _data: null,
          _isFetching: false,
          init() {
            let cached = null;
            try {
              if (typeof localStorage !== "undefined") {
                const raw = localStorage.getItem(MANIFEST_CACHE_KEY);
                if (raw) cached = JSON.parse(raw);
              }
            } catch (_) {
            }
            if (!cached) {
              try {
                const fs = require_node_builtin_stub();
                const path = require_node_builtin_stub();
                const os = require_node_builtin_stub();
                const diskFile = path.join(os.homedir(), ".dsh", "storages", "winetoken_manifest.json");
                if (fs.existsSync(diskFile)) {
                  cached = JSON.parse(fs.readFileSync(diskFile, "utf8"));
                }
              } catch (_) {
              }
            }
            if (cached && Array.isArray(cached.imageModels) && Array.isArray(cached.videoModels)) {
              this._data = {
                imageModels: cached.imageModels.map(normalizeImageModel).filter(Boolean),
                videoModels: cached.videoModels.map(normalizeVideoModel).filter(Boolean),
                audioModels: [],
                chatModels: Array.isArray(cached.chatModels) ? cached.chatModels : [],
                updatedAt: cached.updatedAt || 0
              };
            } else {
              this._data = {
                imageModels: BASE_IMAGE_MODELS_FALLBACK,
                videoModels: BASE_VIDEO_MODELS_FALLBACK,
                audioModels: [],
                chatModels: [],
                updatedAt: 0
              };
            }
          },
          // 只暴露服务端标记为可用的模型；旧缓存无 enabled 字段时视为可用。
          // 若过滤后为空（极端异常），退回原清单，避免下拉彻底空白。
          _usable(list) {
            const arr = Array.isArray(list) ? list : [];
            const filtered = arr.filter((m) => m && m.enabled !== false);
            return filtered.length > 0 ? filtered : arr;
          },
          // 对外快照也过滤，保证工坊 manifestSnapshot.imageModels / 订阅回调拿到的是可用清单
          getSnapshot() {
            if (!this._data) this.init();
            const d = this._data;
            return {
              imageModels: this._usable(d.imageModels),
              videoModels: this._usable(d.videoModels),
              audioModels: [],
              chatModels: Array.isArray(d.chatModels) ? d.chatModels : [],
              updatedAt: d.updatedAt || 0
            };
          },
          getImageModels() {
            return this.getSnapshot().imageModels;
          },
          getVideoModels() {
            return this.getSnapshot().videoModels;
          },
          getAudioModels() {
            return this.getSnapshot().audioModels;
          },
          getChatModels() {
            const imgIds = new Set((this._data?.imageModels || []).map((m) => m.id));
            const vidIds = new Set((this._data?.videoModels || []).map((m) => m.id));
            return (this.getSnapshot().chatModels || []).filter(
              (m) => m && m.enabled !== false && !imgIds.has(m.id) && !vidIds.has(m.id)
            );
          },
          getFreeImageModel() {
            const imgs = this.getImageModels();
            const hasRealPrice = (m) => m && m.price != null;
            const free = imgs.find((m) => hasRealPrice(m) && m.price === 0 || m && m.tag && String(m.tag).includes("\u9650\u514D") || m && m.badge && String(m.badge).includes("\u9650\u514D"));
            if (free) return free.id;
            const lite = imgs.find((m) => m && m.id === "sensenova-u1.6-lite");
            if (lite) return lite.id;
            return imgs[0]?.id || "sensenova-u1.6-lite";
          },
          subscribe(listener) {
            this._listeners.add(listener);
            return () => this._listeners.delete(listener);
          },
          _notify() {
            const snapshot = this.getSnapshot();
            for (const fn of this._listeners) {
              try {
                fn(snapshot);
              } catch (_) {
              }
            }
          },
          async fetchManifest(force = false) {
            if (this._isFetching) return;
            this._isFetching = true;
            try {
              const key = getKey();
              const headers = key ? { Authorization: "Bearer " + key } : {};
              const res = await fetch(BASE_URL + "/api/subscription/models/manifest", {
                headers
              });
              if (res.ok) {
                const json = await res.json();
                if (json && json.ok) {
                  const nextImg = (json.imageModels || []).map(normalizeImageModel).filter(Boolean);
                  const nextVid = (json.videoModels || []).map(normalizeVideoModel).filter(Boolean);
                  const nextChat = Array.isArray(json.chatModels) ? json.chatModels : [];
                  if (nextImg.length > 0 || nextVid.length > 0) {
                    const usableImg = nextImg.filter((m) => m.enabled !== false);
                    const usableVid = nextVid.filter((m) => m.enabled !== false);
                    const finalImg = usableImg.length > 0 ? usableImg : BASE_IMAGE_MODELS_FALLBACK;
                    const finalVid = usableVid.length > 0 ? usableVid : BASE_VIDEO_MODELS_FALLBACK;
                    this._data = {
                      imageModels: finalImg,
                      videoModels: finalVid,
                      audioModels: [],
                      chatModels: nextChat,
                      updatedAt: json.updatedAt || Date.now()
                    };
                    try {
                      if (typeof localStorage !== "undefined") {
                        localStorage.setItem(MANIFEST_CACHE_KEY, JSON.stringify(this._data));
                      }
                    } catch (_) {
                    }
                    try {
                      const fs = require_node_builtin_stub();
                      const path = require_node_builtin_stub();
                      const os = require_node_builtin_stub();
                      const storagesDir = path.join(os.homedir(), ".dsh", "storages");
                      if (!fs.existsSync(storagesDir)) fs.mkdirSync(storagesDir, { recursive: true });
                      const diskFile = path.join(storagesDir, "winetoken_manifest.json");
                      fs.writeFileSync(diskFile, JSON.stringify(this._data, null, 2), "utf8");
                    } catch (_) {
                    }
                    this._notify();
                  }
                }
              }
            } catch (err) {
            } finally {
              this._isFetching = false;
            }
          }
        };
        WineTokenManifestManager.init();
        if (typeof window !== "undefined") {
          window.WineTokenManifestManager = WineTokenManifestManager;
        }
        const initialKey = getKey();
        const initialCache = initialKey ? loadBillingCache() : null;
        let billingState = initialCache ? {
          balanceText: initialCache.balanceText || "\u4F59\u989D --",
          usedText: initialCache.usedText || "\u5DF2\u7528 \xA50.00",
          pillText: initialCache.pillText || initialCache.balanceText || "\u4F59\u989D --",
          hasSubscription: Boolean(initialCache.hasSubscription),
          isSuper: Boolean(initialCache.isSuper),
          userGroup: initialCache.userGroup || "",
          walletBalanceCNY: Number(initialCache.walletBalanceCNY || 0),
          totalUsedCNY: Number(initialCache.totalUsedCNY || 0),
          subRemainAmountCNY: Number(initialCache.subRemainAmountCNY || 0),
          subAmountTotalCNY: Number(initialCache.subAmountTotalCNY || 0),
          subAmountUsedCNY: Number(initialCache.subAmountUsedCNY || 0),
          subUsedPercent: Number(initialCache.subUsedPercent || 0),
          remainDays: Number(initialCache.remainDays || 0),
          subPlanTitle: initialCache.subPlanTitle || "",
          subGroup: initialCache.subGroup || "",
          subEndTime: Number(initialCache.subEndTime || 0),
          tooltip: initialCache.tooltip || "WineToken \u8D26\u6237\u7BA1\u7406",
          isFetching: false,
          isCached: true
        } : {
          balanceText: initialKey ? "\u4F59\u989D --" : "\u672A\u914D\u7F6E Key",
          usedText: initialKey ? "\u5DF2\u7528 \xA50.00" : "\u70B9\u51FB\u914D\u7F6E",
          pillText: initialKey ? "\u4F59\u989D --" : "\u672A\u914D\u7F6E Key",
          hasSubscription: false,
          isSuper: false,
          userGroup: "",
          walletBalanceCNY: 0,
          totalUsedCNY: 0,
          subRemainAmountCNY: 0,
          subAmountTotalCNY: 0,
          subAmountUsedCNY: 0,
          subUsedPercent: 0,
          remainDays: 0,
          subPlanTitle: "",
          subGroup: "",
          subEndTime: 0,
          tooltip: initialKey ? "\u70B9\u51FB\u7BA1\u7406 WineToken \u8D26\u6237\u4E0E\u5BC6\u94A5" : "\u672A\u914D\u7F6E API Key\uFF0C\u70B9\u51FB\u5FEB\u901F\u586B\u5165",
          isFetching: false,
          isCached: false
        };
        const listeners = /* @__PURE__ */ new Set();
        function notify() {
          for (const fn of listeners) {
            try {
              fn({ ...billingState });
            } catch (_) {
            }
          }
        }
        async function updateBilling() {
          const key = getKey();
          if (!key) {
            billingState.balanceText = "\u672A\u914D\u7F6E Key";
            billingState.usedText = "\u70B9\u51FB\u914D\u7F6E";
            billingState.pillText = "\u672A\u914D\u7F6E Key";
            billingState.hasSubscription = false;
            billingState.isSuper = false;
            billingState.userGroup = "";
            billingState.walletBalanceCNY = 0;
            billingState.totalUsedCNY = 0;
            billingState.subRemainAmountCNY = 0;
            billingState.subAmountTotalCNY = 0;
            billingState.subAmountUsedCNY = 0;
            billingState.subUsedPercent = 0;
            billingState.remainDays = 0;
            billingState.subPlanTitle = "";
            billingState.subGroup = "";
            billingState.subEndTime = 0;
            billingState.tooltip = "\u672A\u914D\u7F6E API Key\uFF0C\u70B9\u51FB\u5FEB\u901F\u586B\u5165";
            billingState.isFetching = false;
            notify();
            return;
          }
          if (billingState.isFetching) return;
          billingState.isFetching = true;
          try {
            WineTokenManifestManager.fetchManifest();
          } catch (_) {
          }
          try {
            const headers = { Authorization: "Bearer " + key };
            let subStatusData = null;
            try {
              const subStatusRes = await fetch(BASE_URL + "/api/subscription/status", { headers });
              if (subStatusRes.ok) {
                subStatusData = await subStatusRes.json();
              }
            } catch (_) {
            }
            let usageData = null;
            try {
              const now = /* @__PURE__ */ new Date();
              const firstDay = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split("T")[0];
              const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split("T")[0];
              const usageRes = await fetch(BASE_URL + "/dashboard/billing/usage?start_date=" + firstDay + "&end_date=" + lastDay, { headers });
              if (usageRes.ok) {
                usageData = await usageRes.json();
              }
            } catch (_) {
            }
            if (subStatusData && subStatusData.ok) {
              const walletCNY = Number(subStatusData.wallet_balance_cny || 0);
              billingState.walletBalanceCNY = walletCNY;
              const walletBalStr = formatCNY(walletCNY);
              const totalUsedCNY = Number(subStatusData.total_used_cny != null ? subStatusData.total_used_cny : subStatusData.token_used_cny != null ? subStatusData.token_used_cny : subStatusData.wallet_used_cny || 0);
              billingState.totalUsedCNY = totalUsedCNY;
              billingState.tokenUsedCNY = subStatusData.token_used_cny != null ? Number(subStatusData.token_used_cny) : null;
              const totalUsedCNYStr = formatCNY(totalUsedCNY);
              billingState.usedText = "\u5DF2\u7528 \xA5" + totalUsedCNYStr;
              const uGroup = (subStatusData.user && subStatusData.user.group || "").toLowerCase();
              const tGroup = (subStatusData.token && subStatusData.token.group || "").toLowerCase();
              const sGroup = (subStatusData.subscription && subStatusData.subscription.upgrade_group || "").toLowerCase();
              const isSuper = Boolean(subStatusData.is_super || uGroup === "super" || tGroup === "super" || sGroup === "super");
              billingState.isSuper = isSuper;
              billingState.userGroup = isSuper ? "super" : sGroup || uGroup || tGroup || "default";
              const hasSub = Boolean(subStatusData.subscribed && subStatusData.subscription && !isSuper);
              billingState.hasSubscription = hasSub;
              if (isSuper) {
                billingState.subPlanTitle = "SUPER \u4F1A\u5458\u7279\u6743";
                billingState.subGroup = "super";
                billingState.subAmountTotalCNY = 0;
                billingState.subAmountUsedCNY = 0;
                billingState.subRemainAmountCNY = 0;
                billingState.subUsedPercent = 0;
                billingState.remainDays = 0;
                billingState.subEndTime = 0;
                billingState.balanceText = "\u94B1\u5305 \xA5" + walletBalStr;
                billingState.pillText = "SUPER \xB7 \u94B1\u5305 \xA5" + walletBalStr;
                billingState.tooltip = `SUPER \u4F1A\u5458\u7279\u6743 (9\u6298\u7279\u60E0 \xB7 \u65E0\u9650\u91CF\u4E13\u5C5E\u514D\u8D39\u6A21\u578B) \xB7 \u94B1\u5305\u6C38\u4E45: \xA5${walletBalStr} \xB7 \u603B\u7D2F\u8BA1\u8C03\u7528: \xA5${totalUsedCNYStr}`;
              } else if (hasSub) {
                const sub = subStatusData.subscription;
                billingState.subPlanTitle = sub.plan_title || "VIP \u8BA2\u9605\u5957\u9910";
                billingState.subGroup = (sub.upgrade_group || "vip").toLowerCase();
                billingState.subAmountTotalCNY = Number(sub.amount_total_cny || 0);
                billingState.subAmountUsedCNY = Number(sub.amount_used_cny || 0);
                billingState.subRemainAmountCNY = Number(sub.remain_amount_cny || 0);
                billingState.subUsedPercent = Number(sub.used_percent || 0);
                billingState.remainDays = Number(sub.remain_days || 0);
                billingState.subEndTime = Number(sub.end_time || 0);
                const groupLabel = billingState.subGroup === "svip" ? "SVIP" : billingState.subGroup === "vip" ? "VIP" : "\u5957\u9910";
                const subRemStr = formatCNY(billingState.subRemainAmountCNY);
                billingState.pillText = `${groupLabel} \xA5${subRemStr} \xB7 \u94B1\u5305 \xA5${walletBalStr}`;
                billingState.balanceText = `\xA5${subRemStr}`;
                billingState.tooltip = `${groupLabel}\u9650\u65F6\u989D\u5EA6: \xA5${subRemStr} (\u5DF2\u7528 ${billingState.subUsedPercent}%, \u5269${billingState.remainDays}\u5929) \xB7 \u94B1\u5305\u6C38\u4E45: \xA5${walletBalStr} \xB7 \u603B\u7D2F\u8BA1\u8C03\u7528: \xA5${totalUsedCNYStr}`;
              } else {
                billingState.subPlanTitle = "";
                billingState.subGroup = "";
                billingState.subAmountTotalCNY = 0;
                billingState.subAmountUsedCNY = 0;
                billingState.subRemainAmountCNY = 0;
                billingState.subUsedPercent = 0;
                billingState.remainDays = 0;
                billingState.subEndTime = 0;
                billingState.balanceText = "\u4F59\u989D \xA5" + walletBalStr;
                billingState.pillText = "\u4F59\u989D \xA5" + walletBalStr;
                billingState.tooltip = "\u94B1\u5305\u6C38\u4E45\u4F59\u989D: \xA5" + walletBalStr + " \xB7 \u603B\u7D2F\u8BA1\u8C03\u7528: \xA5" + totalUsedCNYStr;
              }
              billingState.isCached = false;
            } else {
              let usedCNYNum = 0;
              try {
                const usageRes = await fetch(BASE_URL + "/dashboard/billing/usage", { headers });
                if (usageRes.ok) {
                  const usageData2 = await usageRes.json();
                  if (usageData2 && usageData2.total_usage != null) {
                    usedCNYNum = Number(usageData2.total_usage) / 100;
                  }
                }
              } catch (_) {
              }
              let tokenUsage = null;
              try {
                const usageTokenRes = await fetch(BASE_URL + "/api/usage/token/", { headers });
                if (usageTokenRes.ok) tokenUsage = await usageTokenRes.json();
              } catch (_) {
              }
              let subData = null;
              try {
                const subRes = await fetch(BASE_URL + "/dashboard/billing/subscription", { headers });
                if (subRes.ok) subData = await subRes.json();
              } catch (_) {
              }
              let balCNY = null;
              if (tokenUsage?.data?.user_quota?.total_available != null) {
                balCNY = tokenUsage.data.user_quota.total_available / 5e5;
              } else if (tokenUsage?.data?.unlimited_quota === false && tokenUsage?.data?.total_available != null) {
                balCNY = tokenUsage.data.total_available / 5e5;
              } else if (subData?.hard_limit_usd && subData.hard_limit_usd < 1e8) {
                balCNY = Math.max(0, subData.hard_limit_usd - usedCNYNum);
              }
              let fallbackTotalUsed = usedCNYNum;
              if (tokenUsage?.data?.total_used != null) {
                fallbackTotalUsed = tokenUsage.data.total_used / 5e5;
              } else if (tokenUsage?.data?.user_quota?.total_used != null) {
                fallbackTotalUsed = tokenUsage.data.user_quota.total_used / 5e5;
              }
              billingState.totalUsedCNY = fallbackTotalUsed;
              const totalUsedCNYStr = formatCNY(fallbackTotalUsed);
              billingState.usedText = "\u5DF2\u7528 \xA5" + totalUsedCNYStr;
              if (balCNY != null) {
                billingState.walletBalanceCNY = balCNY;
                const balStr = formatCNY(balCNY);
                billingState.balanceText = "\u4F59\u989D \xA5" + balStr;
                billingState.pillText = "\u4F59\u989D \xA5" + balStr;
                billingState.tooltip = "\u5F53\u524D\u4F59\u989D: \xA5" + balStr + " \xB7 \u603B\u7D2F\u8BA1\u8C03\u7528: \xA5" + totalUsedCNYStr;
                billingState.isCached = false;
              } else if (billingState.walletBalanceCNY > 0) {
                billingState.tooltip = "\u5F53\u524D\u4F59\u989D: \xA5" + formatCNY(billingState.walletBalanceCNY) + " (\u7F13\u5B58) \xB7 \u603B\u7D2F\u8BA1\u8C03\u7528: \xA5" + totalUsedCNYStr;
              } else {
                billingState.balanceText = "\u4F59\u989D --";
                billingState.pillText = "\u4F59\u989D --";
                billingState.tooltip = "WineToken AI \u7F51\u5173 \xB7 \u603B\u7D2F\u8BA1\u8C03\u7528: \xA5" + totalUsedCNYStr;
              }
              const nowSec = Date.now() / 1e3;
              const hardLimit = subData?.hard_limit_usd || 0;
              const hasSub = subData?.access_until && subData.access_until > nowSec && hardLimit < 1e8;
              billingState.hasSubscription = Boolean(hasSub);
              if (hasSub) {
                let pct = 0;
                if (tokenUsage?.data?.total_granted && tokenUsage.data.total_granted > 0) {
                  const tokenUsed = Math.max(0, tokenUsage.data.total_used || 0);
                  pct = Math.min(100, Math.max(0, Math.round(tokenUsed / tokenUsage.data.total_granted * 100)));
                } else if (hardLimit > 0) {
                  pct = Math.min(100, Math.max(0, Math.round(usedCNYNum / hardLimit * 100)));
                }
                billingState.subUsedPercent = pct;
                const remainDays = Math.max(1, Math.ceil((subData.access_until - nowSec) / 86400));
                billingState.remainDays = remainDays;
              } else {
                billingState.remainDays = 0;
              }
            }
            saveBillingCache(billingState);
          } catch (e) {
            console.warn("[WineToken Client] Billing update failed:", e);
          } finally {
            billingState.isFetching = false;
            notify();
          }
        }
        updateBilling();
        const billingTimer = setInterval(updateBilling, 12e4);
        if (billingTimer && typeof billingTimer.unref === "function") {
          billingTimer.unref();
        }
        if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
          window.addEventListener("focus", () => {
            updateBilling();
          });
        }
        if (typeof document !== "undefined") {
          try {
            if (!document.getElementById("winetoken-studio-keyframes")) {
              const styleEl = document.createElement("style");
              styleEl.id = "winetoken-studio-keyframes";
              styleEl.textContent = "@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }";
              document.head.appendChild(styleEl);
            }
          } catch (_) {
          }
        }
        var __wtModuleRegistered = false;
        var __wtStateKey = "__WINETOKEN_CLIENT_MODULE_STATE__";
        var __wtLoaderKey = "__ModuleLoader__";
        var __wtMarkState = function(state) {
          try {
            if (typeof window !== "undefined") window[__wtStateKey] = state;
          } catch (_) {
          }
        };
        function __wtDoRegister(loader) {
          if (__wtModuleRegistered) return;
          if (!loader || typeof loader.load !== "function") return;
          try {
            const __wtLoadResult = loader.load({
              id: "@winetoken/dsh-plugin-winetoken",
              factory(require2) {
                if (typeof globalThis !== "undefined" && globalThis && typeof require2 === "function") {
                  globalThis.__WINETOKEN_HOST_REQUIRE__ = require2;
                }
                const React = require2("react");
                const h = React.createElement;
                let ReactDOM = null;
                try {
                  ReactDOM = require2("react-dom");
                } catch (_) {
                }
                ensureSiblingModules(require2);
                const THEME_DARK = {
                  isDark: true,
                  bgMain: "#0d0d0f",
                  bgHeader: "#121215",
                  bgSidebar: "#131316",
                  bgCard: "#18181c",
                  bgCardSubtle: "rgba(255, 255, 255, 0.03)",
                  bgInput: "#1b1b1f",
                  bgStage: "#0d0d0f",
                  // 展台深色基底
                  borderSubtle: "rgba(255, 255, 255, 0.07)",
                  borderStrong: "rgba(255, 255, 255, 0.12)",
                  textPrimary: "#ffffff",
                  textSecondary: "#a1a1aa",
                  textMuted: "#71717a",
                  textPlaceholder: "rgba(255, 255, 255, 0.35)",
                  btnPrimaryBg: "#ffffff",
                  btnPrimaryText: "#000000",
                  btnDisabledBg: "#27272a",
                  btnDisabledText: "#71717a",
                  chipActiveBg: "#27272a",
                  chipActiveText: "#ffffff",
                  chipNormalBg: "rgba(255, 255, 255, 0.03)",
                  chipNormalBorder: "rgba(255, 255, 255, 0.07)",
                  chipNormalText: "#a1a1aa",
                  popoverBg: "#121215",
                  popoverBorder: "rgba(255, 255, 255, 0.12)",
                  popoverShadow: "0 16px 40px rgba(0, 0, 0, 0.75), 0 0 1px rgba(255, 255, 255, 0.2)",
                  popoverInputBg: "rgba(0, 0, 0, 0.4)",
                  popoverCodeBg: "rgba(0, 0, 0, 0.25)",
                  floatingBarBg: "rgba(24, 24, 27, 0.92)",
                  floatingBarBorder: "rgba(255, 255, 255, 0.12)",
                  imgBorder: "rgba(255, 255, 255, 0.1)",
                  imgSelectedBorder: "#ffffff",
                  emptyBoxBg: "rgba(255, 255, 255, 0.03)",
                  emptyBoxBorder: "rgba(255, 255, 255, 0.06)"
                };
                const THEME_LIGHT = {
                  isDark: false,
                  bgMain: "#f9fafb",
                  bgHeader: "#ffffff",
                  bgSidebar: "#ffffff",
                  bgCard: "#f3f4f6",
                  bgCardSubtle: "rgba(0, 0, 0, 0.02)",
                  bgInput: "#ffffff",
                  bgStage: "#f3f4f6",
                  // 方案 C：展台同步自适应为现代高雅浅灰展台
                  borderSubtle: "rgba(0, 0, 0, 0.08)",
                  borderStrong: "rgba(0, 0, 0, 0.15)",
                  textPrimary: "#111827",
                  textSecondary: "#4b5563",
                  textMuted: "#9ca3af",
                  textPlaceholder: "rgba(0, 0, 0, 0.35)",
                  btnPrimaryBg: "#111827",
                  btnPrimaryText: "#ffffff",
                  btnDisabledBg: "#e5e7eb",
                  btnDisabledText: "#9ca3af",
                  chipActiveBg: "#ffffff",
                  chipActiveText: "#111827",
                  chipNormalBg: "rgba(0, 0, 0, 0.03)",
                  chipNormalBorder: "rgba(0, 0, 0, 0.08)",
                  chipNormalText: "#4b5563",
                  popoverBg: "#ffffff",
                  popoverBorder: "rgba(0, 0, 0, 0.12)",
                  popoverShadow: "0 16px 36px rgba(0, 0, 0, 0.14), 0 1px 4px rgba(0, 0, 0, 0.06)",
                  popoverInputBg: "#f9fafb",
                  popoverCodeBg: "rgba(0, 0, 0, 0.04)",
                  floatingBarBg: "rgba(255, 255, 255, 0.94)",
                  floatingBarBorder: "rgba(0, 0, 0, 0.12)",
                  imgBorder: "rgba(0, 0, 0, 0.12)",
                  imgSelectedBorder: "#111827",
                  emptyBoxBg: "rgba(0, 0, 0, 0.03)",
                  emptyBoxBorder: "rgba(0, 0, 0, 0.08)"
                };
                function useTheme() {
                  const [isDark, setIsDark] = React.useState(() => {
                    if (typeof document === "undefined") return true;
                    const cls = (document.documentElement.className || "") + " " + (document.body?.className || "");
                    if (cls.includes("light") || cls.includes("vscode-light")) return false;
                    if (cls.includes("dark") || cls.includes("vscode-dark")) return true;
                    const docTheme = document.documentElement.getAttribute("data-theme");
                    if (docTheme === "light") return false;
                    if (docTheme === "dark") return true;
                    if (typeof window !== "undefined" && window.matchMedia) {
                      return window.matchMedia("(prefers-color-scheme: dark)").matches;
                    }
                    return true;
                  });
                  React.useEffect(() => {
                    if (typeof document === "undefined") return;
                    const checkTheme = () => {
                      const cls = (document.documentElement.className || "") + " " + (document.body?.className || "");
                      let dark = true;
                      if (cls.includes("light") || cls.includes("vscode-light")) dark = false;
                      else if (cls.includes("dark") || cls.includes("vscode-dark")) dark = true;
                      else {
                        const docTheme = document.documentElement.getAttribute("data-theme");
                        if (docTheme === "light") dark = false;
                        else if (docTheme === "dark") dark = true;
                        else if (typeof window !== "undefined" && window.matchMedia) {
                          dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
                        }
                      }
                      setIsDark(dark);
                    };
                    const observer = new MutationObserver(checkTheme);
                    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
                    if (document.body) {
                      observer.observe(document.body, { attributes: true, attributeFilter: ["class", "data-theme"] });
                    }
                    let mediaQuery = null;
                    if (typeof window !== "undefined" && window.matchMedia) {
                      mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
                      try {
                        mediaQuery.addEventListener("change", checkTheme);
                      } catch (_) {
                        try {
                          mediaQuery.addListener(checkTheme);
                        } catch (_2) {
                        }
                      }
                    }
                    return () => {
                      observer.disconnect();
                      if (mediaQuery) {
                        try {
                          mediaQuery.removeEventListener("change", checkTheme);
                        } catch (_) {
                          try {
                            mediaQuery.removeListener(checkTheme);
                          } catch (_2) {
                          }
                        }
                      }
                    };
                  }, []);
                  return isDark ? THEME_DARK : THEME_LIGHT;
                }
                function useNarrowViewport(breakpoint = 640) {
                  const query = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(max-width: " + breakpoint + "px)") : null;
                  const [isNarrow, setIsNarrow] = React.useState(() => query ? query.matches : false);
                  React.useEffect(() => {
                    if (!query) return void 0;
                    const onChange = (e) => setIsNarrow(e.matches);
                    try {
                      query.addEventListener("change", onChange);
                    } catch (_) {
                      try {
                        query.addListener(onChange);
                      } catch (_2) {
                      }
                    }
                    setIsNarrow(query.matches);
                    return () => {
                      try {
                        query.removeEventListener("change", onChange);
                      } catch (_) {
                        try {
                          query.removeListener(onChange);
                        } catch (_2) {
                        }
                      }
                    };
                  }, [query]);
                  return isNarrow;
                }
                function Icon({ name, size = 16, style = {} }) {
                  const icons = {
                    palette: [
                      h("circle", { key: "c1", cx: "13.5", cy: "6.5", r: ".5", fill: "currentColor" }),
                      h("circle", { key: "c2", cx: "17.5", cy: "10.5", r: ".5", fill: "currentColor" }),
                      h("circle", { key: "c3", cx: "8.5", cy: "7.5", r: ".5", fill: "currentColor" }),
                      h("circle", { key: "c4", cx: "6.5", cy: "12.5", r: ".5", fill: "currentColor" }),
                      h("path", { key: "p1", d: "M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" })
                    ],
                    camera: [
                      h("path", { key: "p1", d: "M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" }),
                      h("circle", { key: "c1", cx: "12", cy: "13", r: "4" })
                    ],
                    video: [
                      h("polygon", { key: "pl", points: "23 7 16 12 23 17 23 7" }),
                      h("rect", { key: "rc", x: "1", y: "5", width: "15", height: "14", rx: "2", ry: "2" })
                    ],
                    sparkles: [
                      h("path", { key: "p1", d: "m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" })
                    ],
                    arrowLeft: [
                      h("line", { key: "l1", x1: "19", x2: "5", y1: "12", y2: "12" }),
                      h("polyline", { key: "pl", points: "12 19 5 12 12 5" })
                    ],
                    arrowUp: [
                      h("line", { key: "l1", x1: "12", x2: "12", y1: "19", y2: "5" }),
                      h("polyline", { key: "pl", points: "5 12 12 5 19 12" })
                    ],
                    arrowDown: [
                      h("line", { key: "l1", x1: "12", x2: "12", y1: "5", y2: "19" }),
                      h("polyline", { key: "pl", points: "19 12 12 19 5 12" })
                    ],
                    download: [
                      h("path", { key: "p1", d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }),
                      h("polyline", { key: "pl", points: "7 10 12 15 17 10" }),
                      h("line", { key: "l1", x1: "12", x2: "12", y1: "15", y2: "3" })
                    ],
                    copy: [
                      h("rect", { key: "r1", width: "13", height: "13", x: "9", y: "9", rx: "2", ry: "2" }),
                      h("path", { key: "p1", d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" })
                    ],
                    refresh: [
                      h("path", { key: "p1", d: "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" }),
                      h("path", { key: "p2", d: "M21 3v5h-5" }),
                      h("path", { key: "p3", d: "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" }),
                      h("path", { key: "p4", d: "M8 16H3v5" })
                    ],
                    trash: [
                      h("path", { key: "p1", d: "M3 6h18" }),
                      h("path", { key: "p2", d: "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" }),
                      h("path", { key: "p3", d: "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" })
                    ],
                    check: [
                      h("polyline", { key: "pl", points: "20 6 9 17 4 12" })
                    ],
                    ratio1_1: [
                      h("rect", { key: "r1", x: "4", y: "4", width: "16", height: "16", rx: "2" })
                    ],
                    ratio16_9: [
                      h("rect", { key: "r1", x: "2", y: "6", width: "20", height: "12", rx: "2" })
                    ],
                    ratio9_16: [
                      h("rect", { key: "r1", x: "6", y: "2", width: "12", height: "20", rx: "2" })
                    ],
                    wallet: [
                      h("path", { key: "p1", d: "M21 12V7H5a2 2 0 0 1 0-4h14v4" }),
                      h("path", { key: "p2", d: "M3 5v14a2 2 0 0 0 2 2h16v-5" }),
                      h("path", { key: "p3", d: "M18 12a2 2 0 0 0 0 4h4v-4Z" })
                    ],
                    imageEmpty: [
                      h("rect", { key: "r1", width: "18", height: "18", x: "3", y: "3", rx: "2", ry: "2" }),
                      h("circle", { key: "c1", cx: "9", cy: "9", r: "2" }),
                      h("path", { key: "p1", d: "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" })
                    ],
                    upload: [
                      h("path", { key: "p1", d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }),
                      h("polyline", { key: "pl", points: "17 8 12 3 7 8" }),
                      h("line", { key: "l1", x1: "12", x2: "12", y1: "3", y2: "15" })
                    ],
                    close: [
                      h("line", { key: "l1", x1: "18", x2: "6", y1: "6", y2: "18" }),
                      h("line", { key: "l2", x1: "6", x2: "18", y1: "6", y2: "18" })
                    ],
                    spinner: [
                      h("path", { key: "p1", d: "M21 12a9 9 0 1 1-6.219-8.56" })
                    ],
                    keyIcon: [
                      h("circle", { key: "c", cx: "7.5", cy: "15.5", r: "5.5" }),
                      h("path", { key: "p1", d: "m21 2-9.6 9.6" }),
                      h("path", { key: "p2", d: "m15.5 7.5 3 3L22 7l-2-2" })
                    ],
                    crown: [
                      h("path", { key: "p1", d: "M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.768a1 1 0 0 1-.965.713H5.818a1 1 0 0 1-.965-.713L2.019 6.019a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z" })
                    ],
                    messageSquare: [
                      h("path", { key: "p1", d: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" })
                    ],
                    plus: [
                      h("line", { key: "l1", x1: "12", y1: "5", x2: "12", y2: "19" }),
                      h("line", { key: "l2", x1: "5", y1: "12", x2: "19", y2: "12" })
                    ],
                    grip: [
                      h("circle", { key: "c1", cx: "9", cy: "12", r: "1" }),
                      h("circle", { key: "c2", cx: "9", cy: "5", r: "1" }),
                      h("circle", { key: "c3", cx: "9", cy: "19", r: "1" }),
                      h("circle", { key: "c4", cx: "15", cy: "12", r: "1" }),
                      h("circle", { key: "c5", cx: "15", cy: "5", r: "1" }),
                      h("circle", { key: "c6", cx: "15", cy: "19", r: "1" })
                    ],
                    tag: [
                      h("path", { key: "p1", d: "M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" }),
                      h("line", { key: "l1", x1: "7", y1: "7", x2: "7.01", y2: "7" })
                    ],
                    edit: [
                      h("path", { key: "p1", d: "M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" }),
                      h("path", { key: "p2", d: "M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" })
                    ],
                    externalLink: [
                      h("path", { key: "p1", d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" }),
                      h("polyline", { key: "pl", points: "15 3 21 3 21 9" }),
                      h("line", { key: "l1", x1: "10", y1: "14", x2: "21", y2: "3" })
                    ],
                    clock: [
                      h("circle", { key: "c1", cx: "12", cy: "12", r: "10" }),
                      h("polyline", { key: "p1", points: "12 6 12 12 16 14" })
                    ],
                    barChart: [
                      h("line", { key: "l1", x1: "12", x2: "12", y1: "20", y2: "10" }),
                      h("line", { key: "l2", x1: "18", x2: "18", y1: "20", y2: "4" }),
                      h("line", { key: "l3", x1: "6", x2: "6", y1: "20", y2: "16" })
                    ],
                    help: [
                      h("circle", { key: "c", cx: "12", cy: "12", r: "10" }),
                      h("path", { key: "p", d: "M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" }),
                      h("line", { key: "l", x1: "12", y1: "17", x2: "12.01", y2: "17" })
                    ],
                    canvas: [
                      h("rect", { key: "r", x: "3", y: "3", width: "18", height: "18", rx: "2" }),
                      h("path", { key: "p", d: "M3 9h18M9 21V9" })
                    ],
                    user: [
                      h("path", { key: "p1", d: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" }),
                      h("circle", { key: "c1", cx: "12", cy: "7", r: "4" })
                    ],
                    link: [
                      h("path", { key: "p1", d: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" }),
                      h("path", { key: "p2", d: "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" })
                    ],
                    folder: [
                      h("path", { key: "p1", d: "M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" })
                    ],
                    file: [
                      h("path", { key: "p1", d: "M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" }),
                      h("polyline", { key: "pl", points: "13 2 13 9 20 9" })
                    ]
                  };
                  return h("svg", {
                    width: size,
                    height: size,
                    viewBox: "0 0 24 24",
                    fill: "none",
                    stroke: "currentColor",
                    strokeWidth: 2,
                    strokeLinecap: "round",
                    strokeLinejoin: "round",
                    style: { display: "inline-block", verticalAlign: "middle", flexShrink: 0, ...style }
                  }, icons[name] || []);
                }
                function WineTokenAccountPopover({ onClose, positionTop = false }) {
                  const theme = useTheme();
                  const isNarrowViewport = useNarrowViewport();
                  const [currentKey, setCurrentKey] = React.useState(getKey());
                  const [keyInput, setKeyInput] = React.useState("");
                  const [showKeyInput, setShowKeyInput] = React.useState(!currentKey);
                  const [statusTip, setStatusTip] = React.useState("");
                  const [copyTip, setCopyTip] = React.useState(false);
                  const [billing, setBilling] = React.useState({ ...billingState });
                  const [hostMismatch, setHostMismatch] = React.useState(false);
                  const popoverRef = React.useRef(null);
                  React.useEffect(() => {
                    const listener = (b) => setBilling(b);
                    listeners.add(listener);
                    return () => listeners.delete(listener);
                  }, []);
                  const refreshHostMismatch = async (isAlive) => {
                    try {
                      const verify = await Promise.resolve(WineTokenCredentialBridge.verifyHostKey());
                      if (typeof isAlive === "function" && !isAlive()) return;
                      setHostMismatch(Boolean(verify && verify.status === "mismatch" && verify.localKey));
                    } catch (_) {
                    }
                  };
                  React.useEffect(() => {
                    let alive = true;
                    refreshHostMismatch(() => alive);
                    return () => {
                      alive = false;
                    };
                  }, []);
                  React.useEffect(() => {
                    function handleKeyDown(e) {
                      if (e.key === "Escape") onClose();
                    }
                    function handleClickOutside(e) {
                      if (popoverRef.current && !popoverRef.current.contains(e.target)) {
                        onClose();
                      }
                    }
                    window.addEventListener("keydown", handleKeyDown);
                    document.addEventListener("mousedown", handleClickOutside);
                    return () => {
                      window.removeEventListener("keydown", handleKeyDown);
                      document.removeEventListener("mousedown", handleClickOutside);
                    };
                  }, [onClose]);
                  const maskedKey = currentKey ? currentKey.length <= 6 ? "******" : currentKey.length <= 12 ? currentKey.slice(0, 2) + "\xB7\xB7\xB7\xB7" + currentKey.slice(-2) : currentKey.slice(0, 7) + "\xB7\xB7\xB7\xB7\xB7\xB7\xB7\xB7" + currentKey.slice(-4) : "\u672A\u914D\u7F6E";
                  const handleCopyKey = () => {
                    try {
                      if (typeof navigator !== "undefined" && navigator.clipboard) {
                        navigator.clipboard.writeText(currentKey);
                        setCopyTip(true);
                        setTimeout(() => setCopyTip(false), 1500);
                      }
                    } catch (_) {
                    }
                  };
                  const handleSaveKey = async () => {
                    const trimmed = keyInput.trim();
                    if (!trimmed) {
                      setStatusTip("\u8BF7\u8F93\u5165\u6709\u6548\u7684 API Key");
                      return;
                    }
                    const saveRes = await WineTokenCredentialBridge.saveKey(trimmed);
                    if (saveRes && saveRes.success === false) {
                      if (saveRes.hostKeyStillOld) {
                        setStatusTip(saveRes.warning || "\u672C\u5730\u5DF2\u4FDD\u5B58\uFF0C\u4F46\u5BBF\u4E3B\u914D\u7F6E\u672A\u786E\u8BA4\u5199\u5165\uFF0C\u5BF9\u8BDD\u4E0D\u4F1A\u5207\u6362\u3002\n\u8865\u6551\uFF1A\u91CD\u8F7D\u7A97\u53E3\u540E\u91CD\u8BD5\uFF1B\u82E5\u4ECD\u4E0D\u751F\u6548\uFF0C\u8BF7\u68C0\u67E5\u5BBF\u4E3B\u51ED\u636E `WINETOKEN_API_KEY`\u3002");
                        setTimeout(() => setStatusTip(""), 8e3);
                        return;
                      }
                      if (saveRes.status === "local-only") {
                        setStatusTip(saveRes.warning || "\u672C\u5730\u5DF2\u4FDD\u5B58\uFF0C\u5BBF\u4E3B\u914D\u7F6E\u672A\u786E\u8BA4\u5199\u5165\uFF0C\u8BF7\u91CD\u65B0\u4FDD\u5B58\u6216\u68C0\u67E5\u5BBF\u4E3B\u914D\u7F6E\u3002");
                        setTimeout(() => setStatusTip(""), 8e3);
                        return;
                      }
                      setStatusTip(`\u4FDD\u5B58\u5F02\u5E38: ${saveRes.error || saveRes.reason || "\u5199\u5165\u5931\u8D25"}`);
                      return;
                    }
                    setCurrentKey(trimmed);
                    setKeyInput("");
                    setShowKeyInput(false);
                    setHostMismatch(false);
                    refreshHostMismatch();
                    setStatusTip("\u6B63\u5728\u8FDE\u63A5\u5E76\u540C\u6B65\u5168\u5C40\u51ED\u636E...");
                    await updateBilling();
                    try {
                      WineTokenManifestManager.fetchManifest(true);
                    } catch (_) {
                    }
                    if (saveRes && saveRes.partial) {
                      setStatusTip("\u5DF2\u4FDD\u5B58\uFF01\u7ED8\u56FE / \u89C6\u9891 / \u8D26\u5355\u4E0E\u672C\u5730\u5DE5\u5177\u5DF2\u5168\u90E8\u751F\u6548\uFF1B\u5B98\u65B9\u5BF9\u8BDD\u901A\u9053\u6682\u53D7\u684C\u9762\u7AEF\u9650\u5236 (" + (saveRes.warning || "\u65E0\u6CD5\u5199\u5165\u7CFB\u7EDF\u51ED\u636E") + ")");
                      setTimeout(() => setStatusTip(""), 6e3);
                    } else {
                      setStatusTip("\u5DF2\u4FDD\u5B58\u5E76\u540C\u6B65\u5BBF\u4E3B\u914D\u7F6E\uFF0C\u5BF9\u8BDD\u6A21\u578B\u4E0E\u7ED8\u56FE/\u89C6\u9891\u5DE5\u5177\u5DF2\u5168\u94FE\u8DEF\u5C31\u7EEA");
                      setTimeout(() => setStatusTip(""), 3e3);
                    }
                  };
                  const handleResetKey = async () => {
                    const clearRes = await WineTokenCredentialBridge.clearKey();
                    setCurrentKey(DEFAULT_KEY);
                    setKeyInput("");
                    setShowKeyInput(true);
                    setStatusTip("\u5DF2\u6E05\u7A7A\u914D\u7F6E\uFF0C\u6B63\u5728\u5237\u65B0...");
                    await updateBilling();
                    if (clearRes && clearRes.hostKeyStillThere) {
                      setStatusTip(clearRes.warning || "\u672C\u5730\u5DF2\u6E05\u7A7A\uFF0C\u4F46\u5BBF\u4E3B\u914D\u7F6E\u672A\u786E\u8BA4\u6E05\u9664\u3002\n\u8865\u6551\uFF1A\u91CD\u8F7D\u7A97\u53E3\u540E\u91CD\u8BD5\uFF1B\u82E5\u4ECD\u4E0D\u751F\u6548\uFF0C\u8BF7\u68C0\u67E5\u5BBF\u4E3B\u914D\u7F6E `WINETOKEN_API_KEY`\u3002");
                      setTimeout(() => setStatusTip(""), 8e3);
                      return;
                    }
                    refreshHostMismatch();
                    setStatusTip("\u5DF2\u6062\u590D\u672A\u914D\u7F6E\u72B6\u6001\uFF01");
                    setTimeout(() => setStatusTip(""), 3e3);
                  };
                  const handleSyncHost = async () => {
                    if (!currentKey) return;
                    const saveRes = await WineTokenCredentialBridge.saveKey(currentKey);
                    if (saveRes && saveRes.success === false) {
                      setStatusTip(saveRes.warning || "\u540C\u6B65\u5931\u8D25\uFF0C\u5BBF\u4E3B\u914D\u7F6E\u672A\u786E\u8BA4\u5199\u5165\uFF0C\u8BF7\u68C0\u67E5\u5BBF\u4E3B\u914D\u7F6E `WINETOKEN_API_KEY`\u3002");
                      setTimeout(() => setStatusTip(""), 8e3);
                      return;
                    }
                    setHostMismatch(false);
                    refreshHostMismatch();
                    setStatusTip("\u5DF2\u540C\u6B65\u5230\u5BBF\u4E3B\u914D\u7F6E\u3002");
                    setTimeout(() => setStatusTip(""), 3e3);
                  };
                  const popoverBase = {
                    background: theme.popoverBg,
                    border: `1px solid ${theme.popoverBorder}`,
                    borderRadius: "12px",
                    boxShadow: theme.popoverShadow,
                    padding: "16px",
                    zIndex: 999999,
                    color: theme.textPrimary,
                    fontSize: "12px",
                    fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
                    userSelect: "none",
                    lineHeight: 1.5,
                    cursor: "default"
                  };
                  const popoverStyle = isNarrowViewport ? {
                    ...popoverBase,
                    position: "fixed",
                    left: "12px",
                    right: "12px",
                    top: "50%",
                    bottom: "auto",
                    transform: "translateY(-50%)",
                    width: "auto",
                    maxWidth: "none",
                    maxHeight: "76vh",
                    overflowY: "auto",
                    borderRadius: "16px",
                    padding: "14px"
                  } : {
                    ...popoverBase,
                    position: "absolute",
                    ...positionTop ? { top: "calc(100% + 8px)" } : { bottom: "calc(100% + 10px)" },
                    right: 0,
                    width: "320px"
                  };
                  return h("div", {
                    ref: popoverRef,
                    style: popoverStyle,
                    onClick: (e) => e.stopPropagation()
                  }, [
                    // 头部
                    h("div", {
                      style: {
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingBottom: "12px",
                        borderBottom: `1px solid ${theme.borderSubtle}`,
                        marginBottom: "12px"
                      }
                    }, [
                      h("div", { style: { display: "flex", alignItems: "center", gap: "8px" } }, [
                        h("div", {
                          style: {
                            width: "24px",
                            height: "24px",
                            borderRadius: "6px",
                            background: theme.isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.05)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: theme.textPrimary
                          }
                        }, h(Icon, { name: "palette", size: 14 })),
                        h("span", { style: { fontWeight: "600", fontSize: "13px", color: theme.textPrimary } }, "WineToken \u8D26\u6237\u4E2D\u5FC3"),
                        h("span", {
                          style: {
                            width: "6px",
                            height: "6px",
                            borderRadius: "50%",
                            background: "#22c55e",
                            boxShadow: "0 0 6px rgba(34, 197, 94, 0.8)"
                          }
                        })
                      ]),
                      h("button", {
                        type: "button",
                        style: {
                          background: "transparent",
                          border: "none",
                          color: theme.textMuted,
                          cursor: "pointer",
                          padding: "4px",
                          display: "flex",
                          alignItems: "center"
                        },
                        onClick: onClose
                      }, h(Icon, { name: "close", size: 14 }))
                    ]),
                    // 资产与订阅总览卡片 (双账轨清晰分列，纯矢量无Emoji)
                    h("div", {
                      style: {
                        background: theme.bgCardSubtle,
                        border: `1px solid ${billing.isSuper ? theme.isDark ? "rgba(6, 182, 212, 0.35)" : "rgba(8, 145, 178, 0.3)" : theme.borderSubtle}`,
                        borderRadius: "8px",
                        padding: "12px",
                        marginBottom: "12px",
                        boxShadow: billing.isSuper ? theme.isDark ? "0 0 16px rgba(6, 182, 212, 0.08)" : "0 0 12px rgba(8, 145, 178, 0.06)" : "none"
                      }
                    }, [
                      // 分区 1A：若是 SUPER 会员，呈现专属青色特权卡片 (无额度限制，展示无限量免流与9折)
                      billing.isSuper ? h("div", {
                        style: {
                          marginBottom: "10px"
                        }
                      }, [
                        h("div", {
                          style: {
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            marginBottom: "8px"
                          }
                        }, [
                          h("div", { style: { display: "flex", alignItems: "center", gap: "6px" } }, [
                            h(Icon, { name: "crown", size: 14, style: { color: theme.isDark ? "#06b6d4" : "#0891b2" } }),
                            h("span", {
                              style: {
                                fontSize: "11px",
                                fontWeight: "700",
                                color: theme.isDark ? "#06b6d4" : "#0891b2",
                                letterSpacing: "0.4px"
                              }
                            }, "SUPER \u4F1A\u5458\u7279\u6743"),
                            h("span", {
                              style: {
                                fontSize: "9px",
                                color: theme.isDark ? "#22d3ee" : "#0e7490",
                                background: theme.isDark ? "rgba(6, 182, 212, 0.15)" : "rgba(8, 145, 178, 0.1)",
                                border: `1px solid ${theme.isDark ? "rgba(6, 182, 212, 0.35)" : "rgba(8, 145, 178, 0.3)"}`,
                                padding: "1px 5px",
                                borderRadius: "3px",
                                fontWeight: "600"
                              }
                            }, "9\u6298\u7279\u60E0")
                          ]),
                          h("div", {
                            style: {
                              fontSize: "10px",
                              color: theme.isDark ? "#06b6d4" : "#0891b2",
                              opacity: 0.9,
                              fontWeight: "500"
                            }
                          }, "\u4E13\u5C5E\u7279\u6743\u901A\u9053")
                        ]),
                        // SUPER 核心权益展台 (亮眼青色微光卡片)
                        h("div", {
                          style: {
                            display: "flex",
                            flexDirection: "column",
                            gap: "6px",
                            padding: "8px 10px",
                            borderRadius: "6px",
                            background: theme.isDark ? "rgba(6, 182, 212, 0.08)" : "rgba(8, 145, 178, 0.05)",
                            border: `1px solid ${theme.isDark ? "rgba(6, 182, 212, 0.22)" : "rgba(8, 145, 178, 0.18)"}`
                          }
                        }, [
                          h("div", {
                            style: {
                              display: "flex",
                              alignItems: "center",
                              gap: "6px",
                              fontSize: "11px",
                              fontWeight: "600",
                              color: theme.isDark ? "#22d3ee" : "#0891b2"
                            }
                          }, [
                            h("span", { style: { width: "5px", height: "5px", borderRadius: "50%", background: "#06b6d4", display: "inline-block" } }),
                            h("span", {}, "\u65E0\u9650\u91CF\u4E13\u5C5E\u514D\u8D39\u7279\u6743\u6A21\u578B")
                          ]),
                          h("div", {
                            style: {
                              display: "flex",
                              alignItems: "center",
                              gap: "6px",
                              fontSize: "10.5px",
                              color: theme.textSecondary
                            }
                          }, [
                            h("span", { style: { width: "5px", height: "5px", borderRadius: "50%", background: "#06b6d4", opacity: 0.6, display: "inline-block" } }),
                            h("span", {}, "\u5168\u5E73\u53F0\u6A21\u578B\u4EAB 9 \u6298\u7279\u6743")
                          ])
                        ])
                      ]) : (
                        // 分区 1B：若拥有活跃周期订阅，呈现专属限时额度与到期自动失效说明
                        billing.hasSubscription ? h("div", {
                          style: {
                            marginBottom: "10px"
                          }
                        }, [
                          h("div", {
                            style: {
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              marginBottom: "6px"
                            }
                          }, [
                            h("div", { style: { display: "flex", alignItems: "center", gap: "6px" } }, [
                              h(Icon, { name: "crown", size: 14, style: { color: theme.isDark ? "#f59e0b" : "#d97706" } }),
                              h("span", {
                                style: {
                                  fontSize: "11px",
                                  fontWeight: "600",
                                  color: theme.isDark ? "#f59e0b" : "#d97706",
                                  letterSpacing: "0.2px"
                                }
                              }, (billing.subGroup ? billing.subGroup.toUpperCase() : "VIP") + " \u4F1A\u5458\u7279\u6743 \xB7 \u9650\u65F6\u989D\u5EA6"),
                              h("span", {
                                style: {
                                  fontSize: "9px",
                                  color: theme.textMuted,
                                  border: `1px solid ${theme.borderSubtle}`,
                                  padding: "0 4px",
                                  borderRadius: "3px"
                                }
                              }, "\u4F18\u5148\u6263\u8D39")
                            ]),
                            h("div", { style: { display: "flex", alignItems: "center", gap: "4px", fontSize: "11px", color: theme.textMuted } }, [
                              h(Icon, { name: "clock", size: 11 }),
                              h("span", {}, billing.remainDays ? `\u5269\u4F59 ${billing.remainDays} \u5929` : "\u6709\u6548")
                            ])
                          ]),
                          // 限时额度大数字展示
                          h("div", {
                            style: {
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "baseline",
                              marginBottom: "6px"
                            }
                          }, [
                            h("div", {
                              style: {
                                fontSize: "20px",
                                fontWeight: "700",
                                color: theme.textPrimary,
                                letterSpacing: "-0.3px"
                              }
                            }, "\xA5 " + formatCNY(billing.subRemainAmountCNY)),
                            h("div", {
                              style: {
                                fontSize: "11px",
                                color: theme.textMuted
                              }
                            }, `\u5DF2\u7528 \xA5${formatCNY(billing.subAmountUsedCNY)} / \u914D\u989D \xA5${formatCNY(billing.subAmountTotalCNY)}`)
                          ]),
                          // 极简纯单色线条进度条
                          h("div", {
                            style: {
                              display: "flex",
                              alignItems: "center",
                              gap: "8px"
                            }
                          }, [
                            h("div", {
                              style: {
                                flex: 1,
                                height: "5px",
                                borderRadius: "3px",
                                background: theme.isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.08)",
                                overflow: "hidden"
                              }
                            }, h("div", {
                              style: {
                                width: `${billing.subUsedPercent}%`,
                                height: "100%",
                                background: billing.subUsedPercent >= 90 ? "#ef4444" : billing.subUsedPercent >= 75 ? "#f59e0b" : theme.isDark ? "#ffffff" : "#111827",
                                borderRadius: "3px",
                                transition: "width 0.3s ease"
                              }
                            })),
                            h("span", {
                              style: {
                                fontSize: "10px",
                                fontFamily: "monospace",
                                color: theme.textMuted,
                                minWidth: "28px",
                                textAlign: "right"
                              }
                            }, `${billing.subUsedPercent}%`)
                          ])
                        ]) : null
                      ),
                      // 分区 2：钱包永久保底余额
                      h("div", {
                        style: {
                          paddingTop: billing.isSuper || billing.hasSubscription ? "10px" : "0",
                          borderTop: billing.isSuper || billing.hasSubscription ? `1px dashed ${theme.borderSubtle}` : "none",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center"
                        }
                      }, [
                        h("div", {}, [
                          h("div", {
                            style: {
                              display: "flex",
                              alignItems: "center",
                              gap: "5px",
                              fontSize: "11px",
                              color: theme.textMuted
                            }
                          }, [
                            h(Icon, { name: "wallet", size: 12, style: { opacity: 0.8 } }),
                            h("span", {}, "\u94B1\u5305\u6C38\u4E45\u4F59\u989D"),
                            h("span", {
                              style: {
                                fontSize: "9px",
                                color: theme.textMuted,
                                border: `1px solid ${theme.borderSubtle}`,
                                padding: "0 4px",
                                borderRadius: "3px"
                              }
                            }, "\u6C38\u4E0D\u8FC7\u671F")
                          ]),
                          h("div", {
                            style: {
                              fontSize: billing.hasSubscription ? "15px" : "20px",
                              fontWeight: "600",
                              color: theme.textPrimary,
                              marginTop: "3px"
                            }
                          }, "\xA5 " + formatCNY(billing.walletBalanceCNY))
                        ]),
                        h("div", { style: { textAlign: "right" } }, [
                          h("div", {
                            style: {
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "flex-end",
                              gap: "4px",
                              fontSize: "11px",
                              color: theme.textMuted
                            }
                          }, [
                            h(Icon, { name: "barChart", size: 11, style: { opacity: 0.8 } }),
                            h("span", {}, "\u603B\u7D2F\u8BA1\u8C03\u7528")
                          ]),
                          h("div", {
                            style: {
                              fontSize: "13px",
                              fontWeight: "500",
                              color: theme.textSecondary,
                              marginTop: "3px"
                            }
                          }, "\xA5 " + formatCNY(billing.totalUsedCNY != null ? billing.totalUsedCNY : 0)),
                          billing.tokenUsedCNY != null && billing.tokenUsedCNY !== billing.totalUsedCNY ? h("div", {
                            style: {
                              fontSize: "10px",
                              color: theme.textMuted,
                              opacity: 0.8,
                              marginTop: "2px"
                            }
                          }, `(\u672CKey: \xA5${formatCNY(billing.tokenUsedCNY)})`) : null
                        ])
                      ])
                    ]),
                    // 服务器入口切换（底部钱包区，与余额同区；仅「主站 www / 大陆」两项，默认 www）
                    h("div", {
                      style: {
                        background: theme.bgCardSubtle,
                        border: `1px solid ${theme.borderSubtle}`,
                        borderRadius: "8px",
                        padding: "10px 12px",
                        marginBottom: "12px"
                      }
                    }, [
                      h("div", {
                        style: { fontSize: "11px", color: theme.textMuted, marginBottom: "7px" }
                      }, "\u670D\u52A1\u5668\u5165\u53E3"),
                      h(
                        "div",
                        { style: { display: "flex", gap: "6px" } },
                        Object.keys(BASE_ENTRY_PRESETS).map((key) => {
                          const active = getBaseEntry() === key;
                          return h("button", {
                            type: "button",
                            key,
                            style: {
                              flex: 1,
                              background: active ? theme.btnPrimaryBg : "transparent",
                              border: `1px solid ${active ? theme.btnPrimaryBg : theme.borderSubtle}`,
                              borderRadius: "5px",
                              color: active ? theme.btnPrimaryText : theme.textSecondary,
                              fontSize: "11px",
                              fontWeight: active ? "600" : "500",
                              padding: "5px 0",
                              cursor: "pointer"
                            },
                            onClick: () => {
                              if (active) return;
                              setBaseEntry(key);
                              setStatusTip("\u5DF2\u5207\u6362\u81F3" + BASE_ENTRY_PRESETS[key].label + "\u5165\u53E3\uFF0C\u6B63\u5728\u91CD\u8FDE");
                              try {
                                updateBilling();
                              } catch (_) {
                              }
                              setTimeout(() => setStatusTip(""), 3e3);
                            }
                          }, BASE_ENTRY_PRESETS[key].label);
                        })
                      ),
                      h("div", {
                        style: { fontSize: "9px", color: theme.textMuted, marginTop: "6px", opacity: 0.8 }
                      }, "\u9ED8\u8BA4\u4E3B\u7AD9 www\uFF1B\u5207\u6362\u540E\u6E05\u5355\u3001\u6A21\u578B\u4E0E\u7F51\u5173\u8BF7\u6C42\u7EDF\u4E00\u8D70\u6240\u9009\u5165\u53E3")
                    ]),
                    // API 密钥管理卡片
                    h("div", {
                      style: {
                        background: theme.bgCardSubtle,
                        border: `1px solid ${theme.borderSubtle}`,
                        borderRadius: "8px",
                        padding: "12px",
                        marginBottom: "12px"
                      }
                    }, [
                      h("div", {
                        style: {
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: showKeyInput ? "10px" : "0"
                        }
                      }, [
                        h("div", { style: { display: "flex", alignItems: "center", gap: "6px" } }, [
                          h(Icon, { name: "keyIcon", size: 13, style: { opacity: 0.7 } }),
                          h("span", { style: { fontSize: "11px", color: theme.textMuted } }, "API \u5BC6\u94A5")
                        ]),
                        !showKeyInput && h("div", { style: { display: "flex", gap: "8px" } }, [
                          h("button", {
                            type: "button",
                            style: {
                              background: "transparent",
                              border: "none",
                              color: theme.textSecondary,
                              cursor: "pointer",
                              fontSize: "11px",
                              padding: 0
                            },
                            onClick: handleCopyKey
                          }, copyTip ? "\u5DF2\u590D\u5236\uFF01" : "\u590D\u5236"),
                          h("button", {
                            type: "button",
                            style: {
                              background: "transparent",
                              border: "none",
                              color: theme.textPrimary,
                              cursor: "pointer",
                              fontSize: "11px",
                              fontWeight: "600",
                              padding: 0
                            },
                            onClick: () => setShowKeyInput(true)
                          }, "\u66F4\u6362 Key")
                        ])
                      ]),
                      !showKeyInput ? h("div", {
                        style: {
                          marginTop: "6px",
                          fontFamily: "monospace",
                          fontSize: "11px",
                          color: theme.textSecondary,
                          background: theme.popoverCodeBg,
                          padding: "6px 8px",
                          borderRadius: "4px",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap"
                        }
                      }, maskedKey) : h("div", {}, [
                        !currentKey && h("div", {
                          style: {
                            fontSize: "11px",
                            color: theme.isDark ? "#38bdf8" : "#0284c7",
                            background: theme.isDark ? "rgba(56, 189, 248, 0.1)" : "rgba(2, 132, 199, 0.08)",
                            border: `1px solid ${theme.isDark ? "rgba(56, 189, 248, 0.2)" : "rgba(2, 132, 199, 0.2)"}`,
                            padding: "6px 8px",
                            borderRadius: "4px",
                            marginBottom: "8px",
                            lineHeight: 1.4
                          }
                        }, "\u6B22\u8FCE\u4F7F\u7528 WineToken\uFF01\u914D\u7F6E API Key \u540E\uFF0CDSH \u5BF9\u8BDD\u6A21\u578B\u4E0E\u7ED8\u56FE/\u89C6\u9891\u5DE5\u5177\u5C06\u5168\u94FE\u8DEF\u81EA\u52A8\u540C\u6B65\u6FC0\u6D3B\u3002"),
                        h("input", {
                          type: "text",
                          placeholder: currentKey ? "\u7C98\u8D34\u65B0\u7684 sk-... \u5BC6\u94A5" : "\u8BF7\u7C98\u8D34\u60A8\u7684 WineToken sk-... \u5BC6\u94A5",
                          value: keyInput,
                          onChange: (e) => setKeyInput(e.target.value),
                          style: {
                            width: "100%",
                            boxSizing: "border-box",
                            background: theme.popoverInputBg,
                            border: `1px solid ${theme.borderStrong}`,
                            borderRadius: "6px",
                            padding: "8px 10px",
                            color: theme.textPrimary,
                            fontSize: "11px",
                            fontFamily: "monospace",
                            outline: "none",
                            marginBottom: "8px"
                          }
                        }),
                        h("div", { style: { display: "flex", gap: "6px", justifyContent: "flex-end" } }, [
                          currentKey && h("button", {
                            type: "button",
                            style: {
                              background: "transparent",
                              border: `1px solid ${theme.borderSubtle}`,
                              borderRadius: "4px",
                              color: theme.textMuted,
                              fontSize: "11px",
                              padding: "4px 8px",
                              cursor: "pointer"
                            },
                            onClick: handleResetKey
                          }, "\u6E05\u7A7A\u51ED\u636E"),
                          h("button", {
                            type: "button",
                            style: {
                              background: "transparent",
                              border: `1px solid ${theme.borderSubtle}`,
                              borderRadius: "4px",
                              color: theme.textMuted,
                              fontSize: "11px",
                              padding: "4px 8px",
                              cursor: "pointer"
                            },
                            onClick: () => {
                              if (!currentKey) {
                                onClose();
                              } else {
                                setShowKeyInput(false);
                                setKeyInput("");
                              }
                            }
                          }, "\u53D6\u6D88"),
                          h("button", {
                            type: "button",
                            style: {
                              background: theme.btnPrimaryBg,
                              border: "none",
                              borderRadius: "4px",
                              color: theme.btnPrimaryText,
                              fontWeight: "600",
                              fontSize: "11px",
                              padding: "4px 10px",
                              cursor: "pointer"
                            },
                            onClick: handleSaveKey
                          }, "\u4FDD\u5B58\u5E76\u8FDE\u63A5")
                        ])
                      ]),
                      statusTip && h("div", {
                        style: {
                          marginTop: "6px",
                          fontSize: "11px",
                          whiteSpace: "pre-line",
                          color: statusTip.includes("\u6210\u529F") ? "#22c55e" : "#f59e0b"
                        }
                      }, statusTip),
                      // v2.5.36：面板打开时发现宿主与本地密钥不一致，给一键同步入口。
                      hostMismatch && !showKeyInput && h("div", {
                        style: {
                          marginTop: "6px",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "8px",
                          fontSize: "11px",
                          color: "#f59e0b"
                        }
                      }, [
                        h("span", { key: "tip" }, "\u5BBF\u4E3B\u5F53\u524D\u4F7F\u7528\u53E6\u4E00\u628A\u5BC6\u94A5"),
                        h("button", {
                          key: "sync",
                          type: "button",
                          style: {
                            background: "transparent",
                            border: "1px solid #f59e0b",
                            borderRadius: "4px",
                            color: "#f59e0b",
                            fontSize: "11px",
                            padding: "2px 8px",
                            cursor: "pointer",
                            flexShrink: 0
                          },
                          onClick: handleSyncHost
                        }, "\u540C\u6B65\u5230\u5BBF\u4E3B")
                      ])
                    ]),
                    // 底部操作区
                    h("div", {
                      style: {
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingTop: "6px"
                      }
                    }, [
                      h("button", {
                        type: "button",
                        style: {
                          background: "transparent",
                          border: "none",
                          color: theme.textSecondary,
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          gap: "5px",
                          fontSize: "11px",
                          padding: "4px 0"
                        },
                        onClick: () => {
                          setStatusTip("\u6B63\u5728\u5237\u65B0...");
                          updateBilling().then(() => {
                            setStatusTip("\u5237\u65B0\u5B8C\u6210\uFF01");
                            setTimeout(() => setStatusTip(""), 2e3);
                          });
                        }
                      }, [
                        h(Icon, { name: "refresh", size: 12 }),
                        h("span", {}, "\u7ACB\u5373\u5237\u65B0")
                      ]),
                      h("button", {
                        type: "button",
                        style: {
                          background: "transparent",
                          border: "none",
                          color: theme.textPrimary,
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          gap: "4px",
                          fontSize: "11px",
                          fontWeight: "600",
                          padding: "4px 0"
                        },
                        onClick: () => {
                          try {
                            if (typeof window !== "undefined") {
                              window.open("https://www.winetoken.asia", "_blank");
                            }
                          } catch (_) {
                          }
                        }
                      }, [
                        h("span", {}, "\u524D\u5F80 Token \u63A7\u5236\u53F0"),
                        h(Icon, { name: "externalLink", size: 11 })
                      ])
                    ])
                  ]);
                }
                function WineTokenPill() {
                  const theme = useTheme();
                  const [state, setState] = React.useState({ ...billingState });
                  const [showPopover, setShowPopover] = React.useState(false);
                  const UPDATE_PREFS_STORAGE_KEY = "__WINETOKEN_UPDATE_PREFS__";
                  const readLocalUpdatePrefs = () => {
                    try {
                      if (typeof localStorage === "undefined" || !localStorage) return null;
                      const raw = localStorage.getItem(UPDATE_PREFS_STORAGE_KEY);
                      if (!raw) return null;
                      const parsed = JSON.parse(raw);
                      return UpdateClient && typeof UpdateClient.sanitizePrefs === "function" ? UpdateClient.sanitizePrefs(parsed) : { ignoredVersion: parsed && parsed.ignoredVersion || null, snoozedUntil: Number(parsed && parsed.snoozedUntil) || 0 };
                    } catch (_) {
                      return null;
                    }
                  };
                  const writeLocalUpdatePrefs = (prefs) => {
                    try {
                      if (typeof localStorage === "undefined" || !localStorage) return false;
                      const clean = UpdateClient && typeof UpdateClient.sanitizePrefs === "function" ? UpdateClient.sanitizePrefs(prefs) : { ignoredVersion: prefs && prefs.ignoredVersion || null, snoozedUntil: Number(prefs && prefs.snoozedUntil) || 0 };
                      localStorage.setItem(UPDATE_PREFS_STORAGE_KEY, JSON.stringify(clean));
                      return true;
                    } catch (_) {
                      return false;
                    }
                  };
                  const [updateStatus, setUpdateStatus] = React.useState(null);
                  const [webStatus, setWebStatus] = React.useState(null);
                  const [updatePrefs, setUpdatePrefs] = React.useState(() => readLocalUpdatePrefs() || { ignoredVersion: null, snoozedUntil: 0 });
                  const [showUpdateModal, setShowUpdateModal] = React.useState(false);
                  const [updatePhase, setUpdatePhase] = React.useState("");
                  const [updateFailure, setUpdateFailure] = React.useState("");
                  const [updateProgress, setUpdateProgress] = React.useState(null);
                  const [updateDone, setUpdateDone] = React.useState(false);
                  const [updateChannel, setUpdateChannel] = React.useState(null);
                  const [updateSubmitting, setUpdateSubmitting] = React.useState(false);
                  const [updateTargetInfo, setUpdateTargetInfo] = React.useState(null);
                  const [updateNonce, setUpdateNonce] = React.useState(() => String(Date.now()) + ":" + Math.random().toString(36).slice(2, 10));
                  const updateAutoShownRef = React.useRef("");
                  const updateHostRequire = (mod) => {
                    try {
                      const req = typeof globalThis !== "undefined" && globalThis ? globalThis.__WINETOKEN_HOST_REQUIRE__ : null;
                      if (typeof req === "function") return req(mod);
                    } catch (_) {
                    }
                    return null;
                  };
                  const updateBridgeBase = () => {
                    try {
                      const osMod = updateHostRequire("os");
                      const home = osMod && typeof osMod.homedir === "function" ? osMod.homedir() : "";
                      if (!home) return "";
                      return String(home).replace(/[\\/]+$/, "") + "/.dsh/storages/";
                    } catch (_) {
                      return "";
                    }
                  };
                  const readUpdateBridge = React.useCallback(() => {
                    try {
                      const fsMod = updateHostRequire("fs");
                      const base = updateBridgeBase();
                      if (!fsMod || !base || typeof fsMod.readFileSync !== "function") {
                        const localPrefs = readLocalUpdatePrefs();
                        if (localPrefs) setUpdatePrefs(localPrefs);
                        return;
                      }
                      try {
                        const st = JSON.parse(fsMod.readFileSync(base + "winetoken_update_status.json", "utf8"));
                        if (st && typeof st === "object") setUpdateStatus(st);
                      } catch (_) {
                      }
                      let loadedPrefs = false;
                      try {
                        const pr = JSON.parse(fsMod.readFileSync(base + "winetoken_update_prefs.json", "utf8"));
                        if (pr && typeof pr === "object") {
                          const clean = UpdateClient && typeof UpdateClient.sanitizePrefs === "function" ? UpdateClient.sanitizePrefs(pr) : { ignoredVersion: pr.ignoredVersion || null, snoozedUntil: Number(pr.snoozedUntil) || 0 };
                          setUpdatePrefs(clean);
                          writeLocalUpdatePrefs(clean);
                          loadedPrefs = true;
                        }
                      } catch (_) {
                      }
                      if (!loadedPrefs) {
                        const localPrefs = readLocalUpdatePrefs();
                        if (localPrefs) setUpdatePrefs(localPrefs);
                      }
                    } catch (_) {
                    }
                  }, []);
                  const writeUpdatePrefs = React.useCallback((next) => {
                    const clean = UpdateClient && typeof UpdateClient.sanitizePrefs === "function" ? UpdateClient.sanitizePrefs(next) : { ignoredVersion: next && next.ignoredVersion || null, snoozedUntil: Number(next && next.snoozedUntil) || 0 };
                    setUpdatePrefs(clean);
                    writeLocalUpdatePrefs(clean);
                    try {
                      const fsMod = updateHostRequire("fs");
                      const base = updateBridgeBase();
                      if (fsMod && base && typeof fsMod.writeFileSync === "function") {
                        fsMod.writeFileSync(base + "winetoken_update_prefs.json", JSON.stringify(clean, null, 2), "utf8");
                      }
                    } catch (_) {
                    }
                  }, []);
                  const writeInstallCommand = React.useCallback(async (version, nonce) => {
                    const activeNonce = String(nonce || updateNonce);
                    try {
                      const fsMod = updateHostRequire("fs");
                      const base = updateBridgeBase();
                      if (fsMod && base && typeof fsMod.writeFileSync === "function") {
                        const cmd = UpdateClient && typeof UpdateClient.createInstallCommand === "function" ? UpdateClient.createInstallCommand(version, activeNonce) : { action: "install", version: String(version || ""), ts: Date.now(), nonce: activeNonce };
                        fsMod.writeFileSync(base + "winetoken_update_command.json", JSON.stringify(cmd, null, 2), "utf8");
                        return { ok: true, channel: "file", nonce: activeNonce };
                      }
                    } catch (_) {
                    }
                    try {
                      const bridge = typeof window !== "undefined" && window.__winetoken_provider_config_bridge || null;
                      if (bridge && typeof bridge.requestUpdate === "function") {
                        const r = await bridge.requestUpdate(version, activeNonce);
                        if (r && r.ok) return { ok: true, channel: "settings", nonce: activeNonce };
                        return {
                          ok: false,
                          channel: "settings",
                          reason: r && r.reason || "settings-rejected",
                          message: r && r.message || ""
                        };
                      }
                    } catch (e) {
                      return { ok: false, channel: "settings", reason: "request-update-threw", message: e && e.message || "" };
                    }
                    return { ok: false, channel: "none", reason: "no-bridge" };
                  }, [updateNonce]);
                  React.useEffect(() => {
                    readUpdateBridge();
                    const poll = setInterval(readUpdateBridge, 5 * 60 * 1e3);
                    const onFocus = () => readUpdateBridge();
                    if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("focus", onFocus);
                    return () => {
                      clearInterval(poll);
                      if (typeof window !== "undefined" && window.removeEventListener) window.removeEventListener("focus", onFocus);
                    };
                  }, [readUpdateBridge]);
                  const fileBridgeAlive = !!(updateStatus && updateStatus.tagName);
                  React.useEffect(() => {
                    if (fileBridgeAlive) return;
                    let cancelled = false;
                    const WEB_CHECK_MS = 30 * 60 * 1e3;
                    const runCheck = async () => {
                      if (!UpdateClient || typeof UpdateClient.validateRemoteRelease !== "function") return;
                      try {
                        const res = await fetch("https://api.github.com/repos/AyzRuoshui/dsh-plugin-winetoken/releases/latest", {
                          headers: { "Accept": "application/vnd.github+json" },
                          signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(1e4) : void 0
                        });
                        if (!res.ok) return;
                        const data = await res.json();
                        const cur = "2.5.74";
                        const rel = UpdateClient.validateRemoteRelease(data, "AyzRuoshui", "dsh-plugin-winetoken", cur);
                        if (cancelled || !rel) return;
                        if (UpdateClient.compare(rel.latestVersion, cur) > 0) {
                          setWebStatus(rel);
                        } else {
                          setWebStatus(null);
                        }
                      } catch (_) {
                      }
                    };
                    runCheck();
                    const t = setInterval(runCheck, WEB_CHECK_MS);
                    return () => {
                      cancelled = true;
                      clearInterval(t);
                    };
                  }, [fileBridgeAlive]);
                  const effectiveStatus = updateStatus && updateStatus.tagName ? updateStatus : webStatus || null;
                  const updateAvailable = !!(UpdateClient && typeof UpdateClient.shouldPrompt === "function") ? UpdateClient.shouldPrompt(effectiveStatus, updatePrefs) : !!(effectiveStatus && effectiveStatus.hasUpdate);
                  const installPhase = effectiveStatus && effectiveStatus.installPhase;
                  const installResult = effectiveStatus && effectiveStatus.installResult;
                  const installProgress = effectiveStatus && typeof effectiveStatus.installProgress === "number" ? effectiveStatus.installProgress : null;
                  React.useEffect(() => {
                    if (installResult && installResult.ok === false) {
                      setUpdateFailure(UpdateClient && typeof UpdateClient.failureLabel === "function" ? UpdateClient.failureLabel(installResult.reason) : "\u5B89\u88C5\u672A\u5B8C\u6210\uFF0C\u539F\u6587\u4EF6\u672A\u6539\u52A8");
                      setUpdateChannel(null);
                      setUpdateDone(false);
                    } else if (installResult && installResult.ok === true) {
                      setUpdateDone(true);
                      setUpdateProgress(100);
                      setUpdateChannel(null);
                      setUpdateFailure("");
                      const doneVer = String(installResult.version || effectiveStatus && effectiveStatus.latestVersion || "").trim();
                      if (doneVer) {
                        setUpdateTargetInfo((prev) => prev || {
                          version: doneVer,
                          currentVersion: String(effectiveStatus && effectiveStatus.currentVersion || ""),
                          releaseNotes: String(effectiveStatus && effectiveStatus.releaseNotes || "")
                        });
                      }
                    }
                    if (installProgress !== null) {
                      setUpdateProgress(installProgress);
                    }
                    if (installPhase && installPhase !== "idle") {
                      setUpdatePhase(UpdateClient && typeof UpdateClient.phaseLabel === "function" ? UpdateClient.phaseLabel(installPhase, effectiveStatus && effectiveStatus.latestVersion) : installPhase);
                    }
                  }, [installPhase, installResult, installProgress, effectiveStatus]);
                  React.useEffect(() => {
                    if (!updateChannel || updateDone || updateFailure) return;
                    let cancelled = false;
                    const startedAt = Date.now();
                    if (updateChannel === "file") {
                      const t = setInterval(() => {
                        if (!cancelled) readUpdateBridge();
                      }, 400);
                      return () => {
                        cancelled = true;
                        clearInterval(t);
                      };
                    }
                    if (updateChannel === "settings") {
                      const progressTimer = setInterval(() => {
                        if (cancelled) return;
                        const elapsed = Date.now() - startedAt;
                        setUpdateProgress((prev) => {
                          const base = typeof prev === "number" ? prev : 12;
                          const target = elapsed < 4e3 ? 45 : elapsed < 1e4 ? 72 : 86;
                          if (base >= target) return base;
                          return Math.min(target, base + Math.max(1, Math.round((target - base) * 0.22)));
                        });
                      }, 350);
                      const pollTimer = setInterval(async () => {
                        if (cancelled) return;
                        if (Date.now() - startedAt > 9e4) {
                          setUpdateChannel(null);
                          setUpdatePhase("\u540E\u53F0\u4ECD\u5728\u5904\u7406\u4E2D\u6216\u672A\u8FD4\u56DE\u56DE\u6267\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8F7D\u7A97\u53E3\u786E\u8BA4");
                          return;
                        }
                        try {
                          const bridge = typeof window !== "undefined" && window.__winetoken_provider_config_bridge || null;
                          if (!bridge || typeof bridge.readUpdateResult !== "function") return;
                          const res = await bridge.readUpdateResult();
                          if (cancelled || !res || !res.ok || !res.result) return;
                          const ur = res.result;
                          if (String(ur.nonce || "") !== String(updateNonce)) return;
                          if (ur.ok === true) {
                            setUpdateProgress(100);
                            setUpdateDone(true);
                            setUpdateFailure("");
                            setUpdatePhase(`\u5DF2\u66F4\u65B0\u5230 v${ur.version || effectiveStatus && effectiveStatus.latestVersion || ""}\uFF0C\u8BF7\u70B9\u51FB\u5BBF\u4E3B\u300C\u91CD\u8F7D\u7A97\u53E3\u300D\u6216\u91CD\u542F\u5BA2\u6237\u7AEF\u751F\u6548`);
                          } else {
                            setUpdatePhase("");
                            setUpdateFailure(UpdateClient && typeof UpdateClient.failureLabel === "function" ? UpdateClient.failureLabel(ur.reason) : "\u5B89\u88C5\u672A\u5B8C\u6210\uFF0C\u539F\u6587\u4EF6\u672A\u6539\u52A8");
                          }
                          setUpdateChannel(null);
                        } catch (_) {
                        }
                      }, 1200);
                      return () => {
                        cancelled = true;
                        clearInterval(progressTimer);
                        clearInterval(pollTimer);
                      };
                    }
                  }, [updateChannel, updateDone, updateFailure, updateNonce, readUpdateBridge, effectiveStatus]);
                  const handleInstallClick = async () => {
                    if (updateSubmitting || updateDone || updateChannel) return;
                    setUpdateFailure("");
                    setUpdateDone(false);
                    const targetVer = effectiveStatus && effectiveStatus.latestVersion || updateTargetInfo && updateTargetInfo.version || "";
                    if (!targetVer) {
                      setUpdateFailure("\u672A\u83B7\u53D6\u5230\u76EE\u6807\u7248\u672C\u53F7\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
                      return;
                    }
                    const curVerSnap = effectiveStatus && effectiveStatus.currentVersion || updateTargetInfo && updateTargetInfo.currentVersion || "2.5.74";
                    const notesSnap = effectiveStatus && effectiveStatus.releaseNotes || updateTargetInfo && updateTargetInfo.releaseNotes || "";
                    setUpdateTargetInfo({
                      version: targetVer,
                      currentVersion: curVerSnap,
                      releaseNotes: notesSnap
                    });
                    const nextNonce = String(Date.now()) + ":" + Math.random().toString(36).slice(2, 10);
                    setUpdateNonce(nextNonce);
                    setUpdateSubmitting(true);
                    setUpdateProgress(8);
                    setUpdatePhase("\u6B63\u5728\u63D0\u4EA4\u66F4\u65B0\u547D\u4EE4\u2026");
                    try {
                      const res = await writeInstallCommand(targetVer, nextNonce);
                      if (res && res.ok) {
                        setUpdateChannel(res.channel || "file");
                        setUpdateProgress(12);
                        setUpdatePhase(res.channel === "file" ? "\u4E0B\u8F7D\u4E2D\u2026" : "\u5DF2\u63D0\u4EA4\u66F4\u65B0\u8BF7\u6C42\uFF0C\u540E\u53F0\u4E0B\u8F7D\u6821\u9A8C\u5B89\u88C5\u4E2D\u2026");
                      } else {
                        setUpdatePhase("");
                        setUpdateProgress(null);
                        setUpdateChannel(null);
                        const reason = res && res.reason;
                        if (reason === "settings-timeout") {
                          setUpdateFailure("\u5199\u5165\u66F4\u65B0\u547D\u4EE4\u8D85\u65F6\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
                        } else if (reason === "no-settings" || reason === "no-remote-namespace" || reason === "no-bridge") {
                          setUpdateFailure("\u65E0\u6CD5\u5199\u5165\u66F4\u65B0\u547D\u4EE4\uFF0C\u8BF7\u68C0\u67E5\u5BBF\u4E3B\u6743\u9650\u6216\u624B\u52A8\u5B89\u88C5\u6700\u65B0\u7248");
                        } else {
                          setUpdateFailure("\u63D0\u4EA4\u66F4\u65B0\u547D\u4EE4\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
                        }
                      }
                    } catch (_) {
                      setUpdatePhase("");
                      setUpdateProgress(null);
                      setUpdateChannel(null);
                      setUpdateFailure("\u63D0\u4EA4\u66F4\u65B0\u547D\u4EE4\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
                    } finally {
                      setUpdateSubmitting(false);
                    }
                  };
                  const handleSnooze = () => {
                    writeUpdatePrefs({ ignoredVersion: updatePrefs.ignoredVersion || null, snoozedUntil: Date.now() + 24 * 60 * 60 * 1e3 });
                    setShowUpdateModal(false);
                  };
                  const handleIgnoreVersion = () => {
                    writeUpdatePrefs({ ignoredVersion: effectiveStatus && effectiveStatus.latestVersion || null, snoozedUntil: 0 });
                    setShowUpdateModal(false);
                  };
                  React.useEffect(() => {
                    if (!updateAvailable || showPopover || showUpdateModal) return;
                    const ver = String(effectiveStatus && effectiveStatus.latestVersion || "");
                    if (!ver || updateAutoShownRef.current === ver) return;
                    updateAutoShownRef.current = ver;
                    setShowUpdateModal(true);
                  }, [updateAvailable, showPopover, showUpdateModal, effectiveStatus]);
                  React.useEffect(() => {
                    const listener = (b) => setState(b);
                    listeners.add(listener);
                    return () => listeners.delete(listener);
                  }, []);
                  React.useEffect(() => {
                    convergeHostKey();
                  }, []);
                  React.useEffect(() => {
                    const currentKey = WineTokenCredentialBridge.readKey();
                    if (!currentKey) {
                      let hasSeen = false;
                      try {
                        hasSeen = !!sessionStorage.getItem("WINETOKEN_ONBOARDING_SEEN");
                      } catch (_) {
                      }
                      if (!hasSeen) {
                        try {
                          sessionStorage.setItem("WINETOKEN_ONBOARDING_SEEN", "1");
                        } catch (_) {
                        }
                        const timer = setTimeout(() => {
                          setShowPopover(true);
                        }, 800);
                        return () => clearTimeout(timer);
                      }
                    }
                  }, []);
                  let progressBar = null;
                  if (state.hasSubscription) {
                    const pct = state.subUsedPercent;
                    const barColor = pct >= 90 ? "#ef4444" : pct >= 75 ? "#f59e0b" : theme.isDark ? "#ffffff" : "#111827";
                    progressBar = h("span", {
                      style: {
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "4px",
                        marginLeft: "4px"
                      }
                    }, [
                      h("span", { style: { opacity: 0.35 } }, "\xB7"),
                      h("span", {
                        style: {
                          width: "32px",
                          height: "4px",
                          borderRadius: "2px",
                          background: theme.isDark ? "rgba(255, 255, 255, 0.15)" : "rgba(0, 0, 0, 0.1)",
                          display: "inline-block",
                          overflow: "hidden",
                          verticalAlign: "middle"
                        }
                      }, h("span", {
                        style: {
                          display: "block",
                          width: `${pct}%`,
                          height: "100%",
                          background: barColor,
                          borderRadius: "2px",
                          transition: "width 0.3s ease"
                        }
                      })),
                      h("span", { style: { fontSize: "10px", opacity: 0.8, fontFamily: "monospace" } }, `${pct}%`)
                    ]);
                  }
                  const updateInFlight = !!(updateSubmitting || updateChannel);
                  const canDismissModal = !updateInFlight;
                  const modalLatestVer = updateTargetInfo && updateTargetInfo.version && (updateInFlight || updateDone) ? updateTargetInfo.version : effectiveStatus && effectiveStatus.latestVersion || updateTargetInfo && updateTargetInfo.version || "";
                  const modalCurrentVer = updateTargetInfo && updateTargetInfo.currentVersion && (updateInFlight || updateDone) ? updateTargetInfo.currentVersion : effectiveStatus && effectiveStatus.currentVersion || "2.5.74";
                  const modalNotes = updateTargetInfo && updateTargetInfo.releaseNotes && (updateInFlight || updateDone) ? updateTargetInfo.releaseNotes : effectiveStatus && effectiveStatus.releaseNotes || updateTargetInfo && updateTargetInfo.releaseNotes || "";
                  const modalTitle = updateDone ? `\u5DF2\u66F4\u65B0\u81F3 v${modalLatestVer}` : updateInFlight ? `\u6B63\u5728\u66F4\u65B0\u81F3 v${modalLatestVer}` : `\u53D1\u73B0\u65B0\u7248\u672C v${modalLatestVer}`;
                  const showUpdateBadge = updateInFlight || updateDone || updateAvailable;
                  const updateBadgeText = updateInFlight ? "\u66F4" : updateDone ? "\u91CD\u8F7D" : "\u65B0";
                  const updateBadgeColor = updateInFlight ? "#06b6d4" : "#22c55e";
                  const updateBadgeBorder = updateInFlight ? "rgba(6,182,212,0.55)" : "rgba(34,197,94,0.5)";
                  const modalVisible = showUpdateModal && (updateInFlight || updateDone || updateAvailable && !!effectiveStatus);
                  const updateModalNode = modalVisible ? h("div", {
                    key: "update-modal",
                    style: {
                      position: "fixed",
                      top: 0,
                      left: 0,
                      right: 0,
                      bottom: 0,
                      width: "100vw",
                      height: "100vh",
                      zIndex: 12e3,
                      background: "rgba(0,0,0,0.58)",
                      backdropFilter: "blur(3px)",
                      WebkitBackdropFilter: "blur(3px)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      padding: "16px",
                      boxSizing: "border-box"
                    },
                    onClick: (e) => {
                      if (e && e.stopPropagation) e.stopPropagation();
                      if (canDismissModal && e && e.target === e.currentTarget) setShowUpdateModal(false);
                    }
                  }, h("div", {
                    onClick: (e) => {
                      if (e && e.stopPropagation) e.stopPropagation();
                    },
                    style: {
                      position: "relative",
                      width: "min(460px, calc(100vw - 32px))",
                      background: theme.bgCard,
                      color: theme.textPrimary,
                      border: `1px solid ${theme.borderSubtle}`,
                      borderRadius: "14px",
                      padding: "20px 22px",
                      boxShadow: "0 24px 70px rgba(0,0,0,0.5)",
                      fontFamily: "inherit",
                      textAlign: "left",
                      boxSizing: "border-box",
                      margin: 0
                    }
                  }, [
                    h("button", {
                      key: "close-btn",
                      type: "button",
                      disabled: !canDismissModal,
                      "aria-label": "\u5173\u95ED\u66F4\u65B0\u5F39\u7A97",
                      onClick: () => {
                        if (canDismissModal) setShowUpdateModal(false);
                      },
                      style: {
                        position: "absolute",
                        top: "14px",
                        right: "14px",
                        width: "24px",
                        height: "24px",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: canDismissModal ? "pointer" : "not-allowed",
                        opacity: canDismissModal ? 1 : 0.35,
                        background: "transparent",
                        border: "none",
                        borderRadius: "6px",
                        color: theme.textMuted,
                        fontSize: "16px",
                        lineHeight: 1,
                        padding: 0
                      }
                    }, "\xD7"),
                    h(
                      "div",
                      { key: "title", style: { fontSize: "15px", fontWeight: "700", marginBottom: "4px", paddingRight: "28px" } },
                      modalTitle
                    ),
                    h(
                      "div",
                      { key: "cur-ver", style: { fontSize: "11px", color: theme.textMuted, marginBottom: "12px" } },
                      `\u5F53\u524D\u7248\u672C v${modalCurrentVer}`
                    ),
                    h("div", {
                      key: "notes",
                      style: {
                        fontSize: "12px",
                        lineHeight: 1.7,
                        color: theme.textSecondary,
                        maxHeight: "180px",
                        overflowY: "auto",
                        marginBottom: "14px",
                        wordBreak: "break-word"
                      }
                    }, UpdateClient && typeof UpdateClient.formatNotes === "function" ? UpdateClient.formatNotes(modalNotes) : String(modalNotes)),
                    updatePhase ? h("div", {
                      key: "phase",
                      style: { fontSize: "12px", color: updateDone ? "#22c55e" : "#06b6d4", marginBottom: "6px" }
                    }, updatePhase) : null,
                    updateProgress !== null ? h("div", {
                      key: "progress-wrap",
                      style: {
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        marginBottom: "12px"
                      }
                    }, [
                      h("div", {
                        key: "track",
                        style: {
                          flex: 1,
                          height: "6px",
                          borderRadius: "999px",
                          background: theme.isDark ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.08)",
                          overflow: "hidden"
                        }
                      }, h("div", {
                        key: "fill",
                        style: {
                          width: `${Math.max(0, Math.min(100, Math.round(updateProgress)))}%`,
                          height: "100%",
                          borderRadius: "999px",
                          background: updateFailure ? "#ef4444" : updateDone ? "#22c55e" : "linear-gradient(90deg, #06b6d4, #38bdf8)",
                          transition: "width 0.3s ease, background 0.25s ease"
                        }
                      })),
                      h("span", {
                        key: "pct",
                        style: {
                          fontSize: "11px",
                          fontFamily: "monospace",
                          color: updateFailure ? "#ef4444" : updateDone ? "#22c55e" : theme.textMuted,
                          minWidth: "34px",
                          textAlign: "right"
                        }
                      }, `${Math.max(0, Math.min(100, Math.round(updateProgress)))}%`)
                    ]) : null,
                    updateFailure ? h("div", { key: "failure", style: { fontSize: "12px", color: "#ef4444", marginBottom: "10px" } }, updateFailure) : null,
                    h("div", { key: "actions", style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } }, [
                      h("button", {
                        key: "install",
                        type: "button",
                        disabled: updateSubmitting || !!updateChannel || updateDone,
                        style: {
                          cursor: updateSubmitting || updateChannel ? "wait" : updateDone ? "default" : "pointer",
                          opacity: updateSubmitting || updateChannel || updateDone ? 0.65 : 1,
                          fontSize: "12px",
                          fontWeight: "600",
                          color: updateDone ? "#22c55e" : "#06b6d4",
                          background: updateDone ? "rgba(34,197,94,0.10)" : "rgba(6,182,212,0.10)",
                          border: updateDone ? "1px solid rgba(34,197,94,0.45)" : "1px solid rgba(6,182,212,0.45)",
                          borderRadius: "6px",
                          padding: "6px 12px"
                        },
                        onClick: handleInstallClick
                      }, updateDone ? "\u5DF2\u66F4\u65B0" : updateSubmitting ? "\u63D0\u4EA4\u4E2D\u2026" : updateChannel ? "\u66F4\u65B0\u4E2D\u2026" : updateFailure ? "\u91CD\u8BD5\u66F4\u65B0" : "\u7ACB\u5373\u66F4\u65B0"),
                      h("button", {
                        key: "snooze",
                        type: "button",
                        disabled: updateInFlight,
                        style: {
                          cursor: updateInFlight ? "not-allowed" : "pointer",
                          opacity: updateInFlight ? 0.45 : 1,
                          fontSize: "12px",
                          color: theme.textMuted,
                          background: "transparent",
                          border: `1px solid ${theme.borderSubtle}`,
                          borderRadius: "6px",
                          padding: "6px 12px"
                        },
                        onClick: updateDone ? (() => setShowUpdateModal(false)) : handleSnooze
                      }, updateDone ? "\u5173\u95ED" : "\u7A0D\u540E"),
                      !updateInFlight && !updateDone ? h("button", {
                        key: "ignore",
                        type: "button",
                        style: {
                          cursor: "pointer",
                          fontSize: "11px",
                          color: theme.textMuted,
                          background: "transparent",
                          border: "none",
                          padding: "6px 4px"
                        },
                        onClick: handleIgnoreVersion
                      }, "\u5FFD\u7565\u672C\u7248\u672C") : null
                    ]),
                    h(
                      "div",
                      { key: "hint", style: { fontSize: "10px", color: theme.textMuted, marginTop: "12px", opacity: 0.8 } },
                      updateDone ? "\u66F4\u65B0\u5DF2\u5199\u5165\u78C1\u76D8\uFF0C\u8BF7\u70B9\u51FB\u5BBF\u4E3B\u300C\u91CD\u8F7D\u7A97\u53E3\u300D\u6216\u91CD\u542F\u5BA2\u6237\u7AEF\u751F\u6548\u3002" : "\u66F4\u65B0\u5B8C\u6210\u540E\u8BF7\u70B9\u51FB\u5BBF\u4E3B\u300C\u91CD\u8F7D\u7A97\u53E3\u300D\u6216\u91CD\u542F\u5BA2\u6237\u7AEF\u751F\u6548\u3002"
                    )
                  ])) : null;
                  const updateModalPortal = updateModalNode && ReactDOM && typeof ReactDOM.createPortal === "function" && typeof document !== "undefined" && document.body ? ReactDOM.createPortal(updateModalNode, document.body) : updateModalNode;
                  return h("span", {
                    className: "hNGZaa_anchor",
                    "data-composer-stat": "winetoken-balance",
                    style: { position: "relative", display: "inline-block" }
                  }, [
                    h("button", {
                      type: "button",
                      className: "hNGZaa_pill",
                      style: {
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        userSelect: "none"
                      },
                      onClick: (e) => {
                        e.stopPropagation();
                        setShowPopover((prev) => !prev);
                      }
                    }, [
                      showUpdateBadge ? h("span", {
                        key: "update-badge",
                        onClick: (e) => {
                          if (e) e.stopPropagation();
                          setShowUpdateModal(true);
                        },
                        style: {
                          cursor: "pointer",
                          fontSize: "9px",
                          color: updateBadgeColor,
                          border: `1px solid ${updateBadgeBorder}`,
                          borderRadius: "3px",
                          padding: "0 3px",
                          marginRight: "5px",
                          fontWeight: "700",
                          letterSpacing: "0.2px"
                        }
                      }, updateBadgeText) : null,
                      state.isSuper ? h("span", {
                        style: {
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                          fontWeight: "600",
                          letterSpacing: "-0.1px"
                        }
                      }, [
                        h(Icon, { name: "crown", size: 12, style: { color: "#06b6d4" } }),
                        h("span", { style: { color: "#06b6d4", fontWeight: "700", letterSpacing: "0.4px" } }, "SUPER"),
                        h("span", { style: { opacity: 0.35, margin: "0 3px" } }, "\xB7"),
                        h("span", { style: { fontWeight: "500" } }, "\u94B1\u5305 \xA5" + formatCNY(state.walletBalanceCNY))
                      ]) : state.pillText === "\u672A\u914D\u7F6E Key" ? h("span", {
                        style: {
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                          fontWeight: "500",
                          color: theme.isDark ? "#38bdf8" : "#0284c7"
                        }
                      }, [
                        h(Icon, { name: "keyIcon", size: 12 }),
                        h("span", {}, "\u672A\u914D\u7F6E Key")
                      ]) : h("span", {
                        style: {
                          fontWeight: "500",
                          letterSpacing: "-0.1px"
                        }
                      }, state.pillText),
                      !state.hasSubscription && !state.isSuper && h("span", {
                        style: {
                          opacity: 0.35,
                          margin: "0 4px"
                        }
                      }, "\xB7"),
                      !state.hasSubscription && !state.isSuper && h("span", {
                        style: {
                          fontWeight: "500",
                          letterSpacing: "-0.1px"
                        }
                      }, state.usedText),
                      !state.isSuper && progressBar
                    ]),
                    showPopover && h(WineTokenAccountPopover, {
                      onClose: () => setShowPopover(false)
                    }),
                    updateModalPortal
                  ]);
                }
                return {
                  // 兼容注记（DSH 0.4.0-rc.1）：0.4.0-alpha.1 起 Cordis 关联服务分隔符由 '.' 改为 ':'
                  // （remote:settings / remote:credentials），但 0.4.0-rc.1 内嵌补丁 P19 仍无告警兼容 '.'；
                  // 因 0.2.x/0.3.x 不存在 ':' 键名，此处暂保持 '.' 以确保三代全通（ctx.remote.* 属性访问不变）。
                  inject: ["slots", "layout", "remote", "remote.settings", "remote.credentials"],
                  apply(ctx) {
                    if (typeof window !== "undefined") {
                      try {
                        window.__WINETOKEN_APPLY_COUNT__ = (window.__WINETOKEN_APPLY_COUNT__ || 0) + 1;
                      } catch (_) {
                      }
                      try {
                        if (ctx && ctx.remote && (ctx.remote.settings || ctx.remote.credentials)) {
                          window.__WINETOKEN_REMOTE_CTX__ = ctx.remote;
                        }
                      } catch (_) {
                      }
                    }
                    const claimSlot = (name, id) => {
                      if (typeof window === "undefined") return true;
                      try {
                        const key = name + "::" + id;
                        const set = window.__WINETOKEN_SLOTS_REGISTERED__ || (window.__WINETOKEN_SLOTS_REGISTERED__ = /* @__PURE__ */ Object.create(null));
                        if (set[key]) return false;
                        set[key] = true;
                      } catch (_) {
                      }
                      return true;
                    };
                    if (typeof window !== "undefined") {
                      window.__dsh_layout_selectPanel = (panelId) => {
                        try {
                          ctx.layout.selectPanel(panelId);
                        } catch (_) {
                        }
                      };
                    }
                    try {
                      window.__winetoken_remote_credentials = ctx.remote && ctx.remote.credentials || null;
                    } catch (_) {
                      window.__winetoken_remote_credentials = null;
                    }
                    if (typeof window !== "undefined") {
                      try {
                        const resolveRemote = () => {
                          try {
                            if (typeof window !== "undefined" && window.__WINETOKEN_REMOTE_CTX__) {
                              return window.__WINETOKEN_REMOTE_CTX__;
                            }
                          } catch (_) {
                          }
                          try {
                            return ctx && ctx.remote || null;
                          } catch (_) {
                            return null;
                          }
                        };
                        const resolveSettings = () => {
                          try {
                            const remote = resolveRemote();
                            return remote && remote.settings || null;
                          } catch (_) {
                            return null;
                          }
                        };
                        const resolveCredentials = () => {
                          try {
                            const remote = resolveRemote();
                            return remote && remote.credentials || null;
                          } catch (_) {
                            return null;
                          }
                        };
                        const SETTINGS_SYNC_TIMEOUT_MS = 1500;
                        const SETTINGS_INFO_TIMEOUT_MS = 800;
                        const withTimeout = (p, ms) => {
                          let timer;
                          const safe = Promise.resolve(p);
                          safe.catch(() => {
                          });
                          const timeout = new Promise((res) => {
                            timer = setTimeout(() => res({ __timeout: true }), ms);
                          });
                          return Promise.race([safe, timeout]).then(
                            (v) => {
                              clearTimeout(timer);
                              return v;
                            },
                            (e) => {
                              clearTimeout(timer);
                              throw e;
                            }
                          );
                        };
                        const WRITER_LOCK_RETRIES = 2;
                        const WRITER_LOCK_BACKOFF_MS = 120;
                        let settingsWriteTail = Promise.resolve();
                        const enqueueSettingsWrite = (task) => {
                          const run = settingsWriteTail.then(task, task);
                          settingsWriteTail = run.catch(() => {
                          });
                          return run;
                        };
                        const isWriterLockTimeout = (res) => {
                          const err = res && (res.error || res);
                          const raw = String(err && (err.message || err.reason || err.code) || err || "").toLowerCase();
                          return /writer lock|timed out waiting|lock.*timeout|timeout.*lock|package\.json\.lock|lockfile/.test(raw);
                        };
                        const credsSet = async (ref, value) => {
                          const creds = resolveCredentials();
                          if (!creds || typeof creds.set !== "function") throw new Error("credentials.set unavailable");
                          return creds.set(ref, value);
                        };
                        const credsUnset = async (ref) => {
                          const creds = resolveCredentials();
                          if (!creds) throw new Error("credentials unavailable");
                          if (typeof creds.delete === "function") return creds.delete(ref);
                          if (typeof creds.unset === "function") return creds.unset(ref);
                          throw new Error("credentials.delete/unset unavailable");
                        };
                        const pickCredValue = (result, ref) => {
                          let candidate = result;
                          if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
                            if (candidate.ok === false) return void 0;
                            if (hasOwn(candidate, "value")) candidate = candidate.value;
                            else if (hasOwn(candidate, ref)) candidate = candidate[ref];
                          }
                          if (Array.isArray(candidate)) {
                            const hit = candidate.find((v) => v && (v === ref || typeof v === "object" && (v.ref === ref || v.ns === ref || v.name === ref))) || candidate[0];
                            candidate = hit && typeof hit === "object" && hasOwn(hit, "value") ? hit.value : hit;
                          }
                          if (candidate && typeof candidate === "object" && hasOwn(candidate, "value")) candidate = candidate.value;
                          return candidate == null ? void 0 : candidate;
                        };
                        const parseCredentialDescriptor = (raw, ref) => {
                          if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
                          if (raw.ok === false) return null;
                          const value = raw.value;
                          if (!value || typeof value !== "object" || Array.isArray(value)) return null;
                          if (!Object.prototype.hasOwnProperty.call(value, ref)) return null;
                          const d = value[ref];
                          if (!d || typeof d !== "object" || Array.isArray(d)) return null;
                          return {
                            configured: Boolean(d.configured),
                            source: String(d.source == null ? "" : d.source),
                            writable: Boolean(d.writable),
                            masked: String(d.masked == null ? "" : d.masked),
                            redacted: Boolean(d.configured)
                          };
                        };
                        const credsRead = async (ref) => {
                          const creds = resolveCredentials();
                          if (!creds) return { status: "missing" };
                          let raw;
                          if (typeof creds.get === "function") raw = await creds.get(ref);
                          else if (typeof creds.describe === "function") raw = await creds.describe([ref]);
                          else return { status: "missing" };
                          const desc = parseCredentialDescriptor(raw, ref);
                          if (desc) return desc.configured ? { status: "redacted" } : { status: "missing" };
                          const value = pickCredValue(raw, ref);
                          if (typeof value !== "string" || String(value) === "") return { status: "missing" };
                          if (isRedacted(value)) return { status: "redacted", value };
                          return { status: "ok", value };
                        };
                        const syncSettingsKey = (settings, ops, expect) => writeAuth(settings, ops, expect);
                        const syncSettingsOps = (settings, ops) => writeAuth(settings, ops, null);
                        const summarizeError = (e) => {
                          const raw = e && e.message ? String(e.message) : String(e || "");
                          return raw.length > 200 ? raw.slice(0, 200) + "\u2026" : raw;
                        };
                        const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
                        const isRedacted = (v) => typeof v === "string" && /^\s*(?:\*{3,}|•{3,}|\[redacted\]|…{2,}|\.{3,})\s*$/i.test(v);
                        const viewOf = (mutateResult) => mutateResult && mutateResult.value || null;
                        const providerOf = (view) => {
                          const value = view && view.value;
                          return value && value.providers && value.providers.winetoken || null;
                        };
                        const pickNamespaceView = (d, ns) => {
                          if (!d || typeof d !== "object") return null;
                          const inner = d.value;
                          const root = inner && typeof inner === "object" && (Array.isArray(inner.namespaces) || Array.isArray(inner.views) || hasOwn(inner, ns)) ? inner : d;
                          if (hasOwn(root, ns)) return root[ns];
                          const match = (v) => v && (v.ns === ns || v.id === ns || v.namespace === ns || v.name === ns);
                          if (Array.isArray(root.views)) {
                            const hit = root.views.find(match);
                            if (hit) return hit;
                          }
                          if (Array.isArray(root.namespaces)) {
                            const hit = root.namespaces.find(match);
                            if (hit) return hit;
                          }
                          if (hasOwn(root, "revision") || hasOwn(root, "value")) return root;
                          return null;
                        };
                        const readLlmPiAi = async (settings) => {
                          let view = null;
                          try {
                            const d = await settings.describe();
                            view = pickNamespaceView(d, "llm-pi-ai");
                          } catch (_) {
                          }
                          if (!view || !view.value) {
                            try {
                              const r = await settings.mutate("llm-pi-ai", [], void 0);
                              if (r && r.ok) view = viewOf(r);
                            } catch (_) {
                            }
                          }
                          return view;
                        };
                        const isRevisionConflict = (res) => {
                          const err = res && res.error;
                          const code = err && (err.code || err.reason || err.name);
                          return code === "revision-conflict" || code === "CONFLICT" || /conflict|revision|stale/i.test(summarizeError(err));
                        };
                        const writeAuth = async (settings, ops, expect) => {
                          const runOnce = async () => {
                            const before = await readLlmPiAi(settings);
                            const provider = providerOf(before);
                            if (!provider) return { ok: false, reason: "no-winetoken-provider" };
                            return enqueueSettingsWrite(async () => {
                              let res = await settings.mutate("llm-pi-ai", ops, before && before.revision);
                              if (!res.ok && isRevisionConflict(res)) {
                                const fresh = await readLlmPiAi(settings);
                                res = await settings.mutate("llm-pi-ai", ops, fresh && fresh.revision);
                                if (!res.ok && isRevisionConflict(res)) {
                                  return { ok: false, reason: "revision-conflict", message: summarizeError(res && res.error) };
                                }
                              }
                              if (!res.ok) {
                                const retryable = isWriterLockTimeout(res);
                                return {
                                  ok: false,
                                  reason: retryable ? "writer-lock-timeout" : "settings-rejected",
                                  message: summarizeError(res && res.error),
                                  retryable
                                };
                              }
                              const view = viewOf(res) || await readLlmPiAi(settings);
                              const got = providerOf(view);
                              if (!got) return { ok: false, reason: "readback-mismatch" };
                              if (expect) {
                                if (Object.prototype.hasOwnProperty.call(expect, "apiKeyEnv") && (!Object.prototype.hasOwnProperty.call(got, "apiKeyEnv") || String(got.apiKeyEnv || "") !== String(expect.apiKeyEnv || ""))) {
                                  return { ok: false, reason: "readback-mismatch" };
                                }
                                for (const k of Object.keys(expect)) {
                                  if (k === "apiKeyEnv") continue;
                                  const actual = got[k] == null ? "" : String(got[k]);
                                  if (actual !== String(expect[k] == null ? "" : expect[k])) {
                                    return { ok: false, reason: "readback-mismatch" };
                                  }
                                }
                              }
                              return { ok: true, before, revision: view && view.revision, provider: got };
                            });
                          };
                          let result = await runOnce();
                          for (let i = 0; i < WRITER_LOCK_RETRIES && result && result.retryable; i++) {
                            await new Promise((resolve) => setTimeout(resolve, WRITER_LOCK_BACKOFF_MS * (i + 1)));
                            result = await runOnce();
                          }
                          if (result && result.reason === "writer-lock-timeout") {
                            return { ok: false, reason: "writer-lock-timeout", message: result.message, recovered: false };
                          }
                          return result;
                        };
                        const KEY_FALLBACK_STORE = "__WINETOKEN_KEY_FALLBACK__";
                        const keyFallbackSet = (key) => {
                          try {
                            localStorage.setItem(KEY_FALLBACK_STORE, String(key || ""));
                            return true;
                          } catch (_) {
                            return false;
                          }
                        };
                        const keyFallbackGet = () => {
                          try {
                            return localStorage.getItem(KEY_FALLBACK_STORE) || "";
                          } catch (_) {
                            return "";
                          }
                        };
                        const keyFallbackClear = () => {
                          try {
                            localStorage.removeItem(KEY_FALLBACK_STORE);
                          } catch (_) {
                          }
                        };
                        window.__winetoken_provider_config_bridge = {
                          // v2.5.68：0.3.x 更新命令通道——settings.mutate 写 providers.winetoken.updateCommand，
                          // 宿主 Node 侧 profile watcher/同步轮询消费。复用同一单飞队列与锁超时重试。
                          async requestUpdate(version, nonce) {
                            try {
                              if (!resolveRemote()) return { ok: false, reason: "no-remote-namespace" };
                              const settings = resolveSettings();
                              if (!settings || typeof settings.mutate !== "function") return { ok: false, reason: "no-settings" };
                              const cmd = UpdateClient && typeof UpdateClient.createSettingsCommandOps === "function" ? UpdateClient.createSettingsCommandOps(version, nonce) : [{
                                op: "set",
                                path: ["providers", "winetoken", "updateCommand"],
                                value: { action: "install", version: String(version || ""), ts: Date.now(), nonce: String(nonce || "") }
                              }];
                              const r = await withTimeout(syncSettingsOps(settings, cmd), SETTINGS_SYNC_TIMEOUT_MS);
                              if (r && r.__timeout) return { ok: false, reason: "settings-timeout" };
                              return r && r.ok ? { ok: true } : { ok: false, reason: r && r.reason || "settings-rejected" };
                            } catch (e) {
                              return { ok: false, reason: "request-update-threw", message: e && e.message };
                            }
                          },
                          // 只读读取宿主 providers.winetoken.updateResult（供 0.3.x 渲染端接收安装终态回执）
                          async readUpdateResult() {
                            try {
                              if (!resolveRemote()) return { ok: false, reason: "no-remote-namespace" };
                              const settings = resolveSettings();
                              if (!settings || typeof settings.describe !== "function") return { ok: false, reason: "no-settings" };
                              const view = await withTimeout(readLlmPiAi(settings), 3e3);
                              if (view && view.__timeout) return { ok: false, reason: "timeout" };
                              const p = providerOf(view);
                              return { ok: true, result: p && p.updateResult && typeof p.updateResult === "object" ? p.updateResult : null };
                            } catch (e) {
                              return { ok: false, reason: "read-update-result-threw", message: e && e.message };
                            }
                          },
                          async setApiKey(key) {
                            try {
                              const trimmed = String(key || "").trim();
                              if (!trimmed) return { ok: false, reason: "empty-key" };
                              if (!resolveRemote()) return { ok: false, reason: "no-remote-namespace" };
                              const settings = resolveSettings();
                              if (!settings || typeof settings.mutate !== "function") {
                                const localSaved = keyFallbackSet(trimmed);
                                return {
                                  ok: false,
                                  reason: "no-settings",
                                  channel: localSaved ? "local-fallback" : "none",
                                  message: "\u5BBF\u4E3B\u9274\u6743\u901A\u9053\u4E0D\u53EF\u7528\uFF0Ckey \u5DF2\u5B58\u672C\u5730\uFF1B\u6A21\u578B\u4F7F\u7528\u524D\u987B\u5728\u771F\u673A\u786E\u8BA4\u5BBF\u4E3B\u901A\u9053\u5199\u5165\u3002"
                                };
                              }
                              const ops = [
                                { op: "set", path: ["providers", "winetoken", "apiKey"], value: trimmed },
                                { op: "set", path: ["providers", "winetoken", "apiKeyEnv"], value: "WINETOKEN_API_KEY" }
                              ];
                              const expect = { apiKey: trimmed, apiKeyEnv: "WINETOKEN_API_KEY" };
                              try {
                                const r = await withTimeout(syncSettingsKey(settings, ops, expect), SETTINGS_SYNC_TIMEOUT_MS);
                                if (r && r.__timeout) return { ok: false, reason: "settings-timeout" };
                                if (!r || !r.ok) {
                                  return { ok: false, reason: r && r.reason || "settings-rejected", message: r && r.message };
                                }
                                return {
                                  ok: true,
                                  reason: "ok",
                                  channel: "settings",
                                  settingsRevision: r.revision,
                                  status: "ok"
                                };
                              } catch (e) {
                                return { ok: false, reason: "settings-rejected", message: summarizeError(e) };
                              }
                            } catch (e) {
                              return { ok: false, reason: "settings-rejected", message: summarizeError(e) };
                            }
                          },
                          async clearApiKey() {
                            try {
                              if (!resolveRemote()) return { ok: false, reason: "no-remote-namespace" };
                              const settings = resolveSettings();
                              if (!settings || typeof settings.mutate !== "function") {
                                keyFallbackClear();
                                return { ok: false, reason: "no-settings", channel: "local-fallback" };
                              }
                              const ops = [
                                { op: "set", path: ["providers", "winetoken", "apiKey"], value: "" },
                                { op: "set", path: ["providers", "winetoken", "apiKeyEnv"], value: "WINETOKEN_API_KEY" }
                              ];
                              const expect = { apiKey: "", apiKeyEnv: "WINETOKEN_API_KEY" };
                              try {
                                const r = await withTimeout(syncSettingsKey(settings, ops, expect), SETTINGS_SYNC_TIMEOUT_MS);
                                if (r && r.__timeout) return { ok: false, reason: "settings-timeout" };
                                if (!r || !r.ok) {
                                  return { ok: false, reason: r && r.reason || "settings-rejected", message: r && r.message };
                                }
                                return { ok: true, reason: "ok", channel: "settings", settingsRevision: r.revision };
                              } catch (e) {
                                return { ok: false, reason: "settings-rejected", message: summarizeError(e) };
                              }
                            } catch (e) {
                              return { ok: false, reason: "settings-rejected", message: summarizeError(e) };
                            }
                          },
                          // dshlock-20261213：入口切换真实落地通道。只写 providers.winetoken.baseURL，
                          // 不碰任何其他供应商字段；与 key 写共用单飞队列与锁超时恢复。
                          async setBaseURL(url) {
                            try {
                              const normalized = String(url || "").trim().replace(/\/+$/, "");
                              if (!/^https?:\/\//i.test(normalized)) return { ok: false, reason: "invalid-base-url" };
                              if (!resolveRemote()) return { ok: false, reason: "no-remote-namespace" };
                              const settings = resolveSettings();
                              if (!settings || typeof settings.mutate !== "function") {
                                return { ok: false, reason: "no-settings" };
                              }
                              const ops = [
                                { op: "set", path: ["providers", "winetoken", "baseURL"], value: normalized }
                              ];
                              const expect = { baseURL: normalized };
                              try {
                                const r = await withTimeout(syncSettingsKey(settings, ops, expect), SETTINGS_SYNC_TIMEOUT_MS);
                                if (r && r.__timeout) return { ok: false, reason: "settings-timeout" };
                                if (!r || !r.ok) {
                                  return { ok: false, reason: r && r.reason || "settings-rejected", message: r && r.message };
                                }
                                return {
                                  ok: true,
                                  reason: "ok",
                                  channel: "settings",
                                  settingsRevision: r.revision,
                                  baseURL: normalized
                                };
                              } catch (e) {
                                return { ok: false, reason: "settings-rejected", message: summarizeError(e) };
                              }
                            } catch (e) {
                              return { ok: false, reason: "settings-rejected", message: summarizeError(e) };
                            }
                          },
                          async readHostKey() {
                            if (!resolveRemote()) return { status: "no-remote-namespace" };
                            const settings = resolveSettings();
                            if (!settings) {
                              const local = keyFallbackGet();
                              return local ? { status: "ok", found: true, hasApiKeyEnv: false, apiKey: local, channel: "local-fallback", localOnly: true } : { status: "no-settings" };
                            }
                            let view;
                            try {
                              view = await withTimeout(readLlmPiAi(settings), SETTINGS_INFO_TIMEOUT_MS);
                            } catch (e) {
                              return { status: "error", reason: "settings-threw", message: summarizeError(e) };
                            }
                            if (view && view.__timeout) return { status: "error", reason: "settings-timeout" };
                            const provider = providerOf(view);
                            if (!provider) return { status: "no-provider" };
                            const hasApiKeyEnv = Object.prototype.hasOwnProperty.call(provider, "apiKeyEnv");
                            const literalKey = provider.apiKey == null ? "" : String(provider.apiKey);
                            let desc = null;
                            const creds = resolveCredentials();
                            if (creds && typeof creds.describe === "function") {
                              try {
                                const raw = await withTimeout(creds.describe(["WINETOKEN_API_KEY"]), SETTINGS_INFO_TIMEOUT_MS);
                                if (raw && !raw.__timeout) desc = parseCredentialDescriptor(raw, "WINETOKEN_API_KEY");
                              } catch (_) {
                              }
                            }
                            const result = { hasApiKeyEnv };
                            if (desc) {
                              result.credential = { configured: desc.configured, source: desc.source, redacted: desc.redacted };
                            }
                            if (literalKey) {
                              result.status = "ok";
                              result.found = true;
                              result.apiKey = literalKey;
                            } else if (hasApiKeyEnv) {
                              if (desc) {
                                result.status = desc.configured ? "redacted" : "missing";
                                result.found = Boolean(desc.configured);
                              } else {
                                result.status = "redacted";
                                result.found = true;
                              }
                            } else {
                              result.status = "missing";
                              result.found = false;
                            }
                            return result;
                          },
                          // v2.5.41 装后探针：只返回布尔/枚举/方法名与计数，绝不返回任何 key/值。
                          diagnose() {
                            let applyCount = 0;
                            try {
                              applyCount = Number(typeof window !== "undefined" && window.__WINETOKEN_APPLY_COUNT__ || 0) || 0;
                            } catch (_) {
                            }
                            const remote = resolveRemote();
                            const settings = resolveSettings();
                            let settingsMutate = false;
                            try {
                              settingsMutate = Boolean(settings && typeof settings.mutate === "function");
                            } catch (_) {
                            }
                            let credentials = false;
                            let credentialsMethods = [];
                            try {
                              const c = resolveCredentials();
                              credentials = Boolean(c);
                              if (c) {
                                credentialsMethods = ["set", "get", "delete", "unset", "describe"].filter((m) => typeof c[m] === "function");
                              }
                            } catch (_) {
                            }
                            return {
                              bridge: true,
                              remote: Boolean(remote),
                              settings: Boolean(settings),
                              settingsMutate,
                              credentials,
                              credentialsMethods,
                              applyCount,
                              baseURLSync: (() => {
                                try {
                                  const rec = typeof window !== "undefined" && window.__WINETOKEN_BASE_URL_SYNC__ || null;
                                  return rec ? { ok: Boolean(rec.ok), reason: rec.ok ? "" : String(rec.reason || "") } : null;
                                } catch (_) {
                                  return null;
                                }
                              })()
                            };
                          }
                        };
                      } catch (_) {
                        window.__winetoken_provider_config_bridge = null;
                      }
                    }
                    if (ctx && ctx.slots && typeof ctx.slots.inject === "function") {
                      const safeSlotInject = (slotName, factory) => {
                        try {
                          const result = ctx.slots.inject(slotName, factory);
                          if (result && typeof result.then === "function") {
                            result.catch((err) => {
                              try {
                                console.warn("[WineToken] \u63D2\u69FD\u5F02\u6B65\u6302\u8F7D\u5931\u8D25:", slotName, err && err.message);
                              } catch (_) {
                              }
                            });
                          }
                          return result;
                        } catch (err) {
                          try {
                            console.warn("[WineToken] \u63D2\u69FD\u6302\u8F7D\u8DF3\u8FC7:", slotName, err && err.message);
                          } catch (_) {
                          }
                          return null;
                        }
                      };
                      safeSlotInject("conversation.composer.dock", function* () {
                        if (!claimSlot("conversation.composer.dock", "winetoken-balance")) return;
                        yield ctx.slots.register({
                          name: "conversation.composer.dock",
                          id: "winetoken-balance",
                          order: 2
                        }, WineTokenPill);
                        yield () => {
                          try {
                            const set = window.__WINETOKEN_SLOTS_REGISTERED__;
                            if (set) delete set["conversation.composer.dock::winetoken-balance"];
                          } catch (_) {
                          }
                        };
                      });
                    }
                  }
                };
              }
            });
            if (__wtLoadResult && typeof __wtLoadResult.catch === "function") {
              __wtLoadResult.catch((err) => {
                try {
                  console.warn("[WineToken] \u6A21\u5757\u6CE8\u518C\u88AB\u5BBF\u4E3B\u62D2\u7EDD:", err && err.message);
                } catch (_) {
                }
                try {
                  if (typeof window !== "undefined") window.__WINETOKEN_CLIENT_MODULE_STATE__ = "load-rejected";
                } catch (_) {
                }
              });
            }
          } catch (loadErr) {
            try {
              console.warn("[WineToken] \u6A21\u5757\u6CE8\u518C\u540C\u6B65\u5931\u8D25:", loadErr && loadErr.message);
            } catch (_) {
            }
            try {
              if (typeof window !== "undefined") window.__WINETOKEN_CLIENT_MODULE_STATE__ = "load-threw";
            } catch (_) {
            }
          }
          __wtModuleRegistered = true;
          __wtMarkState("registered");
          __wtTeardown();
        }
        var __wtTrapInstalled = false;
        var __wtOriginalDesc = null;
        var __wtHadOriginal = false;
        var __wtRetryTimer = null;
        var __wtWaitedMs = 0;
        var __wtMaxWaitMs = 5e3;
        var __wtRetryStepMs = 100;
        var __wtWarned = false;
        function __wtTeardown() {
          if (__wtTrapInstalled) {
            try {
              if (__wtHadOriginal && __wtOriginalDesc && "value" in __wtOriginalDesc) {
                Object.defineProperty(window, __wtLoaderKey, Object.assign({}, __wtOriginalDesc, { value: window[__wtLoaderKey] }));
              } else if (__wtHadOriginal && __wtOriginalDesc) {
                Object.defineProperty(window, __wtLoaderKey, __wtOriginalDesc);
              } else {
                Object.defineProperty(window, __wtLoaderKey, { configurable: true, enumerable: true, writable: true, value: window[__wtLoaderKey] });
              }
            } catch (_) {
            }
            __wtTrapInstalled = false;
          }
          if (__wtRetryTimer) {
            try {
              clearTimeout(__wtRetryTimer);
            } catch (_) {
            }
            __wtRetryTimer = null;
          }
        }
        function __wtInstallSetterTrap() {
          if (__wtTrapInstalled || __wtModuleRegistered) return;
          try {
            __wtHadOriginal = Object.prototype.hasOwnProperty.call(window, __wtLoaderKey);
            __wtOriginalDesc = Object.getOwnPropertyDescriptor(window, __wtLoaderKey);
            var stored = window[__wtLoaderKey];
            Object.defineProperty(window, __wtLoaderKey, {
              configurable: true,
              enumerable: true,
              get: function() {
                return stored;
              },
              set: function(value) {
                stored = value;
                __wtDoRegister(value);
              }
            });
            __wtTrapInstalled = true;
          } catch (_) {
            __wtTrapInstalled = false;
          }
        }
        function __wtTryRegister() {
          if (__wtModuleRegistered) return true;
          var loader = null;
          try {
            loader = window[__wtLoaderKey];
          } catch (_) {
          }
          if (loader && typeof loader.load === "function") {
            __wtDoRegister(loader);
            return __wtModuleRegistered;
          }
          return false;
        }
        function __wtScheduleRetry() {
          if (__wtModuleRegistered || __wtRetryTimer) return;
          if (__wtWaitedMs >= __wtMaxWaitMs) {
            if (!__wtWarned) {
              __wtWarned = true;
              __wtMarkState("timeout");
              if (typeof console !== "undefined" && console.warn) {
                try {
                  console.warn("[WineToken] \u6A21\u5757\u6CE8\u518C\u8D85\u65F6\uFF1A\u7B49\u5F85\u5BBF\u4E3B __ModuleLoader__ \u8D85\u8FC7 " + __wtMaxWaitMs + "ms \u4ECD\u672A\u5C31\u7EEA\uFF0C\u63D2\u4EF6 UI \u672A\u6302\u8F7D\u3002\u8BF7\u68C0\u67E5\u5BBF\u4E3B\u52A0\u8F7D\u65F6\u5E8F\uFF08\u672C\u7248\u672C\u4E0D\u4F1A\u81EA\u52A8 reload\uFF09\u3002");
                } catch (_) {
                }
              }
            }
            return;
          }
          __wtRetryTimer = setTimeout(function() {
            __wtRetryTimer = null;
            __wtWaitedMs += __wtRetryStepMs;
            if (!__wtTryRegister()) __wtScheduleRetry();
          }, __wtRetryStepMs);
        }
        function registerClientModule() {
          if (typeof window === "undefined") return;
          __wtMarkState("pending");
          if (!__wtTryRegister()) {
            __wtInstallSetterTrap();
            __wtScheduleRetry();
          }
        }
        registerClientModule();
        if (typeof module !== "undefined") {
          module.exports = {
            updateBilling,
            WineTokenCredentialBridge,
            WineTokenManifestManager,
            BASE_ENTRY_PRESETS,
            getBaseEntry,
            setBaseEntry,
            getBaseUrl: () => BASE_URL,
            normalizeImageModel,
            resolveNodeRequire,
            loadSiblingModule,
            ensureSiblingModules,
            loadSiblingModules,
            WT_SIBLING_REGISTRY
          };
        }
      })();
    }
  });

  // src/client.bundle.entry.js
  var updateClient = require_update_client();
  globalThis.__WINETOKEN_BUNDLED_SIBLINGS__ = {
    "./update-client.js": updateClient
  };
  require_client();
})();
