// -*- coding: utf-8 -*-
// 2026-12-15 na 三次 H3 15 秒任务服务端 SUCCESS 但模型轮询超时、工坊历史丢片：
// ① 轮询窗口 900s（≥10 分钟）且状态/URL 识别覆盖各站形态（SUCCESS/FAILURE/result_url/content.url/嵌套 data）
// ② 新增 winetoken_get_video_task 只读续查工具：超时返回带 task_id + pending，成功回填历史
// ③ 工坊历史双源合并：磁盘已回填成片不被本地旧「生成中」覆盖。全离线、零网络、零生成。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const ISOLATED_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-videofetch-'));
process.env.HOME = ISOLATED_HOME;
process.env.USERPROFILE = ISOLATED_HOME;

const videoProtocol = require('../src/video-protocol.js');
const videoHistory = require('../src/video-history.js');
const history = require('../src/history.js');
const { requestVideoGeneration, fetchVideoTaskStatus, queryVideoTask, registerWineTokenTools } = require('../src/tool.js');

const BASE = 'https://relay.example/v1';
const TID = 'video_direct_1312831544-minimax_video_h3-425';

function pollMock(pollBody, contentOk = true) {
  return async (u) => {
    if (String(u).endsWith('/content')) {
      return {
        ok: contentOk,
        arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
        json: async () => ({})
      };
    }
    return { ok: true, json: async () => pollBody };
  };
}

test('VF1 轮询窗口 900s ≥ 10 分钟，覆盖 15 秒档约 5 分钟渲染', () => {
  assert.equal(videoProtocol.VIDEO_POLL_TIMEOUT_MS, 900000);
  assert.ok(videoProtocol.VIDEO_POLL_TIMEOUT_MS >= 600000, '轮询窗口须至少 10 分钟');
  assert.equal(
    videoProtocol.DEFAULT_MAX_ATTEMPTS * videoProtocol.DEFAULT_POLL_INTERVAL_MS,
    videoProtocol.VIDEO_POLL_TIMEOUT_MS
  );
});

test('VF2 状态归一覆盖各站形态：SUCCESS/FAILURE/嵌套 data/IN_PROGRESS', () => {
  const { extractPollStatus } = videoProtocol;
  assert.equal(extractPollStatus({ status: 'completed' }), 'succeeded');
  assert.equal(extractPollStatus({ status: 'SUCCESS' }), 'succeeded');
  assert.equal(extractPollStatus({ status: 'succeeded' }), 'succeeded');
  assert.equal(extractPollStatus({ data: { status: 'SUCCESS' } }), 'succeeded');
  assert.equal(extractPollStatus({ status: 'FAILURE' }), 'failed');
  assert.equal(extractPollStatus({ status: 'failed' }), 'failed');
  assert.equal(extractPollStatus({ status: 'IN_PROGRESS' }), 'running');
  assert.equal(extractPollStatus({ status: 'queued' }), 'running');
  assert.equal(extractPollStatus({}), '');
  assert.equal(extractPollStatus(null), '');
});

test('VF3 成片直链提取覆盖 result_url/content.url/data[0]/output', () => {
  const { extractPollUrl } = videoProtocol;
  assert.equal(extractPollUrl({ result_url: 'https://cdn/a.mp4' }), 'https://cdn/a.mp4');
  assert.equal(extractPollUrl({ content: { url: 'https://cdn/b.mp4' } }), 'https://cdn/b.mp4');
  assert.equal(extractPollUrl({ data: [{ url: 'https://cdn/c.mp4' }] }), 'https://cdn/c.mp4');
  assert.equal(extractPollUrl({ output: { video_url: 'https://cdn/d.mp4' } }), 'https://cdn/d.mp4');
  assert.equal(extractPollUrl({ data: { result_url: 'https://cdn/e.mp4' } }), 'https://cdn/e.mp4');
  assert.equal(extractPollUrl({ status: 'in_progress' }), '');
});

test('VF4 超时文案带任务号 + 续查工具指引 + 本地视频生成历史入口', () => {
  const msg = videoProtocol._timeoutMessage(TID);
  assert.ok(msg.includes(TID));
  assert.match(msg, /900 秒内服务端未终结/);
  assert.match(msg, /本地视频生成历史/);
  assert.match(msg, /winetoken_get_video_task/);
  assert.match(msg, /勿重复提交/);
});

