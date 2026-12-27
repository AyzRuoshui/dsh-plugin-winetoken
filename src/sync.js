// -*- coding: utf-8 -*-
/**
 * WineToken 自动模型同步引擎 (DeepSeek Harness 专属插件)
 * 支持一次性填写 API Key、开机自启更新、纯原生零破坏增量合并
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const http = require('http');
const crypto = require('crypto');

const {
  DSH_HOME,
  CREDENTIALS_FILE,
  CORDIS_PATCH_FILE,
  DEFAULT_BASE_URL,
  getResolvedBaseUrl,
  hasExplicitBaseEntry,
  resolveApiKey,
  saveApiKey,
  saveCredentialsRef,
  readCredentialsRefs,
  deleteCredentialsRef
} = require('./credentials.js');

const {
  mergeProviderIntoPatchContent,
  cleanWineTokenFromPatchContent,
  inspectPatchState,
  getBaselineModels,
  sanitizeModelDisplayName
} = require('./patch-engine.js');

const BASE_DIR = __dirname;
const CONFIG_PATH = path.join(BASE_DIR, 'config.json');
const PLUGIN_VERSION = (() => {
  try { return String(require('../package.json').version || 'unknown'); } catch (_) { return 'unknown'; }
})();

const { parseModelList, isNonChatModel } = require('./parser');
// Phase A 双版本兼容：模型条目按宿主 PiAiModelProfile 形状归一（0.3.x 严格校验兜底）
const { detectHostMode, normalizeModelProfile } = require('./host-compat.js');

const EFFORT_KEYS = ['low', 'medium', 'high', 'max'];

// 服务器 Manifest 下发的档位是第一数据源：仅保留宿主接受的 low/medium/high/max；空集合返回 null 走本地兜底（DeepSeek 四档）
function sanitizeServerEfforts(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const k of EFFORT_KEYS) {
    if (typeof raw[k] === 'string' && raw[k]) out[k] = raw[k];
  }
  return Object.keys(out).length ? out : null;
}

/**
 * v2.5.34 allowlist 闸门：宿主 chat 列表的唯一准入依据。
 * 数据源优先级：index.js 拉取到的 manifest.chatModels（内存）→
 * ~/.dsh/storages/winetoken_manifest.json 缓存 → 插件自带离线基线（getBaselineModels）。
 * 只有 allowlist 内、且未被非对话黑名单命中的 id 才能写进 llm-pi-ai provider 的 models。
 */
let _manifestChatIdCache = null;

function extractChatIds(chatModels) {
  return (Array.isArray(chatModels) ? chatModels : [])
    .filter(m => m && typeof m.id === 'string' && m.enabled !== false && !isNonChatModel(m.id))
    .map(m => m.id);
}

/** index.js 拿到线上/缓存 manifest 后调用，刷新内存 allowlist。传空数组等价重置。 */
function setManifestChatModels(chatModels) {
  const ids = extractChatIds(chatModels);
  _manifestChatIdCache = ids.length ? ids : null;
  return ids;
}

function getChatAllowlist() {
  if (_manifestChatIdCache && _manifestChatIdCache.length) return new Set(_manifestChatIdCache);
  try {
    const cacheFile = path.join(os.homedir(), '.dsh', 'storages', 'winetoken_manifest.json');
    if (fs.existsSync(cacheFile)) {
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const ids = extractChatIds(cached && cached.chatModels);
      if (ids.length) {
        _manifestChatIdCache = ids;
        return new Set(ids);
      }
    }
  } catch (_) {}
  return new Set(getBaselineModels().map(m => m.id));
}

/** 唯一的宿主写入闸门：manifest allowlist + 非对话黑名单双保险。 */
function filterAllowedChatModels(models) {
  const allow = getChatAllowlist();
  return (Array.isArray(models) ? models : []).filter(m => {
    const id = (m && typeof m === 'object') ? m.id : m;
    return typeof id === 'string' && allow.has(id) && !isNonChatModel(id);
  });
}

