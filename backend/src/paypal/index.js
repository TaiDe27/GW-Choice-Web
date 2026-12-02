// backend/src/paypal/index.js
// 一次性购买：创建订单 / 确认扣款并写入已购记录 / 查询已购记录（恢复购买）
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { OAuth2Client } = require('google-auth-library');
const { createOrder, captureOrder } = require('./paypalClient');

const TABLE_NAME = process.env.ENTITLEMENT_TABLE_NAME;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;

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
      const order = await createOrder({
        amount: PRODUCT.amount,
        currency: PRODUCT.currency,
        description: PRODUCT.name
      });
      return respond(200, { ok: true, orderId: order.id });
    }

    if (path.endsWith('/paypal/capture-order') && method === 'POST') {
      const body = JSON.parse(apiEvent.body || '{}');
      const orderId = body.orderId;
      if (!orderId) {
        return respond(400, { ok: false, message: 'Missing orderId' });
      }
      const capture = await captureOrder(orderId);
      const captureStatus = capture.status;
      if (captureStatus !== 'COMPLETED') {
        return respond(402, { ok: false, message: 'Payment was not completed' });
      }

      await ddb.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: {
            userId,
            productId: PRODUCT.id,
            orderId,
            amount: PRODUCT.amount,
            currency: PRODUCT.currency,
            purchasedAt: Date.now()
          }
        })
      );
      return respond(200, { ok: true, productId: PRODUCT.id });
    }

    if (path.endsWith('/entitlements') && method === 'GET') {
      const res = await ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: { userId, productId: PRODUCT.id } }));
      return respond(200, { ok: true, owned: !!res.Item, productId: PRODUCT.id });
    }

    return respond(404, { ok: false, message: 'Unknown PayPal route: ' + path });
  } catch (err) {
    return respond(500, { ok: false, message: err.message });
  }
};
