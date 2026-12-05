/* ===== 王靖博网关 · 前端逻辑 v2.1 ===== */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var N = window.Native;
  var hasNative = !!(N && typeof N.request === 'function');
  var seq = 0, pending = {}, cfg = {};
  var logCursor = 0, refreshing = false, theme = 'dark';
  var models = [];
  var authEnabled = false; // 访问密钥校验开关：false 或 key 留空 => 免密（OpenAI 格式一致）
  var lanEnabled = false;  // 允许局域网访问：开启后网关绑定 0.0.0.0 并展示局域网链接
  var benchResults = {};   // 测速结果按模型 id 存，直接内联显示在每个模型卡片里
  var benchRunning = false;

  /* ---------- 原生回调 ---------- */
  window.__native = function (id, raw) {
    var fn = pending[id]; if (!fn) return;
    var d; try { d = JSON.parse(raw); } catch (e) { return; }
    fn(d);
  };
  function cbOnce(fn) {
    var id = 'c' + (++seq);
    pending[id] = function (r) { delete pending[id]; fn(r); };
    return id;
  }
  // 多次回调（如下载进度）：不自动删除，由调用方在结束时清理
  function cbPersistent(fn) {
    var id = 'c' + (++seq);
    pending[id] = fn;
    return id;
  }

  /* ---------- 网络 ---------- */
  function api(method, path, body) {
    if (hasNative) {
      return new Promise(function (resolve, reject) {
        var id = 'c' + (++seq);
        pending[id] = function (r) {
          if (r.type === 'result') {
            delete pending[id];
            if (r.status >= 200 && r.status < 300) {
              var d = r.body; try { d = JSON.parse(r.body); } catch (e) {}
              resolve({ status: +r.status, data: d });
            } else {
              var msg = String(r.body || '');
              try { var j = JSON.parse(r.body); msg = j.error && j.error.message || msg; } catch (e) {}
              reject(new Error('HTTP ' + r.status + ' · ' + msg.slice(0, 160)));
            }
          } else if (r.type === 'error') { delete pending[id]; reject(new Error(r.message)); }
        };
        N.request(method, path, body || '', id);
      });
    }
    return fetch('http://127.0.0.1:8787' + path, {
      method: method, headers: { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : (body || undefined)
    }).then(function (r) { return r.text().then(function (t) {
      var d = t; try { d = JSON.parse(t); } catch (e) {}
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return { status: r.status, data: d };
    }); });
  }

  /* ---------- 工具 ---------- */
  function toast(msg, kind) {
    var el = $('#toast'); el.textContent = msg;
    el.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(toast._t); toast._t = setTimeout(function () { el.className = 'toast'; }, 2600);
  }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function status(kind, text) {
    $('#statusChip').className = 'status-chip' + (kind ? ' ' + kind : '');
    $('#statusText').textContent = text;
  }
  function showPage(name) {
    $$('.page').forEach(function (p) { p.classList.toggle('is-active', p.id === 'page-' + name); });
    $$('.tab').forEach(function (t) { t.classList.toggle('is-active', t.dataset.page === name); });
    if (name === 'usage') loadUsage();
  }
  $$('.tab').forEach(function (t) { t.addEventListener('click', function () { showPage(t.dataset.page); }); });
  $$('[data-goto]').forEach(function (b) { b.addEventListener('click', function () { showPage(b.dataset.goto); }); });
  function openSheet(id, on) { $(id).classList.toggle('open', on !== false); }

  /* ---------- 状态与日志 ---------- */
  function runtimeStatus() {
    if (!hasNative) return { running: true, host: '127.0.0.1', port: 8787, model: 'huoshan_deepseek_v4_1_flash', configured: true, userIdConfigured: true, expiry: '', uptime: 3600000, logCount: 0 };
    try { return JSON.parse(N.status()); } catch (e) { return {}; }
  }
  function refreshStatus() {
    if (refreshing) return; refreshing = true;
    var st = runtimeStatus();
    // 本机地址始终显示 127.0.0.1（局域网绑定 0.0.0.0 时不下发这个内部地址）
    var addr = '127.0.0.1:' + (st.port || 8787);
    $('#heroAddr').textContent = addr;
    $('#statPort').textContent = st.port || '—';
    $('#statModel').textContent = st.model || '默认';
    $('#statToken').textContent = st.configured ? (st.userIdConfigured ? '已配置' : '缺 userId') : '未配置';
    $('#statToken').className = st.configured && st.userIdConfigured ? 'ok' : 'bad';
    $('#statLogs').textContent = st.logCount || 0;
    $('#tokenStatus').innerHTML = st.configured
      ? '✓ 令牌已配置' + (st.userIdConfigured ? ' · userId 已就绪（持久保存）' : ' · <span style="color:var(--warn)">userId 补全中，后台自动重试…</span>') + (st.expiry ? '<br>到期 ' + esc(st.expiry) : '')
      : '<span style="color:var(--bad)">✕ 尚未配置令牌</span>';
    if (st.uptime) {
      var sec = Math.floor(st.uptime / 1000);
      $('#heroUptime').textContent = '已运行 ' + Math.floor(sec / 60) + ' 分 ' + (sec % 60) + ' 秒';
    } else $('#heroUptime').textContent = st.running ? '刚启动' : '等待启动';
    $('#heroState').textContent = st.running ? '代理进程运行中' : '代理已停止';
    $('#heroIcon').classList.toggle('running', !!st.running);
    var btn = $('#powerBtn');
    btn.classList.toggle('stop', !!st.running);
    btn.innerHTML = '<svg><use href="#' + (st.running ? 'i-stop' : 'i-play') + '"/></svg><span>' + (st.running ? '停止代理' : '启动代理') + '</span>';
    // 局域网链接：仅在开启「允许局域网访问」且代理运行中展示
    var lanBox = $('#lanBox');
    if (lanBox) {
      var showLan = !!st.running && st.lanEnabled === true;
      lanBox.style.display = showLan ? '' : 'none';
      if (showLan) {
        var lanIp = (hasNative && typeof N.getLanIp === 'function') ? N.getLanIp() : '192.168.1.100';
        var lanAddr = 'http://' + (lanIp || '<设备IP>') + ':' + (st.port || 8787);
        $('#lanLink').textContent = lanAddr;
        $('#lanLink').href = lanAddr;
      }
    }

    api('GET', '/health', '').then(function () {
      status(st.running ? 'online' : '', st.running ? '运行中 · 已连接' : '服务可访问');
    }).catch(function () {
      status(st.running ? '' : 'offline', st.running ? '进程启动中…' : '已停止');
    }).then(function () { refreshing = false; });
  }
  function pollLogs() {
    if (!hasNative) return;
    try {
      var d = JSON.parse(N.logs(logCursor));
      if (d.lines && d.lines.length) {
        var text = d.lines.join('\n');
        var pv = $('#previewLogs');
        pv.textContent = (pv.textContent === '等待日志…' ? '' : pv.textContent + '\n') + text;
        pv.scrollTop = pv.scrollHeight;
        var out = $('#logOut');
        if (out.textContent === '等待日志…') out.textContent = '';
        out.textContent += (out.textContent ? '\n' : '') + text;
        if ($('#autoScroll').checked) out.scrollTop = out.scrollHeight;
      }
      logCursor = d.next || logCursor;
      $('#statLogs').textContent = d.next || 0;
    } catch (e) {}
  }
  setInterval(pollLogs, 900);
  setInterval(refreshStatus, 5000);

  /* ---------- 控制台 ---------- */
  $('#powerBtn').addEventListener('click', function () {
    if (!hasNative) { toast('预览模式不能真正启动代理'); return; }
    var st = runtimeStatus();
    if (st.running) { N.stopProxy(); N.stopService(); toast('代理已停止'); }
    else { var r = N.startProxy(); toast(r === 'ok' ? '代理已启动 ✓' : r, r === 'ok' ? 'ok' : 'bad'); }
    setTimeout(refreshStatus, 900);
  });
  $('#restartBtn').addEventListener('click', function () {
    if (!hasNative) return;
    N.restartProxy(); toast('已重启代理', 'ok'); setTimeout(refreshStatus, 1200);
  });
  $('#backgroundBtn').addEventListener('click', function () {
    if (!hasNative) return;
    N.startService(); toast('已开启后台常驻', 'ok'); setTimeout(refreshStatus, 900);
  });
  $$('.action').forEach(function (b) {
    b.addEventListener('click', function () {
      var a = b.dataset.act;
      if (a === 'health') {
        runDiagnosis();
      } else if (a === 'models') { showModelSheet(); }
      else if (a === 'token') { showPage('config'); }
      else if (a === 'update') { openUpdateSheet(); }
      else if (a === 'copyaddr') {
        var st = runtimeStatus();
        var addr = 'http://' + (st.host || '127.0.0.1') + ':' + (st.port || 8787) + '/v1';
        if (hasNative) N.copy(addr); else if (navigator.clipboard) navigator.clipboard.writeText(addr);
        toast('已复制 ' + addr, 'ok');
      }
    });
  });

  /* ---------- 终端 ---------- */
  function runCmd(cmd) {
    var out = $('#termOut');
    out.textContent += '\n$ ' + cmd + '\n';
    if (!hasNative) { out.textContent += '（预览模式不支持执行命令）\n'; return; }
    var res = cmd === '__nodever' ? N.nodeVersion() : N.exec(cmd);
    out.textContent += (res || '(无输出)') + '\n';
    out.scrollTop = out.scrollHeight;
  }
  $$('.cmd').forEach(function (b) { b.addEventListener('click', function () { runCmd(b.dataset.cmd); }); });
  $('#runCmd').addEventListener('click', function () {
    var v = $('#cmdInput').value.trim(); if (v) { runCmd(v); $('#cmdInput').value = ''; }
  });
  $('#cmdInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('#runCmd').click(); });
  $('#clearTerm').addEventListener('click', function () { $('#termOut').textContent = '$ '; });
  if (hasNative) $('#nodeVer').textContent = N.nodeVersion();

  /* ---------- 配置 ---------- */
  function loadConfig() {
    try { cfg = hasNative ? JSON.parse(N.getConfig()) : { host: '127.0.0.1', port: 8787, model: 'huoshan_deepseek_v4_1_flash' }; }
    catch (e) { cfg = {}; }
    // 监听地址由「允许局域网访问」开关决定；host 输入框已隐藏
    // 本机始终可通过 127.0.0.1 访问，开启局域网时网关额外绑定 0.0.0.0
    if (cfg.lanEnabled === true) cfg.host = '0.0.0.0';
    else { cfg.host = '127.0.0.1'; delete cfg.lanEnabled; }
    lanEnabled = cfg.host === '0.0.0.0';
    var cfgHost = $('#cfgHost'); if (cfgHost) cfgHost.value = cfg.host;
    $('#cfgPort').value = cfg.port || 8787;
    // 局域网访问开关
    var lanSw = $('#lanSwitch'); if (lanSw) lanSw.classList.toggle('on', lanEnabled);
    var lanLb = $('#lanLabel'); if (lanLb) lanLb.textContent = lanEnabled
      ? '开启 · 同一局域网设备可访问本机代理'
      : '关闭 · 仅本机 127.0.0.1 可访问';
    // 默认模型：按钮展示，名称从模型列表解析
    var mn = $('#cfgModelName'); if (mn) mn.textContent = cfg.model ? prettyModel(cfg.model) + '（' + cfg.model + '）' : '点击选择…';
    $('#cfgBaseUrl').value = cfg.baseUrl || '';
    $('#cfgApiKey').value = cfg.apiKey || '';
    $('#cfgAdmin').value = cfg.adminToken || '';
    // 访问密钥开关
    authEnabled = cfg.authEnabled === true;
    var authSw = $('#authSwitch'); if (authSw) authSw.classList.toggle('on', authEnabled);
    var authLb = $('#authLabel'); if (authLb) authLb.textContent = authEnabled
      ? '开启 · 客户端需带一致的 Bearer Key（Key 留空仍免密）'
      : '关闭 · 免密访问，任何 Bearer 都能列模型/对话';
    // 单供应商版：清理旧配置里残留的多供应商字段，确保只走中国移动
    if (cfg.channel && cfg.channel !== 'mcloud') cfg.channel = 'mcloud';
    if (cfg.upstreams) delete cfg.upstreams;
    if (cfg.groups) delete cfg.groups;
    $('#rawCfg').value = JSON.stringify(cfg, null, 2);
    theme = cfg.theme || 'dark';
    document.body.dataset.theme = theme;
    $('#themeLabel').textContent = theme === 'light' ? '浅色 · 当前' : '深色 · 当前';
    if (hasNative) {
      try {
        var ri = JSON.parse(N.getRuntimeInfo());
        $('#archText').textContent = (ri.abi || '?') + ' · SDK ' + (ri.sdk || '?');
      } catch (e) {}
      $('#verText').textContent = N.getVersion();
    }
  }
  $('#saveCfg').addEventListener('click', function () {
    // 监听地址由开关决定：开启局域网 => 0.0.0.0（含 127.0.0.1），否则仅本机
    if (lanEnabled) { cfg.host = '0.0.0.0'; cfg.lanEnabled = true; }
    else { cfg.host = '127.0.0.1'; delete cfg.lanEnabled; }
    cfg.port = parseInt($('#cfgPort').value, 10) || 8787;
    // cfg.model 由模型抽屉选择，不从输入框读取
    cfg.baseUrl = $('#cfgBaseUrl').value.trim().replace(/\/+$/, '');
    cfg.apiKey = $('#cfgApiKey').value.trim();
    cfg.authEnabled = !!authEnabled;
    cfg.adminToken = $('#cfgAdmin').value.trim();
    // 单供应商版：不写入渠道池字段
    cfg.channel = 'mcloud';
    if (cfg.upstreams) delete cfg.upstreams;
    if (cfg.groups) delete cfg.groups;
    cfg.theme = theme;
    if (hasNative && N.saveConfig(JSON.stringify(cfg))) { toast('配置已保存，代理已重启', 'ok'); }
    else toast('保存失败');
    $('#rawCfg').value = JSON.stringify(cfg, null, 2);
    refreshStatus();
  });
  $('#saveRaw').addEventListener('click', function () {
    try {
      var o = JSON.parse($('#rawCfg').value);
      if (hasNative && N.saveConfig(JSON.stringify(o))) { toast('JSON 已保存', 'ok'); loadConfig(); }
      else toast('保存失败', 'bad');
    } catch (e) { toast('JSON 格式错误', 'bad'); }
  });
  $('#resetCfg').addEventListener('click', function () {
    if (hasNative && N.resetConfig()) { toast('已恢复默认配置', 'ok'); loadConfig(); }
  });
  $('#themeToggle').addEventListener('click', function () {
    theme = theme === 'light' ? 'dark' : 'light';
    document.body.dataset.theme = theme;
    $('#themeLabel').textContent = theme === 'light' ? '浅色 · 当前' : '深色 · 当前';
    cfg.theme = theme;
    if (hasNative) N.saveConfig(JSON.stringify(cfg));
  });
  // 访问密钥校验开关（只切换 UI 状态，点「保存配置」才持久化；与 OpenAI 格式一致：留空 Key 免密）
  $('#authToggle').addEventListener('click', function () {
    authEnabled = !authEnabled;
    var sw = $('#authSwitch'); if (sw) sw.classList.toggle('on', authEnabled);
    var lb = $('#authLabel'); if (lb) lb.textContent = authEnabled
      ? '开启 · 客户端需带一致的 Bearer Key（Key 留空仍免密）'
      : '关闭 · 免密访问，任何 Bearer 都能列模型/对话';
    toast(authEnabled ? '已开启密钥校验（记得保存）' : '已关闭密钥校验 · 免密（记得保存）', 'ok');
  });
  // 局域网访问开关（只切换 UI，点「保存配置」才持久化；开启后网关绑定 0.0.0.0）
  var lanToggle = $('#lanToggle');
  if (lanToggle) lanToggle.addEventListener('click', function () {
    lanEnabled = !lanEnabled;
    var sw = $('#lanSwitch'); if (sw) sw.classList.toggle('on', lanEnabled);
    var lb = $('#lanLabel'); if (lb) lb.textContent = lanEnabled
      ? '开启 · 同一局域网设备可访问本机代理'
      : '关闭 · 仅本机 127.0.0.1 可访问';
    toast(lanEnabled ? '已开启局域网访问（记得保存并重启代理）' : '已关闭局域网访问（记得保存）', 'ok');
  });
  // 复制局域网链接
  var copyLan = $('#copyLan'); if (copyLan) copyLan.addEventListener('click', function () {
    var a = $('#lanLink'); if (!a) return;
    var url = a.textContent;
    if (hasNative && typeof N.copy === 'function') N.copy(url);
    else if (navigator.clipboard) navigator.clipboard.writeText(url);
    toast('局域网地址已复制', 'ok');
  });
  // 令牌配置弹窗：网页抓取 / 手动粘贴 二选一
  $('#configToken').addEventListener('click', function () { openSheet('#tokenSheet', true); });
  $('#choiceWeb').addEventListener('click', function () {
    openSheet('#tokenSheet', false);
    if (hasNative) N.openTokenLogin(); else toast('预览模式：真机上会打开云盘网页登录页');
  });
  $('#choiceManual').addEventListener('click', function () {
    $('#manualTokenBox').classList.add('show');
  });
  $('#writeToken').addEventListener('click', function () {
    var t = $('#tokenText').value.trim(); if (!t) { toast('请先粘贴令牌'); return; }
    if (!hasNative || N.writeToken(t)) {
      toast('令牌已写入 ✓，userId 正在后台自动补全', 'ok');
      $('#tokenText').value = ''; openSheet('#tokenSheet', false);
      refreshStatus(); loadConfig(); pollUserId();
    } else toast('未识别到有效令牌', 'bad');
  });
  // 手动补全兜底（隐藏入口，自动化失败时可用）
  $('#resolveUid').addEventListener('click', function () {
    if (!hasNative) { toast('预览模式不支持'); return; }
    toast('正在从上游补全 userId…');
    var id = N.resolveUserId();
    if (id) { toast('userId 已补全并持久化 ✓', 'ok'); refreshStatus(); }
    else toast('暂时补不全，后台会自动重试', 'bad');
  });
  // 前端轮询：自动化补全过程刷新状态显示
  function pollUserId() {
    var n = 0, t = setInterval(function () {
      refreshStatus();
      if (++n >= 12 || (N && JSON.parse(N.status() || '{}').userIdConfigured)) clearInterval(t);
    }, 3000);
  }
  if (hasNative) pollUserId();

  $('#clearLogs').addEventListener('click', function () {
    if (hasNative) N.clearLogs();
    logCursor = 0; $('#logOut').textContent = ''; $('#previewLogs').textContent = '';
    toast('日志已清空', 'ok');
  });
  $('#copyLogs').addEventListener('click', function () {
    var t = $('#logOut').textContent;
    if (hasNative) N.copy(t); else if (navigator.clipboard) navigator.clipboard.writeText(t);
    toast('日志已复制', 'ok');
  });

  /* ---------- 自动更新向导 ---------- */
  var latestApk = null, latestSha = '', latestSize = 0, chosenProxy = null;
  function updStatus(html) { $('#updateStatus').innerHTML = html; }

  // 打开更新弹窗：默认展示"选择代理"步骤
  function openUpdateSheet(auto) {
    $('#updateSheet').classList.add('open');
    $('#updateSheet').setAttribute('aria-hidden', 'false');
    $('#updStepProxy').style.display = '';
    $('#updStepCheck').style.display = 'none';
    $('#updInstallBox').style.display = 'none';
    $('#updProgress').className = 'download-wrap';
    $('#updDownloadWrap').style.display = 'none';
    $('#updChangelog').innerHTML = '';
    $('#updCheckStatus').innerHTML = '准备检查…';
    loadProxyList();
  }
  // 自动检查（进入软件时静默）：不弹窗，发现新版本才轻提示
  function autoCheckUpdate() {
    if (!hasNative) return;
    var id = cbOnce(function (r) {
      if (!r || !r.ok) return; // 静默失败，不打扰
      var v = r.remoteVersion || '?';
      if (r.hasUpdate) {
        latestApk = r.apkUrl;
        latestSha = r.sha256 || '';
        latestSize = r.apkSize || 0;
        updStatus('发现新版本 <span class="new">v' + esc(v) + '</span> · 当前 v' + esc(r.localVersion));
        toast('发现新版本 v' + v + ' · 点此更新', 'ok');
      } else {
        updStatus('✓ 已是最新版本 v' + esc(v));
      }
    });
    N.checkUpdate(id);
  }

  // 代理列表：自动选择 / 内置节点 / 自定义
  function loadProxyList() {
    var box = $('#updProxyList');
    if (!hasNative || typeof N.proxyList !== 'function') {
      box.innerHTML = '<div class="upd-proxy-item selected"><span class="upi-radio"></span><span class="upi-body"><strong>gh-proxy.com</strong><small>https://gh-proxy.com/</small></span></div>';
      return;
    }
    try {
      var d = JSON.parse(N.proxyList());
      var nodes = d.nodes || [], cur = d.current || '';
      box.innerHTML = nodes.map(function (n) {
        var sel = n.prefix === cur;
        return '<button class="upd-proxy-item' + (sel ? ' selected' : '') + '" type="button" data-proxy="' + esc(n.prefix) + '">'
          + '<span class="upi-radio"></span><span class="upi-body"><strong>' + esc(n.name) + '</strong><small>' + esc(n.prefix || '直连 GitHub') + '</small></span>'
          + '</button>';
      }).join('');
      $$('#updProxyList .upd-proxy-item').forEach(function (b) {
        b.addEventListener('click', function () {
          chosenProxy = b.dataset.proxy;
          if (hasNative) N.setProxy(chosenProxy);
          $$('#updProxyList .upd-proxy-item').forEach(function (x) { x.classList.remove('selected'); });
          b.classList.add('selected');
          toast('已选择代理：' + (b.querySelector('strong').textContent), 'ok');
        });
      });
      chosenProxy = cur;
    } catch (e) { box.innerHTML = '<div class="empty-hint">读取代理失败</div>'; }
  }
  $('#updAutoSelect').addEventListener('click', function () {
    if (!hasNative || typeof N.autoSelectProxy !== 'function') { toast('预览模式：已自动选择 gh-proxy.com', 'ok'); return; }
    var btn = $('#updAutoSelect'); btn.disabled = true; btn.textContent = '正在测速选择…';
    var id = cbOnce(function (r) {
      btn.disabled = false; btn.innerHTML = '<svg><use href="#i-bolt"/></svg>自动选择（测速选最优）';
      if (r && r.best) {
        chosenProxy = r.best;
        toast('已自动选择最优：' + (r.best || '直连'), 'ok');
        loadProxyList();
      } else toast('测速失败，请手动选择', 'bad');
    });
    N.autoSelectProxy(id);
  });
  $('#updUseCustom').addEventListener('click', function () {
    var v = $('#updCustomProxy').value.trim();
    if (!v) { toast('请输入代理前缀', 'bad'); return; }
    if (!/^https?:\/\//.test(v)) v = 'https://' + v;
    if (!v.endsWith('/')) v += '/';
    chosenProxy = v;
    if (hasNative && typeof N.setCustomProxy === 'function') N.setCustomProxy(v);
    toast('已使用自定义代理', 'ok');
    loadProxyList();
  });
  $('#updProxyNext').addEventListener('click', function () {
    $('#updStepProxy').style.display = 'none';
    $('#updStepCheck').style.display = '';
    doCheckUpdate();
  });

  // 步骤 2：检查更新
  function doCheckUpdate() {
    if (!hasNative) {
      $('#updCheckStatus').innerHTML = '当前版本 v2.3.0<br>发现新版本 v2.4.0（预览模拟）';
      $('#updChangelog').textContent = '1. 预览演示\n2. 真机上会读取线上 version.json';
      latestApk = 'https://example.invalid/MCloudAI.apk';
      $('#updDownloadWrap').style.display = '';
      return;
    }
    $('#updCheckStatus').innerHTML = '正在检查更新…';
    $('#updChangelog').innerHTML = '';
    $('#updDownloadWrap').style.display = 'none';
    var id = cbOnce(function (r) {
      if (!r || !r.ok) {
        // 连接超时：切回代理选择步骤，让用户选节点或自动测速
        if (r && r.needChoose) {
          $('#updStepCheck').style.display = 'none';
          $('#updStepProxy').style.display = '';
          loadProxyList();
          toast((r.message || '连接超时') + ' · 请选择代理', 'bad');
        } else {
          $('#updCheckStatus').innerHTML = '<span class="ui-bad">检查失败</span> · ' + esc((r && r.message) || '未知错误');
        }
        return;
      }
      var v = r.remoteVersion || '?';
      if (r.hasUpdate) {
        latestApk = r.apkUrl;
        latestSha = r.sha256 || '';
        latestSize = r.apkSize || 0;
        var size = r.apkSize ? ' · ' + (r.apkSize / 1048576).toFixed(1) + ' MB' : '';
        $('#updCheckStatus').innerHTML = '发现新版本 <span class="new">v' + esc(v) + '</span> · 当前 v' + esc(r.localVersion) + size;
        $('#updChangelog').textContent = r.changelog || '暂无更新说明';
        $('#updDownloadWrap').style.display = '';
        updStatus('发现新版本 <span class="new">v' + esc(v) + '</span> · 当前 v' + esc(r.localVersion));
      } else {
        $('#updCheckStatus').innerHTML = '✓ 已是最新版本 v' + esc(v);
        updStatus('✓ 已是最新版本 v' + esc(v));
      }
    });
    N.checkUpdate(id);
  }
  $('#checkUpdate').addEventListener('click', openUpdateSheet);
  $('#updDoCheck').addEventListener('click', doCheckUpdate);

  // 下载 + 进度 + 安装询问
  function startDownload() {
    if (!latestApk) { toast('没有可用的更新包', 'bad'); return; }
    $('#updProgress').className = 'download-wrap show';
    $('#updBar').style.width = '0';
    $('#updProgressText').textContent = '开始下载…';
    $('#updInstallBox').style.display = 'none';
    var id = cbPersistent(function (r) {
      if (r.type === 'progress') {
        var pct = (r.pct || 0) > 0 ? r.pct : 0;
        $('#updBar').style.width = pct + '%';
        var mb = r.done ? (r.done / 1048576).toFixed(1) + ' MB' : '';
        var totalMb = r.total && r.total > 0 ? ' / ' + (r.total / 1048576).toFixed(1) + ' MB' : '';
        $('#updProgressText').textContent = (pct > 0 ? pct + '% · ' : '') + mb + totalMb;
      } else if (r.type === 'done') {
        delete pending[id]; // 结束清理，避免内存泄漏
        if (r.ok) {
          $('#updBar').style.width = '100%';
          $('#updProgressText').textContent = '下载完成';
          $('#updInstallBox').style.display = '';
        } else {
          var why = String(r.path || '未知错误').replace(/^error:\s*/, '');
          $('#updProgressText').textContent = '下载失败：' + why;
          toast('下载失败：' + why, 'bad');
        }
      }
    });
    N.downloadUpdate(latestApk, id, latestSize, latestSha);
  }
  $('#updDownloadBtn').addEventListener('click', startDownload);
  $('#updInstall').addEventListener('click', function () {
    if (!hasNative || !N.installApk()) toast('无法自动安装，请允许安装未知来源', 'bad');
  });
  $('#updLater').addEventListener('click', function () { toast('安装包已保存，可稍后在通知栏安装', 'ok'); });

  // 配置页"测速节点"按钮：也打开更新向导的代理步骤
  $('#benchProxy').addEventListener('click', function () {
    openUpdateSheet();
    $('#updAutoSelect').click();
  });

  /* ---------- 模型（独立通道） ---------- */
  function prettyModel(code) {
    if (!code) return '';
    for (var i = 0; i < models.length; i++) if (models[i].id === code) return models[i].name || code;
    var known = { 'huoshan_deepseek_v4_1_flash':'DeepSeek-V4.1-Flash','huoshan_glm_5_3':'GLM-5.3',
      'blian_qwen38_max':'qwen3.8-Max','blian_qwen38_flash':'qwen3.8-Flash','blian_deepseek_v4_pro':'DeepSeek-V4-Pro',
      'blian_deepseek_v4_flash':'DeepSeek-V4-Flash','moma_glm_5_2':'GLM-5.2' };
    return known[code] || code;
  }
  function showModelSheet() {
    openSheet('#modelSheet', true);
    renderModels();
    loadModels(false);
  }
  $('#reloadModels').addEventListener('click', function () { loadModels(true); });
  $('#benchAllModels').addEventListener('click', function () { benchAllModels(); });
  // 配置页「默认模型」按钮：点击弹出模型抽屉选择
  var cfgModelBtn = $('#cfgModel'); if (cfgModelBtn) cfgModelBtn.addEventListener('click', function () { showModelSheet(); });
  $('#modelSearch').addEventListener('input', function () { renderModels($('#modelSearch').value); });
  // 一键测速：逐个模型调用 /api/chat-probe（与「开始测试」完全同一接口，规避长请求被原生层超时切断），
  // 严格串行；每个模型的结果就地写进它自己的卡片行，顶部只保留进度/汇总。
  function benchAllModels() {
    var btn = $('#benchAllModels'), box = $('#benchResult');
    if (!box || benchRunning) return;
    var targets = models.filter(function (m) { return m.id && m.available !== false; });
    if (!targets.length) { toast('没有可测的模型（先刷新模型列表）', 'bad'); return; }
    benchRunning = true;
    var oldTxt = btn.textContent; btn.disabled = true; btn.textContent = '测速中…';
    box.classList.add('show');
    var okCount = 0, firstSum = 0, firstN = 0, totalSum = 0, i = 0, t0 = Date.now();
    function progress() {
      box.innerHTML = '<div class="ui-title"><span class="ui-ok">⏳ 正在逐个测速</span>'
        + ' <span class="ui-meta">' + i + ' / ' + targets.length + ' · 每个结果实时显示在下方对应模型卡片里</span></div>'
        + '<div class="ui-changelog">流式请求「用一句话介绍你自己」，测首字输出耗时（TTFT）· 首字超时 20 秒 · 严格串行</div>';
    }
    progress();
    function finish() {
      benchRunning = false; btn.disabled = false; btn.textContent = oldTxt;
      var avgFirst = firstN ? Math.round(firstSum / firstN) : 0;
      var avgMs = okCount ? Math.round(totalSum / okCount) : 0;
      box.innerHTML = '<div class="ui-title"><span class="' + (okCount > 0 ? 'ui-ok' : 'ui-bad') + '">'
        + (okCount > 0 ? '✓' : '✕') + ' 测速完成</span> <span class="ui-meta">共 ' + targets.length
        + ' 个 · 成功 <span class="ui-ok">' + okCount + '</span> · 失败 <span class="ui-bad">' + (targets.length - okCount) + '</span></span></div>'
        + '<div class="ui-changelog">平均首字 <b>' + avgFirst + ' ms</b> · 平均总耗时 ' + avgMs + ' ms · 用时 '
        + Math.round((Date.now() - t0) / 1000) + 's。各模型速度与失败原因见下方对应卡片。</div>';
      toast('测速完成：' + okCount + '/' + targets.length + ' 可用 · 平均首字 ' + avgFirst + 'ms', okCount > 0 ? 'ok' : 'bad');
    }
    function step() {
      if (i >= targets.length) { finish(); return; }
      var id = targets[i++].id;
      progress();
      benchResults[id] = { state: 'running' };
      refreshBenchSlot(id);
      api('GET', '/api/chat-probe?model=' + encodeURIComponent(id), '').then(function (resp) {
        var r = (resp && resp.data) || resp || {};
        benchResults[id] = {
          ok: !!r.ok, firstTokenMs: r.firstTokenMs || 0, latencyMs: r.latencyMs || 0,
          preview: (r.reply || '').slice(0, 20), error: r.error || ''
        };
        if (r.ok) { okCount++; firstSum += r.firstTokenMs || 0; if (r.firstTokenMs) firstN++; totalSum += r.latencyMs || 0; }
        else console.warn('[测速失败] ' + id + '：' + (r.error || '未知错误'));
      }).catch(function (e) {
        benchResults[id] = { ok: false, error: e.message || '请求失败（网关未就绪）', latencyMs: 0 };
        console.warn('[测速失败] ' + id + '：' + (e.message || '请求失败'));
      }).then(function () {
        refreshBenchSlot(id);
        setTimeout(step, 0); // 严格串行：一个完成再测下一个
      });
    }
    step();
  }
  $$('[data-close]').forEach(function (b) {
    b.addEventListener('click', function () {
      var m = { model: '#modelSheet', token: '#tokenSheet', update: '#updateSheet' };
      var target = m[b.dataset.close];
      if (target) openSheet(target, false);
    });
  });
  function loadModels(force) {
    var list = $('#modelList');
    if (!hasNative) {
      models = [
        { id:'huoshan_deepseek_v4_1_flash', name:'DeepSeek-V4.1-Flash', isDefault:true, available:true },
        { id:'huoshan_glm_5_3', name:'GLM-5.3', available:true },
        { id:'blian_qwen38_max', name:'qwen3.8-Max', available:true },
        { id:'blian_deepseek_v4_pro', name:'DeepSeek-V4-Pro', paid:true, available:false }
      ];
      renderModels(); return;
    }
    if (!force && models.length) { renderModels(); return; }
    list.innerHTML = '<div class="loading">正在从上游拉取模型列表…</div>';
    var id = cbOnce(function (r) {
      if (r && r.ok) {
        models = r.models || [];
        renderModels();
        toast('已获取 ' + models.length + ' 个模型（独立通道）', 'ok');
      } else {
        list.innerHTML = '<div class="loading">' + esc((r && r.message) || '获取失败') + '</div>';
        toast('模型列表获取失败', 'bad');
      }
    });
    N.fetchModelsDirect(id);
  }
  function modelPicked(id) {
    var v = cfg.visibleModels;
    if (!Array.isArray(v) || !v.length) return true; // 空=默认全选
    return v.indexOf(id) >= 0;
  }
  function vendorOf(id) {
    var s = String(id || '');
    // 全渠道池：模型 id 形如 "kilo::kilo-auto/free" → 按渠道名分组（Kilo / LLM7 / …）
    var sep = s.indexOf('::');
    if (sep > 0) {
      var ch = s.slice(0, sep);
      var names = { kilo: 'Kilo 免费池', llm7: 'LLM7', ovh: 'OVHcloud', blockrun: 'BlockRun',
        opencode: 'OpenCode Zen', pollinations: 'Pollinations', modelscope: 'ModelScope 魔搭',
        zhipu: '智谱 GLM', siliconflow: '硅基流动', bailian: '阿里百炼', github: 'GitHub Models',
        groq: 'Groq', cerebras: 'Cerebras' };
      return names[ch] || ch;
    }
    if (s.indexOf('/') > 0) return s.split('/')[0];
    var m = s.match(/^([a-z]+)[-_]/i);
    return m ? m[1] : '其他';
  }
  // 单个模型卡片内的测速结果区：与「一键测速」共用 /api/chat-probe，结果就近显示
  function benchSlotHtml(id) {
    var r = benchResults[id];
    if (!r) return '';
    if (r.state === 'running') return '<span class="bench-run">⏳ 正在测速…</span>';
    if (r.ok) return '<span class="bench-ok">✓ 流式首字 ' + esc(r.firstTokenMs || 0) + ' ms</span>'
      + ' <span class="bench-meta">· 总耗时 ' + esc(r.latencyMs || 0) + ' ms</span>'
      + (r.preview ? '<span class="bench-meta">· ' + esc(r.preview) + '</span>' : '');
    return '<span class="bench-bad">✗ ' + esc(r.error || '测速失败') + '</span>';
  }
  function refreshBenchSlot(id) {
    var el = null;
    $$('#modelList .model-item').forEach(function (x) { if (models[+x.dataset.i] && models[+x.dataset.i].id === id) el = x; });
    if (!el) return;
    var slot = el.querySelector('.mi-bench'); if (slot) slot.innerHTML = benchSlotHtml(id);
    var b = el.querySelector('.mi-test'); if (b) b.classList.toggle('testing', !!(benchResults[id] && benchResults[id].state === 'running'));
  }
  function renderModels(filter) {
    var list = $('#modelList');
    if (!list) return;
    if (!models.length) { list.innerHTML = '<div class="loading">暂无模型（先在「模型源」选一个通道并测试）</div>'; return; }
    var cur = cfg.model || '';
    var q = String(filter || '').toLowerCase();
    var shown = models.map(function (m, i) { return { m: m, i: i }; })
      .filter(function (o) { return !q || String(o.m.id).toLowerCase().indexOf(q) >= 0 || String(o.m.name || '').toLowerCase().indexOf(q) >= 0; });
    if (!shown.length) { list.innerHTML = '<div class="loading">没有匹配的模型</div>'; return; }
    // 按供应商前缀分组
    var groups = {};
    shown.forEach(function (o) {
      var v = vendorOf(o.m.id);
      (groups[v] = groups[v] || []).push(o);
    });
    var keys = Object.keys(groups).sort(function (a, b) { return a.localeCompare(b); });
    var html = keys.map(function (v) {
      var items = groups[v].map(function (o) {
        var m = o.m, i = o.i;
        var active = m.id === cur;
        var picked = modelPicked(m.id);
        var badge = m.isDefault ? '<span class="mi-badge">默认</span>' : (m.paid || !m.available ? '<span class="mi-badge paid">需开通</span>' : '');
        var bres = benchResults[m.id];
        return '<div class="model-item' + (active ? ' active' : '') + (m.available === false ? ' disabled' : '') + '" data-i="' + i + '">'
          + '<label class="mi-check" title="暴露给 /v1/models"><input type="checkbox" data-pick="' + i + '"' + (picked ? ' checked' : '') + '></label>'
          + '<div class="mi-main"><span class="mi-name">' + esc(m.name || prettyModel(m.id)) + '</span><span class="mi-id">' + esc(m.id) + '</span>'
          + '<div class="mi-bench">' + benchSlotHtml(m.id) + '</div></div>'
          + badge
          + '<button class="mi-test' + (bres && bres.state === 'running' ? ' testing' : '') + '" data-test="' + i + '" title="只测这个模型（流式首字）" type="button">测</button>'
          + '</div>';
      }).join('');
      return '<div class="model-group"><div class="mg-title">' + esc(v) + ' <span class="ui-meta">' + groups[v].length + '</span></div>' + items + '</div>';
    }).join('');
    list.innerHTML = html;
    $$('#modelList .mi-check input').forEach(function (cb) {
      cb.addEventListener('click', function (e) { e.stopPropagation(); });
      cb.addEventListener('change', function () {
        var m = models[+cb.dataset.pick];
        if (!m || !m.id) return;
        if (!Array.isArray(cfg.visibleModels) || !cfg.visibleModels.length) {
          cfg.visibleModels = models.map(function (x) { return x.id; });
        }
        var idx = cfg.visibleModels.indexOf(m.id);
        if (cb.checked && idx < 0) cfg.visibleModels.push(m.id);
        else if (!cb.checked && idx >= 0) cfg.visibleModels.splice(idx, 1);
        markPickDirty(true);
      });
    });
    $$('#modelList .model-item').forEach(function (el) {
      el.addEventListener('click', function () {
        var m = models[+el.dataset.i];
        if (!m || !m.id) return;
        if (m.available === false) { toast('该模型当前账号未开通', 'bad'); return; }
        switchModel(m.id, m.name);
      });
    });
    // 单个模型测速：与测试页 / 一键测速用同一个 /api/chat-probe，结果就地显示
    $$('#modelList .mi-test').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        if (benchRunning) { toast('正在批量测速，请稍候', 'bad'); return; }
        var m = models[+b.dataset.test];
        if (!m || !m.id) return;
        probeModel(m.id);
      });
    });
  }
  // 单模型流式探测：写结果到 benchResults 并刷新该卡片，失败也写日志
  function probeModel(id) {
    benchResults[id] = { state: 'running' };
    refreshBenchSlot(id);
    api('GET', '/api/chat-probe?model=' + encodeURIComponent(id), '').then(function (resp) {
      var r = (resp && resp.data) || resp || {};
      benchResults[id] = {
        ok: !!r.ok, firstTokenMs: r.firstTokenMs || 0, latencyMs: r.latencyMs || 0,
        preview: (r.reply || '').slice(0, 20), error: r.error || ''
      };
      if (!r.ok) console.warn('[测速失败] ' + id + '：' + (r.error || '未知错误'));
      refreshBenchSlot(id);
    }).catch(function (e) {
      benchResults[id] = { ok: false, error: e.message || '请求失败（网关未就绪）', latencyMs: 0 };
      console.warn('[测速失败] ' + id + '：' + (e.message || '请求失败'));
      refreshBenchSlot(id);
      toast('测速失败：' + (e.message || '请求失败'), 'bad');
    });
  }
  function markPickDirty(on) {
    var b = $('#pickSave'); if (b) { b.classList.toggle('dirty', !!on); b.textContent = on ? '保存勾选 ●' : '保存勾选'; }
  }
  function savePickedModels() {
    if (!Array.isArray(cfg.visibleModels)) cfg.visibleModels = models.map(function (x) { return x.id; });
    if (hasNative) {
      N.saveConfig(JSON.stringify(cfg));
      try { N.restartProxy(); } catch (e) {}
      toast('已保存勾选，代理重启中', 'ok');
      setTimeout(refreshStatus, 1200);
    } else toast('已保存勾选（预览模式）', 'ok');
    markPickDirty(false);
  }
  $('#pickAll').addEventListener('click', function () {
    cfg.visibleModels = models.map(function (x) { return x.id; });
    renderModels(); markPickDirty(true);
  });
  $('#pickNone').addEventListener('click', function () {
    cfg.visibleModels = []; renderModels(); markPickDirty(true);
  });
  $('#pickSave').addEventListener('click', savePickedModels);
  function switchModel(id, name) {
    cfg.model = id;
    var mn = $('#cfgModelName'); if (mn) mn.textContent = prettyModel(id) + '（' + id + '）';
    if (hasNative) {
      N.saveConfig(JSON.stringify(cfg));
      toast('已切换默认模型：' + (name || prettyModel(id)), 'ok');
    } else toast('已选择：' + (name || id), 'ok');
    renderModels();
    openSheet('#modelSheet', false);
    refreshStatus();
  }

  /* ---------- 用量与检测 ---------- */
  function fmtTok(n) { n = n || 0; return n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n); }
  function loadUsage() {
    var box = $('#usageByModel');
    if (!hasNative || typeof N.getUsage !== 'function') {
      $('#uTodayReq').textContent = '12'; $('#uTodayTok').textContent = '8.4k';
      $('#uAllReq').textContent = '36'; $('#uAllTok').textContent = '24.1k';
      if (box) box.innerHTML = '<div class="usage-model-row"><span>DeepSeek-V4.1-Flash</span><strong>18.2k tok</strong></div>'
        + '<div class="usage-model-row"><span>qwen3.8-Max</span><strong>5.9k tok</strong></div>';
      return;
    }
    var u; try { u = JSON.parse(N.getUsage()); } catch (e) { return; }
    $('#uTodayReq').textContent = u.todayReq || 0;
    $('#uTodayTok').textContent = fmtTok((u.todayPrompt || 0) + (u.todayCompletion || 0));
    $('#uAllReq').textContent = u.allReq || 0;
    $('#uAllTok').textContent = fmtTok((u.allPrompt || 0) + (u.allCompletion || 0));
    var bm = u.byModel || {}, keys = Object.keys(bm).sort(function (a, b) { return bm[b] - bm[a]; });
    box.innerHTML = keys.length
      ? keys.map(function (k) { return '<div class="usage-model-row"><span>' + esc(k) + '</span><strong>' + fmtTok(bm[k]) + ' tok</strong></div>'; }).join('')
      : '<div class="empty-hint">暂无用量记录</div>';
  }
  function showResult(id, html) { var el = $(id); el.innerHTML = html; el.className = 'update-info show'; }

  // 真实健康检查：调用 /health?deep=1，网关会实测 userId 一致性、模型列表、真实对话
  function runDiagnosis() {
    var box = $('#healthResult');
    if (box) { showResult('#healthResult', '<div class="ui-title">正在全面检测…</div><div class="ui-meta">实测 userId / 模型列表 / 真实对话，请稍候</div>'); }
    var done = function (r) {
      // 兼容：优先 deep 字段；旧版可能把 checks 放顶层。都取不到则用空对象走失败提示。
      var d = (r && r.data && r.data.deep) || (r && r.deep) || (r && r.data && r.data.checks ? r.data : (r && r.checks ? r : {})) || {};
      var checks = d.checks || [];
      var allOk = d.ok === true && checks.length > 0 && checks.every(function (c) { return c.ok !== false; });
      var nameMap = { userId: '令牌 / userId', models: '模型列表', chat: '真实对话' };
      var html = '<div class="ui-title"><span class="' + (allOk ? 'ui-ok' : 'ui-bad') + '">' + (allOk ? '✓ 全部通过' : '✗ 发现问题') + '</span>'
        + (d.modelCount !== undefined ? ' <span class="ui-meta">· ' + d.modelCount + ' 个可用模型</span>' : '') + '</div>';
      html += checks.map(function (c) {
        var cls = c.ok === false ? 'ui-bad' : (c.skip ? 'ui-meta' : 'ui-ok');
        return '<div class="ui-changelog"><span class="' + cls + '">' + (c.ok === false ? '✗' : '✓') + '</span> '
          + esc(nameMap[c.name] || c.name) + '：' + esc(c.msg || '') + '</div>';
      }).join('');
      if (!allOk && !checks.length) html += '<div class="ui-changelog">' + esc((d && d.error) || '诊断未返回数据，请确认代理已启动') + '</div>';
      if (box) showResult('#healthResult', html);
      toast(allOk ? '健康检查通过' : '健康检查发现问题，见下方详情', allOk ? 'ok' : 'bad');
    };
    api('GET', '/health?deep=1', '').then(done).catch(function (e) {
      if (box) showResult('#healthResult', '<div class="ui-title"><span class="ui-bad">✗ 无法连接网关</span></div><div class="ui-changelog">' + esc(e.message) + '</div>');
      toast('无法连接网关', 'bad');
    });
  }

  $('#testModel').addEventListener('click', function () {
    if (!hasNative) {
      showResult('#testResult', '<div class="ui-title"><span class="ui-ok">✓ 连通正常（预览模拟）</span></div><div class="ui-changelog">我是一个人工智能助手，可以帮你解答问题、处理文本和编写代码。</div><div class="ui-meta">首字约 320 ms · 总耗时约 620 ms</div>');
      return;
    }
    var btn = $('#testModel'); btn.disabled = true;
    showResult('#testResult', '<div class="ui-meta">正在发送测试消息「用一句话介绍你自己」，等待首字输出（最多 20 秒）…</div>');
    // 与「一键测速」共用服务端 /api/chat-probe（流式），口径一致：首字耗时 + 总耗时
    api('GET', '/api/chat-probe', '').then(function (resp) {
      btn.disabled = false;
      var r = (resp && resp.data) || resp || {};
      if (r.ok) {
        showResult('#testResult',
          '<div class="ui-title"><span class="ui-ok">✓ 连通正常</span> <span class="ui-meta">· ' + esc(r.model || (cfg.model || '')) + '</span></div>'
          +           '<div class="ui-changelog"><b>流式首字耗时（TTFT）：</b>' + esc(r.firstTokenMs || 0) + ' ms　<b>总耗时：</b>' + esc(r.latencyMs || 0) + ' ms</div>'
          + '<div class="ui-meta">以 stream:true 发「用一句话介绍你自己」，首个非空 token 到达即计时</div>'
          + '<div class="ui-changelog">' + esc(r.reply || '') + '</div>');
        toast('连通正常 · 首字 ' + (r.firstTokenMs || 0) + 'ms', 'ok');
      } else {
        showResult('#testResult',
          '<div class="ui-title"><span class="ui-bad">✕ 测试失败</span></div>'
          + '<div class="ui-changelog">' + esc(r.error || '请求失败（超时或网关未就绪）') + '</div>'
          + (r.firstTokenMs ? '<div class="ui-meta">首字耗时 ' + esc(r.firstTokenMs) + ' ms · 总耗时 ' + esc(r.latencyMs || 0) + ' ms</div>' : ''));
        toast('模型测试失败：' + (r.error || '请求失败'), 'bad');
      }
    }).catch(function (e) {
      btn.disabled = false;
      showResult('#testResult', '<div class="ui-title"><span class="ui-bad">✕ 测试失败</span></div><div class="ui-changelog">' + esc(e.message || '请求失败') + '</div>');
      toast('模型测试失败：' + (e.message || '请求失败'), 'bad');
    });
  });

  $('#clearUsage').addEventListener('click', function () {
    if (!hasNative || typeof N.clearUsage !== 'function') { toast('预览模式无需清空', 'ok'); loadUsage(); return; }
    N.clearUsage(); loadUsage(); toast('统计已清空', 'ok');
  });

  /* ---------- 启动 ---------- */
  loadConfig();
  refreshStatus();
  // 版本号从安装包读取，动态显示（不再固定写死）
  if (hasNative && typeof N.getVersion === 'function') {
    var appVer = N.getVersion();
    $('#verText').textContent = appVer;
    $('#updateStatus').innerHTML = '当前版本 v' + esc(appVer);
  }
  // 进入软件自动检查更新（静默，不写日志，仅发现新版本时轻提示）
  setTimeout(function () { if (hasNative) autoCheckUpdate(); }, 800);
})();
