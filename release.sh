#!/usr/bin/env bash
# ================================================================
# 云犀网关 · 一键发布脚本
# 每次改完代码后跑这个脚本，自动完成：
#   1) 构建并签名 APK
#   2) 把真实 APK 体积与 SHA-256 写回 version.json（供客户端校验下载完整性）
#   3) 复制 APK 到 /workspace 交付目录
#   4) 提交并推送源码到 GitHub
#   5) 把 APK 上传到对应版本的 Release（覆盖同名资产）
#
# 用法：
#   ./release.sh                       # 用 AndroidManifest 里的版本号发 Release
#   GH_TOKEN=xxx ./release.sh          # 显式传入 token（或用环境变量）
#   ./release.sh 2.2.0 "修复说明"      # 指定版本号与 changelog
# ================================================================
set -euo pipefail
cd "$(dirname "$0")"

REPO="1943767778/mcloud-ai-android"
TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"
if [ -z "$TOKEN" ]; then
  echo "✗ 未设置 GH_TOKEN，请 export GH_TOKEN=... 后再跑"; exit 1
fi
export GH_TOKEN="$TOKEN"

# ---------- 版本号：从 AndroidManifest 读取（唯一真相源） ----------
VER=$(grep -oE 'android:versionName="[^"]+"' AndroidManifest.xml | head -1 | sed 's/.*="//;s/"//')
CODE=$(grep -oE 'android:versionCode="[^"]+"' AndroidManifest.xml | head -1 | sed 's/.*="//;s/"//')
TAG="v${VER}"
CHANGELOG="${2:-}"
echo "==> 版本 $TAG (code $CODE)"

# ---------- 1. 构建 ----------
echo "==> [1/5] 构建 APK"
bash build.sh >/tmp/mcloud-build.log 2>&1 || { tail -30 /tmp/mcloud-build.log; exit 1; }
tail -3 /tmp/mcloud-build.log
APK="dist/MCloudAI.apk"
[ -f "$APK" ] || { echo "✗ APK 未生成"; exit 1; }

# ---------- 2. 更新 version.json 的真实体积与 SHA-256 ----------
echo "==> [2/5] 更新 version.json"
SIZE=$(stat -c %s "$APK")
SHA=$(sha256sum "$APK" | awk '{print $1}')
python3.11 - "$CODE" "$VER" "$SIZE" "$SHA" "$CHANGELOG" <<'PY'
import json, sys, datetime
from pathlib import Path
code, ver, size, sha, changelog = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4], sys.argv[5]
p = Path('version.json')
d = json.loads(p.read_text(encoding='utf-8')) if p.exists() else {}
d['versionCode'] = int(code)
d['versionName'] = ver
d['apkSize'] = size
d['sha256'] = sha.lower()
if changelog:
    d['changelog'] = changelog
d['apkUrl'] = "https://github.com/1943767778/mcloud-ai-android/releases/latest/download/MCloudAI.apk"
d['publishedAt'] = datetime.date.today().isoformat()
p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(f"    apkSize={size} sha256={sha[:16]}… changelog={'更新' if changelog else '保留'}")
PY

# ---------- 3. 交付副本 ----------
echo "==> [3/5] 复制到 /workspace"
cp "$APK" /workspace/MCloudAI.apk

# ---------- 4. 推送源码 ----------
echo "==> [4/5] 推送源码"
git remote set-url origin "https://x-access-token:${TOKEN}@github.com/${REPO}.git" 2>/dev/null || \
  git remote add origin "https://x-access-token:${TOKEN}@github.com/${REPO}.git"
git add -A
if ! git diff --cached --quiet; then
  git commit -q -m "release: $TAG ($CHANGELOG)"
fi
git push -q origin "$(git rev-parse --abbrev-ref HEAD)"

# ---------- 5. 上传 Release ----------
echo "==> [5/5] 发布 Release $TAG"
if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  gh release upload "$TAG" "$APK" --repo "$REPO" --clobber >/dev/null
  echo "    已更新已有 Release $TAG 的 APK"
else
  gh release create "$TAG" "$APK" --repo "$REPO" --title "云犀网关 $TAG" \
    --notes "${CHANGELOG:-见 version.json}" >/dev/null
  echo "    已创建新 Release $TAG"
fi

echo "==> ✓ 完成：$TAG 已构建、推送并上传到 Release"
echo "    APK: /workspace/MCloudAI.apk"
echo "    仓库: https://github.com/${REPO}"