/** 解析要写进宿主 provider 的明文 key：显式参数 > 环境变量/凭据 refs。 */
function resolveProviderApiKey(explicit) {
  const raw = typeof explicit === 'string' ? explicit.trim() : '';
  if (raw) return raw;
  try {
    const info = resolveApiKey({ autoAlias: true });
    if (info && info.apiKey) return String(info.apiKey).trim();
  } catch (_) {}
  return '';
}

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 日志只允许打印 key 长度/sha 前缀，绝不打印原文。 */
function keyFingerprint(key) {
  const raw = String(key || '');
  try {
    return `len=${raw.length} sha=${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 8)}`;
  } catch (_) {
    return `len=${raw.length}`;
  }
}

function buildManifestModels(chatModels) {
  return (Array.isArray(chatModels) ? chatModels : [])
    .filter(m => m && typeof m.id === 'string' && m.enabled !== false && !isNonChatModel(m.id))
    .map(m => {
      const item = {
        id: m.id,
        name: sanitizeModelDisplayName(m.name, m.id),
        contextWindow: m.contextWindow || 131072,
        maxTokens: m.maxTokens || 16384,
        input: m.vision ? ['text', 'image'] : ['text']
      };
      const serverEfforts = sanitizeServerEfforts(m.reasoningEfforts);
      if (serverEfforts) {
        item.reasoningEfforts = serverEfforts;
      } else if (m.reasoning) {
        // 旧版服务器/本地缓存无档位字段时的兜底：deepseek 家族四档 (含 max)，其余三档
        item.reasoningEfforts = m.id.includes('deepseek')
          ? { low: 'low', medium: 'medium', high: 'high', max: 'max' }
          : { low: 'low', medium: 'medium', high: 'high' };
      }
      return item;
    });
}

function resolveLlmPiAiEntry(ctx) {
  const editor = ctx && typeof ctx.get === 'function' ? ctx.get('configEditor') : null;
  if (!editor || typeof editor.entries !== 'function') return null;
  return editor.entries().find(entry => entry && entry.options && entry.options.id === 'llm-pi-ai') || null;
}

async function applyProviderModelsWithConfigEditor(ctx, models) {
  if (!ctx || typeof ctx.get !== 'function') return false;
  const editor = ctx.get('configEditor');
  const entry = resolveLlmPiAiEntry(ctx);
  if (!editor || typeof editor.edit !== 'function' || !entry || !entry.fiber) return false;

  // v2.5.34：allowlist 闸门（主存活路径）。过滤为空则整块跳过，绝不用未分区模型污染宿主列表。
  const allowedModels = filterAllowedChatModels(models);
  if (!allowedModels.length) {
    console.warn('[WineToken Sync] allowlist 闸门后无 chat 模型，跳过 configEditor 写入');
    return false;
  }

  // Phase A：0.3.x 下只发 PiAiModelProfile 允许字段，避免 strict 校验整块拒绝 provider。
  // legacy 分支 normalizeModelProfile(strict=false) 原样保留所有历史字段，0.2.x 不回归。
  const detected = detectHostMode(ctx);
  const strictV03 = detected.mode === 'v03';
  const sanitizedModels = allowedModels.map(m => {
    const withName = (m && typeof m === 'object')
      ? { ...m, name: sanitizeModelDisplayName(m.name, m.id) }
      : m;
    return normalizeModelProfile(withName, { strict: strictV03 }) || withName;
  });

  // v2.5.36：configEditor 只更新模型/基础字段，绝不新增、覆盖或删除鉴权字段。
  // 第三个参数 apiKey 仅为兼容旧调用点保留，已彻底忽略——旧 key 再也不能冲掉
  // 客户端经 remote.settings 写入的字面 apiKey。
  await editor.edit(entry, (current) => {
    const providers = { ...(current.providers || {}) };
    const existing = providers.winetoken || {};
    const next = {
      ...existing,
      displayName: 'WineToken (全平台推理模型)',
      api: 'openai-completions',
      baseURL: getResolvedBaseUrl(),
      defaultContextWindow: 1000000,
      defaultMaxTokens: 128000,
      models: sanitizedModels
    };
    // v2.5.41：去掉「仅首建补 env」限制——无条件补 apiKeyEnv 指针；
    // ...existing 保留既有字面 apiKey（含空串 cleared），不与指针冲突。
    next.apiKeyEnv = 'WINETOKEN_API_KEY';
    providers.winetoken = next;
    return { ...current, providers };
  });
  return true;
}

