export type LauncherIcon = 'phone-waves' | 'waveform' | 'headset' | 'chat-phone'

/** Resposta do `/api/voxfree/login`, repassada como está. */
export interface BCVozSession {
  vxToken: string
  /** Segundos até expirar; vira `bravophoneVxTokenExpiresAt`. */
  expiresIn?: number
  sip?: string
  tenant?: string
  ramal?: string
  clienteId?: string
  ramaisUrl?: string
  /**
   * O ramal SIP, como vem do `/api/voxfree/login`. **Obrigatório para
   * registrar**: o `checkToken` do webphone exige as duas metades — o
   * `vxToken` da sessão E um `extension` com `username` e `password`. Só a
   * sessão deixa o app parado na tela de login.
   *
   * Onde ele fica: o SDK o envia apenas pela ponte (postMessage) e o aplica
   * no store em memória do webphone. Nunca entra no HTML do iframe nem no
   * localStorage — a credencial SIP não fica legível no DOM da sua página.
   */
  extension?: {
    username: string
    password: string
    server?: string
    authID?: string
    displayName?: string
    label?: string
    [k: string]: unknown
  }
}

/**
 * O que a página sabe da máquina em que roda. Vai no REGISTER como
 * `X-Bravo-Device-Hostname` e `X-Bravo-Device-User`, e é o que faz a tela
 * "Aparelhos" de uma ligação mostrar "DESKTOP-JOAO01 · joao.silva" em vez
 * de IP + nome do software. Tudo opcional: o que faltar não é enviado.
 * Uma linha, até 128 caracteres; o excesso é cortado.
 */
export interface BCVozDevice {
  hostname?: string | null
  /** Expõe o usuário a quem administra a conta — informe só se for aceitável. */
  user?: string | null
}

/** Identificador de uma paleta sugerida. Ver `BCVoz.palettes`. */
export type BCVozPaletteId =
  | 'violet' | 'indigo' | 'blue' | 'teal'
  | 'emerald' | 'amber' | 'crimson' | 'slate'

/** Uma paleta sugerida, como `BCVoz.palettes` a devolve. */
export interface BCVozPalette {
  id: BCVozPaletteId
  /** Nome para exibir numa tela de preferências (ex.: 'Oceano'). */
  label: string
  color: string
  colorHover: string
  surface: string
  surfaceLight: string
}

/**
 * White-label: o que da marca BCVOZ aparece na tela, e o que entra no lugar.
 *
 * Dois lugares, regras diferentes. `name`, `logo` e `links` vivem DENTRO do
 * webphone (tela de login) e por isso só valem em `mode: 'srcdoc'` (o padrão).
 * As cores e o `titleLogo` são da moldura — barra de título, aba de abertura,
 * borda — que é do SDK nos dois modos.
 *
 * Nada disto muda o que o webphone faz; muda o que ele mostra.
 */
