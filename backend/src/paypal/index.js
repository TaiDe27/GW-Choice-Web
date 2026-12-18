// backend/src/paypal/index.js
// 节点余额：一次性购买（Lifetime / 加购包）、自动续费订阅（创建 / 同步 / 取消）、查询余额（不支持退款）
//
// EntitlementTable 里的记录（userId + productId）：
//   'account'          节点余额 credits，是否买过 Lifetime；生成节点时由 life 函数扣减
//   'order#<订单号>'    创建过的一次性订单，记下买的是哪个商品；扣款后写库失败时靠它补发
//   'grant#<订单号>'    已到账的一次性订单，保证每笔订单只加一次节点
//   'sub#<订阅号>'      创建过的订阅；grantedCycles 是已加过节点的扣款期数，同步时按 PayPal 的已扣款期数补齐
// 访客（userId 为 "guest:<id>"）也能购买一次性商品；登录后这些记录由 life 函数转到账号下，
// 转过去的记录带 payerId（原来的访客 id，也就是 PayPal 订单上的 custom_id）
const crypto = require('crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  TransactWriteCommand
} = require('@aws-sdk/lib-dynamodb');
const { OAuth2Client } = require('google-auth-library');
const paypal = require('./paypalClient');
const { PLANS, ONE_TIME, CURRENCY, planByPaypalId } = require('./catalog');

const TABLE_NAME = process.env.ENTITLEMENT_TABLE_NAME;
const STATE_TABLE_NAME = process.env.STATE_TABLE_NAME;
const GUEST_PREFIX = 'guest:';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GUEST_SECRET = process.env.GUEST_SECRET;
const RECOVERY_ORDER_LIMIT = 10;
// 超过这个时间仍未批准的订阅视为放弃，不再同步
const PENDING_SUB_MS = 24 * 3600 * 1000;
const ENDED = new Set(['CANCELLED', 'EXPIRED', 'ABANDONED']);
// 仍算“有订阅”的状态：换套餐时新套餐到账后自动取消旧的；加购包只对 ACTIVE 订阅或 Lifetime 开放
const HOLDING = new Set(['APPROVED', 'ACTIVE', 'SUSPENDED']);

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true }
});
const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

async function getItem(userId, productId) {
  const res = await ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: { userId, productId }, ConsistentRead: true }));
  return res.Item;
}

function putItem(item) {
  return ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));
}

async function queryPrefix(userId, prefix) {
  const res = await ddb.send(
    new QueryCommand({
      TableName: TABLE_NAME,
      KeyConditionExpression: 'userId = :u AND begins_with(productId, :p)',
      ExpressionAttributeValues: { ':u': userId, ':p': prefix },
      ConsistentRead: true
    })
  );
  return res.Items || [];
}

function addCredits(userId, nodes, extra) {
  return {
    Update: {
      TableName: TABLE_NAME,
      Key: { userId, productId: 'account' },
      UpdateExpression: 'SET credits = if_not_exists(credits, :zero) + :n, updatedAt = :now' + (extra ? ', lifetime = :true' : ''),
      ExpressionAttributeValues: Object.assign({ ':zero': 0, ':n': nodes, ':now': Date.now() }, extra ? { ':true': true } : {})
    }
  };
}

function isConditionFailure(err) {
  return err.name === 'ConditionalCheckFailedException' ||
    (err.name === 'TransactionCanceledException' && (err.CancellationReasons || []).some(r => r.Code === 'ConditionalCheckFailed'));
}

// ---- 一次性商品 ----

function isProductAmount(amount, product) {
  return !!amount && amount.currency_code === CURRENCY && amount.value === product.price;
}

// 订单必须由这个用户创建（访客时创建、登录后转过来的订单按原来的访客 id 核对）、金额与记下的商品一致
function isUsersOrder(order, record, product) {
  const units = order.purchase_units || [];
  return units.length === 1 && units[0].custom_id === (record.payerId || record.userId) && isProductAmount(units[0].amount, product);
}

function completedPayment(order, product) {
  const unit = (order.purchase_units || [])[0];
  const captures = (unit && unit.payments && unit.payments.captures) || [];
  return captures.find(c => c.status === 'COMPLETED' && isProductAmount(c.amount, product));
}