/**
 * 原生请求 WineToken 网关模型列表
 */
function fetchModels(baseUrl, apiKey) {
  return new Promise((resolve, reject) => {
    const url = baseUrl.endsWith('/') ? baseUrl + 'models' : baseUrl + '/models';
    const client = url.startsWith('https:') ? https : http;
    const req = client.get(url, {
      headers: {
        'Authorization': 'Bearer ' + apiKey.trim(),
        'User-Agent': 'WineToken-DSH-Plugin/' + PLUGIN_VERSION,
        'Accept': 'application/json'
      },
      timeout: 10000
    }, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(body);
          if (json && json.data && Array.isArray(json.data)) {
            resolve(json.data);
          } else if (Array.isArray(json)) {
            resolve(json);
          } else {
            reject(new Error('网关返回数据异常: ' + body.slice(0, 100)));
          }
        } catch (e) {
          reject(new Error('解析网关模型列表失败: ' + e.message));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('请求网关模型超时'));
    });
  });
}

/**
 * 读取或初始化插件配置 (支持从凭据文件与环境变量自动反查兜底)
 */
function loadConfig() {
  let cfg = {
    apiKey: '',
    baseUrl: getResolvedBaseUrl(),
    providerId: 'winetoken',
    providerDisplayName: 'WineToken (全平台推理模型)',
    syncIntervalMinutes: 1,
    filterNonChatModels: true
  };

  if (fs.existsSync(CONFIG_PATH)) {
    try {
      const saved = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
      cfg = { ...cfg, ...saved };
    } catch (e) {
      console.warn('警告: 读取 config.json 失败，使用默认配置:', e.message);
    }
  }

  // 用户选定入口优先于历史 config.json 回写：防止同步/补丁把「大陆」选择冲回主站。
  // 显式命令行 --url 仍在下方解析，保留最高优先级。
  if (hasExplicitBaseEntry()) {
    cfg.baseUrl = getResolvedBaseUrl();
  }

  // 支持命令行参数覆盖: --key sk-xxx, --url https://...
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--key' && args[i + 1]) {
      cfg.apiKey = args[i + 1];
      i++;
    } else if (args[i] === '--url' && args[i + 1]) {
      cfg.baseUrl = args[i + 1];
      i++;
    }
  }

  // 凭据反查兜底：若 config.json 中 apiKey 为空，自动从环境变量与 ~/.dsh/.credentials.yaml 探测
  if (!cfg.apiKey || !cfg.apiKey.trim()) {
    const resolved = resolveApiKey({ autoAlias: true });
    if (resolved && resolved.hasKey) {
      cfg.apiKey = resolved.apiKey;
    }
  }

  return cfg;
}

/**
 * 解析定时同步轮询间隔 (分钟)
 * 优先级: syncIntervalMinutes > 兼容旧 syncIntervalHours > 默认 5 分钟; 最小 1 分钟
 */
function resolveSyncIntervalMinutes(cfg) {
  const source = cfg || {};
  const minutes = Number(source.syncIntervalMinutes);
  if (Number.isFinite(minutes) && minutes > 0) {
    return Math.max(1, Math.floor(minutes));
  }
  const legacyHours = Number(source.syncIntervalHours);
  if (Number.isFinite(legacyHours) && legacyHours > 0) {
    return Math.max(1, Math.round(legacyHours * 60));
  }
  return 1;
}

