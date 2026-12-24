// -*- coding: utf-8 -*-
/**
 * WineToken 模型元数据智能解析引擎
 * 自动计算上下文 (contextWindow)、最大输出 (maxTokens)、多模态 (input)、推理思考链 (reasoningEfforts)
 */

// 纯生图/生视频/语音非对话模型黑名单（在桌面端对话框中过滤掉）
const NON_CHAT_PATTERNS = [
  /imagine-image/i,
  /imagine-video/i,
  /gpt-image/i,
  /gemini-imagen/i,
  /imagen-3/i,
  /gemini-veo/i,
  /-tts$/i,
  /qwen-audio-\d\.\d-tts-/i, // Qwen-Audio TTS 系列（-plus/-flash 结尾不落 -tts$，显式拦截）
  /sensenova-u1\.6-lite/i,
  /minimax-h3/i,       // MiniMax H3 视频生成模型
  /-h3$/i,             // 视频模型变体
  /kling/i,            // 可灵 Kling-V3 视频生成模型
  /video/i,            // 任何显式包含 video 的视频模型
  /nano-banana/i,      // Nano Banana 3 / 2.1 生图模型（双保险：allowlist 先在 sync.js 闸门拦截，覆盖 NB3）
  /^omni-1\.2-flash$/i, // Omni 1.2 Flash 生视频模型（双保险，锚定全 id 避免误伤 chat）
  /^seedance-2\.5$/i,   // Seedance 2.5 视频生成模型
  /^happywan$/i         // Happywan 视频生成模型
];

