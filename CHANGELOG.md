# Changelog

## Casca iOS (sem versão nova do pacote)

- **Anúncios no app iOS** (`shell/build-ios.ts`): o simulador sai com os ids de teste do Google e o `--archive`, com os de `<jogo>.ios.env`. O Bingo fica sem AdMob no iOS (`anunciosIos: false`) até ter app lá.
- **Banner no topo** (patch do plugin de AdMob): no iOS o banner `TOP_CENTER` com margem saía da tela por cima.
- **Links de ajuda**: "Como jogar" e "Estratégias" não abriam no app iOS; agora abrem numa folha por cima do jogo.

## 0.20.1

- **AdSense** (`jogos-base/ads`): o script do Google troca `window.adsbygoogle` por outro objeto quando carrega, e o `AdSenseProvider` seguia escrevendo na fila antiga. Depois disso, pedidos de tela cheia e de premiado se perdiam (e a promessa não terminava), e a mudança de consentimento não chegava à rede. Agora ele usa sempre o objeto atual. O banner não era afetado. O AdMob (app) também não. **Para o jogo adotar**: só subir a versão da base.
- **Casca**: o Bingo passa a ter anúncio.

## 0.20.0

AdMob preparado para o iOS. O projeto iOS (`cap add ios`) não entra aqui, só a parte de anúncio.

- **Blocos de teste por plataforma** (`jogos-base/ads`): os blocos de teste do Android não carregam no iOS. `ADMOB_TEST_UNITS_IOS` e `adMobTestUnits(platform)` trazem os do iOS. O `AdMobProvider` ganha a opção `platform` (padrão `android`), e o `adMobFromEnv` a lê do Capacitor (`getPlatform()`). O jogo não muda nada.
- **Casca** (`shell/lib/game.ts`): `adMobBuild(variant, env, platform)` com o App ID de teste do iOS (`ADMOB_TEST_APP_ID_IOS`) no debug. O release recusa App ID de teste das duas plataformas. `adMobEnvFile` aponta onde ficam os ids reais: `<jogo>.ios.env` na pasta de release, com os mesmos nomes de variável do Android.
- **Info.plist**: `infoPlistWithAdMob(plist, appId)` grava `GADApplicationIdentifier` e as 50 redes `SKAdNetworkItems` que o Google pede (`ADMOB_SKADNETWORKS`, lista de 30/01/2026). Reescreve essas chaves a cada build, sem duplicar, e falha se o plist pedir rastreio (`NSUserTrackingUsageDescription`): os jogos não usam ATT, o anúncio continua não personalizado.
- **Patch do plugin** (`shell/patches`): o app open do iOS também não aceitava `npa`. Agora aceita, como no Android. O Swift não foi compilado aqui (Windows); confira no primeiro build no Xcode.
- Ainda falta, com o projeto iOS: chamar essas funções no `build.ts` (veja "Anúncios no iOS" em `shell/README.md`) e criar o app e os blocos do iOS no AdMob.

## 0.19.0

Configuração remota de verdade dentro do app: número de anúncio e a lista de "Mais jogos" mudam sem publicar versão nova.