/**
 * 保存配置回文件 (严格对 apiKey 实施脱敏置空，坚守开源代码仓库安全红线)
 */
function saveConfig(cfg) {
  try {
    const safeConfig = { ...cfg, apiKey: '' };
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(safeConfig, null, 2), 'utf-8');
  } catch (e) {
    console.error('保存 config.json 失败:', e.message);
  }
}

/**
 * 更新 ~/.dsh/.credentials.yaml (复用 credentials 中枢安全实现)
 */
function updateCredentials(apiKey, envKeyName = 'WINETOKEN_API_KEY') {
  return saveCredentialsRef(envKeyName, apiKey);
}

function writeFileAtomic(targetPath, content) {
  const dir = path.dirname(targetPath);
  const tmpPath = path.join(dir, `.${path.basename(targetPath)}.tmp.${process.pid}.${Date.now()}`);
  try {
    fs.writeFileSync(tmpPath, content, 'utf-8');
    fs.renameSync(tmpPath, targetPath);
  } catch (_) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_ignored) {}
    fs.writeFileSync(targetPath, content, 'utf-8');
  }
}

/**
 * v2.5.36：读取 patch 里 provider 的鉴权形态。
 * hasApiKey 以「行是否存在」判定，因此 apiKey: "" 的空串也能识别为 cleared 态。
 */
function readExistingProviderAuthFromPatch(content, pId = 'winetoken') {
  const out = { found: false, hasApiKey: false, apiKey: '', hasApiKeyEnv: false, apiKeyEnv: '' };
  if (!content) return out;
  const lines = content.split(/\r?\n/);
  const providerRe = new RegExp(`^([ \\t]+)${escapeRegex(pId)}:\\s*$`, 'i');
  let inProvider = false;
  let providerIndent = -1;
  for (const line of lines) {
    const m = line.match(providerRe);
    if (m) {
      inProvider = true;
      providerIndent = m[1].length;
      out.found = true;
      continue;
    }
    if (!inProvider) continue;
    const indent = (line.match(/^[ \t]*/) || [''])[0].length;
    if (line.trim() && indent <= providerIndent) {
      inProvider = false;
      continue;
    }
    const km = line.match(/^[ \t]+apiKey:[ \t]*['"]?([^'"\r\n#]*)['"]?[ \t]*$/);
    if (km) {
      out.hasApiKey = true;
      out.apiKey = km[1].trim();
      continue;
    }
    const em = line.match(/^[ \t]+apiKeyEnv:[ \t]*['"]?([^'"\r\n#]*)['"]?[ \t]*$/);
    if (em) {
      out.hasApiKeyEnv = true;
      out.apiKeyEnv = em[1].trim();
    }
  }
  return out;
}

/** 兼容旧调用点：只取字面 key 字符串。 */
function readExistingApiKeyFromPatch(content) {
  return readExistingProviderAuthFromPatch(content).apiKey;
}

/** 从宿主 configEditor 条目或 cordis.patch.yml 读出 winetoken provider 当前鉴权形态。 */
function readWinetokenProviderConfig(ctx) {
  // 1. 宿主 configEditor 条目（若真机条目暴露 config/value）
  try {
    const entry = resolveLlmPiAiEntry(ctx);
    const cfg = entry && (entry.config || entry.value || (entry.options && entry.options.config));
    if (cfg && cfg.providers && cfg.providers.winetoken) {
      const p = cfg.providers.winetoken;
      return {
        found: true,
        hasApiKey: Object.prototype.hasOwnProperty.call(p, 'apiKey'),
        apiKey: p.apiKey == null ? '' : String(p.apiKey),
        hasApiKeyEnv: Object.prototype.hasOwnProperty.call(p, 'apiKeyEnv'),
        apiKeyEnv: p.apiKeyEnv == null ? '' : String(p.apiKeyEnv)
      };
    }
  } catch (_) {}

  // 2. remote.settings 的落盘点：cordis.patch.yml（文本解析，零依赖）
  try {
    if (fs.existsSync(CORDIS_PATCH_FILE)) {
      return readExistingProviderAuthFromPatch(fs.readFileSync(CORDIS_PATCH_FILE, 'utf8'));
    }
  } catch (_) {}
  return null;
}