export interface BCVozBranding {
  /**
   * O nome do cliente. Entra em tudo que cita o BCVOZ: no lugar do logotipo,
   * no título da janela, nas frases do webphone, no que o SDK põe na página do
   * CRM, nas mensagens do servidor e no nome da chave de API que a primeira
   * conexão cria no CRM.
   *
   * `''` (ou `false`) é **sem marca**: o nome some, e no meio de uma frase vira
   * "webphone" ("Entrar no webphone"). Não passar a chave deixa tudo como está.
   *
   * Com `name`, os `links` que você não informar somem.
   *
   * Uma linha, até 40 caracteres. `logo` tem precedência no espaço da imagem;
   * `title` tem precedência na barra da janela.
   */
  name?: false | string
  /** O artigo do nome: "Entrar no Acme" (`'o'`, o padrão) ou "na Acme Voz" (`'a'`). */
  article?: 'o' | 'a'
  /**
   * Frases escolhidas uma a uma. A chave é a frase inteira, com "BCVOZ" ou já
   * com o seu nome: `{ 'Entrar no BCVOZ': 'Ligar pela Acme' }`.
   */
  texts?: Record<string, string>
  /**
   * O símbolo no botão "Entrar" e nos avisos que o SDK põe na página do CRM.
   * Sem ele, vale o logo do cabeçalho (`headerLogo`, `titleLogo` ou `logo`);
   * com `name` e sem nenhum, o espaço some. `https:` ou `data:image/…`.
   */
  icon?: false | string
  /**
   * O logotipo acima do "Entrar" — a marca inteira, que ali tem espaço.
   * `false` tira; uma URL (`https:` ou `data:image/…`) põe a sua no lugar,
   * limitada a 44px de altura (ou a `logoHeight`).
   */
  logo?: false | string
  /**
   * A arte do `logo` para o tema claro. Sem ela, o `logo` serve aos dois — o
   * que basta quando o desenho se lê nos dois fundos.
   */
  logoLight?: string
  /** Altura máxima do `logo`, em px. Padrão: 44. */
  logoHeight?: number
  /**
   * O logotipo da BARRA DE TÍTULO da janela: a versão compacta, lida a 16px de
   * altura. Entra no lugar do texto.
   *
   * Não herda de `logo` de propósito: um logotipo por extenso espremido em
   * 16px vira um borrão. São dois arquivos do mesmo manual de marca — o
   * símbolo e o logotipo — e cada um entra pela sua chave.
   *
   * Vale nos dois modos: a barra é do SDK.
   */
  titleLogo?: string
  /** A arte do `titleLogo` para o tema claro. Sem ela, vale o `titleLogo`. */
  titleLogoLight?: string
  /** Altura do `titleLogo`, em px. Padrão: 16; o máximo útil é 24. */
  titleLogoHeight?: number
  /**
   * O logotipo do CABEÇALHO do webphone, depois do login: o espaço de 17px no
   * alto da janela. Sem a barra do SDK (`frame: 'none'`, o padrão), é o lugar
   * da marca enquanto a pessoa usa o webphone. `false` deixa o espaço vazio.
   *
   * Sem ele, o cabeçalho usa o `titleLogo` (a versão compacta); sem os dois, o
   * `logo` da tela de login. Com `name` e sem imagem, o nome vai escrito.
   * Só em `mode: 'srcdoc'`.
   */
  headerLogo?: string | false
  /** A arte do `headerLogo` para o tema claro. Sem ela, vale o `headerLogo`. */
  headerLogoLight?: string
  /** Altura do `headerLogo`, em px. Padrão: 17 (o do webphone); máximo 24. */
  headerLogoHeight?: number
  /**
   * Uma paleta sugerida, que define `color`, `colorHover`, `surface` e
   * `surfaceLight` de uma vez — em combinações já conferidas de contraste.
   * Ver `BCVoz.palettes`. Campo avulso informado à parte vence o da paleta.
   */
  palette?: BCVozPaletteId
  /**
   * A cor da marca na moldura: aba de abertura, badge de chamadas perdidas,
   * realces. Hexadecimal (`#0f766e` ou `#0f7`).
   *
   * Não pinta o interior do webphone, que tem tema próprio, nem o botão verde
   * de atender — verde ali quer dizer "atender", não "marca".
   */
  color?: string
  /** A cor da aba sob o ponteiro. Padrão: o `color` 12% mais escuro. */
  colorHover?: string
  /**
   * O fundo da moldura no tema escuro — barra de título e borda da janela.
   * Texto, bordas e realces saem da luminância dela: uma superfície clara
   * recebe texto escuro e continua legível.
   */
  surface?: string
  /** O mesmo, no tema claro. */
  surfaceLight?: string
  /**
   * Os links e contatos do BCVOZ, em qualquer tela. `false` tira todos; por
   * chave, `false` tira aquele e uma URL troca o destino. **Com `name`, o que
   * não for informado some.**
   *
   * - `signup`: "Criar conta"
   * - `support`: "Suporte"
   * - `portal`: o portal
   * - `sales`: "Falar com vendas"
   * - `speedtest`: teste de velocidade
   * - `terms`: os termos do aceite da primeira conexão (sem ele, a frase fica sem link)
   * - `status`, `help`: status e ajuda
   */
  links?: false | {
    signup?: false | string
    support?: false | string
    portal?: false | string
    sales?: false | string
    speedtest?: false | string
    terms?: false | string
    status?: false | string
    help?: false | string
  }
}

