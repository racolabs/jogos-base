/**
 * Consentimento no app (Android e iOS): UMP (User Messaging Platform) do Google, atrás de `ConsentProvider`.
 *
 * O UMP é um SDK nativo. A casca (`shell/`) o traz no plugin de AdMob do Capacitor; aqui ele aparece só pela
 * interface `UmpBridge`, e `capacitorUmpBridge` adapta o plugin a ela. O jogo não muda: troca-se a implementação.
 *
 * Mapa UMP -> ConsentProvider:
 * - init()                    -> requestConsentInfoUpdate (com tagForUnderAgeOfConsent enquanto a idade for desconhecida)
 *                                e leitura do consentStatus e dos consentimentos. Com limite de tempo.
 * - request()                 -> loadAndShowConsentFormIfRequired (só abre se a lei pede; 1ª camada com
 *                                "Consentir" e "Não consentir" no mesmo peso, configurada no painel do AdMob).
 * - privacyOptionsAvailable() -> privacyOptionsRequirementStatus === 'required'
 * - showPrivacyOptions()      -> showPrivacyOptionsForm
 * - state()                   -> 'personalized' só se os propósitos 1, 3 e 4 e o fornecedor Google estiverem
 *                                consentidos (mesma regra de consent-google.ts); 'non-personalized' para qualquer
 *                                outra situação já lida; 'unknown' antes da primeira leitura.
 * - subscribe()               -> a cada retorno de init()/request()/showPrivacyOptions().
 * Pedido de anúncio só sai depois de `canRequestAds` ser true (o AdMobProvider confere).
 */
import { ConsentListeners, type ConsentListener, type ConsentProvider, type ConsentState } from './consent.ts';
import { PERSONALIZATION_PURPOSES } from './consent-google.ts';

export type UmpConsentStatus = 'unknown' | 'required' | 'notRequired' | 'obtained';
export type UmpPrivacyOptionsStatus = 'unknown' | 'required' | 'notRequired';

export interface UmpConsentInfo {
  consentStatus: UmpConsentStatus;
  canRequestAds: boolean;
  privacyOptionsRequirementStatus: UmpPrivacyOptionsStatus;
  /** Propósitos TCF com consentimento (ex.: [1, 3, 4]), lidos da string guardada pelo UMP. */
  purposeConsents: readonly number[];
  /** Consentimento do fornecedor Google (id 755 na lista TCF). */
  googleVendorConsent: boolean;
}

/** O que o UMP precisa expor para a base. */
export interface UmpBridge {
  requestConsentInfoUpdate(opts: { tagForUnderAgeOfConsent: boolean }): Promise<UmpConsentInfo>;
  loadAndShowConsentFormIfRequired(): Promise<UmpConsentInfo>;
  showPrivacyOptionsForm(): Promise<UmpConsentInfo>;
}

/** O que a base usa da parte de consentimento do plugin de AdMob do Capacitor (`Capacitor.Plugins.AdMob`). */
export interface CapacitorUmpPlugin {
  requestConsentInfo(opts?: { tagForUnderAgeOfConsent?: boolean }): Promise<CapacitorUmpInfo>;
  showConsentForm(): Promise<CapacitorUmpInfo>;
  showPrivacyOptionsForm(): Promise<void>;
}

export interface CapacitorUmpInfo {
  status?: string;
  canRequestAds?: boolean;
  privacyOptionsRequirementStatus?: string;
}

const STATUS: Record<string, UmpConsentStatus> = { REQUIRED: 'required', NOT_REQUIRED: 'notRequired', OBTAINED: 'obtained', UNKNOWN: 'unknown' };
const OPTIONS: Record<string, UmpPrivacyOptionsStatus> = { REQUIRED: 'required', NOT_REQUIRED: 'notRequired', UNKNOWN: 'unknown' };

/**
 * Adapta o plugin de AdMob do Capacitor ao `UmpBridge`.
 * O plugin não expõe os propósitos TCF nem o consentimento do fornecedor, então eles saem vazios: no app o estado
 * nunca chega a `personalized`, e todo anúncio sai não personalizado. É o lado seguro; para personalizar no app
 * será preciso ler a string TCF que o UMP guarda no aparelho.
 */
