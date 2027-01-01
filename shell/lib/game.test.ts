import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GAMES } from '../../src/ui/games.tsx';
import { IOS_PLUGINS, appIconContents, backgroundColorset, gameXcconfig, infoPlistFor } from './game.ts';
import { ADMOB_SKADNETWORKS, ADMOB_TEST_APP_ID, ADMOB_TEST_APP_ID_IOS, ADMOB_UNIT_VARS, adMobEnvFile, infoPlistWithAdMob, SIGNING_VARS, adMobBuild, artifactName, capacitorConfig, certSha256, mergeEnv, missingAdMobUnits, noAdsBuild, realAdMobIds, signingFromEnv, withoutSigning, droppedFromApp, findGame, gameNightResourcesXml, gameProperties, gameResourcesXml, htmlForApp, parseGames, versionCodeOf, type ShellGame } from './game.ts';

const table = (): unknown => JSON.parse(readFileSync(new URL('../games.json', import.meta.url), 'utf8'));
const row = (patch: Record<string, unknown> = {}) => ({
  id: 'dobra',
  repo: 'dobra',
  appId: 'app.racolabs.dobra',
  nome: 'Dobra',
  cor: '#ECEEF6',
  corEscura: '#121320',
  icone: 'icon-maskable-512.png',
  corDoIcone: '#1B1B3A',
  orientacao: 'portrait',
  ...patch,
});

describe('games.json', () => {
  it('a tabela de verdade é válida e tem Dobra e Paciência com pacotes diferentes', () => {
    const games = parseGames(table());
    expect(games.map((g) => g.id)).toEqual(expect.arrayContaining(['dobra', 'paciencia']));
    expect(findGame(games, 'dobra').appId).toBe('app.racolabs.dobra');
    expect(findGame(games, 'paciencia')).toMatchObject({ appId: 'app.racolabs.paciencia', nome: 'Paciência' });
    expect(findGame(games, 'sudoku')).toMatchObject({ appId: 'app.racolabs.sudoku', nome: 'Sudoku' });
    expect(findGame(games, 'mahjong')).toMatchObject({ appId: 'app.racolabs.mahjong', nome: 'Mahjong' });
    expect(new Set(games.map((g) => g.appId)).size).toBe(games.length);
  });
  it('o pacote de cada jogo é o mesmo que o catálogo da base usa para o link da Google Play', () => {
    for (const game of parseGames(table())) {
      const noCatalogo = GAMES.find((g) => g.id === game.id);
      // O bingo ainda não aparece em "Mais jogos" dos outros; sai daqui quando entrar no catálogo.
      if (game.id !== 'bingo') expect(noCatalogo, game.id).toBeDefined();
      // O pacote embutido no catálogo só existe para quem já tinha ficha quando a base saiu; os outros jogos entram em
      // "Mais jogos" pela seção `play` da configuração remota. Quando existe, tem de ser o da tabela.
      if (noCatalogo?.playId) expect(noCatalogo.playId, game.id).toBe(game.appId);
      // A seção `play` da configuração remota só aceita este formato (ver `parsePlayIds`): pacote fora dele não ganha link.
      expect(game.appId, game.id).toBe(`app.racolabs.${game.id}`);
    }
  });
  it('jogo fora da tabela diz quais existem', () => {
    expect(() => findGame(parseGames(table()), 'xadrez')).toThrow(/fora da tabela.*dobra/);
  });
  it('recusa campo errado com o nome do campo', () => {
    expect(() => parseGames({ jogos: [row({ appId: 'Dobra' })] })).toThrow(/'appId'/);
    expect(() => parseGames({ jogos: [row({ cor: 'azul' })] })).toThrow(/'cor'/);
    expect(() => parseGames({ jogos: [row({ corEscura: undefined })] })).toThrow(/'corEscura'/);
    expect(() => parseGames({ jogos: [row({ icone: '../segredo.png' })] })).toThrow(/'icone'/);
    expect(() => parseGames({ jogos: [row({ orientacao: 'landscape' })] })).toThrow(/'orientacao'/);
    expect(() => parseGames({ jogos: [row({ nome: '' })] })).toThrow(/'nome'/);
    expect(() => parseGames({})).toThrow(/jogos/);
  });
  it('recusa id ou pacote repetido', () => {
    expect(() => parseGames({ jogos: [row(), row()] })).toThrow(/repetido/);
    expect(() => parseGames({ jogos: [row(), row({ id: 'outro', repo: 'outro' })] })).toThrow(/'appId' repetido/);
  });
});

