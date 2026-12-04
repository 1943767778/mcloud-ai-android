package com.mc.proxy;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/** 内嵌网页版登录页，hook 登录响应自动抓令牌并写回 config.json。 */
public class TokenActivity extends Activity {

    private static final String HOME = "https://yun.139.com/w/#/";
    private WebView wv;
    private TextView tip;

    private static final String JS =
        "javascript:(function(){"
      + "if(window.__mcHook)return;window.__mcHook=1;"
      + "var seen={};"
      + "function send(o){try{var s=JSON.stringify(o);if(seen[s])return;seen[s]=1;MB.post(s);}catch(e){}}"
      + "function isTok(v){return typeof v==='string'&&v.length>16&&(v.indexOf('|')>0||/^Basic\\s/.test(v)||/^[A-Za-z0-9._\\-]{24,}$/.test(v));}"
      + "function phone(){try{var i=document.querySelectorAll('input');for(var j=0;j<i.length;j++){var v=i[j].value||'';if(/^1[3-9]\\d{9}$/.test(v)){try{localStorage.setItem('__mcPhone',v);}catch(e){}return v;}}}catch(e){}"
      +   "try{var s=localStorage.getItem('__mcPhone');if(s)return s;var t=localStorage.getItem('simplifyAccount');if(t&&/^1[3-9]\\d{9}$/.test(t))return t;}catch(e){}return '';}"
      + "function uid(o){if(!o||typeof o!=='object')return '';return o.userDomainId||o.userId||o.domainId||'';}"
      + "function scan(o,d){if(!o||typeof o!=='object'||d>4)return;"
      +   "var u=uid(o);"
      +   "try{if(isTok(o.token))send({token:o.token,account:phone(),userDomainId:u});"
      +   "else if(isTok(o.authToken))send({token:o.authToken,account:phone(),userDomainId:u});"
      +   "else if(u&&/^[A-Za-z0-9_\\-]{4,}$/.test(u))send({userDomainId:u,account:phone()});}catch(e){}"
      + "for(var k in o){try{if(o[k]&&typeof o[k]==='object')scan(o[k],d+1);}catch(e){}}"
      + "}"
      + "var P=JSON.parse;JSON.parse=function(t,r){var o=P.call(this,t,r);try{scan(o,0);}catch(e){}return o;};"
      + "var F=window.fetch;if(F){window.fetch=function(){try{var a=arguments,b=a[1];if(b&&b.headers){var h=b.headers;"
      +   "var v=(h.get?h.get('authorization'):h.authorization);if(v&&/^Basic\\s/.test(v))send({authorization:v});}}catch(e){}return F.apply(this,a);};}"
      + "var X=XMLHttpRequest.prototype.setRequestHeader;"
      + "XMLHttpRequest.prototype.setRequestHeader=function(k,v){try{if(/^authorization$/i.test(k)&&/^Basic\\s/.test(v))send({authorization:v});}catch(e){}return X.apply(this,arguments);};"
      + "})()";

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Core.init(this);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#0A0D14"));
        wv = new WebView(this);
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setUserAgentString("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                + "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        CookieManager.getInstance().setAcceptCookie(true);
        wv.addJavascriptInterface(new Bridge(), "MB");
        wv.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView v, String url) { v.loadUrl(JS); }
        });
        tip = new TextView(this);
        tip.setText("请登录中国移动云盘 · 令牌抓取后自动写回");
        tip.setTextColor(Color.WHITE);
        tip.setBackgroundColor(Color.parseColor("#111827"));
        tip.setTextSize(12);
        tip.setPadding(18, 8, 18, 12);
        root.addView(tip);

        TextView back = new TextView(this);
        back.setText("← 返回云犀");
        back.setTextColor(Color.parseColor("#7DD3FC"));
        back.setTextSize(13);
        back.setPadding(18, 18, 18, 6);
        back.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) { finish(); }
        });
        root.addView(back);

        root.addView(wv, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);
        wv.loadUrl(HOME);
    }

    @Override
    public void onBackPressed() {
        if (wv.canGoBack()) wv.goBack();
        else super.onBackPressed();
    }

    public class Bridge {
        @JavascriptInterface
        public void post(String json) {
            final boolean ok = Core.writeToken(json);
            // 抓到令牌后：若仍缺 userId，用原生通道异步补全（不等 Node 的 fetch）
            if (ok && Core.config().optString("userId", "").isEmpty()) {
                new Thread(new Runnable() { public void run() { Core.resolveUserIdDirect(); } }).start();
            }
            if (ok && Core.isRunning()) Core.restart();
            runOnUiThread(new Runnable() {
                public void run() {
                    if (ok) {
                        tip.setText("✓ 令牌已写入配置，可返回启动代理");
                        Toast.makeText(TokenActivity.this, "令牌已写入 ✓", Toast.LENGTH_LONG).show();
                    } else {
                        tip.setText("等待登录完成…");
                    }
                }
            });
        }
    }
}
