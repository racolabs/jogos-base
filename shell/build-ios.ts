/**
 * Gera o app iOS de um jogo na casca Capacitor (só no Mac, com Xcode):
 * node build-ios.ts <jogo> [--run] | --archive [--upload] [opções]
 *
 * Passos: (1) lê a linha do jogo em games.json; (2) roda "pnpm install --frozen-lockfile" e "pnpm build" no
 * repositório irmão do jogo, sem AdSense e com o AdMob (blocos de teste no simulador; reais no --archive,
 * lidos de <jogo>.ios.env na pasta de release); (3) copia o dist para www/
 * sem service worker nem arquivos de buscador (as mesmas regras do Android); (4) gera capacitor.config.json,
 * ios/App/game.xcconfig, o ícone e a cor de fundo; (5) "cap sync ios"; (6) compila:
 * - sem opção: build de debug para o simulador (com --run, instala e abre no simulador ligado);
 * - --archive: arquivo de release assinado (assinatura automática do Xcode, time em RL_APPLE_TEAM ou --team),
 *   exportado como .ipa da App Store em artefatos/<jogo>/; com --upload o Xcode envia o build à App Store Connect
 *   (vai para o TestFlight e fica disponível para uma versão; nada é publicado sem o envio para revisão).
 *
 * Opções: --skip-web-build, --repo-dir <pasta>, --games-dir <pasta>, --build <n> (CFBundleVersion; padrão: o
 * versionCode da versão), --team <TEAMID>, --device <nome ou UDID do simulador>. Detalhes em README.md.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { IOS_ICON_FILE, appIconContents, backgroundColorset, capacitorConfig, droppedFromApp, findGame, gameXcconfig, htmlForApp, infoPlistFor, parseGames, realAdMobIds, versionCodeOf, adMobBuild, adMobEnvFile, infoPlistWithAdMob, mergeEnv, missingAdMobUnits } from './lib/game.ts';

const shell = dirname(fileURLToPath(import.meta.url));
const iosApp = join(shell, 'ios', 'App');

interface Options {
  game: string;
  skipWebBuild: boolean;
  run: boolean;
  archive: boolean;
  upload: boolean;
  repoDir?: string;
  gamesDir?: string;
  build?: number;
  team?: string;
  device?: string;
}

function parseArgs(argv: string[]): Options {
  const opts: Options = { game: '', skipWebBuild: false, run: false, archive: false, upload: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const value = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${arg} pede um valor.`);
      return v;
    };
    if (arg === '--skip-web-build') opts.skipWebBuild = true;
    else if (arg === '--run') opts.run = true;
    else if (arg === '--archive') opts.archive = true;
    else if (arg === '--upload') opts.upload = true;
    else if (arg === '--repo-dir') opts.repoDir = resolve(value());
    else if (arg === '--games-dir') opts.gamesDir = resolve(value());
    else if (arg === '--team') opts.team = value();
    else if (arg === '--device') opts.device = value();
    else if (arg === '--build') {
      opts.build = Number(value());
      if (!Number.isInteger(opts.build) || opts.build < 1) throw new Error('--build é um inteiro a partir de 1.');
    } else if (arg.startsWith('-')) throw new Error(`Opção desconhecida: ${arg}`);
    else if (!opts.game) opts.game = arg;
    else throw new Error(`Um jogo por vez (sobrou '${arg}').`);
  }
  if (!opts.game) throw new Error('Uso: node build-ios.ts <jogo> [--run] | --archive [--upload] [--skip-web-build] [--build <n>] [--team <TEAMID>] [--device <simulador>]');
  if (opts.upload && !opts.archive) throw new Error('--upload só com --archive.');
  if (opts.run && opts.archive) throw new Error('--run é do build de simulador; não junte com --archive.');
  return opts;
}

const step = (text: string): void => console.log(`\n== ${text}`);

function run(cmd: string, args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv }): void {
  const res = spawnSync(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env, stdio: 'inherit' });
  if (res.error) throw new Error(`Não consegui rodar '${cmd}': ${res.error.message}`);
  if (res.status !== 0) throw new Error(`'${cmd} ${args.join(' ')}' falhou (código ${res.status}) em ${opts.cwd}`);
}

/**
 * O ambiente do release: o do processo completado por <jogo>.ios.env da pasta de release da máquina (a mesma do
 * Android, fora do git), onde moram os ids reais do AdMob do app iOS.
 */
