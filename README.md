# @bcvoz/webphone

Webphone BCVOZ embutível em qualquer página web: o softphone aparece como
uma janela flutuante arrastável, com as mesmas funcionalidades da extensão de
navegador.

```html
<script>
// Resolve a versão publicada e carrega o bundle dela.
// Duas etapas de propósito: a consulta tem 5 min de cache, o bundle é
// immutable. Assim as correções chegam em minutos, sem revalidar 30 kB a cada
// visita — e sem os 7 dias de cache que a URL sem versão carrega.
// cache:'no-store' na CONSULTA (~1 kB): sem ele, a resposta fica até 5 min
// no navegador e uma publicação recém-saída não aparece — foi o que exigiu
// Ctrl+Shift+R nos testes. O bundle continua vindo de cache immutable, então
// o custo é uma requisição pequena por carregamento, não 30 kB.
fetch('https://data.jsdelivr.com/v1/packages/npm/@bcvoz/webphone/resolved',
      { cache: 'no-store' })
  .then((r) => r.json())
  .then(({ version }) => {
    const s = document.createElement('script')
    s.src = `https://cdn.jsdelivr.net/npm/@bcvoz/webphone@${version}/dist/bcvoz.umd.js`
    s.onload = () => BCVoz.init({ session: SESSAO_DO_LOGIN })
    s.onerror = () => console.error('BCVoz: falha ao carregar do CDN')
    document.head.appendChild(s)
  })
</script>
```

Cole **inline**, não como arquivo externo — um arquivo externo teria o mesmo
problema de cache que este trecho existe para evitar.
Detalhes em [Manter o cliente sempre atualizado](#manter-o-cliente-sempre-atualizado).

Para travar numa versão (integração de terceiros, ou build com SRI):

```html
<script src="https://cdn.jsdelivr.net/npm/@bcvoz/webphone@0.10.0/dist/bcvoz.umd.js"></script>
<script>BCVoz.init({ token: TOKEN_DO_USUARIO })</script>
```

```js
// ou via npm
import BCVoz from '@bcvoz/webphone'

BCVoz.init({ token })
BCVoz.on('call:incoming', ({ number }) => console.log('ligação de', number))
await BCVoz.call('11987654321')
```

---

## Vindo do Bravophone

O produto passou a se chamar **BCVoz**. A API é a mesma; mudam os nomes:

| Antes | Agora |
|---|---|
| `@bravophone/webphone` | `@bcvoz/webphone` |
| `dist/bravophone.umd.js` / `.mjs` | `dist/bcvoz.umd.js` / `.mjs` |
| `window.Bravophone` | `window.BCVoz` |
| tipos `Bravophone*` | tipos `BCVoz*` |

`window.Bravophone` continua funcionando como alias (com um aviso no console),
e os tipos `Bravophone*` seguem exportados como `@deprecated`. A sessão salva,
os cabeçalhos `X-Bravo-Device-*` e os domínios não mudaram — ninguém é
deslogado na troca.

---

## A decisão de arquitetura

O ponto de partida é uma restrição concreta: **`popup.js` tem 932 KB de build Vue
minificado e o código-fonte não está disponível.** Recompilar não é uma opção, então
o projeto foi desenhado para **reaproveitar o bundle exatamente como está**.

O levantamento do uso de `chrome.*` no bundle mostrou que isso é viável — a
superfície é pequena e concentrada:

| API | Usos | Tratamento |
|---|---|---|
| `chrome.storage.sync` | 58 | shim → `localStorage` |
| `chrome.storage.local` | 10 | shim → `localStorage` |
| `chrome.storage.onChanged` | 4 | shim → emissor próprio |
| `chrome.runtime.onMessage` | 3 | shim → barramento local |
| `chrome.tabs.create` | 3 | shim → `window.open` |
| `chrome.windows.*` | 6 | shim → delega ao widget via bridge |

São **três superfícies reais**, todas sem estado remoto. Um shim de ~230 linhas cobre
todas — é o [`host/shim/chrome-shim.js`](host/shim/chrome-shim.js).

### Dois artefatos, não um

```
┌─ SITE DO CLIENTE (qualquer origem) ────────────────────────┐
│                                                             │
│   <script src="cdn.../@bcvoz/webphone">                │
│            │                                                │
│            ▼                                                │
│   ┌─ SDK (11 KB) ──────────────────────┐                    │
│   │  Shadow DOM · janela arrastável    │                    │
│   │  API pública · ponte postMessage   │                    │
│   │                                    │                    │
│   │   ┌─ <iframe srcdoc> ───────────┐  │                    │
│   │   │  origem: a do próprio site  │  │                    │
│   │   │  arquivos: CDN (jsDelivr)   │  │                    │
│   │   │                             │  │                    │
│   │   │  chrome-shim.js             │  │                    │
│   │   │  libwebphone.js   (604 KB)  │  │                    │
│   │   │  popup.js         (932 KB)  │  │  ← bundle intacto  │
│   │   │  guest-bridge.js            │  │                    │
│   │   └─────────────────────────────┘  │                    │
│   └────────────────────────────────────┘                    │
└─────────────────────────────────────────────────────────────┘
```

**O SDK no npm/CDN é leve (11 KB / 4,6 KB gzip).** Todo o peso do webphone fica no
host e carrega sob demanda, quando o usuário abre a janela.

### Por que iframe, e não montar o Vue direto na página

Testei mentalmente as duas rotas; o iframe ganha em quatro frentes de uma vez:

1. **CSS.** O bundle traz Tailwind + `dark-theme.css` globais. Injetado na página do
   cliente, ele quebraria o site do cliente — e o CSS do cliente quebraria o webphone.
2. **CORS, e este é o argumento decisivo.** Dentro do iframe, todo request para
   `pabx.teambravotech.com` e `devices.wavoip.com` sai com
   `Origin: https://webphone.bravophone.com` — **uma origem só, fixa**. Sem iframe,
   cada cliente novo exigiria liberar mais uma origem no CORS de três backends. Com
   iframe, a lista de origens do backend nunca cresce.
3. **Microfone.** `allow="microphone"` no iframe é um contrato explícito e auditável.
4. **Atualização.** Corrigiu algo no webphone? Republique o host. Todos os clientes
   recebem sem trocar a versão do pacote npm.

---

## O que muda em relação à extensão

### Login: o ponto que exige decisão de produto

Este é o único item que **não** tem solução puramente técnica, e vale ler antes de
começar.

Desde o Chrome 115, o *storage partitioning* é padrão: o `localStorage` de um iframe
cross-origin é **particionado pelo site que o contém**. Na prática, um usuário logado
no webphone em `clienteA.com` **não** estará logado em `clienteB.com` — mesmo sendo o
mesmo iframe, o mesmo usuário e a mesma origem. A extensão nunca teve esse problema
porque tinha um storage único.

Quatro caminhos, em ordem de recomendação:

