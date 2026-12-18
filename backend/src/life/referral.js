// backend/src/life/referral.js
// 邀请好友：每凑满 4 个有效好友，邀请人可以领取一次 16 个节点（和 1 Week 一样）（在收费框里手动点领取），每个账号最多 5 次。
// 有效好友：通过邀请链接开始访客试玩（已通过指纹 + IP 终身一次的检查，即新设备、新网络），
// 并用一个还没有人生的 Google 账号登录；每个账号只能被算一次。
// ReferralTable（key）：
//   'code#<邀请码>'   -> { userId }                 邀请码属于谁
//   'user#<userId>'   -> { code, friends, rewards } 邀请人的进度；rewards 是已领取的次数
//   'friend#<userId>' -> { referrer, createdAt }     这个账号已被算作谁的好友
const crypto = require('crypto');
const { GetCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
const { ddb, isGuest, failBody } = require('./common');

const REFERRAL_TABLE_NAME = process.env.REFERRAL_TABLE_NAME;
const ENTITLEMENT_TABLE_NAME = process.env.ENTITLEMENT_TABLE_NAME;
const FRIENDS_PER_REWARD = 4;
const NODES_PER_REWARD = 16;
const MAX_REWARDS = 5;
const CODE = /^[a-z0-9]{8}$/;
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';

async function getKey(key) {
  const res = await ddb.send(new GetCommand({ TableName: REFERRAL_TABLE_NAME, Key: { key }, ConsistentRead: true }));
  return res.Item;
}

function randomCode() {
  return Array.from(crypto.randomBytes(8), b => CODE_CHARS[b % CODE_CHARS.length]).join('');
}

function isConditionFailure(err) {
  return err.name === 'ConditionalCheckFailedException' || err.name === 'TransactionCanceledException';
}

// 可领取次数：凑满的组数减去已领取次数，不超过剩余上限
function claimableOf(record) {
  const friends = record.friends || 0;
  const rewards = record.rewards || 0;
  return Math.max(0, Math.min(Math.floor(friends / FRIENDS_PER_REWARD) - rewards, MAX_REWARDS - rewards));
}

// progress：当前这一组已有几个好友（0–4）；有可领取的奖励时为 4
function progress(record) {
  const friends = record.friends || 0;
  const rewards = record.rewards || 0;
  const claimable = claimableOf(record);
  return {
    ok: true,
    code: record.code,
    friends,
    rewards,
    claimable,
    progress: claimable > 0 ? FRIENDS_PER_REWARD : rewards >= MAX_REWARDS ? 0 : Math.min(friends - rewards * FRIENDS_PER_REWARD, FRIENDS_PER_REWARD),
    friendsPerReward: FRIENDS_PER_REWARD,
    nodesPerReward: NODES_PER_REWARD,
    maxRewards: MAX_REWARDS
  };
}

// 第一次查询时生成邀请码
async function getReferral(userId) {
  if (isGuest(userId)) return failBody('AUTH_REQUIRED', 'Please sign in with Google.');
  for (let attempt = 0; attempt < 5; attempt++) {
    const existing = await getKey('user#' + userId);
    if (existing) return progress(existing);
    const code = randomCode();
    const record = { key: 'user#' + userId, code, friends: 0, rewards: 0, createdAt: Date.now() };
    try {
      await ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            { Put: { TableName: REFERRAL_TABLE_NAME, Item: { key: 'code#' + code, userId }, ConditionExpression: 'attribute_not_exists(#k)', ExpressionAttributeNames: { '#k': 'key' } } },
            { Put: { TableName: REFERRAL_TABLE_NAME, Item: record, ConditionExpression: 'attribute_not_exists(#k)', ExpressionAttributeNames: { '#k': 'key' } } }
          ]
        })
      );
      return progress(record);
    } catch (err) {
      if (!isConditionFailure(err)) throw err; // 邀请码撞了或另一个请求刚生成过，重试
    }
  }
  throw new Error('Could not create an invite code');
}

function validCode(code) {
  return typeof code === 'string' && CODE.test(code) ? code : null;
}

// 访客登录合并后调用：friendUserId 是刚登录、之前没有人生的 Google 账号。失败只记日志，不影响登录
async function countFriend(friendUserId, code) {
  try {
    const owner = validCode(code) && (await getKey('code#' + code));
    if (!owner || owner.userId === friendUserId) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      const record = await getKey('user#' + owner.userId);
      if (!record) return;
      const items = [
        { Put: { TableName: REFERRAL_TABLE_NAME, Item: { key: 'friend#' + friendUserId, referrer: owner.userId, createdAt: Date.now() }, ConditionExpression: 'attribute_not_exists(#k)', ExpressionAttributeNames: { '#k': 'key' } } },
        {
          Update: {
            TableName: REFERRAL_TABLE_NAME,
            Key: { key: 'user#' + owner.userId },
            UpdateExpression: 'SET friends = :friends',
            ConditionExpression: 'friends = :old',
            ExpressionAttributeValues: { ':friends': (record.friends || 0) + 1, ':old': record.friends || 0 }
          }
        }
      ];
      try {
        await ddb.send(new TransactWriteCommand({ TransactItems: items }));
        return;
      } catch (err) {
        if (!isConditionFailure(err)) throw err;
        if (await getKey('friend#' + friendUserId)) return; // 已经算过
      }
    }
  } catch (err) {
    console.error(err);
  }
}

// 领取一次奖励：已领取次数 +1 和加节点在同一个事务里，重复点击不会多领
async function claimReward(userId) {
  if (isGuest(userId)) return failBody('AUTH_REQUIRED', 'Please sign in with Google.');
  const record = await getKey('user#' + userId);
  if (!record || claimableOf(record) < 1) {
    return Object.assign(record ? progress(record) : {}, failBody('NOTHING_TO_CLAIM', 'Invite 4 friends to claim ' + NODES_PER_REWARD + ' nodes.'));
  }
  const rewards = record.rewards || 0;
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: REFERRAL_TABLE_NAME,
              Key: { key: 'user#' + userId },
              UpdateExpression: 'SET rewards = :new',
              ConditionExpression: 'rewards = :old',
              ExpressionAttributeValues: { ':new': rewards + 1, ':old': rewards }
            }
          },
          {
            Update: {
              TableName: ENTITLEMENT_TABLE_NAME,
              Key: { userId, productId: 'account' },
              UpdateExpression: 'SET credits = if_not_exists(credits, :zero) + :n, updatedAt = :now',
              ExpressionAttributeValues: { ':zero': 0, ':n': NODES_PER_REWARD, ':now': Date.now() }
            }
          }
        ]
      })
    );
  } catch (err) {
    if (!isConditionFailure(err)) throw err;
    return Object.assign(progress(await getKey('user#' + userId)), { claimed: 0 }); // 另一个请求刚领过
  }
  return Object.assign(progress(Object.assign({}, record, { rewards: rewards + 1 })), { claimed: NODES_PER_REWARD });
}

module.exports = { getReferral, countFriend, claimReward, validCode };
