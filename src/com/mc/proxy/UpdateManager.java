package com.mc.proxy;

import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * 自动更新：多 gh 代理节点测速选优 → 检查 version.json → 下载 APK。
 * 代理拼接规则：节点前缀 + 完整 GitHub 链接，例如
 *   https://gh-proxy.com/https://raw.githubusercontent.com/OWNER/REPO/main/version.json
 */
public final class UpdateManager {

    /**
     * 内置代理节点（前缀，末尾带 /）。直连作为最后兜底（前缀为空）。
     * 选取原则（2026-12 实测）：只用能正确回源 version.json 的节点；
     * 剔除返回 HTML 错误页(如 ghproxy.cn/proxy.ghproxy.cn)与缓存旧版本(如 ghproxy.xyz)的节点。
     * 测速 measure() 会校验内容合法性，坏节点即使快也会被判失败。
     */
    public static final String[][] PROXIES = {
        {"gh-proxy.com", "https://gh-proxy.com/"},
        {"ghproxy.net",  "https://ghproxy.net/"},
        {"ghfast.top",   "https://ghfast.top/"},
        {"ghproxy.felicity.land", "https://ghproxy.felicity.land/"},
        {"moeyy.cn",     "https://moeyy.cn/gh-proxy/"},
        {"gh-proxy.net", "https://gh-proxy.net/"},
        {"直连 GitHub", ""},
    };

    private static final String REPO = "1943767778/mcloud-ai-android";
    private static final String RAW_VERSION =
        "https://raw.githubusercontent.com/" + REPO + "/main/version.json";
    /** 测速探针：version.json 仅几百字节，测速流量极小；检查更新本就要拉它，一举两得。 */
    private static final String TEST_URL =
        "https://raw.githubusercontent.com/" + REPO + "/main/version.json";

    private static final ExecutorService POOL = Executors.newCachedThreadPool();
    private static Context app;
    private static volatile String bestProxy = PROXIES[0][1];   // 默认最快节点
    private static volatile long bestLatencyMs = -1;

    private static final String PROXY_PREF = "mcloud_update_proxy";
    private static final String KEY_PROXY = "proxy_prefix";
    private static final String KEY_FASTEST = "fastest_proxy";
    private static final String KEY_PKG_CODE = "update_pkg_code";
    private static final String APK_NAME = "MCloudAI-latest.apk";

    public static void init(Context c) {
        app = c.getApplicationContext();
        // 恢复用户手动选择的代理（默认用内置最优）
        try {
            android.content.SharedPreferences sp = app.getSharedPreferences(PROXY_PREF, Context.MODE_PRIVATE);
            String fastest = sp.getString(KEY_FASTEST, null);
            String saved = sp.getString(KEY_PROXY, null);
            if (fastest != null && !fastest.isEmpty()) bestProxy = fastest;
            else if (saved != null) bestProxy = saved;
        } catch (Exception ignored) {}
    }

    /** 从安装包读取版本名/版本码（唯一真相源，不再依赖硬编码 BuildConfig）。 */
    public static String appVersionName() {
        try {
            return app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionName;
        } catch (Exception e) { return BuildConfig.VERSION_NAME; }
    }
    public static int appVersionCode() {
        try {
            return app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionCode;
        } catch (Exception e) { return BuildConfig.VERSION_CODE; }
    }

    /** 设置代理前缀（空串=直连，null=恢复自动最优）。持久化保存。 */
    public static void setProxy(String prefix) {
        if (prefix == null) {
            bestProxy = PROXIES[0][1];
        } else {
            bestProxy = prefix;
            try {
                app.getSharedPreferences(PROXY_PREF, Context.MODE_PRIVATE).edit()
                    .putString(KEY_PROXY, prefix).putString(KEY_FASTEST, prefix).apply();
            } catch (Exception ignored) {}
        }
    }

    /** 返回内置代理节点列表 JSON（供前端"选择代理"展示）。 */
    public static String proxyList() {
        JSONArray arr = new JSONArray();
        try {
            for (String[] p : PROXIES) {
                JSONObject o = new JSONObject();
                o.put("name", p[0]);
                o.put("prefix", p[1]);
                o.put("selected", p[1].equals(bestProxy));
                arr.put(o);
            }
            // 手动输入的自定义代理
            android.content.SharedPreferences sp = app.getSharedPreferences(PROXY_PREF, Context.MODE_PRIVATE);
            String custom = sp.getString("custom_proxy", "");
            if (custom != null && !custom.isEmpty()) {
                JSONObject o = new JSONObject();
                o.put("name", "自定义"); o.put("prefix", custom);
                o.put("selected", custom.equals(bestProxy)); o.put("custom", true);
                arr.put(o);
            }
            JSONObject res = new JSONObject();
            res.put("nodes", arr);
            res.put("current", bestProxy);
            return res.toString();
        } catch (Exception e) { return "{\"nodes\":[]}"; }
    }

