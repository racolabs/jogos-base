# shell: a casca Capacitor dos jogos

Um projeto Capacitor (Android e iOS) para todos os jogos RacoLabs. O jogo da vez entra pela tabela [`games.json`](games.json): mudam o pacote, o nome, o ícone, as cores e a pasta do build web. Nenhuma linha de código nativo muda de um jogo para outro. Issue: [racolabs/jogos-base#32](https://github.com/racolabs/jogos-base/issues/32).

Esta pasta não vai para os jogos: o `files` do `package.json` da base só publica `src` e `lib`.

## Gerar o APK de debug

```powershell
cd shell
pnpm install --frozen-lockfile --ignore-workspace   # só na primeira vez (o build faz sozinho se faltar)
node build.ts dobra
node build.ts paciencia --install                   # instala e abre no aparelho ligado por adb
```

Sai em `artefatos\<jogo>\<appId>-<versão>-debug.apk`, no checkout principal do `jogos-base` (também quando o script roda de um worktree). `artefatos\` fica fora do git.

O que o `build.ts` faz, na ordem:

1. Lê a linha do jogo em `games.json` e confere a máquina (JDK 21, Android SDK).
2. Roda `pnpm install --frozen-lockfile` e `pnpm build` (ou `npm`, se o jogo tiver `package-lock.json`) no repositório irmão do jogo (`..\..\<repo>`), com `VITE_ADSENSE_CLIENT` vazio (**AdSense não pode rodar dentro de app**) e `VITE_ADS_TEST=1` (AdMob com os blocos de teste do Google). `VITE_ANALISA_KEY`, se estiver no ambiente, passa.
3. Copia o `dist` para `www\` sem o service worker (`sw.js`, `registerSW.js`, `workbox-*.js`), sem o manifesto do PWA e sem arquivos de buscador (`sitemap.xml`, `robots.txt`, `llms.txt`, `og\`). O pacote já é offline; um cache por cima dele serviria a versão antiga depois de atualizar o app. Falha se achar um id de AdSense no que vai para o pacote.
4. Gera `capacitor.config.json`, `android\game.properties` e `android\app\src\game\res\` (nome, cores do tema claro e escuro, ícone).
5. `cap sync android` e `gradlew clean assembleDebug` (o `clean` tira as sobras do jogo anterior, que é outro pacote no mesmo projeto).
6. Confere pacote, versão e nome do APK com `aapt2` e copia para `artefatos\`.

Opções: `--skip-web-build` (usa o `dist` que já existe; só vale para `dist` gerado por este script), `--install`, `--device <serial>`, `--repo-dir <pasta>` (o repositório do jogo em outro lugar, por exemplo um worktree), `--games-dir <pasta>`, `--version-code <n>`.

O APK de debug é assinado com a chave de debug da máquina.

## Gerar o AAB de release

```powershell
cd shell
node build.ts dobra --release
```

Sai em `artefatos\<jogo>\<appId>-<versão>-release.aab`, assinado com a chave de upload da Play e com os ids reais do AdMob. **Nada é enviado à loja**: o envio é manual, pela Play Console.

A chave, as senhas e os ids reais nunca entram no repositório (`*.jks`, `*.keystore` e `keystore.properties` estão no `.gitignore`). Vêm do ambiente ou da pasta de release da máquina, `%USERPROFILE%\.racolabselease` (outra pasta: `RL_RELEASE_DIR`):

| Arquivo | O que leva |
| --- | --- |
| `upload.jks` | a chave de upload (uma para todos os jogos). Usada quando `RL_KEYSTORE_FILE` não vem do ambiente |
| `assinatura.env` | `RL_KEYSTORE_PASSWORD`, `RL_KEY_ALIAS`, `RL_KEY_PASSWORD` |
| `<jogo>.env` | `ADMOB_APP_ID` e `VITE_ADMOB_BANNER`, `VITE_ADMOB_INTERSTITIAL`, `VITE_ADMOB_REWARDED`, `VITE_ADMOB_APP_OPEN` do jogo; opcionalmente `VITE_ANALISA_KEY` |

O que já está no ambiente vence os arquivos: no CI, as mesmas variáveis entram como segredos (a chave em base64, gravada num arquivo temporário apontado por `RL_KEYSTORE_FILE`) e a pasta não existe.

O que muda em relação ao debug:

- O build web do jogo recebe os blocos reais e sai sem `VITE_ADS_TEST`; não recebe as variáveis da assinatura.
- O script falha se o que vai para o pacote não levar os quatro blocos reais do jogo, ou levar id de AdMob de outro jogo (por exemplo, um `dist` antigo com `--skip-web-build`).
- `gradlew clean bundleRelease assembleRelease`. O APK de release serve só para conferir, com o `aapt2`, pacote, versão, nome, App ID do AdMob no manifesto e que o pacote não é depurável; ele não é entregue.
- O certificado do AAB é comparado com o da chave (SHA-256), e o script imprime a impressão digital. É a que a Play Console mostra como "certificado da chave de upload".
- `--release` com `--install` é recusado: **anúncio real em aparelho de teste pode derrubar a conta do AdMob**. Teste no aparelho com o APK de debug.
- Rodar `gradlew bundleRelease` à mão, sem a chave no ambiente, falha em vez de gerar um AAB sem assinatura.

A chave de upload só prova à Play que o envio é seu; com a assinatura de apps da Play, quem assina o que o jogador instala é a chave que o Google guarda. Perder a de upload não perde o app (a Play Console troca a chave a pedido), mas guarde uma cópia de `upload.jks` e da senha fora desta máquina.

## Pré-requisitos

- Node 22.18 ou mais novo (o script é TypeScript rodado direto pelo Node) e pnpm.
- JDK 21 no `PATH` (exigência do Capacitor 8).
- Android SDK com a plataforma 36 e `build-tools`. O script procura em `ANDROID_HOME`, `ANDROID_SDK_ROOT` e na pasta padrão do Android Studio (`%LOCALAPPDATA%\Android\Sdk`).
- O repositório do jogo clonado ao lado do `jogos-base`.

No Windows, se o Gradle falhar com `Unable to establish loopback connection` (o JDK 17+ usa um socket AF_UNIX na pasta temporária, e em algumas máquinas a conexão falha), o script tenta de novo fazendo o JDK usar TCP local.

## Trocar de jogo: só a tabela

| Campo | O que é |
| --- | --- |
| `id` | id do jogo no estúdio (`dobra`, `paciencia`, `sudoku`, `mahjong`) |
| `repo` | pasta irmã do `jogos-base` com o repositório do jogo |
| `appId` | `applicationId` no Android (e bundle id no iOS, quando houver). **Não muda depois da primeira publicação** |
| `nome` | o que aparece embaixo do ícone |
| `cor`, `corEscura` | fundo do jogo nos temas claro e escuro (janela e abertura, antes de a página desenhar; os mesmos `theme-color` do `index.html` do jogo) |
| `icone`, `corDoIcone` | PNG quadrado e sangrado (sem cantos transparentes) dentro do `dist`, com 432 px ou mais, e a cor de fundo dele |
| `orientacao` | `portrait` ou `any` |
| `anuncios` | opcional, padrão `true`. `false`: o SDK do AdMob não entra no pacote e o release não pede ids |
| `plugins` | opcional. Plugins do Capacitor que só este jogo leva (`@capacitor/share`, `@capacitor/haptics`); os outros pacotes não mudam |

A versão do app é a do `package.json` do jogo. O `versionCode` sai dela (`1.2.3` vira `10203`); quando a casca mudar sem o jogo mudar, passe `--version-code`.

## O que a casca faz

- Serve o `dist` de dentro do pacote em `https://localhost` (padrão do Capacitor), sem rede. O `localStorage` do jogo (perfil, estado de anúncio, id anônimo) mora nessa origem: **trocar o host depois de publicar apaga o progresso de quem já instalou**.
- Páginas de pasta do próprio jogo (`/pt/privacidade/`, `/pt/como-jogar/`) abrem de verdade. O Capacitor trocaria todo endereço sem extensão pelo `index.html` da raiz; a regra (`PaginaDePasta`, pura e testada) devolve o `index.html` da pasta quando ele existe no pacote.
- Acrescenta `RacoLabsAndroid/1` ao user agent, como a casca Windows faz com `RacoLabsWindows/1`.
- Plugin `@capacitor-community/admob` (AdMob e UMP), usado pelo `AdMobProvider` da base. Veja "Anúncios" abaixo.
- Plugin `@capacitor/app` instalado: o jogo recebe `appStateChange` e a versão do app por `window.Capacitor.Plugins.App`, sem instalar nenhum pacote do Capacitor (veja [`src/app`](../src/app/README.md)).
- Fundo da janela e do WebView na cor do jogo (claro ou escuro, conforme o aparelho), ícone adaptativo a partir do PNG do jogo.
- `allowBackup="false"`: partida, recordes e estado de anúncio ficam só no aparelho.
- Link para fora do jogo abre no navegador do aparelho (comportamento do Capacitor).

## Anúncios (AdMob)

- **Debug sai sempre com os ids de teste do Google**: App ID `ca-app-pub-3940256099942544~3347511713` no manifesto e `VITE_ADS_TEST=1` no build do jogo, mesmo que os ids reais estejam no ambiente. Anúncio real em aparelho de teste pode derrubar a conta.
- **Ids reais só por variável de ambiente, em release**: `ADMOB_APP_ID` (vai no manifesto) e `VITE_ADMOB_BANNER`, `VITE_ADMOB_INTERSTITIAL`, `VITE_ADMOB_REWARDED`, `VITE_ADMOB_APP_OPEN` (vão no build do jogo). A regra está em `adMobBuild` (`lib/game.ts`, testada): release sem id, com id malformado ou com id de teste falha. Nenhum id real mora no repositório; o release os lê da pasta de release (veja "Gerar o AAB de release").
- **Patch do plugin** (`patches/`): o app open do plugin 8.5.1 não aceitava a marca de não personalizado (`npa`), nem no Android (Kotlin) nem no iOS (Swift). O patch a acrescenta nos dois; o `pnpm install` o aplica e o `build.ts` falha se ele faltar.
- **Sem ID de publicidade**: o manifesto remove a permissão `com.google.android.gms.permission.AD_ID` (anúncio não personalizado e idade desconhecida).
- Versões do SDK de anúncio fixas em `android/variables.gradle` (o plugin viria com faixas abertas).

## Mudar sem publicar versão nova

Dentro do app a página vem do pacote, então o `/config.json` local é o do dia do build. Por isso o jogo, no app, busca primeiro o `config.json` **no site dele** (`loadAppConfig`, em `jogos-base/app`). A resposta fica guardada no aparelho: se o site não responder (sem rede, lento, fora do ar), vale a última resposta guardada, e só quem nunca falou com o site usa o arquivo do pacote. Editar esse arquivo e subir o site muda o app já instalado, na abertura seguinte:

| O quê | Onde no `config.json` |
| --- | --- |
| Frequência e limites de anúncio (intervalo, por sessão, por dia, app open) | `values`, dentro das faixas de `AD_LIMITS` |
| Teste A/B desses números | `experiments` |
| Quais jogos aparecem em "Mais jogos" e a ficha de cada um na Play | `play`: `{ "dobra": "app.racolabs.dobra", ... }` |

Regras de `play`: quando a seção existe, ela é a lista inteira (jogo fora dela some do app); sem a seção, vale o `playId` embutido na base. Só aceita jogo que já está no catálogo da base, e o pacote tem de ser exatamente `app.racolabs.<id do jogo>` (a Play não reserva prefixo para ninguém; pacote em outro formato exige versão nova da base).

**Anúncio de abertura**: ele é decidido no instante em que o app abre, antes de o site responder, com a última resposta guardada. Então uma mudança em `appOpenPerDay`, `appOpenAwaySec` ou `appOpenWaitSec` vale, para cada jogador, a partir da **segunda** abertura depois da mudança. Intersticial, premiado e a lista de jogos valem já na primeira.

Para funcionar, o site tem de liberar a leitura de outra origem nesse arquivo (o app roda em `https://localhost`). No `Caddyfile` do jogo:

```
@config path /config.json
header @config Access-Control-Allow-Origin "*"
header @config Cache-Control "no-cache"
```

**Continua exigindo versão nova**: jogo que ainda não está no catálogo da base (nome e miniatura são código), ids do AdMob, permissões, ícone, nome e qualquer mudança no jogo em si.

O mesmo arquivo serve o site e o app: mudar `values` vale para os dois.

## Estrutura

```
games.json                 a tabela dos jogos
build.ts                   o build de um jogo
lib\game.ts                as regras sem disco nem Capacitor (tabela, versionCode, recursos, o que sai do dist), testadas
package.json, pnpm-lock    Capacitor com versão fixa
android\                   o projeto nativo, um só; o jogo da vez entra por game.properties e app\src\game\res
```

Gerados e fora do git: `www\`, `capacitor.config.json`, `android\game.properties`, `android\app\src\game\`, `android\capacitor.settings.gradle`, `android\app\capacitor.build.gradle` (os dois últimos são escritos pelo `cap sync` com caminhos do `node_modules` da máquina). Por isso o projeto só abre no Android Studio depois de um `node build.ts <jogo>`.

Testes: `pnpm test` na raiz da base cobre `lib\game.ts`; `gradlew testDebugUnitTest` em `android\` cobre `PaginaDePasta`.

## iOS

Projeto em `ios/` (Capacitor 8 com Swift Package Manager), o mesmo para todos os jogos, como o `android/`. Só num Mac com Xcode:

```bash
cd shell
node build-ios.ts dobra --run                                   # simulador (debug), instala e abre no simulador ligado
RL_APPLE_TEAM=<TEAMID> node build-ios.ts dobra --archive          # .ipa da App Store em artefatos/dobra/
RL_APPLE_TEAM=<TEAMID> node build-ios.ts dobra --archive --upload # envia o build à App Store Connect (TestFlight)
```

- O jogo da vez entra por `ios/App/game.xcconfig` (bundle id = `appId`, nome, versão, build e time), `AppIcon.appiconset` (o ícone da tabela ampliado para 1024 px, sem alfa) e `RLBackground.colorset` (fundo claro e escuro, também na abertura). Tudo é gerado e fica fora do git.
- **Sem anúncio no iOS por enquanto**: o build web sai sem nenhuma variável de AdMob/AdSense e o plugin de AdMob nem entra no app (`ios.includePlugins`: o `@capacitor/app` e os `plugins` da tabela). Sem ATT nem dado de anúncio na ficha de privacidade.
- `RacoLabsViewController.swift`: páginas de pasta (`/pt/privacidade/`) com a mesma regra do `PaginaDePasta` do Android; `navigator.standalone = true` (o jogo não oferece "Adicionar à Tela de Início" dentro do app); `RacoLabsIOS/1` no user agent.
- Só iPhone. `orientacao: any` libera a tela deitada (`game-Info.plist`, gerado a partir do `App/Info.plist`). O `CFBundleVersion` é o `versionCode` da versão; para enviar de novo a mesma versão, passe `--build <n>` maior.
- Assinatura automática do Xcode (`-allowProvisioningUpdates`): a conta do time precisa estar em Xcode > Settings > Accounts.

### Anúncios no iOS

A parte de anúncio já está pronta em `lib/game.ts` e na base; falta ligar no `build.ts` quando o projeto iOS existir:

1. **Ids**: `adMobBuild(variant, env, 'ios')`. No debug sai o App ID de teste do iOS (`ca-app-pub-3940256099942544~1458002511`) e `VITE_ADS_TEST=1`. A base escolhe sozinha os blocos de teste do iOS pelo `Capacitor.getPlatform()`. No release, o ambiente vem de `releaseEnv` lendo `adMobEnvFile(jogo, 'ios')`, ou seja, `<jogo>.ios.env` na pasta de release, com `ADMOB_APP_ID` e os quatro `VITE_ADMOB_*` **do app iOS no AdMob** (são outros, diferentes dos do Android).
2. **Build web separado**: o dist do iOS leva os blocos do iOS, então não dá para reaproveitar o `www\` do Android (o `missingAdMobUnits` e o `realAdMobIds` valem do mesmo jeito).
3. **Info.plist**: depois do `cap sync ios`, `ios/App/App/Info.plist` = `infoPlistWithAdMob(plist, ads.appId)`. Grava o App ID e as redes SKAdNetwork; rodar de novo, ou trocar de jogo, só troca o App ID.
4. **Patch**: conferir, como no Android, que `node_modules/@capacitor-community/admob/ios/Sources/AdMobPlugin/AppOpen/AppOpenAdPlugin.swift` tem `call.getBool("npa")`.

Decisões, iguais às do Android:

- **Sem ATT.** O app nunca pede permissão de rastreio: nada de `NSUserTrackingUsageDescription` (o `infoPlistWithAdMob` falha se achar) e nada de mensagem de IDFA no UMP. O anúncio é sempre não personalizado e com a política de idade desconhecida. O SDK do Google traz o próprio `PrivacyInfo.xcprivacy`; a ficha de privacidade da App Store ainda precisa ser preenchida à mão.
- **Debug com ids de teste, sempre.** Anúncio real em iPhone de teste pode derrubar a conta do AdMob, como no Android.
- **Lista SKAdNetwork** em `ADMOB_SKADNETWORKS`, copiada de developers.google.com/admob/ios/3p-skadnetworks (30/01/2026). Quando o Google mudar a lista, troque ali.

Fora do escopo de anúncio: o "Mais jogos" e os links para outros jogos (`applink`) ainda só conhecem a Play; no iOS caem no navegador. A compra "Sem anúncios" também não existe no iOS.

## Fora daqui

Compra "Sem anúncios", build de release no CI e envio à Play e à App Store.
