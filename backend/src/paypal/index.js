// backend/src/paypal/index.js
// 一次性购买：创建订单 / 确认扣款 / 查询与补发已购记录（不支持退款）
//
// EntitlementTable 里的两类记录：
//   userId            + 'fate-token'    已购记录
//   userId            + 'order#<订单号>' 创建过的订单，扣款后写库失败时靠它补发
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { OAuth2Client } = require('google-auth-library');
const { createOrder, getOrder, captureOrder } = require('./paypalClient');

const TABLE_NAME = process.env.ENTITLEMENT_TABLE_NAME;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const RECOVERY_ORDER_LIMIT = 10;

// 当前只有一款一次性道具，先写死在代码里；以后如需多款商品可以改成一个商品表
const PRODUCT = {
  id: 'fate-token',
  name: 'Fate Token',
  amount: '199.00',
  currency: 'USD'
};

const ddbClient = new DynamoDBClient({});
const ddb = DynamoDBDocumentClient.from(ddbClient);
const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

function isProductAmount(amount) {
  return !!amount && amount.currency_code === PRODUCT.currency && amount.value === PRODUCT.amount;
}

// 订单必须是本商品、金额正确、且由这个用户创建
function isUsersOrder(order, userId) {
  const units = order.purchase_units || [];
  return units.length === 1 && isProductAmount(units[0].amount) && units[0].custom_id === userId;
}

function completedPayment(order) {
  const unit = (order.purchase_units || [])[0];
  const captures = (unit && unit.payments && unit.payments.captures) || [];
  return captures.find(c => c.status === 'COMPLETED' && isProductAmount(c.amount));
}

async function getItem(userId, productId) {
  const res = await ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: { userId, productId }, ConsistentRead: true }));
  return res.Item;
}

function putItem(item) {
  return ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));
}

// 可重复执行
async function grant(userId, orderId) {
  if (await getItem(userId, PRODUCT.id)) {
    return;
  }
  await putItem({
    userId,
    productId: PRODUCT.id,
    orderId,
    amount: PRODUCT.amount,
    currency: PRODUCT.currency,
    purchasedAt: Date.now()
  });
}

// 查询是否已购；没有记录时核对该用户的订单，把“扣了钱但没写成功”的补上。
// PayPal 查询出错时直接抛出，避免把已付款用户当成未购买而重复付款
async function checkOwned(userId) {
  if (await getItem(userId, PRODUCT.id)) {
    return true;
  }

  const res = await ddb.send(
    new QueryCommand({
      TableName: TABLE_NAME,
      KeyConditionExpression: 'userId = :u AND begins_with(productId, :p)',
      ExpressionAttributeValues: { ':u': userId, ':p': 'order#' }
    })
  );
  const orders = (res.Items || []).sort((a, b) => b.createdAt - a.createdAt).slice(0, RECOVERY_ORDER_LIMIT);

  for (const record of orders) {
    let order;
    try {
      order = await getOrder(record.orderId);
    } catch (err) {
      if (err.statusCode === 404) continue; // 过期未支付的订单
      throw err;
    }
    if (order.status === 'COMPLETED' && isUsersOrder(order, userId) && completedPayment(order)) {
      await grant(userId, record.orderId);
      return true;
    }
  }
  return false;
}

async function capture(userId, orderId) {
  let order = await getOrder(orderId);
  // 扣款前先核对，避免低价订单换取解锁（也避免扣了钱却不解锁）
  if (!isUsersOrder(order, userId)) {
    return respond(400, { ok: false, message: 'Order does not match this purchase' });
  }

  if (order.status !== 'COMPLETED') {
    try {
      await captureOrder(orderId);
    } catch (err) {
      console.error(err); // 可能已经扣过款，以下面查到的订单状态为准
    }
    order = await getOrder(orderId);
  }

  if (order.status !== 'COMPLETED' || !completedPayment(order)) {
    return respond(402, { ok: false, message: 'Payment was not completed' });
  }
  await grant(userId, orderId);
  return respond(200, { ok: true, productId: PRODUCT.id });
}

async function verifyUser(apiEvent) {
  const headers = apiEvent.headers || {};
  const authHeader = headers.authorization || headers.Authorization || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    throw new Error('Missing login credential');
  }
  const ticket = await googleClient.verifyIdToken({ idToken: token, audience: GOOGLE_CLIENT_ID });
  const payload = ticket.getPayload();
  if (!payload || !payload.sub) {
    throw new Error('Invalid login credential');
  }
  return payload.sub;
}

function respond(statusCode, data) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  };
}

exports.handler = async apiEvent => {
  const method = (apiEvent.requestContext && apiEvent.requestContext.http && apiEvent.requestContext.http.method) || apiEvent.httpMethod;
  const path = (apiEvent.requestContext && apiEvent.requestContext.http && apiEvent.requestContext.http.path) || apiEvent.path || '';

  let userId;
  try {
    userId = await verifyUser(apiEvent);
  } catch (err) {
    return respond(401, { ok: false, message: err.message });
  }

  try {
    if (path.endsWith('/paypal/create-order') && method === 'POST') {
      if (await checkOwned(userId)) {
        return respond(409, { ok: false, message: 'You already own this. Tap Restore Purchase.' });
      }
      const order = await createOrder({
        amount: PRODUCT.amount,
        currency: PRODUCT.currency,
        description: PRODUCT.name,
        customId: userId
      });
      // 先记下订单再让用户付款
      await putItem({ userId, productId: 'order#' + order.id, orderId: order.id, createdAt: Date.now() });
      return respond(200, { ok: true, orderId: order.id });
    }

    if (path.endsWith('/paypal/capture-order') && method === 'POST') {
      const orderId = JSON.parse(apiEvent.body || '{}').orderId;
      if (!orderId) {
        return respond(400, { ok: false, message: 'Missing orderId' });
      }
      return await capture(userId, orderId);
    }

    if (path.endsWith('/entitlements') && method === 'GET') {
      return respond(200, { ok: true, owned: await checkOwned(userId), productId: PRODUCT.id });
    }

    return respond(404, { ok: false, message: 'Unknown PayPal route: ' + path });
  } catch (err) {
    console.error(err);
    return respond(500, { ok: false, message: err.message });
  }
};
