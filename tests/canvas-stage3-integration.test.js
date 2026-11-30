// -*- coding: utf-8 -*-
/**
 * 阶段三联动契约测试: 宿主工具桥 / 视频状态机 / 提示词库 三者在脏环境下的端到端数据流。
 * 全部本地临时目录，不访问网络、不写源码目录、不启动真实宿主。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { CanvasStateBridge } = require('../src/canvas-state.js');
const Video = require('../src/canvas-video.js');
const Prompts = require('../src/canvas-prompts.js');
const { CanvasAssets } = require('../src/canvas-assets.js');

function makeDir(tag) {
  const dir = path.join(__dirname, '..', '.tmp', 'test_stage3_' + tag + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function cleanup(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
}

function seed(dir) {
  const projectsDir = path.join(dir, 'winetoken_projects');
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.writeFileSync(path.join(projectsDir, 'index.json'), JSON.stringify({
    version: 1, activeId: 'proj_1', projects: [{ id: 'proj_1', name: '工程一', createdAt: 1, updatedAt: 1 }], deleted: []
  }, null, 2), 'utf8');
  fs.writeFileSync(path.join(projectsDir, 'proj_1.json'), JSON.stringify({
    version: '2.3.0',
    characters: [{ id: 'c1', name: '楚云' }],
    panels: [{ id: 'p1', num: 1, x: 360, y: 60, prompt: '雨夜长街', characterId: 'c1' }],
    canvasItems: [
      { id: 'im1', type: 'image', x: 700, y: 60, data: { url: 'asset:frame.png' } },
      { id: 'v1', type: 'video', x: 700, y: 400, data: { prompt: '推镜', videoState: Video.createVideoNodeState() } }
    ],
    edges: [{ id: 'e1', from: { type: 'item', id: 'im1' }, to: { type: 'item', id: 'v1' } }],
    groups: [], viewport: { x: 40, y: 30, zoom: 1 }, activeModel: 'model-a'
  }, null, 2), 'utf8');
  return projectsDir;
}

test('Stage3 - 工具追加分镜后故事板可再读，提示词可收藏复用', () => {
  const dir = makeDir('flow');
  try {
    seed(dir);
    const bridge = new CanvasStateBridge(dir);
    const before = bridge.getStoryboard();
    assert.equal(before.totalPanels, 1);

    const added = bridge.addPanel({ prompt: '追加的反转镜头', dialogue: '原来是你', shot: 'FS' });
    assert.equal(added.panel.num, 2);
    assert.equal(added.panel.prompt, '追加的反转镜头');

    const after = bridge.getStoryboard();
    assert.equal(after.totalPanels, 2);
    assert.equal(after.panels[1].prompt, '追加的反转镜头');
    assert.equal(after.panels[1].shot, 'FS');

    // 把追加分镜的提示词收藏进提示词库，再搜索复用
    let lib = Prompts.normalizeLibrary({});
    const collected = Prompts.addPrompt(lib, { text: after.panels[1].prompt, tags: ['分镜'] });
    assert.equal(collected.added, true);
    lib = collected.library;
    assert.equal(Prompts.searchPrompts(lib, '反转').length, 1);
    assert.equal(Prompts.addPrompt(lib, { text: after.panels[1].prompt }).added, false, '重复收藏应拒绝');
  } finally { cleanup(dir); }
});

test('Stage3 - 视频节点首帧来自上游 asset 引用，生成 payload 与轮询状态机闭环', () => {
  const dir = makeDir('video');
  try {
    const projectsDir = seed(dir);
    const assetsDir = path.join(dir, 'assets');
    const assets = new CanvasAssets(assetsDir);
    // 落一张合法 PNG 资产，模拟上游图片节点
    const png = 'data:image/png;base64,' + Buffer.from('frame-payload').toString('base64');
    const saved = assets.saveDataUrl(png);

    const project = JSON.parse(fs.readFileSync(path.join(projectsDir, 'proj_1.json'), 'utf8'));
    const imageItem = project.canvasItems.find(i => i.id === 'im1');
    imageItem.data.assetKey = saved.assetKey;
    imageItem.data.url = `asset:${saved.assetKey}`;
    fs.writeFileSync(path.join(projectsDir, 'proj_1.json'), JSON.stringify(project, null, 2), 'utf8');

    const { buildGenerationContext } = require('../src/canvas-nodes.js');
    const ctx = buildGenerationContext(project, 'v1');
    assert.deepEqual(ctx.referenceImages, [`asset:${saved.assetKey}`]);
    const firstFrame = assets.readAsDataUrl(saved.assetKey);
    assert.ok(firstFrame.startsWith('data:image/png;base64,'));

    const payload = Video.buildVideoPayload({
      model: 'MiniMax-H3', prompt: '推镜', duration: 5, size: '1280x720', firstFrameUrl: firstFrame
    });
    assert.equal(payload.image, firstFrame);
    assert.equal(payload.metadata.first_frame_image, firstFrame);
    assert.equal(payload.seconds, 5);

    // 状态机: 提交 -> 轮询 -> 成功
    const submit = Video.parseSubmitResponse({ task_id: 'task_9' });
    assert.equal(submit.taskId, 'task_9');
    let state = Video.createVideoNodeState();
    state = Video.applyVideoState(state, { status: 'polling', taskId: submit.taskId });
    assert.equal(Video.isBusy(state), true);
    const reduced = Video.reducePollResponse({ status: 'succeeded', url: 'https://v/out.mp4' }, 3);
    assert.equal(reduced.done, true);
    assert.equal(reduced.videoUrl, 'https://v/out.mp4');
    state = Video.applyVideoState(state, { status: reduced.status, videoUrl: reduced.videoUrl });
    assert.equal(Video.isTerminal(state), true);
    assert.equal(state.videoUrl, 'https://v/out.mp4');
  } finally { cleanup(dir); }
});

test('Stage3 - 工具排队生成不发包，WAL 存根可被渲染进程任务队列读取', () => {
  const dir = makeDir('wal');
  try {
    seed(dir);
    const bridge = new CanvasStateBridge(dir);
    const originalFetch = global.fetch;
    let calls = 0;
    global.fetch = () => { calls++; return Promise.reject(new Error('宿主工具不应发包')); };
    let queued;
    try {
      queued = bridge.enqueueGeneration({ panelId: 'p1', prompt: '雨夜长街', kind: 'image' });
    } finally { global.fetch = originalFetch; }
    assert.equal(calls, 0);
    assert.equal(queued.status, 'queued');

    // CanvasJobQueue 读取的是同一份 winetoken_canvas_tasks.json 结构
    const { CanvasJobQueue } = require('../src/canvas-job-queue.js');
    const queue = new CanvasJobQueue(dir);
    const pending = queue.getPendingJobs();
    assert.ok(pending.some(j => j.id === queued.taskId), 'WAL 存根必须能被渲染进程队列发现');
    const job = queue.getJob(queued.taskId);
    assert.equal(job.status, 'pending');
    assert.equal(job.prompt, '雨夜长街');
  } finally { cleanup(dir); }
});

test('Stage3 - 提示词库导出/导入与工程导出清单互不混淆 (不同 app 标识)', () => {
  const lib = Prompts.normalizeLibrary([{ id: 'a', text: '电影感光影' }]);
  const promptExport = Prompts.buildExport(lib);
  const { buildExportManifest } = require('../src/canvas-export.js');
  const projectExport = buildExportManifest({ panels: [{ id: 'p1', prompt: '电影感光影' }] }, 1);
  assert.notEqual(promptExport.app, projectExport.app);
  // 工程清单误喂给提示词库导入必须被拒绝
  const wrong = Prompts.parseImport(projectExport, {});
  assert.equal(wrong.ok, false);
  assert.match(wrong.error, /来源标识/);
  // 提示词清单误喂给工程导入同样被拒绝
  const { parseImportManifest } = require('../src/canvas-export.js');
  assert.equal(parseImportManifest(JSON.stringify(promptExport)).ok, false);
});

test('Stage3 - 画布多图汇入与模型分流集成 (H3 4图 / Omni 前3 / Grok 首帧 / 真实执行闭环)', async () => {
  const dir = makeDir('multiref');
  try {
    const assetsDir = path.join(dir, 'assets');
    const assets = new CanvasAssets(assetsDir);
    const savedKeys = [1, 2, 3, 4].map((idx) => {
      const png = 'data:image/png;base64,' + Buffer.from(`frame-payload-${idx}`).toString('base64');
      return assets.saveDataUrl(png).assetKey;
    });

    const project = {
      version: '2.5.1',
      nodes: [
        { id: 'im1', type: 'imageNode', position: { x: 40, y: 40 }, data: { assetKey: savedKeys[0] } },
        { id: 'im2', type: 'imageNode', position: { x: 40, y: 180 }, data: { assetKey: savedKeys[1] } },
        { id: 'im3', type: 'imageNode', position: { x: 40, y: 320 }, data: { assetKey: savedKeys[2] } },
        { id: 'im4', type: 'imageNode', position: { x: 40, y: 460 }, data: { assetKey: savedKeys[3] } },
        { id: 'txt1', type: 'textNode', position: { x: 40, y: 600 }, data: { text: '@[图1] 与 @[图2] 协同登场' } },
        { id: 'v1', type: 'videoNode', position: { x: 420, y: 200 }, data: { prompt: '推镜全景' } }
      ],
      edges: [
        { id: 'e1', source: 'im1', target: 'v1', type: 'default' },
        { id: 'e2', source: 'im2', target: 'v1', type: 'default' },
        { id: 'e3', source: 'im3', target: 'v1', type: 'default' },
        { id: 'e4', source: 'im4', target: 'v1', type: 'default' },
        { id: 'e5', source: 'txt1', target: 'v1', type: 'default' }
      ]
    };

    const { buildGenerationContext } = require('../src/canvas-nodes.js');
    const ctx = buildGenerationContext(project, 'v1');
    assert.equal(ctx.mode, 'multi_reference');
    assert.equal(ctx.referenceImages.length, 4);

    const resolvedRefs = ctx.referenceImages.map((r) => assets.readAsDataUrl(r.slice(6)));

    // 1. MiniMax-H3 取全量 4 张并入 metadata.content
    const capsH3 = Video.getVideoModelCapabilities('MiniMax-H3');
    const refsH3 = resolvedRefs.slice(0, capsH3.maxRefImages);
    const payloadH3 = Video.buildVideoPayload({
      model: 'MiniMax-H3',
      prompt: Video.compileVideoPrompt(ctx.prompt, refsH3.map((u, i) => ({ index: i + 1, name: `图${i + 1}`, dataUrl: u }))),
      referenceImages: refsH3,
      referenceMode: 'reference'
    });
    assert.equal(payloadH3.metadata.content.length, 5);
    assert.equal(payloadH3.image, undefined);
    assert.equal(payloadH3.metadata.first_frame_image, undefined);
    assert.equal(payloadH3.metadata.content[0].text.includes('图1 与 图2'), true);

    // 2. omni-1.2-flash 截断前 3 张并入 metadata.reference_images
    const capsOmni = Video.getVideoModelCapabilities('omni-1.2-flash');
    assert.equal(capsOmni.maxRefImages, 3);
    const refsOmni = resolvedRefs.slice(0, capsOmni.maxRefImages);
    const payloadOmni = Video.buildVideoPayload({
      model: 'omni-1.2-flash',
      prompt: ctx.prompt,
      referenceImages: refsOmni,
      referenceMode: 'reference'
    });
    assert.deepEqual(payloadOmni.metadata.reference_images, resolvedRefs.slice(0, 3));
    assert.equal(payloadOmni.image, undefined);

    // 3. grok-imagine-video-1.5 仅取首张退化为首帧
    const capsGrok = Video.getVideoModelCapabilities('grok-imagine-video-1.5');
    assert.equal(capsGrok.maxRefImages, 1);
    const refsGrok = resolvedRefs.slice(0, capsGrok.maxRefImages);
    const payloadGrok = Video.buildVideoPayload({
      model: 'grok-imagine-video-1.5',
      prompt: ctx.prompt,
      firstFrameUrl: refsGrok[0],
      referenceImages: refsGrok
    });
    assert.equal(payloadGrok.image, resolvedRefs[0]);
    assert.equal(payloadGrok.image_url, resolvedRefs[0]);
    assert.equal(payloadGrok.metadata, undefined);

    // 4. executeVideoNodeTask 真实请求编排 (mock fetchFn 零网络调用 + 落盘本地资产)
    const fetchLog = [];
    const mockFetch = async (url, opts = {}) => {
      fetchLog.push({ url, opts });
      if (url.endsWith('/v1/videos')) {
        return { ok: true, json: async () => ({ task_id: 'task_omni_multi' }) };
      }
      if (url.endsWith('/v1/videos/task_omni_multi')) {
        return { ok: true, json: async () => ({ status: 'succeeded', url: 'https://cdn.test/final.mp4' }) };
      }
      if (url === 'https://cdn.test/final.mp4') {
        return { ok: true, arrayBuffer: async () => Buffer.from('mp4-binary-content').buffer };
      }
      throw new Error('unexpected url: ' + url);
    };

    const result = await Video.executeVideoNodeTask({
      baseUrl: 'https://www.winetoken.asia',
      apiKey: 'sk-mock',
      model: 'omni-1.2-flash',
      prompt: ctx.prompt,
      duration: 5,
      size: '1280x720',
      referenceUrls: resolvedRefs,
      assetsDriver: assets,
      fetchFn: mockFetch,
      pollIntervalMs: 1
    });

    assert.equal(result.status, 'succeeded');
    assert.ok(result.assetKey);
    assert.equal(result.videoUrl, `asset:${result.assetKey}`);
    assert.equal(assets.exists(result.assetKey), true);

    const submitBody = JSON.parse(fetchLog[0].opts.body);
    assert.deepEqual(submitBody.metadata.reference_images, resolvedRefs.slice(0, 3));
  } finally {
    cleanup(dir);
  }
});