// 付过款的访客：人生档案去掉过期时间，不再 30 天后自动删除。失败不影响到账（下次生成付费节点时也会去掉）
async function keepGuestLife(userId) {
  if (!userId.startsWith(GUEST_PREFIX)) return;
  try {
    await ddb.send(
      new UpdateCommand({
        TableName: STATE_TABLE_NAME,
        Key: { userId },
        UpdateExpression: 'REMOVE expiresAt',
        ConditionExpression: 'attribute_exists(userId)'
      })
    );
  } catch (err) {
    if (err.name !== 'ConditionalCheckFailedException') console.error(err);
  }
}

// 可重复执行：grant 记录已存在时什么都不做
async function grantOrder(userId, orderId, productKey) {
  await keepGuestLife(userId);
  const product = ONE_TIME[productKey];
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: TABLE_NAME,
              Item: { userId, productId: 'grant#' + orderId, orderId, product: productKey, nodes: product.nodes, amount: product.price, currency: CURRENCY, createdAt: Date.now() },
              ConditionExpression: 'attribute_not_exists(productId)'
            }
          },
          addCredits(userId, product.nodes, product.once),
          {
            Update: {
              TableName: TABLE_NAME,
              Key: { userId, productId: 'order#' + orderId },
              UpdateExpression: 'SET settled = :true',
              ExpressionAttributeValues: { ':true': true }
            }
          }
        ]
      })
    );
  } catch (err) {
    if (!isConditionFailure(err)) throw err;
  }
}

async function createOrder(userId, productKey) {
  const product = ONE_TIME[productKey];
  if (!product || product.retired) throw new HttpError(400, 'This product is no longer available.');
  const status = await accountStatus(userId);
  if (product.once && status.lifetime) throw new HttpError(409, 'You already own Lifetime.');
  if (product.subscriberOnly && !status.lifetime && !(status.subscription && status.subscription.status === 'ACTIVE')) {
    throw new HttpError(403, 'Extra nodes are available to subscribers and Lifetime members only.');
  }
  const order = await paypal.createOrder({ amount: product.price, currency: CURRENCY, description: 'GW: Choice ' + product.name, customId: userId });
  // 先记下订单再让用户付款
  await putItem({ userId, productId: 'order#' + order.id, orderId: order.id, product: productKey, createdAt: Date.now() });
  return { orderId: order.id };
}

async function captureOrder(userId, orderId) {
  const record = orderId && (await getItem(userId, 'order#' + orderId));
  const product = record && ONE_TIME[record.product];
  let order = product && (await paypal.getOrder(orderId));
  // 扣款前先核对，避免低价订单换取高价商品（也避免扣了钱却不到账）
  if (!order || !isUsersOrder(order, record, product)) throw new HttpError(400, 'Order does not match this purchase');

  if (order.status !== 'COMPLETED') {
    try {
      await paypal.captureOrder(orderId);
    } catch (err) {
      console.error(err); // 可能已经扣过款，以下面查到的订单状态为准
    }
    order = await paypal.getOrder(orderId);
  }
  if (order.status !== 'COMPLETED' || !completedPayment(order, product)) throw new HttpError(402, 'Payment was not completed');

  await grantOrder(userId, orderId, record.product);
  return accountStatus(userId);
}

// 补发“扣了钱但没到账”的一次性订单。PayPal 查询出错时直接抛出，避免让已付款用户重复付款
async function recoverOrders(userId) {
  const orders = (await queryPrefix(userId, 'order#'))
    .filter(o => !o.settled && ONE_TIME[o.product])
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, RECOVERY_ORDER_LIMIT);
  for (const record of orders) {
    let order;
    try {
      order = await paypal.getOrder(record.orderId);
    } catch (err) {
      if (err.statusCode !== 404) throw err;
      order = null; // 过期未支付的订单
    }
    const product = ONE_TIME[record.product];
    if (order && order.status === 'COMPLETED' && isUsersOrder(order, record, product) && completedPayment(order, product)) {
      await grantOrder(userId, record.orderId, record.product);
    } else if (!order) {
      await ddb.send(new UpdateCommand({ TableName: TABLE_NAME, Key: { userId, productId: record.productId }, UpdateExpression: 'SET settled = :true', ExpressionAttributeValues: { ':true': true } }));
    }
  }
}

// ---- 自动续费订阅 ----

function paidCycles(sub) {
  const executions = (sub.billing_info && sub.billing_info.cycle_executions) || [];
  const regular = executions.find(c => c.tenure_type === 'REGULAR');
  return (regular && regular.cycles_completed) || 0;
}

