# BCVoz Webphone SDK — contexto para agentes

Você vai integrar o webphone BCVOZ numa página web. Este documento é a
referência completa: **não invente métodos, eventos ou opções que não estejam
aqui.** Se algo que o usuário pede não existir na API, diga isso em vez de
supor um nome plausível.

Pacote: `@bcvoz/webphone` · versão atual `0.2.1` · só browser, sem
dependências.

---

## Integração recomendada — use esta

Cole **inline** no HTML. Não sugira um arquivo `.js` externo para este trecho:
ele existe justamente para escapar do cache, e um arquivo externo o traria de
volta.

```html
<script>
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

**Por que duas etapas, e não uma `<script src>` direta.** O CDN entrega a URL
sem versão (`/npm/@bcvoz/webphone`) e as faixas (`@0.2`) com
`max-age=604800` — sete dias de cache **no navegador do usuário**. Uma
publicação não alcança quem já carregou, e purgar o CDN não adianta: o cache
está na máquina dele. Já a URL com versão exata é `immutable`.

Resolver a versão primeiro junta o melhor dos dois: a consulta de metadados tem
`max-age=300` (cinco minutos), e o bundle vem de um cache que nunca precisa ser
revalidado.

**Só sugira uma `<script src>` com versão fixa** quando o usuário pedir
explicitamente para travar a versão — integração de terceiros, política de
build, ou SRI. Nesse caso:

```html
<script src="https://cdn.jsdelivr.net/npm/@bcvoz/webphone@0.10.0/dist/bcvoz.umd.js"></script>
```

Nunca sugira `/npm/@bcvoz/webphone` sem versão: é o pior dos dois mundos —
cache longo e sem garantia de estar atualizado.

Via npm: `import BCVoz from '@bcvoz/webphone'` (default export; não
há named export).

O UMD expõe `window.BCVoz`. **Não** use `BCVoz.default`.

---

## As oito coisas que mais dão errado

1. **A página precisa ser HTTPS ou localhost.** `getUserMedia` não existe fora
   de contexto seguro; o webphone carrega e nunca captura áudio. O SDK avisa no
   console, não lança.
2. **Passe a resposta do `/api/voxfree/login` INTEIRA**, incluindo o
   `extension`, em `init({ session })`. Estar logado exige duas metades: o
   `vxToken` e um `extension` com `username` e `password`. Faltando qualquer
   uma, o webphone carrega e fica na tela de login.
   Nunca escreva a sessão literal no HTML — injete no template, por usuário.
3. **`mute()` e `hold()` não aceitam argumento.** São *toggle*. `mute(true)`
   não faz o que parece: o argumento é ignorado. O mudo vale desde que a
   ligação começa a chamar; numa recebida, só depois de atender.
4. **`call()` devolve Promise e pode rejeitar** (número inválido, webphone
   ainda carregando). Sempre encadeie `.catch()` — sem ele, o clique do usuário
   falha em silêncio.
5. **`init()` é idempotente.** Chamar de novo devolve a mesma instância e
   ignora as novas opções. Para trocar de configuração: `destroy()` e `init()`.
6. **Não existe `call:failed`.** Uma chamada que não completa chega como
   `call:ended`.
7. **Nunca use a URL do CDN sem versão.** `/npm/@bcvoz/webphone` vem com
   sete dias de cache no navegador; correções não chegam ao usuário. Use o
   trecho de duas etapas acima.
8. **O widget vive em Shadow DOM.** `document.querySelector('.bp-root')` não
   encontra nada, e o CSS da página não alcança o widget. Não tente estilizar
   por fora: use as opções de `init()`.

---

## `BCVoz.init(options)`

Chame uma vez, com o `<body>` já existindo. Devolve a instância.

| Opção | Tipo | Padrão | Observação |
|---|---|---|---|
| `token` | `string` | — | Sessão do usuário, emitida pelo backend do integrador |
| `email` | `string` | — | **Só sem sessão.** A tela de login do webphone sobe com este e-mail preenchido; a pessoa digita só a senha. Só em `srcdoc` |
| `iceServers` | `RTCIceServer[]` | — | STUN/TURN da mídia. Sem isto, o webphone usa só os candidatos do navegador — e fica mudo se ele não gerar nenhum |
| `branding` | `BCVozBranding` | — | White-label completo (webphone e CRM). `name` troca "BCVOZ" em todos os textos, no título e no nome da chave de API criada no CRM (`name: ''` = sem marca); `article: 'o'\|'a'`; `texts: { 'frase original': 'sua frase' }`; `logo: false\|url` é o da tela de login (+ `logoLight`, `logoHeight`); `headerLogo` o do cabeçalho; `titleLogo` o da barra (`frame: 'bar'`); `icon` o símbolo no CRM; `palette` (ver `BCVoz.palettes`) ou `color`/`colorHover`/`surface`/`surfaceLight` em hex; `links: false\|{ signup, support, portal, sales, speedtest, status, help, terms }`: URL troca, `false` tira e, **com `name`, o que não for informado some**. Só cor e `titleLogo` valem em `hosted` |
| `apiBase` | `string` | `https://pabx.teambravotech.com` | Acompanha o ramal: mudou no painel, o webphone reage sem novo login |
| `refreshSession` | `() => Promise<{ vxToken, expiresIn }>` | — | Busca sessão nova no backend do integrador, antes de o token vencer e no 401. **Sem ela, o login cai quando o `expiresIn` acaba** |
| `refreshMargin` | `number` | 20% do prazo, máx. 300 | Segundos antes do vencimento para renovar |
| `refreshRetry` | `number` | `30` | Segundos entre tentativas quando a renovação falha. Mínimo 5 |
| `crm` | `'auto' \| string \| object` | — | Só dentro de um dos seis CRMs: botões na conversa e login rápido. Em outro sistema, não passe |
| `quickLogin` | `boolean` | `true` | `false` desliga o login rápido do CRM: a pessoa entra só com e-mail e senha |
| `mode` | `'srcdoc' \| 'hosted'` | `'srcdoc'` | `'hosted'` exige `hostUrl` e um host publicado |
| `hostBase` | `string` | CDN desta versão | Só em `srcdoc`. Deve terminar em `/` |
| `hostUrl` | `string` | domínio oficial | Só em `hosted` |
| `frame` | `'none' \| 'bar'` | `'none'` | Sem barra, igual à extensão (padrão desde a 0.10.0); `'bar'` põe a barra do SDK |
| `position` | `'bottom-right' \| 'bottom-left' \| 'top-right' \| 'top-left'` | `'bottom-right'` | Canto inicial |
| `open` | `boolean` | `false` | `false` = começa recolhido na aba |
| `launcher` | `boolean` | `true` | Exibir a aba lateral |
| `launcherSide` | `'right' \| 'left'` | `'right'` | Borda em que a aba cola |
| `launcherIcon` | `'phone-waves' \| 'waveform' \| 'headset' \| 'chat-phone'` | `'phone-waves'` | |
| `dockTop` | `'max' \| 'top-half'` | `'max'` | O que arrastar até o topo faz |
| `resizable` | `boolean` | `false` | Travado em 380×640; `true` libera as alças e o encaixe |
| `recents` | `boolean` | `true` | Botão que abre os Recentes ao lado do discador. Somem durante a ligação |
| `title` | `string` | `'BCVOZ'` | Só com `frame: 'bar'` |
| `device` | `{ hostname?: string, user?: string }` | — | Identifica a máquina no REGISTER (`X-Bravo-Device-Hostname/-User`). Só o que a página souber; `user` expõe o usuário ao administrador da conta |

