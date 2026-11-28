import { describe, expect, it } from 'vitest';
import { AD_DEFAULTS, dayKey, newPlayerAdState, segmentMultiplier, type PlayerAdState } from './rules.ts';
import { appOpenBlock, lastDayKeys, normalizePlayerAdState, refreshSignals, sessionTrendFalling, withBackground, withForeground, withSession } from './signals.ts';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
/** 20/11/2026, meio-dia. */
const NOW = new Date(2026, 10, 20, 12).getTime();
const day = (back: number) => dayKey(new Date(2026, 10, 20 - back, 12).getTime());
/** Sessões por dia, de hoje para trás. */
const history = (...counts: number[]): Record<string, number> => Object.fromEntries(counts.map((n, i) => [day(i), n]));
const veteran = (patch: Partial<PlayerAdState> = {}): PlayerAdState => ({ ...newPlayerAdState(NOW - 30 * DAY), day: dayKey(NOW), ...patch });

describe('lastDayKeys', () => {
  it('lista de hoje para trás, atravessando o mês', () => {
    expect(lastDayKeys(new Date(2026, 11, 2, 9).getTime(), 4)).toEqual(['2026-12-02', '2026-12-01', '2026-11-30', '2026-11-29']);
  });
});

describe('sessionTrendFalling', () => {
  const first = NOW - 30 * DAY;
  it('cai quando os 3 últimos dias têm menos da metade da média da semana', () => {
    expect(sessionTrendFalling(history(1, 1, 1, 5, 5, 5, 5), first, NOW)).toBe(true);
    expect(sessionTrendFalling(history(0, 0, 0, 4, 4, 4, 4), first, NOW)).toBe(true);
  });
  it('ritmo estável ou subindo não é queda, nem o dia que mal começou', () => {
    expect(sessionTrendFalling(history(3, 3, 3, 3, 3, 3, 3), first, NOW)).toBe(false);
    expect(sessionTrendFalling(history(1, 3, 3, 3, 3, 3, 3), first, NOW)).toBe(false);
    expect(sessionTrendFalling(history(4, 4, 4, 1, 1, 1, 1), first, NOW)).toBe(false);
  });
  it('sem histórico, ou com histórico que começou agora, não é queda', () => {
    expect(sessionTrendFalling({}, first, NOW)).toBe(false);
    expect(sessionTrendFalling(history(1), first, NOW)).toBe(false);
  });
  it('com menos de 7 dias de casa não há base', () => {
    expect(sessionTrendFalling(history(0, 0, 0, 5, 5), NOW - 4 * DAY, NOW)).toBe(false);
    expect(sessionTrendFalling(history(0, 0, 0, 5, 5, 5, 5), NOW - 6 * DAY, NOW)).toBe(true);
  });
});

describe('withSession', () => {
  it('conta a sessão no dia, zera o contador da sessão e poda o que passou de 7 dias', () => {
    const p = veteran({ interstitialsThisSession: 3, sessionsByDay: { ...history(2, 1), [day(9)]: 7 } });
    const next = withSession(p, NOW);
    expect(next.interstitialsThisSession).toBe(0);
    expect(next.sessionsByDay).toEqual(history(3, 1));
  });
  it('liga o sinal de queda, que dobra o intervalo entre intersticiais', () => {
    const p = withSession(veteran({ sessionsByDay: history(0, 0, 0, 5, 5, 5, 5) }), NOW);
    expect(p.sessionTrendFalling).toBe(true);
    expect(segmentMultiplier(p)).toBe(2);
  });
});

describe('saída depois de intersticial', () => {
  const cfg = AD_DEFAULTS;
  it('sair logo depois do anúncio e demorar a voltar conta; o sinal pesa com 2 em 7 dias', () => {
    let p = veteran({ lastInterstitialAt: NOW - 10_000 });
    p = withBackground(p, cfg, NOW, false);
    expect(p.pendingQuitAt).toBe(NOW);
    const back = withForeground(p, cfg, NOW + 3 * HOUR);
    expect(back.quitAfterAd).toBe(true);
    expect(back.state.quitAfterAdCount7d).toBe(1);
    expect(back.state.pendingQuitAt).toBeNull();
    expect(segmentMultiplier(back.state)).toBe(1);

    let again = withBackground({ ...back.state, lastInterstitialAt: NOW + 4 * HOUR }, cfg, NOW + 4 * HOUR + 5_000, false);
    again = withForeground(again, cfg, NOW + 6 * HOUR).state;
    expect(again.quitAfterAdCount7d).toBe(2);
    expect(segmentMultiplier(again)).toBe(1.5);
  });
  it('voltar rápido não é saída (respondeu uma mensagem)', () => {
    const p = withBackground(veteran({ lastInterstitialAt: NOW - 10_000 }), cfg, NOW, false);
    const back = withForeground(p, cfg, NOW + 40_000);
    expect(back.quitAfterAd).toBe(false);
    expect(back.state.quitAfterAdCount7d).toBe(0);
    expect(back.state.pendingQuitAt).toBeNull();
  });
  it('sair muito depois do anúncio não é suspeita; sair com o anúncio na tela é', () => {
    expect(withBackground(veteran({ lastInterstitialAt: NOW - 120_000 }), cfg, NOW, false).pendingQuitAt).toBeNull();
    expect(withBackground(veteran(), cfg, NOW, true).pendingQuitAt).toBe(NOW);
  });
  it('a suspeita sobrevive ao app ser fechado: vale na abertura seguinte', () => {
    const saved = JSON.parse(JSON.stringify(withBackground(veteran({ lastInterstitialAt: NOW - 5_000 }), cfg, NOW, false))) as PlayerAdState;
    const back = withForeground(normalizePlayerAdState(saved, NOW + DAY), cfg, NOW + DAY);
    expect(back.quitAfterAd).toBe(true);
  });
  it('saída com mais de 7 dias deixa de contar', () => {
    const p = refreshSignals(veteran({ quitsAfterAd: [NOW - 8 * DAY, NOW - 6 * DAY, NOW - DAY] }), NOW);
    expect(p.quitsAfterAd).toEqual([NOW - 6 * DAY, NOW - DAY]);
    expect(p.quitAfterAdCount7d).toBe(2);
  });
});

