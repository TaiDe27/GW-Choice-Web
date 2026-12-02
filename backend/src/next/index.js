// backend/src/next/index.js
const { callEngine, normalizeNode, SYSTEM_PROMPT } = require('./engine');

function buildUserMessage(event) {
  const choiceLine = `主角做出的选择是：${event.choiceKey} · ${event.choiceTitle}（${event.choiceDesc}）`;
  const hiddenLine = `目前的隐藏状态（仅供你参考，绝不能泄露给用户）：${JSON.stringify(event.hiddenState || {})}`;
  const nextIndex = event.fromNodeIndex + 1;

  if (event.usingSummary) {
    return `这是主角此前的人生记忆摘要：${event.memorySummary || '（暂无）'}

上一节点标题：${event.lastNode && event.lastNode.title}
上一节点剧情：${event.lastNode && event.lastNode.story}

${choiceLine}

${hiddenLine}

请据此生成第${nextIndex}个人生节点，并在返回 JSON 中新增字段 memorySummary（不超过150字，融合本次新进展后的最新摘要，用于后续保持人物连贯性）。`;
  }

  const historyText = JSON.stringify(event.history || []);
  let extra = '';
  if (event.shouldSummarize) {
    extra =
      '\n\n由于历史记录已经积累较长，请额外在返回 JSON 中新增字段 memorySummary，用不超过150字概括主角目前为止的人生关键事件、性格弧光与关键伏笔，供以后省略完整历史时仍能保持人物连贯性。';
  }

  return `这是主角目前为止的完整人生历史记录（JSON数组，每项含节点序号/标题/剧情/该节点做出的选择）：
${historyText}

${choiceLine}

${hiddenLine}

请据此生成第${nextIndex}个人生节点。${extra}`;
}

exports.handler = async apiEvent => {
  try {
    const event = JSON.parse(apiEvent.body || '{}');
    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildUserMessage(event) }
    ];

    const data = await callEngine(messages);
    const node = normalizeNode(data, event.fromNodeIndex + 1);

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        node,
        hiddenState: data.hiddenState || event.hiddenState || {},
        memorySummary: data.memorySummary || undefined
      })
    };
  } catch (err) {
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, message: err.message })
    };
  }
};
