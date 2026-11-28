/**
 * Liga o ciclo de vida do jogo (casca Capacitor ou navegador) às travas de anúncio e às métricas:
 * - abriu: restaura os sinais, conta a sessão e registra `session_start`;
 * - foi para segundo plano: carimba o instante, registra `session_end` e envia a fila (é o único momento
 *   confiável num WebView: a página pode nunca mais rodar);
 * - voltou: confirma ou descarta a "saída depois de anúncio" e, se ficou fora mais que `sessionGapSec`,
 *   começa outra sessão (novo `sid`, contador de intersticiais da sessão zerado).
 * Nada aqui fala com a rede de anúncio. Os dados dos eventos são só o que `sanitizeData` aceita.
 */
import type { AdsController, AppReturn } from '../ads/controller.ts';
import type { AnalisaContext, Metrics } from '../metrics/index.ts';
import { appLifecycle, type AppLifecycle } from './lifecycle.ts';
import { platformOf, type AppInfo } from './platform.ts';

export interface AppSessionOptions {
  ads: AdsController;
  metrics: Metrics;
  /** Padrão: `appLifecycle()` (plugin App na casca, visibilidade da página no navegador). */
  lifecycle?: AppLifecycle;
  /** Plataforma e versão do app. Função quando a versão só chega depois (`loadAppInfo` é assíncrono). */
  info?: AppInfo | (() => AppInfo);
  now?: () => number;
}

/** O `context` do AnalisaSink a partir do AppInfo: plataforma, framework e versão do app. */
export function analisaContext(info: AppInfo): AnalisaContext {
  const app = { ...(info.id ? { id: info.id } : {}), ...(info.version ? { version: info.version } : {}), ...(info.build ? { build: info.build } : {}) };
  return { platform: info.platform, framework: info.platform === 'web' ? 'web' : 'capacitor', ...(Object.keys(app).length ? { app } : {}) };
}

/** Teto do `sinceAdSec` do `session_end`: depois disso o anúncio já não explica a saída. */
const SINCE_AD_MAX_SEC = 3600;

export class AppSession {
  private readonly ads: AdsController;
  private readonly metrics: Metrics;
  private readonly lifecycle: AppLifecycle;
  private readonly info: () => AppInfo;
  private readonly now: () => number;
  private started = false;
  private active = false;
  private activeSince = 0;
  private activeMs = 0;
  private gamesAtStart = 0;

  constructor(opts: AppSessionOptions) {
    this.ads = opts.ads;
    this.metrics = opts.metrics;
    this.lifecycle = opts.lifecycle ?? appLifecycle();
    const info = opts.info ?? { platform: platformOf() };
    this.info = typeof info === 'function' ? info : () => info;
    this.now = opts.now ?? Date.now;
  }

  /**
   * Chame uma vez quando o jogo monta, com o estado do jogador já restaurado no AdsController.
   * Devolve como parar de ouvir (desmontagem). Chamar de novo só volta a ouvir: a abertura não conta duas vezes.
   */
  start(): () => void {
    if (!this.started) {
      this.started = true;
      this.active = true;
      const opened = this.ads.appForegrounded({ cold: true });
      this.begin(opened, true);
      void this.ads.appOpenOnReturn(opened.awaySec);
    }
    return this.lifecycle.subscribe((active) => (active ? this.foreground() : this.background()));
  }

  private begin(r: AppReturn, cold: boolean): void {
    this.activeMs = 0;
    this.activeSince = this.now();
    const state = this.ads.snapshot;
    this.gamesAtStart = state.gamesPlayed;
    const info = this.info();
    this.metrics.track('session_start', {
      platform: info.platform,
      ...(info.version ? { appVersion: info.version } : {}),
      cold,
      ...(r.awaySec !== null ? { awaySec: r.awaySec } : {}),
      sessionsToday: state.sessionsByDay[state.day] ?? 0,
      trendFalling: state.sessionTrendFalling,
      quit7d: state.quitAfterAdCount7d,
    });
  }

  private background(): void {
    if (!this.active) return;
    this.active = false;
    const now = this.now();
    this.activeMs += Math.max(0, now - this.activeSince);
    const duringAd = this.ads.adShowing;
    this.ads.appBackgrounded();
    const state = this.ads.snapshot;
    const sinceAd = state.lastInterstitialAt !== null ? Math.round((now - state.lastInterstitialAt) / 1000) : null;
    this.metrics.track('session_end', {
      durationSec: Math.round(this.activeMs / 1000),
      games: state.gamesPlayed - this.gamesAtStart,
      interstitials: state.interstitialsThisSession,
      duringAd,
      ...(sinceAd !== null && sinceAd >= 0 && sinceAd <= SINCE_AD_MAX_SEC ? { sinceAdSec: sinceAd } : {}),
    });
    void this.metrics.flush();
  }

  private foreground(): void {
    if (this.active) return;
    this.active = true;
    const r = this.ads.appForegrounded();
    // Anúncio de abertura: só aparece se a regra deixa (1 por dia, depois de 4 horas fora) e o fornecedor tem um.
    void this.ads.appOpenOnReturn(r.awaySec);
    if (r.newSession) {
      this.metrics.newSession();
      this.begin(r, false);
    } else {
      this.activeSince = this.now();
    }
  }
}
