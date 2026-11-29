import { describe, expect, it } from 'vitest';
import { AD_DEFAULTS, AD_LIMITS } from '../ads/index.ts';
import { loadConfig } from '../config/index.ts';
import { appConfigSource, remoteConfigUrl } from './index.ts';

const SITE = 'https://dobra.racolabs.app';
const REMOTE = 'https://dobra.racolabs.app/config.json';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** fetch falso: responde por endereço e anota o que foi pedido. */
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
  it('no navegador lê só o arquivo do próprio site', async () => {
    const { calls, fetchFn } = fakeFetch({ '/config.json': () => json({ values: { gapSec: 200 } }) });
    expect(await appConfigSource({ site: SITE, local: '/config.json', platform: 'web', fetchFn }).load()).toEqual({ values: { gapSec: 200 } });
    expect(calls.map((c) => c.url)).toEqual(['/config.json']);
  });

  it('no app busca primeiro no site do jogo, sem cookie, e não toca no arquivo do pacote', async () => {
    const { calls, fetchFn } = fakeFetch({
      [REMOTE]: () => json({ values: { gapSec: 240 } }),
      '/config.json': () => json({ values: { gapSec: 120 } }),
    });
    expect(await appConfigSource({ site: SITE, local: '/config.json', platform: 'android', fetchFn }).load()).toEqual({ values: { gapSec: 240 } });
    expect(calls.map((c) => c.url)).toEqual([REMOTE]);
    expect(calls[0]?.init?.credentials).toBe('omit');
  });

  it('no app sem rede (ou com o site bloqueando a leitura), cai no arquivo do pacote', async () => {
    const { calls, fetchFn } = fakeFetch({ '/config.json': () => json({ values: { gapSec: 120 } }) });
    expect(await appConfigSource({ site: SITE, local: '/config.json', platform: 'android', fetchFn }).load()).toEqual({ values: { gapSec: 120 } });
    expect(calls.map((c) => c.url)).toEqual([REMOTE, '/config.json']);
  });

  it('site respondendo erro ou página que não é JSON também cai no arquivo do pacote', async () => {
    for (const broken of [() => json({}, 503), () => new Response('<html>manutenção</html>', { status: 200 })]) {
      const { fetchFn } = fakeFetch({ [REMOTE]: broken, '/config.json': () => json({ values: { gapSec: 120 } }) });
      expect(await appConfigSource({ site: SITE, local: '/config.json', platform: 'android', fetchFn }).load()).toEqual({ values: { gapSec: 120 } });
    }
  });

  it('site lento: desiste no tempo limite e usa o arquivo do pacote', async () => {
    const never = () => new Promise<Response>(() => {});
    const calls: string[] = [];
    const fetchFn: typeof fetch = (url, init) => {
      calls.push(String(url));
      if (String(url) !== REMOTE) return Promise.resolve(json({ values: { gapSec: 120 } }));
      return Promise.race([never(), new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('abortado'))))]);
    };
    expect(await appConfigSource({ site: SITE, local: '/config.json', platform: 'android', timeoutMs: 20, fetchFn }).load()).toEqual({ values: { gapSec: 120 } });
    expect(calls).toEqual([REMOTE, '/config.json']);
  });

  it('caminho próprio do arquivo do pacote e site inválido', async () => {
    const { calls, fetchFn } = fakeFetch({ './config.json': () => json({ values: {} }) });
    await appConfigSource({ site: 'http://sem-https.exemplo', local: './config.json', platform: 'android', fetchFn }).load();
    expect(calls.map((c) => c.url)).toEqual(['./config.json']);
  });

  it('com o site e o pacote fora, loadConfig segue com os padrões embutidos', async () => {
    const { fetchFn } = fakeFetch({});
    const cfg = await loadConfig(AD_DEFAULTS, appConfigSource({ site: SITE, local: '/config.json', platform: 'android', fetchFn }), { playerId: 'p', limits: AD_LIMITS });
    expect(cfg.values).toEqual(AD_DEFAULTS);
    expect(cfg.raw).toBeUndefined();
  });

  it('o que o site manda passa pelas mesmas faixas: número fora do limite não entra', async () => {
    const absurd = { values: { gapSec: 1, appOpenPerDay: 99 } };
    const { fetchFn } = fakeFetch({ [REMOTE]: () => json(absurd) });
    const cfg = await loadConfig(AD_DEFAULTS, appConfigSource({ site: SITE, local: '/config.json', platform: 'android', fetchFn }), { playerId: 'p', limits: AD_LIMITS });
    expect(cfg.values).toEqual(AD_DEFAULTS);
  });
});
