// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { activatePortal, CRAZYGAMES_PROFILE } from '../ads/portal.ts';
import { appLinkProps, playUrl } from './applink.ts';
import { GAMES, MoreGames } from './games.tsx';
import { isAndroidShell, type InstallEnv } from './install.tsx';

afterEach(cleanup);

/** O WebView da casca Capacitor: user agent do Android com o sufixo que a casca acrescenta. */
const SHELL: InstallEnv = { userAgent: 'Mozilla/5.0 (Linux; Android 16; SM-G990E) Chrome/142 Mobile Safari/537.36 RacoLabsAndroid/1', platform: 'Linux armv8l', maxTouchPoints: 5, standalone: false };
const CHROME: InstallEnv = { ...SHELL, userAgent: 'Mozilla/5.0 (Linux; Android 16; SM-G990E) Chrome/142 Mobile Safari/537.36' };
const PLAY = 'https://play.google.com/store/apps/details?id=';

describe('casca Android: outros jogos vão para a Google Play', () => {
  it('reconhece a casca pelo user agent', () => {
    expect(isAndroidShell(SHELL)).toBe(true);
    expect(isAndroidShell(CHROME)).toBe(false);
    expect(isAndroidShell({ ...SHELL, userAgent: 'x RacoLabsWindows/1' })).toBe(false);
  });

  it('monta o endereço da ficha só para jogo do catálogo com ficha na Play', () => {
    expect(playUrl('https://paciencia.racolabs.app/pt/')).toBe(`${PLAY}app.racolabs.paciencia`);
    expect(playUrl('https://dobra.racolabs.app')).toBe(`${PLAY}app.racolabs.dobra`);
    expect(playUrl('https://sudoku.racolabs.app/pt/')).toBeNull();
    expect(playUrl('https://exemplo.com/')).toBeNull();
    expect(playUrl('/pt/privacidade/')).toBeNull();
  });

  it('o link abre a ficha na Play, entregue ao sistema, e nunca o site', () => {
    const go = vi.fn();
    const onOpen = vi.fn();
    render(<a {...appLinkProps('https://paciencia.racolabs.app/pt/', { env: SHELL, go, onOpen })}>Paciência</a>);
    const a = screen.getByText('Paciência');
    expect(a.getAttribute('href')).toBe(`${PLAY}app.racolabs.paciencia`);
    expect(fireEvent.click(a)).toBe(false);
    expect(go).toHaveBeenCalledWith(`${PLAY}app.racolabs.paciencia`);
    expect(onOpen).toHaveBeenCalled();
  });

  it('fora da casca nada muda: o link segue para o site', () => {
    const go = vi.fn();
    render(<a {...appLinkProps('https://paciencia.racolabs.app/pt/', { env: CHROME, go })}>Paciência</a>);
    const a = screen.getByText('Paciência');
    expect(a.getAttribute('href')).toBe('https://paciencia.racolabs.app/pt/');
    fireEvent.click(a);
    expect(go).not.toHaveBeenCalled();
  });

  it('link que não é de jogo (privacidade, ajuda) continua como link comum dentro da casca', () => {
    const go = vi.fn();
    render(<a {...appLinkProps('/pt/privacidade/', { env: SHELL, go })}>Privacidade</a>);
    expect(screen.getByText('Privacidade').getAttribute('href')).toBe('/pt/privacidade/');
    fireEvent.click(screen.getByText('Privacidade'));
    expect(go).not.toHaveBeenCalled();
  });

  it('"Mais jogos" só mostra quem tem ficha na Play, com o link da loja', () => {
    render(<MoreGames lang="pt" current="dobra" env={SHELL} />);
    const links = [...screen.getByRole('navigation', { name: 'Mais jogos da RacoLabs' }).querySelectorAll('a')];
    expect(links.map((a) => a.querySelector('.rl-more__name')?.textContent)).toEqual(['Paciência']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([`${PLAY}app.racolabs.paciencia`]);
    expect(links.some((a) => a.getAttribute('href')?.includes('racolabs.app/'))).toBe(false);
  });

  it('hoje só Dobra e Paciência têm ficha: Sudoku e Mahjong não aparecem no app, em nenhum jogo', () => {
    expect(GAMES.filter((g) => g.playId).map((g) => g.id)).toEqual(['dobra', 'paciencia']);
    for (const current of GAMES.map((g) => g.id)) {
      render(<MoreGames lang="pt" current={current} env={SHELL} />);
      const names = [...document.querySelectorAll('.rl-more__name')].map((n) => n.textContent);
      expect(names, current).toEqual(['Dobra', 'Paciência'].filter((n) => n.toLowerCase().replace('ê', 'e') !== current));
      expect([...document.querySelectorAll('a')].every((a) => a.getAttribute('href')?.startsWith(PLAY))).toBe(true);
      cleanup();
    }
  });

  it('no navegador a faixa segue com todos os jogos e os sites', () => {
    render(<MoreGames lang="pt" current="dobra" env={CHROME} />);
    expect([...document.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      'https://paciencia.racolabs.app/pt/',
      'https://sudoku.racolabs.app/pt/',
      'https://mahjong.racolabs.app/pt/',
    ]);
  });

  it('a regra do portal (crossPromo) continua valendo antes de tudo', () => {
    activatePortal(CRAZYGAMES_PROFILE);
    try {
      const { container } = render(<MoreGames lang="pt" current="dobra" env={SHELL} />);
      expect(container.querySelector('nav')).toBeNull();
    } finally {
      activatePortal(null);
    }
  });
});
