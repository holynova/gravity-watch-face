package cc.xiaosang.gravitywatch;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.SensorManager;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private WebView web;
    private DeviceSensors sensors;
    private HeadTracker tracker;
    private Vibrator vibrator;
    private boolean resumed, enableAfterResume;
    private volatile boolean pending;
    private volatile String result = "off";

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        Display display = getWindowManager().getDefaultDisplay();
        sensors = new DeviceSensors(getSystemService(SensorManager.class), display);
        tracker = new HeadTracker(this, display);
        vibrator = getSystemService(Vibrator.class);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(22, 61, 39));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setOnApplyWindowInsetsListener((v, insets) -> {
            ViewGroup.MarginLayoutParams p = (ViewGroup.MarginLayoutParams) v.getLayoutParams();
            p.setMargins(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            v.setLayoutParams(p);
            return insets.consumeSystemWindowInsets();
        });
        setContentView(web);
        getWindow().getDecorView().setBackgroundColor(Color.rgb(16, 33, 24));
        getWindow().setStatusBarColor(Color.rgb(16, 33, 24));
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::handleBack);
        }
        WebSettings settings = web.getSettings();
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        // Three.js needs JavaScript. Only packaged assets on HOST are served,
        // navigation is blocked and the manifest does not grant INTERNET.
        settings.setJavaScriptEnabled(true);
        settings.setBlockNetworkLoads(true);
        settings.setGeolocationEnabled(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String path = uri.getPath();
                if ("https".equals(uri.getScheme()) && HOST.equals(uri.getAuthority()) &&
                        path != null && path.matches("/[A-Za-z0-9_./-]+") && !path.contains("..")) {
                    String ext = path.substring(path.lastIndexOf('.') + 1);
                    String mime = switch (ext) {
                        case "html" -> "text/html";
                        case "css" -> "text/css";
                        case "js" -> "text/javascript";
                        case "svg" -> "image/svg+xml";
                        case "mp3" -> "audio/mpeg";
                        case "webmanifest" -> "application/manifest+json";
                        default -> null;
                    };
                    if (mime != null) {
                        try {
                            return new WebResourceResponse(mime, ext.equals("mp3") ? null : "UTF-8", 200, "OK",
                                Collections.singletonMap("Content-Security-Policy",
                                    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src 'none'; object-src 'none'; base-uri 'none'"),
                                getAssets().open(path.substring(1)));
                        } catch (IOException ignored) {}
                    }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null,
                        new ByteArrayInputStream(new byte[0]));
            }
        });
        web.addJavascriptInterface(new Bridge(), "GravityDevice");
        web.loadUrl("https://" + HOST + "/index.html");
    }

    private void camera(boolean on) {
        if (!on || !resumed) {
            tracker.stop();
            result = "off";
            enableAfterResume = false;
        } else if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            result = "off";
            tracker.start();
        } else if (!pending) {
            pending = true;
            requestPermissions(new String[]{Manifest.permission.CAMERA}, 41);
        }
    }

    @Override public void onRequestPermissionsResult(int id, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(id, permissions, grants);
        if (id != 41 || !pending) return;
        pending = false;
        if (grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) {
            if (resumed) camera(true); else enableAfterResume = true;
        } else {
            result = "denied";
        }
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        sensors.start();
        web.onResume();
        if (enableAfterResume) {
            enableAfterResume = false;
            camera(true);
        }
    }

    @Override protected void onPause() {
        resumed = false;
        camera(false);
        sensors.stop();
        vibrator.cancel();
        web.onPause();
        super.onPause();
    }

    @Override protected void onDestroy() {
        tracker.destroy();
        ((ViewGroup) web.getParent()).removeView(web);
        web.destroy();
        super.onDestroy();
    }

    @Override public void onBackPressed() { handleBack(); }

    private void handleBack() {
        web.evaluateJavascript("window.gravityBack?.() || false", consumed -> {
            if (!"true".equals(consumed)) finish();
        });
    }

    final class Bridge {
        @JavascriptInterface public String read() {
            String head = tracker.read();
            if ("null".equals(head)) head = "[\"" + (pending ? "starting" : result) + "\"]";
            return "[" + sensors.read() + "," + head + "]";
        }

        @JavascriptInterface public void track(boolean on) {
            runOnUiThread(() -> camera(on));
        }

        @JavascriptInterface public void pulse(int duration) {
            runOnUiThread(() -> {
                if (!resumed || duration <= 0) vibrator.cancel();
                else if (vibrator.hasVibrator()) vibrator.vibrate(VibrationEffect.createOneShot(
                    Math.min(45, duration), Math.min(230, 40 + duration * 10)));
            });
        }

        @JavascriptInterface public void fullscreen(boolean full) {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 30) {
                    WindowInsetsController controller = getWindow().getInsetsController();
                    if (controller == null) return;
                    controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                    if (full) controller.hide(WindowInsets.Type.systemBars());
                    else controller.show(WindowInsets.Type.systemBars());
                } else {
                    web.setSystemUiVisibility(full ? View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY |
                        View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN : 0);
                }
            });
        }
    }
}