    /** 设置自定义代理前缀（前端手动输入）。 */
    public static void setCustomProxy(String prefix) {
        bestProxy = prefix == null ? "" : prefix.trim();
        try {
            app.getSharedPreferences(PROXY_PREF, Context.MODE_PRIVATE).edit()
                .putString("custom_proxy", bestProxy).putString(KEY_FASTEST, bestProxy).apply();
        } catch (Exception ignored) {}
    }

    /** 把 GitHub 链接按节点拼成代理 URL。 */
    public static String proxyUrl(String proxyPrefix, String githubUrl) {
        if (proxyPrefix == null || proxyPrefix.isEmpty()) return githubUrl;
        if (!proxyPrefix.endsWith("/")) proxyPrefix += "/";
        return proxyPrefix + githubUrl;
    }

    /**
     * 单节点测速：返回延迟毫秒；失败返回 -1。
     * 关键：不能只看 HTTP 200 —— 部分代理会返回 HTML 错误页或缓存的旧 version.json，
     * 必须读取正文校验含 "versionCode" 且不是 HTML，才算这个节点真正可用。
     * 空前缀(直连)也走同样校验。
     */
    private static long measure(String prefix) {
        HttpURLConnection c = null;
        long t0 = System.currentTimeMillis();
        try {
            c = (HttpURLConnection) new URL(proxyUrl(prefix, TEST_URL)).openConnection();
            c.setRequestMethod("GET");
            c.setConnectTimeout(7000);
            c.setReadTimeout(9000);
            c.setRequestProperty("User-Agent", "Mozilla/5.0 YunxiUpdater");
            c.setRequestProperty("Accept", "application/json");
            int status = c.getResponseCode();
            if (status < 200 || status >= 400) return -1;
            InputStream is = c.getInputStream();
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[1024];
            int n, total = 0;
            while ((n = is.read(buf)) != -1 && total < 8192) { bos.write(buf, 0, n); total += n; }
            is.close();
            String body = bos.toString("UTF-8").trim();
            // 合法 version.json 必须是 JSON 对象且含 versionCode；HTML/纯文本一律判失败
            if (body.isEmpty() || body.charAt(0) != '{' || body.indexOf("versionCode") < 0) return -1;
            return System.currentTimeMillis() - t0;
        } catch (Exception e) {
            return -1;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** 并发测速全部节点，按延迟升序返回结果 JSON，并更新最优节点。 */
    public static String benchmark() {
        final List<String> names = new ArrayList<String>();
        final List<String> prefixes = new ArrayList<String>();
        for (String[] p : PROXIES) { names.add(p[0]); prefixes.add(p[1]); }

        List<Future<Long>> futures = new ArrayList<Future<Long>>();
        for (final String prefix : prefixes) {
            futures.add(POOL.submit(new Callable<Long>() {
                public Long call() { return measure(prefix); }
            }));
        }
        JSONArray arr = new JSONArray();
        long bestMs = Long.MAX_VALUE;
        String best = prefixes.get(0);
        for (int i = 0; i < futures.size(); i++) {
            long ms;
            try { ms = futures.get(i).get(12, TimeUnit.SECONDS); }
            catch (Exception e) { ms = -1; }
            String prefix = prefixes.get(i);
            if (ms > 0 && ms < bestMs) { bestMs = ms; best = prefix; }
            try {
                JSONObject o = new JSONObject();
                o.put("name", names.get(i));
                o.put("prefix", prefix);
                o.put("latency", ms);
                o.put("ok", ms > 0);
                arr.put(o);
            } catch (Exception ignored) {}
        }
        // 按延迟排序（失败的排最后）
        final Map<String, Long> order = new LinkedHashMap<String, Long>();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            long v = o.optLong("latency");
            order.put(o.optString("name"), v < 0 ? Long.MAX_VALUE : v);
        }
        List<JSONObject> items = new ArrayList<JSONObject>();
        for (int i = 0; i < arr.length(); i++) items.add(arr.optJSONObject(i));
        Collections.sort(items, new Comparator<JSONObject>() {
            public int compare(JSONObject a, JSONObject b) {
                long va = a.optLong("latency"), vb = b.optLong("latency");
                if (va < 0) va = Long.MAX_VALUE;
                if (vb < 0) vb = Long.MAX_VALUE;
                return Long.compare(va, vb);
            }
        });
        JSONArray sorted = new JSONArray();
        for (JSONObject o : items) sorted.put(o);

        if (bestMs != Long.MAX_VALUE) {
            bestProxy = best; bestLatencyMs = bestMs;
            // 记住上次最快的连接，下次默认直接用它
            try { app.getSharedPreferences(PROXY_PREF, Context.MODE_PRIVATE).edit().putString(KEY_FASTEST, best).apply(); }
            catch (Exception ignored) {}
        }
        JSONObject res = new JSONObject();
        try {
            res.put("best", best);
            res.put("bestLatency", bestMs == Long.MAX_VALUE ? -1 : bestMs);
            res.put("nodes", sorted);
        } catch (Exception ignored) {}
        // 测速日志静默：避免进入软件自动检查时污染日志
        return res.toString();
    }

    /** 用指定节点（null 表示当前最优）拉取 version.json。 */
    public static String checkUpdate(String proxyPrefix) {
        String prefix = proxyPrefix == null ? bestProxy : proxyPrefix;
        String url = proxyUrl(prefix, RAW_VERSION);
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestMethod("GET");
            c.setConnectTimeout(8000);
            c.setReadTimeout(12000);
            c.setRequestProperty("User-Agent", "Mozilla/5.0 YunxiUpdater");
            c.setRequestProperty("Cache-Control", "no-cache");
            int status = c.getResponseCode();
            if (status < 200 || status >= 400) {
                return "{\"ok\":false,\"message\":\"HTTP " + status + "\"}";
            }
            String body = streamToString(c.getInputStream());
            JSONObject v = new JSONObject(body);
            int remoteCode = v.optInt("versionCode", 0);
            int localCode = appVersionCode();
            // 记录远端目标版本，供下载包打标与清理判断
            try { app.getSharedPreferences(PROXY_PREF, Context.MODE_PRIVATE).edit().putInt(KEY_PKG_CODE, remoteCode).apply(); }
            catch (Exception ignored) {}
            // 已是最新：顺手清理目标版本<=当前的安装包（已用过/过期）
            if (remoteCode <= localCode) cleanupObsoleteApks();
            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("proxy", prefix);
            res.put("localVersion", appVersionName());
            res.put("remoteVersion", v.optString("versionName", ""));
            res.put("remoteCode", remoteCode);
            res.put("hasUpdate", remoteCode > localCode);
            res.put("changelog", v.optString("changelog", ""));
            res.put("apkUrl", v.optString("apkUrl", ""));
            res.put("apkSize", v.optLong("apkSize", 0));
            res.put("sha256", v.optString("sha256", ""));
            res.put("publishedAt", v.optString("publishedAt", ""));
            return res.toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"message\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** 检查更新：默认只用记忆的最快连接；仅当它超时/失败时才让前端弹窗让用户选代理。 */
    public static String checkUpdateAuto() {
        String r = checkUpdate(bestProxy);
        try {
            JSONObject o = new JSONObject(r);
            if (o.optBoolean("ok")) return r;
        } catch (Exception ignored) {}
        // 本次连接失败：标记需要用户选择代理（自动测速或手动）
        return "{\"ok\":false,\"needChoose\":true,\"message\":"
            + JSONObject.quote("当前代理连接超时，请选择代理节点") + "}";
    }

    /** 记录下载包对应的目标版本码。 */
    public static void markPackageCode(int code) {
        try { app.getSharedPreferences(PROXY_PREF, Context.MODE_PRIVATE).edit().putInt(KEY_PKG_CODE, code).apply(); }
        catch (Exception ignored) {}
    }

    /**
     * 按版本号清理更新包：若包的目标版本 <= 当前安装版本，说明已用过或过期，删除。
     * 保留目标版本 > 当前版本的包（尚未安装的更新）。
     */
    public static String cleanupObsoleteApks() {
        int deleted = 0;
        try {
            File dir = app.getExternalFilesDir("update");
            if (dir == null || !dir.exists()) return "{\"ok\":true,\"deleted\":0}";
            int cur = appVersionCode();
            int pkgCode = app.getSharedPreferences(PROXY_PREF, Context.MODE_PRIVATE).getInt(KEY_PKG_CODE, 0);
            File[] files = dir.listFiles();
            if (files != null) for (File f : files) {
                String n = f.getName();
                if (!n.endsWith(".apk")) continue;
                // 包目标版本：优先从文件名 MCloudAI-vN.apk 解析，兜底用记录值
                int target = pkgCode;
                if (n.startsWith("MCloudAI-v")) {
                    try { target = Integer.parseInt(n.substring(10, n.length() - 4)); }
                    catch (Exception ignored) {}
                }
                if (target > 0 && target <= cur) { if (f.delete()) deleted++; }
            }
            if (deleted > 0) Core.log("[update] 清理过期更新包 " + deleted + " 个（当前 code " + cur + "）");
        } catch (Exception e) { Core.log("[update] 清理更新包出错: " + e.getMessage()); }
        return "{\"ok\":true,\"deleted\":" + deleted + "}";
    }

    /** 找到当前可安装的更新包（存在且目标版本 > 当前版本，或旧格式包）。 */
    public static File latestInstallableApk() {
        File dir = app.getExternalFilesDir("update");
        if (dir == null || !dir.exists()) return null;
        File[] files = dir.listFiles();
        if (files == null) return null;
        int cur = appVersionCode();
        File best = null; int bestCode = -1;
        for (File f : files) {
            String n = f.getName();
            if (!n.endsWith(".apk")) continue;
            int code = -1;
            if (n.startsWith("MCloudAI-v")) {
                try { code = Integer.parseInt(n.substring(10, n.length() - 4)); } catch (Exception ignored) {}
            }
            if (code > cur && code > bestCode) { best = f; bestCode = code; }
        }
        if (best != null) return best;
        // 兜底：旧格式 MCloudAI-latest.apk
        File old = new File(dir, APK_NAME);
        return old.exists() ? old : null;
    }

    /** 当前已下载更新包的信息（是否存在、目标版本）。 */
    public static String packageInfo() {
        int cur = appVersionCode();
        try {
            File dir = app.getExternalFilesDir("update");
            int pkgCode = app.getSharedPreferences(PROXY_PREF, Context.MODE_PRIVATE).getInt(KEY_PKG_CODE, 0);
            File f = latestInstallableApk();
            return "{\"exists\":" + (f != null) + ",\"pkgCode\":" + pkgCode
                + ",\"curCode\":" + cur + ",\"obsolete\":" + (pkgCode > 0 && pkgCode <= cur)
                + ",\"path\":" + JSONObject.quote(f == null ? "" : f.getAbsolutePath()) + "}";
        } catch (Exception e) { return "{\"exists\":false,\"pkgCode\":0,\"curCode\":" + cur + ",\"obsolete\":false}"; }
    }

    /** 下载 APK 到 app 外部 files 目录，返回绝对路径。cb 通过回调报告进度。 */
    public static String downloadApk(String githubUrl, final String cb, final long expectedSize, final String expectedSha) {
        String url = proxyUrl(bestProxy, githubUrl);
        cleanupObsoleteApks(); // 下载新包前先清理已用过/过期的包
        HttpURLConnection c = null;
        InputStream is = null;
        FileOutputStream os = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestMethod("GET");
            c.setConnectTimeout(10000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "Mozilla/5.0 YunxiUpdater");
            int status = c.getResponseCode();
            if (status < 200 || status >= 400) return "error: HTTP " + status;
            // 防代理错误页：APK 必须是 zip 或二进制流；text/html / application/json 一律拒绝
            String ctype = String.valueOf(c.getContentType() == null ? "" : c.getContentType()).toLowerCase();
            if (ctype.contains("text/html") || ctype.contains("application/json") || ctype.contains("text/plain")) {
                return "error: 上游返回的不是安装包（Content-Type: " + ctype + "）";
            }
            long declared = c.getContentLengthLong();
            if (expectedSize > 0 && declared > 0 && declared != expectedSize) {
                return "error: 安装包大小不符（声明 " + declared + "B，预期 " + expectedSize + "B）";
            }
            is = c.getInputStream();
            int targetCode = app.getSharedPreferences(PROXY_PREF, Context.MODE_PRIVATE).getInt(KEY_PKG_CODE, 0);
            String fileName = targetCode > 0 ? "MCloudAI-v" + targetCode + ".apk" : APK_NAME;
            File out = new File(app.getExternalFilesDir("update"), fileName);
            markPackageCode(targetCode);
            File parent = out.getParentFile();
            if (!parent.exists()) parent.mkdirs();
            os = new FileOutputStream(out);
            byte[] buf = new byte[8192];
            long total = c.getContentLengthLong();
            long done = 0;
            int n;
            int lastPct = -1;
            long lastDone = 0;
            while ((n = is.read(buf)) > 0) {
                os.write(buf, 0, n);
                done += n;
                int pct = total > 0 ? (int) (done * 100 / total) : -1;
                // 每次百分比变化即发（保证进度实时），total<=0 时每 256KB 也发一次
                boolean changed = (pct != lastPct);
                boolean byBytes = (total <= 0 && (done / 262144) > (lastDone / 262144));
                if (changed || byBytes) {
                    lastPct = pct;
                    lastDone = done;
                    emitProgress(cb, pct, done, total);
                }
            }
            os.flush();
            // ---------- 完整性校验：大小 / ZIP 魔数 / SHA-256 ----------
            if (expectedSize > 0 && done != expectedSize) {
                deleteQuiet(out);
                Core.log("[update] 下载大小不符: " + done + "B != " + expectedSize + "B，已删除坏包");
                return "error: 下载不完整（" + done + "B / " + expectedSize + "B）";
            }
            // APK 本质是 ZIP，头两字节必须是 PK；HTML/JSON 错误页会在此被挡住
            byte[] head = new byte[2];
            FileInputStream fin = null;
            try {
                fin = new FileInputStream(out);
                int hr = fin.read(head);
                if (hr < 2 || head[0] != 'P' || head[1] != 'K') {
                    deleteQuiet(out);
                    Core.log("[update] 下载内容不是 ZIP/APK，已删除坏包");
                    return "error: 下载内容不是有效的安装包";
                }
            } finally { if (fin != null) try { fin.close(); } catch (Exception ignored) {} }
            if (expectedSha != null && !expectedSha.trim().isEmpty()) {
                String actual = sha256File(out);
                if (!expectedSha.trim().equalsIgnoreCase(actual)) {
                    deleteQuiet(out);
                    Core.log("[update] SHA-256 校验失败: " + actual + " != " + expectedSha + "，已删除坏包");
                    return "error: 校验失败（SHA-256 不一致），已删除损坏的安装包";
                }
                Core.log("[update] SHA-256 校验通过: " + actual);
            }
            emitProgress(cb, 100, done, total);
            Core.log("[update] APK 下载完成并通过校验: " + out.getAbsolutePath() + " (" + done + "B)");
            return out.getAbsolutePath();
        } catch (Exception e) {
            Core.log("[update] 下载失败: " + e.getMessage());
            return "error: " + e.getMessage();
        } finally {
            try { if (is != null) is.close(); } catch (Exception ignored) {}
            try { if (os != null) os.close(); } catch (Exception ignored) {}
            if (c != null) c.disconnect();
        }
    }

    private static void deleteQuiet(File f) {
        if (f != null) { try { if (f.exists() && !f.delete()) f.deleteOnExit(); } catch (Exception ignored) {} }
    }

    /** 计算文件 SHA-256，返回小写十六进制；失败返回空串。 */
    private static String sha256File(File f) {
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            FileInputStream in = new FileInputStream(f);
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
            in.close();
            byte[] d = md.digest();
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b & 0xff));
            return sb.toString();
        } catch (Exception e) { Core.log("[update] 计算 SHA-256 失败: " + e.getMessage()); return ""; }
    }

    private static void emitProgress(String cb, int pct, long done, long total) {
        if (cb == null) return;
        try {
            JSONObject o = new JSONObject();
            o.put("type", "progress");
            o.put("pct", pct);
            o.put("done", done);
            o.put("total", total);
            final String payload = o.toString();
            final String id = cb;
            // 通过宿主 webView 回调（由 AppBridge 注入的 Emitter）
            if (emitter != null) emitter.emit(id, payload);
        } catch (Exception ignored) {}
    }

    public interface Emitter { void emit(String cb, String payload); }
    private static volatile Emitter emitter;
    public static void setEmitter(Emitter e) { emitter = e; }

    private static String streamToString(InputStream is) throws Exception {
        if (is == null) return "";
        BufferedReader br = new BufferedReader(new InputStreamReader(is, "UTF-8"));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = br.readLine()) != null) sb.append(line).append('\n');
        br.close();
        return sb.toString();
    }

    public static String getBestProxy() { return bestProxy; }
    public static long getBestLatency() { return bestLatencyMs; }
}
