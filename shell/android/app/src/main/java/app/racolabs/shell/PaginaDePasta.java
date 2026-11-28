package app.racolabs.shell;

/**
 * O dist do jogo tem páginas próprias em pastas (/pt/privacidade/, /pt/como-jogar/...). O servidor local do
 * Capacitor troca todo endereço sem extensão pelo index.html da raiz (o jogo), então essas páginas nunca
 * abririam no app. Esta regra, pura, diz qual arquivo servir no lugar; a MainActivity só a aplica.
 */
public final class PaginaDePasta {

    /** Diz se um arquivo existe dentro da pasta do jogo no pacote (caminho começando com "/"). */
    public interface Existe {
        boolean arquivo(String caminho);
    }

    private PaginaDePasta() {}

    /**
     * Caminho do index.html da pasta pedida, ou null para deixar o Capacitor resolver como sempre
     * (raiz, arquivo com extensão ou pasta que o pacote não tem).
     */
    public static String indexDe(String caminho, Existe existe) {
        if (caminho == null || caminho.isEmpty() || caminho.equals("/")) return null;
        if (caminho.contains("..") || caminho.contains("//")) return null;
        String semBarra = caminho.endsWith("/") ? caminho.substring(0, caminho.length() - 1) : caminho;
        String ultimo = semBarra.substring(semBarra.lastIndexOf('/') + 1);
        if (ultimo.contains(".")) return null;
        String index = semBarra + "/index.html";
        return existe.arquivo(index) ? index : null;
    }
}
