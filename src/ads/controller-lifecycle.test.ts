import { describe, expect, it } from 'vitest';
import { sanitizeData } from '../metrics/index.ts';
import { adDecisionData, AdsController, type AdDecision } from './controller.ts';
import { FakeAdProvider } from './fake.ts';
import { NoAdsProvider } from './none.ts';
import { AD_DEFAULTS, dayKey, newPlayerAdState, type PlayerAdState } from './rules.ts';
import type { AdProvider } from './types.ts';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;
const T0 = new Date(2026, 10, 2, 12).getTime();
const START = T0 + 10 * DAY;

function setup(patch: Partial<PlayerAdState> = {}, ads: AdProvider = new FakeAdProvider()) {
  let now = START;
  const saved: PlayerAdState[] = [];
  const decisions: AdDecision[] = [];
  const state = { ...newPlayerAdState(T0), day: dayKey(START), gamesPlayed: 10, lastGameSec: 120, ...patch };
  const ctl = new AdsController(ads, AD_DEFAULTS, state, { now: () => now, onChange: (s) => saved.push(s), onDecision: (d) => decisions.push(d) });
  return { ctl, ads, saved, decisions, tick: (ms: number) => (now += ms), now: () => now };
}

describe('AdsController: estado restaurado', () => {
  it('aceita o estado salvo por uma versão sem os campos novos', () => {
    const { sessionsByDay, quitsAfterAd, pendingQuitAt, lastBackgroundAt, lastAppOpenAt, appOpensToday, ...old } = newPlayerAdState(T0);
    void [sessionsByDay, quitsAfterAd, pendingQuitAt, lastBackgroundAt, lastAppOpenAt, appOpensToday];
    const ctl = new AdsController(new FakeAdProvider(), AD_DEFAULTS, { ...old, gamesPlayed: 7 } as PlayerAdState, { now: () => START });
    expect(ctl.snapshot).toMatchObject({ gamesPlayed: 7, sessionsByDay: {}, quitsAfterAd: [], lastBackgroundAt: null });
    ctl.startSession();
    expect(ctl.snapshot.sessionsByDay).toEqual({ [dayKey(START)]: 1 });
  });
});

describe('AdsController: sessões e ciclo de vida', () => {
  it('abertura do zero conta a sessão do dia e salva', () => {
    const { ctl, saved } = setup();
    expect(ctl.appForegrounded({ cold: true })).toEqual({ awaySec: null, newSession: true, quitAfterAd: false });
    expect(ctl.snapshot.sessionsByDay[dayKey(START)]).toBe(1);
    expect(saved.at(-1)?.sessionsByDay[dayKey(START)]).toBe(1);
  });

  it('volta curta mantém a sessão e o limite dela; volta longa abre outra', async () => {
    const { ctl, tick } = setup();
    ctl.appForegrounded({ cold: true });
    for (let i = 0; i < 4; i++) {
      expect(await ctl.betweenGames()).toBe(true);
      tick(181_000);
    }
    expect(ctl.interstitialBlock()).toBe('session-cap');

    ctl.appBackgrounded();
    tick(10 * MIN);
    expect(ctl.appForegrounded()).toMatchObject({ awaySec: 600, newSession: false });
    expect(ctl.interstitialBlock()).toBe('session-cap');
    expect(ctl.snapshot.sessionsByDay[dayKey(START)]).toBe(1);

    ctl.appBackgrounded();
    tick(31 * MIN);
    expect(ctl.appForegrounded()).toMatchObject({ awaySec: 1860, newSession: true });
    expect(ctl.interstitialBlock()).toBeNull();
    expect(ctl.snapshot.sessionsByDay[dayKey(START)]).toBe(2);
  });

  it('sessões caindo dobram o intervalo entre intersticiais', async () => {
    const days = (back: number) => dayKey(new Date(2026, 10, 12 - back, 12).getTime());
    const sessionsByDay = { [days(3)]: 6, [days(4)]: 6, [days(5)]: 6, [days(6)]: 6 };
    const { ctl, tick } = setup({ sessionsByDay });
    ctl.appForegrounded({ cold: true });
    expect(ctl.snapshot.sessionTrendFalling).toBe(true);
    expect(await ctl.betweenGames()).toBe(true);
    tick(200_000);
    expect(ctl.interstitialBlock()).toBe('gap');
    tick(170_000);
    expect(ctl.interstitialBlock()).toBeNull();
  });
});

