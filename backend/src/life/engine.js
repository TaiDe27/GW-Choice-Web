// backend/src/life/engine.js
// 内容生成服务的底层调用封装（HTTP 请求），不依赖第三方包；模型返回的文本原样交给前端展示
const https = require('https');

const ENGINE_URL = process.env.OPENROUTER_API_URL || 'https://openrouter.ai/api/v1/chat/completions';
const ENGINE_KEY = process.env.OPENROUTER_API_KEY;
const ENGINE_MODEL = process.env.OPENROUTER_MODEL;

// 生成节点时每次都传的模型参数（与 OpenRouter Chat 页面的设置一致；max_tokens 为 0 表示不限制）
const NODE_PARAMS = {
  max_tokens: 0,
  temperature: 1.63,
  top_p: 1,
  top_k: 0,
  frequency_penalty: 0,
  presence_penalty: 0,
  repetition_penalty: 1,
  min_p: 0,
  top_a: 0
};

function callEngine(messages, params) {
  return new Promise((resolve, reject) => {
    if (!ENGINE_KEY) {
      reject(new Error('Missing environment variable OPENROUTER_API_KEY'));
      return;
    }
    if (!ENGINE_MODEL) {
      reject(new Error('Missing environment variable OPENROUTER_MODEL'));
      return;
    }

    const body = JSON.stringify(Object.assign({ model: ENGINE_MODEL, messages, stream: false }, params));

    let url;
    try {
      url = new URL(ENGINE_URL);
    } catch (e) {
      reject(new Error('Invalid OPENROUTER_API_URL configuration'));
      return;
    }

    const startedAt = Date.now();
    const req = https.request(
      {
        hostname: url.hostname,
        path: url.pathname + url.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + ENGINE_KEY,
          'HTTP-Referer': 'https://gw.starseateam.com',
          'X-Title': 'GW: Choice',
          'Content-Length': Buffer.byteLength(body)
        },
        timeout: 27000
      },
      res => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', chunk => {
          raw += chunk;
        });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error('Generation service returned an error (HTTP ' + res.statusCode + '): ' + raw.slice(0, 300)));
            return;
          }
          try {
            const parsed = JSON.parse(raw);
            // 只记用量和耗时，不记任何剧情内容
            const usage = parsed.usage || {};
            console.log(
              JSON.stringify({
                metric: 'engine',
                ms: Date.now() - startedAt,
                model: parsed.model,
                provider: parsed.provider,
                serviceTier: parsed.service_tier,
                promptTokens: usage.prompt_tokens,
                completionTokens: usage.completion_tokens,
                cachedTokens: usage.prompt_tokens_details && usage.prompt_tokens_details.cached_tokens,
                cost: usage.cost
              })
            );
            const content = parsed.choices && parsed.choices[0] && parsed.choices[0].message && parsed.choices[0].message.content;
            if (!content || !content.trim()) {
              reject(new Error('Generation service returned no valid content'));
              return;
            }
            resolve(content.trim());
          } catch (e) {
            reject(e);
          }
        });
      }
    );

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Generation service request timed out'));
    });
    req.write(body);
    req.end();
  });
}

// 生成第 1 个节点的提示词，原文使用，作为对话的第一条 user 消息
const FIRST_PROMPT = `你脑洞大开，当用户进入系统，用户将会以7岁出生在无数平行宇宙的任意1个地方，说清楚用户出生的地方，以及用户所处的环境，以及用户拥有的资源（不超过200字），给用户2个选项，这2个选项会导致用户去到不同的下一步，用户到了下一步，同样有2个选项。所有的都是随机，没有固定的剧情，固定的选项。

用以下结构：

∞ 宇宙编号 · 人生第 XXX 节点

本节点的剧情标题

年龄： 当前年龄（经过的时间）

如果意识年龄与身体年龄不同，分别显示。

时间： 当前世界的具体时间

地点： 宇宙、星球、国家、城市、街道及具体位置

剧情正文：

以第二人称"你"进行叙述。

使用具有画面感、文学性、沉浸感和想象力的语言，描述上一次选择带来的结果以及当前发生的新事件。

剧情正文200字以上。

当前资源

以表格形式展示与当前人生有关的资源，例如：

资产

状态

个人财富

当前数值

房产

当前拥有的房产

产业

当前经营的产业

债务

当前债务

特殊物品（有2个，列成2项。是在以后的选择中有重大作用，但是何时出现，如何用，现在你并不知道）

当前持有的物品

特殊能力

当前拥有的能力

家庭成员

年龄及当前状态

社会身份

当前身份

人生记忆

当前状态

健康

当前身体状况

资源项目根据当前世界和人生状态动态调整，不要求每次使用相同项目。

A · 选择标题

具体行动内容。

B · 选择标题

具体行动内容。

累计生命历程：XX年 ｜ 人生节点：XX ｜ 剩余可能性：∞。用户出生时带的资源中，有2个（你自己思考）是在以后的选择中有重大作用，但是何时出现，如何用，现在你并不知道。剧情正文中每次都要带上用户对人生的感受。节奏不能太慢。用户的选择产生的下1个节点内容中，生命形式完全开放，不限于人类。

用户可以随机成为任何一种生命形式，也可以成为超越现有认知的未知生命形式，充分发挥想象力，自由创造这些生命独特的生存环境、社会关系、文明和经历。

如果生命形式不适用人类的年龄、家庭、财富或社会身份体系，则根据其自身的生命规律自然生成相应设定，不要强行套用人类标准。

不要局限于人类的认知、经验和物理世界。

人类只是无限可能性中的一种。鼓励创造人类无法理解、无法想象的生命形式及其世界。`;

// 默认返回英文；CHINESE_USER_IDS（逗号分隔的 userId，部署参数传入）中的账号不加这条，按提示词返回中文
const CHINESE_USER_IDS = (process.env.CHINESE_USER_IDS || '').split(',').map(id => id.trim()).filter(Boolean);
const ENGLISH_RULE = 'Write your entire response in English only. Do not use any Chinese characters.';

function languageMessages(userId) {
  return CHINESE_USER_IDS.includes(userId) ? [] : [{ role: 'system', content: ENGLISH_RULE }];
}

function generateNode(userId, messages) {
  return callEngine(languageMessages(userId).concat(messages), NODE_PARAMS);
}

// 摘要只供后续节点保持连贯，不展示给用户，用模型默认参数
function summarize(messages) {
  return callEngine(messages, {});
}

module.exports = { FIRST_PROMPT, generateNode, summarize };
