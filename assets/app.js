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
    if (name === 'source') renderSources();
    if (name === 'usage') loadUsage();
    if (name === 'group') renderGroups();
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
    var addr = (st.host || '127.0.0.1') + ':' + (st.port || 8787);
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
    $('#cfgHost').value = cfg.host || '127.0.0.1';
    $('#cfgPort').value = cfg.port || 8787;
    $('#cfgModel').value = cfg.model || '';
    $('#cfgBaseUrl').value = cfg.baseUrl || '';
    $('#cfgApiKey').value = cfg.apiKey || '';
    $('#cfgAdmin').value = cfg.adminToken || '';
    // 访问密钥开关
    authEnabled = cfg.authEnabled !== false;
    var authSw = $('#authSwitch'); if (authSw) authSw.classList.toggle('on', authEnabled);
    var authLb = $('#authLabel'); if (authLb) authLb.textContent = authEnabled
      ? '开启 · 客户端需带一致的 Bearer Key（Key 留空仍免密）'
      : '关闭 · 免密访问，任何 Bearer 都能列模型/对话';
    // 模型通道（全渠道池：所有渠道默认全部启用，启用只由密钥配置决定）
    if (!Array.isArray(cfg.upstreams) || !cfg.upstreams.length) {
      // 首次：从内置数据源 + 自定义 API 生成完整渠道池
      if (typeof syncUpstreams === 'function') syncUpstreams();
    }
    // 兼容旧配置：迁移旧的 upstreamBase/Key/Model 到池里的 custom 渠道
    if (cfg.upstreamBase && Array.isArray(cfg.upstreams)) {
      var legacy = cfg.upstreams.filter(function (u) { return u.id === 'custom'; })[0];
      if (!legacy || !legacy.base) {
        cfg.upstreams.push({ id: 'custom', name: '自定义（旧配置）', base: cfg.upstreamBase, key: cfg.upstreamKey || '',
          model: cfg.upstreamModel || '', keyless: !(cfg.upstreamKey || ''), needKey: !!(cfg.upstreamKey || ''),
          builtin: false, enabled: true });
      }
    }
    $('#customChanFields').style.display = '';
    $('#cfgUpstreamBase').value = cfg.upstreamBase || '';
    $('#cfgUpstreamKey').value = cfg.upstreamKey || '';
    $('#cfgUpstreamModel').value = cfg.upstreamModel || '';
    if (typeof renderChannels === 'function') renderChannels();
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
    cfg.host = $('#cfgHost').value.trim() || '127.0.0.1';
    cfg.port = parseInt($('#cfgPort').value, 10) || 8787;
    cfg.model = $('#cfgModel').value.trim();
    cfg.baseUrl = $('#cfgBaseUrl').value.trim().replace(/\/+$/, '');
    cfg.apiKey = $('#cfgApiKey').value.trim();
    cfg.authEnabled = !!authEnabled;
    cfg.adminToken = $('#cfgAdmin').value.trim();
    // 全渠道池：保存时同步整个池（按密钥自动启用），不再用单选 chosenChannel 覆盖
    cfg.upstreamBase = $('#cfgUpstreamBase').value.trim().replace(/\/+$/, '');
    cfg.upstreamKey = $('#cfgUpstreamKey').value.trim();
    cfg.upstreamModel = $('#cfgUpstreamModel').value.trim();
    if (typeof syncUpstreams === 'function') syncUpstreams();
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
  $('#modelSearch').addEventListener('input', function () { renderModels($('#modelSearch').value); });
  // 一键测速：遍历所有渠道所有模型，给出延迟和失败原因
  function benchAllModels() {
    var btn = $('#benchAllModels'), box = $('#benchResult');
    if (!box) return;
    box.classList.add('show');
    box.innerHTML = '<div class="bench-summary">正在逐个测速所有模型（真实对话请求），请稍候…</div>';
    var oldTxt = btn.textContent; btn.disabled = true; btn.textContent = '测速中…';
    api('GET', '/api/bench-models?limit=60&timeout=15', '').then(function (resp) {
      btn.disabled = false; btn.textContent = oldTxt;
      var d = (resp && resp.data) || resp || {};
      if (!d.ok || !Array.isArray(d.results) || !d.results.length) {
        box.innerHTML = '<div class="bench-summary"><span class="ui-bad">测速失败</span></div><div class="bench-row">' + esc(d.error || '无结果') + '</div>';
        return;
      }
      var head = '<div class="bench-summary">共 ' + d.total + ' 个 · 成功 <span class="br-ok">' + d.okCount + '</span> · 失败 <span class="br-fail">' + d.failCount + '</span>'
        + ' · 平均 ' + (d.avgMs || 0) + 'ms · 耗时 ' + Math.round((d.elapsedMs || 0) / 1000) + 's</div>';
      var rows = d.results.map(function (r) {
        return '<div class="bench-row"><div class="br-body"><div>' + (r.ok ? '<span class="br-ok">✓</span>' : '<span class="br-fail">✗</span>')
          + ' <span class="br-name">' + esc(r.name || r.id) + '</span> <span class="br-lat">' + (r.ok ? esc(r.latencyMs) + 'ms' : '') + '</span></div>'
          + (r.ok ? (r.preview ? '<div class="bench-row br-err">' + esc(r.preview) + '</div>' : '') : '<div class="br-err">' + esc(r.error || '失败') + '</div>')
          + '</div></div>';
      }).join('');
      box.innerHTML = head + rows;
      toast('测速完成：' + d.okCount + '/' + d.total + ' 可用', d.okCount > 0 ? 'ok' : 'bad');
    }).catch(function (e) {
      btn.disabled = false; btn.textContent = oldTxt;
      box.innerHTML = '<div class="bench-summary"><span class="ui-bad">测速请求失败</span></div><div class="bench-row">' + esc(e.message) + '</div>';
    });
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
        return '<div class="model-item' + (active ? ' active' : '') + (m.available === false ? ' disabled' : '') + '" data-i="' + i + '">'
          + '<label class="mi-check" title="暴露给 /v1/models"><input type="checkbox" data-pick="' + i + '"' + (picked ? ' checked' : '') + '></label>'
          + '<div class="mi-main"><span class="mi-name">' + esc(m.name || prettyModel(m.id)) + '</span><span class="mi-id">' + esc(m.id) + '</span></div>'
          + badge + '</div>';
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
    var cfgModelEl = $('#cfgModel'); if (cfgModelEl) cfgModelEl.value = id;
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
      var d = (r && r.data && r.data.deep) || (r && r.deep) || {};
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
    if (!hasNative || typeof N.testModel !== 'function') {
      showResult('#testResult', '<div class="ui-title"><span class="ui-ok">✓ 连通正常（预览模拟）</span></div><div class="ui-changelog">我是一个人工智能助手，可以帮你解答问题、处理文本和编写代码。</div><div class="ui-meta">响应约 620 ms</div>');
      return;
    }
    var btn = $('#testModel'); btn.disabled = true;
    showResult('#testResult', '<div class="ui-meta">正在发送测试消息「用一句话介绍你自己」…</div>');
    var id = cbOnce(function (r) {
      btn.disabled = false;
      if (r && r.ok) {
        showResult('#testResult', '<div class="ui-title"><span class="ui-ok">✓ 连通正常</span> <span class="ui-meta">· ' + esc(r.latencyMs || 0) + ' ms</span></div>'
          + '<div class="ui-changelog">' + esc(r.reply || '') + '</div>');
        toast('模型连通正常', 'ok');
      } else {
        showResult('#testResult', '<div class="ui-title"><span class="ui-bad">✕ 测试失败</span></div><div class="ui-changelog">' + esc((r && r.message) || '未知错误') + '</div>');
        toast('模型测试失败', 'bad');
      }
    });
    N.testModel(id);
  });

  $('#clearUsage').addEventListener('click', function () {
    if (!hasNative || typeof N.clearUsage !== 'function') { toast('预览模式无需清空', 'ok'); loadUsage(); return; }
    N.clearUsage(); loadUsage(); toast('统计已清空', 'ok');
  });

  /* ---------- 模型通道切换（全部列出，点选要配置的通道） ---------- */
  var chosenChannel = 'mcloud';
  var activeChannelKey = ''; // 当前编辑的渠道 key（用于回填编辑区）

  // ---------- 全渠道池：所有渠道默认全部启用，启用只由密钥配置决定 ----------
  // 数据源定义在文件下方（DIRECT_SOURCES/CN_KEY_SOURCES/OFFICIAL_SOURCES），此处函数会提升，调用时已就绪。
  function allSourceDefs() {
    var defs = [];
    (DIRECT_SOURCES || []).forEach(function (x) { defs.push(x); });
    (CN_KEY_SOURCES || []).forEach(function (x) { defs.push(x); });
    (OFFICIAL_SOURCES || []).forEach(function (x) { defs.push(x); });
    return defs;
  }
  // 从内置数据源 + 用户自定义 API 构建完整渠道目录；keyless = 免密钥（badgeKey 为假）
  function buildChannelCatalog() {
    var list = [];
    allSourceDefs().forEach(function (x) {
      list.push({
        id: x.id || ('src_' + x.name), name: x.name,
        base: (x.apply && x.apply.base) || '', model: (x.apply && x.apply.model) || '',
        keyless: !x.badgeKey, needKey: !!x.badgeKey, builtin: true, badge: x.badge
      });
    });
    (cfg.customApis || []).forEach(function (x, i) {
      list.push({
        id: x.id || ('c' + i), name: x.name || ('自定义 ' + (i + 1)),
        base: x.base || '', key: x.key || '', model: x.model || '',
        keyless: !(x.key && String(x.key).trim()), needKey: !!(x.key && String(x.key).trim()),
        builtin: false, badge: '我的', idx: i
      });
    });
    return list;
  }
  // 同步 cfg.upstreams：默认把全部渠道写入；启用由 keyless 或 key 决定（不再手动单选）
  function syncUpstreams() {
    var catalog = buildChannelCatalog();
    // 保留用户已填的 key（按 id 索引）
    var saved = {};
    (cfg.upstreams || []).forEach(function (u) { saved[u.id] = u; });
    var ups = catalog.map(function (c) {
      var old = saved[c.id] || {};
      var key = (c.key !== undefined ? c.key : (old.key || ''));
      if (c.id === activeChannelKey && $('#cfgUpstreamKey')) key = $('#cfgUpstreamKey').value.trim() || key;
      var base = c.base || old.base || '';
      var model = c.model || old.model || '';
      if (c.id === activeChannelKey && $('#cfgUpstreamBase')) base = $('#cfgUpstreamBase').value.trim().replace(/\/+$/, '') || base;
      if (c.id === activeChannelKey && $('#cfgUpstreamModel')) model = $('#cfgUpstreamModel').value.trim() || model;
      return {
        id: c.id, name: c.name, base: base, key: key, model: model,
        keyless: c.keyless, needKey: c.needKey, builtin: !!c.builtin,
        enabled: c.keyless || !!(key && String(key).trim())
      };
    });
    cfg.upstreams = ups;
    cfg.channel = 'pool'; // 全渠道池模式
    return ups;
  }
  function isEnabled(u) { return u.keyless || !!(u.key && String(u.key).trim()); }

  function renderChannels() {
    var box = $('#channelList');
    if (!box) return;
    var catalog = buildChannelCatalog();
    var saved = {};
    (cfg.upstreams || []).forEach(function (u) { saved[u.id] = u; });
    box.innerHTML = catalog.map(function (c) {
      var u = saved[c.id] || c;
      var key = u.key || '';
      var enabled = isEnabled(u);
      var sub = (c.needKey ? (key ? '密钥已配置' : '未填密钥（暂不启用）') : '免密钥 · 已启用') + ' · ' + (c.base || '');
      var badge = enabled ? '已启用' : '待配置';
      return '<button class="chan-card' + (enabled ? ' enabled' : '') + (c.id === activeChannelKey ? ' selected' : '') + '" type="button" data-chkey="' + esc(c.id) + '">'
        + '<span class="cc-name">' + esc(c.name) + '</span>'
        + '<span class="cc-badge' + (enabled ? ' on' : '') + '">' + badge + '</span>'
        + '<span class="cc-sub">' + esc(sub) + '</span></button>';
    }).join('');
    $$('#channelList .chan-card').forEach(function (b) {
      b.addEventListener('click', function () { pickChannel(b.dataset.chkey); });
    });
    // 回填编辑区（选中的渠道或第一个需 Key 的渠道）
    if (activeChannelKey) {
      var hit = catalog.filter(function (c) { return c.id === activeChannelKey; })[0];
      if (hit) fillChannelFields(hit, (saved[hit.id] || {}).key);
    }
  }
  function fillChannelFields(c, key) {
    var fs = $('#customChanFields');
    if (!fs) return;
    fs.style.display = '';
    $('#chanEditTitle').textContent = '编辑：' + (c.name || '自定义上游') + (c.needKey ? '（需 Key）' : '（免 Key）');
    $('#cfgUpstreamBase').value = c.base || '';
    $('#cfgUpstreamKey').value = key || '';
    $('#cfgUpstreamModel').value = c.model || '';
    $('#channelResult').innerHTML = '';
  }
  function pickChannel(key) {
    activeChannelKey = key;
    var c = buildChannelCatalog().filter(function (x) { return x.id === key; })[0];
    if (!c) return;
    var saved = {};
    (cfg.upstreams || []).forEach(function (u) { saved[u.id] = u; });
    fillChannelFields(c, (saved[key] || {}).key);
    renderChannels();
  }
  function currentChannelFields() {
    return {
      base: $('#cfgUpstreamBase').value.trim().replace(/\/+$/, ''),
      keyName: $('#cfgUpstreamKey').value.trim(),
      model: $('#cfgUpstreamModel').value.trim()
    };
  }
  function savePool() {
    syncUpstreams();
    if (hasNative) N.saveConfig(JSON.stringify(cfg)); // 内部重启代理
    renderChannels();
    refreshStatus();
    return cfg.upstreams;
  }
  function applyChannel() {
    if (!activeChannelKey) { $('#channelResult').innerHTML = '<span class="ui-bad">请先选一个渠道</span>'; return; }
    var f = currentChannelFields();
    if (!f.base) { $('#channelResult').innerHTML = '<span class="ui-bad">请先填上游地址</span>'; return; }
    // 把编辑区内容写回对应渠道（含 Key），保存整个池
    (cfg.upstreams || []).forEach(function (u) {
      if (u.id === activeChannelKey) { u.base = f.base; u.key = f.keyName; u.model = f.model; }
    });
    savePool();
    var on = isEnabled((cfg.upstreams || []).filter(function (u) { return u.id === activeChannelKey; })[0] || {});
    $('#channelResult').innerHTML = on
      ? '<span class="ui-ok">✓ 已启用全部渠道（含本渠道，按密钥自动判定）</span><span class="ui-meta">点「测试此通道」验证，或回控制台点「健康检查」</span>'
      : '<span class="ui-bad">需 Key 渠道未填密钥，暂未启用</span><span class="ui-meta">填好 Key 再点「保存全部渠道」</span>';
  }
  $('#applyChannel').addEventListener('click', applyChannel);
  $('#testChannel').addEventListener('click', function () {
    if (!activeChannelKey) { $('#channelResult').innerHTML = '<span class="ui-bad">请先选一个渠道</span>'; return; }
    var f = currentChannelFields();
    if (!f.base) { $('#channelResult').innerHTML = '<span class="ui-bad">请先填上游地址</span>'; return; }
    // 写入本渠道并保存整个池（含 Key），生成的测试 model 带渠道前缀精确路由
    (cfg.upstreams || []).forEach(function (u) {
      if (u.id === activeChannelKey) { u.base = f.base; u.key = f.keyName; u.model = f.model; }
    });
    syncUpstreams();
    var testModelId = activeChannelKey + '::' + f.model;
    if (hasNative) N.saveConfig(JSON.stringify(cfg), testModelId); // 第二参=本次测试目标 model
    $('#channelResult').innerHTML = '正在保存并测试连通性（等待代理就绪）…';
    var doTest = function () {
      var id = cbOnce(function (r) {
        if (r && r.ok) $('#channelResult').innerHTML = '<span class="ui-ok">✓ 连通正常</span> · ' + esc(r.latencyMs) + 'ms<br><span class="ui-meta">' + esc((r.reply || '').slice(0, 120)) + '</span>';
        else $('#channelResult').innerHTML = '<span class="ui-bad">✗ 失败</span> · ' + esc((r && r.message) || '未知错误');
      });
      if (hasNative) N.testModel(id); // 原生等待端口就绪；测试目标由 saveConfig 第二参写入
      else $('#channelResult').innerHTML = '<span class="ui-meta">预览模式：真机上会实测</span>';
    };
    setTimeout(doTest, hasNative ? 400 : 0);
  });

  /* ---------- 模型源向导 ---------- */
  // 手机直连免费池：纯云端 OpenAI 兼容接口，App 手机直连，无需电脑/登录/Key。
  // probe 为 /models 探针地址（经本地网关代理探测延迟与可用性，规避 WebView 跨域）。
  var DIRECT_SOURCES = [
    { id: 'kilo', name: 'Kilo 免费池', badge: '免登录 · 自动路由', badgeKey: false,
      desc: 'Kilo Code 公共免费池，OpenRouter 兼容，无需 Key。kilo-auto/free 自动挑可用免费模型；也可指定 baidu/ernie-5.5-flash-preview:free 等。偶发 429 稍后重试即可。',
      meta: 'base: https://api.kilo.ai/api/openrouter/ · 模型: kilo-auto/free',
      cmd: 'https://api.kilo.ai/api/openrouter/',
      probe: 'https://api.kilo.ai/api/openrouter/models',
      apply: { base: 'https://api.kilo.ai/api/openrouter/', key: '', model: 'kilo-auto/free' } },
    { id: 'llm7', name: 'LLM7', badge: '免登录 · 每日约60次', badgeKey: false,
      desc: 'llm7.io 匿名公共接口，无需 Key，免费模型多（实测 92 个）。model 填 default 即自动路由。适合轻量日常调用。',
      meta: 'base: https://api.llm7.io/v1 · 模型: default',
      cmd: 'https://api.llm7.io/v1',
      probe: 'https://api.llm7.io/v1/models',
      apply: { base: 'https://api.llm7.io/v1', key: '', model: 'default' } },
    { id: 'ovh', name: 'OVHcloud AI', badge: '免登录 · 公共端点', badgeKey: false,
      desc: 'OVHcloud 公共 AI Endpoints，无需 Key，含 gpt-oss / Llama / Qwen 等（实测 33 个）。无 SLA，高峰可能限流。',
      meta: 'base: https://oai.endpoints.kepler.ai.cloud.ovh.net/v1 · 模型: gpt-oss-120b',
      cmd: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1',
      probe: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/models',
      apply: { base: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1', key: '', model: 'gpt-oss-120b' } },
    { id: 'blockrun', name: 'BlockRun', badge: '免登录 · NVIDIA 池', badgeKey: false,
      desc: 'NVIDIA 托管的 billing=free 公共模型池，无需 Key，Nemotron / Cohere 等（实测 126 个）。',
      meta: 'base: https://blockrun.ai/api/v1 · 模型: nvidia/nemotron-3.5-lightning',
      cmd: 'https://blockrun.ai/api/v1',
      probe: 'https://blockrun.ai/api/v1/models',
      apply: { base: 'https://blockrun.ai/api/v1', key: '', model: 'nvidia/nemotron-3.5-lightning' } },
    { id: 'opencode', name: 'OpenCode Zen', badge: '免登录 · 匿名额度', badgeKey: false,
      desc: 'OpenCode Zen 免费模型（实测 108 个），无需 Key。注：部分地区不可用，若探测失败请换其它池。',
      meta: 'base: https://opencode.ai/zen/v1 · 模型: beam-free',
      cmd: 'https://opencode.ai/zen/v1',
      probe: 'https://opencode.ai/zen/v1/models',
      apply: { base: 'https://opencode.ai/zen/v1', key: '', model: 'beam-free' } },
    { id: 'pollinations', name: 'Pollinations', badge: '免登录 · 极简', badgeKey: false,
      desc: 'Pollinations 匿名 OpenAI 兼容通道，无需 Key。模型少但稳定，适合兜底。',
      meta: 'base: https://text.pollinations.ai/openai · 模型: openai',
      cmd: 'https://text.pollinations.ai/openai',
      probe: 'https://text.pollinations.ai/openai/models',
      apply: { base: 'https://text.pollinations.ai/openai', key: '', model: 'openai' } }
  ];
  // 需免费 Key 的国内直连池（手机号注册即可，比境外免 Key 池更适合国内手机）
  var CN_KEY_SOURCES = [
    { id: 'modelscope', name: 'ModelScope 魔搭', badge: '免费 Key · 国内直连', badgeKey: true,
      desc: '阿里魔搭社区推理 API，手机号实名注册后拿免费 Key。国内直连速度快，模型丰富（DeepSeek/Qwen/GLM 等）。/models 免鉴权可测。',
      meta: 'base: https://api-inference.modelscope.cn/v1 · 需 Key',
      cmd: 'https://modelscope.cn/my/myaccesstoken',
      probe: 'https://api-inference.modelscope.cn/v1/models',
      apply: { base: 'https://api-inference.modelscope.cn/v1', key: '', model: 'deepseek-ai/DeepSeek-V4-Flash-0731' } },
    { id: 'zhipu', name: '智谱 GLM Flash', badge: '永久免费 · 国内直连', badgeKey: true,
      desc: '智谱开放平台 GLM-4.7-Flash / GLM-4-Flash 永久免费，手机号注册拿 Key，国内直连。中文能力强。',
      meta: 'base: https://open.bigmodel.cn/api/paas/v4/ · 需 Key',
      cmd: 'https://open.bigmodel.cn/usercenter/apikeys',
      apply: { base: 'https://open.bigmodel.cn/api/paas/v4', key: '', model: 'glm-4.7-flash' } },
    { id: 'siliconflow', name: '硅基流动', badge: '免费额度 · 国内直连', badgeKey: true,
      desc: 'SiliconFlow 聚合多家开源模型，新用户送额度，部分小模型长期免费。手机号注册拿 Key，国内直连。',
      meta: 'base: https://api.siliconflow.cn/v1 · 需 Key',
      cmd: 'https://cloud.siliconflow.cn/account/ak',
      apply: { base: 'https://api.siliconflow.cn/v1', key: '', model: 'Qwen/Qwen2.5-7B-Instruct' } },
    { id: 'bailian', name: '阿里百炼', badge: '免费额度 · 国内直连', badgeKey: true,
      desc: '阿里云百炼 OpenAI 兼容模式，每模型送 100 万 token（90 天）。需注册拿 Key，国内直连。',
      meta: 'base: https://dashscope.aliyuncs.com/compatible-mode/v1 · 需 Key',
      cmd: 'https://bailian.console.aliyun.com',
      apply: { base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', key: '', model: 'qwen-plus' } }
  ];
  // 境外免费 Key 池（网络条件好时可用）
  var OFFICIAL_SOURCES = [
    { id: 'github', name: 'GitHub Models', badge: '免费 Key', badgeKey: true, desc: 'GPT-4o / Llama / DeepSeek 等，生成 GitHub Token 即可调用，官方稳定。需能访问 GitHub。', meta: 'base_url: https://models.github.ai/v1', cmd: 'https://github.com/settings/tokens',
      apply: { base: 'https://models.github.ai/v1', key: '', model: 'openai/gpt-4o' } },
    { id: 'groq', name: 'Groq', badge: '免费 Key', badgeKey: true, desc: 'Llama / GPT-OSS 等高速推理，免费额度充足。需能访问境外。', meta: 'base_url: https://api.groq.com/openai/v1', cmd: 'https://console.groq.com/keys',
      apply: { base: 'https://api.groq.com/openai/v1', key: '', model: 'llama-3.3-70b-versatile' } },
    { id: 'cerebras', name: 'Cerebras', badge: '免费 Key', badgeKey: true, desc: '超高速 Llama / Qwen，免费层可用。需能访问境外。', meta: 'base_url: https://api.cerebras.ai/v1', cmd: 'https://cloud.cerebras.ai',
      apply: { base: 'https://api.cerebras.ai/v1', key: '', model: 'llama-3.3-70b' } }
  ];
  function srcCard(x, idx, probe, prefix) {
    var apply = x.apply;
    var speedBtn = probe
      ? '<button class="src-cmd src-speed" type="button" data-speed="' + esc(probe) + '">测速</button>'
      : '';
    var speedStatus = probe ? '<div class="src-probe" id="probe-' + prefix + idx + '"></div>' : '';
    var copyBtn = x.cmd ? '<button class="src-cmd" type="button" data-copy="' + esc(x.cmd) + '">' + (x.badgeKey ? '获取 Key' : esc(x.cmd)) + '</button>' : '';
    return '<div class="src-card"><div class="src-card-head"><strong>' + esc(x.name) + '</strong><span class="src-badge' + (x.badgeKey ? ' key' : '') + '">' + esc(x.badge) + '</span></div>'
      + '<p class="src-desc">' + esc(x.desc) + '</p><div class="src-meta">' + esc(x.meta) + '</div>'
      + speedStatus
      + '<div class="src-cmds">' + copyBtn + speedBtn
      + (apply ? '<button class="src-cmd src-go" type="button" data-apply="' + prefix + idx + '">一键配置 →</button>' : '')
      + '</div></div>';
  }
  function renderSources() {
    var d0 = $('#directSourceList');
    if (d0) d0.innerHTML = DIRECT_SOURCES.map(function (x, i) { return srcCard(x, i, x.probe, 'd'); }).join('');
    var cn = $('#cnSourceList');
    if (cn) cn.innerHTML = CN_KEY_SOURCES.map(function (x, i) { return srcCard(x, i, x.probe, 'n'); }).join('');
    var box2 = $('#officialSourceList');
    if (box2) box2.innerHTML = OFFICIAL_SOURCES.map(function (x, i) { return srcCard(x, i, x.probe, 'o'); }).join('');
    // 自定义 API 列表
    renderCustomApis();
    // apply 映射：合并三组数据源
    var applyMap = {};
    [['d', DIRECT_SOURCES], ['n', CN_KEY_SOURCES], ['o', OFFICIAL_SOURCES]].forEach(function (pair) {
      pair[1].forEach(function (x, i) { applyMap[pair[0] + i] = x.apply; });
    });
    $$('#page-source .src-cmd').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.dataset.speed) {
          var url = b.dataset.speed;
          var statusEl = b.parentNode.parentNode.querySelector('.src-probe');
          b.textContent = '测速中…'; b.disabled = true;
          if (statusEl) statusEl.innerHTML = '<span class="probe-wait">正在探测延迟…</span>';
          api('GET', '/api/probe?url=' + encodeURIComponent(url), '').then(function (r) {
            var d = r.data || {};
            b.textContent = '重新测速'; b.disabled = false;
            if (!statusEl) return;
            if (d.ok) {
              var ms = d.latencyMs;
              var cls = ms < 1500 ? 'probe-good' : (ms < 4000 ? 'probe-mid' : 'probe-bad');
              statusEl.innerHTML = '<span class="' + cls + '">● ' + ms + 'ms · ' + (d.count || 0) + ' 个模型</span>'
                + (d.sample && d.sample.length ? '<div class="probe-sample">' + esc(d.sample.join(' · ')) + '</div>' : '');
            } else {
              statusEl.innerHTML = '<span class="probe-bad">✗ ' + esc(d.error || ('HTTP ' + d.status)) + '</span>';
            }
          }).catch(function (e) {
            b.textContent = '重新测速'; b.disabled = false;
            if (statusEl) statusEl.innerHTML = '<span class="probe-bad">✗ 探测失败：' + esc(e.message) + '</span>';
          });
        } else if (b.dataset.apply !== undefined) {
          var a = applyMap[b.dataset.apply];
          if (!a) return;
          // 填入配置页编辑区（不立即保存，让用户补 Key 并测试）
          chosenChannel = 'custom';
          cfg.channel = 'custom';
          cfg.upstreamBase = a.base || '';
          cfg.upstreamKey = a.key || '';
          cfg.upstreamModel = a.model || '';
          activeChannelKey = 'custom';
          if (hasNative) N.saveConfig(JSON.stringify(cfg));
          showPage('config');
          loadConfig();
          toast('已填入配置，请补 Key（如需）后点「测试此通道」', 'ok');
        } else if (b.dataset.copy) {
          copyText(b.dataset.copy);
          toast('已复制', 'ok');
        }
      });
    });
    // 自定义 API 添加按钮
    var addBtn = $('#addApiBtn');
    if (addBtn) addBtn.addEventListener('click', function () { openApiEditor(-1); });
  }
  function renderCustomApis() {
    var box = $('#customApiList');
    if (!box) return;
    var arr = cfg.customApis || [];
    if (!arr.length) { box.innerHTML = '<div class="ui-meta">还没有自定义 API，点右上角「+ 添加」</div>'; return; }
    box.innerHTML = arr.map(function (x, i) {
      return '<div class="api-card"><div class="api-card-head"><strong>' + esc(x.name || ('自定义 ' + (i + 1))) + '</strong></div>'
        + '<div class="src-meta">' + esc(x.base || '') + (x.model ? ' · ' + esc(x.model) : '') + '</div>'
        + '<div class="api-card-actions">'
        + '<button class="mini-btn" type="button" data-api-use="' + i + '">启用</button>'
        + '<button class="mini-btn" type="button" data-api-edit="' + i + '">编辑</button>'
        + '<button class="mini-btn" type="button" data-api-del="' + i + '">删除</button>'
        + '</div></div>';
    }).join('');
    $$('#customApiList [data-api-use]').forEach(function (b) {
      b.addEventListener('click', function () {
        var x = cfg.customApis[+b.dataset.apiUse];
        if (!x) return;
        chosenChannel = 'custom'; cfg.channel = 'custom';
        cfg.upstreamBase = x.base || ''; cfg.upstreamKey = x.key || ''; cfg.upstreamModel = x.model || '';
        activeChannelKey = 'c' + b.dataset.apiUse;
        if (hasNative) N.saveConfig(JSON.stringify(cfg));
        showPage('config'); loadConfig();
        toast('已启用 ' + (x.name || '自定义 API'), 'ok');
      });
    });
    $$('#customApiList [data-api-edit]').forEach(function (b) {
      b.addEventListener('click', function () { openApiEditor(+b.dataset.apiEdit); });
    });
    $$('#customApiList [data-api-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var i = +b.dataset.apiDel;
        if (!confirm('删除这个自定义 API？')) return;
        cfg.customApis.splice(i, 1);
        if (hasNative) N.saveConfig(JSON.stringify(cfg));
        renderCustomApis(); renderChannels();
        toast('已删除', 'ok');
      });
    });
  }
  var editingApiIndex = -1;
  function openApiEditor(idx) {
    editingApiIndex = idx;
    var ed = $('#customApiEditor');
    if (!ed) return;
    var x = idx >= 0 ? (cfg.customApis || [])[idx] : null;
    $('#apiName').value = x ? (x.name || '') : '';
    $('#apiBase').value = x ? (x.base || '') : '';
    $('#apiKey').value = x ? (x.key || '') : '';
    $('#apiModel').value = x ? (x.model || '') : '';
    ed.style.display = '';
  }
  function closeApiEditor() { var ed = $('#customApiEditor'); if (ed) ed.style.display = 'none'; editingApiIndex = -1; }
  $('#apiSave').addEventListener('click', function () {
    var base = $('#apiBase').value.trim().replace(/\/+$/, '');
    if (!base) { toast('请填 Base URL', 'bad'); return; }
    if (!Array.isArray(cfg.customApis)) cfg.customApis = [];
    var item = { name: $('#apiName').value.trim() || ('自定义 ' + (cfg.customApis.length + 1)), base: base, key: $('#apiKey').value.trim(), model: $('#apiModel').value.trim() };
    if (editingApiIndex >= 0) cfg.customApis[editingApiIndex] = item;
    else cfg.customApis.push(item);
    if (hasNative) N.saveConfig(JSON.stringify(cfg));
    closeApiEditor(); renderCustomApis(); renderChannels();
    toast('已保存自定义 API', 'ok');
  });
  $('#apiCancel').addEventListener('click', closeApiEditor);
  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).catch(function () {});
    else { var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) {} document.body.removeChild(ta); }
  }

  /* ---------- 模型分区 ---------- */
  function grpSave() {
    if (!Array.isArray(cfg.groups)) cfg.groups = [];
    if (hasNative) {
      N.saveConfig(JSON.stringify(cfg));
      try { N.restartProxy(); } catch (e) {}
      toast('分区已保存，代理重启中', 'ok');
      setTimeout(refreshStatus, 1200);
    } else toast('分区已保存（预览模式）', 'ok');
  }
  function renderGroups() {
    var box = $('#groupList'); if (!box) return;
    var groups = Array.isArray(cfg.groups) ? cfg.groups : [];
    var enabled = groups.filter(function (g) { return g.enabled !== false; }).length;
    if ($('#grpInfo')) $('#grpInfo').innerHTML = '已启用 <b>' + enabled + '</b> / ' + groups.length;
    if (!groups.length) {
      box.innerHTML = '<div class="empty-hint">还没有分区，点右上角「新建分区」。<br>分区把多个模型归为一组，对外暴露 g1/auto 虚拟模型。</div>';
      return;
    }
    box.innerHTML = groups.map(function (g, gi) {
      var ms = Array.isArray(g.models) ? g.models : [];
      var mHtml = ms.map(function (m, mi) {
        return '<div class="grp-model">'
          + '<input type="checkbox" data-g="' + gi + '" data-m="' + mi + '"' + (m.enabled !== false ? ' checked' : '') + ' title="参与轮换">'
          + '<span class="gm-id">' + esc(m.id) + '</span>'
          + '<input class="gm-alias" type="text" data-g="' + gi + '" data-m="' + mi + '" value="' + esc(m.alias || '') + '" placeholder="别名(可选)">'
          + '<button class="gm-del" type="button" data-g="' + gi + '" data-m="' + mi + '">✕</button></div>';
      }).join('');
      return '<div class="grp-card">'
        + '<div class="grp-card-head">'
          + '<label class="grp-toggle"><input type="checkbox" data-genable="' + gi + '"' + (g.enabled !== false ? ' checked' : '') + '> 启用</label>'
          + '<input class="grp-name" type="text" data-gname="' + gi + '" value="' + esc(g.name || '') + '" placeholder="分区名称">'
          + '<input class="grp-short" type="text" data-gshort="' + gi + '" value="' + esc(g.short || '') + '" placeholder="短名g1">'
          + '<button class="grp-del" type="button" data-gdel="' + gi + '">删除</button>'
        + '</div>'
        + '<div class="grp-models">' + (mHtml || '<div class="empty-hint">组内暂无模型</div>') + '</div>'
        + '<div class="grp-add-row"><input class="grp-newmodel" type="text" data-gnew="' + gi + '" placeholder="模型 id，如 baidu/ernie-5.5-flash-preview:free">'
          + '<button class="mini-btn" type="button" data-gadd="' + gi + '">+ 加模型</button></div>'
        + '</div>';
    }).join('');
    // 事件绑定
    $$('#groupList [data-genable]').forEach(function (el) {
      el.addEventListener('change', function () { groups[+el.dataset.genable].enabled = el.checked; grpSave(); renderGroups(); });
    });
    $$('#groupList [data-gname]').forEach(function (el) {
      el.addEventListener('change', function () { groups[+el.dataset.gname].name = el.value.trim(); grpSave(); });
    });
    $$('#groupList [data-gshort]').forEach(function (el) {
      el.addEventListener('change', function () { groups[+el.dataset.gshort].short = el.value.trim().replace(/[^a-zA-Z0-9_-]/g, ''); grpSave(); renderGroups(); });
    });
    $$('#groupList [data-gdel]').forEach(function (el) {
      el.addEventListener('click', function () { groups.splice(+el.dataset.gdel, 1); grpSave(); renderGroups(); });
    });
    $$('#groupList [data-gadd]').forEach(function (el) {
      el.addEventListener('click', function () {
        var gi = +el.dataset.gadd;
        var inp = $('#groupList [data-gnew="' + gi + '"]');
        var id = inp && inp.value.trim(); if (!id) { toast('请填模型 id', 'bad'); return; }
        if (!Array.isArray(groups[gi].models)) groups[gi].models = [];
        groups[gi].models.push({ id: id, enabled: true, alias: '' });
        grpSave(); renderGroups();
      });
    });
    $$('#groupList [data-m]').forEach(function (el) {
      el.addEventListener('change', function () {
        var g = +el.dataset.g, m = +el.dataset.m;
        if (el.classList.contains('gm-alias')) groups[g].models[m].alias = el.value.trim();
        else groups[g].models[m].enabled = el.checked;
        grpSave();
      });
    });
    $$('#groupList .gm-del').forEach(function (el) {
      el.addEventListener('click', function () { groups[+el.dataset.g].models.splice(+el.dataset.m, 1); grpSave(); renderGroups(); });
    });
  }
  $('#grpCreate').addEventListener('click', function () {
    if (!Array.isArray(cfg.groups)) cfg.groups = [];
    var n = cfg.groups.length + 1;
    cfg.groups.push({ name: '分区 ' + n, short: 'g' + n, enabled: true, models: [] });
    grpSave(); renderGroups();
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
