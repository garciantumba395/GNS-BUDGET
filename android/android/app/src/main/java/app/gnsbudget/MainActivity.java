package app.gnsbudget;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /* Texte reçu par « Partager » (SMS d'opérateur). Gardé en mémoire uniquement, lu une seule fois par la page. */
    private static final int MAX_SHARED = 20000;
    private volatile String shared = "";

    /* Pont minimal : la page ne peut que récupérer (et vider) le texte partagé. */
    private class ShareBridge {
        @JavascriptInterface
        public String takeShared() {
            String s = shared;
            shared = "";
            return s;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        getBridge().getWebView().addJavascriptInterface(new ShareBridge(), "GNSShare");
        if (savedInstanceState == null) capture(getIntent());   // pas après une simple rotation de l'écran
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (capture(intent)) {
            getBridge().getWebView().post(() ->
                getBridge().getWebView().evaluateJavascript("window.dispatchEvent(new Event('gns-share'))", null));
        }
    }

    private boolean capture(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction()) || !"text/plain".equals(intent.getType())) return false;
        CharSequence t = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (t == null || t.length() == 0) return false;
        String s = t.toString();
        shared = s.length() > MAX_SHARED ? s.substring(0, MAX_SHARED) : s;
        return true;
    }
}
