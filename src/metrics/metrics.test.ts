import { describe, expect, it } from 'vitest';
import { AnalisaSink, HttpSink, Metrics, sanitizeData, type MetricsEvent, type MetricsSink } from './index.ts';

class MemorySink implements MetricsSink {
  batches: MetricsEvent[][] = [];
  ok = true;
  send(batch: MetricsEvent[]) {
    if (this.ok) this.batches.push(batch);
    return this.ok;
  }
}

const make = (sink: MetricsSink, extra = {}) =>
  new Metrics({ game: 'dobra', pid: 'pid-123456789012345', lang: 'pt', sink, batchSize: 3, now: () => 1000, sessionId: 's1', ...extra });

describe('sanitizeData', () => {
  it('só número, booleano e rótulo curto passam', () => {
    expect(
      sanitizeData({ score: 1200, won: true, format: 'rewarded', email: 'rafael@exemplo.com', text: 'uma frase com espaço', nan: Number.NaN, obj: { a: 1 } }),
    ).toEqual({ score: 1200, won: true, format: 'rewarded' });
  });
  it('chave estranha também cai', () => {
    expect(sanitizeData({ 'nome completo': 'x', ok: 1 })).toEqual({ ok: 1 });
  });
});

describe('Metrics', () => {
  it('monta o evento com esquema, jogo, id anônimo, sessão, idioma e grupos', async () => {
    const sink = new MemorySink();
    const m = make(sink, { groups: { gap: 'b' } });
    m.track('game_end', { score: 900, maxTile: 128 });
    await m.flush();
    expect(sink.batches[0]![0]).toEqual({
      v: 1, id: expect.any(String), game: 'dobra', type: 'game_end', at: 1000, pid: 'pid-123456789012345', sid: 's1', lang: 'pt', groups: { gap: 'b' }, data: { score: 900, maxTile: 128 },
    });
  });

  it('envia sozinho ao completar o lote', async () => {
    const sink = new MemorySink();
    const m = make(sink);
    m.track('game_start');
    m.track('game_start');
    expect(sink.batches).toHaveLength(0);
    m.track('game_start');
    await Promise.resolve();
    expect(sink.batches).toHaveLength(1);
    expect(m.pending).toBe(0);
  });

  it('sem rede, guarda e reenvia depois', async () => {
    const sink = new MemorySink();
    sink.ok = false;
    const m = make(sink);
    m.track('ad', { format: 'interstitial' });
    await m.flush();
    expect(m.pending).toBe(1);
    sink.ok = true;
    await m.flush();
    expect(sink.batches.flat()).toHaveLength(1);
    expect(m.pending).toBe(0);
  });

  it('a fila tem teto e descarta o mais antigo', () => {
    const sink = new MemorySink();
    sink.ok = false;
    const m = make(sink, { batchSize: 1000, maxQueue: 5 });
    for (let i = 0; i < 8; i++) m.track('setting', { i });
    expect(m.pending).toBe(5);
  });

  it('erro no envio não quebra o jogo', async () => {
    const m = make({ send: () => Promise.reject(new Error('offline')) });
    m.track('session_start');
    await expect(m.flush()).resolves.toBeUndefined();
    expect(m.pending).toBe(1);
  });

  it('flush esvazia a fila inteira, lote por lote (na ida ao segundo plano pode não haver outra chance)', async () => {
    const sink = new MemorySink();
    sink.ok = false;
    const m = make(sink, { batchSize: 3 });
    for (let i = 0; i < 7; i++) m.track('setting', { i });
    await m.flush();
    expect(m.pending).toBe(7);
    sink.ok = true;
    await m.flush();
    expect(sink.batches.map((b) => b.length)).toEqual([3, 3, 1]);
    expect(m.pending).toBe(0);
  });

  it('evento que entra com um envio em andamento vai no mesmo flush, sem repetir nada', async () => {
    let release: (ok: boolean) => void = () => {};
    const sent: MetricsEvent[][] = [];
    const slow: MetricsSink = {
      send: (batch) => {
        sent.push(batch);
        return sent.length === 1 ? new Promise<boolean>((resolve) => (release = resolve)) : true;
      },
    };
    const m = make(slow, { batchSize: 10 });
    m.track('game_start');
    const first = m.flush();
    m.track('session_end');
    const second = m.flush();
    release(true);
    await Promise.all([first, second]);
    expect(sent.map((b) => b.map((e) => e.type))).toEqual([['game_start'], ['session_end']]);
    expect(m.pending).toBe(0);
  });

  it('newSession troca o id da sessão só dos próximos eventos', async () => {
    const sink = new MemorySink();
    const m = make(sink, { batchSize: 10 });
    m.track('session_end');
    expect(m.newSession('s2')).toBe('s2');
    m.track('session_start');
    await m.flush();
    expect(sink.batches.flat().map((e) => [e.type, e.sid])).toEqual([
      ['session_end', 's1'],
      ['session_start', 's2'],
    ]);
    expect(m.newSession()).not.toBe('s2');
  });
});

