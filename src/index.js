import { createWidget } from './widget.js'
import { PALETAS as PALETAS_CRUAS } from './marca.js'

/**
 * As paletas sugeridas, congeladas: são sugestão nossa, não estado do
 * integrador. Quem monta um seletor de marca itera nisto em vez de repetir os
 * hexadecimais na própria página — e assim um ajuste de contraste aqui chega
 * lá sozinho.
 */
const PALETAS = Object.freeze(
  Object.fromEntries(
    Object.entries(PALETAS_CRUAS).map(([id, p]) => [id, Object.freeze({ id, ...p })]),
  ),
)

// Sem default: o modo 'hosted' exige que o integrador diga qual é o host.
// Um default apontando para um domínio não publicado falha em DNS e o erro
// aparece longe da causa.
const DEFAULT_HOST = ''

let instance = null
const listeners = new Map()

function emit(event, payload) {
  listeners.get(event)?.forEach((fn) => {
    try { fn(payload) } catch (err) { console.error('[BCVoz] listener falhou:', err) }
  })
  listeners.get('*')?.forEach((fn) => {
    try { fn({ event, payload }) } catch (err) { console.error('[BCVoz] listener falhou:', err) }
  })
}

function requireInstance() {
  if (!instance) throw new Error('BCVoz: chame BCVoz.init() antes.')
  return instance
}

