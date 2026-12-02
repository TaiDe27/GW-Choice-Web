// backend/src/life/common.js
// 登录校验、响应格式、人生状态读写。人生状态只由服务器写入，浏览器无法直接修改
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { OAuth2Client } = require('google-auth-library');

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const STATE_TABLE_NAME = process.env.STATE_TABLE_NAME;
const ARCHIVE_TABLE_NAME = process.env.ARCHIVE_TABLE_NAME;

const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true }
});

function respond(data) {
  return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
}

function fail(code, message, extra) {
  return respond(Object.assign({ ok: false, code, message }, extra));
}

// 校验登录后执行 handler(userId, apiEvent)
function withUser(handler) {
  return async apiEvent => {
    let userId;
    try {
      const headers = apiEvent.headers || {};
      const authHeader = headers.authorization || headers.Authorization || '';
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      const ticket = await googleClient.verifyIdToken({ idToken: token, audience: GOOGLE_CLIENT_ID });
      userId = ticket.getPayload().sub;
      if (!userId) throw new Error('Invalid login credential');
    } catch (err) {
      return fail('AUTH_REQUIRED', 'Your session has expired. Please refresh the page and sign in again.');
    }

    try {
      return await handler(userId, apiEvent);
    } catch (err) {
      console.error(err);
      if (err.name === 'ConditionalCheckFailedException') {
        return fail('CONFLICT', 'Your story has moved on. Please refresh the page.');
      }
      return fail('SERVER_ERROR', err.message);
    }
  };
}

// 返回 { life, stored }；没有任何记录时 life 为 null
async function loadLife(userId) {
  const current = await ddb.send(new GetCommand({ TableName: STATE_TABLE_NAME, Key: { userId }, ConsistentRead: true }));
  if (current.Item) {
    return { life: current.Item.life, stored: true };
  }

  // 本次改动之前的人生存在旧存档表里（该表现在只读），下一次推进时写入新表
  const old = await ddb.send(new GetCommand({ TableName: ARCHIVE_TABLE_NAME, Key: { userId } }));
  const life = old.Item && old.Item.archive;
  const valid =
    life && Number.isInteger(life.nodeIndex) && life.node && Array.isArray(life.node.choices) && life.node.choices.length >= 2;
  return { life: valid ? life : null, stored: false };
}

// 条件写入：previousIndex 为 null 表示新建；否则只有节点号没被别的请求推进过才写入
function saveLife(userId, life, previousIndex) {
  const params = {
    TableName: STATE_TABLE_NAME,
    Item: { userId, nodeIndex: life.nodeIndex, life, updatedAt: Date.now() }
  };
  if (previousIndex === null) {
    params.ConditionExpression = 'attribute_not_exists(userId)';
  } else {
    params.ConditionExpression = 'nodeIndex = :previous';
    params.ExpressionAttributeValues = { ':previous': previousIndex };
  }
  return ddb.send(new PutCommand(params));
}

// 发给浏览器的部分：不含 hiddenState、历史和记忆摘要
function publicLife(life) {
  return { universeId: life.universeId, nodeIndex: life.nodeIndex, node: life.node };
}

module.exports = { ddb, respond, fail, withUser, loadLife, saveLife, publicLife };
