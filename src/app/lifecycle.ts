/**
 * Ciclo de vida do jogo: quando ele sai da frente do jogador e quando volta. É a ponte fina e trocável:
 * na casca vem do plugin App do Capacitor (`appStateChange`), no navegador da visibilidade da página e
 * nos testes de um objeto falso. Quem decide o que fazer com isso é o AppSession.
 */
import { capacitorOf, type CapacitorAppPlugin, type CapacitorListenerHandle } from './platform.ts';

export interface AppLifecycle {
  /** Chama `listener(true)` quando o jogo volta ao primeiro plano e `listener(false)` quando sai. Devolve como parar. */
  subscribe(listener: (active: boolean) => void): () => void;
}

/** Casca Capacitor: `appStateChange` do plugin App (no Android, onResume e onStop da Activity). */
export function capacitorLifecycle(app: CapacitorAppPlugin): AppLifecycle {
  return {
    subscribe(listener) {
      let stopped = false;
      let handle: CapacitorListenerHandle | null = null;
      const remove = (h: CapacitorListenerHandle): void => {
        try {
          void Promise.resolve(h.remove()).catch(() => {});
        } catch {
          /* a casca já fechou */
        }
      };
      void Promise.resolve()
        .then(() => app.addListener('appStateChange', (state) => !stopped && listener(state.isActive === true)))
        .then((h) => {
          if (stopped) remove(h);
          else handle = h;
        })
        .catch(() => {
          /* plugin ausente: o jogo segue sem os eventos */
        });
      return () => {
        stopped = true;
        if (handle) remove(handle);
        handle = null;
      };
    },
  };
}

type VisibilityDocument = Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;

/** Navegador: a página visível ou escondida (troca de aba, tela bloqueada, app do navegador em segundo plano). */
export function documentLifecycle(doc: VisibilityDocument = document): AppLifecycle {
  return {
    subscribe(listener) {
      const onChange = (): void => listener(doc.visibilityState !== 'hidden');
      doc.addEventListener('visibilitychange', onChange);
      return () => doc.removeEventListener('visibilitychange', onChange);
    },
  };
}

/** Sem eventos: ambiente sem página (testes de servidor, prerender). */
export const NO_LIFECYCLE: AppLifecycle = { subscribe: () => () => {} };

/** Testes: `emit(false)` manda o jogo para segundo plano, `emit(true)` traz de volta. */
export class FakeLifecycle implements AppLifecycle {
  private readonly listeners = new Set<(active: boolean) => void>();
  subscribe(listener: (active: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  emit(active: boolean): void {
    for (const l of [...this.listeners]) l(active);
  }
  get subscribers(): number {
    return this.listeners.size;
  }
}

/** O ciclo de vida certo para onde o jogo roda: casca Capacitor, navegador ou nenhum. */
export function appLifecycle(scope: unknown = globalThis): AppLifecycle {
  const app = capacitorOf(scope)?.Plugins?.App;
  if (app) return capacitorLifecycle(app);
  const doc = (scope as { document?: VisibilityDocument } | null | undefined)?.document;
  return doc && typeof doc.addEventListener === 'function' ? documentLifecycle(doc) : NO_LIFECYCLE;
}