const BCVoz = {
  /**
   * Monta o webphone na página.
   * @param {object} opts
   * @param {string} [opts.hostUrl]  Origem do webphone hospedado.
   * @param {object} [opts.session]  Sessão do /api/voxfree/login — o objeto
   *   inteiro: { vxToken, expiresIn, sip, tenant, ramal, clienteId, ramaisUrl }.
   *   É o que o webphone precisa para registrar sem passar pela tela de login.
   * @param {string} [opts.token]    Atalho para `{ vxToken }`. Sozinho não
   *   basta: sem sip e ramal o webphone carrega mas não registra.
   * @param {string} [opts.email]  Para quem NÃO injeta sessão. Sem `session`
   *   nem `token`, o webphone sobe na tela de login dele e a pessoa entra por
   *   conta própria; este e-mail chega lá preenchido e ela digita só a senha.
   *   Depois do login, o gerenciador de contas do webphone registra a conta
   *   por esse e-mail — então só endereço que de fato logou entra na lista.
   *   Formato inválido é ignorado com aviso no console. Só em `mode: 'srcdoc'`
   *   (o padrão), e ignorado quando há sessão: aí não há tela de login.
   * @param {'bottom-right'|'bottom-left'|'top-right'|'top-left'} [opts.position]
   * @param {boolean} [opts.open]     Abrir já visível (padrão: false, só o launcher).
   * @param {boolean} [opts.launcher] Exibir a aba de abertura (padrão: true).
   * @param {'hosted'|'srcdoc'} [opts.mode]
   *   'hosted' (padrão): o iframe navega para `hostUrl`. Uma origem fixa para
   *   o CORS dos backends, mas é um iframe de terceiro.
   *   'srcdoc': o iframe roda na origem do próprio site e busca o webphone no
   *   CDN. Some o iframe de terceiro — em troca, a origem do integrador
   *   precisa estar na allowlist de CORS dos backends.
   * @param {{hostname?: string, user?: string}} [opts.device] O que a página
   *   sabe da máquina, para o REGISTER identificar o aparelho na tela
   *   "Aparelhos" de uma ligação. Opcional; o que faltar não vai.
   * @param {object} [opts.branding]  White-label, para quem revende o
   *   webphone: `{ name, logo, titleLogo, palette, links }`.
   *   · `name`: o nome do cliente no lugar do logotipo, no título da janela e
   *     nas frases que citam a marca. `''` deixa os três vazios.
   *   · `logo` (+ `logoLight`, `logoHeight`): o logotipo da tela de login.
   *     `false` tira, ou uma URL (`https:`/`data:image/`) entra no lugar —
   *     tem precedência sobre `name` no espaço da imagem.
   *   · `titleLogo` (+ `titleLogoLight`, `titleLogoHeight`): a versão compacta,
   *     na barra de título da janela. Não herda de `logo`: ali cabem 16px.
   *   · `palette`: uma de `BCVoz.palettes`, ou as cores avulsas `color`,
   *     `colorHover`, `surface` e `surfaceLight` (hexadecimal).
   *   · `links`: `false` tira os três do rodapé, ou `{ signup, support,
   *     portal }` com `false` (tira) ou URL (troca) em cada um.
   *   `name`, `logo` e `links` só valem em `mode: 'srcdoc'` (o padrão); as
   *   cores e o `titleLogo` são da moldura e valem nos dois modos.
   * @param {RTCIceServer[]} [opts.iceServers]  STUN/TURN para a negociação de
   *   mídia. Padrão: nenhum — o webphone usa só os candidatos que o navegador
   *   gera, o que basta quando o PABX anuncia IP público. Passe TURN (de
   *   preferência TCP/TLS 443) para cobrir NAT simétrico e rede que corta UDP.
   *   Quando o navegador não gera candidato nenhum, o SDK emite
   *   `media:blocked` em vez de deixar a chamada ficar muda.
   * @param {() => Promise<object>} [opts.refreshSession]  Busca uma sessão
   *   nova no seu backend. Chamada antes do token vencer e quando a API
   *   devolve 401; sem ela o login cai quando o expiresIn acaba.
   * @param {number} [opts.refreshMargin]  Segundos antes do vencimento para
   *   renovar. Padrão: 20% do prazo, no máximo 5 min. Limitada a metade do prazo.
   * @param {number} [opts.refreshRetry]  Segundos entre tentativas que
   *   falharam. Padrão: 30. Mínimo: 5.
   * @param {object} [opts.crm]  Login rápido pelo CRM em que o webphone está
   *   embutido, como a extensão faz: `{ tipo, token, apiHost?, instancia?,
   *   login?, renovar? }`. `tipo` é jurichat, bravochat, fluxojuridico, zpro,
   *   datacrazy ou leona; `token` é o da pessoa logada no CRM. Sem `session`,
   *   o SDK troca o token por uma sessão do BCVOZ e entra sozinho; o resultado
   *   chega no evento `crm:status`. Sem `refreshSession`, a renovação também
   *   vai pelo CRM (`renovar` devolve um token novo dele, se o antigo vencer).
   */
  init(opts = {}) {
    if (instance) return instance
    if (typeof window === 'undefined' || !document.body) {
      throw new Error('BCVoz: init() precisa rodar no browser, após o <body> existir.')
    }
    if (location.protocol !== 'https:' && location.hostname !== 'localhost') {
      // getUserMedia só funciona em secure context — falhar cedo e claro
      // evita um bug reportado como "o microfone não funciona".
      console.warn('[BCVoz] Contexto inseguro: o microfone exige HTTPS ou localhost.')
    }
    // A versão vai junto: no modo srcdoc é ela que trava a URL dos assets no
    // CDN, garantindo que SDK e webphone nunca fiquem em versões diferentes.
    if (opts.mode === 'hosted' && !opts.hostUrl) {
      throw new Error(
        "BCVoz: mode 'hosted' exige hostUrl. Use mode 'srcdoc' (padrão) " +
        'para carregar o webphone do CDN sem depender de um host próprio.')
    }
    instance = createWidget({
      hostUrl: DEFAULT_HOST,
      version: BCVoz.version,
      ...opts,
      emit,
    })
    return instance
  },

  // ---- Controle da janela ----
  show()   { requireInstance().show() },
  hide()   { requireInstance().hide() },
  toggle() { requireInstance().toggle() },
  /** Abre a janela; se já estiver aberta, traz para a vista e destaca. */
  reveal() { requireInstance().reveal() },
  minimize(force) { requireInstance().minimize(force) },
  move(x, y)        { requireInstance().move(x, y) },
  resize(w, h)      { requireInstance().resize(w, h) },
  /** 'left' | 'right' | 'left-half' | 'right-half' | 'max' | 'float' */
  dock(zone)        { requireInstance().dock(zone) },
  /** Move a aba de abertura para o outro lado da viewport. */
  setLauncherSide(side) { requireInstance().setLauncherSide(side) },
  /** 'phone-waves' | 'waveform' | 'headset' | 'chat-phone' */
  setLauncherIcon(name) { requireInstance().setLauncherIcon(name) },
  /** Abre (true), fecha (false) ou alterna o painel de Recentes. */
  toggleRecents(open) { requireInstance().toggleRecents(open) },
  get recentsOpen() { return instance ? instance.recentsOpen : false },
  get isOpen() { return instance ? instance.isOpen : false },
  get geometry() { return instance ? instance.geometry : null },

  // ---- Telefonia ----
  /** Disca um número. Aceita formato livre; a normalização é a mesma da extensão. */
  call(number, meta)  { return requireInstance().bridge.call('call', { number, meta }) },
  hangup()            { return requireInstance().bridge.call('hangup') },
  answer()            { return requireInstance().bridge.call('answer') },
  /** Alterna o mudo — o bundle só expõe toggle, não aceita estado alvo. */
  mute()              { return requireInstance().bridge.call('mute') },
  /** Alterna a espera. Também toggle. */
  hold()              { return requireInstance().bridge.call('hold') },
  sendDTMF(tone)      { return requireInstance().bridge.call('dtmf', { tone }) },
  transfer(to)        { return requireInstance().bridge.call('transfer', { to }) },
  getStatus()         { return requireInstance().bridge.call('status') },
  /** Escreve no campo sem discar — para o usuário conferir antes. */
  setDial(number)     { return requireInstance().bridge.call('setDial', { number }) },
  clearDial()         { return requireInstance().bridge.call('clearDial') },
  /** Troncos disponíveis e qual está em uso. */
  getRoutes()         { return requireInstance().bridge.call('routes') },
  /** Troca a provedora pela qual as próximas ligações saem. */
  setRoute(id)        { return requireInstance().bridge.call('setRoute', { id }) },
  /** Aceita a sessão completa do login, ou só o vxToken (insuficiente sozinho). */
  setAuth(sessao) {
    const session = typeof sessao === 'string' ? { vxToken: sessao } : sessao
    // Pelo widget, e não direto na ponte: ele recomeça a contagem do prazo.
    return requireInstance().setAuth(session)
  },
  logout()            { return requireInstance().bridge.call('logout') },
  /**
   * Troca a marca com o webphone aberto, sem recarregar: o mesmo objeto do
   * `branding` do init (logo, headerLogo, titleLogo, name, palette, links…).
   * Substitui a marca inteira. O nome nas frases e a troca de destino de link
   * só mudam recarregando — o SDK avisa no console.
   */
  setBranding(branding) { return requireInstance().setBranding(branding) },
  /**
   * Conta ao webphone o que a página sabe da máquina (hostname, usuário).
   * Vai no REGISTER como X-Bravo-Device-*; se já registrado, reenvia.
   */
  setDevice(info)     { return requireInstance().bridge.call('device', info || {}) },

  // ---- Integração com o CRM ----
  /**
   * As rotas do CRM do `init({ crm })`. Todas devolvem o JSON do servidor.
   *   · entrar()          refaz o login rápido (ex.: depois de trocarToken)
   *   · trocarToken(t)    a pessoa trocou de conta no CRM, ou o token girou
   *   · podeEntrar()      { pode } — sim/não, sem abrir sessão
   *   · status()          { integrada, podeConectar } — precisa do webphone logado
   *   · ativar(dados)     liga a integração da empresa (a chave de API do CRM)
   *   · acao(nome, dados) as rotas a mais: DataCrazy (empresa, usuarios) e
   *                       Leona (empresa, equipe, vincular)
   */
  get crm() {
    const c = requireInstance().crm
    if (!c) throw new Error('BCVoz: o init() não trouxe `crm` ({ tipo, token }).')
    return c
  },

  /**
   * Põe os botões "Ligar pelo WhatsApp" e "Ligar convencional" no elemento
   * (ou seletor). `opcoes`: { telefone, nome?, canal?: { id, nome, telefone? },
   * modo?: 'match' | 'aleatorio' | { whatsapp, convencional }, classe?, rotulos? }.
   * Devolve { atualizar(opcoes), remover() }.
   */
  botoes(alvo, opcoes) { return requireInstance().botoes(alvo, opcoes) },

  // ---- Eventos ----
  /** Eventos: ready, state, call:dialing, call:incoming, call:answered,
   *  call:ended, call:blocked, media:blocked, resize, open, close, error,
   *  extension, session:renewed, session:expiring, session:expired,
   *  crm:status, crm:ligar. */
  on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, new Set())
    listeners.get(event).add(fn)
    return () => BCVoz.off(event, fn)
  },
  off(event, fn) { listeners.get(event)?.delete(fn) },

  destroy() {
    instance?.destroy()
    instance = null
    listeners.clear()
  },

  /**
   * As paletas sugeridas para `branding.palette`, por id:
   * `{ id, label, color, colorHover, surface, surfaceLight }`.
   */
  get palettes() { return PALETAS },

  // Substituída em build time pelo valor do package.json (ver vite.config.js).
  version: __BP_VERSION__,
}

// Uso via <script> puro: window.BCVoz.
if (typeof window !== 'undefined') {
  window.BCVoz = BCVoz
  // Nome anterior da marca. Integrações existentes chamam window.Bravophone;
  // o alias mantém todas funcionando e avisa uma vez para migrarem.
  if (!('Bravophone' in window)) {
    let avisou = false
    Object.defineProperty(window, 'Bravophone', {
      configurable: true,
      get() {
        if (!avisou) {
          avisou = true
          console.warn('[BCVoz] window.Bravophone foi descontinuado; use window.BCVoz.')
        }
        return BCVoz
      },
    })
  }
}

export default BCVoz