1. **Token do integrador (recomendado).** O backend do cliente emite um token de sessão
   e passa em `BCVoz.init({ token })`. O SDK entrega ao iframe pela ponte e o
   `guest-bridge` grava onde o bundle já procura (`vxToken`). Sem tela de login, sem
   depender de cookie de terceiros, e é o modelo que Intercom/Twilio usam. O
   token vence: passe `refreshSession` (ver [Sessão](#a-sessão-que-o-webphone-espera)).
2. **Login em popup window.** `window.open` para a origem do webphone (contexto
   *first-party*, sem partição), token volta por `postMessage`. Bom se não houver
   backend do lado do cliente.
3. **Storage Access API.** Exige gesto do usuário e o suporte varia entre navegadores.
   Serve como *fallback*, não como plano principal.
4. **Login do próprio webphone.** Para quem não tem backend nenhum do seu lado:
   não passe sessão e o webphone sobe na tela de login dele, com o gerenciador
   de contas funcionando. Se você souber o e-mail da pessoa, `init({ email })`
   entrega a tela preenchida e ela digita só a senha. Ver
   [Sem sessão: o login é da pessoa](#sem-sessão-o-login-é-da-pessoa).

O SDK implementa o caminho 1 de ponta a ponta, e o 4 sem nenhum backend.

### Funcionalidades que não portam

Os ~25 `content-script-*.js` (Pipedrive, HubSpot, Kommo, Salesforce…) injetam
click-to-call em CRMs de terceiros. **Isso é território exclusivo de extensão** — uma
biblioteca só roda onde foi incluída.

A substituição é a inversão do controle: em vez de o BCVoz entrar no CRM, o CRM
chama o BCVoz.

```js
document.querySelectorAll('[data-phone]').forEach((el) => {
  el.onclick = () => BCVoz.call(el.dataset.phone, { source: 'crm', id: el.dataset.id })
})
```

Também ficam de fora `contextMenus` (menu de contexto do navegador), `devtools.js` e a
leitura de clipboard sem gesto do usuário.

### O que se mantém idêntico

Registro SIP, áudio WebRTC, supressão de ruído, seleção de rota, histórico, contatos,
transferência, DTMF, e a **normalização de número** — inclusive a regra de
[nunca inserir o 9º dígito](#): `dialpad.call()` continua sendo o funil único de
ligações, então toda essa lógica é exatamente a mesma da extensão.

---

## Estrutura

```
Bravophone-SDK/
├── src/                    ← vira o pacote npm (11 KB)
│   ├── index.js              API pública + registro de eventos
│   ├── widget.js             Shadow DOM, iframe, launcher
│   ├── draggable.js          arraste/resize com Pointer Events + persistência
│   ├── bridge.js             RPC postMessage (lado host)
│   ├── clonavel.js           o que o postMessage aceita (e o conserto)
│   └── styles.js             CSS isolado do widget
│
├── host/                   ← vira webphone.bravophone.com (RAIZ do domínio)
│   ├── index.html            gerado pelo sync (ordem de scripts importa)
│   ├── shim/chrome-shim.js   emula chrome.* para o bundle
│   ├── shim/guest-bridge.js  RPC (lado iframe) + eventos + arraste interno
│   ├── allowed-origins.json  origens autorizadas a embutir
│   ├── popup.js  js/  css/   ┐ copiados da extensão pelo sync,
│   ├── fonts/  images/       ┘ na RAIZ — não versionados (ver abaixo)
│   ├── mock.html             ┐ só desenvolvimento:
│   └── mock-webphone.js      ┘ webphone falso, sem SIP nem backend
│
├── scripts/
│   ├── sync-from-extension.mjs   copia os assets da extensão
│   ├── dev-server.mjs            duas origens locais (5173 / 5174)
│   └── smoke-shim.mjs            testes do chrome-shim
├── types/index.d.ts
└── examples/
    ├── test.html             painel de teste completo (usa o build UMD)
    └── basic.html            exemplo mínimo de integração
```

**A extensão é a fonte da verdade.** Nada copiado é editado à mão. Quando a extensão
for atualizada:

```bash
npm run sync          # host servido de um domínio próprio (public path "/")
npm run prepare:host  # host servido do CDN — é o que vai no pacote publicado
```

O `prepare:host` reescreve o `public_path` do bundle para
`cdn.jsdelivr.net/npm/@bcvoz/webphone@<versão>/host/`. **Rode-o depois de
cada bump de versão e antes de publicar**: se a URL apontar para outra versão,
o pacote busca assets que podem não existir. O `npm test` recusa esse
descompasso.

O script recusa rodar se um asset obrigatório sumir, em vez de gerar um host quebrado
silenciosamente.

### Por que os assets ficam na raiz de `host/`, e não num `vendor/`

O bundle foi buildado com `__webpack_public_path__ = "/"`. Duas fontes são resolvidas
por esse caminho absoluto:

```js
n.p + "fonts/Audiowide-Regular.ttf"   // Audiowide — a fonte da marca
n.p + "fonts/Seguiemj.ttf"            // SegoeUIEmoji — os emojis
```

Sob um subdiretório, esses dois pedidos dão 404 e o navegador cai no fallback
silenciosamente — sem erro visível, só a tipografia errada, e justamente **depois do
login**, que é onde a Audiowide aparece. Replicar o layout de URL da extensão faz tudo
resolver sem tocar no bundle: `npm run sync` termina verificando que as duas fontes
aterrissaram em `/fonts/`, e falha alto se não.

**Consequência de deploy:** o host precisa ficar na **raiz** de um domínio ou
subdomínio. Para servir sob um subpath, use
`npm run sync -- --public-path=/embed/` — troca só essa constante no bundle, de forma
determinística e refeita a cada sync (e aborta se não encontrar exatamente uma
ocorrência, em vez de adivinhar).

---

## Desenvolvimento

### Pré-requisito: a extensão ao lado

Este repositório **não versiona o webphone** — só o SDK e a camada que faz o bundle da
extensão rodar fora dela. O `popup.js` (932 KB), o `libwebphone.js`, as fontes e os
`_locales` são copiados da extensão pelo `npm run sync` e ficam fora do git.

Clone os dois como irmãos:

```
algum-diretorio/
├── Bravophone/       ← a extensão (fonte da verdade do webphone)
└── bravophone-sdk/   ← este repositório
```

```bash
git clone https://github.com/teambravotech/bravophone-sdk.git
cd bravophone-sdk
npm install
npm run sync      # copia os assets da extensão irmã
npm run build     # gera dist/ (ESM + UMD + sourcemaps)
npm start         # sobe as duas origens de teste
```

Se a extensão estiver em outro lugar, passe o caminho:
`npm run sync -- /caminho/para/Bravophone`.

Sem o `sync`, o host não tem o que servir — `npm start` sobe, mas o webphone real não
carrega (o mock em `?host=mock` continua funcionando).

### Scripts

| Script | O que faz |
|---|---|
| `npm run sync` | Copia os assets da extensão, gera `host/index.html` e `shim/messages.js`, e roda a auditoria de tema |
| `npm run build` | Gera `dist/` — o que vai para o npm |
| `npm start` | Sobe as duas origens locais (5173 site, 5174 host) |
| `npm test` | 100 asserções: shim, geometria da janela e aba de abertura |
| `npm run audit:theme` | Procura texto invisível no tema escuro |
| `npm run purge` | Limpa o cache do CDN nas URLs sem versão fixa (roda sozinho após o publish) |

Abra **http://localhost:5173/**.

O `npm start` sobe duas portas de propósito — origens diferentes fazem o teste
exercitar o postMessage cross-origin de verdade, incluindo a validação de origem:

| Porta | Papel | Serve |
|---|---|---|
| 5173 | site do cliente | `examples/test.html`, carrega `dist/bcvoz.umd.js` por `<script>`, como no CDN |
| 5174 | host do webphone | `host/mock.html`, com os headers `frame-ancestors` e `Permissions-Policy` de produção |

### Testar sem SIP nem backend

O `host/mock.html` carrega **o `chrome-shim.js` e o `guest-bridge.js` reais** e troca
só o bundle por [`host/mock-webphone.js`](host/mock-webphone.js), que expõe os mesmos
dois handles que o guest-bridge procura (`window.dialpad` e `window.libwebphone`).
Ou seja: o caminho testado é o de produção, sem depender de registro SIP.

Dá para verificar ponta a ponta o arraste e o resize, a persistência da posição, os
comandos (`call`/`hangup`/`mute`/`transfer`…), os eventos de volta, uma chamada
entrante abrindo a janela sozinha, e o `init({ token })` chegando ao storage via shim —
o painel do mock mostra o `vxToken` gravado.

Para testar contra o **webphone real**, rode `npm run sync` e aponte o `hostUrl` do
`examples/test.html` para `http://localhost:5174/index.html` em vez de `mock.html`.

```bash
npm test          # 18 asserções sobre o chrome-shim, sem browser
```

---

## Deploy

### 1. Host — `webphone.bravophone.com` (raiz)

Estático (S3+CloudFront, Vercel, nginx). Três headers importam:

```
Content-Security-Policy: frame-ancestors 'self' https://clienteA.com https://clienteB.com;
Permissions-Policy: microphone=(self)
Cross-Origin-Opener-Policy: same-origin-allow-popups
```

`frame-ancestors` é o que impede qualquer site de embutir o webphone — deve ser gerado
a partir de `allowed-origins.json`. É a mesma disciplina de
[autorização por origem](#) que a extensão já adota; não troque por `*`.

Cache: `popup.js`, `js/*`, `fonts/*` com `max-age=31536000` (invalide o CDN a cada
sync, ou versione por query string); `index.html` sempre com `no-cache`.

### 2. Backends — CORS

Liberar **uma única origem** em `api.bravophone.com`, `pabx.teambravotech.com` e
`devices.wavoip.com`:

```
Access-Control-Allow-Origin: https://webphone.bravophone.com
Access-Control-Allow-Credentials: true
```

Como o iframe tem origem fixa, essa lista não cresce com o número de clientes.

### 3. npm

**Publique em dois passos.** O snippet recomendado no topo deste arquivo
pergunta ao resolvedor do jsDelivr qual é a última versão e carrega o que vier
— então `npm publish` direto no `latest` move **todo** integrador em cerca de
cinco minutos, sem etapa intermediária e sem volta fácil. Separar a publicação
da promoção dá as duas coisas: tempo para conferir, e um desfazer de um
comando.

```bash
# 1. publica sem tocar em produção: a versão existe no CDN, latest não muda
npm publish --tag next --access public

# 2. confere o que o CDN está servindo de verdade
npm run verifica:cdn

# 3. promove — é este comando que move os integradores
npm dist-tag add @bcvoz/webphone@<versão> latest --otp=<código>
npm run purge
```

A conta tem 2FA: sem `--otp` o npm responde `EOTP` e manda abrir uma URL no
navegador. O código é o do seu autenticador, e vale por poucos segundos —
digite o comando inteiro antes de ler o código. Uma linha por comando, e não
`a && b`: o PowerShell 5.1, que é o padrão do Windows, não tem `&&` e responde
*"O token '&&' não é um separador de instruções válido"*.

Deu errado depois de promover? O mesmo comando volta atrás, e produção só
esteve na versão nova pelo tempo entre os dois:

```bash
npm dist-tag add @bcvoz/webphone@<versão anterior> latest --otp=<código>
npm run purge
```

Quem travou a versão (`@bcvoz/webphone@0.9.0`) não é afetado por nenhum dos
dois passos — nem pela publicação, nem pela promoção.

**Antes do passo 1**, o `host/` tem de vir da extensão certa. O
`prepublishOnly` roda `sync-from-extension` **sem argumento**, e ele pega a
pasta ao lado como estiver — inclusive num branch de trabalho, com alterações
não commitadas. Para publicar a partir de uma tag:

```bash
git -C ../bravophone-extension archive v2.6.45 | tar -x -C /tmp/ext
node scripts/sync-from-extension.mjs --cdn /tmp/ext
npm run build && npm test
npm publish --tag next --access public --ignore-scripts   # os passos acima já foram feitos
node scripts/purge-cdn.mjs                                # o que o postpublish faria
```

Disponível em `cdn.jsdelivr.net/npm/@bcvoz/webphone` e `unpkg.com` logo após.
Recomende aos integradores a versão exata — `@bcvoz/webphone@0.10.0` —, não a
faixa (`@0.10`), que fica até sete dias no cache do navegador.

> **Pendente — descontinuar o pacote antigo.** O `@bravophone/webphone` ainda
> não foi marcado como descontinuado. Rode isto **só depois** que
> `npm view @bcvoz/webphone version` responder, para o aviso não apontar para
> um pacote que ainda não existe:
>
> ```bash
> npm deprecate @bravophone/webphone "Renomeado para @bcvoz/webphone. Troque o import e use window.BCVoz (window.Bravophone continua como alias)."
> ```
>
> Não use `npm unpublish`: quem já instalou o pacote antigo continua
> funcionando e só passa a ver o aviso no `npm install`. Feito isso, apague
> esta nota.

---

## Manter o cliente sempre atualizado

A intuição diz para usar a URL sem versão. **É a pior escolha para isso**, e os
headers do CDN mostram por quê:

```
sem versão / @0.2   →  max-age=604800   (7 dias no navegador do usuário)
@0.2.1 exata        →  immutable        (eterno, mas fixo)
```

A URL sem versão é entregue com sete dias de cache **na máquina de quem
acessa**. Publicar uma correção não alcança essa pessoa: `npm run purge` limpa
as bordas do CDN, não o cache que já está no navegador dela.

O caminho que resolve é [`examples/loader-latest.js`](examples/loader-latest.js),
que separa as duas coisas:

1. pergunta ao CDN qual é a versão atual — resposta com **5 min** de cache;
2. carrega o bundle daquela versão **exata** — URL imutável, cache eterno.

Uma publicação chega em até cinco minutos, e o arquivo pesado vem de um cache
que nunca precisa ser revalidado. O custo é uma requisição de ~1 kB antes do
bundle, quase sempre servida do cache.

```js
const { version } = await (await fetch(
  'https://data.jsdelivr.com/v1/packages/npm/@bcvoz/webphone/resolved'
)).json()

const s = document.createElement('script')
s.src = `https://cdn.jsdelivr.net/npm/@bcvoz/webphone@${version}/dist/bcvoz.umd.js`
document.head.appendChild(s)
```

Cole isso **inline** na página, não como arquivo externo — um arquivo externo
teria o mesmo problema de cache que estamos evitando.

### Se uma publicação não aparecer

Três caches diferentes, do mais provável ao menos:

| O que está velho | Como saber | Solução |
|---|---|---|
| **A consulta de versão** | `BCVoz.version` mostra a anterior | Já resolvido: o snippet usa `cache: 'no-store'` |
| **A página do integrador** | o próprio snippet mudou e não teve efeito | Não sirva o HTML com `max-age` longo |
| **O bundle** | — | Não acontece: a URL é versionada e `immutable` |

Durante o desenvolvimento, `Ctrl+Shift+R` limpa os três de uma vez — foi o que
funcionou nos primeiros testes. Em produção não há como pedir isso ao usuário,
e é por isso que o `no-store` está na consulta: sem ele, quem carregou a página
nos últimos cinco minutos continua na versão anterior.

Se ainda assim algo ficar para trás, `npm run purge` limpa as bordas do CDN —
mas lembre que ele não alcança o navegador de ninguém.

Os assets do webphone acompanham automaticamente: o `public_path` é gravado com
a versão do pacote, então carregar o SDK 0.2.1 carrega o host 0.2.1.

## A sessão que o webphone espera

`init()` recebe a resposta do `/api/voxfree/login` inteira:

```js
BCVoz.init({
  session: {
    vxToken:    '…',   // obrigatório
    expiresIn:  3600,  // segundos
    sip:        '…',   // sem isto o webphone não registra
    ramal:      '…',   // idem
    tenant:     '…',
    clienteId:  '…',
    ramaisUrl:  '…',

    // A segunda metade: sem ela o app fica na tela de login, mesmo com o
    // vxToken válido. O checkToken do webphone exige as duas.
    extension: { username: '…', password: '…', server: '…' },
  },
})
```

**O token vence — passe `refreshSession`.** O `vxToken` vale `expiresIn`
segundos. Sem renovação, o login do usuário cai quando esse prazo acaba. Dê ao
SDK uma função que busca uma sessão nova no seu backend (o mesmo lugar de onde
veio a do `init`):

```js
BCVoz.init({
  session,
  refreshSession: () => fetch('/me/webphone-session').then((r) => r.json()),
})
```

O SDK a chama antes de vencer (com 20% de folga, no máximo 5 min antes; um
token de 1 h renova aos 55 min) e também quando a API responde 401. Ela pode
devolver só `{ vxToken, expiresIn }`, e o resto da sessão continua valendo. Uma
falha com prazo sobrando é tentada de novo a cada 30 s. Os dois tempos são
ajustáveis, em segundos: `refreshMargin` (quanto antes de vencer; no máximo
metade do prazo do token) e `refreshRetry` (entre tentativas; mínimo 5).
Para desligar a renovação, não passe `refreshSession`. Eventos:
`session:renewed`, `session:expired` (não deu para renovar) e, sem
`refreshSession`, `session:expiring` (chame `setAuth()` por conta própria).

`setAuth(sessao)` entra na hora, sem recarregar a página, mesmo com o webphone
já na tela de login. O nome da pessoa vem junto, e troca quando outra entra por
cima. Até a 0.9.1 a sessão era gravada, mas a tela de login só saía ao recarregar.

`logout()` apaga a sessão, mas a tela aberta não volta sozinha ao login. No
botão de sair do seu sistema, chame também `destroy()`.

Sem renovação possível, o webphone não fica logado sem direito a nada: ele
avisa a pessoa ("Você foi desconectado") e, no OK, volta para a tela de login —
o mesmo que a extensão e os aplicativos fazem. Com `refreshSession`, esse aviso
só aparece se o token novo não chegar em 30 s.

**Onde a credencial SIP fica.** O `extension` viaja apenas pela ponte
(`postMessage`) e é aplicado no store em memória do webphone. Ele **não** entra
no HTML do iframe nem no `localStorage` — a senha não fica legível no DOM da sua
página. As outras sete chaves são pré-gravadas no storage, porque é de lá que o
bundle as lê.

O SDK grava essas chaves onde o bundle as procura, **antes** dele avaliar — a
sessão já sobe autenticada, sem piscar a tela de login.

`token: '…'` continua aceito como atalho para `{ vxToken }`, mas **sozinho não
basta**: o webphone carrega, não registra, e o RouteSelector avisa "faça login
pelo webphone" — justamente o que a auto-autenticação existe para evitar.

### Sem sessão: o login é da pessoa

Nem todo integrador tem como emitir a sessão. **Não passe `session` nem
`token`** e o webphone sobe na tela de login dele — a mesma da extensão, com o
gerenciador de contas de pé: várias contas no mesmo aparelho, troca em um
toque enquanto a sessão de cada uma vive, "Adicionar conta" sem derrubar a
atual.

```js
BCVoz.init({})                              // a pessoa entra do zero
BCVoz.init({ email: 'ana@empresa.com.br' }) // a tela já vem com o e-mail
```

Com `email`, a tela de login nasce preenchida e o cursor vai para a senha: a
pessoa digita só ela. **O login continua sendo o do webphone** — mesma
validação, mesmas mensagens, mesma gravação de sessão. O SDK não vê senha
nenhuma.

Onde o e-mail entra: a tela de login lê `bravophoneRememberEmail` do
`chrome.storage.sync` (que o shim mapeia para `bp.sync.`) no `mounted`, e o
SDK grava essa chave antes de o bundle avaliar. É a mesma porta que o próprio
webphone usa para lembrar quem entrou da última vez.

O que isso implica, e é o ponto principal:

- **Só e-mail que de fato logou vira conta.** Quem registra a conta no
  gerenciador é o `bravophone-contas.js`, depois de um login bem-sucedido,
  lendo essa mesma chave. Um endereço que não existe não passa do erro da tela
  de login e nunca entra na lista.
- **Formato inválido é recusado antes disso**, com aviso no console: o
  gerenciador exige o `@` e descartaria a conta em silêncio.
- **Quem já está logado neste navegador não é renomeado.** Havendo sessão no
  storage, o SDK não toca no e-mail lembrado — sobrescrever faria o
  gerenciador batizar a sessão de uma pessoa com o endereço de outra.
- **Com `session` ou `token`, `email` é ignorado.** Aí não há tela de login, e
  a identidade é a do integrador (o gerenciador de contas fica desligado).
- **Só em `mode: 'srcdoc'`** (o padrão). No hospedado o documento é de outra
  origem, fora do alcance do SDK; a URL do iframe resolveria, mas um e-mail em
  query string termina em log de servidor — o mesmo motivo que mantém o token
  fora dela. O SDK avisa no console em vez de fingir que funcionou.

Duas consequências de não haver sessão: o login sai da **origem do seu site**
(mesma exigência de CORS do resto do modo `srcdoc`), e o SDK não conhece o
token — então o acompanhamento de ramal do `apiBase` fica de fora. O aviso de
"sem ramal" continua correto, porque quem o decide é o próprio host, olhando o
estado do app. Os eventos de janela e de chamada funcionam normalmente.

### Dentro de um CRM: o código da própria extensão

Nos seis CRMs que a extensão atende (Juríchat, BravoChat, Fluxo Jurídico,
Z-PRO, DataCrazy, Leona), o SDK roda **o código da extensão**, sem reescrever
nada: o núcleo (`js/crm/bp-crm-nucleo.js`) e o adaptador de cada CRM. A extensão
já sabe, em cada um, onde fica o token da pessoa, quem está logado, qual
conversa está aberta, o telefone, o canal e onde os botões entram.

```js
BCVoz.init({ crm: 'auto' })   // reconhece o CRM pelo endereço
```

Daí vem o mesmo que a extensão faz:

- os botões **"Ligar pelo WhatsApp"** e **"Ligar convencional"** no cabeçalho
  da conversa, com as classes do app, escolhendo o número de saída pelo canal da
  conversa (ou o menu);
- o **login rápido**, sem senha, e a **troca automática** quando outra pessoa
  entra no CRM;
- o **"Entrar no BCVOZ"** flutuante e os cards **"Conectar"** dentro do webphone;
- o carregando com a logo do CRM e o "Entrar com <CRM>" na tela de login.

Cada empresa precisa de uma **primeira conexão**, feita uma vez por um
administrador: é ela que cria a chave de API e ativa a integração. O passo a
passo está em [Na revenda](#na-revenda-a-primeira-conexão-de-cada-cliente).

**Desligar botões, por código** — no init ou a qualquer momento:

```js
BCVoz.init({ crm: { tipo: 'auto', botoes: { whatsapp: false } } })
BCVoz.crm.botoes({ whatsapp: true, convencional: false, logarCom: false })
```

**Desligar o login rápido** — a pessoa entra só com e-mail e senha:

```js
BCVoz.init({ crm: 'auto', quickLogin: false })
```

| Com `quickLogin: false` | |
|---|---|
| "Entrar no BCVOZ" na página do CRM | some |
| "Entrar com <CRM>" na tela de login | some |
| Entrada e troca automáticas de usuário | desligadas, sem aviso na tela |
| Login com `crm.token` e `BCVoz.crm.entrar()` | desligados; `entrar()` devolve `{ status: 'desligado' }` |
| Login com e-mail e senha, `session` e `refreshSession` | continuam |
| Botões de ligar e registro das ligações | continuam |
| Cartão "Conectar" | continua: é ele que ativa o registro das ligações no CRM |

O padrão é `true`. Quem já estava logado continua até sair ou a sessão vencer.
`botoes.logarCom: false` é outra coisa: esconde só o botão da página, e o login
rápido continua funcionando.

**O CRM não é um dos seis?** Então não passe `crm`. Sem ele não há login rápido
nem os botões na conversa: a pessoa entra com e-mail e senha, e o seu botão liga
com `BCVoz.call()`:

```js
BCVoz.init({ quickLogin: false })          // sem crm; o quickLogin deixa a intenção escrita
BCVoz.call('5511999999999', { name: 'Maria' })
```

**Um botão seu que liga** — pela mesma regra do nosso (número do canal, menu,
clique direito para trocar):

```js
BCVoz.crm.botoes({ whatsapp: false })              // esconde o nosso
BCVoz.crm.botao('#meu-botao-whatsapp', 'whatsapp') // o seu passa a ligar
await BCVoz.crm.ligar('convencional')              // ou direto, por código
```

O botão escondido continua na página, invisível: é ele que o `ligar()`
aciona, e o menu de números abre embaixo do **seu** botão. `ligar()` rejeita
sem conversa aberta, ou quando a empresa não tem número daquele tipo.

**Como funciona.** A sincronização (`npm run sync`) monta `host/crm/<crm>.js`
com os arquivos da extensão, na ordem do manifest dela e byte a byte (menos o
nome da chave de API, que segue a marca — ver [White-label](#white-label-tirar-a-marca-bcvoz-da-tela)); o SDK
carrega o do CRM da página. O que eles pediriam ao Chrome, o SDK responde
(`src/crm/pagina.js`): o armazenamento é o mesmo `localStorage` do webphone, então
a sessão do login rápido chega a ele como na extensão; "ligar" e "lista de
números" vão pela ponte com o webphone. `smoke-crm-sync` confere a montagem
contra a extensão, e `examples/crm-zpro.html` é uma Z-PRO de mentira em que o
núcleo roda de verdade.

**Limites:**

- **Só em `mode: 'srcdoc'`** (o padrão): no hospedado o webphone é de outra
  origem e não enxerga a sessão.
- **Carregue o SDK cedo**, no `<head>`, no BravoChat, na DataCrazy e no
  Juríchat: o script deles pega o token nos pedidos do app. Carregado tarde, pega
  do pedido seguinte.
- **CSP do CRM:** `script-src` precisa liberar o CDN do SDK, como o srcdoc já pede.
  Um `base-uri 'self'` (a Z-PRO da Sevix tem) não atrapalha: as imagens levam o
  endereço completo (`scripts/imagens.mjs`; `smoke-csp` confere).
- **Com a extensão instalada** no mesmo navegador, as duas põem os botões; use
  uma ou outra.
- O status de cada aparelho na Wavoip é pedido como a extensão pede. Se o
  navegador barrar, os botões escolhem como a extensão escolhe quando a consulta
  falha.

**Quem É o CRM** e tem o token da pessoa em mãos pode somá-lo:
`crm: { tipo: 'zpro', token, apiHost }`. O SDK entra com ele na hora (o
resultado chega em `crm:status`) e libera as rotas do servidor em `BCVoz.crm`:

| `tipo` | extras do token | `ativar(dados)` |
| --- | --- | --- |
| `jurichat` | — | `{ apiKey }` |
| `bravochat` | `instancia` | `{ apiId, apiToken, tenantNome? }` |
| `fluxojuridico` | — | `{ apiToken, workspaceNome? }` |
| `zpro` | **`apiHost`** | `{ apiId, apiToken, tenantNome?, marca?, appHost? }` |
| `datacrazy` | `login` | `{ apiKey }` |
| `leona` | — | `{}` |

`BCVoz.crm.podeEntrar()`, `.status()`, `.ativar(dados)` (o token da pessoa entra
sozinho), `.acao(nome, dados)` (DataCrazy: `empresa`, `usuarios`; Leona:
`empresa`, `equipe`, `vincular`), `.trocarToken(t)` e `.entrar()`. Sem
`refreshSession`, a renovação também vai pelo token (`crm.renovar` dá um novo).

### Sem iframe: `window.BCVozHost` (o app móvel)

Quem empacota `host/` e **é** o webphone — o app móvel (Capacitor) — não tem
iframe pai, e por isso não tem `BCVoz.init` nem a ponte `postMessage`. Para esse
caso o `shim/guest-bridge.js` expõe uma porta só:

```js
await window.BCVozHost.entrarComSessao(session, { donoDaIdentidade: false })
await window.BCVozHost.sair()
```

`session` é a resposta de `/api/pabx/login` ou de
`/api/pabx/dispositivos/entrar` (login por biometria), **com** `extension`. Faz o
mesmo que o `auth` da ponte: grava as sete chaves no storage e, depois, aplica o
`extension` no store (`addExtension`). Resolve com
`{ ok, extension, extensionStatus }` quando a sessão foi aplicada; o registro
SIP segue pelo bundle.

Duas diferenças deliberadas em relação ao `auth` do modo embutido:

- **`donoDaIdentidade` é `false` por padrão.** No embutido quem injeta a sessão
  é o integrador, que impõe a identidade dele — lá a troca de contas é
  desligada (`__bpContasDesligadas`). No app a sessão é da própria pessoa
  (token de dispositivo dela), e o multi-login do app continua valendo. Passe
  `true` para o comportamento do embutido.
- **O banner de ramal não é desenhado.** Ele é interface de quem embute; o app
  recebe o `extensionStatus` e decide o que mostrar.

Nada mais da ponte liga nesse modo — ouvinte de mensagens, eventos, teclado e
arraste continuam desligados, como sempre estiveram no host standalone.

## Documentação

| Documento | Para quem |
|---|---|
| [`docs/api.html`](docs/api.html) | Referência completa da API — abra no navegador |
| [`docs/PARA-IA.md`](docs/PARA-IA.md) | Contexto para um agente de IA implementar a integração |
| [`docs/PROMPT-INTEGRACAO.md`](docs/PROMPT-INTEGRACAO.md) | Prompt pronto para colar num agente: integrar sempre na última versão, assíncrono, em qualquer stack |
| [`examples/integracao.html`](examples/integracao.html) | Exemplo pronto para colar numa página |
| [`examples/loader.js`](examples/loader.js) | Carregar o SDK por JavaScript (SPA, Tag Manager) |

## API

### `BCVoz.init(options)`

| Opção | Tipo | Padrão | Descrição |
|---|---|---|---|
| `token` | `string` | — | Token de sessão emitido pelo seu backend |
| `email` | `string` | — | Sem sessão: a tela de login do webphone sobe com este e-mail — ver acima |
| `iceServers` | `RTCIceServer[]` | — | STUN/TURN da negociação de mídia — ver abaixo |
| `branding` | `object` | — | A sua marca no lugar da nossa: nome, textos, logotipos, símbolo, links e cor — ver abaixo |
| `mode` | `'srcdoc' \| 'hosted'` | `'srcdoc'` | Como o webphone é carregado — ver abaixo |
| `hostUrl` | `string` | `https://webphone.bravophone.com/` | Origem do webphone (só no modo `hosted`) |
| `position` | `string` | `'bottom-right'` | Canto inicial |
| `hostBase` | `string` | CDN desta versão | De onde vêm os arquivos (só em `srcdoc`). Termina em `/` |
| `open` | `boolean` | `false` | Abrir já visível |
| `launcher` | `boolean` | `true` | Exibir a aba lateral de abertura |
| `launcherSide` | `'right' \| 'left'` | `'right'` | Lado em que a aba fica colada |
| `launcherIcon` | `'phone-waves' \| 'waveform' \| 'headset' \| 'chat-phone'` | `'phone-waves'` | Desenho da aba |
| `frame` | `'none' \| 'bar'` | `'none'` | Moldura da janela — ver abaixo |
| `dockTop` | `'max' \| 'top-half'` | `'max'` | O que arrastar até a borda superior faz |
| `resizable` | `boolean` | `false` | Travado em 380×640 por padrão; `true` libera alças e encaixe |
| `crm` | `string \| object` | — | O CRM da página (`'auto'` reconhece): botões na conversa e login rápido — ver acima |
| `quickLogin` | `boolean` | `true` | `false` desliga o login rápido do CRM: só e-mail e senha — ver acima |
| `recents` | `boolean` | `true` | Botão que abre o painel de Recentes (largura 660) |
| `title` | `string` | `'BCVOZ'` | Texto da barra (só com `frame: 'bar'`) |
| `device` | `{ hostname?, user? }` | — | Identifica a máquina no REGISTER (`X-Bravo-Device-*`) — ver abaixo |

### Moldura: preservando 100% da UI

Por padrão (`frame: 'none'`) **não há barra de título** — a UI do `popup.js` ocupa a
janela inteira, exatamente como na extensão. Nenhum pixel é tomado.

O arraste continua funcionando porque a detecção do gesto acontece **dentro** do
iframe, no `guest-bridge.js`: o host é cross-origin e não pode tocar naquele DOM, então
o gesto viaja como delta pela ponte. Qualquer área que não seja botão, campo ou link
arrasta a janela; o resto continua clicável, e uma seleção de texto em andamento nunca
é sequestrada. As coordenadas usam `screenX/screenY` — absolutas na tela, imunes ao
fato de o próprio iframe estar se movendo durante o arraste.

Um botão de fechar aparece sobreposto no canto ao passar o mouse, sem empurrar o
conteúdo. Recolher para o launcher faz o papel de minimizar.

Use `frame: 'bar'` se preferir a barra com título, indicador de estado e controles.

### Métodos

**CRM** — `BCVoz.crm.botoes({ whatsapp, convencional, logarCom })` · `.ligar(tipo)` ·
`.botao(elemento, tipo)` · e, com `crm.token`, `.podeEntrar()` · `.status()` · `.ativar(dados)` ·
`.acao(nome, dados)` · `.trocarToken(t)` · `.entrar()`. Ver "Dentro de um CRM".

**Janela** — `show()` · `hide()` · `toggle()` · `toggleRecents(open?)` · `minimize(force?)` · `move(x, y)` ·
`resize(w, h)` · `dock(zone)` · `destroy()` · `isOpen` · `geometry`

**Aparelho** — `setDevice({ hostname, user })`. O webphone identifica o aparelho no
REGISTER com três cabeçalhos opcionais: `X-Bravo-Device-Id` (um UUID gerado uma vez e
guardado — o mesmo do heartbeat de presença), `X-Bravo-Device-Hostname` e
`X-Bravo-Device-User`. É o que a tela "Aparelhos" de uma ligação mostra em vez de IP +
nome do software. O id sai sozinho; hostname e usuário uma página não descobre, então
quem embute num sistema interno informa pela opção `device` do `init()` ou por
`setDevice()` a qualquer momento — se o ramal já registrou, o REGISTER é reenviado. O
que faltar não vai (ausência é ausência, nunca vazio). `user` expõe o usuário a quem
administra a conta: informe só se isso for aceitável para o seu caso.

### Dois modos de carregar o webphone

```js
BCVoz.init({ token })                     // hospedado (padrão)
BCVoz.init({ token, mode: 'srcdoc' })     // na origem do próprio site
```

| | `srcdoc` (padrão) | `hosted` |
|---|---|---|
| Onde o iframe roda | `webphone.bravophone.com` | origem do próprio site |
| De onde vêm os arquivos | do host | do CDN, travados nesta versão |
| CORS dos backends | uma origem fixa, não cresce | **uma entrada por integrador** |
| Iframe de terceiro | sim — sujeito a bloqueador e política | não |
| Storage particionado | sim (login por site do cliente) | não |
| Você precisa manter | o domínio do host | nada |

**Antes de oferecer o `srcdoc` a um cliente, a origem dele precisa estar na
allowlist de CORS de `api.bravophone.com`, `pabx.teambravotech.com` e
`devices.wavoip.com`.** Sem isso o webphone carrega, aparece na tela e não
registra — o navegador descarta as respostas. Isso é trabalho no **nosso**
backend: o integrador não tem como liberar CORS de um servidor que não é dele.

Há requests com `withCredentials`, então `Access-Control-Allow-Origin: *` não
serve: a resposta precisa ecoar a origem exata mais
`Access-Control-Allow-Credentials: true`. O caminho sustentável é a allowlist
sair de banco, para entrar um cliente ser um registro e não um deploy em três
serviços.

Do lado do integrador, o único requisito é o CSP admitir `cdn.jsdelivr.net` em
`script-src`, `style-src` e `font-src` — a maioria dos sites não tem CSP
restritivo e não precisa fazer nada.

O que foi verificado em navegador (`examples/srcdoc-validation.html`):
`getUserMedia` funciona dentro do `srcdoc` **sem `allow=`**, a permissão é
herdada do topo, `enumerateDevices` traz os rótulos, `localStorage` funciona,
`document.baseURI` resolve para a página pai e `@font-face` com URL absoluta do
CDN carrega.

### A aba de abertura

Com a janela fechada, o webphone fica acessível por uma **aba colada na lateral** da
viewport — não um botão circular solto no canto. Ela é arrastável na vertical e
guarda a posição entre sessões.

No repouso mostra só o ícone. No **hover** (ou com foco de teclado) ela expande e
revela a alça de pontinhos, sinalizando que dá para arrastar.

Um detalhe que decide se o componente é agradável ou irritante: **arrastar não abre o
webphone**. O gesto vira arraste depois de 4px percorridos; abaixo disso continua sendo
clique. Sem esse limiar, uma tremida de mouse no clique abriria a janela sem querer —
ou pior, todo arraste terminaria abrindo.

A aba também responde a teclado (`Enter` / `Espaço`) e, numa chamada entrante, pulsa em
vermelho com o contador — visível mesmo com a janela fechada.

```js
BCVoz.init({ launcherSide: 'left' })   // cola do outro lado
BCVoz.setLauncherSide('right')         // troca em runtime
BCVoz.init({ launcher: false })        // sem aba: você controla com show()
```

### Redimensionar e encaixar

A janela redimensiona por **qualquer borda ou canto** — as alças laterais são o que
permite alargar a janela para o histórico de chamadas respirar. O teto é a viewport,
não um valor fixo.

Dois comportamentos de encaixe, ambos com o mesmo vocabulário do Canva:

**Arrastando**, encostar numa região da viewport mostra uma prévia azul do encaixe
antes de soltar:

| Onde o cursor chega | Encaixe |
|---|---|
| borda esquerda / direita | altura cheia, largura mantida |
| **borda inferior** | **metade inferior, largura cheia** |
| borda superior | maximizado (configurável) |
| os quatro cantos | meia tela esquerda/direita |
| qualquer outro lugar | segue flutuando |

```
 left-half │    max     │ right-half
 ──────────┼────────────┼──────────
   left    │  (flutua)  │   right
 ──────────┼────────────┼──────────
 left-half │bottom-half │ right-half
```

A borda superior é a única disputada: `max` é o gesto universal (Windows, macOS), mas
quem trabalha com metades verticais costuma preferir a metade de cima ali. Daí a opção
`dockTop`:

```js
BCVoz.init({ dockTop: 'top-half' })   // topo encaixa na metade superior
```

Com ela, o máximo continua acessível por `dock('max')`.

Arrastar uma janela encaixada de volta para o meio a solta e devolve o tamanho que ela
tinha antes — e a janela nasce **sob o cursor**, proporcional a onde você a pegou, em
vez de saltar.

**Redimensionando**, chegar a ~32px de uma borda da viewport completa até ela
sozinha — o "completamento sugestivo".

Programaticamente:

```js
BCVoz.dock('right')        // altura cheia à direita, largura mantida
BCVoz.dock('right-half')   // metade direita  (W/2 × altura cheia)
BCVoz.dock('bottom-half')  // metade inferior (largura cheia × H/2)
BCVoz.dock('top-half')     // metade superior
BCVoz.dock('bottom')       // metade inferior, mantendo a largura atual
BCVoz.dock('max')          // maximiza
BCVoz.dock('float')        // solta e restaura o tamanho anterior

BCVoz.on('resize', ({ width, height, dock }) => { /* … */ })
```

O encaixe persiste entre sessões e é **recalculado para a viewport atual** ao recarregar
— uma janela docada ontem numa tela larga não volta com a geometria de ontem.

**Telefonia** — todos retornam `Promise`:
`call(number, meta?)` · `hangup()` · `answer()` · `mute()` · `hold()` ·
`sendDTMF(tone)` · `transfer(to)` · `getStatus()` · `setAuth(sessao)` · `logout()`

`mute()` e `hold()` alternam: não aceitam `true`/`false`. Desde a 0.10.0 dá para
entrar no mudo enquanto a ligação ainda chama, e ele continua valendo quando
atendem. Numa ligação recebida, só depois de atender.

**O que a pessoa vê na ligação** (0.10.0): ao ligar, por qual número a ligação sai
e para quem vai; ao receber, por qual número da empresa ela entrou, quando a
central informa. Os Recentes somem durante a ligação e voltam ao desligar.

### Eventos

```js
const off = BCVoz.on('call:incoming', (call) => { /* … */ })
off()  // remove o listener
```

`ready` · `state` · `call:dialing` · `call:incoming` · `call:answered` ·
`call:ended` · `media:blocked` · `resize` · `reveal` · `open` · `close` ·
`error` · `extension` (o ramal mudou de estado; `reason` diz por quê) · `recents` ·
`session:renewed` · `session:expiring` · `session:expired` · `crm:pronto` (o núcleo da extensão carregou) · `crm:status` (o
resultado do login com `crm.token`) · `crm:ligar` (um botão do CRM ligou, e por
qual rota). Use `'*'` para receber todos como
`{ event, payload }`.

Uma chamada que não completa chega como `call:ended`: o estado do bundle não
distingue desligar de falhar.

**Ligação que chega abre o webphone sozinho, e ele se recolhe quando ela
termina** — fechado, abre e depois fecha; minimizado, volta ao tamanho normal e
depois minimiza. Se a pessoa já estava com ele aberto, ou mexeu na janela durante
a conversa, fica como ela deixou. Nas versões até a 0.9.0 nenhum evento `call:*` saía (o
telefone parado contava como "em ligação"), então o `call:incoming` que o seu
código já escuta começa a chegar a partir da 0.9.1. O SDK não traz a aba do
navegador para a frente: se a pessoa estiver em outra aba, use o evento para
avisá-la.

### White-label: tirar a marca BCVOZ da tela

Quem revende o webphone dentro do próprio produto não quer o nome de outra
empresa na tela, nem um "Suporte" que leva o cliente dele para outro lugar.
`branding` troca **tudo que cita o BCVOZ**, no webphone e no que o SDK põe na
página do CRM:

```js
BCVoz.init({
  crm: 'auto',
  branding: {
    name: 'Acme Voz',
    article: 'a',                                   // "Entrar na Acme Voz"; o padrão é 'o'
    logo: 'https://cdn.acme.com/logotipo.svg',      // tela de login
    headerLogo: 'https://cdn.acme.com/simbolo.svg', // cabeçalho, depois do login
    icon: 'https://cdn.acme.com/simbolo.svg',       // botão "Entrar" e avisos no CRM
    palette: 'teal',
    links: {
      support: 'https://wa.me/5511999999999',
      terms: 'https://acme.com/termos',
    },
  },
})
```

**Só o `name` já cobre os textos**: login, cartões, avisos, dicas dos botões,
título da janela e as mensagens que chegam do servidor. A chave de API que a
primeira conexão cria no CRM também leva esse nome.

**`name: ''` é sem marca nenhuma**: some onde ela é só um nome, e vira
"webphone" no meio da frase ("Entrar no webphone"). A chave de API se chama
"Webphone". Não passar `name` deixa tudo como está.

| chave | o que faz |
|---|---|
| `name` | o nome da marca (uma linha, até 40 caracteres) |
| `article` | `'o'` (padrão) ou `'a'`: "no Acme" / "na Acme Voz" |
| `icon` | o símbolo no botão "Entrar" e nos avisos do CRM. Sem ele, vale o logo do cabeçalho (`headerLogo`, `titleLogo` ou `logo`); sem nenhum, o espaço some |
| `texts` | uma frase específica: `{ 'Entrar no BCVOZ': 'Ligar pela Acme' }`. A chave é a frase inteira, com "BCVOZ" ou já com o seu nome |
| `links` | para onde levam os links (abaixo) |

#### Os links

| chave | onde aparece |
|---|---|
| `signup` | "Criar conta", no login e nos avisos do CRM |
| `support` | "Suporte", no login, no menu e nas mensagens de erro |
| `portal` | o portal, no login, no histórico e no menu |
| `sales` | "Falar com vendas", no menu |
| `speedtest` | teste de velocidade, no aviso de internet lenta |
| `terms` | "termos de uso", no aceite da primeira conexão |
| `status`, `help` | página de status e ajuda (esta versão do webphone ainda não mostra) |

Uma URL troca o destino e `false` tira. **Com `name`, o link que você não
informar some**, em vez de levar o seu cliente para nós; `links: false` tira
todos. Só os termos ficam na frase, sem o link: informe `links.terms`, para a
pessoa poder ler o que aceita. Aceitam `https:`, `mailto:` e `tel:`; fora disso,
o link é ignorado com aviso no console.

> **Mudou na 0.10.0.** Antes, com `name` e sem `links`, os links do login
> continuavam sendo os nossos.

#### Na revenda: a primeira conexão de cada cliente

Com o SDK no CRM (`crm: 'auto'`) e a sua marca no `branding`, falta **um passo
por empresa cliente, uma vez só**: a primeira conexão. É ela que cria a chave de
API no CRM do cliente e **ativa a integração**. Antes dela não há login rápido,
nem registro das ligações na conversa.

1. **Configure o `branding.name` antes.** A chave nasce com esse nome, e trocar
   a marca depois não renomeia a chave que já existe.
2. Entre no **CRM do cliente** com um usuário **administrador** de lá (na Leona,
   o dono ou um administrador).
3. Abra o webphone e entre com **e-mail e senha** de um usuário com perfil
   **Cliente** ou **Administrador** da empresa **desse cliente**. O login rápido
   ainda não funciona aqui, e a conta da revenda não serve: o cartão não aparece.
4. No cartão **"Conectar"**, aceite os termos e clique em **Conectar**. O SDK
   cria a chave, entrega ao servidor e a integração fica ativa. Ninguém copia
   nem cola chave.
5. Pronto: o cartão some para a empresa inteira. Cada pessoa que abrir o CRM
   entra no webphone sozinha, sem senha e sem aceite; quem ainda não tem usuário
   ganha um (perfil Atendente), com ramal, na primeira entrada.

**Cadastre a empresa no BCVOZ com um e-mail da revenda, não com o do cliente.**
Administrador do BCVOZ entra com e-mail e senha, por segurança: se o e-mail do
cliente já for o do administrador, ele não terá o login rápido (a não ser que
ele mesmo faça a primeira conexão).

| CRM | O que a primeira conexão faz |
|---|---|
| Juríchat, BravoChat, Fluxo Jurídico | cria a chave de API com o seu nome |
| Z-PRO (e as marcas dela) | cria uma "API / Serviço externo" com o seu nome; precisa de um WhatsApp conectado |
| DataCrazy | cria a chave de API; a DataCrazy manda um **código por e-mail**, que a pessoa digita na hora |
| Leona | não tem chave: só confere o administrador e ativa |

O cartão não apareceu? Ou a empresa já está ligada, ou um dos dois usuários (o
do CRM ou o do webphone) não é administrador.

#### O que o SDK não alcança

- Os endereços na aba Rede e no código da página (`pabx.teambravotech.com`,
  `@bcvoz/webphone`, `window.BCVoz`) e as mensagens do console.
- Os e-mails do servidor (convite, senha) e as páginas que um link abrir.
- Em `mode: 'hosted'`, tudo de dentro do webphone: só valem as cores e o
  `titleLogo`.
- **CSP do CRM:** as imagens da sua marca carregam na página dele. Se o
  `img-src` não liberar o seu domínio, use `data:image/…`.
- Dentro do webphone, um contato que tenha "BCVOZ" no nome aparece com o seu
  nome. Na página do CRM isso não acontece: lá só os elementos do SDK mudam.

#### Três lugares para a logo: o login, o cabeçalho e a barra

Desde a 0.10.0 a janela abre **sem a barra do SDK**, igual à da extensão
(`frame: 'none'`; `frame: 'bar'` devolve a barra). Então, depois do login, a
marca mora no **cabeçalho do webphone**, um espaço de 17px no alto:

```js
BCVoz.init({
  branding: {
    logo:       'https://cdn.acme.com/logotipo.svg', // tela de login: a marca inteira
    headerLogo: 'https://cdn.acme.com/simbolo.svg',  // cabeçalho, depois do login
  },
})
```

| chave | onde | padrão |
|---|---|---|
| `logo` · `logoLight` · `logoHeight` | tela de login, acima do "Entrar" | 44px (teto) |
| `headerLogo` · `headerLogoLight` · `headerLogoHeight` | cabeçalho do webphone, depois do login | 17px |
| `titleLogo` · `titleLogoLight` · `titleLogoHeight` | barra de título, com `frame: 'bar'` | 16px |

Sem `headerLogo`, o cabeçalho usa o `titleLogo` (a versão compacta da marca);
sem os dois, o `logo` do login. `headerLogo: false` deixa o espaço vazio. Com
`name` e sem imagem, o nome vai escrito no login **e** no cabeçalho.

#### Trocar a marca por código, com o webphone aberto

```js
BCVoz.setBranding({ headerLogo: 'https://cdn.acme.com/simbolo-natal.svg', palette: 'teal' })
```

O mesmo objeto do `branding`, e ele **substitui** a marca inteira: o que não
vier volta ao de fábrica. Logotipos, cores, textos, símbolo e links mudam na
hora, no webphone e na página do CRM, sem recarregar — uma ligação em curso não
cai. No `mode: 'hosted'` só a moldura (cores e `titleLogo`) muda, como no init.

#### Dois logotipos: o da tela e o da barra

A barra de título da janela tem 36px de altura e lê o logotipo a 16px. Um
logotipo por extenso ali vira um borrão — então são **dois arquivos do mesmo
manual de marca**, cada um pela sua chave:

```js
BCVoz.init({
  branding: {
    logo:      'https://cdn.acme.com/logotipo.svg',  // tela de login: a marca inteira
    titleLogo: 'https://cdn.acme.com/simbolo.svg',   // barra de título: o símbolo
  },
})
```

| chave | onde | padrão |
|---|---|---|
| `logo` · `logoLight` · `logoHeight` | tela de login, acima do "Entrar" | 44px |
| `titleLogo` · `titleLogoLight` · `titleLogoHeight` | barra de título da janela | 16px |

`titleLogo` **não** herda de `logo`, de propósito: a barra fica com o texto
até você mandar um símbolo para lá. As versões `*Light` são a arte para o tema
claro; sem elas, a mesma arte serve aos dois temas — e a herança é por par,
nunca cruzada, para o logotipo inteiro não acabar na barra de 16px só no tema
claro.

#### A cor da marca

`palette` troca a cor da moldura — aba de abertura, barra de título, borda,
badge, realces — em combinações já conferidas de contraste:

```js
BCVoz.init({ branding: { palette: 'teal' } })
```

| id | | id | |
|---|---|---|---|
| `violet` | Violeta (BCVOZ, o padrão) | `emerald` | Esmeralda |
| `indigo` | Índigo | `amber` | Âmbar |
| `blue` | Azul | `crimson` | Carmim |
| `teal` | Oceano | `slate` | Grafite |

A lista sai em `BCVoz.palettes`, com `label` — quem monta um seletor de marca
itera nela em vez de repetir os hexadecimais. Cada sugestão passa, em teste,
pelo mínimo do WCAG nos dois temas: 3:1 do ícone branco sobre a aba e 4.5:1 do
texto sobre a barra.

Campo avulso vence o da paleta: `{ palette: 'teal', color: '#047857' }`
funciona. São quatro, todos em hexadecimal — `color`, `colorHover`, `surface`
(a moldura no tema escuro) e `surfaceLight` (no claro). Texto, bordas e
realces saem da **luminância** da superfície: uma cor clara no tema escuro
recebe texto escuro e continua legível.

O que a paleta **não** pinta: o interior do webphone, que tem tema próprio
auditado nos dois modos, e o botão verde de atender — verde ali quer dizer
"atender", não "marca".

**Como funciona.** Os logotipos são CSS no documento do `srcdoc`, aplicado
**antes** de o bundle avaliar, então o nosso não chega a piscar. Os textos e os
links são trocados na tela, no momento em que nascem (`src/marca-textos.js`):
um observador guarda o original de cada um, e é por isso que o `setBranding()`
troca e desfaz sem recarregar. Na página do CRM ele só olha os elementos do SDK
(`id="_bp…"`); campo de digitação nunca é tocado. `smoke-marca-textos` passa
**toda frase da extensão que cita o BCVOZ** pela troca e reprova se sobrar uma.

O nome da chave de API é o único ponto em que `host/crm/` difere da extensão:
`scripts/nome-da-chave.mjs` lista as linhas, e o sync para se alguma mudar.

### Chamada muda: quando o navegador não gera candidato ICE

O caso que deu origem a isto (2026-10-09): chamada atendida, 42 segundos, muda
dos dois lados, **sem um erro no console**. O SIP tinha completado; o PABX
tinha respondido com um SDP exemplar. O que faltava era do lado do navegador —
uma extensão de VPN tinha ligado
`webrtc.ip_handling_policy = "disable_non_proxied_udp"`, e com ela o Chrome não
emite candidato ICE nenhum: a oferta sai sem uma linha `a=candidate` e o PABX
não tem para onde mandar RTP.

Nada disso aparece na sinalização, então o SDK passou a olhar o único sinal
honesto: a coleta de candidatos terminar vazia. Quando isso acontece, ele emite
`media:blocked` e mostra um aviso no rodapé da janela em vez de deixar a pessoa
falando sozinha.

```js
BCVoz.on('media:blocked', ({ reason, message }) => {
  // reason: 'no_ice_candidates'
  mostreNoSeuApp(message)
})
```

**`iceServers`** é o outro lado da moeda. O webphone criava a conexão com
`{ iceServers: [] }` — ou seja, dependia inteiramente dos candidatos que o
navegador gera, o que basta quando o PABX anuncia IP público e falha calado
quando o cliente não gera nenhum. Passe os seus:

```js
BCVoz.init({
  session,
  iceServers: [
    { urls: 'stun:stun.exemplo.com:3478' },
    // TURN sobre TCP/TLS 443 é o que atravessa rede que corta UDP.
    { urls: 'turn:turn.exemplo.com:443?transport=tcp',
      username: '…', credential: '…' },
  ],
})
```

Vale nos dois modos: em `srcdoc` os servidores são entregues ao documento antes
do bundle avaliar; em `hosted` vão pela ponte, sempre antes da primeira
chamada. Não existe default — credencial de TURN é por cliente, e embutir uma
no pacote a entregaria a qualquer integrador. **STUN sozinho não resolve rede
que bloqueia UDP**; para esses casos só TURN em TCP/TLS.

---

## Requisitos

- **HTTPS obrigatório** no site do cliente — `getUserMedia` só existe em *secure
  context*. `localhost` funciona no desenvolvimento; o SDK avisa no console se detectar
  contexto inseguro.
- Navegadores com WebRTC e Shadow DOM: Chrome/Edge 88+, Firefox 90+, Safari 14+.
- O site do cliente **não** pode ter um CSP `frame-src` que bloqueie
  `webphone.bravophone.com` — vale documentar isso no onboarding.

---

## Licença

Software proprietário da **BravoTech**. Todos os direitos reservados.
O pacote npm é publicado para consumo pelos integradores; o código deste repositório
não é open source.