- **O problema**: no app a página vem do pacote, então o `/config.json` que o jogo lia era o arquivo do dia do build. Afinar a frequência de anúncio ou incluir um jogo em "Mais jogos" pedia APK novo.
- **`loadAppConfig(defaults, { site, local, ... }, apply)`** (`jogos-base/app`): no navegador, o `config.json` do próprio site, como antes. No app, primeiro o `config.json` do site do jogo pela rede; sem resposta (sem rede, tempo esgotado, site fora do ar, leitura bloqueada, resposta que não é JSON), a última resposta do site guardada no aparelho; e, para quem nunca falou com o site, o arquivo do pacote. Sem cookie nem identificador no pedido. `appConfigSource` é a mesma ordem como `ConfigSource`.
- **A cópia guardada é aplicada na hora**, antes de a rede responder: o anúncio de abertura, que é decidido no instante em que o app abre, sai com o que o site mandou da última vez (antes saía sempre com os padrões embutidos). Mudança em `appOpenPerDay`, `appOpenAwaySec` ou `appOpenWaitSec` vale, por jogador, a partir da segunda abertura; o resto vale já na primeira. O jogo chama `loadAppConfig` antes de `session.start()`.
- **`FallbackConfigSource`** (`jogos-base/config`): tenta as fontes na ordem e fica com a primeira que devolver um objeto.
- **`loadConfig` devolve `raw`**: o JSON como veio, para quem lê outra seção do mesmo arquivo. Ausente quando a fonte falhou.
- **Fichas da Play pela configuração** (`jogos-base/ui`): `applyStoreLinks(cfg.raw)` lê a seção `play` (`{ "sudoku": "app.racolabs.sudoku" }`). Quando a seção existe, ela é a lista inteira do app (jogo fora dela some de "Mais jogos"); sem ela, vale o `playId` embutido em `GAMES`. Só aceita jogo do catálogo com o pacote exato daquele jogo (`app.racolabs.<id>`): a Play não reserva prefixo, então qualquer coisa mais frouxa deixaria um arquivo adulterado apontar para o app de outra pessoa. `MoreGames` se refaz quando a lista chega; `playUrl` usa a mesma lista. No navegador e na casca Windows nada muda.
- Os valores de `values` continuam passando por `AD_LIMITS`: o que vier fora da faixa é ignorado.
- **Para o jogo adotar**: trocar o `loadConfig(AD_DEFAULTS, new HttpConfigSource('/config.json'), ...)` por `loadAppConfig` (antes de `session.start()`), chamar `applyStoreLinks(cfg.raw)` e, no `Caddyfile`, mandar `Access-Control-Allow-Origin "*"` no `/config.json` (o app roda em `https://localhost`). Sem o cabeçalho o app segue funcionando com o arquivo do pacote. Passo a passo em `shell/README.md`.
- Continua exigindo versão nova: jogo que ainda não está no catálogo (nome e miniatura são código), ids do AdMob e permissões.

## 0.18.0

