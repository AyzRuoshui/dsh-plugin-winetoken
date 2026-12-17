const { existsSync, readFileSync } = require('fs');
const { homedir } = require('os');
const { join } = require('path');

const { resolveApiKey, getEntryOrigin } = require('./credentials.js');
const {
  buildManifestModels,
  syncWithHarness,
  ensureBaselineProviderInPatch,
  setManifestChatModels,
  filterAllowedChatModels
} = require('./sync.js');

const name = 'dsh-plugin-winetoken';
const inject = ['tools', 'systemPrompt'];

/**
 * 后台模型同步：优先 Manifest 热更新中枢，超时平滑回退 /v1/models
 * 开机与定时轮询共用；写盘由 patch-engine 文本幂等保证，模型无变化时不产生任何扰动
 */
async function backgroundModelSync(apiKey, ctx = null) {
  try {
    const fs = require('fs');

    // v2.5.36：每轮先把 provider 的字面 key 镜像进 credentials，再重新解析当前 key。
    // 不再使用 apply 时闭包捕获的旧 apiKey——换 key 后 1 分钟内即可收敛。
    let currentKey = apiKey;
    try {
      const { syncProviderKeyToCredentials } = require('./sync.js');
      syncProviderKeyToCredentials(ctx);
      const info = resolveApiKey({ autoAlias: true });
      if (info && info.apiKey) currentKey = info.apiKey;
    } catch (_) {}
    if (!currentKey) {
      console.log('[WineToken Plugin] 暂无可用密钥，跳过网络同步（定时器/监视器保持安装，保存密钥后自动收敛）。');
      return;
    }

    // 整站（含清单接口与 /v1/models）都跟随用户在底部钱包区选定的入口。
    const entryOrigin = getEntryOrigin();
    const manifestUrl = entryOrigin + '/api/subscription/models/manifest';
    const gatewayUrl = entryOrigin + '/v1/models';
    const cacheFile = join(homedir(), '.dsh', 'storages', 'winetoken_manifest.json');

    // 1. 优先尝试拉取高精度 Manifest (包含精准 tags、上下文、视觉/推理标记与 Super 隔离)
    try {
      const mfRes = await fetch(manifestUrl, {
        headers: { Authorization: `Bearer ${currentKey}` },
        signal: AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined
      });
      if (mfRes.ok) {
        const mfData = await mfRes.json();
        if (mfData && mfData.ok && Array.isArray(mfData.chatModels) && mfData.chatModels.length > 0) {
          try {
            const storagesDir = join(homedir(), '.dsh', 'storages');
            if (!existsSync(storagesDir)) fs.mkdirSync(storagesDir, { recursive: true });
            const cacheText = JSON.stringify(mfData, null, 2);
            let existingText = '';
            try { existingText = fs.readFileSync(cacheFile, 'utf8'); } catch (_) {}
            if (existingText !== cacheText) {
              fs.writeFileSync(cacheFile, cacheText, 'utf8');
            }
          } catch (_) {}

          // v2.5.34：先把线上分区写入 allowlist 闸门，再构建宿主模型（未分区 id 一律不准入）
          setManifestChatModels(mfData.chatModels);
          const models = buildManifestModels(mfData.chatModels);
          syncWithHarness(models, { quiet: true, apiKey: currentKey, ctx });
          console.log(`[WineToken Plugin] Manifest dynamic sync: ${models.length} chat models active.`);
          return;
        }
      }
    } catch (mfErr) {
      console.warn('[WineToken Plugin] Manifest 拉取失败，尝试读取本地缓存:', mfErr.message);
    }

    try {
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (cached && cached.ok && Array.isArray(cached.chatModels) && cached.chatModels.length > 0) {
        setManifestChatModels(cached.chatModels);
        const models = buildManifestModels(cached.chatModels);
        syncWithHarness(models, { quiet: true, apiKey: currentKey, ctx });
        console.log(`[WineToken Plugin] Manifest cache fallback: ${models.length} chat models active.`);
        return;
      }
    } catch (_) {}

    try {
      const res = await fetch(gatewayUrl, {
        headers: { Authorization: `Bearer ${currentKey}` },
        signal: AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data.data || !Array.isArray(data.data)) return;
      const { parseModels } = require('./parser.js');
      // v2.5.34：网关 /v1/models 是未分区全量列表，必须过闸门；过滤为空则整块跳过写入。
      const models = filterAllowedChatModels(parseModels(data.data));
      if (models && models.length > 0) {
        syncWithHarness(models, { quiet: true, apiKey: currentKey, ctx });
        console.log(`[WineToken Plugin] Gateway model fallback: ${models.length} reasoning models active.`);
      } else {
        console.warn('[WineToken Plugin] Gateway fallback 经 allowlist 闸门后为空，跳过宿主写入');
      }
    } catch (fallbackErr) {
      console.warn('[WineToken Plugin] Gateway model fallback failed:', fallbackErr.message);
    }
  } catch (err) {
    console.warn('[WineToken Plugin] Background model check skipped:', err.message);
  }
}

/**
 * WineToken Harness Host Plugin (CommonJS)
 * 纯原生生命周期随 DSH 容器存亡，开机增量注入基线模型与 SWR 动态 Manifest 热拉取
 */
function apply(ctx) {
  // Phase A：特性探测优先、版本兜底，仅用于日志与适配层分流，不做硬版本切换。
  try {
    const { detectHostMode } = require('./host-compat.js');
    const detected = detectHostMode(ctx);
    console.log(`[WineToken Plugin] Host plugin loaded. mode=${detected.mode} reason=${detected.reason} `
      + `evidence=${JSON.stringify(detected.evidence)}`);
  } catch (_) {}
  console.log('[WineToken Plugin] Host plugin loaded inside DeepSeek Harness Cordis container.');

  // 1. 注入大模型多模态与本地文件工具 (AI 绘图、视频生成、本地只读文件)
  let unregTools = null;
  try {
    const { registerWineTokenTools } = require('./tool.js');
    unregTools = registerWineTokenTools(ctx);
  } catch (err) {
    console.warn('[WineToken Plugin] 注册 Tools 失败:', err.message);
  }

  // 资源与生命周期注销登记 (CORDIS-01, CORDIS-02)
  const timers = [];
  const intervals = [];
  if (ctx && typeof ctx.on === 'function') {
    ctx.on('dispose', () => {
      console.log('[WineToken Plugin] Cordis 容器卸载/重载，执行资源与定时器安全注销');
      timers.forEach(t => clearTimeout(t));
      timers.length = 0;
      intervals.forEach(t => clearInterval(t));
      intervals.length = 0;
      if (typeof unregTools === 'function') {
        unregTools();
      }
    });
  }

  // 2. 无论是否有 Key，开机无条件优先确保用户层 cordis.patch.yml 拥有基线模型 (解决 P0 覆盖问题)
  try {
    ensureBaselineProviderInPatch();
  } catch (baseErr) {
    console.warn('[WineToken Plugin] 开机注入基线模型异常:', baseErr.message);
  }

  // 2.5 凭据文件监视器：密钥出现/变更时自动触发模型同步 (必须在无 Key 提前返回之前安装)
  //     覆盖沙箱版桌面端经由官方 ctx.remote.credentials.set 通道写入的场景
  //     (该通道由 DSH 本地凭据 provider 落盘同一文件)，实现保存后模型列表真正自动同步
  try {
    const fsWatch = require('fs');
    const watchDir = join(homedir(), '.dsh');
    const initialKeyInfo = resolveApiKey({ autoAlias: true });
    let syncDebounce = null;
    let lastKnownKey = (initialKeyInfo && initialKeyInfo.apiKey) || '';

    const triggerResync = () => {
      if (syncDebounce) clearTimeout(syncDebounce);
      syncDebounce = setTimeout(async () => {
        try {
          const info = resolveApiKey({ autoAlias: true });
          const currentKey = (info && info.apiKey) || '';
          if (!currentKey || currentKey === lastKnownKey) return; // 幂等：无变化不同步
          lastKnownKey = currentKey;
          console.log('[WineToken Plugin] 检测到凭据更新 (Remote 通道或外部写入)，自动触发模型同步...');
          const { runSync } = require('./sync.js');
          await runSync({ forceNoKey: false });
        } catch (syncErr) {
          console.warn('[WineToken Plugin] 凭据变更后的自动同步失败:', syncErr && syncErr.message);
        }
      }, 1800);
    };

    if (existsSync(watchDir)) {
      // 监听目录而非文件本身：原子替换/重命名场景下文件级 watcher 会失效
      const credWatcher = fsWatch.watch(watchDir, { persistent: false }, (eventType, filename) => {
        if (filename && String(filename).indexOf('.credentials.yaml') !== -1) {
          triggerResync();
        }
      });
      credWatcher.on('error', () => {});
      if (ctx && typeof ctx.on === 'function') {
        ctx.on('dispose', () => {
          try { credWatcher.close(); } catch (_) {}
        });
      }
    }

    // v2.5.36 profile patch 目录监视器：客户端经 remote.settings 写入
    // cordis.patch.yml 的瞬间就能被宿主感知并镜像，不依赖 1 分钟轮询。
    // 只在镜像确实 changed 时同步模型；否则 configEditor 每轮重写 patch 会造成自激循环。
    const profileDir = join(homedir(), '.dsh', 'profiles', 'desktop');
    let profileDebounce = null;
    const triggerProfileSync = () => {
      if (profileDebounce) clearTimeout(profileDebounce);
      profileDebounce = setTimeout(async () => {
        try {
          // v2.5.68：优先消费 settings 通道的更新命令（0.3.x 渲染端经 requestUpdate 写入）。
          // 幂等由 update-bridge 的 nonce 记录保证；无命令/已消费时零开销。
          try {
            const { consumeSettingsCommand } = require('./update-bridge.js');
            const cmdRes = await consumeSettingsCommand(ctx);
            if (cmdRes && cmdRes.consumed) {
              console.log(`[WineToken Plugin] settings 通道更新命令已消费 (v${cmdRes.version}): ok=${cmdRes.ok}`);
            }
          } catch (_) {}
          const { syncProviderKeyToCredentials, runSync } = require('./sync.js');
          const mirror = syncProviderKeyToCredentials(ctx);
          if (!mirror.changed) return;
          const info = resolveApiKey({ autoAlias: true });
          const currentKey = (info && info.apiKey) || '';
          if (!currentKey) return;
          console.log('[WineToken Plugin] 检测到 profile patch 鉴权变更，立即镜像并同步模型...');
          await runSync({ ctx });
        } catch (profileErr) {
          console.warn('[WineToken Plugin] profile patch 变更后的处理失败:', profileErr && profileErr.message);
        }
      }, 1800);
    };
    if (existsSync(profileDir)) {
      const profileWatcher = fsWatch.watch(profileDir, { persistent: false }, (eventType, filename) => {
        if (filename && String(filename).indexOf('cordis.patch.yml') !== -1) {
          triggerProfileSync();
        }
      });
      profileWatcher.on('error', () => {});
      if (ctx && typeof ctx.on === 'function') {
        ctx.on('dispose', () => {
          try { profileWatcher.close(); } catch (_) {}
        });
      }
    }
  } catch (watchErr) {
    console.warn('[WineToken Plugin] 凭据/profile 监视器初始化失败 (不影响其他功能):', watchErr.message);
  }

  // 3. 统一凭据中枢解析 API Key (兼容 WINETOKEN_API_KEY 与 ZHAIZHU_API_KEY 别名)
  const keyInfo = resolveApiKey({ autoAlias: true });
  const apiKey = keyInfo.apiKey;

  // v2.5.36：定时器无条件安装。开机无 key 的新用户在账户中心保存密钥后，
  // profile patch 监视器会拉起镜像与同步；不再因为「开机无 key」而永远不装定时器。
  if (!apiKey) {
    console.log('[WineToken Plugin] 未检测到 API Key，已保底注入离线基线模型。定时器与监视器保持安装，账户中心保存密钥后自动收敛。');
  } else {
    console.log(`[WineToken Plugin] 成功识别凭据 (来源: ${keyInfo.keyName})，准备启动后台动态模型同步...`);
  }

  // 延后 2 秒在后台静默检查模型 (优先对接 Manifest 热更新中枢，断网自动回退)
  const modelTimer = setTimeout(() => { backgroundModelSync(apiKey, ctx); }, 2000);
  timers.push(modelTimer);

  // 定时模型同步轮询：New-API 上架/下架 -> 服务端 Manifest 变化 -> 一个周期内自动同步至用户侧
  // 模型无变化时 patch-engine 文本比对直接跳过写盘，不触发任何热加载扰动
  try {
    const { loadConfig, resolveSyncIntervalMinutes } = require('./sync.js');
    const intervalMinutes = resolveSyncIntervalMinutes(loadConfig());
    const syncInterval = setInterval(() => { backgroundModelSync(apiKey, ctx); }, intervalMinutes * 60 * 1000);
    intervals.push(syncInterval);
    console.log(`[WineToken Plugin] 定时模型同步轮询已启动 (每 ${intervalMinutes} 分钟)，New-API 上架/下架将自动同步至用户侧。`);
  } catch (intervalErr) {
    console.warn('[WineToken Plugin] 定时同步轮询启动失败 (不影响开机同步):', intervalErr.message);
  }

  // 延后 5 秒在后台安全核验官方版本 (L3 只读检查：仅写状态文件供弹窗消费，绝不静默覆盖代码)
  const updateTimer = setTimeout(() => {
    try {
      const { checkAndUpdate } = require('./updater.js');
      checkAndUpdate({ quiet: true });
    } catch (_) {}
  }, 5000);
  timers.push(updateTimer);

  // v2.5.54：恢复每 4 小时只读检查（连续失败 3 次后按 12h 退避），与模型同步轮询同样登记清理
  let updateTick = 0;
  try {
    const updateInterval = setInterval(() => {
      try {
        const { checkAndUpdate, checkIntervalMs } = require('./updater.js');
        updateTick += 1;
        if (checkIntervalMs() >= 12 * 60 * 60 * 1000 && (updateTick % 3 !== 0)) return;
        checkAndUpdate({ quiet: true });
      } catch (_) {}
      // v2.5.68：轮询兜底消费 settings 通道命令（防 profile watcher 错过原子替换等场景）。
      try {
        const { consumeSettingsCommand } = require('./update-bridge.js');
        consumeSettingsCommand(ctx).then((r) => {
          if (r && r.consumed) console.log(`[WineToken Plugin] 轮询通道消费更新命令 (v${r.version}): ok=${r.ok}`);
        }).catch(() => {});
      } catch (_) {}
    }, 4 * 60 * 60 * 1000);
    intervals.push(updateInterval);
  } catch (intervalErr) {
    console.warn('[WineToken Plugin] 版本检查轮询启动失败 (不影响开机检查):', intervalErr.message);
  }

  // v2.5.54：用户点击弹窗「立即更新」后写命令文件到 storages，Node 侧 watch 到才安装。
  // 校验 action/nonce/version 由 updater.consumeCommand 负责；开机与轮询永不触发安装。
  try {
    const fsWatch = require('fs');
    const { storagesDir, COMMAND_FILE_NAME, consumeCommand } = require('./updater.js');
    const storages = storagesDir();
    if (existsSync(storages)) {
      let cmdDebounce = null;
      const cmdWatcher = fsWatch.watch(storages, { persistent: false }, (eventType, filename) => {
        if (filename && String(filename).indexOf(COMMAND_FILE_NAME) !== -1) {
          if (cmdDebounce) clearTimeout(cmdDebounce);
          cmdDebounce = setTimeout(async () => {
            try {
              const result = await consumeCommand();
              if (result && result.ok) console.log('[WineToken Plugin] 可信更新完成，请重载窗口生效。');
            } catch (cmdErr) {
              console.warn('[WineToken Plugin] 更新命令处理失败:', cmdErr && cmdErr.message);
            }
          }, 300);
        }
      });
      cmdWatcher.on('error', () => {});
      if (ctx && typeof ctx.on === 'function') {
        ctx.on('dispose', () => { try { cmdWatcher.close(); } catch (_) {} });
      }
    }
  } catch (watchErr) {
    console.warn('[WineToken Plugin] 更新命令监视器初始化失败 (不影响其他功能):', watchErr.message);
  }

  // v2.5.68：apply 末尾也做一次命令消费尝试（开机即可拿到上会话遗留的未消费命令）。
  try {
    const { consumeSettingsCommand } = require('./update-bridge.js');
    consumeSettingsCommand(ctx).then((r) => {
      if (r && r.consumed) console.log(`[WineToken Plugin] 开机消费遗留更新命令 (v${r.version}): ok=${r.ok}`);
    }).catch(() => {});
  } catch (_) {}

  // v2.5.36：apply 末尾立刻做一次镜像，重启后无需等 1 分钟即可把 provider 字面 key
  // 同步到 credentials，让工具侧与对话侧同 key。
  try {
    const { syncProviderKeyToCredentials } = require('./sync.js');
    syncProviderKeyToCredentials(ctx);
  } catch (mirrorErr) {
    console.warn('[WineToken Plugin] apply 末尾镜像失败:', mirrorErr && mirrorErr.message);
  }
}

module.exports = { name, inject, apply, backgroundModelSync };
