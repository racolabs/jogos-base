/**
 * AdMob no app (casca Capacitor, `shell/`), atrás de `AdProvider`. É o único código que fala com o plugin de AdMob.
 * O jogo não instala o plugin: a casca o expõe em `window.Capacitor.Plugins.AdMob`, e aqui ele aparece só pela
 * interface `AdMobBridge` (testes passam um falso).
 *
 * - Antes do primeiro anúncio: UMP (`ConsentProvider`), e só segue se o UMP liberar pedir anúncio.
 * - Todo pedido leva `npa` (não personalizado) a não ser que o jogo saiba que o jogador é adulto E haja consentimento.
 * - Idade desconhecida (`childDirected`): tag de público infantil e de menor de idade, e só anúncio de classificação livre.
 * - Intersticial e premiado: carregados antes (`preload`), mostrados quando o AdsController pede.
 * - Banner: nativo, por cima da página, ancorado no espaço que o jogo reserva. Some quando o espaço rola, é coberto
 *   por outra tela ou sai da página, e volta quando o espaço reaparece no mesmo lugar. Nunca sobre o tabuleiro.
 * - App open: só carrega e mostra; a regra (1 por dia, só depois de 4 horas fora) é do AdsController.
 * Em modo de teste usa os blocos de teste públicos do Google: nada é cobrado nem conta como impressão.
 */
import { allowsPersonalization, type ConsentProvider } from './consent.ts';
import { capacitorUmpBridge, UmpConsentProvider, type CapacitorUmpPlugin } from './consent-app.ts';
import { capacitorOf, platformOf } from '../app/platform.ts';
import { type AdPolicy, type AdProvider, type AppOpenAds, type BannerPlacement, type FullscreenFormat, type RewardedOutcome } from './types.ts';

/** Idade desconhecida: não personalizado e tratado como público infantil. É o padrão do app. */
export const UNKNOWN_AGE_AD_POLICY: Readonly<AdPolicy> = Object.freeze({ nonPersonalized: true, childDirected: true });

/** Blocos de teste do Google para Android (públicos, da documentação do AdMob). */
export const ADMOB_TEST_UNITS: Readonly<Required<AdMobUnits>> = Object.freeze({
  banner: 'ca-app-pub-3940256099942544/6300978111',
  interstitial: 'ca-app-pub-3940256099942544/1033173712',
  rewarded: 'ca-app-pub-3940256099942544/5224354917',
  appOpen: 'ca-app-pub-3940256099942544/9257395921',
});

/**
 * Blocos de teste do Google para iOS (públicos, da documentação do AdMob). São outros: bloco de teste do Android
 * pedido no iOS não carrega. O banner é o de tamanho fixo, porque o pedido é sempre BANNER (320x50).
 */
export const ADMOB_TEST_UNITS_IOS: Readonly<Required<AdMobUnits>> = Object.freeze({
  banner: 'ca-app-pub-3940256099942544/2934735716',
  interstitial: 'ca-app-pub-3940256099942544/4411468910',
  rewarded: 'ca-app-pub-3940256099942544/1712485313',
  appOpen: 'ca-app-pub-3940256099942544/5575463023',
});

/** Plataforma nativa da casca. Os blocos reais e os de teste mudam de uma para a outra. */
export type AdMobPlatform = 'android' | 'ios';

/** Os blocos de teste do Google da plataforma. */
export function adMobTestUnits(platform: AdMobPlatform = 'android'): Readonly<Required<AdMobUnits>> {
  return platform === 'ios' ? ADMOB_TEST_UNITS_IOS : ADMOB_TEST_UNITS;
}

export interface AdMobUnits {
  banner?: string;
  interstitial?: string;
  rewarded?: string;
  appOpen?: string;
}

export interface AdMobListenerHandle {
  remove(): void | Promise<void>;
}

