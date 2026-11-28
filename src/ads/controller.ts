import { dayKey, interstitialBlock, rewardedBlock, segmentMultiplier, type AdConfig, type InterstitialBlock, type PlayerAdState, type RewardedBlock } from './rules.ts';
import { appOpenBlock, normalizePlayerAdState, withBackground, withForeground, withSession, type AppOpenBlock } from './signals.ts';
import type { AdProvider, RewardedOutcome } from './types.ts';

/**
 * O que aconteceu num pedido de anúncio, para o jogo registrar nas métricas (evento `ad`) e dar para ver
 * no painel por que um anúncio saiu ou não. Nunca vai à rede de anúncio.
 */
export interface AdDecision {
  format: 'interstitial' | 'rewarded' | 'app_open';
  /**
   * shown (intersticial, app open), earned e dismissed (premiado): apareceu.
   * blocked: uma trava segurou (`block` diz qual). failed e unavailable: as travas liberaram, mas a rede não entregou.
   * quit: o jogador saiu do app logo depois de um intersticial e demorou a voltar.
   */
  outcome: 'shown' | 'earned' | 'dismissed' | 'blocked' | 'failed' | 'unavailable' | 'quit';
  block: InterstitialBlock | RewardedBlock | AppOpenBlock | null;
  /** Onde no jogo o pedido nasceu (ex.: between, continue, undo). */
  placement: string | null;
  /** Id do fornecedor (admob, adsense, none...). */
  provider: string;
  /** Multiplicador do intervalo entre intersticiais por segmento, no momento da decisão. */
  multiplier: number;
  /** Só em `quit`: segundos que o jogador ficou fora. */
  awaySec: number | null;
  /** O estado do jogador depois da decisão. */
  state: Readonly<PlayerAdState>;
}

/** O AdDecision como dados de métrica: só rótulos curtos, números e booleanos (o que sanitizeData aceita). */
export function adDecisionData(d: AdDecision): Record<string, string | number | boolean> {
  const data: Record<string, string | number | boolean> = {
    format: d.format,
    outcome: d.outcome,
    provider: d.provider,
    mult: d.multiplier,
    nSession: d.state.interstitialsThisSession,
    nDay: d.format === 'rewarded' ? d.state.rewardedToday : d.format === 'app_open' ? d.state.appOpensToday : d.state.interstitialsToday,
    trendFalling: d.state.sessionTrendFalling,
    quit7d: d.state.quitAfterAdCount7d,
  };
  if (d.block !== null) data.block = d.block;
  if (d.placement !== null) data.placement = d.placement;
  if (d.awaySec !== null) data.awaySec = d.awaySec;
  return data;
}

export interface AdsControllerOptions {
  now?: () => number;
  /** Chamado a cada mudança do estado, para o jogo salvar no aparelho. */
  onChange?: (state: PlayerAdState) => void;
  /** Chamado a cada pedido de anúncio, mostrado ou não (veja AdDecision). */
  onDecision?: (decision: AdDecision) => void;
}

/** O que a volta ao primeiro plano significou (veja AdsController.appForegrounded). */
export interface AppReturn {
  /** Segundos fora desde a última ida ao segundo plano; null se o aparelho nunca registrou uma. */
  awaySec: number | null;
  newSession: boolean;
  quitAfterAd: boolean;
}

export interface RewardedUse {
  usedThisGame: number;
  perGame?: number;
  /** Onde no jogo o premiado foi oferecido (vai para o AdDecision). */
  placement?: string;
}

/**
 * Junta fornecedor, configuração e estado do jogador. O jogo só chama:
 * gameEnded → betweenGames (pode mostrar intersticial) e canOfferRewarded → watchRewarded.
 * No app (e na web, pela visibilidade da página), o ciclo de vida chama appForegrounded e appBackgrounded.
 */
export class AdsController {
  private readonly now: () => number;
  private readonly onChange: (state: PlayerAdState) => void;
  private readonly onDecision: (decision: AdDecision) => void;
  private state: PlayerAdState;
  private showing: AdDecision['format'] | null = null;

