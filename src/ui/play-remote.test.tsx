// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { activatePortal, CRAZYGAMES_PROFILE } from '../ads/portal.ts';
import { playUrl } from './applink.ts';
import { applyStoreLinks, GAMES, MoreGames, parsePlayIds, playIdOf } from './games.tsx';
import type { InstallEnv } from './install.tsx';

afterEach(() => {
  cleanup();
  applyStoreLinks(null);
});

const SHELL: InstallEnv = { userAgent: 'Mozilla/5.0 (Linux; Android 16; SM-G990E) Chrome/142 Mobile Safari/537.36 RacoLabsAndroid/1', platform: 'Linux armv8l', maxTouchPoints: 5, standalone: false };
const CHROME: InstallEnv = { ...SHELL, userAgent: 'Mozilla/5.0 (Linux; Android 16; SM-G990E) Chrome/142 Mobile Safari/537.36' };
const PLAY = 'https://play.google.com/store/apps/details?id=';
const names = () => [...document.querySelectorAll('.rl-more__name')].map((n) => n.textContent);
const hrefs = () => [...document.querySelectorAll('a')].map((a) => a.getAttribute('href'));

describe('fichas da Play pela configuração remota', () => {
  it('sem a seção play, vale a lista embutida', () => {
    for (const config of [null, undefined, {}, { values: {} }, { play: 'dobra' }, { play: ['dobra'] }, { play: null }]) {
      expect(parsePlayIds(config)).toBeNull();
      applyStoreLinks(config);
      expect(GAMES.filter((g) => playIdOf(g)).map((g) => g.id)).toEqual(['dobra', 'paciencia']);
    }
  });

  it('incluir um jogo: Sudoku passa a aparecer no app, com o link da ficha', () => {
    applyStoreLinks({ play: { dobra: 'app.racolabs.dobra', paciencia: 'app.racolabs.paciencia', sudoku: 'app.racolabs.sudoku' } });
    render(<MoreGames lang="pt" current="dobra" env={SHELL} />);
    expect(names()).toEqual(['Paciência', 'Sudoku']);
    expect(hrefs()).toEqual([`${PLAY}app.racolabs.paciencia`, `${PLAY}app.racolabs.sudoku`]);
    expect(playUrl('https://sudoku.racolabs.app/pt/')).toBe(`${PLAY}app.racolabs.sudoku`);
  });

  it('tirar um jogo: a seção é a lista inteira, quem não está nela some', () => {
    applyStoreLinks({ play: { dobra: 'app.racolabs.dobra' } });
    render(<MoreGames lang="pt" current="dobra" env={SHELL} />);
    expect(document.querySelector('nav')).toBeNull();
    expect(playUrl('https://paciencia.racolabs.app/pt/')).toBeNull();
    cleanup();
    render(<MoreGames lang="pt" current="paciencia" env={SHELL} />);
    expect(names()).toEqual(['Dobra']);
  });

  it('seção vazia esconde a faixa inteira no app', () => {
    applyStoreLinks({ play: {} });
    const { container } = render(<MoreGames lang="pt" current="dobra" env={SHELL} />);
    expect(container.querySelector('nav')).toBeNull();
  });

  it('a lista chega depois de a tela estar montada: a faixa se refaz', () => {
    render(<MoreGames lang="pt" current="dobra" env={SHELL} />);
    expect(names()).toEqual(['Paciência']);
    act(() => applyStoreLinks({ play: { paciencia: 'app.racolabs.paciencia', mahjong: 'app.racolabs.mahjong' } }));
    expect(names()).toEqual(['Paciência', 'Mahjong']);
    act(() => applyStoreLinks(null));
    expect(names()).toEqual(['Paciência']);
  });

  it('o pacote tem de ser o do próprio jogo: nem outro jogo do estúdio, nem pacote inventado no mesmo prefixo', () => {
    const ids = parsePlayIds({ play: { dobra: 'app.racolabs.paciencia', sudoku: 'app.racolabs.qualquer_coisa', mahjong: 'app.racolabs.mahjong.pro', paciencia: 'app.racolabs.paciencia' } });
    expect(ids && [...ids]).toEqual([['paciencia', 'app.racolabs.paciencia']]);
    applyStoreLinks({ play: { sudoku: 'app.racolabs.qualquer_coisa' } });
    expect(playUrl('https://sudoku.racolabs.app/pt/')).toBeNull();
  });

  it('com o portal ligado e desligado na mesma tela, a faixa some e volta sem erro', () => {
    const view = render(<MoreGames lang="pt" current="dobra" env={SHELL} />);
    expect(names()).toEqual(['Paciência']);
    activatePortal(CRAZYGAMES_PROFILE);
    try {
      view.rerender(<MoreGames lang="pt" current="dobra" env={SHELL} />);
      expect(document.querySelector('nav')).toBeNull();
    } finally {
      activatePortal(null);
    }
    view.rerender(<MoreGames lang="pt" current="dobra" env={SHELL} />);
    act(() => applyStoreLinks({ play: { paciencia: 'app.racolabs.paciencia', sudoku: 'app.racolabs.sudoku' } }));
    expect(names()).toEqual(['Paciência', 'Sudoku']);
  });

  it('recusa jogo fora do catálogo, pacote de fora do estúdio e valor malformado', () => {
    const ids = parsePlayIds({
      play: {
        dobra: 'app.racolabs.dobra',
        paciencia: 'com.outro.app',
        sudoku: 'app.racolabs.sudoku&referrer=x',
        mahjong: 42,
        xadrez: 'app.racolabs.xadrez',
      },
    });
    expect(ids && [...ids]).toEqual([['dobra', 'app.racolabs.dobra']]);
    for (const bad of ['app.racolabs', 'app.racolabs.', 'App.Racolabs.Dobra', 'app.racolabs.dobra/x', ' app.racolabs.dobra', 'https://play.google.com/store/apps/details?id=app.racolabs.dobra']) {
      expect(parsePlayIds({ play: { dobra: bad } })?.size, bad).toBe(0);
    }
  });

  it('no navegador a seção não muda nada: todos os jogos, pelos sites', () => {
    applyStoreLinks({ play: { dobra: 'app.racolabs.dobra' } });
    render(<MoreGames lang="pt" current="dobra" env={CHROME} />);
    expect(hrefs()).toEqual(['https://paciencia.racolabs.app/pt/', 'https://sudoku.racolabs.app/pt/', 'https://mahjong.racolabs.app/pt/']);
  });
});