/** Os CRMs com login rápido no servidor — os mesmos da extensão. */
export type BCVozCrmTipo = 'jurichat' | 'bravochat' | 'fluxojuridico' | 'zpro' | 'datacrazy' | 'leona'

/** Mostrar (true) ou esconder (false) cada botão que o núcleo põe no CRM. */
export interface BCVozCrmBotoes {
  /** "Ligar pelo WhatsApp", no cabeçalho da conversa. */
  whatsapp?: boolean
  /** "Ligar convencional", no cabeçalho da conversa. */
  convencional?: boolean
  /** O "Entrar no BCVOZ" flutuante, para quem ainda não entrou. */
  logarCom?: boolean
}

/**
 * O CRM em que o webphone está embutido.
 *
 * O SDK roda, na página, o código DA EXTENSÃO para aquele CRM — o núcleo
 * (`js/crm/bp-crm-nucleo.js`) e o adaptador dele: a extensão já sabe onde fica o
 * token da pessoa, a conversa aberta, o telefone, o canal e onde os botões
 * entram. Daí vêm os botões no cabeçalho, o login rápido sem senha, a troca
 * automática de usuário e o "Logar com", iguais aos da extensão.
 *
 * Só em `mode: 'srcdoc'` (o padrão): é o que deixa o webphone enxergar a sessão
 * que o núcleo abre. Nos CRMs que acham o token pelos pedidos do app (BravoChat,
 * DataCrazy, Juríchat), carregue o SDK cedo, no `<head>`.
 */
export interface BCVozCrm {
  /** `'auto'` (padrão) reconhece o CRM pelo endereço; a Z-PRO, marca branca, se prova sozinha. */
  tipo?: BCVozCrmTipo | 'auto'
  /** Esconder botões do núcleo. Também a qualquer momento, por `BCVoz.crm.botoes()`. */
  botoes?: BCVozCrmBotoes
  /** `false` não roda o núcleo da extensão (fica só o login com `token`). */
  adaptador?: boolean
  /**
   * O token da pessoa no CRM, para quem É o CRM e o tem em mãos. Soma o login
   * com ele (`POST /api/pabx/crm/:tipo/login`) e libera as rotas do servidor em
   * `BCVoz.crm` (podeEntrar, status, ativar…). Exige um `tipo` concreto.
   */
  token?: string
  /** Só Z-PRO, com `token`: a origem da API (`https://api.cliente.com`). */
  apiHost?: string
  /** Só BravoChat, com `token`: a instância (`chat`, `chat2`…). Ausente = `chat`. */
  instancia?: string
  /** Só DataCrazy, com `token`: quem entra, quando o admin escolhe (`mais_de_um_usuario`). */
  login?: string
  /** Com `token`: um token NOVO do CRM, quando o SDK for renovar a sessão do BCVOZ. */
  renovar?: () => Promise<string>
}

/** O CRM, pelo `BCVoz.crm`. */
export interface BCVozCrmAPI {
  /** O CRM em uso (o do adaptador, ou o `tipo` do token). */
  readonly tipo: BCVozCrmTipo | null
  /** Mostra (true) ou esconde (false) cada botão do núcleo. Vale na hora. */
  botoes(botoes: BCVozCrmBotoes): void
  /**
   * Liga para a conversa aberta no CRM, pela regra do botão do núcleo: o número
   * do canal da conversa, a escolha guardada, ou o menu. `trocar` abre o menu
   * sempre (é o clique direito do botão). Rejeita sem conversa aberta, ou com o
   * botão desligado (a empresa não tem número daquele tipo).
   */
  ligar(tipo: 'whatsapp' | 'convencional', opcoes?: { trocar?: boolean }): Promise<{ ok: true }>
  /**
   * Faz um botão SEU ligar como o nosso — o clique liga, o clique direito troca
   * o número. Esconda o nosso com `botoes({ whatsapp: false })` e o menu de
   * números abre embaixo do seu. Devolve a função que desfaz.
   */
  botao(elemento: Element | string, tipo: 'whatsapp' | 'convencional', opcoes?: { trocar?: boolean }): () => void
  /**
   * Com `crm.token`: refaz o login com o token. O resultado chega em `crm:status`.
   * Com `quickLogin: false`, não entra e devolve `{ status: 'desligado' }`.
   */
  entrar(): Promise<{ status: string }>
  /** Com `crm.token`: a pessoa trocou de conta no CRM. Não entra sozinho: chame `entrar()`. */
  trocarToken(token: string): void
  /** Com `crm.token`: `{ pode }`, sem abrir sessão. */
  podeEntrar(): Promise<{ ok: boolean; pode: boolean }>
  /** Com `crm.token`: `{ integrada, podeConectar }`. Precisa do webphone logado. */
  status(): Promise<Record<string, unknown>>
  /**
   * Com `crm.token`: liga a integração da empresa (admin logado). O token da
   * pessoa entra sozinho; `dados` leva a chave de API do CRM:
   *   jurichat { apiKey } · bravochat { apiId, apiToken, tenantNome? } ·
   *   fluxojuridico { apiToken, workspaceNome? } ·
   *   zpro { apiId, apiToken, tenantNome?, marca?, appHost? } ·
   *   datacrazy { apiKey } · leona { }
   */
  ativar(dados?: Record<string, unknown>): Promise<Record<string, unknown>>
  /** Com `crm.token`. DataCrazy: `empresa`, `usuarios`. Leona: `empresa`, `equipe`, `vincular`. */
  acao(nome: string, dados?: Record<string, unknown>): Promise<Record<string, unknown>>
}