test('VF6 fetchVideoTaskStatus：直链成功 / 内容端点取流 / 仍在渲染 / FAILURE', async () => {
  const direct = await fetchVideoTaskStatus(BASE, 'k', {
    taskId: TID, model: 'MiniMax-H3', fetchFn: pollMock({ status: 'completed', url: 'https://cdn/done.mp4' })
  });
  assert.equal(direct.status, 'succeeded');
  assert.equal(direct.url, 'https://cdn/done.mp4');

  const viaContent = await fetchVideoTaskStatus(BASE, 'k', {
    taskId: TID, model: 'MiniMax-H3', fetchFn: pollMock({ status: 'succeeded' })
  });
  assert.equal(viaContent.status, 'succeeded');
  assert.match(viaContent.url, /^data:video\/mp4;base64,/);

  const running = await fetchVideoTaskStatus(BASE, 'k', {
    taskId: TID, model: 'MiniMax-H3', fetchFn: pollMock({ status: 'IN_PROGRESS', progress: 50 })
  });
  assert.equal(running.status, 'running');
  assert.equal(running.url, '');

  const failed = await fetchVideoTaskStatus(BASE, 'k', {
    taskId: TID, model: 'MiniMax-H3', fetchFn: pollMock({ status: 'FAILURE', message: '上游渲染失败' })
  });
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /上游渲染失败/);
});

test('VF7 queryVideoTask 短轮询：窗口内由 running 转 succeeded', async () => {
  let calls = 0;
  const fetchFn = async (u) => {
    if (String(u).endsWith('/content')) return { ok: true, arrayBuffer: async () => new Uint8Array([9]).buffer };
    calls += 1;
    return calls < 3
      ? { ok: true, json: async () => ({ status: 'in_progress' }) }
      : { ok: true, json: async () => ({ status: 'SUCCESS', data: undefined, result_url: 'https://cdn/final.mp4' }) };
  };
  const res = await queryVideoTask(BASE, 'k', {
    taskId: TID, model: 'MiniMax-H3', fetchFn, waitSeconds: 5, pollIntervalMs: 1
  });
  assert.equal(res.status, 'succeeded');
  assert.equal(res.url, 'https://cdn/final.mp4');
  assert.ok(calls >= 3);
});

test('VF8 生成轮询：窗口耗尽报等待超时带任务号与续查指引；FAILURE 速失败不冒充超时', async () => {
  const submitted = [];
  await assert.rejects(
    () => requestVideoGeneration(BASE, 'k', {
      model: 'MiniMax-H3', prompt: 'x', duration: 15, size: '1280x720',
      pollIntervalMs: 1, maxPollAttempts: 2,
      fetchFn: async (u) => {
        if (String(u).endsWith('/videos')) return { ok: true, json: async () => ({ task_id: TID }) };
        return { ok: true, json: async () => ({ status: 'in_progress' }) };
      }
    }, { onSubmitted: (tid) => submitted.push(tid) }),
    (err) => {
      assert.match(err.message, /等待超时/);
      assert.ok(err.message.includes(TID), '超时错误须带任务号');
      assert.match(err.message, /winetoken_get_video_task/);
      assert.match(err.message, /本地视频生成历史/);
      return true;
    }
  );
  assert.deepEqual(submitted, [TID]);

  await assert.rejects(
    () => requestVideoGeneration(BASE, 'k', {
      model: 'MiniMax-H3', prompt: 'x', duration: 5, size: '1280x720',
      pollIntervalMs: 1, maxPollAttempts: 5,
      fetchFn: async (u) => {
        if (String(u).endsWith('/videos')) return { ok: true, json: async () => ({ task_id: TID }) };
        return { ok: true, json: async () => ({ status: 'FAILURE', message: 'firmware boom' }) };
      }
    }),
    /firmware boom/
  );
});

