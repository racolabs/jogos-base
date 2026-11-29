/**
 * De onde o jogo lê a configuração remota (`config.json`), dentro e fora do app.
 *
 * No navegador o arquivo é do próprio site. Dentro da casca a página vem do pacote (`https://localhost`),
 * então esse mesmo caminho devolve o arquivo que foi empacotado no dia do build: mudar um número exigiria
 * publicar versão nova. Por isso, no app, a ordem é:
 *   1. o `config.json` do site do jogo, pela rede (e a resposta fica guardada no aparelho);
 *   2. a última resposta guardada, quando o site não responde (sem rede, tempo esgotado, site fora do ar);
 *   3. o arquivo do pacote, para quem nunca conseguiu falar com o site.
 * Assim, mudar a configuração do app é editar o JSON e subir o site, e um site lento não devolve o jogador
 * aos números do dia do build.
 *
 * `loadAppConfig` também aplica a cópia guardada na hora, antes de a rede responder: o que é decidido logo
 * na abertura (o anúncio de abertura) já sai com o que o site mandou da última vez.
 *
 * O site precisa liberar a leitura de outra origem para esse arquivo (`Access-Control-Allow-Origin` no
 * `/config.json`); sem isso o WebView bloqueia a resposta e o app fica com o arquivo do pacote.
 * O pedido não leva cookie nem identificador (`credentials: 'omit'`).
 */
import { FallbackConfigSource, HttpConfigSource, loadConfig, resolveConfig, type ConfigSource, type ConfigValues, type LoadedConfig, type ResolveOptions } from '../config/index.ts';
import { BrowserStore, type KeyValueStore } from '../storage/index.ts';
import { platformOf, type AppPlatform } from './platform.ts';

export interface AppConfigSourceOptions {
  /** Site público do jogo, com https (ex.: `https://dobra.racolabs.app`). */
  site: string;
  /**
   * Caminho do arquivo servido junto com a página (no site do Dobra, a raiz; no pacote de portal da
   * Paciência, relativo). Sem padrão de propósito: um caminho absoluto fixo aqui iria para o pacote de
   * todo jogo, e o validador dos portais reprova caminho absoluto.
   */
  local: string;
  /** Padrão: a plataforma em que o jogo está rodando. */
  platform?: AppPlatform;
  /** Quanto esperar o site antes de usar a cópia guardada ou o arquivo do pacote. Padrão: 3000 ms. */
  timeoutMs?: number;
  /** Onde a última resposta do site fica guardada. Padrão: o armazenamento do aparelho. */
  store?: KeyValueStore;
  /** Só testes. */
  fetchFn?: typeof fetch;
}

/** Chave da última resposta do site. Cada app tem o próprio armazenamento, então não há mistura entre jogos. */
export const SAVED_CONFIG_KEY = 'rl.config.site';
/** Acima disto a resposta não é guardada (um `config.json` de verdade tem poucas centenas de bytes). */
const SAVED_CONFIG_MAX = 32_768;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Endereço do `config.json` no site do jogo, ou null se `site` não for um endereço https. */
export function remoteConfigUrl(site: string): string | null {
  try {
    const url = new URL('config.json', site.endsWith('/') ? site : `${site}/`);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** A última resposta do site guardada neste aparelho, ou null. Só o app guarda; no navegador é sempre null. */
export function savedAppConfig(store: KeyValueStore = new BrowserStore()): Record<string, unknown> | null {
  try {
    const saved: unknown = JSON.parse(store.get(SAVED_CONFIG_KEY) ?? 'null');
    return isObject(saved) ? saved : null;
  } catch {
    return null;
  }
}

/** A fonte da rede, guardando no aparelho cada resposta válida. */
class RememberedSource implements ConfigSource {
  constructor(
    private readonly source: ConfigSource,
    private readonly store: KeyValueStore,
  ) {}

  async load(): Promise<unknown> {
    const raw = await this.source.load();
    if (isObject(raw)) {
      const text = JSON.stringify(raw);
      if (text.length <= SAVED_CONFIG_MAX) this.store.set(SAVED_CONFIG_KEY, text);
    }
    return raw;
  }
}

/** A cópia guardada como fonte: falha quando não há nenhuma, e aí a vez passa para o arquivo do pacote. */
class SavedSource implements ConfigSource {
  constructor(private readonly store: KeyValueStore) {}

  async load(): Promise<unknown> {
    const saved = savedAppConfig(this.store);
    if (saved === null) throw new Error('config: nada guardado');
    return saved;
  }
}

/**
 * A fonte da configuração: no navegador, o arquivo do site; no app, o site, depois a última resposta
 * guardada e por fim o arquivo do pacote.
 */
export function appConfigSource({ site, local, platform = platformOf(), timeoutMs = 3000, store = new BrowserStore(), fetchFn }: AppConfigSourceOptions): ConfigSource {
  const bundled = new HttpConfigSource(local, timeoutMs, fetchFn);
  const remote = platform === 'web' ? null : remoteConfigUrl(site);
  if (!remote) return bundled;
  return new FallbackConfigSource([new RememberedSource(new HttpConfigSource(remote, timeoutMs, fetchFn), store), new SavedSource(store), bundled]);
}

/**
 * Carrega a configuração e entrega a `apply`. No app, `apply` é chamada duas vezes:
 *   - na hora (antes de esta função devolver), com a última resposta guardada do site, se houver;
 *   - de novo quando a rede responde (ou, sem resposta, com a cópia guardada ou o arquivo do pacote).
 * Chame antes de `AppSession.start()`: o anúncio de abertura é decidido na abertura e não espera a rede.
 * No navegador é uma chamada só, como `loadConfig`. Nunca rejeita.
 */
export function loadAppConfig<T extends ConfigValues>(
  defaults: T,
  opts: AppConfigSourceOptions & ResolveOptions<T>,
  apply: (cfg: LoadedConfig<T>) => void,
): Promise<LoadedConfig<T>> {
  const platform = opts.platform ?? platformOf();
  const store = opts.store ?? new BrowserStore();
  const saved = platform === 'web' ? null : savedAppConfig(store);
  if (saved !== null) apply({ ...resolveConfig(defaults, saved, opts), raw: saved });
  return loadConfig(defaults, appConfigSource({ ...opts, platform, store }), opts).then((cfg) => {
    apply(cfg);
    return cfg;
  });
}