describe('o que se gera de uma linha', () => {
  const game = parseGames({ jogos: [row({ id: 'paciencia', repo: 'paciencia', appId: 'app.racolabs.paciencia', nome: "Paciência & 'Cia'" })] })[0] as ShellGame;

  it('versionCode sai da versão do jogo e só aceita X.Y.Z', () => {
    expect(versionCodeOf('0.1.0')).toBe(100);
    expect(versionCodeOf('1.2.3')).toBe(10203);
    expect(versionCodeOf('2.10.0')).toBeGreaterThan(versionCodeOf('2.9.99'));
    expect(() => versionCodeOf('1.2')).toThrow();
    expect(() => versionCodeOf('1.100.0')).toThrow();
    expect(() => versionCodeOf('0.0.0')).toThrow();
  });
  it('capacitor.config: pacote e nome do jogo, sem servidor remoto', () => {
    const cfg = capacitorConfig(game);
    expect(cfg).toMatchObject({ appId: 'app.racolabs.paciencia', webDir: 'www', android: { appendUserAgent: 'RacoLabsAndroid/1', allowMixedContent: false } });
    expect(cfg).not.toHaveProperty('server');
  });
  it('plugins: AdMob só em jogo com anúncio, e os opcionais só em quem pede', () => {
    const plugins = (patch: Record<string, unknown>) => (capacitorConfig(parseGames({ jogos: [row(patch)] })[0]!).android as { includePlugins: string[] }).includePlugins;
    expect(plugins({})).toEqual(['@capacitor/app', '@capacitor-community/admob']);
    expect(plugins({ anuncios: false, plugins: ['@capacitor/share'] })).toEqual(['@capacitor/app', '@capacitor/share']);
    expect(() => plugins({ plugins: ['qualquer-coisa'] })).toThrow(/'plugins'/);
    expect(() => plugins({ anuncios: 'não' })).toThrow(/'anuncios'/);
    expect(realAdMobIds(JSON.stringify(noAdsBuild()))).toEqual([]);
  });
  it('recursos: nome com acento e aspas escapado, cores do tema claro e do escuro', () => {
    const xml = gameResourcesXml(game);
    expect(xml).toContain(`<string name="app_name">Paciência &amp; \\'Cia\\'</string>`);
    expect(xml).toContain('<color name="rl_bg">#ECEEF6</color>');
    expect(xml).toContain('<color name="rl_icon_bg">#1B1B3A</color>');
    expect(gameNightResourcesXml(game)).toContain('<color name="rl_bg">#121320</color>');
  });
  it('game.properties: só ASCII, com a orientação do Android', () => {
    const props = gameProperties(game, { name: '0.1.0', code: 100 }, ADMOB_TEST_APP_ID);
    expect(props).toContain('appId=app.racolabs.paciencia\nversionName=0.1.0\nversionCode=100\norientation=portrait\nadmobAppId=ca-app-pub-3940256099942544~3347511713\n');
    expect(props.split('\n').slice(1).join('\n')).toMatch(/^[\x20-\x7e\n]*$/);
    expect(gameProperties({ ...game, orientacao: 'any' }, { name: '0.1.0', code: 100 }, ADMOB_TEST_APP_ID)).toContain('orientation=unspecified');
  });
  it('nome do arquivo leva pacote, versão e variante: APK no debug, AAB no release', () => {
    expect(artifactName(game, '0.1.0', 'debug')).toBe('app.racolabs.paciencia-0.1.0-debug.apk');
    expect(artifactName(game, '0.1.0', 'release')).toBe('app.racolabs.paciencia-0.1.0-release.aab');
  });
});

