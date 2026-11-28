import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GAMES } from '../../src/ui/games.tsx';
import { ADMOB_TEST_APP_ID, ADMOB_UNIT_VARS, adMobBuild, apkName, capacitorConfig, realAdMobIds, droppedFromApp, findGame, gameNightResourcesXml, gameProperties, gameResourcesXml, htmlForApp, parseGames, versionCodeOf, type ShellGame } from './game.ts';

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
  });
  it('o pacote de cada jogo é o mesmo que o catálogo da base usa para o link da Google Play', () => {
    for (const game of parseGames(table())) expect(GAMES.find((g) => g.id === game.id)?.playId, game.id).toBe(game.appId);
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
  it('nome do APK leva pacote, versão e debug', () => {
    expect(apkName(game, '0.1.0', 'debug')).toBe('app.racolabs.paciencia-0.1.0-debug.apk');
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
});