/**
 * v2.5.36 宿主侧镜像：把 provider 的字面 apiKey 同步到 ~/.dsh/.credentials.yaml，
 * 让工具侧 getApiKey()（走 resolveApiKey）与对话侧用同一把 key。
 * cleared 态删除 ref；env 态不碰文件。日志只许打印长度/sha 前缀。
 */
function syncProviderKeyToCredentials(ctx) {
  const provider = readWinetokenProviderConfig(ctx);
  if (!provider || !provider.found) return { mode: 'absent', changed: false };
  if (!provider.hasApiKey) return { mode: 'env', changed: false };

  const key = String(provider.apiKey || '').trim();
  const current = readCredentialsRefs().WINETOKEN_API_KEY || '';
  if (key) {
    if (key !== current) {
      saveCredentialsRef('WINETOKEN_API_KEY', key);
      console.log(`[WineToken Sync] 宿主镜像：字面 key 已写入 credentials (${keyFingerprint(key)})`);
      return { mode: 'literal', changed: true };
    }
    return { mode: 'literal', changed: false };
  }
  if (current) {
    deleteCredentialsRef('WINETOKEN_API_KEY');
    console.log(`[WineToken Sync] 宿主镜像：cleared 态已删除 credentials ref (旧值 ${keyFingerprint(current)})`);
    return { mode: 'cleared', changed: true };
  }
  return { mode: 'cleared', changed: false };
}

/**
 * 更新 ~/.dsh/profiles/desktop/cordis.patch.yml
 * 采用原生 PatchEngine 实施增量合并，100% 保护用户现有 provider (如 zhaizhu) 与已有注释
 */
function updateCordisPatch(providerConfig, options = {}) {
  const targetPatchFile = (options && options.patchFile) || CORDIS_PATCH_FILE;
  const desktopProfileDir = path.dirname(targetPatchFile);
  if (!fs.existsSync(desktopProfileDir)) {
    fs.mkdirSync(desktopProfileDir, { recursive: true });
  }

  let originalContent = '';
  let hasExistingFile = false;
  if (fs.existsSync(targetPatchFile)) {
    try {
      originalContent = fs.readFileSync(targetPatchFile, 'utf-8');
      hasExistingFile = true;
    } catch (e) {
      console.warn('读取 cordis.patch.yml 失败:', e.message);
    }
  }

  // v2.5.34：allowlist 闸门（patch 写入槽）。过滤为空则跳过整块写入，防未分区模型混入。
  const allowedModels = filterAllowedChatModels(providerConfig.models);
  if (!allowedModels.length) {
    console.warn('[WineToken Sync] allowlist 闸门后无 chat 模型，跳过 cordis.patch.yml 写入');
    return false;
  }

  // v2.5.41：去 auth 互斥锁死 + 自愈——winetoken provider 无条件发射 apiKeyEnv 指针；
  //  patch 已处于字面态（含空串 cleared）时保留既有 apiKey 与之并存，下一次任意同步自动补回指针。
  //  env 值的错值/缺失一律纠正为调用点传入的 canonical（恒为 WINETOKEN_API_KEY）。
  const existingAuth = readExistingProviderAuthFromPatch(originalContent, providerConfig.id || 'winetoken');
  const envName = providerConfig.apiKeyEnv || 'WINETOKEN_API_KEY';
  const auth = { apiKeyEnv: envName };
  if (existingAuth.hasApiKey) {
    auth.apiKey = existingAuth.apiKey;
  }

  const targetConfig = {
    id: providerConfig.id || 'winetoken',
    displayName: providerConfig.displayName || 'WineToken (全平台推理模型)',
    api: 'openai-completions',
    baseURL: providerConfig.baseURL || getResolvedBaseUrl(),
    ...auth,
    defaultContextWindow: providerConfig.defaultContextWindow || 1000000,
    defaultMaxTokens: providerConfig.defaultMaxTokens || 128000,
    models: allowedModels
  };

  const newContent = mergeProviderIntoPatchContent(originalContent, targetConfig);

  // 严格幂等性检查：若无文本改动，绝对不重新写盘
  if (newContent === originalContent) {
    console.log(`[模型同步] Provider [${targetConfig.id}] 模型与配置未变更，保持只读跳过写盘 (保护 YAML 用户注释)。`);
    return true;
  }

  // 覆写已存在且内容实际发生变更的 cordis.patch.yml 前，仅在 .bak 不存在时写入一次性备份
  const backupFile = `${targetPatchFile}.bak`;
  if (hasExistingFile && !fs.existsSync(backupFile)) {
    try {
      fs.accessSync(desktopProfileDir, fs.constants.W_OK);
      fs.writeFileSync(backupFile, originalContent, 'utf-8');
      console.log(`[模型同步] 已创建一次性原始备份: ${backupFile}`);
    } catch (bakErr) {
      console.warn(`[模型同步] 创建备份失败 (${backupFile}):`, bakErr.message);
    }
  }

  writeFileAtomic(targetPatchFile, newContent);
  console.log(`[模型注入] 已成功增量注入/更新 Provider [${targetConfig.id}] (共 ${targetConfig.models.length} 个模型) 到 cordis.patch.yml`);
  return true;
}