  constructor(
    private readonly provider: AdProvider,
    private cfg: AdConfig,
    state: PlayerAdState,
    opts: AdsControllerOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.onChange = opts.onChange ?? (() => {});
    this.onDecision = opts.onDecision ?? (() => {});
    // O estado pode ter sido salvo por uma versão da base sem os campos novos: completa sem perder o resto.
    this.state = normalizePlayerAdState(state, this.now());
  }

  get snapshot(): Readonly<PlayerAdState> {
    return { ...this.state };
  }

  setConfig(cfg: AdConfig): void {
    this.cfg = cfg;
  }

  /** Um anúncio de tela cheia está na tela agora (do pedido até fechar). */
  get adShowing(): boolean {
    return this.showing !== null;
  }

  /** Abriu o jogo de novo: zera o contador da sessão, conta a sessão no dia e atualiza os sinais. */
  startSession(): void {
    this.replace(withSession(this.state, this.now()));
  }

  /**
   * O app foi para segundo plano. Carimba o instante (o app open e a sessão dependem dele) e guarda a
   * suspeita de saída quando um intersticial está na tela ou acabou de fechar.
   */
  appBackgrounded(): void {
    this.replace(withBackground(this.state, this.cfg, this.now(), this.showing === 'interstitial'));
  }

  /**
   * O app voltou ao primeiro plano. `cold: true` é a abertura do zero (sempre sessão nova), com o estado da
   * vez anterior já restaurado. Confirma ou descarta a saída depois de anúncio e, se for sessão nova, já a conta.
   */
  appForegrounded(opts: { cold?: boolean } = {}): AppReturn {
    this.rollDay();
    const now = this.now();
    const r = withForeground(this.state, this.cfg, now);
    const newSession = opts.cold === true || r.newSession;
    this.replace(newSession ? withSession(r.state, now) : r.state);
    if (r.quitAfterAd) this.decide({ format: 'interstitial', outcome: 'quit', awaySec: r.awaySec });
    return { awaySec: r.awaySec, newSession, quitAfterAd: r.quitAfterAd };
  }

  /** quick: derrota em partida curta (conta para a trava de frustração). */
  gameEnded(result: { durationSec: number; quickLoss: boolean }): void {
    this.update({
      gamesPlayed: this.state.gamesPlayed + 1,
      lastGameSec: result.durationSec,
      quickLossStreak: result.quickLoss ? this.state.quickLossStreak + 1 : 0,
    });
  }

  interstitialBlock(): InterstitialBlock | null {
    this.rollDay();
    return interstitialBlock(this.state, this.cfg, this.now(), this.provider.isReady('interstitial'));
  }

  /** Só no "jogar de novo". Devolve true se o intersticial apareceu. */
  async betweenGames(placement = 'between'): Promise<boolean> {
    const block = this.interstitialBlock();
    if (block !== null) {
      this.decide({ format: 'interstitial', outcome: 'blocked', block, placement });
      return false;
    }
    this.showing = 'interstitial';
    let shown = false;
    try {
      shown = await this.provider.showInterstitial();
    } finally {
      this.showing = null;
    }
    if (shown) {
      this.update({
        lastInterstitialAt: this.now(),
        interstitialsThisSession: this.state.interstitialsThisSession + 1,
        interstitialsToday: this.state.interstitialsToday + 1,
      });
    }
    this.decide({ format: 'interstitial', outcome: shown ? 'shown' : 'failed', placement });
    void this.provider.preload('interstitial');
    return shown;
  }

  rewardedBlock(use: RewardedUse = { usedThisGame: 0 }): RewardedBlock | null {
    this.rollDay();
    return rewardedBlock(this.state, this.cfg, use, this.provider.isReady('rewarded'));
  }

  /** Limite por partida do "Continuar", vindo da configuração. */
  get continuePerGame(): number {
    return this.cfg.continuePerGame;
  }

