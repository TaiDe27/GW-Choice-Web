// backend/src/life/guest.js
// 访客试玩：不登录就能开局和付款；登录后把访客的人生和付费记录转到账号下。
// 每个浏览器指纹、每个 IP 终身只能试玩一次；只保存它们的 HMAC 哈希，无法还原出原始值。
// 拿不到指纹（例如隐私拦截插件拦下了 fingerprint.js）时只按 IP 限制
const crypto = require('crypto');
const { DeleteCommand, GetCommand, QueryCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
const { firstLife } = require('./preset');
const { countFriend, validCode } = require('./referral');
const {
  ddb,
  STATE_TABLE_NAME,
  ENTITLEMENT_TABLE_NAME,
  GUEST_PREFIX,
  failBody,
  readBody,
  hmac,
  signGuest,
  verifyGuest,
  isGuest,
  lifePut,
  loadLife,
  publicLife
} = require('./common');

const TRIAL_TABLE_NAME = process.env.TRIAL_TABLE_NAME;
const FEEDBACK_TABLE_NAME = process.env.FEEDBACK_TABLE_NAME;
const FINGERPRINT = /^[0-9a-f]{64}$/;

const TRIAL_USED = 'You have already tried GW: Choice on this device or network. Sign in to begin.';

// IPv4 按完整地址；IPv6 同一网络会频繁换地址，按前 64 位（同一网段）
function networkOf(ip) {
  if (!ip) return '';
  if (!ip.includes(':')) return ip;
  if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1); // ::ffff:1.2.3.4
  const [head, tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail === undefined ? [] : tail ? tail.split(':') : [];
  const full = tail === undefined ? left : left.concat(Array(8 - left.length - right.length).fill('0'), right);
  return full.slice(0, 4).map(part => parseInt(part || '0', 16).toString(16)).join(':') + '::/64';
}

// 返回这次试玩要记录的键：IP，加上指纹（有且格式正确时）；拿不到 IP 时返回 null（只能登录后再玩）
function trialKeys(apiEvent, fingerprint) {
  const ip = networkOf(((apiEvent.requestContext || {}).http || {}).sourceIp);
  if (!ip) return null;
  const keys = ['ip#' + hmac('ip', ip)];
  if (typeof fingerprint === 'string' && FINGERPRINT.test(fingerprint)) keys.push('fp#' + hmac('fp', fingerprint));
  return keys;
}

async function trialUsed(keys) {
  const found = await Promise.all(
    keys.map(key => ddb.send(new GetCommand({ TableName: TRIAL_TABLE_NAME, Key: { key }, ConsistentRead: true })))
  );
  return found.some(res => !!res.Item);
}

// 点 Begin 时预先检查，不记录
async function checkTrial(apiEvent) {
  const keys = trialKeys(apiEvent, readBody(apiEvent).fingerprint);
  const eligible = !!keys && !!process.env.GUEST_SECRET && !(await trialUsed(keys));
  return eligible ? { ok: true, eligible } : failBody('TRIAL_USED', TRIAL_USED);
}

// 访客开局：生成成功后，在同一个事务里记下指纹和 IP 并保存人生；生成失败不消耗试玩机会
async function startGuest(apiEvent, onDelta) {
  const body = readBody(apiEvent);
  const keys = trialKeys(apiEvent, body.fingerprint);
  if (!keys || !process.env.GUEST_SECRET || (await trialUsed(keys))) return failBody('TRIAL_USED', TRIAL_USED);

  const guestId = crypto.randomUUID();
  const userId = GUEST_PREFIX + guestId;
  const life = await firstLife(onDelta, true);
  // 通过邀请链接来的访客：登录后才算作邀请人的有效好友
  const referredBy = validCode(body.ref);
  if (referredBy) life.referredBy = referredBy;

  const createdAt = Date.now();
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: keys
          .map(key => ({ Put: { TableName: TRIAL_TABLE_NAME, Item: { key, createdAt }, ConditionExpression: 'attribute_not_exists(#k)', ExpressionAttributeNames: { '#k': 'key' } } }))
          .concat({ Put: lifePut(userId, life, null) })
      })
    );
  } catch (err) {
    if (err.name === 'TransactionCanceledException') return failBody('TRIAL_USED', TRIAL_USED); // 同时有另一个请求用掉了试玩
    throw err;
  }
  return { ok: true, life: publicLife(life), guestToken: signGuest(guestId) };
}

