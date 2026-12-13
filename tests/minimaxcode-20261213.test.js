// -*- coding: utf-8 -*-
// v2.5.54：音频模型全量下架回归黑名单（零网络、零模型调用）。
// 音频服务站内照常售卖、API 照常调用；插件侧基线/目录/价格/工坊不得出现音频模型。
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const AUDIO_IDS = [
  'MiniMax-Speech', 'MiniMax-Transcribe',
  'qwen3-tts-flash', 'qwen-audio-3.1-tts-plus', 'qwen-audio-3.1-tts-flash',
  'qwen-audio-3.0-tts-flash', 'qwen-audio-3.0-tts-plus'
];
const AUDIO_WORDS = ['万字符', '/小时', '语音合成', '语音转写'];

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('音频模型名不得出现在基线三处（parser.js / patch-engine.js / cordis.patch.yml）', () => {
  for (const rel of ['src/parser.js', 'src/patch-engine.js', 'cordis.patch.yml']) {
    const text = read(rel).toLowerCase();
    for (const id of AUDIO_IDS) {
      assert.equal(text.includes(id.toLowerCase()), false, `${rel} 不得含音频模型 ${id}`);
    }
  }
});

test('客户端正文与产物不得含音频模型 / 音频价格单位', () => {
  for (const rel of ['src/client.js', 'src/canvas-reactflow.js', 'src/updater.js']) {
    const text = read(rel);
    for (const id of AUDIO_IDS) {
      assert.equal(text.includes(id), false, `${rel} 不得含音频模型 ${id}`);
    }
    for (const word of AUDIO_WORDS) {
      assert.equal(text.includes(word), false, `${rel} 不得含音频价格/展示词 ${word}`);
    }
    assert.equal(text.includes('BASE_AUDIO_MODELS_FALLBACK'), false, `${rel} 不得含音频兜底表`);
    assert.equal(text.includes('normalizeAudioModel'), false, `${rel} 不得含音频归一化`);
  }
});

test('manifest 管理器不再消费 audioModels，音频模型不会进入插件目录', () => {
  const client = read('src/client.js');
  assert.equal(client.includes('audioModels: []'), true);
  assert.equal(client.includes('const nextAudio = (json.audioModels'), false);
  assert.equal(client.includes('audioModels: BASE_AUDIO_MODELS_FALLBACK'), false);
});
