import { describe, expect, it } from 'vitest';
import { FallbackConfigSource, loadConfig, StaticConfigSource, type ConfigSource } from './index.ts';

const DEFAULTS = { gapSec: 180, perSession: 4 };
const failing = (message: string): ConfigSource => ({ load: () => Promise.reject(new Error(message)) });

describe('FallbackConfigSource', () => {
  it('fica com a primeira fonte que responde e não consulta as seguintes', async () => {
    let asked = 0;
    const second: ConfigSource = { load: async () => (asked++, { values: { gapSec: 90 } }) };
    const src = new FallbackConfigSource([new StaticConfigSource({ values: { gapSec: 240 } }), second]);
    expect(await src.load()).toEqual({ values: { gapSec: 240 } });
    expect(asked).toBe(0);
  });

  it('fonte que falha passa a vez para a seguinte', async () => {
    const src = new FallbackConfigSource([failing('sem rede'), new StaticConfigSource({ values: { gapSec: 90 } })]);
    expect(await src.load()).toEqual({ values: { gapSec: 90 } });
  });

  it('resposta que não é objeto (página de erro lida como texto, lista, null) também passa a vez', async () => {
    for (const lixo of ['<html>', [1, 2], null, 7]) {
      const src = new FallbackConfigSource([new StaticConfigSource(lixo), new StaticConfigSource({ values: { gapSec: 90 } })]);
      expect(await src.load(), String(lixo)).toEqual({ values: { gapSec: 90 } });
    }
  });

  it('com todas falhando, rejeita com o último erro e loadConfig cai nos padrões', async () => {
    const src = new FallbackConfigSource([failing('sem rede'), failing('arquivo ausente')]);
    await expect(src.load()).rejects.toThrow('arquivo ausente');
    expect(await loadConfig(DEFAULTS, src, { playerId: 'p' })).toEqual({ values: DEFAULTS, groups: {} });
    await expect(new FallbackConfigSource([]).load()).rejects.toThrow('nenhuma fonte');
  });
});

describe('loadConfig: o JSON como veio', () => {
  it('devolve o arquivo inteiro em raw, para quem lê outra seção', async () => {
    const file = { values: { gapSec: 240 }, play: { dobra: 'app.racolabs.dobra' } };
    const cfg = await loadConfig(DEFAULTS, new StaticConfigSource(file), { playerId: 'p' });
    expect(cfg.values.gapSec).toBe(240);
    expect(cfg.raw).toBe(file);
  });

  it('sem fonte, raw fica ausente', async () => {
    expect((await loadConfig(DEFAULTS, failing('sem rede'), { playerId: 'p' })).raw).toBeUndefined();
  });
});
