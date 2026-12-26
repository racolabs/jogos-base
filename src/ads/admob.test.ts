// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ADMOB_TEST_UNITS, ADMOB_TEST_UNITS_IOS, adMobBridgeOf, adMobFromEnv, AdMobProvider, UNKNOWN_AGE_AD_POLICY, type AdMobBridge, type AdMobOptions } from './admob.ts';
import { AdsController } from './controller.ts';
import { FakeConsentProvider } from './consent.ts';
import { capacitorUmpBridge, UmpConsentProvider, type CapacitorUmpInfo, type CapacitorUmpPlugin, type UmpBridge, type UmpConsentInfo } from './consent-app.ts';
import { AD_DEFAULTS, dayKey, newPlayerAdState } from './rules.ts';

const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

interface Call {
  method: string;
  options?: Record<string, unknown>;
}

/** O plugin de AdMob do Capacitor, do jeito que a base o usa. `fail` faz um método rejeitar. */
function fakeBridge(fail: Partial<Record<keyof AdMobBridge, boolean>> = {}) {
  const calls: Call[] = [];
  const listeners = new Map<string, ((data?: unknown) => void)[]>();
  const emit = (event: string, data?: unknown) => {
    for (const l of [...(listeners.get(event) ?? [])]) l(data);
  };
  const method =
    (name: keyof AdMobBridge, after?: () => void) =>
    async (options?: unknown): Promise<void> => {
      calls.push({ method: name, ...(options ? { options: options as Record<string, unknown> } : {}) });
      if (fail[name]) throw new Error(`${name} falhou`);
      after?.();
    };
  const bridge: AdMobBridge = {
    initialize: method('initialize'),
    prepareInterstitial: method('prepareInterstitial'),
    showInterstitial: method('showInterstitial', () => emit('interstitialAdShowed')),
    prepareRewardVideoAd: method('prepareRewardVideoAd'),
    showRewardVideoAd: (() => {
      const run = method('showRewardVideoAd', () => emit('onRewardedVideoAdShowed'));
      // Como o plugin: só responde quando o prêmio sai.
      return () => run().then(() => new Promise<never>(() => {}));
    })(),
    loadAppOpen: method('loadAppOpen'),
    showAppOpen: (() => {
      const run = method('showAppOpen', () => emit('appOpenAdOpened'));
      // Como o plugin: só responde quando o anúncio fecha.
      return () => run().then(() => new Promise<void>((resolve) => (closeAppOpen = resolve)));
    })(),
    showBanner: method('showBanner', () => queueMicrotask(() => emit(fail.resumeBanner ? 'bannerAdFailedToLoad' : 'bannerAdLoaded'))),
    hideBanner: method('hideBanner'),
    resumeBanner: method('resumeBanner'),
    removeBanner: method('removeBanner'),
    addListener: (event, listener) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return { remove: () => {} };
    },
  };
  let closeAppOpen: () => void = () => {};
  return { bridge, calls, emit, names: () => calls.map((c) => c.method), of: (m: string) => calls.filter((c) => c.method === m), closeAppOpen: () => closeAppOpen() };
}

const UNITS = { banner: 'ca-app-pub-1111111111111111/2000000001', interstitial: 'ca-app-pub-1111111111111111/2000000002', rewarded: 'ca-app-pub-1111111111111111/2000000003', appOpen: 'ca-app-pub-1111111111111111/2000000004' };

