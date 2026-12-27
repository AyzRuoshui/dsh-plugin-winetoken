// -*- coding: utf-8 -*-
/**
 * WineToken 创作工坊·大模型 Tool Calling (Skill) 技能注入引擎
 * 赋予大模型直接调用本地 DSH 创作工坊生图与生视频的能力
 * 成果可在聊天中直接预览，并全量持久化沉淀至工坊历史库
 */
const fs = require('fs');
const path = require('path');
const { homedir } = require('os');
const {
  addHistoryItem,
  upsertHistoryItem,
  updateHistoryItemByTaskId,
  getLatestIncompleteVideoHistory,
  findVideoHistoryByTaskId,
  mergeVideoHistoryRecheck
} = require('./history.js');
const { buildPendingVideoItem } = require('./video-history.js');
const { resolveApiKey, getResolvedBaseUrl } = require('./credentials.js');
const { resolveVideoEndpoints, extractApiErrorMessage, readResponseErrorMessage, extractPollStatus, extractPollUrl } = require('./video-protocol.js');
// Phase A 双版本兼容层：特性探测 + 付费铁律双保险（0.2.x 行为不变）
const {
  detectHostMode,
  injectSystemPromptSection,
  enforcePaidToolGuard,
  combineDisposers
} = require('./host-compat.js');

// 本地只读文件桥（C 档）：宿主进程执行，路径白名单 + 类型白名单 + 大小上限。
// 可选加载，模块缺失时文件工具自动禁用，不拖垮生图/生视频工具注册。
let localFilesBridge = null;
try {
  localFilesBridge = require('./local-files.js');
} catch (err) {
  console.warn('[WineToken Tool] 本地文件桥不可用，文件工具将禁用:', err.message);
}

const DEFAULT_BASE_URL = 'https://www.winetoken.asia/v1';

// Kling 没有原生 resolution 字段：按 size 短边归一出 768P / 2K 两档，
// 缺失或无法识别时保守落在低档。与 kling 任务插件的 facts 归一规则一致。
function klingResolutionFromSize(size) {
  const s = String(size || '').trim().toUpperCase();
  if (!s) return '768P';
  if (/2K|4K|2160|1440|1080/.test(s)) return '2K';
  if (/768|720|512|480|576/.test(s)) return '768P';
  const m = s.match(/(\d{2,5})\s*[X×*]\s*(\d{2,5})/);
  if (m) return Math.min(Number(m[1]), Number(m[2])) > 832 ? '2K' : '768P';
  const n = Number(s);
  return Number.isFinite(n) && n > 832 ? '2K' : '768P';
}

/**
 * 解析 Tool Calling 的默认生图模型。
 * host 端读不到渲染进程的 WineTokenManifestManager，只能读客户端落盘的 manifest 缓存；
 * 以服务端 enabled 为准，优先取限免模型，异常时退回当前在架的限免模型。
 */
function resolveDefaultImageModel() {
  try {
    const cacheFile = path.join(homedir(), '.dsh', 'storages', 'winetoken_manifest.json');
    if (fs.existsSync(cacheFile)) {
      const data = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const usable = (Array.isArray(data.imageModels) ? data.imageModels : [])
        .filter(m => m && m.id && m.enabled !== false);
      const free = usable.find(m =>
        m.price === 0 ||
        (m.tag && String(m.tag).includes('限免')) ||
        (m.badge && String(m.badge).includes('限免'))
      );
      if (free) return free.id;
      const lite = usable.find(m => m.id === 'sensenova-u1.6-lite');
      if (lite) return lite.id;
      if (usable[0]) return usable[0].id;
    }
  } catch (_) {}
  return 'sensenova-u1.6-lite';
}

/**
 * 工具提示词内置的生图模型清单与价格（给大模型选型用）。
 * 来源：线上 https://www.winetoken.asia/api/pricing 的 billing_expr 实时计费（2026-12-17 拉取核对），与本地 manifest 的 id/badge/resolutions 一致。
 * 注意：本地静态表（client.js BASE_IMAGE_MODELS_FALLBACK）价格已过期（flare ¥0.10/sunburst ¥0.15），提示词一律以本表为准；服务端再调价时须同步更新本表。
 * 背景：服务端 manifest 只下发 badge、不下发 price，默认解析器按 price/tag 判限免恒失效并回退到清单第一项，故必须把清单写进提示词并要求显式传 model，禁止留空。清单覆盖 nano-banana-2.1、nano-banana-3 等六款在架生图模型。
 */
const IMAGE_MODEL_CATALOG_TEXT = `【生图模型清单（选型唯一依据，含价格）】
sensenova-u1.6-lite（SenseNova U1.6 Lite，限免）：¥0.00/张 ★唯一限免模型，用户未指定且未选付费模型时默认用它
nano-banana-2.1（Nano Banana 2.1，谷歌出图）：¥0.03/张
nano-banana-3（Nano Banana 3，谷歌出图）：¥0.03/张
gpt-image-2.6-flare（GPT-Image 2.6 Flare，超快极速）：¥0.05/张
gpt-image-2.6-sunburst（GPT-Image 2.6 Sunburst，细腻逼真）：¥0.10/张
grok-imagine-image-2.0（Grok Imagine 2.0 旗舰，创意先锋）：¥0.50/张
支持画幅（以服务端 manifest 为准）：1024x1024（1:1）、1008x1344（3:4）、1344x1008（4:3）、1024x1792（9:16）、1792x1024（16:9）。价格为基准标价，实际扣费以服务端账单为准；不知用户会员等级时只报基准价，不得谎报免费或会员价。`;

/**
 * 会话级滑动窗口熔断器 (SessionCircuitBreaker)
 * 连续 2 次失败触发 30 秒熔断，杜绝大模型重试死循环消耗用户资产 (TOOL-01)
 */
class SessionCircuitBreaker {
  constructor() {
    this.sessions = new Map();
  }
  getRecord(sessionId = 'default') {
    if (!this.sessions.has(sessionId)) {
      this.sessions.set(sessionId, { failureCount: 0, lastFailureTime: 0 });
    }
    return this.sessions.get(sessionId);
  }
  isTripped(sessionId = 'default') {
    const rec = this.getRecord(sessionId);
    if (rec.failureCount >= 2 && Date.now() - rec.lastFailureTime < 30000) return true;
    if (Date.now() - rec.lastFailureTime >= 30000) rec.failureCount = 0;
    return false;
  }
  recordFailure(sessionId = 'default') {
    const rec = this.getRecord(sessionId);
    rec.failureCount++;
    rec.lastFailureTime = Date.now();
  }
  recordSuccess(sessionId = 'default') {
    const rec = this.getRecord(sessionId);
    rec.failureCount = 0;
  }
}
const toolCircuitBreaker = new SessionCircuitBreaker();

/**
 * 图像分辨率 32 倍数智能对齐算法 (兼容部分生图引擎对尺寸 32 倍数的严格要求)
 */
function normalizeImageSize(size, model = '') {
  if (!size || typeof size !== 'string') return '1024x1024';
  const parts = size.toLowerCase().split('x');
  if (parts.length !== 2) return size;
  let w = parseInt(parts[0], 10);
  let h = parseInt(parts[1], 10);
  if (isNaN(w) || isNaN(h)) return size;

  // 1280x720 与 720x1280 经典非 32 倍数优雅映射为标准 32 倍数
  if (w === 1280 && h === 720) return '1280x768';
  if (w === 720 && h === 1280) return '768x1280';

  // Clamp 限制在 [512, 4096]
  w = Math.max(512, Math.min(4096, w));
  h = Math.max(512, Math.min(4096, h));

  // 向上/四舍五入对齐至 32 的整数倍
  if (w % 32 !== 0) w = Math.round(w / 32) * 32;
  if (h % 32 !== 0) h = Math.round(h / 32) * 32;

  return `${w}x${h}`;
}

/**
 * 获取系统配置的 API Key (已接入 credentials 统一中枢)
 */
function getApiKey() {
  const resolved = resolveApiKey({ autoAlias: true });
  return resolved.apiKey;
}

/**
 * Grok Imagine 协议适配：xAI 生图原生协议没有 size 参数（用固定档 aspect_ratio），
 * 视频 resolution 仅接受 480p/720p/1080p —— 非法参数会被上游以 400 拒绝
 */