/**
 * 确保用户层 cordis.patch.yml 中包含基线静态模型 (结构完整性判定 + 脏残留自愈)
 */
function ensureBaselineProviderInPatch(options = {}) {
  try {
    const targetPatchFile = (options && options.patchFile) || CORDIS_PATCH_FILE;
    let originalContent = '';
    if (fs.existsSync(targetPatchFile)) {
      originalContent = fs.readFileSync(targetPatchFile, 'utf-8');
    }

    // 仅当结构完整、单一且无重复/游离注释/空骨架时跳过，避免覆盖动态同步后的在线模型清单
    if (originalContent) {
      const state = inspectPatchState(originalContent);
      if (state.isCleanSingleWineToken) {
        return true;
      }
    }

    const baselineModels = getBaselineModels();
    // v2.5.41：自愈只写模型/基础字段。鉴权形态交给 updateCordisPatch——它无条件补 apiKeyEnv、
    // 保留既有字面 key，也不把宿主旧 key 注入。
    updateCordisPatch({
      id: 'winetoken',
      displayName: 'WineToken (全平台推理模型)',
      baseURL: getResolvedBaseUrl(),
      models: baselineModels
    }, { patchFile: targetPatchFile });
    return true;
  } catch (err) {
    console.warn('[WineToken Sync] 注入基线模型异常:', err.message);
    return false;
  }
}

/**
 * 从 cordis.patch.yml 安全清除所有 WineToken 注入段与游离注释（幂等、无变更不备份不写盘）
 */
