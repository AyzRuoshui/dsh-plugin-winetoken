// -*- coding: utf-8 -*-
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseModelList, isNonChatModel } = require('../src/parser.js');

test('ModelParser - 8 款生图与视频模型必须被 isNonChatModel 准确识别并过滤', () => {
  const nonChatIds = [
    'gpt-image-2.6-flare',
    'gpt-image-2.6-sunburst',
    'grok-imagine-image-2.0',
    'gemini-imagen-3',
    'sensenova-u1.6-lite',
    'MiniMax-H3',
    'MiniMax-H3-2K',
    'grok-imagine-video-1.5'
  ];

  for (const id of nonChatIds) {
    assert.equal(isNonChatModel(id), true, `模型 ${id} 必须被判定为非对话模型`);
  }

  const parsed = parseModelList(nonChatIds, true);
  assert.equal(parsed.length, 0, '过滤非对话模型后解析结果必须为空');
});

test('ModelParser - 21 款在架对话推理模型必须全部通过解析并具备正确元数据', () => {
  const activeChatIds = [
    'claude-fable-5-2',
    'claude-opus-5-5',
    'deepseek-v4-pro',
    'deepseek-v4.1-flash',
    'glm-5.4',
    'glm-5.3-flash',
    'gpt-6.2-astra',
    'gpt-6.2-sol',
    'gpt-5.6-luna',
    'gpt-6-luna',
    'grok-4.7',
    'hy4',
    'hy4-flash',
    'kimi-k3.1-pro',
    'mimo-v2.6-flash',
    'mimo-v2.6-pro',
    'minimax-m3.1-flash',
    'sensenova-6.8-flash',
    'doubao-seed-lite',
    'minimax-m4',
    'qwen-3.8-flash'
  ];

  const parsed = parseModelList(activeChatIds, true);
  assert.equal(parsed.length, 21, '21 款对话模型必须全部通过解析且未被非对话正则误杀');

  for (const m of parsed) {
    assert.ok(!m.name.includes('(') && !m.name.includes('（'), `解析后的模型 ${m.id} 名称不应含括号: ${m.name}`);
  }

  // 1. 验证 mimo-v2.6-flash 规格
  const mimoFlash = parsed.find(m => m.id === 'mimo-v2.6-flash');
  assert.ok(mimoFlash, '必须解析出 mimo-v2.6-flash');
  assert.equal(mimoFlash.name, 'MiMo V2.6 Flash');
  assert.equal(mimoFlash.contextWindow, 1048576);
  assert.equal(mimoFlash.maxTokens, 131072);
  assert.deepEqual(mimoFlash.input, ['text', 'image']);
  assert.deepEqual(mimoFlash.reasoningEfforts, {
    low: 'low',
    medium: 'medium',
    high: 'high',
    max: 'max'
  });

  // 1b. 验证重新上架的 gpt-5.6-luna / gpt-6-luna 规格
  for (const id of ['gpt-5.6-luna', 'gpt-6-luna']) {
    const m = parsed.find(x => x.id === id);
    assert.ok(m, `必须解析出重新上架模型: ${id}`);
    assert.equal(m.contextWindow, 1050000);
    assert.equal(m.maxTokens, 128000);
    assert.deepEqual(m.input, ['text', 'image']);
    assert.deepEqual(m.reasoningEfforts, {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    });
  }

  // 2. 验证 claude-fable-5-2 规格
  const fable = parsed.find(m => m.id === 'claude-fable-5-2');
  assert.ok(fable, '必须解析出 claude-fable-5-2');
  assert.equal(fable.name, 'Claude 5.2 Fable');
  assert.equal(fable.contextWindow, 1048576);
  assert.equal(fable.maxTokens, 131072);
  assert.deepEqual(fable.input, ['text', 'image']);

  // 3. 验证 hy4 与 hy4-flash 规格
  const hy4 = parsed.find(m => m.id === 'hy4');
  assert.ok(hy4, '必须解析出 hy4');
  assert.equal(hy4.name, '腾讯混元 Hy4');
  assert.equal(hy4.contextWindow, 1048576);
  assert.deepEqual(hy4.input, ['text', 'image']);

  const hy4Flash = parsed.find(m => m.id === 'hy4-flash');
  assert.ok(hy4Flash, '必须解析出 hy4-flash');
  assert.equal(hy4Flash.name, '腾讯混元 Hy4 Flash');
  assert.equal(hy4Flash.contextWindow, 1048576);
  assert.deepEqual(hy4Flash.input, ['text', 'image']);

  // 4. 验证本次补齐的 3 款模型（manifest 逐字规格；minimax-m4 / qwen-3.8-flash 按站长 2026-12-04 官方核对更正）
  const specs = {
    'doubao-seed-lite': { contextWindow: 1024000, maxTokens: 256000, input: ['text', 'image'], efforts: { low: 'low', medium: 'medium', high: 'high' } },
    'minimax-m4': { contextWindow: 1048576, maxTokens: 262144, input: ['text', 'image'], efforts: { low: 'low', medium: 'medium', high: 'high', max: 'max' } },
    'qwen-3.8-flash': { contextWindow: 1000000, maxTokens: 131072, input: ['text', 'image'], efforts: { low: 'low', medium: 'medium', high: 'high' } }
  };
  for (const [id, spec] of Object.entries(specs)) {
    const m = parsed.find(x => x.id === id);
    assert.ok(m, `必须解析出补齐模型: ${id}`);
    assert.equal(m.name, id, `${id} 显示名称须与 manifest 逐字一致`);
    assert.equal(m.contextWindow, spec.contextWindow);
    assert.equal(m.maxTokens, spec.maxTokens);
    assert.deepEqual(m.input, spec.input, `${id} 输入形态须与 manifest 一致`);
    assert.deepEqual(m.reasoningEfforts, spec.efforts, `${id} 档位须与 manifest 一致`);
  }
});

test('ModelParser - glm-5.3 / kimi-k3 四档（low/medium/high/max），名称与上下文不变', () => {
  const four = { low: 'low', medium: 'medium', high: 'high', max: 'max' };
  const parsed = parseModelList(['glm-5.3', 'kimi-k3'], true);
  assert.equal(parsed.length, 2);
  for (const m of parsed) {
    assert.deepEqual(m.reasoningEfforts, four, `${m.id} 必须四档（含 max）`);
    assert.equal(m.name, m.id, '显示名漂移本单不动');
    assert.equal(m.contextWindow, 1048576);
    assert.equal(m.maxTokens, 131072);
  }
});

test('ModelParser - 基线注入模型档位仅含宿主允许集', () => {
  const ids = [
    'deepseek-v4-pro', 'deepseek-v4.1-flash', 'claude-fable-5-2'
  ];
  const parsed = parseModelList(ids, true);
  const allowed = new Set(['low', 'medium', 'high', 'max']);
  for (const m of parsed) {
    if (!m.reasoningEfforts) continue;
    for (const k of Object.keys(m.reasoningEfforts)) {
      assert.ok(allowed.has(k), `模型 ${m.id} 含非法档位键 ${k}`);
    }
  }
});
