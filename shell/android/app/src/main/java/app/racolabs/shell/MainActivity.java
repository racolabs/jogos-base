package app.racolabs.shell;

import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.IOException;
import java.io.InputStream;
import java.util.Map;

/** A casca: o WebView do Capacitor servindo o dist do jogo de dentro do pacote. O jogo da vez vem do build. */
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        bridge.setWebViewClient(new ClienteDoJogo(bridge));
        // Fundo do jogo (claro ou escuro, conforme o aparelho) até a página desenhar: sem piscar branco.
        bridge.getWebView().setBackgroundColor(getColor(R.color.rl_bg));
    }

    /** Igual ao cliente do Capacitor, mais as páginas de pasta do próprio jogo (veja PaginaDePasta). */
    private final class ClienteDoJogo extends BridgeWebViewClient {

        private final Bridge bridge;

        ClienteDoJogo(Bridge bridge) {
            super(bridge);
            this.bridge = bridge;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (url != null && bridge.getHost().equals(url.getHost())) {
                String index = PaginaDePasta.indexDe(url.getPath(), MainActivity.this::existeNoJogo);
                if (index != null) {
                    Uri trocada = url.buildUpon().path(index).build();
                    return super.shouldInterceptRequest(view, new PedidoTrocado(request, trocada));
                }
            }
            return super.shouldInterceptRequest(view, request);
        }
    }

    private boolean existeNoJogo(String caminho) {
        try (InputStream arquivo = getAssets().open("public" + caminho)) {
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    /** O mesmo pedido, com outro endereço. */
    private static final class PedidoTrocado implements WebResourceRequest {

        private final WebResourceRequest original;
        private final Uri url;

        PedidoTrocado(WebResourceRequest original, Uri url) {
            this.original = original;
            this.url = url;
        }

        @Override
        public Uri getUrl() {
            return url;
        }

        @Override
        public boolean isForMainFrame() {
            return original.isForMainFrame();
        }

        @Override
        public boolean isRedirect() {
            return original.isRedirect();
        }

        @Override
        public boolean hasGesture() {
            return original.hasGesture();
        }

        @Override
        public String getMethod() {
            return original.getMethod();
        }

        @Override
        public Map<String, String> getRequestHeaders() {
            return original.getRequestHeaders();
        }
    }
}
