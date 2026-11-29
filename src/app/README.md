# app

O jogo dentro da casca Capacitor ([`shell/`](../../shell/README.md)) e, pelo mesmo código, no navegador: plataforma e versão do app, ciclo de vida (primeiro plano e segundo plano) e a ligação disso com as travas de anúncio (`jogos-base/ads`) e as métricas (`jogos-base/metrics`).

O jogo não instala nenhum pacote do Capacitor. A casca cria `window.Capacitor` com os plugins nativos prontos; a base lê esse global por interfaces (`CapacitorGlobal`, `CapacitorAppPlugin`), e os testes passam objetos falsos.

## Como o jogo liga

```ts
import { adDecisionData, AD_DEFAULTS, AdsController } from 'jogos-base/ads';
import { analisaContext, AppSession, loadAppInfo, platformOf, type AppInfo } from 'jogos-base/app';
import { AnalisaSink, Metrics } from 'jogos-base/metrics';

let info: AppInfo = { platform: platformOf() };
void loadAppInfo().then((i) => (info = i)); // versão e build chegam depois; o sink lê a cada envio

const metrics = new Metrics({ game: 'dobra', pid, lang, sink: new AnalisaSink({ siteKey, context: () => analisaContext(info) }) });
const ads = new AdsController(provider, AD_DEFAULTS, profile.ad, {
  onChange: (ad) => saveAd(ad),                              // o estado, com os sinais, fica no aparelho
  onDecision: (d) => metrics.track('ad', adDecisionData(d)), // por que um anúncio saiu ou não
});

const session = new AppSession({ ads, metrics, info: () => info });
const stop = session.start(); // no lugar de ads.startSession() + track('session_start') + o flush no visibilitychange
```

A configuração remota, **antes** de `session.start()` (o anúncio de abertura é decidido na abertura, com o que estiver aplicado):

```ts
import { loadAppConfig } from 'jogos-base/app';
import { applyStoreLinks } from 'jogos-base/ui';

void loadAppConfig(AD_DEFAULTS, { site: 'https://dobra.racolabs.app', local: '/config.json', playerId: pid, isNewPlayer, limits: AD_LIMITS }, (cfg) => {
  ads.setConfig(cfg.values);
  metrics.setGroups(cfg.groups);
  applyStoreLinks(cfg.raw); // seção `play`: quais jogos "Mais jogos" oferece no app
});
const stop = session.start();
```

`profile.ad` salvo por uma versão antiga da base (sem os campos novos) é aceito: o `AdsController` completa o que falta.

## Peças

| Peça | O que faz |
| --- | --- |
| `capacitorOf()`, `platformOf()`, `loadAppInfo()` | `web`, `android` ou `ios`; pacote, versão e build pelo plugin App. Nunca rejeita |
| `appLifecycle()` | a ponte: `capacitorLifecycle` (`appStateChange`) na casca, `documentLifecycle` (`visibilitychange`) no navegador, `NO_LIFECYCLE` sem página. `FakeLifecycle` para testes |
| `AppSession` | abre a sessão, registra `session_start`/`session_end`, envia a fila na ida ao segundo plano, decide sessão nova na volta |
| `loadAppConfig(defaults, { site, local, ... }, apply)` | carrega o `config.json` e entrega a `apply`: no navegador, o do próprio site; no app, o do site do jogo pela rede, depois a última resposta guardada no aparelho e por fim o arquivo do pacote. No app, `apply` roda na hora com a cópia guardada e de novo quando a rede responde. É o que deixa mudar número de anúncio e a lista de "Mais jogos" sem versão nova (ver [`shell/README.md`](../../shell/README.md)). `appConfigSource` é só a fonte, para quem chama `loadConfig` por conta própria |
| `analisaContext(info)` | o `context` do `AnalisaSink`: `platform`, `framework: 'capacitor'` e `app: { id, version, build }` |

## Sinais e para que decisão cada um serve

Tudo vive no `PlayerAdState`, só no aparelho, salvo pelo `onChange`. Nada disso vai à rede de anúncio (o contrato em `src/ads/contract.test.ts` reprova).