  /** Mostra o premiado depois do toque do jogador. O prêmio só vale com 'earned'. */
  async watchRewarded(use: RewardedUse = { usedThisGame: 0 }): Promise<RewardedOutcome> {
    const placement = use.placement ?? null;
    const block = this.rewardedBlock(use);
    if (block !== null) {
      this.decide({ format: 'rewarded', outcome: 'blocked', block, placement });
      return 'unavailable';
    }
    this.showing = 'rewarded';
    let outcome: RewardedOutcome = 'unavailable';
    try {
      outcome = await this.provider.showRewarded();
    } finally {
      this.showing = null;
    }
    if (outcome === 'earned') this.update({ lastRewardedAt: this.now(), rewardedToday: this.state.rewardedToday + 1 });
    this.decide({ format: 'rewarded', outcome, placement });
    void this.provider.preload('rewarded');
    return outcome;
  }

  /**
   * Pode mostrar o anúncio de abertura nesta volta? `awaySec` é o que appForegrounded devolveu. Registra a decisão
   * quando bloqueia. O caminho normal é appOpenOnReturn, que já confere, mostra e carimba.
   */
  appOpenBlock(opts: { awaySec: number | null; ready: boolean }): AppOpenBlock | null {
    this.rollDay();
    const block = appOpenBlock(this.state, this.cfg, this.now(), opts);
    if (block !== null) this.decide({ format: 'app_open', outcome: 'blocked', block });
    return block;
  }

  /**
   * Na volta ao app (ou na abertura): mostra o anúncio de abertura se a regra deixa e o fornecedor tem um.
   * `awaySec` é o que appForegrounded devolveu. Volta curta não é momento de app open e não gera registro;
   * quando a regra deixa mas não há anúncio carregado, espera até `appOpenWaitSec` e segue sem ele.
   */
  async appOpenOnReturn(awaySec: number | null): Promise<boolean> {
    const ads = this.provider.appOpen;
    if (!ads) return false;
    // Volta curta (ou primeira abertura) não é momento de app open, para ninguém: nada a conferir nem a registrar.
    if (awaySec === null || awaySec < this.cfg.appOpenAwaySec) return false;
    this.rollDay();
    const rule = appOpenBlock(this.state, this.cfg, this.now(), { awaySec, ready: true });
    if (rule !== null) {
      this.decide({ format: 'app_open', outcome: 'blocked', block: rule });
      return false;
    }
    if (this.showing !== null) return false;
    if (!ads.isReady()) {
      await Promise.race([ads.preload(), new Promise<void>((resolve) => setTimeout(resolve, this.cfg.appOpenWaitSec * 1000))]);
      if (!ads.isReady() || this.showing !== null) {
        this.decide({ format: 'app_open', outcome: 'blocked', block: 'not-ready' });
        return false;
      }
    }
    this.showing = 'app_open';
    let shown = false;
    try {
      shown = await ads.show();
    } finally {
      this.showing = null;
    }
    this.appOpenResult(shown);
    return shown;
  }

  /** O adaptador mostrou (ou tentou mostrar) o anúncio de abertura: carimba e conta no dia. */
  appOpenResult(shown: boolean): void {
    if (shown) this.update({ lastAppOpenAt: this.now(), appOpensToday: this.state.appOpensToday + 1 });
    this.decide({ format: 'app_open', outcome: shown ? 'shown' : 'failed' });
  }

  /** Comprou "Sem anúncios": nunca mais intersticial nem banner; o premiado segue opcional. */
  markRemoveAds(): void {
    this.update({ removeAds: true, isPayer: true });
  }

  private rollDay(): void {
    const today = dayKey(this.now());
    if (today !== this.state.day) this.update({ day: today, interstitialsToday: 0, rewardedToday: 0, appOpensToday: 0 });
  }

  private update(patch: Partial<PlayerAdState>): void {
    this.replace({ ...this.state, ...patch });
  }

  private replace(next: PlayerAdState): void {
    this.state = next;
    this.onChange({ ...this.state });
  }

  private decide(d: Pick<AdDecision, 'format' | 'outcome'> & Partial<Pick<AdDecision, 'block' | 'placement' | 'awaySec'>>): void {
    this.onDecision({
      format: d.format,
      outcome: d.outcome,
      block: d.block ?? null,
      placement: d.placement ?? null,
      provider: this.provider.id,
      multiplier: segmentMultiplier(this.state),
      awaySec: d.awaySec ?? null,
      state: { ...this.state },
    });
  }
}
