// backend/src/life/start.js
const { FIRST_PROMPT, generateNode } = require('./engine');
const { respond, withUser, loadLife, saveLife, publicLife } = require('./common');

exports.handler = withUser(async userId => {
  // 已有人生时直接返回，不能靠重新开局重置节点号
  const existing = await loadLife(userId);
  if (existing) {
    return respond({ ok: true, life: publicLife(existing) });
  }

  const messages = [{ role: 'user', content: FIRST_PROMPT }];
  const text = await generateNode(userId, messages);
  const life = {
    nodeIndex: 1,
    messages: messages.concat({ role: 'assistant', content: text }),
    summary: '',
    usingSummary: false
  };
  await saveLife(userId, life, null);

  return respond({ ok: true, life: publicLife(life) });
});