export interface BCVozOptions {
  /** Origem do webphone hospedado. Só usado com `mode: 'hosted'`. */
  hostUrl?: string
  /**
   * Como o webphone é carregado. Padrão: `'srcdoc'`.
   *
   * - `'hosted'`: o iframe navega para `hostUrl`. Todos os requests saem de uma
   *   origem fixa, então o CORS dos backends não cresce com o número de
   *   clientes. É um iframe de terceiro, sujeito a bloqueadores e a storage
   *   particionado.
   * - `'srcdoc'`: o iframe roda na origem do próprio site e busca o webphone no
   *   CDN. Não é iframe de terceiro e não há partição de storage — mas a origem
   *   do integrador precisa estar na allowlist de CORS dos backends, senão o
   *   webphone carrega e não registra.
   */
  mode?: 'hosted' | 'srcdoc'
  /**
   * Só com `mode: 'srcdoc'`. De onde vêm os arquivos do webphone.
   * Padrão: o CDN travado na versão deste pacote. Precisa terminar com `/`.
   * Use para desenvolvimento (`http://localhost:5174/`) ou para servir os
   * assets de um espelho próprio.
   */
  hostBase?: string
  /**
   * Base da API. Padrão: `https://pabx.teambravotech.com`. Por ela o SDK
   * acompanha o ramal do usuário: se um for atribuído ou trocado no painel,
   * o webphone reage sem novo login. Com `''`, o estado é o do momento do
   * login e só muda com outro login.
   */
  apiBase?: string
  /**
   * Busca uma sessão nova no seu backend (o mesmo lugar de onde veio a do
   * `init`). O SDK chama antes do `vxToken` vencer — com 20% de folga,
   * no máximo 5 min antes — e também quando a API responde 401.
   *
   * Pode devolver só `{ vxToken, expiresIn }`: o resto da sessão continua
   * valendo. **Sem esta opção o login cai quando o `expiresIn` acaba**; o SDK
   * emite `session:expiring` para você chamar `setAuth()` por conta própria.
   */
  refreshSession?: () => Promise<Partial<BCVozSession> & { vxToken: string }>
  /**
   * Quantos segundos antes do vencimento renovar. Padrão: 20% do prazo do
   * token, no máximo 300 (um token de 1 h renova aos 55 min). Vale no
   * máximo metade do prazo — mais que isso, o SDK renovaria sem parar.
   */
  refreshMargin?: number
  /** Segundos entre tentativas quando a renovação falha. Padrão: 30. Mínimo: 5. */
  refreshRetry?: number
  /**
   * Login rápido pelo CRM, como a extensão faz. Sem `session`, o SDK entra
   * sozinho com o token da pessoa no CRM; sem `refreshSession`, renova por ele
   * também. Com `session`, ele não faz login, mas `BCVoz.crm` e os botões valem.
   */
  crm?: BCVozCrmTipo | 'auto' | BCVozCrm
  /**
   * `false` desliga o login rápido do CRM: a pessoa entra com e-mail e senha.
   * Some o "Entrar" da página do CRM e o "Entrar com" da tela de login, e param
   * a entrada automática, a troca automática de usuário e o login com
   * `crm.token`. Os botões de ligar e o cartão "Conectar" continuam.
   * Padrão: `true`. Sem `crm` não há login rápido, com ou sem esta opção.
   */
  quickLogin?: boolean
  /**
   * Sessão do `/api/voxfree/login`, repassada inteira. É o caminho correto:
   * o webphone precisa de `sip` e `ramal` para registrar.
   */
  session?: BCVozSession
  /**
   * Atalho para `{ vxToken: token }`. **Sozinho não basta** — sem `sip` e
   * `ramal` o webphone carrega, não registra, e o RouteSelector avisa
   * "faça login pelo webphone".
   */
  token?: string
  /**
   * Para quem **não** injeta sessão: sem `session` nem `token`, o webphone sobe
   * na tela de login dele e a pessoa entra por conta própria — com o
   * gerenciador de contas do webphone funcionando (várias contas no mesmo
   * aparelho, troca em um toque). Este e-mail chega à tela já preenchido, com
   * o cursor na senha.
   *
   * Depois do login, o gerenciador registra a conta por esse endereço, então
   * **só e-mail que de fato entrou aparece na lista** — um endereço que não
   * existe não vira conta. Formato inválido é ignorado com aviso no console.
   *
   * Só em `mode: 'srcdoc'` (o padrão). Ignorado quando há sessão: aí não há
   * tela de login, e regravar o e-mail lembrado faria o gerenciador batizar a
   * sessão com um endereço vindo de fora.
   */
  email?: string
  /** Canto inicial da janela. Padrão: 'bottom-right'. */
  position?: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'
  /** Abrir já visível. Padrão: false (mostra só o botão flutuante). */
  open?: boolean
  /** Exibir a aba lateral de abertura. Padrão: true. */
  launcher?: boolean
  /** Lado da viewport em que a aba fica colada. Padrão: 'right'. */
  launcherSide?: 'right' | 'left'
  /** Desenho da aba. Padrão: 'phone-waves'. */
  launcherIcon?: LauncherIcon
  /**
   * Texto da barra de título. Só usado quando `frame: 'bar'`.
   *
   * Padrão: `branding.name`, se houver, senão `'BCVOZ'`. String vazia tira o
   * título da barra — nenhum elemento é renderizado no lugar.
   */
  title?: string
  /**
   * Moldura da janela. Padrão: `'none'` desde a 0.10.0 — a janela fica igual à
   * da extensão.
   * - `'none'`: sem barra de título. A UI do webphone ocupa 100% da janela, o
   *   arraste acontece pelo próprio app, e os botões de Recentes e fechar
   *   aparecem no hover. A marca fica no cabeçalho do webphone
   *   (`branding.headerLogo`).
   * - `'bar'`: a barra do SDK em cima, com título (ou `branding.titleLogo`),
   *   indicador de estado, Recentes, minimizar e fechar. Era o padrão até a 0.9.
   */
  frame?: 'none' | 'bar'
  /**
   * O que arrastar até a borda superior faz. Padrão: `'max'` (gesto universal).
   * Use `'top-half'` para que o topo encaixe na metade superior — o máximo
   * continua disponível por `dock('max')`.
   */
  dockTop?: 'max' | 'top-half'
  /**
   * Padrão: `false` — o tamanho fica travado em 380×640, sem alças nas bordas
   * e sem encaixe ao arrastar (a janela continua arrastável). A largura só
   * muda pelo botão de Recentes. `true` devolve o redimensionamento livre.
   */
  resizable?: boolean
  /**
   * Botão na barra que abre o painel de Recentes ao lado do discador
   * (a janela vai de 380 para 660 de largura). Padrão: `true`.
   */
  recents?: boolean
  /** Identificação da máquina para o REGISTER. Ver `BCVozDevice`. */
  device?: BCVozDevice
  /**
   * Tira (ou troca) a marca BCVOZ da tela de login: o logotipo, o link de
   * suporte no WhatsApp e os links para o portal. Para quem revende o
   * webphone dentro do próprio produto. Ver `BCVozBranding`.
   *
   * Só em `mode: 'srcdoc'` (o padrão).
   */
  branding?: BCVozBranding
  /**
   * Servidores STUN/TURN para a negociação de mídia (WebRTC).
   *
   * Padrão: nenhum. O webphone usa apenas os candidatos que o navegador
   * gera — o que funciona quando o PABX anuncia um IP público, e **falha em
   * silêncio** quando o cliente não gera candidato algum: a chamada é
   * atendida pelo SIP e fica muda dos dois lados. Acontece com NAT simétrico,
   * rede que corta UDP e extensões de VPN que ligam
   * `webrtc.ip_handling_policy = disable_non_proxied_udp`.
   *
   * TURN sobre TCP/TLS 443 é o que cobre esses casos; STUN sozinho não
   * resolve rede que bloqueia UDP. Quando a coleta de candidatos termina
   * vazia, o SDK emite `media:blocked` e mostra um aviso na janela.
   */
  iceServers?: RTCIceServer[]
}