function cleanupCordisPatchFile(options = {}) {
  const patchFile = (options && options.patchFile) || CORDIS_PATCH_FILE;
  const dryRun = Boolean(options && options.dryRun);
  const backup = !options || options.backup !== false;

  if (!fs.existsSync(patchFile)) {
    return {
      exists: false,
      changed: false,
      status: 'already_clean',
      dryRun,
      patchFile,
      backupFile: null,
      stats: null
    };
  }

  const originalContent = fs.readFileSync(patchFile, 'utf-8');
  const cleanResult = cleanWineTokenFromPatchContent(originalContent);

  if (!cleanResult.changed) {
    return {
      exists: true,
      changed: false,
      status: 'already_clean',
      dryRun,
      patchFile,
      backupFile: null,
      stats: cleanResult.stats,
      content: cleanResult.content
    };
  }

  if (dryRun) {
    return {
      exists: true,
      changed: true,
      status: 'cleaned',
      dryRun: true,
      patchFile,
      backupFile: null,
      stats: cleanResult.stats,
      content: cleanResult.content
    };
  }

  let createdBackup = null;
  const backupFile = `${patchFile}.bak`;
  if (backup && !fs.existsSync(backupFile)) {
    try {
      fs.accessSync(path.dirname(patchFile), fs.constants.W_OK);
      fs.writeFileSync(backupFile, originalContent, 'utf-8');
      createdBackup = backupFile;
    } catch (bakErr) {
      console.warn(`[WineToken Cleanup] 创建备份失败 (${backupFile}):`, bakErr.message);
    }
  }

  writeFileAtomic(patchFile, cleanResult.content);
  const s = cleanResult.stats;
  console.log(
    `[WineToken Cleanup] 已清理 ${patchFile} (managed=${s.managedBlocksRemoved}, comments=${s.commentsRemoved}, pluginEntries=${s.pluginEntriesRemoved}, providers=${s.providersRemoved}, emptyLlmEntries=${s.emptyLlmEntriesRemoved})`
  );

  return {
    exists: true,
    changed: true,
    status: 'cleaned',
    dryRun: false,
    patchFile,
    backupFile: createdBackup,
    stats: cleanResult.stats,
    content: cleanResult.content
  };
}

/**
 * 主执行流程
 */
async function runSync(options = {}) {
  console.log('='.repeat(60));
  console.log(`[WineToken 同步引擎] 任务触发时间: ${new Date().toLocaleString()}`);

  // v2.5.36：有 ctx 时先把 provider 字面 key 镜像进 credentials，避免用旧 key 拉模型。
  if (options && options.ctx) {
    try { syncProviderKeyToCredentials(options.ctx); } catch (_) {}
  }

  const cfg = loadConfig();
  if (options && options.forceNoKey) {
    cfg.apiKey = '';
  }
  if (!cfg.apiKey || !cfg.apiKey.trim()) {
    console.warn('[WineToken Sync] 未检测到 API Key，先确保注入基线静态模型...');
    ensureBaselineProviderInPatch();
    console.warn('[WineToken Sync] 未配置 apiKey，已安全跳过在线同步流程 (杜绝误杀宿主进程 ARCH-03)');
    return { success: false, reason: 'MISSING_API_KEY' };
  }

  // 保存最新的参数
  saveConfig(cfg);

  try {
    console.log(`[网络连接] 正在请求 WineToken 网关: ${cfg.baseUrl}...`);
    const rawModels = await fetchModels(cfg.baseUrl, cfg.apiKey);
    console.log(`[网络响应] 网关返回模型原始条目: ${rawModels.length} 个`);

    // 解析与规格推断
    const parsedModels = parseModelList(rawModels, cfg.filterNonChatModels);
    const allowedModels = filterAllowedChatModels(parsedModels);
    if (!allowedModels.length) {
      console.warn('[WineToken Sync] 网关回退经 allowlist 闸门后无 chat 模型，跳过宿主写入');
      return { success: false, reason: 'NO_ALLOWED_CHAT_MODELS' };
    }
    console.log(`[规格推断] 成功解析可对话推理模型: ${allowedModels.length} 个 (过滤非对话/未分区模型: ${rawModels.length - allowedModels.length} 个)`);

    // 统计推理与多模态
    const reasoningCount = parsedModels.filter(m => !!m.reasoningEfforts).length;
    const visionCount = parsedModels.filter(m => Array.isArray(m.input) && m.input.includes('image')).length;
    console.log(`[能力统计] 推理/思维链模型: ${reasoningCount} 个 | 多模态视觉模型: ${visionCount} 个`);

    // 1. 更新凭据文件：仅当 provider 不是字面态时才用同步解析出的 key 写 ref。
    //    字面态（含 cleared）由 syncProviderKeyToCredentials 负责，绝不能被旧 key 覆盖。
    const envKeyName = 'WINETOKEN_API_KEY';
    let patchAuth = { found: false, hasApiKey: false };
    try {
      if (fs.existsSync(CORDIS_PATCH_FILE)) {
        patchAuth = readExistingProviderAuthFromPatch(fs.readFileSync(CORDIS_PATCH_FILE, 'utf8'));
      }
    } catch (_) {}
    if (!patchAuth.hasApiKey) {
      updateCredentials(cfg.apiKey, envKeyName);
    }

    // 2. 增量更新 cordis.patch.yml（鉴权形态原样保留，不注入旧 key）
    updateCordisPatch({
      id: cfg.providerId || 'winetoken',
      displayName: cfg.providerDisplayName || 'WineToken 聚合平台',
      baseURL: cfg.baseUrl,
      apiKeyEnv: envKeyName,
      models: allowedModels
    });

    console.log('='.repeat(60));
    console.log('[OK] [同步成功] 模型已全部自动映射并生效！DeepSeek Harness HMR 机制将实时刷新界面。');
    return true;
  } catch (err) {
    console.error('[WARN] [同步失败]:', err.message);
    return false;
  }
}

