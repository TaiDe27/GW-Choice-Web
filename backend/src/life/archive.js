// backend/src/life/archive.js
// 按 Google 账号读取人生进度（只读）
const { withUser, loadLife, publicLife } = require('./common');

exports.handler = withUser(async userId => {
  const life = await loadLife(userId);
  return { ok: true, exists: !!life, archive: life ? publicLife(life) : null };
});
