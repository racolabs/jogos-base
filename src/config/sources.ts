import type { ConfigSource } from './config.ts';

/** JSON fixo: testes e jogos ainda sem servidor de configuração. */
export class StaticConfigSource implements ConfigSource {
  constructor(private readonly data: unknown) {}
  async load(): Promise<unknown> {
    return this.data;
  }
}

/**
 * Tenta as fontes na ordem e fica com a primeira que devolver um objeto JSON. Fonte que falha (sem rede,
 * bloqueio, tempo esgotado) ou que devolve outra coisa (página de erro, texto, lista) passa a vez.
 * Rejeita só quando todas falham, e aí `loadConfig` cai nos padrões.
 * No app, a ordem é o site do jogo e depois o arquivo que veio no pacote (ver `appConfigSource` em `jogos-base/app`).
 */
export class FallbackConfigSource implements ConfigSource {
  constructor(private readonly sources: readonly ConfigSource[]) {}

  async load(): Promise<unknown> {
    let last: unknown = new Error('config: nenhuma fonte');
    for (const source of this.sources) {
      try {
        const raw = await source.load();
        if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) return raw;
        last = new Error('config: resposta que não é objeto');
      } catch (err) {
        last = err;
      }
    }
    throw last;
  }
}

/** JSON servido pelo próprio jogo (ex.: /config.json no Caddy). Desiste depois de timeoutMs. */
export class HttpConfigSource implements ConfigSource {
  constructor(
    private readonly url: string,
    private readonly timeoutMs = 3000,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {}

  async load(): Promise<unknown> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchFn(this.url, { signal: ctrl.signal, cache: 'no-cache', credentials: 'omit' });
      if (!res.ok) throw new Error(`config: HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }
}
