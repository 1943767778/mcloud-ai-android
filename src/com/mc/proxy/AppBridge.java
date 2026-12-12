package com.mc.proxy;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 所有 JS 可调用的原生能力：代理控制、配置、日志、终端、HTTP、聊天。 */
public class AppBridge {

    private final Activity activity;
    private final WebView web;
    private final ExecutorService pool = Executors.newCachedThreadPool();

    public AppBridge(Activity a, WebView w) {
        activity = a;
        web = w;
        Core.init(a);
        UpdateManager.init(a);
        // 启动时静默清理已用过的更新包（当前已是最新 / 老版本包）
        pool.execute(new Runnable() {
            public void run() { UpdateManager.cleanupObsoleteApks(); }
        });
        UpdateManager.setEmitter(new UpdateManager.Emitter() {
            public void emit(String cb, String payload) {
                final String c = quote(cb), p = quote(payload);
                web.post(new Runnable() {
                    public void run() {
                        web.evaluateJavascript("window.__native && window.__native(" + c + "," + p + ");", null);
                    }
                });
            }
        });
    }

    /* ---------- 基础 ---------- */

    @JavascriptInterface
    public String getVersion() { return UpdateManager.appVersionName(); }

    @JavascriptInterface
    public String getRuntimeInfo() {
        JSONObject o = new JSONObject();
        try {
            o.put("abi", android.os.Build.CPU_ABI);
            o.put("sdk", android.os.Build.VERSION.SDK_INT);
            o.put("libDir", Core.nativeLibDir());
            o.put("workDir", Core.dir().getAbsolutePath());
            o.put("arch", System.getProperty("os.arch", ""));
        } catch (Exception ignored) {}
        return o.toString();
    }