// 按 PayPal 的已扣款期数补齐节点，并更新状态；可重复执行
async function syncSubscription(userId, record) {
  if (ENDED.has(record.status)) return record;
  if (record.status === 'APPROVAL_PENDING' && Date.now() - record.createdAt > PENDING_SUB_MS) {
    record.status = 'ABANDONED';
    await putItem(record);
    return record;
  }

  const sub = await paypal.getSubscription(record.subscriptionId);
  if (sub.custom_id !== userId || planByPaypalId(sub.plan_id) !== record.plan) {
    throw new HttpError(400, 'Subscription does not match this account');
  }
  const cycles = paidCycles(sub);
  const delta = cycles - (record.grantedCycles || 0);
  const next = Object.assign({}, record, {
    status: sub.status,
    nextBillingTime: (sub.billing_info && sub.billing_info.next_billing_time) || null,
    grantedCycles: Math.max(cycles, record.grantedCycles || 0),
    updatedAt: Date.now()
  });

  const put = {
    Put: {
      TableName: TABLE_NAME,
      Item: next,
      ConditionExpression: 'grantedCycles = :old',
      ExpressionAttributeValues: { ':old': record.grantedCycles || 0 }
    }
  };
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: delta > 0 ? [put, addCredits(userId, delta * PLANS[record.plan].nodes)] : [put] }));
  } catch (err) {
    if (!isConditionFailure(err)) throw err;
    return (await getItem(userId, record.productId)) || record; // 另一个请求刚同步过
  }
  return next;
}

const newestFirst = (a, b) => b.createdAt - a.createdAt;

// 换套餐：最新的订阅首期扣款到账后，自动取消更早的订阅（节点已到账且永久有效，取消只停止以后的扣款）。
// 取消失败时下次同步再试，避免同时扣两份钱
async function syncSubscriptions(userId) {
  const records = await queryPrefix(userId, 'sub#');
  const subs = await Promise.all(records.map(r => syncSubscription(userId, r)));
  const latestPaid = subs.filter(s => s.status === 'ACTIVE' && s.grantedCycles > 0).sort(newestFirst)[0];
  if (!latestPaid) return subs;
  return Promise.all(
    subs.map(async s => {
      if (!HOLDING.has(s.status) || s.createdAt >= latestPaid.createdAt) return s;
      try {
        await paypal.cancelSubscription(s.subscriptionId, 'Switched to ' + PLANS[latestPaid.plan].name);
        return await syncSubscription(userId, s);
      } catch (err) {
        console.error(err);
        return s;
      }
    })
  );
}

async function createSubscription(userId, planKey) {
  // 自动续费会一直扣款，访客丢了浏览器就找不到也取消不了，所以必须先登录
  if (userId.startsWith(GUEST_PREFIX)) throw new HttpError(403, 'Please sign in with Google or Apple to subscribe.');
  const plan = PLANS[planKey];
  if (!plan || !plan.planId) throw new HttpError(400, 'Unknown plan');
  // 已有别的套餐时允许订阅，新套餐生效后自动取消旧的；同一个套餐不重复订阅
  const subs = await syncSubscriptions(userId);
  if (subs.some(s => HOLDING.has(s.status) && s.plan === planKey)) {
    throw new HttpError(409, 'This is already your current plan.');
  }
  const sub = await paypal.createSubscription({ planId: plan.planId, customId: userId });
  // 先记下订阅再让用户批准，之后靠同步加节点
  await putItem({ userId, productId: 'sub#' + sub.id, subscriptionId: sub.id, plan: planKey, status: 'APPROVAL_PENDING', grantedCycles: 0, createdAt: Date.now() });
  return { subscriptionId: sub.id };
}

async function activateSubscription(userId, subscriptionId) {
  const record = subscriptionId && (await getItem(userId, 'sub#' + subscriptionId));
  if (!record) throw new HttpError(400, 'Subscription does not match this account');
  await syncSubscription(userId, record);
  return accountStatus(userId); // 完整同步，新套餐到账后会自动取消旧套餐
}

// 取消后不再扣款；已经到账的节点都保留
async function cancelSubscription(userId) {
  const subs = (await syncSubscriptions(userId)).filter(s => HOLDING.has(s.status));
  if (!subs.length) throw new HttpError(404, 'No active subscription.');
  for (const s of subs) {
    await paypal.cancelSubscription(s.subscriptionId, 'Cancelled by the user');
    await syncSubscription(userId, s);
  }
  return accountStatus(userId, { skipSync: true });
}

