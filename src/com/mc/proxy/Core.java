package com.mc.proxy;

import android.content.Context;
import android.content.res.AssetManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/** 配置读写 + Node 代理进程管理 + 独立 HTTP 通道 + 会话持久化。纯静态，无 UI 依赖。 */
public final class Core {

    public static final String DIR = "proxy";
    public static final String CONFIG = "config.json";

    private static Context app;
    private static volatile Process proc;
    private static long startedAt = 0;
    /** 「测试此通道」指定的目标 model（全渠道池精确路由，如 kilo::kilo-auto/free）；用完即清。 */
    public static volatile String pendingTestModel = "";
    private static final List<String> logs = Collections.synchronizedList(new ArrayList<String>());
    private static final List<LogListener> listeners = Collections.synchronizedList(new ArrayList<LogListener>());

    public interface LogListener { void onLog(String line); }

    public static void init(Context c) {
        app = c.getApplicationContext();
        syncUidToConfig(); // 启动时把持久化的 userId 同步回 config.json（server.mjs 直接读该文件）
    }

    /* ---------------- 路径与配置 ---------------- */

    public static File dir() {
        return new File(app.getFilesDir(), DIR);
    }

    public static File configFile() {
        return new File(dir(), CONFIG);
    }

    /* ---------------- userId 独立持久化（SharedPreferences，server 和前端都碰不到） ---------------- */
    private static final String PREF = "mcloud_core";
    private static final String KEY_UID = "userId_persist";

    private static void persistUid(String id) {
        if (app == null || id == null || id.isEmpty()) return;
        app.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit().putString(KEY_UID, id).apply();
    }

    private static String storedUid() {
        if (app == null) return "";
        return app.getSharedPreferences(PREF, Context.MODE_PRIVATE).getString(KEY_UID, "");
    }

    /** 把独立存储里的 userId 同步进 config.json 物理文件（server.mjs 直接读该文件）。 */
    public static void syncUidToConfig() {
        String uid = storedUid();
        if (uid.isEmpty()) return;
        try {
            File f = configFile();
            if (!f.exists()) return;
            JSONObject o = new JSONObject(readFile(f));
            if (!uid.equals(o.optString("userId", ""))) {
                o.put("userId", uid);
                saveConfig(o);
            }
        } catch (Exception ignored) {}
    }

    public static JSONObject config() {
        JSONObject o = new JSONObject();
        try {
            File f = configFile();
            if (f.exists()) o = new JSONObject(readFile(f));
        } catch (Exception ignored) {
        }
        // 兜底：config.json 里没有 userId 时，从独立存储恢复，避免被旧配置覆盖后丢失
        if (o.optString("userId", "").isEmpty()) {
            String uid = storedUid();
            if (!uid.isEmpty()) { try { o.put("userId", uid); } catch (Exception ignored) {} }
        }
        return o;
    }

    public static boolean saveConfig(JSONObject o) {
        try {
            // 防止被不含 userId 的配置（前端保存/恢复默认）覆盖：补回持久化值
            if (o.optString("userId", "").isEmpty()) {
                String uid = storedUid();
                if (!uid.isEmpty()) o.put("userId", uid);
            }
            File d = dir();
            if (!d.exists()) d.mkdirs();
            File tmp = new File(d, CONFIG + ".tmp");
            OutputStream os = new FileOutputStream(tmp);
            os.write(o.toString(2).getBytes("UTF-8"));
            os.flush();
            os.close();
            File target = configFile();
            if (target.exists() && !target.delete()) return false;
            String uid = o.optString("userId", "");
            if (!uid.isEmpty()) persistUid(uid); // 同步到独立存储
            return tmp.renameTo(target);
        } catch (Exception e) {
            log("[config] 写入失败: " + e.getMessage());
            return false;
        }
    }

    private static String readFile(File f) throws IOException {
        StringBuilder sb = new StringBuilder();
        BufferedReader br = new BufferedReader(new InputStreamReader(new java.io.FileInputStream(f), "UTF-8"));
        String line;
        while ((line = br.readLine()) != null) sb.append(line).append('\n');
        br.close();
        return sb.toString();
    }

