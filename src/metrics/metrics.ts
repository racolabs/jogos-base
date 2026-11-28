/**
 * Métricas sem cookie: o jogo registra eventos agregáveis (sessão, partida, anúncio, desafio do dia)
 * identificados só pelo id anônimo do aparelho. Nada de conta, e-mail, IP ou identificador de publicidade.
 */
export const METRICS_SCHEMA = 1;

export type EventType =
  | 'session_start'
  | 'session_end'
  | 'game_start'
  | 'game_end'
  | 'ad'
  | 'reward'
  | 'daily_complete'
  | 'setting';

export type EventValue = number | boolean | string;

export interface MetricsEvent {
  v: typeof METRICS_SCHEMA;
  /** Id único do evento (o destino usa para não gravar duas vezes no reenvio). */
  id: string;
  game: string;
  type: EventType;
  /** ms desde 1970 (relógio do aparelho). */
  at: number;
  /** Id anônimo do aparelho (anonymousPlayerId). */
  pid: string;
  /** Id aleatório da sessão. */
  sid: string;
  lang: string;
  /** Grupos A/B sorteados pela configuração. */
  groups: Record<string, string>;
  data: Record<string, EventValue>;
}

/** Para onde os eventos vão. Devolve true se o lote foi aceito; false mantém o lote para tentar de novo. */
export interface MetricsSink {
  send(batch: MetricsEvent[]): Promise<boolean> | boolean;
}

/** Texto só pode ser um rótulo curto (ex.: "rewarded", "continue", "pt"). Qualquer outra coisa é descartada. */
const LABEL = /^[a-z0-9_.:-]{1,40}$/i;

/** Mantém só números finitos, booleanos e rótulos curtos. E-mail, frase ou objeto não passam. */
export function sanitizeData(data: Record<string, unknown>): Record<string, EventValue> {
  const out: Record<string, EventValue> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!LABEL.test(key)) continue;
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    else if (typeof value === 'boolean') out[key] = value;
    else if (typeof value === 'string' && LABEL.test(value)) out[key] = value;
  }
  return out;
}

export interface MetricsOptions {
  game: string;
  pid: string;
  lang: string;
  groups?: Record<string, string>;
  sink: MetricsSink;
  /** Envia ao juntar este número de eventos. */
  batchSize?: number;
  /** Teto da fila: o mais antigo sai primeiro (protege a memória sem rede). */
  maxQueue?: number;
  now?: () => number;
  sessionId?: string;
}

export class Metrics {
  private queue: MetricsEvent[] = [];
  private sending: Promise<void> | null = null;
  private again = false;
  private readonly opts: Required<Omit<MetricsOptions, 'groups' | 'sessionId'>> & { groups: Record<string, string> };
  private currentSid: string;

  constructor(opts: MetricsOptions) {
    this.opts = { batchSize: 20, maxQueue: 200, now: Date.now, groups: {}, ...opts };
    this.currentSid = opts.sessionId ?? randomSid();
  }

  /** Id da sessão atual. */
  get sid(): string {
    return this.currentSid;
  }

  /**
   * Começa outra sessão sem recarregar a página: o app que volta do segundo plano depois de muito tempo.
   * Os eventos já na fila ficam com o id da sessão em que nasceram.
   */
  newSession(sessionId: string = randomSid()): string {
    this.currentSid = sessionId;
    return this.currentSid;
  }

  setGroups(groups: Record<string, string>): void {
    this.opts.groups = { ...groups };
  }

  setLang(lang: string): void {
    this.opts.lang = lang;
  }

  track(type: EventType, data: Record<string, unknown> = {}): void {
    const { game, pid, lang, groups, now, maxQueue, batchSize } = this.opts;
    this.queue.push({ v: METRICS_SCHEMA, id: randomSid(), game, type, at: now(), pid, sid: this.sid, lang, groups: { ...groups }, data: sanitizeData(data) });
    if (this.queue.length > maxQueue) this.queue.splice(0, this.queue.length - maxQueue);
    if (this.queue.length >= batchSize) void this.flush();
  }

  get pending(): number {
    return this.queue.length;
  }

  /**
   * Envia o que está na fila. Chame também quando o jogo sai da frente: na web, ao esconder a página
   * (visibilitychange); no app, na ida ao segundo plano (num WebView os eventos da página não são confiáveis).
   * O AppSession de `jogos-base/app` faz isso nos dois casos.
   */
  flush(): Promise<void> {
    // Envio em andamento: o que entrou na fila depois vai logo em seguida, no mesmo esvaziamento
    // (na ida ao segundo plano pode não haver outra chance).
    if (this.sending) {
      this.again = true;
      return this.sending;
    }
    if (this.queue.length === 0) return Promise.resolve();
    this.sending = this.drain().finally(() => {
      this.sending = null;
    });
    return this.sending;
  }

  /** Envia a fila toda, um lote por vez. Para no primeiro lote recusado: ele fica na fila para a próxima. */
  private async drain(): Promise<void> {
    do {
      this.again = false;
      while (this.queue.length > 0) {
        const batch = this.queue.slice(0, this.opts.batchSize);
        let ok = false;
        try {
          ok = await this.opts.sink.send(batch);
        } catch {
          ok = false;
        }
        if (!ok) return;
        const sent = new Set(batch.map((e) => e.id));
        this.queue = this.queue.filter((e) => !sent.has(e.id));
      }
    } while (this.again);
  }
}

function randomSid(): string {
  const c = globalThis.crypto;
  return c?.randomUUID ? c.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
}