/** O pedido de um anúncio: o bloco e a marca de não personalizado. Nada do jogador entra aqui. */
export interface AdMobRequest {
  adId: string;
  npa: boolean;
}

export interface AdMobBannerRequest extends AdMobRequest {
  adSize: 'BANNER';
  position: 'TOP_CENTER';
  /** Distância do topo da área segura até o banner, em dp. */
  margin: number;
}

export interface AdMobInitOptions {
  initializeForTesting: boolean;
  tagForChildDirectedTreatment: boolean;
  tagForUnderAgeOfConsent: boolean;
  maxAdContentRating?: 'General';
}

/** O que a base usa do plugin de AdMob do Capacitor (@capacitor-community/admob, instalado na casca). */
export interface AdMobBridge {
  initialize(options: AdMobInitOptions): Promise<void>;
  prepareInterstitial(options: AdMobRequest): Promise<unknown>;
  showInterstitial(): Promise<unknown>;
  prepareRewardVideoAd(options: AdMobRequest): Promise<unknown>;
  showRewardVideoAd(): Promise<unknown>;
  loadAppOpen(options: AdMobRequest): Promise<unknown>;
  showAppOpen(): Promise<unknown>;
  showBanner(options: AdMobBannerRequest): Promise<unknown>;
  hideBanner(): Promise<unknown>;
  resumeBanner(): Promise<unknown>;
  removeBanner(): Promise<unknown>;
  addListener(event: string, listener: (data?: unknown) => void): AdMobListenerHandle | Promise<AdMobListenerHandle>;
}

type BannerWindow = Pick<Window, 'addEventListener' | 'removeEventListener' | 'innerHeight' | 'innerWidth' | 'getComputedStyle'> & { document: Document };

export interface AdMobOptions {
  bridge: AdMobBridge;
  /** Blocos de anúncio reais (ca-app-pub-.../...). Em modo de teste são ignorados. */
  units?: AdMobUnits;
  /** Anúncios de teste do Google (desenvolvimento e aparelho de teste). */
  test?: boolean;
  /** Escolhe os blocos de teste. Padrão: android. `adMobFromEnv` lê do Capacitor. */
  platform?: AdMobPlatform;
  /** Padrão: UNKNOWN_AGE_AD_POLICY (idade desconhecida). */
  policy?: AdPolicy;
  /**
   * UMP. Enquanto ele não liberar (`canRequestAds`), nenhum anúncio é pedido. Sem `consent` os pedidos saem sem
   * UMP (sempre não personalizados): no app use `adMobFromEnv`, que sempre o inclui.
   */
  consent?: ConsentProvider & { canRequestAds?(): boolean };
  /** O jogo silencia o som enquanto um anúncio de tela cheia passa. */
  onPause?: () => void;
  onResume?: () => void;
  /** Altura do banner em px de CSS. Padrão 50 (BANNER 320x50); o espaço do jogo precisa comportar. */
  bannerHeight?: number;
  /** Teto do `initialize` e de cada carregamento. Padrão: 15 s. */
  loadTimeoutMs?: number;
  /** Depois de falhar, só tenta carregar de novo passado este tempo. Padrão: 30 s. */
  retryMs?: number;
  /** Anúncio carregado vale por este tempo (o Google expira em 1 hora). Padrão: 50 min. */
  maxAgeMs?: number;
  now?: () => number;
  /** Só testes. */
  win?: BannerWindow;
}

const UNIT = /^ca-app-pub-\d{16}\/\d{10}$/;
const EVENTS = {
  interstitialShowed: 'interstitialAdShowed',
  interstitialDismissed: 'interstitialAdDismissed',
  interstitialFailed: 'interstitialAdFailedToShow',
  rewardedShowed: 'onRewardedVideoAdShowed',
  rewardedEarned: 'onRewardedVideoAdReward',
  rewardedDismissed: 'onRewardedVideoAdDismissed',
  rewardedFailed: 'onRewardedVideoAdFailedToShow',
  appOpenOpened: 'appOpenAdOpened',
  bannerLoaded: 'bannerAdLoaded',
  bannerFailed: 'bannerAdFailedToLoad',
} as const;