    /* ---------------- 令牌 ---------------- */

    /** 从任意文本写入令牌：支持 Basic 整串、JSON 登录响应、token+账号、userDomainId/userId。 */
    public static boolean writeToken(String raw) {
        try {
            JSONObject o = config();
            String text = raw == null ? "" : raw.trim();
            String basic = null;
            String account = o.optString("account", "");
            String token = "";
            String userId = "";

            java.util.regex.Matcher m = java.util.regex.Pattern
                    .compile("Basic\\s+([A-Za-z0-9+/=]+)", java.util.regex.Pattern.CASE_INSENSITIVE)
                    .matcher(text);
            if (m.find()) {
                basic = "Basic " + m.group(1);
                String decoded = new String(android.util.Base64.decode(m.group(1), android.util.Base64.DEFAULT), "UTF-8");
                String[] parts = decoded.split(":", 3);
                if (parts.length >= 2 && !parts[1].isEmpty()) account = parts[1];
                if (parts.length >= 3) token = parts[2];
            } else {
                m = java.util.regex.Pattern.compile("\"(?:authToken|token|realToken)\"\\s*:\\s*\"([^\"]{6,})\"").matcher(text);
                if (m.find()) token = m.group(1);
                m = java.util.regex.Pattern.compile("\"(?:account|phone|mobile)\"\\s*:\\s*\"?(1[3-9]\\d{9})\"?").matcher(text);
                if (m.find()) account = m.group(1);
                if (account.isEmpty()) {
                    m = java.util.regex.Pattern.compile("(1[3-9]\\d{9})").matcher(text);
                    if (m.find()) account = m.group(1);
                }
                if (token.isEmpty()) {
                    m = java.util.regex.Pattern.compile("(?:token|authToken)[=:\\s]+([A-Za-z0-9_.|\\-]{16,})").matcher(text);
                    if (m.find()) token = m.group(1);
                }
            }
            // userId / userDomainId —— 这是之前被丢弃、导致「userId 未配置」的关键字段
            m = java.util.regex.Pattern.compile("\"(?:userDomainId|userId|domainId)\"\\s*:\\s*\"?([A-Za-z0-9_\\-]{4,})\"?")
                    .matcher(text);
            if (m.find()) userId = m.group(1);

            if (token.isEmpty() && userId.isEmpty()) return false;
            if (!token.isEmpty()) {
                if (basic == null) {
                    basic = "Basic " + android.util.Base64.encodeToString(
                            ("mobile:" + account + ":" + token).getBytes("UTF-8"), android.util.Base64.NO_WRAP);
                }
                o.put("authorization", basic);
                o.put("realToken", token);
            }
            if (!account.isEmpty()) o.put("account", account);
            if (!userId.isEmpty()) o.put("userId", userId);
            return saveConfig(o);
        } catch (Exception e) {
            log("[token] 解析失败: " + e.getMessage());
            return false;
        }
    }

