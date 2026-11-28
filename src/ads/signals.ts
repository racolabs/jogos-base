/**
 * Sinais de comportamento que as travas usam para decidir QUANTO anúncio mostrar (nunca qual):
 * sessões por dia, tendência de queda, saída logo depois de intersticial e os carimbos do app open.
 * Funções puras sobre o PlayerAdState, que vive só no aparelho. O AdsController chama; nada daqui vai à rede.
 */
import { dayKey, newPlayerAdState, type AdConfig, type PlayerAdState } from './rules.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 7;
const RECENT_DAYS = 3;

/** As chaves dos últimos n dias, de hoje para trás (pelo calendário local, sem tropeçar em horário de verão). */
export function lastDayKeys(now: number, n: number): string[] {
  const d = new Date(now);
  const keys: string[] = [];
  for (let i = 0; i < n; i++) keys.push(dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - i, 12).getTime()));
  return keys;
}

/**
 * Média de sessões dos últimos 3 dias abaixo da metade da média dos últimos 7 (hoje incluído, dia sem sessão conta zero).
 * Com menos de 7 dias de casa não há base: fica false, e o intervalo entre anúncios segue o normal.
 */
export function sessionTrendFalling(sessionsByDay: Readonly<Record<string, number>>, firstSeenAt: number, now: number): boolean {
  const keys = lastDayKeys(now, WINDOW_DAYS);
  if (dayKey(firstSeenAt) > keys[WINDOW_DAYS - 1]!) return false;
  const counts = keys.map((k) => sessionsByDay[k] ?? 0);
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const week = sum(counts) / WINDOW_DAYS;
  const recent = sum(counts.slice(0, RECENT_DAYS)) / RECENT_DAYS;
  return week > 0 && recent < week / 2;
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isStamp = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Fica só com a janela de 7 dias e recalcula os dois sinais que pesam no intervalo (segmentMultiplier). */
export function refreshSignals(p: PlayerAdState, now: number): PlayerAdState {
  const keys = new Set(lastDayKeys(now, WINDOW_DAYS));
  const sessionsByDay: Record<string, number> = {};
  for (const [day, n] of Object.entries(p.sessionsByDay)) if (keys.has(day) && isCount(n)) sessionsByDay[day] = n;
  const quitsAfterAd = p.quitsAfterAd.filter((at) => isStamp(at) && at <= now && now - at < WINDOW_DAYS * DAY_MS);
  return {
    ...p,
    sessionsByDay,
    quitsAfterAd,
    sessionTrendFalling: sessionTrendFalling(sessionsByDay, p.firstSeenAt, now),
    quitAfterAdCount7d: quitsAfterAd.length,
  };
}

/**
 * Estado lido do aparelho, possivelmente salvo por uma versão antiga da base (sem os campos novos) ou
 * corrompido: campo que falta ou tem o tipo errado volta ao padrão, sem perder o resto.
 */
export function normalizePlayerAdState(raw: unknown, now: number): PlayerAdState {
  const base = newPlayerAdState(now);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return base;
  const out: Record<string, unknown> = { ...base };
  const saved = raw as Record<string, unknown>;
  for (const key of Object.keys(base) as (keyof PlayerAdState)[]) {
    const value = saved[key];
    const def = base[key];
    if (value === undefined) continue;
    if (key === 'sessionsByDay') {
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) out[key] = { ...(value as Record<string, number>) };
    } else if (key === 'quitsAfterAd') {
      if (Array.isArray(value)) out[key] = value.filter(isStamp);
    } else if (def === null) {
      if (value === null || isStamp(value)) out[key] = value;
    } else if (typeof def === 'number') {
      if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    } else if (typeof value === typeof def) {
      out[key] = value;
    }
  }
  return refreshSignals(out as unknown as PlayerAdState, now);
}

/** Sessão nova: zera o contador da sessão, conta a sessão no dia e atualiza os sinais. */
export function withSession(p: PlayerAdState, now: number): PlayerAdState {
  const today = dayKey(now);
  const sessionsByDay = { ...p.sessionsByDay, [today]: (p.sessionsByDay[today] ?? 0) + 1 };
  return refreshSignals({ ...p, interstitialsThisSession: 0, sessionsByDay }, now);
}

/**
 * O app foi para segundo plano. Carimba o instante e, se um intersticial estava na tela ou acabou de fechar,
 * guarda a suspeita de "saiu por causa do anúncio" (só vira saída na volta, se o jogador demorar).
 */
export function withBackground(p: PlayerAdState, cfg: AdConfig, now: number, interstitialShowing: boolean): PlayerAdState {
  const justClosed = p.lastInterstitialAt !== null && now >= p.lastInterstitialAt && now - p.lastInterstitialAt <= cfg.quitAfterAdSec * 1000;
  const suspect = interstitialShowing || justClosed;
  return { ...p, lastBackgroundAt: now, pendingQuitAt: suspect ? now : p.pendingQuitAt };
}

export interface ForegroundResult {
  state: PlayerAdState;
  /** Segundos fora desde a última ida ao segundo plano; null quando o aparelho nunca registrou uma. */
  awaySec: number | null;
  /** Ficou fora mais que sessionGapSec (ou não há registro): é uma sessão nova. */
  newSession: boolean;
  /** A suspeita se confirmou: saiu logo depois de um intersticial e demorou a voltar. */
  quitAfterAd: boolean;
}

/**
 * O app voltou ao primeiro plano (ou abriu do zero, com o estado salvo da vez anterior).
 * Resolve a suspeita de saída depois de anúncio e diz se é sessão nova. Não conta a sessão: isso é withSession.
 */
export function withForeground(p: PlayerAdState, cfg: AdConfig, now: number): ForegroundResult {
  const away = p.lastBackgroundAt !== null && now >= p.lastBackgroundAt ? now - p.lastBackgroundAt : null;
  let state = p;
  let quitAfterAd = false;
  if (p.pendingQuitAt !== null) {
    quitAfterAd = now - p.pendingQuitAt >= cfg.quitAwaySec * 1000;
    state = { ...p, pendingQuitAt: null, quitsAfterAd: quitAfterAd ? [...p.quitsAfterAd, p.pendingQuitAt] : p.quitsAfterAd };
  }
  return {
    state: refreshSignals(state, now),
    awaySec: away === null ? null : Math.round(away / 1000),
    newSession: away === null || away >= cfg.sessionGapSec * 1000,
    quitAfterAd,
  };
}

export type AppOpenBlock = 'payer' | 'first-day' | 'no-return' | 'short-away' | 'day-cap' | 'not-ready';

/**
 * Anúncio de abertura (app open): no máximo appOpenPerDay por dia e só na volta depois de appOpenAwaySec fora.
 * awaySec é o que withForeground devolveu nesta volta. Devolve o motivo do bloqueio, ou null.
 */
export function appOpenBlock(p: PlayerAdState, cfg: AdConfig, now: number, opts: { awaySec: number | null; ready: boolean }): AppOpenBlock | null {
  if (p.removeAds || p.isPayer) return 'payer';
  if (cfg.noAdsFirstDay && now - p.firstSeenAt < DAY_MS) return 'first-day';
  if (opts.awaySec === null) return 'no-return';
  if (opts.awaySec < cfg.appOpenAwaySec) return 'short-away';
  const today = p.day === dayKey(now) ? p.appOpensToday : 0;
  if (today >= cfg.appOpenPerDay) return 'day-cap';
  if (!opts.ready) return 'not-ready';
  return null;
}
