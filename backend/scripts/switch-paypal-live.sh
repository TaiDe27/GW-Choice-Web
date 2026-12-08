#!/bin/bash
# 把 PayPal 从 Sandbox 切换到 Live：部署后端，换成 Live 的 Client ID、Secret 和 API 地址。
# 目前只卖一次性商品，不创建订阅计划（计划 ID 设为 none，订阅接口不可用）。Secret 输入时不显示，也不会写进任何文件。
# 用法：bash scripts/switch-paypal-live.sh（在 backend 目录运行）；之后把 Live Client ID 填进网站的 config.js
set -e
cd "$(dirname "$0")/.."
read -rp "PayPal Live Client ID: " PAYPAL_CLIENT_ID
read -rsp "PayPal Live Secret: " PAYPAL_CLIENT_SECRET
echo
if [ -z "$PAYPAL_CLIENT_ID" ] || [ -z "$PAYPAL_CLIENT_SECRET" ]; then
  echo "Client ID and Secret are both required." >&2
  exit 1
fi

# 先确认凭证能登录 Live，避免部署一组错的凭证
STATUS=$(curl -s -o /dev/null -w '%{http_code}' -u "$PAYPAL_CLIENT_ID:$PAYPAL_CLIENT_SECRET" -d grant_type=client_credentials https://api-m.paypal.com/v1/oauth2/token)
if [ "$STATUS" != "200" ]; then
  echo "PayPal Live login failed (HTTP $STATUS). Check the Client ID and Secret. Nothing was deployed." >&2
  exit 1
fi

sam build
sam deploy --stack-name gw-choice-web --region ap-southeast-2 --resolve-s3 \
  --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND --no-confirm-changeset \
  --parameter-overrides \
  PaypalClientId="$PAYPAL_CLIENT_ID" \
  PaypalClientSecret="$PAYPAL_CLIENT_SECRET" \
  PaypalApiBase=https://api-m.paypal.com \
  PaypalPlanWeekly=none \
  PaypalPlanMonthly=none \
  PaypalPlanYearly=none
echo "PayPal is now Live."