/** Tempo que um anúncio de tela cheia tem para aparecer depois do pedido. */
const SHOW_START_MS = 8000;
const BANNER_SYNC_MS = 300;

interface Slot {
  loaded: boolean;
  loadedAt: number;
  loading: Promise<void> | null;
  failedAt: number;
}

const emptySlot = (): Slot => ({ loaded: false, loadedAt: 0, loading: null, failedAt: Number.NEGATIVE_INFINITY });

const capped = <T>(work: Promise<T>, ms: number): Promise<T> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('tempo esgotado')), ms);
    work.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e instanceof Error ? e : new Error(String(e)))),
    );
  });

export class AdMobProvider implements AdProvider {
  readonly id = 'admob';
  readonly appOpen: AppOpenAds;
  private readonly bridge: AdMobBridge;
  private readonly units: AdMobUnits;
  private readonly now: () => number;
  private readonly loadTimeoutMs: number;
  private readonly retryMs: number;
  private readonly maxAgeMs: number;
  private starting: Promise<void> | null = null;
  private startFailedAt: number | null = null;
  private listening = false;
  private active = false;
  private policy: AdPolicy;
  private readonly slots: Record<FullscreenFormat | 'appOpen', Slot> = { interstitial: emptySlot(), rewarded: emptySlot(), appOpen: emptySlot() };
  private readonly listeners = new Map<string, Set<(data?: unknown) => void>>();
  private showing = false;
  private banner: { placement: BannerPlacement; slot: HTMLElement; margin: number; visible: boolean; timer: ReturnType<typeof setInterval>; stop: () => void } | null = null;
  /** O pedido de banner da vez (carregando ou na tela). Trocar ou esconder muda este objeto. */
  private bannerJob: { placement: BannerPlacement } | null = null;
  /** Resolve quando o plugin terminou de tirar o banner anterior. */
  private bannerGone: Promise<void> = Promise.resolve();

  constructor(private readonly opts: AdMobOptions) {
    this.bridge = opts.bridge;
    this.now = opts.now ?? Date.now;
    this.loadTimeoutMs = opts.loadTimeoutMs ?? 15_000;
    this.retryMs = opts.retryMs ?? 30_000;
    this.maxAgeMs = opts.maxAgeMs ?? 50 * 60_000;
    this.policy = opts.policy ?? UNKNOWN_AGE_AD_POLICY;
    const real = opts.units ?? {};
    const testUnits = adMobTestUnits(opts.platform);
    const pick = (key: keyof AdMobUnits) => (opts.test ? testUnits[key] : typeof real[key] === 'string' && UNIT.test(real[key]) ? real[key] : undefined);
    this.units = { banner: pick('banner'), interstitial: pick('interstitial'), rewarded: pick('rewarded'), appOpen: pick('appOpen') };
    this.appOpen = {
      isReady: () => this.ready('appOpen'),
      preload: () => this.load('appOpen'),
      show: () => this.showAppOpen(),
    };
  }

  /** UMP primeiro; só depois o SDK de anúncio. Nunca rejeita: qualquer falha deixa o jogo sem anúncio. */
  init(policy: AdPolicy = this.opts.policy ?? UNKNOWN_AGE_AD_POLICY): Promise<void> {
    // Não deu (sem rede na abertura, UMP ou SDK fora do ar): tenta de novo passado `retryMs`, em vez de o jogo
    // ficar sem anúncio até o app ser fechado.
    if (this.starting && this.startFailedAt !== null && this.now() - this.startFailedAt >= this.retryMs) {
      this.starting = null;
      this.startFailedAt = null;
    }
    this.starting ??= this.start(policy).then(() => {
      if (!this.active) this.startFailedAt = this.now();
    });
    return this.starting;
  }

