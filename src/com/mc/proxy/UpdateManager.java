package com.mc.proxy;

import android.content.Context;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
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

    /** 内置代理节点（前缀，末尾带 /）。直连作为最后兜底（前缀为空）。 */
    public static final String[][] PROXIES = {
        {"gh-proxy.com", "https://gh-proxy.com/"},
        {"ghproxy.cn",   "https://ghproxy.cn/"},
        {"gh-proxy.net", "https://gh-proxy.net/"},
        {"ghproxy.xyz",  "https://ghproxy.xyz/"},
        {"proxy.ghproxy.cn", "https://proxy.ghproxy.cn/"},
        {"直连 GitHub", ""},
    };

    private static final String REPO = "1943767778/mcloud-ai-android";
    private static final String RAW_VERSION =
        "https://raw.githubusercontent.com/" + REPO + "/main/version.json";
    private static final String TEST_URL =
        "https://raw.githubusercontent.com/" + REPO + "/main/README.md";

    private static final ExecutorService POOL = Executors.newCachedThreadPool();
    private static Context app;
    private static volatile String bestProxy = PROXIES[0][1];   // 默认最快节点
    private static volatile long bestLatencyMs = -1;

    public static void init(Context c) { app = c.getApplicationContext(); }

    /** 把 GitHub 链接按节点拼成代理 URL。 */
    public static String proxyUrl(String proxyPrefix, String githubUrl) {
        if (proxyPrefix == null || proxyPrefix.isEmpty()) return githubUrl;
        if (!proxyPrefix.endsWith("/")) proxyPrefix += "/";
        return proxyPrefix + githubUrl;
    }

    /** 单节点测速：返回延迟毫秒；失败返回 -1。 */
    private static long measure(String prefix) {
        HttpURLConnection c = null;
        long t0 = System.currentTimeMillis();
        try {
            c = (HttpURLConnection) new URL(proxyUrl(prefix, TEST_URL)).openConnection();
            c.setRequestMethod("GET");
            c.setConnectTimeout(7000);
            c.setReadTimeout(9000);
            c.setRequestProperty("User-Agent", "Mozilla/5.0 YunxiUpdater");
            int status = c.getResponseCode();
            if (status < 200 || status >= 400) return -1;
            // 读一点内容确保链路通
            InputStream is = c.getInputStream();
            byte[] buf = new byte[512];
            is.read(buf);
            is.close();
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

        if (bestMs != Long.MAX_VALUE) { bestProxy = best; bestLatencyMs = bestMs; }
        JSONObject res = new JSONObject();
        try {
            res.put("best", best);
            res.put("bestLatency", bestMs == Long.MAX_VALUE ? -1 : bestMs);
            res.put("nodes", sorted);
        } catch (Exception ignored) {}
        Core.log("[update] 测速完成，最优节点 " + best + " (" + bestLatencyMs + "ms)");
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
            int localCode = BuildConfig.VERSION_CODE;
            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("proxy", prefix);
            res.put("localVersion", BuildConfig.VERSION_NAME);
            res.put("remoteVersion", v.optString("versionName", ""));
            res.put("hasUpdate", remoteCode > localCode);
            res.put("changelog", v.optString("changelog", ""));
            res.put("apkUrl", v.optString("apkUrl", ""));
            res.put("apkSize", v.optLong("apkSize", 0));
            res.put("publishedAt", v.optString("publishedAt", ""));
            return res.toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"message\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** 遍历节点检查更新：先用最优，失败则依次尝试其它节点。 */
    public static String checkUpdateAuto() {
        String lastErr = "";
        String best = bestProxy;
        // 优先最优节点，然后其它节点，最后直连
        List<String> tries = new ArrayList<String>();
        tries.add(best);
        for (String[] p : PROXIES) if (!tries.contains(p[1])) tries.add(p[1]);
        for (String prefix : tries) {
            String r = checkUpdate(prefix);
            try {
                JSONObject o = new JSONObject(r);
                if (o.optBoolean("ok")) return r;
                lastErr = o.optString("message", lastErr);
            } catch (Exception ignored) {}
        }
        return "{\"ok\":false,\"message\":" + JSONObject.quote(lastErr.isEmpty() ? "所有节点均失败" : lastErr) + "}";
    }

    /** 下载 APK 到 app 外部 files 目录，返回绝对路径。cb 通过回调报告进度。 */
    public static String downloadApk(String githubUrl, final String cb) {
        String url = proxyUrl(bestProxy, githubUrl);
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
            is = c.getInputStream();
            File out = new File(app.getExternalFilesDir("update"), "MCloudAI-latest.apk");
            File parent = out.getParentFile();
            if (!parent.exists()) parent.mkdirs();
            os = new FileOutputStream(out);
            byte[] buf = new byte[8192];
            long total = c.getContentLengthLong();
            long done = 0;
            int n;
            int lastPct = -1;
            while ((n = is.read(buf)) > 0) {
                os.write(buf, 0, n);
                done += n;
                int pct = total > 0 ? (int) (done * 100 / total) : -1;
                if (pct != lastPct && pct % 5 == 0) {
                    lastPct = pct;
                    emitProgress(cb, pct, done, total);
                }
            }
            os.flush();
            emitProgress(cb, 100, done, total);
            Core.log("[update] APK 下载完成: " + out.getAbsolutePath() + " (" + done + "B)");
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
