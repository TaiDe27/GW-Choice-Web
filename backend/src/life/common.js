// backend/src/life/common.js
// 登录校验（Google 账号或访客）、响应格式、人生状态读写。人生状态只由服务器写入，浏览器无法直接修改
const crypto = require('crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
const { OAuth2Client } = require('google-auth-library');

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const STATE_TABLE_NAME = process.env.STATE_TABLE_NAME;
const ENTITLEMENT_TABLE_NAME = process.env.ENTITLEMENT_TABLE_NAME;
// 访客 token 签名和试玩记录哈希用的密钥（部署参数 GuestSecret）；为空时不开放访客试玩
const GUEST_SECRET = process.env.GUEST_SECRET;
// 访客档案 30 天没有活动就由 DynamoDB TTL 自动删除；付过款的访客档案和登录后转到账号下的档案不过期
const GUEST_TTL_SECONDS = 30 * 24 * 3600;
const GUEST_PREFIX = 'guest:';

const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true }
});

function respond(data) {
  return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
}

function failBody(code, message, extra) {
  return Object.assign({ ok: false, code, message }, extra);
}

function readBody(apiEvent) {
  const raw = apiEvent.body || '';
  return JSON.parse((apiEvent.isBase64Encoded ? Buffer.from(raw, 'base64').toString('utf8') : raw) || '{}');
}

function hmac(label, value) {
  return crypto.createHmac('sha256', GUEST_SECRET).update(label + ':' + value).digest('base64url');
}

// 访客 token：<guestId>.<签名>，浏览器保存在 localStorage，无法伪造成别的访客
function signGuest(guestId) {
  return guestId + '.' + hmac('guest', guestId);
}

function verifyGuest(token) {
  if (!GUEST_SECRET || typeof token !== 'string') return null;
  const [guestId, sig] = token.split('.');
  if (!guestId || !sig) return null;
  const expected = Buffer.from(hmac('guest', guestId));
  const given = Buffer.from(sig);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected) ? guestId : null;
}

// 会话 token：Apple 登录后由服务器签发（Apple 自己的凭证只有 10 分钟有效），30 天有效。
// 每个会话在 SessionTable 里有一条记录，删掉记录（例如清空账号时）浏览器里保存的 token 立即失效。
// 格式 <sessionId>.<签名>；PayPal、意见函数里有同样的校验
const SESSION_TABLE_NAME = process.env.SESSION_TABLE_NAME;
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

async function signSession(userId) {
  const sessionId = crypto.randomUUID();
  const expiresAt = Date.now() + SESSION_TTL_MS;
  await ddb.send(
    new PutCommand({
      TableName: SESSION_TABLE_NAME,
      Item: { sessionId, userId, createdAt: Date.now(), expiresAt: Math.floor(expiresAt / 1000) }
    })
  );
  return { sessionToken: sessionId + '.' + hmac('session', sessionId), expiresAt };
}

async function verifySession(token) {
  if (!GUEST_SECRET || typeof token !== 'string') return null;
  const [sessionId, sig] = token.split('.');
  if (!sessionId || !sig || token.split('.').length !== 2) return null;
  const expected = Buffer.from(hmac('session', sessionId));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  const res = await ddb.send(new GetCommand({ TableName: SESSION_TABLE_NAME, Key: { sessionId }, ConsistentRead: true }));
  const item = res.Item;
  return item && item.expiresAt * 1000 > Date.now() ? item.userId : null;
}

// Google 登录：校验 Google ID token，返回 Google 账号的 sub（即 userId，和以前直接用 Google token 时相同）
async function verifyGoogleToken(idToken) {
  try {
    const ticket = await googleClient.verifyIdToken({ idToken, audience: GOOGLE_CLIENT_ID });
    return ticket.getPayload().sub || null;
  } catch (err) {
    return null;
  }
}

function isGuest(userId) {
  return userId.startsWith(GUEST_PREFIX);
}

// Authorization: "Bearer <Google ID token>"、"Session <会话 token>"（Apple 登录）或 "Guest <访客 token>"；
// 返回 userId：Google 为 sub，Apple 为 "apple:<sub>"，访客为 "guest:<id>"
async function verifyUser(apiEvent) {
  try {
    const headers = apiEvent.headers || {};
    const authHeader = (headers.authorization || headers.Authorization || '').trim();
    if (/^Session\s+/i.test(authHeader)) return await verifySession(authHeader.replace(/^Session\s+/i, ''));
    if (/^Guest\s+/i.test(authHeader)) {
      const guestId = verifyGuest(authHeader.replace(/^Guest\s+/i, ''));
      return guestId ? GUEST_PREFIX + guestId : null;
    }
    const token = authHeader.replace(/^Bearer\s+/i, '');
    const ticket = await googleClient.verifyIdToken({ idToken: token, audience: GOOGLE_CLIENT_ID });
    return ticket.getPayload().sub || null;
  } catch (err) {
    return null;
  }
}