describe('AdsController: saída depois de intersticial', () => {
  it('sair logo depois do anúncio e só voltar horas depois conta e avisa', async () => {
    const { ctl, tick, decisions } = setup();
    ctl.appForegrounded({ cold: true });
    expect(await ctl.betweenGames()).toBe(true);
    tick(8_000);
    ctl.appBackgrounded();
    expect(ctl.snapshot.pendingQuitAt).not.toBeNull();
    tick(5 * HOUR);
    expect(ctl.appForegrounded()).toMatchObject({ quitAfterAd: true, newSession: true });
    expect(ctl.snapshot.quitAfterAdCount7d).toBe(1);
    expect(decisions.at(-1)).toMatchObject({ format: 'interstitial', outcome: 'quit', awaySec: 5 * 3600 });
  });

  it('a suspeita fica salva e vale na abertura seguinte do app', async () => {
    const first = setup();
    first.ctl.appForegrounded({ cold: true });
    await first.ctl.betweenGames();
    first.ctl.appBackgrounded();
    const onDisk = JSON.parse(JSON.stringify(first.saved.at(-1))) as PlayerAdState;

    let now = first.now() + DAY;
    const decisions: AdDecision[] = [];
    const reopened = new AdsController(new FakeAdProvider(), AD_DEFAULTS, onDisk, { now: () => now, onDecision: (d) => decisions.push(d) });
    expect(reopened.appForegrounded({ cold: true })).toMatchObject({ quitAfterAd: true, newSession: true, awaySec: 86400 });
    expect(reopened.snapshot.quitAfterAdCount7d).toBe(1);
    expect(decisions.map((d) => d.outcome)).toEqual(['quit']);
    now += 1;
  });

  it('sair com o intersticial na tela é suspeita; voltar logo (clicou no anúncio) não conta', async () => {
    let finish: (shown: boolean) => void = () => {};
    const slow = new FakeAdProvider();
    slow.showInterstitial = () => new Promise<boolean>((resolve) => (finish = resolve));
    const { ctl, tick } = setup({}, slow);
    ctl.appForegrounded({ cold: true });
    const showing = ctl.betweenGames();
    expect(ctl.adShowing).toBe(true);
    ctl.appBackgrounded();
    expect(ctl.snapshot.pendingQuitAt).not.toBeNull();
    tick(20_000);
    expect(ctl.appForegrounded()).toMatchObject({ quitAfterAd: false, newSession: false });
    finish(true);
    expect(await showing).toBe(true);
    expect(ctl.adShowing).toBe(false);
    expect(ctl.snapshot.quitAfterAdCount7d).toBe(0);
  });
});

