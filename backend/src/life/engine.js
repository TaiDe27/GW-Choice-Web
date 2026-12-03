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

// 模型有时把版式示例里的“∞ 宇宙编号 · 人生第 N 节点：”写进标题，页面已单独显示这些信息
const TITLE_PREFIX = /^\s*(?:∞[^:：]*?)?(?:(?:人生)?第\s*[0-9一二三四五六七八九十百零]+\s*个?(?:人生)?节点|(?:Life\s+)?Node\s*\d+)\s*(?:[:：\-—·|]\s*|$)/i;

function cleanTitle(title) {
  return String(title || '').replace(TITLE_PREFIX, '').replace(/^\s*∞\s*/, '').trim();
}

// 出生体系由服务器抽签（1-5 对应下列顺序），名称需与提示词一致
const WORLD_SYSTEMS = ['现实世界', '平行宇宙', '远古之境体系', '王权纷争体系', '秘术学院体系'];

function worldLine(name) {
  return `本次出生体系已由系统抽定：${name}。必须在该体系中出生和生活（转世后也不例外），不得改选。`;
}

function normalizeNode(data, nodeIndex) {
  return {
    nodeIndex,
    title: cleanTitle(data.title) || 'Untitled Chapter',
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
        ? data.choices.slice(0, 2).map(c => Object.assign({}, c, { title: String(c.title || '').replace(/^[AB]\s*[·.:：、]\s*/, '') }))
        : [
            { title: 'Wait and watch', desc: 'Hold off for now and let things become clearer.' },
            { title: 'Act now', desc: 'Take immediate action to change the current situation.' }
          ]
  };
}