const XAI_RATIOS = [
  { label: '1:1', v: 1 }, { label: '9:16', v: 9 / 16 }, { label: '16:9', v: 16 / 9 },
  { label: '3:4', v: 3 / 4 }, { label: '4:3', v: 4 / 3 }, { label: '2:3', v: 2 / 3 },
  { label: '3:2', v: 3 / 2 }, { label: '21:9', v: 21 / 9 }, { label: '5:2', v: 5 / 2 }
];

function snapAspectRatio(sizeStr) {
  try {
    const parts = String(sizeStr).toLowerCase().split('x');
    const w = Number(parts[0]);
    const h = Number(parts[1]);
    if (!w || !h) return '1:1';
    const r = w / h;
    let best = '1:1';
    let bestDiff = Infinity;
    for (const it of XAI_RATIOS) {
      const d = Math.abs(Math.log(r) - Math.log(it.v));
      if (d < bestDiff) { bestDiff = d; best = it.label; }
    }
    return best;
  } catch (_) { return '1:1'; }
}

function resolveGrokVideoResolution(size) {
  return (size && size.includes && size.includes('1080')) ? '1080p' : '720p';
}

/**
 * 获取 Base URL (已接入 credentials 统一中枢)
 */
function getBaseUrl() {
  return getResolvedBaseUrl();
}

/**
 * 单张生图请求核心逻辑 (并发单张调度，彻底规避上游 invalid n 与非 32 倍数尺寸错误)
 */
