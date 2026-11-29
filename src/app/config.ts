/**
 * De onde o jogo lê a configuração remota (`config.json`), dentro e fora do app.
 *
 * No navegador o arquivo é do próprio site: `/config.json`. Dentro da casca a página vem do pacote
 * (`https://localhost`), então esse mesmo caminho devolve o arquivo que foi empacotado no dia do build:
 * mudar um número exigiria publicar versão nova. Por isso, no app, a ordem é:
 *   1. o `config.json` do site do jogo, pela rede;
 *   2. o arquivo do pacote, quando o site não responde (sem rede, tempo esgotado, bloqueio).
 * Assim, mudar a configuração do app é editar o JSON e subir o site.
 *
 * O site precisa liberar a leitura de outra origem para esse arquivo (`Access-Control-Allow-Origin` no
 * `/config.json`); sem isso o WebView bloqueia a resposta e o app fica com o arquivo do pacote.
 * O pedido não leva cookie nem identificador (`credentials: 'omit'`).
 */
import { FallbackConfigSource, HttpConfigSource, type ConfigSource } from '../config/index.ts';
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
  /** Quanto esperar o site antes de usar o arquivo do pacote. Padrão: 3000 ms. */
  timeoutMs?: number;
  /** Só testes. */
  fetchFn?: typeof fetch;
}

/** Endereço do `config.json` no site do jogo, ou null se `site` não for um endereço https. */
export function remoteConfigUrl(site: string): string | null {
  try {
    const url = new URL('config.json', site.endsWith('/') ? site : `${site}/`);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** A fonte da configuração: no navegador, o arquivo do site; no app, o site e depois o arquivo do pacote. */
export function appConfigSource({ site, local, platform = platformOf(), timeoutMs = 3000, fetchFn }: AppConfigSourceOptions): ConfigSource {
  const bundled = new HttpConfigSource(local, timeoutMs, fetchFn);
  const remote = platform === 'web' ? null : remoteConfigUrl(site);
  return remote ? new FallbackConfigSource([new HttpConfigSource(remote, timeoutMs, fetchFn), bundled]) : bundled;
}