describe('AdsController: registro das decisões', () => {
  it('intersticial mostrado, bloqueado (com o motivo) e que a rede não entregou', async () => {
    const { ctl, decisions, tick } = setup();
    ctl.appForegrounded({ cold: true });
    await ctl.betweenGames();
    tick(60_000);
    await ctl.betweenGames('end');
    expect(decisions.map((d) => [d.format, d.outcome, d.block, d.placement])).toEqual([
      ['interstitial', 'shown', null, 'between'],
      ['interstitial', 'blocked', 'gap', 'end'],
    ]);
    expect(decisions[0]).toMatchObject({ provider: 'fake', multiplier: 1 });
    expect(decisions[0]?.state.interstitialsToday).toBe(1);

    const flaky = new FakeAdProvider();
    flaky.showInterstitial = async () => false;
    const other = setup({}, flaky);
    await other.ctl.betweenGames();
    expect(other.decisions.at(-1)).toMatchObject({ outcome: 'failed', block: null });
  });

  it('sem fornecedor de anúncio, o bloqueio "not-ready" diz que as travas liberariam', async () => {
    const { ctl, decisions } = setup({}, new NoAdsProvider());
    await ctl.betweenGames();
    expect(decisions.at(-1)).toMatchObject({ outcome: 'blocked', block: 'not-ready', provider: 'none' });
    const early = setup({ gamesPlayed: 1 }, new NoAdsProvider());
    await early.ctl.betweenGames();
    expect(early.decisions.at(-1)).toMatchObject({ block: 'too-few-games' });
  });

  it('premiado: resultado e lugar; bloqueado não chega ao fornecedor', async () => {
    const { ctl, decisions, ads } = setup();
    expect(await ctl.watchRewarded({ usedThisGame: 0, placement: 'undo' })).toBe('earned');
    expect(await ctl.watchRewarded({ usedThisGame: 1, perGame: 1, placement: 'continue' })).toBe('unavailable');
    expect(decisions.map((d) => [d.format, d.outcome, d.block, d.placement])).toEqual([
      ['rewarded', 'earned', null, 'undo'],
      ['rewarded', 'blocked', 'game-cap', 'continue'],
    ]);
    expect((ads as FakeAdProvider).count('rewarded')).toBe(1);
  });

  it('os dados do evento são só rótulos, números e booleanos que as métricas aceitam', async () => {
    const { ctl, decisions, tick } = setup({ rewardedToday: 3 });
    await ctl.betweenGames();
    tick(1000);
    await ctl.betweenGames();
    for (const d of decisions) {
      const data = adDecisionData(d);
      expect(sanitizeData(data)).toEqual(data);
    }
    expect(adDecisionData(decisions[0] as AdDecision)).toEqual({ format: 'interstitial', outcome: 'shown', provider: 'fake', mult: 1.5, nSession: 1, nDay: 1, trendFalling: false, quit7d: 0, placement: 'between' });
    expect(adDecisionData(decisions[1] as AdDecision)).toMatchObject({ outcome: 'blocked', block: 'gap' });
  });
});

describe('AdsController: anúncio de abertura (encaixe para o AdMob)', () => {
  it('1 por dia, só na volta depois de 4 horas, e carimba quando mostra', () => {
    const { ctl, tick, decisions } = setup();
    ctl.appForegrounded({ cold: true });
    ctl.appBackgrounded();
    tick(HOUR);
    let back = ctl.appForegrounded();
    expect(ctl.appOpenBlock({ awaySec: back.awaySec, ready: true })).toBe('short-away');

    ctl.appBackgrounded();
    tick(5 * HOUR);
    back = ctl.appForegrounded();
    expect(ctl.appOpenBlock({ awaySec: back.awaySec, ready: true })).toBeNull();
    ctl.appOpenResult(true);
    expect(ctl.snapshot).toMatchObject({ appOpensToday: 1, lastAppOpenAt: START + 6 * HOUR });

    ctl.appBackgrounded();
    tick(5 * HOUR);
    back = ctl.appForegrounded();
    expect(ctl.appOpenBlock({ awaySec: back.awaySec, ready: true })).toBe('day-cap');
    expect(decisions.filter((d) => d.format === 'app_open').map((d) => [d.outcome, d.block])).toEqual([
      ['blocked', 'short-away'],
      ['shown', null],
      ['blocked', 'day-cap'],
    ]);

    ctl.appBackgrounded();
    tick(DAY);
    back = ctl.appForegrounded();
    expect(ctl.appOpenBlock({ awaySec: back.awaySec, ready: true })).toBeNull();
  });
});