describe('ids de anúncio do build', () => {
  const real = {
    ADMOB_APP_ID: 'ca-app-pub-1111111111111111~2000000000',
    VITE_ADMOB_BANNER: 'ca-app-pub-1111111111111111/2000000001',
    VITE_ADMOB_INTERSTITIAL: 'ca-app-pub-1111111111111111/2000000002',
    VITE_ADMOB_REWARDED: 'ca-app-pub-1111111111111111/2000000003',
    VITE_ADMOB_APP_OPEN: 'ca-app-pub-1111111111111111/2000000004',
  };
  it('debug usa sempre os ids de teste do Google, mesmo com os reais no ambiente', () => {
    const build = adMobBuild('debug', real);
    expect(build.appId).toBe(ADMOB_TEST_APP_ID);
    expect(build.webEnv).toEqual({ VITE_ADS_TEST: '1', VITE_ADMOB_BANNER: '', VITE_ADMOB_INTERSTITIAL: '', VITE_ADMOB_REWARDED: '', VITE_ADMOB_APP_OPEN: '' });
    expect(JSON.stringify(build)).not.toContain('1111111111111111');
  });
  it('release leva os reais do ambiente e desliga o modo de teste', () => {
    const build = adMobBuild('release', real);
    expect(build.appId).toBe(real.ADMOB_APP_ID);
    expect(build.webEnv).toEqual({ VITE_ADS_TEST: '', VITE_ADMOB_BANNER: real.VITE_ADMOB_BANNER, VITE_ADMOB_INTERSTITIAL: real.VITE_ADMOB_INTERSTITIAL, VITE_ADMOB_REWARDED: real.VITE_ADMOB_REWARDED, VITE_ADMOB_APP_OPEN: real.VITE_ADMOB_APP_OPEN });
  });
  it('acha id real de AdMob num pacote (para o debug recusar) e ignora os de teste do Google', () => {
    const bundle = `x="ca-app-pub-3940256099942544/1033173712";y="${real.VITE_ADMOB_REWARDED}";z="${real.VITE_ADMOB_REWARDED}";w="${real.ADMOB_APP_ID}"`;
    expect(realAdMobIds(bundle)).toEqual([real.VITE_ADMOB_REWARDED, real.ADMOB_APP_ID]);
    expect(realAdMobIds('ca-app-pub-3940256099942544~3347511713 ca-pub-1234567890')).toEqual([]);
  });
  it('release sem id, com id malformado ou com id de teste falha, dizendo qual', () => {
    expect(() => adMobBuild('release', {})).toThrow(/ADMOB_APP_ID/);
    expect(() => adMobBuild('release', { ...real, ADMOB_APP_ID: ADMOB_TEST_APP_ID })).toThrow(/teste/);
    for (const key of ADMOB_UNIT_VARS) {
      expect(() => adMobBuild('release', { ...real, [key]: '' }), key).toThrow(new RegExp(key));
      expect(() => adMobBuild('release', { ...real, [key]: 'ca-pub-123' }), key).toThrow(new RegExp(key));
    }
    expect(() => adMobBuild('release', { ...real, VITE_ADMOB_REWARDED: 'ca-app-pub-3940256099942544/5224354917' })).toThrow(/teste/);
  });
});