function setup(opts: Partial<AdMobOptions> = {}, fail: Parameters<typeof fakeBridge>[0] = {}) {
  let now = 1_000_000;
  const fake = fakeBridge(fail);
  const ads = new AdMobProvider({ bridge: fake.bridge, units: UNITS, now: () => now, ...opts });
  return { ...fake, ads, tick: (ms: number) => (now += ms) };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('AdMobProvider: início', () => {
  it('idade desconhecida por padrão: tag de público infantil, de menor de idade e classificação livre', async () => {
    const { ads, of } = setup();
    await ads.init();
    expect(of('initialize')[0]?.options).toEqual({ initializeForTesting: false, tagForChildDirectedTreatment: true, tagForUnderAgeOfConsent: true, maxAdContentRating: 'General' });
    expect(UNKNOWN_AGE_AD_POLICY).toEqual({ nonPersonalized: true, childDirected: true });
  });

  it('jogo que sabe que o jogador é adulto não leva a tag, mas segue não personalizado sem consentimento', async () => {
    const { ads, of } = setup({ policy: { nonPersonalized: false, childDirected: false } });
    await ads.preload('interstitial');
    expect(of('initialize')[0]?.options).toEqual({ initializeForTesting: false, tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: false });
    expect(of('prepareInterstitial')[0]?.options).toEqual({ adId: UNITS.interstitial, npa: true });
  });

  it('UMP antes do primeiro anúncio: consulta, formulário se preciso, e só então o SDK e o pedido', async () => {
    const order: string[] = [];
    const info: UmpConsentInfo = { consentStatus: 'obtained', canRequestAds: true, privacyOptionsRequirementStatus: 'required', purposeConsents: [], googleVendorConsent: false };
    const ump: UmpBridge = {
      requestConsentInfoUpdate: async (o) => (order.push(`ump:update:${o.tagForUnderAgeOfConsent}`), { ...info, consentStatus: 'required', canRequestAds: false }),
      loadAndShowConsentFormIfRequired: async () => (order.push('ump:form'), info),
      showPrivacyOptionsForm: async () => info,
    };
    const fake = fakeBridge();
    const spy: AdMobBridge = { ...fake.bridge, initialize: async (o) => (order.push('sdk:init'), fake.bridge.initialize(o)), prepareInterstitial: async (o) => (order.push('pedido'), fake.bridge.prepareInterstitial(o)) };
    const ads = new AdMobProvider({ bridge: spy, units: UNITS, consent: new UmpConsentProvider(ump) });
    await ads.preload('interstitial');
    expect(order).toEqual(['ump:update:true', 'ump:form', 'sdk:init', 'pedido']);
    expect(ads.isReady('interstitial')).toBe(true);
  });

  it('UMP que não libera (sem resposta, fora do ar): o SDK nem inicia e nenhum anúncio é pedido', async () => {
    const down: UmpBridge = {
      requestConsentInfoUpdate: () => Promise.reject(new Error('offline')),
      loadAndShowConsentFormIfRequired: () => Promise.reject(new Error('offline')),
      showPrivacyOptionsForm: () => Promise.reject(new Error('offline')),
    };
    const { ads, names } = setup({ consent: new UmpConsentProvider(down) });
    await ads.preload('interstitial');
    await ads.preload('rewarded');
    const slot = bannerSlot();
    expect(await ads.showBanner('home', slot)).toBe(false);
    expect(ads.isReady('interstitial')).toBe(false);
    expect(await ads.showInterstitial()).toBe(false);
    expect(await ads.showRewarded()).toBe('unavailable');
    expect(names()).toEqual([]);
  });

  it('SDK que não inicia: sem anúncio, sem erro', async () => {
    const { ads, names } = setup({}, { initialize: true });
    await expect(ads.preload('interstitial')).resolves.toBeUndefined();
    expect(ads.isReady('interstitial')).toBe(false);
    expect(await ads.showInterstitial()).toBe(false);
    expect(names()).toEqual(['initialize']);
  });
});

describe('AdMobProvider: blocos de anúncio', () => {
  it('modo de teste usa os blocos de teste do Google e ignora os reais', async () => {
    const { ads, of } = setup({ test: true });
    await ads.preload('interstitial');
    await ads.preload('rewarded');
    await ads.appOpen.preload();
    expect(of('initialize')[0]?.options).toMatchObject({ initializeForTesting: true });
    expect(of('prepareInterstitial')[0]?.options?.adId).toBe(ADMOB_TEST_UNITS.interstitial);
    expect(of('prepareRewardVideoAd')[0]?.options?.adId).toBe(ADMOB_TEST_UNITS.rewarded);
    expect(of('loadAppOpen')[0]?.options).toEqual({ adId: ADMOB_TEST_UNITS.appOpen, npa: true });
    for (const id of Object.values(ADMOB_TEST_UNITS)) expect(id).toMatch(/^ca-app-pub-3940256099942544\/\d{10}$/);
  });

  it('no iOS o modo de teste usa os blocos de teste do iOS', async () => {
    const { ads, of } = setup({ test: true, platform: 'ios' });
    await ads.preload('interstitial');
    await ads.preload('rewarded');
    await ads.appOpen.preload();
    expect(of('prepareInterstitial')[0]?.options?.adId).toBe(ADMOB_TEST_UNITS_IOS.interstitial);
    expect(of('prepareRewardVideoAd')[0]?.options?.adId).toBe(ADMOB_TEST_UNITS_IOS.rewarded);
    expect(of('loadAppOpen')[0]?.options).toEqual({ adId: ADMOB_TEST_UNITS_IOS.appOpen, npa: true });
    for (const id of Object.values(ADMOB_TEST_UNITS_IOS)) {
      expect(id).toMatch(/^ca-app-pub-3940256099942544\/\d{10}$/);
      expect(Object.values(ADMOB_TEST_UNITS)).not.toContain(id);
    }
  });

  it('bloco real malformado ou ausente não vira pedido', async () => {
    const { ads, names } = setup({ units: { interstitial: 'ca-pub-123', rewarded: undefined } });
    await ads.preload('interstitial');
    await ads.preload('rewarded');
    expect(ads.isReady('interstitial')).toBe(false);
    expect(names()).toEqual(['initialize']);
  });

  it('com consentimento explícito e jogo adulto o pedido pode personalizar; revogou, volta a não personalizar', async () => {
    const consent = new FakeConsentProvider('personalized');
    const { ads, of } = setup({ policy: { nonPersonalized: false, childDirected: false }, consent });
    await ads.preload('interstitial');
    expect(of('prepareInterstitial')[0]?.options?.npa).toBe(false);
    consent.set('non-personalized');
    await ads.preload('rewarded');
    expect(of('prepareRewardVideoAd')[0]?.options?.npa).toBe(true);
  });
});

describe('AdMobProvider: intersticial', () => {
  it('carrega antes, mostra, espera fechar e cala o som enquanto passa', async () => {
    const sound: string[] = [];
    const { ads, emit, names } = setup({ onPause: () => sound.push('pause'), onResume: () => sound.push('resume') });
    expect(ads.isReady('interstitial')).toBe(false);
    await ads.preload('interstitial');
    expect(ads.isReady('interstitial')).toBe(true);
    let result: boolean | undefined;
    void ads.showInterstitial().then((r) => (result = r));
    await flush();
    expect(result).toBeUndefined();
    expect(sound).toEqual(['pause']);
    expect(ads.isReady('rewarded')).toBe(false);
    emit('interstitialAdDismissed');
    await flush();
    expect(result).toBe(true);
    expect(sound).toEqual(['pause', 'resume']);
    expect(ads.isReady('interstitial')).toBe(false);
    expect(names()).toEqual(['initialize', 'prepareInterstitial', 'showInterstitial']);
  });

  it('sem anúncio carregado não mostra nada', async () => {
    const { ads, names } = setup();
    expect(await ads.showInterstitial()).toBe(false);
    expect(names()).toEqual(['initialize']);
  });

  it('falha ao mostrar devolve false e não prende o jogo', async () => {
    const { ads } = setup({}, { showInterstitial: true });
    await ads.preload('interstitial');
    expect(await ads.showInterstitial()).toBe(false);
  });

  it('anúncio que nunca aparece: o jogo segue depois do prazo', async () => {
    vi.useFakeTimers();
    const fake = fakeBridge();
    const silent: AdMobBridge = { ...fake.bridge, showInterstitial: async () => {} };
    const ads = new AdMobProvider({ bridge: silent, units: UNITS });
    await ads.preload('interstitial');
    let result: boolean | undefined;
    void ads.showInterstitial().then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(8100);
    expect(result).toBe(false);
  });

  it('a rede não entregou: tenta de novo depois de um tempo, não a cada pergunta', async () => {
    const { ads, of, tick } = setup({}, { prepareInterstitial: true });
    await ads.preload('interstitial');
    expect(ads.isReady('interstitial')).toBe(false);
    expect(ads.isReady('interstitial')).toBe(false);
    await flush();
    expect(of('prepareInterstitial')).toHaveLength(1);
    tick(31_000);
    expect(ads.isReady('interstitial')).toBe(false);
    await flush();
    expect(of('prepareInterstitial')).toHaveLength(2);
  });

  it('anúncio carregado há muito tempo vence e é pedido de novo', async () => {
    const { ads, of, tick } = setup();
    await ads.preload('interstitial');
    tick(51 * 60_000);
    expect(ads.isReady('interstitial')).toBe(false);
    await flush();
    expect(of('prepareInterstitial')).toHaveLength(2);
    expect(ads.isReady('interstitial')).toBe(true);
  });
});

describe('AdMobProvider: premiado', () => {
  const play = async (events: string[], fail = {}) => {
    const { ads, emit } = setup({}, fail);
    await ads.preload('rewarded');
    let result: string | undefined;
    void ads.showRewarded().then((r) => (result = r));
    await flush();
    for (const e of events) emit(e);
    await flush();
    return result;
  };
  it('prêmio só com o vídeo até o fim', async () => {
    expect(await play(['onRewardedVideoAdReward', 'onRewardedVideoAdDismissed'])).toBe('earned');
  });
  it('fechar antes não dá prêmio', async () => {
    expect(await play(['onRewardedVideoAdDismissed'])).toBe('dismissed');
  });
  it('falha ao mostrar é "indisponível", nunca prêmio', async () => {
    expect(await play(['onRewardedVideoAdFailedToShow'])).toBe('unavailable');
    expect(await play([], { showRewardVideoAd: true })).toBe('unavailable');
  });
  it('sem vídeo carregado é "indisponível"', async () => {
    const { ads } = setup();
    expect(await ads.showRewarded()).toBe('unavailable');
  });
  it('como o plugin de verdade: fechar antes do fim rejeita a chamada e só depois avisa que fechou; é "dismissed"', async () => {
    const fake = fakeBridge();
    let rejectShow: (e: Error) => void = () => {};
    const real: AdMobBridge = {
      ...fake.bridge,
      showRewardVideoAd: () => {
        fake.emit('onRewardedVideoAdShowed');
        return new Promise((_, reject) => (rejectShow = reject));
      },
    };
    const ads = new AdMobProvider({ bridge: real, units: UNITS });
    await ads.preload('rewarded');
    let result: string | undefined;
    void ads.showRewarded().then((r) => (result = r));
    await flush();
    rejectShow(new Error('Rewarded ad dismissed before earning a reward.'));
    await flush();
    fake.emit('onRewardedVideoAdDismissed');
    await flush();
    expect(result).toBe('dismissed');
  });
  it('como o plugin de verdade: o prêmio responde a chamada antes de o vídeo fechar, e o resultado espera o fechar', async () => {
    const fake = fakeBridge();
    let resolveShow: (v: unknown) => void = () => {};
    const real: AdMobBridge = {
      ...fake.bridge,
      showRewardVideoAd: () => {
        fake.emit('onRewardedVideoAdShowed');
        return new Promise((resolve) => (resolveShow = resolve));
      },
    };
    const ads = new AdMobProvider({ bridge: real, units: UNITS });
    await ads.preload('rewarded');
    let result: string | undefined;
    void ads.showRewarded().then((r) => (result = r));
    await flush();
    fake.emit('onRewardedVideoAdReward');
    resolveShow({ type: 'Reward', amount: 1 });
    await flush();
    expect(result).toBeUndefined();
    fake.emit('onRewardedVideoAdDismissed');
    await flush();
    expect(result).toBe('earned');
  });
  it('o jogador sai do app no meio do vídeo e volta muito depois: o fim ainda vale (sem teto depois que começou)', async () => {
    vi.useFakeTimers();
    const { ads, emit } = setup();
    await ads.preload('rewarded');
    let result: string | undefined;
    void ads.showRewarded().then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(result).toBeUndefined();
    emit('onRewardedVideoAdReward');
    emit('onRewardedVideoAdDismissed');
    await vi.advanceTimersByTimeAsync(10);
    expect(result).toBe('earned');
  });
});

describe('AdMobProvider: início que falha tenta de novo', () => {
  it('abriu sem rede (o SDK não iniciou): depois de um tempo tenta de novo e passa a ter anúncio', async () => {
    let online = false;
    const fake = fakeBridge();
    const flaky: AdMobBridge = { ...fake.bridge, initialize: async (o) => (online ? fake.bridge.initialize(o) : Promise.reject(new Error('offline'))) };
    let now = 1_000_000;
    const ads = new AdMobProvider({ bridge: flaky, units: UNITS, now: () => now });
    await ads.preload('interstitial');
    expect(ads.isReady('interstitial')).toBe(false);
    online = true;
    now += 5_000;
    await ads.preload('interstitial');
    expect(fake.of('initialize')).toHaveLength(0);
    now += 31_000;
    await ads.preload('interstitial');
    expect(fake.of('initialize')).toHaveLength(1);
    expect(ads.isReady('interstitial')).toBe(true);
  });
  it('UMP que não liberou na abertura: tenta de novo e, liberado, pede anúncio', async () => {
    let info: UmpConsentInfo | null = null;
    const ump: UmpBridge = {
      requestConsentInfoUpdate: async () => info ?? Promise.reject(new Error('offline')),
      loadAndShowConsentFormIfRequired: async () => info ?? Promise.reject(new Error('offline')),
      showPrivacyOptionsForm: async () => info ?? Promise.reject(new Error('offline')),
    };
    const fake = fakeBridge();
    let now = 1_000_000;
    const ads = new AdMobProvider({ bridge: fake.bridge, units: UNITS, now: () => now, consent: new UmpConsentProvider(ump) });
    await ads.preload('rewarded');
    expect(fake.names()).toEqual([]);
    info = { consentStatus: 'notRequired', canRequestAds: true, privacyOptionsRequirementStatus: 'notRequired', purposeConsents: [], googleVendorConsent: false };
    now += 31_000;
    await ads.preload('rewarded');
    expect(fake.names()).toEqual(['initialize', 'prepareRewardVideoAd']);
  });
});

function bannerSlot(rect: Partial<DOMRect> = {}): HTMLElement {
  const slot = document.createElement('div');
  document.body.appendChild(slot);
  let current = { left: 20, top: 400, width: 320, height: 66, ...rect };
  slot.getBoundingClientRect = () => ({ ...current, x: current.left, y: current.top, right: current.left + current.width, bottom: current.top + current.height, toJSON: () => ({}) }) as DOMRect;
  (slot as unknown as { move(top: number): void }).move = (top: number) => void (current = { ...current, top });
  return slot;
}

describe('AdMobProvider: banner ancorado no espaço do jogo', () => {
  it('fica em cima do espaço reservado, com tamanho fixo e não personalizado', async () => {
    const { ads, of } = setup();
    expect(await ads.showBanner('home', bannerSlot())).toBe(true);
    expect(of('showBanner')[0]?.options).toEqual({ adId: UNITS.banner, npa: true, adSize: 'BANNER', position: 'TOP_CENTER', margin: 400 });
    ads.hideBanner('home');
    expect(of('removeBanner')).toHaveLength(1);
  });

  it('espaço pequeno, fora da tela ou sem espaço: não pede banner', async () => {
    const { ads, of } = setup();
    expect(await ads.showBanner('home')).toBe(false);
    expect(await ads.showBanner('home', bannerSlot({ width: 300 }))).toBe(false);
    expect(await ads.showBanner('home', bannerSlot({ height: 40 }))).toBe(false);
    expect(await ads.showBanner('home', bannerSlot({ top: 5000 }))).toBe(false);
    expect(await ads.showBanner('home', bannerSlot({ top: -10 }))).toBe(false);
    expect(of('showBanner')).toHaveLength(0);
  });

  it('a página rolou ou o espaço sumiu: o banner se esconde; voltou ao lugar, reaparece (sem novo pedido)', async () => {
    vi.useFakeTimers();
    const { ads, of } = setup();
    const slot = bannerSlot() as HTMLElement & { move(top: number): void };
    const shown = ads.showBanner('end', slot);
    await vi.advanceTimersByTimeAsync(10);
    expect(await shown).toBe(true);
    slot.move(250);
    await vi.advanceTimersByTimeAsync(350);
    expect(of('hideBanner')).toHaveLength(1);
    slot.move(400);
    window.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(10);
    expect(of('resumeBanner')).toHaveLength(1);
    slot.remove();
    await vi.advanceTimersByTimeAsync(350);
    expect(of('hideBanner')).toHaveLength(2);
    expect(of('showBanner')).toHaveLength(1);
    ads.hideBanner('end');
    await vi.advanceTimersByTimeAsync(1000);
    expect(of('hideBanner')).toHaveLength(2);
  });

  it('outra tela por cima do espaço (uma folha): o banner se esconde', async () => {
    vi.useFakeTimers();
    const { ads, of } = setup();
    const slot = bannerSlot();
    const sheet = document.createElement('div');
    let covered = false;
    (document as Document & { elementFromPoint: (x: number, y: number) => Element | null }).elementFromPoint = () => (covered ? sheet : slot);
    try {
      const shown = ads.showBanner('home', slot);
      await vi.advanceTimersByTimeAsync(10);
      expect(await shown).toBe(true);
      covered = true;
      await vi.advanceTimersByTimeAsync(350);
      expect(of('hideBanner')).toHaveLength(1);
      covered = false;
      await vi.advanceTimersByTimeAsync(350);
      expect(of('resumeBanner')).toHaveLength(1);
      ads.hideBanner('home');
    } finally {
      delete (document as unknown as { elementFromPoint?: unknown }).elementFromPoint;
    }
  });

  it('espaço ainda invisível à espera do anúncio (o ponto cai no pai dele) não conta como coberto', async () => {
    const { ads, of } = setup();
    const zone = document.createElement('div');
    document.body.appendChild(zone);
    const slot = bannerSlot();
    zone.appendChild(slot);
    (document as Document & { elementFromPoint: (x: number, y: number) => Element | null }).elementFromPoint = () => zone;
    try {
      expect(await ads.showBanner('home', slot)).toBe(true);
      expect(of('showBanner')).toHaveLength(1);
      ads.hideBanner('home');
    } finally {
      delete (document as unknown as { elementFromPoint?: unknown }).elementFromPoint;
    }
  });

  it('o jogador sai da tela com o banner ainda carregando: nada fica para trás', async () => {
    vi.useFakeTimers();
    const fake = fakeBridge();
    let loadBanner: () => void = () => {};
    const slow: AdMobBridge = { ...fake.bridge, showBanner: async (o) => void (fake.calls.push({ method: 'showBanner', options: o as never }), (loadBanner = () => fake.emit('bannerAdLoaded'))) };
    const ads = new AdMobProvider({ bridge: slow, units: UNITS });
    const shown = ads.showBanner('home', bannerSlot());
    await vi.advanceTimersByTimeAsync(10);
    ads.hideBanner('home');
    loadBanner();
    await vi.advanceTimersByTimeAsync(10);
    expect(await shown).toBe(false);
    expect(fake.of('removeBanner')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fake.of('hideBanner')).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('dois pedidos seguidos (o efeito do React roda duas vezes): só o último fica, com um vigia só', async () => {
    vi.useFakeTimers();
    const { ads, of } = setup();
    const slotA = bannerSlot();
    const slotB = bannerSlot({ top: 500 });
    const first = ads.showBanner('home', slotA);
    const second = ads.showBanner('home', slotB);
    await vi.advanceTimersByTimeAsync(20);
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(of('showBanner').at(-1)?.options?.margin).toBe(500);
    ads.hideBanner('home');
    await vi.advanceTimersByTimeAsync(1000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('trocar de tela (fim para início): o banner antigo sai antes de o novo ser pedido', async () => {
    const { ads, names } = setup();
    expect(await ads.showBanner('end', bannerSlot())).toBe(true);
    ads.hideBanner('end');
    expect(await ads.showBanner('home', bannerSlot({ top: 300 }))).toBe(true);
    expect(names().filter((n) => n.endsWith('Banner'))).toEqual(['showBanner', 'removeBanner', 'showBanner']);
    ads.hideBanner('home');
  });

  it('a renovação do banner falhou depois de carregado: para de vigiar o espaço', async () => {
    vi.useFakeTimers();
    const { ads, emit, of } = setup();
    const shown = ads.showBanner('home', bannerSlot());
    await vi.advanceTimersByTimeAsync(10);
    expect(await shown).toBe(true);
    emit('bannerAdFailedToLoad');
    await vi.advanceTimersByTimeAsync(1000);
    expect(of('removeBanner')).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a rede não entregou o banner: devolve false e tira o que sobrou', async () => {
    const { ads, of } = setup({}, { resumeBanner: true });
    expect(await ads.showBanner('home', bannerSlot())).toBe(false);
    expect(of('removeBanner')).toHaveLength(1);
  });
});

describe('app open: o provider carrega e mostra; a regra é do AdsController', () => {
  const HOUR = 3600;
  function game(patch = {}, bridgeFail = {}) {
    let now = new Date(2026, 10, 20, 12).getTime();
    const fake = fakeBridge(bridgeFail);
    const ads = new AdMobProvider({ bridge: fake.bridge, units: UNITS, now: () => now });
    const decisions: string[] = [];
    const state = { ...newPlayerAdState(now - 30 * 24 * HOUR * 1000), day: dayKey(now), ...patch };
    const ctl = new AdsController(ads, { ...AD_DEFAULTS, appOpenWaitSec: 0 }, state, { now: () => now, onDecision: (d) => decisions.push(`${d.format}:${d.outcome}${d.block ? `:${d.block}` : ''}`) });
    return { ...fake, ads, ctl, decisions, tick: (ms: number) => (now += ms) };
  }

  it('volta depois de 4 horas com anúncio carregado: mostra, carimba e não repete no mesmo dia', async () => {
    const { ads, ctl, decisions, of, closeAppOpen } = game();
    await ads.appOpen.preload();
    expect(ads.appOpen.isReady()).toBe(true);
    const showing = ctl.appOpenOnReturn(5 * HOUR);
    await flush();
    expect(ctl.adShowing).toBe(true);
    closeAppOpen();
    expect(await showing).toBe(true);
    expect(ctl.adShowing).toBe(false);
    expect(of('showAppOpen')).toHaveLength(1);
    expect(ctl.snapshot.appOpensToday).toBe(1);
    await ads.appOpen.preload();
    expect(await ctl.appOpenOnReturn(5 * HOUR)).toBe(false);
    expect(decisions).toEqual(['app_open:shown', 'app_open:blocked:day-cap']);
    expect(of('showAppOpen')).toHaveLength(1);
  });

  it('volta curta ou primeira abertura: nem pede nem registra', async () => {
    const { ctl, decisions, names } = game();
    expect(await ctl.appOpenOnReturn(600)).toBe(false);
    expect(await ctl.appOpenOnReturn(null)).toBe(false);
    expect(decisions).toEqual([]);
    expect(names()).toEqual([]);
  });

  it('a regra deixa mas o anúncio não carregou a tempo: segue sem ele e registra "not-ready"', async () => {
    const { ctl, decisions } = game({}, { loadAppOpen: true });
    expect(await ctl.appOpenOnReturn(5 * HOUR)).toBe(false);
    expect(decisions).toEqual(['app_open:blocked:not-ready']);
    expect(ctl.snapshot.appOpensToday).toBe(0);
  });

  it('quem pagou e quem está no primeiro dia nunca vê', async () => {
    const payer = game({ removeAds: true });
    expect(await payer.ctl.appOpenOnReturn(5 * HOUR)).toBe(false);
    expect(payer.decisions).toEqual(['app_open:blocked:payer']);
    expect(payer.names()).toEqual([]);
  });

  it('volta curta de quem pagou ou está no primeiro dia também não registra nada', async () => {
    const payer = game({ removeAds: true });
    expect(await payer.ctl.appOpenOnReturn(30)).toBe(false);
    expect(await payer.ctl.appOpenOnReturn(null)).toBe(false);
    expect(payer.decisions).toEqual([]);
  });

  it('com um intersticial na tela, a volta não abre app open por cima', async () => {
    const { ads, ctl, decisions, of, emit } = game({ gamesPlayed: 10, lastGameSec: 120 });
    await ads.preload('interstitial');
    await ads.appOpen.preload();
    const interstitial = ctl.betweenGames();
    await flush();
    expect(ctl.adShowing).toBe(true);
    expect(await ctl.appOpenOnReturn(5 * HOUR)).toBe(false);
    expect(of('showAppOpen')).toHaveLength(0);
    emit('interstitialAdDismissed');
    expect(await interstitial).toBe(true);
    expect(decisions).toEqual(['interstitial:shown']);
    expect(ctl.snapshot.appOpensToday).toBe(0);
  });

  it('fornecedor sem app open (web): nada acontece', async () => {
    const { FakeAdProvider } = await import('./fake.ts');
    const decisions: unknown[] = [];
    const ctl = new AdsController(new FakeAdProvider(), AD_DEFAULTS, newPlayerAdState(0), { onDecision: (d) => decisions.push(d) });
    expect(await ctl.appOpenOnReturn(5 * HOUR)).toBe(false);
    expect(decisions).toEqual([]);
  });
});

describe('UMP (consentimento no app)', () => {
  const plugin = (info: CapacitorUmpInfo, formInfo: CapacitorUmpInfo = info) => {
    const calls: string[] = [];
    const p: CapacitorUmpPlugin = {
      requestConsentInfo: async (o) => (calls.push(`info:${String(o?.tagForUnderAgeOfConsent)}`), info),
      showConsentForm: async () => (calls.push('form'), formInfo),
      showPrivacyOptionsForm: async () => void calls.push('options'),
    };
    return { p, calls };
  };

  it('antes de ler é "unknown" e não libera anúncio; depois de ler libera, sempre não personalizado', async () => {
    const { p, calls } = plugin({ status: 'NOT_REQUIRED', canRequestAds: true, privacyOptionsRequirementStatus: 'NOT_REQUIRED' });
    const consent = new UmpConsentProvider(capacitorUmpBridge(p));
    expect(consent.state()).toBe('unknown');
    expect(consent.canRequestAds()).toBe(false);
    expect(await consent.init()).toBe('non-personalized');
    expect(consent.canRequestAds()).toBe(true);
    expect(consent.privacyOptionsAvailable()).toBe(false);
    expect(calls).toEqual(['info:true']);
  });

  it('idade desconhecida manda a tag de menor de idade; adulto conhecido, não', async () => {
    const { p, calls } = plugin({ status: 'NOT_REQUIRED', canRequestAds: true });
    await new UmpConsentProvider(capacitorUmpBridge(p)).init();
    await new UmpConsentProvider(capacitorUmpBridge(p), { underAgeOfConsent: false }).init();
    await new UmpConsentProvider(capacitorUmpBridge(p), { underAgeOfConsent: () => true }).init();
    expect(calls).toEqual(['info:true', 'info:false', 'info:true']);
  });

  it('formulário exigido: request abre, e a resposta (aceitar ou recusar) libera pedir anúncio', async () => {
    const { p, calls } = plugin({ status: 'REQUIRED', canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' }, { status: 'OBTAINED', canRequestAds: true, privacyOptionsRequirementStatus: 'REQUIRED' });
    const consent = new UmpConsentProvider(capacitorUmpBridge(p));
    await consent.init();
    expect(consent.canRequestAds()).toBe(false);
    expect(await consent.request()).toBe('non-personalized');
    expect(consent.canRequestAds()).toBe(true);
    expect(consent.privacyOptionsAvailable()).toBe(true);
    expect(await consent.showPrivacyOptions()).toBe(true);
    expect(calls).toEqual(['info:true', 'form', 'options', 'info:true']);
  });

  it('só é "personalized" com os propósitos 1, 3 e 4 e o fornecedor Google, e avisa a mudança', async () => {
    const base: UmpConsentInfo = { consentStatus: 'obtained', canRequestAds: true, privacyOptionsRequirementStatus: 'required', purposeConsents: [1, 3, 4], googleVendorConsent: true };
    let next = base;
    const bridge: UmpBridge = { requestConsentInfoUpdate: async () => next, loadAndShowConsentFormIfRequired: async () => next, showPrivacyOptionsForm: async () => next };
    const consent = new UmpConsentProvider(bridge);
    const seen: string[] = [];
    consent.subscribe((s) => seen.push(s));
    expect(await consent.init()).toBe('personalized');
    next = { ...base, purposeConsents: [1, 3] };
    expect(await consent.request()).toBe('non-personalized');
    next = { ...base, googleVendorConsent: false };
    await consent.showPrivacyOptions();
    expect(consent.state()).toBe('non-personalized');
    expect(seen).toEqual(['personalized', 'non-personalized']);
  });

  it('UMP lento ou fora do ar: o estado fica como estava e nada trava', async () => {
    vi.useFakeTimers();
    const never: UmpBridge = { requestConsentInfoUpdate: () => new Promise(() => {}), loadAndShowConsentFormIfRequired: () => Promise.reject(new Error('x')), showPrivacyOptionsForm: () => Promise.reject(new Error('x')) };
    const consent = new UmpConsentProvider(never, { initTimeoutMs: 1000 });
    const started = consent.init();
    await vi.advanceTimersByTimeAsync(1100);
    expect(await started).toBe('unknown');
    expect(await consent.request()).toBe('unknown');
    expect(await consent.showPrivacyOptions()).toBe(false);
    expect(consent.canRequestAds()).toBe(false);
  });
});

describe('adMobFromEnv e a ponte da casca', () => {
  const scope = (plugin: unknown, native = true, platform = 'android') => ({ Capacitor: { isNativePlatform: () => native, getPlatform: () => platform, Plugins: { AdMob: plugin } } });
  const fullPlugin = () => ({ ...fakeBridge().bridge, requestConsentInfo: async () => ({ status: 'NOT_REQUIRED', canRequestAds: true }), showConsentForm: async () => ({ status: 'NOT_REQUIRED', canRequestAds: true }), showPrivacyOptionsForm: async () => {} });

  it('fora da casca, ou com o plugin incompleto, não há AdMob', () => {
    expect(adMobBridgeOf({})).toBeNull();
    expect(adMobBridgeOf(scope(fullPlugin(), false))).toBeNull();
    expect(adMobBridgeOf(scope({ initialize: async () => {} }))).toBeNull();
    expect(adMobFromEnv({ VITE_ADS_TEST: '1' }, { scope: {} })).toBeNull();
  });

  it('na casca com VITE_ADS_TEST=1: blocos de teste e UMP juntos', async () => {
    const plugin = fullPlugin();
    const made = adMobFromEnv({ VITE_ADS_TEST: '1', VITE_ADMOB_INTERSTITIAL: UNITS.interstitial }, { scope: scope(plugin) });
    expect(made?.ads.id).toBe('admob');
    expect(made?.consent.id).toBe('ump');
    await made?.ads.preload('interstitial');
    expect(made?.ads.isReady('interstitial')).toBe(true);
  });

  it('a plataforma da casca escolhe os blocos de teste', async () => {
    const pedido = async (platform: string) => {
      const fake = fakeBridge();
      const plugin = { ...fullPlugin(), ...fake.bridge };
      const made = adMobFromEnv({ VITE_ADS_TEST: '1' }, { scope: scope(plugin, true, platform) });
      await made?.ads.preload('interstitial');
      return fake.calls.find((c) => c.method === 'prepareInterstitial')?.options?.adId;
    };
    expect(await pedido('ios')).toBe(ADMOB_TEST_UNITS_IOS.interstitial);
    expect(await pedido('android')).toBe(ADMOB_TEST_UNITS.interstitial);
  });

  it('sem modo de teste e sem nenhum bloco real: nenhum anúncio', () => {
    expect(adMobFromEnv({}, { scope: scope(fullPlugin()) })).toBeNull();
    expect(adMobFromEnv({ VITE_ADMOB_INTERSTITIAL: 'ca-pub-1234567890' }, { scope: scope(fullPlugin()) })).toBeNull();
    expect(adMobFromEnv({ VITE_ADMOB_INTERSTITIAL: UNITS.interstitial }, { scope: scope(fullPlugin()) })?.ads.id).toBe('admob');
  });
});
