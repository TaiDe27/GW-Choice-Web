#!/bin/bash
# 设置或更换用户意见用的 GitHub token（输入时不显示），其他部署参数保持当前值。
# 用法：bash scripts/set-feedback-token.sh
set -e
cd "$(dirname "$0")/.."
read -rsp "GitHub token: " GH_TOKEN
echo
if [ -z "$GH_TOKEN" ]; then
  echo "No token entered." >&2
  exit 1
fi
sam build
sam deploy --stack-name gw-choice-web --region ap-southeast-2 --resolve-s3 \
  --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND --no-confirm-changeset \
  --parameter-overrides GithubFeedbackToken="$GH_TOKEN"