export interface CallInfo {
  id: string | null
  number: string | null
  direction: 'inbound' | 'outbound' | null
}

export interface BCVozRoute {
  id: string
  name: string
  /** Prefixo do tronco, somado ao destino do INVITE. '' quando não há. */
  prefix?: string | null
  kind?: string
}

export interface PhoneStatus {
  /** O app terminou de montar e aceita comandos. */
  ready: boolean
  inCall: boolean
  /** Fase bruta do bundle: idle, dialing, ringing (entrante) ou connected. */
  phase: string | null
  number: string | null
  incoming: boolean
  muted: boolean
  held: boolean
}

export type DockZone =
  /** Altura cheia, colada numa lateral; a largura atual é mantida. */
  | 'left' | 'right'
  /** Metade da tela na horizontal: largura W/2, altura cheia. */
  | 'left-half' | 'right-half'
  /** Largura cheia, metade da tela na vertical: altura H/2. */
  | 'top-half' | 'bottom-half'
  /** Metade da altura, mantendo a largura atual. */
  | 'top' | 'bottom'
  | 'max'
  /** Solta o encaixe e devolve o tamanho flutuante anterior. */
  | 'float'

export interface Geometry {
  x: number
  y: number
  width: number
  height: number
  /** Zona encaixada, ou null quando a janela está flutuando. */
  dock: Exclude<DockZone, 'float'> | null
}