  private async start(policy: AdPolicy): Promise<void> {
    this.policy = { nonPersonalized: policy.nonPersonalized !== false, childDirected: policy.childDirected === true };
    const consent = this.opts.consent;
    if (consent) {
      try {
        await consent.init();
        // O formulário só abre se a lei pede. O jogo não espera por isto para jogar; os anúncios, sim.
        await consent.request();
      } catch {
        // Consentimento fora do ar: nada personaliza (o estado fica como estava), e o UMP segue sem liberar anúncio.
      }
      if (consent.canRequestAds && !consent.canRequestAds()) return;
    }
    try {
      const child = this.policy.childDirected;
      await capped(
        this.bridge.initialize({
          initializeForTesting: this.opts.test === true,
          tagForChildDirectedTreatment: child,
          tagForUnderAgeOfConsent: child,
          ...(child ? { maxAdContentRating: 'General' as const } : {}),
        }),
        this.loadTimeoutMs,
      );
      if (!this.listening) {
        for (const event of Object.values(EVENTS)) {
          await this.bridge.addListener(event, (data) => {
            for (const l of [...(this.listeners.get(event) ?? [])]) l(data);
          });
        }
        this.listening = true;
      }
      this.active = true;
    } catch {
      this.active = false;
    }
  }

  /** Não personalizado, a não ser que o jogo permita, não seja público infantil e haja consentimento explícito. */
  private npa(): boolean {
    const consented = allowsPersonalization(this.opts.consent?.state() ?? 'non-personalized');
    return this.policy.nonPersonalized || this.policy.childDirected || !consented;
  }

  private canRequest(): boolean {
    const consent = this.opts.consent;
    return this.active && (!consent?.canRequestAds || consent.canRequestAds());
  }