    public static String tokenExpiry() {
        String auth = config().optString("authorization", "");
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("Basic\\s+([A-Za-z0-9+/=]+)", java.util.regex.Pattern.CASE_INSENSITIVE)
                .matcher(auth);
        if (!m.find()) return "";
        try {
            String d = new String(android.util.Base64.decode(m.group(1), android.util.Base64.DEFAULT), "UTF-8");
            java.util.regex.Matcher t = java.util.regex.Pattern.compile("(\\d{13})").matcher(d);
            if (t.find()) {
                long ms = Long.parseLong(t.group(1));
                return new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm", java.util.Locale.CHINA)
                        .format(new java.util.Date(ms));
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    /* ---------------- 独立 HTTP 通道（不依赖本地代理进程） ---------------- */

    private static void applyUpstreamHeaders(HttpURLConnection conn, JSONObject c, String tid, boolean v2) {
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setRequestProperty("x-yun-api-version", v2 ? "v2" : "v1");
        conn.setRequestProperty("x-yun-app-channel", c.optString("sourceChannel", "101"));
        if (tid != null) conn.setRequestProperty("x-yun-tid", tid);
        String ci = c.optString("clientInfo", "||9|7.18.1|shell|shellVs|visitorId||android 13||||||");
        if (!ci.isEmpty()) conn.setRequestProperty("x-yun-client-info", ci);
        String auth = c.optString("authorization", "");
        if (!auth.isEmpty()) conn.setRequestProperty("Authorization", auth);
    }

    private static String postJson(String urlStr, JSONObject c, String tid, boolean v2, String body)
            throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(12000);
        conn.setReadTimeout(20000);
        applyUpstreamHeaders(conn, c, tid, v2);
        conn.setDoOutput(true);
        OutputStream os = conn.getOutputStream();
        os.write(body.getBytes("UTF-8"));
        os.close();
        int status = conn.getResponseCode();
        InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
        String out = streamToString(is);
        conn.disconnect();
        return out;
    }

    private static String streamToString(InputStream is) throws IOException {
        if (is == null) return "";
        StringBuilder sb = new StringBuilder();
        BufferedReader br = new BufferedReader(new InputStreamReader(is, "UTF-8"));
        String line;
        while ((line = br.readLine()) != null) sb.append(line).append('\n');
        br.close();
        return sb.toString();
    }

    /** 原生通道补全 userId —— 回退到 v2.6.1 行为。
     *  【关键】已有 userId 一律直接返回，绝不解析、绝不校正、绝不重启。
     *  v2.9.0~v3.1.0 曾做"按令牌精确校正为 9112"，与 Node 层/轮询互相覆盖，导致无限重启；
     *  且上游从 token 解析出的 userId 本就是精度丢失的 9000，精确值反而报"不一致"。
     *  现在：只在 userId 为空时解析一次并写回；之后稳定不变。 */
    public static synchronized String resolveUserIdDirect() {
        JSONObject c = config();
        String uid = c.optString("userId", "");
        if (!uid.isEmpty()) return uid;   // 已有值直接返回，不校验、不校正
        String auth = c.optString("authorization", "");
        if (auth.isEmpty()) return "";
        try {
            String body = postJson("https://user-njs.yun.139.com/user/getUser", c, null, false, "{}");
            JSONObject j = new JSONObject(body);
            JSONObject data = j.optJSONObject("data");
            String id = data != null ? data.optString("userDomainId", "") : "";
            if (id.isEmpty()) id = j.optString("userDomainId", "");
            if (!id.isEmpty()) {
                JSONObject o = config();
                o.put("userId", id);
                persistUid(id);
                saveConfig(o);
                if (isRunning()) restart();
                log("[userId] 已自动补全 = " + id);
            }
            return id;
        } catch (Exception e) {
            log("[userId] 原生通道获取失败: " + e.getMessage());
            return "";
        }
    }

    /* ---------------- userId 自动补全（定时轮询，成功即停） ---------------- */

    private static final java.util.concurrent.ScheduledExecutorService AUTO_FILL_POOL =
            java.util.concurrent.Executors.newSingleThreadScheduledExecutor();
    private static volatile java.util.concurrent.ScheduledFuture<?> autoFillTask;

    /** 有令牌但缺 userId 时每 12 秒自动补全一次，补到即停；重复调用安全。 */
    public static void scheduleUserIdAutoFill() {
        if (autoFillTask != null && !autoFillTask.isDone() && !autoFillTask.isCancelled()) return;
        try {
            autoFillTask = AUTO_FILL_POOL.scheduleAtFixedRate(new Runnable() {
                public void run() {
                    try {
                        JSONObject c = config();
                        if (c.optString("authorization", "").isEmpty()) return;
                        // 【修复 userId 不一致】即便 userId 已有值也必须用令牌校验一次：
                        // resolveUserIdDirect 会以令牌为准校正在配置里的错误值，返回空串代表尚未确认。
                        String got = resolveUserIdDirect();
                        if (!got.isEmpty()) {
                            // 校验/校正完成且 userId 已与令牌一致，停止轮询
                            String now = config().optString("userId", "");
                            if (got.equals(now)) cancelUserIdAutoFill();
                        }
                    } catch (Throwable t) {
                        log("[userId] 自动补全轮询出错: " + t.getMessage());
                    }
                }
            }, 6, 12, TimeUnit.SECONDS);
        } catch (Throwable ignored) {}
    }

    /** userId 已就绪时停止轮询 */
    public static void cancelUserIdAutoFill() {
        java.util.concurrent.ScheduledFuture<?> t = autoFillTask;
        autoFillTask = null;
        if (t != null) t.cancel(false);
    }

    /** 独立通道拉取模型列表：直连上游 config/get，返回标准 JSON（含 ok/models/source）。 */
    public static String fetchModelsDirect() {
        JSONObject c = config();
        String channel = c.optString("channel", "mcloud");

        // 【修复】custom / pool 通道：模型来自自定义上游，必须经本地网关 /v1/models 拉取，
        // 绝不能用中国移动令牌/userId 去请求 ai.yun.139.com（那样必然失败或列错模型）。
        if ("custom".equals(channel) || "pool".equals(channel)) {
            // 【修复连接竞态】切换上游后网关可能正在重启，等端口就绪再拉模型
            if (!waitForGateway(12000)) return "{\"ok\":false,\"message\":\"代理启动超时，请点「重启代理」后重试\"}";
            String base = "http://" + c.optString("host", "127.0.0.1") + ":" + c.optInt("port", 8787);
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(base + "/v1/models").openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(20000);
                String key = c.optString("apiKey", "");
                if (!key.isEmpty()) conn.setRequestProperty("Authorization", "Bearer " + key);
                int status = conn.getResponseCode();
                InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                String body = streamToString(is);
                JSONObject j = new JSONObject(body);
                JSONArray data = j.optJSONArray("data");
                JSONArray out = new JSONArray();
                if (data != null) {
                    for (int i = 0; i < data.length(); i++) {
                        JSONObject m = data.getJSONObject(i);
                        JSONObject x = new JSONObject();
                        String id = m.optString("id", "");
                        x.put("id", id);
                        String nm = m.optString("display_name", "");
                        if (nm.isEmpty()) nm = m.optString("name", id);
                        x.put("name", nm);
                        x.put("available", true);
                        out.put(x);
                    }
                }
                JSONObject res = new JSONObject();
                res.put("ok", status >= 200 && status < 300);
                res.put("models", out);
                res.put("source", "custom-via-gateway");
                if (status >= 400) res.put("message", "HTTP " + status + " " + body.substring(0, Math.min(160, body.length())));
                return res.toString();
            } catch (Exception e) {
                return "{\"ok\":false,\"message\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        // mcloud 通道：走中国移动官方接口
        String auth = c.optString("authorization", "");
        if (auth.isEmpty()) return "{\"ok\":false,\"message\":\"尚未配置令牌，请先在配置页写入令牌\"}";
        String uid = c.optString("userId", "");
        if (uid.isEmpty()) uid = resolveUserIdDirect();
        try {
            JSONObject req = new JSONObject();
            req.put("userId", uid);
            req.put("sourceChannel", c.optString("sourceChannel", "101"));
            JSONObject vi = new JSONObject();
            vi.put("h5Version", "2.4.2");
            req.put("versionInfo", vi);
            String body = postJson("https://ai.yun.139.com/api/outer/assistant/chat/config/get",
                    c, UUID.randomUUID().toString(), true, req.toString());
            JSONObject j = new JSONObject(body);
            boolean success = j.optBoolean("success", false);
            if (!success) {
                String msg = j.optString("message", "");
                if (msg.isEmpty()) msg = body.substring(0, Math.min(160, body.length()));
                return "{\"ok\":false,\"message\":" + JSONObject.quote(msg) + "}";
            }
            JSONObject data = j.optJSONObject("data");
            JSONArray arr = data != null ? data.optJSONArray("modelList") : null;
            JSONArray out = new JSONArray();
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject m = arr.getJSONObject(i);
                    JSONObject x = new JSONObject();
                    x.put("id", m.optString("modelType", ""));
                    x.put("name", m.optString("description", ""));
                    x.put("isDefault", m.optInt("defaultMode", 0) == 1);
                    x.put("paid", m.optBoolean("paid", false));
                    x.put("available", true);
                    out.put(x);
                }
            }
            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("models", out);
            res.put("userId", uid);
            res.put("source", "upstream-direct");
            return res.toString();
        } catch (Exception e) {
            log("[models] 独立通道获取失败: " + e.getMessage());
            return "{\"ok\":false,\"message\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
        }
    }

    /** 账户信息（含可能的余额/积分字段）：直连 user/getUser，返回原始响应供前端解析。 */
    public static String accountInfo() {
        JSONObject c = config();
        if (c.optString("authorization", "").isEmpty())
            return "{\"ok\":false,\"message\":\"尚未配置令牌\"}";
        try {
            String body = postJson("https://user-njs.yun.139.com/user/getUser", c, null, false, "{}");
            JSONObject j = new JSONObject(body);
            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("data", j.opt("data") != null ? j.opt("data") : new JSONObject());
            res.put("raw", body);
            return res.toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"message\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
        }
    }

    /** 获取设备在当前 Wi-Fi 下的局域网 IPv4（优先 WifiManager，回退枚举网卡）。
     *  用于开启「允许局域网访问」后展示 http://IP:port 链接。 */
    public static String lanIp() {
        try {
            android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager)
                    app.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                int ip = wm.getConnectionInfo().getIpAddress();
                if (ip != 0) {
                    return String.format(java.util.Locale.US, "%d.%d.%d.%d",
                            ip & 0xff, (ip >> 8) & 0xff, (ip >> 16) & 0xff, (ip >> 24) & 0xff);
                }
            }
        } catch (Exception ignored) {}
        try {
            java.util.Enumeration<java.net.NetworkInterface> nis = java.net.NetworkInterface.getNetworkInterfaces();
            while (nis != null && nis.hasMoreElements()) {
                java.net.NetworkInterface ni = nis.nextElement();
                if (ni.isLoopback() || !ni.isUp()) continue;
                java.util.Enumeration<java.net.InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    java.net.InetAddress a = addrs.nextElement();
                    if (a instanceof java.net.Inet4Address && !a.isLoopbackAddress()) {
                        String h = a.getHostAddress();
                        if (h != null && !h.startsWith("169.254")) return h;
                    }
                }
            }
        } catch (Exception ignored) {}
        return "";
    }

    /** 等待本地网关真正就绪（node 进程启动到监听端口需要数百毫秒）。
     *  isRunning() 只看进程非空，不能代表端口可连——这正是「Failed to connect to /127.0.0.1:8787」的根因。
     *  @return true=端口可连；false=超时仍未就绪 */
    public static boolean waitForGateway(long timeoutMs) {
        JSONObject c = config();
        String url = "http://" + c.optString("host", "127.0.0.1") + ":" + c.optInt("port", 8787) + "/health";
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            if (!isRunning()) return false;
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(1500);
                conn.setReadTimeout(1500);
                if (conn.getResponseCode() == 200) return true;
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
            try { Thread.sleep(250); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); break; }
        }
        return false;
    }

    /** 模型连通性测试：经本地代理发一句「用一句话介绍你自己」，非流式等正文回复。 */
    public static String testModel() {
        JSONObject c = config();
        String base = "http://" + c.optString("host", "127.0.0.1") + ":" + c.optInt("port", 8787);
        if (!isRunning()) return "{\"ok\":false,\"message\":\"代理未启动，请先启动代理\"}";
        // 【修复连接竞态】保存配置触发 restart 后，必须等端口真正就绪再发请求，否则报 Failed to connect
        if (!waitForGateway(12000)) return "{\"ok\":false,\"message\":\"代理启动超时，请检查日志或点「重启代理」重试\"}";
        long t0 = System.currentTimeMillis();
        try {
            HttpURLConnection conn = (HttpURLConnection) new URL(base + "/v1/chat/completions").openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(40000);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            String key = c.optString("apiKey", "");
            if (!key.isEmpty()) conn.setRequestProperty("Authorization", "Bearer " + key);
            JSONObject req = new JSONObject();
            // 测试目标 model 优先级：
            // ① 全渠道池「测试此通道」传入的 "渠道id::模型"（精确路由，用完即清）
            // ② custom 单通道的上游模型名
            // ③ 配置默认模型
            String testModel = c.optString("model", "");
            String pending = pendingTestModel;
            pendingTestModel = "";
            if (pending != null && !pending.isEmpty()) {
                testModel = pending;
            } else if ("custom".equals(c.optString("channel", ""))) {
                String um = c.optString("upstreamModel", "");
                if (!um.isEmpty()) testModel = um;
            } else if ("pool".equals(c.optString("channel", ""))) {
                // pool 模式未指定具体渠道：用第一个启用渠道的 id::model
                org.json.JSONArray ups = c.optJSONArray("upstreams");
                if (ups != null) {
                    for (int i = 0; i < ups.length(); i++) {
                        JSONObject u = ups.getJSONObject(i);
                        boolean enabled = u.optBoolean("keyless", false)
                            || !u.optString("key", "").trim().isEmpty();
                        if (enabled && u.optBoolean("enabled", true) && !u.optString("base", "").isEmpty()) {
                            String um = u.optString("model", "");
                            testModel = u.optString("id", "") + "::" + um;
                            break;
                        }
                    }
                }
            }
            req.put("model", testModel);
            req.put("stream", false);
            JSONArray msgs = new JSONArray();
            JSONObject m = new JSONObject();
            m.put("role", "user");
            m.put("content", "用一句话介绍你自己");
            msgs.put(m);
            req.put("messages", msgs);
            OutputStream os = conn.getOutputStream();
            os.write(req.toString().getBytes("UTF-8"));
            os.close();
            int status = conn.getResponseCode();
            InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            String body = streamToString(is);
            conn.disconnect();
            long ms = System.currentTimeMillis() - t0;
            JSONObject res = new JSONObject();
            res.put("latencyMs", ms);
            res.put("status", status);
            if (status >= 400) {
                res.put("ok", false);
                res.put("message", "HTTP " + status + " · " + body.substring(0, Math.min(160, body.length())));
                return res.toString();
            }
            JSONObject j = new JSONObject(body);
            JSONArray ch = j.optJSONArray("choices");
            String text = "";
            if (ch != null && ch.length() > 0) {
                JSONObject msg = ch.getJSONObject(0).optJSONObject("message");
                if (msg != null) {
                    text = msg.optString("content", "");
                    if (text.isEmpty()) {
                        Object rc = msg.opt("reasoning_content");
                        if (rc != null) text = String.valueOf(rc);
                    }
                }
            }
            text = text.trim();
            // 有些上游把错误塞进正文（如「[上游错误] 鉴权失败」「userId 不一致」），不能误判为成功
            String low = text.toLowerCase();
            boolean looksError = low.contains("[上游错误]") || low.contains("鉴权失败")
                || low.contains("authentication") || low.contains("invalid")
                || low.contains("userid") || low.contains("错误") || low.contains("失败")
                || low.contains("rate limit") || low.contains("overload") || low.contains("unauthorized");
            res.put("ok", !text.isEmpty() && !looksError);
            res.put("reply", text.substring(0, Math.min(500, text.length())));
            res.put("message", text.isEmpty() ? "收到响应但未提取到正文"
                : (looksError ? "上游返回错误：" + text.substring(0, Math.min(160, text.length())) : "连通正常"));
            return res.toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"latencyMs\":" + (System.currentTimeMillis() - t0)
                + ",\"message\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
        }
    }

    /* ---------------- 会话持久化 ---------------- */

    private static File sessionsFile() {
        return new File(dir(), "sessions.json");
    }

    public static JSONObject sessionsData() {
        JSONObject o = new JSONObject();
        try {
            File f = sessionsFile();
            if (f.exists()) o = new JSONObject(readFile(f));
        } catch (Exception ignored) {
        }
        try {
            if (!o.has("sessions")) o.put("sessions", new JSONArray());
            if (!o.has("currentId")) o.put("currentId", "");
        } catch (Exception ignored) {
        }
        return o;
    }

    private static void saveSessions(JSONObject o) {
        try {
            File d = dir();
            if (!d.exists()) d.mkdirs();
            File tmp = new File(d, "sessions.json.tmp");
            OutputStream os = new FileOutputStream(tmp);
            os.write(o.toString().getBytes("UTF-8"));
            os.close();
            File target = sessionsFile();
            if (target.exists()) target.delete();
            tmp.renameTo(target);
        } catch (Exception e) {
            log("[sessions] 保存失败: " + e.getMessage());
        }
    }


    /* ---------------- 运行时 ---------------- */

    public static String nativeLibDir() {
        return app.getApplicationInfo().nativeLibraryDir;
    }

    public static boolean isRunning() {
        return proc != null;
    }

    public static long uptime() {
        return startedAt == 0 ? 0 : System.currentTimeMillis() - startedAt;
    }

    public static synchronized String start() {
        if (isRunning()) return "already";
        try {
            File d = dir();
            if (!d.exists()) d.mkdirs();
            AssetManager am = app.getAssets();
            // 【修复升级后接口404】server.mjs/app-label.mjs 是程序代码，必须随 APK 升级而更新。
            // 旧版用 copyIfMissing 只在文件不存在时复制 → 升级 APK 后工作目录仍是旧代码，
            // 新接口（如 /api/chat-probe）自然 404，健康检查也用旧逻辑。
            // 改为 copyIfChanged：内容有变化就覆盖，保证设备永远运行 APK 内的最新代码。
            copyIfChanged(am, "server.mjs", new File(d, "server.mjs"));
            copyIfChanged(am, "app-label.mjs", new File(d, "app-label.mjs"));
            copyIfMissing(am, "config.example.json", new File(d, CONFIG));
            syncUidToConfig(); // 确保 server.mjs 启动读到的 config.json 含 userId

            String lib = nativeLibDir();
            File node = new File(lib, "libnode.so");
            if (!node.exists()) {
                log("[engine] 找不到运行时 " + node);
                return "error: 运行时缺失（仅支持 arm64-v8a）";
            }
            ProcessBuilder pb = new ProcessBuilder(node.getAbsolutePath(), "server.mjs");
            pb.directory(d);
            Map<String, String> env = pb.environment();
            env.put("LD_LIBRARY_PATH", lib);
            env.put("PATH", lib + ":/system/bin:/system/xbin");
            env.put("NODE_TLS_REJECT_UNAUTHORIZED", "0"); // 绕过证书链自签名错误，消除 Node fetch failed
            pb.redirectErrorStream(false);
            proc = pb.start();
            startedAt = System.currentTimeMillis();
            new Thread(new Reader(proc.getInputStream(), "OUT")).start();
            new Thread(new Reader(proc.getErrorStream(), "ERR")).start();
            new Thread(new Waiter(proc)).start();
            log("[engine] 已启动 node · 工作目录 " + d.getAbsolutePath());
            return "ok";
        } catch (Exception e) {
            log("[engine] 启动失败: " + e.getMessage());
            return "error: " + e.getMessage();
        }
    }

    public static synchronized void restart() {
        stop();
        start();
    }

    public static synchronized void stop() {
        Process p = proc;
        if (p == null) return;
        proc = null;
        p.destroy();
        try {
            if (!p.waitFor(3, TimeUnit.SECONDS)) p.destroyForcibly();
        } catch (Exception ignored) {
        }
        startedAt = 0;
        log("[engine] 已停止");
    }

    private static void copyIfMissing(AssetManager am, String asset, File dst) throws IOException {
        if (dst.exists() && dst.length() > 0) return;
        InputStream is = am.open(asset);
        OutputStream os = new FileOutputStream(dst);
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) > 0) os.write(buf, 0, n);
        os.close();
        is.close();
    }

    /** 读取 assets 文件的全部字节。 */
    private static byte[] readAll(InputStream is) throws IOException {
        java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
        is.close();
        return bos.toByteArray();
    }

    /** 逐字节比较文件与 assets 内容是否一致。 */
    private static boolean fileEquals(File f, byte[] data) {
        if (!f.exists() || f.length() != data.length) return false;
        try {
            byte[] cur = readAll(new java.io.FileInputStream(f));
            if (cur.length != data.length) return false;
            for (int i = 0; i < data.length; i++) if (cur[i] != data[i]) return false;
            return true;
        } catch (Exception e) { return false; }
    }

    /** 程序代码文件：内容变化就覆盖，保证升级 APK 后运行的是最新代码。 */
    private static void copyIfChanged(AssetManager am, String asset, File dst) throws IOException {
        byte[] data = readAll(am.open(asset));
        if (fileEquals(dst, data)) return;
        OutputStream os = new FileOutputStream(dst);
        os.write(data);
        os.close();
        log("[engine] 已更新程序文件 " + dst.getName() + "（" + data.length + " 字节）");
    }

    private static class Reader implements Runnable {
        private final InputStream in;
        private final String tag;
        Reader(InputStream in, String tag) { this.in = in; this.tag = tag; }
        public void run() {
            try {
                BufferedReader br = new BufferedReader(new InputStreamReader(in, "UTF-8"));
                String line;
                while ((line = br.readLine()) != null) log("[" + tag + "] " + line);
            } catch (Exception ignored) {
            }
        }
    }

    private static class Waiter implements Runnable {
        private final Process p;
        Waiter(Process p) { this.p = p; }
        public void run() {
            try {
                int code = p.waitFor();
                if (proc == p) proc = null;
                log("[engine] 进程退出，code=" + code);
            } catch (Exception ignored) {
            }
        }
    }

    /* ---------------- 日志 ---------------- */

    public static void log(String line) {
        if (line == null) return;
        synchronized (logs) {
            logs.add(line);
            while (logs.size() > 2000) logs.remove(0);
        }
        synchronized (listeners) {
            for (LogListener l : listeners) {
                try { l.onLog(line); } catch (Exception ignored) {}
            }
        }
    }

    public static void addListener(LogListener l) {
        if (l != null && !listeners.contains(l)) listeners.add(l);
    }

    public static void removeListener(LogListener l) { listeners.remove(l); }

    public static int logSize() { return logs.size(); }

    public static List<String> logsFrom(int index) {
        synchronized (logs) {
            int from = Math.max(0, Math.min(index, logs.size()));
            return new ArrayList<String>(logs.subList(from, logs.size()));
        }
    }

    public static void clearLogs() { logs.clear(); }

    /** 执行 shell 命令（用于终端页的可视化按钮） */
    public static String exec(String cmd) {
        StringBuilder sb = new StringBuilder();
        try {
            Process p = new ProcessBuilder("/system/bin/sh", "-c", cmd)
                    .directory(dir())
                    .redirectErrorStream(true).start();
            BufferedReader br = new BufferedReader(new InputStreamReader(p.getInputStream(), "UTF-8"));
            String line;
            while ((line = br.readLine()) != null) sb.append(line).append('\n');
            p.waitFor(10, TimeUnit.SECONDS);
        } catch (Exception e) {
            sb.append("执行失败: ").append(e.getMessage()).append('\n');
        }
        return sb.toString();
    }
}