### Sem sessão: o login é do próprio webphone

Se o integrador não tem como emitir a sessão, **não passe `session` nem
`token`**: o webphone abre a tela de login dele, com o gerenciador de contas
funcionando (várias contas no aparelho, troca em um toque). Sabendo o e-mail
da pessoa, `init({ email: 'ana@empresa.com.br' })` entrega a tela preenchida.

- O login é o do webphone: o SDK não vê senha e não emite token.
- A conta só entra no gerenciador **depois de um login bem-sucedido** — e-mail
  que não existe não vira conta. Formato inválido é ignorado com aviso.
- `email` é ignorado quando há `session`/`token`, e vale só em `mode: 'srcdoc'`.
- Sem token, o SDK não acompanha o ramal (`apiBase`); o resto funciona igual.

### Marca: logo trocável por código

`branding` (no init) e `BCVoz.setBranding(branding)` (a qualquer momento, sem
recarregar). Logo do login: `logo`; do cabeçalho depois do login: `headerLogo`
(sem ele, `titleLogo`, depois `logo`); da barra: `titleLogo`, só com
`frame: 'bar'`. O padrão de `frame` é `'none'` desde a 0.10.0 — a janela fica
igual à da extensão. `setBranding` substitui a marca inteira, textos e links
incluídos, sem recarregar. Não troque textos por conta própria no DOM do
webphone: use `name` e `texts`.