function releaseEnv(gameId: string): NodeJS.ProcessEnv {
  const file = join(resolve(process.env.RL_RELEASE_DIR ?? join(homedir(), '.racolabs', 'release')), adMobEnvFile(gameId, 'ios'));
  return mergeEnv(process.env, existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {});
}

function mainCheckout(): string {
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: shell, encoding: 'utf8' }).trim();
    if (common) return dirname(resolve(common));
  } catch {
    /* fora do git */
  }
  return resolve(shell, '..');
}

function pngSize(file: string): { width: number; height: number } {
  const buf = readFileSync(file);
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error(`${file} não é um PNG.`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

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

/** Variáveis de anúncio do ambiente: não passam direto ao build web; o que vai é o que adMobBuild devolve. */
const AD_VARS = /^(VITE_ADMOB_|VITE_ADSENSE_|VITE_ADS_TEST$|ADMOB_APP_ID$)/;

function main(): void {
  if (process.platform !== 'darwin') throw new Error('O app iOS só sai num Mac com Xcode.');
  const opts = parseArgs(process.argv.slice(2));
  const game = findGame(parseGames(JSON.parse(readFileSync(join(shell, 'games.json'), 'utf8'))), opts.game);
  const principal = mainCheckout();
  const repo = opts.repoDir ?? join(opts.gamesDir ?? dirname(principal), game.repo);
  if (!existsSync(join(repo, 'package.json'))) throw new Error(`Repositório do jogo não encontrado em ${repo} (use --repo-dir ou --games-dir).`);
  const team = opts.team ?? process.env.RL_APPLE_TEAM ?? '';
  if (opts.archive && !team) throw new Error('Falta o time da Apple: RL_APPLE_TEAM no ambiente ou --team <TEAMID>.');

  // --- 0. A máquina -----------------------------------------------------------------------------
  if (!existsSync(join(shell, 'node_modules', '@capacitor', 'ios'))) {
    step('Instalando as dependências da casca');
    run('pnpm', ['install', '--frozen-lockfile', '--ignore-workspace'], { cwd: shell });
  }

  // --- 1. O dist do jogo ------------------------------------------------------------------------------
  const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as { version?: string };
  const versionName = pkg.version ?? '';
  const version = { name: versionName, build: opts.build ?? versionCodeOf(versionName) };
  const dist = join(repo, 'dist');
  // Como no Android: simulador (debug) sempre com os ids de teste do Google; o arquivo da loja, com os reais.
  const variant = opts.archive ? 'release' : 'debug';
  const ads = game.anunciosIos ? adMobBuild(variant, opts.archive ? releaseEnv(game.id) : process.env, 'ios') : null;
  if (!opts.skipWebBuild) {
    step(`Build web de '${game.id}' em ${repo}`);
    const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !AD_VARS.test(k)));
    Object.assign(env, { VITE_ADSENSE_CLIENT: '', VITE_PORTAL: '', VITE_SHELL: 'ios', ...ads?.webEnv });
    // O gerenciador é o do repositório do jogo: quem tem package-lock.json usa npm.
    const npm = existsSync(join(repo, 'package-lock.json'));
    if (npm) run('npm', ['install', '--no-save', '--no-audit', '--no-fund'], { cwd: repo, env });
    else run('pnpm', ['install', '--frozen-lockfile'], { cwd: repo, env });
    run(npm ? 'npm' : 'pnpm', ['run', 'build'], { cwd: repo, env });
  }
  if (!existsSync(join(dist, 'index.html'))) throw new Error(`Sem dist/index.html em ${repo}. Rode sem --skip-web-build.`);

  // --- 2. www/ --------------------------------------------------------------------------------------
  step(`Preparando '${game.id}' (${game.appId} ${version.name}, build ${version.build})`);
  const www = join(shell, 'www');
  const files = copyWeb(dist, www);
  let bundle = '';
  for (const rel of files) {
    if (!/\.(js|html)$/.test(rel)) continue;
    const text = readFileSync(join(www, rel), 'utf8');
    if (/\bca-pub-\d{6,}/.test(text)) throw new Error(`O dist tem um id de AdSense (${rel}). Gere o dist por este script, sem --skip-web-build.`);
    // Só o release com anúncio leva bloco real: em aparelho de teste, anúncio real pode derrubar a conta.
    if (!(ads && opts.archive) && realAdMobIds(text).length > 0) throw new Error(`O dist tem bloco real de AdMob (${rel}), e este build não o leva. Gere o dist por este script, sem --skip-web-build.`);
    bundle += text;
  }
  if (ads && opts.archive) {
    const missing = missingAdMobUnits(bundle, ads.webEnv);
    if (missing.length > 0) throw new Error(`O dist não leva os blocos reais de AdMob (${missing.join(', ')}). Rode sem --skip-web-build.`);
    const foreign = realAdMobIds(bundle).filter((id) => !Object.values(ads.webEnv).includes(id) && id !== ads.appId);
    if (foreign.length > 0) throw new Error(`O dist leva ids de AdMob que não são os deste build (${foreign.join(', ')}).`);
  }

  // --- 3. O que muda de um jogo para outro ----------------------------------------------------------
  const icon = join(dist, game.icone);
  if (!existsSync(icon)) throw new Error(`Ícone ${game.icone} não está no dist de '${game.id}'.`);
  const size = pngSize(icon);
  if (size.width !== size.height || size.width < 432) throw new Error(`Ícone ${game.icone}: ${size.width}x${size.height}; precisa ser quadrado, com 432 px ou mais.`);
  writeFileSync(join(shell, 'capacitor.config.json'), `${JSON.stringify(capacitorConfig(game), null, 2)}\n`);
  writeFileSync(join(iosApp, 'game.xcconfig'), gameXcconfig(game, version, team || 'XXXXXXXXXX'));
  const infoPlist = infoPlistFor(game, readFileSync(join(iosApp, 'App', 'Info.plist'), 'utf8'));
  writeFileSync(join(iosApp, 'game-Info.plist'), ads ? infoPlistWithAdMob(infoPlist, ads.appId) : infoPlist);
  const assets = join(iosApp, 'App', 'Assets.xcassets');
  const iconSet = join(assets, 'AppIcon.appiconset');
  const colorSet = join(assets, 'RLBackground.colorset');
  for (const dir of [iconSet, colorSet]) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(join(iconSet, 'Contents.json'), appIconContents());
  writeFileSync(join(colorSet, 'Contents.json'), backgroundColorset(game));
  // A App Store pede 1024 px sem transparência: o sips amplia (o ícone do jogo é sangrado, sem cantos transparentes).
  const icon1024 = join(iconSet, IOS_ICON_FILE);
  execFileSync('sips', ['-s', 'format', 'png', '-z', '1024', '1024', icon, '--out', icon1024], { stdio: 'ignore' });
  if (/hasAlpha: yes/.test(execFileSync('sips', ['-g', 'hasAlpha', icon1024], { encoding: 'utf8' }))) {
    throw new Error(`Ícone ${game.icone} tem canal alfa; a App Store recusa. Use um PNG sem transparência.`);
  }

  // O app open do plugin de AdMob só sai não personalizado com o patch de shell/patches.
  if (ads) {
    const appOpen = join(shell, 'node_modules', '@capacitor-community', 'admob', 'ios', 'Sources', 'AdMobPlugin', 'AppOpen', 'AppOpenAdPlugin.swift');
    if (!existsSync(appOpen) || !readFileSync(appOpen, 'utf8').includes('call.getBool("npa"')) {
      throw new Error('O plugin de AdMob está sem o patch do app open não personalizado. Rode "pnpm install --frozen-lockfile --ignore-workspace" na pasta shell.');
    }
  }

  // --- 4. Capacitor ---------------------------------------------------------------------------------
  step('cap sync ios');
  run(process.execPath, [join(shell, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor'), 'sync', 'ios'], { cwd: shell });
  const publicDir = join(iosApp, 'App', 'public');
  if (!existsSync(join(publicDir, 'index.html'))) throw new Error('O cap sync não deixou o index.html em App/public.');
  if (existsSync(join(publicDir, 'sw.js'))) throw new Error('O service worker foi parar no pacote.');
  const spm = readFileSync(join(iosApp, 'CapApp-SPM', 'Package.swift'), 'utf8');
  if (/admob/i.test(spm) !== Boolean(ads)) throw new Error(`CapApp-SPM/Package.swift saiu ${ads ? 'sem' : 'com'} o plugin de AdMob.`);

  const project = ['-project', join(iosApp, 'App.xcodeproj'), '-scheme', 'App'];
  const derived = join(shell, 'ios', 'build');
  const out = join(principal, 'artefatos', game.id);
  mkdirSync(out, { recursive: true });

  if (!opts.archive) {
    // --- 5a. Simulador --------------------------------------------------------------------------------
    step('xcodebuild (simulador, debug)');
    run('xcodebuild', [...project, '-configuration', 'Debug', '-sdk', 'iphonesimulator', '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', derived, 'CODE_SIGNING_ALLOWED=NO', '-quiet', 'build'], { cwd: iosApp });
    const app = join(derived, 'Build', 'Products', 'Debug-iphonesimulator', 'App.app');
    if (!existsSync(app)) throw new Error(`O Xcode não deixou o app em ${app}.`);
    const delivered = join(out, `${game.appId}-${version.name}-simulador.app`);
    rmSync(delivered, { recursive: true, force: true });
    cpSync(app, delivered, { recursive: true });
    console.log(`\nApp de simulador de '${game.id}': ${delivered} (${files.length} arquivos do jogo). Nada foi enviado.`);
    if (opts.run) {
      step('Instalando no simulador');
      const device = opts.device ?? 'booted';
      run('xcrun', ['simctl', 'install', device, delivered], { cwd: shell });
      run('xcrun', ['simctl', 'launch', device, game.appId], { cwd: shell });
    }
    return;
  }

  // --- 5b. Release: arquivo e .ipa da App Store ---------------------------------------------------------
  const archive = join(derived, `${game.id}.xcarchive`);
  rmSync(archive, { recursive: true, force: true });
  step('xcodebuild archive (release)');
  run('xcodebuild', [...project, '-configuration', 'Release', '-destination', 'generic/platform=iOS', '-derivedDataPath', derived, '-archivePath', archive, '-allowProvisioningUpdates', '-quiet', 'archive'], { cwd: iosApp });
  const plist = join(archive, 'Products', 'Applications', 'App.app', 'Info.plist');
  const read = (key: string): string => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist], { encoding: 'utf8' }).trim();
  const got = { id: read('CFBundleIdentifier'), name: read('CFBundleDisplayName'), version: read('CFBundleShortVersionString'), build: read('CFBundleVersion') };
  if (got.id !== game.appId || got.name !== game.nome || got.version !== version.name || got.build !== String(version.build)) {
    throw new Error(`O app saiu com a identidade ${got.id} / '${got.name}' / ${got.version} / ${got.build}.`);
  }
  const exportOptions = join(derived, 'ExportOptions.plist');
  writeFileSync(
    exportOptions,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>${opts.upload ? 'upload' : 'export'}</string>
  <key>teamID</key><string>${team}</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
`,
  );
  const exported = join(derived, `${game.id}-export`);
  rmSync(exported, { recursive: true, force: true });
  step(opts.upload ? 'Exportando e enviando à App Store Connect' : 'Exportando o .ipa');
  run('xcodebuild', ['-exportArchive', '-archivePath', archive, '-exportOptionsPlist', exportOptions, '-exportPath', exported, '-allowProvisioningUpdates'], { cwd: iosApp });
  if (opts.upload) {
    console.log(`\n'${game.id}' ${version.name} (build ${version.build}) enviado à App Store Connect. Ainda não foi para revisão nem publicado.`);
    return;
  }
  const ipa = readdirSync(exported).find((f) => f.endsWith('.ipa'));
  if (!ipa) throw new Error(`O Xcode não deixou o .ipa em ${exported}.`);
  const delivered = join(out, `${game.appId}-${version.name}-${version.build}.ipa`);
  cpSync(join(exported, ipa), delivered);
  console.log(`\n.ipa de '${game.id}': ${delivered} (${(statSync(delivered).size / 1024 / 1024).toFixed(1)} MB). Nada foi enviado.`);
}

try {
  main();
} catch (e) {
  console.error(`\nERRO: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
