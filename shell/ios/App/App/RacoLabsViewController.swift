import UIKit
import WebKit
import Capacitor

/**
 * O dist do jogo tem páginas próprias em pastas (/pt/privacidade/, /pt/como-jogar/...). O roteador padrão do
 * Capacitor troca todo endereço sem extensão pelo index.html da raiz (o jogo), então essas páginas nunca abririam
 * no app. Mesma regra do PaginaDePasta do Android: a pasta que tem index.html no pacote abre o dela.
 */
struct PaginaDePastaRouter: Router {
    var basePath: String = ""

    func route(for path: String) -> String {
        if let index = PaginaDePastaRouter.indexDe(path, existe: { FileManager.default.fileExists(atPath: basePath + $0) }) {
            return basePath + index
        }
        var padrao = CapacitorRouter()
        padrao.basePath = basePath
        return padrao.route(for: path)
    }

    /** Caminho do index.html da pasta pedida, ou nil para o comportamento padrão (raiz, arquivo com extensão ou pasta ausente). */
    static func indexDe(_ caminho: String, existe: (String) -> Bool) -> String? {
        if caminho.isEmpty || caminho == "/" || caminho.contains("..") || caminho.contains("//") { return nil }
        let semBarra = caminho.hasSuffix("/") ? String(caminho.dropLast()) : caminho
        let ultimo = semBarra.split(separator: "/").last.map(String.init) ?? ""
        if ultimo.contains(".") { return nil }
        let index = semBarra + "/index.html"
        return existe(index) ? index : nil
    }
}

/**
 * A tela do jogo. Além do Capacitor padrão:
 * - roteador de páginas de pasta (acima);
 * - navigator.standalone = true antes de a página rodar: o jogo está instalado, então o jogos-base não oferece
 *   "Adicionar à Tela de Início" (o passo a passo do Safari) dentro do app;
 * - fundo da janela e do WebView na cor do jogo (RLBackground, claro e escuro), sem clarão branco ao abrir.
 */
class RacoLabsViewController: CAPBridgeViewController {
    override func router() -> Router {
        return PaginaDePastaRouter()
    }

    // O Capacitor troca o userContentController da configuração pelo dele antes de criar o WebView; por isso o
    // script entra aqui, no controlador final, antes de a página carregar (loadWebView vem depois disto).
    override func capacitorDidLoad() {
        let standalone = "(function(){var t={get:function(){return true},configurable:true};"
            + "try{Object.defineProperty(Navigator.prototype,'standalone',t)}catch(e){}"
            + "try{Object.defineProperty(navigator,'standalone',t)}catch(e){}})();"
        webView?.configuration.userContentController.addUserScript(WKUserScript(source: standalone, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let bg = UIColor(named: "RLBackground") ?? .systemBackground
        view.backgroundColor = bg
        webView?.isOpaque = false
        webView?.backgroundColor = bg
        webView?.scrollView.backgroundColor = bg
    }
}