**Revenda: a primeira conexão.** Cada empresa cliente precisa ser conectada uma
vez; é isso que cria a chave de API no CRM e ativa a integração. Um administrador
do CRM entra no webphone com e-mail e senha de um usuário Cliente ou
Administrador **da empresa do cliente** (a conta da revenda não serve; o login
rápido só funciona depois) e clica em "Conectar" no cartão. Defina
`branding.name` antes: a chave nasce com esse nome. Depois disso, quem abrir o CRM sem
usuário no BCVOZ ganha um, com ramal, na primeira entrada. Na DataCrazy há um código por
e-mail; a Leona não tem chave. Nunca peça para alguém copiar e colar a chave.

### Dentro de um CRM: `crm: 'auto'`

Nos seis CRMs da extensão (`jurichat`, `bravochat`, `fluxojuridico`, `zpro`,
`datacrazy`, `leona`), `init({ crm: 'auto' })` roda na página o núcleo e o
adaptador **da extensão**: botões no cabeçalho da conversa, login rápido, troca
de usuário, "Entrar no BCVOZ". Não monte nada disso à mão.

- Esconder um botão: `crm: { botoes: { whatsapp: false } }` ou
  `BCVoz.crm.botoes({ whatsapp: false })`.
- Desligar o login rápido: `init({ crm: 'auto', quickLogin: false })`. A pessoa
  entra com e-mail e senha; os botões de ligar e o cartão "Conectar" continuam.
  `botoes.logarCom: false` só esconde o botão da página, não desliga o login.
- CRM fora dessa lista: **não passe `crm`**. Não há login rápido nem botões na
  conversa; a pessoa entra com e-mail e senha e o seu botão chama `BCVoz.call()`.
- Ligar com um botão próprio: `BCVoz.crm.botao(elemento, 'whatsapp')`, ou
  `BCVoz.crm.ligar('whatsapp' | 'convencional')` por código. É a regra do botão
  do núcleo (número do canal, menu). Não escolha a rota à mão com `setRoute`.
- Só em `mode: 'srcdoc'`. No BravoChat, DataCrazy e Juríchat, carregue o SDK no
  `<head>`.
- Quem é o próprio CRM pode somar `token` (+ `apiHost` na Z-PRO):
  `crm: { tipo, token }`. Isso libera `BCVoz.crm.podeEntrar/status/ativar/acao`.
  O resultado do login com token chega em `crm:status` (status diferente de
  `logado` é resposta, não erro de rede).

### `mode`: escolha entre os dois

- **`'srcdoc'`** — o iframe roda na origem da própria página e busca o webphone
  no CDN. Sem iframe de terceiro, sem storage particionado. **Exige que a
  origem do site esteja na allowlist de CORS dos backends do BCVoz.**
- **`'hosted'`** — o iframe navega para o domínio do BCVoz. Origem fixa,
  então o CORS não precisa conhecer o integrador. É iframe de terceiro: sujeito
  a bloqueadores e a storage particionado (o login não atravessa domínios).

Recomende `'srcdoc'` quando a origem já estiver liberada no CORS; caso
contrário `'hosted'`.

---

## Métodos

Todos os de telefonia devolvem `Promise`.

### Telefonia

