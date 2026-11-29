import { describe, expect, it } from 'vitest';
import { AD_DEFAULTS, AD_LIMITS, AdsController, dayKey, FakeAdProvider, newPlayerAdState } from '../ads/index.ts';
import { loadConfig, type LoadedConfig } from '../config/index.ts';
import { Metrics } from '../metrics/index.ts';
import { MemoryStore, type KeyValueStore } from '../storage/index.ts';
import { appConfigSource, AppSession, FakeLifecycle, loadAppConfig, remoteConfigUrl, savedAppConfig, SAVED_CONFIG_KEY } from './index.ts';

const SITE = 'https://dobra.racolabs.app';
const REMOTE = 'https://dobra.racolabs.app/config.json';
const LOCAL = '/config.json';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** fetch falso: responde por endereço e anota o que foi pedido. Endereço sem resposta = sem rede. */
function fakeFetch(answers: Record<string, () => Response | Promise<Response>>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    const answer = answers[String(url)];
    if (!answer) throw new TypeError('Failed to fetch');
    return answer();
  };
  return { calls, fetchFn };
}

const app = (fetchFn: typeof fetch, store: KeyValueStore = new MemoryStore()) => ({ site: SITE, local: LOCAL, platform: 'android' as const, fetchFn, store });

describe('remoteConfigUrl', () => {
  it('monta o endereço do config.json no site, com ou sem barra no fim', () => {
    expect(remoteConfigUrl(SITE)).toBe(REMOTE);
    expect(remoteConfigUrl(`${SITE}/`)).toBe(REMOTE);
  });

  it('recusa o que não é https', () => {
    expect(remoteConfigUrl('http://dobra.racolabs.app')).toBeNull();
    expect(remoteConfigUrl('dobra.racolabs.app')).toBeNull();
    expect(remoteConfigUrl('')).toBeNull();
  });
});

describe('appConfigSource', () => {
  it('no navegador lê só o arquivo do próprio site e não guarda nada', async () => {
    const store = new MemoryStore();
    const { calls, fetchFn } = fakeFetch({ [LOCAL]: () => json({ values: { gapSec: 200 } }) });
    expect(await appConfigSource({ ...app(fetchFn, store), platform: 'web' }).load()).toEqual({ values: { gapSec: 200 } });
    expect(calls.map((c) => c.url)).toEqual([LOCAL]);
    expect(store.get(SAVED_CONFIG_KEY)).toBeNull();
  });

  it('no app busca primeiro no site do jogo, sem cookie, e não toca no arquivo do pacote', async () => {
    const { calls, fetchFn } = fakeFetch({ [REMOTE]: () => json({ values: { gapSec: 240 } }), [LOCAL]: () => json({ values: { gapSec: 120 } }) });
    expect(await appConfigSource(app(fetchFn)).load()).toEqual({ values: { gapSec: 240 } });
    expect(calls.map((c) => c.url)).toEqual([REMOTE]);
    expect(calls[0]?.init?.credentials).toBe('omit');
  });

  it('no app sem rede e sem nada guardado (ou com o site bloqueando a leitura), cai no arquivo do pacote', async () => {
    const { calls, fetchFn } = fakeFetch({ [LOCAL]: () => json({ values: { gapSec: 120 } }) });
    expect(await appConfigSource(app(fetchFn)).load()).toEqual({ values: { gapSec: 120 } });
    expect(calls.map((c) => c.url)).toEqual([REMOTE, LOCAL]);
  });

  it('site respondendo erro ou página que não é JSON também cai no arquivo do pacote', async () => {
    for (const broken of [() => json({}, 503), () => new Response('<html>manutenção</html>', { status: 200 }), () => json([1, 2])]) {
      const store = new MemoryStore();
      const { fetchFn } = fakeFetch({ [REMOTE]: broken, [LOCAL]: () => json({ values: { gapSec: 120 } }) });
      expect(await appConfigSource(app(fetchFn, store)).load()).toEqual({ values: { gapSec: 120 } });
      expect(store.get(SAVED_CONFIG_KEY)).toBeNull();
    }
  });

  it('site lento: desiste no tempo limite e usa o arquivo do pacote', async () => {
    const calls: string[] = [];
    const fetchFn: typeof fetch = (url, init) => {
      calls.push(String(url));
      if (String(url) !== REMOTE) return Promise.resolve(json({ values: { gapSec: 120 } }));
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('abortado'))));
    };
    expect(await appConfigSource({ ...app(fetchFn), timeoutMs: 20 }).load()).toEqual({ values: { gapSec: 120 } });
    expect(calls).toEqual([REMOTE, LOCAL]);
  });

  it('site inválido (sem https): só o arquivo que veio junto, no caminho que o jogo passou', async () => {
    const { calls, fetchFn } = fakeFetch({ './config.json': () => json({ values: {} }) });
    await appConfigSource({ ...app(fetchFn), site: 'http://sem-https.exemplo', local: './config.json' }).load();
    expect(calls.map((c) => c.url)).toEqual(['./config.json']);
  });

  it('com o site e o pacote fora, loadConfig segue com os padrões embutidos', async () => {
    const { fetchFn } = fakeFetch({});
    const cfg = await loadConfig(AD_DEFAULTS, appConfigSource(app(fetchFn)), { playerId: 'p', limits: AD_LIMITS });
    expect(cfg.values).toEqual(AD_DEFAULTS);
    expect(cfg.raw).toBeUndefined();
  });

  it('o que o site manda passa pelas mesmas faixas: número fora do limite não entra', async () => {
    const { fetchFn } = fakeFetch({ [REMOTE]: () => json({ values: { gapSec: 1, appOpenPerDay: 99 } }) });
    const cfg = await loadConfig(AD_DEFAULTS, appConfigSource(app(fetchFn)), { playerId: 'p', limits: AD_LIMITS });
    expect(cfg.values).toEqual(AD_DEFAULTS);
  });
});

