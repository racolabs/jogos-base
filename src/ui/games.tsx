/**
 * Catálogo dos jogos da RacoLabs e a faixa "Mais jogos" do início: cada jogo mostra os outros.
 * Jogo novo entra aqui uma vez e aparece em todos (depois de atualizar o jogos-base em cada um).
 */
import { useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { portalBlocks } from '../ads/portal.ts';
import { appLinkProps } from './applink.ts';
import { browserEnv, isAndroidShell, type InstallEnv } from './install.tsx';

type Lang = 'pt' | 'en';

export interface GameInfo {
  id: string;
  url: string;
  name: { pt: string; en: string };
  /** ID do produto na Microsoft Store (usado na casca Windows). */
  storeId: string;
  /**
   * Pacote do app na Google Play (o `appId` de `shell/games.json`). Só para jogo que tem ficha na Play, ou que
   * vai para lá na mesma leva: na casca Android o link abre a ficha, e o jogo sem `playId` some da lista
   * (nunca cai no site em silêncio).
   * É a lista que vale enquanto a configuração remota não trouxer a seção `play` (ver `applyStoreLinks`).
   */
  playId?: string;
}

export const GAMES: readonly GameInfo[] = [
  { id: 'dobra', url: 'https://dobra.racolabs.app', name: { pt: 'Dobra', en: 'Dobra' }, storeId: '9P0D5TJNKXKR', playId: 'app.racolabs.dobra' },
  { id: 'paciencia', url: 'https://paciencia.racolabs.app', name: { pt: 'Paciência', en: 'Solitaire' }, storeId: '9MV5FVBHZ79Z', playId: 'app.racolabs.paciencia' },
  { id: 'sudoku', url: 'https://sudoku.racolabs.app', name: { pt: 'Sudoku', en: 'Sudoku' }, storeId: '9NZ0HS8MVCMR' },
  { id: 'mahjong', url: 'https://mahjong.racolabs.app', name: { pt: 'Mahjong', en: 'Mahjong' }, storeId: '9NZ2RT13G29P' },
];

/**
 * Fichas na Google Play vindas da configuração remota (seção `play` do `config.json`), para incluir ou tirar
 * um jogo de "Mais jogos" do app sem publicar versão nova:
 *
 *   "play": { "dobra": "app.racolabs.dobra", "paciencia": "app.racolabs.paciencia", "sudoku": "app.racolabs.sudoku" }
 *
 * Quando a seção existe, ela é a lista inteira: jogo que não está nela não aparece no app. Sem a seção
 * (ou sem rede e sem ela no arquivo do pacote), vale o `playId` embutido em `GAMES`.
 * Só entra jogo que já está no catálogo (nome, miniatura e site continuam vindo da base), e o pacote tem de
 * ser exatamente o daquele jogo (`app.racolabs.<id>`, a regra de `shell/games.json`). A Play não reserva
 * prefixo de pacote para ninguém, então aceitar qualquer `app.racolabs.*` deixaria uma configuração
 * adulterada apontar o link para um app de outra pessoa. Na prática a seção escolhe quais jogos aparecem.
 */
const playIdFor = (game: GameInfo): string => `app.racolabs.${game.id}`;

/** null: vale a lista embutida. */
let remotePlayIds: ReadonlyMap<string, string> | null = null;
const playListeners = new Set<() => void>();

/** Lê a seção `play` de um `config.json`. Devolve null quando a seção não existe ou não é um objeto. */
export function parsePlayIds(config: unknown): Map<string, string> | null {
  const play = typeof config === 'object' && config !== null ? (config as { play?: unknown }).play : undefined;
  if (typeof play !== 'object' || play === null || Array.isArray(play)) return null;
  const ids = new Map<string, string>();
  for (const game of GAMES) {
    const id = (play as Record<string, unknown>)[game.id];
    if (id === playIdFor(game)) ids.set(game.id, id);
  }
  return ids;
}

/**
 * Aplica as fichas da Play da configuração carregada (`loadConfig(...).raw`). Chamar de novo troca a lista;
 * configuração sem a seção `play` (ou `null`) volta para a lista embutida.
 */
export function applyStoreLinks(config: unknown): void {
  const next = parsePlayIds(config);
  const key = (ids: ReadonlyMap<string, string> | null) => (ids ? JSON.stringify([...ids]) : null);
  if (key(next) === key(remotePlayIds)) return; // nada mudou: ninguém precisa se refazer
  remotePlayIds = next;
  for (const listener of playListeners) listener();
}

/** Pacote do jogo na Google Play, pela configuração remota quando ela traz a lista, senão pelo catálogo. */
export function playIdOf(game: GameInfo): string | undefined {
  return remotePlayIds ? remotePlayIds.get(game.id) : game.playId;
}

const subscribePlay = (listener: () => void) => {
  playListeners.add(listener);
  return () => void playListeners.delete(listener);
};
const playSnapshot = () => remotePlayIds;

/** Miniatura de cada jogo, desenhada aqui (sem imagem de outro site: a CSP só aceita o próprio). As cores são do próprio jogo. */
function Art({ id }: { id: string }): ReactNode {
  const box: CSSProperties = { width: 40, height: 40, borderRadius: 11, flex: '0 0 auto', display: 'grid', placeItems: 'center', overflow: 'hidden' };
  if (id === 'dobra') {
    const t = (bg: string): CSSProperties => ({ width: 14, height: 14, borderRadius: 3, background: bg });
    return (
      <span style={{ ...box, background: '#1B1B3A' }}>
        <span style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 14px)', gap: 3 }}>
          <i style={t('#FFE8B8')} />
          <i style={t('#FFB547')} />
          <i style={t('#FF8A5C')} />
          <i style={t('#C93A83')} />
        </span>
      </span>
    );
  }
  if (id === 'paciencia') {
    return (
      <span style={{ ...box, background: '#1E5A4C' }}>
        <b style={{ width: 20, height: 28, borderRadius: 4, background: '#FBF8F1', color: '#C42F3A', font: '700 12px/1 Georgia, serif', display: 'grid', placeItems: 'center' }}>A♥</b>
      </span>
    );
  }
  if (id === 'mahjong') {
    const tile = (x: number, y: number, ch: string, color: string): ReactNode => (
      <b style={{ position: 'absolute', left: x, top: y, width: 16, height: 21, borderRadius: 3, background: '#FBF7EC', boxShadow: '1.5px 2px 0 #B9A983', color, font: '700 12px/21px serif', textAlign: 'center' }}>{ch}</b>
    );
    return (
      <span style={{ ...box, background: '#165B57', position: 'relative' }}>
        {tile(5, 11, '發', '#13805B')}
        {tile(18, 7, '中', '#C4302B')}
      </span>
    );
  }
  return (
    <span style={{ ...box, background: '#FFFDF7', boxShadow: 'inset 0 0 0 2px #2A2B38' }}>
      <span style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 10px)', gridTemplateRows: 'repeat(3, 10px)', font: '800 9px/10px system-ui', color: '#1C1D2B', textAlign: 'center' }}>
        {['5', '', '3', '', '7', '', '', '', '9'].map((d, k) => (
          <i key={k} style={{ fontStyle: 'normal', color: k === 4 ? '#2F5BEA' : undefined, background: k === 4 ? '#CFE0FF' : undefined, borderRadius: 2 }}>
            {d}
          </i>
        ))}
      </span>
    </span>
  );
}

