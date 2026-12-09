// backend/src/feedback/index.js
// 用户意见：每个用户对应私有仓库里的一个 Issue，用户每发一条就加一条评论；团队直接在 GitHub 上评论即为回复。
// 后端和团队用同一个 GitHub 账号发评论，所以用户的评论第一行带 USER_MARK，没有这个标记的评论都算团队回复。
// FeedbackTable：userId -> { issueNumber, day, sentToday }
const crypto = require('crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { OAuth2Client } = require('google-auth-library');

const TABLE_NAME = process.env.FEEDBACK_TABLE_NAME;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GITHUB_TOKEN = process.env.GITHUB_FEEDBACK_TOKEN;
const GITHUB_REPO = process.env.GITHUB_FEEDBACK_REPO;
// 访客（未登录试玩）也能发意见：访客 token 的签名方式和 life 函数一致（backend/src/life/common.js）
const GUEST_SECRET = process.env.GUEST_SECRET;
const MAX_CHARS = 1000;
const MAX_PER_DAY = 10;
const MAX_PAGES = 5; // 每页 100 条评论
const USER_MARK = '<!-- gw-user';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

async function github(method, path, body) {
  if (!GITHUB_TOKEN || !GITHUB_REPO) throw new HttpError(503, 'Feedback is not available yet.');
  const res = await fetch('https://api.github.com/repos/' + GITHUB_REPO + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + GITHUB_TOKEN,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'gw-choice-feedback'
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error('GitHub API error (HTTP ' + res.status + '): ' + (await res.text()).slice(0, 300));
  return res.json();
}

// 匿名编号：不在 GitHub 上暴露 Google 账号、邮箱或姓名
function anonId(userId) {
  return crypto.createHash('sha256').update(userId).digest('hex').slice(0, 10);
}

function toMessage(comment) {
  const body = comment.body || '';
  const fromUser = body.startsWith(USER_MARK);
  return {
    from: fromUser ? 'user' : 'team',
    text: fromUser ? body.slice(body.indexOf('\n') + 1) : body,
    at: comment.created_at
  };
}

async function loadThread(issueNumber) {
  if (!issueNumber) return [];
  const comments = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await github('GET', '/issues/' + issueNumber + '/comments?per_page=100&page=' + page);
    comments.push(...batch);
    if (batch.length < 100) break;
  }
  return comments.map(toMessage);
}

async function getRecord(userId) {
  const res = await ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: { userId }, ConsistentRead: true }));
  return res.Item || { userId };
}

async function send(userId, body) {
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) throw new HttpError(400, 'Please write something first.');
  if ([...text].length > MAX_CHARS) throw new HttpError(400, 'Please keep it under ' + MAX_CHARS + ' characters.');

  // 每天的条数按 UTC 日期计；条件写入防止并发请求绕过上限
  const record = await getRecord(userId);
  const today = new Date().toISOString().slice(0, 10);
  const sentToday = record.day === today ? record.sentToday || 0 : 0;
  if (sentToday >= MAX_PER_DAY) throw new HttpError(429, 'You can send up to ' + MAX_PER_DAY + ' messages a day. Please try again tomorrow.');
  const next = Object.assign({}, record, { day: today, sentToday: sentToday + 1, updatedAt: Date.now() });
  const condition = record.day === undefined
    ? { ConditionExpression: 'attribute_not_exists(userId)' }
    : { ConditionExpression: '#day = :day AND sentToday = :sent', ExpressionAttributeNames: { '#day': 'day' }, ExpressionAttributeValues: { ':day': record.day, ':sent': record.sentToday || 0 } };
  try {
    await ddb.send(new PutCommand(Object.assign({ TableName: TABLE_NAME, Item: next }, condition)));
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') throw new HttpError(409, 'Please try again.');
    throw err;
  }

  if (!next.issueNumber) {
    const id = anonId(userId);
    const issue = await github('POST', '/issues', {
      title: 'Feedback · user ' + id,
      body: 'Feedback from the site. Reply with a comment here; the user sees every comment without the user marker.\n\nUser: `' + id + '`',
      labels: ['feedback']
    });
    next.issueNumber = issue.number;
    await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: next }));
  }
  const node = Number.isInteger(body.nodeIndex) ? ' node=' + body.nodeIndex : '';
  await github('POST', '/issues/' + next.issueNumber + '/comments', { body: USER_MARK + node + ' -->\n' + text });
  return { messages: await loadThread(next.issueNumber) };
}

function verifyGuest(token) {
  const [guestId, sig] = (token || '').split('.');
  if (!GUEST_SECRET || !guestId || !sig) return null;
  const expected = Buffer.from(crypto.createHmac('sha256', GUEST_SECRET).update('guest:' + guestId).digest('base64url'));
  const given = Buffer.from(sig);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected) ? guestId : null;
}

// Apple 登录后的会话 token（由 life 函数签发并记在 SessionTable，见 backend/src/life/common.js）；会话记录被删除即失效
async function verifySession(token) {
  const parts = (token || '').split('.');
  const [sessionId, sig] = parts;
  if (!GUEST_SECRET || parts.length !== 2 || !sessionId || !sig) return null;
  const expected = Buffer.from(crypto.createHmac('sha256', GUEST_SECRET).update('session:' + sessionId).digest('base64url'));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  const res = await ddb.send(new GetCommand({ TableName: process.env.SESSION_TABLE_NAME, Key: { sessionId }, ConsistentRead: true }));
  return res.Item && res.Item.expiresAt * 1000 > Date.now() ? res.Item.userId : null;
}

// Authorization: "Bearer <Google ID token>"、"Session <会话 token>" 或 "Guest <访客 token>"；访客的 userId 为 "guest:<id>"
async function verifyUser(apiEvent) {
  const headers = apiEvent.headers || {};
  const auth = (headers.authorization || headers.Authorization || '').trim();
  if (/^Session\s+/i.test(auth)) {
    const userId = await verifySession(auth.replace(/^Session\s+/i, ''));
    if (userId) return userId;
    throw new HttpError(401, 'Your session has expired. Please sign in again.');
  }
  if (/^Guest\s+/i.test(auth)) {
    const guestId = verifyGuest(auth.replace(/^Guest\s+/i, ''));
    if (guestId) return 'guest:' + guestId;
    throw new HttpError(401, 'Your session has expired. Please refresh the page.');
  }
  const token = auth.replace(/^Bearer\s+/i, '');
  try {
    const payload = token && (await googleClient.verifyIdToken({ idToken: token, audience: GOOGLE_CLIENT_ID })).getPayload();
    if (payload && payload.sub) return payload.sub;
  } catch (err) {
    // 统一按登录失效处理
  }
  throw new HttpError(401, 'Your session has expired. Please refresh the page and sign in again.');
}

function respond(statusCode, data) {
  return { statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
}

exports.handler = async apiEvent => {
  const method = ((apiEvent.requestContext && apiEvent.requestContext.http) || {}).method;
  try {
    const userId = await verifyUser(apiEvent);
    const result = method === 'POST'
      ? await send(userId, JSON.parse(apiEvent.body || '{}'))
      : { messages: await loadThread((await getRecord(userId)).issueNumber) };
    return respond(200, Object.assign({ ok: true }, result));
  } catch (err) {
    if (!(err instanceof HttpError)) console.error(err);
    return respond(err.statusCode || 500, { ok: false, message: err instanceof HttpError ? err.message : 'Could not reach feedback right now. Please try again later.' });
  }
};