  private once(event: string, listener: (data?: unknown) => void): () => void {
    const set = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, set);
    set.add(listener);
    return () => void set.delete(listener);
  }

  private ready(kind: FullscreenFormat | 'appOpen'): boolean {
    const slot = this.slots[kind];
    if (slot.loaded && this.now() - slot.loadedAt > this.maxAgeMs) slot.loaded = false;
    return this.canRequest() && slot.loaded && !this.showing;
  }

  private load(kind: FullscreenFormat | 'appOpen'): Promise<void> {
    const slot = this.slots[kind];
    if (slot.loading) return slot.loading;
    slot.loading = this.init()
      .then(async () => {
        const adId = this.units[kind];
        if (!adId || !this.canRequest() || this.ready(kind)) return;
        const request: AdMobRequest = { adId, npa: this.npa() };
        const call = kind === 'interstitial' ? this.bridge.prepareInterstitial(request) : kind === 'rewarded' ? this.bridge.prepareRewardVideoAd(request) : this.bridge.loadAppOpen(request);
        await capped(Promise.resolve(call), this.loadTimeoutMs);
        slot.loaded = true;
        slot.loadedAt = this.now();
      })
      .catch(() => {
        slot.loaded = false;
        slot.failedAt = this.now();
      })
      .finally(() => {
        slot.loading = null;
      });
    return slot.loading;
  }

  preload(format: FullscreenFormat): Promise<void> {
    return this.load(format);
  }

  isReady(format: FullscreenFormat): boolean {
    const ready = this.ready(format);
    const slot = this.slots[format];
    // Sem anúncio pronto (a rede não entregou, ou ele venceu): tenta de novo, sem insistir a cada pergunta.
    if (!ready && !slot.loading && !this.showing && this.now() - slot.failedAt >= this.retryMs) void this.load(format);
    return ready;
  }

  /**
   * Mostra um anúncio de tela cheia já carregado e espera ele fechar. `finish` recebe "apareceu?" e devolve o resultado.
   * Se o anúncio não aparece em SHOW_START_MS, segue sem ele; nunca deixa o jogo esperando para sempre.
   */
  private fullscreen<T>(kind: FullscreenFormat | 'appOpen', events: { showed: string; closed?: string; failed?: string }, show: () => Promise<unknown>, finish: (shown: boolean) => T): Promise<T> {
    this.slots[kind].loaded = false;
    this.showing = true;
    return new Promise<T>((resolve) => {
      let started = false;
      let done = false;
      const offs: (() => void)[] = [];
      const end = (shown: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(startTimer);
        for (const off of offs) off();
        this.showing = false;
        if (started) this.opts.onResume?.();
        resolve(finish(shown));
      };
      // O prazo é só para o anúncio começar. Anúncio que começou nunca estoura: o jogador pode sair do app no meio
      // e voltar muito depois, e o fim (com ou sem prêmio) ainda tem de valer.
      const startTimer = setTimeout(() => !started && end(false), SHOW_START_MS);
      offs.push(
        this.once(events.showed, () => {
          if (started || done) return;
          started = true;
          clearTimeout(startTimer);
          this.opts.onPause?.();
        }),
      );
      if (events.closed) offs.push(this.once(events.closed, () => end(true)));
      if (events.failed) offs.push(this.once(events.failed, () => end(false)));
      Promise.resolve()
        .then(show)
        .then(
          // App open: o plugin só responde quando o anúncio fecha. Intersticial e premiado respondem antes; valem os eventos.
          () => !events.closed && end(true),
          // O plugin rejeita o premiado fechado antes do fim, e só depois avisa que fechou: se o anúncio chegou a
          // aparecer, foi mostrado (o prêmio é outra conta); se nem apareceu, não houve anúncio.
          () => end(started),
        );
    });
  }

  async showInterstitial(): Promise<boolean> {
    await this.init();
    if (!this.ready('interstitial')) return false;
    return this.fullscreen('interstitial', { showed: EVENTS.interstitialShowed, closed: EVENTS.interstitialDismissed, failed: EVENTS.interstitialFailed }, () => this.bridge.showInterstitial(), (shown) => shown);
  }

  async showRewarded(): Promise<RewardedOutcome> {
    await this.init();
    if (!this.ready('rewarded')) return 'unavailable';
    let earned = false;
    const off = this.once(EVENTS.rewardedEarned, () => void (earned = true));
    return this.fullscreen<RewardedOutcome>(
      'rewarded',
      { showed: EVENTS.rewardedShowed, closed: EVENTS.rewardedDismissed, failed: EVENTS.rewardedFailed },
      // O plugin responde a esta chamada quando o prêmio sai (antes de o vídeo fechar) e a rejeita se o jogador fecha
      // antes do fim. A resposta boa não encerra nada: quem encerra é o evento de fechar.
      () => new Promise<never>((_, reject) => void Promise.resolve(this.bridge.showRewardVideoAd()).catch(reject)),
      (shown) => {
        off();
        // O prêmio só vale com o vídeo visto até o fim.
        return earned ? 'earned' : shown ? 'dismissed' : 'unavailable';
      },
    );
  }

  private async showAppOpen(): Promise<boolean> {
    await this.init();
    if (!this.ready('appOpen')) return false;
    return this.fullscreen('appOpen', { showed: EVENTS.appOpenOpened }, () => this.bridge.showAppOpen(), (shown) => shown);
  }

  /** Topo da área segura (barra de status, recorte) em px de CSS: o banner nativo conta a margem a partir dela. */
  private safeTop(w: BannerWindow): number {
    const probe = w.document.createElement('div');
    probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;padding-top:env(safe-area-inset-top,0px)';
    w.document.documentElement.appendChild(probe);
    const top = Number.parseFloat(w.getComputedStyle(probe).paddingTop) || 0;
    probe.remove();
    return top;
  }

  /** Onde o banner ficaria (margem em dp), ou null se o espaço não está inteiro na tela ou está coberto por outra coisa. */
  private bannerMargin(w: BannerWindow, slot: HTMLElement): number | null {
    if (!slot.isConnected) return null;
    const rect = slot.getBoundingClientRect();
    const height = this.opts.bannerHeight ?? 50;
    if (rect.width < 320 || rect.height < height || rect.top < 0 || rect.top + height > w.innerHeight) return null;
    const hit = w.document.elementFromPoint?.(rect.left + rect.width / 2, rect.top + height / 2);
    // Coberto = o que está naquele ponto não é o espaço, nem algo dentro dele, nem quem o contém (o espaço ainda
    // invisível, à espera do anúncio, deixa o toque passar para o pai; uma folha por cima não é pai dele).
    if (hit !== undefined && hit !== null && hit !== slot && !slot.contains(hit) && !hit.contains(slot)) return null;
    const margin = Math.round(rect.top - this.safeTop(w));
    return margin >= 0 ? margin : null;
  }

  async showBanner(placement: BannerPlacement, slot?: HTMLElement): Promise<boolean> {
    const adId = this.units.banner;
    const w = this.opts.win ?? (typeof window === 'undefined' ? undefined : (window as unknown as BannerWindow));
    if (!adId || !slot || !w) return false;
    // Este pedido passa a ser o dono do banner: o anterior (carregando ou na tela) sai. Se o jogo esconder o banner
    // ou pedir outro enquanto este carrega, `bannerJob` muda e este desiste sem deixar nada para trás.
    const job = { placement };
    this.dropBanner();
    this.bannerJob = job;
    const mine = () => this.bannerJob === job;
    await this.init();
    // O plugin precisa terminar de tirar o banner anterior antes de receber o próximo.
    await this.bannerGone;
    if (!mine()) return false;
    const margin = this.canRequest() ? this.bannerMargin(w, slot) : null;
    if (margin === null) {
      this.bannerJob = null;
      return false;
    }
    const loaded = new Promise<boolean>((resolve) => {
      const offs = [this.once(EVENTS.bannerLoaded, () => done(true)), this.once(EVENTS.bannerFailed, () => done(false))];
      const timer = setTimeout(() => done(false), this.loadTimeoutMs);
      const done = (ok: boolean) => {
        clearTimeout(timer);
        for (const off of offs) off();
        resolve(ok);
      };
    });
    let ok = false;
    try {
      await this.bridge.showBanner({ adId, npa: this.npa(), adSize: 'BANNER', position: 'TOP_CENTER', margin });
      ok = await loaded;
    } catch {
      ok = false;
    }
    // Escondido ou trocado durante o carregamento: quem mudou `bannerJob` já mandou tirar o banner nativo.
    if (!mine()) return false;
    if (!ok) {
      this.dropBanner();
      return false;
    }
    // O banner nativo fica parado na tela: só pode estar visível enquanto o espaço do jogo está exatamente embaixo dele.
    const sync = () => {
      const b = this.banner;
      if (!b) return;
      const fits = this.bannerMargin(w, b.slot) === b.margin;
      if (fits === b.visible) return;
      b.visible = fits;
      void Promise.resolve(fits ? this.bridge.resumeBanner() : this.bridge.hideBanner()).catch(() => {});
    };
    // Falha depois de carregado (uma renovação que a rede não entregou): o plugin já destruiu a view; aqui só se limpa.
    const offFailed = this.once(EVENTS.bannerFailed, () => mine() && this.dropBanner());
    w.addEventListener('scroll', sync, true);
    w.addEventListener('resize', sync);
    this.banner = {
      placement,
      slot,
      margin,
      visible: true,
      timer: setInterval(sync, BANNER_SYNC_MS),
      stop: () => {
        offFailed();
        w.removeEventListener('scroll', sync, true);
        w.removeEventListener('resize', sync);
      },
    };
    sync();
    return true;
  }

  hideBanner(placement: BannerPlacement): void {
    if (this.bannerJob?.placement === placement) this.dropBanner();
  }

  /** Tira o banner da vez, esteja ele na tela ou ainda carregando, e para de vigiar o espaço. */
  private dropBanner(): void {
    const b = this.banner;
    if (b) {
      clearInterval(b.timer);
      b.stop();
      this.banner = null;
    }
    if (!this.bannerJob) return;
    this.bannerJob = null;
    let removed: Promise<unknown>;
    try {
      removed = Promise.resolve(this.bridge.removeBanner());
    } catch {
      removed = Promise.resolve();
    }
    this.bannerGone = removed.then(
      () => {},
      () => {},
    );
  }
}