export function capacitorUmpBridge(plugin: CapacitorUmpPlugin): UmpBridge {
  let underAge = true;
  const info = (raw: CapacitorUmpInfo | undefined): UmpConsentInfo => ({
    consentStatus: STATUS[String(raw?.status)] ?? 'unknown',
    canRequestAds: raw?.canRequestAds === true,
    privacyOptionsRequirementStatus: OPTIONS[String(raw?.privacyOptionsRequirementStatus)] ?? 'unknown',
    purposeConsents: [],
    googleVendorConsent: false,
  });
  return {
    async requestConsentInfoUpdate(opts) {
      underAge = opts.tagForUnderAgeOfConsent;
      return info(await plugin.requestConsentInfo({ tagForUnderAgeOfConsent: underAge }));
    },
    async loadAndShowConsentFormIfRequired() {
      return info(await plugin.showConsentForm());
    },
    async showPrivacyOptionsForm() {
      await plugin.showPrivacyOptionsForm();
      // O formulário não devolve o estado: lê de novo.
      return info(await plugin.requestConsentInfo({ tagForUnderAgeOfConsent: underAge }));
    },
  };
}

export interface UmpConsentOptions {
  /**
   * A idade do jogador é desconhecida ou ele é menor? Padrão: true (tag de menor de idade enquanto não se sabe).
   * Só passe false quando o jogo souber que o jogador é adulto.
   */
  underAgeOfConsent?: boolean | (() => boolean);
  /** Teto da leitura inicial. Padrão: 5 s. */
  initTimeoutMs?: number;
  /** Teto de espera do formulário (o jogo não espera por ele para jogar). Padrão: 5 min. */
  requestTimeoutMs?: number;
}

const timeout = <T>(work: Promise<T>, ms: number): Promise<T | null> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then(
      (v) => (clearTimeout(timer), resolve(v)),
      () => (clearTimeout(timer), resolve(null)),
    );
  });

/** UMP atrás de `ConsentProvider`. Qualquer falha do UMP deixa o estado como estava: nada trava e nada personaliza. */
export class UmpConsentProvider implements ConsentProvider {
  readonly id = 'ump';
  private info: UmpConsentInfo | null = null;
  private readonly listeners = new ConsentListeners();
  private readonly initTimeoutMs: number;
  private readonly requestTimeoutMs: number;

  constructor(
    private readonly bridge: UmpBridge,
    private readonly opts: UmpConsentOptions = {},
  ) {
    this.initTimeoutMs = opts.initTimeoutMs ?? 5000;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 5 * 60_000;
  }

  state(): ConsentState {
    const i = this.info;
    if (!i) return 'unknown';
    const purposes = PERSONALIZATION_PURPOSES.every((p) => i.purposeConsents.includes(p));
    return i.consentStatus === 'obtained' && purposes && i.googleVendorConsent ? 'personalized' : 'non-personalized';
  }

  /** O UMP liberou pedir anúncio (consentimento dado, recusado ou não exigido). false antes da primeira leitura. */
  canRequestAds(): boolean {
    return this.info?.canRequestAds === true;
  }

  async init(): Promise<ConsentState> {
    const under = typeof this.opts.underAgeOfConsent === 'function' ? this.opts.underAgeOfConsent() : (this.opts.underAgeOfConsent ?? true);
    return this.apply(await timeout(Promise.resolve().then(() => this.bridge.requestConsentInfoUpdate({ tagForUnderAgeOfConsent: under })), this.initTimeoutMs));
  }

  async request(): Promise<ConsentState> {
    return this.apply(await timeout(Promise.resolve().then(() => this.bridge.loadAndShowConsentFormIfRequired()), this.requestTimeoutMs));
  }

  privacyOptionsAvailable(): boolean {
    return this.info?.privacyOptionsRequirementStatus === 'required';
  }

  async showPrivacyOptions(): Promise<boolean> {
    if (!this.privacyOptionsAvailable()) return false;
    const next = await timeout(Promise.resolve().then(() => this.bridge.showPrivacyOptionsForm()), this.requestTimeoutMs);
    if (!next) return false;
    this.apply(next);
    return true;
  }

  subscribe(listener: ConsentListener): () => void {
    return this.listeners.add(listener);
  }

  private apply(next: UmpConsentInfo | null): ConsentState {
    if (!next) return this.state();
    const before = this.state();
    this.info = next;
    const after = this.state();
    if (after !== before) this.listeners.emit(after);
    return after;
  }
}
