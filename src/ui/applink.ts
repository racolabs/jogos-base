/**
 * Link para outro jogo do estúdio. Nunca abre dentro da janela deste app instalado:
 * - Android com o app instalado aberto: vai pelo sistema (intent). Se o outro jogo estiver instalado,
 *   abre o app dele; se não, abre o navegador.
 * - Casca Windows (user agent com RacoLabsWindows/): abre a página do outro jogo na Microsoft Store
 *   (ms-windows-store://), que mostra "Obter" ou "Abrir".
 * - Casca Android (user agent com RacoLabsAndroid/): abre a ficha do outro jogo na Google Play, fora do app.
 *   Jogo sem ficha na Play (sem `playId` e fora da seção `play` da configuração remota) não deve ser oferecido
 *   ali: `MoreGames` o esconde.
 * - iPhone, computador e navegador comum: nova aba do navegador.
 */
import type { MouseEvent } from 'react';
import { GAMES, playIdOf } from './games.tsx';
import { browserEnv, isAndroidShell, isWindowsShell, type InstallEnv } from './install.tsx';

export const isAndroid = (env: InstallEnv) => /Android/i.test(env.userAgent);

/** Endereço intent:// do Android para uma URL https. */
export function androidIntentUrl(url: string): string {
  const u = new URL(url);
  const scheme = u.protocol.replace(':', '');
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=${scheme};S.browser_fallback_url=${encodeURIComponent(url)};end`;
}

/** Endereço da página do jogo na Microsoft Store, ou null se a URL não for de um jogo do catálogo. */
export function storeUrl(url: string): string | null {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return null; // URL relativa ou inválida: segue como link normal
  }
  const game = GAMES.find((g) => new URL(g.url).origin === origin);
  return game ? `ms-windows-store://pdp/?ProductId=${game.storeId}` : null;
}

/** Endereço da ficha do jogo na Google Play, ou null se a URL não for de um jogo do catálogo com ficha lá. */
export function playUrl(url: string): string | null {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return null;
  }
  const game = GAMES.find((g) => new URL(g.url).origin === origin);
  const id = game ? playIdOf(game) : undefined;
  return id ? `https://play.google.com/store/apps/details?id=${id}` : null;
}

export interface AppLinkOptions {
  /** Chamado em todo toque (ex.: métrica). */
  onOpen?: () => void;
  env?: InstallEnv;
  /** Só testes: troca a navegação. */
  go?: (href: string) => void;
}

/**
 * Propriedades para um <a>: href, nova aba e o desvio pelo sistema no Android instalado, pela Store na casca Windows
 * e pela Google Play na casca Android (o endereço da Play não é do app, então a casca o entrega ao sistema).
 */
export function appLinkProps(url: string, { onOpen, env = browserEnv(), go = (h) => location.assign(h) }: AppLinkOptions = {}) {
  const play = isAndroidShell(env) ? playUrl(url) : null;
  return {
    href: play ?? url,
    target: '_blank',
    rel: 'noopener',
    onClick: (e: MouseEvent<HTMLAnchorElement>) => {
      onOpen?.();
      if (play) {
        e.preventDefault();
        go(play);
        return;
      }
      if (isWindowsShell(env)) {
        const store = storeUrl(url);
        if (store) {
          e.preventDefault();
          go(store);
          return;
        }
      }
      if (env.standalone && isAndroid(env)) {
        e.preventDefault();
        go(androidIntentUrl(url));
      }
    },
  };
}