| Método | Retorno | Notas |
|---|---|---|
| `call(number, meta?)` | `Promise<{ok, phone}>` | Número em formato livre |
| `answer()` | `Promise<{ok}>` | Atende a chamada entrante |
| `hangup()` | `Promise<{ok}>` | Encerra a chamada atual |
| `mute()` | `Promise<{ok}>` | **Toggle**, sem argumento. Vale desde que a ligação começa a chamar (0.10.0); numa recebida, só depois de atender |
| `hold()` | `Promise<{ok}>` | **Toggle**, sem argumento |
| `sendDTMF(tone)` | `Promise<{ok}>` | Um caractere: `'0'`–`'9'`, `'*'`, `'#'` |
| `transfer(to)` | `Promise<{ok}>` | Número exato de um ramal da lista de transferência (na Bravo Central, também um departamento). Rejeita se ele estiver offline, em ligação ou fora da lista |
| `getStatus()` | `Promise<PhoneStatus>` | Ver formato abaixo |
| `setAuth(sessao)` | `Promise<{ok}>` | Entra ou troca de pessoa na hora, sem recarregar, mesmo da tela de login. Passe a sessão inteira |
| `setDevice({ hostname, user })` | `Promise<{ok}>` | Informa hostname/usuário para o REGISTER; se já registrado, reenvia |
| `logout()` | `Promise<{ok}>` | Apaga a sessão. A tela aberta não volta sozinha ao login: para tirar o webphone da página, chame também `destroy()` |

`meta` de `call()` — todos opcionais, alimentam o card da chamada e os
relatórios: `{ name, crm, photo, gateway, dealId, url }`.

`PhoneStatus`: `{ ready, inCall, phase, number, incoming, muted, held }`.

### Janela

`show()` · `hide()` · `toggle()` · `reveal()` · `minimize(force?)` ·
`move(x, y)` · `resize(w, h)` · `dock(zone)` · `destroy()`

- `reveal()` — abre se fechada; se já aberta, traz para a vista e destaca. É o
  que a aba lateral chama ao ser clicada.
- `dock(zone)` — `'left'`, `'right'`, `'left-half'`, `'right-half'`,
  `'top-half'`, `'bottom-half'`, `'top'`, `'bottom'`, `'max'`, `'float'`.

### Aba lateral

`setLauncherSide('right' | 'left')` · `setLauncherIcon(nome)`

### Propriedades

`BCVoz.version` · `BCVoz.isOpen` · `BCVoz.geometry` · `BCVoz.palettes`
(as paletas sugeridas para `branding.palette`, por id, congeladas)
(`{x, y, width, height, dock}` ou `null` antes do `init`).

---

## Eventos

```js
const off = BCVoz.on('call:incoming', (payload) => { … })
off()                     // remove
BCVoz.off(evt, fn)   // equivalente
```

| Evento | Payload | Quando |
|---|---|---|
| `ready` | `{ host }` | A ponte conectou; o webphone pode receber comandos |
| `state` | `{ state }` | `'ready'` ao conectar, `'error'` quando a sessão cai. Para a ligação, use `call:*` |
| `extension` | `{ hasExtension, reason, message }` | O ramal mudou de estado: `ok`, `no_extension_assigned`, `extension_invalid`, `relogin_required`, `credentials_not_available`. **Explica o webphone que não registra** |
| `session:renewed` | `{ expiresIn }` | O `refreshSession` trouxe sessão nova, já aplicada |
| `session:expiring` | `{ expiresAt }` | Vai vencer e não há `refreshSession`: chame `setAuth()` |
| `session:expired` | `{ reason, origin }` | Venceu sem renovar; a pessoa volta à tela de login |
| `call:dialing` | `CallInfo` | Chamada de saída iniciada |
| `call:incoming` | `CallInfo` | Chamada entrante — a janela se abre sozinha |
| `call:answered` | `CallInfo` | Chamada atendida (entrante ou saída) |
| `call:ended` | `CallInfo` | Encerrada — **inclui as que falharam**. A janela que a ligação abriu se recolhe |
| `resize` | `{ width, height, dock }` | Janela redimensionada ou encaixada |
| `open` / `close` | — | Janela exibida ou recolhida |
| `reveal` | — | `reveal()` foi chamado |
| `error` | `{ message }` | Falha na ponte ou no carregamento |
| `recents` | `{ open }` | O painel de Recentes abriu ou fechou |
| `crm:pronto` | `{ tipo, extensao }` | Os botões do CRM carregaram |
| `crm:status` | `{ tipo, status }` | Resultado do login rápido; `logado` traz `ramal` e `clienteId` |
| `crm:ligar` | `{ tipo, telefone, rota }` | Alguém ligou por um botão do CRM |
| `media:blocked` | `{ reason, message }` | A coleta de ICE terminou sem candidato: a chamada conecta e fica **muda dos dois lados**. Quase sempre extensão de VPN ou política do navegador |

