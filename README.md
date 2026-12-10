# GW: Choice — 网页版

这是「GW: Choice」人生选择叙事的网页版，前端用 GitHub Pages 托管，后端用 AWS Lambda（SAM 部署），用户身份用 Google 账号登录。

## 目录结构

```
/                    前端静态站点（GitHub Pages 根目录）
  index.html
  style.css
  app.js
  config.js          需要你手动填入真实的 API 地址与 Google Client ID
  CNAME              GitHub Pages 自定义域名配置文件

backend/             AWS SAM 后端
  template.yaml       SAM 模板（Lambda + API Gateway + DynamoDB）
  src/life/           stream.js 开局与下一节点的流式接口（start.js / next.js）/ archive.js 读取进度（人生状态只由服务器保存）
```

## 一、准备账号与密钥（这些只能你自己完成）

1. **GitHub**：在账号 `Taide27` 下新建一个**公开**仓库 `GW-Choice-Web`，把本目录内容推送上去。
2. **OpenRouter**：注册 OpenRouter 账号，申请一个 API Key，并确认要用的模型标识（当前为 `openai/gpt-chat-latest`）。
3. **Google OAuth**：去 [Google Cloud Console](https://console.cloud.google.com/apis/credentials) 创建一个 OAuth 2.0 客户端 ID：
   - 应用类型选"Web 应用"；
   - "已获授权的 JavaScript 来源"填 `https://gw.starseateam.com`；
   - 创建后拿到 **Client ID**（形如 `xxxx.apps.googleusercontent.com`）。
4. **AWS**：确保本地已安装并登录 [AWS CLI](https://docs.aws.amazon.com/cli/) 和 [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html)。

## 二、部署后端（AWS Lambda）

```bash
cd backend
sam build
sam deploy --guided
```

`sam deploy --guided` 过程中会询问几个参数，按提示填入：
- `OpenRouterApiKey`：你的 OpenRouter API Key（不会写进代码仓库，只存在 Lambda 环境变量里）
- `OpenRouterModel`：OpenRouter 上的模型标识（默认 `openai/gpt-chat-latest`）
- `GoogleClientId`：上一步拿到的 Google OAuth Client ID
- `AllowedOrigin`：保持默认 `https://gw.starseateam.com` 即可

部署完成后，终端会打印一个 `ApiUrl` 输出值（形如 `https://abc123.execute-api.ap-southeast-2.amazonaws.com`），记下它。

## 三、配置前端

打开仓库根目录的 `config.js`，把里面的两个占位值替换成真实值：

```js
window.APP_CONFIG = {
  API_BASE_URL: '刚才部署后拿到的 ApiUrl',
  GOOGLE_CLIENT_ID: '刚才在 Google Cloud 拿到的 Client ID'
};
```

提交并推送这个改动。

## 四、开启 GitHub Pages + 绑定自定义域名

1. 仓库 Settings → Pages → Source 选 `Deploy from a branch`，分支选 `main`，目录选 `/ (root)`；
2. Custom domain 填 `gw.starseateam.com`（会自动读取仓库里的 `CNAME` 文件），保存；
3. 勾选 "Enforce HTTPS"（证书签发可能需要等几分钟到几十分钟）。

## 五、在 Dynadot 配置 DNS

登录 Dynadot，进入 `starseateam.com` 的 DNS 设置，新增一条记录：

| 类型  | 主机记录 | 值                  |
|-------|---------|---------------------|
| CNAME | gw      | `taide27.github.io` |

等 DNS 生效（通常几分钟到几小时），访问 `https://gw.starseateam.com` 即可看到网页。

## 六、验证

1. 打开网页，点击 Google 登录按钮完成授权；
2. 首次进入会显示"继续"按钮，点击后生成人生第 1 个节点；
3. 选择 A/B 后应正常生成下一个节点，刷新页面重新登录同一 Google 账号应能读取到存档续上进度。

## 后续维护提示

- `OpenRouterApiKey`、`GoogleClientId` 等敏感参数只存在于 SAM 部署参数 / Lambda 环境变量里，不会出现在前端代码或 Git 历史中。
- 生成规则是 `backend/src/life/engine.js` 里的 `FIRST_PROMPT`（作为对话的第一条消息原文发送），模型参数是同文件的 `NODE_PARAMS`，每次生成节点都会传；改完重新 `sam build && sam deploy`。
- 每次生成都发送完整对话（提示词、每个节点原文、用户的选择 A/B）；在第 26 个节点做选择时让模型写一份摘要，之后只发提示词、摘要和最近的节点。
- 开局和下一节点走流式接口（Lambda Function URL，部署输出 `LifeStreamUrl`，填进 `config.js` 的 `LIFE_STREAM_URL`），文字边生成边显示，不受 API Gateway 30 秒上限限制。
- 模型返回的文本原样按 Markdown 渲染展示。所有账号都额外加一条要求全英文的 system 消息。
- 预存人生：`backend/scripts/presets.js` 生成 20 个起点、每个起点的 A/B 走到第 4 个节点（共 300 个节点）并上传到 PresetTable。未付费用户和访客开局随机抽一个起点，免费的 3 次选择直接返回预存内容（约 2.5 秒分段推完）；付费用户（买过节点或领过邀请奖励）开局走 AI。第 4 个节点做选择起扣节点、由 AI 接着生成。