/** O AdMob e o consentimento (UMP) que o acompanha. */
export interface AdMobSetup {
  ads: AdMobProvider;
  consent: UmpConsentProvider;
}

/** O plugin de AdMob como a casca o expõe (`Capacitor.Plugins.AdMob`), ou null fora dela. */
export function adMobBridgeOf(scope: unknown = globalThis): (AdMobBridge & CapacitorUmpPlugin) | null {
  const cap = (scope as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { AdMob?: unknown } } } | null | undefined)?.Capacitor;
  try {
    if (!cap || cap.isNativePlatform?.() !== true) return null;
  } catch {
    return null;
  }
  const plugin = cap.Plugins?.AdMob as Partial<AdMobBridge & CapacitorUmpPlugin> | undefined;
  const needed = ['initialize', 'prepareInterstitial', 'showInterstitial', 'prepareRewardVideoAd', 'showRewardVideoAd', 'showBanner', 'removeBanner', 'requestConsentInfo', 'showConsentForm', 'addListener'] as const;
  return plugin && needed.every((m) => typeof plugin[m] === 'function') ? (plugin as AdMobBridge & CapacitorUmpPlugin) : null;
}

/**
 * Escolhe o AdMob pelo ambiente do build quando o jogo roda na casca: com `VITE_ADS_TEST=1`, os blocos de teste do
 * Google da plataforma (Android ou iOS); senão, os blocos reais de `VITE_ADMOB_BANNER`, `VITE_ADMOB_INTERSTITIAL`, `VITE_ADMOB_REWARDED` e
 * `VITE_ADMOB_APP_OPEN` (sem nenhum deles, nenhum anúncio). Fora da casca devolve null. O UMP vem junto: o mesmo
 * `consent` serve ao botão de escolhas de privacidade do jogo.
 */
