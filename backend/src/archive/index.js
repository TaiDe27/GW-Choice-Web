// backend/src/archive/index.js
// 按 Google 账号存取人生存档：GET 读取、POST 覆盖保存、DELETE 删除重开
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { OAuth2Client } = require('google-auth-library');

const TABLE_NAME = process.env.TABLE_NAME;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;

const ddbClient = new DynamoDBClient({});
const ddb = DynamoDBDocumentClient.from(ddbClient);
const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

// 从 Authorization: Bearer <Google ID Token> 里校验身份，取出稳定的用户唯一 ID（sub）
async function verifyUser(apiEvent) {
  const headers = apiEvent.headers || {};
  const authHeader = headers.authorization || headers.Authorization || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    throw new Error('Missing login credential');
  }

  const ticket = await googleClient.verifyIdToken({
    idToken: token,
    audience: GOOGLE_CLIENT_ID
  });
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

  let userId;
  try {
    userId = await verifyUser(apiEvent);
  } catch (err) {
    return respond(401, { ok: false, message: err.message });
  }

  try {
    if (method === 'GET') {
      const res = await ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: { userId } }));
      if (!res.Item) {
        return respond(200, { ok: true, exists: false, archive: null });
      }
      return respond(200, { ok: true, exists: true, archive: res.Item.archive });
    }

    if (method === 'POST') {
      const body = JSON.parse(apiEvent.body || '{}');
      const archive = body.archive || {};
      await ddb.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: { userId, archive, updatedAt: Date.now() }
        })
      );
      return respond(200, { ok: true });
    }

    if (method === 'DELETE') {
      await ddb.send(new DeleteCommand({ TableName: TABLE_NAME, Key: { userId } }));
      return respond(200, { ok: true });
    }

    return respond(405, { ok: false, message: 'Unsupported request method: ' + method });
  } catch (err) {
    return respond(500, { ok: false, message: err.message });
  }
};
