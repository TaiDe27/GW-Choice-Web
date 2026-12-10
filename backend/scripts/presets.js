// backend/scripts/presets.js
// 预存人生：生成 20 个起点，每个起点的 A / B 都走到第 4 个节点（20 + 40 + 80 + 160 = 300 个节点），再上传到 PresetTable。
// 用法（在 backend 目录运行，需要已登录 AWS CLI）：
//   node scripts/presets.js generate   生成到 backend/presets/presets.json（提交到仓库）；中断后再运行会接着生成缺的节点
//   node scripts/presets.js upload     全部 300 个节点齐了才上传；先写节点，最后写 meta（起点数），之后新开局才会用到
// 生成用的 OpenRouter key 和模型直接从线上 Lambda 的配置读取，不打印、不写进文件。
// 起点逐个生成，每个起点之间间隔 60 秒；后面的节点按完整对话生成，同时最多 4 个请求
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const STACK = 'gw-choice-web';
const REGION = 'ap-southeast-2';
const STARTS = 20;
const DEPTH = 4; // 预存到第 4 个节点
const START_GAP_MS = 60000;
const CONCURRENCY = 4;
const ATTEMPTS = 3;
const OUT = path.join(__dirname, '../presets/presets.json');

function aws(args) {
  return execFileSync('aws', args.concat('--region', REGION, '--output', 'json'), { encoding: 'utf8', maxBuffer: 1 << 26 });
}

function stackResource(logicalId) {
  const res = JSON.parse(aws(['cloudformation', 'describe-stack-resource', '--stack-name', STACK, '--logical-resource-id', logicalId]));
  return res.StackResourceDetail.PhysicalResourceId;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const startId = n => String(n).padStart(2, '0');

function load() {
  return fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { starts: {} };
}

function save(data) {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(data, null, 2));
}

// 所有选择路径：''（起点）、'A'、'B'、'AA' …… 到第 DEPTH 个节点
function pathsAt(level) {
  let paths = [''];
  for (let i = 1; i < level; i++) paths = paths.flatMap(p => [p + 'A', p + 'B']);
  return paths;
}

// 和线上 /next 发给 AI 的完整对话相同：提示词、节点 1、选择、节点 2 ……
function conversation(FIRST_PROMPT, nodes, choicePath) {
  const messages = [{ role: 'user', content: FIRST_PROMPT }];
  for (let i = 0; i < choicePath.length; i++) {
    messages.push({ role: 'assistant', content: nodes[choicePath.slice(0, i)] }, { role: 'user', content: choicePath[i] });
  }
  return messages;
}

// 合格：有 A、B 两个选项，没有中文
function problem(text) {
  if (text.length < 400) return 'too short';
  if (/[\u3400-\u9fff]/.test(text)) return 'contains Chinese';
  if (!/(^|\n)[^\n]{0,8}\bA\s*[·•]/.test(text) || !/(^|\n)[^\n]{0,8}\bB\s*[·•]/.test(text)) return 'missing A/B options';
  return null;
}

async function generateOne(engine, messages, label) {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const text = await engine.generateNode(messages);
      const bad = problem(text);
      if (!bad) return text;
      console.log(`${label} attempt ${attempt}: ${bad}`);
    } catch (err) {
      console.log(`${label} attempt ${attempt}: ${err.message}`);
    }
  }
  return null;
}

async function generate() {
  const fn = stackResource('LifeStreamFunction');
  const env = JSON.parse(aws(['lambda', 'get-function-configuration', '--function-name', fn, '--query', 'Environment.Variables'])) || {};
  if (!env.OPENROUTER_API_KEY || !env.OPENROUTER_MODEL) throw new Error('OpenRouter key or model not found in the Lambda configuration');
  process.env.OPENROUTER_API_KEY = env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_MODEL = env.OPENROUTER_MODEL;
  const engine = require('../src/life/engine');

  const data = load();
  data.model = env.OPENROUTER_MODEL;
  let failed = 0;

  // 起点：逐个生成，每两个之间间隔 60 秒
  let generated = 0;
  for (let n = 1; n <= STARTS; n++) {
    const id = startId(n);
    data.starts[id] = data.starts[id] || {};
    if (data.starts[id]['']) continue;
    if (generated++) await sleep(START_GAP_MS);
    const text = await generateOne(engine, conversation(engine.FIRST_PROMPT, {}, ''), id + '#');
    if (text) {
      data.starts[id][''] = text;
      save(data);
      console.log(`${id}# ok (${text.length} chars)`);
    } else failed++;
  }

  // 第 2 到第 DEPTH 个节点：逐层生成，上一层有内容的才生成
  for (let level = 2; level <= DEPTH; level++) {
    const tasks = [];
    for (const id of Object.keys(data.starts).sort()) {
      const nodes = data.starts[id];
      for (const p of pathsAt(level)) {
        if (!nodes[p] && nodes[p.slice(0, -1)]) tasks.push({ id, p });
      }
    }
    let next = 0;
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        while (next < tasks.length) {
          const { id, p } = tasks[next++];
          const nodes = data.starts[id];
          const text = await generateOne(engine, conversation(engine.FIRST_PROMPT, nodes, p), `${id}#${p}`);
          if (text) {
            nodes[p] = text;
            save(data);
            console.log(`${id}#${p} ok (${text.length} chars)`);
          } else failed++;
        }
      })
    );
  }

  const total = Object.values(data.starts).reduce((sum, nodes) => sum + Object.keys(nodes).length, 0);
  console.log(`Done: ${total} / ${STARTS * (2 ** DEPTH - 1)} nodes in ${OUT}` + (failed ? `, ${failed} failed (run again to retry)` : ''));
}

async function upload() {
  const data = load();
  const items = [];
  for (let n = 1; n <= STARTS; n++) {
    const nodes = data.starts[startId(n)] || {};
    for (let level = 1; level <= DEPTH; level++) {
      for (const p of pathsAt(level)) {
        if (!nodes[p]) throw new Error(`Missing ${startId(n)}#${p}; run generate first`);
        items.push({ key: { S: `${startId(n)}#${p}` }, text: { S: nodes[p] } });
      }
    }
  }
  const table = stackResource('PresetTable');
  for (let i = 0; i < items.length; i += 25) {
    let requests = { [table]: items.slice(i, i + 25).map(Item => ({ PutRequest: { Item } })) };
    for (let attempt = 0; Object.keys(requests).length; attempt++) {
      if (attempt > 5) throw new Error('DynamoDB kept rejecting some items');
      if (attempt) await sleep(1000 * attempt);
      const res = JSON.parse(aws(['dynamodb', 'batch-write-item', '--request-items', JSON.stringify(requests)]));
      requests = res.UnprocessedItems || {};
    }
  }
  aws(['dynamodb', 'put-item', '--table-name', table, '--item', JSON.stringify({ key: { S: 'meta' }, count: { N: String(STARTS) } })]);
  console.log(`Uploaded ${items.length} nodes and meta (count ${STARTS}) to ${table}`);
}

const command = process.argv[2];
if (command === 'generate') generate().catch(err => { console.error(err.message); process.exit(1); });
else if (command === 'upload') upload().catch(err => { console.error(err.message); process.exit(1); });
else console.log('Usage: node scripts/presets.js generate | upload');