export interface BCVozEvents {
  /** O webphone montou e aceita comandos. A versão está em `BCVoz.version`. */
  ready: { host: string }
  /** Hoje só `ready` e `error` chegam. Para acompanhar a ligação, use `call:*`. */
  state: { state: 'connecting' | 'ready' | 'ringing' | 'incall' | 'error' }
  /** Ligação chegando. A janela já abriu sozinha, e se restaurou se estava
   *  minimizada; em `call:ended` ela volta a ser o que era. Até a 0.9.0 nenhum
   *  evento `call:*` chegava ao site. */
  'call:incoming': CallInfo
  'call:dialing': CallInfo
  'call:answered': CallInfo
  'call:ended': CallInfo
  resize: { width: number; height: number; dock: Exclude<DockZone, 'float'> | null }
  /** O ramal do usuário mudou de estado — ver `reason`. */
  extension: {
    hasExtension: boolean
    reason: 'ok' | 'no_extension_assigned' | 'extension_invalid'
      | 'relogin_required' | 'credentials_not_available'
    message: string | null
  }
  open: undefined
  close: undefined
  reveal: undefined
  error: { message: string }
  /** O `refreshSession` trouxe uma sessão nova e ela já foi aplicada. */
  'session:renewed': { expiresIn: number | null }
  /** O token está para vencer e não há `refreshSession`: chame `setAuth()`. */
  'session:expiring': { expiresAt: number | null }
  /**
   * O token venceu e não foi possível renovar; o login vai cair.
   *
   * Vem de dois lugares: da renovação que falhou, aqui no SDK, e do próprio
   * webphone, quando a API recusa o token (401) e não há `refreshSession` que
   * o substitua. No segundo caso a pessoa vê o aviso de "você foi
   * desconectado" dentro do widget e volta à tela de login; `origin` diz que
   * consulta tomou o 401 (`ramal`, `rotas`, `presenca`, `qualidade`).
   */
  'session:expired': { reason: string; origin?: string | null }
  /**
   * A negociação de mídia não tem caminho: o navegador terminou a coleta sem
   * um único candidato ICE. A chamada conecta pelo SIP e fica **muda dos dois
   * lados**. Quase sempre é extensão de VPN ou política do navegador; veja
   * `iceServers` para o que o integrador pode fazer a respeito.
   */
  'media:blocked': { reason: 'no_ice_candidates'; message: string }
  /** O painel de Recentes abriu ou fechou. */
  recents: { open: boolean }
  /**
   * O resultado do login rápido pelo CRM. `logado` traz `ramal` e `clienteId`;
   * os outros status vêm como o servidor respondeu (`sem_usuario`,
   * `integracao_inativa`, `email_em_uso`, `sem_empresa`, `fora_do_tenant`,
   * `mais_de_um_usuario`…) e o webphone fica na tela de login. `erro` é falha de
   * rede. Nunca traz token nem credencial SIP.
   */
  'crm:status': { tipo: BCVozCrmTipo; status: string; [k: string]: unknown }
  /** O núcleo da extensão carregou na página: qual CRM e de qual versão da extensão. */
  'crm:pronto': { tipo: BCVozCrmTipo; extensao: string | null }
  /** Um botão do núcleo (ou `BCVoz.crm.ligar`) ligou: o telefone e o id da rota de saída. */
  'crm:ligar': { tipo: string | null; telefone: string; rota: string | null }
}