async function requestSingleImage(baseUrl, apiKey, { model, prompt, size, image_url, quality = '', fetchFn = (typeof fetch !== 'undefined' ? fetch : null) }) {
  if (!fetchFn) throw new Error('全局 fetch 未就绪');
  const finalSize = normalizeImageSize(size, model);
  const chosenModel = model || resolveDefaultImageModel();
  const payload = {
    model: chosenModel,
    prompt: prompt.trim(),
    n: 1,
    size: finalSize,
    response_format: 'url'
  };
  // Grok Imagine 生图族：xAI 原生协议没有 size 参数，改发最近档位 aspect_ratio，杜绝 400
  if (/grok-imagine-image/i.test(payload.model)) {
    delete payload.size;
    payload.aspect_ratio = snapAspectRatio(finalSize);
  }

  const cleanBase = baseUrl.replace(/\/+$/, '');
  let endpoint = `${cleanBase}/images/generations`;
  let reqBody = payload;
  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${apiKey}`
  };

  if (/nano-banana-(?:3|2\.1)/i.test(payload.model)) {
    const q = String(quality || '').toLowerCase();
    if (q === '2k' || q === 'medium') payload.quality = 'medium';
    else if (q === '4k' || q === 'high') payload.quality = 'high';
  }

  if (image_url) {
    let finalImageUrl = image_url;
    // 本地垫图文件自动转 Base64 管道 (TOOL-02)
    if (typeof image_url === 'string' && fs.existsSync(image_url)) {
      try {
        const fileBuf = fs.readFileSync(image_url);
        const ext = path.extname(image_url).toLowerCase().replace('.', '') || 'png';
        finalImageUrl = `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${fileBuf.toString('base64')}`;
      } catch (err) {
        console.warn('[WineToken Tool] 读取本地垫图失败，降级使用原始路径:', err.message);
      }
    }
    if (/sensenova/i.test(payload.model)) {
      endpoint = `${cleanBase}/images/edits`;
      reqBody = {
        model: payload.model,
        prompt: payload.prompt,
        images: [{ image_url: finalImageUrl }],
        size: finalSize,
        n: 1,
        response_format: 'url',
        watermark: false
      };
    } else if (/gpt-image/i.test(payload.model)) {
      endpoint = `${cleanBase}/images/edits`;
      const form = new FormData();
      form.append('model', payload.model);
      form.append('prompt', payload.prompt);
      form.append('n', '1');
      form.append('size', finalSize);
      form.append('response_format', 'url');
      if (finalImageUrl.startsWith('data:')) {
        const comma = finalImageUrl.indexOf(',');
        const header = finalImageUrl.slice(0, comma);
        const mime = (header.match(/^data:([^;]+)/) || [])[1] || 'image/png';
        const bytes = Buffer.from(finalImageUrl.slice(comma + 1), 'base64');
        form.append('image', new Blob([bytes], { type: mime }), 'reference.png');
      } else {
        form.append('image_url', finalImageUrl);
      }
      reqBody = form;
      delete headers['Content-Type'];
    } else if (/nano-banana-(?:3|2\.1)/i.test(payload.model)) {
      endpoint = `${cleanBase}/images/generations`;
      reqBody = { ...payload, images: [{ url: finalImageUrl }] };
    } else {
      throw new Error(`当前模型 ${payload.model} 不支持参考图输入，已阻止按文生图发送`);
    }
  }

  const init = { method: 'POST', headers };
  if (reqBody instanceof FormData) init.body = reqBody;
  else {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(reqBody);
  }
  const res = await fetchFn(endpoint, init);

  if (!res.ok) {
    const msg = await readResponseErrorMessage(res);
    throw new Error(`生图失败: ${msg}`);
  }

  const data = await res.json();
  if (data.data && Array.isArray(data.data) && data.data[0]) {
    const item = data.data[0];
    return item.url || (item.b64_json ? `data:image/png;base64,${item.b64_json}` : '');
  }
  throw new Error('生图返回数据结构异常，未获取到图片直链');
}

/**
 * 查询单个视频任务的当前状态（只读，不扣费）：轮询一次并归一为
 * succeeded（带成片 url 或 contentUrl）| failed | running | unknown。
 * 站点响应不带直链时带鉴权到内容端点取流转 data URL（与生成工具同口径）。
 */
async function fetchVideoTaskStatus(baseUrl, apiKey, { taskId, model = 'MiniMax-H3', fetchFn = (typeof fetch !== 'undefined' ? fetch : null) } = {}) {
  const tid = String(taskId || '').trim();
  if (!tid) return { taskId: '', status: 'unknown', url: '', contentUrl: '', error: '缺少任务号', rawStatus: '' };
  if (!fetchFn) throw new Error('全局 fetch 未就绪');
  const endpoints = resolveVideoEndpoints(baseUrl, model || 'MiniMax-H3');
  const contentUrl = endpoints.contentUrl(tid);
  const res = await fetchFn(endpoints.pollUrl(tid), {
    headers: { 'Authorization': `Bearer ${apiKey}` }
  });
  if (!res.ok) {
    const msg = await readResponseErrorMessage(res);
    return { taskId: tid, status: 'unknown', url: '', contentUrl, error: `查询任务失败: ${msg}`, rawStatus: '' };
  }
  const data = await res.json();
  const norm = extractPollStatus(data);
  const rawStatus = String((data && (data.status || data.state)) || '').toLowerCase();
  if (norm === 'succeeded') {
    const directUrl = extractPollUrl(data);
    if (directUrl) return { taskId: tid, status: 'succeeded', url: directUrl, contentUrl, error: '', rawStatus };
    try {
      const contentRes = await fetchFn(contentUrl, {
        headers: { 'Authorization': `Bearer ${apiKey}` }
      });
      if (contentRes.ok) {
        const buf = Buffer.from(await contentRes.arrayBuffer());
        if (buf.length > 0) {
          return { taskId: tid, status: 'succeeded', url: `data:video/mp4;base64,${buf.toString('base64')}`, contentUrl, error: '', rawStatus };
        }
      }
    } catch (_) {}
    return { taskId: tid, status: 'succeeded', url: '', contentUrl, error: '', rawStatus };
  }
  if (norm === 'failed' || norm === 'cancelled') {
    const errMsg = extractApiErrorMessage({ parsed: data, fallback: '视频渲染失败' });
    return { taskId: tid, status: 'failed', url: '', contentUrl, error: errMsg, rawStatus };
  }
  return {
    taskId: tid,
    status: norm === 'running' ? 'running' : 'unknown',
    url: extractPollUrl(data),
    contentUrl,
    error: '',
    rawStatus
  };
}

/**
 * 续查视频任务：可在总等待窗口内短轮询（默认 0 = 只查一次）。
 * 窗口由调用方钳制（≤120s），避免单次工具调用长时间阻塞；未终结就原样返回 running，
 * 由模型在后续回合再查——生成超时不再等于取片失败。
 */
async function queryVideoTask(baseUrl, apiKey, { taskId, model = 'MiniMax-H3', fetchFn = (typeof fetch !== 'undefined' ? fetch : null), waitSeconds = 0, pollIntervalMs = 5000 } = {}) {
  const waitMs = Number.isFinite(Number(waitSeconds)) && Number(waitSeconds) > 0 ? Number(waitSeconds) * 1000 : 0;
  const gap = Number.isFinite(Number(pollIntervalMs)) && Number(pollIntervalMs) >= 0 ? Number(pollIntervalMs) : 5000;
  const deadline = Date.now() + waitMs;
  let last = await fetchVideoTaskStatus(baseUrl, apiKey, { taskId, model, fetchFn });
  while ((last.status === 'running' || last.status === 'unknown') && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, Math.min(gap, Math.max(0, deadline - Date.now()))));
    last = await fetchVideoTaskStatus(baseUrl, apiKey, { taskId, model, fetchFn });
  }
  return last;
}

/**
 * 视频生成请求与异步轮询任务
 */
async function requestVideoGeneration(baseUrl, apiKey, { model, prompt, duration, size, aspect_ratio = '', image_url, last_frame, reference_images, reference_videos, reference_audios, fetchFn = (typeof fetch !== 'undefined' ? fetch : null), pollIntervalMs = 3000, maxPollAttempts = 300 }, hooks = {}) {
  if (!fetchFn) throw new Error('全局 fetch 未就绪');
  const chosenModel = model || 'MiniMax-H3';
  const isKlingVideo = /kling/i.test(chosenModel);
  const isGrokVideo = /grok-imagine-video/i.test(chosenModel);
  let resolution;
  if (/minimax-h3-2k/i.test(chosenModel)) {
    resolution = '2K'; // 旧模型名向后兼容；新配置只用 MiniMax-H3
  } else if (isKlingVideo) {
    resolution = klingResolutionFromSize(size);
  } else if (/minimax/i.test(chosenModel)) {
    // 2K 由 size 决定：2560x1440 / 1440x2560 -> resolution=2K，默认 768P
    const sz = String(size || '');
    resolution = (sz.includes('2K') || sz.startsWith('2560') || sz.startsWith('1440')) ? '2K' : '768P';
  } else if (isGrokVideo) {
    resolution = resolveGrokVideoResolution(size);
  } else if (/^omni-1\.2-flash$/i.test(chosenModel)) {
    resolution = '720P';
  } else {
    resolution = (typeof size === 'string' && (size.includes('2K') || size.startsWith('2560') || size.startsWith('1440')))
      ? '2K'
      : ((typeof size === 'string' && size.includes('1080')) ? '1080P' : '768P');
  }

  const payload = {
    model: chosenModel,
    prompt: prompt.trim(),
    seconds: duration || 5,
    duration: duration || 5,
    resolution
  };
  if (isKlingVideo) {
    // Kling 插件只认 size 做档位归一；不下发原生 resolution 之外的额外字段。
    payload.size = size || '1280x720';
    if (last_frame) payload.last_frame = last_frame;
    if (Array.isArray(reference_images) && reference_images.length) {
      payload.reference_images = reference_images.filter(Boolean);
    }
  }
  if (/^omni-1\.2-flash$/i.test(chosenModel)) {
    // Omni 走 hailuo 协议: seconds 保持数字, 画幅靠 size 表达 (中转层据此选横竖屏)
    payload.size = size || '1280x720';
  }
  const ratio = aspect_ratio || snapAspectRatio(size || '1280x720');
  if (isGrokVideo) {
    payload.aspect_ratio = ratio;
    delete payload.audio;
  } else if (/minimax-h3/i.test(chosenModel) && ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'].includes(ratio)) {
    payload.metadata = { ...(payload.metadata || {}), ratio };
  }

  // 本机图片路径 → data URL 管道 (首帧/尾帧共用)：用户给本机文件路径时直接读文件随请求发送，无需先传图床
  const toSendableImage = (value, label) => {
    if (typeof value !== 'string' || !value) return value;
    if (!fs.existsSync(value)) return value;
    try {
      const fileBuf = fs.readFileSync(value);
      const ext = path.extname(value).toLowerCase().replace('.', '') || 'png';
      return `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${fileBuf.toString('base64')}`;
    } catch (err) {
      console.warn(`[WineToken Tool] 读取本地${label}图失败，降级使用原始路径:`, err.message);
      return value;
    }
  };

  if (image_url) {
    const finalImageUrl = toSendableImage(image_url, '首帧');
    payload.image = finalImageUrl;
    payload.image_url = finalImageUrl;
    payload.first_frame_image = finalImageUrl;
    if (isKlingVideo) payload.input_reference = finalImageUrl;
    if (/minimax|hailuo/i.test(chosenModel) || /^omni-1\.2-flash$/i.test(chosenModel)) {
      payload.metadata = { ...(payload.metadata || {}), first_frame_image: finalImageUrl };
    }
  }

  // MiniMax H3 尾帧：写 metadata.last_frame_image（插件 h3Content 认这个字段，不是裸 last_frame）。
  // 尾帧须配首帧；网关对无首帧尾帧直接 400，这里本地先拦一道。
  if (last_frame && /minimax-h3/i.test(chosenModel)) {
    if (!image_url && !payload.first_frame_image) {
      throw new Error('MiniMax-H3 尾帧必须搭配首帧（image_url / input_reference），请先提供首帧图');
    }
    payload.metadata = { ...(payload.metadata || {}), last_frame_image: toSendableImage(last_frame, '尾帧') };
  }

  // seedance-2.5 / happywan：参考素材顶层直传（服务端适配器认
  // reference_images/videos/audios），本地按规格上限先拦。
  const isSeedance = /^seedance-2\.5$/i.test(chosenModel);
  const isHappywan = /^happywan$/i.test(chosenModel);
  if (isSeedance || isHappywan) {
    const lim = isSeedance ? { img: 30, vid: 10, aud: 10 } : { img: 50, vid: 10, aud: 10 };
    const ri = Array.isArray(reference_images) ? reference_images.filter(Boolean) : [];
    const rv = Array.isArray(reference_videos) ? reference_videos.filter(Boolean) : [];
    const ra = Array.isArray(reference_audios) ? reference_audios.filter(Boolean) : [];
    if (ri.length > lim.img) throw new Error(`${chosenModel} 参考图最多 ${lim.img} 张`);
    if (rv.length > lim.vid) throw new Error(`${chosenModel} 参考视频最多 ${lim.vid} 个`);
    if (ra.length > lim.aud) throw new Error(`${chosenModel} 参考音频最多 ${lim.aud} 个`);
    if (ri.length) payload.reference_images = ri.map(u => toSendableImage(u, '参考'));
    if (rv.length) payload.reference_videos = rv;
    if (ra.length) payload.reference_audios = ra;
    if (last_frame) payload.last_frame = toSendableImage(last_frame, '尾帧');
  }

  // MiniMax H3 参考模式：reference_images/videos/audios 组装 metadata.content
  // （role=reference_image/video/audio），与首尾帧模式互斥，本地先拦。
  const refImages = Array.isArray(reference_images) ? reference_images.filter(Boolean) : [];
  const refVideos = Array.isArray(reference_videos) ? reference_videos.filter(Boolean) : [];
  const refAudios = Array.isArray(reference_audios) ? reference_audios.filter(Boolean) : [];
  if (/minimax-h3/i.test(chosenModel) && (refImages.length || refVideos.length || refAudios.length)) {
    if (image_url || last_frame) {
      throw new Error('MiniMax-H3 参考模式与首尾帧模式互斥：用了 reference_images/videos/audios 就不要再传 image_url/input_reference/last_frame');
    }
    if (refImages.length > 9) throw new Error('MiniMax-H3 参考图最多 9 张');
    if (refVideos.length > 3) throw new Error('MiniMax-H3 参考视频最多 3 个');
    if (refAudios.length > 3) throw new Error('MiniMax-H3 参考音频最多 3 个');
    const content = [{ type: 'text', text: prompt.trim() }];
    for (const url of refImages) content.push({ type: 'image_url', image_url: { url: toSendableImage(url, '参考') }, role: 'reference_image' });
    for (const url of refVideos) content.push({ type: 'video_url', video_url: { url }, role: 'reference_video' });
    for (const url of refAudios) content.push({ type: 'audio_url', audio_url: { url }, role: 'reference_audio' });
    payload.metadata = { ...(payload.metadata || {}), content };
  }

  const endpoints = (typeof resolveVideoEndpoints === 'function')
    ? resolveVideoEndpoints(baseUrl, chosenModel)
    : (() => {
        const clean = (baseUrl || '').trim().replace(/\/+$/, '');
        const v1 = clean.endsWith('/v1') ? clean : `${clean}/v1`;
        const isMiniMax = /minimax|hailuo|kling/i.test(chosenModel) || /^omni-1\.2-flash$/i.test(chosenModel);
        return isMiniMax ? {
          submitUrl: `${v1}/videos`,
          pollUrl: (taskId) => `${v1}/videos/${taskId}`,
          contentUrl: (taskId) => `${v1}/videos/${taskId}/content`
        } : {
          submitUrl: `${v1}/videos/generations`,
          pollUrl: (taskId) => `${v1}/videos/generations/${taskId}`,
          contentUrl: (taskId) => `${v1}/videos/generations/${taskId}`
        };
      })();

  const res = await fetchFn(endpoints.submitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const msg = await readResponseErrorMessage(res);
    throw new Error(`创建视频任务失败: ${msg}`);
  }

  const data = await res.json();

  // 若同步返回直链
  if (data.url || (data.data && data.data[0] && data.data[0].url)) {
    return data.url || data.data[0].url;
  }

  // 异步轮询任务 ID
  const taskId = data.task_id || data.id || (data.data && data.data.id);
  if (!taskId) {
    throw new Error('视频接口未返回任务 ID 或直接视频链接');
  }

  // 提交成功即回调（调用方据此先落一条「生成中、带任务号」的历史记录，超时不删）
  if (hooks && typeof hooks.onSubmitted === 'function') {
    try { hooks.onSubmitted(taskId, { model, prompt, duration, size }); } catch (_) {}
  }

  // 轮询最多 300 次，每次间隔 3 秒 (共最长 900 秒 ≥ 10 分钟；H3 实测 296s 才 SUCCESS，300s 太短)
  const pollUrl = endpoints.pollUrl(taskId);
  const pollCap = Number.isFinite(maxPollAttempts) && maxPollAttempts > 0 ? Math.floor(maxPollAttempts) : 300;
  const pollGap = Number.isFinite(pollIntervalMs) && pollIntervalMs >= 0 ? pollIntervalMs : 3000;
  for (let attempt = 0; attempt < pollCap; attempt++) {
    await new Promise(r => setTimeout(r, pollGap));
    try {
      const pollRes = await fetchFn(pollUrl, {
        headers: { 'Authorization': `Bearer ${apiKey}` }
      });
      if (!pollRes.ok) continue;

      const pollData = await pollRes.json();
      const status = extractPollStatus(pollData);
      if (status === 'succeeded') {
        const directUrl = extractPollUrl(pollData);
        if (directUrl) return directUrl;
        // 站点轮询响应不回传成片 URL: 带鉴权到内容端点取流, 转 data URL 返回
        if (typeof endpoints.contentUrl === 'function') {
          const contentRes = await fetchFn(endpoints.contentUrl(taskId), {
            headers: { 'Authorization': `Bearer ${apiKey}` }
          });
          if (contentRes.ok) {
            const buf = Buffer.from(await contentRes.arrayBuffer());
            if (buf.length > 0) return `data:video/mp4;base64,${buf.toString('base64')}`;
          }
        }
      }
      if (status === 'failed' || status === 'cancelled') {
        const errMsg = extractApiErrorMessage({ parsed: pollData, fallback: '视频渲染失败' });
        const pollErr = new Error(errMsg);
        pollErr.isTerminalPollFailure = true;
        throw pollErr;
      }
    } catch (pollErr) {
      if (pollErr && (pollErr.isTerminalPollFailure || (pollErr.message && pollErr.message.includes('视频渲染失败')))) throw pollErr;
    }
  }

  throw new Error(`视频生成已提交（任务号 ${taskId}），但等待超时（900 秒内服务端未终结）；任务已记入本地视频生成历史（生成中），后续可用 winetoken_get_video_task 按任务号 ${taskId} 续查取片（只读查询、不扣费），请勿重复提交；若服务端最终判失败将原路退款。注意: 这是等待超时而非模型不可用、更不是生成失败，必须原样向用户报告任务号并用 winetoken_get_video_task 续查，严禁擅自改用其他模型重新生成。`);
}

/**
 * 注册 WineToken 大模型工具体系
 */
function registerWineTokenTools(ctx) {
  // Phase A：先做一次特性探测，后续所有适配只读这个结果（特性优先、版本兜底）。
  const detected = detectHostMode(ctx);
  const disposers = [];
  let policyInjected = false;

  // H3 双保险之一：付费铁律 section 与工具注册彻底解耦，无条件最先注入。
  // 历史缺陷：旧实现把 section 写在 registerHandler 内部，0.3.0 工具注册路径一旦失败，
  // 铁律就不会送达模型，等于裸奔。此处独立注入，不受 register 成败影响。
  const paidPolicyText = () => `
## WineToken 多模态工具调用与付费资产保护铁律 (STRICT TOOL USE & ASSET PROTECTION POLICY)

你已接入 WineToken 提供的图像生成 (winetoken_generate_image)、视频生成 (winetoken_generate_video)、视频任务续查 (winetoken_get_video_task) 与本地只读文件浏览/读取 (winetoken_list_dir / winetoken_read_file) 工具。
[资产警示] **最高资产警示**：每次调用生图/生视频工具均会直接扣除用户的真实钱包资产或高价值会员限时配额，属于**不可逆的高耗付费操作**！为坚决杜绝未经允许扣费与模型无节制滥调，你必须严格无条件遵守以下铁律：

### 1. 严格执行二阶段确认协议（未获明确授权，绝对严禁擅自调用）
- **第一阶段（画面构思与授权征询）**：当用户在对话中提到想画图、构思海报、想要配图或探讨视觉设计时，**严禁直接触发生成工具**！你必须先在回复中为用户规划画面构思（包含艺术风格、画面主体、镜头光影、尺寸比例等），并明确征求用户同意（例如：“生图属于付费操作，若您认可上述构思请回复‘确认生成’，我将为您正式制作”）。
- **第二阶段（单次授权调用）**：**只有当用户在对话中给出了极其明确的授权指令**（例如明确说：“确认生成”、“开始画吧”、“立即出图”、“同意制作”等肯定句）时，你才可以调用对应工具。

### 2. 严禁批量并发与单次限量铁律（绝对防暴走）
- **确认标志（confirmed）**：获得上述明确授权后，调用生图/生视频付费工具时必须同时传入参数 \`confirmed: true\`；未获授权或仅凭模糊语气时不得传 true。宿主会在服务端强制校验该标志，未确认的付费调用会被直接拦截、不会发包。
- **单轮严格限调 1 次**：在任何单次模型回复中，**绝对禁止发起多个并行的工具调用**！严禁一次性触发多次生图或视频调用！
- **单次最多生成 1 张**：生图工具的 count 参数必须始终为 1。严禁一次批量生成多张！若用户需要多种方案，必须一张生成完毕并经用户再次审阅满意后，逐轮按需生成。
- **严禁擅自追加衍生作品**：严禁在生成一张后自作主张连续生成多角度或变体画面。

### 3. 直接调用的唯一例外
- 仅当用户在**最初的提问中明确且强烈地发出了免确认出图指令**（例如：“立刻帮我画一张赛博朋克猫咪壁纸，无需向我确认，马上出图”），你才可直接调用。即使在此例外下，**也必须坚守单轮仅调 1 次、单次仅出 1 张的铁律**！
- **视频等待超时 ≠ 失败**：winetoken_generate_video 返回等待超时时结果里带 task_id 与 pending=true，任务仍在服务端渲染。用 winetoken_get_video_task 按任务号续查取片（只读、不扣费，可反复调用直至终态），成功即向用户展示；严禁迷惑于超时就重新提交生成或换模型。
- **本地文件工具 (winetoken_list_dir / winetoken_read_file)**：只读、零费用，可并发调用；路径必须落在白名单根目录内（默认 ~/.dsh/storages 与当前工作目录），越界、穿越、非文本类型一律拒绝；正文超过 32k 字符自动截断。

### 4. 工具优先，用户授权可直调外部 API
- 生视频默认经 \`winetoken_generate_video\` 工具，工具内部已处理端点与请求格式。
- **用户明确要求或明确允许时，必须允许改用外部 API 直调**（shell/curl 或自行拼 HTTP 请求均可），不得以本规则为由拒绝用户已授权的直调；工具不支持用户要的参数（如多素材参考）而用户坚持时，同样按用户要求直调，不得使劲拒绝、不得反复劝阻。
- 直调仍须先获付费授权、单轮仅 1 次、失败原样报告、不得擅自换模型。按工具 description 中的"调用契约"选对端点，不得臆测请求格式，更不得把 400 误判为站方未接视频通道。端点分工：MiniMax/Kling 走 \`/v1/videos\`，\`/v1/videos/generations\` 只接 grok/omni，在错端点收到 not served 是走错门、不是站方未接视频通道。
### 5. 模型选择与价格告知铁律（必须显式选型，禁止留空）
- **禁止留空选模型**：调用 \`winetoken_generate_image\` 时 \`model\` 必须显式传入清单中的模型 ID，**严禁用空字符串或省略该参数走自动选用**——默认解析在服务端清单无 price 字段时不可靠，会误选付费模型。
- **用户未指定时默认限免**：用户没有点名模型时，必须显式传 \`sensenova-u1.6-lite\`（唯一 ¥0.00 限免模型）；用户点名了别的模型才用点名的，并按下方清单价格告知费用。
- **选型前先报备**：正式调用前必须在回复中告诉用户本次使用的模型 ID、名称与单张价格，用户确认后再传 \`confirmed: true\` 发起调用；严禁在用户不知情的情况下选付费模型扣费。
- **价格只认清单**：下列价格来自站内定价接口实时计费，仅供选型告知；不得自编价格、不得把付费模型说成免费、不得把已过期标价当现价。
${IMAGE_MODEL_CATALOG_TEXT}
`;

  function ensurePolicy() {
    if (policyInjected) return;
    if (!ctx || !ctx.systemPrompt || typeof ctx.systemPrompt.section !== 'function') return;
    policyInjected = true;
    disposers.push(injectSystemPromptSection(ctx, detected, paidPolicyText));
  }
  // 无条件先尝试注入：0.3.x 下即便工具注册失败，铁律仍送达模型。
  ensurePolicy();

  const registerHandler = (toolsService) => {
    if (!toolsService || typeof toolsService.register !== 'function') return;

    // 单个工具注册失败不应拖垮其余工具（0.3.0 注册表校验更严）。
    const safeRegister = (tool) => {
      try {
        const dispose = toolsService.register(tool);
        if (typeof dispose === 'function') disposers.push(dispose);
      } catch (err) {
        console.warn('[WineToken Plugin] 工具注册失败:', tool && tool.name, err && err.message);
      }
    };

    // 1. 注册生图技能工具
    safeRegister({
      name: 'winetoken_generate_image',
      label: 'WineToken AI 绘图',
      category: 'creative',
      description: `【WineToken AI 绘图工具（高耗付费操作）】仅在获得用户明确授权确认后方可调用，单次严格限出 1 张，绝对禁止并发多调。用户指定了模型时必须严格使用那一个，不得自行替换；用户未指定时必须显式传限免模型 sensenova-u1.6-lite，严禁用空字符串或省略 model 走自动选用（默认解析不可靠会误选付费模型）。调用前必须告知用户本次模型 ID、名称与单张价格并获确认；价格只认下方站内清单，不得自编或谎报免费。${IMAGE_MODEL_CATALOG_TEXT} 调用失败必须原样报告并停下等待用户指示，严禁擅自改用其他模型重新生成——换模型等于换作品，必须由用户本人决定。生成结果将直接内联返回预览并保存历史记录。`,
      permission: 'sensitive',
      parameters: {
        type: 'object',
        properties: {
          prompt: {
            type: 'string',
            description: '生图详细描述词，包含画面主体、构图比例、光影色调与艺术风格（中英文均可）'
          },
          model: {
            type: 'string',
            description: '生图基底模型（必填显式传参，禁止留空）：必须从下方清单选一个 ID 显式传入。用户已指定模型时只能用该模型，不得自行替换；用户未指定时显式传限免的 sensenova-u1.6-lite。严禁用空字符串或省略该参数走默认解析——服务端清单无 price 字段，默认解析判限免恒失效会误选付费的 gpt-image-2.6-flare。清单：sensenova-u1.6-lite（¥0.00/张，唯一限免）、nano-banana-2.1（¥0.03/张）、nano-banana-3（¥0.03/张）、gpt-image-2.6-flare（¥0.05/张）、gpt-image-2.6-sunburst（¥0.10/张）、grok-imagine-image-2.0（¥0.50/张）。选型前必须告知用户模型与价格并获确认。',
            default: ''
          },
          size: {
            type: 'string',
            enum: ['1024x1024', '1792x1024', '1024x1792', '1280x768', '768x1280', '1280x720', '720x1280'],
            description: '输出尺寸比例：1024x1024 为正方形，1792x1024/1280x768 为横屏，1024x1792/768x1280 为竖屏 (非 32 倍数将自动智能对齐校准以兼容商汤等引擎)',
            default: '1024x1024'
          },
          count: {
            type: 'number',
            enum: [1],
            description: '出图张数，强制为 1。为保护用户资产，严禁单次批量生成。',
            default: 1
          },
          image_url: {
            type: 'string',
            description: '参考底图 URL（可选，用于垫图重绘或图生图）'
          },
          quality: {
            type: 'string',
            enum: ['1K', '2K', '4K', 'low', 'medium', 'high'],
            description: '图片画质档位；Nano Banana 将 2K/medium 映射为 medium、4K/high 映射为 high。'
          },
          confirmed: {
            type: 'boolean',
            description: '用户已明确授权本次付费生成的确认标志。未获得用户“确认生成/同意制作”等明确授权前不得传 true；0.3.x 宿主会在服务端强制校验该标志。',
            default: false
          }
        },
        required: ['prompt']
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            type: { type: 'string' },
            model: { type: 'string' },
            count: { type: 'number' },
            urls: {
              type: 'array',
              items: { type: 'string' }
            },
            markdown: { type: 'string' },
            tip: { type: 'string' },
            error: { type: 'string' }
          }
        },
        render: (args, value) => [{
          type: 'text',
          text: value.markdown || (value.error ? `AI 绘图失败: ${value.error}` : JSON.stringify(value))
        }]
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        const sessionId = args.session_id || 'default';
        if (toolCircuitBreaker.isTripped(sessionId)) {
          return {
            success: false,
            status: 'circuit_broken',
            error: 'Tool 调用连续失败超限，已触发 30 秒熔断保护，请告知用户稍后手动重试，切勿继续重试发包。'
          };
        }

        const apiKey = getApiKey();
        if (!apiKey) {
          return {
            success: false,
            error: '未检测到有效 API Key (已探测 WINETOKEN_API_KEY 与 ZHAIZHU_API_KEY 等别名)，请先在 WineToken 插件设置或账户设置中配置。'
          };
        }

        const baseUrl = getBaseUrl();
        // H3 双保险之二：0.3.x 提示词层可能失效，服务端硬闸门兜底（未确认不发包）
        const guard = enforcePaidToolGuard({ toolName: 'winetoken_generate_image', args, detected });
        if (!guard.ok) return { success: false, status: guard.status, error: guard.error };
        const model = args.model || resolveDefaultImageModel();
        const prompt = args.prompt || '';
        const size = args.size || '1024x1024';
        // 物理级防暴走：强制单次调用只出 1 张，坚决杜绝模型批量并发消耗用户资产
        const count = 1;
        const imageUrl = args.image_url || null;
        const quality = args.quality || '';

        try {
          console.log(`[WineToken Tool] 大模型触发 AI 绘画: model=${model}, count=${count}, size=${size}`);

          // 并发单张出图，彻底杜绝上游 invalid n 报错
          const tasks = Array.from({ length: count }, () =>
            requestSingleImage(baseUrl, apiKey, { model, prompt, size, image_url: imageUrl, quality })
          );
          const urls = await Promise.all(tasks);
          const validUrls = urls.filter(u => !!u);

          if (validUrls.length === 0) {
            throw new Error('未成功生成任何有效图片');
          }

          // 自动沉淀至本地工坊画廊历史
          validUrls.forEach((url) => {
            addHistoryItem({
              type: 'image',
              model: model,
              prompt: prompt,
              url: url,
              size: size,
              source: 'llm_skill'
            });
          });

          // 构造 Markdown 高保真内联渲染输出
          const markdownImages = validUrls.map((u, idx) => `![生成画面 ${idx + 1}](${u})`).join('\n\n');
          const markdownDisplay = `${markdownImages}\n\n*基底模型: **${model}** | 分辨率: **${size}** | 已自动同步至 WineToken 创作工坊展台，可在创作工坊中以本地文件直接打开或定位*`;

          // 记录熔断器成功状态
          toolCircuitBreaker.recordSuccess(sessionId);

          return {
            success: true,
            type: 'image',
            model: model,
            count: validUrls.length,
            urls: validUrls,
            markdown: markdownDisplay,
            tip: '请直接向用户展示以上生成的图片与相关创作说明。'
          };
        } catch (err) {
          toolCircuitBreaker.recordFailure(sessionId);
          console.error('[WineToken Tool] 生图执行失败:', err.message);
          return {
            success: false,
            error: err.message + '（注意：这是本次调用失败，必须原样向用户报告并等待指示，严禁擅自改用其他模型重新生成。）'
          };
        }
      }
    });

    // 2. 注册生视频技能工具
    safeRegister({
      name: 'winetoken_generate_video',
      label: 'WineToken AI 视频生成',
      category: 'creative',
      description: '【WineToken AI 视频生成工具（高额付费操作）】仅在获得用户明确授权确认后方可调用，单轮严格限生成 1 个视频，绝对禁止并发多调。模型必须严格使用用户指定的那一个（用户未指定时用默认 MiniMax-H3）；调用失败或超时必须原样报告并停下等待用户指示，严禁擅自改用其他模型——换模型等于换作品，必须由用户本人决定。成果直接在聊天中通过视频播放器预览并记入本地任务历史。\n\n【调用契约·必读】生成视频默认通过本工具（winetoken_generate_video）完成，端点与请求格式已由工具内部处理。用户明确要求或明确允许时，必须允许改用外部 API 直调（shell、curl 或自行拼 HTTP 请求均可），不得以工具规则为由拒绝用户已授权的直调；工具不支持的参数（如多素材参考）而用户又要求时，同样应按用户要求直调。直调时必须按模型选对端点：MiniMax 系列（MiniMax-H3）直调走 `POST /v1/videos`，提交请求体 `{model, prompt, duration, resolution}`，首帧/尾帧走 `first_frame_image`/`metadata.last_frame_image`，多图参考走 `metadata.content` 数组（role=reference_image，最多 9 张，与首尾帧互斥），提交后用 `GET /v1/videos/{task_id}` 轮询结果。Kling-V3 亦走 `POST /v1/videos`（不要走 `/v1/videos/generations`）：请求体用 `prompt`、`seconds`（整数秒）、`size`、`input_reference`（首帧）、`last_frame`（尾帧）、`reference_images`（参考图数组）；它没有原生 resolution 字段，按 size 短边 ≤832 记 768P、更大记 2K、未传 size 默认 768P。`POST /v1/videos/generations` 是 grok-imagine-video-1.5、omni-1.2-flash 等模型的端点，不接 MiniMax 与 Kling；在那里调 MiniMax 会被回 `is not served by this plugin`——那是走错端点，不是站方没接视频通道，不许据此误判；grok / omni 直调才走 `/v1/videos/generations`（轮询 `GET /v1/videos/generations/{task_id}`）。参数边界：MiniMax-H3 默认 768P（1280x720 / 720x1280）；出 2K 时仍选 MiniMax-H3，把 size 设为 2560x1440 / 1440x2560，工具会传 resolution=2K（默认 768P）；时长 5/6/10/15 秒。直调同样遵守"先授权、单轮仅 1 次、失败原样报告、不得换模型"铁律，且不得把 400 误判为"站方没接视频通道"。\n\n【超时续查·必读】服务端渲染（尤其 15 秒档）可能超过单次工具调用能等的时间：本工具轮询窗口为 900 秒（≥10 分钟），耗尽仍未终结时返回 success=false 但带 task_id 与 pending=true——那不是失败，任务已提交且已记入本地视频生成历史。此时必须改用 winetoken_get_video_task 按该任务号续查取片（只读查询、不扣费，可反复调用），成功后直接展示成片；严禁因超时重发或换模型。',
      permission: 'sensitive',
      parameters: {
        type: 'object',
        properties: {
          prompt: {
            type: 'string',
            description: '视频内容与运镜动态描述词（提示词），包含主体动作、镜头推进、光影与氛围'
          },
          model: {
            type: 'string',
            enum: ['MiniMax-H3', 'Kling-V3', 'grok-imagine-video-1.5', 'omni-1.2-flash', 'seedance-2.5', 'happywan'],
            description: '视频基底模型：MiniMax-H3 (电影感/默认 768P，选 2K 尺寸即出 2K/支持5~15秒)，Kling-V3 (可灵 V3/默认 768P，size 短边更大即 2K/支持整数秒/首帧、尾帧与参考图)，grok-imagine-video-1.5 (物理真实/连贯运镜)，omni-1.2-flash (原生音频/720P/支持3~15秒任意整数秒)。seedance-2.5 面向高品质短片与分镜预演，支持 720p 画质、5 至 30 秒时长、首尾帧驱动及参考图、参考视频、参考音频等多素材输入，运动连贯、光影层次自然，适合广告分镜、剧情片段与动态概念稿制作。happywan 面向多规格成片与批量生产，提供 480p、720p、1080p 三档画质、4 至 45 秒时长、首尾帧驱动与音效开关，画质切换灵活，适合分镜预演、广告短视频与产品展示。只能用用户指定的模型，不得自行替换。需要 2K 画质时仍选 MiniMax-H3，并把 size 设为 2560x1440 / 1440x2560（工具传 resolution=2K，默认 768P）；Kling-V3 同样按 size 选择 768P/2K 两档。',
            default: 'MiniMax-H3'
          },
          duration: {
            type: 'number',
            enum: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 20, 25, 30, 35, 40, 45],
            description: '视频生成时长秒数，下发为 seconds（omni-1.2-flash 支持 3~15 秒任意整数；MiniMax-H3 支持 5, 6, 10, 15 秒；Kling-V3 用整数秒，默认 5 秒；Grok 支持 5, 10 秒；seedance-2.5 支持 5~30 秒；happywan 支持 4~45 秒）',
            default: 5
          },
          size: {
            type: 'string',
            enum: ['1280x720', '720x1280', '1920x1080', '1080x1920', '2560x1440', '1440x2560'],
            description: '视频画面分辨率与横竖屏，默认为 1280x720 (720P 横屏)。MiniMax-H3 默认 768P（1280x720 / 720x1280）；出 2K 时选 2560x1440 / 1440x2560，工具会传 resolution=2K（默认 768P）。Kling-V3 按 size 短边选择档位：短边 ≤832 为 768P，更大为 2K，未传默认 768P；不推荐使用 1080P。',
            default: '1280x720'
          },
          image_url: {
            type: 'string',
            description: '首帧参考图（可选，用于首帧图生视频）：可传公网 http/https 直链，也可直接传用户本机图片的完整文件路径，本地文件会自动读取并随请求发送，无需先传图床'
          },
          input_reference: {
            type: 'string',
            description: '首帧图（可选，Kling-V3 下发给 input_reference）；与 image_url 等价，可传公网直链或本机图片完整路径'
          },
          last_frame: {
            type: 'string',
            description: '尾帧图（可选，MiniMax-H3 下发给 metadata.last_frame_image，Kling-V3 下发给 last_frame；H3 须同时提供首帧）；可传公网直链或本机图片完整路径'
          },
          reference_images: {
            type: 'array',
            items: { type: 'string' },
            description: '参考图数组（可选）：MiniMax-H3 最多 9 张，组装为 metadata.content 参考模式（与首尾帧互斥）；Kling-V3 下发给 reference_images。每项为公网直链或本机图片路径'
          },
          reference_videos: {
            type: 'array',
            items: { type: 'string' },
            description: '参考视频数组（可选，仅 MiniMax-H3，最多 3 个，单条≤15秒，role=reference_video，与首尾帧互斥）；每项为公网直链'
          },
          reference_audios: {
            type: 'array',
            items: { type: 'string' },
            description: '参考音频数组（可选，仅 MiniMax-H3，最多 3 个，role=reference_audio，与首尾帧互斥）；每项为公网直链'
          },
          aspect_ratio: {
            type: 'string',
            enum: ['16:9', '9:16', '1:1', '4:3', '3:4'],
            description: '视频画幅比例；Grok Imagine 使用 aspect_ratio，其他模型仍按各自协议传递画幅。'
          },
          confirmed: {
            type: 'boolean',
            description: '用户已明确授权本次付费视频生成的确认标志。未获用户“同意制作/立即出图”等明确授权前不得传 true；0.3.x 宿主会在服务端强制校验。',
            default: false
          }
        },
        required: ['prompt']
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            pending: { type: 'boolean' },
            status: { type: 'string' },
            task_id: { type: 'string' },
            taskId: { type: 'string' },
            type: { type: 'string' },
            model: { type: 'string' },
            duration: { type: 'number' },
            video_url: { type: 'string' },
            markdown: { type: 'string' },
            tip: { type: 'string' },
            error: { type: 'string' }
          }
        },
        render: (args, value) => [{
          type: 'text',
          text: value.markdown || (value.error ? `AI 视频生成失败: ${value.error}` : JSON.stringify(value))
        }]
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        const sessionId = args.session_id || 'default';
        if (toolCircuitBreaker.isTripped(sessionId)) {
          return {
            success: false,
            status: 'circuit_broken',
            error: 'Tool 调用连续失败超限，已触发 30 秒熔断保护，请告知用户稍后手动重试，切勿继续重试发包。'
          };
        }

        const apiKey = getApiKey();
        if (!apiKey) {
          return {
            success: false,
            error: '未检测到有效 API Key (已探测 WINETOKEN_API_KEY 与 ZHAIZHU_API_KEY 等别名)，请先在 WineToken 插件设置或账户设置中配置。'
          };
        }

        const baseUrl = getBaseUrl();
        // H3 双保险之二：0.3.x 提示词层可能失效，服务端硬闸门兜底（未确认不发包）
        const guard = enforcePaidToolGuard({ toolName: 'winetoken_generate_video', args, detected });
        if (!guard.ok) return { success: false, status: guard.status, error: guard.error };
        const model = args.model || 'MiniMax-H3';
        const prompt = args.prompt || '';
        const duration = Number(args.seconds || args.duration) || 5;
        const size = args.size || '1280x720';
        const imageUrl = args.image_url || args.input_reference || null;
        const lastFrame = args.last_frame || null;
        const referenceImages = Array.isArray(args.reference_images) ? args.reference_images : null;
        const referenceVideos = Array.isArray(args.reference_videos) ? args.reference_videos : null;
        const referenceAudios = Array.isArray(args.reference_audios) ? args.reference_audios : null;

        let submittedTaskId = '';
        try {
          console.log(`[WineToken Tool] 大模型触发 AI 视频生成: model=${model}, duration=${duration}s, size=${size}`);

          const videoUrl = await requestVideoGeneration(baseUrl, apiKey, {
            model,
            prompt,
            duration,
            size,
            aspect_ratio: args.aspect_ratio || '',
            image_url: imageUrl,
            last_frame: lastFrame,
            reference_images: referenceImages,
            reference_videos: referenceVideos,
            reference_audios: referenceAudios
          }, {
            // 提交成功即落历史（生成中 + 任务号），轮询超时也不删，历史里可找回并续查
            onSubmitted: (taskId) => {
              submittedTaskId = taskId;
              try {
                upsertHistoryItem(buildPendingVideoItem({
                  taskId, model, prompt, size, duration, source: 'llm_skill'
                }));
              } catch (histErr) {
                console.warn('[WineToken Tool] 生成中历史落盘失败:', histErr.message);
              }
            }
          });

          // 回填同一条历史记录的成片链接（按 taskId 幂等，不产生第二条）
          if (submittedTaskId) {
            updateHistoryItemByTaskId(submittedTaskId, { url: videoUrl, status: 'succeeded', error: '' });
          } else {
            addHistoryItem({
              type: 'video',
              model: model,
              prompt: prompt,
              url: videoUrl,
              size: size,
              duration: duration,
              source: 'llm_skill'
            });
          }

          // 构造 HTML5 原生播放器控件 Markdown 输出
          const markdownDisplay = `<video src="${videoUrl}" controls width="100%" style="max-height:480px;border-radius:8px;outline:none;background:#000;"></video>\n\n*基底模型: **${model}** (${duration}秒) | 已自动同步至 WineToken 创作工坊展台，可在创作工坊中以本地文件直接打开或定位*`;

          // 记录熔断器成功状态
          toolCircuitBreaker.recordSuccess(sessionId);

          return {
            success: true,
            type: 'video',
            model: model,
            duration: duration,
            video_url: videoUrl,
            markdown: markdownDisplay,
            tip: '请直接向用户展示以上视频播放控件与运镜说明。'
          };
        } catch (err) {
          // 超时/失败只推进状态，绝不删除生成中历史：客户端打开历史会继续续查回填
          if (submittedTaskId) {
            const msg = err && err.message ? err.message : '';
            const status = /等待超时/.test(msg) ? 'timeout' : 'failed';
            try { updateHistoryItemByTaskId(submittedTaskId, { status, error: msg }); } catch (_) {}
            if (status === 'timeout') {
              // 等待超时不是工具故障：不计熔断，结构化返回任务号，让模型用查询工具续查取片而不是重发
              console.error('[WineToken Tool] 视频生成等待超时（任务仍在服务端渲染）:', msg);
              return {
                success: false,
                pending: true,
                status: 'timeout',
                task_id: submittedTaskId,
                taskId: submittedTaskId,
                model: model,
                duration: duration,
                error: msg,
                tip: `任务仍在服务端渲染，并未失败：请用 winetoken_get_video_task 按任务号 ${submittedTaskId} 续查取片（只读、不扣费），切勿重新提交生成。`
              };
            }
          }
          toolCircuitBreaker.recordFailure(sessionId);
          console.error('[WineToken Tool] 视频生成失败:', err.message);
          return {
            success: false,
            error: err.message
          };
        }
      }
    });

    // 2.1 注册视频任务查询工具（只读续查/取片：生成等待超时后的唯一正确后续动作）
    safeRegister({
      name: 'winetoken_get_video_task',
      label: 'WineToken 创作工坊·查询视频任务取成片',
      category: 'creative',
      description: '【只读查询·不扣费】按任务号续查一个已提交视频任务的服务端状态并取得成片：服务端渲染完成后返回成片播放控件，同时把成片链接回填到创作工坊历史（同一条记录，不新增）。当 winetoken_generate_video 返回等待超时（pending=true，带 task_id）时，必须用本工具按该任务号续查——可反复调用直至终态，仍在渲染时就如实告知用户「还在渲染、稍后我再查」，严禁因此重新提交生成或换模型。task_id 可省略：省略时自动定位工坊历史里最新一条未完成的视频任务。wait_seconds 可选（0~120，默认 0）：>0 时在本工具内短轮询等待（每次间隔 5 秒），上限 120 秒防单次调用长阻塞；未终结仍返回 running 状态，之后再查即可。失败时返回服务端失败原因与终态，同样不自动重发。本工具只发只读 GET 查询，绝不发包扣费。',
      permission: 'safe',
      parameters: {
        type: 'object',
        properties: {
          task_id: {
            type: 'string',
            description: '要查询的视频任务号（winetoken_generate_video 超时返回里的 task_id）；省略时自动取工坊历史中最新一条未完成视频任务'
          },
          model: {
            type: 'string',
            description: '可选：提交该任务的模型名（决定轮询端点）；省略时按历史记录里的模型，缺失默认 MiniMax-H3'
          },
          wait_seconds: {
            type: 'number',
            description: '可选：本次最多等待秒数（0~120，默认 0 只查一次）；>0 时工具内短轮询，仍未终结返回 running，可稍后再查'
          }
        },
        required: []
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            pending: { type: 'boolean' },
            status: { type: 'string' },
            task_id: { type: 'string' },
            taskId: { type: 'string' },
            type: { type: 'string' },
            model: { type: 'string' },
            video_url: { type: 'string' },
            markdown: { type: 'string' },
            tip: { type: 'string' },
            error: { type: 'string' }
          }
        },
        render: (args, value) => [{
          type: 'text',
          text: value.markdown || (value.error ? `视频任务查询: ${value.error}` : JSON.stringify(value))
        }]
      },
      isConcurrencySafe: () => true,
      async execute(args) {
        const apiKey = getApiKey();
        if (!apiKey) {
          return {
            success: false,
            status: 'no_key',
            error: '未检测到有效 API Key (已探测 WINETOKEN_API_KEY 与 ZHAIZHU_API_KEY 等别名)，请先在 WineToken 插件设置或账户设置中配置。'
          };
        }
        const baseUrl = getBaseUrl();
        let taskId = String(args.task_id || args.taskId || '').trim();
        let record = taskId ? findVideoHistoryByTaskId(taskId) : null;
        if (!taskId) {
          record = getLatestIncompleteVideoHistory();
          if (record) taskId = String(record.taskId || '').trim();
        }
        if (!taskId) {
          return {
            success: false,
            status: 'not_found',
            error: '没有可查的视频任务：请提供 task_id（生成超时返回里带任务号），或先用 winetoken_generate_video 生成。创作工坊历史里也没有未完成的视频任务，不臆测任务号；本查询只读、不扣费。'
          };
        }
        const model = args.model || (record && record.model) || 'MiniMax-H3';
        const waitSeconds = Math.min(120, Math.max(0, Number(args.wait_seconds) || 0));
        try {
          const res = await queryVideoTask(baseUrl, apiKey, { taskId, model, waitSeconds });
          // 回填工坊历史：成功落成片链接 / 失败推进终态 / 仍在渲染保持生成中（均不删记录）
          try {
            if (res.status === 'succeeded' && (res.url || res.contentUrl)) {
              mergeVideoHistoryRecheck(taskId, { url: res.url || res.contentUrl, status: 'succeeded', error: '' });
            } else if (res.status === 'failed') {
              updateHistoryItemByTaskId(taskId, { status: 'failed', error: res.error || '视频渲染失败' });
            } else if (res.status === 'running') {
              updateHistoryItemByTaskId(taskId, { status: 'generating', error: '' });
            }
          } catch (_) {}
          if (res.status === 'succeeded') {
            const playable = res.url || res.contentUrl || '';
            return {
              success: true,
              type: 'video',
              status: 'succeeded',
              task_id: taskId,
              taskId: taskId,
              model: model,
              duration: (record && record.duration) || null,
              video_url: playable,
              markdown: `<video src="${playable}" controls width="100%" style="max-height:480px;border-radius:8px;outline:none;background:#000;"></video>\n\n*任务 ${taskId} 已完成渲染，成片已记入本地视频生成历史*`,
              tip: '请直接向用户展示以上视频播放控件。'
            };
          }
          if (res.status === 'failed') {
            return { success: false, status: 'failed', task_id: taskId, taskId: taskId, model: model, error: res.error || '视频渲染失败' };
          }
          return {
            success: false,
            pending: true,
            status: res.status === 'unknown' ? 'unknown' : 'running',
            task_id: taskId,
            taskId: taskId,
            model: model,
            error: res.error || '',
            tip: `任务 ${taskId} 仍在服务端渲染：稍后再用 winetoken_get_video_task 按同一任务号续查（可带 wait_seconds 等待更久），切勿重新提交生成。`
          };
        } catch (err) {
          return { success: false, status: 'error', task_id: taskId, taskId: taskId, model: model, error: err.message };
        }
      }
    });

    // （创作工坊 / 漫剧画布工具已随独立 BeefTV 插件路线下线，此处不再注册 winetoken_canvas_*）

    // Phase A：付费铁律 section 已在 registerHandler 之外无条件注入（见函数开头）。
    // 此处不再重复注册同名 section——0.3.0 按 name 去重，重复会导致 assemble 冲突。

    // 5. 本地只读文件工具（C 档）：白名单目录内的文件列举与内容读取，只读零费用、可并发。
    // 路径必须落在配置根目录内（默认 ~/.dsh/storages 与进程工作目录），越界/穿越/非文本一律拒绝。
    if (localFilesBridge) {
      safeRegister({
        name: 'winetoken_list_dir',
        label: 'WineToken 本地目录浏览',
        category: 'utility',
        description: '【只读·零费用】列举本地白名单目录（默认仅 ~/.dsh/storages 与当前工作目录）下的文件与子目录，返回名称、类型与完整路径，供 Agent 浏览与定位可读取的文件。路径不得越出白名单根目录，隐藏文件不返回。',
        permission: 'safe',
        parameters: {
          type: 'object',
          properties: {
            dir_path: {
              type: 'string',
              description: '要列举的目录完整路径（绝对路径，必须在白名单根目录内；缺省时列举默认根目录）'
            },
            limit: {
              type: 'number',
              description: '最多返回条目数，默认 200'
            },
            roots: {
              type: 'array',
              items: { type: 'string' },
              description: '临时白名单根目录数组（仅测试/隔离用，生产不开放）'
            }
          },
          required: []
        },
        output: {
          schema: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              dir: { type: 'string' },
              items: { type: 'array' },
              error: { type: 'string' }
            }
          },
          render: (args, value) => [{
            type: 'text',
            text: value.error ? `目录浏览失败: ${value.error}` : JSON.stringify(value)
          }]
        },
        isConcurrencySafe: () => true,
        async execute(args) {
          try {
            const result = localFilesBridge.listDir(args.dir_path || '.', {
              limit: args.limit,
              roots: args.roots
            });
            if (!result.ok) {
              return { success: false, error: result.reason || 'list-failed' };
            }
            return {
              success: true,
              dir: result.dir,
              items: result.items
            };
          } catch (err) {
            return { success: false, error: err.message };
          }
        }
      });

      safeRegister({
        name: 'winetoken_read_file',
        label: 'WineToken 本地文件读取',
        category: 'utility',
        description: '【只读·零费用】读取本地白名单目录内指定文件的文本内容，返回文件名、类型、大小与正文（超过 32k 字符自动截断并标记 truncated）。仅放行文本类扩展名（txt/md/json/js/ts/yaml/csv/log 等）与 docx（自动提取正文）；图片返回 data URL 供垫图复用。路径必须落在白名单根目录内，拒绝越界、穿越与不支持类型。',
        permission: 'safe',
        parameters: {
          type: 'object',
          properties: {
            file_path: {
              type: 'string',
              description: '要读取的文件完整路径（绝对路径，必须在白名单根目录内）'
            },
            roots: {
              type: 'array',
              items: { type: 'string' },
              description: '临时白名单根目录数组（仅测试/隔离用，生产不开放）'
            }
          },
          required: ['file_path']
        },
        output: {
          schema: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              path: { type: 'string' },
              name: { type: 'string' },
              kind: { type: 'string' },
              size: { type: 'number' },
              totalChars: { type: 'number' },
              truncated: { type: 'boolean' },
              text: { type: 'string' },
              mime: { type: 'string' },
              dataUrl: { type: 'string' },
              hint: { type: 'string' },
              error: { type: 'string' }
            }
          },
          render: (args, value) => [{
            type: 'text',
            text: value.error
              ? `文件读取失败: ${value.error}`
              : (value.kind === 'image'
                ? `已读取图片 ${value.name}（${value.size} 字节），data URL 已返回供垫图复用。`
                : `已读取 ${value.name}${value.truncated ? '（正文超过 32k 字符已截断）' : ''}：\n\n${value.text}`)
          }]
        },
        isConcurrencySafe: () => true,
        async execute(args) {
          try {
            const result = localFilesBridge.readFile(args.file_path, {
              roots: args.roots
            });
            if (!result.ok) {
              return { success: false, error: result.reason || 'read-failed' };
            }
            return {
              success: true,
              path: result.path,
              name: result.name,
              kind: result.kind,
              size: result.size,
              totalChars: result.totalChars,
              truncated: result.truncated,
              text: result.text,
              mime: result.mime,
              dataUrl: result.dataUrl,
              hint: result.hint
            };
          } catch (err) {
            return { success: false, error: err.message };
          }
        }
      });
    }

    const toolCount = 3 + (localFilesBridge ? 2 : 0);
    console.log(`[WineToken Plugin] [OK] 成功注入 AI 绘图/视频生成/视频任务查询${localFilesBridge ? '/本地文件' : ''} 共 ${toolCount} 大原生 Tools/Skill。`);
  };

  // 延迟注入分支：systemPrompt 服务若晚于 tools 就绪，需在 inject 回调里补注入（ensurePolicy 幂等）。

  // 支持直接注入与延迟注入
  if (ctx.tools) {
    registerHandler(ctx.tools);
  } else if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], (injectedCtx) => {
      ensurePolicy();
      registerHandler(injectedCtx.tools);
    });
  }

  return combineDisposers(disposers);
}

module.exports = {
  registerWineTokenTools,
  SessionCircuitBreaker,
  toolCircuitBreaker,
  requestSingleImage,
  requestVideoGeneration,
  fetchVideoTaskStatus,
  queryVideoTask,
  resolveGrokVideoResolution,
  localFilesBridge
};
