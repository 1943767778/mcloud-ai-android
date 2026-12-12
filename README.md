# 移动网关（MOBILE AI Gateway · Android 版）· v2.7.0

把 [lzp665/mcloud-ai-proxy](https://github.com/lzp665/mcloud-ai-proxy) **整个代理服务**装进 APK：**不需要 Termux、不需要 root**，点一下按钮就在手机里跑起 `server.mjs`，所有原本要在终端敲的操作都变成可视化界面。

- **APK**：`dist/MCloudAI.apk`（34 MB，debug 签名，仅 arm64-v8a）
- **内置运行时**：Node.js 26.13.1 + 全部依赖库，随 APK 一起安装
- **内置脚本**：`server.mjs`、`app-label.mjs`、`config.example.json` 原样打包
- **UI**：控制台 / 终端 / 配置 / 日志 / 用量 / 模型源 / 分区 七个页面，深色浅色双主题

## v2.7.0 新增（移动网关）

| 项目 | 说明 |
| --- | --- |
| **更名移动网关** | 应用名、界面标题、通知、仓库描述统一为「移动网关 / MOBILE AI GATEWAY」。 |
| **移除内置聊天** | 删除内置对话界面（聊天 tab / 会话 / 消息编辑），聚焦网关本身；`server.mjs` 的 `/v1/chat/completions` API 不受影响。 |
| **手机直连免费池** | 「模型源」页新增 Kilo / LLM7 / OVHcloud / BlockRun / OpenCode Zen / Pollinations 六个免登录免费池，均手机直连、无需电脑。 |
| **免费池测速** | 每个免费池可一键探测延迟与可用模型数（经本地网关代理，规避跨域），按延迟着色。 |
| **模型勾选暴露** | 模型列表支持勾选，控制哪些模型出现在 `/v1/models`，保存后重启代理生效。 |
| **模型分区** | 新增「分区」页：把多个模型归为一组，对外暴露 `g1/auto`（自动轮换）与 `g1/模型名` 虚拟模型。 |
| **下载完整性校验** | 发布时写入 SHA-256 与真实体积，下载后三重校验（大小 + ZIP 魔数 + SHA-256），损坏包自动删除。 |

## v2.1 新增与修复

| 项目 | 说明 |
| --- | --- |
| **模型列表独立通道** | 模型列表改为**原生 HTTP 直连上游** `config/get` 拉取，不再依赖本地代理进程；代理没启动也能看模型、切模型。 |
| **默认模型可切换** | 聊天页顶部模型变成可点击按钮 → 弹出模型列表 → 点选即写入默认模型。区分「可用 / 需开通」。 |
| **会话列表与历史持久化** | 聊天页新增「对话」抽屉：新建 / 切换 / 重命名 / 删除；消息历史写入本地 `sessions.json`，杀进程、重启不丢。 |
| **消息编辑 / 删除** | 每条消息带「复制 / 编辑 / 删除」。编辑提供**普通保存**与**编辑并重发**两种模式；重发会舍弃该消息之后的回复，用新内容重新提问。 |
| **userId 缺失修复** | 抓取令牌时保留 `userDomainId` 并写入 `userId`（旧版丢弃了它，导致日志里 `userId ❌ 未配置`）。用 Java 直连 `user-njs` 换 userId，绕开 Node `fetch` 在 Android 上的失败。 |
| **userId 持久化（本次）** | userId 独立存进 SharedPreferences，与 config.json 解耦。读配置、写配置、启动代理三处自动兜底恢复——重进 App、保存表单、改主题、恢复默认都不会再冲掉 userId，也不再需要手动补全。抓到令牌后后台每 12 秒自动重试补全，成功即停。 |
| **令牌配置二选一弹窗（本次）** | 令牌管理改成「配置令牌」按钮 → 弹窗二选一：网页登录抓取（推荐）/ 手动粘贴，交互更清晰。 |
| **Node fetch 证书报错修复（本次）** | 启动 Node 时设 `NODE_TLS_REJECT_UNAUTHORIZED=0`，消除日志里 `self-signed certificate in certificate chain` 的 `fetch failed`。 |
| **app-label.mjs 缺失修复** | 补打包 `app-label.mjs`，消除日志里 `Cannot find module './app-label.mjs'` 报错。 |

## v2.1 自动更新

配置页底部「自动更新」分组：

1. **检查更新**：读取仓库根目录 `version.json`，与本地版本号比较，有新版本则显示更新说明并提供下载。
2. **多代理 + 自动测速**：内置 6 个节点（gh-proxy.com / ghproxy.cn / gh-proxy.net / ghproxy.xyz / proxy.ghproxy.cn / 直连），并发测速后按延迟排序，自动选最优节点；检查更新时若最优节点失败会依次回退其它节点。
3. **代理拼接**：节点前缀 + 完整 GitHub 链接，例如 `https://gh-proxy.com/https://raw.githubusercontent.com/1943767778/mcloud-ai-android/main/version.json`。
4. **下载与安装**：走最优节点把 APK 下到 app 私有目录，通过内置 FileProvider 调起系统安装器。

仓库地址：[https://github.com/1943767778/mcloud-ai-android](https://github.com/1943767778/mcloud-ai-android)

### 发布流程（每次改完代码务必执行）

**一律用 `release.sh` 一键发布**，避免漏传最新版：

```bash
GH_TOKEN=你的token ./release.sh
# 或指定版本号与说明：
GH_TOKEN=你的token ./release.sh 2.6.1 "本次修复说明"
```

它会自动完成 5 步：① 构建签名 APK → ② 把真实体积与 **SHA-256** 写回 `version.json` → ③ 复制到 `/workspace/MCloudAI.apk` → ④ 提交推送源码 → ⑤ 上传 APK 到对应 Release（已存在则覆盖同名资产）。

版本号以 **`AndroidManifest.xml` 的 `versionCode`/`versionName` 为唯一真相源**；发布前递增它并同步 `BuildConfig.java` 即可——应用内显示与更新判断都从安装包实时读取（`PackageManager`），无需手改 UI。`version.json` 的 `apkUrl` 固定指向 `releases/latest/download/MCloudAI.apk`。

**下载完整性校验**：`version.json` 里的 `apkSize` 与 `sha256` 由发布脚本自动计算。客户端下载后会做三重校验——大小吻合、ZIP 魔数 `PK`、SHA-256 一致；任一不符即删除坏包并报错，不再提示安装。这能挡住代理返回错误页被误当成 APK 的情况。

## 它替你做了哪些终端操作

| 原本在 Termux 里做 | 现在在 App 里 |
| --- | --- |
| `bash start.sh` 启动代理 | 控制台「启动代理」大按钮 |
| `Ctrl+C` / 杀进程 | 「停止代理」「重启」按钮 |
| 保持后台运行 | 「后台常驻」→ 前台服务 + 通知栏 |
| `curl /health` 看状态 | 顶栏状态灯 +「健康检查」按钮 |
| `curl /v1/models` 看模型 | 「模型列表」按钮（独立通道，无需启代理） |
| 切换账号默认模型 | 聊天页顶部模型按钮 → 点选 |
| 编辑 `config.json` | 配置页表单 + 原始 JSON 编辑 |
| 粘贴 Basic 令牌 | 令牌页手动写入 / 网页登录自动抓 |
| 盯终端输出 | 日志页实时滚动 + 预览 |
| `node --version` / `ps` / `netstat` | 终端页可视化命令按钮 + 自定义命令输入 |

## 核心实现

1. **Node 运行时内嵌**：Termux 的 node aarch64 二进制及其依赖（icu / openssl / c-ares / sqlite / ffi / zlib / libc++）放进 `lib/arm64-v8a/`，Android 安装时解压为可执行文件。
2. **原生进程管理**：`Core.java` 用 `ProcessBuilder` 启动 `libnode.so server.mjs`，工作目录为 app 的 `files/proxy`，`config.json` 与脚本同目录（与上游 `__dirname` 逻辑一致）。stdout/stderr 双线程捕获，保留最近 2000 行。
3. **前台服务**：`ProxyService` 用 `NotificationChannel`（反射兼容 API 21）常驻，通知栏可直接停止。
4. **令牌抓取**：`TokenActivity` 复用 TokenCatcher 的注入脚本，加载云盘网页版登录页，hook `JSON.parse` / `fetch` / `XHR` 抓到 token 后直接写回 `config.json`。
5. **独立 HTTP 通道**：`Core.fetchModelsDirect()` / `resolveUserIdDirect()` 用 `HttpURLConnection` 直连上游（带上 Basic、x-yun-* 头），绕开「必须先启代理」和「Node fetch 在 Android 上失败」两个问题。
6. **会话持久化**：`Core.sessionAction()` 读写 app 私有目录的 `sessions.json`，支持 list/new/open/save/rename/delete，原生层保证并发安全。
7. **UI**：本地 WebView + HTML/CSS/JS，原生桥负责进程、配置、日志、shell、HTTP、模型、会话与流式对话。

## 使用

1. 安装 APK（debug 签名，需允许「未知来源」）。**仅支持 arm64-v8a**（2017 年后的绝大多数手机）。
2. 打开 → 控制台 →「启动代理」。看到顶栏「运行中 · 已连接」即可。
3. 配置令牌：点「打开云盘网页登录抓令牌」，登录一次即自动写回；或在配置页粘贴 `Basic …` 整串。
4. 若 API Key / 端口等非默认，到「配置」页修改后重启代理。
5. 想让代理在锁屏/切后台后继续跑，点「后台常驻」。

客户端地址：`http://127.0.0.1:8787/v1`（端口可在配置里改）。

## 构建

```bash
# 依赖：JDK、aapt、apksigner、zipalign、r8（tools/r8.jar 已内置）
bash build.sh
```

脚本会编译 Java → D8 → aapt 打包（含 assets 与 `lib/arm64-v8a`）→ zipalign → apksigner 签名 → 校验。

若要重新抓取 Node 运行时，包来自 Termux 清华镜像：`nodejs`、`libicu`、`openssl`、`libsqlite`、`c-ares`、`libffi`、`zlib`、`libc++` 的 aarch64 deb，解包后按 SONAME 重命名放入 `lib/arm64-v8a/`。

## 预览 UI

浏览器打开 `preview/index.html`，内置假桥可体验控制台、终端、配置、日志、聊天全部交互，无需真机。

## 限制与说明

- 仅 arm64-v8a；32 位 armv7 设备不支持（体积原因未打包第二套运行时）。
- debug 签名，仅供个人自用。
- 首次启动会把 `server.mjs` 和配置模板解压到 app 私有目录，不读外部存储。
- `/setup` 仅允许回环地址访问；网页登录会顶掉 App 侧旧令牌属正常现象。
- 本项目通过非公开接口访问上游，请自行评估账号风险。