| Sinal | Como é calculado | Decisão |
| --- | --- | --- |
| `sessionsByDay` | sessões por dia, últimos 7 dias; conta na abertura e na volta depois de `sessionGapSec` (30 min) | base do `sessionTrendFalling` |
| `sessionTrendFalling` | média dos últimos 3 dias abaixo da metade da média dos 7 (com 7 dias ou mais de casa) | jogador esfriando: intervalo entre intersticiais ×2 |
| `quitsAfterAd`, `quitAfterAdCount7d` | foi para segundo plano com o intersticial na tela ou até `quitAfterAdSec` (30 s) depois de ele fechar, e ficou fora `quitAwaySec` (2 min) ou mais. A suspeita (`pendingQuitAt`) fica salva e vale mesmo se o app for fechado | 2 ou mais em 7 dias: intervalo ×1,5 |
| `interstitialsThisSession` | zera a cada sessão nova (não a cada volta rápida) | limite por sessão (`perSession`) |
| `lastBackgroundAt` | carimbo da última ida ao segundo plano | sessão nova ou não; app open "só na volta depois de 4 horas" |
| `lastAppOpenAt`, `appOpensToday` | carimbo e contagem do anúncio de abertura | app open "no máximo 1 por dia" (`appOpenBlock`) |

Os limiares são configuração remota (`AD_DEFAULTS`, `AD_LIMITS`): `sessionGapSec`, `quitAfterAdSec`, `quitAwaySec`, `appOpenAwaySec`, `appOpenPerDay`.

## Eventos

Dados sempre no formato que `sanitizeData` aceita: rótulos curtos, números e booleanos. Sem identificador de publicidade, sem dado pessoal; o único id é o anônimo do aparelho (`pid`).

| Evento | Quando | Dados | Para ver no painel |
| --- | --- | --- | --- |
| `session_start` | abertura e volta depois de `sessionGapSec` | `platform`, `appVersion`, `cold`, `awaySec`, `sessionsToday`, `trendFalling`, `quit7d` | sessões por plataforma e versão; quanto do público está com intervalo alongado |
| `session_end` | toda ida ao segundo plano (num WebView é o único momento confiável) | `durationSec` (só o tempo na frente), `games`, `interstitials`, `duringAd`, `sinceAdSec` | duração da sessão e saídas coladas em anúncio |
| `ad` | todo pedido de anúncio, mostrado ou não | `format` (`interstitial`, `rewarded`, `app_open`), `outcome`, `block`, `placement`, `provider`, `mult`, `nSession`, `nDay`, `trendFalling`, `quit7d`, `awaySec` | por que um anúncio saiu ou não |

`outcome` do evento `ad`:

- `shown` (intersticial, app open), `earned`, `dismissed` (premiado): apareceu.
- `blocked`: uma trava segurou; `block` diz qual (`first-day`, `too-few-games`, `short-game`, `frustrated`, `gap`, `after-rewarded`, `session-cap`, `day-cap`, `payer`, `game-cap`, `no-return`, `short-away`, `not-ready`).
- `failed`, `unavailable`: as travas liberaram, mas a rede não entregou.
- `quit`: saída confirmada depois de um intersticial (`awaySec` diz quanto tempo fora).

`not-ready` é a última trava conferida. Sem fornecedor de anúncio (`provider: none`, a casca antes do AdMob), `blocked` com `block: not-ready` quer dizer "todas as travas liberariam": dá para ver no painel o que as regras fariam antes de ligar o anúncio de verdade.

Se o jogador volta antes de `sessionGapSec`, a sessão continua com o mesmo `sid` e o próximo `session_end` substitui o anterior (o painel fica com o de maior `durationSec` por `sid`).

## Limites conhecidos

- Sem rede na hora do envio, os eventos ficam na fila em memória e se perdem se o app for encerrado. Fila persistente não foi feita.
- O Analisa recusa a origem do app (`https://localhost`) até ela entrar nas origens permitidas de cada jogo no painel.
- App open: o `AppSession` chama `ads.appOpenOnReturn(awaySec)` na abertura e em cada volta. Só aparece com fornecedor que tenha `appOpen` (AdMob, na casca), no máximo 1 por dia e só depois de 4 horas fora; volta curta não gera evento.