describe('a última resposta do site fica guardada no aparelho', () => {
  const fromSite = { values: { gapSec: 240 }, play: { dobra: 'app.racolabs.dobra' } };
  const bundled = { values: { gapSec: 120 } };

  it('guarda o que o site mandou e usa a cópia quando o site não responde (em vez de voltar ao arquivo do build)', async () => {
    const store = new MemoryStore();
    const online = fakeFetch({ [REMOTE]: () => json(fromSite), [LOCAL]: () => json(bundled) });
    await appConfigSource(app(online.fetchFn, store)).load();
    expect(savedAppConfig(store)).toEqual(fromSite);

    const outages: Record<string, () => Response>[] = [{}, { [REMOTE]: () => json({}, 503) }];
    for (const down of outages) {
      const offline = fakeFetch({ ...down, [LOCAL]: () => json(bundled) });
      expect(await appConfigSource(app(offline.fetchFn, store)).load()).toEqual(fromSite);
      expect(offline.calls.map((c) => c.url)).toEqual([REMOTE]); // nem chega a ler o arquivo do pacote
    }
  });

  it('resposta nova troca a cópia', async () => {
    const store = new MemoryStore();
    await appConfigSource(app(fakeFetch({ [REMOTE]: () => json(fromSite) }).fetchFn, store)).load();
    await appConfigSource(app(fakeFetch({ [REMOTE]: () => json({ values: {} }) }).fetchFn, store)).load();
    expect(savedAppConfig(store)).toEqual({ values: {} });
  });

  it('resposta grande demais é usada nesta sessão mas não é guardada', async () => {
    const store = new MemoryStore();
    const huge = { values: { gapSec: 240 }, lixo: 'x'.repeat(40_000) };
    expect(await appConfigSource(app(fakeFetch({ [REMOTE]: () => json(huge) }).fetchFn, store)).load()).toEqual(huge);
    expect(store.get(SAVED_CONFIG_KEY)).toBeNull();
  });

  it('cópia corrompida ou que não é objeto é ignorada', async () => {
    for (const bad of ['{corrompido', '"texto"', '[1,2]', 'null']) {
      const store = new MemoryStore();
      store.set(SAVED_CONFIG_KEY, bad);
      expect(savedAppConfig(store), bad).toBeNull();
      const { fetchFn } = fakeFetch({ [LOCAL]: () => json(bundled) });
      expect(await appConfigSource(app(fetchFn, store)).load(), bad).toEqual(bundled);
    }
  });

  it('armazenamento que falha não derruba nada', async () => {
    const broken: KeyValueStore = {
      get: () => {
        throw new Error('bloqueado');
      },
      set: () => {},
      remove: () => {},
    };
    expect(savedAppConfig(broken)).toBeNull();
    const { fetchFn } = fakeFetch({ [LOCAL]: () => json(bundled) });
    expect(await appConfigSource(app(fetchFn, broken)).load()).toEqual(bundled);
  });
});

