// backend/src/life/start.js
const { FIRST_PROMPT, generateNode } = require('./engine');
const { withUser, loadLife, saveLife, publicLife } = require('./common');

// onDelta 不为空时，模型生成的文字边生成边交给它（流式接口）
async function startLife(userId, apiEvent, onDelta) {
  // 已有人生时直接返回，不能靠重新开局重置节点号
  const existing = await loadLife(userId);
  if (existing) {
    return { ok: true, life: publicLife(existing) };
  }

  const messages = [{ role: 'user', content: FIRST_PROMPT }];
  const text = await generateNode(userId, messages, onDelta);
  const life = {
    nodeIndex: 1,
    messages: messages.concat({ role: 'assistant', content: text }),
    summary: '',
    usingSummary: false
  };
  await saveLife(userId, life, null);

  return { ok: true, life: publicLife(life) };
}

exports.startLife = startLife;
exports.handler = withUser(startLife);
