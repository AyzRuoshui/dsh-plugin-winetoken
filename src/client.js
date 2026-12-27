/**
 * WineToken DSH Client Module (v2.5.74 / 运行时版本由 __WINETOKEN_CLIENT_VERSION__ 注入)
 * 1. 消除鼠标悬停余额按钮上的原生提示浮层 (Zero-Distraction Tooltip Removal)
 *    - 移除底部状态栏与工坊顶栏余额按钮原生 title 提示，呈现极简纯净的交互体验
 * 2. 订阅限时额度与钱包永久余额双账轨分离 (Dual-Track Balance Engine)
 *    - 底层接入 Tokyo VPS 高精度只读接口 (/api/subscription/status)
 *    - 严格将「套餐周期内限时额度」与「钱包永久资产」彻底解耦，永不混淆
 *    - 消除自然月历史流水硬算导致的 77% 错误，真实呈现套餐当前已用量 (0%)
 * 3. 彻底去 Emoji 纯矢量极简工程美学 (Zero-Emoji Minimalist Aesthetics)
 *    - 界面 100% 废除任何彩色 Emoji 表情符号，对齐 Linear / Raycast 沉浸式质感
 *    - 全量采用 16px/18px 纯单色极细线条 SVG 矢量图标 (crown, wallet, clock, barChart, refresh, keyIcon 等)
 * 4. 方案 C 全链路黑白自适应 (Light / Dark Mode Native Alignment)
 *    - 顶栏、模式切换、参数控制台、成果展台、艺术画框、历史展台、账户中心全链路自适应
 * 5. 原生账户中心与防闪烁持久化 (WineTokenAccountPopover & Cache V3)
 *    - 底部状态栏胶囊与工坊顶栏一键弹出原生自适应账户卡片
 *    - Key 安全脱敏、一键复制、内嵌输入框换 Key、即时校验保存与一键重置
 *    - 冷启动 0 秒恢复历史真实余额，告别初始 "--" 白屏闪烁
 * 6. v2.5.36 账户中心密钥写入改走 Remote Settings (方案 A) —— 历史沿革，已被 v2.5.41 取代
 *    - 当时通道 = settings.mutate('llm-pi-ai') 写字面 apiKey 并删除 apiKeyEnv 字段；删字段会物化掉
 *      cordis.patch.yml 的 apiKeyEnv 行，已废弃。v2.5.41 回到 settings 字面 key，但 apiKeyEnv 永久保留。
 * 7. v2.5.37 补 dsh-api-remotes inject：全局登记宿主 remote ctx 防双 apply 次序问题；
 *    no-settings 拆成 no-remote-namespace / no-settings；新增 diagnose() 装后探针；
 *    双 apply 下防重复注册 UI。v2.5.36 的写入/回读/宿主镜像逻辑原样不动
 * 8. v2.5.38 补 remote.settings / remote.credentials 运行时 inject：
 *    按宿主官方写法在运行时 inject 数组单独列出 remote.settings 与 remote.credentials，
 *    使账户中心 settings.mutate 存 key 通道、钱包区 base URL 通道在宿主实例化的 ctx 上可用；
 *    resolveRemote / resolveSettings / resolveCredentials / 全局登记 / diagnose 等逻辑一律不动
 * 9. v2.5.39 适配 describe() 真机信封：pickNamespaceView 先拆 {ok,value:{namespaces:[...]}} 信封，
 *    数组项匹配补 v.ns；旧形状 / 直接视图兼容分支保留，其余逻辑一律不动
 * 10. v2.5.41 回退「settings 字面 key + Node 镜像」主通道（v2.5.40 的 credentials 主通道降为历史沿革）：
 *    - setApiKey = settings.mutate 同一次提交两条 set（apiKey 字面值 + apiKeyEnv='WINETOKEN_API_KEY'），
 *      回读逐字比对两者一致才算成功；creds.set 从成功路径结构性移除（零调用）
 *    - readHostKey 主状态来自 settings/Node 镜像（800ms 上限）；creds.describe 仅作只读展示，
 *      按真机 {configured,source,writable,masked} 形状解析，绝不 String() 成 '[object Object]'
 *    - clearApiKey = settings ops 写 apiKey:'' 且保留 apiKeyEnv，由 Node 镜像删 file ref；credsUnset 零调用
 *    - sync.js 去 auth 互斥锁死：winetoken 无条件发射 apiKeyEnv，字面态并存、下一次同步自愈补回
 */

