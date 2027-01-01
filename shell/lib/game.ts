/**
 * As regras da casca que não dependem de disco nem de Capacitor: a tabela dos jogos e tudo o que se gera
 * a partir de uma linha dela. O build.ts só lê, grava e chama as ferramentas.
 */

export interface ShellGame {
  /** Id do jogo no estúdio (dobra, paciencia...). */
  id: string;
  /** Pasta irmã do jogos-base com o repositório do jogo. */
  repo: string;
  /** applicationId no Android e bundle id no iOS. Não muda depois da primeira publicação. */
  appId: string;
  /** Nome embaixo do ícone. */
  nome: string;
  /** Fundo do jogo no tema claro (#RRGGBB): janela e abertura, antes de a página desenhar. */
  cor: string;
  /** O mesmo fundo com o aparelho no tema escuro. */
  corEscura: string;
  /** PNG quadrado e sangrado dentro do dist. */
  icone: string;
  /** Fundo do ícone (#RRGGBB). */
  corDoIcone: string;
  orientacao: 'portrait' | 'any';
  /** false: o jogo não tem anúncio, e o SDK do AdMob nem entra no pacote. */
  anuncios: boolean;
  /** O mesmo no app iOS. Padrão: o de 'anuncios'. false enquanto o jogo não tiver app de iOS no AdMob. */
  anunciosIos: boolean;
  /** Plugins do Capacitor que só este jogo leva, além dos comuns. */
  plugins: string[];
}

/** Plugins opcionais que a tabela pode pedir. O haptics também traz a permissão de vibrar (navigator.vibrate). */
export const OPTIONAL_PLUGINS: readonly string[] = ['@capacitor/share', '@capacitor/haptics'];

const HEX = /^#[0-9A-Fa-f]{6}$/;
const ID = /^[a-z][a-z0-9-]{1,30}$/;
/** Nome de pacote Java: segmentos minúsculos separados por ponto, pelo menos dois. */
const APP_ID = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const ICON = /^[A-Za-z0-9._-]+\.png$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Lê a tabela (o JSON de games.json já convertido). Lança com o motivo no primeiro erro. */
export function parseGames(raw: unknown): ShellGame[] {
  if (!isObject(raw) || !Array.isArray(raw.jogos)) throw new Error('games.json: falta a lista "jogos".');
  const games: ShellGame[] = [];
  for (const row of raw.jogos as unknown[]) {
    if (!isObject(row)) throw new Error('games.json: cada jogo é um objeto.');
    const where = `games.json, jogo '${typeof row.id === 'string' ? row.id : '?'}'`;
    const text = (key: string, re: RegExp, hint: string): string => {
      const value = row[key];
      if (typeof value !== 'string' || !re.test(value)) throw new Error(`${where}: '${key}' ${hint}.`);
      return value;
    };
    const nome = row.nome;
    if (typeof nome !== 'string' || nome.trim() === '' || nome.length > 30) throw new Error(`${where}: 'nome' tem de 1 a 30 caracteres.`);
    if (row.orientacao !== 'portrait' && row.orientacao !== 'any') throw new Error(`${where}: 'orientacao' é portrait ou any.`);
    const anuncios = row.anuncios ?? true;
    if (typeof anuncios !== 'boolean') throw new Error(`${where}: 'anuncios' é true ou false.`);
    const anunciosIos = row.anunciosIos ?? anuncios;
    if (typeof anunciosIos !== 'boolean') throw new Error(`${where}: 'anunciosIos' é true ou false.`);
    if (anunciosIos && !anuncios) throw new Error(`${where}: 'anunciosIos' não liga anúncio num jogo com 'anuncios' false.`);
    const plugins = row.plugins ?? [];
    if (!Array.isArray(plugins) || !plugins.every((p): p is string => OPTIONAL_PLUGINS.includes(p as string))) throw new Error(`${where}: 'plugins' só aceita ${OPTIONAL_PLUGINS.join(', ')}.`);
    games.push({
      id: text('id', ID, 'usa letras minúsculas, números e hífen'),
      repo: text('repo', ID, 'é o nome da pasta do repositório do jogo'),
      appId: text('appId', APP_ID, 'é um nome de pacote (ex.: app.racolabs.dobra)'),
      nome: nome.trim(),
      cor: text('cor', HEX, 'deve ser #RRGGBB'),
      corEscura: text('corEscura', HEX, 'deve ser #RRGGBB'),
      icone: text('icone', ICON, 'é um PNG na raiz do dist'),
      corDoIcone: text('corDoIcone', HEX, 'deve ser #RRGGBB'),
      orientacao: row.orientacao,
      anuncios,
      anunciosIos,
      plugins,
    });
  }
  for (const key of ['id', 'appId'] as const) {
    const seen = new Set<string>();
    for (const g of games) {
      if (seen.has(g[key])) throw new Error(`games.json: '${key}' repetido (${g[key]}).`);
      seen.add(g[key]);
    }
  }
  return games;
}

