// backend/src/life/next.js
// 浏览器只传“当前节点号 + 选 A 还是 B”，对话历史和节点号都以服务器记录为准
const { GetCommand } = require('@aws-sdk/lib-dynamodb');
const { FIRST_PROMPT, generateNode, summarize } = require('./engine');
const { ddb, failBody, readBody, withUser, loadLife, saveLife, publicLife } = require('./common');

// 前 26 个节点发完整对话；在第 26 个节点做选择时生成摘要，之后只发摘要和最近的节点
const FULL_HISTORY_LIMIT = 26;
// 前 10 次选择免费；从第 11 个节点做选择起需要已购记录
const PAYWALL_NODE_INDEX = 11;
const ENTITLEMENT_TABLE_NAME = process.env.ENTITLEMENT_TABLE_NAME;

const SUMMARY_PREFIX = '此前人生的摘要：';
const SUMMARY_RULE = '请用不超过150字概括主角目前为止的人生关键事件、性格弧光与关键伏笔，供以后省略完整历史时仍能保持人物连贯性。只输出摘要本身。';
const UPDATE_RULE = '请把上面的新进展和用户的选择融合进摘要，输出不超过150字的最新摘要，用于后续保持人物连贯性。只输出摘要本身。';

function contextMessages(life) {
  if (!life.usingSummary) return life.messages;
  return [
    { role: 'user', content: FIRST_PROMPT },
    { role: 'user', content: SUMMARY_PREFIX + life.summary }
  ].concat(life.messages);
}

// 与生成下一节点同时进行；返回 null 表示本次不更新摘要
function summaryRequest(life, choiceKey) {
  const choiceLine = `用户的选择是：${choiceKey}。`;
  let request = null;
  if (life.usingSummary) {
    request = summarize(
      [{ role: 'user', content: SUMMARY_PREFIX + life.summary }].concat(life.messages, { role: 'user', content: choiceLine + UPDATE_RULE })
    );
  } else if (life.nodeIndex >= FULL_HISTORY_LIMIT) {
    request = summarize(life.messages.concat({ role: 'user', content: choiceLine + SUMMARY_RULE }));
  }
  // 摘要失败不影响本次节点，下次再试
  return request && request.catch(err => {
    console.error(err);
    return null;
  });
}

// onDelta 不为空时，模型生成的文字边生成边交给它（流式接口）
async function nextNode(userId, apiEvent, onDelta) {
  const { choiceKey, nodeIndex } = readBody(apiEvent);
  if (choiceKey !== 'A' && choiceKey !== 'B') {
    return failBody('BAD_REQUEST', 'Please refresh the page and try again.');
  }

  const life = await loadLife(userId);
  if (!life) {
    return failBody('NO_PROGRESS', 'No saved life was found. Please refresh the page and try again.');
  }
  // 页面显示的节点和服务器不一致（例如开了两个标签页），不能把选择套到别的节点上
  if (nodeIndex !== life.nodeIndex) {
    return failBody('STALE', 'Your story has moved on. Please choose again.', { life: publicLife(life) });
  }

  if (life.nodeIndex >= PAYWALL_NODE_INDEX) {
    const res = await ddb.send(
      new GetCommand({ TableName: ENTITLEMENT_TABLE_NAME, Key: { userId, productId: 'fate-token' } })
    );
    if (!res.Item) {
      return failBody('PAYMENT_REQUIRED', 'Unlock is required to continue this life.');
    }
  }

  const choice = { role: 'user', content: choiceKey };
  const [text, summary] = await Promise.all([
    generateNode(userId, contextMessages(life).concat(choice), onDelta),
    summaryRequest(life, choiceKey)
  ]);
  const reply = { role: 'assistant', content: text };

  // 有新摘要时只保留最新节点；没有时把这次的选择和新节点接在后面
  const next = summary
    ? { nodeIndex: life.nodeIndex + 1, messages: [reply], summary, usingSummary: true }
    : Object.assign({}, life, { nodeIndex: life.nodeIndex + 1, messages: life.messages.concat(choice, reply) });

  await saveLife(userId, next, life.nodeIndex);
  return { ok: true, life: publicLife(next) };
}

exports.nextNode = nextNode;
exports.handler = withUser(nextNode);
