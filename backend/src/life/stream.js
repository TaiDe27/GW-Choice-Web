// backend/src/life/stream.js
// 开局 / 下一节点的流式接口（Lambda Function URL）：模型边生成边把文字推给浏览器，没有 API Gateway 的 30 秒上限。
// 返回内容是逐行 JSON：{ delta } 是新生成的文字，最后一行是和普通接口相同的结果。
// /trial 和不带登录的 /start 是访客试玩；其余接口要求 Google 登录或访客 token
const { failBody, runForUser } = require('./common');
const { startLife } = require('./start');
const { nextNode } = require('./next');
const { checkTrial, startGuest, claimGuest } = require('./guest');
const { getReferral, claimReward } = require('./referral');
const { signInWithApple, signInWithGoogle } = require('./apple');

const ROUTES = { '/start': startLife, '/next': nextNode, '/claim': claimGuest, '/referral': getReferral, '/referral/claim': claimReward };

// 不需要登录的接口，出错时同样转成错误结果
async function runOpen(handler) {
  try {
    return await handler();
  } catch (err) {
    console.error(err);
    return failBody('SERVER_ERROR', err.message);
  }
}

exports.handler = awslambda.streamifyResponse(async (apiEvent, responseStream) => {
  const out = awslambda.HttpResponseStream.from(responseStream, {
    statusCode: 200,
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' }
  });
  const send = data => out.write(JSON.stringify(data) + '\n');
  const onDelta = delta => send({ delta });
  const path = apiEvent.rawPath;
  const headers = apiEvent.headers || {};
  const signedIn = !!(headers.authorization || headers.Authorization);

  let result;
  if (path === '/trial') {
    result = await runOpen(() => checkTrial(apiEvent));
  } else if (path === '/auth/apple') {
    result = await runOpen(() => signInWithApple(apiEvent));
  } else if (path === '/auth/google') {
    result = await runOpen(() => signInWithGoogle(apiEvent));
  } else if (path === '/start' && !signedIn) {
    result = await runOpen(() => startGuest(apiEvent, onDelta));
  } else if (ROUTES[path]) {
    result = await runForUser(apiEvent, (userId, event) => ROUTES[path](userId, event, onDelta));
  } else {
    result = failBody('NOT_FOUND', 'Unknown route: ' + path);
  }
  send(result);
  out.end();
});