    @JavascriptInterface
    public void copy(final String text) {
        try {
            ClipboardManager cm = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("移动网关", text == null ? "" : text));
            web.post(new Runnable() {
                public void run() { Toast.makeText(activity, "已复制", Toast.LENGTH_SHORT).show(); }
            });
        } catch (Exception ignored) {}
    }

    /** 设备在当前 Wi-Fi 下的局域网 IP，用于生成局域网访问链接。 */
    @JavascriptInterface
    public String getLanIp() { return Core.lanIp(); }

    /* ---------- 配置 ---------- */

    @JavascriptInterface
    public String getConfig() { return Core.config().toString(); }

    @JavascriptInterface
    public boolean saveConfig(String json) {
        try {
            boolean ok = Core.saveConfig(new JSONObject(json));
            if (ok && Core.isRunning()) Core.restart();
            return ok;
        } catch (Exception e) { return false; }
    }

    /** 保存配置并可指定下一次「测试此通道」要用的 model（全渠道池精确路由用）。 */
    @JavascriptInterface
    public boolean saveConfig(String json, String testModelId) {
        Core.pendingTestModel = (testModelId == null) ? "" : testModelId.trim();
        return saveConfig(json);
    }

    @JavascriptInterface
    public boolean resetConfig() {
        try {
            InputStream is = activity.getAssets().open("config.example.json");
            BufferedReader br = new BufferedReader(new InputStreamReader(is, "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line).append('\n');
            br.close();
            boolean ok = Core.saveConfig(new JSONObject(sb.toString()));
            if (ok && Core.isRunning()) Core.restart();
            return ok;
        } catch (Exception e) { return false; }
    }

    @JavascriptInterface
    public boolean writeToken(String raw) {
        boolean ok = Core.writeToken(raw);
        if (ok) {
            // 【回退 v2.6.1】只靠轮询"缺 userId 时补一次"，不再写令牌后立即校正（那是无限重启源之一）
            Core.scheduleUserIdAutoFill();
        }
        if (ok && Core.isRunning()) Core.restart();
        return ok;
    }

    @JavascriptInterface
    public void openTokenLogin() {
        activity.startActivity(new Intent(activity, TokenActivity.class));
    }

    /** 原生通道补全 userId（Node fetch 在 Android 上失败时的兜底） */
    @JavascriptInterface
    public String resolveUserId() { return Core.resolveUserIdDirect(); }

    /** 独立通道拉取模型列表，不依赖代理是否启动。异步，通过 __native 回调。 */
    @JavascriptInterface
    public void fetchModelsDirect(final String cb) {
        pool.execute(new Runnable() {
            public void run() {
                try { emit(cb, new JSONObject(Core.fetchModelsDirect())); }
                catch (Exception e) { emit(cb, obj("ok", "false", "message", String.valueOf(e.getMessage()))); }
            }
        });
    }

    /* ---------- 代理进程 ---------- */

    @JavascriptInterface
    public String startProxy() { return Core.start(); }

    @JavascriptInterface
    public void stopProxy() { Core.stop(); }

    @JavascriptInterface
    public String restartProxy() { Core.stop(); return Core.start(); }

    @JavascriptInterface
    public void startService() { ProxyService.start(activity); }

    @JavascriptInterface
    public void stopService() { ProxyService.stop(activity); }

    @JavascriptInterface
    public String status() {
        JSONObject o = new JSONObject();
        try {
            o.put("running", Core.isRunning());
            o.put("uptime", Core.uptime());
            JSONObject c = Core.config();
            o.put("host", c.optString("host", "127.0.0.1"));
            o.put("lanEnabled", "0.0.0.0".equals(c.optString("host", "127.0.0.1")));
            o.put("port", c.optInt("port", 8787));
            o.put("model", c.optString("model", ""));
            o.put("configured", !c.optString("authorization", "").isEmpty());
            o.put("userIdConfigured", !c.optString("userId", "").isEmpty());
            o.put("account", c.optString("account", ""));
            o.put("expiry", Core.tokenExpiry());
            o.put("logCount", Core.logSize());
        } catch (Exception ignored) {}
        return o.toString();
    }

    /* ---------- 自动更新 ---------- */

    @JavascriptInterface
    public void checkUpdate(final String cb) {
        pool.execute(new Runnable() {
            public void run() { emitRaw(cb, UpdateManager.checkUpdateAuto()); }
        });
    }

    @JavascriptInterface
    public void benchmarkProxies(final String cb) {
        pool.execute(new Runnable() {
            public void run() { emitRaw(cb, UpdateManager.benchmark()); }
        });
    }

    @JavascriptInterface
    public String getBestProxy() { return UpdateManager.getBestProxy(); }

    @JavascriptInterface
    public String proxyList() { return UpdateManager.proxyList(); }

    @JavascriptInterface
    public void setProxy(final String prefix) { UpdateManager.setProxy(prefix); }

    @JavascriptInterface
    public void setCustomProxy(final String prefix) { UpdateManager.setCustomProxy(prefix); }

    @JavascriptInterface
    public void autoSelectProxy(final String cb) {
        pool.execute(new Runnable() {
            public void run() { emitRaw(cb, UpdateManager.benchmark()); }
        });
    }

    @JavascriptInterface
    public String cleanupApks() { return UpdateManager.cleanupObsoleteApks(); }

    @JavascriptInterface
    public String packageInfo() { return UpdateManager.packageInfo(); }

    @JavascriptInterface
    public void downloadUpdate(final String apkUrl, final String cb, final long expectedSize, final String expectedSha) {
        pool.execute(new Runnable() {
            public void run() {
                String path = UpdateManager.downloadApk(apkUrl, cb, expectedSize, expectedSha);
                JSONObject done = new JSONObject();
                try {
                    done.put("type", "done");
                    done.put("path", path);
                    done.put("ok", path != null && !path.startsWith("error:"));
                } catch (Exception ignored) {}
                emit(cb, done);
            }
        });
    }

    @JavascriptInterface
    public boolean installApk() {
        try {
            File f = UpdateManager.latestInstallableApk();
            if (f == null || !f.exists()) return false;
            Uri uri = ApkFileProvider.uriFor(f);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
            return true;
        } catch (Exception e) {
            Core.log("[update] 安装失败: " + e.getMessage());
            return false;
        }
    }

    /* ---------- 日志 ---------- */

    @JavascriptInterface
    public String logs(int from) {
        JSONArray a = new JSONArray();
        List<String> lines = Core.logsFrom(from);
        for (String s : lines) a.put(s);
        JSONObject o = new JSONObject();
        try {
            o.put("lines", a);
            o.put("next", Core.logSize());
        } catch (Exception ignored) {}
        return o.toString();
    }

    @JavascriptInterface
    public void clearLogs() { Core.clearLogs(); }

    /* ---------- 终端 ---------- */

    @JavascriptInterface
    public String exec(String cmd) { return Core.exec(cmd); }

    @JavascriptInterface
    public String nodeVersion() {
        return Core.exec(Core.nativeLibDir() + "/libnode.so --version").trim();
    }

    /* ---------- HTTP ---------- */

    @JavascriptInterface
    public void request(final String method, final String path, final String body, final String cb) {
        pool.execute(new Runnable() {
            public void run() {
                HttpURLConnection c = null;
                try {
                    JSONObject cfg = Core.config();
                    // 本地调用一律走回环 127.0.0.1：即使开了局域网绑定 0.0.0.0，回环永远可连。
                    // 并在发请求前等端口真正就绪，消除「测速时无法连接 127.0.0.1」的竞态。
                    if ((path.indexOf("chat-probe") >= 0 || path.indexOf("bench-models") >= 0
                            || path.indexOf("deep=1") >= 0) && !Core.waitForGateway(12000)) {
                        emit(cb, obj("type", "error", "message", "代理网关未就绪，请点「重启代理」后重试"));
                        return;
                    }
                    String base = "http://127.0.0.1:" + cfg.optInt("port", 8787);
                    c = (HttpURLConnection) new URL(base + path).openConnection();
                    c.setRequestMethod(method);
                    c.setConnectTimeout(8000);
                    // 深度诊断(/health?deep=1)含真实对话放宽到 60s；流式测速（单模型/全部）最长 45s/240s
                    int readTimeout = 30000;
                    if (path.indexOf("deep=1") >= 0) readTimeout = 60000;
                    if (path.indexOf("chat-probe") >= 0) readTimeout = 60000;
                    if (path.indexOf("bench-models") >= 0) readTimeout = 240000;
                    c.setReadTimeout(readTimeout);
                    c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    String key = cfg.optString("apiKey", "");
                    if (!key.isEmpty()) c.setRequestProperty("Authorization", "Bearer " + key);
                    if (path.startsWith("/setup") || path.startsWith("/admin/")) {
                        String admin = cfg.optString("adminToken", "");
                        if (!admin.isEmpty()) c.setRequestProperty("x-admin-token", admin);
                    }
                    if (body != null && body.length() > 0 && !"GET".equals(c.getRequestMethod())) {
                        c.setDoOutput(true);
                        OutputStream os = c.getOutputStream();
                        os.write(body.getBytes("UTF-8"));
                        os.close();
                    }
                    int status = c.getResponseCode();
                    InputStream is = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    emit(cb, obj("type", "result", "status", String.valueOf(status), "body", readAll(is)));
                } catch (Exception e) {
                    emit(cb, obj("type", "error", "message", String.valueOf(e.getMessage())));
                } finally { if (c != null) c.disconnect(); }
            }
        });
    }

    /* ---------- 账户与连通性测试（异步） ---------- */

    @JavascriptInterface
    public void accountInfo(final String cb) {
        pool.execute(new Runnable() {
            public void run() { emitRaw(cb, Core.accountInfo()); }
        });
    }

    @JavascriptInterface
    public void testModel(final String cb) {
        pool.execute(new Runnable() {
            public void run() { emitRaw(cb, Core.testModel()); }
        });
    }

    /* ---------- 用量统计 ---------- */

    private static final String USAGE_PREF = "mcloud_usage";

    @JavascriptInterface
    public void recordUsage(int prompt, int completion, String model) {
        try {
            java.util.Date now = new java.util.Date();
            String day = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(now);
            android.content.SharedPreferences sp = activity.getSharedPreferences(USAGE_PREF, Context.MODE_PRIVATE);
            android.content.SharedPreferences.Editor e = sp.edit();
            // 今日累计
            String today = sp.getString("day", "");
            int tp = sp.getInt("today_prompt", 0), tc = sp.getInt("today_completion", 0), tr = sp.getInt("today_req", 0);
            if (!day.equals(today)) { tp = 0; tc = 0; tr = 0; e.putString("day", day); }
            e.putInt("today_prompt", tp + prompt);
            e.putInt("today_completion", tc + completion);
            e.putInt("today_req", tr + 1);
            // 累计
            e.putInt("all_prompt", sp.getInt("all_prompt", 0) + prompt);
            e.putInt("all_completion", sp.getInt("all_completion", 0) + completion);
            e.putInt("all_req", sp.getInt("all_req", 0) + 1);
            // 按模型
            JSONObject byModel = new JSONObject();
            try { byModel = new JSONObject(sp.getString("by_model", "{}")); } catch (Exception ignored) {}
            int m = byModel.optInt(model, 0) + prompt + completion;
            byModel.put(model, m);
            e.putString("by_model", byModel.toString());
            e.apply();
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public String getUsage() {
        JSONObject o = new JSONObject();
        try {
            android.content.SharedPreferences sp = activity.getSharedPreferences(USAGE_PREF, Context.MODE_PRIVATE);
            String day = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(new java.util.Date());
            boolean fresh = !day.equals(sp.getString("day", ""));
            o.put("day", day);
            o.put("todayPrompt", fresh ? 0 : sp.getInt("today_prompt", 0));
            o.put("todayCompletion", fresh ? 0 : sp.getInt("today_completion", 0));
            o.put("todayReq", fresh ? 0 : sp.getInt("today_req", 0));
            o.put("allPrompt", sp.getInt("all_prompt", 0));
            o.put("allCompletion", sp.getInt("all_completion", 0));
            o.put("allReq", sp.getInt("all_req", 0));
            o.put("byModel", new JSONObject(sp.getString("by_model", "{}")));
        } catch (Exception ignored) {}
        return o.toString();
    }

    @JavascriptInterface
    public void clearUsage() {
        activity.getSharedPreferences(USAGE_PREF, Context.MODE_PRIVATE).edit().clear().apply();
    }

    /* ---------- 回调 ---------- */

    private static JSONObject obj(String... kv) {
        JSONObject o = new JSONObject();
        try { for (int i = 0; i + 1 < kv.length; i += 2) o.put(kv[i], kv[i + 1]); }
        catch (JSONException ignored) {}
        return o;
    }

    private void emit(final String cb, final JSONObject payload) {
        emitRaw(cb, payload.toString());
    }

    private void emitRaw(final String cb, final String payload) {
        final String a = quote(cb), b = quote(payload == null ? "{}" : payload);
        web.post(new Runnable() {
            public void run() { web.evaluateJavascript("window.__native && window.__native(" + a + "," + b + ");", null); }
        });
    }

    private static String readAll(InputStream is) throws Exception {
        if (is == null) return "";
        BufferedReader br = new BufferedReader(new InputStreamReader(is, "UTF-8"));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = br.readLine()) != null) sb.append(line).append('\n');
        try { br.close(); } catch (Exception ignored) {}
        return sb.toString();
    }

    private static String quote(String s) {
        StringBuilder sb = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20 || c > 0x7e) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        return sb.append('"').toString();
    }
}