// ---- 余额 ----

// 当前套餐：优先取已到账的最新订阅（换套餐时新订阅到账前，仍显示旧套餐）
function publicSubscription(subs) {
  const holding = subs.filter(s => HOLDING.has(s.status)).sort(newestFirst);
  const current = holding.find(s => s.grantedCycles > 0) || holding[0];
  return current ? { plan: current.plan, status: current.status, nextBillingTime: current.nextBillingTime || null } : null;
}

// paid：买过任何东西（有到账的一次性订单或扣过款的订阅），用于统计里区分付费用户
async function accountStatus(userId, { skipSync } = {}) {
  const [subs, grants] = await Promise.all([
    skipSync ? queryPrefix(userId, 'sub#') : syncSubscriptions(userId),
    queryPrefix(userId, 'grant#')
  ]);
  const account = (await getItem(userId, 'account')) || {};
  const paid = grants.length > 0 || subs.some(s => (s.grantedCycles || 0) > 0);
  return { ok: true, credits: account.credits || 0, lifetime: !!account.lifetime, paid, subscription: publicSubscription(subs) };
}

// ---- 入口 ----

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

// 访客 token：<guestId>.<签名>（由 life 函数签发，见 backend/src/life/common.js）
function verifyGuest(token) {
  const parts = (token || '').split('.');
  const [guestId, sig] = parts;
  if (!GUEST_SECRET || parts.length !== 2 || !guestId || !sig) return null;
  const expected = Buffer.from(crypto.createHmac('sha256', GUEST_SECRET).update('guest:' + guestId).digest('base64url'));
  const given = Buffer.from(sig);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected) ? guestId : null;
}

// Authorization: "Bearer <Google ID token>"、"Session <会话 token>"（Google / Apple 登录）或 "Guest <访客 token>"
async function verifyUser(apiEvent) {
  const headers = apiEvent.headers || {};
  const auth = (headers.authorization || headers.Authorization || '').trim();
  if (/^Guest\s+/i.test(auth)) {
    const guestId = verifyGuest(auth.replace(/^Guest\s+/i, ''));
    if (guestId) return GUEST_PREFIX + guestId;
    throw new HttpError(401, 'Your guest session is no longer valid. Please refresh the page.');
  }
  if (/^Session\s+/i.test(auth)) {
    const userId = await verifySession(auth.replace(/^Session\s+/i, ''));
    if (userId) return userId;
    throw new HttpError(401, 'Your session has expired. Please sign in again.');
  }
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Missing login credential');
  try {
    const payload = (await googleClient.verifyIdToken({ idToken: token, audience: GOOGLE_CLIENT_ID })).getPayload();
    if (payload && payload.sub) return payload.sub;
  } catch (err) {
    // 统一按登录失效处理
  }
  throw new HttpError(401, 'Your session has expired. Please refresh the page and sign in again.');
}

function respond(statusCode, data) {
  return { statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
}

const ROUTES = {
  'GET /entitlements': userId => accountStatus(userId),
  'POST /paypal/restore': async userId => {
    await recoverOrders(userId);
    return accountStatus(userId);
  },
  'POST /paypal/create-order': (userId, body) => createOrder(userId, body.product),
  'POST /paypal/capture-order': (userId, body) => captureOrder(userId, body.orderId),
  'POST /paypal/create-subscription': (userId, body) => createSubscription(userId, body.plan),
  'POST /paypal/activate-subscription': (userId, body) => activateSubscription(userId, body.subscriptionId),
  'POST /paypal/cancel-subscription': userId => cancelSubscription(userId)
};

exports.handler = async apiEvent => {
  const http = (apiEvent.requestContext && apiEvent.requestContext.http) || {};
  const route = ROUTES[http.method + ' ' + http.path];
  try {
    if (!route) throw new HttpError(404, 'Unknown route: ' + http.path);
    const userId = await verifyUser(apiEvent);
    const body = JSON.parse(apiEvent.body || '{}');
    return respond(200, Object.assign({ ok: true }, await route(userId, body)));
  } catch (err) {
    if (!err.statusCode || err.statusCode >= 500) console.error(err);
    const status = err instanceof HttpError ? err.statusCode : 500;
    return respond(status, { ok: false, message: err.message });
  }
};
