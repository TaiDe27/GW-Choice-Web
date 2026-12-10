// backend/src/life/preset.js
// 预存人生：20 个起点，每个起点的 A / B 都走到第 4 个节点（共 300 个节点，由 backend/scripts/presets.js 生成并上传）。
// 未付费的账号和访客开局时随机抽一个起点，免费的 3 次选择直接返回预存内容，不调用 AI；
// 付费用户（买过节点或领过邀请奖励）开局走 AI。在第 4 个节点做选择起和原来一样扣节点，由 AI 接着完整对话生成。
// PresetTable（key）：'meta' -> { count }；'<两位起点号>#<选择路径>' -> { text }，如 '07#'、'07#AB'
const { GetCommand } = require('@aws-sdk/lib-dynamodb');
const { FIRST_PROMPT, generateNode } = require('./engine');
const { ddb } = require('./common');

const PRESET_TABLE_NAME = process.env.PRESET_TABLE_NAME;
// 预存文字分段推给浏览器，约 2.5 秒推完，保留"正在书写"的节奏
const STREAM_MS = 2500;
const STREAM_STEPS = 50;

function presetKey(start, path) {
  return String(start).padStart(2, '0') + '#' + path;
}

async function getItem(key) {
  const res = await ddb.send(new GetCommand({ TableName: PRESET_TABLE_NAME, Key: { key } }));
  return res.Item;
}

// 随机抽一个起点；没有上传预存内容时返回 null（走 AI）
async function pickStart() {
  if (!PRESET_TABLE_NAME) return null;
  const meta = await getItem('meta');
  if (!meta || !meta.count) return null;
  const start = 1 + Math.floor(Math.random() * meta.count);
  const item = await getItem(presetKey(start, ''));
  return item ? { start, text: item.text } : null;
}

// 预存人生的下一个节点原文；不是预存人生或找不到时返回 null（走 AI）
async function presetNext(life, choiceKey) {
  if (!PRESET_TABLE_NAME || !life.preset) return null;
  const item = await getItem(presetKey(life.preset.start, life.preset.path + choiceKey));
  return item ? item.text : null;
}

async function streamText(text, onDelta) {
  if (!onDelta) return;
  const chars = Array.from(text);
  const size = Math.ceil(chars.length / STREAM_STEPS);
  for (let i = 0; i < chars.length; i += size) {
    if (i) await new Promise(resolve => setTimeout(resolve, STREAM_MS / STREAM_STEPS));
    onDelta(chars.slice(i, i + size).join(''));
  }
}

// 新人生的第 1 个节点：usePreset 时用随机起点的预存内容，否则（或没有预存内容）由 AI 生成
async function firstLife(onDelta, usePreset) {
  const messages = [{ role: 'user', content: FIRST_PROMPT }];
  const preset = usePreset ? await pickStart() : null;
  let text;
  if (preset) {
    text = preset.text;
    await streamText(text, onDelta);
  } else {
    text = await generateNode(messages, onDelta);
  }
  const life = { nodeIndex: 1, messages: messages.concat({ role: 'assistant', content: text }), summary: '', usingSummary: false };
  if (preset) life.preset = { start: preset.start, path: '' };
  return life;
}

module.exports = { firstLife, presetNext, streamText };