describe('release: ambiente e assinatura', () => {
  const signing = { RL_KEYSTORE_FILE: 'C:/fora/upload.jks', RL_KEYSTORE_PASSWORD: 'segredo-1', RL_KEY_ALIAS: 'upload', RL_KEY_PASSWORD: 'segredo-2' };
  it('o ambiente vence os arquivos, e entre arquivos vence o primeiro', () => {
    const env = mergeEnv({ A: 'ambiente', VAZIA: '' }, { A: 'arquivo1', B: 'arquivo1', VAZIA: 'arquivo1' }, { B: 'arquivo2', C: 'arquivo2' });
    expect(env).toEqual({ A: 'ambiente', B: 'arquivo1', C: 'arquivo2', VAZIA: 'arquivo1' });
  });
  it('a assinatura pede as quatro variáveis e devolve só a chave e o alias, nunca as senhas', () => {
    expect(signingFromEnv(signing)).toEqual({ keystore: 'C:/fora/upload.jks', alias: 'upload' });
    for (const key of SIGNING_VARS) {
      expect(() => signingFromEnv({ ...signing, [key]: ' ' }), key).toThrow(new RegExp(key));
    }
  });
  it('o build web do jogo não recebe as variáveis da assinatura', () => {
    expect(withoutSigning({ ...signing, PATH: 'x', VITE_ADMOB_BANNER: 'y' })).toEqual({ PATH: 'x', VITE_ADMOB_BANNER: 'y' });
  });
  it('aponta o bloco real que não entrou no pacote', () => {
    const webEnv = { VITE_ADMOB_BANNER: 'ca-app-pub-1111111111111111/2000000001', VITE_ADMOB_INTERSTITIAL: 'ca-app-pub-1111111111111111/2000000002', VITE_ADMOB_REWARDED: 'ca-app-pub-1111111111111111/2000000003', VITE_ADMOB_APP_OPEN: 'ca-app-pub-1111111111111111/2000000004' };
    const bundle = Object.values(webEnv).join(' ');
    expect(missingAdMobUnits(bundle, webEnv)).toEqual([]);
    expect(missingAdMobUnits(bundle.replace(webEnv.VITE_ADMOB_REWARDED, ''), webEnv)).toEqual(['VITE_ADMOB_REWARDED']);
    expect(missingAdMobUnits(bundle, { ...webEnv, VITE_ADMOB_APP_OPEN: '' })).toEqual(['VITE_ADMOB_APP_OPEN']);
  });
  it('lê o SHA-256 do certificado na saída do keytool', () => {
    const sha = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase()).join(':');
    expect(certSha256(['Certificate fingerprints:', '\t SHA1: 00:11', `\t SHA256: ${sha}`, 'Signature algorithm name: SHA384withRSA'].join('\n'))).toBe(sha);
    expect(certSha256('Not a signed jar file')).toBeNull();
  });
});