/**
 * 供插件生命周期或外部模块直接调用的注入接口
 */
function syncWithHarness(parsedModels, options = {}) {
  // v2.5.34：所有宿主写入的统一闸门。未分区/非对话模型过滤为空则整块跳过。
  const allowedModels = filterAllowedChatModels(parsedModels);
  if (!allowedModels.length) {
    console.warn('[WineToken Sync] allowlist 闸门后无 chat 模型，跳过宿主写入（防止非对话模型混入）');
    return false;
  }

  // v2.5.36：每轮先镜像，再写宿主模型。删掉旧的 updateCredentials(options.apiKey)，
  // 这是「每分钟用闭包旧 key 重写 credentials」的源头。
  if (options.ctx) {
    try { syncProviderKeyToCredentials(options.ctx); } catch (_) {}
  }

  const cfg = loadConfig();
  const envKeyName = 'WINETOKEN_API_KEY';
  const providerConfig = {
    id: cfg.providerId || 'winetoken',
    displayName: cfg.providerDisplayName || 'WineToken 聚合平台',
    baseURL: cfg.baseUrl || getResolvedBaseUrl(),
    apiKeyEnv: envKeyName,
    models: allowedModels
  };

  if (options.ctx) {
    applyProviderModelsWithConfigEditor(options.ctx, allowedModels)
      .then(used => {
        if (!used) updateCordisPatch(providerConfig);
      })
      .catch(err => {
        console.warn('[WineToken Sync] configEditor 写入失败，回退增量补丁:', err.message);
        updateCordisPatch(providerConfig);
      });
    return true;
  }

  updateCordisPatch(providerConfig);
  return true;
}

// 如果直接运行该脚本
if (require.main === module) {
  runSync();
}

module.exports = {
  buildManifestModels,
  runSync,
  syncWithHarness,
  updateCordisPatch,
  applyProviderModelsWithConfigEditor,
  ensureBaselineProviderInPatch,
  cleanupCordisPatchFile,
  loadConfig,
  resolveSyncIntervalMinutes,
  // v2.5.34 allowlist 闸门（供 index.js 与测试消费）
  setManifestChatModels,
  getChatAllowlist,
  filterAllowedChatModels,
  resolveProviderApiKey,
  // v2.5.36 宿主侧镜像与鉴权形态解析（供 index.js 与测试消费）
  readExistingProviderAuthFromPatch,
  readWinetokenProviderConfig,
  syncProviderKeyToCredentials,
  keyFingerprint
};