AdMob no app, atrás do `AdProvider`, e "outros jogos" abrindo a loja dentro do app. (#33)

- **`AdMobProvider`** (`jogos-base/ads`): banner, intersticial, premiado e app open pelo plugin de AdMob da casca Capacitor. O jogo não instala o plugin: a base o lê em `window.Capacitor.Plugins.AdMob` pela interface `AdMobBridge`. `adMobFromEnv(import.meta.env)` devolve `{ ads, consent }` na casca e `null` fora dela.
- **UMP antes do primeiro anúncio**: `UmpConsentProvider` implementa `ConsentProvider` sobre o `UmpBridge` (`capacitorUmpBridge` adapta o plugin). O SDK de anúncio só inicia depois de o UMP liberar (`canRequestAds`); sem liberação, nenhum pedido sai.
- **Não personalizado por padrão**: todo pedido leva `npa`, inclusive o de app open. O app nunca chega a `personalized` hoje, porque o plugin não expõe os propósitos TCF.
- **Idade desconhecida** (`UNKNOWN_AGE_AD_POLICY`, o padrão do app): tag de público infantil, tag de menor de idade e só anúncio de classificação livre. O jogo que souber que o jogador é adulto passa outra política.
- **IDs**: com `VITE_ADS_TEST=1`, os blocos de teste do Google (`ADMOB_TEST_UNITS`); os reais só por `VITE_ADMOB_BANNER`, `VITE_ADMOB_INTERSTITIAL`, `VITE_ADMOB_REWARDED` e `VITE_ADMOB_APP_OPEN` no build. Nenhum ID real no repositório.
- **Banner**: nativo, ancorado no espaço que o jogo reserva (320x50). Some quando o espaço rola, é coberto por outra tela ou sai da página; volta quando o espaço reaparece no mesmo lugar, sem novo pedido.
- **App open**: `AdProvider.appOpen` (opcional) carrega e mostra; `AdsController.appOpenOnReturn(awaySec)` aplica a regra (1 por dia, só na volta depois de 4 horas, nunca para quem pagou nem no primeiro dia) e o `AppSession` chama na abertura e em cada volta. Novo `appOpenWaitSec` (3): quanto esperar o anúncio carregar antes de seguir sem ele.
- **Casca** (`shell/`): plugin `@capacitor-community/admob` 8.5.1 com um patch (`shell/patches`) para o app open aceitar `npa`; App ID do AdMob no manifesto por jogo (`game.properties`); permissão `AD_ID` removida; debug sai sempre com os ids de teste do Google (`adMobBuild`).
- **Outros jogos na loja**: `GameInfo.playId` (pacote na Google Play). Na casca Android (user agent `RacoLabsAndroid/`), `appLinkProps` troca o site pela ficha na Play e `MoreGames` esconde o jogo sem ficha, em vez de cair no site. Dobra e Paciência têm `playId`; Sudoku e Mahjong ainda não. Web e casca Windows não mudam; a regra `crossPromo` do portal continua.
- Contrato (`contract.test.ts`): `AdMobProvider` entra com harness próprio, e o pedido de app open é conferido como os outros.

## 0.17.0

Casca Capacitor Android comum e os sinais para decidir quando mostrar anúncio. (#32)

- **`shell/`** (não vai no pacote): um projeto Capacitor 8 para todos os jogos. `node build.ts <jogo>` lê `games.json` (pacote, nome, cores, ícone), gera o `dist` do jogo sem AdSense e sem service worker e sai com o APK de debug em `artefatos/<jogo>/`. Dobra e Paciência saem da mesma casca. Só debug: nada assina para a loja nem envia nada. Detalhes em `shell/README.md`.
- **`jogos-base/app`** (novo): `platformOf`/`loadAppInfo` (web, android ou ios; versão do app), `appLifecycle` (plugin App do Capacitor na casca, visibilidade da página no navegador, `FakeLifecycle` nos testes) e `AppSession`, que liga o ciclo de vida ao `AdsController` e às métricas. O jogo não instala pacote do Capacitor: a base lê `window.Capacitor` por interfaces.
- **Sinais calculados** (`src/ads/signals.ts`): `sessionTrendFalling` e `quitAfterAdCount7d` existiam no `PlayerAdState` e pesavam no intervalo, mas nada os calculava. Agora saem do histórico de sessões por dia (7 dias) e das saídas logo depois de intersticial, guardados no próprio `PlayerAdState`. Estado salvo por versão antiga é aceito (`normalizePlayerAdState`).
- **`AdsController`**: `appBackgrounded()`, `appForegrounded()` (sessão nova depois de `sessionGapSec`, confirma a saída depois de anúncio), `adShowing`, `onDecision` (todo pedido de anúncio, mostrado ou não, com o motivo do bloqueio) e `adDecisionData` para o evento `ad`. `betweenGames(placement)` e `watchRewarded({ placement })` levam o lugar do pedido.
- **App open** (encaixe para a #33): carimbos `lastBackgroundAt`, `lastAppOpenAt` e `appOpensToday`, regra pura `appOpenBlock` (1 por dia, só na volta depois de 4 horas) e `AdsController.appOpenBlock()`/`appOpenResult()`. `AdProvider` não mudou.
- **`AdConfig`**: `sessionGapSec` (1800), `quitAfterAdSec` (30), `quitAwaySec` (120), `appOpenAwaySec` (14400) e `appOpenPerDay` (1), com faixas em `AD_LIMITS`.
- **Métricas**: `AnalisaSink` aceita `context` (plataforma, framework e versão do app; antes era `platform: 'web'` fixo). `Metrics.newSession()` troca o `sid` sem recarregar a página. `Metrics.flush()` agora esvazia a fila inteira, lote por lote, e o que entra durante um envio vai no mesmo flush (na ida ao segundo plano pode não haver outra chance).
- Para o jogo adotar: trocar `ads.startSession()`, o `track('session_start')` e o flush no `visibilitychange` por `new AppSession({ ads, metrics }).start()`, e os `track('ad', ...)` manuais por `onDecision`. Exemplo em `src/app/README.md`. **Atenção no painel**: com `onDecision`, o evento `ad` de intersticial passa a sair também quando não mostrou; impressão é `outcome = shown`.

## 0.16.0

"Sobre o jogo" visível e raiz com texto, para as páginas que levam anúncio não serem só o jogo (o AdSense recusou racolabs.app por "conteúdo de baixo valor"). Opcional; quem não usa não muda nada.

- `about` (`SeoGame`): por idioma, seções e perguntas frequentes num `<section class="rl-about">` logo **depois** do `<div id="root">`, então o texto continua na página depois que o app monta (o texto dentro do `#root` some). Só em `/pt/` e `/en/`; variações não levam. Com `faq`, a página inicial ganha `FAQPage`. Estilo embutido (`ABOUT_CSS`) usa as variáveis do jogo (`--ink`, `--muted`, `--font-ui`) e devolve a seleção de texto dentro do bloco.
- `prerender({ rootIndex: true })`: reescreve também o `index.html` da raiz com o texto da página inicial do `defaultLocale` e `canonical` para ela. A raiz continua escolhendo o idioma pelo navegador (sem redirecionamento), mas quem chega em `/` sem JavaScript deixa de ver uma página vazia. Sem o "Sobre", para o PWA instalado e os apps (que abrem `/`) não ganharem texto embaixo do jogo. Fora do sitemap.
- `validateGame` recusa `about` sem seções, seção vazia, título vazio e pergunta sem resposta.

## 0.15.0

Navegação de quem joga: `HelpMore`, o "Ajuda e mais" do menu/configurações. Opcional; quem não usa não muda nada. As páginas "Como jogar" e "Estratégias" e as variações só tinham link no HTML pré-renderizado, que some quando o jogo carrega.

- `HelpMore` (`jogos-base/ui`): links para as páginas de conteúdo (`articles`), a privacidade (opcional, em grupo próprio, via `privacy`; `PRIVACY_PATHS` é o caminho dos jogos RacoLabs) e "Outros jogos" (reaproveita `MoreGames`). Textos em pt/en, alvos de toque de 44 px, foco visível e aviso "(abre em nova aba)" para leitor de tela. `helpLinksOf(game, lang, privacy?)` devolve os mesmos links sem React.
- Fonte única: os caminhos saem dos mesmos `articles` que o `seo` usa no build; o jogo passa esse objeto, sem repetir slug.
- **Sem variações (/pt/dificil/, /pt/flor/...) de propósito**: cada uma é a própria SPA, e abri-la noutra aba deixaria duas abas gravando o mesmo perfil no localStorage (a última sobrescreve estatísticas, sequência e partida salva). O jogo já tem seletor de modo/dificuldade; as páginas de variação seguem no `seo` e no site do estúdio. (Alternativa descartada: reidratar o perfil num listener de `storage`, que exigiria mudar o armazenamento de cada jogo.)
- **Offline**: as páginas de conteúdo ficam fora do fallback do service worker, então sem rede abririam a tela de erro do navegador. Com `navigator.onLine === false` (escuta `online`/`offline`) os links aparecem desabilitados com a nota "precisa de internet" / "needs internet".
- Sempre em nova aba (`target="_blank" rel="noopener"`): as páginas são documentos fora do app, e abrir na mesma aba descartaria a partida em andamento. O `onOpen(kind, alvo)` opcional serve à métrica do jogo; nenhum dado novo é coletado e nada é carregado de outro host (CSP e anúncios intactos).
- Perfil de portal: com `externalLinks` bloqueado (CrazyGames) o componente inteiro some, porque o pacote do portal não leva as páginas; com `crossPromo` bloqueado some só "Outros jogos".
- `SHELL_CSS`: `.rl-help` já vem como cartão (fundo `--surface`, raio 20, mesmo padrão dos grupos de Configurações), mais `rl-sr` (texto só para leitor de tela) e foco visível nos cartões de `MoreGames`. O jogo não precisa de CSS próprio.

## 0.14.0

SEO, onda 1: conteúdo indexável, links cruzados e leitura por IA. Tudo é opção nova de `SeoGame`; sem elas o resultado só muda no `robots.txt` (robôs nomeados) e no novo `llms.txt`.

- `articles`: páginas de conteúdo (como jogar, estratégias, perguntas) em HTML puro, com `Article`, `BreadcrumbList` e `FAQPage`, trilha visível, botão para jogar e links para as outras páginas, variações e outros jogos. Entram no sitemap e no `llms.txt`; as páginas do jogo ganham a lista "Guias".
- `otherGames` + `RACOLABS_GAMES`: "Outros jogos" em todas as páginas (sem o próprio jogo). `studio` + `RACOLABS_STUDIO`: `BreadcrumbList` estúdio › jogo › página em todas as páginas.
- Variações com subpasta no `slug` (`diario/2026-11-08`), `html` próprio (não escapado, sem `<script>`) e `llms: false`.
- `robots.txt` nomeia Googlebot, Bingbot, GPTBot, OAI-SearchBot, ChatGPT-User, PerplexityBot, ClaudeBot, Claude-SearchBot, Google-Extended e Applebot-Extended, todos liberados; `llms.txt` (llmstxt.org) gerado do mesmo `SeoGame`.
- `navigateFallbackDenylist(game)`: o service worker para de trocar páginas de conteúdo e privacidade pelo `index.html` do jogo.
- `jogos-base/daily/node`: o módulo `daily` compilado em JS, para o prerender gerar o mesmo desafio do dia que o navegador.

## 0.13.0

Adaptador do CrazyGames atrás do `AdProvider`, para gerar o build do portal sem mudar o jogo. (#44)

- `CrazyGamesProvider` (`jogos-base/ads`): SDK HTML5 v3 do portal só por aqui, atrás da interface. Intersticial = `midgame`, premiado = `rewarded` (prêmio só no `adFinished`; `adError` nunca premia), banner responsivo no espaço que o jogo reserva. Carrega `sdk.crazygames.com/crazygames-sdk-v3.js`, espera o `init()` e só usa o SDK nos ambientes `crazygames` e `local`. Sem o SDK (script bloqueado, domínio fora do portal, tempo esgotado) tudo vira no-op seguro. Um anúncio por vez; `adsDisabled` (Basic Launch, modo infantil) desliga só o formato que recebeu o erro e o bloqueador de anúncio derruba o premiado, escondendo o botão; o tempo de espera do premiado é maior (60 s) e para no `adStarted`; `onPause`/`onResume` saem quando o anúncio de fato começa e termina.
- `AdProvider.portal` (opcional) e `portalOf(provider)`: `loadingStart/Stop`, `gameplayStart/Stop`, `happyTime`, `audioMuted()` e `onAudioMutedChange`. Providers sem portal seguem iguais; `portalOf` devolve um objeto que não faz nada.
- Perfil do portal: `CRAZYGAMES_PROFILE`, `activatePortal`, `portalBlocks`, `portalProfileFromEnv` e `crazyGamesFromEnv` (`VITE_PORTAL=crazygames`). Com o perfil ativo, `MoreGames` some, `useInstall` fica `unsupported` e o `Feedback` cala o som quando o portal pede silêncio, sem o código das telas mudar.
- Contrato de anúncio: harness do CrazyGames. O SDK não tem flag de personalização, então o pedido leva só o formato e funções de retorno; qualquer dado a mais reprova. `assertNoDirectAdSdk` passa a barrar também o acesso ao global `CrazyGames` (`window.CrazyGames`, `CrazyGames.SDK`, desestruturação) fora de `src/ads`; a marca em texto de tela, `CrazyGamesProvider` e `CRAZYGAMES_PROFILE` não reprovam.
- Novos exports: `CRAZYGAMES_SCRIPT`, tipos `CrazyGamesSdk`, `CrazyGamesOptions`, `PortalEvents`, `PortalProfile`, `PortalFeature`.

## 0.12.1

Ajuste do módulo `seo` para os jogos que adotaram a 0.12.0 sem regressão de SEO. Tudo é opção de `SeoGame`; sem elas o resultado é o mesmo da 0.12.0. (Refs #28)

- `defaultLocale`: idioma do `hreflang="x-default"` (padrão `'en'`). Os jogos RacoLabs devem passar `'pt'`.
- `langTags`: tag BCP 47 por idioma (`{ pt: 'pt-BR', en: 'en-US' }`), usada em `<html lang>`, `hreflang` (head e sitemap) e `og:locale` (`pt_BR`/`en_US`). A URL continua `/pt/` e `/en/`.
- `intro` (parágrafo de introdução) e `links` (`{ text, href }`, ex.: privacidade, exigida para o AdSense) por idioma, no HTML pré-renderizado, escapados. `href` só aceita `/caminho` (sem `//` nem `/\` no começo) ou https. A variação pode ter `intro` própria.
- `heading`: título visível (`<h1>`) da página inicial por idioma (ex.: "Paciência online grátis"); padrão é o nome do jogo. O nome em JSON-LD e Open Graph não muda.
- JSON-LD: `priceCurrency` (uma moeda ou por idioma; padrão BRL no pt e USD no en, em vez de USD fixo), `genre` como texto ou lista, `gamePlatform` (ex.: `['Web browser', 'Android']`, só sai se informado) e `inLanguage` seguindo `langTags`.
- `extraPages` (`{ paths: { pt, en } }`): páginas geradas por fora (ex.: `/pt/privacidade/`) entram no `sitemap.xml` com `hreflang` e `x-default` corretos. Novas funções `extraEntriesFor` e `langTagOf`; `sitemapXml` aceita qualquer `SitemapEntry`.

## 0.12.0

- Módulo `seo` (`jogos-base/seo`): páginas pré-renderizadas por idioma e variação com título, descrição e "Como jogar" no HTML inicial, `canonical`, `hreflang` pt/en/x-default, Open Graph e Twitter, `sitemap.xml`, `robots.txt` e dados estruturados (JSON-LD `VideoGame` + `WebApplication`, sem avaliação inventada). (#28)
- Imagem de compartilhamento: `shareImage` (PNG/JPG 1200x630) validada; sem ela, gera SVG por página e avisa no build.
- `jogos-base/seo/node` (`prerender`) é entregue como JS compilado em `lib/`, para rodar em `node scripts/prerender.mjs` sem `tsx`. Uso em `docs/seo.md`.
- `jogos-base/compliance` (`assertNoPrizeDraw`): reprova sorteio de prêmio pago ou por vídeo no código do jogo. (#111)
- `ConsentProvider` (Google TCF, sem CMP, falso) ligado ao `AdSenseProvider` pela opção `consent`; anúncio personalizado só com consentimento explícito. `PrivacyChoicesButton` em `jogos-base/ui`. (#113)
- Contrato de anúncio não personalizado por padrão, testado contra todas as implementações de `AdProvider`. (#114)

## 0.11.0

- Casca Windows (user agent com `RacoLabsWindows/`): o link para outro jogo abre a página dele na Microsoft Store (`ms-windows-store://pdp/?ProductId=<id>`), em vez de navegar na janela.
- `GameInfo` ganha `storeId` e há `isWindowsShell(env)` e `storeUrl(url)`.
- Fora da casca nada muda. URL relativa, inválida ou fora do catálogo segue como link normal.

## 0.10.0

- Teste de arquitetura de anúncios (`jogos-base/ads/guard`, `assertNoDirectAdSdk`): reprova um jogo que importe SDK de anúncio ou carregue script de rede de anúncio direto. Só `src/ads` da base pode usar SDK. (#20, #105)
- Banner de tamanho fixo no AdSense: nova opção `bannerSize: { width, height }` no `AdSenseProvider`. Sem a opção, o banner responsivo continua igual. Tamanho inválido cai no responsivo. (#107)
