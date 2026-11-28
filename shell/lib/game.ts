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
}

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
    android: { appendUserAgent: USER_AGENT_SUFFIX, allowMixedContent: false },
  };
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

/** android/game.properties: o que o Gradle lê (só ASCII; o nome com acento vai no XML). */
export function gameProperties(game: ShellGame, version: { name: string; code: number }): string {
  return [
    `# Gerado por shell/build.ts para '${game.id}'. Não edite: mude shell/games.json.`,
    `id=${game.id}`,
    `appId=${game.appId}`,
    `versionName=${version.name}`,
    `versionCode=${version.code}`,
    `orientation=${game.orientacao === 'portrait' ? 'portrait' : 'unspecified'}`,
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

/** Tira do HTML o registro do service worker e o link do manifesto do PWA (os arquivos não vão no app). */
export function htmlForApp(html: string): string {
  return html
    .replace(/[ \t]*<script\b[^>]*\bsrc="[^"]*registerSW\.js"[^>]*>\s*<\/script>[ \t]*\r?\n?/g, '')
    .replace(/[ \t]*<link\b[^>]*\brel="manifest"[^>]*>[ \t]*\r?\n?/g, '');
}

/** Nome do APK entregue em artefatos/<jogo>/. */
export function apkName(game: ShellGame, versionName: string, variant: 'debug'): string {
  return `${game.appId}-${versionName}-${variant}.apk`;
}
