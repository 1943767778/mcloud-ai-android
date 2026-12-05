/* 浏览器预览用的假原生桥：模拟网关进程、日志、配置、终端、独立通道与会话存储 */
(function () {
  var cfg = { host: '127.0.0.1', port: 8787, baseUrl: 'https://ai.yun.139.com', model: 'huoshan_deepseek_v4_1_flash', authorization: 'Basic cHJldmlldw==', userId: 'preview-user', adminToken: '', apiKey: '', authEnabled: false, channel: 'pool' };
  // 预览：全渠道池示例（免Key直接启用，需Key未配暂不启用）；真机由 app.js 的 syncUpstreams 从数据源生成
  cfg.upstreams = [
    { id: 'kilo', name: 'Kilo 免费池', base: 'https://api.kilo.ai/api/openrouter', key: '', model: 'kilo-auto/free', keyless: true, enabled: true, builtin: true },
    { id: 'llm7', name: 'LLM7', base: 'https://api.llm7.io/v1', key: '', model: 'default', keyless: true, enabled: true, builtin: true },
    { id: 'modelscope', name: 'ModelScope 魔搭', base: 'https://api-inference.modelscope.cn/v1', key: '', model: 'deepseek-ai/DeepSeek-V3', keyless: false, enabled: false, builtin: true },
    { id: 'zhipu', name: '智谱 GLM Flash', base: 'https://open.bigmodel.cn/api/paas/v4', key: '', model: 'glm-4.7-flash', keyless: false, enabled: false, builtin: true }
  ];
  var lines = [
    '[engine] 已启动 node · 工作目录 /data/user/0/com.mc.proxy/files/proxy',
    '[OUT] [config] 已加载 config.json',
    '[OUT] [models] 上游模型清单已更新：5 个',
    '[OUT] Server listening on http://127.0.0.1:8787',
    '[OUT] OpenAI compatible endpoint ready at /v1'
  ];
  var running = true, startAt = Date.now() - 90000;
  var sessions = [{ id: 's1', title: '预览对话', createdAt: Date.now() - 3600000, updatedAt: Date.now() - 1800000, messages: [] }];
  var currentId = 's1';
  var DEMO_MODELS = [
    { id: 'huoshan_deepseek_v4_1_flash', name: 'DeepSeek-V4.1-Flash', isDefault: true, available: true },
    { id: 'huoshan_glm_5_3', name: 'GLM-5.3', available: true },
    { id: 'blian_qwen38_max', name: 'qwen3.8-Max', available: true },
    { id: 'blian_qwen38_flash', name: 'qwen3.8-Flash', available: true },
    { id: 'blian_deepseek_v4_pro', name: 'DeepSeek-V4-Pro', paid: true, available: true },
    { id: 'moma_kimi_k3_1_pro', name: 'Kimi-K3.1-Pro', paid: true, available: false }
  ];
  function cb(id, obj) {
    setTimeout(function () {
      if (typeof window.__native === 'function') window.__native(id, JSON.stringify(obj));
    }, 160);
  }
  window.Native = {
    getVersion: function () { return '2.3.0'; },
    proxyList: function () { return JSON.stringify({ current: 'https://gh-proxy.com/', nodes: [
      { name: 'gh-proxy.com', prefix: 'https://gh-proxy.com/' },
      { name: 'ghproxy.cn', prefix: 'https://ghproxy.cn/' },
      { name: 'gh-proxy.net', prefix: 'https://gh-proxy.net/' },
      { name: 'ghproxy.felicity.land', prefix: 'https://ghproxy.felicity.land/' },
      { name: '直连 GitHub', prefix: '' }
    ] }); },
    setProxy: function () {},
    setCustomProxy: function () {},
    autoSelectProxy: function (id) { cb(id, { best: 'https://gh-proxy.com/', bestLatency: 320 }); },
    getRuntimeInfo: function () { return JSON.stringify({ abi: 'arm64-v8a', sdk: 33, libDir: '/data/app/lib/arm64', workDir: '/data/user/0/com.mc.proxy/files/proxy' }); },
    getConfig: function () { return JSON.stringify(cfg); },
    saveConfig: function (s) { try { cfg = JSON.parse(s); } catch (e) {} return true; },
    resetConfig: function () { cfg = { host: '127.0.0.1', port: 8787, model: 'huoshan_deepseek_v4_1_flash', authorization: 'Basic cHJldmlldw==', userId: 'preview-user' }; return true; },
    writeToken: function () { cfg.authorization = 'Basic cHJldmlldw=='; cfg.userId = 'preview-user'; return true; },
    resolveUserId: function () { if (!cfg.userId) cfg.userId = 'preview-user'; return cfg.userId || 'preview-user'; },
    openTokenLogin: function () { alert('预览模式：真机上会打开云盘网页登录页'); },
    fetchModelsDirect: function (id) { cb(id, { ok: true, models: DEMO_MODELS, userId: cfg.userId, source: 'upstream-direct' }); },
    checkUpdate: function (id) { cb(id, { ok: true, proxy: 'https://gh-proxy.com/', localVersion: '2.2.0', remoteVersion: '2.3.0', remoteCode: 7, hasUpdate: true, sha256: 'abc123', apkSize: 35432049, changelog: '1. 新增自动检查更新\n2. 支持 gh 代理自动测速选优\n3. 修复若干体验问题', apkUrl: 'https://github.com/1943767778/mcloud-ai-android/releases/download/v2.2.0/MCloudAI.apk', apkSize: 35651584, publishedAt: '2026-12-04' }); },
    benchmarkProxies: function (id) { cb(id, { best: 'https://gh-proxy.com/', bestLatency: 320, nodes: [
      { name: 'gh-proxy.com', prefix: 'https://gh-proxy.com/', latency: 320, ok: true },
      { name: 'ghproxy.cn', prefix: 'https://ghproxy.cn/', latency: 760, ok: true },
      { name: 'gh-proxy.net', prefix: 'https://gh-proxy.net/', latency: 1980, ok: true },
      { name: 'ghproxy.xyz', prefix: 'https://ghproxy.xyz/', latency: 2560, ok: true },
      { name: '直连 GitHub', prefix: '', latency: -1, ok: false }
    ] }); },
    getBestProxy: function () { return 'https://gh-proxy.com/'; },
    downloadUpdate: function (url, id, expectedSize, expectedSha) {
      var pct = 0;
      var t = setInterval(function () {
        pct += 7;
        cb(id, { type: 'progress', pct: pct, done: pct * 356515, total: 35651584 });
        if (pct >= 100) { clearInterval(t); cb(id, { type: 'done', ok: true, path: '/preview/MCloudAI.apk' }); }
      }, 120);
    },
    installApk: function () { alert('预览模式：真机上会调用系统安装器'); return true; },
    sessions: function (action, payload) {
      var p = {}; try { p = JSON.parse(payload); } catch (e) {}
      if (action === 'list') {
        return JSON.stringify({ sessions: sessions.map(function (s) {
          return { id: s.id, title: s.title, updatedAt: s.updatedAt, count: (s.messages || []).length };
        }), currentId: currentId });
      }
      if (action === 'new') {
        var s = { id: 's' + Date.now(), title: '新对话', createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
        sessions.push(s); currentId = s.id; return JSON.stringify(s);
      }
      if (action === 'open') {
        for (var i = 0; i < sessions.length; i++) if (sessions[i].id === p.id) { currentId = p.id; return JSON.stringify(sessions[i]); }
        return '{}';
      }
      if (action === 'save') {
        for (var j = 0; j < sessions.length; j++) if (sessions[j].id === p.id) { sessions[j] = p; break; }
        currentId = p.id; return '{"ok":true}';
      }
      if (action === 'rename') {
        for (var k = 0; k < sessions.length; k++) if (sessions[k].id === p.id) { sessions[k].title = p.title; sessions[k].updatedAt = Date.now(); }
        return '{"ok":true}';
      }
      if (action === 'delete') {
        sessions = sessions.filter(function (x) { return x.id !== p.id; });
        if (currentId === p.id) currentId = ''; return '{"ok":true}';
      }
      return '{"ok":false}';
    },
    startProxy: function () { running = true; startAt = Date.now(); lines.push('[engine] 已启动 node'); return 'ok'; },
    stopProxy: function () { running = false; lines.push('[engine] 已停止'); },
    restartProxy: function () { running = true; startAt = Date.now(); lines.push('[engine] 已重启'); return 'ok'; },
    startService: function () { lines.push('[engine] 后台常驻已开启'); },
    stopService: function () {},
    status: function () {
      return JSON.stringify({ running: running, host: cfg.host, lanEnabled: cfg.host === '0.0.0.0', port: cfg.port, model: cfg.model,
        configured: !!cfg.authorization, userIdConfigured: !!cfg.userId, account: '138****0000',
        expiry: '2026-12-11 14:00', uptime: running ? Date.now() - startAt : 0, logCount: lines.length });
    },
    getLanIp: function () { return '192.168.1.100'; },
    logs: function (from) { return JSON.stringify({ lines: lines.slice(from), next: lines.length }); },
    clearLogs: function () { lines = []; },
    exec: function (cmd) { return '$ ' + cmd + '\n（预览模式：命令未真正执行）\n'; },
    nodeVersion: function () { return 'v26.13.1'; },
    copy: function (t) { if (navigator.clipboard) navigator.clipboard.writeText(t); },
    cancel: function () {},
    testModel: function (id) { setTimeout(function () { cb(id, { ok: true, latencyMs: 320, reply: '我是混元，一个由腾讯开发的AI助手。' }); }, 300); },
    cleanupApks: function () { return JSON.stringify({ ok: true, deleted: 0 }); },
    packageInfo: function () { return JSON.stringify({ exists: false, pkgCode: 0, curCode: 6, obsolete: false }); },
    request: function (method, path, body, id) {
      if (path === '/health') return cb(id, { type: 'result', status: 200, body: JSON.stringify({
        ok: true, service: 'mcloud-ai-proxy', version: 2, model: cfg.model, models: ['deepseek-v4.1-flash', 'qwen3.8-max']
      }) });
      if (path === '/v1/models') return cb(id, { type: 'result', status: 200, body: JSON.stringify({
        object: 'list', data: [{ id: 'deepseek-v4.1-flash' }, { id: 'qwen3.8-max' }]
      }) });
      if (path.indexOf('/api/chat-probe') === 0) {
        var mm = path.match(/[?&]model=([^&]+)/);
        var model = mm ? decodeURIComponent(mm[1]) : cfg.model;
        var bad = /pro|paid|glm_5_2/i.test(model);
        return cb(id, { type: 'result', status: 200, body: JSON.stringify(bad
          ? { ok: false, model: model, firstTokenMs: 0, latencyMs: 20000, reply: '', error: '首字超时（>20s 无输出）' }
          : { ok: true, model: model, firstTokenMs: 320, latencyMs: 620, reply: '我是混元，一个由腾讯开发的AI助手。', error: '' }) });
      }
      if (path.indexOf('/api/bench-models') === 0) {
        var demo = [
          { id: 'deepseek-v4.1-flash', name: '中国移动 · DeepSeek', channel: 'mcloud', ok: true, firstTokenMs: 320, latencyMs: 812, preview: '我是混元，一个由腾讯开发的AI助手。' },
          { id: 'qwen3.8-max', name: '中国移动 · Qwen3.8', channel: 'mcloud', ok: true, firstTokenMs: 540, latencyMs: 1340, preview: '你好，我是通义千问。' },
          { id: 'glm-5.3', name: '中国移动 · GLM-5.3', channel: 'mcloud', ok: false, firstTokenMs: 0, latencyMs: 20000, error: '首字超时（>20s 无输出）' }
        ];
        return cb(id, { type: 'result', status: 200, body: JSON.stringify({
          ok: true, total: demo.length, okCount: 2, failCount: 1, avgMs: 1076, avgFirstMs: 430, minMs: 812, maxMs: 1340, elapsedMs: 5400, results: demo
        }) });
      }
      return cb(id, { type: 'result', status: 200, body: '{"ok":true}' });
    },
    chat: function (payload, id) {
      var reply = '这是**浏览器预览**的演示回复，真机上会由本机网关实时流式输出。\n\n```js\nconsole.log("云犀网关")\n```';
      var parts = reply.match(/[\s\S]{1,12}/g) || [], i = 0;
      var t = setInterval(function () {
        if (i < parts.length) cb(id, { type: 'data', data: JSON.stringify({ choices: [{ delta: { content: parts[i++] } }] }) });
        else { clearInterval(t); cb(id, { type: 'done' }); }
      }, 30);
    }
  };
  var s = document.createElement('script');
  s.src = '../assets/app.js';
  document.body.appendChild(s);
})();
