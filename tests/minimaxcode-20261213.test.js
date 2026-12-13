// -*- coding: utf-8 -*-
// 2026-12-13：MiniMax-Speech / MiniMax-Transcribe 离线基线契约（零网络、零模型调用）。
const assert = require('node:assert/strict');
const test = require('node:test');
const { isNonChatModel } = require('../src/parser.js');

const AUDIO_IDS = ['MiniMax-Speech', 'MiniMax-Transcribe'];

test('MiniMax 音频两腿被识别为非对话模型，不污染对话下拉', () => {
  for (const id of AUDIO_IDS) assert.equal(isNonChatModel(id), true, id);
});

test('音频两腿介绍约 180 字，不含渠道来源与价格，厂商 MiniMax', () => {
  const fs = require('fs');
  const path = require('path');
  const client = fs.readFileSync(path.join(__dirname, '..', 'src', 'client.js'), 'utf8');
  for (const id of AUDIO_IDS) {
    assert.ok(client.includes(`id: '${id}'`), id);
  }
  const speech = client.split("id: 'MiniMax-Speech'")[1].split("desc: '")[1].split("'")[0];
  const transcribe = client.split("id: 'MiniMax-Transcribe'")[1].split("desc: '")[1].split("'")[0];
  for (const desc of [speech, transcribe]) {
    assert.ok(desc.length >= 150 && desc.length <= 220, `desc length ${desc.length}`);
    assert.ok(!desc.includes('minimax-code'), '渠道来源不得进介绍');
    assert.ok(!desc.includes('¥') && !desc.includes('价格'), '价格不得进介绍');
    assert.ok(desc.includes('MiniMax'), '厂商须写 MiniMax');
  }
});

test('manifest 管理器暴露 audioModels 且含两条基线腿', () => {
  const fs = require('fs');
  const path = require('path');
  const client = fs.readFileSync(path.join(__dirname, '..', 'src', 'client.js'), 'utf8');
  assert.ok(client.includes('getAudioModels()'));
  assert.ok(client.includes('audioModels: BASE_AUDIO_MODELS_FALLBACK'));
  assert.ok(client.includes('const nextAudio = (json.audioModels || []).map(normalizeAudioModel)'));
});


test('音频基线价目为官方口径：Speech ¥3.5/万字符、Transcribe ¥2.5/小时', () => {
  const fs = require('fs');
  const path = require('path');
  const client = fs.readFileSync(path.join(__dirname, '..', 'src', 'client.js'), 'utf8');
  assert.ok(client.includes("costPer10kChars: 3.5"));
  assert.ok(client.includes("costPerHour: 2.5"));
  assert.ok(client.includes("priceText: '¥3.5/万字符'"));
  assert.ok(client.includes("priceText: '¥2.5/小时'"));
  assert.ok(!client.includes('0.0008/秒') && !client.includes('0.0004/秒'));
});