// 已知模型的精确规格库（100% 对齐 WineToken 线上生产数据库与离线基线）
const EXACT_MODEL_SPECS = {
  // Anthropic Claude
  'claude-opus-5-5': {
    name: 'Claude 5.5 Opus',
    contextWindow: 1048576, // 1M 上下文 (Anthropic 官方规格，Opus 5.5)
    maxTokens: 131072,     // 128K 最大输出 (官方)
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },

  // DeepSeek 深度思考与多模态推理
  'deepseek-v4-pro': {
    name: 'DeepSeek V4 Pro',
    contextWindow: 1048576, // 1M 上下文 (DeepSeek V4 官方规格)
    maxTokens: 393216,      // 384K 最大输出 (官方)
    input: ['text'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },
  'deepseek-v4.1-flash': {
    name: 'DeepSeek V4.1 Flash',
    contextWindow: 1048576, // 1M 上下文 (上游变体规格，站长确认，不套公开版 DeepSeek 家族规格)
    maxTokens: 393216,      // 384K 最大输出 (站长确认)
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },

  // 华为 openPangu（官方 512K 上下文 / 函数调用 / 前缀续写 / 前缀缓存 / CoT / 思考可开关；
  // 最大输出 64K：宿主压缩阈值修正（524288-65536-65536），避免会话 68K 触发死循环压缩；
  // 视觉与命名思考档位官方未公开，不臆测）
  'openpangu-2.1-pro': {
    name: 'openPangu-2.1-Pro',
    contextWindow: 524288, // 512K 上下文（华为云 MaaS 官方）
    maxTokens: 65536,     // 64K 最大输出（宿主压缩阈值修正，留足会话余量）
    input: ['text'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high'
    }
  },

  // 智谱 GLM 系列
  'glm-5.4': {
    name: 'GLM-5.4',
    contextWindow: 1048576, // 1M 上下文 (智谱官方 GLM-5.4 规格，Loop Transformer，最大输出 128K)
    maxTokens: 131072,
    input: ['text', 'image'], // 官方新增视觉理解能力
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },
  'glm-5.3': {
    name: 'glm-5.3',
    contextWindow: 1048576,
    maxTokens: 131072,
    input: ['text'], // 线上 manifest vision=false
    isReasoning: true,
    reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', max: 'max' }
  },
  'glm-5.3-flash': {
    name: 'GLM-5.3 Flash',
    contextWindow: 1048576, // 1M 上下文 (智谱官方 GLM-5.2/5.3 规格，最大输出 128K)
    maxTokens: 131072,
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },

  // OpenAI GPT 系列
  'gpt-6.3-astra': {
    name: 'GPT-6.3 Astra',
    desc: '新一代高阶推理模型，面向复杂分析与长链路任务场景。原生支持图文理解、多档思考与并行工具调用，在深度分析、代码生成、数学推导与多步规划上表现稳定；可直接承担智能体主循环中的规划与反思环节，对模糊需求具备较强的澄清、拆解与自校验能力，长上下文下仍能保持论证连贯与重点聚焦。适合复杂问题研判、技术方案设计、长文档分析与高质量内容创作，兼顾推理深度与响应效率。',
    contextWindow: 1050000, // OpenAI 官方 1,050,000
    maxTokens: 128000,     // OpenAI 官方 128,000
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },
  'gpt-6.2-sol': {
    name: 'GPT-6.2 Sol',
    contextWindow: 1050000, // OpenAI 官方 1,050,000
    maxTokens: 128000,     // OpenAI 官方 128,000
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },
  'gpt-5.6-luna': {
    name: 'GPT-5.6 Luna',
    contextWindow: 1050000,
    maxTokens: 128000,
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },
  'gpt-6-luna': {
    name: 'GPT-6 Luna',
    contextWindow: 1050000,
    maxTokens: 128000,
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },

  // xAI Grok 系列
  'grok-4.7': {
    name: 'Grok 4.7',
    contextWindow: 500000, // 500K 上下文 (xAI 官方规格；官方未单列输出上限，maxTokens 暂保留)
    maxTokens: 16384,
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high'
    }
  },
  // 腾讯混元 Hy 系列
  'hy4': {
    name: '腾讯混元 Hy4',
    contextWindow: 1048576, // 1M 上下文
    maxTokens: 64000,       // 64K 最大输出
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high'
    }
  },
  'hy4.1-flash': {
    name: '腾讯混元 Hy4.1 Flash',
    contextWindow: 960000, // 1M 上下文
    maxTokens: 64000,       // 64K 最大输出
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high'
    }
  },

  // 月之暗面 Kimi
  'kimi-k3': {
    name: 'kimi-k3',
    contextWindow: 1048576,
    maxTokens: 131072,
    input: ['text', 'image'], // 线上 manifest vision=true
    isReasoning: true,
    reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', max: 'max' }
  },
  'kimi-k3.1-pro': {
    name: 'Kimi K3.1 Pro',
    contextWindow: 1048576, // 1M 上下文
    maxTokens: 131072,
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },
  'kimi-k3.2-flash': {
    name: 'Kimi K3.2 Flash',
    contextWindow: 1048576, // 1M 上下文
    maxTokens: 131072, // 官方默认 max_completion_tokens
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },

  // 小米 MiMo 系列
  'mimo-v2.6-flash': {
    name: 'MiMo V2.6 Flash',
    contextWindow: 1048576,
    maxTokens: 131072,
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },
  'mimo-v2.6-pro': {
    name: 'MiMo V2.6 Pro',
    contextWindow: 1048576, // 1M 上下文
    maxTokens: 131072,      // 128K 最大输出
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },

  // MiniMax
  'minimax-m3.1-flash': {
    name: 'MiniMax M3.1 Flash',
    contextWindow: 1048576, // 1M 上下文
    maxTokens: 131072,
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high',
      max: 'max'
    }
  },

  // 商汤日日新 SenseNova
  'sensenova-6.9-flash': {
    name: 'SenseNova 6.9 Flash',
    contextWindow: 262144, // 262K 上下文
    maxTokens: 65536,      // 64K 最大输出
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: {
      low: 'low',
      medium: 'medium',
      high: 'high'
    }
  },

  // ---- 审计补录：原走 heuristicInfer()，官方规格与启发式冲突，改为显式条目 ----
  'step-5': {
    name: 'Step 5',
    contextWindow: 1048576,
    maxTokens: 65536,
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', max: 'max' }
  },
  'qwen4-max': {
    name: 'Qwen4 Max',
    contextWindow: 1048576,
    maxTokens: 131072,
    input: ['text', 'image'],
    // 档位按站长复核拍板：low/medium/high/max 四档
    isReasoning: true,
    reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', max: 'max' }
  },
  'gemini-4-helium': {
    name: 'Gemini 4 Helium',
    desc: 'Gemini 4 Helium 是面向日常智能体与高频协作的轻量级多模态推理模型，主打极速响应与高性价比。支持 1M 超长上下文与原生图文理解，内置 low、medium、high 三档可调思考强度，兼顾工具调用稳定性与结构化输出能力。适合作为智能体默认工作模型，高效胜任多轮对话、信息检索、代码编写与长文档分析等任务，在响应速度与推理质量之间取得均衡。',
    contextWindow: 1048576,
    maxTokens: 65536,
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: { low: 'low', medium: 'medium', high: 'high' }
  },
  'gemini-4-neon': {
    name: 'Gemini 4 Neon',
    contextWindow: 1048576,
    maxTokens: 65536, // 存疑：官方长解码可达 1048576
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: { low: 'low', medium: 'medium', high: 'high' }
  },
  // MiniMax
  'minimax-m4': {
    name: 'minimax-m4',
    contextWindow: 1048576,
    maxTokens: 262144,
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', max: 'max' }
  },
  'minimax-m4-highspeed': {
    name: 'minimax-m4-highspeed',
    contextWindow: 1048576,
    maxTokens: 262144,
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', max: 'max' }
  },
  // 千问 Qwen
  'qwen-3.8-flash': {
    name: 'qwen-3.8-flash',
    contextWindow: 1000000,
    maxTokens: 131072,
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: { low: 'low', medium: 'medium', high: 'high' }
  },
  // Meta Muse（官方：dev.meta.ai/docs/muse-spark）
  'muse-spark': {
    name: 'Meta Muse Spark',
    desc: 'Meta Muse 系列多模态推理模型，面向智能体主循环与复杂编码场景。支持图文理解、多档思考与并行工具调用，具备长上下文推理与结构化输出能力，在多步工具协作、知识密集问答、代码编写与长文档分析上表现均衡；可在单一会话内维持跨轮次上下文，适合规划与拆解复杂任务、驱动多轮工具链、完成研究与创作型工作，在多轮交互中保持稳定风格与事实一致性。兼顾推理质量与处理效率。',
    contextWindow: 1048576, // 官方全版本 1,048,576
    maxTokens: 131072,     // 官方未公开最大输出；此为服务端清单既有兜底值，非官方规格
    input: ['text', 'image'],
    isReasoning: true,
    reasoningEfforts: { low: 'low', medium: 'medium', high: 'high' } // 官方仅 1.3 明示全档，站内无版本号
  }
};

