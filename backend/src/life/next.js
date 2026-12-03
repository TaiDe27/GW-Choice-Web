// backend/src/life/next.js
// 浏览器只传“当前节点号 + 选 A 还是 B”，剧情历史和节点号都以服务器记录为准
const { GetCommand } = require('@aws-sdk/lib-dynamodb');
const { callEngine, normalizeNode, systemPrompt, worldLine } = require('./engine');
const { ddb, respond, fail, withUser, loadLife, saveLife, publicLife } = require('./common');

const FULL_HISTORY_LIMIT = 40;
// 前 10 次选择免费；从第 11 个节点做选择起需要已购记录
const PAYWALL_NODE_INDEX = 11;
const ENTITLEMENT_TABLE_NAME = process.env.ENTITLEMENT_TABLE_NAME;

function buildUserMessage(life, choiceKey, chosen, shouldSummarize) {
  const choiceLine = `主角做出的选择是：${choiceKey} · ${chosen.title}（${chosen.desc}）`;
  const hiddenLine = `目前的隐藏状态（仅供你参考，绝不能泄露给用户）：${JSON.stringify(life.hiddenState || {})}`;
  const nextIndex = life.nodeIndex + 1;
  const coreLine = '必须遵守（最高优先级）：加快节奏，增加转折，每个节点都有实质性变化（最重要），核心是：时间跨度拉大、事件密度提高、每节点出现身份或格局的反转。';
  const placeLine = `上一节点时间：${life.node.time}\n上一节点地点：${life.node.location}\n（世界、国家、城市、街道的名称须与此保持一致；主角迁移时只改变实际移动到的部分，不得给同一地方换名）`;

  if (life.usingSummary) {
    return `这是主角此前的人生记忆摘要：${life.memorySummary || '（暂无）'}

上一节点标题：${life.node.title}
上一节点剧情：${life.node.story}
${placeLine}

${choiceLine}

${hiddenLine}

${coreLine}

请据此生成第${nextIndex}个人生节点，并在返回 JSON 中新增字段 memorySummary（不超过150字，融合本次新进展后的最新摘要，用于后续保持人物连贯性）。`;
  }

  const historyText = JSON.stringify(life.history || []);
  let extra = '';
  if (shouldSummarize) {
    extra =
      '\n\n由于历史记录已经积累较长，请额外在返回 JSON 中新增字段 memorySummary，用不超过150字概括主角目前为止的人生关键事件、性格弧光与关键伏笔，供以后省略完整历史时仍能保持人物连贯性。';
  }

  return `这是主角目前为止的完整人生历史记录（JSON数组，每项含节点序号/标题/剧情/该节点做出的选择）：
${historyText}

${placeLine}

${choiceLine}

${hiddenLine}

${coreLine}

请据此生成第${nextIndex}个人生节点。${extra}`;
}

exports.handler = withUser(async (userId, apiEvent) => {
  const { choiceKey, nodeIndex } = JSON.parse(apiEvent.body || '{}');
  if (choiceKey !== 'A' && choiceKey !== 'B') {
    return fail('BAD_REQUEST', 'Please refresh the page and try again.');
  }

  const { life, stored } = await loadLife(userId);
  if (!life) {
    return fail('NO_PROGRESS', 'No saved life was found. Please refresh the page and try again.');
  }
  // 页面显示的节点和服务器不一致（例如开了两个标签页），不能把选择套到别的节点上
  if (nodeIndex !== life.nodeIndex) {
    return fail('STALE', 'Your story has moved on. Please choose again.', { life: publicLife(life) });
  }

  if (life.nodeIndex >= PAYWALL_NODE_INDEX) {
    const res = await ddb.send(
      new GetCommand({ TableName: ENTITLEMENT_TABLE_NAME, Key: { userId, productId: 'fate-token' } })
    );
    if (!res.Item) {
      return fail('PAYMENT_REQUIRED', 'Unlock is required to continue this life.');
    }
  }

  const chosen = life.node.choices[choiceKey === 'A' ? 0 : 1];
  const history = life.history || [];
  const last = history[history.length - 1];
  if (last && last.nodeIndex === life.nodeIndex) {
    last.choiceMade = `${choiceKey} · ${chosen.title}`;
  }
  const shouldSummarize = !life.usingSummary && life.nodeIndex >= FULL_HISTORY_LIMIT;

  const data = await callEngine([
    { role: 'system', content: systemPrompt(userId) },
    {
      role: 'user',
      // 抽签之前创建的存档没有 worldSystem，保持原样
      content:
        buildUserMessage(life, choiceKey, chosen, shouldSummarize) + (life.worldSystem ? `\n\n${worldLine(life.worldSystem)}` : '')
    }
  ]);

  const node = normalizeNode(data, life.nodeIndex + 1);
  const next = Object.assign({}, life, {
    nodeIndex: node.nodeIndex,
    node,
    hiddenState: Object.assign(
      {},
      data.hiddenState || life.hiddenState,
      life.worldSystem ? { worldSystem: life.worldSystem } : null
    ),
    history
  });

  if (shouldSummarize && data.memorySummary) {
    next.usingSummary = true;
    next.memorySummary = data.memorySummary;
    next.history = [];
  } else if (life.usingSummary) {
    next.memorySummary = data.memorySummary || life.memorySummary;
  } else {
    next.history = history.concat({ nodeIndex: node.nodeIndex, title: node.title, story: node.story, choiceMade: null });
  }

  await saveLife(userId, next, stored ? life.nodeIndex : null);
  return respond({ ok: true, life: publicLife(next) });
});
