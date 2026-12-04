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
        api('GET', '/health', '').then(function (r) { toast('健康检查通过 · ' + (r.data.model || 'ok'), 'ok'); })
          .catch(function (e) { toast(e.message, 'bad'); });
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
    $('#cfgApiKey').value = cfg.apiKey || '';
    $('#cfgAdmin').value = cfg.adminToken || '';
    // 模型通道
    var ch = cfg.channel || 'mcloud';
    $$('.chan-opt').forEach(function (b) { b.classList.toggle('selected', b.dataset.chan === ch); });
    $('#customChanFields').style.display = ch === 'custom' ? '' : 'none';
    $('#cfgUpstreamBase').value = cfg.upstreamBase || '';
    $('#cfgUpstreamKey').value = cfg.upstreamKey || '';
    $('#cfgUpstreamModel').value = cfg.upstreamModel || '';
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
    cfg.apiKey = $('#cfgApiKey').value.trim();
    cfg.adminToken = $('#cfgAdmin').value.trim();
    cfg.channel = chosenChannel;
    cfg.upstreamBase = $('#cfgUpstreamBase').value.trim().replace(/\/+$/, '');
    cfg.upstreamKey = $('#cfgUpstreamKey').value.trim();
    cfg.upstreamModel = $('#cfgUpstreamModel').value.trim();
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
  function renderModels() {
    var list = $('#modelList');
    if (!models.length) { list.innerHTML = '<div class="loading">暂无模型</div>'; return; }
    var cur = cfg.model || '';
    list.innerHTML = models.map(function (m, i) {
      var active = m.id === cur;
      var picked = modelPicked(m.id);
      var badge = m.isDefault ? '<span class="mi-badge">默认</span>' : (m.paid || !m.available ? '<span class="mi-badge paid">需开通</span>' : '');
      return '<div class="model-item' + (active ? ' active' : '') + (m.available === false ? ' disabled' : '') + '" data-i="' + i + '">'
        + '<label class="mi-check" title="暴露给 /v1/models"><input type="checkbox" data-pick="' + i + '"' + (picked ? ' checked' : '') + '></label>'
        + '<div class="mi-main"><span class="mi-name">' + esc(m.name || prettyModel(m.id)) + '</span><span class="mi-id">' + esc(m.id) + '</span></div>'
        + badge + '</div>';
    }).join('');
    $$('#modelList .mi-check input').forEach(function (cb) {
      cb.addEventListener('click', function (e) { e.stopPropagation(); });
      cb.addEventListener('change', function () {
        var m = models[+cb.dataset.pick];
        if (!m || !m.id) return;
        if (!Array.isArray(cfg.visibleModels) || !cfg.visibleModels.length) {
          cfg.visibleModels = models.map(function (x) { return x.id; }); // 首次操作：固化当前全选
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

  $('#queryAccount').addEventListener('click', function () {
    if (!hasNative || typeof N.accountInfo !== 'function') {
      showResult('#accountResult', '<div class="ui-title">账户信息（预览模拟）</div><div class="ui-changelog">当前账号：138****0000<br>余额字段：上游未提供对外余额接口</div>');
      return;
    }
    var btn = $('#queryAccount'); btn.disabled = true;
    showResult('#accountResult', '<div class="ui-meta">正在读取上游账户信息…</div>');
    var id = cbOnce(function (r) {
      btn.disabled = false;
      if (!r || !r.ok) { showResult('#accountResult', '<div class="ui-title"><span class="ui-bad">查询失败</span></div><div class="ui-changelog">' + esc((r && r.message) || '未知错误') + '</div>'); return; }
      var d = r.data || {}, rows = [];
      // 只展示真实存在的字段，不虚构余额
      var candidates = ['balance', 'credit', 'point', 'points', 'score', 'quota', 'remain', 'remainQuota', 'availableBalance', 'coins', 'integral', 'amount'];
      candidates.forEach(function (k) { if (d[k] !== undefined && d[k] !== null) rows.push([k, d[k]]); });
      // 兜底：扫描嵌套一层对象里可能的余额字段
      Object.keys(d).forEach(function (k) {
        var v = d[k];
        if (v && typeof v === 'object') candidates.forEach(function (ck) {
          if (v[ck] !== undefined && v[ck] !== null) rows.push([k + '.' + ck, v[ck]]);
        });
      });
      var html = '<div class="ui-title">账户信息</div>';
      if (rows.length) {
        rows.slice(0, 12).forEach(function (p) { html += '<div class="ui-changelog">' + esc(p[0]) + '：<strong>' + esc(String(p[1])) + '</strong></div>'; });
      } else {
        html += '<div class="ui-changelog">上游账户接口未返回余额 / 积分类字段。该服务的模型当前均为免费额度，用量可在下方统计查看。</div>';
        var basic = ['username', 'userDomainId', 'userId', 'mobile', 'account', 'nickname'];
        basic.forEach(function (k) { if (d[k] !== undefined && d[k] !== null) html += '<div class="ui-meta">' + esc(k) + '：' + esc(String(d[k])) + '</div>'; });
      }
      showResult('#accountResult', html);
    });
    N.accountInfo(id);
  });

  $('#clearUsage').addEventListener('click', function () {
    if (!hasNative || typeof N.clearUsage !== 'function') { toast('预览模式无需清空', 'ok'); loadUsage(); return; }
    N.clearUsage(); loadUsage(); toast('统计已清空', 'ok');
  });

  /* ---------- 模型通道切换 ---------- */
  var chosenChannel = 'mcloud';
  $$('.chan-opt').forEach(function (b) {
    b.addEventListener('click', function () {
      chosenChannel = b.dataset.chan;
      $$('.chan-opt').forEach(function (x) { x.classList.remove('selected'); });
      b.classList.add('selected');
      $('#customChanFields').style.display = chosenChannel === 'custom' ? '' : 'none';
      // 自动把选定通道写进配置，避免用户忘记点保存
      cfg.channel = chosenChannel;
      if (hasNative) N.saveConfig(JSON.stringify(cfg));
      toast(chosenChannel === 'custom' ? '已切到自定义上游 · 填好地址后点保存' : '已切回中国移动云盘', 'ok');
    });
  });
  $('#testChannel').addEventListener('click', function () {
    // 先把当前输入暂存并保存，确保网关读到最新上游配置
    cfg.channel = 'custom';
    cfg.upstreamBase = $('#cfgUpstreamBase').value.trim().replace(/\/+$/, '');
    cfg.upstreamKey = $('#cfgUpstreamKey').value.trim();
    cfg.upstreamModel = $('#cfgUpstreamModel').value.trim();
    if (!cfg.upstreamBase) { $('#channelResult').innerHTML = '<span class="ui-bad">请先填上游地址</span>'; return; }
    if (hasNative) N.saveConfig(JSON.stringify(cfg));
    $('#channelResult').innerHTML = '正在测试连通性…';
    // 用现有的 testModel（走本地代理 = custom 透传），收到正文即成功
    var id = cbOnce(function (r) {
      if (r && r.ok) $('#channelResult').innerHTML = '<span class="ui-ok">✓ 连通正常</span> · ' + esc(r.latencyMs) + 'ms<br><span class="ui-meta">' + esc((r.reply || '').slice(0, 120)) + '</span>';
      else $('#channelResult').innerHTML = '<span class="ui-bad">✗ 失败</span> · ' + esc((r && r.message) || '未知错误');
    });
    if (hasNative) N.testModel(id);
    else $('#channelResult').innerHTML = '<span class="ui-meta">预览模式：真机上会发「用一句话介绍你自己」测试</span>';
  });

  /* ---------- 模型源向导 ---------- */
  // 手机直连免费池：纯云端 OpenAI 兼容接口，App 手机直连，无需电脑/登录/Key。
  // probe 为 /models 探针地址（经本地网关代理探测延迟与可用性，规避 WebView 跨域）。
  var DIRECT_SOURCES = [
    { name: 'Kilo 免费池', badge: '免登录 · 自动路由', badgeKey: false,
      desc: 'Kilo Code 公共免费池，OpenRouter 兼容，无需 Key。kilo-auto/free 自动挑可用免费模型；也可指定 baidu/ernie-5.5-flash-preview:free 等。偶发 429 稍后重试即可。',
      meta: 'base: https://api.kilo.ai/api/openrouter/ · 模型: kilo-auto/free',
      cmd: 'https://api.kilo.ai/api/openrouter/',
      probe: 'https://api.kilo.ai/api/openrouter/models',
      apply: { base: 'https://api.kilo.ai/api/openrouter/', key: '', model: 'kilo-auto/free' } },
    { name: 'LLM7', badge: '免登录 · 每日约60次', badgeKey: false,
      desc: 'llm7.io 匿名公共接口，无需 Key，免费模型多（实测 92 个）。model 填 default 即自动路由。适合轻量日常调用。',
      meta: 'base: https://api.llm7.io/v1 · 模型: default',
      cmd: 'https://api.llm7.io/v1',
      probe: 'https://api.llm7.io/v1/models',
      apply: { base: 'https://api.llm7.io/v1', key: '', model: 'default' } },
    { name: 'OVHcloud AI', badge: '免登录 · 公共端点', badgeKey: false,
      desc: 'OVHcloud 公共 AI Endpoints，无需 Key，含 gpt-oss / Llama / Qwen 等（实测 33 个）。无 SLA，高峰可能限流。',
      meta: 'base: https://oai.endpoints.kepler.ai.cloud.ovh.net/v1 · 模型: gpt-oss-120b',
      cmd: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1',
      probe: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/models',
      apply: { base: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1', key: '', model: 'gpt-oss-120b' } },
    { name: 'BlockRun', badge: '免登录 · NVIDIA 池', badgeKey: false,
      desc: 'NVIDIA 托管的 billing=free 公共模型池，无需 Key，Nemotron / Cohere 等（实测 126 个）。',
      meta: 'base: https://blockrun.ai/api/v1 · 模型: nvidia/nemotron-3.5-lightning',
      cmd: 'https://blockrun.ai/api/v1',
      probe: 'https://blockrun.ai/api/v1/models',
      apply: { base: 'https://blockrun.ai/api/v1', key: '', model: 'nvidia/nemotron-3.5-lightning' } },
    { name: 'OpenCode Zen', badge: '免登录 · 匿名额度', badgeKey: false,
      desc: 'OpenCode Zen 免费模型（实测 108 个），无需 Key。注：部分地区不可用，若探测失败请换其它池。',
      meta: 'base: https://opencode.ai/zen/v1 · 模型: beam-free',
      cmd: 'https://opencode.ai/zen/v1',
      probe: 'https://opencode.ai/zen/v1/models',
      apply: { base: 'https://opencode.ai/zen/v1', key: '', model: 'beam-free' } },
    { name: 'Pollinations', badge: '免登录 · 极简', badgeKey: false,
      desc: 'Pollinations 匿名 OpenAI 兼容通道，无需 Key。模型少但稳定，适合兜底。',
      meta: 'base: https://text.pollinations.ai/openai · 模型: openai',
      cmd: 'https://text.pollinations.ai/openai',
      probe: 'https://text.pollinations.ai/openai/models',
      apply: { base: 'https://text.pollinations.ai/openai', key: '', model: 'openai' } }
  ];
  var PROXY_SOURCES = [
    { name: 'ZeroToken', badge: '无需 Key', badgeKey: false, desc: '浏览器自动化复用网页额度，13 家平台：Claude / ChatGPT / DeepSeek / Gemini / Kimi / 豆包 / GLM 等。手机号登录对应网页即可。', meta: 'MIT · Node ≥22 + Chrome · 监听 18789', cmd: 'npm i -g zerotoken && zerotoken login kimi-web' },
    { name: 'OpenClaw Zero-Token', badge: '无需 Key', badgeKey: false, desc: 'Playwright 抓网页 Cookie，12 家平台统一 OpenAI 网关。支持 AskOnce 多模型对比。', meta: 'MIT · Node ≥22 + pnpm + Chrome', cmd: 'git clone https://github.com/linuxhsj/openclaw-zero-token.git' },
    { name: 'ds-free-api', badge: '无需 Key', badgeKey: false, desc: '把 DeepSeek 网页免费额度转成 OpenAI 接口，单二进制、带管理面板。需自己的 DeepSeek 账号。', meta: '开源 · Rust 单文件 · 监听 22217', cmd: 'docker run -d -p 22217:22217 ds-free-api' },
    { name: 'g4f (GPT4Free)', badge: '无需 Key', badgeKey: false, desc: '聚合多家可访问 provider，OpenAI 兼容 API。部分 provider 免登录，部分需 Cookie/HAR。', meta: 'GPLv3 · Python 3.10+ · 监听 1337', cmd: 'python -m g4f --port 1337' }
  ];
  var OFFICIAL_SOURCES = [
    { name: 'GitHub Models', badge: '免费 Key', badgeKey: true, desc: 'GPT-4o / Llama / DeepSeek 等，生成 GitHub Token 即可调用，官方稳定。', meta: 'base_url: https://models.github.ai/v1', cmd: 'https://github.com/settings/tokens' },
    { name: 'Groq', badge: '免费 Key', badgeKey: true, desc: 'Llama / GPT-OSS 等高速推理，免费额度充足。', meta: 'base_url: https://api.groq.com/openai/v1', cmd: 'https://console.groq.com/keys' },
    { name: 'Cerebras', badge: '免费 Key', badgeKey: true, desc: '超高速 Llama / Qwen，免费层可用。', meta: 'base_url: https://api.cerebras.ai/v1', cmd: 'https://cloud.cerebras.ai' },
    { name: 'FreeLLMAPI', badge: '聚合免费', badgeKey: true, desc: '把 14+ 家免费额度聚合到一个 /v1，密钥 AES-256-GCM 加密存本地。需各家免费 Key。', meta: 'MIT · Node/Docker · 监听 3001', cmd: 'docker run -d -p 3001:3001 freellmapi' }
  ];
  function srcCard(x, idx, probe) {
    var apply = x.apply;
    var speedBtn = probe
      ? '<button class="src-cmd src-speed" type="button" data-speed="' + esc(probe) + '">测速</button>'
      : '';
    var speedStatus = probe ? '<div class="src-probe" id="probe-' + idx + '"></div>' : '';
    return '<div class="src-card"><div class="src-card-head"><strong>' + esc(x.name) + '</strong><span class="src-badge' + (x.badgeKey ? ' key' : '') + '">' + esc(x.badge) + '</span></div>'
      + '<p class="src-desc">' + esc(x.desc) + '</p><div class="src-meta">' + esc(x.meta) + '</div>'
      + speedStatus
      + '<div class="src-cmds"><button class="src-cmd" type="button" data-copy="' + esc(x.cmd) + '">' + esc(x.cmd) + '</button>'
      + speedBtn
      + (apply
          ? '<button class="src-cmd src-go" type="button" data-apply="' + idx + '">一键配置 →</button>'
          : '<button class="src-cmd src-go" type="button" data-goto="1">去配置 →</button>')
      + '</div></div>';
  }
  function renderSources() {
    var d0 = $('#directSourceList');
    if (d0) d0.innerHTML = DIRECT_SOURCES.map(function (x, i) { return srcCard(x, i, x.probe); }).join('');
    var box = $('#proxySourceList');
    if (box) box.innerHTML = PROXY_SOURCES.map(function (x, i) { return srcCard(x, 'p' + i); }).join('');
    var box2 = $('#officialSourceList');
    if (box2) box2.innerHTML = OFFICIAL_SOURCES.map(function (x, i) { return srcCard(x, 'o' + i); }).join('');
    var applyMap = {};
    DIRECT_SOURCES.forEach(function (x, i) { applyMap[i] = x.apply; });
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
          chosenChannel = 'custom';
          cfg.channel = 'custom';
          if (a.base) cfg.upstreamBase = a.base;
          if (a.key !== undefined) cfg.upstreamKey = a.key;
          if (a.model) cfg.upstreamModel = a.model;
          if (hasNative) N.saveConfig(JSON.stringify(cfg));
          showPage('config');
          loadConfig();
          toast('已填入 ' + (a.base || '上游') + '，可点「测试」验证', 'ok');
        } else if (b.dataset.goto) {
          chosenChannel = 'custom';
          cfg.channel = 'custom';
          if (hasNative) N.saveConfig(JSON.stringify(cfg));
          showPage('config');
          loadConfig();
          toast('已切到自定义上游，请填地址', 'ok');
        } else if (b.dataset.copy) {
          copyText(b.dataset.copy);
          toast('已复制', 'ok');
        }
      });
    });
  }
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
