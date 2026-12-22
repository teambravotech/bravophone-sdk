import { WIDGET_CSS } from './styles.js'
import { makeDraggable, loadGeometry, clamp } from './draggable.js'
import { createBridge } from './bridge.js'
import { makeLauncher, loadLauncherState, clampY } from './launcher.js'
import { ICONS, DEFAULT_ICON, GRIP_ICON } from './icons.js'
import { buildSrcdoc, hostBase as baseNoCdn } from './srcdoc.js'
import { acompanharRamal } from './ramal.js'
import { manterSessao } from './sessao.js'
import { normalizarEmail } from './login.js'
import { normalizarCrm, criarClienteCrm } from './crm.js'
import { adaptadorDaPagina, idsDosBotoes, idsDoLogarCom } from './crm/adaptadores.js'
import { criarChromeDaPagina, criarFetchDoCrm, carregarCrm } from './crm/pagina.js'
import {
  normalizarMarca, cssDaMarcaNaMoldura, logoDaBarra, soNoSrcdoc, cssDaMarca, cssDaMarcaNoCrm, marcaNaTela,
  nomeDaChave, SELETOR_NO_CRM,
} from './marca.js'
import { motorDaMarca } from './marca-textos.js'

const DEFAULTS = {
  // 380x640 é a geometria da janela nativa da extensão — o layout do
  // webphone é calibrado para ela, então é o ponto de partida aqui também.
  width: 380,
  height: 640,
  minWidth: 320,
  minHeight: 420,
  // Tetos generosos: o limite real é a viewport (ver limitsFor). O histórico
  // de chamadas fica ilegível espremido em 380px, então dá para alargar muito.
  maxWidth: 1600,
  maxHeight: 1400,
  margin: 24,
}

/**
 * Largura com o painel de Recentes aberto.
 *
 * O bundle desenha uma linha: a coluna do discador com 380px fixos
 * (.webphone-shell-main) e, ao lado, o painel de Recentes ocupando o que
 * sobrar. Em 380 o painel some; abrir os Recentes é dar a ele 280px.
 */
const LARGURA_RECENTES = 660
const RECENTES_KEY = 'bravophone:widget:recentes'

function lerRecentes() {
  try { return localStorage.getItem(RECENTES_KEY) === '1' } catch { return false }
}
function gravarRecentes(aberto) {
  try { localStorage.setItem(RECENTES_KEY, aberto ? '1' : '0') } catch { /* sem persistência */ }
}

const ICONE_RECENTES = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" ' +
  'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ' +
  'aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16"/>' +
  '<path d="M17 9h1M17 12h1M17 15h1"/></svg>'

function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v
    else if (k === 'text') el.textContent = v
    else if (v !== undefined && v !== null) el.setAttribute(k, v)
  }
  children.forEach((c) => el.appendChild(c))
  return el
}