describe('o dist dentro do app', () => {
  it('service worker e arquivos de buscador ficam de fora; o jogo e as páginas vão', () => {
    for (const out of ['sw.js', 'registerSW.js', 'workbox-9c191d2f.js', 'workbox-9c191d2f.js.map', 'sitemap.xml', 'robots.txt', 'llms.txt', 'manifest.webmanifest', 'og/', 'og/pt.svg']) {
      expect(droppedFromApp(out), out).toBe(true);
    }
    for (const kept of ['index.html', 'config.json', 'icon-512.png', 'assets/index-abc.js', 'pt/', 'pt/privacidade/index.html', 'assets/sw.js', 'pt/og/']) {
      expect(droppedFromApp(kept), kept).toBe(false);
    }
  });
  it('o HTML perde o registro do service worker e o manifesto, e mais nada', () => {
    const html = [
      '<head>',
      '    <link rel="manifest" href="/manifest.webmanifest">',
      '    <script type="module" crossorigin src="/assets/index-abc.js"></script>',
      '    <script id="vite-plugin-pwa:register-sw" src="/registerSW.js"></script>',
      '</head>',
    ].join('\n');
    expect(htmlForApp(html)).toBe(['<head>', '    <script type="module" crossorigin src="/assets/index-abc.js"></script>', '</head>'].join('\n'));
    expect(htmlForApp('<p>sem nada</p>')).toBe('<p>sem nada</p>');
  });
  it('o texto "Sobre o jogo" do site não vai para baixo do jogo no app', () => {
    const html = '<body>\n<div id="root"></div>\n<section class="rl-about" data-seo="about" aria-labelledby="rl-about-title"><h2 id="rl-about-title">Sobre</h2><h3>Como jogar</h3><p>Texto.</p></section>\n<script type="module" src="/assets/a.js"></script>\n</body>';
    expect(htmlForApp(html)).toBe('<body>\n<div id="root"></div>\n<script type="module" src="/assets/a.js"></script>\n</body>');
  });
  describe('iOS', () => {
    const game = parseGames({ jogos: [row({ id: 'paciencia', repo: 'paciencia', appId: 'app.racolabs.paciencia', nome: "Paciência & 'Cia'" })] })[0] as ShellGame;
    it('capacitor.config: user agent da casca iOS, plugin App e AdMob', () => {
      expect(capacitorConfig(game)).toMatchObject({ ios: { appendUserAgent: 'RacoLabsIOS/1', includePlugins: ['@capacitor/app', '@capacitor-community/admob'] } });
      expect(IOS_PLUGINS).not.toContain('@capacitor-community/admob');
    });
    it('anunciosIos false deixa o AdMob só fora do iOS; sozinho não liga anúncio', () => {
      const cfg = capacitorConfig(parseGames({ jogos: [row({ anunciosIos: false })] })[0]!);
      expect(cfg).toMatchObject({ ios: { includePlugins: ['@capacitor/app'] } });
      expect((cfg.android as { includePlugins: string[] }).includePlugins).toContain('@capacitor-community/admob');
      expect(parseGames({ jogos: [row({ anuncios: false })] })[0]!.anunciosIos).toBe(false);
      expect(() => parseGames({ jogos: [row({ anuncios: false, anunciosIos: true })] })).toThrow(/'anunciosIos'/);
    });
    it('game.xcconfig: bundle id, nome, versão, build, time e só iPhone', () => {
      const x = gameXcconfig(game, { name: '1.2.3', build: 7 }, 'X95296Y9GG');
      expect(x).toContain('PRODUCT_BUNDLE_IDENTIFIER = app.racolabs.paciencia');
      expect(x).toContain("RL_APP_NAME = Paciência & 'Cia'");
      expect(x).toContain('MARKETING_VERSION = 1.2.3');
      expect(x).toContain('CURRENT_PROJECT_VERSION = 7');
      expect(x).toContain('DEVELOPMENT_TEAM = X95296Y9GG');
      expect(x).toContain('TARGETED_DEVICE_FAMILY = 1');
    });
    it('game.xcconfig recusa time, build e nome que não cabem', () => {
      expect(() => gameXcconfig(game, { name: '1.0.0', build: 1 }, 'abc')).toThrow();
      expect(() => gameXcconfig(game, { name: '1.0.0', build: 0 }, 'X95296Y9GG')).toThrow();
      expect(() => gameXcconfig({ ...game, nome: 'a"b' }, { name: '1.0.0', build: 1 }, 'X95296Y9GG')).toThrow();
    });
    it('plugins da tabela entram também no iOS', () => {
      expect(capacitorConfig({ ...game, plugins: ['@capacitor/share'] })).toMatchObject({ ios: { includePlugins: ['@capacitor/app', '@capacitor-community/admob', '@capacitor/share'] } });
    });
    it('Info.plist: retrato fica igual, any ganha as duas paisagens', () => {
      const plist = readFileSync(new URL('../ios/App/App/Info.plist', import.meta.url), 'utf8');
      expect(infoPlistFor({ ...game, orientacao: 'portrait' }, plist)).toBe(plist);
      expect(infoPlistFor({ ...game, orientacao: 'any' }, plist).match(/UIInterfaceOrientation(Portrait|LandscapeLeft|LandscapeRight)</g)).toHaveLength(3);
      expect(() => infoPlistFor(game, '<plist/>')).toThrow();
    });
    it('cores do fundo em claro e escuro; ícone de 1024', () => {
      const c = JSON.parse(backgroundColorset(game));
      expect(c.colors[0].color.components).toMatchObject({ red: '0xEC', green: '0xEE', blue: '0xF6' });
      expect(c.colors[1].appearances[0]).toEqual({ appearance: 'luminosity', value: 'dark' });
      expect(c.colors[1].color.components).toMatchObject({ red: '0x12', green: '0x13', blue: '0x20' });
      expect(JSON.parse(appIconContents()).images[0].size).toBe('1024x1024');
    });
  });
});