// 校验登录后执行 handler(userId, apiEvent)，返回发给浏览器的结果（出错时转成错误结果）
async function runForUser(apiEvent, handler) {
  const userId = await verifyUser(apiEvent);
  if (!userId) {
    return failBody('AUTH_REQUIRED', 'Your session has expired. Please refresh the page and sign in again.');
  }
  try {
    return await handler(userId, apiEvent);
  } catch (err) {
    console.error(err);
    if (err.name === 'ConditionalCheckFailedException' || err.name === 'TransactionCanceledException') {
      return failBody('CONFLICT', 'Your story has moved on. Please refresh the page.');
    }
    return failBody('SERVER_ERROR', err.message);
  }
}

// 普通 HTTP API 接口：结果整体作为 JSON 返回
function withUser(handler) {
  return async apiEvent => respond(await runForUser(apiEvent, handler));
}

// life 结构：{ nodeIndex, messages, summary, usingSummary }。messages 是发给模型的对话，最后一条是当前节点原文
function isValidLife(life) {
  return !!life && Number.isInteger(life.nodeIndex) && Array.isArray(life.messages) && life.messages.length > 0;
}

// 没有记录或是旧格式存档时返回 null
async function loadLife(userId) {
  const res = await ddb.send(new GetCommand({ TableName: STATE_TABLE_NAME, Key: { userId }, ConsistentRead: true }));
  const life = res.Item && res.Item.life;
  return isValidLife(life) ? life : null;
}

// 条件写入：previousIndex 为 null 表示新建（允许覆盖旧格式存档）；否则只有节点号没被别的请求推进过才写入。
// keep 为 true 时访客档案也不设过期时间（付过款的访客）
function lifePut(userId, life, previousIndex, keep) {
  const now = Date.now();
  const params = {
    TableName: STATE_TABLE_NAME,
    Item: { userId, nodeIndex: life.nodeIndex, life, updatedAt: now }
  };
  if (isGuest(userId) && !keep) params.Item.expiresAt = Math.floor(now / 1000) + GUEST_TTL_SECONDS;
  if (previousIndex === null) {
    params.ConditionExpression = 'attribute_not_exists(userId) OR attribute_not_exists(#life.#messages)';
    params.ExpressionAttributeNames = { '#life': 'life', '#messages': 'messages' };
  } else {
    params.ConditionExpression = 'nodeIndex = :previous';
    params.ExpressionAttributeValues = { ':previous': previousIndex };
  }
  return params;
}

// spendNode 为 true 时，保存进度和扣 1 个节点在同一个事务里：余额不足或进度已被推进时都不写入
function saveLife(userId, life, previousIndex, spendNode, keep) {
  const put = lifePut(userId, life, previousIndex, keep);
  if (!spendNode) return ddb.send(new PutCommand(put));
  return ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        { Put: put },
        {
          Update: {
            TableName: ENTITLEMENT_TABLE_NAME,
            Key: { userId, productId: 'account' },
            UpdateExpression: 'SET credits = credits - :one, updatedAt = :now',
            ConditionExpression: 'credits >= :one',
            ExpressionAttributeValues: { ':one': 1, ':now': Date.now() }
          }
        }
      ]
    })
  );
}

// 节点余额（由 PayPal 函数在付款后写入）
async function loadCredits(userId) {
  const res = await ddb.send(
    new GetCommand({ TableName: ENTITLEMENT_TABLE_NAME, Key: { userId, productId: 'account' }, ConsistentRead: true })
  );
  return (res.Item && res.Item.credits) || 0;
}

// 付费用户：买过节点或领过邀请奖励（只有这两种情况会创建 account 记录）
async function isPaying(userId) {
  const res = await ddb.send(
    new GetCommand({ TableName: ENTITLEMENT_TABLE_NAME, Key: { userId, productId: 'account' }, ConsistentRead: true })
  );
  return !!res.Item;
}

// 发给浏览器的部分：节点号和当前节点原文，不含对话历史和摘要
function publicLife(life) {
  return { nodeIndex: life.nodeIndex, text: life.messages[life.messages.length - 1].content };
}

module.exports = {
  ddb,
  STATE_TABLE_NAME,
  ENTITLEMENT_TABLE_NAME,
  GUEST_PREFIX,
  failBody,
  readBody,
  runForUser,
  withUser,
  hmac,
  signGuest,
  verifyGuest,
  signSession,
  verifyGoogleToken,
  isGuest,
  lifePut,
  loadLife,
  saveLife,
  loadCredits,
  isPaying,
  publicLife
};