describe('withForeground: sessão', () => {
  const cfg = AD_DEFAULTS;
  it('volta curta continua a sessão; volta longa é sessão nova', () => {
    const p = withBackground(veteran(), cfg, NOW, false);
    expect(withForeground(p, cfg, NOW + 5 * 60_000)).toMatchObject({ awaySec: 300, newSession: false });
    expect(withForeground(p, cfg, NOW + 31 * 60_000)).toMatchObject({ awaySec: 1860, newSession: true });
  });
  it('sem registro de segundo plano é sessão nova e awaySec fica null', () => {
    expect(withForeground(veteran(), cfg, NOW)).toMatchObject({ awaySec: null, newSession: true, quitAfterAd: false });
  });
  it('relógio que andou para trás não gera número negativo', () => {
    const p = withBackground(veteran(), cfg, NOW, false);
    expect(withForeground(p, cfg, NOW - HOUR).awaySec).toBeNull();
  });
});

describe('appOpenBlock', () => {
  const cfg = AD_DEFAULTS;
  const fourHours = 4 * 60 * 60;
  it('só na volta depois de 4 horas', () => {
    expect(appOpenBlock(veteran(), cfg, NOW, { awaySec: null, ready: true })).toBe('no-return');
    expect(appOpenBlock(veteran(), cfg, NOW, { awaySec: fourHours - 1, ready: true })).toBe('short-away');
    expect(appOpenBlock(veteran(), cfg, NOW, { awaySec: fourHours, ready: true })).toBeNull();
  });
  it('no máximo 1 por dia; no dia seguinte volta a poder', () => {
    const shown = veteran({ lastAppOpenAt: NOW - HOUR, appOpensToday: 1 });
    expect(appOpenBlock(shown, cfg, NOW, { awaySec: fourHours, ready: true })).toBe('day-cap');
    expect(appOpenBlock(shown, cfg, NOW + DAY, { awaySec: fourHours, ready: true })).toBeNull();
  });
  it('nunca para quem pagou, nem no primeiro dia, nem sem anúncio pronto', () => {
    expect(appOpenBlock(veteran({ removeAds: true }), cfg, NOW, { awaySec: fourHours, ready: true })).toBe('payer');
    expect(appOpenBlock(newPlayerAdState(NOW - HOUR), cfg, NOW, { awaySec: fourHours, ready: true })).toBe('first-day');
    expect(appOpenBlock(veteran(), cfg, NOW, { awaySec: fourHours, ready: false })).toBe('not-ready');
  });
});

describe('normalizePlayerAdState', () => {
  it('estado salvo por versão antiga ganha os campos novos sem perder os antigos', () => {
    const old = {
      firstSeenAt: NOW - 9 * DAY,
      isPayer: false,
      removeAds: true,
      gamesPlayed: 42,
      lastGameSec: 90,
      quickLossStreak: 1,
      lastInterstitialAt: NOW - HOUR,
      lastRewardedAt: null,
      interstitialsThisSession: 2,
      day: dayKey(NOW),
      interstitialsToday: 5,
      rewardedToday: 1,
      sessionTrendFalling: false,
      quitAfterAdCount7d: 0,
    };
    const p = normalizePlayerAdState(old, NOW);
    expect(p).toMatchObject(old);
    expect(p).toMatchObject({ sessionsByDay: {}, quitsAfterAd: [], pendingQuitAt: null, lastBackgroundAt: null, lastAppOpenAt: null, appOpensToday: 0 });
  });
  it('lixo volta ao padrão, campo a campo', () => {
    expect(normalizePlayerAdState(null, NOW)).toEqual(newPlayerAdState(NOW));
    expect(normalizePlayerAdState('x', NOW)).toEqual(newPlayerAdState(NOW));
    const p = normalizePlayerAdState({ gamesPlayed: '12', sessionsByDay: [1, 2], quitsAfterAd: 'x', pendingQuitAt: 'ontem', removeAds: true }, NOW);
    expect(p).toEqual({ ...newPlayerAdState(NOW), removeAds: true });
  });
  it('os sinais salvos não valem: são recalculados do histórico', () => {
    const p = normalizePlayerAdState({ ...veteran(), sessionTrendFalling: true, quitAfterAdCount7d: 9 }, NOW);
    expect(p.sessionTrendFalling).toBe(false);
    expect(p.quitAfterAdCount7d).toBe(0);
  });
});
