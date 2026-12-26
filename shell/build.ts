/**
 * Gera o APK de debug, ou o AAB de release assinado, de um jogo na casca Capacitor:
 * node build.ts <jogo> [--release] [opções]
 *
 * Passos: (1) lê a linha do jogo em games.json; (2) roda "pnpm install --frozen-lockfile" e "pnpm build" no
 * repositório irmão do jogo, sem AdSense; (3) copia o dist para www/ sem service worker nem arquivos de
 * buscador; (4) gera capacitor.config.json, android/game.properties e os recursos do jogo (nome, cores, ícone);
 * (5) "cap sync android"; (6) "gradlew assembleDebug"; (7) confere a identidade do APK e copia para
 * artefatos/<jogo>/ do checkout principal. Com --install, instala e abre no aparelho ligado por adb.
 *
 * Com --release: os ids reais do AdMob e a chave de upload vêm do ambiente ou da pasta de release da máquina
 * (fora do git); sai o AAB assinado, conferido contra a chave. Nada aqui envia nada à loja. Requer Node 22.18+,
 * pnpm, JDK 21 e o Android SDK (ANDROID_HOME ou a pasta padrão do Android Studio). Detalhes em README.md.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { adMobBuild, artifactName, capacitorConfig, certSha256, droppedFromApp, findGame, gameNightResourcesXml, gameProperties, gameResourcesXml, htmlForApp, mergeEnv, missingAdMobUnits, noAdsBuild, parseGames, realAdMobIds, signingFromEnv, versionCodeOf, withoutSigning } from './lib/game.ts';

const shell = dirname(fileURLToPath(import.meta.url));
const android = join(shell, 'android');
const isWindows = process.platform === 'win32';

interface Options {
  game: string;
  skipWebBuild: boolean;
  install: boolean;
  release: boolean;
  repoDir?: string;
  gamesDir?: string;
  versionCode?: number;
  device?: string;
}

function parseArgs(argv: string[]): Options {
  const opts: Options = { game: '', skipWebBuild: false, install: false, release: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const value = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${arg} pede um valor.`);
      return v;
    };
    if (arg === '--skip-web-build') opts.skipWebBuild = true;
    else if (arg === '--install') opts.install = true;
    else if (arg === '--release') opts.release = true;
    else if (arg === '--repo-dir') opts.repoDir = resolve(value());
    else if (arg === '--games-dir') opts.gamesDir = resolve(value());
    else if (arg === '--device') opts.device = value();
    else if (arg === '--version-code') {
      opts.versionCode = Number(value());
      if (!Number.isInteger(opts.versionCode) || opts.versionCode < 1) throw new Error('--version-code é um inteiro a partir de 1.');
    } else if (arg.startsWith('-')) throw new Error(`Opção desconhecida: ${arg}`);
    else if (!opts.game) opts.game = arg;
    else throw new Error(`Um jogo por vez (sobrou '${arg}').`);
  }
  if (!opts.game) throw new Error('Uso: node build.ts <jogo> [--release] [--skip-web-build] [--install] [--device <serial>] [--repo-dir <pasta>] [--games-dir <pasta>] [--version-code <n>]');
  // O release leva os blocos reais do AdMob: anúncio real em aparelho de teste pode derrubar a conta.
  if (opts.release && opts.install) throw new Error('--release não instala no aparelho: teste com o APK de debug.');
  return opts;
}

const step = (text: string): void => console.log(`\n== ${text}`);

/**
 * Roda um comando mostrando a saída; falha com o comando no erro. shell só para .cmd/.bat do Windows, e aí o
 * comando vai como um texto só: os argumentos são fixos deste script (sem espaço nem caminho), nunca entrada de fora.
 */
function run(cmd: string, args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv; shell?: boolean }): void {
  const base = { cwd: opts.cwd, env: opts.env ?? process.env, stdio: 'inherit' as const };
  const res = opts.shell ? spawnSync([cmd, ...args].join(' '), { ...base, shell: true }) : spawnSync(cmd, args, base);
  if (res.error) throw new Error(`Não consegui rodar '${cmd}': ${res.error.message}`);
  if (res.status !== 0) throw new Error(`'${cmd} ${args.join(' ')}' falhou (código ${res.status}) em ${opts.cwd}`);
}

/** O checkout principal do jogos-base (também quando o script roda de um worktree): de lá saem artefatos/ e a pasta dos jogos. */
function mainCheckout(): string {
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: shell, encoding: 'utf8' }).trim();
    if (common) return dirname(resolve(common));
  } catch {
    /* fora do git: usa a pasta acima da casca */
  }
  return resolve(shell, '..');
}

