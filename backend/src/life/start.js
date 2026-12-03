// backend/src/life/start.js
const { randomInt } = require('crypto');
const { callEngine, normalizeNode, systemPrompt, WORLD_SYSTEMS, worldLine } = require('./engine');
const { respond, withUser, loadLife, saveLife, publicLife } = require('./common');

function genUniverseId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) {
    s += chars[Math.floor(Math.random() * chars.length)];
  }
  return 'U-' + s;
}

exports.handler = withUser(async userId => {
  // 已有人生时直接返回，不能靠重新开局重置节点号
  const existing = await loadLife(userId);
  if (existing.life) {
    return respond({ ok: true, life: publicLife(existing.life) });
  }

  const universeId = genUniverseId();
  const worldSystem = WORLD_SYSTEMS[randomInt(WORLD_SYSTEMS.length)];

  const messages = [
    { role: 'system', content: systemPrompt(userId) },
    {
      role: 'user',
      content:
        '请生成人生第1个节点。主角刚刚以7岁的身体降生，这是故事的开端。请完全随机设定所处的世界背景、具体街道级地点、周遭环境与起始资源表格，并按规则秘密选定两项潜力资源。' +
        worldLine(worldSystem)
    }
  ];

  const data = await callEngine(messages);
  const node = normalizeNode(data, 1);
  const life = {
    universeId,
    worldSystem,
    nodeIndex: 1,
    node,
    hiddenState: Object.assign({}, data.hiddenState, { worldSystem }),
    history: [{ nodeIndex: 1, title: node.title, story: node.story, choiceMade: null }],
    memorySummary: '',
    usingSummary: false
  };
  await saveLife(userId, life, null);

  return respond({ ok: true, life: publicLife(life) });
});