describe('HttpSink', () => {
  const event = { v: 1, id: 'e1', game: 'dobra', type: 'session_start', at: 1, pid: 'p', sid: 's', lang: 'pt', groups: {}, data: {} } as MetricsEvent;

  it('usa sendBeacon quando o navegador aceita', async () => {
    const sent: string[] = [];
    const sink = new HttpSink('/m', { beacon: (url) => (sent.push(url), true), fetchFn: () => Promise.reject(new Error('não devia')) });
    expect(await sink.send([event])).toBe(true);
    expect(sent).toEqual(['/m']);
  });

  it('cai para fetch sem cookies quando não há beacon', async () => {
    let init: RequestInit | undefined;
    const sink = new HttpSink('/m', { beacon: null, fetchFn: async (_u, i) => ((init = i), new Response(null, { status: 204 })) });
    expect(await sink.send([event])).toBe(true);
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', keepalive: true });
    expect(JSON.parse(String(init?.body))).toEqual([event]);
  });

  it('resposta de erro devolve false (o lote fica na fila)', async () => {
    const sink = new HttpSink('/m', { beacon: null, fetchFn: async () => new Response(null, { status: 503 }) });
    expect(await sink.send([event])).toBe(false);
  });
});

describe('AnalisaSink', () => {
  const ev = (type: MetricsEvent['type'], data: MetricsEvent['data'] = {}): MetricsEvent => ({
    v: 1, id: `id-${type}`, game: 'dobra', type, at: 1000, pid: 'pid-1', sid: 'sid-1', lang: 'pt', groups: { gap: 'b' }, data,
  });
  const page = () => ({ path: '/pt/', url: 'https://dobra.racolabs.app/pt/', referrer: 'https://google.com/', search: '?utm_source=insta&x=1' });

  it('converte para o protocolo v1: chave, ids estáveis, propriedades planas e page_view no início da sessão', () => {
    const sink = new AnalisaSink({ siteKey: 'pk_test', now: () => 5000, page });
    const body = JSON.parse(sink.body([ev('session_start'), ev('game_end', { score: 900 })]));
    expect(body).toMatchObject({ site_key: 'pk_test', sent_at: 5000, context: { platform: 'web', framework: 'web', locale: 'pt-BR' } });
    expect(body.batch).toEqual([
      { id: 'id-session_start.pv', event: 'page_view', ts: 1000, anon_id: 'pid-1', session_id: 'sid-1', path: '/pt/', url: 'https://dobra.racolabs.app/pt/', referrer: 'https://google.com/', utm: { source: 'insta' }, props: { game: 'dobra', lang: 'pt', ab_gap: 'b' } },
      { id: 'id-session_start', event: 'session_start', ts: 1000, anon_id: 'pid-1', session_id: 'sid-1', path: '/pt/', props: { game: 'dobra', lang: 'pt', ab_gap: 'b' } },
      { id: 'id-game_end', event: 'game_end', ts: 1000, anon_id: 'pid-1', session_id: 'sid-1', path: '/pt/', props: { game: 'dobra', lang: 'pt', ab_gap: 'b', score: 900 } },
    ]);
  });

  it('manda como text/plain sem cookie e devolve false se falhar', async () => {
    const calls: RequestInit[] = [];
    const ok = new AnalisaSink({ siteKey: 'pk', page, fetchFn: (async (_u: string, init: RequestInit) => (calls.push(init), { ok: true })) as unknown as typeof fetch });
    expect(await ok.send([ev('game_start')])).toBe(true);
    expect(calls[0]).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'text/plain' }, credentials: 'omit', keepalive: true });
    const bad = new AnalisaSink({ siteKey: 'pk', page, fetchFn: (async () => { throw new Error('rede'); }) as unknown as typeof fetch });
    expect(await bad.send([ev('game_start')])).toBe(false);
  });
});