function findAndroidSdk(): string {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
    join(homedir(), 'Library', 'Android', 'sdk'),
    join(homedir(), 'Android', 'Sdk'),
  ].filter((p): p is string => !!p);
  const found = candidates.find((p) => existsSync(join(p, 'platforms')));
  if (!found) throw new Error(`Android SDK não encontrado (procurei em: ${candidates.join('; ')}). Instale pelo Android Studio ou aponte ANDROID_HOME.`);
  return found;
}

function javaMajor(): number {
  const res = spawnSync('java', ['-version'], { encoding: 'utf8' });
  const text = `${res.stderr ?? ''}${res.stdout ?? ''}`;
  const m = /version "(\d+)/.exec(text);
  if (res.error || !m) throw new Error('JDK não encontrado no PATH (o Capacitor 8 pede o JDK 21).');
  return Number(m[1]);
}

/**
 * Roda o Gradle. No Windows, o JDK 17+ usa um socket AF_UNIX na pasta temporária para acordar o seletor de
 * rede, e em algumas máquinas a conexão desse socket falha ("Unable to establish loopback connection").
 * Quando isso acontece, tenta de novo fazendo o JDK cair no TCP local, como era até o JDK 16: uma pasta que
 * não existe em jdk.net.unixdomain.tmpdir faz a criação do socket falhar e o JDK usar o caminho antigo.
 */
function gradle(args: string[], env: NodeJS.ProcessEnv): void {
  const cmd = isWindows ? '.\\gradlew.bat' : './gradlew';
  const attempt = (e: NodeJS.ProcessEnv): { ok: boolean; stderr: string } => {
    const io = { cwd: android, env: e, stdio: ['inherit', 'inherit', 'pipe'] as ['inherit', 'inherit', 'pipe'], encoding: 'utf8' as const };
    const res = isWindows ? spawnSync([cmd, ...args].join(' '), { ...io, shell: true }) : spawnSync(cmd, args, io);
    if (res.error) throw new Error(`Não consegui rodar o Gradle: ${res.error.message}`);
    return { ok: res.status === 0, stderr: res.stderr ?? '' };
  };
  let res = attempt(env);
  if (!res.ok && isWindows && res.stderr.includes('Unable to establish loopback connection') && !env.JAVA_TOOL_OPTIONS?.includes('jdk.net.unixdomain.tmpdir')) {
    console.warn('O socket local do JDK falhou nesta máquina; tentando de novo pelo TCP local.');
    const fallback = `-Djdk.net.unixdomain.tmpdir="${join(android, 'build', 'sem-socket-unix')}"`;
    res = attempt({ ...env, JAVA_TOOL_OPTIONS: [env.JAVA_TOOL_OPTIONS, fallback].filter(Boolean).join(' ') });
  }
  process.stderr.write(res.stderr);
  if (!res.ok) throw new Error(`'gradlew ${args.join(' ')}' falhou em ${android}`);
}

/** Maior versão de build-tools instalada que tenha a ferramenta. */
function buildTool(sdk: string, name: string): string | null {
  const root = join(sdk, 'build-tools');
  if (!existsSync(root)) return null;
  const versions = readdirSync(root).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const v of versions) {
    const path = join(root, v, isWindows ? `${name}.exe` : name);
    if (existsSync(path)) return path;
  }
  return null;
}

/** A pasta de release da máquina, fora do git: a chave de upload e os .env com as senhas e os ids reais. */
const releaseDir = (): string => resolve(process.env.RL_RELEASE_DIR ?? join(homedir(), '.racolabs', 'release'));

/**
 * O ambiente do build de release: o do processo (no CI, os segredos) completado por assinatura.env e
 * <jogo>.env da pasta de release, e pela chave upload.jks de lá quando RL_KEYSTORE_FILE não vier.
 */
function releaseEnv(gameId: string): NodeJS.ProcessEnv {
  const dir = releaseDir();
  const file = (name: string): Record<string, string | undefined> => {
    const path = join(dir, name);
    return existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {};
  };
  const env = mergeEnv(process.env, file('assinatura.env'), file(`${gameId}.env`));
  const keystore = join(dir, 'upload.jks');
  if (!env.RL_KEYSTORE_FILE && existsSync(keystore)) env.RL_KEYSTORE_FILE = keystore;
  return env;
}

