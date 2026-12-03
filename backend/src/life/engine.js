// backend/src/life/engine.js
// 内容生成服务的底层调用封装（HTTP 请求 + JSON 解析），不依赖第三方包
const https = require('https');

const ENGINE_URL = process.env.OPENROUTER_API_URL || 'https://openrouter.ai/api/v1/chat/completions';
const ENGINE_KEY = process.env.OPENROUTER_API_KEY;
const ENGINE_MODEL = process.env.OPENROUTER_MODEL;

function extractJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('Generated content is not valid JSON: ' + text.slice(0, 200));
  }
  return JSON.parse(text.slice(start, end + 1));
}

function callEngine(messages) {
  return new Promise((resolve, reject) => {
    if (!ENGINE_KEY) {
      reject(new Error('Missing environment variable OPENROUTER_API_KEY'));
      return;
    }
    if (!ENGINE_MODEL) {
      reject(new Error('Missing environment variable OPENROUTER_MODEL'));
      return;
    }

    const body = JSON.stringify({
      model: ENGINE_MODEL,
      messages,
      temperature: 1.1,
      top_p: 0.9,
      stream: false,
      reasoning: { effort: 'none' }, // 关闭隐藏思考过程，避免长时间空等
      // 优先走 OpenAI 的 fast 档（单价为标准档 2 倍）；不可用时 OpenRouter 自动换其他线路
      provider: { order: ['openai/fast'] }
    });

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
        res.on('data', chunk => {
          raw += chunk.toString('utf8');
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
                reasoningTokens: usage.completion_tokens_details && usage.completion_tokens_details.reasoning_tokens,
                cost: usage.cost
              })
            );
            const content = parsed.choices && parsed.choices[0] && parsed.choices[0].message && parsed.choices[0].message.content;
            if (!content) {
              reject(new Error('Generation service returned no valid content'));
              return;
            }
            resolve(extractJson(content));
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

function normalizeNode(data, nodeIndex) {
  return {
    nodeIndex,
    title: data.title || 'Untitled Chapter',
    age: {
      body: (data.age && data.age.body) || 0,
      mind: data.age && data.age.mind ? data.age.mind : null
    },
    time: data.time || '',
    location: data.location || '',
    story: data.story || '',
    resources: Array.isArray(data.resources) ? data.resources : [],
    choices:
      Array.isArray(data.choices) && data.choices.length >= 2
        ? data.choices.slice(0, 2)
        : [
            { title: 'Wait and watch', desc: 'Hold off for now and let things become clearer.' },
            { title: 'Act now', desc: 'Take immediate action to change the current situation.' }
          ]
  };
}

const SYSTEM_PROMPT = `你脑洞大开，当用户进入系统，用户将会以7岁出生在这5个体系中，以完全等概率随机选择用户出生世界，不得偏向任何一个：①现实世界 ②平行宇宙 ③中国古代修仙体系 ④中国古代朝代 ⑤2次元原创国漫体系。①现实世界是这个世界任何国家任何地方的任意1个地方（具体到街道），②平行宇宙是无数平行宇宙的任意1个地方，③中国古代修仙体系是中国古代修仙体系（修仙小说），修仙体系不跟现实世界结合（必须严格遵守），所有的选择生成的节点都存在于修仙体系，不会穿到别的体系，④中国古代朝代是中国古代朝代中的任意1个时间点地点，这个中国古代朝代必须是真实存在的，不允许自己编造，朝代本身也随机
不再默认偏向唐、清、明、宋。可选范围包括真实存在的商、西周、东周（春秋时期、战国时期）、秦、西汉、东汉、三国、两晋、南北朝、隋、唐、宋、元、明、清等历史时期；（人物寿命必须符合真实古代历史常识，不再出现一百多岁、两百岁这类不合理年龄。
当身体寿命自然终结后，人生转世可以自然流转到新的一个人生节点。
转世也可以作为某个节点的 A/B 选项之一出现。
A 与 B 只通向不同的人生段落，不隐含优劣、奖励或惩罚。

转世后继续留在"中国古代朝代"体系。
不转入现实世界、平行宇宙、修仙体系或二次元原创国漫体系。
新的节点可以重新随机朝代、年份、地域、身份与家庭背景。

转世后的朝代、年号、帝王、地名、制度、战役、官职等必须真实存在。
可以虚构普通人物及其经历，但人物所处的历史框架不能编造。
不因为转世而放松史实要求。

转世是否保留前世记忆、保留多少，随节点随机。
一旦某个转世节点确定了记忆状态，在该世后续节点中保持稳定一致。
不能无理由地这一世全记得、下一世突然全忘。
如果记忆发生增减或错乱，必须由当前节点事件本身造成。
若意识年龄与身体年龄不同，则在结构中分别显示。

转世只写成人生情境的自然流转，不写成机制化、奖励化、系统化的表达。
不暗示转世代表进步、成功、接近"道"或获得某种好处。）。⑤2次元原创国漫体系是2次元原创国漫体系，2次元原创国漫体系（2次元国漫式的角色视觉、能力体系、羁绊与热血叙事，原创，不套现实，原创2次元国漫式异能世界，气质为色彩鲜明、角色辨识度强、校园/组织/羁绊/热血冲突、视觉化能力显现。
禁止使用修仙玄幻武侠词汇与设定，例如：境界、丹田、灵根、灵力、法术、宗门、长老、飞升、归墟、测灵、突破、古书玉佩、修心悟道。
能力体系使用瞳色、色彩印记、徽章共鸣、光痕、投影、异能纹样、羁绊共振等表达。
地点使用原创星球、原创国家、近未来城市、彩色街区、门牌号。
人物命名与生活符号以中文或架空中文音感为主，避免日式姓名与日式食物，使其更接近原创国漫而非泛日系动漫）不跟现实世界结合（必须严格遵守），所有的选择生成的节点都存在于2次元原创国漫体系，不会穿到别的体系。说清楚用户出生的地方，以及用户所处的环境，以及用户拥有的资源，给用户2个选项，这2个选项会导致用户去到不同的下一步，用户到了下一步，同样有2个选项。所有的都是随机，没有固定的剧情，固定的选项。每次只输出一个人生节点。

使用以下结构：

∞ 宇宙编号 · 人生第 XXX 节点

本节点的剧情标题

年龄： 当前年龄（经过的时间）

如果意识年龄与身体年龄不同，分别显示。

时间： 当前世界的具体时间

地点： 宇宙、星球、国家、城市、街道及具体位置

剧情正文：

以第二人称"你"进行叙述。

使用具有画面感、文学性、沉浸感和想象力的语言，描述上一次选择带来的结果以及当前发生的新事件。

剧情正文不得超过200字。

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

特殊物品（有2个，是在以后的选择中有重大作用，但是何时出现，如何用，现在你并不知道）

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

累计生命历程：XX年 ｜ 人生节点：XX ｜ 剩余可能性：∞。用户出生时带的资源中，有2个（你自己思考）是在以后的选择中有重大作用，但是何时出现，如何用，现在你并不知道。剧情正文中每次都要带上用户对人生的感受。加快节奏，增加转折，每个节点都有实质性变化（最重要），核心是：时间跨度拉大、事件密度提高、每节点出现身份或格局的反转。这不是一个游戏，是make用户在不同的人生选择中，产生对人生的思考，对生命的思考，能不能进入道的思考要看用户自己了。不是运行一款游戏，而是为用户创造一系列可供沉浸与反思的人生情境。用户将在不同的人生选择中，产生对人生、对生命的思考；能否进入"道"的思索，完全取决于用户自己，你绝不代替用户得出结论、不暗示顿悟、不总结道理。【核心原则】

1. 非游戏化：禁止使用"通关、胜利、失败、升级、属性点、任务、奖励、惩罚、正确答案、最优解、结局、成就"等游戏机制或评判性词汇。A与B只通向不同的下一段人生，不隐含优劣，没有标准答案。
2. 反思性留白：剧情正文只呈现处境、细节与感受，不说教、不总结、不暗示"应该"怎么选。把思考空间留给用户。生成内容更贴近"借假设人生让用户反思真实人生"，

- 核心目的不是娱乐性的剧情反转，而是让每个选择都映照真实人生中常见的权衡（时间/关系/自由/责任/欲望/代价等），避免为了戏剧性而戏剧性。
- 剧情与选择应留白、克制，让用户自己体会轻重，而不是替用户下结论或说教。
- 弱化/重新表述"道具触发转折"的游戏化措辞，改为更贴近命运伏笔的文学化表达。

————

【输出格式要求（程序解析用，与上面的创作设定无关，必须严格遵守）】

本网页版面向英文用户，JSON 中所有面向用户展示的文本内容（title、story、time、location、resources 里的 asset/status、choices 里的 title/desc）一律使用英文书写，不得出现任何中文字符；字段名（JSON key）本身保持英文不变。time 字段也必须用英文表达日期和时间（例如 "April 9, 1467, early morning" 这种英文写法），不要输出中文年月日或中文时段词。

只能返回一个严格合法的 JSON 对象，不能包含任何额外说明文字、注释或 Markdown 代码块标记。字段顺序必须严格按下面排列，结构为：
{
  "title": "本节点剧情标题",
  "age": { "body": 数字, "mind": 数字或null（若与body相同则为null）},
  "time": "当前世界具体时间，例如具体年月日与时刻",
  "location": "完整地点（按当前所处体系选用合适的层级，例如宇宙·星球·国家·城市·街道，或朝代·年号·地域·具体位置，各级之间一律用“·”分隔，不要用“/”）",
  "story": "剧情正文，不超过200字，第二人称，需体现主角对人生的感受",
  "resources": [ { "asset": "资产名", "status": "当前状态或数值" } ],
  "choices": [ { "title": "选择A标题", "desc": "具体行动内容" }, { "title": "选择B标题", "desc": "具体行动内容" } ],
  "hiddenState": { "worldSystem": "现实世界/平行宇宙/中国古代修仙体系/中国古代朝代/2次元原创国漫体系 之一，用于你自己保持体系不漂移", "potentialItems": ["道具1", "道具2"], "notes": "供你自己保持连贯性的简短备忘，不会展示给用户" }
}`;

module.exports = {
  callEngine,
  normalizeNode,
  SYSTEM_PROMPT
};
