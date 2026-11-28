package app.racolabs.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import org.junit.Test;

public class PaginaDePastaTest {

    private static final Set<String> PACOTE = new HashSet<>(
        Arrays.asList("/index.html", "/pt/index.html", "/pt/privacidade/index.html", "/assets/app.js")
    );

    private static String indexDe(String caminho) {
        return PaginaDePasta.indexDe(caminho, PACOTE::contains);
    }

    @Test
    public void pastaDoJogoViraOIndexDela() {
        assertEquals("/pt/index.html", indexDe("/pt/"));
        assertEquals("/pt/privacidade/index.html", indexDe("/pt/privacidade/"));
        assertEquals("/pt/privacidade/index.html", indexDe("/pt/privacidade"));
    }

    @Test
    public void raizArquivoEPastaQueNaoExisteSeguemComOCapacitor() {
        assertNull(indexDe("/"));
        assertNull(indexDe(""));
        assertNull(indexDe(null));
        assertNull(indexDe("/assets/app.js"));
        assertNull(indexDe("/pt/index.html"));
        assertNull(indexDe("/en/"));
        assertNull(indexDe("/pt/nao-existe/"));
    }

    @Test
    public void caminhoQueTentaSairDaPastaNaoETrocado() {
        assertNull(indexDe("/pt/../pt/"));
        assertNull(indexDe("//pt/"));
    }
}