export function createWidget(options) {
  const {
    hostUrl,
    token,
    session,
    // Sem sessão nenhuma, o webphone sobe na tela de login dele e a pessoa
    // entra por conta própria. Este e-mail chega lá preenchido — é a metade
    // que o sistema do integrador já sabe. Ver src/login.js.
    email,
    position = 'bottom-right',
    open = false,
    launcher = true,
    // Sem default aqui: `undefined` (não passou) é diferente de `''` (passou
    // vazio, quer a barra sem título). O default entra depois, porque pode
    // vir do branding.
    title,
    // 'none' por padrão desde a 0.10.0 (pedido do Vinicius, 21/12/2026): a
    // janela fica igual à da extensão, com 100% da UI do webphone — o arraste
    // vem de dentro do iframe e Recentes/fechar aparecem no hover. A marca mora
    // no cabeçalho do próprio webphone (branding.headerLogo). 'bar' devolve a
    // barra do SDK, com título, estado e minimizar.
    frame = 'none',
    // O que arrastar até a borda de cima faz. 'max' é o gesto universal;
    // troque para 'top-half' se preferir as metades verticais no topo.
    dockTop = 'max',
    // Lado da viewport em que a aba de abertura fica colada.
    launcherSide = 'right',
    // Desenho da aba: 'phone-waves' | 'waveform' | 'headset' | 'chat-phone'
    launcherIcon = DEFAULT_ICON,
    // 'srcdoc' é o padrão porque é o modo que funciona sem infraestrutura
    // nossa: o webphone vem do CDN, travado nesta versão. 'hosted' navega
    // para hostUrl e depende de um domínio publicado — se ele não existir,
    // o iframe falha em DNS antes de qualquer outra coisa.
    mode = 'srcdoc',
    // Base dos assets no modo srcdoc. Padrão: o CDN travado nesta versão.
    // Serve para desenvolvimento (localhost) e para quem espelhar os assets.
    hostBase,
    // Base da API, para acompanhar mudanças de ramal.
    //
    // TEM PADRÃO de propósito. Sem consulta, o webphone dependia do que viesse
    // no login para saber se há ramal — e quando não vinha nada, alguém tinha
    // de adivinhar. Era a adivinhação que acusava "sem ramal" quem tinha.
    // Com a consulta sempre de pé, a resposta certa chega sozinha.
    apiBase = 'https://pabx.teambravotech.com',
    // O que o integrador sabe da máquina — hostname e usuário — para o
    // REGISTER (X-Bravo-Device-*). Uma página não descobre isso sozinha;
    // quem embute num sistema interno costuma saber.
    device = null,
    // STUN/TURN para a negociação de mídia. Sem isto o webphone depende dos
    // candidatos que o próprio navegador gera — o que basta quando o PABX
    // anuncia IP público, e falha calado quando o cliente não emite candidato
    // nenhum (NAT simétrico, rede corporativa, extensão de VPN que liga
    // `disable_non_proxied_udp`). Ver o aviso `media:blocked`.
    iceServers = null,
    // White-label: tira (ou troca) o logotipo e os links do BCVOZ na tela de
    // login, põe o logotipo do integrador na barra de título e pinta a moldura
    // com a cor dele. Para quem revende o webphone dentro do próprio produto —
    // ver src/marca.js.
    branding = null,
    // () => Promise<sessão>: busca uma sessão nova no backend do integrador.
    // Sem ela o token vence e o login cai (ver sessao.js).
    refreshSession,
    // Ajustes da renovação, em segundos: quanto antes do vencimento renovar
    // e o intervalo entre tentativas que falharam. Ver sessao.js.
    refreshMargin,
    refreshRetry,
    // O CRM em que o webphone está embutido. 'auto' (ou o id) roda o núcleo e o
    // adaptador DA EXTENSÃO na página (src/crm/): botões, login rápido, troca de
    // usuário, "Logar com" — a extensão já sabe onde fica cada coisa em cada CRM.
    // { tipo, token } soma o login com o token que o próprio CRM entrega
    // (src/crm.js). { botoes: { whatsapp: false } } esconde um botão.
    crm,
    // false: ninguém entra pelo CRM, só com e-mail e senha (ou com `session`).
    // Some o "Entrar" da página e da tela de login, e param a entrada e a troca
    // automáticas. Os botões de ligar continuam. Ver src/crm/pagina.js.
    quickLogin = true,
    // false (padrão): o tamanho fica travado em 380x640 — sem alças nas
    // bordas e sem encaixe ao arrastar. A janela continua arrastável. A largura
    // só muda pelo botão de Recentes. true devolve o redimensionamento livre.
    resizable = false,
    // Botão na barra que abre e fecha o painel de Recentes.
    recents = true,
    version,
    emit,
  } = options

  // A sessão em vigor. Começa com a do init e muda a cada renovação ou setAuth.
  let sessaoAtual = session || (token ? { vxToken: token } : null)

  // `crm: 'auto'` (ou um id) vira { tipo }; o objeto vale como veio.
  const loginRapido = quickLogin !== false
  const crmPedido = typeof crm === 'string' ? { tipo: crm }
    : (crm && typeof crm === 'object' ? crm : null)
  // O login com o token entregue pelo CRM (src/crm.js) só existe com token. O
  // CRM vale mesmo com sessão injetada: status e ativar usam o cliente dele.
  const crmCfg = crmPedido && crmPedido.token ? normalizarCrm(crmPedido) : null
  // A sessão que o núcleo da extensão abre pelo login rápido mora só no
  // armazenamento do webphone; status/ativar a leem de lá quando não houver
  // uma injetada.
  const vxDoArmazem = () => {
    try { const v = JSON.parse(localStorage.getItem('bp.local.bravophoneVxToken') || 'null'); return v || null } catch { return null }
  }
  const clienteCrm = crmCfg
    ? criarClienteCrm({ apiBase, crm: crmCfg, vxToken: () => (sessaoAtual && sessaoAtual.vxToken) || vxDoArmazem() })
    : null

  // Quem injeta sessão impõe a identidade: não há tela de login para preparar,
  // e o `email` não vale nada ali. Vale só no caminho oposto — sem sessão.
  const emailDeLogin = sessaoAtual ? null : normalizarEmail(email)

  // A marca é validada uma vez, no init: URL torta vira aviso aqui, e não
  // um link quebrado na cara de quem for usar.
  // `let`: BCVoz.setBranding() troca a marca com o webphone aberto.
  let marca = normalizarMarca(branding)

  // O título da barra segue a mesma marca do resto: quem deu um nome ao
  // branding não deveria ter de repeti-lo aqui. `title` explícito ainda
  // manda, e vazio quer dizer barra sem título — não "volte a escrever BCVOZ".
  const tituloDe = (m) => (title !== undefined
    ? String(title)
    : (m && m.nome !== null ? m.nome : 'BCVOZ'))
  const titulo = tituloDe(marca)

  const srcdoc = mode === 'srcdoc'
  // Em srcdoc o documento herda a origem do site, então é com ela que a ponte
  // valida as mensagens — não com a do hostUrl.
  const origin = srcdoc ? window.location.origin : new URL(hostUrl).origin

  // O widget inteiro vive num Shadow DOM: o CSS da página do cliente não
  // alcança o widget, e o CSS do widget não alcança a página.
  const mount = h('div', { 'data-bravophone': 'root' })
  mount.style.cssText = 'all:initial;position:static'
  // A moldura acompanha o tema do webphone. Antes de o iframe carregar não há
  // quem perguntar, então partimos do sistema — que é o padrão do webphone
  // também, e por isso os dois combinam desde o primeiro quadro.
  // O logotipo da barra tem uma arte por tema, e quem troca a imagem é este
  // gancho — preenchido adiante, quando houver logotipo. Declarado aqui porque
  // o seguirTema já existe antes do header ser montado.
  let aoTrocarTema = null
  const seguirTema = (tema) => {
    if (tema === 'claro') mount.setAttribute('data-bp-tema', 'claro')
    else mount.removeAttribute('data-bp-tema')
    if (aoTrocarTema) aoTrocarTema(tema === 'claro' ? 'claro' : 'escuro')
  }
  try {
    seguirTema(window.matchMedia('(prefers-color-scheme: light)').matches ? 'claro' : 'escuro')
  } catch { /* navegador sem matchMedia: fica no escuro */ }

  const shadow = mount.attachShadow({ mode: 'open' })
  shadow.appendChild(h('style', { text: WIDGET_CSS }))
  // A cor da marca entra numa SEGUNDA folha, depois da nossa. Mesmo seletor,
  // ordem decide: `:host` do integrador vence o `:host` de fábrica sem precisar
  // de !important, e o bloco do tema claro continua valendo no tema claro —
  // o que um style inline no host estragaria, por vencer os dois de uma vez.
  const marcaCss = cssDaMarcaNaMoldura(marca)
  let folhaDaMoldura = marcaCss ? h('style', { text: marcaCss }) : null
  if (folhaDaMoldura) shadow.appendChild(folhaDaMoldura)

  const geometryDefaults = (() => {
    const { width, height, margin } = DEFAULTS
    const right = window.innerWidth - width - margin
    const bottom = window.innerHeight - height - margin
    const map = {
      'bottom-right': { x: right, y: bottom },
      'bottom-left': { x: margin, y: bottom },
      'top-right': { x: right, y: margin },
      'top-left': { x: margin, y: margin },
    }
    return clamp({ ...(map[position] ?? map['bottom-right']), width, height })
  })()

  let recentesAbertos = recents && lerRecentes()
  const larguraTravada = () => (recentesAbertos ? LARGURA_RECENTES : DEFAULTS.width)

  const salva = loadGeometry(geometryDefaults)
  const geo = clamp(resizable ? salva : {
    ...salva,
    // A posição de uma janela docada é a do encaixe (0,0 em 'max'), não a
    // que a pessoa escolheu: volta para o canto padrão.
    ...(salva.dock ? { x: geometryDefaults.x, y: geometryDefaults.y } : {}),
    dock: null,
    width: Math.min(larguraTravada(), window.innerWidth),
    height: Math.min(DEFAULTS.height, window.innerHeight),
  })

  const status = h('span', { class: 'bp-status', 'data-state': 'connecting' })
  const btnMin = h('button', { class: 'bp-btn bp-btn-min', title: 'Minimizar', text: '—' })
  const btnClose = h('button', { class: 'bp-btn bp-btn-close', title: 'Fechar', text: '×' })
  const btnRecentes = h('button', { class: 'bp-btn bp-btn-recentes', type: 'button' })
  btnRecentes.innerHTML = ICONE_RECENTES
  // O logotipo da barra, quando há: uma imagem no lugar do texto. É a versão
  // compacta da marca (titleLogo), não a da tela de login — ver src/marca.js.
  // Função porque o setBranding() remonta o mesmo elemento.
  const elementoDaMarca = (m) => {
    const t = tituloDe(m)
    const barra = logoDaBarra(m)
    aoTrocarTema = null
    if (!barra) return t ? h('span', { class: 'bp-title', text: t }) : null
    const img = h('img', { class: 'bp-logo', src: barra.escuro, alt: t || 'Webphone', draggable: 'false' })
    aoTrocarTema = (tema) => { img.src = tema === 'claro' ? barra.claro : barra.escuro }
    aoTrocarTema(mount.getAttribute('data-bp-tema') === 'claro' ? 'claro' : 'escuro')
    return img
  }
  let marcaEl = elementoDaMarca(marca)
  const header = h('div', { class: 'bp-header' }, [
    status,
    // Sem título não entra elemento nenhum: um <span> vazio ainda ocuparia o
    // espaço do flex e empurraria os botões.
    ...(marcaEl ? [marcaEl] : []),
    ...(recents ? [btnRecentes] : []),
    btnMin,
    btnClose,
  ])

  // allow="microphone" é o que libera getUserMedia dentro do iframe cross-origin.
  // Sem isso o webphone carrega mas nunca consegue capturar áudio.
  const frameEl = h('iframe', {
    class: 'bp-frame',
    // allow= é obrigatório no modo hospedado (cross-origin). Em srcdoc o
    // microfone já é herdado do topo, mas declarar não custa e documenta.
    allow: 'microphone; autoplay; clipboard-write; speaker-selection',
    // Nome acessível do iframe: acompanha a marca, como o <title> do documento.
    title: titulo ? 'Webphone ' + titulo : 'Webphone',
  })
  if (srcdoc) {
    frameEl.setAttribute('srcdoc',
      buildSrcdoc({ version, parentOrigin: origin, base: hostBase,
        email: emailDeLogin, iceServers, marca,
        // token sozinho vira uma sessão mínima; sem sip/ramal o webphone
        // carrega mas não registra.
        session: session || (token ? { vxToken: token } : null) }))
  } else {
    // No hospedado o documento é de outra origem: o SDK não alcança o
    // localStorage dele para deixar o e-mail pronto. Pela URL seria possível,
    // mas um e-mail em query string termina em log de servidor e proxy — o
    // mesmo motivo que mantém o token fora dela. A tela de login sobe vazia.
    if (emailDeLogin) {
      console.warn(
        "[BCVoz] email só vale em mode 'srcdoc': no hospedado a tela de login " +
        'é de outra origem, e um e-mail na URL do iframe acabaria em log de servidor.')
    }
    // Só o que vive DENTRO do documento do webphone se perde aqui. Cor,
    // paleta e logotipo da barra são da moldura, que é nossa nos dois modos —
    // avisar sobre eles seria avisar errado.
    const perdidos = soNoSrcdoc(marca)
    if (perdidos.length) {
      console.warn(
        "[BCVoz] branding." + perdidos.join(', branding.') + " só vale em mode 'srcdoc': " +
        'no hospedado o documento é de outra origem e o SDK não alcança o CSS dele. ' +
        'As cores e o titleLogo continuam valendo.')
    }
    frameEl.setAttribute('src',
      buildSrc(new URL(hostUrl), { token, embed: '1', parent: location.origin }))
  }

  // 8 alças: as laterais são o que resolve o histórico espremido. Com o
  // tamanho travado não há alça nenhuma.
  const DIRS = resizable ? ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se'] : []
  const handles = DIRS.map((d) => ({
    el: h('div', { class: `bp-h bp-h-${d}` }),
    dir: d,
  }))

  // Fantasma que mostra o encaixe antes de soltar.
  const preview = h('div', { class: 'bp-preview' })
  preview.hidden = true

  // Controles sobrepostos do modo sem moldura: aparecem no hover e flutuam
  // sobre o iframe, sem tirar um pixel da UI do webphone.
  // Só "fechar": minimizar esconderia .bp-body — e o overlay vive dentro dele,
  // deixando a janela sem como voltar. Recolher para o launcher já é o
  // equivalente a minimizar, e mantém um affordance visível.
  const ovClose = h('button', { class: 'bp-btn bp-btn-close', title: 'Fechar', text: '×' })
  const ovRecentes = h('button', { class: 'bp-btn bp-btn-recentes', type: 'button' })
  ovRecentes.innerHTML = ICONE_RECENTES
  const overlay = h('div', { class: 'bp-overlay' }, [...(recents ? [ovRecentes] : []), ovClose])

  const body = h('div', { class: 'bp-body' }, [frameEl, overlay])
  const root = h('div', { class: 'bp-root' }, [header, body, ...handles.map((x) => x.el)])
  if (frame !== 'bar') root.classList.add('bp-chromeless')
  root.hidden = !open

  // Aba lateral de abertura: fica colada na borda, arrasta na vertical e
  // revela a alça de pontinhos no hover.
  const icon = h('span', { class: 'bp-launcher-icon' })
  icon.innerHTML = ICONS[launcherIcon] || ICONS[DEFAULT_ICON]
  const grip = h('span', { class: 'bp-launcher-grip', 'aria-hidden': 'true' })
  grip.innerHTML = GRIP_ICON
  const launcherBtn = h('div', {
    class: 'bp-launcher',
    role: 'button',
    tabindex: '0',
    title: 'Abrir webphone',
    'aria-label': 'Abrir webphone',
  }, [
    grip,
    icon,
    h('span', { class: 'bp-badge' }),
  ])
  launcherBtn.dataset.state = 'connecting'
  // Fica visível mesmo com a janela aberta: é o ponto fixo de acesso, e some
  // só quando o integrador desliga o launcher.
  launcherBtn.hidden = !launcher

  shadow.append(preview, root, launcherBtn)
  document.body.appendChild(mount)

  const launcherState = loadLauncherState({
    side: launcherSide,
    y: Math.round(window.innerHeight / 2 - 24),
  })
  const launcherCtl = makeLauncher({
    el: launcherBtn,
    side: launcherState.side,
    y: clampY(launcherState.y, 48),
    // A aba nunca some, então o clique tem dois papéis: abrir quando fechada,
    // e localizar quando já aberta.
    onOpen: () => api.reveal(),
  })

  const drag = makeDraggable({
    root,
    handle: header,
    handles,
    preview,
    geometry: geo,
    limits: DEFAULTS,
    topDock: dockTop,
    canDock: resizable,
    onChange: (g) => emit('resize', { width: g.width, height: g.height, dock: g.dock || null }),
  })

  const bridge = createBridge({
    frame: frameEl,
    origin,
    onEvent: (name, payload) => {
      // O webphone avisa quando o tema muda — por escolha na aba
      // Configurações ou porque o sistema operacional trocou sozinho.
      if (name === 'theme:changed') seguirTema(payload && payload.theme)

      if (name === 'ready') {
        status.dataset.state = 'ready'
        launcherBtn.dataset.state = 'ready'
        // Reenvia pela ponte: no modo hospedado não há pré-gravação, e no
        // srcdoc isto confirma o que já foi gravado.
        if (sessaoAtual) {
          bridge.call('auth', { session: sessaoAtual }).catch(() => {})
        }
        // Antes do registro quando a sessão vai junto; se o webphone já
        // registrou (srcdoc com sessão pré-gravada), ele reenvia o REGISTER.
        if (device) bridge.call('device', device).catch(() => {})
        // Em srcdoc os servidores já chegaram pelo documento; no hospedado
        // esta é a única via. Em todo caso é antes da primeira chamada, que
        // é quando a conexão de mídia nasce.
        if (iceServers && !srcdoc) {
          bridge.call('ice', { iceServers }).catch(() => {})
        }

        acompanharRamalSePuder()
      }
      // O webphone também descobre sozinho que o token morreu — é ele quem
      // toma o 401 nas consultas de dentro. Mesmo tratamento do nosso aviso,
      // num funil só, para o integrador não receber o evento duas vezes.
      if (name === 'session:expired') { emitirSessao(name, payload); return }
      if (name === 'state') {
        const st = payload?.state ?? 'ready'
        status.dataset.state = st
        launcherBtn.dataset.state = st
      }
      // A JANELA DO WEBPHONE (12/12/2026): na extensão, uma ligação que chega abre a janela dela; no embed, o mesmo
      // pedido chega aqui pelo shim, e a janela é este widget. Sem isto ele ficava fechado e a ligação tocava sem
      // ninguém achar onde.
      if (name === 'window:create' || name === 'window:focus') { abrirParaLigacao(); return }
      if (name === 'call:incoming') {
        abrirParaLigacao()
        launcherBtn.dataset.badge = '1'
        launcherBtn.dataset.state = 'ringing'
      }
      if (name === 'call:answered') launcherBtn.dataset.state = 'incall'
      // Uma chamada que falha chega como 'call:ended': o estado do bundle não
      // distingue desligar de não completar, e inventar a diferença aqui seria
      // adivinhação.
      if (name === 'call:ended') {
        voltarAoQueEra()
        delete launcherBtn.dataset.badge
        launcherBtn.dataset.state = 'ready'
      }

      // Arraste originado dentro do iframe (modo sem moldura).
      if (name === 'drag:start') { drag.external.start(payload); return }
      if (name === 'drag:move')  { drag.external.move(payload); return }
      if (name === 'drag:end')   { drag.external.end(); return }

      emit(name, payload)
    },
  })

  let minimized = false
  // Como a janela estava quando a ligação a abriu: 'fechada', 'minimizada' ou
  // null (a ligação não mexeu nela, ou a pessoa mexeu depois).
  let antesDaLigacao = null

  /**
   * Põe o webphone inteiro à vista para uma ligação que chega.
   *
   * Minimizado, ele está "aberto" mas só com a barra de título: o botão de
   * atender não aparece, então restaura. E a mesma ligação pede a janela até
   * três vezes (window:focus, window:create e call:incoming); só a primeira
   * abre, para o integrador não receber três 'open'.
   */
  const abrirParaLigacao = () => {
    // Um segundo pedido da mesma ligação encontra tudo à vista e não mexe na
    // lembrança do primeiro.
    const estava = root.hidden ? 'fechada' : minimized ? 'minimizada' : null
    if (!estava) return
    if (minimized) api.minimize(false)
    if (root.hidden) api.show()
    antesDaLigacao = estava
  }

  /**
   * Terminou a ligação: a janela volta a ser o que era antes de tocar.
   *
   * Só desfaz o que a própria ligação fez. Se a pessoa já estava com o
   * webphone aberto, ou mexeu nele durante a conversa, fica como ela deixou.
   */
  const voltarAoQueEra = () => {
    const era = antesDaLigacao
    antesDaLigacao = null
    if (era === 'fechada') api.hide()
    if (era === 'minimizada') api.minimize(true)
  }

  let revealTimer = null
  let ramalWatcher = null
  let destruido = false

  /**
   * O ramal pode ser atribuído ou trocado sem novo login. Só faz sentido
   * acompanhar com o webphone de pé e uma sessão para perguntar — e a sessão
   * pode chegar DEPOIS do ready, quando vem do login pelo CRM. Por isso isto
   * roda nos dois momentos, e só a primeira vez que dá pega.
   */
  function acompanharRamalSePuder() {
    const tokenApi = sessaoAtual?.vxToken
    if (!apiBase || !tokenApi || ramalWatcher || !bridge.ready) return
    ramalWatcher = acompanharRamal({
      apiBase,
      token: tokenApi,
      onConsulta: (buscando) => {
        bridge.call('extensionStatus', { buscando }).catch(() => {})
      },
      onMudanca: (status) => {
        bridge.call('extensionStatus', { status }).catch(() => {})
        emit('extension', status)
      },
      // 401: o token venceu antes do previsto. Renova na hora; só se
      // não der vira erro (ver emitirSessao).
      onErroSessao: () => { sessaoViva.renovarAgora('401') },
    })
  }

  /** O que o integrador recebe em `crm:status`: nunca token nem credencial SIP. */
  const avisarCrm = (status, dados) => {
    const limpo = {}
    for (const [k, v] of Object.entries(dados || {})) {
      if (!/token|extension|senha|password|sip/i.test(k)) limpo[k] = v
    }
    emit('crm:status', { tipo: clienteCrm.tipo, status, ...limpo })
  }

  /**
   * O login rápido pelo CRM. Com `logado`, a sessão entra como num setAuth;
   * com qualquer outro status, o webphone fica na tela de login e o
   * integrador sabe por quê.
   */
  const entrarPeloCrm = () => clienteCrm.entrar().then((r) => {
    if (destruido) return { status: 'cancelado' }
    if (r.sessao) {
      return api.setAuth(r.sessao).then(() => {
        avisarCrm('logado', { ramal: r.sessao.ramal, clienteId: r.sessao.clienteId, usuarioCriado: r.sessao.usuarioCriado })
        return { status: 'logado' }
      })
    }
    avisarCrm(r.status, r.dados)
    return { status: r.status }
  }, (err) => {
    if (!destruido) avisarCrm('erro', { message: (err && err.message) || String(err) })
    return { status: 'erro' }
  })

  /** A renovação pelo CRM: token novo do integrador, se ele der, e o mesmo login. */
  const renovarPeloCrm = async () => {
    await clienteCrm.renovarToken()
    const r = await clienteCrm.entrar()
    if (r.sessao) return r.sessao
    avisarCrm(r.status, r.dados)
    throw new Error('o login pelo ' + clienteCrm.nome + ' respondeu ' + r.status)
  }

  /** Aplica no webphone uma sessão vinda do refreshSession. */
  const aplicarRenovada = (nova) => {
    const anterior = sessaoAtual
    // Renovação costuma devolver só token e validade: sip, ramal e o resto
    // continuam valendo. A validade NÃO é herdada — ela pertence ao token.
    sessaoAtual = { ...anterior, ...nova, expiresIn: nova.expiresIn }
    const envio = { ...sessaoAtual }
    // Credencial SIP igual à atual não volta pela ponte: o auth a reaplica
    // com addExtension no store, e não há garantia de que isso não mexa no
    // registro SIP — a renovação pode cair no meio de uma ligação.
    if (anterior?.extension &&
        JSON.stringify(anterior.extension) === JSON.stringify(sessaoAtual.extension)) {
      delete envio.extension
    }
    return bridge.call('auth', { session: envio })
  }

  const emitirSessao = (evento, payload) => {
    // Mantém o sinal antigo: antes, o 401 virava state:error e era só isso.
    if (evento === 'session:expired') {
      status.dataset.state = 'error'
      launcherBtn.dataset.state = 'error'
      emit('state', { state: 'error' })
      // A SESSÃO MORTA NÃO VOLTA PELA PONTE. O webphone leva a pessoa à tela
      // de login e recarrega; se `sessaoAtual` continuasse aqui, o `ready`
      // seguinte a reinjetaria, a API recusaria de novo e o aviso de sessão
      // expirada voltaria em loop. `setAuth()` com uma sessão nova religa
      // tudo. Ver js/bravophone-sessao.js na extensão.
      sessaoAtual = null
    }
    emit(evento, payload)
  }

  const sessaoViva = manterSessao({
    // O refreshSession do integrador manda; sem ele, quem renova é o CRM.
    renovar: refreshSession || (clienteCrm && loginRapido ? renovarPeloCrm : undefined),
    margem: refreshMargin,
    retry: refreshRetry,
    aplicar: aplicarRenovada,
    emitir: emitirSessao,
  })
  // O expiresIn conta a partir de agora: é quando o srcdoc grava a validade.
  sessaoViva.programar(sessaoAtual)

  /**
   * A folha da marca DENTRO do webphone, trocada no lugar. No srcdoc o
   * documento do iframe é da mesma origem da página, então o SDK alcança o
   * <style id="bp-marca"> que o próprio srcdoc criou (ver src/srcdoc.js). Antes
   * de o documento existir não há o que trocar: o `load` reaplica.
   */
  let marcaMudou = false
  function aplicarMarcaNoWebphone() {
    marcaMudou = true
    let doc = null
    try { doc = frameEl.contentDocument } catch { doc = null }
    if (!doc || !doc.head) return
    let folha = doc.getElementById('bp-marca')
    if (!folha) {
      folha = doc.createElement('style')
      folha.id = 'bp-marca'
      doc.head.appendChild(folha)
    }
    folha.textContent = cssDaMarca(marca) || ''
    // Os textos e os links. Sem marca no init o srcdoc não instalou o motor:
    // ele entra agora, no mesmo lugar.
    const dentro = frameEl.contentWindow
    const naTela = marcaNaTela(marca)
    if (dentro && dentro.MutationObserver && (dentro.__bcvozMarca || naTela)) {
      if (!dentro.__bcvozMarca) dentro.__bcvozMarca = motorDaMarca(dentro)
      dentro.__bcvozMarca.trocar(naTela)
    }
  }
  if (srcdoc) frameEl.addEventListener('load', () => { if (marcaMudou) aplicarMarcaNoWebphone() })

  // ---- o núcleo da extensão na página do CRM (src/crm/) ----

  const MSG_SEM_TOKEN = (m) => 'BCVoz.crm.' + m + '() precisa de crm.token: o núcleo da extensão entra pelo CRM ' +
    'sozinho, mas as rotas do servidor pedem o token da pessoa.'
  const semToken = (m) => Promise.reject(new Error(MSG_SEM_TOKEN(m)))

  // Qual adaptador roda. Só no srcdoc: no hospedado o webphone é de outra
  // origem e não enxerga a sessão que o núcleo grava na página.
  let idAdaptador = null
  if (crmPedido && crmPedido.adaptador !== false) {
    if (!srcdoc) {
      console.warn("[BCVoz] crm: o núcleo da extensão só roda em mode 'srcdoc' (o padrão): no hospedado o webphone " +
        'não enxerga a sessão que ele abre. Os botões e o login rápido do CRM ficam de fora.')
    } else {
      idAdaptador = adaptadorDaPagina(window.location.hostname, crmPedido.tipo || 'auto')
      if (!idAdaptador) console.warn('[BCVoz] crm: tipo desconhecido "' + crmPedido.tipo + '" — nenhum adaptador carregado.')
    }
  }

  let botoesCfg = { whatsapp: true, convencional: true, logarCom: true, ...((crmPedido && crmPedido.botoes) || {}) }
  let folhaDosBotoes = null

  /**
   * Esconder um botão do núcleo não pode tirá-lo do DOM nem pô-lo em
   * display:none: `ligar()` aciona ESTE botão, e o núcleo abre o menu de números
   * embaixo dele (getBoundingClientRect). Então ele fica invisível e fora do
   * fluxo, mas com posição — que o botao() do integrador ajusta.
   */
  function pintarBotoesDoCrm() {
    if (!idAdaptador) return
    const ids = idsDosBotoes(idAdaptador)
    const lc = idsDoLogarCom(idAdaptador)
    const invisivel = '{position:fixed!important;opacity:0!important;pointer-events:none!important;' +
      'width:1px!important;height:1px!important;min-width:0!important;overflow:hidden!important;' +
      'margin:0!important;padding:0!important;border:0!important}'
    const regras = []
    if (botoesCfg.whatsapp === false) regras.push('#' + ids.whatsapp + invisivel)
    if (botoesCfg.convencional === false) regras.push('#' + ids.convencional + invisivel)
    if (botoesCfg.logarCom === false || !loginRapido) regras.push('#' + lc.botao + ',#' + lc.fechar + '{display:none!important}')
    if (!folhaDosBotoes) {
      folhaDosBotoes = document.createElement('style')
      folhaDosBotoes.setAttribute('data-bcvoz-crm-botoes', idAdaptador)
      ;(document.head || document.documentElement).appendChild(folhaDosBotoes)
    }
    folhaDosBotoes.textContent = regras.join('\n')
  }

  /**
   * A marca do cliente no que o núcleo põe na página do CRM: textos, links, o
   * símbolo do botão "Entrar" e o nome da chave de API que a conexão cria lá.
   * Só nos nossos elementos — o texto do CRM não é tocado.
   */
  let motorDoCrm = null
  let folhaDaMarcaNoCrm = null
  function pintarMarcaNoCrm() {
    if (!idAdaptador) return
    window.__bcvozNomeDaChave = nomeDaChave(marca) || undefined
    const css = cssDaMarcaNoCrm(marca)
    if (css && !folhaDaMarcaNoCrm) {
      folhaDaMarcaNoCrm = document.createElement('style')
      folhaDaMarcaNoCrm.setAttribute('data-bcvoz-crm-marca', idAdaptador)
      ;(document.head || document.documentElement).appendChild(folhaDaMarcaNoCrm)
    }
    if (folhaDaMarcaNoCrm) folhaDaMarcaNoCrm.textContent = css
    const naTela = marcaNaTela(marca)
    if (naTela && !motorDoCrm && window.MutationObserver) motorDoCrm = motorDaMarca(window, { seletor: SELETOR_NO_CRM })
    if (motorDoCrm) motorDoCrm.trocar(naTela)
  }

  /** Liga pela regra do botão do núcleo, para a conversa aberta no CRM. */
  function ligarPeloCrm(tipo, opcoes = {}) {
    if (!idAdaptador) return Promise.reject(new Error('BCVoz.crm.ligar(): o núcleo da extensão não está rodando nesta página.'))
    if (tipo !== 'whatsapp' && tipo !== 'convencional') {
      return Promise.reject(new Error('BCVoz.crm.ligar(): use "whatsapp" ou "convencional".'))
    }
    const b = document.getElementById(idsDosBotoes(idAdaptador)[tipo])
    if (!b) return Promise.reject(new Error('BCVoz.crm.ligar(): não há conversa aberta no CRM (o botão do núcleo não está na tela).'))
    if (b.getAttribute('aria-disabled') === 'true') {
      return Promise.reject(new Error(b.getAttribute('data-bp-motivo') || 'este botão está desligado agora'))
    }
    // O clique direito é o "trocar o número" do núcleo: abre o menu sempre.
    b.dispatchEvent(new MouseEvent(opcoes.trocar ? 'contextmenu' : 'click', { bubbles: true, cancelable: true }))
    return Promise.resolve({ ok: true })
  }

  /** Um botão do integrador que liga como o nosso. Devolve a função que o desliga. */
  function botaoDoIntegrador(el, tipo, opcoes = {}) {
    const alvo = typeof el === 'string' ? document.querySelector(el) : el
    if (!alvo || typeof alvo.addEventListener !== 'function') throw new Error('BCVoz.crm.botao(): elemento não encontrado')
    const aoClicar = (ev, trocar) => {
      ev.preventDefault()
      // O menu de números abre embaixo do botão do núcleo: se ele estiver
      // escondido, leva-o para o canto do botão do integrador antes.
      const b = idAdaptador && document.getElementById(idsDosBotoes(idAdaptador)[tipo])
      if (b && botoesCfg[tipo] === false && alvo.getBoundingClientRect) {
        const r = alvo.getBoundingClientRect()
        b.style.setProperty('left', Math.round(r.right - 1) + 'px', 'important')
        b.style.setProperty('top', Math.round(r.bottom - 1) + 'px', 'important')
      }
      ligarPeloCrm(tipo, { ...opcoes, trocar: trocar || opcoes.trocar }).catch((err) => emit('error', { message: err.message }))
    }
    const clique = (ev) => aoClicar(ev, false)
    const direito = (ev) => aoClicar(ev, true)
    alvo.addEventListener('click', clique)
    alvo.addEventListener('contextmenu', direito)
    return () => { alvo.removeEventListener('click', clique); alvo.removeEventListener('contextmenu', direito) }
  }

  // O `chrome` que o núcleo e o adaptador enxergam (src/crm/pagina.js).
  let chromeDoCrm = null
  if (idAdaptador) {
    const base = hostBase || baseNoCdn(version)
    chromeDoCrm = criarChromeDaPagina({
      armazem: localStorage,
      janela: window,
      base,
      versao: version,
      emit,
      loginRapido,
      webphone: {
        rotas: () => bridge.call('routes'),
        escolherRota: (id) => bridge.call('setRoute', { id }),
        ligar: (numero, meta) => bridge.call('call', { number: numero, meta }),
        mostrar: () => abrirParaLigacao(),
      },
    })
    window.__bcvozChrome = chromeDoCrm
    window.__bcvozFetch = criarFetchDoCrm({ janela: window, loginRapido })
    pintarBotoesDoCrm()
    // Antes do núcleo carregar: a primeira frase dele já nasce com a marca.
    pintarMarcaNoCrm()
    carregarCrm({ id: idAdaptador, base })
      .then(() => emit('crm:pronto', { tipo: idAdaptador, extensao: window.__bcvozCrmExtensao || null }))
      .catch((err) => emit('error', { message: 'crm: ' + err.message }))
  }

  const api = {
    el: mount,
    bridge,
    show() {
      antesDaLigacao = null
      root.hidden = false
      emit('open')
    },
    hide() {
      antesDaLigacao = null
      root.hidden = true
      emit('close')
    },
    toggle() { root.hidden ? api.show() : api.hide() },

    /**
     * Traz a janela para a atenção do usuário.
     * Fechada: abre. Aberta e fora de vista: traz de volta. Aberta e
     * visível: um halo curto, para o olho encontrá-la.
     */
    reveal() {
      if (root.hidden) { api.show(); return }

      // Arrastada para fora da viewport, ou a janela do navegador encolheu.
      const g = drag.geometry
      const foraDeVista =
        g.x + g.width < 40 || g.x > window.innerWidth - 40 ||
        g.y > window.innerHeight - 40
      if (foraDeVista) {
        drag.set({
          x: Math.round((window.innerWidth - g.width) / 2),
          y: Math.round((window.innerHeight - g.height) / 2),
        })
      }

      root.classList.remove('bp-attention')
      // Reinicia a animação: sem forçar o reflow, remover e readicionar na
      // mesma tarefa não reinicia nada.
      void root.offsetWidth
      root.classList.add('bp-attention')
      clearTimeout(revealTimer)
      revealTimer = setTimeout(() => root.classList.remove('bp-attention'), 1800)
      emit('reveal')
    },
    get isOpen() { return !root.hidden },
    minimize(force) {
      antesDaLigacao = null
      // Sem barra de título não há onde clicar para restaurar, então
      // minimizar recolhe para o launcher em vez de colapsar a janela.
      if (frame !== 'bar') { api.hide(); return }
      minimized = force ?? !minimized
      root.classList.toggle('bp-minimized', minimized)
      btnMin.textContent = minimized ? '▢' : '—'
    },
    move(x, y) { drag.set({ x, y }) },
    resize(width, height) { drag.set({ width, height }) },
    dock(zone) { drag.dock(zone) },
    setLauncherSide(side) { launcherCtl.setSide(side) },
    setLauncherIcon(name) { icon.innerHTML = ICONS[name] || ICONS[DEFAULT_ICON] },
    get geometry() { return drag.geometry },

    /**
     * Abre ou fecha o painel de Recentes ao lado do discador. Sem argumento,
     * alterna. A borda direita fica no lugar: a janela cresce para a
     * esquerda, que é para onde há espaço quando ela está no canto direito.
     */
    toggleRecents(force) {
      const aberto = typeof force === 'boolean' ? force : !recentesAbertos
      const g = drag.geometry
      const largura = Math.min(aberto ? LARGURA_RECENTES : DEFAULTS.width, window.innerWidth)
      recentesAbertos = aberto
      gravarRecentes(aberto)
      marcarRecentes()
      if (g.width !== largura) drag.set({ x: g.x + g.width - largura, width: largura })
      emit('recents', { open: aberto })
    },
    get recentsOpen() { return recentesAbertos },
    /**
     * Troca a sessão inteira (outro usuário, ou o integrador renovando por
     * conta própria). Substitui, não mescla: nada da sessão anterior vale.
     */
    setAuth(nova) {
      sessaoAtual = nova
      sessaoViva.programar(nova)
      const r = bridge.call('auth', { session: nova })
      acompanharRamalSePuder()
      return r
    },

    /**
     * Troca a marca com o webphone aberto, sem recarregá-lo: as cores da
     * moldura, a barra (com `frame: 'bar'`) e, no srcdoc, os logotipos, os textos
     * e os links — no webphone e na página do CRM. Substitui a marca inteira: o
     * que não vier volta ao de fábrica, como no init. Recarregar derrubaria uma
     * ligação em curso; por isso nada aqui recarrega.
     */
    setBranding(novo) {
      marca = normalizarMarca(novo)

      const css = cssDaMarcaNaMoldura(marca)
      if (!folhaDaMoldura) { folhaDaMoldura = h('style'); shadow.appendChild(folhaDaMoldura) }
      folhaDaMoldura.textContent = css

      const novoEl = elementoDaMarca(marca)
      if (marcaEl && novoEl) marcaEl.replaceWith(novoEl)
      else if (marcaEl) marcaEl.remove()
      else if (novoEl) header.insertBefore(novoEl, recents ? btnRecentes : btnMin)
      marcaEl = novoEl
      frameEl.setAttribute('title', tituloDe(marca) ? 'Webphone ' + tituloDe(marca) : 'Webphone')

      if (srcdoc) {
        aplicarMarcaNoWebphone()
        pintarMarcaNoCrm()
      } else {
        const perdidos = soNoSrcdoc(marca)
        if (perdidos.length) {
          console.warn("[BCVoz] setBranding: branding." + perdidos.join(', branding.') +
            " só vale em mode 'srcdoc'. As cores e o titleLogo foram aplicados.")
        }
      }
      return { ok: true }
    },

    /**
     * O CRM do init, ou null sem `crm`. As rotas do servidor (podeEntrar,
     * status, ativar, acao, entrar, trocarToken) precisam do `crm.token`; os
     * botões e o ligar() são do núcleo da extensão, que roda na página.
     */
    crm: crmPedido && {
      get tipo() { return idAdaptador || (clienteCrm && clienteCrm.tipo) || null },
      entrar: () => (!loginRapido ? Promise.resolve({ status: 'desligado' }) : clienteCrm ? entrarPeloCrm() : semToken('entrar')),
      trocarToken: (t) => { if (!clienteCrm) throw new Error(MSG_SEM_TOKEN('trocarToken')); clienteCrm.trocarToken(t) },
      podeEntrar: () => (clienteCrm ? clienteCrm.podeEntrar() : semToken('podeEntrar')),
      status: () => (clienteCrm ? clienteCrm.status() : semToken('status')),
      ativar: (d) => (clienteCrm ? clienteCrm.ativar(d) : semToken('ativar')),
      acao: (n, d) => (clienteCrm ? clienteCrm.acao(n, d) : semToken('acao')),
      /** Mostra ou esconde cada botão do núcleo: { whatsapp, convencional, logarCom }. */
      botoes: (cfg) => { botoesCfg = { ...botoesCfg, ...(cfg || {}) }; pintarBotoesDoCrm() },
      ligar: (tipo, opcoes) => ligarPeloCrm(tipo, opcoes),
      botao: (el, tipo, opcoes) => botaoDoIntegrador(el, tipo, opcoes),
    },

    destroy() {
      destruido = true
      if (chromeDoCrm) chromeDoCrm.desligar()
      if (folhaDosBotoes) folhaDosBotoes.remove()
      if (motorDoCrm) motorDoCrm.parar()
      if (folhaDaMarcaNoCrm) folhaDaMarcaNoCrm.remove()
      clearTimeout(revealTimer)
      sessaoViva.parar()
      ramalWatcher?.parar()
      bridge.destroy()
      drag.destroy()
      launcherCtl.destroy()
      preview.remove()
      mount.remove()
    },
  }

  function marcarRecentes() {
    for (const b of [btnRecentes, ovRecentes]) {
      b.setAttribute('aria-pressed', String(recentesAbertos))
      const rotulo = recentesAbertos ? 'Ocultar recentes' : 'Mostrar recentes'
      b.title = rotulo
      b.setAttribute('aria-label', rotulo)
    }
  }
  marcarRecentes()
  // O login rápido sai já: o webphone sobe na tela de login enquanto isso, e
  // a sessão entra pela ponte quando chegar (a ponte guarda o comando até o
  // ready). Com sessão injetada, quem integra já decidiu quem entra.
  if (clienteCrm && loginRapido && !sessaoAtual) entrarPeloCrm()
  btnRecentes.addEventListener('click', () => api.toggleRecents())
  ovRecentes.addEventListener('click', () => api.toggleRecents())

  btnClose.addEventListener('click', () => api.hide())
  btnMin.addEventListener('click', () => api.minimize())
  ovClose.addEventListener('click', () => api.hide())

  return api
}

function buildSrc(url, params) {
  const u = new URL(url.href)
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v)
  }
  // O token viaja no hash, não na query: hash não vai em Referer nem em
  // logs de servidor/proxy.
  if (params.token) {
    u.searchParams.delete('token')
    u.hash = `token=${encodeURIComponent(params.token)}`
  }
  return u.href
}

export { DEFAULTS }