export interface BCVozInstance {
  el: HTMLElement
  show(): void
  hide(): void
  toggle(): void
  /** Abre a janela; se já estiver aberta, traz para a vista e destaca. */
  reveal(): void
  readonly isOpen: boolean
  minimize(force?: boolean): void
  reveal(): void
  move(x: number, y: number): void
  resize(width: number, height: number): void
  dock(zone: DockZone): void
  setLauncherSide(side: 'right' | 'left'): void
  setLauncherIcon(name: LauncherIcon): void
  /** Abre (true), fecha (false) ou alterna o painel de Recentes. */
  toggleRecents(open?: boolean): void
  readonly recentsOpen: boolean
  readonly geometry: Geometry
  setAuth(session: BCVozSession): Promise<{ ok: true }>
  /** Troca a marca com o webphone aberto. Ver `BCVozAPI.setBranding`. */
  setBranding(branding: BCVozBranding): { ok: true }
  /** As rotas do CRM do init, ou null sem `crm`. */
  readonly crm: BCVozCrmAPI | null
  destroy(): void
}

export interface BCVozAPI {
  init(options?: BCVozOptions): BCVozInstance

  show(): void
  hide(): void
  toggle(): void
  minimize(force?: boolean): void
  move(x: number, y: number): void
  resize(width: number, height: number): void
  /** Encaixa a janela numa zona da viewport, ou 'float' para soltar. */
  dock(zone: DockZone): void
  readonly isOpen: boolean
  readonly geometry: Geometry | null
  /** Abre (true), fecha (false) ou alterna o painel de Recentes. */
  toggleRecents(open?: boolean): void
  readonly recentsOpen: boolean

  /** Disca um número. Formato livre; a normalização é a mesma da extensão. */
  call(number: string, meta?: Record<string, unknown>): Promise<{ ok: true }>
  hangup(): Promise<{ ok: true }>
  answer(): Promise<{ ok: true }>
  /** Alterna o mudo. O bundle só expõe toggle — não aceita estado alvo. Vale
   *  desde que a ligação começa a chamar; numa recebida, só depois de atender. */
  mute(): Promise<{ ok: true }>
  /** Alterna a espera. Também é toggle, não set. */
  hold(): Promise<{ ok: true }>
  sendDTMF(tone: string): Promise<{ ok: true }>
  /** Transfere para um ramal da lista, pelo número exato. Rejeita se ele estiver
   *  offline, em ligação ou fora da lista. */
  transfer(to: string): Promise<{ ok: true }>
  getStatus(): Promise<PhoneStatus>

  /** Escreve no campo sem discar — para a pessoa conferir antes de ligar. */
  setDial(number: string): Promise<{ ok: true; number: string }>
  clearDial(): Promise<{ ok: true }>