describe('loadAppConfig', () => {
  const opts = { playerId: 'p', limits: AD_LIMITS };

  it('no app aplica na hora a cópia guardada e de novo quando o site responde', async () => {
    const store = new MemoryStore();
    store.set(SAVED_CONFIG_KEY, JSON.stringify({ values: { gapSec: 240 }, play: { dobra: 'app.racolabs.dobra' } }));
    const { fetchFn } = fakeFetch({ [REMOTE]: () => json({ values: { gapSec: 300 } }) });
    const applied: LoadedConfig<typeof AD_DEFAULTS>[] = [];
    const loading = loadAppConfig(AD_DEFAULTS, { ...app(fetchFn, store), ...opts }, (cfg) => applied.push(cfg));
    // Antes de qualquer resposta da rede: é o que o anúncio de abertura vai enxergar.
    expect(applied.map((c) => c.values.gapSec)).toEqual([240]);
    expect(applied[0]?.raw).toEqual({ values: { gapSec: 240 }, play: { dobra: 'app.racolabs.dobra' } });
    const final = await loading;
    expect(applied.map((c) => c.values.gapSec)).toEqual([240, 300]);
    expect(final.values.gapSec).toBe(300);
  });

  it('sem nada guardado, aplica uma vez só, quando carrega', async () => {
    const { fetchFn } = fakeFetch({ [LOCAL]: () => json({ values: { gapSec: 120 } }) });
    const applied: number[] = [];
    const loading = loadAppConfig(AD_DEFAULTS, { ...app(fetchFn), ...opts }, (cfg) => applied.push(cfg.values.gapSec));
    expect(applied).toEqual([]);
    await loading;
    expect(applied).toEqual([120]);
  });

  it('no navegador ignora qualquer cópia: uma chamada, com o arquivo do site', async () => {
    const store = new MemoryStore();
    store.set(SAVED_CONFIG_KEY, JSON.stringify({ values: { gapSec: 240 } }));
    const { calls, fetchFn } = fakeFetch({ [LOCAL]: () => json({ values: { gapSec: 200 } }) });
    const applied: number[] = [];
    await loadAppConfig(AD_DEFAULTS, { ...app(fetchFn, store), platform: 'web', ...opts }, (cfg) => applied.push(cfg.values.gapSec));
    expect(applied).toEqual([200]);
    expect(calls.map((c) => c.url)).toEqual([LOCAL]);
  });

  it('a cópia guardada também passa pelas faixas', () => {
    const store = new MemoryStore();
    store.set(SAVED_CONFIG_KEY, JSON.stringify({ values: { gapSec: 1 } }));
    const applied: number[] = [];
    void loadAppConfig(AD_DEFAULTS, { ...app(fakeFetch({}).fetchFn, store), ...opts }, (cfg) => applied.push(cfg.values.gapSec));
    expect(applied).toEqual([AD_DEFAULTS.gapSec]);
  });

  it('anúncio de abertura desligado pelo site vale já na abertura a frio seguinte', async () => {
    const MIN = 60_000;
    const START = Date.UTC(2026, 10, 20, 15, 0, 0);
    class WithAppOpen extends FakeAdProvider {
      shows = 0;
      readonly appOpen = { isReady: () => true, preload: async () => {}, show: async () => (this.shows++, true) };
    }
    /** Uma abertura do app depois de 5 horas fora, na ordem que o jogo usa: configuração, depois a sessão. */
    async function coldOpen(store: MemoryStore, site: unknown) {
      const provider = new WithAppOpen();
      const state = { ...newPlayerAdState(START - 30 * 24 * 60 * MIN), day: dayKey(START), lastBackgroundAt: START - 5 * 60 * MIN };
      const ads = new AdsController(provider, AD_DEFAULTS, state, { now: () => START });
      const metrics = new Metrics({ game: 'dobra', pid: 'pid-123456789012345', lang: 'pt', sink: { send: () => true }, now: () => START });
      const { fetchFn } = fakeFetch({ [REMOTE]: () => json(site) });
      const loading = loadAppConfig(AD_DEFAULTS, { ...app(fetchFn, store), ...opts }, (cfg) => ads.setConfig(cfg.values));
      new AppSession({ ads, metrics, lifecycle: new FakeLifecycle(), now: () => START, info: { platform: 'android' } }).start();
      await loading;
      await new Promise((resolve) => setTimeout(resolve, 0));
      return provider.shows;
    }
    const store = new MemoryStore();
    const off = { values: { appOpenPerDay: 0 } };
    // Primeira abertura depois da mudança: a regra é conferida antes de o site responder, com o que havia (os padrões).
    expect(await coldOpen(store, off)).toBe(1);
    // Da seguinte em diante, a cópia guardada chega antes da sessão: nada de anúncio de abertura.
    expect(await coldOpen(store, off)).toBe(0);
  });
});