/** Roda o keytool do JDK e devolve a saída (em inglês, para o texto não mudar com o idioma da máquina). */
function keytool(args: string[], env: NodeJS.ProcessEnv): string {
  const res = spawnSync('keytool', ['-J-Duser.language=en', ...args], { env, encoding: 'utf8' });
  if (res.error) throw new Error(`Não consegui rodar o keytool do JDK: ${res.error.message}`);
  return `${res.stdout ?? ''}${res.stderr ?? ''}`;
}

/** Confere pacote, versão e nome do APK com o aapt2. */
function checkIdentity(aapt2: string, apk: string, game: { appId: string; nome: string }, version: { name: string; code: number }): void {
  const badging = execFileSync(aapt2, ['dump', 'badging', apk], { encoding: 'utf8' });
  const id = /package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/.exec(badging);
  const label = /application-label:'([^']*)'/.exec(badging)?.[1];
  if (!id || id[1] !== game.appId || Number(id[2]) !== version.code || id[3] !== version.name || label !== game.nome) {
    throw new Error(`O pacote saiu com a identidade ${id?.[1]} / ${id?.[2]} / ${id?.[3]} / '${label}'.`);
  }
}

/** Largura e altura de um PNG (cabeçalho IHDR). */
function pngSize(file: string): { width: number; height: number } {
  const buf = readFileSync(file);
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error(`${file} não é um PNG.`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** Copia o dist para www/, sem o que o app não leva, e devolve os arquivos copiados (caminho relativo com "/"). */
function copyWeb(dist: string, www: string): string[] {
  rmSync(www, { recursive: true, force: true });
  const copied: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const from = join(dir, name);
      const rel = relative(dist, from).replace(/\\/g, '/');
      if (statSync(from).isDirectory()) {
        if (!droppedFromApp(`${rel}/`)) walk(from);
        continue;
      }
      if (droppedFromApp(rel)) continue;
      const to = join(www, rel);
      mkdirSync(dirname(to), { recursive: true });
      if (rel.endsWith('.html')) writeFileSync(to, htmlForApp(readFileSync(from, 'utf8')));
      else copyFileSync(from, to);
      copied.push(rel);
    }
  };
  walk(dist);
  return copied;
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  const game = findGame(parseGames(JSON.parse(readFileSync(join(shell, 'games.json'), 'utf8'))), opts.game);
  const principal = mainCheckout();
  const repo = opts.repoDir ?? join(opts.gamesDir ?? dirname(principal), game.repo);
  if (!existsSync(join(repo, 'package.json'))) throw new Error(`Repositório do jogo não encontrado em ${repo} (use --repo-dir ou --games-dir).`);

  // --- 0. A máquina -----------------------------------------------------------------------------
  const java = javaMajor();
  if (java < 21) throw new Error(`JDK ${java} no PATH; o Capacitor 8 pede o JDK 21.`);
  const sdk = findAndroidSdk();
  if (!existsSync(join(shell, 'node_modules', '@capacitor', 'cli'))) {
    step('Instalando as dependências da casca');
    run('pnpm', ['install', '--frozen-lockfile', '--ignore-workspace'], { cwd: shell, shell: isWindows });
  }

  // --- 1. O dist do jogo ------------------------------------------------------------------------
  const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as { version?: string };
  const versionName = pkg.version ?? '';
  const version = { name: versionName, code: opts.versionCode ?? versionCodeOf(versionName) };
  const dist = join(repo, 'dist');
  const variant = opts.release ? 'release' : 'debug';
  const buildEnv = opts.release ? releaseEnv(game.id) : process.env;
  const ads = game.anuncios ? adMobBuild(variant, buildEnv) : noAdsBuild();
  const signing = opts.release ? signingFromEnv(buildEnv) : null;
  if (signing && !existsSync(signing.keystore)) throw new Error(`Chave de release não encontrada em ${signing.keystore}.`);
  if (!opts.skipWebBuild) {
    step(`Build web de '${game.id}' em ${repo}`);
    // AdSense não pode rodar dentro de app: o build do app sai sempre sem ele (e nunca como build de portal).
    // AdMob: o debug recebe sempre os blocos de teste do Google; o release, os reais. A assinatura não vai ao build web.
    const env = { ...withoutSigning(buildEnv), VITE_ADSENSE_CLIENT: '', VITE_PORTAL: '', VITE_SHELL: 'android', ...ads.webEnv };
    // O gerenciador é o do repositório do jogo: quem tem package-lock.json usa npm.
    const npm = existsSync(join(repo, 'package-lock.json'));
    if (npm) run('npm', ['install', '--no-save', '--no-audit', '--no-fund'], { cwd: repo, env, shell: isWindows });
    else run('pnpm', ['install', '--frozen-lockfile'], { cwd: repo, env, shell: isWindows });
    run(npm ? 'npm' : 'pnpm', ['run', 'build'], { cwd: repo, env, shell: isWindows });
  }
  if (!existsSync(join(dist, 'index.html'))) throw new Error(`Sem dist/index.html em ${repo}. Rode sem --skip-web-build.`);

  // --- 2. www/: o dist sem service worker nem arquivos de buscador ---------------------------------
  step(`Preparando '${game.id}' (${game.appId} ${version.name}, versionCode ${version.code})`);
  const www = join(shell, 'www');
  const files = copyWeb(dist, www);
  let bundle = '';
  for (const rel of files) {
    if (!/\.(js|html)$/.test(rel)) continue;
    const text = readFileSync(join(www, rel), 'utf8');
    if (/\bca-pub-\d{6,}/.test(text)) {
      throw new Error(`O dist tem um id de AdSense (${rel}). AdSense não pode rodar em app: gere o dist por este script, sem --skip-web-build.`);
    }
    // Debug só com ids de teste: um dist feito fora deste script (com VITE_ADMOB_* reais) não entra no APK.
    if (!opts.release && realAdMobIds(text).length > 0) {
      throw new Error(`O dist tem bloco real de AdMob (${rel}), e este build é de debug. Gere o dist por este script, sem --skip-web-build.`);
    }
    bundle += text;
  }
  if (opts.release) {
    // Release só com os blocos reais deste jogo: um dist de debug, ou de outro jogo, não entra no AAB.
    const missing = game.anuncios ? missingAdMobUnits(bundle, ads.webEnv) : [];
    if (missing.length > 0) throw new Error(`O dist não leva os blocos reais de AdMob (${missing.join(', ')}). Gere o dist por este script, com --release e sem --skip-web-build.`);
    const foreign = realAdMobIds(bundle).filter((id) => !Object.values(ads.webEnv).includes(id) && id !== ads.appId);
    if (foreign.length > 0) throw new Error(`O dist leva ids de AdMob que não são os deste build (${foreign.join(', ')}).`);
  }

  // --- 3. O que muda de um jogo para outro ----------------------------------------------------------
  const icon = join(dist, game.icone);
  if (!existsSync(icon)) throw new Error(`Ícone ${game.icone} não está no dist de '${game.id}'.`);
  const size = pngSize(icon);
  if (size.width !== size.height || size.width < 432) throw new Error(`Ícone ${game.icone}: ${size.width}x${size.height}; precisa ser quadrado, com 432 px ou mais.`);
  writeFileSync(join(shell, 'capacitor.config.json'), `${JSON.stringify(capacitorConfig(game), null, 2)}\n`);
  writeFileSync(join(android, 'game.properties'), gameProperties(game, version, ads.appId));
  const res = join(android, 'app', 'src', 'game', 'res');
  rmSync(res, { recursive: true, force: true });
  for (const dir of ['values', 'values-night', 'drawable-nodpi', 'mipmap-xxxhdpi']) mkdirSync(join(res, dir), { recursive: true });
  writeFileSync(join(res, 'values', 'game.xml'), gameResourcesXml(game));
  writeFileSync(join(res, 'values-night', 'game.xml'), gameNightResourcesXml(game));
  copyFileSync(icon, join(res, 'drawable-nodpi', 'rl_icon.png'));
  // Antes do Android 8 não há ícone adaptativo: vale o PNG inteiro.
  copyFileSync(icon, join(res, 'mipmap-xxxhdpi', 'ic_launcher.png'));

  // O app open do plugin de AdMob só sai não personalizado com o patch de shell/patches (aplicado pelo pnpm install).
  const appOpen = join(shell, 'node_modules', '@capacitor-community', 'admob', 'android', 'src', 'main', 'java', 'com', 'getcapacitor', 'community', 'admob', 'appopen', 'AppOpenAdPlugin.kt');
  if (!existsSync(appOpen) || !readFileSync(appOpen, 'utf8').includes('call.getBoolean("npa"')) {
    throw new Error('O plugin de AdMob está sem o patch do app open não personalizado. Rode "pnpm install --frozen-lockfile --ignore-workspace" na pasta shell.');
  }

  // --- 4. Capacitor: copia www/ para o projeto nativo e liga os plugins -----------------------------
  step('cap sync android');
  run(process.execPath, [join(shell, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor'), 'sync', 'android'], { cwd: shell });
  const publicDir = join(android, 'app', 'src', 'main', 'assets', 'public');
  if (!existsSync(join(publicDir, 'index.html'))) throw new Error('O cap sync não deixou o index.html em assets/public.');
  if (existsSync(join(publicDir, 'sw.js'))) throw new Error('O service worker foi parar no pacote.');

  // --- 5. O pacote ---------------------------------------------------------------------------------
  // clean: o projeto é o mesmo para todos os jogos, e sobras do jogo anterior (outro pacote) quebram o build.
  // No release sai também um APK, só para conferir a identidade e o manifesto com o aapt2 (que não lê AAB).
  const tasks = opts.release ? ['bundleRelease', 'assembleRelease'] : ['assembleDebug'];
  step(`gradlew clean ${tasks.join(' ')}`);
  gradle(['clean', ...tasks, '--console=plain', '-q'], { ...buildEnv, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk });
  const outputs = join(android, 'app', 'build', 'outputs');
  const builtApk = join(outputs, 'apk', variant, `app-${variant}.apk`);
  if (!existsSync(builtApk)) throw new Error(`O Gradle não deixou o APK em ${builtApk}.`);
  const builtAab = join(outputs, 'bundle', 'release', 'app-release.aab');
  if (opts.release && !existsSync(builtAab)) throw new Error(`O Gradle não deixou o AAB em ${builtAab}.`);

  // --- 6. Confere a identidade (e, no release, os anúncios e a assinatura) e entrega -------------------
  const aapt2 = buildTool(sdk, 'aapt2');
  if (aapt2) checkIdentity(aapt2, builtApk, game, version);
  else if (opts.release) throw new Error('aapt2 não encontrado em build-tools: não dá para conferir o release.');
  else console.warn('aapt2 não encontrado em build-tools: a identidade do APK não foi conferida.');
  let fingerprint = '';
  if (signing && aapt2) {
    const manifest = execFileSync(aapt2, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', builtApk], { encoding: 'utf8' });
    if (game.anuncios && !manifest.includes(ads.appId)) throw new Error('O manifesto do release não leva o App ID do AdMob deste jogo.');
    if (/debuggable[^\n]*=\s*(true|0xffffffff)/.test(manifest)) throw new Error('O release saiu depurável.');
    const key = certSha256(keytool(['-list', '-v', '-keystore', signing.keystore, '-alias', signing.alias, '-storepass:env', 'RL_KEYSTORE_PASSWORD'], buildEnv));
    if (!key) throw new Error(`Não consegui ler o certificado '${signing.alias}' em ${signing.keystore} (alias ou senha).`);
    const signed = certSha256(keytool(['-printcert', '-jarfile', builtAab], buildEnv));
    if (signed !== key) throw new Error(`O AAB não saiu assinado com a chave de release (certificado ${signed ?? 'ausente'}).`);
    fingerprint = key;
  }
  const out = join(principal, 'artefatos', game.id);
  mkdirSync(out, { recursive: true });
  const delivered = join(out, artifactName(game, version.name, variant));
  cpSync(opts.release ? builtAab : builtApk, delivered);
  const summary = `${(statSync(delivered).size / 1024 / 1024).toFixed(1)} MB, ${files.length} arquivos do jogo`;
  if (opts.release) {
    console.log(`\nAAB de release de '${game.id}': ${delivered} (${summary})`);
    console.log(`Assinado com a chave de upload '${signing?.alias}' (SHA-256 ${fingerprint})${game.anuncios ? ', com os ids reais do AdMob' : ', sem anúncios'}.`);
    console.log('Não instale em aparelho de teste. Nada foi enviado nem publicado.');
  } else {
    console.log(`\nAPK de debug de '${game.id}': ${delivered} (${summary})`);
    console.log('Assinado com a chave de debug desta máquina. Nada foi enviado nem publicado.');
  }

  // --- 7. No aparelho (opcional) ---------------------------------------------------------------------
  if (opts.install) {
    step('Instalando no aparelho');
    const adb = existsSync(join(sdk, 'platform-tools', isWindows ? 'adb.exe' : 'adb')) ? join(sdk, 'platform-tools', isWindows ? 'adb.exe' : 'adb') : 'adb';
    const target = opts.device ? ['-s', opts.device] : [];
    run(adb, [...target, 'install', '-r', delivered], { cwd: shell });
    run(adb, [...target, 'shell', 'am', 'start', '-n', `${game.appId}/app.racolabs.shell.MainActivity`], { cwd: shell });
  }
}

try {
  main();
} catch (e) {
  console.error(`\nERRO: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