  /**
   * Troncos disponíveis e qual está em uso.
   *
   * A rota decide por qual provedora a ligação sai, e o prefixo dela entra
   * no destino do INVITE.
   */
  getRoutes(): Promise<{ routes: BCVozRoute[]; selected: BCVozRoute | null; prefix: string }>
  /** Troca a provedora pela qual as próximas ligações saem. */
  setRoute(id: string): Promise<{ ok: true; selected: BCVozRoute | null; prefix: string }>
  /** Entra ou troca de pessoa na hora, mesmo com o webphone na tela de login. */
  setAuth(session: BCVozSession | string): Promise<{ ok: true }>
  /** Apaga a sessão. A tela aberta não volta sozinha ao login: use `destroy()`. */
  logout(): Promise<{ ok: true }>
  /**
   * Troca a marca com o webphone aberto, sem recarregar: o mesmo objeto do
   * `branding` do init. Substitui a marca inteira (o que não vier volta ao de
   * fábrica). Logotipos, cores, textos, símbolo e links mudam na hora, no
   * webphone e na página do CRM.
   */
  setBranding(branding: BCVozBranding): { ok: true }
  /** Informa (ou troca) o hostname/usuário enviados no REGISTER. */
  setDevice(info: BCVozDevice): Promise<{ ok: true; headers: number }>

  /** As rotas do CRM do `init({ crm })`. Lança erro se o init não trouxe `crm`. */
  readonly crm: BCVozCrmAPI

  on<K extends keyof BCVozEvents>(
    event: K,
    handler: (payload: BCVozEvents[K]) => void,
  ): () => void
  off<K extends keyof BCVozEvents>(
    event: K,
    handler: (payload: BCVozEvents[K]) => void,
  ): void

  destroy(): void
  /**
   * As paletas sugeridas para `branding.palette`, por id. Congelado — é
   * sugestão nossa, não estado do integrador.
   */
  readonly palettes: Readonly<Record<BCVozPaletteId, BCVozPalette>>
  readonly version: string
}

declare const BCVoz: BCVozAPI
export default BCVoz

/** @deprecated Use `BCVozSession`. */
export type BravophoneSession = BCVozSession
/** @deprecated Use `BCVozDevice`. */
export type BravophoneDevice = BCVozDevice
/** @deprecated Use `BCVozOptions`. */
export type BravophoneOptions = BCVozOptions
/** @deprecated Use `BCVozRoute`. */
export type BravophoneRoute = BCVozRoute
/** @deprecated Use `BCVozEvents`. */
export type BravophoneEvents = BCVozEvents
/** @deprecated Use `BCVozInstance`. */
export type BravophoneInstance = BCVozInstance
/** @deprecated Use `BCVozAPI`. */
export type BravophoneAPI = BCVozAPI

/**
 * A porta do host quando ele roda STANDALONE — o app móvel, que empacota
 * `host/` e é o próprio webphone (sem iframe pai). Só existe nesse modo.
 */
export interface BCVozHostAPI {
  versao: 1
  /**
   * Aplica uma sessão (a resposta de `/api/pabx/login` ou de
   * `/api/pabx/dispositivos/entrar`) como o login bem-sucedido faz: grava a
   * metade de storage e entrega `extension` ao store. Resolve quando a sessão
   * foi aplicada — o registro SIP segue pelo bundle.
   *
   * `donoDaIdentidade: true` desliga a troca de contas (padrão `false`).
   */
  entrarComSessao(
    session: BCVozSession & { extensionStatus?: unknown },
    opcoes?: { donoDaIdentidade?: boolean },
  ): Promise<{ ok: true; extension: boolean; extensionStatus: unknown }>
  /** Remove a metade de storage da sessão (o mesmo que o comando `logout`). */
  sair(): Promise<{ ok: true }>
}

declare global {
  interface Window {
    /** Só no host standalone (app móvel). Ver `BCVozHostAPI`. */
    BCVozHost?: BCVozHostAPI
    BCVoz: BCVozAPI
    /** @deprecated Nome anterior da marca. Use `window.BCVoz`. */
    Bravophone: BCVozAPI
  }
}