export function adMobFromEnv(env: Record<string, string | boolean | undefined>, extra: Pick<AdMobOptions, 'onPause' | 'onResume' | 'policy' | 'bannerHeight'> & { scope?: unknown } = {}): AdMobSetup | null {
  const { scope, ...opts } = extra;
  const bridge = adMobBridgeOf(scope);
  if (!bridge) return null;
  const platform: AdMobPlatform = platformOf(capacitorOf(scope ?? globalThis)) === 'ios' ? 'ios' : 'android';
  const test = env.VITE_ADS_TEST === '1' || env.VITE_ADS_TEST === true;
  const unit = (key: string) => (typeof env[key] === 'string' && UNIT.test((env[key] as string).trim()) ? (env[key] as string).trim() : undefined);
  const units: AdMobUnits = { banner: unit('VITE_ADMOB_BANNER'), interstitial: unit('VITE_ADMOB_INTERSTITIAL'), rewarded: unit('VITE_ADMOB_REWARDED'), appOpen: unit('VITE_ADMOB_APP_OPEN') };
  if (!test && !Object.values(units).some(Boolean)) return null;
  const policy = opts.policy ?? UNKNOWN_AGE_AD_POLICY;
  const consent = new UmpConsentProvider(capacitorUmpBridge(bridge), { underAgeOfConsent: policy.childDirected });
  return { ads: new AdMobProvider({ ...opts, bridge, units, test, platform, policy, consent }), consent };
}
