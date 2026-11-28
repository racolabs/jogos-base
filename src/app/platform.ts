/**
 * Onde o jogo está rodando: no navegador ou dentro da casca Capacitor (Android hoje, iOS depois).
 * A casca cria `window.Capacitor` antes de a página carregar, com os plugins nativos já prontos em
 * `Capacitor.Plugins`. A base lê esse global por estas interfaces: o jogo não instala nenhum pacote do
 * Capacitor, e os testes passam um objeto falso.
 */
export type AppPlatform = 'web' | 'android' | 'ios';

export interface CapacitorListenerHandle {
  remove(): void | Promise<void>;
}

/** O que a base usa do plugin App do Capacitor (@capacitor/app, instalado na casca). */
export interface CapacitorAppPlugin {
  addListener(event: 'appStateChange', listener: (state: { isActive: boolean }) => void): CapacitorListenerHandle | Promise<CapacitorListenerHandle>;
  getInfo?(): Promise<{ id?: string; name?: string; version?: string; build?: string }>;
}

/** O que a base usa do global `Capacitor`. */
export interface CapacitorGlobal {
  getPlatform?(): string;
  isNativePlatform?(): boolean;
  Plugins?: { App?: CapacitorAppPlugin };
}

/** Plataforma, pacote e versão do app. Nada disto identifica o jogador nem o aparelho. */
export interface AppInfo {
  platform: AppPlatform;
  /** Só na casca: pacote (applicationId / bundle id), versão e número do build. */
  id?: string;
  version?: string;
  build?: string;
}

/** O global da casca, ou null no navegador. */
export function capacitorOf(scope: unknown = globalThis): CapacitorGlobal | null {
  const cap = (scope as { Capacitor?: CapacitorGlobal } | null | undefined)?.Capacitor;
  if (!cap || typeof cap !== 'object') return null;
  try {
    return cap.isNativePlatform?.() === true ? cap : null;
  } catch {
    return null;
  }
}

export function platformOf(cap: CapacitorGlobal | null = capacitorOf()): AppPlatform {
  if (!cap) return 'web';
  let name = '';
  try {
    name = cap.getPlatform?.() ?? '';
  } catch {
    name = '';
  }
  return name === 'ios' ? 'ios' : name === 'android' ? 'android' : 'web';
}

const clean = (v: unknown): string | undefined => (typeof v === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(v) ? v : undefined);

/** Lê plataforma e versão do app. Nunca rejeita: no navegador, ou se o plugin falhar, devolve só a plataforma. */
export async function loadAppInfo(cap: CapacitorGlobal | null = capacitorOf()): Promise<AppInfo> {
  const info: AppInfo = { platform: platformOf(cap) };
  const getInfo = cap?.Plugins?.App?.getInfo;
  if (info.platform === 'web' || !getInfo) return info;
  try {
    const raw = await getInfo.call(cap?.Plugins?.App);
    const id = clean(raw?.id);
    const version = clean(raw?.version);
    const build = clean(raw?.build);
    if (id) info.id = id;
    if (version) info.version = version;
    if (build) info.build = build;
  } catch {
    /* sem versão: a plataforma já basta */
  }
  return info;
}
