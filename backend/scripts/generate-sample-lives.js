// backend/scripts/generate-sample-lives.js
// 生成公开的示例人生（用于搜索引擎收录）：和线上相同的提示词、模型和英文规则，每段人生 NODES 个节点，选项随机。
// 结果追加到 lives/lives.json，再用 build-lives.js 生成静态页面。
// 用法：OPENROUTER_API_KEY=... OPENROUTER_MODEL=... node scripts/generate-sample-lives.js [段数]
const fs = require('fs');
const path = require('path');
const { FIRST_PROMPT, generateNode } = require('../src/life/engine');

const COUNT = parseInt(process.argv[2] || '15', 10);
const NODES = 3;
const PARALLEL = 5;
const OUT = path.join(__dirname, '../../lives/lives.json');

async function generateLife(n) {
  const messages = [{ role: 'user', content: FIRST_PROMPT }];
  const nodes = [];
  for (let i = 0; i < NODES; i++) {
    const text = await generateNode('sample', messages);
    messages.push({ role: 'assistant', content: text });
    const choice = i < NODES - 1 ? (Math.random() < 0.5 ? 'A' : 'B') : null;
    nodes.push({ text, choice });
    if (choice) messages.push({ role: 'user', content: choice });
  }
  console.error('life ' + n + ' done');
  return { createdAt: new Date().toISOString(), nodes };
}

(async () => {
  const existing = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : [];
  const lives = [];
  for (let start = 0; start < COUNT; start += PARALLEL) {
    const batch = await Promise.allSettled(
      Array.from({ length: Math.min(PARALLEL, COUNT - start) }, (_, k) => generateLife(start + k + 1))
    );
    batch.forEach(r => (r.status === 'fulfilled' ? lives.push(r.value) : console.error('failed:', r.reason.message)));
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(existing.concat(lives), null, 2) + '\n');
  console.error('saved ' + lives.length + ' lives to ' + OUT);
})();