// 登录后合并：账号下没有人生时，把访客的人生转过来；已有人生时保留账号原来的。访客档案都会删除。
// 访客的付费记录（节点余额、Lifetime、订单）不论保留哪段人生都转到账号下
async function claimGuest(userId, apiEvent) {
  if (isGuest(userId)) return failBody('AUTH_REQUIRED', 'Please sign in with Google.');
  const guestId = verifyGuest(readBody(apiEvent).guestToken);
  const guestUserId = guestId && GUEST_PREFIX + guestId;
  const [guestLife, own] = await Promise.all([guestUserId ? loadLife(guestUserId) : null, loadLife(userId)]);

  const removeGuest = { Delete: { TableName: STATE_TABLE_NAME, Key: { userId: guestUserId } } };
  if (guestLife && !own) {
    const referredBy = guestLife.referredBy;
    delete guestLife.referredBy;
    await ddb.send(new TransactWriteCommand({ TransactItems: [{ Put: lifePut(userId, guestLife, null) }, removeGuest] }));
    // 新设备、新网络上的访客试玩，用还没有人生的账号登录：算作邀请人的有效好友
    if (referredBy) await countFriend(userId, referredBy);
  } else if (guestLife) {
    await ddb.send(new DeleteCommand(removeGuest.Delete));
  }
  if (guestUserId) {
    await moveEntitlements(guestUserId, userId);
    await moveFeedback(guestUserId, userId);
  }
  const life = own || guestLife;
  return { ok: true, kept: own ? 'account' : guestLife ? 'guest' : 'none', life: life ? publicLife(life) : null };
}

// 访客的付费记录转到账号下：订单 / 到账记录原样搬过去，记下原来的付款人 payerId（PayPal 订单上的 custom_id 是访客 id，
// 补发时按它核对）；节点余额加到账号上，买过 Lifetime 的账号也标为 Lifetime。可重复执行：转完的记录已从访客名下删除
async function moveEntitlements(guestUserId, userId) {
  const res = await ddb.send(
    new QueryCommand({
      TableName: ENTITLEMENT_TABLE_NAME,
      KeyConditionExpression: 'userId = :u',
      ExpressionAttributeValues: { ':u': guestUserId },
      ConsistentRead: true
    })
  );
  const items = res.Items || [];
  for (const item of items) {
    if (item.productId === 'account') continue;
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          { Put: { TableName: ENTITLEMENT_TABLE_NAME, Item: Object.assign({}, item, { userId, payerId: item.payerId || guestUserId }), ConditionExpression: 'attribute_not_exists(productId)' } },
          { Delete: { TableName: ENTITLEMENT_TABLE_NAME, Key: { userId: guestUserId, productId: item.productId } } }
        ]
      })
    );
  }
  const account = items.find(item => item.productId === 'account');
  if (!account) return;
  const credits = account.credits || 0;
  const values = { ':zero': 0, ':n': credits, ':now': Date.now() };
  if (account.lifetime) values[':true'] = true;
  await ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Update: {
            TableName: ENTITLEMENT_TABLE_NAME,
            Key: { userId, productId: 'account' },
            UpdateExpression: 'SET credits = if_not_exists(credits, :zero) + :n, updatedAt = :now' + (account.lifetime ? ', lifetime = :true' : ''),
            ExpressionAttributeValues: values
          }
        },
        // 余额在读取后又变了（例如访客同时在别的标签页用掉了节点）时整体不写入，下次登录再合并
        {
          Delete: {
            TableName: ENTITLEMENT_TABLE_NAME,
            Key: { userId: guestUserId, productId: 'account' },
            ConditionExpression: 'attribute_not_exists(credits) OR credits = :n',
            ExpressionAttributeValues: { ':n': credits }
          }
        }
      ]
    })
  );
}

// 访客发过的意见（对应的 GitHub Issue 和当天条数）转到账号下；账号已有意见记录时保留账号的。失败不影响登录
async function moveFeedback(guestUserId, userId) {
  try {
    const res = await ddb.send(new GetCommand({ TableName: FEEDBACK_TABLE_NAME, Key: { userId: guestUserId }, ConsistentRead: true }));
    if (!res.Item) return;
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          { Put: { TableName: FEEDBACK_TABLE_NAME, Item: Object.assign({}, res.Item, { userId }), ConditionExpression: 'attribute_not_exists(userId)' } },
          { Delete: { TableName: FEEDBACK_TABLE_NAME, Key: { userId: guestUserId } } }
        ]
      })
    );
  } catch (err) {
    if (err.name !== 'TransactionCanceledException') console.error(err);
  }
}

module.exports = { networkOf, checkTrial, startGuest, claimGuest };