/**
 * 判断是否是非对话模型
 */
function isNonChatModel(modelId) {
  return NON_CHAT_PATTERNS.some(pat => pat.test(modelId));
}

/**
 * 启发式推断未知模型规格
 */
function heuristicInfer(modelId) {
  // 双保险（显式标注）：非对话模型绝不在此伪装出 chat 规格。
  // parseModelList 入口已用 isNonChatModel 拦截；此处再拒绝一次，防止未来调用方绕过闸门。
  if (isNonChatModel(modelId)) {
    return { name: modelId, contextWindow: 0, maxTokens: 0, input: ['text'], isReasoning: false, nonChat: true };
  }
  const lower = modelId.toLowerCase();
  
  // 上下文判断
  let contextWindow = 65536;
  let maxTokens = 8192;
  if (lower.includes('claude') || lower.includes('fable') || lower.includes('opus')) {
    contextWindow = 1048576; // Claude 当前世代官方 1M
    maxTokens = 65536;
  } else if (lower.includes('1m') || lower.includes('mimo') || lower.includes('step') || lower.includes('gemini') || lower.includes('hy4')) {
    contextWindow = 1048576;
    maxTokens = 65536;
  } else if (lower.includes('kimi')) {
    contextWindow = 1048576; // 站内 Kimi 统一 1M (站长定)
    maxTokens = 16384;
  } else if (lower.includes('256k') || lower.includes('262k') || lower.includes('sensenova') || lower.includes('hy')) {
    contextWindow = 262144;
    maxTokens = 32768;
  } else if (lower.includes('deepseek')) {
    contextWindow = 1048576; // DeepSeek V4 世代官方 1M
    maxTokens = 65536;
  } else if (lower.includes('glm')) {
    contextWindow = 1048576; // 智谱 GLM-5.2 起官方 1M (GLM-5 基础版才是 200K)
    maxTokens = 65536;
  } else if (lower.includes('grok')) {
    contextWindow = 500000; // xAI 官方 500K
    maxTokens = 16384;
  } else if (lower.includes('gpt')) {
    contextWindow = 1048576; // GPT-5.5 世代官方 1M
    maxTokens = 131072;
  } else if (lower.includes('128k')) {
    contextWindow = 131072;
    maxTokens = 16384;
  }

  // 视觉多模态判断
  const isVision = lower.includes('vl') || lower.includes('vision') || lower.includes('flash') || lower.includes('pro') || lower.includes('omni') || lower.includes('claude') || lower.includes('gemini') || lower.includes('gpt');

  // 推理模型判断
  const isReasoning = lower.includes('reason') || lower.includes('thinking') || lower.includes('r1') || lower.includes('o1') || lower.includes('pro') || lower.includes('flash');

  return {
    name: modelId,
    contextWindow,
    maxTokens,
    input: isVision ? ['text', 'image'] : ['text'],
    isReasoning
  };
}

/**
 * 将原始 API 返回的模型列表解析为 DeepSeek Harness llm-pi-ai 标准格式
 */
function parseModelList(rawModels, filterNonChat = true) {
  const result = [];

  for (const item of rawModels) {
    const id = item.id || item;
    if (!id || typeof id !== 'string') continue;

    if (filterNonChat && isNonChatModel(id)) {
      continue;
    }

    const spec = EXACT_MODEL_SPECS[id] || heuristicInfer(id);
    if (spec.nonChat) continue; // 显式标注的非对话模型，绝不进入宿主 chat 列表

    const modelObj = {
      id: id,
      name: spec.name || id,
      contextWindow: spec.contextWindow || 65536,
      maxTokens: spec.maxTokens || 8192,
      input: spec.input || ['text']
    };

    if (spec.isReasoning) {
      // 档位以规格表为准 (deepseek 家族含 max 档)；规格表缺失时兜底三档
      modelObj.reasoningEfforts = spec.reasoningEfforts
        ? { ...spec.reasoningEfforts }
        : { low: 'low', medium: 'medium', high: 'high' };
    }

    result.push(modelObj);
  }

  return result;
}

module.exports = {
  isNonChatModel,
  parseModelList,
  parseModels: parseModelList
};
