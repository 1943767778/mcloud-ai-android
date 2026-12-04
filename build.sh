#!/usr/bin/env bash
# 云犀 AI —— mcloud-ai-proxy Android 客户端构建脚本
# 只用 JDK + aapt + d8 + zipalign + apksigner，无需 Gradle
set -euo pipefail
cd "$(dirname "$0")"

echo "==> [1/7] 准备依赖"
ANDROID_JAR="${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}"
if [ ! -f "$ANDROID_JAR" ]; then
  ANDROID_JAR="$PWD/android.jar"
  [ -f "$ANDROID_JAR" ] || curl -sL -o "$ANDROID_JAR" \
    https://repo1.maven.org/maven2/com/google/android/android/4.1.1.4/android-4.1.1.4.jar
fi
R8_JAR="${R8_JAR:-$PWD/tools/r8.jar}"
if [ ! -f "$R8_JAR" ]; then
  mkdir -p tools
  curl -sL -o "$R8_JAR" \
    https://dl.google.com/dl/android/maven2/com/android/tools/r8/8.2.47/r8-8.2.47.jar
fi
AAPT="${AAPT:-aapt}"
ZIPALIGN="${ZIPALIGN:-zipalign}"
APKSIGNER="${APKSIGNER:-apksigner}"

echo "    android.jar : $ANDROID_JAR"
echo "    r8.jar      : $R8_JAR"

echo "==> [2/7] 生成 debug 签名"
if [ ! -f debug.keystore ]; then
  keytool -genkeypair -keystore debug.keystore -alias mc \
    -keyalg RSA -keysize 2048 -validity 10000 -storetype JKS \
    -storepass android -keypass android \
    -dname "CN=Yunxi AI, OU=Dev, O=MCloud, L=NA, ST=NA, C=CN" >/dev/null 2>&1
fi

echo "==> [3/7] 编译 Java"
rm -rf classes classes.dex base.apk aligned.apk dist
mkdir -p classes dist
javac -source 8 -target 8 -Xlint:-options -nowarn \
  -classpath "$ANDROID_JAR" -d classes \
  src/com/mc/proxy/*.java

echo "==> [4/7] 生成 classes.dex"
rm -rf dexout && mkdir -p dexout
find classes -name '*.class' | sed 's/^/ /' > classes.list
java -cp "$R8_JAR" com.android.tools.r8.D8 \
  --min-api 21 --lib "$ANDROID_JAR" --output dexout @classes.list

echo "==> [5/7] 打包资源与 assets"
"$AAPT" package -f -M AndroidManifest.xml -I "$ANDROID_JAR" \
  -S res -A assets -F base.apk
cp dexout/classes.dex ./classes.dex
"$AAPT" add base.apk classes.dex >/dev/null

echo "==> [5b/7] 打包内嵌 Node.js 运行时（arm64-v8a）"
if [ -d lib/arm64-v8a ]; then
  find lib/arm64-v8a -type f -print0 | xargs -0 "$AAPT" add base.apk >/dev/null
  echo "    运行时文件数：$(find lib/arm64-v8a -type f | wc -l)"
else
  echo "    警告：未找到 lib/arm64-v8a，APK 将不含 Node 运行时"
fi

echo "==> [6/7] 对齐与签名"
"$ZIPALIGN" -f 4 base.apk aligned.apk
"$APKSIGNER" sign --ks debug.keystore \
  --ks-pass pass:android --key-pass pass:android \
  --out dist/MCloudAI.apk aligned.apk

echo "==> [7/7] 校验"
"$APKSIGNER" verify --verbose dist/MCloudAI.apk | head -20
ls -lh dist/MCloudAI.apk
echo "构建完成：dist/MCloudAI.apk"