export function findGame(games: readonly ShellGame[], id: string): ShellGame {
  const game = games.find((g) => g.id === id);
  if (!game) throw new Error(`Jogo '${id}' fora da tabela games.json (use: ${games.map((g) => g.id).join(', ')}).`);
  return game;
}

/**
 * versionCode a partir da versão do jogo (package.json): 1.2.3 vira 10203. A Play exige que ele só suba;
 * quando a casca mudar sem o jogo mudar, passe --version-code no build.
 */
export function versionCodeOf(version: string): number {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) throw new Error(`Versão '${version}' fora do formato X.Y.Z.`);
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (minor > 99 || patch > 99) throw new Error(`Versão '${version}': Y e Z vão até 99.`);
  const code = major * 10000 + minor * 100 + patch;
  if (code < 1) throw new Error(`Versão '${version}' daria versionCode 0.`);
  return code;
}

/** Sufixo do user agent (o Capacitor põe o espaço antes): o contrato com o jogos-base para saber que roda na casca (como o RacoLabsWindows/1). */
export const USER_AGENT_SUFFIX = 'RacoLabsAndroid/1';

/** capacitor.config.json do jogo da vez. Sem servidor remoto: o jogo sai de dentro do pacote (https://localhost). */
export function capacitorConfig(game: ShellGame): Record<string, unknown> {
  return {
    appId: game.appId,
    appName: game.nome,
    webDir: 'www',
    android: {
      appendUserAgent: USER_AGENT_SUFFIX,
      allowMixedContent: false,
      // Lista fechada: um plugin que só um jogo usa não entra no pacote dos outros.
      includePlugins: ['@capacitor/app', ...(game.anuncios ? ['@capacitor-community/admob'] : []), ...game.plugins],
    },
    ios: { appendUserAgent: IOS_USER_AGENT_SUFFIX, includePlugins: [...IOS_PLUGINS, ...(game.anunciosIos ? ['@capacitor-community/admob'] : []), ...game.plugins] },
  };
}

// --- iOS -------------------------------------------------------------------------------------------

/** O que a casca iOS acrescenta ao user agent (como RacoLabsAndroid/1 e RacoLabsWindows/1). */
export const IOS_USER_AGENT_SUFFIX = 'RacoLabsIOS/1';
/** Plugins que entram no app iOS de todos os jogos (os da tabela somam, e o de AdMob entra quando há 'anunciosIos'). */
export const IOS_PLUGINS = ['@capacitor/app'] as const;
/** Time da Apple (Team ID): 10 letras maiúsculas ou dígitos. */
const TEAM = /^[A-Z0-9]{10}$/;

/**
 * ios/App/game.xcconfig: bundle id, nome, versão e time do jogo da vez. O CFBundleVersion é o build (inteiro,
 * só cresce na App Store Connect para a mesma versão). Só iPhone (TARGETED_DEVICE_FAMILY 1).
 */