const TEXT = { pt: { title: 'Mais jogos da RacoLabs' }, en: { title: 'More RacoLabs games' } } as const;

/** Faixa compacta com os outros jogos. Abre fora do app instalado (ver appLinkProps). */
export function MoreGames({ lang, current, onOpen, env = browserEnv() }: { lang: Lang; current: string; onOpen?: (id: string) => void; env?: InstallEnv }) {
  // A lista de fichas pode chegar depois, com a configuração remota: a faixa se refaz quando ela muda.
  useSyncExternalStore(subscribePlay, playSnapshot, playSnapshot);
  // Portais (CrazyGames) não aceitam divulgação de outros jogos: a faixa some sem o jogo mudar.
  if (portalBlocks('crossPromo')) return null;
  // No app Android o link vai para a ficha na Play: jogo que ainda não tem ficha não aparece.
  const inPlay = isAndroidShell(env);
  const others = GAMES.filter((g) => g.id !== current && (!inPlay || playIdOf(g)));
  if (others.length === 0) return null;
  return (
    <nav className="rl-more" aria-label={TEXT[lang].title}>
      <span className="rl-more__title">{TEXT[lang].title}</span>
      <span className="rl-more__list">
        {others.map((g) => (
          <a key={g.id} className="rl-more__game" {...appLinkProps(`${g.url}/${lang}/`, { onOpen: () => onOpen?.(g.id), env })}>
            <span aria-hidden="true" style={{ display: 'contents' }}>
              <Art id={g.id} />
            </span>
            <span className="rl-more__name">{g.name[lang]}</span>
          </a>
        ))}
      </span>
    </nav>
  );
}
