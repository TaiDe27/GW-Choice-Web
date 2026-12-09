// backend/src/life/apple.js
// 登录换会话：Sign in with Apple（网页弹窗方式）：校验 Apple 签发的 identity token（RS256 JWT，用 Apple 公开的 JWKS 验签），
// 然后签发我们自己的 30 天会话 token。不需要 Apple 私钥
const crypto = require('crypto');
const { failBody, readBody, signSession, verifyGoogleToken } = require('./common');

const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_KEYS_URL = 'https://appleid.apple.com/auth/keys';
const APPLE_CLIENT_ID = process.env.APPLE_CLIENT_ID;
const KEYS_TTL_MS = 3600 * 1000;

let cachedKeys = null;
let cachedAt = 0;

async function appleKeys(refresh) {
  if (refresh || !cachedKeys || Date.now() - cachedAt > KEYS_TTL_MS) {
    const res = await fetch(APPLE_KEYS_URL, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error('Could not load Apple keys (HTTP ' + res.status + ')');
    cachedKeys = (await res.json()).keys || [];
    cachedAt = Date.now();
  }
  return cachedKeys;
}

// 返回 Apple 账号的 sub；签名、签发方、受众（我们的 Services ID）或有效期不对时返回 null
async function verifyAppleToken(token) {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 3 || !APPLE_CLIENT_ID) return null;
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  } catch (err) {
    return null;
  }
  if (header.alg !== 'RS256') return null;
  // Apple 轮换密钥时本地缓存可能过期，找不到 kid 就重新拉一次
  const jwk = (await appleKeys()).find(k => k.kid === header.kid) || (await appleKeys(true)).find(k => k.kid === header.kid);
  if (!jwk) return null;
  const valid = crypto.verify(
    'RSA-SHA256',
    Buffer.from(parts[0] + '.' + parts[1]),
    crypto.createPublicKey({ key: jwk, format: 'jwk' }),
    Buffer.from(parts[2], 'base64url')
  );
  if (!valid || payload.iss !== APPLE_ISSUER || payload.aud !== APPLE_CLIENT_ID || !payload.sub) return null;
  if (!payload.exp || payload.exp * 1000 < Date.now()) return null;
  return payload.sub;
}

async function signInWithApple(apiEvent) {
  const sub = await verifyAppleToken(readBody(apiEvent).idToken);
  if (!sub) return failBody('AUTH_REQUIRED', 'Apple sign-in failed. Please try again.');
  return Object.assign({ ok: true }, await signSession('apple:' + sub));
}

// Google 登录同样换成 30 天会话：Google 的 ID token 1 小时就过期，而且服务器清空会话时 Google 登录也要一起失效
async function signInWithGoogle(apiEvent) {
  const sub = await verifyGoogleToken(readBody(apiEvent).idToken);
  if (!sub) return failBody('AUTH_REQUIRED', 'Google sign-in failed. Please try again.');
  return Object.assign({ ok: true }, await signSession(sub));
}

module.exports = { verifyAppleToken, signInWithApple, signInWithGoogle };