test('VF9 历史层：最新未完成定位 + 按任务号找回 + 续查回填落盘', () => {
  const older = videoHistory.buildPendingVideoItem({ taskId: 'task_older', model: 'MiniMax-H3' });
  const newer = videoHistory.buildPendingVideoItem({ taskId: TID, model: 'MiniMax-H3', prompt: 'na 15s' });
  history.upsertHistoryItem(older);
  history.upsertHistoryItem(newer);
  history.updateHistoryItemByTaskId(TID, { status: 'timeout', error: '900 秒内服务端未终结' });

  assert.equal(history.getLatestIncompleteVideoHistory().taskId, TID);
  assert.equal(history.findVideoHistoryByTaskId(TID).status, 'timeout');
  assert.equal(videoHistory.findLatestIncompleteVideo([
    { ...newer, url: 'https://cdn/x.mp4', status: 'succeeded' },
    older
  ]).taskId, 'task_older');
  assert.equal(videoHistory.findVideoByTaskId([], TID), null);

  history.mergeVideoHistoryRecheck(TID, { url: 'https://cdn/final425.mp4', status: 'succeeded', error: '' });
  const rec = history.findVideoHistoryByTaskId(TID);
  assert.equal(rec.url, 'https://cdn/final425.mp4');
  assert.equal(rec.status, 'succeeded');
  const disk = JSON.parse(fs.readFileSync(history.HISTORY_FILE, 'utf8'));
  assert.equal(disk.filter((x) => x.taskId === TID).length, 1, '回填不得产生第二条');
});

test('VF10 模型工具 winetoken_get_video_task 端到端：续查取片并回填历史（mock fetch）', async () => {
  const tools = [];
  const ctx = {
    tools: { register(def) { tools.push(def); return () => {}; } },
    systemPrompt: { section() { return () => {}; } }
  };
  registerWineTokenTools(ctx);
  const query = tools.find((t) => t.name === 'winetoken_get_video_task');
  assert.ok(query, '查询工具必须注册');
  assert.equal(query.permission, 'safe');

  // 种子：一条 timeout 待取片记录（模拟生成超时后历史里的现场）
  history.upsertHistoryItem(videoHistory.buildPendingVideoItem({
    taskId: 'task_429_seed', model: 'MiniMax-H3', prompt: 'na 第三条', duration: 15
  }));
  history.updateHistoryItemByTaskId('task_429_seed', { status: 'timeout', error: '等待超时' });

  const prevFetch = global.fetch;
  const prevKey = process.env.WINETOKEN_API_KEY;
  process.env.WINETOKEN_API_KEY = 'test-key-offline';
  global.fetch = async (u) => {
    const url = String(u);
    if (url.includes('/content')) return { ok: true, arrayBuffer: async () => new Uint8Array([7, 7]).buffer };
    return { ok: true, json: async () => ({ status: 'completed', url: 'https://cdn/429.mp4' }) };
  };
  try {
    const res = await query.execute({ task_id: 'task_429_seed' });
    assert.equal(res.success, true);
    assert.equal(res.status, 'succeeded');
    assert.equal(res.task_id, 'task_429_seed');
    assert.equal(res.video_url, 'https://cdn/429.mp4');
    assert.match(res.markdown, /<video/);
  } finally {
    global.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.WINETOKEN_API_KEY;
    else process.env.WINETOKEN_API_KEY = prevKey;
  }
  const rec = history.findVideoHistoryByTaskId('task_429_seed');
  assert.equal(rec.url, 'https://cdn/429.mp4', '查询成功必须把成片链接回填工坊历史磁盘记录');
  assert.equal(rec.status, 'succeeded');
});

test('VF11 源码锚点：协议层统一解析 + 超时结构化返回 + 版本 pin 2.5.72', () => {
  const proto = fs.readFileSync(path.join(ROOT, 'src', 'video-protocol.js'), 'utf8');
  assert.ok(proto.includes('extractPollStatus'), 'video-protocol.js 缺统一状态解析');
  assert.ok(proto.includes('winetoken_get_video_task'), 'video-protocol.js 超时文案缺续查指引');

  const tool = fs.readFileSync(path.join(ROOT, 'src', 'tool.js'), 'utf8');
  assert.ok(tool.includes("name: 'winetoken_get_video_task'"), 'tool.js 缺查询工具注册');
  assert.ok(tool.includes('pending: true'), 'tool.js 超时返回缺 pending 结构化标记');
  assert.ok(tool.includes('task_id: submittedTaskId'), 'tool.js 超时返回缺 task_id');

  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version, '2.5.72');
});