describe('AdMob no iOS', () => {
  const real = {
    ADMOB_APP_ID: 'ca-app-pub-1234567890123456~1111111111',
    VITE_ADMOB_BANNER: 'ca-app-pub-1234567890123456/2222222222',
    VITE_ADMOB_INTERSTITIAL: 'ca-app-pub-1234567890123456/3333333333',
    VITE_ADMOB_REWARDED: 'ca-app-pub-1234567890123456/4444444444',
    VITE_ADMOB_APP_OPEN: 'ca-app-pub-1234567890123456/5555555555',
  };

  it('debug usa o App ID de teste do iOS, nunca o real', () => {
    const build = adMobBuild('debug', real, 'ios');
    expect(build.appId).toBe(ADMOB_TEST_APP_ID_IOS);
    expect(build.appId).not.toBe(ADMOB_TEST_APP_ID);
    expect(build.webEnv.VITE_ADS_TEST).toBe('1');
    for (const key of ADMOB_UNIT_VARS) expect(build.webEnv[key]).toBe('');
  });

  it('release recusa os App IDs de teste das duas plataformas', () => {
    expect(adMobBuild('release', real, 'ios').appId).toBe(real.ADMOB_APP_ID);
    expect(() => adMobBuild('release', { ...real, ADMOB_APP_ID: ADMOB_TEST_APP_ID_IOS }, 'ios')).toThrow(/Release iOS.*teste/);
    expect(() => adMobBuild('release', { ...real, ADMOB_APP_ID: ADMOB_TEST_APP_ID }, 'ios')).toThrow(/teste/);
    expect(() => adMobBuild('release', { ...real, ADMOB_APP_ID: ADMOB_TEST_APP_ID_IOS })).toThrow(/teste/);
  });

  it('os ids reais do iOS ficam em outro arquivo da pasta de release', () => {
    expect(adMobEnvFile('dobra')).toBe('dobra.env');
    expect(adMobEnvFile('dobra', 'android')).toBe('dobra.env');
    expect(adMobEnvFile('dobra', 'ios')).toBe('dobra.ios.env');
  });

  const plist = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '\t<key>CFBundleDisplayName</key>',
    '\t<string>Dobra</string>',
    '\t<key>UISupportedInterfaceOrientations</key>',
    '\t<array>',
    '\t\t<string>UIInterfaceOrientationPortrait</string>',
    '\t</array>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');

  it('Info.plist ganha o App ID e as redes SKAdNetwork, sem mexer no resto', () => {
    const out = infoPlistWithAdMob(plist, real.ADMOB_APP_ID);
    expect(out).toContain(`\t<key>GADApplicationIdentifier</key>\n\t<string>${real.ADMOB_APP_ID}</string>`);
    for (const id of ADMOB_SKADNETWORKS) expect(out).toContain(`<string>${id}</string>`);
    expect(out.match(/<key>SKAdNetworkIdentifier<\/key>/g)).toHaveLength(ADMOB_SKADNETWORKS.length);
    expect(out).toContain('<string>UIInterfaceOrientationPortrait</string>');
    expect(out).toContain('<string>Dobra</string>');
    expect(out.trimEnd().endsWith('</dict>\n</plist>')).toBe(true);
    expect(out).not.toContain('NSUserTrackingUsageDescription');
  });

  it('rodar de novo, ou trocar de jogo, troca o App ID sem duplicar', () => {
    const outro = 'ca-app-pub-1234567890123456~9999999999';
    const once = infoPlistWithAdMob(plist, real.ADMOB_APP_ID);
    expect(infoPlistWithAdMob(once, real.ADMOB_APP_ID)).toBe(once);
    const swapped = infoPlistWithAdMob(once, outro);
    expect(swapped).toContain(outro);
    expect(swapped).not.toContain(real.ADMOB_APP_ID);
    expect(swapped.match(/GADApplicationIdentifier/g)).toHaveLength(1);
    expect(swapped.match(/<key>SKAdNetworkItems<\/key>/g)).toHaveLength(1);
  });

  it('recusa App ID inválido, plist sem dict e pedido de rastreio', () => {
    expect(() => infoPlistWithAdMob(plist, 'ca-app-pub-123')).toThrow(/inválido/);
    expect(() => infoPlistWithAdMob('<plist></plist>', real.ADMOB_APP_ID)).toThrow(/dict/);
    const att = plist.replace('</dict>', '\t<key>NSUserTrackingUsageDescription</key>\n\t<string>x</string>\n</dict>');
    expect(() => infoPlistWithAdMob(att, real.ADMOB_APP_ID)).toThrow(/ATT/);
  });

  it('a lista de redes não tem repetida nem formato estranho', () => {
    expect(new Set(ADMOB_SKADNETWORKS).size).toBe(ADMOB_SKADNETWORKS.length);
    expect(ADMOB_SKADNETWORKS[0]).toBe('cstr6suwn9.skadnetwork');
    for (const id of ADMOB_SKADNETWORKS) expect(id).toMatch(/^[a-z0-9]{10}\.skadnetwork$/);
  });
});
