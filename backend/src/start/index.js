// backend/src/start/index.js
const { callEngine, normalizeNode, SYSTEM_PROMPT } = require('./engine');

function genUniverseId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) {
    s += chars[Math.floor(Math.random() * chars.length)];
  }
  return 'U-' + s;
}

exports.handler = async () => {
  try {
    const universeId = genUniverseId();

    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content:
          '请生成人生第1个节点。主角刚刚以7岁的身体降生，这是故事的开端。请完全随机设定所处的世界背景、具体街道级地点、周遭环境与起始资源表格，并按规则秘密选定两项潜力资源。'
      }
    ];

    const data = await callEngine(messages);
    const node = normalizeNode(data, 1);

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        universeId,
        node,
        hiddenState: data.hiddenState || {}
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