export function gameXcconfig(game: ShellGame, version: { name: string; build: number }, team: string): string {
  if (!TEAM.test(team)) throw new Error(`Time da Apple '${team}' inválido (10 letras maiúsculas ou dígitos).`);
  if (!Number.isInteger(version.build) || version.build < 1) throw new Error(`Build ${version.build} inválido: inteiro a partir de 1.`);
  if (/[\n"$]/.test(game.nome)) throw new Error(`'${game.id}': o nome não pode ter aspas, \\ ou $ no xcconfig.`);
  return [
    `// Gerado por shell/build-ios.ts para '${game.id}'. Não edite: mude shell/games.json.`,
    `PRODUCT_BUNDLE_IDENTIFIER = ${game.appId}`,
    `RL_APP_NAME = ${game.nome}`,
    `MARKETING_VERSION = ${version.name}`,
    `CURRENT_PROJECT_VERSION = ${version.build}`,
    `DEVELOPMENT_TEAM = ${team}`,
    'TARGETED_DEVICE_FAMILY = 1',
    'CAPACITOR_DEBUG[config=Debug] = true',
    'CAPACITOR_DEBUG[config=Release] = false',
    '',
  ].join('\n');
}

/** Info.plist do jogo da vez, a partir do Info.plist da casca (retrato): com orientacao 'any', gira para os dois lados. */
export function infoPlistFor(game: ShellGame, plist: string): string {
  const portrait = '\t\t<string>UIInterfaceOrientationPortrait</string>\n';
  if (plist.split(portrait).length !== 2) throw new Error('Info.plist da casca sem a orientação de retrato esperada.');
  if (game.orientacao === 'portrait') return plist;
  return plist.replace(portrait, `${portrait}\t\t<string>UIInterfaceOrientationLandscapeLeft</string>\n\t\t<string>UIInterfaceOrientationLandscapeRight</string>\n`);
}

const srgb = (hex: string): Record<string, string> => ({
  red: `0x${hex.slice(1, 3).toUpperCase()}`,
  green: `0x${hex.slice(3, 5).toUpperCase()}`,
  blue: `0x${hex.slice(5, 7).toUpperCase()}`,
  alpha: '1.000',
});

/** Assets.xcassets/RLBackground.colorset/Contents.json: o fundo do jogo nos temas claro e escuro. */
export function backgroundColorset(game: ShellGame): string {
  const color = (hex: string) => ({ 'color-space': 'srgb', components: srgb(hex) });
  return `${JSON.stringify(
    {
      colors: [
        { idiom: 'universal', color: color(game.cor) },
        { idiom: 'universal', appearances: [{ appearance: 'luminosity', value: 'dark' }], color: color(game.corEscura) },
      ],
      info: { author: 'xcode', version: 1 },
    },
    null,
    2,
  )}\n`;
}

/** Nome do PNG de 1024 px do ícone dentro de AppIcon.appiconset. */
export const IOS_ICON_FILE = 'AppIcon-1024.png';

/** Assets.xcassets/AppIcon.appiconset/Contents.json: um PNG de 1024 px, sem transparência (a App Store recusa alfa). */
export function appIconContents(): string {
  return `${JSON.stringify({ images: [{ filename: IOS_ICON_FILE, idiom: 'universal', platform: 'ios', size: '1024x1024' }], info: { author: 'xcode', version: 1 } }, null, 2)}\n`;
}

const xml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '\\"').replace(/'/g, "\\'");

/** app/src/game/res/values-night/game.xml: o fundo com o aparelho no tema escuro. */
export function gameNightResourcesXml(game: ShellGame): string {
  return [
    "<?xml version='1.0' encoding='utf-8'?>",
    `<!-- Gerado por shell/build.ts para '${game.id}'. Não edite: mude shell/games.json. -->`,
    '<resources>',
    `    <color name="rl_bg">${game.corEscura}</color>`,
    '</resources>',
    '',
  ].join('\n');
}

/** app/src/game/res/values/game.xml: os textos e as cores que o manifesto e os temas esperam. */
export function gameResourcesXml(game: ShellGame): string {
  return [
    "<?xml version='1.0' encoding='utf-8'?>",
    `<!-- Gerado por shell/build.ts para '${game.id}'. Não edite: mude shell/games.json. -->`,
    '<resources>',
    `    <string name="app_name">${xml(game.nome)}</string>`,
    `    <string name="title_activity_main">${xml(game.nome)}</string>`,
    `    <string name="package_name">${game.appId}</string>`,
    `    <string name="custom_url_scheme">${game.appId}</string>`,
    `    <color name="rl_bg">${game.cor}</color>`,
    `    <color name="rl_icon_bg">${game.corDoIcone}</color>`,
    '</resources>',
    '',
  ].join('\n');
}

/** Plataforma nativa do build. O AdMob tem um app (e blocos) por plataforma: os ids não servem de uma para a outra. */
export type ShellPlatform = 'android' | 'ios';

/** App ID de teste do AdMob para Android (público, da documentação do Google). */
export const ADMOB_TEST_APP_ID = 'ca-app-pub-3940256099942544~3347511713';
/** App ID de teste do AdMob para iOS (público, da documentação do Google). */
export const ADMOB_TEST_APP_ID_IOS = 'ca-app-pub-3940256099942544~1458002511';

/** App ID de teste da plataforma. */
export const adMobTestAppId = (platform: ShellPlatform): string => (platform === 'ios' ? ADMOB_TEST_APP_ID_IOS : ADMOB_TEST_APP_ID);

const ADMOB_APP = /^ca-app-pub-\d{16}~\d{10}$/;
const ADMOB_UNIT = /^ca-app-pub-\d{16}\/\d{10}$/;
/** Variáveis de ambiente dos blocos de anúncio reais (lidas pelo jogo no build web, por `adMobFromEnv`). */
export const ADMOB_UNIT_VARS = ['VITE_ADMOB_BANNER', 'VITE_ADMOB_INTERSTITIAL', 'VITE_ADMOB_REWARDED', 'VITE_ADMOB_APP_OPEN'] as const;

export interface AdMobBuild {
  /** Vai no AndroidManifest (com.google.android.gms.ads.APPLICATION_ID) ou no Info.plist (GADApplicationIdentifier). */
  appId: string;
  /** Variáveis que o build web do jogo recebe. */
  webEnv: Record<string, string>;
}

/**
 * O arquivo da pasta de release com os ids reais do AdMob do jogo. As variáveis têm os mesmos nomes nas duas
 * plataformas (ADMOB_APP_ID e VITE_ADMOB_*); o que muda é o arquivo: `<jogo>.env` no Android, `<jogo>.ios.env` no iOS.
 */
export const adMobEnvFile = (gameId: string, platform: ShellPlatform = 'android'): string => (platform === 'ios' ? `${gameId}.ios.env` : `${gameId}.env`);

/** Jogo sem anúncio: nada de id real. O App ID de teste só preenche o manifesto; sem o SDK, ninguém o lê. */
export const noAdsBuild = (): AdMobBuild => ({
  appId: ADMOB_TEST_APP_ID,
  webEnv: { ...Object.fromEntries(ADMOB_UNIT_VARS.map((k) => [k, ''])), VITE_ADS_TEST: '' },
});

/**
 * Os ids de anúncio de um build. Debug: sempre os de teste do Google, mesmo que os reais estejam no ambiente
 * (anúncio real em aparelho de teste derruba a conta). Release: os reais, só por variável de ambiente
 * (ADMOB_APP_ID e VITE_ADMOB_*); falta ou formato errado falha o build em vez de sair sem anúncio.
 * No iOS o App ID de teste é outro; os blocos de teste do iOS a base escolhe sozinha, pela plataforma do Capacitor.
 */
export function adMobBuild(variant: 'debug' | 'release', env: Record<string, string | undefined>, platform: ShellPlatform = 'android'): AdMobBuild {
  const cleared = Object.fromEntries(ADMOB_UNIT_VARS.map((k) => [k, '']));
  if (variant === 'debug') return { appId: adMobTestAppId(platform), webEnv: { ...cleared, VITE_ADS_TEST: '1' } };
  const where = platform === 'ios' ? 'Release iOS' : 'Release';
  const appId = (env.ADMOB_APP_ID ?? '').trim();
  if (!ADMOB_APP.test(appId)) throw new Error(`${where}: defina ADMOB_APP_ID (ca-app-pub-...~...) no ambiente. Ele nunca fica no repositório.`);
  if (appId.startsWith('ca-app-pub-3940256099942544~')) throw new Error(`${where}: ADMOB_APP_ID é um App ID de teste do Google.`);
  const webEnv: Record<string, string> = { VITE_ADS_TEST: '' };
  for (const key of ADMOB_UNIT_VARS) {
    const value = (env[key] ?? '').trim();
    if (!ADMOB_UNIT.test(value)) throw new Error(`${where}: defina ${key} (ca-app-pub-.../...) no ambiente.`);
    if (value.startsWith('ca-app-pub-3940256099942544/')) throw new Error(`${where}: ${key} é um bloco de teste do Google.`);
    webEnv[key] = value;
  }
  return { appId, webEnv };
}

/**
 * Redes de anúncio (SKAdNetwork) que o Google pede no Info.plist de quem usa AdMob no iOS: a do Google
 * (cstr6suwn9) e a dos compradores terceiros. Sem elas, a atribuição de instalação dessas redes não chega e o
 * anúncio paga menos. Fonte: developers.google.com/admob/ios/3p-skadnetworks (atualizada em 30/01/2026).
 * Quando o Google mudar a lista, troque aqui e rode o build de novo: o Info.plist é reescrito.
 */
export const ADMOB_SKADNETWORKS: readonly string[] = Object.freeze([
  'cstr6suwn9', '4fzdc2evr5', '2fnua5tdw4', 'ydx93a7ass', 'p78axxw29g', 'v72qych5uu', 'ludvb6z3bs', 'cp8zw746q7',
  '3sh42y64q3', 'c6k4g5qg8m', 's39g8k73mm', 'wg4vff78zm', '3qy4746246', 'f38h382jlk', 'hs6bdukanm', 'mlmmfzh3r3',
  'v4nxqhlyqp', 'wzmmz9fp6w', 'su67r6k2v3', 'yclnxrl5pm', 't38b2kh725', '7ug5zh24hu', 'gta9lk7p23', 'vutu7akeur',
  'y5ghdn5j9k', 'v9wttpbfk9', 'n38lu8286q', '47vhws6wlr', 'kbd757ywx3', '9t245vhmpl', 'a2p9lx4jpn', '22mmun2rn5',
  '44jx6755aq', 'k674qkevps', '4468km3ulz', '2u9pt9hc89', '8s468mfl3y', 'klf5c3l5u5', 'ppxm28t8ap', 'kbmxgpxpgc',
  'uw77j35x4d', '578prtvx9j', '4dzt52r2t5', 'tl55sbb4fm', 'c3frkrj4fj', 'e5fvkxwrpn', '8c4e2ghe7u', '3rd42ekr43',
  '97r2b46745', '3qcr597p9d',
].map((id) => `${id}.skadnetwork`));

/** Chave do Info.plist com o valor que vem logo depois (string, array ou dict de uma linha só ou várias). */
const plistEntry = (key: string): RegExp =>
  new RegExp(`[ \\t]*<key>${key}</key>\\s*(?:<string>[^<]*</string>|<array>[\\s\\S]*?</array>|<array/>|<true/>|<false/>)[ \\t]*\\r?\\n?`, 'g');

/**
 * O Info.plist do app (ios/App/App/Info.plist, criado pelo `cap add ios`) com o que o AdMob pede: o App ID
 * (GADApplicationIdentifier) e as redes SKAdNetwork. Reescreve essas chaves a cada build (troca de jogo troca o
 * App ID) e não mexe no resto. Não pede rastreio: sem NSUserTrackingUsageDescription o app nunca mostra o pedido
 * de permissão de rastreio (ATT), e o anúncio segue não personalizado, como no Android sem o ID de publicidade.
 */
export function infoPlistWithAdMob(plist: string, admobAppId: string): string {
  if (!ADMOB_APP.test(admobAppId)) throw new Error(`Info.plist: App ID do AdMob inválido (${admobAppId}).`);
  if (plistEntry('NSUserTrackingUsageDescription').test(plist)) {
    throw new Error('Info.plist pede rastreio (NSUserTrackingUsageDescription). Os jogos não usam ATT: o anúncio é sempre não personalizado.');
  }
  if (!plist.includes('<plist') || !plist.includes('</dict>')) throw new Error('Info.plist: não achei o <dict> principal.');
  const indent = /\n([ \t]+)<key>/.exec(plist)?.[1] ?? '\t';
  const clean = plist.replace(plistEntry('GADApplicationIdentifier'), '').replace(plistEntry('SKAdNetworkItems'), '');
  const at = clean.lastIndexOf('</dict>');
  const items = ADMOB_SKADNETWORKS.map(
    (id) => `${indent}${indent}<dict>\n${indent}${indent}${indent}<key>SKAdNetworkIdentifier</key>\n${indent}${indent}${indent}<string>${id}</string>\n${indent}${indent}</dict>`,
  );
  const block = [
    `${indent}<key>GADApplicationIdentifier</key>`,
    `${indent}<string>${admobAppId}</string>`,
    `${indent}<key>SKAdNetworkItems</key>`,
    `${indent}<array>`,
    ...items,
    `${indent}</array>`,
    '',
  ].join('\n');
  return clean.slice(0, at) + block + clean.slice(at);
}

/** Ids de AdMob (app ou bloco) num texto que não são os de teste do Google. Um APK de debug não pode levar nenhum. */
export function realAdMobIds(text: string): string[] {
  return [...new Set(text.match(/ca-app-pub-\d{16}[~/]\d{10}/g) ?? [])].filter((id) => !id.startsWith('ca-app-pub-3940256099942544'));
}

/** android/game.properties: o que o Gradle lê (só ASCII; o nome com acento vai no XML). */
export function gameProperties(game: ShellGame, version: { name: string; code: number }, admobAppId: string): string {
  return [
    `# Gerado por shell/build.ts para '${game.id}'. Não edite: mude shell/games.json.`,
    `id=${game.id}`,
    `appId=${game.appId}`,
    `versionName=${version.name}`,
    `versionCode=${version.code}`,
    `orientation=${game.orientacao === 'portrait' ? 'portrait' : 'unspecified'}`,
    `admobAppId=${admobAppId}`,
    '',
  ].join('\n');
}

/**
 * Arquivos do dist que o app não leva: o service worker (o pacote já é offline, e um cache por cima dele
 * serviria a versão antiga depois de atualizar o app) e o que só serve a buscador e a link compartilhado.
 */
export function droppedFromApp(path: string): boolean {
  const p = path.replace(/\\/g, '/').replace(/^\//, '');
  if (/^(sw\.js|registerSW\.js|workbox-[\w.-]+\.js)(\.map)?$/.test(p)) return true;
  if (/^(sitemap\.xml|robots\.txt|llms\.txt|manifest\.webmanifest)$/.test(p)) return true;
  return p.startsWith('og/');
}

/**
 * Tira do HTML o registro do service worker e o link do manifesto do PWA (os arquivos não vão no app) e o bloco
 * "Sobre o jogo" (`rl-about`, texto do site para buscador e para o AdSense): no app ele ficaria embaixo do jogo,
 * deixando a tela rolar, sempre que a página de idioma (/pt/) fosse aberta em vez da raiz.
 */
export function htmlForApp(html: string): string {
  return html
    .replace(/[ \t]*<section\b[^>]*\bclass="rl-about"[^>]*>[\s\S]*?<\/section>[ \t]*\r?\n?/g, '')
    .replace(/[ \t]*<script\b[^>]*\bsrc="[^"]*registerSW\.js"[^>]*>\s*<\/script>[ \t]*\r?\n?/g, '')
    .replace(/[ \t]*<link\b[^>]*\brel="manifest"[^>]*>[ \t]*\r?\n?/g, '');
}

/** Nome do arquivo entregue em artefatos/<jogo>/: APK no debug, AAB (o que a Play recebe) no release. */
export function artifactName(game: ShellGame, versionName: string, variant: 'debug' | 'release'): string {
  return `${game.appId}-${versionName}-${variant}.${variant === 'release' ? 'aab' : 'apk'}`;
}

type Env = Record<string, string | undefined>;

/**
 * Variáveis de ambiente da assinatura de release, lidas pelo Gradle (android/app/build.gradle). A chave e as
 * senhas nunca ficam no repositório: vêm da pasta de release da máquina (fora do git) ou de segredos do CI.
 */
export const SIGNING_VARS = ['RL_KEYSTORE_FILE', 'RL_KEYSTORE_PASSWORD', 'RL_KEY_ALIAS', 'RL_KEY_PASSWORD'] as const;

/**
 * Junta ao ambiente o que veio de arquivos .env (já convertidos), na ordem. O que já está no ambiente vence
 * (é assim que o CI passa os segredos); entre arquivos, vence o primeiro que definir.
 */
export function mergeEnv(env: Env, ...files: Env[]): Env {
  const out: Env = { ...env };
  for (const file of files) {
    for (const [key, value] of Object.entries(file)) {
      if (value !== undefined && (out[key] ?? '') === '') out[key] = value;
    }
  }
  return out;
}

/** O que identifica a chave de release (sem as senhas). Falta de qualquer variável falha, dizendo qual. */
export function signingFromEnv(env: Env): { keystore: string; alias: string } {
  for (const key of SIGNING_VARS) {
    if ((env[key] ?? '').trim() === '') throw new Error(`Release: defina ${key} no ambiente ou na pasta de release (veja shell/README.md).`);
  }
  return { keystore: (env.RL_KEYSTORE_FILE ?? '').trim(), alias: (env.RL_KEY_ALIAS ?? '').trim() };
}

/** O ambiente sem as variáveis da assinatura: o build web do jogo não precisa delas e não as recebe. */
export function withoutSigning(env: Env): Env {
  const out: Env = { ...env };
  for (const key of SIGNING_VARS) delete out[key];
  return out;
}

/** Variáveis de bloco de anúncio cujo id real não está no pacote: um release assim sairia sem anúncio ou com o de teste. */
export function missingAdMobUnits(bundle: string, webEnv: Record<string, string>): string[] {
  return ADMOB_UNIT_VARS.filter((key) => !webEnv[key] || !bundle.includes(webEnv[key]));
}

/** SHA-256 do certificado na saída do keytool (-list -v ou -printcert -jarfile), ou null se não houver. */
export function certSha256(keytoolOutput: string): string | null {
  return /SHA-?256:\s*((?:[0-9A-F]{2}:){31}[0-9A-F]{2})/i.exec(keytoolOutput)?.[1]?.toUpperCase() ?? null;
}
