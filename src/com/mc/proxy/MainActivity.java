package com.mc.proxy;

import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

/** 王靖博网关 —— 把 mcloud-ai-proxy 变成无需 Termux 的 Android 应用。 */
public class MainActivity extends Activity {

    private WebView web;
    private long lastBackAt = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Core.init(this);
        Core.scheduleUserIdAutoFill(); // 有令牌缺 userId 时自动补全，成功即停

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            Window w = getWindow();
            w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            w.setStatusBarColor(Color.parseColor("#0A0D14"));
            w.setNavigationBarColor(Color.parseColor("#0A0D14"));
        }

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0A0D14"));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setTextZoom(100);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setAllowFileAccessFromFileURLs(true);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, String url) {
                return url != null && (url.startsWith("http://") || url.startsWith("https://"));
            }
        });
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new AppBridge(this, web), "Native");
        web.loadUrl("file:///android_asset/index.html");
        setContentView(web);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) { web.goBack(); return; }
        long now = System.currentTimeMillis();
        if (now - lastBackAt < 2000) super.onBackPressed();
        else {
            lastBackAt = now;
            Toast.makeText(this, "再按一次退出（代理在后台继续运行）", Toast.LENGTH_SHORT).show();
        }
    }
}
