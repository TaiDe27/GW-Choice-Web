#!/bin/bash
# 打包 itch.io 精简版：itch/ 里的页面 + 网站共用的 markdown.js、fingerprint.js，输出到 ~/Downloads/gw-choice-itch.zip
# 用法：bash scripts/build-itch.sh（在 backend 目录运行）；上传到 itch.io 时 Kind of project 选 HTML
set -e
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${1:-$HOME/Downloads/gw-choice-itch.zip}"
TMP="$(mktemp -d)"
cp "$ROOT/itch/index.html" "$ROOT/itch/itch.js" "$ROOT/markdown.js" "$ROOT/fingerprint.js" "$TMP/"
rm -f "$OUT"
(cd "$TMP" && zip -q -X "$OUT" index.html itch.js markdown.js fingerprint.js)
rm -rf "$TMP"
echo "Built $OUT"
unzip -l "$OUT"
