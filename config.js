/* 部署前需要填入真实的 API 地址和 Google OAuth 客户端 ID。
   这两项是公开信息（会暴露在前端代码里是正常的，真正的密钥都只放在 Lambda 环境变量里，不会出现在这个文件）。 */
window.APP_CONFIG = {
  API_BASE_URL: 'https://rlxhfrduag.execute-api.ap-southeast-2.amazonaws.com',
  LIFE_STREAM_URL: 'https://t6cyhqnfma46p3qb5whwzvcnxa0xytoe.lambda-url.ap-southeast-2.on.aws', // 开局 / 下一节点的流式接口（部署输出 LifeStreamUrl，去掉末尾的 /）
  GOOGLE_CLIENT_ID: '916572517697-6avvtcl5p439o2vui3nqu1mog8hpb46k.apps.googleusercontent.com',
  GA_MEASUREMENT_ID: 'G-3348DGW3VL', // Google Analytics 4 的 Measurement ID（G-XXXXXXXXXX，公开信息）；留空则不加载统计
  APPLE_CLIENT_ID: 'com.starseateam.gw.web', // Sign in with Apple 的 Services ID（公开信息）
  PAYPAL_CLIENT_ID: 'BAAgxf74MCnNwMtMggmXmRD6BMO4ws3kqMc5PQgpqkDcdLLT0Y36lnaVJHho25b6jJ-A3xFmYa6aOvTzh4' // 待 PayPal 账号就绪后填入 Sandbox/Live 的 Client ID（公开信息，可放前端）
};
