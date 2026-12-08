#!/bin/bash
# 检查 PayPal Live 凭证有哪些权限（只读：取 access token，列出和订单 / 订阅相关的权限）。Secret 输入时不显示
# 用法：bash scripts/check-paypal-live.sh（在 backend 目录运行）
set -e
read -rp "PayPal Live Client ID: " ID
read -rsp "PayPal Live Secret: " SECRET
echo
RES=$(curl -s -u "$ID:$SECRET" -d grant_type=client_credentials https://api-m.paypal.com/v1/oauth2/token)
unset SECRET
echo "$RES" | python3 -c '
import json, sys
d = json.load(sys.stdin)
if "access_token" not in d:
    print("Login failed:", d.get("error_description") or d)
    sys.exit(1)
scopes = d.get("scope", "").split()
def has(word): return any(word in s for s in scopes)
print("Login OK. App ID:", d.get("app_id"))
print("One-time payments (checkout orders):", "yes" if has("payments") or has("checkout") else "NO")
print("Subscriptions (billing):           ", "yes" if has("billing") or has("subscription") else "NO")
print("Products catalog:                   ", "yes" if has("catalog") else "NO")
print("Relevant scopes:")
for s in scopes:
    if any(w in s for w in ("billing", "subscription", "catalog", "payments", "checkout")):
        print("  " + s)
'