(function () {
  const DEFAULT_KEY = "";
  // 内置服务器入口：仅两个预设，默认主站；不做自动探活/自动切换。
  // 大陆入口为杭州反代回东京的裸 IP + 80 HTTP，整站（含清单接口）都从它走。
  const BASE_ENTRY_PRESETS = {
    www: { label: '主站 www', origin: 'https://www.winetoken.asia' },
    cn: { label: '大陆', origin: 'http://8.136.29.218' },
  };
  const BASE_URL_REF_KEY = 'WINETOKEN_BASE_URL';
  function getBaseEntry() {
    try {
      const raw = String((typeof localStorage !== 'undefined' && localStorage.getItem(BASE_URL_REF_KEY)) || '')
        .trim().replace(/\/+$/, '');
      for (const key of Object.keys(BASE_ENTRY_PRESETS)) {
        const origin = BASE_ENTRY_PRESETS[key].origin;
        if (raw === origin || raw === origin + '/v1') return key;
      }
    } catch (_) {}
    return 'www';
  }
  function setBaseEntry(entry) {
    const key = Object.prototype.hasOwnProperty.call(BASE_ENTRY_PRESETS, entry) ? entry : 'www';
    const url = BASE_ENTRY_PRESETS[key].origin;
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(BASE_URL_REF_KEY, url); } catch (_) {}
    // 清掉旧入口的清单缓存，切换后立即从新入口重新拉取
    try { if (typeof localStorage !== 'undefined') localStorage.removeItem('WINETOKEN_MANIFEST_CACHE_V1'); } catch (_) {}
    // 跨进程持久化：Node 侧 sync/index/tool 从 ~/.dsh/.credentials.yaml 读回，
    // 回写 provider baseURL 时以用户选定入口为准，不会被冲回 www。
    try {
      const credFace = (typeof window !== 'undefined' && window) ? window.__winetoken_remote_credentials : null;
      if (credFace && typeof credFace.set === 'function') credFace.set(BASE_URL_REF_KEY, url);
    } catch (_) {}
    BASE_URL = url;
    // dshlock-20261213：入口切换必须落到宿主 settings 的 providers.winetoken.baseURL，
    // 否则模型列表仍显示旧地址、实际对话请求也仍走旧入口（只改 UI 的断点）。
    try {
      const pb = (typeof window !== 'undefined' && window) ? window.__winetoken_provider_config_bridge : null;
      if (pb && typeof pb.setBaseURL === 'function') {
        const pending = pb.setBaseURL(url + '/v1');
        if (pending && typeof pending.then === 'function') {
          try { if (typeof window !== 'undefined') window.__WINETOKEN_BASE_URL_SYNC_PROMISE__ = pending; } catch (_) {}
          pending.then((r) => {
            const rec = (r && r.ok)
              ? { ok: true, baseURL: r.baseURL, at: Date.now() }
              : { ok: false, reason: (r && r.reason) || 'unknown', at: Date.now() };
            try { if (typeof window !== 'undefined') window.__WINETOKEN_BASE_URL_SYNC__ = rec; } catch (_) {}
            if (!rec.ok && typeof console !== 'undefined' && console.warn) {
              try { console.warn('[WineToken] 入口切换未写入宿主配置:', rec.reason); } catch (_) {}
            }
          }).catch(() => {});
        }
      }
    } catch (_) {}
    return key;
  }
  let BASE_URL = BASE_ENTRY_PRESETS[getBaseEntry()].origin;
  const CACHE_KEY = "WINETOKEN_BILLING_CACHE_V3";

  const outerRequire = typeof require === 'function' ? require : null;

  function resolveRequireCandidates(options = {}) {
    const hasCustomPrimary = Object.prototype.hasOwnProperty.call(options, 'primaryRequire');
    const hasCustomWindow = Object.prototype.hasOwnProperty.call(options, 'windowObj');
    const primary = hasCustomPrimary
      ? options.primaryRequire
      : (typeof require === 'function' ? require : null);
    const win = hasCustomWindow
      ? options.windowObj
      : (typeof window !== 'undefined' ? window : null);
    const extra = options.extraRequire;

    const candidates = [];
    if (typeof primary === 'function') {
      candidates.push(primary);
    }
    if (typeof extra === 'function' && !candidates.includes(extra)) {
      candidates.push(extra);
    }
    if (win && typeof win.require === 'function' && !candidates.includes(win.require)) {
      candidates.push(win.require);
    }
    return candidates;
  }

  function resolveNodeRequire(options = {}) {
    const candidates = resolveRequireCandidates(options);
    return candidates[0] || null;
  }

  // v2.5.19 全量打包：构建期所有兄弟模块已内联进单文件，挂在
  // globalThis.__WINETOKEN_BUNDLED_SIBLINGS__（键为原 './canvas-*.js' 模块 id）。
  // 同步命中即返回，生产环境永远不会走到下方 require 兜底链（相对 require 在宿主必抛）。
  function getBundledSiblings() {
    return (typeof globalThis !== 'undefined' && globalThis)
      ? (globalThis.__WINETOKEN_BUNDLED_SIBLINGS__ || null)
      : null;
  }

  function loadSiblingModule(moduleId, options = {}) {
    const bundled = getBundledSiblings();
    if (bundled && Object.prototype.hasOwnProperty.call(bundled, moduleId)) {
      const mod = bundled[moduleId];
      if (mod !== undefined && mod !== null) return { mod, error: null };
    }
    const candidates = resolveRequireCandidates(options);
    if (candidates.length === 0) {
      return { mod: null, error: null };
    }
    let lastError = null;
    for (const reqFn of candidates) {
      try {
        const mod = reqFn(moduleId);
        if (mod !== undefined && mod !== null) {
          return { mod, error: null };
        }
      } catch (err) {
        lastError = err;
      }
    }
    return { mod: null, error: lastError };
  }

  const WT_SIBLING_ORDER = ['./update-client.js'];
  const WT_SIBLING_REGISTRY = { './update-client.js': null };
  let WT_SIBLING_ERRORS = new Map();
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
    const winReq = (typeof window !== 'undefined' && window && typeof window.require === 'function') ? window.require : null;
    if (winReq) chain.push(winReq);
    if (typeof capturedFactoryRequire === 'function') chain.push(capturedFactoryRequire);
    for (const reqFn of chain) {
      if (typeof reqFn !== 'function') continue;
      try {
        const mod = reqFn(id);
        if (mod !== undefined && mod !== null) return mod;
      } catch (_) {}
    }
    return null;
  }

  function siblingsReady() {
    return WT_SIBLING_ORDER.every((id) => WT_SIBLING_REGISTRY[id] != null);
  }

  function loadSiblingModules(requireFn, { force = false } = {}) {
    if (typeof requireFn === 'function') capturedFactoryRequire = requireFn;
    if (!force && siblingsReady()) {
      return { ready: true, errors: WT_SIBLING_ERRORS, registry: WT_SIBLING_REGISTRY };
    }
    if (force) WT_SIBLING_ERRORS = new Map();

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
    UpdateClient = WT_SIBLING_REGISTRY['./update-client.js'] || null;
    return { ready: siblingsReady(), errors: WT_SIBLING_ERRORS, registry: WT_SIBLING_REGISTRY };
  }

  // 关键注入点：factory 内以宿主 require 为主 require 触发 sibling 加载（幂等）
  function ensureSiblingModules(factoryRequire) {
    if (typeof globalThis !== 'undefined' && globalThis && typeof factoryRequire === 'function') {
      globalThis.__WINETOKEN_HOST_REQUIRE__ = factoryRequire;
    }
    return loadSiblingModules(factoryRequire, { force: false }).ready;
  }

  // 顶层先按传统 require 链尝试一次；无模块加载器环境下全部落空，由 factory 内 ensureSiblingModules 兜底
  loadSiblingModules(outerRequire);

  function maskKey(value) {
    const s = String(value || '');
    if (!s) return '';
    if (s.length <= 6) return '******';
    if (s.length <= 12) return s.slice(0, 2) + '····' + s.slice(-2);
    return s.slice(0, 7) + '········' + s.slice(-4);
  }

  /**
   * WineToken 跨进程凭据同步中枢 (WineTokenCredentialBridge)
   * 双向打通渲染进程 localStorage 与 DSH 宿主微内核 ~/.dsh/.credentials.yaml
   * 实现一处填写，官方对话模型与工坊生图全链路即时自动生效 (100ms 热重载)
   */
  const WineTokenCredentialBridge = {
    getCredentialsPath() {
      try {
        const nodeRequire = resolveNodeRequire();
        if (!nodeRequire) return '';
        const path = nodeRequire('path');
        const os = nodeRequire('os');
        return path.join(os.homedir(), '.dsh', '.credentials.yaml');
      } catch (_) {
        return '';
      }
    },

    // 双轨读取：优先 localStorage，兜底 .credentials.yaml 与 process.env (多别名兼容 WINETOKEN_API_KEY / ZHAIZHU_API_KEY)
    readKey() {
      let key = '';
      // 1. 优先读取渲染进程 localStorage
      try {
        if (typeof localStorage !== 'undefined') {
          const local = localStorage.getItem('WINETOKEN_API_KEY') || localStorage.getItem('ZHAIZHU_API_KEY');
          if (local && local.trim()) key = local.trim();
        }
      } catch (_) {}

      // 2. 若 localStorage 为空，回退读取宿主 ~/.dsh/.credentials.yaml (按优先级探测别名)
      if (!key) {
        try {
          const nodeRequire = resolveNodeRequire();
          const fs = nodeRequire ? nodeRequire('fs') : null;
          const credPath = this.getCredentialsPath();
          if (fs && credPath && fs.existsSync(credPath)) {
            const content = fs.readFileSync(credPath, 'utf8');
            const m = content.match(/(?:^|\n)\s*(WINETOKEN_API_KEY|ZHAIZHU_API_KEY):\s*([^\r\n#]+)/);
            if (m && m[2]) {
              const fileKey = m[2].trim().replace(/^['"]|['"]$/g, '');
              if (fileKey) {
                key = fileKey;
                // 自动反向同步至 localStorage，保障工坊生图即时可用
                try {
                  localStorage.setItem('WINETOKEN_API_KEY', key);
                } catch (_) {}
              }
            }
          }
        } catch (_) {}
      }

      // 3. 环境变量兜底
      if (!key && typeof process !== 'undefined' && process.env) {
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
      const trimmed = (key || '').trim();
      if (!trimmed) return { success: false, error: 'Key 不能为空' };

      // 1. 写入渲染进程 localStorage (创作工坊与漫剧画布 0 秒生效)
      let localSaved = false;
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('WINETOKEN_API_KEY', trimmed);
          localSaved = true;
        }
      } catch (_) {}

      // 2. 写入当前进程环境变量 (非沙箱 Electron 渲染进程可用)
      if (typeof process !== 'undefined' && process.env) {
        try { process.env.WINETOKEN_API_KEY = trimmed; } catch (_) {}
      }

      // 3. 主通道：settings.mutate 同时写 apiKey 字面值 + apiKeyEnv 指针，回读逐字核验（bridge.setApiKey）。
      //    成功判据由 bridge 的新路线保证；creds 不参与成败判定。
      let saved = { ok: false, reason: 'no-bridge' };
      let reasonMessage = '';
      try {
        const bridge = (typeof window !== 'undefined' && window) ? window.__winetoken_provider_config_bridge : null;
        if (bridge && typeof bridge.setApiKey === 'function') {
          saved = await bridge.setApiKey(trimmed);
        }
        if (saved && !saved.ok) reasonMessage = (saved && saved.message) || '';
      } catch (e) {
        saved = { ok: false, reason: 'settings-rejected', message: (e && e.message) ? e.message : String(e) };
        reasonMessage = saved.message;
      }

      if (saved && saved.ok) {
        return {
          success: true,
          channel: 'settings',
          hostReceived: true,
          hostKeyStillOld: false,
          reason: 'ok',
          status: saved.status,
          revision: saved.settingsRevision
        };
      }

      const reason = (saved && saved.reason) || 'no-host-channel';
      if (localSaved) {
        let warning;
        if (reason === 'no-remote-namespace') {
          warning = '本地已保存，但插件未获得宿主 remote 命名空间（inject 可能未生效），对话不会切换。\n'
            + '补救：检查插件 inject 配置并重载窗口；若仍不生效，请检查宿主凭据 `WINETOKEN_API_KEY`。';
        } else {
          warning = '本地已保存，但宿主配置未确认写入，对话不会切换。\n'
            + '补救：重载窗口后重试；若仍不生效，请检查宿主凭据 `WINETOKEN_API_KEY`。';
        }
        return {
          success: false,
          status: 'local-only',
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
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem('WINETOKEN_API_KEY');
          localCleared = true;
        }
      } catch (_) {}
      if (typeof process !== 'undefined' && process.env) {
        try { delete process.env.WINETOKEN_API_KEY; } catch (_) {}
      }

      let cleared = { ok: false, reason: 'no-bridge' };
      let reasonMessage = '';
      try {
        const bridge = (typeof window !== 'undefined' && window) ? window.__winetoken_provider_config_bridge : null;
        if (bridge && typeof bridge.clearApiKey === 'function') {
          cleared = await bridge.clearApiKey();
        }
        if (cleared && !cleared.ok) reasonMessage = (cleared && cleared.message) || '';
      } catch (e) {
        cleared = { ok: false, reason: 'settings-rejected', message: (e && e.message) ? e.message : String(e) };
        reasonMessage = cleared.message;
      }

      const hostCleared = Boolean(cleared && cleared.ok);
      const reason = hostCleared ? 'ok' : ((cleared && cleared.reason) || 'no-host-channel');
      let warning = '';
      if (!hostCleared) {
        warning = reason === 'no-remote-namespace'
          ? '本地已清空，但插件未获得宿主 remote 命名空间（inject 可能未生效）。\n'
            + '补救：检查插件 inject 配置并重载窗口；若仍不生效，请检查宿主凭据 `WINETOKEN_API_KEY`。'
          : '本地已清空，但宿主配置未确认清除。\n'
            + '补救：重载窗口后重试；若仍不生效，请检查宿主配置 `WINETOKEN_API_KEY`。';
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
      let localKey = '';
      try {
        if (typeof localStorage !== 'undefined') {
          localKey = (localStorage.getItem('WINETOKEN_API_KEY') || localStorage.getItem('ZHAIZHU_API_KEY') || '').trim();
        }
      } catch (_) {}

      const bridge = (typeof window !== 'undefined' && window) ? window.__winetoken_provider_config_bridge : null;
      if (!bridge || typeof bridge.readHostKey !== 'function') {
        return { status: 'skipped', reason: 'no-remote-namespace', localKey: maskKey(localKey) };
      }
      let host;
      try {
        host = await bridge.readHostKey();
      } catch (e) {
        return { status: 'skipped', reason: 'read-threw', localKey: maskKey(localKey) };
      }
      if (!host || host.status === 'redacted') {
        return { status: 'skipped', reason: 'redacted', localKey: maskKey(localKey) };
      }
      // v2.5.41：settings/Node 镜像主状态；redacted/no-provider/no-settings/missing/error 与命名空间缺失
      // 一律归入 skipped，绝不误报 mismatch；仅 status:'ok' 且两端都非空才逐字比对。
      if (!host.found || host.status === 'no-provider' || host.status === 'no-settings'
        || host.status === 'no-remote-namespace' || host.status === 'no-credentials'
        || host.status === 'missing' || host.status === 'error') {
        return { status: 'skipped', reason: host && host.status ? host.status : 'no-winetoken-provider', localKey: maskKey(localKey) };
      }
      const local = String(localKey || '').trim();
      const remote = String(host.apiKey || '').trim();
      if (!local && !remote) return { status: 'ok', reason: 'both-empty' };
      if (local === remote) return { status: 'ok', reason: 'ok' };
      return { status: 'mismatch', reason: 'key-differs', localKey: maskKey(local), hostKey: maskKey(remote) };
    }
  };

  function getKey() {
    return WineTokenCredentialBridge.readKey();
  }

  // v2.5.57 Key 态收敛：宿主桥 readHostKey 读到字面 Key 时镜像到 localStorage，
  // 使 getKey()/GUI（胶囊、账户中心、画布握手、工坊生图）与宿主 settings 一致。
  // 只读宿主已有 Key 做本地缓存，不伪造、不写入新 Key；镜像后触发账单刷新使 UI 收敛。
  // 在 UI 挂载时惰性触发，不在 apply 阶段读 settings（保持 apply 不 describe 的基线）。
  function convergeHostKey() {
    try {
      const bridge = (typeof window !== 'undefined' && window) ? window.__winetoken_provider_config_bridge : null;
      if (bridge && typeof bridge.readHostKey === 'function') {
        Promise.resolve(bridge.readHostKey()).then((host) => {
          try {
            if (host && host.status === 'ok' && host.found && host.apiKey) {
              const mirrored = String(host.apiKey).trim();
              if (mirrored) {
                try { if (typeof localStorage !== 'undefined') localStorage.setItem('WINETOKEN_API_KEY', mirrored); } catch (_) {}
                try { updateBilling(); } catch (_) {}
              }
            }
          } catch (_) {}
        }).catch(() => {});
      }
    } catch (_) {}
  }

  function formatCNY(val) {
    const n = Number(val);
    if (isNaN(n)) return '0.00';
    return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function loadBillingCache() {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(CACHE_KEY);
        if (raw) return JSON.parse(raw);
      }
    } catch (_) {}
    return null;
  }

  function saveBillingCache(state) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(CACHE_KEY, JSON.stringify({
          balanceText: state.balanceText,
          usedText: state.usedText,
          pillText: state.pillText,
          hasSubscription: state.hasSubscription,
          isSuper: Boolean(state.isSuper),
          userGroup: state.userGroup || '',
          walletBalanceCNY: state.walletBalanceCNY,
          totalUsedCNY: state.totalUsedCNY,
          subRemainAmountCNY: state.subRemainAmountCNY,
          subAmountTotalCNY: state.subAmountTotalCNY,
          subAmountUsedCNY: state.subAmountUsedCNY,
          subUsedPercent: state.subUsedPercent,
          remainDays: state.remainDays || 0,
          subPlanTitle: state.subPlanTitle || '',
          subGroup: state.subGroup || '',
          subEndTime: state.subEndTime || 0,
          tooltip: state.tooltip,
          cachedAt: Date.now()
        }));
      }
    } catch (_) {}
  }

  // =========================================================================
  // 动态模型清单管理器 (WineTokenManifestManager)
  // 三级防御机制: Level 1 静态内存基底 -> Level 2 本地持久化缓存 -> Level 3 SWR 线上动态热同步
  // =========================================================================
  const MANIFEST_CACHE_KEY = "WINETOKEN_MANIFEST_CACHE_V1";

  // 断网兜底：与服务端 subscription.py 的 BASE_IMAGE_MODELS 保持一致
  // (2026-11-06 New-API 下架 3 个 2.5/经典、上架 2 个 2.6)。
  // 线上 manifest 可达时一律以线上为准，此表仅用于完全离线。
  const IMAGE_RESOLUTIONS_5 = [
    { label: '1:1 正方', icon: 'ratio1_1', val: '1024x1024' },
    { label: '3:4 竖屏', icon: 'ratio9_16', val: '1008x1344' },
    { label: '4:3 横屏', icon: 'ratio16_9', val: '1344x1008' },
    { label: '9:16 竖屏', icon: 'ratio9_16', val: '1024x1792' },
    { label: '16:9 横屏', icon: 'ratio16_9', val: '1792x1024' }
  ];
  const BASE_IMAGE_MODELS_FALLBACK = [
    {
      id: 'gpt-image-2.6-flare',
      name: 'GPT-Image 2.6 Flare',
      tag: '超快极速',
      price: 0.05,
      vipPrice: 0.045,
      enabled: true,
      singleNOnly: true,
      unit: '张',
      desc: '极速出图引擎，细节与色彩较 2.5 系列进一步升级',
      resolutions: IMAGE_RESOLUTIONS_5
    },
    {
      id: 'gpt-image-2.6-sunburst',
      name: 'GPT-Image 2.6 Sunburst',
      tag: '细腻逼真',
      price: 0.10,
      vipPrice: 0.09,
      enabled: true,
      singleNOnly: true,
      unit: '张',
      desc: '高画质光影渲染，画质与指令遵循较 2.5 系列进一步升级',
      resolutions: IMAGE_RESOLUTIONS_5
    },
    {
      id: 'grok-imagine-image-2.0',
      name: 'Grok Imagine 2.0 旗舰',
      tag: '创意先锋',
      price: 0.50,
      vipPrice: 0.45,
      enabled: true,
      singleNOnly: true,
      unit: '张',
      desc: '具备顶级发散想象力与自然构图，色彩浓郁张力十足',
      resolutions: IMAGE_RESOLUTIONS_5
    },
    {
      id: 'sensenova-u1.6-lite',
      name: 'SenseNova U1.6 Lite',
      tag: '限免',
      price: 0.00,
      vipPrice: 0.00,
      enabled: true,
      singleNOnly: true,
      unit: '张',
      desc: '图片创作模型，支持文字排版与自修正，限时免费体验',
      resolutions: IMAGE_RESOLUTIONS_5
    },
    {
      id: 'nano-banana-2.1',
      name: 'Nano Banana 2.1',
      tag: '谷歌出图',
      price: 0.03,
      vipPrice: 0.027,
      enabled: true,
      singleNOnly: true,
      unit: '张',
      desc: '提示词理解与文字渲染出色，细节丰富光影自然，支持文生图与带图编辑，五种画幅三档分辨率',
      resolutions: IMAGE_RESOLUTIONS_5
    },
    {
      id: 'nano-banana-3',
      name: 'Nano Banana 3',
      tag: '谷歌出图',
      price: 0.03,
      vipPrice: 0.027,
      enabled: true,
      singleNOnly: true,
      unit: '张',
      desc: 'Nano Banana 3 是 Google 新一代图像创作模型。相比上一代，提示词理解更准确、文字渲染更清晰，画面细节丰富、光影自然，色彩与构图更稳定；支持文生图与带参考图的编辑，原生 1K/2K 输出并可放大至 4K，提供多种画幅比例与三档思考强度，便于在速度与精度间取舍。适合带文字的视觉设计、海报插画、电商主图与需要精细修图的创作工作。',
      resolutions: IMAGE_RESOLUTIONS_5
    }
  ];

  const BASE_VIDEO_MODELS_FALLBACK = [
    {
      id: 'MiniMax-H3',
      name: 'MiniMax H3',
      tag: '电影感',
      pricePerSecond: 0.12,
      vipPricePerSecond: 0.108,
      priceText: '原¥0.12/秒起 (768P；2K ¥0.20/秒)',
      vipPriceText: '会员 ¥0.108/秒起 (768P；2K ¥0.18/秒)',
      unit: '秒',
      durations: [
        { val: 4, label: '4 秒', tag: '轻量' },
        { val: 5, label: '5 秒', tag: '标配' },
        { val: 6, label: '6 秒', tag: '延展' },
        { val: 10, label: '10 秒', tag: '长片' },
        { val: 15, label: '15 秒', tag: '旗舰' }
      ],
      desc: '电影级光影，默认 768P；选 2K 尺寸即出 2K 超清（¥0.20/秒，会员 ¥0.18/秒）。原生支持 4~15 秒生成时长，支持首尾帧或最多 9 张全能多图参考驱动动态',
      resolutions: [
        { label: '720P 横屏', icon: 'ratio16_9', val: '1280x720' },
        { label: '720P 竖屏', icon: 'ratio9_16', val: '720x1280' },
        { label: '2K 横屏', icon: 'ratio16_9', val: '2560x1440' },
        { label: '2K 竖屏', icon: 'ratio9_16', val: '1440x2560' }
      ]
    },
    {
      id: 'Kling-V3',
      name: 'Kling V3',
      tag: '可灵',
      pricePerSecond: 0.12,
      vipPricePerSecond: 0.108,
      priceText: '原¥0.12/秒起 (768P；2K ¥0.20/秒)',
      vipPriceText: '会员 ¥0.108/秒起 (768P；2K ¥0.18/秒)',
      unit: '秒',
      durations: [
        { val: 5, label: '5 秒', tag: '标配' },
        { val: 6, label: '6 秒', tag: '延展' },
        { val: 10, label: '10 秒', tag: '长片' },
        { val: 15, label: '15 秒', tag: '旗舰' }
      ],
      desc: '默认 768P；按 size 短边选择档位（≤832 为 768P，更大为 2K），未传 size 默认 768P。支持文生/首帧图生视频、尾帧与参考图，整数秒时长',
      resolutions: [
        { label: '768P 横屏', icon: 'ratio16_9', val: '1280x720' },
        { label: '768P 竖屏', icon: 'ratio9_16', val: '720x1280' },
        { label: '2K 横屏', icon: 'ratio16_9', val: '2560x1440' },
        { label: '2K 竖屏', icon: 'ratio9_16', val: '1440x2560' }
      ]
    },
    {
      id: 'grok-imagine-video-1.5',
      name: 'Grok Imagine 视频旗舰',
      tag: '物理连贯',
      pricePerSecond: 0.20,
      vipPricePerSecond: 0.18,
      priceText: '原¥0.20/秒 (5秒基准 ¥1.00)',
      vipPriceText: '会员 ¥0.18/秒 (5秒基准 ¥0.90)',
      unit: '秒',
      durations: [
        { val: 5, label: '5 秒', tag: '标配' },
        { val: 10, label: '10 秒', tag: '长片' }
      ],
      desc: '顶尖自然光影渲染与物理一致性模拟，运镜张力十足',
      resolutions: [
        { label: '720P 横屏', icon: 'ratio16_9', val: '1280x720' },
        { label: '720P 竖屏', icon: 'ratio9_16', val: '720x1280' }
      ]
    },
    {
      id: 'omni-1.2-flash',
      name: 'Omni 1.2 Flash',
      tag: '原生音频',
      pricePerSecond: 0.08,
      vipPricePerSecond: 0.072,
      priceText: '原¥0.08/秒 (5秒基准 ¥0.40)',
      vipPriceText: '会员 ¥0.072/秒 (5秒基准 ¥0.36)',
      unit: '秒',
      durations: [
        { val: 3, label: '3 秒', tag: '轻量' },
        { val: 4, label: '4 秒', tag: '标准' },
        { val: 5, label: '5 秒', tag: '标配' },
        { val: 6, label: '6 秒', tag: '延展' },
        { val: 7, label: '7 秒', tag: '延展' },
        { val: 8, label: '8 秒', tag: '长片' },
        { val: 9, label: '9 秒', tag: '长片' },
        { val: 10, label: '10 秒', tag: '长片' },
        { val: 11, label: '11 秒', tag: '进阶' },
        { val: 12, label: '12 秒', tag: '进阶' },
        { val: 13, label: '13 秒', tag: '进阶' },
        { val: 14, label: '14 秒', tag: '进阶' },
        { val: 15, label: '15 秒', tag: '旗舰' }
      ],
      desc: '原生带音频，运动连贯自然、镜头语言丰富，3~15 秒任意时长，横竖双画幅，支持参考图',
      resolutions: [
        { label: '720P 横屏', icon: 'ratio16_9', val: '1280x720' },
        { label: '720P 竖屏', icon: 'ratio9_16', val: '720x1280' }
      ]
    },
    {
      id: 'seedance-2.5',
      name: 'Seedance 2.5',
      tag: '电影感',
      pricePerSecond: 0.45,
      vipPricePerSecond: 0.405,
      priceText: '原¥0.45/秒',
      vipPriceText: '会员 ¥0.405/秒',
      unit: '秒',
      durations: [5, 6, 8, 10, 12, 15, 16, 20, 25, 30].map(v => ({ val: v, label: `${v} 秒`, tag: v <= 10 ? '标配' : '长片' })),
      desc: '电影感视频生成模型，面向高质量短片与分镜预演场景。支持 5 至 30 秒时长、720p 画质与首尾帧驱动，可结合参考图控制运镜、构图与主体一致性，画面运动连贯、光影层次自然，适合广告分镜、剧情片段、产品演示与动态概念稿制作；对多素材参考与镜头衔接有较好支撑，整体风格可在提示词中细调，便于保持系列素材的一致性。可在较短周期内产出可直接审片或二次编辑的成片素材。',
      resolutions: [
        { label: '720p 横屏', icon: 'ratio16_9', val: '1280x720' },
        { label: '720p 竖屏', icon: 'ratio9_16', val: '720x1280' }
      ]
    },
    {
      id: 'happywan',
      name: 'Happywan',
      tag: '全能画质',
      pricePerSecond: 0.40,
      vipPricePerSecond: 0.36,
      priceText: '原¥0.40/秒起',
      vipPriceText: '会员 ¥0.36/秒起',
      unit: '秒',
      durations: [4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 35, 40, 45].map(v => ({ val: v, label: `${v} 秒`, tag: v <= 10 ? '标配' : (v <= 25 ? '长片' : '旗舰') })),
      desc: '全能画质视频生成模型，面向多规格成片与动态内容批量生产场景。支持 4 至 45 秒时长与 480p、720p、1080p 三档画质，具备首尾帧驱动、参考图控制与音效开关，运动自然、细节完整，适配从社媒短片到宣传片的多种画幅与清晰度需求；适合分镜预演、广告短视频、产品展示与创意概念验证，输出可直接用于后期剪辑与包装。可在同一工作流内按交付规格灵活切换档位。',
      resolutions: [
        { label: '480p 横屏', icon: 'ratio16_9', val: '854x480' },
        { label: '480p 竖屏', icon: 'ratio9_16', val: '480x854' },
        { label: '720p 横屏', icon: 'ratio16_9', val: '1280x720' },
        { label: '720p 竖屏', icon: 'ratio9_16', val: '720x1280' },
        { label: '1080p 横屏', icon: 'ratio16_9', val: '1920x1080' },
        { label: '1080p 竖屏', icon: 'ratio9_16', val: '1080x1920' }
      ]
    }
  ];



  function normalizeImageModel(raw) {
    if (!raw) return null;
    const isSquare = (s) => s.startsWith('1024x1024') || s.startsWith('512x512') || s.startsWith('2048x2048');
    const isHoriz = (s) => s.startsWith('1792') || s.startsWith('1280') || s.startsWith('1536') || s.startsWith('1344x1008');
    let resolutions = [];
    if (Array.isArray(raw.resolutions)) {
      resolutions = raw.resolutions.map(r => {
        if (typeof r === 'string') {
          return {
            label: r,
            icon: isSquare(r) ? 'ratio1_1' : (isHoriz(r) ? 'ratio16_9' : 'ratio9_16'),
            val: r
          };
        }
        return r;
      });
    }
    // 名称 / 标签 / 价格 / 尺寸一律以服务端 manifest 为准；静态改名逻辑已移除，
    // 避免线上改名或调价后客户端仍显示旧值。
    const displayName = raw.name || raw.id;
    return {
      id: raw.id,
      name: displayName,
      tag: raw.badge || raw.tag || '推荐',
      // 服务端未下发价格时保留 null（不再补 0），避免付费模型被误判为限免；展示层对 null 按「价待确认」处理。
      price: raw.price != null ? Number(raw.price) : null,
      vipPrice: raw.vipPrice != null ? Number(raw.vipPrice) : null,
      // enabled 由服务端按分组下发；undefined 视为可用（兼容旧 manifest / 静态兜底）
      enabled: raw.enabled !== false,
      singleNOnly: raw.singleNOnly !== undefined ? Boolean(raw.singleNOnly) : (raw.single_n_only !== undefined ? Boolean(raw.single_n_only) : false),
      unit: '张',
      desc: raw.desc || '',
      resolutions: resolutions.length > 0 ? resolutions : [
        { label: '1:1 正方', icon: 'ratio1_1', val: '1024x1024' },
        { label: '16:9 横屏', icon: 'ratio16_9', val: '1792x1024' },
        { label: '9:16 竖屏', icon: 'ratio9_16', val: '1024x1792' }
      ]
    };
  }

  function normalizeVideoModel(raw) {
    if (!raw) return null;
    // 强制剔除非真实视频生成模型的误配项 (如商汤日日新 4K 动效 / sensenova-6.8-flash / sensenova-6.9-flash)
    if (raw.id === 'sensenova-6.8-flash' || raw.id === 'sensenova-6.9-flash' || (raw.name && raw.name.includes('商汤日日新 4K 动效'))) {
      return null;
    }
    const isHoriz = (s) => s.startsWith('1280') || s.startsWith('1920') || s.startsWith('2560');
    let resolutions = [];
    if (Array.isArray(raw.resolutions)) {
      resolutions = raw.resolutions.map(r => {
        if (typeof r === 'string') {
          return {
            label: r,
            icon: isHoriz(r) ? 'ratio16_9' : 'ratio9_16',
            val: r
          };
        }
        return r;
      });
    }
    let durations = [];
    if (Array.isArray(raw.durations)) {
      durations = raw.durations.map(d => {
        if (typeof d === 'number') {
          return { val: d, label: `${d} 秒`, tag: d <= 5 ? '标配' : (d <= 10 ? '长片' : '旗舰') };
        }
        return d;
      });
    }
    const costSec = raw.pricePerSecond != null ? Number(raw.pricePerSecond) : 0;
    const vipCostSec = raw.vipPricePerSecond != null ? Number(raw.vipPricePerSecond) : 0;
    // 仅清洗历史脏后缀 "(海螺视频)"，名称本身以服务端 manifest 为准
    let displayName = (raw.name || raw.id).replace(/[\(（]海螺视频[\)）]/g, '').trim();
    return {
      id: raw.id,
      name: displayName,
      tag: raw.badge || raw.tag || '推荐',
      enabled: raw.enabled !== false,
      pricePerSecond: costSec,
      vipPricePerSecond: vipCostSec,
      priceText: raw.priceText || (costSec === 0 ? '限免 ¥0.00/秒' : `原¥${costSec.toFixed(2)}/秒`),
      vipPriceText: raw.vipPriceText || (vipCostSec === 0 ? '限免 ¥0.00/秒' : `VIP ¥${vipCostSec.toFixed(2)}/秒`),
      unit: '秒',
      durations: durations.length > 0 ? durations : [{ val: 5, label: '5 秒', tag: '标配' }],
      desc: raw.desc || '',
      resolutions: resolutions.length > 0 ? resolutions : [
        { label: '720P 横屏', icon: 'ratio16_9', val: '1280x720' },
        { label: '720P 竖屏', icon: 'ratio9_16', val: '720x1280' }
      ]
    };
  }

  const WineTokenManifestManager = {
    _listeners: new Set(),
    _data: null,
    _isFetching: false,

    init() {
      let cached = null;
      try {
        if (typeof localStorage !== 'undefined') {
          const raw = localStorage.getItem(MANIFEST_CACHE_KEY);
          if (raw) cached = JSON.parse(raw);
        }
      } catch (_) {}

      if (!cached) {
        try {
          const fs = require('fs');
          const path = require('path');
          const os = require('os');
          const diskFile = path.join(os.homedir(), '.dsh', 'storages', 'winetoken_manifest.json');
          if (fs.existsSync(diskFile)) {
            cached = JSON.parse(fs.readFileSync(diskFile, 'utf8'));
          }
        } catch (_) {}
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
      const filtered = arr.filter(m => m && m.enabled !== false);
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
      const imgIds = new Set((this._data?.imageModels || []).map(m => m.id));
      const vidIds = new Set((this._data?.videoModels || []).map(m => m.id));
      // 服务端旧逻辑会把未登记的生图模型误塞进 chatModels（如 gpt-image-2.6-*），
      // 这里在消费侧剔除，避免 AI 拆镜把它们当对话模型列出。
      return (this.getSnapshot().chatModels || []).filter(
        m => m && m.enabled !== false && !imgIds.has(m.id) && !vidIds.has(m.id)
      );
    },

    getFreeImageModel() {
      const imgs = this.getImageModels();
      // 服务端 manifest 只下发 badge、不下发 price；前端旧逻辑会把缺失 price 补 0，故须先排除被补成 0 的项，再认显式 0 或 tag 含限免。
      const hasRealPrice = m => m && m.price != null;
      const free = imgs.find(m => (hasRealPrice(m) && m.price === 0) || (m && m.tag && String(m.tag).includes('限免')) || (m && m.badge && String(m.badge).includes('限免')));
      if (free) return free.id;
      const lite = imgs.find(m => m && m.id === 'sensenova-u1.6-lite');
      if (lite) return lite.id;
      return imgs[0]?.id || 'sensenova-u1.6-lite';
    },

    subscribe(listener) {
      this._listeners.add(listener);
      return () => this._listeners.delete(listener);
    },

    _notify() {
      const snapshot = this.getSnapshot();
      for (const fn of this._listeners) {
        try { fn(snapshot); } catch (_) {}
      }
    },

    async fetchManifest(force = false) {
      if (this._isFetching) return;
      this._isFetching = true;
      try {
        const key = getKey();
        const headers = key ? { Authorization: 'Bearer ' + key } : {};
        const res = await fetch(BASE_URL + '/api/subscription/models/manifest', {
          headers
        });
        if (res.ok) {
          const json = await res.json();
          if (json && json.ok) {
            const nextImg = (json.imageModels || []).map(normalizeImageModel).filter(Boolean);
            const nextVid = (json.videoModels || []).map(normalizeVideoModel).filter(Boolean);
            const nextChat = Array.isArray(json.chatModels) ? json.chatModels : [];

            if (nextImg.length > 0 || nextVid.length > 0) {
              // 服务端 manifest 是模型清单的唯一真相：名称 / 标签 / 价格 / 尺寸 / 上下线状态
              // 全部以线上为准。enabled===false 表示当前分组不可用，直接过滤，不再用静态兜底
              // 把它并集回来（否则服务端下架的模型会永远残留在下拉里）。
              // 仅当线上完全没有返回该类模型时，才退回静态兜底，保证断网/异常时界面不空。
              const usableImg = nextImg.filter(m => m.enabled !== false);
              const usableVid = nextVid.filter(m => m.enabled !== false);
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
                if (typeof localStorage !== 'undefined') {
                  localStorage.setItem(MANIFEST_CACHE_KEY, JSON.stringify(this._data));
                }
              } catch (_) {}

              try {
                const fs = require('fs');
                const path = require('path');
                const os = require('os');
                const storagesDir = path.join(os.homedir(), '.dsh', 'storages');
                if (!fs.existsSync(storagesDir)) fs.mkdirSync(storagesDir, { recursive: true });
                const diskFile = path.join(storagesDir, 'winetoken_manifest.json');
                fs.writeFileSync(diskFile, JSON.stringify(this._data, null, 2), 'utf8');
              } catch (_) {}

              this._notify();
            }
          }
        }
      } catch (err) {
        // 静默容错，保留现有缓存
      } finally {
        this._isFetching = false;
      }
    }
  };

  WineTokenManifestManager.init();
  if (typeof window !== 'undefined') {
    window.WineTokenManifestManager = WineTokenManifestManager;
  }

  const initialKey = getKey();
  const initialCache = initialKey ? loadBillingCache() : null;

  let billingState = initialCache ? {
    balanceText: initialCache.balanceText || '余额 --',
    usedText: initialCache.usedText || '已用 ¥0.00',
    pillText: initialCache.pillText || initialCache.balanceText || '余额 --',
    hasSubscription: Boolean(initialCache.hasSubscription),
    isSuper: Boolean(initialCache.isSuper),
    userGroup: initialCache.userGroup || '',
    walletBalanceCNY: Number(initialCache.walletBalanceCNY || 0),
    totalUsedCNY: Number(initialCache.totalUsedCNY || 0),
    subRemainAmountCNY: Number(initialCache.subRemainAmountCNY || 0),
    subAmountTotalCNY: Number(initialCache.subAmountTotalCNY || 0),
    subAmountUsedCNY: Number(initialCache.subAmountUsedCNY || 0),
    subUsedPercent: Number(initialCache.subUsedPercent || 0),
    remainDays: Number(initialCache.remainDays || 0),
    subPlanTitle: initialCache.subPlanTitle || '',
    subGroup: initialCache.subGroup || '',
    subEndTime: Number(initialCache.subEndTime || 0),
    tooltip: initialCache.tooltip || 'WineToken 账户管理',
    isFetching: false,
    isCached: true
  } : {
    balanceText: initialKey ? '余额 --' : '未配置 Key',
    usedText: initialKey ? '已用 ¥0.00' : '点击配置',
    pillText: initialKey ? '余额 --' : '未配置 Key',
    hasSubscription: false,
    isSuper: false,
    userGroup: '',
    walletBalanceCNY: 0,
    totalUsedCNY: 0,
    subRemainAmountCNY: 0,
    subAmountTotalCNY: 0,
    subAmountUsedCNY: 0,
    subUsedPercent: 0,
    remainDays: 0,
    subPlanTitle: '',
    subGroup: '',
    subEndTime: 0,
    tooltip: initialKey ? '点击管理 WineToken 账户与密钥' : '未配置 API Key，点击快速填入',
    isFetching: false,
    isCached: false
  };

  const listeners = new Set();
  function notify() {
    for (const fn of listeners) {
      try { fn({ ...billingState }); } catch (_) {}
    }
  }

  async function updateBilling() {
    const key = getKey();
    if (!key) {
      billingState.balanceText = '未配置 Key';
      billingState.usedText = '点击配置';
      billingState.pillText = '未配置 Key';
      billingState.hasSubscription = false;
      billingState.isSuper = false;
      billingState.userGroup = '';
      billingState.walletBalanceCNY = 0;
      billingState.totalUsedCNY = 0;
      billingState.subRemainAmountCNY = 0;
      billingState.subAmountTotalCNY = 0;
      billingState.subAmountUsedCNY = 0;
      billingState.subUsedPercent = 0;
      billingState.remainDays = 0;
      billingState.subPlanTitle = '';
      billingState.subGroup = '';
      billingState.subEndTime = 0;
      billingState.tooltip = '未配置 API Key，点击快速填入';
      billingState.isFetching = false;
      notify();
      return;
    }
    if (billingState.isFetching) return;
    billingState.isFetching = true;

    // 异步同步拉取最新模型清单 (SWR 增量热更新)
    try {
      WineTokenManifestManager.fetchManifest();
    } catch (_) {}

    try {
      const headers = { Authorization: 'Bearer ' + key };

      // 1. 优先获取最新轻量只读双账轨订阅与钱包状态接口 (Tokyo VPS 网关直供)
      let subStatusData = null;
      try {
        const subStatusRes = await fetch(BASE_URL + '/api/subscription/status', { headers });
        if (subStatusRes.ok) {
          subStatusData = await subStatusRes.json();
        }
      } catch (_) {}

      // 2. 获取当月财务审计总流水 (100% 独立账本事实，不受套餐已用影响)
      let usageData = null;
      try {
        const now = new Date();
        const firstDay = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0];
        const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split('T')[0];
        const usageRes = await fetch(BASE_URL + '/dashboard/billing/usage?start_date=' + firstDay + '&end_date=' + lastDay, { headers });
        if (usageRes.ok) {
          usageData = await usageRes.json();
        }
      } catch (_) {}

      if (subStatusData && subStatusData.ok) {
        // === 命中高精度双账轨数据源 (唯一精准真相源，杜绝数据闪烁漂移) ===
        const walletCNY = Number(subStatusData.wallet_balance_cny || 0);
        billingState.walletBalanceCNY = walletCNY;
        const walletBalStr = formatCNY(walletCNY);

        // 真实总累计已用金额 (历史所有调用总消耗，彻底取代单月流水)
        const totalUsedCNY = Number(subStatusData.total_used_cny != null ? subStatusData.total_used_cny : (subStatusData.token_used_cny != null ? subStatusData.token_used_cny : subStatusData.wallet_used_cny || 0));
        billingState.totalUsedCNY = totalUsedCNY;
        billingState.tokenUsedCNY = subStatusData.token_used_cny != null ? Number(subStatusData.token_used_cny) : null;
        const totalUsedCNYStr = formatCNY(totalUsedCNY);
        billingState.usedText = '已用 ¥' + totalUsedCNYStr;

        const uGroup = (subStatusData.user && subStatusData.user.group || '').toLowerCase();
        const tGroup = (subStatusData.token && subStatusData.token.group || '').toLowerCase();
        const sGroup = (subStatusData.subscription && subStatusData.subscription.upgrade_group || '').toLowerCase();
        const isSuper = Boolean(subStatusData.is_super || uGroup === 'super' || tGroup === 'super' || sGroup === 'super');
        billingState.isSuper = isSuper;
        billingState.userGroup = isSuper ? 'super' : (sGroup || uGroup || tGroup || 'default');

        const hasSub = Boolean(subStatusData.subscribed && subStatusData.subscription && !isSuper);
        billingState.hasSubscription = hasSub;

        if (isSuper) {
          // === SUPER 会员专属特权分支 (特权分组，无额度限制，无需展示套餐额度与进度条) ===
          billingState.subPlanTitle = 'SUPER 会员特权';
          billingState.subGroup = 'super';
          billingState.subAmountTotalCNY = 0;
          billingState.subAmountUsedCNY = 0;
          billingState.subRemainAmountCNY = 0;
          billingState.subUsedPercent = 0;
          billingState.remainDays = 0;
          billingState.subEndTime = 0;

          billingState.balanceText = '钱包 ¥' + walletBalStr;
          billingState.pillText = 'SUPER · 钱包 ¥' + walletBalStr;
          billingState.tooltip = `SUPER 会员特权 (9折特惠 · 无限量专属免费模型) · 钱包永久: ¥${walletBalStr} · 总累计调用: ¥${totalUsedCNYStr}`;
        } else if (hasSub) {
          const sub = subStatusData.subscription;
          billingState.subPlanTitle = sub.plan_title || 'VIP 订阅套餐';
          billingState.subGroup = (sub.upgrade_group || 'vip').toLowerCase();
          billingState.subAmountTotalCNY = Number(sub.amount_total_cny || 0);
          billingState.subAmountUsedCNY = Number(sub.amount_used_cny || 0);
          billingState.subRemainAmountCNY = Number(sub.remain_amount_cny || 0);
          billingState.subUsedPercent = Number(sub.used_percent || 0);
          billingState.remainDays = Number(sub.remain_days || 0);
          billingState.subEndTime = Number(sub.end_time || 0);

          const groupLabel = billingState.subGroup === 'svip' ? 'SVIP' : (billingState.subGroup === 'vip' ? 'VIP' : '套餐');
          const subRemStr = formatCNY(billingState.subRemainAmountCNY);

          // 胶囊紧凑文字：清晰呈现套餐限时额度与钱包永久余额
          billingState.pillText = `${groupLabel} ¥${subRemStr} · 钱包 ¥${walletBalStr}`;
          billingState.balanceText = `¥${subRemStr}`;
          billingState.tooltip = `${groupLabel}限时额度: ¥${subRemStr} (已用 ${billingState.subUsedPercent}%, 剩${billingState.remainDays}天) · 钱包永久: ¥${walletBalStr} · 总累计调用: ¥${totalUsedCNYStr}`;
        } else {
          billingState.subPlanTitle = '';
          billingState.subGroup = '';
          billingState.subAmountTotalCNY = 0;
          billingState.subAmountUsedCNY = 0;
          billingState.subRemainAmountCNY = 0;
          billingState.subUsedPercent = 0;
          billingState.remainDays = 0;
          billingState.subEndTime = 0;

          billingState.balanceText = '余额 ¥' + walletBalStr;
          billingState.pillText = '余额 ¥' + walletBalStr;
          billingState.tooltip = '钱包永久余额: ¥' + walletBalStr + ' · 总累计调用: ¥' + totalUsedCNYStr;
        }
        billingState.isCached = false;
      } else {
        // === 容灾 Fallback 逻辑 (兼容旧接口) ===
        let usedCNYNum = 0;
        try {
          const usageRes = await fetch(BASE_URL + '/dashboard/billing/usage', { headers });
          if (usageRes.ok) {
            const usageData = await usageRes.json();
            if (usageData && usageData.total_usage != null) {
              usedCNYNum = Number(usageData.total_usage) / 100;
            }
          }
        } catch (_) {}

        let tokenUsage = null;
        try {
          const usageTokenRes = await fetch(BASE_URL + '/api/usage/token/', { headers });
          if (usageTokenRes.ok) tokenUsage = await usageTokenRes.json();
        } catch (_) {}

        let subData = null;
        try {
          const subRes = await fetch(BASE_URL + '/dashboard/billing/subscription', { headers });
          if (subRes.ok) subData = await subRes.json();
        } catch (_) {}

        let balCNY = null;
        if (tokenUsage?.data?.user_quota?.total_available != null) {
          balCNY = tokenUsage.data.user_quota.total_available / 500000;
        } else if (tokenUsage?.data?.unlimited_quota === false && tokenUsage?.data?.total_available != null) {
          balCNY = tokenUsage.data.total_available / 500000;
        } else if (subData?.hard_limit_usd && subData.hard_limit_usd < 100000000) {
          balCNY = Math.max(0, subData.hard_limit_usd - usedCNYNum);
        }

        let fallbackTotalUsed = usedCNYNum;
        if (tokenUsage?.data?.total_used != null) {
          fallbackTotalUsed = tokenUsage.data.total_used / 500000;
        } else if (tokenUsage?.data?.user_quota?.total_used != null) {
          fallbackTotalUsed = tokenUsage.data.user_quota.total_used / 500000;
        }
        billingState.totalUsedCNY = fallbackTotalUsed;
        const totalUsedCNYStr = formatCNY(fallbackTotalUsed);
        billingState.usedText = '已用 ¥' + totalUsedCNYStr;

        if (balCNY != null) {
          billingState.walletBalanceCNY = balCNY;
          const balStr = formatCNY(balCNY);
          billingState.balanceText = '余额 ¥' + balStr;
          billingState.pillText = '余额 ¥' + balStr;
          billingState.tooltip = '当前余额: ¥' + balStr + ' · 总累计调用: ¥' + totalUsedCNYStr;
          billingState.isCached = false;
        } else if (billingState.walletBalanceCNY > 0) {
          // 网络抖动时坚决保留缓存数值，绝不清空为 "--"
          billingState.tooltip = '当前余额: ¥' + formatCNY(billingState.walletBalanceCNY) + ' (缓存) · 总累计调用: ¥' + totalUsedCNYStr;
        } else {
          billingState.balanceText = '余额 --';
          billingState.pillText = '余额 --';
          billingState.tooltip = 'WineToken AI 网关 · 总累计调用: ¥' + totalUsedCNYStr;
        }

        const nowSec = Date.now() / 1000;
        const hardLimit = subData?.hard_limit_usd || 0;
        const hasSub = subData?.access_until && subData.access_until > nowSec && hardLimit < 100000000;
        billingState.hasSubscription = Boolean(hasSub);

        if (hasSub) {
          let pct = 0;
          if (tokenUsage?.data?.total_granted && tokenUsage.data.total_granted > 0) {
            const tokenUsed = Math.max(0, tokenUsage.data.total_used || 0);
            pct = Math.min(100, Math.max(0, Math.round((tokenUsed / tokenUsage.data.total_granted) * 100)));
          } else if (hardLimit > 0) {
            pct = Math.min(100, Math.max(0, Math.round((usedCNYNum / hardLimit) * 100)));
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
      console.warn('[WineToken Client] Billing update failed:', e);
    } finally {
      billingState.isFetching = false;
      notify();
    }
  }

  // 初始化定时轮询 (合理设为 120 秒，避免频繁请求触发限流)
  updateBilling();
  const billingTimer = setInterval(updateBilling, 120000);
  if (billingTimer && typeof billingTimer.unref === 'function') {
    billingTimer.unref();
  }

  // 窗口聚焦时按需刷新
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('focus', () => {
      updateBilling();
    });
  }

  // 注入轻量旋转动画
  if (typeof document !== 'undefined') {
    try {
      if (!document.getElementById('winetoken-studio-keyframes')) {
        const styleEl = document.createElement('style');
        styleEl.id = 'winetoken-studio-keyframes';
        styleEl.textContent = '@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }';
        document.head.appendChild(styleEl);
      }
    } catch (_) {}
  }

  // v2.5.42 A：健壮 ModuleLoader 注册 —— loader 迟早会到就补注册（setter 陷阱 + 有界重试双保险），
  // 幂等闸杜绝双注册；只读状态标记供真机验收；超时只告警，绝不自动 reload。
  // 历史缺陷：原 `if (window.__ModuleLoader__)` 守卫在冷启动 loader 未就绪时静默跳过且无重试。
  var __wtModuleRegistered = false;
  var __wtStateKey = '__WINETOKEN_CLIENT_MODULE_STATE__';
  var __wtLoaderKey = '__ModuleLoader__';
  var __wtMarkState = function (state) {
    try { if (typeof window !== 'undefined') window[__wtStateKey] = state; } catch (_) {}
  };
  function __wtDoRegister(loader) {
    if (__wtModuleRegistered) return;
    if (!loader || typeof loader.load !== 'function') return;
    // Phase A：0.3.x 的 load() 可能返回 Promise；同步抛错/异步拒绝都不能让插件静默阵亡。
    try {
    const __wtLoadResult = loader.load({
      id: '@winetoken/dsh-plugin-winetoken',
      factory(require) {
        if (typeof globalThis !== 'undefined' && globalThis && typeof require === 'function') {
          globalThis.__WINETOKEN_HOST_REQUIRE__ = require;
        }
        const React = require('react');
        const h = React.createElement;
        let ReactDOM = null;
        try { ReactDOM = require('react-dom'); } catch (_) {}

        // v2.5.18 第三部分（路线 D）：把工作 require 注入 sibling 加载，必须在任何组件定义消费绑定之前
        ensureSiblingModules(require);

        // 全局主题设计 Tokens (方案 C：全链路黑白双模式自适应)
        const THEME_DARK = {
          isDark: true,
          bgMain: '#0d0d0f',
          bgHeader: '#121215',
          bgSidebar: '#131316',
          bgCard: '#18181c',
          bgCardSubtle: 'rgba(255, 255, 255, 0.03)',
          bgInput: '#1b1b1f',
          bgStage: '#0d0d0f', // 展台深色基底
          borderSubtle: 'rgba(255, 255, 255, 0.07)',
          borderStrong: 'rgba(255, 255, 255, 0.12)',
          textPrimary: '#ffffff',
          textSecondary: '#a1a1aa',
          textMuted: '#71717a',
          textPlaceholder: 'rgba(255, 255, 255, 0.35)',
          btnPrimaryBg: '#ffffff',
          btnPrimaryText: '#000000',
          btnDisabledBg: '#27272a',
          btnDisabledText: '#71717a',
          chipActiveBg: '#27272a',
          chipActiveText: '#ffffff',
          chipNormalBg: 'rgba(255, 255, 255, 0.03)',
          chipNormalBorder: 'rgba(255, 255, 255, 0.07)',
          chipNormalText: '#a1a1aa',
          popoverBg: '#121215',
          popoverBorder: 'rgba(255, 255, 255, 0.12)',
          popoverShadow: '0 16px 40px rgba(0, 0, 0, 0.75), 0 0 1px rgba(255, 255, 255, 0.2)',
          popoverInputBg: 'rgba(0, 0, 0, 0.4)',
          popoverCodeBg: 'rgba(0, 0, 0, 0.25)',
          floatingBarBg: 'rgba(24, 24, 27, 0.92)',
          floatingBarBorder: 'rgba(255, 255, 255, 0.12)',
          imgBorder: 'rgba(255, 255, 255, 0.1)',
          imgSelectedBorder: '#ffffff',
          emptyBoxBg: 'rgba(255, 255, 255, 0.03)',
          emptyBoxBorder: 'rgba(255, 255, 255, 0.06)'
        };

        const THEME_LIGHT = {
          isDark: false,
          bgMain: '#f9fafb',
          bgHeader: '#ffffff',
          bgSidebar: '#ffffff',
          bgCard: '#f3f4f6',
          bgCardSubtle: 'rgba(0, 0, 0, 0.02)',
          bgInput: '#ffffff',
          bgStage: '#f3f4f6', // 方案 C：展台同步自适应为现代高雅浅灰展台
          borderSubtle: 'rgba(0, 0, 0, 0.08)',
          borderStrong: 'rgba(0, 0, 0, 0.15)',
          textPrimary: '#111827',
          textSecondary: '#4b5563',
          textMuted: '#9ca3af',
          textPlaceholder: 'rgba(0, 0, 0, 0.35)',
          btnPrimaryBg: '#111827',
          btnPrimaryText: '#ffffff',
          btnDisabledBg: '#e5e7eb',
          btnDisabledText: '#9ca3af',
          chipActiveBg: '#ffffff',
          chipActiveText: '#111827',
          chipNormalBg: 'rgba(0, 0, 0, 0.03)',
          chipNormalBorder: 'rgba(0, 0, 0, 0.08)',
          chipNormalText: '#4b5563',
          popoverBg: '#ffffff',
          popoverBorder: 'rgba(0, 0, 0, 0.12)',
          popoverShadow: '0 16px 36px rgba(0, 0, 0, 0.14), 0 1px 4px rgba(0, 0, 0, 0.06)',
          popoverInputBg: '#f9fafb',
          popoverCodeBg: 'rgba(0, 0, 0, 0.04)',
          floatingBarBg: 'rgba(255, 255, 255, 0.94)',
          floatingBarBorder: 'rgba(0, 0, 0, 0.12)',
          imgBorder: 'rgba(0, 0, 0, 0.12)',
          imgSelectedBorder: '#111827',
          emptyBoxBg: 'rgba(0, 0, 0, 0.03)',
          emptyBoxBorder: 'rgba(0, 0, 0, 0.08)'
        };

        // 响应式黑白主题感知 Hook
        function useTheme() {
          const [isDark, setIsDark] = React.useState(() => {
            if (typeof document === 'undefined') return true;
            const cls = (document.documentElement.className || '') + ' ' + (document.body?.className || '');
            if (cls.includes('light') || cls.includes('vscode-light')) return false;
            if (cls.includes('dark') || cls.includes('vscode-dark')) return true;
            const docTheme = document.documentElement.getAttribute('data-theme');
            if (docTheme === 'light') return false;
            if (docTheme === 'dark') return true;
            if (typeof window !== 'undefined' && window.matchMedia) {
              return window.matchMedia('(prefers-color-scheme: dark)').matches;
            }
            return true;
          });

          React.useEffect(() => {
            if (typeof document === 'undefined') return;

            const checkTheme = () => {
              const cls = (document.documentElement.className || '') + ' ' + (document.body?.className || '');
              let dark = true;
              if (cls.includes('light') || cls.includes('vscode-light')) dark = false;
              else if (cls.includes('dark') || cls.includes('vscode-dark')) dark = true;
              else {
                const docTheme = document.documentElement.getAttribute('data-theme');
                if (docTheme === 'light') dark = false;
                else if (docTheme === 'dark') dark = true;
                else if (typeof window !== 'undefined' && window.matchMedia) {
                  dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
                }
              }
              setIsDark(dark);
            };

            const observer = new MutationObserver(checkTheme);
            observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
            if (document.body) {
              observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme'] });
            }

            let mediaQuery = null;
            if (typeof window !== 'undefined' && window.matchMedia) {
              mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
              try { mediaQuery.addEventListener('change', checkTheme); } catch (_) {
                try { mediaQuery.addListener(checkTheme); } catch (_) {}
              }
            }

            return () => {
              observer.disconnect();
              if (mediaQuery) {
                try { mediaQuery.removeEventListener('change', checkTheme); } catch (_) {
                  try { mediaQuery.removeListener(checkTheme); } catch (_) {}
                }
              }
            };
          }, []);

          return isDark ? THEME_DARK : THEME_LIGHT;
        }

        // 窄屏/移动端感知 Hook：≤640px 视口视为手机布局（matchMedia 监听，旋转/分屏实时响应）
        function useNarrowViewport(breakpoint = 640) {
          const query = (typeof window !== 'undefined' && window.matchMedia)
            ? window.matchMedia('(max-width: ' + breakpoint + 'px)')
            : null;
          const [isNarrow, setIsNarrow] = React.useState(() => (query ? query.matches : false));
          React.useEffect(() => {
            if (!query) return undefined;
            const onChange = (e) => setIsNarrow(e.matches);
            try { query.addEventListener('change', onChange); } catch (_) {
              try { query.addListener(onChange); } catch (_) {}
            }
            setIsNarrow(query.matches);
            return () => {
              try { query.removeEventListener('change', onChange); } catch (_) {
                try { query.removeListener(onChange); } catch (_) {}
              }
            };
          }, [query]);
          return isNarrow;
        }

        // 极简现代单色 SVG 图标集 (彻底去表情，全量采用 16px/18px 矢量)
        function Icon({ name, size = 16, style = {} }) {
          const icons = {
            palette: [
              h('circle', { key: 'c1', cx: '13.5', cy: '6.5', r: '.5', fill: 'currentColor' }),
              h('circle', { key: 'c2', cx: '17.5', cy: '10.5', r: '.5', fill: 'currentColor' }),
              h('circle', { key: 'c3', cx: '8.5', cy: '7.5', r: '.5', fill: 'currentColor' }),
              h('circle', { key: 'c4', cx: '6.5', cy: '12.5', r: '.5', fill: 'currentColor' }),
              h('path', { key: 'p1', d: 'M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z' })
            ],
            camera: [
              h('path', { key: 'p1', d: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z' }),
              h('circle', { key: 'c1', cx: '12', cy: '13', r: '4' })
            ],
            video: [
              h('polygon', { key: 'pl', points: '23 7 16 12 23 17 23 7' }),
              h('rect', { key: 'rc', x: '1', y: '5', width: '15', height: '14', rx: '2', ry: '2' })
            ],
            sparkles: [
              h('path', { key: 'p1', d: 'm12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z' })
            ],
            arrowLeft: [
              h('line', { key: 'l1', x1: '19', x2: '5', y1: '12', y2: '12' }),
              h('polyline', { key: 'pl', points: '12 19 5 12 12 5' })
            ],
            arrowUp: [
              h('line', { key: 'l1', x1: '12', x2: '12', y1: '19', y2: '5' }),
              h('polyline', { key: 'pl', points: '5 12 12 5 19 12' })
            ],
            arrowDown: [
              h('line', { key: 'l1', x1: '12', x2: '12', y1: '5', y2: '19' }),
              h('polyline', { key: 'pl', points: '19 12 12 19 5 12' })
            ],
            download: [
              h('path', { key: 'p1', d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }),
              h('polyline', { key: 'pl', points: '7 10 12 15 17 10' }),
              h('line', { key: 'l1', x1: '12', x2: '12', y1: '15', y2: '3' })
            ],
            copy: [
              h('rect', { key: 'r1', width: '13', height: '13', x: '9', y: '9', rx: '2', ry: '2' }),
              h('path', { key: 'p1', d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' })
            ],
            refresh: [
              h('path', { key: 'p1', d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8' }),
              h('path', { key: 'p2', d: 'M21 3v5h-5' }),
              h('path', { key: 'p3', d: 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16' }),
              h('path', { key: 'p4', d: 'M8 16H3v5' })
            ],
            trash: [
              h('path', { key: 'p1', d: 'M3 6h18' }),
              h('path', { key: 'p2', d: 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6' }),
              h('path', { key: 'p3', d: 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2' })
            ],
            check: [
              h('polyline', { key: 'pl', points: '20 6 9 17 4 12' })
            ],
            ratio1_1: [
              h('rect', { key: 'r1', x: '4', y: '4', width: '16', height: '16', rx: '2' })
            ],
            ratio16_9: [
              h('rect', { key: 'r1', x: '2', y: '6', width: '20', height: '12', rx: '2' })
            ],
            ratio9_16: [
              h('rect', { key: 'r1', x: '6', y: '2', width: '12', height: '20', rx: '2' })
            ],
            wallet: [
              h('path', { key: 'p1', d: 'M21 12V7H5a2 2 0 0 1 0-4h14v4' }),
              h('path', { key: 'p2', d: 'M3 5v14a2 2 0 0 0 2 2h16v-5' }),
              h('path', { key: 'p3', d: 'M18 12a2 2 0 0 0 0 4h4v-4Z' })
            ],
            imageEmpty: [
              h('rect', { key: 'r1', width: '18', height: '18', x: '3', y: '3', rx: '2', ry: '2' }),
              h('circle', { key: 'c1', cx: '9', cy: '9', r: '2' }),
              h('path', { key: 'p1', d: 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21' })
            ],
            upload: [
              h('path', { key: 'p1', d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }),
              h('polyline', { key: 'pl', points: '17 8 12 3 7 8' }),
              h('line', { key: 'l1', x1: '12', x2: '12', y1: '3', y2: '15' })
            ],
            close: [
              h('line', { key: 'l1', x1: '18', x2: '6', y1: '6', y2: '18' }),
              h('line', { key: 'l2', x1: '6', x2: '18', y1: '6', y2: '18' })
            ],
            spinner: [
              h('path', { key: 'p1', d: 'M21 12a9 9 0 1 1-6.219-8.56' })
            ],
            keyIcon: [
              h('circle', { key: 'c', cx: '7.5', cy: '15.5', r: '5.5' }),
              h('path', { key: 'p1', d: 'm21 2-9.6 9.6' }),
              h('path', { key: 'p2', d: 'm15.5 7.5 3 3L22 7l-2-2' })
            ],
            crown: [
              h('path', { key: 'p1', d: 'M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.768a1 1 0 0 1-.965.713H5.818a1 1 0 0 1-.965-.713L2.019 6.019a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z' })
            ],
            messageSquare: [
              h('path', { key: 'p1', d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' })
            ],
            plus: [
              h('line', { key: 'l1', x1: '12', y1: '5', x2: '12', y2: '19' }),
              h('line', { key: 'l2', x1: '5', y1: '12', x2: '19', y2: '12' })
            ],
            grip: [
              h('circle', { key: 'c1', cx: '9', cy: '12', r: '1' }),
              h('circle', { key: 'c2', cx: '9', cy: '5', r: '1' }),
              h('circle', { key: 'c3', cx: '9', cy: '19', r: '1' }),
              h('circle', { key: 'c4', cx: '15', cy: '12', r: '1' }),
              h('circle', { key: 'c5', cx: '15', cy: '5', r: '1' }),
              h('circle', { key: 'c6', cx: '15', cy: '19', r: '1' })
            ],
            tag: [
              h('path', { key: 'p1', d: 'M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z' }),
              h('line', { key: 'l1', x1: '7', y1: '7', x2: '7.01', y2: '7' })
            ],
            edit: [
              h('path', { key: 'p1', d: 'M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7' }),
              h('path', { key: 'p2', d: 'M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z' })
            ],
            externalLink: [
              h('path', { key: 'p1', d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }),
              h('polyline', { key: 'pl', points: '15 3 21 3 21 9' }),
              h('line', { key: 'l1', x1: '10', y1: '14', x2: '21', y2: '3' })
            ],
            clock: [
              h('circle', { key: 'c1', cx: '12', cy: '12', r: '10' }),
              h('polyline', { key: 'p1', points: '12 6 12 12 16 14' })
            ],
            barChart: [
              h('line', { key: 'l1', x1: '12', x2: '12', y1: '20', y2: '10' }),
              h('line', { key: 'l2', x1: '18', x2: '18', y1: '20', y2: '4' }),
              h('line', { key: 'l3', x1: '6', x2: '6', y1: '20', y2: '16' })
            ],
            help: [
              h('circle', { key: 'c', cx: '12', cy: '12', r: '10' }),
              h('path', { key: 'p', d: 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3' }),
              h('line', { key: 'l', x1: '12', y1: '17', x2: '12.01', y2: '17' })
            ],
            canvas: [
              h('rect', { key: 'r', x: '3', y: '3', width: '18', height: '18', rx: '2' }),
              h('path', { key: 'p', d: 'M3 9h18M9 21V9' })
            ],
            user: [
              h('path', { key: 'p1', d: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2' }),
              h('circle', { key: 'c1', cx: '12', cy: '7', r: '4' })
            ],
            link: [
              h('path', { key: 'p1', d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' }),
              h('path', { key: 'p2', d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' })
            ],
            folder: [
              h('path', { key: 'p1', d: 'M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z' })
            ],
            file: [
              h('path', { key: 'p1', d: 'M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z' }),
              h('polyline', { key: 'pl', points: '13 2 13 9 20 9' })
            ]
          };

          return h('svg', {
            width: size,
            height: size,
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 2,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            style: { display: 'inline-block', verticalAlign: 'middle', flexShrink: 0, ...style }
          }, icons[name] || []);
        }

        // 3. 原生账户与密钥管理中心 Popover
        function WineTokenAccountPopover({ onClose, positionTop = false }) {
          const theme = useTheme();
          const isNarrowViewport = useNarrowViewport();
          const [currentKey, setCurrentKey] = React.useState(getKey());
          const [keyInput, setKeyInput] = React.useState('');
          const [showKeyInput, setShowKeyInput] = React.useState(!currentKey);
          const [statusTip, setStatusTip] = React.useState('');
          const [copyTip, setCopyTip] = React.useState(false);
          const [billing, setBilling] = React.useState({ ...billingState });
          const [hostMismatch, setHostMismatch] = React.useState(false);
          const popoverRef = React.useRef(null);

          React.useEffect(() => {
            const listener = (b) => setBilling(b);
            listeners.add(listener);
            return () => listeners.delete(listener);
          }, []);

          // v2.5.42 B：统一刷新「宿主当前使用另一把密钥」提示的入口。
          // 判据为 verifyHostKey 的逐字比对；isAlive 为可选挂载存活判定，卸载后的异步回读不写状态。
          const refreshHostMismatch = async (isAlive) => {
            try {
              const verify = await Promise.resolve(WineTokenCredentialBridge.verifyHostKey());
              if (typeof isAlive === 'function' && !isAlive()) return;
              setHostMismatch(Boolean(verify && verify.status === 'mismatch' && verify.localKey));
            } catch (_) {}
          };

          // v2.5.36：面板打开时校验宿主当前密钥；脱敏时 skip，不误报。
          React.useEffect(() => {
            let alive = true;
            refreshHostMismatch(() => alive);
            return () => { alive = false; };
          }, []);

          React.useEffect(() => {
            function handleKeyDown(e) {
              if (e.key === 'Escape') onClose();
            }
            function handleClickOutside(e) {
              if (popoverRef.current && !popoverRef.current.contains(e.target)) {
                onClose();
              }
            }
            window.addEventListener('keydown', handleKeyDown);
            document.addEventListener('mousedown', handleClickOutside);
            return () => {
              window.removeEventListener('keydown', handleKeyDown);
              document.removeEventListener('mousedown', handleClickOutside);
            };
          }, [onClose]);

          const maskedKey = currentKey
            ? (currentKey.length <= 6
                ? '******'
                : (currentKey.length <= 12
                    ? currentKey.slice(0, 2) + '····' + currentKey.slice(-2)
                    : currentKey.slice(0, 7) + '········' + currentKey.slice(-4)))
            : '未配置';

          const handleCopyKey = () => {
            try {
              if (typeof navigator !== 'undefined' && navigator.clipboard) {
                navigator.clipboard.writeText(currentKey);
                setCopyTip(true);
                setTimeout(() => setCopyTip(false), 1500);
              }
            } catch (_) {}
          };

          const handleSaveKey = async () => {
            const trimmed = keyInput.trim();
            if (!trimmed) {
              setStatusTip('请输入有效的 API Key');
              return;
            }
            const saveRes = await WineTokenCredentialBridge.saveKey(trimmed);
            if (saveRes && saveRes.success === false) {
              // v2.5.41：settings/Node 镜像主通道未确认写入时如实提示；脱敏只在只读展示里出现。
              if (saveRes.hostKeyStillOld) {
                setStatusTip(saveRes.warning || '本地已保存，但宿主配置未确认写入，对话不会切换。\n补救：重载窗口后重试；若仍不生效，请检查宿主凭据 `WINETOKEN_API_KEY`。');
                setTimeout(() => setStatusTip(''), 8000);
                return;
              }
              if (saveRes.status === 'local-only') {
                setStatusTip(saveRes.warning || '本地已保存，宿主配置未确认写入，请重新保存或检查宿主配置。');
                setTimeout(() => setStatusTip(''), 8000);
                return;
              }
              // reason 枚举：settings-rejected / settings-timeout / revision-conflict / readback-mismatch /
              //             no-settings / no-remote-namespace
              setStatusTip(`保存异常: ${saveRes.error || saveRes.reason || '写入失败'}`);
              return;
            }
            setCurrentKey(trimmed);
            setKeyInput('');
            setShowKeyInput(false);
            // v2.5.42 B：saveRes.success 即 writeAuth 逐字回读确认宿主 key 与本次写入一致，
            // 先同步清掉挂载时的旧 mismatch 快照避免闪烁，再异步复核兜底外部 revision 变动。
            setHostMismatch(false);
            refreshHostMismatch();
            setStatusTip('正在连接并同步全局凭据...');
            await updateBilling();
            try {
              WineTokenManifestManager.fetchManifest(true);
            } catch (_) {}
            if (saveRes && saveRes.partial) {
              // 双通道皆不可达：客户端全链路已生效，明示官方对话通道受限，不再误报"保存异常"
              setStatusTip('已保存！绘图 / 视频 / 账单与本地工具已全部生效；官方对话通道暂受桌面端限制 (' + (saveRes.warning || '无法写入系统凭据') + ')');
              setTimeout(() => setStatusTip(''), 6000);
            } else {
              setStatusTip('已保存并同步宿主配置，对话模型与绘图/视频工具已全链路就绪');
              setTimeout(() => setStatusTip(''), 3000);
            }
          };

          const handleResetKey = async () => {
            const clearRes = await WineTokenCredentialBridge.clearKey();
            setCurrentKey(DEFAULT_KEY);
            setKeyInput('');
            setShowKeyInput(true);
            setStatusTip('已清空配置，正在刷新...');
            await updateBilling();
            if (clearRes && clearRes.hostKeyStillThere) {
              // v2.5.35：宿主侧未能清除时必须出声，不再静默吞掉失败。
              setStatusTip(clearRes.warning || '本地已清空，但宿主配置未确认清除。\n补救：重载窗口后重试；若仍不生效，请检查宿主配置 `WINETOKEN_API_KEY`。');
              setTimeout(() => setStatusTip(''), 8000);
              return;
            }
            // v2.5.42 B：清空后按宿主实际状态刷新提示，不沿用写入前的旧快照。
            refreshHostMismatch();
            setStatusTip('已恢复未配置状态！');
            setTimeout(() => setStatusTip(''), 3000);
          };

          // 一键把本地当前 key 同步到宿主（复用 saveKey 的 settings 主通道与如实回读）。
          const handleSyncHost = async () => {
            if (!currentKey) return;
            const saveRes = await WineTokenCredentialBridge.saveKey(currentKey);
            if (saveRes && saveRes.success === false) {
              setStatusTip(saveRes.warning || '同步失败，宿主配置未确认写入，请检查宿主配置 `WINETOKEN_API_KEY`。');
              setTimeout(() => setStatusTip(''), 8000);
              return;
            }
            setHostMismatch(false);
            refreshHostMismatch();
            setStatusTip('已同步到宿主配置。');
            setTimeout(() => setStatusTip(''), 3000);
          };

          // 桌面端：锚定胶囊的绝对定位弹层；窄屏（手机）：切换为视口居中固定面板，杜绝越界出屏
          const popoverBase = {
            background: theme.popoverBg,
            border: `1px solid ${theme.popoverBorder}`,
            borderRadius: '12px',
            boxShadow: theme.popoverShadow,
            padding: '16px',
            zIndex: 999999,
            color: theme.textPrimary,
            fontSize: '12px',
            fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            userSelect: 'none',
            lineHeight: 1.5,
            cursor: 'default'
          };
          const popoverStyle = isNarrowViewport ? {
            ...popoverBase,
            position: 'fixed',
            left: '12px',
            right: '12px',
            top: '50%',
            bottom: 'auto',
            transform: 'translateY(-50%)',
            width: 'auto',
            maxWidth: 'none',
            maxHeight: '76vh',
            overflowY: 'auto',
            borderRadius: '16px',
            padding: '14px'
          } : {
            ...popoverBase,
            position: 'absolute',
            ...(positionTop ? { top: 'calc(100% + 8px)' } : { bottom: 'calc(100% + 10px)' }),
            right: 0,
            width: '320px'
          };

          return h('div', {
            ref: popoverRef,
            style: popoverStyle,
            onClick: (e) => e.stopPropagation()
          }, [
            // 头部
            h('div', {
              style: {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingBottom: '12px',
                borderBottom: `1px solid ${theme.borderSubtle}`,
                marginBottom: '12px'
              }
            }, [
              h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
                h('div', {
                  style: {
                    width: '24px',
                    height: '24px',
                    borderRadius: '6px',
                    background: theme.isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: theme.textPrimary
                  }
                }, h(Icon, { name: 'palette', size: 14 })),
                h('span', { style: { fontWeight: '600', fontSize: '13px', color: theme.textPrimary } }, 'WineToken 账户中心'),
                h('span', {
                  style: {
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    background: '#22c55e',
                    boxShadow: '0 0 6px rgba(34, 197, 94, 0.8)'
                  }
                })
              ]),
              h('button', {
                type: 'button',
                style: {
                  background: 'transparent',
                  border: 'none',
                  color: theme.textMuted,
                  cursor: 'pointer',
                  padding: '4px',
                  display: 'flex',
                  alignItems: 'center'
                },
                onClick: onClose
              }, h(Icon, { name: 'close', size: 14 }))
            ]),

            // 资产与订阅总览卡片 (双账轨清晰分列，纯矢量无Emoji)
            h('div', {
              style: {
                background: theme.bgCardSubtle,
                border: `1px solid ${billing.isSuper ? (theme.isDark ? 'rgba(6, 182, 212, 0.35)' : 'rgba(8, 145, 178, 0.3)') : theme.borderSubtle}`,
                borderRadius: '8px',
                padding: '12px',
                marginBottom: '12px',
                boxShadow: billing.isSuper ? (theme.isDark ? '0 0 16px rgba(6, 182, 212, 0.08)' : '0 0 12px rgba(8, 145, 178, 0.06)') : 'none'
              }
            }, [
              // 分区 1A：若是 SUPER 会员，呈现专属青色特权卡片 (无额度限制，展示无限量免流与9折)
              billing.isSuper ? h('div', {
                style: {
                  marginBottom: '10px'
                }
              }, [
                h('div', {
                  style: {
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginBottom: '8px'
                  }
                }, [
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
                    h(Icon, { name: 'crown', size: 14, style: { color: theme.isDark ? '#06b6d4' : '#0891b2' } }),
                    h('span', {
                      style: {
                        fontSize: '11px',
                        fontWeight: '700',
                        color: theme.isDark ? '#06b6d4' : '#0891b2',
                        letterSpacing: '0.4px'
                      }
                    }, 'SUPER 会员特权'),
                    h('span', {
                      style: {
                        fontSize: '9px',
                        color: theme.isDark ? '#22d3ee' : '#0e7490',
                        background: theme.isDark ? 'rgba(6, 182, 212, 0.15)' : 'rgba(8, 145, 178, 0.1)',
                        border: `1px solid ${theme.isDark ? 'rgba(6, 182, 212, 0.35)' : 'rgba(8, 145, 178, 0.3)'}`,
                        padding: '1px 5px',
                        borderRadius: '3px',
                        fontWeight: '600'
                      }
                    }, '9折特惠')
                  ]),
                  h('div', {
                    style: {
                      fontSize: '10px',
                      color: theme.isDark ? '#06b6d4' : '#0891b2',
                      opacity: 0.9,
                      fontWeight: '500'
                    }
                  }, '专属特权通道')
                ]),
                // SUPER 核心权益展台 (亮眼青色微光卡片)
                h('div', {
                  style: {
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    background: theme.isDark ? 'rgba(6, 182, 212, 0.08)' : 'rgba(8, 145, 178, 0.05)',
                    border: `1px solid ${theme.isDark ? 'rgba(6, 182, 212, 0.22)' : 'rgba(8, 145, 178, 0.18)'}`
                  }
                }, [
                  h('div', {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      fontSize: '11px',
                      fontWeight: '600',
                      color: theme.isDark ? '#22d3ee' : '#0891b2'
                    }
                  }, [
                    h('span', { style: { width: '5px', height: '5px', borderRadius: '50%', background: '#06b6d4', display: 'inline-block' } }),
                    h('span', {}, '无限量专属免费特权模型')
                  ]),
                  h('div', {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      fontSize: '10.5px',
                      color: theme.textSecondary
                    }
                  }, [
                    h('span', { style: { width: '5px', height: '5px', borderRadius: '50%', background: '#06b6d4', opacity: 0.6, display: 'inline-block' } }),
                    h('span', {}, '全平台模型享 9 折特权')
                  ])
                ])
              ]) :
              // 分区 1B：若拥有活跃周期订阅，呈现专属限时额度与到期自动失效说明
              billing.hasSubscription ? h('div', {
                style: {
                  marginBottom: '10px'
                }
              }, [
                h('div', {
                  style: {
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginBottom: '6px'
                  }
                }, [
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
                    h(Icon, { name: 'crown', size: 14, style: { color: theme.isDark ? '#f59e0b' : '#d97706' } }),
                    h('span', {
                      style: {
                        fontSize: '11px',
                        fontWeight: '600',
                        color: theme.isDark ? '#f59e0b' : '#d97706',
                        letterSpacing: '0.2px'
                      }
                    }, (billing.subGroup ? billing.subGroup.toUpperCase() : 'VIP') + ' 会员特权 · 限时额度'),
                    h('span', {
                      style: {
                        fontSize: '9px',
                        color: theme.textMuted,
                        border: `1px solid ${theme.borderSubtle}`,
                        padding: '0 4px',
                        borderRadius: '3px'
                      }
                    }, '优先扣费')
                  ]),
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: theme.textMuted } }, [
                    h(Icon, { name: 'clock', size: 11 }),
                    h('span', {}, billing.remainDays ? `剩余 ${billing.remainDays} 天` : '有效')
                  ])
                ]),
                // 限时额度大数字展示
                h('div', {
                  style: {
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'baseline',
                    marginBottom: '6px'
                  }
                }, [
                  h('div', {
                    style: {
                      fontSize: '20px',
                      fontWeight: '700',
                      color: theme.textPrimary,
                      letterSpacing: '-0.3px'
                    }
                  }, '¥ ' + formatCNY(billing.subRemainAmountCNY)),
                  h('div', {
                    style: {
                      fontSize: '11px',
                      color: theme.textMuted
                    }
                  }, `已用 ¥${formatCNY(billing.subAmountUsedCNY)} / 配额 ¥${formatCNY(billing.subAmountTotalCNY)}`)
                ]),
                // 极简纯单色线条进度条
                h('div', {
                  style: {
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }
                }, [
                  h('div', {
                    style: {
                      flex: 1,
                      height: '5px',
                      borderRadius: '3px',
                      background: theme.isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.08)',
                      overflow: 'hidden'
                    }
                  }, h('div', {
                    style: {
                      width: `${billing.subUsedPercent}%`,
                      height: '100%',
                      background: billing.subUsedPercent >= 90 ? '#ef4444' : (billing.subUsedPercent >= 75 ? '#f59e0b' : (theme.isDark ? '#ffffff' : '#111827')),
                      borderRadius: '3px',
                      transition: 'width 0.3s ease'
                    }
                  })),
                  h('span', {
                    style: {
                      fontSize: '10px',
                      fontFamily: 'monospace',
                      color: theme.textMuted,
                      minWidth: '28px',
                      textAlign: 'right'
                    }
                  }, `${billing.subUsedPercent}%`)
                ])
              ]) : null,

              // 分区 2：钱包永久保底余额
              h('div', {
                style: {
                  paddingTop: (billing.isSuper || billing.hasSubscription) ? '10px' : '0',
                  borderTop: (billing.isSuper || billing.hasSubscription) ? `1px dashed ${theme.borderSubtle}` : 'none',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }
              }, [
                h('div', {}, [
                  h('div', {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      fontSize: '11px',
                      color: theme.textMuted
                    }
                  }, [
                    h(Icon, { name: 'wallet', size: 12, style: { opacity: 0.8 } }),
                    h('span', {}, '钱包永久余额'),
                    h('span', {
                      style: {
                        fontSize: '9px',
                        color: theme.textMuted,
                        border: `1px solid ${theme.borderSubtle}`,
                        padding: '0 4px',
                        borderRadius: '3px'
                      }
                    }, '永不过期')
                  ]),
                  h('div', {
                    style: {
                      fontSize: billing.hasSubscription ? '15px' : '20px',
                      fontWeight: '600',
                      color: theme.textPrimary,
                      marginTop: '3px'
                    }
                  }, '¥ ' + formatCNY(billing.walletBalanceCNY))
                ]),
                h('div', { style: { textAlign: 'right' } }, [
                  h('div', {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'flex-end',
                      gap: '4px',
                      fontSize: '11px',
                      color: theme.textMuted
                    }
                  }, [
                    h(Icon, { name: 'barChart', size: 11, style: { opacity: 0.8 } }),
                    h('span', {}, '总累计调用')
                  ]),
                  h('div', {
                    style: {
                      fontSize: '13px',
                      fontWeight: '500',
                      color: theme.textSecondary,
                      marginTop: '3px'
                    }
                  }, '¥ ' + formatCNY(billing.totalUsedCNY != null ? billing.totalUsedCNY : 0)),
                  billing.tokenUsedCNY != null && billing.tokenUsedCNY !== billing.totalUsedCNY ? h('div', {
                    style: {
                      fontSize: '10px',
                      color: theme.textMuted,
                      opacity: 0.8,
                      marginTop: '2px'
                    }
                  }, `(本Key: ¥${formatCNY(billing.tokenUsedCNY)})`) : null
                ])
              ])
            ]),

            // 服务器入口切换（底部钱包区，与余额同区；仅「主站 www / 大陆」两项，默认 www）
            h('div', {
              style: {
                background: theme.bgCardSubtle,
                border: `1px solid ${theme.borderSubtle}`,
                borderRadius: '8px',
                padding: '10px 12px',
                marginBottom: '12px'
              }
            }, [
              h('div', {
                style: { fontSize: '11px', color: theme.textMuted, marginBottom: '7px' }
              }, '服务器入口'),
              h('div', { style: { display: 'flex', gap: '6px' } },
                Object.keys(BASE_ENTRY_PRESETS).map((key) => {
                  const active = getBaseEntry() === key;
                  return h('button', {
                    type: 'button',
                    key,
                    style: {
                      flex: 1,
                      background: active ? theme.btnPrimaryBg : 'transparent',
                      border: `1px solid ${active ? theme.btnPrimaryBg : theme.borderSubtle}`,
                      borderRadius: '5px',
                      color: active ? theme.btnPrimaryText : theme.textSecondary,
                      fontSize: '11px',
                      fontWeight: active ? '600' : '500',
                      padding: '5px 0',
                      cursor: 'pointer'
                    },
                    onClick: () => {
                      if (active) return;
                      setBaseEntry(key);
                      setStatusTip('已切换至' + BASE_ENTRY_PRESETS[key].label + '入口，正在重连');
                      try { updateBilling(); } catch (_) {}
                      setTimeout(() => setStatusTip(''), 3000);
                    }
                  }, BASE_ENTRY_PRESETS[key].label);
                })
              ),
              h('div', {
                style: { fontSize: '9px', color: theme.textMuted, marginTop: '6px', opacity: 0.8 }
              }, '默认主站 www；切换后清单、模型与网关请求统一走所选入口')
            ]),

            // API 密钥管理卡片
            h('div', {
              style: {
                background: theme.bgCardSubtle,
                border: `1px solid ${theme.borderSubtle}`,
                borderRadius: '8px',
                padding: '12px',
                marginBottom: '12px'
              }
            }, [
              h('div', {
                style: {
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: showKeyInput ? '10px' : '0'
                }
              }, [
                h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
                  h(Icon, { name: 'keyIcon', size: 13, style: { opacity: 0.7 } }),
                  h('span', { style: { fontSize: '11px', color: theme.textMuted } }, 'API 密钥')
                ]),
                !showKeyInput && h('div', { style: { display: 'flex', gap: '8px' } }, [
                  h('button', {
                    type: 'button',
                    style: {
                      background: 'transparent',
                      border: 'none',
                      color: theme.textSecondary,
                      cursor: 'pointer',
                      fontSize: '11px',
                      padding: 0
                    },
                    onClick: handleCopyKey
                  }, copyTip ? '已复制！' : '复制'),
                  h('button', {
                    type: 'button',
                    style: {
                      background: 'transparent',
                      border: 'none',
                      color: theme.textPrimary,
                      cursor: 'pointer',
                      fontSize: '11px',
                      fontWeight: '600',
                      padding: 0
                    },
                    onClick: () => setShowKeyInput(true)
                  }, '更换 Key')
                ])
              ]),

              !showKeyInput ? h('div', {
                style: {
                  marginTop: '6px',
                  fontFamily: 'monospace',
                  fontSize: '11px',
                  color: theme.textSecondary,
                  background: theme.popoverCodeBg,
                  padding: '6px 8px',
                  borderRadius: '4px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }
              }, maskedKey) : h('div', {}, [
                !currentKey && h('div', {
                  style: {
                    fontSize: '11px',
                    color: theme.isDark ? '#38bdf8' : '#0284c7',
                    background: theme.isDark ? 'rgba(56, 189, 248, 0.1)' : 'rgba(2, 132, 199, 0.08)',
                    border: `1px solid ${theme.isDark ? 'rgba(56, 189, 248, 0.2)' : 'rgba(2, 132, 199, 0.2)'}`,
                    padding: '6px 8px',
                    borderRadius: '4px',
                    marginBottom: '8px',
                    lineHeight: 1.4
                  }
                }, '欢迎使用 WineToken！配置 API Key 后，DSH 对话模型与绘图/视频工具将全链路自动同步激活。'),
                h('input', {
                  type: 'text',
                  placeholder: currentKey ? '粘贴新的 sk-... 密钥' : '请粘贴您的 WineToken sk-... 密钥',
                  value: keyInput,
                  onChange: (e) => setKeyInput(e.target.value),
                  style: {
                    width: '100%',
                    boxSizing: 'border-box',
                    background: theme.popoverInputBg,
                    border: `1px solid ${theme.borderStrong}`,
                    borderRadius: '6px',
                    padding: '8px 10px',
                    color: theme.textPrimary,
                    fontSize: '11px',
                    fontFamily: 'monospace',
                    outline: 'none',
                    marginBottom: '8px'
                  }
                }),
                h('div', { style: { display: 'flex', gap: '6px', justifyContent: 'flex-end' } }, [
                  currentKey && h('button', {
                    type: 'button',
                    style: {
                      background: 'transparent',
                      border: `1px solid ${theme.borderSubtle}`,
                      borderRadius: '4px',
                      color: theme.textMuted,
                      fontSize: '11px',
                      padding: '4px 8px',
                      cursor: 'pointer'
                    },
                    onClick: handleResetKey
                  }, '清空凭据'),
                  h('button', {
                    type: 'button',
                    style: {
                      background: 'transparent',
                      border: `1px solid ${theme.borderSubtle}`,
                      borderRadius: '4px',
                      color: theme.textMuted,
                      fontSize: '11px',
                      padding: '4px 8px',
                      cursor: 'pointer'
                    },
                    onClick: () => {
                      if (!currentKey) {
                        onClose();
                      } else {
                        setShowKeyInput(false);
                        setKeyInput('');
                      }
                    }
                  }, '取消'),
                  h('button', {
                    type: 'button',
                    style: {
                      background: theme.btnPrimaryBg,
                      border: 'none',
                      borderRadius: '4px',
                      color: theme.btnPrimaryText,
                      fontWeight: '600',
                      fontSize: '11px',
                      padding: '4px 10px',
                      cursor: 'pointer'
                    },
                    onClick: handleSaveKey
                  }, '保存并连接')
                ])
              ]),

              statusTip && h('div', {
                style: {
                  marginTop: '6px',
                  fontSize: '11px',
                  whiteSpace: 'pre-line',
                  color: statusTip.includes('成功') ? '#22c55e' : '#f59e0b'
                }
              }, statusTip),

              // v2.5.36：面板打开时发现宿主与本地密钥不一致，给一键同步入口。
              hostMismatch && !showKeyInput && h('div', {
                style: {
                  marginTop: '6px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  fontSize: '11px',
                  color: '#f59e0b'
                }
              }, [
                h('span', { key: 'tip' }, '宿主当前使用另一把密钥'),
                h('button', {
                  key: 'sync',
                  type: 'button',
                  style: {
                    background: 'transparent',
                    border: '1px solid #f59e0b',
                    borderRadius: '4px',
                    color: '#f59e0b',
                    fontSize: '11px',
                    padding: '2px 8px',
                    cursor: 'pointer',
                    flexShrink: 0
                  },
                  onClick: handleSyncHost
                }, '同步到宿主')
              ])
            ]),

            // 底部操作区
            h('div', {
              style: {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingTop: '6px'
              }
            }, [
              h('button', {
                type: 'button',
                style: {
                  background: 'transparent',
                  border: 'none',
                  color: theme.textSecondary,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  fontSize: '11px',
                  padding: '4px 0'
                },
                onClick: () => {
                  setStatusTip('正在刷新...');
                  updateBilling().then(() => {
                    setStatusTip('刷新完成！');
                    setTimeout(() => setStatusTip(''), 2000);
                  });
                }
              }, [
                h(Icon, { name: 'refresh', size: 12 }),
                h('span', {}, '立即刷新')
              ]),
              h('button', {
                type: 'button',
                style: {
                  background: 'transparent',
                  border: 'none',
                  color: theme.textPrimary,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '11px',
                  fontWeight: '600',
                  padding: '4px 0'
                },
                onClick: () => {
                  try {
                    if (typeof window !== 'undefined') {
                      window.open('https://www.winetoken.asia', '_blank');
                    }
                  } catch (_) {}
                }
              }, [
                h('span', {}, '前往 Token 控制台'),
                h(Icon, { name: 'externalLink', size: 11 })
              ])
            ])
          ]);
        }

        // 4. 底部状态栏组件 (WineTokenPill)
        function WineTokenPill() {
          const theme = useTheme();
          const [state, setState] = React.useState({ ...billingState });
          const [showPopover, setShowPopover] = React.useState(false);

          // v2.5.54 L3 可信更新：胶囊「新」徽标 + 居中 Modal。状态来自 Node 写入的
          // ~/.dsh/storages/ 文件桥；前端只读 status、写 prefs/command，绝不下载或执行远程代码。
          // v2.5.68：0.3.x 宿主沙箱禁 fs（require('fs') 抛 missed the module table），
          // 文件桥整条失效。检测改双通道：文件桥优先（0.2.x），不可用则渲染端直接 fetch
          // GitHub API（CORS 开放）；「立即更新」命令走 settings.mutate 写
          // providers.winetoken.updateCommand，由宿主 Node 侧 watcher/轮询消费。
          const UPDATE_PREFS_STORAGE_KEY = '__WINETOKEN_UPDATE_PREFS__';
          const readLocalUpdatePrefs = () => {
            try {
              if (typeof localStorage === 'undefined' || !localStorage) return null;
              const raw = localStorage.getItem(UPDATE_PREFS_STORAGE_KEY);
              if (!raw) return null;
              const parsed = JSON.parse(raw);
              return (UpdateClient && typeof UpdateClient.sanitizePrefs === 'function')
                ? UpdateClient.sanitizePrefs(parsed)
                : { ignoredVersion: parsed && parsed.ignoredVersion || null, snoozedUntil: Number(parsed && parsed.snoozedUntil) || 0 };
            } catch (_) { return null; }
          };
          const writeLocalUpdatePrefs = (prefs) => {
            try {
              if (typeof localStorage === 'undefined' || !localStorage) return false;
              const clean = (UpdateClient && typeof UpdateClient.sanitizePrefs === 'function')
                ? UpdateClient.sanitizePrefs(prefs)
                : { ignoredVersion: prefs && prefs.ignoredVersion || null, snoozedUntil: Number(prefs && prefs.snoozedUntil) || 0 };
              localStorage.setItem(UPDATE_PREFS_STORAGE_KEY, JSON.stringify(clean));
              return true;
            } catch (_) { return false; }
          };

          const [updateStatus, setUpdateStatus] = React.useState(null);
          const [webStatus, setWebStatus] = React.useState(null); // fetch 通道的检测结果（0.3.x 兜底）
          const [updatePrefs, setUpdatePrefs] = React.useState(() => readLocalUpdatePrefs() || { ignoredVersion: null, snoozedUntil: 0 });
          const [showUpdateModal, setShowUpdateModal] = React.useState(false);
          const [updatePhase, setUpdatePhase] = React.useState('');
          const [updateFailure, setUpdateFailure] = React.useState('');
          const [updateProgress, setUpdateProgress] = React.useState(null);
          const [updateDone, setUpdateDone] = React.useState(false);
          const [updateChannel, setUpdateChannel] = React.useState(null);
          const [updateSubmitting, setUpdateSubmitting] = React.useState(false);
          const [updateTargetInfo, setUpdateTargetInfo] = React.useState(null);
          const [updateNonce, setUpdateNonce] = React.useState(() => String(Date.now()) + ':' + Math.random().toString(36).slice(2, 10));
          // v2.5.66：新版自动弹窗仅每版本每会话一次（手动关闭/稍后/忽略后本会话不再自动弹，
          // 胶囊「新」徽标仍可随时手动打开）；账户弹窗打开中不抢占。
          const updateAutoShownRef = React.useRef('');

          const updateHostRequire = (mod) => {
            try {
              const req = (typeof globalThis !== 'undefined' && globalThis) ? globalThis.__WINETOKEN_HOST_REQUIRE__ : null;
              if (typeof req === 'function') return req(mod);
            } catch (_) {}
            return null;
          };
          const updateBridgeBase = () => {
            try {
              const osMod = updateHostRequire('os');
              const home = (osMod && typeof osMod.homedir === 'function') ? osMod.homedir() : '';
              if (!home) return '';
              return String(home).replace(/[\\/]+$/, '') + '/.dsh/storages/';
            } catch (_) { return ''; }
          };
          const readUpdateBridge = React.useCallback(() => {
            try {
              const fsMod = updateHostRequire('fs');
              const base = updateBridgeBase();
              if (!fsMod || !base || typeof fsMod.readFileSync !== 'function') {
                const localPrefs = readLocalUpdatePrefs();
                if (localPrefs) setUpdatePrefs(localPrefs);
                return;
              }
              try {
                const st = JSON.parse(fsMod.readFileSync(base + 'winetoken_update_status.json', 'utf8'));
                if (st && typeof st === 'object') setUpdateStatus(st);
              } catch (_) {}
              let loadedPrefs = false;
              try {
                const pr = JSON.parse(fsMod.readFileSync(base + 'winetoken_update_prefs.json', 'utf8'));
                if (pr && typeof pr === 'object') {
                  const clean = (UpdateClient && typeof UpdateClient.sanitizePrefs === 'function')
                    ? UpdateClient.sanitizePrefs(pr)
                    : { ignoredVersion: pr.ignoredVersion || null, snoozedUntil: Number(pr.snoozedUntil) || 0 };
                  setUpdatePrefs(clean);
                  writeLocalUpdatePrefs(clean);
                  loadedPrefs = true;
                }
              } catch (_) {}
              if (!loadedPrefs) {
                const localPrefs = readLocalUpdatePrefs();
                if (localPrefs) setUpdatePrefs(localPrefs);
              }
            } catch (_) {}
          }, []);
          const writeUpdatePrefs = React.useCallback((next) => {
            const clean = (UpdateClient && typeof UpdateClient.sanitizePrefs === 'function')
              ? UpdateClient.sanitizePrefs(next)
              : { ignoredVersion: next && next.ignoredVersion || null, snoozedUntil: Number(next && next.snoozedUntil) || 0 };
            setUpdatePrefs(clean);
            // 始终同步 localStorage，保证 0.3.x 禁 fs 环境下「稍后 / 忽略本版本」重启后依然生效。
            writeLocalUpdatePrefs(clean);
            try {
              const fsMod = updateHostRequire('fs');
              const base = updateBridgeBase();
              if (fsMod && base && typeof fsMod.writeFileSync === 'function') {
                fsMod.writeFileSync(base + 'winetoken_update_prefs.json', JSON.stringify(clean, null, 2), 'utf8');
              }
            } catch (_) {}
          }, []);
          const writeInstallCommand = React.useCallback(async (version, nonce) => {
            const activeNonce = String(nonce || updateNonce);
            try {
              const fsMod = updateHostRequire('fs');
              const base = updateBridgeBase();
              if (fsMod && base && typeof fsMod.writeFileSync === 'function') {
                const cmd = (UpdateClient && typeof UpdateClient.createInstallCommand === 'function')
                  ? UpdateClient.createInstallCommand(version, activeNonce)
                  : { action: 'install', version: String(version || ''), ts: Date.now(), nonce: activeNonce };
                fsMod.writeFileSync(base + 'winetoken_update_command.json', JSON.stringify(cmd, null, 2), 'utf8');
                return { ok: true, channel: 'file', nonce: activeNonce };
              }
            } catch (_) {}
            // v2.5.68：0.3.x 回退通道——settings.mutate 写 providers.winetoken.updateCommand，
            // Node 侧 profile watcher/同步轮询消费后写回 updateResult。
            try {
              const bridge = (typeof window !== 'undefined' && window.__winetoken_provider_config_bridge) || null;
              if (bridge && typeof bridge.requestUpdate === 'function') {
                const r = await bridge.requestUpdate(version, activeNonce);
                if (r && r.ok) return { ok: true, channel: 'settings', nonce: activeNonce };
                return {
                  ok: false,
                  channel: 'settings',
                  reason: (r && r.reason) || 'settings-rejected',
                  message: (r && r.message) || ''
                };
              }
            } catch (e) {
              return { ok: false, channel: 'settings', reason: 'request-update-threw', message: (e && e.message) || '' };
            }
            return { ok: false, channel: 'none', reason: 'no-bridge' };
          }, [updateNonce]);

          React.useEffect(() => {
            readUpdateBridge();
            const poll = setInterval(readUpdateBridge, 5 * 60 * 1000);
            const onFocus = () => readUpdateBridge();
            if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('focus', onFocus);
            return () => {
              clearInterval(poll);
              if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('focus', onFocus);
            };
          }, [readUpdateBridge]);

          // v2.5.68：0.3.x 文件桥失效时的渲染端检测通道。文件桥读到过有效状态
          // （0.2.x 或 Node 镜像成功）则本 effect 不接管；否则每 30 分钟 fetch 一次 GitHub API。
          // CORS：api.github.com 全域开放 Access-Control-Allow-Origin: *，渲染端可直接调。
          const fileBridgeAlive = !!(updateStatus && updateStatus.tagName);
          React.useEffect(() => {
            if (fileBridgeAlive) return; // 文件桥正常，fetch 通道不介入
            let cancelled = false;
            const WEB_CHECK_MS = 30 * 60 * 1000;
            const runCheck = async () => {
              if (!UpdateClient || typeof UpdateClient.validateRemoteRelease !== 'function') return;
              try {
                const res = await fetch('https://api.github.com/repos/AyzRuoshui/dsh-plugin-winetoken/releases/latest', {
                  headers: { 'Accept': 'application/vnd.github+json' },
                  signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(10000) : undefined
                });
                if (!res.ok) return;
                const data = await res.json();
                const cur = (typeof __WINETOKEN_CLIENT_VERSION__ !== 'undefined' && __WINETOKEN_CLIENT_VERSION__) || '';
                const rel = UpdateClient.validateRemoteRelease(data, 'AyzRuoshui', 'dsh-plugin-winetoken', cur);
                if (cancelled || !rel) return;
                if (UpdateClient.compare(rel.latestVersion, cur) > 0) {
                  setWebStatus(rel);
                } else {
                  setWebStatus(null);
                }
              } catch (_) {}
            };
            runCheck();
            const t = setInterval(runCheck, WEB_CHECK_MS);
            return () => { cancelled = true; clearInterval(t); };
          }, [fileBridgeAlive]);

          // v2.5.68：有效状态 = 文件桥状态优先，fetch 通道兜底（两者取 hasUpdate 的一方）。
          const effectiveStatus = (updateStatus && updateStatus.tagName)
            ? updateStatus
            : (webStatus || null);
          const updateAvailable = !!(UpdateClient && typeof UpdateClient.shouldPrompt === 'function')
            ? UpdateClient.shouldPrompt(effectiveStatus, updatePrefs)
            : !!(effectiveStatus && effectiveStatus.hasUpdate);
          const installPhase = effectiveStatus && effectiveStatus.installPhase;
          const installResult = effectiveStatus && effectiveStatus.installResult;
          const installProgress = effectiveStatus && typeof effectiveStatus.installProgress === 'number'
            ? effectiveStatus.installProgress : null;
          React.useEffect(() => {
            if (installResult && installResult.ok === false) {
              setUpdateFailure(UpdateClient && typeof UpdateClient.failureLabel === 'function'
                ? UpdateClient.failureLabel(installResult.reason) : '安装未完成，原文件未改动');
              setUpdateChannel(null);
              setUpdateDone(false);
            } else if (installResult && installResult.ok === true) {
              setUpdateDone(true);
              setUpdateProgress(100);
              setUpdateChannel(null);
              setUpdateFailure('');
              const doneVer = String(installResult.version || (effectiveStatus && effectiveStatus.latestVersion) || '').trim();
              if (doneVer) {
                setUpdateTargetInfo((prev) => prev || {
                  version: doneVer,
                  currentVersion: String((effectiveStatus && effectiveStatus.currentVersion) || ''),
                  releaseNotes: String((effectiveStatus && effectiveStatus.releaseNotes) || '')
                });
              }
            }
            if (installProgress !== null) {
              setUpdateProgress(installProgress);
            }
            if (installPhase && installPhase !== 'idle') {
              setUpdatePhase(UpdateClient && typeof UpdateClient.phaseLabel === 'function'
                ? UpdateClient.phaseLabel(installPhase, effectiveStatus && effectiveStatus.latestVersion) : installPhase);
            }
          }, [installPhase, installResult, installProgress, effectiveStatus]);

          // 安装期间进度追踪：
          //  - file 通道（0.2.x）：400ms 轮询状态文件吃真实下载百分比与结果；
          //  - settings 通道（0.3.x）：平滑推进估算进度条（12% -> 86%），并 1200ms 只读 settings.describe()
          //    等待 Node 侧在同一次清理 updateCommand 时写回的终态 updateResult。
          React.useEffect(() => {
            if (!updateChannel || updateDone || updateFailure) return;
            let cancelled = false;
            const startedAt = Date.now();
            if (updateChannel === 'file') {
              const t = setInterval(() => {
                if (!cancelled) readUpdateBridge();
              }, 400);
              return () => { cancelled = true; clearInterval(t); };
            }
            if (updateChannel === 'settings') {
              const progressTimer = setInterval(() => {
                if (cancelled) return;
                const elapsed = Date.now() - startedAt;
                setUpdateProgress((prev) => {
                  const base = typeof prev === 'number' ? prev : 12;
                  const target = elapsed < 4000 ? 45 : (elapsed < 10000 ? 72 : 86);
                  if (base >= target) return base;
                  return Math.min(target, base + Math.max(1, Math.round((target - base) * 0.22)));
                });
              }, 350);
              const pollTimer = setInterval(async () => {
                if (cancelled) return;
                if (Date.now() - startedAt > 90000) {
                  setUpdateChannel(null);
                  setUpdatePhase('后台仍在处理中或未返回回执，请稍后重载窗口确认');
                  return;
                }
                try {
                  const bridge = (typeof window !== 'undefined' && window.__winetoken_provider_config_bridge) || null;
                  if (!bridge || typeof bridge.readUpdateResult !== 'function') return;
                  const res = await bridge.readUpdateResult();
                  if (cancelled || !res || !res.ok || !res.result) return;
                  const ur = res.result;
                  if (String(ur.nonce || '') !== String(updateNonce)) return;
                  if (ur.ok === true) {
                    setUpdateProgress(100);
                    setUpdateDone(true);
                    setUpdateFailure('');
                    setUpdatePhase(`已更新到 v${ur.version || (effectiveStatus && effectiveStatus.latestVersion) || ''}，请点击宿主「重载窗口」或重启客户端生效`);
                  } else {
                    setUpdatePhase('');
                    setUpdateFailure(UpdateClient && typeof UpdateClient.failureLabel === 'function'
                      ? UpdateClient.failureLabel(ur.reason) : '安装未完成，原文件未改动');
                  }
                  setUpdateChannel(null);
                } catch (_) {}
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
            setUpdateFailure('');
            setUpdateDone(false);
            const targetVer = (effectiveStatus && effectiveStatus.latestVersion)
              || (updateTargetInfo && updateTargetInfo.version) || '';
            if (!targetVer) {
              setUpdateFailure('未获取到目标版本号，请稍后重试');
              return;
            }
            const curVerSnap = (effectiveStatus && effectiveStatus.currentVersion)
              || (updateTargetInfo && updateTargetInfo.currentVersion)
              || ((typeof __WINETOKEN_CLIENT_VERSION__ !== 'undefined' && __WINETOKEN_CLIENT_VERSION__) || '');
            const notesSnap = (effectiveStatus && effectiveStatus.releaseNotes)
              || (updateTargetInfo && updateTargetInfo.releaseNotes) || '';
            setUpdateTargetInfo({
              version: targetVer,
              currentVersion: curVerSnap,
              releaseNotes: notesSnap
            });
            const nextNonce = String(Date.now()) + ':' + Math.random().toString(36).slice(2, 10);
            setUpdateNonce(nextNonce);
            setUpdateSubmitting(true);
            setUpdateProgress(8);
            setUpdatePhase('正在提交更新命令…');
            try {
              const res = await writeInstallCommand(targetVer, nextNonce);
              if (res && res.ok) {
                setUpdateChannel(res.channel || 'file');
                setUpdateProgress(12);
                setUpdatePhase(res.channel === 'file'
                  ? '下载中…'
                  : '已提交更新请求，后台下载校验安装中…');
              } else {
                setUpdatePhase('');
                setUpdateProgress(null);
                setUpdateChannel(null);
                const reason = res && res.reason;
                if (reason === 'settings-timeout') {
                  setUpdateFailure('写入更新命令超时，请稍后重试');
                } else if (reason === 'no-settings' || reason === 'no-remote-namespace' || reason === 'no-bridge') {
                  setUpdateFailure('无法写入更新命令，请检查宿主权限或手动安装最新版');
                } else {
                  setUpdateFailure('提交更新命令失败，请稍后重试');
                }
              }
            } catch (_) {
              setUpdatePhase('');
              setUpdateProgress(null);
              setUpdateChannel(null);
              setUpdateFailure('提交更新命令失败，请稍后重试');
            } finally {
              setUpdateSubmitting(false);
            }
          };
          const handleSnooze = () => {
            writeUpdatePrefs({ ignoredVersion: updatePrefs.ignoredVersion || null, snoozedUntil: Date.now() + 24 * 60 * 60 * 1000 });
            setShowUpdateModal(false);
          };
          const handleIgnoreVersion = () => {
            writeUpdatePrefs({ ignoredVersion: (effectiveStatus && effectiveStatus.latestVersion) || null, snoozedUntil: 0 });
            setShowUpdateModal(false);
          };

          React.useEffect(() => {
            if (!updateAvailable || showPopover || showUpdateModal) return;
            const ver = String((effectiveStatus && effectiveStatus.latestVersion) || '');
            if (!ver || updateAutoShownRef.current === ver) return;
            updateAutoShownRef.current = ver;
            setShowUpdateModal(true);
          }, [updateAvailable, showPopover, showUpdateModal, effectiveStatus]);

          React.useEffect(() => {
            const listener = (b) => setState(b);
            listeners.add(listener);
            return () => listeners.delete(listener);
          }, []);

          // v2.5.57 Key 态收敛：挂载时读宿主桥，字面 Key 镜像到 localStorage 并刷新账单，
          // 使胶囊/账户中心与宿主 settings 一致（惰性触发，不在 apply 阶段读 settings）。
          React.useEffect(() => {
            convergeHostKey();
          }, []);

          // 冷启动新用户友好引导：未配置 Key 时延时 800ms 平滑弹出配置卡片 (单会话防打扰)
          React.useEffect(() => {
            const currentKey = WineTokenCredentialBridge.readKey();
            if (!currentKey) {
              let hasSeen = false;
              try {
                hasSeen = !!sessionStorage.getItem('WINETOKEN_ONBOARDING_SEEN');
              } catch (_) {}
              if (!hasSeen) {
                try {
                  sessionStorage.setItem('WINETOKEN_ONBOARDING_SEEN', '1');
                } catch (_) {}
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
            const barColor = pct >= 90 ? '#ef4444' : (pct >= 75 ? '#f59e0b' : (theme.isDark ? '#ffffff' : '#111827'));

            progressBar = h('span', {
              style: {
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                marginLeft: '4px'
              }
            }, [
              h('span', { style: { opacity: 0.35 } }, '·'),
              h('span', {
                style: {
                  width: '32px',
                  height: '4px',
                  borderRadius: '2px',
                  background: theme.isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.1)',
                  display: 'inline-block',
                  overflow: 'hidden',
                  verticalAlign: 'middle'
                }
              }, h('span', {
                style: {
                  display: 'block',
                  width: `${pct}%`,
                  height: '100%',
                  background: barColor,
                  borderRadius: '2px',
                  transition: 'width 0.3s ease'
                }
              })),
              h('span', { style: { fontSize: '10px', opacity: 0.8, fontFamily: 'monospace' } }, `${pct}%`)
            ]);
          }

          const updateInFlight = !!(updateSubmitting || updateChannel);
          const canDismissModal = !updateInFlight;
          const modalLatestVer = (updateTargetInfo && updateTargetInfo.version && (updateInFlight || updateDone))
            ? updateTargetInfo.version
            : ((effectiveStatus && effectiveStatus.latestVersion) || (updateTargetInfo && updateTargetInfo.version) || '');
          const modalCurrentVer = (updateTargetInfo && updateTargetInfo.currentVersion && (updateInFlight || updateDone))
            ? updateTargetInfo.currentVersion
            : ((effectiveStatus && effectiveStatus.currentVersion)
              || ((typeof __WINETOKEN_CLIENT_VERSION__ !== 'undefined' && __WINETOKEN_CLIENT_VERSION__) || ''));
          const modalNotes = (updateTargetInfo && updateTargetInfo.releaseNotes && (updateInFlight || updateDone))
            ? updateTargetInfo.releaseNotes
            : ((effectiveStatus && effectiveStatus.releaseNotes) || (updateTargetInfo && updateTargetInfo.releaseNotes) || '');
          const modalTitle = updateDone
            ? `已更新至 v${modalLatestVer}`
            : (updateInFlight ? `正在更新至 v${modalLatestVer}` : `发现新版本 v${modalLatestVer}`);
          const showUpdateBadge = updateInFlight || updateDone || updateAvailable;
          const updateBadgeText = updateInFlight ? '更' : (updateDone ? '重载' : '新');
          const updateBadgeColor = updateInFlight ? '#06b6d4' : '#22c55e';
          const updateBadgeBorder = updateInFlight ? 'rgba(6,182,212,0.55)' : 'rgba(34,197,94,0.5)';

          // 更新进行中或已更新待重载期间，即使后台刷新把 hasUpdate 变为 false 也保持弹窗可展示，
          // 避免 100% 完成提示一闪而没或进度条中途消失。
          const modalVisible = showUpdateModal && (updateInFlight || updateDone || (updateAvailable && !!effectiveStatus));
          const updateModalNode = modalVisible ? h('div', {
            key: 'update-modal',
            style: {
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              width: '100vw',
              height: '100vh',
              zIndex: 12000,
              background: 'rgba(0,0,0,0.58)',
              backdropFilter: 'blur(3px)',
              WebkitBackdropFilter: 'blur(3px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
              boxSizing: 'border-box'
            },
            onClick: (e) => {
              if (e && e.stopPropagation) e.stopPropagation();
              // 更新进行中禁止点击遮罩误关弹窗；空闲或已更新完成时允许关闭。
              if (canDismissModal && e && e.target === e.currentTarget) setShowUpdateModal(false);
            }
          }, h('div', {
            onClick: (e) => { if (e && e.stopPropagation) e.stopPropagation(); },
            style: {
              position: 'relative',
              width: 'min(460px, calc(100vw - 32px))',
              background: theme.bgCard,
              color: theme.textPrimary,
              border: `1px solid ${theme.borderSubtle}`,
              borderRadius: '14px',
              padding: '20px 22px',
              boxShadow: '0 24px 70px rgba(0,0,0,0.5)',
              fontFamily: 'inherit',
              textAlign: 'left',
              boxSizing: 'border-box',
              margin: 0
            }
          }, [
            h('button', {
              key: 'close-btn',
              type: 'button',
              disabled: !canDismissModal,
              'aria-label': '关闭更新弹窗',
              onClick: () => { if (canDismissModal) setShowUpdateModal(false); },
              style: {
                position: 'absolute',
                top: '14px',
                right: '14px',
                width: '24px',
                height: '24px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: canDismissModal ? 'pointer' : 'not-allowed',
                opacity: canDismissModal ? 1 : 0.35,
                background: 'transparent',
                border: 'none',
                borderRadius: '6px',
                color: theme.textMuted,
                fontSize: '16px',
                lineHeight: 1,
                padding: 0
              }
            }, '×'),
            h('div', { key: 'title', style: { fontSize: '15px', fontWeight: '700', marginBottom: '4px', paddingRight: '28px' } },
              modalTitle),
            h('div', { key: 'cur-ver', style: { fontSize: '11px', color: theme.textMuted, marginBottom: '12px' } },
              `当前版本 v${modalCurrentVer}`),
            h('div', {
              key: 'notes',
              style: {
                fontSize: '12px',
                lineHeight: 1.7,
                color: theme.textSecondary,
                maxHeight: '180px',
                overflowY: 'auto',
                marginBottom: '14px',
                wordBreak: 'break-word'
              }
            }, UpdateClient && typeof UpdateClient.formatNotes === 'function'
              ? UpdateClient.formatNotes(modalNotes) : String(modalNotes)),
            updatePhase ? h('div', {
              key: 'phase',
              style: { fontSize: '12px', color: updateDone ? '#22c55e' : '#06b6d4', marginBottom: '6px' }
            }, updatePhase) : null,
            (updateProgress !== null) ? h('div', {
              key: 'progress-wrap',
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                marginBottom: '12px'
              }
            }, [
              h('div', {
                key: 'track',
                style: {
                  flex: 1,
                  height: '6px',
                  borderRadius: '999px',
                  background: theme.isDark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)',
                  overflow: 'hidden'
                }
              }, h('div', {
                key: 'fill',
                style: {
                  width: `${Math.max(0, Math.min(100, Math.round(updateProgress)))}%`,
                  height: '100%',
                  borderRadius: '999px',
                  background: updateFailure ? '#ef4444' : (updateDone ? '#22c55e' : 'linear-gradient(90deg, #06b6d4, #38bdf8)'),
                  transition: 'width 0.3s ease, background 0.25s ease'
                }
              })),
              h('span', {
                key: 'pct',
                style: {
                  fontSize: '11px',
                  fontFamily: 'monospace',
                  color: updateFailure ? '#ef4444' : (updateDone ? '#22c55e' : theme.textMuted),
                  minWidth: '34px',
                  textAlign: 'right'
                }
              }, `${Math.max(0, Math.min(100, Math.round(updateProgress)))}%`)
            ]) : null,
            updateFailure ? h('div', { key: 'failure', style: { fontSize: '12px', color: '#ef4444', marginBottom: '10px' } }, updateFailure) : null,
            h('div', { key: 'actions', style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } }, [
              h('button', {
                key: 'install',
                type: 'button',
                disabled: updateSubmitting || !!updateChannel || updateDone,
                style: {
                  cursor: (updateSubmitting || updateChannel) ? 'wait' : (updateDone ? 'default' : 'pointer'),
                  opacity: (updateSubmitting || updateChannel || updateDone) ? 0.65 : 1,
                  fontSize: '12px',
                  fontWeight: '600',
                  color: updateDone ? '#22c55e' : '#06b6d4',
                  background: updateDone ? 'rgba(34,197,94,0.10)' : 'rgba(6,182,212,0.10)',
                  border: updateDone ? '1px solid rgba(34,197,94,0.45)' : '1px solid rgba(6,182,212,0.45)',
                  borderRadius: '6px',
                  padding: '6px 12px'
                },
                onClick: handleInstallClick
              }, updateDone ? '已更新' : (updateSubmitting ? '提交中…' : (updateChannel ? '更新中…' : (updateFailure ? '重试更新' : '立即更新')))),
              h('button', {
                key: 'snooze',
                type: 'button',
                disabled: updateInFlight,
                style: {
                  cursor: updateInFlight ? 'not-allowed' : 'pointer',
                  opacity: updateInFlight ? 0.45 : 1,
                  fontSize: '12px',
                  color: theme.textMuted,
                  background: 'transparent',
                  border: `1px solid ${theme.borderSubtle}`,
                  borderRadius: '6px',
                  padding: '6px 12px'
                },
                onClick: updateDone ? (() => setShowUpdateModal(false)) : handleSnooze
              }, updateDone ? '关闭' : '稍后'),
              (!updateInFlight && !updateDone) ? h('button', {
                key: 'ignore',
                type: 'button',
                style: {
                  cursor: 'pointer',
                  fontSize: '11px',
                  color: theme.textMuted,
                  background: 'transparent',
                  border: 'none',
                  padding: '6px 4px'
                },
                onClick: handleIgnoreVersion
              }, '忽略本版本') : null
            ]),
            h('div', { key: 'hint', style: { fontSize: '10px', color: theme.textMuted, marginTop: '12px', opacity: 0.8 } },
              updateDone
                ? '更新已写入磁盘，请点击宿主「重载窗口」或重启客户端生效。'
                : '更新完成后请点击宿主「重载窗口」或重启客户端生效。')
          ])) : null;

          // 通过 Portal 挂到 document.body，脱离底部输入框祖先的 transform/backdrop-filter containing block
          const updateModalPortal = (updateModalNode && ReactDOM && typeof ReactDOM.createPortal === 'function'
            && typeof document !== 'undefined' && document.body)
            ? ReactDOM.createPortal(updateModalNode, document.body)
            : updateModalNode;

          return h('span', {
            className: 'hNGZaa_anchor',
            'data-composer-stat': 'winetoken-balance',
            style: { position: 'relative', display: 'inline-block' }
          }, [
            h('button', {
              type: 'button',
              className: 'hNGZaa_pill',
              style: {
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                userSelect: 'none'
              },
              onClick: (e) => {
                e.stopPropagation();
                setShowPopover((prev) => !prev);
              }
            }, [
              showUpdateBadge ? h('span', {
                key: 'update-badge',
                onClick: (e) => { if (e) e.stopPropagation(); setShowUpdateModal(true); },
                style: {
                  cursor: 'pointer',
                  fontSize: '9px',
                  color: updateBadgeColor,
                  border: `1px solid ${updateBadgeBorder}`,
                  borderRadius: '3px',
                  padding: '0 3px',
                  marginRight: '5px',
                  fontWeight: '700',
                  letterSpacing: '0.2px'
                }
              }, updateBadgeText) : null,
              state.isSuper ? h('span', {
                style: {
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontWeight: '600',
                  letterSpacing: '-0.1px'
                }
              }, [
                h(Icon, { name: 'crown', size: 12, style: { color: '#06b6d4' } }),
                h('span', { style: { color: '#06b6d4', fontWeight: '700', letterSpacing: '0.4px' } }, 'SUPER'),
                h('span', { style: { opacity: 0.35, margin: '0 3px' } }, '·'),
                h('span', { style: { fontWeight: '500' } }, '钱包 ¥' + formatCNY(state.walletBalanceCNY))
              ]) : (state.pillText === '未配置 Key' ? h('span', {
                style: {
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontWeight: '500',
                  color: theme.isDark ? '#38bdf8' : '#0284c7'
                }
              }, [
                h(Icon, { name: 'keyIcon', size: 12 }),
                h('span', {}, '未配置 Key')
              ]) : h('span', {
                style: {
                  fontWeight: '500',
                  letterSpacing: '-0.1px'
                }
              }, state.pillText)),
              (!state.hasSubscription && !state.isSuper) && h('span', {
                style: {
                  opacity: 0.35,
                  margin: '0 4px'
                }
              }, '·'),
              (!state.hasSubscription && !state.isSuper) && h('span', {
                style: {
                  fontWeight: '500',
                  letterSpacing: '-0.1px'
                }
              }, state.usedText),
              (!state.isSuper) && progressBar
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
          inject: ['slots', 'layout', 'remote', 'remote.settings', 'remote.credentials'],
          apply(ctx) {
            // v2.5.37：inject 可能让 apply 被调多次（conversation ctx 无 remote、settings ctx 有 remote）。
            // 计数 + 全局登记有 remote 的那份 ctx，保证桥与次序无关、UI 不重复注册。只登记服务对象，不存 key。
            if (typeof window !== 'undefined') {
              try {
                window.__WINETOKEN_APPLY_COUNT__ = (window.__WINETOKEN_APPLY_COUNT__ || 0) + 1;
              } catch (_) {}
              try {
                if (ctx && ctx.remote && (ctx.remote.settings || ctx.remote.credentials)) {
                  window.__WINETOKEN_REMOTE_CTX__ = ctx.remote;
                }
              } catch (_) {}
            }

            // 双 apply 下按 (slot name, id) 去重，保证胶囊/工坊入口/画布各注册一次。
            // 定义在 apply 函数作用域，供本函数末尾的 UI 注册使用。
            const claimSlot = (name, id) => {
              if (typeof window === 'undefined') return true;
              try {
                const key = name + '::' + id;
                const set = window.__WINETOKEN_SLOTS_REGISTERED__
                  || (window.__WINETOKEN_SLOTS_REGISTERED__ = Object.create(null));
                if (set[key]) return false;
                set[key] = true;
              } catch (_) {}
              return true;
            };

            // 暴露全局切换视图句柄
            if (typeof window !== 'undefined') {
              window.__dsh_layout_selectPanel = (panelId) => {
                try { ctx.layout.selectPanel(panelId); } catch (_) {}
              };
            }

            // 挂载 DSH 官方凭据 Remote 服务面（v2.5.41 降为只读信息通道 + BASE_URL 入口切换）。
            // 主 key 通道已回退 settings 字面 key + Node 镜像；全局量仅供只读展示兜底。
            try {
              window.__winetoken_remote_credentials = (ctx.remote && ctx.remote.credentials) || null;
            } catch (_) {
              window.__winetoken_remote_credentials = null;
            }

            // v2.5.41：settings.mutate('llm-pi-ai', ...) 是主通道——同一次 mutate 写 apiKey 字面值
            // 与 apiKeyEnv 指针，回读逐字核验；credentials 只读，不参与成败判定。
            // configEditor 只在 boot/host 侧 provide，客户端 ctx.get('configEditor') 恒为 undefined。
            // 关键：服务对象必须每次调用现解析，不许在 apply 时闭包缓存死。
            if (typeof window !== 'undefined') {
              try {
                // v2.5.37：先查全局登记（有 remote 的那次 apply），再回退本次 ctx.remote。
                // 每次调用现解析，不闭包缓存服务对象。
                const resolveRemote = () => {
                  try {
                    if (typeof window !== 'undefined' && window.__WINETOKEN_REMOTE_CTX__) {
                      return window.__WINETOKEN_REMOTE_CTX__;
                    }
                  } catch (_) {}
                  try { return (ctx && ctx.remote) || null; } catch (_) { return null; }
                };
                const resolveSettings = () => {
                  try {
                    const remote = resolveRemote();
                    return (remote && remote.settings) || null;
                  } catch (_) {
                    return null;
                  }
                };
                const resolveCredentials = () => {
                  try {
                    const remote = resolveRemote();
                    return (remote && remote.credentials) || null;
                  } catch (_) {
                    return null;
                  }
                };
                // v2.5.41：settings 主通道写入 / 只读信息的硬超时上限，避免挂起拖死保存。
                const SETTINGS_SYNC_TIMEOUT_MS = 1500;
                const SETTINGS_INFO_TIMEOUT_MS = 800;
                const withTimeout = (p, ms) => {
                  let timer;
                  const safe = Promise.resolve(p);
                  safe.catch(() => {}); // 被 race 掉的 promise 拒绝不变成 unhandled rejection
                  const timeout = new Promise(res => { timer = setTimeout(() => res({ __timeout: true }), ms); });
                  return Promise.race([safe, timeout]).then(
                    (v) => { clearTimeout(timer); return v; },
                    (e) => { clearTimeout(timer); throw e; }
                  );
                };
                // dshlock-20261213：宿主 settings.mutate 内部走 configEditor.edit →
                // atomic-write，锁的是整份 package.json（全 provider 共享）。插件写必须
                // 单飞串行，杜绝自身并发互抢锁；读不抢锁；锁超时按可恢复错误有限重试，
                // 任何失败都释放队列槽，绝不遗留占锁/锁死状态。
                const WRITER_LOCK_RETRIES = 2;
                const WRITER_LOCK_BACKOFF_MS = 120;
                let settingsWriteTail = Promise.resolve();
                const enqueueSettingsWrite = (task) => {
                  const run = settingsWriteTail.then(task, task);
                  settingsWriteTail = run.catch(() => {});
                  return run;
                };
                const isWriterLockTimeout = (res) => {
                  const err = res && (res.error || res);
                  const raw = String((err && (err.message || err.reason || err.code)) || err || '').toLowerCase();
                  return /writer lock|timed out waiting|lock.*timeout|timeout.*lock|package\.json\.lock|lockfile/.test(raw);
                };
                // credentials 方法名双兼容适配器（服务对象每次现解析，不闭包缓存）。
                const credsSet = async (ref, value) => {
                  const creds = resolveCredentials();
                  if (!creds || typeof creds.set !== 'function') throw new Error('credentials.set unavailable');
                  return creds.set(ref, value);
                };
                const credsUnset = async (ref) => {
                  const creds = resolveCredentials();
                  if (!creds) throw new Error('credentials unavailable');
                  if (typeof creds.delete === 'function') return creds.delete(ref);
                  if (typeof creds.unset === 'function') return creds.unset(ref);
                  throw new Error('credentials.delete/unset unavailable');
                };
                // 回读值防御解析：{ok,value} / {value} / 直接映射 / 数组项，取 value 字段。
                const pickCredValue = (result, ref) => {
                  let candidate = result;
                  if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
                    if (candidate.ok === false) return undefined;
                    if (hasOwn(candidate, 'value')) candidate = candidate.value;
                    else if (hasOwn(candidate, ref)) candidate = candidate[ref];
                  }
                  if (Array.isArray(candidate)) {
                    const hit = candidate.find(v => v && (v === ref || (typeof v === 'object'
                      && (v.ref === ref || v.ns === ref || v.name === ref)))) || candidate[0];
                    candidate = (hit && typeof hit === 'object' && hasOwn(hit, 'value')) ? hit.value : hit;
                  }
                  if (candidate && typeof candidate === 'object' && hasOwn(candidate, 'value')) candidate = candidate.value;
                  return (candidate == null) ? undefined : candidate;
                };
                // v2.5.41：真机 credentials.describe 描述符形状 → 归一化展示对象（纯解析，防御缺字段）。
                // 真机形状：{ok,value:{ WINETOKEN_API_KEY:{configured,source,writable,masked} }}。
                const parseCredentialDescriptor = (raw, ref) => {
                  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
                  if (raw.ok === false) return null;
                  const value = raw.value;
                  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
                  if (!Object.prototype.hasOwnProperty.call(value, ref)) return null;
                  const d = value[ref];
                  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
                  return {
                    configured: Boolean(d.configured),
                    source: String(d.source == null ? '' : d.source),
                    writable: Boolean(d.writable),
                    masked: String(d.masked == null ? '' : d.masked),
                    redacted: Boolean(d.configured)
                  };
                };
                // v2.5.41：creds 只读——非字符串绝不进 status:'ok'，真机描述符 → redacted/missing。
                const credsRead = async (ref) => {
                  const creds = resolveCredentials();
                  if (!creds) return { status: 'missing' };
                  let raw;
                  if (typeof creds.get === 'function') raw = await creds.get(ref);
                  else if (typeof creds.describe === 'function') raw = await creds.describe([ref]);
                  else return { status: 'missing' };
                  const desc = parseCredentialDescriptor(raw, ref);
                  if (desc) return desc.configured ? { status: 'redacted' } : { status: 'missing' };
                  const value = pickCredValue(raw, ref);
                  if (typeof value !== 'string' || String(value) === '') return { status: 'missing' };
                  if (isRedacted(value)) return { status: 'redacted', value };
                  return { status: 'ok', value };
                };
                // v2.5.41：settings 主通道写入。ops 由调用方构造（apiKey + apiKeyEnv 两条 set），
                // expect 交给 writeAuth 做逐字回读判据。
                const syncSettingsKey = (settings, ops, expect) => writeAuth(settings, ops, expect);
                // v2.5.68：通用 op 写入（无回读判据，供 updateCommand 等瞬态字段用），
                // 复用同一单飞队列与 writer-lock 重试；expect 为空时不做逐字回读比对。
                const syncSettingsOps = (settings, ops) => writeAuth(settings, ops, null);
                const summarizeError = (e) => {
                  const raw = (e && e.message) ? String(e.message) : String(e || '');
                  return raw.length > 200 ? raw.slice(0, 200) + '…' : raw;
                };
                const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
                const isRedacted = (v) => typeof v === 'string'
                  && /^\s*(?:\*{3,}|•{3,}|\[redacted\]|…{2,}|\.{3,})\s*$/i.test(v);
                const viewOf = (mutateResult) => (mutateResult && mutateResult.value) || null;
                const providerOf = (view) => {
                  const value = view && view.value;
                  return (value && value.providers && value.providers.winetoken) || null;
                };

                // describe() 形状按真机兼容：信封 {ok,value:{namespaces/views}} → namespaces 数组 / views 数组 / 对象映射 / 直接视图。
                // v2.5.39：真机 describe() 把命名空间放在 value 信封里，且项标识字段是 ns；旧形状与直接视图兼容分支保留。
                const pickNamespaceView = (d, ns) => {
                  if (!d || typeof d !== 'object') return null;
                  const inner = d.value;
                  const root = (inner && typeof inner === 'object'
                    && (Array.isArray(inner.namespaces) || Array.isArray(inner.views) || hasOwn(inner, ns)))
                    ? inner : d;
                  if (hasOwn(root, ns)) return root[ns];
                  const match = v => v && (v.ns === ns || v.id === ns || v.namespace === ns || v.name === ns);
                  if (Array.isArray(root.views)) {
                    const hit = root.views.find(match);
                    if (hit) return hit;
                  }
                  if (Array.isArray(root.namespaces)) {
                    const hit = root.namespaces.find(match);
                    if (hit) return hit;
                  }
                  if (hasOwn(root, 'revision') || hasOwn(root, 'value')) return root;
                  return null;
                };

                const readLlmPiAi = async (settings) => {
                  let view = null;
                  try {
                    const d = await settings.describe();
                    view = pickNamespaceView(d, 'llm-pi-ai');
                  } catch (_) {}
                  if (!view || !view.value) {
                    // 坏宿主 describe 不可用时的兜底读取：直接调用（不进队列，避免自锁）。
                    // 正常真机 describe 可用时永不触发，不在常规路径抢 writer lock。
                    try {
                      const r = await settings.mutate('llm-pi-ai', [], undefined);
                      if (r && r.ok) view = viewOf(r);
                    } catch (_) {}
                  }
                  return view;
                };

                const isRevisionConflict = (res) => {
                  const err = res && res.error;
                  const code = err && (err.code || err.reason || err.name);
                  return code === 'revision-conflict' || code === 'CONFLICT'
                    || /conflict|revision|stale/i.test(summarizeError(err));
                };

                // 统一写入：只读取 revision（真机走 describe）→ 写进单飞队列 → 冲突一次重读 →
                // 回读逐字校验；writer-lock 超时按可恢复错误有限重试，任何失败都释放队列槽。
                // dshlock-20261213：ops 严格限定在 providers.winetoken 子路径，不触碰其他供应商。
                const writeAuth = async (settings, ops, expect) => {
                  const runOnce = async () => {
                    // 读发生在锁外、写才进队列：杜绝读操作叠加占用宿主整文件 writer lock。
                    const before = await readLlmPiAi(settings);
                    const provider = providerOf(before);
                    if (!provider) return { ok: false, reason: 'no-winetoken-provider' };
                    return enqueueSettingsWrite(async () => {
                      let res = await settings.mutate('llm-pi-ai', ops, before && before.revision);
                      if (!res.ok && isRevisionConflict(res)) {
                        const fresh = await readLlmPiAi(settings);
                        res = await settings.mutate('llm-pi-ai', ops, fresh && fresh.revision);
                        if (!res.ok && isRevisionConflict(res)) {
                          return { ok: false, reason: 'revision-conflict', message: summarizeError(res && res.error) };
                        }
                      }
                      if (!res.ok) {
                        const retryable = isWriterLockTimeout(res);
                        return {
                          ok: false,
                          reason: retryable ? 'writer-lock-timeout' : 'settings-rejected',
                          message: summarizeError(res && res.error),
                          retryable
                        };
                      }

                      const view = viewOf(res) || await readLlmPiAi(settings);
                      const got = providerOf(view);
                      if (!got) return { ok: false, reason: 'readback-mismatch' };
                      if (expect) {
                        // v2.5.41 锚点原样保留：apiKeyEnv 必须存在且逐字一致。
                        if (Object.prototype.hasOwnProperty.call(expect, 'apiKeyEnv')
                          && (!Object.prototype.hasOwnProperty.call(got, 'apiKeyEnv')
                            || String(got.apiKeyEnv || '') !== String(expect.apiKeyEnv || ''))) {
                          return { ok: false, reason: 'readback-mismatch' };
                        }
                        for (const k of Object.keys(expect)) {
                          if (k === 'apiKeyEnv') continue;
                          const actual = got[k] == null ? '' : String(got[k]);
                          if (actual !== String(expect[k] == null ? '' : expect[k])) {
                            return { ok: false, reason: 'readback-mismatch' };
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
                  if (result && result.reason === 'writer-lock-timeout') {
                    return { ok: false, reason: 'writer-lock-timeout', message: result.message, recovered: false };
                  }
                  return result;
                };

                // Phase A Key 兜底（H4）：0.3.x 若 remote.settings 通道缺失，UI 仍可存/读 key，
                // 但 localStorage 只保 UI 连续性；模型真正使用仍依赖宿主 settings 写入或 Node 文件镜像。
                // 该宿主通道是否可用列入真机验收，不以本地兜底冒充成功。
                const KEY_FALLBACK_STORE = '__WINETOKEN_KEY_FALLBACK__';
                const keyFallbackSet = (key) => {
                  try { localStorage.setItem(KEY_FALLBACK_STORE, String(key || '')); return true; } catch (_) { return false; }
                };
                const keyFallbackGet = () => {
                  try { return localStorage.getItem(KEY_FALLBACK_STORE) || ''; } catch (_) { return ''; }
                };
                const keyFallbackClear = () => {
                  try { localStorage.removeItem(KEY_FALLBACK_STORE); } catch (_) {}
                };

                window.__winetoken_provider_config_bridge = {
                  // v2.5.68：0.3.x 更新命令通道——settings.mutate 写 providers.winetoken.updateCommand，
                  // 宿主 Node 侧 profile watcher/同步轮询消费。复用同一单飞队列与锁超时重试。
                  async requestUpdate(version, nonce) {
                    try {
                      if (!resolveRemote()) return { ok: false, reason: 'no-remote-namespace' };
                      const settings = resolveSettings();
                      if (!settings || typeof settings.mutate !== 'function') return { ok: false, reason: 'no-settings' };
                      const cmd = (UpdateClient && typeof UpdateClient.createSettingsCommandOps === 'function')
                        ? UpdateClient.createSettingsCommandOps(version, nonce)
                        : [{ op: 'set', path: ['providers', 'winetoken', 'updateCommand'],
                             value: { action: 'install', version: String(version || ''), ts: Date.now(), nonce: String(nonce || '') } }];
                      const r = await withTimeout(syncSettingsOps(settings, cmd), SETTINGS_SYNC_TIMEOUT_MS);
                      if (r && r.__timeout) return { ok: false, reason: 'settings-timeout' };
                      return r && r.ok ? { ok: true } : { ok: false, reason: (r && r.reason) || 'settings-rejected' };
                    } catch (e) {
                      return { ok: false, reason: 'request-update-threw', message: e && e.message };
                    }
                  },

                  // 只读读取宿主 providers.winetoken.updateResult（供 0.3.x 渲染端接收安装终态回执）
                  async readUpdateResult() {
                    try {
                      if (!resolveRemote()) return { ok: false, reason: 'no-remote-namespace' };
                      const settings = resolveSettings();
                      if (!settings || typeof settings.describe !== 'function') return { ok: false, reason: 'no-settings' };
                      const view = await withTimeout(readLlmPiAi(settings), 3000);
                      if (view && view.__timeout) return { ok: false, reason: 'timeout' };
                      const p = providerOf(view);
                      return { ok: true, result: (p && p.updateResult && typeof p.updateResult === 'object') ? p.updateResult : null };
                    } catch (e) {
                      return { ok: false, reason: 'read-update-result-threw', message: e && e.message };
                    }
                  },

                  async setApiKey(key) {
                    try {
                      const trimmed = String(key || '').trim();
                      if (!trimmed) return { ok: false, reason: 'empty-key' };
                      if (!resolveRemote()) return { ok: false, reason: 'no-remote-namespace' };
                      const settings = resolveSettings();
                      if (!settings || typeof settings.mutate !== 'function') {
                        const localSaved = keyFallbackSet(trimmed);
                        return {
                          ok: false,
                          reason: 'no-settings',
                          channel: localSaved ? 'local-fallback' : 'none',
                          message: '宿主鉴权通道不可用，key 已存本地；模型使用前须在真机确认宿主通道写入。'
                        };
                      }

                      // v2.5.41 主通道：同一次 mutate 写 apiKey 字面值 + apiKeyEnv 指针（顺序固定）。
                      // creds.set / credsRead / creds.describe 零调用，不参与成败判定。
                      const ops = [
                        { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: trimmed },
                        { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: 'WINETOKEN_API_KEY' }
                      ];
                      const expect = { apiKey: trimmed, apiKeyEnv: 'WINETOKEN_API_KEY' };
                      try {
                        const r = await withTimeout(syncSettingsKey(settings, ops, expect), SETTINGS_SYNC_TIMEOUT_MS);
                        if (r && r.__timeout) return { ok: false, reason: 'settings-timeout' };
                        if (!r || !r.ok) {
                          return { ok: false, reason: (r && r.reason) || 'settings-rejected', message: r && r.message };
                        }
                        return {
                          ok: true, reason: 'ok', channel: 'settings',
                          settingsRevision: r.revision, status: 'ok'
                        };
                      } catch (e) {
                        return { ok: false, reason: 'settings-rejected', message: summarizeError(e) };
                      }
                    } catch (e) {
                      return { ok: false, reason: 'settings-rejected', message: summarizeError(e) };
                    }
                  },

                  async clearApiKey() {
                    try {
                      if (!resolveRemote()) return { ok: false, reason: 'no-remote-namespace' };
                      const settings = resolveSettings();
                      if (!settings || typeof settings.mutate !== 'function') {
                        keyFallbackClear();
                        return { ok: false, reason: 'no-settings', channel: 'local-fallback' };
                      }

                      // v2.5.41：ops 写 apiKey:'' 且保留 apiKeyEnv；Node 镜像见空串删 file ref。
                      // credsUnset 零调用，creds 只读。
                      const ops = [
                        { op: 'set', path: ['providers', 'winetoken', 'apiKey'], value: '' },
                        { op: 'set', path: ['providers', 'winetoken', 'apiKeyEnv'], value: 'WINETOKEN_API_KEY' }
                      ];
                      const expect = { apiKey: '', apiKeyEnv: 'WINETOKEN_API_KEY' };
                      try {
                        const r = await withTimeout(syncSettingsKey(settings, ops, expect), SETTINGS_SYNC_TIMEOUT_MS);
                        if (r && r.__timeout) return { ok: false, reason: 'settings-timeout' };
                        if (!r || !r.ok) {
                          return { ok: false, reason: (r && r.reason) || 'settings-rejected', message: r && r.message };
                        }
                        return { ok: true, reason: 'ok', channel: 'settings', settingsRevision: r.revision };
                      } catch (e) {
                        return { ok: false, reason: 'settings-rejected', message: summarizeError(e) };
                      }
                    } catch (e) {
                      return { ok: false, reason: 'settings-rejected', message: summarizeError(e) };
                    }
                  },

                  // dshlock-20261213：入口切换真实落地通道。只写 providers.winetoken.baseURL，
                  // 不碰任何其他供应商字段；与 key 写共用单飞队列与锁超时恢复。
                  async setBaseURL(url) {
                    try {
                      const normalized = String(url || '').trim().replace(/\/+$/, '');
                      if (!/^https?:\/\//i.test(normalized)) return { ok: false, reason: 'invalid-base-url' };
                      if (!resolveRemote()) return { ok: false, reason: 'no-remote-namespace' };
                      const settings = resolveSettings();
                      if (!settings || typeof settings.mutate !== 'function') {
                        return { ok: false, reason: 'no-settings' };
                      }
                      const ops = [
                        { op: 'set', path: ['providers', 'winetoken', 'baseURL'], value: normalized }
                      ];
                      const expect = { baseURL: normalized };
                      try {
                        const r = await withTimeout(syncSettingsKey(settings, ops, expect), SETTINGS_SYNC_TIMEOUT_MS);
                        if (r && r.__timeout) return { ok: false, reason: 'settings-timeout' };
                        if (!r || !r.ok) {
                          return { ok: false, reason: (r && r.reason) || 'settings-rejected', message: r && r.message };
                        }
                        return {
                          ok: true, reason: 'ok', channel: 'settings',
                          settingsRevision: r.revision, baseURL: normalized
                        };
                      } catch (e) {
                        return { ok: false, reason: 'settings-rejected', message: summarizeError(e) };
                      }
                    } catch (e) {
                      return { ok: false, reason: 'settings-rejected', message: summarizeError(e) };
                    }
                  },

                  async readHostKey() {
                    if (!resolveRemote()) return { status: 'no-remote-namespace' };
                    const settings = resolveSettings();
                    if (!settings) {
                      const local = keyFallbackGet();
                      return local
                        ? { status: 'ok', found: true, hasApiKeyEnv: false, apiKey: local, channel: 'local-fallback', localOnly: true }
                        : { status: 'no-settings' };
                    }

                    // 主状态来自 settings / Node 镜像（800ms 硬上限）。
                    let view;
                    try {
                      view = await withTimeout(readLlmPiAi(settings), SETTINGS_INFO_TIMEOUT_MS);
                    } catch (e) {
                      return { status: 'error', reason: 'settings-threw', message: summarizeError(e) };
                    }
                    if (view && view.__timeout) return { status: 'error', reason: 'settings-timeout' };
                    const provider = providerOf(view);
                    if (!provider) return { status: 'no-provider' };

                    const hasApiKeyEnv = Object.prototype.hasOwnProperty.call(provider, 'apiKeyEnv');
                    const literalKey = provider.apiKey == null ? '' : String(provider.apiKey);

                    // creds.describe 仅作只读展示（不 gate 主状态）；真机描述符形状按 parseCredentialDescriptor 解析。
                    let desc = null;
                    const creds = resolveCredentials();
                    if (creds && typeof creds.describe === 'function') {
                      try {
                        const raw = await withTimeout(creds.describe(['WINETOKEN_API_KEY']), SETTINGS_INFO_TIMEOUT_MS);
                        if (raw && !raw.__timeout) desc = parseCredentialDescriptor(raw, 'WINETOKEN_API_KEY');
                      } catch (_) {}
                    }

                    const result = { hasApiKeyEnv };
                    if (desc) {
                      result.credential = { configured: desc.configured, source: desc.source, redacted: desc.redacted };
                    }
                    if (literalKey) {
                      result.status = 'ok';
                      result.found = true;
                      result.apiKey = literalKey;
                    } else if (hasApiKeyEnv) {
                      // env 指针存在：configured:true → redacted；configured:false → missing；
                      // creds 不可用 → env 指针存在即认为有 key（只读不可见明文）。
                      if (desc) {
                        result.status = desc.configured ? 'redacted' : 'missing';
                        result.found = Boolean(desc.configured);
                      } else {
                        result.status = 'redacted';
                        result.found = true;
                      }
                    } else {
                      result.status = 'missing';
                      result.found = false;
                    }
                    return result;
                  },

                  // v2.5.41 装后探针：只返回布尔/枚举/方法名与计数，绝不返回任何 key/值。
                  diagnose() {
                    let applyCount = 0;
                    try {
                      applyCount = Number((typeof window !== 'undefined' && window.__WINETOKEN_APPLY_COUNT__) || 0) || 0;
                    } catch (_) {}
                    const remote = resolveRemote();
                    const settings = resolveSettings();
                    let settingsMutate = false;
                    try { settingsMutate = Boolean(settings && typeof settings.mutate === 'function'); } catch (_) {}
                    let credentials = false;
                    let credentialsMethods = [];
                    try {
                      const c = resolveCredentials();
                      credentials = Boolean(c);
                      if (c) {
                        credentialsMethods = ['set', 'get', 'delete', 'unset', 'describe']
                          .filter((m) => typeof c[m] === 'function');
                      }
                    } catch (_) {}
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
                          const rec = (typeof window !== 'undefined' && window.__WINETOKEN_BASE_URL_SYNC__) || null;
                          return rec ? { ok: Boolean(rec.ok), reason: rec.ok ? '' : String(rec.reason || '') } : null;
                        } catch (_) { return null; }
                      })()
                    };
                  }
                };
              } catch (_) {
                window.__winetoken_provider_config_bridge = null;
              }
            }

            // v2.5.37：双 apply 时按 (slot name, id) 去重；无 ctx.slots 的那次 apply 自然跳过注册。
            // Phase A：0.3.x 插槽名/DOM 层级可能变化，逐槽 try/catch 隔离——
            // 一个插槽失败不能拖垮其余两个（H5 最小可用）。
            if (ctx && ctx.slots && typeof ctx.slots.inject === 'function') {
              const safeSlotInject = (slotName, factory) => {
                try {
                  const result = ctx.slots.inject(slotName, factory);
                  if (result && typeof result.then === 'function') {
                    result.catch((err) => {
                      try { console.warn('[WineToken] 插槽异步挂载失败:', slotName, err && err.message); } catch (_) {}
                    });
                  }
                  return result;
                } catch (err) {
                  try { console.warn('[WineToken] 插槽挂载跳过:', slotName, err && err.message); } catch (_) {}
                  return null;
                }
              };

              // 1. 状态栏余额与账户中心
              // v2.5.57：会话级插槽随对话入口卸载/重挂，注册 disposer 时清掉 claim，
              // 保证新会话/重挂后胶囊重新注册（避免 claimSlot 永久占位导致默认缺失）。
              safeSlotInject('conversation.composer.dock', function* () {
                if (!claimSlot('conversation.composer.dock', 'winetoken-balance')) return;
                yield ctx.slots.register({
                  name: 'conversation.composer.dock',
                  id: 'winetoken-balance',
                  order: 2
                }, WineTokenPill);
                yield () => {
                  try {
                    const set = window.__WINETOKEN_SLOTS_REGISTERED__;
                    if (set) delete set['conversation.composer.dock::winetoken-balance'];
                  } catch (_) {}
                };
              });

            }
          }
        };
      }
    });
    if (__wtLoadResult && typeof __wtLoadResult.catch === 'function') {
      __wtLoadResult.catch((err) => {
        try { console.warn('[WineToken] 模块注册被宿主拒绝:', err && err.message); } catch (_) {}
        try { if (typeof window !== 'undefined') window.__WINETOKEN_CLIENT_MODULE_STATE__ = 'load-rejected'; } catch (_) {}
      });
    }
    } catch (loadErr) {
      try { console.warn('[WineToken] 模块注册同步失败:', loadErr && loadErr.message); } catch (_) {}
      try { if (typeof window !== 'undefined') window.__WINETOKEN_CLIENT_MODULE_STATE__ = 'load-threw'; } catch (_) {}
    }
    __wtModuleRegistered = true;
    __wtMarkState('registered');
    __wtTeardown();
  }

  // v2.5.42 A：注册辅助 —— setter 陷阱（宿主赋值 loader 即触发）+ 有界重试（宿主用 defineProperty 安装时兜底）。
  var __wtTrapInstalled = false;
  var __wtOriginalDesc = null;
  var __wtHadOriginal = false;
  var __wtRetryTimer = null;
  var __wtWaitedMs = 0;
  var __wtMaxWaitMs = 5000;
  var __wtRetryStepMs = 100;
  var __wtWarned = false;

  function __wtTeardown() {
    if (__wtTrapInstalled) {
      try {
        if (__wtHadOriginal && __wtOriginalDesc && 'value' in __wtOriginalDesc) {
          Object.defineProperty(window, __wtLoaderKey, Object.assign({}, __wtOriginalDesc, { value: window[__wtLoaderKey] }));
        } else if (__wtHadOriginal && __wtOriginalDesc) {
          Object.defineProperty(window, __wtLoaderKey, __wtOriginalDesc);
        } else {
          Object.defineProperty(window, __wtLoaderKey, { configurable: true, enumerable: true, writable: true, value: window[__wtLoaderKey] });
        }
      } catch (_) {}
      __wtTrapInstalled = false;
    }
    if (__wtRetryTimer) { try { clearTimeout(__wtRetryTimer); } catch (_) {} __wtRetryTimer = null; }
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
        get: function () { return stored; },
        set: function (value) {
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
    try { loader = window[__wtLoaderKey]; } catch (_) {}
    if (loader && typeof loader.load === 'function') {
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
        __wtMarkState('timeout');
        if (typeof console !== 'undefined' && console.warn) {
          try { console.warn('[WineToken] 模块注册超时：等待宿主 __ModuleLoader__ 超过 ' + __wtMaxWaitMs + 'ms 仍未就绪，插件 UI 未挂载。请检查宿主加载时序（本版本不会自动 reload）。'); } catch (_) {}
        }
      }
      return;
    }
    __wtRetryTimer = setTimeout(function () {
      __wtRetryTimer = null;
      __wtWaitedMs += __wtRetryStepMs;
      if (!__wtTryRegister()) __wtScheduleRetry();
    }, __wtRetryStepMs);
  }

  function registerClientModule() {
    if (typeof window === 'undefined') return;
    __wtMarkState('pending');
    if (!__wtTryRegister()) {
      __wtInstallSetterTrap();
      __wtScheduleRetry();
    }
  }
  registerClientModule();

  if (typeof module !== 'undefined') {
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
