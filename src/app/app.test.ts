import { describe, expect, it } from 'vitest';
import { adDecisionData, AD_DEFAULTS, AdsController, dayKey, FakeAdProvider, newPlayerAdState, type PlayerAdState } from '../ads/index.ts';
import { AnalisaSink, Metrics, type MetricsEvent, type MetricsSink } from '../metrics/index.ts';
import {
  analisaContext,
  appLifecycle,
  AppSession,
  capacitorLifecycle,
  capacitorOf,
  documentLifecycle,
  FakeLifecycle,
  loadAppInfo,
  NO_LIFECYCLE,
  platformOf,
  type AppInfo,
  type CapacitorAppPlugin,
  type CapacitorGlobal,
} from './index.ts';

const DAY = 24 * 60 * 60 * 1000;
const MIN = 60 * 1000;
const T0 = new Date(2026, 10, 2, 12).getTime();
const START = T0 + 10 * DAY;
const tickMicrotasks = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

/** O plugin App como a casca Android o expõe em Capacitor.Plugins: addListener devolve uma promessa com remove(). */
class FakeAppPlugin implements CapacitorAppPlugin {
  listeners: ((state: { isActive: boolean }) => void)[] = [];
  removed = 0;
  info: Record<string, string> = { id: 'app.racolabs.dobra', name: 'Dobra', version: '0.1.0', build: '100' };
  addListener(_event: 'appStateChange', listener: (state: { isActive: boolean }) => void) {
    this.listeners.push(listener);
    return Promise.resolve({
      remove: async () => {
        this.removed++;
        this.listeners = this.listeners.filter((l) => l !== listener);
      },
    });
  }
  async getInfo() {
    return this.info;
  }
  emit(isActive: boolean) {
    for (const l of [...this.listeners]) l({ isActive });
  }
}

const nativeScope = (app: CapacitorAppPlugin | undefined, platform = 'android') => ({
  Capacitor: { getPlatform: () => platform, isNativePlatform: () => true, Plugins: app ? { App: app } : {} } satisfies CapacitorGlobal,
});

