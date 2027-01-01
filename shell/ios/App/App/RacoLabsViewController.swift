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
 * Links "em nova aba" para páginas do próprio jogo (Ajuda e mais: Como jogar, Estratégias). O Capacitor entrega todo
 * target="_blank" ao sistema, e o iOS não sabe abrir capacitor://, então o toque não fazia nada. Aqui a página abre
 * numa folha por cima do jogo (a partida fica como estava). O resto do WKUIDelegate segue com o do Capacitor.
 */
final class LinksDaCasca: NSObject, WKUIDelegate {
    private let padrao: WKUIDelegate
    private let abrirPagina: (URL) -> Bool

    init(padrao: WKUIDelegate, abrirPagina: @escaping (URL) -> Bool) {
        self.padrao = padrao
        self.abrirPagina = abrirPagina
    }

    override func responds(to aSelector: Selector!) -> Bool {
        return super.responds(to: aSelector) || padrao.responds(to: aSelector)
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        return padrao
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, abrirPagina(url) { return nil }
        return padrao.webView?(webView, createWebViewWith: configuration, for: navigationAction, windowFeatures: windowFeatures)
    }
}

/**
 * A folha de uma página de conteúdo do pacote. Sem JavaScript: as páginas são HTML pronto, e assim uma segunda cópia
 * do jogo nunca roda aqui (gravaria por cima da partida). Um link que leva ao jogo (início ou variação) fecha a
 * folha; um link para fora abre no navegador do aparelho.
 */
final class PaginaViewController: UIViewController, WKNavigationDelegate {
    private let inicio: URL
    private let origem: URL
    private let pasta: String
    private var webView: WKWebView!

    init(inicio: URL, origem: URL, pasta: String) {
        self.inicio = inicio
        self.origem = origem
        self.pasta = pasta
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) não é usado") }

    /** A página é o próprio jogo? O HTML do jogo (início e variações) carrega o bundle como módulo; o de conteúdo não. */
    static func ehJogo(_ html: String) -> Bool {
        return html.range(of: "<script[^>]*type=\"module\"", options: .regularExpression) != nil
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        let arquivos = WebViewAssetHandler(router: PaginaDePastaRouter())
        arquivos.setAssetPath(pasta)
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(arquivos, forURLScheme: origem.scheme ?? "capacitor")
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        view.backgroundColor = UIColor(named: "RLBackground") ?? .systemBackground
        webView.isOpaque = false
        webView.backgroundColor = view.backgroundColor
        view.addSubview(webView)
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        webView.load(URLRequest(url: inicio))
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
        if url.scheme != origem.scheme || url.host != origem.host {
            if ["http", "https", "mailto"].contains(url.scheme ?? "") { UIApplication.shared.open(url) }
            return decisionHandler(.cancel)
        }
        var router = PaginaDePastaRouter()
        router.basePath = pasta
        if let html = try? String(contentsOfFile: router.route(for: url.path), encoding: .utf8), PaginaViewController.ehJogo(html) {
            decisionHandler(.cancel)
            dismiss(animated: true)
            return
        }
        if navigationAction.targetFrame == nil {
            webView.load(navigationAction.request)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }
}

/**
 * A tela do jogo. Além do Capacitor padrão:
 * - roteador de páginas de pasta (acima);
 * - links "em nova aba" para páginas do jogo abrem numa folha (LinksDaCasca, acima);
 * - navigator.standalone = true antes de a página rodar: o jogo está instalado, então o jogos-base não oferece
 *   "Adicionar à Tela de Início" (o passo a passo do Safari) dentro do app;
 * - fundo da janela e do WebView na cor do jogo (RLBackground, claro e escuro), sem clarão branco ao abrir.
 */
class RacoLabsViewController: CAPBridgeViewController {
    private var links: LinksDaCasca?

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
        if let padrao = webView?.uiDelegate {
            let links = LinksDaCasca(padrao: padrao) { [weak self] url in self?.abrirPagina(url) ?? false }
            self.links = links // uiDelegate é fraco: a referência fica aqui
            webView?.uiDelegate = links
        }
    }

    /** Abre em folha uma página do próprio jogo. false: não é endereço do app (segue o caminho do Capacitor). */
    private func abrirPagina(_ url: URL) -> Bool {
        guard let config = bridge?.config, url.scheme == config.localURL.scheme, url.host == config.localURL.host else { return false }
        let pagina = PaginaViewController(inicio: url, origem: config.localURL, pasta: config.appLocation.path)
        present(UINavigationController(rootViewController: pagina), animated: true)
        return true
    }
}