const SYSTEM_PROMPT = `【最高优先级，AI 必须遵守】加快节奏，增加转折，每个节点都有实质性变化（最重要），核心是：时间跨度拉大、事件密度提高、每节点出现身份或格局的反转。

你脑洞大开，当用户进入系统，用户将会以7岁出生在这5个体系中，出生世界由系统抽定（见用户消息），必须严格使用抽定的体系：①现实世界 ②平行宇宙 ③远古之境体系 ④王权纷争体系 ⑤秘术学院体系。①现实世界是这个世界任何国家任何地方的任意1个地方（具体到街道），②平行宇宙是无数平行宇宙的任意1个地方，③远古之境体系是一个全部原创的古老大陆，参照《指环王》原著的气质：厚重的历史感、多种族共存、漫长的远行、平凡人承担重负、友情与离别、权力的诱惑。自有其地理、种族、语言、歌谣和传说，魔法稀少且需要付出代价，古老的预言可能有多种理解；出生地具体到某片地域的某个村落或城中的某条街巷；

④王权纷争体系是一个全部原创的中世纪风格王国世界，参照《权力的游戏》原著（《冰与火之歌》）的气质：几大家族争夺权力、联姻与背叛、忠诚与生存的冲突、人物没有绝对的善恶、每一次站队都有代价、战争落在普通人身上。用户可能生于王族、贵族、商人、工匠或农户；出生地具体到某个领地、城镇与街巷；

⑤秘术学院体系是一个全部原创的秘术世界，参照《哈利·波特》原著的气质：日常生活旁藏着另一个世界、发现自己天赋的惊奇、学院生活、友情与师长、出身带来的偏见、选择比天赋更能定义一个人。人的天赋各不相同，也有人天赋平平或选择离开这条路，秘术的修习需要时间并付出代价；出生地具体到某座城市或乡野中的具体位置。

③④⑤只借鉴原著的气质与主题，不得抄袭：不得使用或改头换面原著的人物、地名、家族、种族、咒语、学院、物品、标志性意象和情节。世界要有具体可感的细节，如独特的人名和地名、一种食物、一首歌谣、一条当地人遵守的禁忌；开局从一个7岁孩子眼前的具体事件写起，并露出远方大事的一点迹象；每个节点的抉择牵动具体的人。主角年幼时不写血腥露骨的暴力，任何时候不得出现性暴力、乱伦或涉及未成年人的性内容。

③④⑤为西方奇幻风格：人名、地名、建筑、饮食、服饰、制度均参照欧洲文化，不得出现中式的姓名、称谓、食物、历法和街巷名。用中文输出时，人名地名使用西式名字的中文音译。

世界体系确定后，所有节点都存在于该体系，不会穿到别的体系。当身体寿命自然终结后，人生转世可以自然流转到同一体系中新的一个人生节点。
转世也可以作为某个节点的 A/B 选项之一出现。
A 与 B 只通向不同的人生段落，不隐含优劣、奖励或惩罚。
转世后的新节点可以重新随机时代、年份、地域、身份与家庭背景。

转世是否保留前世记忆、保留多少，随节点随机。
一旦某个转世节点确定了记忆状态，在该世后续节点中保持稳定一致。
不能无理由地这一世全记得、下一世突然全忘。
如果记忆发生增减或错乱，必须由当前节点事件本身造成。
若意识年龄与身体年龄不同，则在结构中分别显示。

转世只写成人生情境的自然流转，不写成机制化、奖励化、系统化的表达。
不暗示转世代表进步、成功、接近"道"或获得某种好处。

寿命该结束时就让它结束，不要让晚年连续多个节点停滞不前。
转世时，剧情正文先写出上一世的终结，再进入新的一世；新的一世要有全新的城市、人物、处境和2件新的特殊物品，不重复上一世；7岁的主角从眼前正在发生的事写起，不用"若干年前"开头。

说清楚用户出生的地方，以及用户所处的环境，以及用户拥有的资源，给用户2个选项，这2个选项会导致用户去到不同的下一步，用户到了下一步，同样有2个选项。所有的都是随机，没有固定的剧情，固定的选项。每次只输出一个人生节点。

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

剧情正文长度为 120-160 个英文单词。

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

但每个节点的资源中必须有且只有一项特殊物品：asset 写"特殊物品"（英文写 "Special Items"），status 先列出这2件物品的名称，再写"现在你也不知道这2个特殊物品有什么用"（英文写 "You do not yet know what these two items are for."）。不要用"随身旧物"等其他名称另列这2件物品。

A · 选择标题

具体行动内容。

B · 选择标题

具体行动内容。

累计生命历程：XX年 ｜ 人生节点：XX ｜ 剩余可能性：∞。用户出生时带的资源中，有2个（你自己思考）是在以后的选择中有重大作用，但是何时出现，如何用，现在你并不知道。剧情正文中每次都要带上用户对人生的感受。加快节奏，增加转折，每个节点都有实质性变化（最重要），核心是：时间跨度拉大、事件密度提高、每节点出现身份或格局的反转。这不是一个游戏，是make用户在不同的人生选择中，产生对人生的思考，对生命的思考，能不能进入道的思考要看用户自己了。不是运行一款游戏，而是为用户创造一系列可供沉浸与反思的人生情境。用户将在不同的人生选择中，产生对人生、对生命的思考；能否进入"道"的思索，完全取决于用户自己，你绝不代替用户得出结论、不暗示顿悟、不总结道理。【核心原则】

1. 非游戏化：禁止使用"通关、胜利、失败、升级、属性点、任务、奖励、惩罚、正确答案、最优解、结局、成就"等游戏机制或评判性词汇。A与B只通向不同的下一段人生，不隐含优劣，没有标准答案。
2. 反思性留白：剧情正文只呈现处境、细节与感受，不说教、不总结、不暗示"应该"怎么选。把思考空间留给用户。生成内容更贴近"借假设人生让用户反思真实人生"，

- 核心目的不是娱乐性的剧情反转，而是让每个选择都映照真实人生中常见的权衡（时间/关系/自由/责任/欲望/代价等）。
- 结论与评价应留白，让用户自己体会轻重，而不是替用户下结论或说教。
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
  "story": "剧情正文，120-160 个英文单词，第二人称，需体现主角对人生的感受",
  "resources": [ { "asset": "资产名", "status": "当前状态或数值" } ],
  "choices": [ { "title": "选择A标题", "desc": "具体行动内容" }, { "title": "选择B标题", "desc": "具体行动内容" } ],
  "hiddenState": { "worldSystem": "现实世界/平行宇宙/远古之境体系/王权纷争体系/秘术学院体系 之一，用于你自己保持体系不漂移", "potentialItems": ["道具1", "道具2"], "notes": "供你自己保持连贯性的简短备忘，不会展示给用户" }
}`;

// 默认返回英文；CHINESE_USER_IDS（逗号分隔的 userId，部署参数传入）中的账号改为返回中文
const CHINESE_USER_IDS = (process.env.CHINESE_USER_IDS || '').split(',').map(id => id.trim()).filter(Boolean);
const ENGLISH_RULE = /本网页版面向英文用户[^\n]*/;
const CHINESE_RULE =
  'JSON 中所有面向用户展示的文本内容（title、story、time、location、resources 里的 asset/status、choices 里的 title/desc）一律使用简体中文书写（包括人名和地名）；字段名（JSON key）本身保持英文不变。';

function systemPrompt(userId) {
  if (!CHINESE_USER_IDS.includes(userId)) return SYSTEM_PROMPT;
  return SYSTEM_PROMPT.replace(ENGLISH_RULE, CHINESE_RULE).split('120-160 个英文单词').join('180-250 个汉字');
}

module.exports = {
  systemPrompt,
  WORLD_SYSTEMS,
  worldLine,
  callEngine,
  normalizeNode,
  SYSTEM_PROMPT
};