`CallInfo`: `{ id, number, direction }` — `direction` é `'inbound'` ou
`'outbound'`.

Use `on('*', ({ event, payload }) => …)` para todos. Bom para depurar; evite
deixar em produção.

---

## Padrão: click-to-call numa lista

```js
document.querySelectorAll('[data-fone]').forEach((el) => {
  el.addEventListener('click', () => {
    BCVoz.call(el.dataset.fone, {
      name: el.dataset.nome,
      crm: el.dataset.empresa,
      gateway: 'nome-do-sistema',   // identifica a origem nos relatórios
    }).catch((e) => console.error('não foi possível ligar:', e.message))
  })
})
```

## Padrão: carregar por JavaScript (SPA, Tag Manager)

Mesma estratégia de duas etapas, agora idempotente e com tratamento de erro:

```js
function carregarBCVoz() {
  if (window.BCVoz) return Promise.resolve(window.BCVoz)
  if (window.__bpCarregando) return window.__bpCarregando

  window.__bpCarregando = fetch(
    'https://data.jsdelivr.com/v1/packages/npm/@bcvoz/webphone/resolved'
  )
    .then((r) => r.json())
    .then(({ version }) => new Promise((ok, erro) => {
      const s = document.createElement('script')
      s.src = `https://cdn.jsdelivr.net/npm/@bcvoz/webphone@${version}/dist/bcvoz.umd.js`
      s.async = true
      s.onload = () => window.BCVoz
        ? ok(window.BCVoz)
        : erro(new Error('carregou mas a API não apareceu'))
      s.onerror = () => erro(new Error('falha ao carregar (rede, bloqueador ou CSP)'))
      document.head.appendChild(s)
    }))

  // Falha não pode ficar cacheada: a próxima chamada deve poder tentar de novo.
  window.__bpCarregando.catch(() => { window.__bpCarregando = null })
  return window.__bpCarregando
}
```

Trate sempre o `onerror`: bloqueador de conteúdo e CSP são causas reais, e sem
tratamento o botão de ligar simplesmente não faz nada.

---

## Requisitos da página hospedeira

- **HTTPS** (ou `localhost`).
- Se houver CSP, liberar `cdn.jsdelivr.net` em `script-src`, `style-src` e
  `font-src`. A maioria dos sites não tem CSP restritivo.
- O usuário concede o microfone **uma vez, para a origem do integrador** — não
  para o BCVoz. É consequência do modo `srcdoc`.

## Ao diagnosticar um problema

1. `window.BCVoz` existe? Se não, o script não carregou — veja rede, CSP,
   bloqueador.
2. O evento `ready` disparou? Se não, a ponte não conectou.
3. `state` veio `'error'`? Então é registro SIP: token inválido, ou a origem
   fora da allowlist de CORS dos backends.
4. Erros do webphone aparecem no console **de dentro do iframe** — nas
   devtools, troque o contexto do console.
5. `DataCloneError` no console: algo não serializável entrou no canal. A
   ponte copia tudo pelo algoritmo de clonagem estruturada, então passe **dado
   simples** em `session` e em `meta` — um objeto reativo (Vue, Svelte) é
   copiado para dado comum, mas função, nó do DOM e MediaStream são
   descartados, com aviso no console. A mensagem em si não se perde mais.