describe('plataforma', () => {
  it('navegador comum é web, mesmo com o pacote do Capacitor para web na página', () => {
    expect(capacitorOf({})).toBeNull();
    expect(capacitorOf({ Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' } })).toBeNull();
    expect(platformOf(capacitorOf({}))).toBe('web');
  });
  it('casca Android e iOS', () => {
    expect(platformOf(capacitorOf(nativeScope(undefined, 'android')))).toBe('android');
    expect(platformOf(capacitorOf(nativeScope(undefined, 'ios')))).toBe('ios');
    expect(platformOf(capacitorOf(nativeScope(undefined, 'electron')))).toBe('web');
  });
  it('global quebrado não derruba o jogo', () => {
    const broken = {
      Capacitor: {
        isNativePlatform: () => {
          throw new Error('x');
        },
      },
    };
    expect(capacitorOf(broken)).toBeNull();
    expect(capacitorOf({ Capacitor: 'texto' })).toBeNull();
  });
  it('lê pacote, versão e build do plugin App; sem plugin ou com erro, só a plataforma', async () => {
    const app = new FakeAppPlugin();
    expect(await loadAppInfo(capacitorOf(nativeScope(app)))).toEqual({ platform: 'android', id: 'app.racolabs.dobra', version: '0.1.0', build: '100' });
    expect(await loadAppInfo(capacitorOf(nativeScope(undefined)))).toEqual({ platform: 'android' });
    expect(await loadAppInfo(null)).toEqual({ platform: 'web' });
    app.getInfo = () => Promise.reject(new Error('sem plugin'));
    expect(await loadAppInfo(capacitorOf(nativeScope(app)))).toEqual({ platform: 'android' });
  });
  it('versão com texto estranho não passa', async () => {
    const app = new FakeAppPlugin();
    app.info = { id: 'app.racolabs.dobra', version: 'versão do João <b>', build: '100' };
    expect(await loadAppInfo(capacitorOf(nativeScope(app)))).toEqual({ platform: 'android', id: 'app.racolabs.dobra', build: '100' });
  });
  it('contexto do Analisa: web no navegador, capacitor com a versão no app', () => {
    expect(analisaContext({ platform: 'web' })).toEqual({ platform: 'web', framework: 'web' });
    expect(analisaContext({ platform: 'android', id: 'app.racolabs.dobra', version: '0.1.0', build: '100' })).toEqual({
      platform: 'android',
      framework: 'capacitor',
      app: { id: 'app.racolabs.dobra', version: '0.1.0', build: '100' },
    });
  });
});

describe('ciclo de vida', () => {
  it('casca: repassa o appStateChange e para de ouvir', async () => {
    const app = new FakeAppPlugin();
    const seen: boolean[] = [];
    const stop = capacitorLifecycle(app).subscribe((a) => seen.push(a));
    await tickMicrotasks();
    app.emit(false);
    app.emit(true);
    expect(seen).toEqual([false, true]);
    stop();
    await tickMicrotasks();
    expect(app.removed).toBe(1);
    app.emit(false);
    expect(seen).toEqual([false, true]);
  });
  it('casca: parar antes de o plugin responder também remove o ouvinte', async () => {
    const app = new FakeAppPlugin();
    const seen: boolean[] = [];
    capacitorLifecycle(app).subscribe((a) => seen.push(a))();
    await tickMicrotasks();
    expect(app.removed).toBe(1);
    expect(seen).toEqual([]);
  });
  it('casca: plugin que falha não derruba o jogo', async () => {
    const broken: CapacitorAppPlugin = {
      addListener: () => {
        throw new Error('sem ponte');
      },
    };
    const stop = capacitorLifecycle(broken).subscribe(() => {});
    await tickMicrotasks();
    expect(() => stop()).not.toThrow();
  });
  it('navegador: segue a visibilidade da página', () => {
    const listeners = new Set<() => void>();
    const doc = {
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener: (_: string, l: () => void) => void listeners.add(l),
      removeEventListener: (_: string, l: () => void) => void listeners.delete(l),
    };
    const seen: boolean[] = [];
    const stop = documentLifecycle(doc as unknown as Document).subscribe((a) => seen.push(a));
    doc.visibilityState = 'hidden';
    for (const l of listeners) l();
    doc.visibilityState = 'visible';
    for (const l of listeners) l();
    expect(seen).toEqual([false, true]);
    stop();
    expect(listeners.size).toBe(0);
  });
  it('escolhe a ponte: plugin App na casca, página no navegador, nada sem página', async () => {
    const app = new FakeAppPlugin();
    const seen: boolean[] = [];
    appLifecycle(nativeScope(app)).subscribe((a) => seen.push(a));
    await tickMicrotasks();
    app.emit(false);
    expect(seen).toEqual([false]);
    expect(appLifecycle({})).toBe(NO_LIFECYCLE);
    const added: string[] = [];
    appLifecycle({ document: { visibilityState: 'visible', addEventListener: (e: string) => added.push(e), removeEventListener: () => {} } }).subscribe(() => {});
    expect(added).toEqual(['visibilitychange']);
  });
});

class MemorySink implements MetricsSink {
  events: MetricsEvent[] = [];
  sends = 0;
  send(batch: MetricsEvent[]) {
    this.sends++;
    this.events.push(...batch);
    return true;
  }
}

function setup(opts: { info?: AppInfo; state?: Partial<PlayerAdState> } = {}) {
  let now = START;
  const sink = new MemorySink();
  let sid = 0;
  const metrics = new Metrics({ game: 'dobra', pid: 'pid-123456789012345', lang: 'pt', sink, now: () => now, sessionId: 's0' });
  const nextSid = metrics.newSession.bind(metrics);
  metrics.newSession = () => nextSid(`s${++sid}`);
  const saved: PlayerAdState[] = [];
  const provider = new FakeAdProvider();
  const state = { ...newPlayerAdState(T0), day: dayKey(START), gamesPlayed: 10, lastGameSec: 120, ...opts.state };
  const ads = new AdsController(provider, AD_DEFAULTS, state, {
    now: () => now,
    onChange: (s) => saved.push(s),
    onDecision: (d) => metrics.track('ad', adDecisionData(d)),
  });
  const lifecycle = new FakeLifecycle();
  const session = new AppSession({ ads, metrics, lifecycle, now: () => now, info: opts.info ?? { platform: 'android', version: '0.1.0' } });
  const events = async () => {
    await metrics.flush();
    return sink.events.map((e) => ({ type: e.type, sid: e.sid, ...e.data }));
  };
  return { session, ads, metrics, lifecycle, sink, saved, events, tick: (ms: number) => (now += ms) };
}

describe('AppSession', () => {
  it('abrir registra session_start com plataforma, versão e os sinais', async () => {
    const { session, events, ads } = setup();
    session.start();
    expect(ads.snapshot.sessionsByDay[dayKey(START)]).toBe(1);
    expect(await events()).toEqual([{ type: 'session_start', sid: 's0', platform: 'android', appVersion: '0.1.0', cold: true, sessionsToday: 1, trendFalling: false, quit7d: 0 }]);
  });

  it('segundo plano: carimba, registra session_end e envia na hora', async () => {
    const { session, lifecycle, sink, ads, tick } = setup();
    session.start();
    ads.gameEnded({ durationSec: 100, quickLoss: false });
    await ads.betweenGames();
    tick(90_000);
    lifecycle.emit(false);
    await tickMicrotasks();
    expect(ads.snapshot.lastBackgroundAt).toBe(START + 90_000);
    expect(sink.sends).toBe(1);
    expect(sink.events.at(-1)).toMatchObject({ type: 'session_end', data: { durationSec: 90, games: 1, interstitials: 1, duringAd: false, sinceAdSec: 90 } });
  });

  it('volta curta continua a sessão; a duração soma só o tempo na frente', async () => {
    const { session, lifecycle, events, tick } = setup();
    session.start();
    tick(60_000);
    lifecycle.emit(false);
    tick(5 * MIN);
    lifecycle.emit(true);
    tick(30_000);
    lifecycle.emit(false);
    const list = await events();
    expect(list.map((e) => [e.type, e.sid])).toEqual([
      ['session_start', 's0'],
      ['session_end', 's0'],
      ['session_end', 's0'],
    ]);
    expect(list.at(-1)).toMatchObject({ durationSec: 90 });
  });

  it('volta depois de muito tempo é outra sessão: novo sid, contador zerado e awaySec', async () => {
    const { session, lifecycle, events, ads, tick } = setup();
    session.start();
    await ads.betweenGames();
    lifecycle.emit(false);
    tick(3 * 60 * MIN);
    lifecycle.emit(true);
    expect(ads.snapshot.interstitialsThisSession).toBe(0);
    expect(ads.snapshot.sessionsByDay[dayKey(START)]).toBe(2);
    const list = await events();
    expect(list.at(-1)).toEqual({ type: 'session_start', sid: 's1', platform: 'android', appVersion: '0.1.0', cold: false, awaySec: 10800, sessionsToday: 2, trendFalling: false, quit7d: 1 });
    expect(list.at(-2)).toMatchObject({ type: 'ad', sid: 's0', format: 'interstitial', outcome: 'quit', awaySec: 10800 });
  });

  it('eventos repetidos da casca não contam duas vezes', async () => {
    const { session, lifecycle, events } = setup();
    session.start();
    lifecycle.emit(true);
    lifecycle.emit(false);
    lifecycle.emit(false);
    expect((await events()).map((e) => e.type)).toEqual(['session_start', 'session_end']);
  });

  it('start duas vezes (StrictMode) não abre duas sessões, e parar deixa de ouvir', async () => {
    const { session, lifecycle, events, ads } = setup();
    const stop = session.start();
    stop();
    expect(lifecycle.subscribers).toBe(0);
    session.start();
    expect(lifecycle.subscribers).toBe(1);
    expect(ads.snapshot.sessionsByDay[dayKey(START)]).toBe(1);
    expect((await events()).map((e) => e.type)).toEqual(['session_start']);
  });

  it('no navegador a plataforma é web e não há versão', async () => {
    const { session, events } = setup({ info: { platform: 'web' } });
    session.start();
    expect((await events())[0]).toMatchObject({ platform: 'web', cold: true });
    expect((await events())[0]).not.toHaveProperty('appVersion');
  });

  it('o estado salvo leva tudo o que a próxima abertura precisa', () => {
    const { session, lifecycle, saved, tick } = setup();
    session.start();
    tick(1000);
    lifecycle.emit(false);
    expect(JSON.parse(JSON.stringify(saved.at(-1)))).toMatchObject({ lastBackgroundAt: START + 1000, sessionsByDay: { [dayKey(START)]: 1 }, pendingQuitAt: null });
  });
});

describe('AppSession: anúncio de abertura', () => {
  /** Fornecedor com app open sempre pronto, que conta quantas vezes mostrou. */
  class WithAppOpen extends FakeAdProvider {
    shows = 0;
    readonly appOpen = { isReady: () => true, preload: async () => {}, show: async () => (this.shows++, true) };
  }
  function open(state: Partial<PlayerAdState>) {
    let now = START;
    const provider = new WithAppOpen();
    const metrics = new Metrics({ game: 'dobra', pid: 'pid-123456789012345', lang: 'pt', sink: { send: () => true }, now: () => now });
    const ads = new AdsController(provider, AD_DEFAULTS, { ...newPlayerAdState(T0), day: dayKey(START), ...state }, { now: () => now });
    const lifecycle = new FakeLifecycle();
    const session = new AppSession({ ads, metrics, lifecycle, now: () => now, info: { platform: 'android' } });
    return { session, provider, ads, lifecycle, tick: (ms: number) => (now += ms) };
  }

  it('abrir o app depois de mais de 4 horas fora mostra o anúncio de abertura, uma vez', async () => {
    const { session, provider, ads } = open({ lastBackgroundAt: START - 5 * 60 * MIN });
    session.start();
    await tickMicrotasks();
    expect(provider.shows).toBe(1);
    expect(ads.snapshot.appOpensToday).toBe(1);
  });

  it('voltar ao app: curta não mostra; longa mostra; a segunda longa do dia não', async () => {
    const { session, provider, lifecycle, tick } = open({});
    session.start();
    await tickMicrotasks();
    expect(provider.shows).toBe(0);
    lifecycle.emit(false);
    tick(10 * MIN);
    lifecycle.emit(true);
    await tickMicrotasks();
    expect(provider.shows).toBe(0);
    lifecycle.emit(false);
    tick(5 * 60 * MIN);
    lifecycle.emit(true);
    await tickMicrotasks();
    expect(provider.shows).toBe(1);
    lifecycle.emit(false);
    tick(5 * 60 * MIN);
    lifecycle.emit(true);
    await tickMicrotasks();
    expect(provider.shows).toBe(1);
  });
});

describe('AnalisaSink: plataforma e versão do app', () => {
  const batch: MetricsEvent[] = [{ v: 1, id: 'e1', game: 'dobra', type: 'game_end', at: 1, pid: 'p', sid: 's', lang: 'pt', groups: {}, data: {} }];
  const page = () => ({ path: '/pt/', url: 'https://localhost/pt/', referrer: '', search: '' });
  it('sem contexto continua web', () => {
    const body = JSON.parse(new AnalisaSink({ siteKey: 'pk', page }).body(batch)) as { context: Record<string, unknown> };
    expect(body.context).toMatchObject({ platform: 'web', framework: 'web' });
    expect(body.context).not.toHaveProperty('app');
  });
  it('lê o contexto a cada envio (a versão chega depois que o sink nasce)', () => {
    let info: AppInfo = { platform: 'android' };
    const sink = new AnalisaSink({ siteKey: 'pk', page, context: () => analisaContext(info) });
    expect((JSON.parse(sink.body(batch)) as { context: Record<string, unknown> }).context).toMatchObject({ platform: 'android', framework: 'capacitor' });
    info = { platform: 'android', id: 'app.racolabs.dobra', version: '0.1.0', build: '100' };
    expect((JSON.parse(sink.body(batch)) as { context: Record<string, unknown> }).context).toMatchObject({
      platform: 'android',
      framework: 'capacitor',
      app: { id: 'app.racolabs.dobra', version: '0.1.0', build: '100' },
      sdk: { name: 'jogos-base' },
    });
  });
});
