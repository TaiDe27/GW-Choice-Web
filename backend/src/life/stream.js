// backend/src/life/stream.js
// 开局 / 下一节点的流式接口（Lambda Function URL）：模型边生成边把文字推给浏览器，没有 API Gateway 的 30 秒上限。
// 返回内容是逐行 JSON：{ delta } 是新生成的文字，最后一行是和普通接口相同的结果
const { failBody, runForUser } = require('./common');
const { startLife } = require('./start');
const { nextNode } = require('./next');

const ROUTES = { '/start': startLife, '/next': nextNode };

exports.handler = awslambda.streamifyResponse(async (apiEvent, responseStream) => {
  const out = awslambda.HttpResponseStream.from(responseStream, {
    statusCode: 200,
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' }
  });
  const send = data => out.write(JSON.stringify(data) + '\n');

  const route = ROUTES[apiEvent.rawPath];
  const result = route
    ? await runForUser(apiEvent, (userId, event) => route(userId, event, delta => send({ delta })))
    : failBody('NOT_FOUND', 'Unknown route: ' + apiEvent.rawPath);
  send(result);
  out.end();
});
