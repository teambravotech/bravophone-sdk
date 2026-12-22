/*!
 * guest-bridge.js — lado iframe do canal postMessage.
 *
 * Carrega DEPOIS de popup.js. Faz duas coisas:
 *   1. traduz comandos vindos do site (call, hangup, mute...) em ações no
 *      webphone, usando os mesmos pontos de entrada que a extensão usa;
 *   2. publica eventos de telefonia de volta para o site.
 *
 * Para discar usamos a mesma porta que os content-scripts de CRM usam no
 * click-to-call: chrome.runtime.onMessage com method 'webphoneDialNow'. Ela
 * desemboca em 'webphone-dial-from-pad', o funil único de ligações — então
 * normalização de número, seleção de rota e registro de origem continuam
 * valendo exatamente como na extensão.
 */
;(function () {
  'use strict'

  var PROTOCOL = 'bravophone/v1'
  var parentOrigin = null

  // A origem do pai chega de dois jeitos, conforme o modo:
  //   · hospedado  — query string (?parent=...), pois o iframe navega
  //   · srcdoc     — variável injetada, pois não há URL própria para carregar
  // Nos dois casos o servidor ainda valida a origem pela allowlist; isto aqui
  // sozinho nunca é garantia de nada.
  try {
    parentOrigin = window.__bpParentOrigin ||
      new URLSearchParams(location.search).get('parent')
  } catch (_) {}

  if (!parentOrigin || window.parent === window) {
    // STANDALONE: o host rodando como o próprio app (o aplicativo móvel
    // empacota host/ e É o webphone — não há iframe pai nem postMessage).
    // Nada do canal com o site liga aqui, e de propósito: o resto deste
    // arquivo (aviso de ramal, vigia do store, teclado, arraste) é interface
    // de quem EMBUTE o webphone, e ligar isso no app mudaria a tela dele.
    //
    // Só uma porta é exposta — a mesma que o `auth` usa, para entrar com uma
    // sessão já obtida (ex.: a do login por dispositivo/biometria). As funções
    // que ela chama são declarações, e por isso já existem aqui em cima.
    window.BCVozHost = {
      versao: 1,
      /**
       * Aplica uma sessão como o login bem-sucedido faz: grava a metade de
       * storage e entrega o `extension` ao store (addExtension).
       *
       * `donoDaIdentidade: true` desliga a troca de contas, como o `auth` faz
       * para o integrador que impõe a identidade dele. No app a sessão é da
       * própria pessoa (token de dispositivo dela), então o padrão é `false`.
       *
       * Resolve { ok, extension, extensionStatus } quando a sessão foi
       * APLICADA — o registro SIP segue depois, pelo próprio bundle. O
       * `extensionStatus` volta para o app decidir o que mostrar: o banner de
       * ramal deste arquivo é do modo embutido e não é desenhado aqui.
       */
      entrarComSessao: function (session, opcoes) {
        try {
          var s = session || {}
          if (!s.vxToken) throw new Error('sessão ausente (precisa ao menos de vxToken)')
          if (opcoes && opcoes.donoDaIdentidade === true) window.__bpContasDesligadas = true
          return gravarSessao(s).then(function () { return aplicarRamal(s) })
        } catch (err) {
          return Promise.reject(err)
        }
      },
      /** O mesmo que o comando `logout`: tira a metade de storage da sessão. */
      sair: function () { return removerSessao() },
    }
    console.info('[bp-bridge] standalone: window.BCVozHost disponível.')
    return
  }

  // --- serialização do canal ------------------------------------------------
  //
  // O postMessage copia o valor pelo algoritmo de clonagem estruturada, e ele
  // NÃO aceita tudo: função, nó do DOM, MediaStream, RTCPeerConnection, a
  // sessão SIP crua — e qualquer Proxy, que é o que o Vue devolve em todo
  // estado reativo. Um único campo desses lança DataCloneError e a mensagem
  // INTEIRA se perde, calada. Era o que fazia o `getStatus()` do host esperar
  // os 15 s do timeout e eventos de chamada nunca chegarem ao integrador.
  //
  // Então o canal não confia no payload: tenta mandar como veio (caminho
  // normal, custo zero) e, se o navegador recusar, remonta uma cópia só com o
  // que atravessa. Perder campos é ruim; perder a mensagem é pior.
  //
  // O gêmeo disto é src/clonavel.js, do lado do host. Este arquivo é script
  // solto dentro do iframe e não importa nada — mudança aqui pede a mesma
  // mudança lá.

  // Payload mais fundo que isto não é dado de telefonia: é uma estrutura
  // inteira que vazou para a ponte por engano.
  var NIVEL_MAX = 8

  function sanear(valor) { return limpar(valor, [], 0) }

  function limpar(valor, vistos, nivel) {
    if (valor === null || valor === undefined) return valor

    var tipo = typeof valor
    if (tipo === 'string' || tipo === 'number' || tipo === 'boolean' || tipo === 'bigint') {
      return valor
    }
    // Função e símbolo nunca atravessam, e não há cópia possível deles.
    if (tipo !== 'object') return undefined

    if (nivel > NIVEL_MAX) return undefined
    // Ciclo: o mesmo objeto reapareceu na própria descida. `vistos` guarda só
    // o caminho atual, então um objeto repetido em dois ramos continua indo.
    if (vistos.indexOf(valor) !== -1) return undefined

    // Data e Error são clonáveis e carregam informação útil.
    if (valor instanceof Date) {
      return isNaN(valor.getTime()) ? null : new Date(valor.getTime())
    }
    if (valor instanceof Error) {
      return { name: String(valor.name || 'Error'), message: String(valor.message || '') }
    }

    // A FORMA decide, não o nome da classe: '[object Object]' e
    // '[object Array]' são dado e seguem como dado. Qualquer outra etiqueta
    // (HTMLDivElement, MediaStream, RTCPeerConnection, Window, Map...) é
    // objeto de plataforma e sai de cena. Um Proxy do Vue sobre dado simples
    // se declara '[object Object]' e por isso é remontado em objeto comum —
    // que é justamente o ponto.
    var etiqueta = Object.prototype.toString.call(valor)
    var lista = etiqueta === '[object Array]'
    if (!lista && etiqueta !== '[object Object]') return undefined

    vistos.push(valor)
    try {
      var saida, i
      if (lista) {
        saida = []
        for (i = 0; i < valor.length; i++) saida.push(ler(valor, i, vistos, nivel))
        return saida
      }
      saida = {}
      var chaves = Object.keys(valor)
      for (i = 0; i < chaves.length; i++) {
        var v = ler(valor, chaves[i], vistos, nivel)
        if (v !== undefined) saida[chaves[i]] = v
      }
      return saida
    } finally {
      vistos.pop()
    }
  }

  // Ler uma propriedade pode EXECUTAR código: getter do bundle, computed do
  // Vue, acessor de uma conexão já fechada. Se estourar, o campo sai de cena
  // em vez de derrubar a mensagem toda.
  function ler(obj, chave, vistos, nivel) {
    var v
    try { v = obj[chave] } catch (_) { return undefined }
    return limpar(v, vistos, nivel + 1)
  }

  function recusaDeClonagem(err) {
    if (!err) return true
    if (err.name === 'DataCloneError') return true
    return /could not be cloned|n[ãa]o p[ôo]de ser clonad/i.test(String(err.message || ''))
  }

  /**
   * Manda uma mensagem ao host e devolve se ela SAIU.
   *
   * Devolver isso não é detalhe: quem responde a um comando precisa saber, ou
   * o host espera o timeout inteiro por uma resposta que nunca foi enviada.
   */
  function post(msg) {
    var corpo = Object.assign({ protocol: PROTOCOL }, msg)
    try {
      window.parent.postMessage(corpo, parentOrigin)
      return true
    } catch (err) {
      // Origem errada (SecurityError) é configuração: tentar de novo não muda
      // nada, e sanear esconderia a causa real atrás de um aviso errado.
      if (!recusaDeClonagem(err)) {
        console.error('[bp-bridge] postMessage falhou:', err)
        return false
      }
    }
    try {
      window.parent.postMessage(sanear(corpo), parentOrigin)
      console.warn('[bp-bridge] payload não clonável em "' +
        String((msg && (msg.command || msg.name || msg.type)) || 'mensagem') +
        '" — os campos não serializáveis foram descartados.')
      return true
    } catch (err2) {
      console.error('[bp-bridge] postMessage falhou mesmo depois de sanear:', err2)
      return false
    }
  }

  var bridge = {
    emit: function (name, payload) { post({ type: 'event', name: name, payload: payload }) },
  }
  window.__bpBridge = bridge

  // --- espera o app Vue montar e expor os handles ---
  function waitFor(getter, timeout) {
    return new Promise(function (resolve, reject) {
      var started = Date.now()
      ;(function tick() {
        var v
        try { v = getter() } catch (_) {}
        if (v) return resolve(v)
        if (Date.now() - started > (timeout || 20000)) {
          return reject(new Error('BCVoz: webphone não inicializou a tempo'))
        }
        setTimeout(tick, 120)
      })()
    })
  }

  // --- como se fala com o bundle -------------------------------------------
  //
  // O popup.js NÃO expõe nada em window. Há dois caminhos de verdade, ambos
  // levantados do próprio bundle:
  //
  //  1. DISCAR — chrome.runtime.onMessage com method 'webphoneDialNow'. É a
  //     mesma porta que os content-scripts de CRM usam para click-to-call, e
  //     por dentro ela emite 'webphone-dial-from-pad', o funil único de
  //     ligações: normalização de número, seleção de rota e registro de
  //     origem continuam valendo iguais aos da extensão.
  //
  //  2. AÇÕES EM CHAMADA — o emitter (mitt) que o app publica via
  //     `app.provide(...)`: call-answer, call-hangup, call-toggle-mute,
  //     call-toggle-hold.
  //
  // O emitter é achado pela FORMA (um objeto com on/off/emit), não pelo nome
  // da chave — o bundle é minificado e a chave muda a cada build.

  function vueApp() {
    var root = document.getElementById('app')
    return (root && root.__vue_app__) || null
  }

  /**
   * Procura um objeto na aplicação Vue, por FORMA e não por nome.
   *
   * Onde procurar não é escolha nossa. O bundle faz `setup() { return {
   * emitter: $h } }` — o emitter é uma variável de módulo devolvida pelo
   * setup, então ele NÃO está em `provides` nem em `globalProperties`. Ele
   * vive no `setupState` de cada componente que o devolve.
   *
   * Procurar só nos dois primeiros lugares é o que fazia `findEmitter`
   * devolver null para sempre — e com ele hangup, answer, mute, hold,
   * transfer e o teclado nunca chegavam ao app.
   *
   * A varredura cobre, em ordem de custo:
   *   1. provides e globalProperties (onde o store fica);
   *   2. setupState da instância raiz e da árvore de componentes;
   *   3. os elementos do DOM, via __vueParentComponent.
   */
  function procurarNaApp(combina) {
    var app = vueApp()
    if (!app) return null

    // 1. onde o Vuex costuma estar
    var pools = []
    if (app._context) {
      if (app._context.provides) pools.push(app._context.provides)
      if (app._context.config && app._context.config.globalProperties) {
        pools.push(app._context.config.globalProperties)
      }
    }
    if (app.config && app.config.globalProperties) pools.push(app.config.globalProperties)

    for (var i = 0; i < pools.length; i++) {
      for (var k in pools[i]) {
        try { if (combina(pools[i][k])) return pools[i][k] } catch (_) {}
      }
    }

    // 2. a árvore de componentes
    var achado = varrerInstancia(app._instance, 0)
    if (achado) return achado

    // 3. os elementos renderizados: alcança componentes fora da subTree
    //    principal (teleports, por exemplo)
    var els = document.querySelectorAll('#app, #app *')
    for (var j = 0; j < els.length && j < 400; j++) {
      var inst = els[j].__vueParentComponent
      var r = inst && inspecionarInstancia(inst, combina)
      if (r) return r
    }
    return null

    function inspecionarInstancia(inst, testa) {
      if (!inst) return null
      var fontes = [inst.setupState, inst.ctx, inst.proxy, inst.data]
      for (var a = 0; a < fontes.length; a++) {
        var f = fontes[a]
        if (!f) continue
        // `ctx` e `proxy` são Proxies: enumerar tudo pode disparar getters
        // caros. Olhamos as chaves que interessam primeiro.
        for (var key in f) {
          try { if (testa(f[key])) return f[key] } catch (_) {}
        }
      }
      return null
    }

    function varrerInstancia(inst, nivel) {
      if (!inst || nivel > 12) return null
      var r = inspecionarInstancia(inst, combina)
      if (r) return r
      var sub = inst.subTree
      return sub ? varrerVNode(sub, nivel + 1) : null
    }

    function varrerVNode(vnode, nivel) {
      if (!vnode || nivel > 12) return null
      if (vnode.component) {
        var r = varrerInstancia(vnode.component, nivel)
        if (r) return r
      }
      var filhos = vnode.children
      if (Array.isArray(filhos)) {
        for (var i2 = 0; i2 < filhos.length; i2++) {
          var r2 = varrerVNode(filhos[i2], nivel + 1)
          if (r2) return r2
        }
      }
      return null
    }
  }


  // O EMITTER NAO E ALCANCAVEL, e por isso nao ha mais nada aqui.
  //
  // Havia um findEmitter() e um relatorio de diagnostico que varria a arvore
  // atras dele. A varredura foi feita no navegador e a resposta e definitiva:
  // nesta build de producao do Vue, `app._instance` e false e nenhum elemento
  // tem `__vueParentComponent` - o emitter e uma variavel de modulo devolvida
  // pelo setup(), sem caminho de API ate ela.
  //
  // As acoes em chamada passaram a clicar os botoes da tela (ver mais abaixo),
  // que e como o usuario faz. Se alguem for tentado a reintroduzir o emitter,
  // a medida ja foi feita: nao existe.

  function findStore() {
    return procurarNaApp(function (v) {
      return v && v.state && typeof v.commit === 'function'
    })
  }

  // --- ações em chamada, por clique -------------------------------------
  //
  // POR QUE NÃO PELO EMITTER: estes seis emitiam em `call-hangup`,
  // `call-toggle-mute` e companhia. O emitter é uma variável de módulo
  // devolvida pelo `setup()`, e esta é uma build de PRODUÇÃO do Vue — medido
  // no navegador, `app._instance` é false e não há um único elemento com
  // `__vueParentComponent`. Não existe caminho de API até ele: os comandos
  // esperavam 20s e rejeitavam. Nenhum deles nunca funcionou.
  //
  // Clicar o botão da tela usa exatamente o caminho do usuário, e é o próprio
  // app que emite no emitter dele — que ali dentro é alcançável.
  //
  // O PREÇO: dependemos do DOM da tela de chamada. Os ganchos escolhidos são
  // os mais estáveis que existem — a classe `call-screen`, a classe
  // `call-action` do componente de ação, e o `title`/rótulo que vem do i18n —
  // mas isto quebra se a tela for redesenhada. É o mesmo trato do teclado.

  /** Espera o botão aparecer e clica. Erro claro quando ele não vem. */
  function clicarBotao(procurar, oQue, prazo) {
    return waitFor(procurar, prazo || 6000).then(function (btn) {
      if (btn.disabled) throw new Error('indisponivel no estado atual da chamada')
      btn.click()
      return { ok: true }
    }).catch(function (err) {
      throw new Error('nao consegui ' + oQue + ': ' + (err && err.message ? err.message : err))
    })
  }

  /** Botão da tela de chamada com este título do i18n (desligar, atender). */
  function porTitulo(chave, alternativa) {
    return function () {
      var alvo = (chrome.i18n.getMessage(chave) || alternativa || '').trim().toLowerCase()
      if (!alvo) return null
      var btns = document.querySelectorAll('.call-screen button[title]')
      for (var i = 0; i < btns.length; i++) {
        if ((btns[i].getAttribute('title') || '').toLowerCase().indexOf(alvo) >= 0) return btns[i]
      }
      return null
    }
  }

  /**
   * Ação da grade (mudo, espera, transferir).
   *
   * Pelo rótulo, e não pela posição: o de mudo alterna entre "Silenciar" e
   * "Ativar som" conforme o estado, então as duas chaves entram na busca.
   */
  function porAcao(chaves) {
    return function () {
      var alvos = []
      for (var i = 0; i < chaves.length; i++) {
        var t = (chrome.i18n.getMessage(chaves[i]) || '').trim().toLowerCase()
        if (t) alvos.push(t)
      }
      if (!alvos.length) return null
      var btns = document.querySelectorAll('.call-screen button.call-action')
      for (var j = 0; j < btns.length; j++) {
        var txt = (btns[j].textContent || '').trim().toLowerCase()
        for (var k = 0; k < alvos.length; k++) {
          if (txt && txt.indexOf(alvos[k]) >= 0) return btns[j]
        }
      }
      return null
    }
  }

  /** Tecla do teclado numérico, para DTMF durante a chamada. */
  function teclaDoPad(c) {
    return function () {
      var pad = document.querySelector('.keypad')
      if (!pad) return null
      var btns = pad.querySelectorAll('button')
      for (var i = 0; i < btns.length; i++) {
        // O botão mostra o dígito e às vezes as letras ("2ABC").
        var txt = (btns[i].textContent || '').trim()
        if (txt && txt.charAt(0) === c) return btns[i]
      }
      return null
    }
  }

  // --- DDD 55 x DDI 55 --------------------------------------------------------
  //
  // O 55 de Santa Maria (RS) é também o DDI do Brasil, e o watcher de
  // callNumber do popup.js decide quem é quem só pelo começo do texto:
  //
  //     e.startsWith(String(this.defaultCallingCode())) ? `+${e}` : `+55${e}`
  //
  // "55999998888" (DDD 55 + celular) vira "+55999998888" — DDD 99 com sete
  // dígitos. A libphonenumber do bundle reprova, isValidNumberCall fica false
  // e makeOrAnswerCall sai calado: a ligação não acontece e ninguém é avisado.
  //
  // O bundle vem da extensão e não é editado aqui; a ponte só não entrega a
  // ele um número ambíguo. 55 + 8 ou 9 dígitos nunca é número brasileiro com
  // DDI (sobraria DDD + 6 ou 7), então 10 ou 11 dígitos começando com 55 são
  // DDD 55 e saem com o DDI na frente. Com 12 ou 13 dígitos, ou com "+", o 55
  // já é o do país e o número passa como veio.

  /** País padrão do bundle (chrome.storage.sync), "BR" quando não há. */
  function paisPadrao() {
    var pais = null
    try {
      // No shim o callback volta na hora. Se um dia não voltar, fica o "BR",
      // que é o mesmo padrão do loadDefaultCountry do bundle.
      chrome.storage.sync.get('bravophoneDefaultCountry', function (r) {
        pais = r && r.bravophoneDefaultCountry
      })
    } catch (e) {}
    return pais || 'BR'
  }

  function desambiguarDdd55(numero, pais) {
    if (pais !== 'BR') return numero        // outro país: 55 não é DDD de ninguém
    if (/[+*#]/.test(numero)) return numero // DDI explícito, ou facilidade
    var d = numero.replace(/\D/g, '')
    if ((d.length === 10 || d.length === 11) && d.indexOf('55') === 0) return '55' + d
    return numero
  }

  // --- a sessão, compartilhada pelo `auth` (embutido) e pelo BCVozHost (app) ---
  //
  // As chaves saem do bpSaveSession do bundle — é ele quem define os nomes.
  // Gravar 'vxToken' não serve para nada: ninguém lê essa chave.
  //
  // FUNÇÃO, e não `var`: o BCVozHost (standalone) roda ANTES desta linha — o
  // `return` do topo sai antes de qualquer atribuição. Declarações de função
  // sobem com o corpo; um `var` sobe vazio, e `sair()` receberia undefined.
  function chavesSessao() {
    return ['bravophoneVxToken', 'bravophoneVxTokenExpiresAt', 'bravophoneSip',
            'bravophoneTenant', 'bravophoneRamal', 'bravophoneClienteId',
            'bravophoneRamaisUrl']
  }

  function gravarSessao(s) {
    var dados = {
      bravophoneVxToken: s.vxToken,
      bravophoneVxTokenExpiresAt: s.expiresIn
        ? Date.now() + 1000 * Number(s.expiresIn) : null,
      bravophoneSip: s.sip || null,
      bravophoneTenant: s.tenant || null,
      bravophoneRamal: s.ramal || null,
      bravophoneClienteId: s.clienteId || null,
      bravophoneRamaisUrl: s.ramaisUrl || null,
    }
    // A validade pertence ao token: sem expiresIn, a do token anterior
    // tem de sair, senão o bundle julga o token novo vencido e desloga.
    var semValidade = dados.bravophoneVxTokenExpiresAt === null
    Object.keys(dados).forEach(function (k) { if (dados[k] === null) delete dados[k] })
    if (semValidade) chrome.storage.local.remove('bravophoneVxTokenExpiresAt')
    return new Promise(function (resolve) { chrome.storage.local.set(dados, function () { resolve() }) })
  }

  // O ramal NÃO vai para o storage: o bundle o mantém apenas no store Vuex
  // (mutation addExtension), em memória. E o checkToken exige as DUAS metades —
  // `vxToken` da sessão E `extension` com username e password. Só a sessão
  // deixa o app na tela de login. Chamar DEPOIS de gravarSessao: a mutation
  // relê o storage para decidir se está logado.
  function aplicarRamal(s) {
    var status = s.extensionStatus || null
    if (!s.extension) {
      // Sem ramal para aplicar, a resposta não espera a tela: sai já, como sempre.
      waitFor(findStore, 20000).then(function (store) { return sairDoLogin(store, s.vxToken) }, function () {})
      return Promise.resolve({ ok: true, extension: false, extensionStatus: status })
    }
    return waitFor(findStore, 20000).then(function (store) {
      var antes = store.state.extension
      store.commit('addExtension', s.extension)
      // Outro ramal com o webphone já logado é outra pessoa: o nome também troca.
      if (store.state.isLogged && antes && antes.username && antes.username !== s.extension.username) {
        store.commit('clearUser')
        buscarPerfil(store, s.vxToken)
      }
      return sairDoLogin(store, s.vxToken)
    }).then(function () {
      return { ok: true, extension: true, extensionStatus: status }
    }).catch(function (err) {
      throw new Error('sessão gravada, mas o ramal não pôde ser aplicado: ' + err.message)
    })
  }

  // Sessão e ramal no lugar não bastam para quem ESTÁ na tela de login: quem
  // escolhe entre ela e o teclado é o `isLogged` do store, e o bundle só o liga
  // no login com senha e no checkToken, que roda uma vez, ao abrir. Sem isto o
  // setAuth respondia ok e a pessoa continuava vendo o login (22/12/2026).
  //
  // Já logado, nada aqui muda: é o caso da renovação, que pode cair no meio de
  // uma ligação. A segunda olhada cobre a sessão que chega com o app abrindo: o
  // checkToken já leu o storage vazio e ainda vai comitar `false` por cima.
  function sairDoLogin(store, token) {
    function entrar() {
      if (store.state.isLogged) return
      // O perfil que sobrou no store pode ser de outra pessoa.
      store.commit('clearUser')
      store.commit('setIsLogged', true)
      buscarPerfil(store, token)
    }
    entrar()
    return new Promise(function (resolve) {
      setTimeout(function () {
        lerToken().then(function (atual) { if (atual === token) entrar(); resolve() })
      }, 300)
    })
  }

  function lerToken() {
    return new Promise(function (resolve) {
      chrome.storage.local.get('bravophoneVxToken', function (r) { resolve((r && r.bravophoneVxToken) || null) })
    })
  }

  // O nome no cabeçalho: a mesma consulta do bpFetchUserProfile do bundle, que
  // só acontece ao abrir. É acabamento: falhou, a pessoa está dentro do mesmo jeito.
  function buscarPerfil(store, token) {
    return fetch('https://pabx.teambravotech.com/api/voxfree/profile', { headers: { 'X-Vx-Token': token } })
      .then(function (r) { return r.ok ? r.json() : null })
      .then(function (j) {
        if (!j || !j.ok || !j.profile) return
        return lerToken().then(function (atual) {
          if (atual !== token) return   // outra pessoa entrou enquanto a resposta vinha
          store.commit('addUser', { name: j.profile.name || '', email: j.profile.email || '', whatsapp: j.profile.whatsapp || '' })
        })
      })
      .catch(function () {})
  }

  function removerSessao() {
    return new Promise(function (resolve) {
      chrome.storage.local.remove(chavesSessao(), function () { resolve({ ok: true }) })
    })
  }

  // --- comandos aceitos do site hospedeiro ---
  var commands = {
    // As chaves saem do bpSaveSession do bundle — é ele quem define os nomes.
    // Gravar 'vxToken' não serve para nada: ninguém lê essa chave.
    auth: function (p) {
      var s = (p && p.session) || (p && p.token ? { vxToken: p.token } : null)
      if (!s || !s.vxToken) throw new Error('sessão ausente (precisa ao menos de vxToken)')
      // Quem injeta a sessão é dono da identidade: sem troca de conta.
      window.__bpContasDesligadas = true

      return gravarSessao(s).then(function () {
        // A AUSÊNCIA de `extension` NÃO é prova de que não há ramal.
        //
        // Deduzir daí era o que acusava "nenhum ramal atribuído" para quem
        // tem ramal: o integrador pode não ter as credenciais SIP em mãos, e
        // no modo srcdoc elas são removidas do payload de propósito (o HTML
        // vira atributo no DOM da página dele). Só a API sabe, e o SDK já
        // pergunta — a resposta chega na primeira consulta.
        //
        // A evidência é assimétrica: `extensionStatus` é resposta direta, e
        // `extension` presente é prova POSITIVA de que há ramal. Nenhum dos
        // dois presente não prova nada, então não avisamos nada.
        if (s.extensionStatus) aplicarStatusRamal(s.extensionStatus)
        else if (s.extension) esconderAvisoSemRamal()
        return aplicarRamal(s)
      }).then(function (r) {
        // O comando embutido sempre respondeu só { ok, extension }.
        return { ok: r.ok, extension: r.extension }
      })
    },

    logout: function () {
      return removerSessao()
    },

    call: function (p) {
      if (!p || !p.number) throw new Error('número ausente')
      // Sem ramal a mensagem chega ao integrador, que decide o que mostrar.
      // Antes disto o webphone simplesmente não fazia nada.
      if (window.__bpSemRamal()) {
        throw new Error('sem ramal atribuído: não é possível fazer ligações')
      }
      var meta = p.meta || {}
      // Mesmo payload que a API pública da extensão monta para os CRMs.
      var payload = {
        phone: desambiguarDdd55(String(p.number), paisPadrao()),
        name: meta.name || null,
        crm: meta.crm || null,
        photo: meta.photo || null,
        gateway: meta.gateway || meta.source || 'sdk',
        dealId: meta.dealId || null,
        pipedriveUrl: meta.url || null,
      }

      return new Promise(function (resolve, reject) {
        var answered = false
        // O listener do popup só existe depois do app montar; se ainda não
        // houver ninguém escutando, esperamos e reenviamos.
        var attempts = 0
        ;(function send() {
          attempts++
          if (!chrome.runtime.onMessage.hasListeners() && attempts < 60) {
            return setTimeout(send, 200)
          }
          if (!chrome.runtime.onMessage.hasListeners()) {
            return reject(new Error('webphone não terminou de carregar'))
          }
          chrome.runtime.sendMessage({ method: 'webphoneDialNow', payload: payload }, function () {
            if (answered) return
            answered = true
            resolve({ ok: true, phone: payload.phone })
          })
          // sendMessage responde de forma síncrona no shim; este timeout só
          // cobre o caso de nenhum listener responder.
          setTimeout(function () {
            if (!answered) { answered = true; resolve({ ok: true, phone: payload.phone }) }
          }, 300)
        })()
      })
    },

    hangup: function () {
      return clicarBotao(porTitulo('webphoneCallHangup', 'desligar'), 'desligar')
    },
    answer: function () {
      // O botão de atender só existe enquanto a chamada está entrando.
      return clicarBotao(porTitulo('webphoneCallAnswer', 'atender'), 'atender')
    },
    // mute/hold do bundle são TOGGLE: não aceitam estado alvo. A espera só vale
    // em "connected"; o mudo também em "dialing". Fora disso o botão está
    // desabilitado e o clique devolve isso como erro.
    mute: function () {
      return clicarBotao(porAcao(['callActionMute', 'callActionMuted']), 'silenciar')
    },
    hold: function () {
      return clicarBotao(porAcao(['callActionHold', 'callActionResume']), 'colocar em espera')
    },

    dtmf: function (p) {
      if (!p || p.tone == null) throw new Error('tom ausente')
      var tons = String(p.tone).replace(/[^0-9*#]/g, '')
      if (!tons) throw new Error('tom invalido: use 0-9, * ou #')
      // Um de cada vez, na ordem. Durante a chamada o teclado volta a ser do
      // bundle (o bravophone-input.js se cala), e cada clique vira DTMF.
      var fila = Promise.resolve({ ok: true })
      tons.split('').forEach(function (c) {
        fila = fila.then(function () {
          return clicarBotao(teclaDoPad(c), 'enviar o tom ' + c, 2000)
        })
      })
      return fila.then(function () { return { ok: true, tones: tons } })
    },

    /**
     * Transferir é dois passos na tela: abrir a lista e escolher o ramal.
     *
     * O painel carrega os ramais por rede, então o segundo waitFor tem prazo
     * maior.
     *
     * O número é comparado inteiro, no campo próprio dele: procurar no texto da
     * linha mandava quem pedia o 10 para o 1001, ou para um nome com "10".
     *
     * Um ramal offline ou em ligação NÃO vem com `disabled`: a tela só o deixa
     * apagado (`cursor-not-allowed`) e mostra um aviso ao clicar. Aqui vira erro,
     * em vez de fingir que transferiu.
     */
    transfer: function (p) {
      if (!p || !p.to) throw new Error('destino ausente')
      var destino = String(p.to).replace(/\D/g, '')
      if (!destino) throw new Error('destino invalido: informe o ramal')

      return clicarBotao(porAcao(['callActionTransfer']), 'abrir a transferencia')
        .then(function () {
          var apagado = false
          return clicarBotao(function () {
            var itens = document.querySelectorAll('.call-screen .space-y-2 button')
            for (var i = 0; i < itens.length; i++) {
              // A linha de baixo é "<ramal> ● Disponível": o número é o primeiro nó.
              var campo = itens[i].querySelector('.text-tiny')
              var ramal = campo && campo.firstChild ? campo.firstChild.textContent : ''
              if (String(ramal || '').trim() !== destino) continue
              apagado = /(^|\s)cursor-not-allowed(\s|$)/.test(itens[i].className || '')
              return apagado ? { disabled: true } : itens[i]
            }
            return null
          }, 'transferir para o ramal ' + destino, 12000).catch(function (err) {
            if (apagado) throw new Error('ramal ' + destino + ' indisponivel: offline ou em ligacao')
            throw err
          })
        })
        .then(function () { return { ok: true, to: destino } })
    },

    /**
     * Escreve no campo SEM discar.
     *
     * `call` disca na hora; nem todo fluxo quer isso. Vindo de um CRM, muitas
     * vezes o certo e deixar o numero na tela para a pessoa conferir antes.
     */
    setDial: function (p) {
      var texto = p && (p.number != null ? p.number : p.phone)
      if (texto == null) throw new Error('numero ausente')
      var preencher = window.__bpInputPreencher
      if (typeof preencher !== 'function') {
        throw new Error('campo de discagem indisponivel nesta tela')
      }
      if (!preencher(texto)) throw new Error('campo de discagem nao esta montado')
      return { ok: true, number: String(texto) }
    },

    /**
     * As rotas (troncos) disponiveis e qual esta em uso.
     *
     * A rota decide por qual provedora a ligacao sai, e o prefixo dela entra
     * no destino do INVITE. Esperamos o whenReady: sem a lista carregada nao
     * ha rota selecionada, e discar antes disso sai pelo tronco errado.
     */
    routes: function () {
      var R = window.BravoPhoneRoutes
      if (!R || typeof R.getRoutes !== 'function') {
        throw new Error('seletor de rotas indisponivel')
      }
      var pronto = typeof R.whenReady === 'function' ? R.whenReady() : Promise.resolve()
      return Promise.resolve(pronto).then(function () {
        return {
          routes: R.getRoutes(),
          selected: R.getSelected ? R.getSelected() : null,
          prefix: R.getPrefix ? R.getPrefix() : '',
        }
      })
    },

    /** Troca a provedora pela qual as proximas ligacoes saem. */
    setRoute: function (p) {
      var id = p && p.id
      if (id == null) throw new Error('id da rota ausente')
      var R = window.BravoPhoneRoutes
      if (!R || typeof R.select !== 'function') {
        throw new Error('seletor de rotas indisponivel')
      }
      var pronto = typeof R.whenReady === 'function' ? R.whenReady() : Promise.resolve()
      return Promise.resolve(pronto).then(function () {
        var existe = (R.getRoutes() || []).some(function (r) {
          return String(r.id) === String(id)
        })
        // Selecionar um id que nao existe deixaria o webphone sem rota, e a
        // proxima ligacao sairia sem prefixo - falha silenciosa e cara.
        if (!existe) throw new Error('rota desconhecida: ' + id)
        R.select(id)
        return {
          ok: true,
          selected: R.getSelected ? R.getSelected() : null,
          prefix: R.getPrefix ? R.getPrefix() : '',
        }
      })
    },

    clearDial: function () {
      return clicarBotao(function () {
        var alvo = (chrome.i18n.getMessage('globalClear') || 'limpar').toLowerCase()
        var btns = document.querySelectorAll('button')
        for (var i = 0; i < btns.length; i++) {
          if ((btns[i].textContent || '').trim().toLowerCase() === alvo) return btns[i]
        }
        return null
      }, 'limpar o numero')
    },

    status: function () {
      var store = findStore()
      var st = (store && store.state) || {}
      return Promise.resolve({
        // Prontidao pelo store, e nao pelo emitter: ele nao e
        // alcancavel em build de producao, e `ready` vinha sempre false.
        ready: !!findStore(),
        inCall: emLigacao(st),
        phase: st.callPhase || null,
        number: st.callDisplay || null,
        incoming: !!st.callIsIncoming,
        muted: !!st.callMuted,
        held: !!st.callHeld,
      })
    },

    /** Recebe o extensionStatus do polling que o SDK faz. */
    extensionStatus: function (p) {
      if (p && p.buscando !== undefined) {
        marcarBuscando(p.buscando)
        if (!p.status) return { ok: true }
      }
      aplicarStatusRamal(p && p.status)
      return { ok: true, semRamal: !!window.__bpSemRamal() }
    },

    /**
     * O que a página sabe da máquina, para o REGISTER (X-Bravo-Device-*).
     *
     * Quem aplica é o bravophone-aparelho.js: troca os cabeçalhos no
     * registrador e, se o ramal já registrou, reenvia o REGISTER na hora.
     * `null` limpa um valor; ausente não mexe.
     */
    device: function (p) {
      var a = window.__bpAparelho
      if (!a || typeof a.definir !== 'function') {
        throw new Error('identificação de aparelho indisponível nesta versão do webphone')
      }
      a.definir({
        hostname: p ? p.hostname : undefined,
        usuario: p ? (p.user !== undefined ? p.user : p.usuario) : undefined,
      })
      return { ok: true, headers: a.cabecalhos().length }
    },

    /**
     * Servidores ICE do integrador. Existe para o modo hospedado, onde o SDK
     * nao alcanca o documento: em srcdoc eles ja chegam em
     * `window.__bpIceServers`, antes de o bundle avaliar. Nos dois casos vem
     * muito antes da primeira chamada, que e quando a conexao nasce.
     */
    ice: function (p) {
      iceServers = (p && Array.isArray(p.iceServers)) ? p.iceServers : []
      envolverPeerConnection()
      return Promise.resolve({ ok: true, servers: iceServers.length })
    },

    ping: function () { return Promise.resolve({ pong: Date.now() }) },
  }

  function ok() { return { ok: true } }

  window.addEventListener('message', function (ev) {
    if (ev.origin !== parentOrigin) return
    if (ev.source !== window.parent) return
    var msg = ev.data
    if (!msg || msg.protocol !== PROTOCOL || msg.type !== 'command') return

    var fn = commands[msg.command]
    if (!fn) {
      post({ type: 'reply', id: msg.id, error: 'comando desconhecido: ' + msg.command })
      return
    }
    Promise.resolve()
      .then(function () { return fn(msg.payload || {}) })
      .then(function (payload) {
        if (post({ type: 'reply', id: msg.id, payload: payload })) return
        // Nem saneada a resposta atravessou. O host precisa de UMA mensagem,
        // qualquer que seja: sem ela o integrador só descobre o problema 15 s
        // depois, como "timeout", que é o sintoma errado da causa errada.
        post({
          type: 'reply', id: msg.id,
          error: 'resposta de "' + msg.command + '" não pôde ser serializada',
        })
      })
      .catch(function (err) { post({ type: 'reply', id: msg.id, error: String(err && err.message || err) }) })
  })

  /**
   * Há ligação em curso?
   *
   * O repouso do bundle é `callPhase: "idle"` — texto, e portanto verdadeiro.
   * Testar só `!!callPhase` fazia o telefone parado contar como "em ligação":
   * nunca havia transição e, até a 0.9.0, nenhum evento de chamada saía daqui.
   */
  function emLigacao(st) {
    return !!st.callActive || (!!st.callPhase && st.callPhase !== 'idle')
  }

  // --- eventos de telefonia -> site ----------------------------------------
  //
  // Não há um `libwebphone` global para escutar. O que existe é o store Vuex,
  // onde o app mantém o estado da chamada (callActive, callPhase, callDisplay,
  // callIsIncoming…). Observamos esse estado e traduzimos as TRANSIÇÕES em
  // eventos — derivar de estado é mais estável que caçar nomes de evento
  // internos, que mudam a cada build do bundle.
  ;(function watchCallState() {
    // Parte do repouso, e não do primeiro estado lido: um webphone recém-aberto
    // não tem ligação, então a que já estiver lá no primeiro tick é nova.
    var prev = { active: false, phase: null, incoming: false, number: null }

    /**
     * O número como TEXTO, que é o que o contrato público promete.
     *
     * `callDisplay` costuma ser string, mas em algumas telas o bundle guarda
     * ali um objeto (nome + número). Mandar o objeto cru faz o integrador
     * imprimir "[object Object]" — e, se ele vier reativo, o Proxy do Vue não
     * é clonável e a mensagem nem sai da ponte.
     */
    function texto(v) {
      if (v === null || v === undefined) return null
      if (typeof v === 'object') {
        var c = v.number || v.phone || v.display || v.label || v.name
        return c === null || c === undefined ? null : String(c)
      }
      return String(v) || null
    }

    function snapshot(st) {
      return {
        active: emLigacao(st),
        phase: texto(st.callPhase),
        incoming: !!st.callIsIncoming,
        number: texto(st.callDisplay),
      }
    }

    function describe(s) {
      return { id: null, number: s.number, direction: s.incoming ? 'inbound' : 'outbound' }
    }

    function tick(store) {
      var now = snapshot(store.state || {})

      // Começou uma chamada.
      if (now.active && !prev.active) {
        bridge.emit(now.incoming ? 'call:incoming' : 'call:dialing', describe(now))
      }
      // Foi atendida: sai de ringing/dialing para um estado de conversa. No
      // bundle ele se chama "connected".
      if (now.active && prev.active && now.phase !== prev.phase &&
          /connected|answer|establish|active|talking|confirmed/i.test(String(now.phase))) {
        bridge.emit('call:answered', describe(now))
      }
      // Terminou.
      if (!now.active && prev.active) {
        esconderAvisoMidia()
        bridge.emit('call:ended', describe(prev))
      }
      prev = now
    }

    waitFor(findStore, 30000).then(function (store) {
      bridge.emit('state', { state: 'ready' })
      if (typeof store.subscribe === 'function') {
        // subscribe dispara a cada mutation: reage na hora, sem polling.
        //
        // Mas não DENTRO da mutation. O bundle grava a chamada em vários
        // commits seguidos — callActive primeiro, a direção e o número depois.
        // Ler no primeiro deles via uma ligação sem número e ainda não marcada
        // como entrante: sairia call:dialing. A microtarefa espera o lote.
        var marcado = false
        store.subscribe(function () {
          if (marcado) return
          marcado = true
          Promise.resolve().then(function () { marcado = false; tick(store) })
        })
      }
      // Rede de segurança: nem toda mudança relevante passa por mutation.
      setInterval(function () { tick(store) }, 500)
    }).catch(function (err) {
      console.warn('[bp-bridge] store não encontrado; eventos de chamada ficam indisponíveis:', err.message)
      bridge.emit('error', { message: 'estado de chamada indisponível: ' + err.message })
    })
  })()

  // --- aviso de "sem ramal" --------------------------------------------------
  //
  // Sem ramal SIP o webphone entra normalmente (histórico, contatos,
  // configurações) mas não disca: o botão vem com `disabled: !canDial` e o
  // método dial() faz `canDial && emit(...)`, então clicar não produz efeito
  // nem evento. Sem aviso, o usuário digita, aperta e nada acontece.
  //
  // O banner vive dentro do iframe, junto do que o usuário está olhando.

  /**
   * Mede a coluna do discador e guarda em --bp-painel-larg.
   *
   * O shell e um flex-row: .webphone-shell-main tem largura propria (380px) e o
   * painel de recentes fica ao lado. Os avisos sao position:fixed, entao sem
   * essa medida eles se esticam pela janela inteira e passam por cima do painel
   * vizinho. Medimos em vez de fixar 380 porque a largura e do bundle, nao
   * nossa - se ela mudar la, os avisos acompanham.
   */
  function medirPainel() {
    var painel = document.querySelector('.webphone-shell-main')
    if (!painel) return false
    var larg = painel.offsetWidth
    if (larg > 0) document.body.style.setProperty('--bp-painel-larg', larg + 'px')
    return larg > 0
  }

  // O app demora alguns quadros para renderizar; paramos assim que medirmos.
  ;(function acompanharPainel() {
    var tentativas = 0
    var timer = setInterval(function () {
      if (medirPainel() || ++tentativas > 40) clearInterval(timer)
    }, 250)
    window.addEventListener('resize', medirPainel)
  })()

  // --- os avisos do app -------------------------------------------------
  //
  // O bundle usa Vue-Toastification com o tema de fabrica: retangulos chapados
  // em #ff5252 / var(--bp-aviso,#ffc107) / #4caf50 / #2196f3, texto branco de 16px em Lato,
  // 64px de altura minima, 326px de largura minima e um X de 24px. Nada disso
  // conversa com um painel escuro de 380px - e o mesmo motivo pelo qual o
  // aviso de ramal precisou ser refeito.
  //
  // Aqui eles passam a usar a mesma linguagem do cartao: superficie escura,
  // borda de 1px, canto de 10px, sombra larga e 11.5px de texto. So o matiz
  // muda por tipo, e o de informacao usa o proprio painel do app.
  function estilizarToasts() {
    if (document.getElementById('bp-estilo-toasts')) return
    var css = document.createElement('style')
    css.id = 'bp-estilo-toasts'

    // fundo, borda, texto, icone
    var TIPOS = [
      ['error', 'var(--bp-alerta-bg,#241a20)', 'var(--bp-alerta-borda,#5a2b33)', 'var(--bp-alerta-texto,#ffb3b3)', 'var(--bp-alerta-titulo,#ff8a8a)'],
      ['warning', '#241e16', '#5a4526', 'var(--bp-aviso-suave,#ffd7a3)', '#ffb454'],
      ['success', '#16241d', '#26553d', '#a9e3c1', '#4ade80'],
      // Informacao e o painel do proprio app, com o roxo da marca no icone.
      ['info', 'var(--bp-panel-alt,#1c2131)', 'var(--bp-border,#262c40)', 'var(--bp-text-suave,#c8cee0)', 'var(--bp-marca-clara,#8b7cf8)'],
      ['default', 'var(--bp-panel-alt,#1c2131)', 'var(--bp-border,#262c40)', 'var(--bp-text-suave,#c8cee0)', 'var(--bp-marca-clara,#8b7cf8)']
    ]
    var porTipo = ''
    for (var i = 0; i < TIPOS.length; i++) {
      var t = TIPOS[i]
      porTipo +=
        '.Vue-Toastification__toast--' + t[0] + '{' +
        'background-color:' + t[1] + '!important;border-color:' + t[2] + '!important;' +
        'color:' + t[3] + '!important}' +
        '.Vue-Toastification__toast--' + t[0] + ' .Vue-Toastification__icon{' +
        'color:' + t[4] + '!important;fill:' + t[4] + '!important}'
    }

    css.textContent =
      // O container de fabrica tem 600px fixos; aqui a tela toda tem 380.
      '.Vue-Toastification__container{max-width:none!important;' +
      'width:calc(var(--bp-painel-larg,380px) - 16px)!important;' +
      'left:8px!important;right:auto!important;padding:0!important;' +
      'margin-left:0!important}' +

      '.Vue-Toastification__toast{min-height:0!important;min-width:0!important;' +
      'max-width:none!important;width:100%!important;' +
      'padding:9px 12px!important;margin-bottom:8px!important;' +
      'border-radius:10px!important;border:1px solid transparent;' +
      'box-shadow:0 10px 28px var(--bp-scrim,rgba(0,0,0,.5))!important;' +
      'font-family:system-ui,-apple-system,sans-serif!important;' +
      'align-items:center!important}' +

      '.Vue-Toastification__toast-body{font-size:11.5px!important;' +
      'line-height:1.45!important;font-weight:500!important}' +

      '.Vue-Toastification__icon{width:15px!important;height:15px!important;' +
      'margin:0 9px 0 0!important;flex:0 0 auto}' +

      // O X de 24px branco era a parte mais pesada do conjunto.
      '.Vue-Toastification__close-button{font-size:17px!important;' +
      'line-height:1!important;padding-left:10px!important;' +
      'color:inherit!important;opacity:.45!important;align-self:center}' +
      '.Vue-Toastification__close-button:hover{opacity:.9!important}' +

      // A barra de 5px branca virava uma tarja; 2px em cima da borda basta.
      '.Vue-Toastification__progress-bar{height:2px!important;' +
      'background-color:currentColor!important;opacity:.3!important}' +

      porTipo

    document.head.appendChild(css)
  }

  if (document.head) estilizarToasts()
  else document.addEventListener('DOMContentLoaded', estilizarToasts)

  var avisoEl = null
  var avisoTimer = null

  // Escritos com escapes de propósito: este arquivo é servido como estático e
  // pode ser interpretado com o charset errado, o que transforma acentos em
  // U+FFFD. Em \uXXXX o arquivo é ASCII e o texto sai certo em runtime.
  var TXT_SEM_RAMAL = 'Nenhum ramal atribu\u00eddo \u2014 n\u00e3o \u00e9 poss\u00edvel ligar.'
  var TXT_RELOGIN = 'Um ramal foi atribu\u00eddo a voc\u00ea. Entre novamente para usar o telefone.'
  var TXT_BLOQUEIO = 'Voc\u00ea n\u00e3o possui ramal configurado: n\u00e3o \u00e9 poss\u00edvel fazer liga\u00e7\u00f5es.'

  /** Usa o texto da API só se ele chegou íntegro. */
  function textoSeguro(vindoDaApi, padrao) {
    if (!vindoDaApi) return padrao
    return String(vindoDaApi).indexOf('\ufffd') >= 0 ? padrao : vindoDaApi
  }

  /**
   * Esconde o toast que o bundle levanta com a MESMA informacao.
   *
   * Ele e um Vue-Toastification com o texto de messageExtensionMissingConfig e
   * um X, e aparecia sobreposto ao nosso cartao: dois avisos dizendo a mesma
   * coisa, um deles fora da linguagem do app. O nosso ficou com o link, entao
   * nada se perde.
   *
   * Escondemos em vez de remover: o no e do Vue-Toastification, que ainda vai
   * mexer nele quando o tempo do toast acabar.
   */
  function esconderToastDoBundle() {
    var alvo = (chrome.i18n.getMessage('messageExtensionMissingConfig') || '')
      .slice(0, 40).trim()
    // Sem o texto do i18n nao da para distinguir este toast dos outros - e ha
    // um parecido para "ramal com dificuldade de registrar", que deve aparecer.
    if (alvo.length < 20) return
    var toasts = document.querySelectorAll('.Vue-Toastification__toast')
    for (var i = 0; i < toasts.length; i++) {
      if ((toasts[i].textContent || '').indexOf(alvo) < 0) continue
      toasts[i].style.setProperty('display', 'none', 'important')
    }
  }

  function montarAviso() {
    var css = document.createElement('style')
    // NÃO mexe no layout do app: empurrar o body ou encolher o #app tirava o
    // menu de abas da área visível, porque o webphone controla a própria
    // altura por dentro. O banner sobrepõe o cabeçalho, que é informativo.
    css.textContent =
      // Um cartao, e nao uma faixa sangrada: o mesmo vocabulario do menu de
      // sugestoes do app (fundo escuro, borda de 1px, canto de 10px, sombra
      // larga), so que deslocado para o vermelho. A faixa anterior atravessava
      // a tela inteira em cor chapada e nao pertencia a lugar nenhum.
      // Preso a coluna do discador: o shell e flex-row e o painel de recentes
      // fica ao lado, entao left/right soltos faziam o aviso atravessar os dois.
      '.bp-aviso-ramal{position:fixed;left:8px;top:8px;right:auto;' +
      'width:calc(var(--bp-painel-larg,380px) - 16px);z-index:2147483000;' +
      'display:flex;align-items:center;gap:9px;padding:9px 12px;' +
      'background:var(--bp-alerta-bg,#241a20);border:1px solid var(--bp-alerta-borda,#5a2b33);border-radius:10px;' +
      'color:var(--bp-alerta-dim,#c9a6ab);font:500 11.5px/1.45 system-ui,-apple-system,sans-serif;' +
      'box-shadow:0 10px 28px var(--bp-scrim,rgba(0,0,0,.5))}' +
      // O aviso nao entra na arvore do Vue - ver reservarEspaco. Em vez
      // disso encolhemos o shell por dentro: como o Tailwind poe todo mundo
      // em border-box, um padding-top no elemento de altura fixa reduz a
      // area util, o conteudo (flex-1) encolhe e a barra de abas fica onde
      // estava. E a mesma coisa que inserir um irmao, sem mexer no DOM dele.
      // O container de toast do bundle e fixo em top:1em com z-index 9999, e
      // o cartao fica por cima dele: os outros avisos (microfone, por
      // exemplo) apareciam escondidos atras. Descemos o container pela mesma
      // altura que ja reservamos.
      'body.bp-sem-ramal .Vue-Toastification__container[class*="top-"]{' +
      'top:var(--bp-aviso-altura,58px)!important}' +
      'body.bp-sem-ramal .webphone-shell-main{' +
      'padding-top:var(--bp-aviso-altura,58px)!important}' +
      '.bp-aviso-ramal svg{flex:0 0 auto;width:15px;height:15px}' +
      '.bp-aviso-ramal > svg:first-child{color:var(--bp-alerta-titulo,#ff8a8a)}' +
      '.bp-aviso-txt{min-width:0;color:var(--bp-alerta-texto,#ffb3b3);font-weight:600}' +
      // No lugar do X: um ícone que gira enquanto consultamos a API. Fechar
      // não faz sentido aqui — o aviso descreve um estado, não um recado.
      '.bp-aviso-sync{margin-left:auto;flex:0 0 auto;width:14px;height:14px;' +
      'color:var(--bp-alerta-dim,#c9a6ab);opacity:.45;transition:opacity .2s}' +
      '.bp-aviso-ramal.buscando .bp-aviso-sync{opacity:1;' +
      'animation:bp-sync 900ms linear infinite}' +
      '@keyframes bp-sync{to{transform:rotate(360deg)}}' +
      '@keyframes bp-chama{0%,100%{background:var(--bp-alerta-bg,#241a20)}50%{background:var(--bp-alerta-pulso,#43222c)}}' +
      '.bp-aviso-ramal.chamando{animation:bp-chama 380ms ease-in-out 2}' +
      '@media (prefers-reduced-motion: reduce){' +
      '.bp-aviso-ramal.buscando .bp-aviso-sync,.bp-aviso-ramal.chamando{animation:none}}'
    document.head.appendChild(css)

    var el = document.createElement('div')
    el.className = 'bp-aviso-ramal'
    el.setAttribute('role', 'status')
    el.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
      'stroke-linecap="round"><path d="M12 9v4"/><path d="M12 17h.01"/>' +
      '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>' +
      '<span class="bp-aviso-txt"></span>' +
      '<svg class="bp-aviso-sync" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-2.6-6.4"/>' +
      '<path d="M21 3v6h-6"/></svg>'
    document.body.appendChild(el)
    return el
  }

  /**
   * Reserva espaco para o aviso sem encostar no DOM do Vue.
   *
   * A tentativa anterior inseria o cartao entre o <header> e o <main>, dentro
   * de .webphone-shell-main. Ficava bonito e quebrava tudo: aquela lista de
   * filhos e diffada pelo Vue, e o componente do webphone tem
   * `unmounted(){document.location.reload()}` - qualquer tropeco na remontagem
   * vira recarga da pagina, e a pagina recarregava em loop ao abrir.
   *
   * Empurrar o body tambem nao serve: o shell fixa a propria altura (100vh) e
   * ignora o que acontece fora dele. O que funciona e encolher o shell POR
   * DENTRO, com padding-top - a classe vai no <body>, que o Vue nao gerencia.
   */
  function reservarEspaco() {
    if (!avisoEl) return
    document.body.classList.add('bp-sem-ramal')
    medirPainel()
    // Medimos porque o texto varia de uma para duas linhas conforme a mensagem
    // que a API devolve.
    var altura = avisoEl.offsetHeight
    if (altura > 0) {
      document.body.style.setProperty('--bp-aviso-altura', (altura + 16) + 'px')
    }
  }

  function liberarEspaco() {
    document.body.classList.remove('bp-sem-ramal')
    document.body.style.removeProperty('--bp-aviso-altura')
  }

  function mostrarAvisoSemRamal(texto) {
    if (!avisoEl) avisoEl = montarAviso()
    avisoEl.querySelector('.bp-aviso-txt').textContent = texto
    reservarEspaco()
    // De novo no quadro seguinte: na primeira medida a fonte
    // pode nao ter carregado e o texto ocupa uma linha a menos.
    if (window.requestAnimationFrame) requestAnimationFrame(reservarEspaco)
    liberarBotaoDiscar()
  }

  function esconderAvisoSemRamal() {
    if (!avisoEl) return
    liberarEspaco()
    avisoEl.remove()
    avisoEl = null
  }

  /** Gira o ícone enquanto o SDK consulta o ramal na API. */
  function marcarBuscando(ativo) {
    if (!avisoEl) return
    avisoEl.classList.toggle('buscando', !!ativo)
  }

  // --- deixar o botão clicável, para o clique poder avisar --------------------
  //
  // O botão de discar nasce `disabled` quando canDial é falso. Elemento
  // desabilitado não emite clique, então não havia como reagir. Tiramos o
  // disabled e interceptamos: o dial() do bundle continua guardado por
  // `canDial &&`, então nada é discado de verdade.
  var observador = null

  function ehBotaoDiscar(btn) {
    if (!btn || btn.tagName !== 'BUTTON') return false
    // Nada dentro do campo de discagem e o botao de ligar. A comparacao
    // abaixo e por substring do title, entao qualquer botao nosso que fale
    // em "ligar" seria confundido - e ja foi.
    if (btn.closest && btn.closest('.bpi-wrap')) return false
    var t = (btn.getAttribute('title') || '') + ' ' + (btn.textContent || '')
    // O título vem do i18n (webphoneCallMake); comparamos pelo texto que o
    // próprio bundle usa, em vez de depender de classe minificada.
    var alvo = (chrome.i18n.getMessage('webphoneCallMake') || 'Ligar').toLowerCase()
    return t.toLowerCase().indexOf(alvo) >= 0
  }

  function liberarBotaoDiscar() {
    if (observador) return
    var aplicar = function () {
      if (!avisoEl) return
      esconderToastDoBundle()
      var botoes = document.querySelectorAll('button[disabled]')
      for (var i = 0; i < botoes.length; i++) {
        if (!ehBotaoDiscar(botoes[i])) continue
        botoes[i].disabled = false
        botoes[i].setAttribute('data-bp-sem-ramal', '1')
      }
    }
    aplicar()
    observador = new MutationObserver(aplicar)
    observador.observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'],
    })

    // Captura: pega o clique antes do handler do Vue, que não faria nada.
    document.addEventListener('click', function (ev) {
      if (!avisoEl) return
      var btn = ev.target && ev.target.closest && ev.target.closest('button')
      if (!btn || !ehBotaoDiscar(btn)) return
      ev.preventDefault()
      ev.stopPropagation()
      avisarBloqueio()
    }, true)
  }

  /** Chama a atenção para o banner e avisa o integrador. */
  function avisarBloqueio() {
    if (!avisoEl) return
    avisoEl.querySelector('.bp-aviso-txt').textContent = TXT_BLOQUEIO
    avisoEl.classList.remove('chamando')
    void avisoEl.offsetWidth
    avisoEl.classList.add('chamando')
    clearTimeout(avisoTimer)
    avisoTimer = setTimeout(function () {
      if (avisoEl) avisoEl.querySelector('.bp-aviso-txt').textContent = TXT_SEM_RAMAL
    }, 4000)
    bridge.emit('call:blocked', { reason: 'no_extension_assigned' })
  }

  /** Aplica o extensionStatus vindo do login ou do polling. */
  function aplicarStatusRamal(st) {
    if (!st) return
    // hasExtension=true com credentials_not_available significa "siga com o
    // que você tem": a credencial SIP vive só na memória do servidor e some
    // num restart. Tratar como "sem ramal" derrubaria um webphone que está
    // funcionando.
    if (st.hasExtension) {
      if (st.reason === 'relogin_required') {
        mostrarAvisoSemRamal(textoSeguro(st.message, TXT_RELOGIN))
      } else {
        esconderAvisoSemRamal()
      }
      return
    }
    mostrarAvisoSemRamal(textoSeguro(st.message, TXT_SEM_RAMAL))
  }

  // --- o estado real manda ----------------------------------------------------
  //
  // O usuário pode entrar ou sair pela tela do próprio webphone, sem o SDK
  // saber — e o banner ficava preso ao último estado informado: continuava
  // após o logout, e aparecia depois de um login com ramal. Observar o store
  // resolve os dois casos de uma vez, porque ali está a verdade.
  function vigiarEstadoDoApp() {
    waitFor(findStore, 30000).then(function (store) {
      var anterior = null
      var avaliar = function () {
        var st = store.state || {}
        var ext = st.extension
        var temRamal = !!(ext && ext.username && ext.password)
        var chave = (st.isLogged ? '1' : '0') + (temRamal ? '1' : '0')
        if (chave === anterior) return
        anterior = chave

        // Deslogado: nenhum aviso faz sentido, a tela é a de login.
        if (!st.isLogged) return esconderAvisoSemRamal()
        if (temRamal) return esconderAvisoSemRamal()
        mostrarAvisoSemRamal(TXT_SEM_RAMAL)
      }
      if (typeof store.subscribe === 'function') store.subscribe(avaliar)
      setInterval(avaliar, 1000)
      avaliar()
    }).catch(function () { /* sem store, o banner segue o que o SDK mandar */ })
  }
  vigiarEstadoDoApp()

  window.__bpSemRamal = function () { return !!avisoEl }


  // --- WebRTC bloqueado pelo navegador ----------------------------------------
  //
  // Caso real (2026-10-09): chamada atendida, 42 s de duração, muda dos dois
  // lados, sem um erro no console. Não era o webphone nem o PABX — o Chrome
  // daquela máquina estava com `webrtc.ip_handling_policy` em
  // "disable_non_proxied_udp", ligado por uma extensão de VPN. Com essa
  // política e sem proxy, o navegador não emite candidato ICE nenhum: a oferta
  // sai sem uma linha `a=candidate`, o PABX não tem para onde mandar RTP e o
  // ICE fica parado em `new`.
  //
  // O SIP não enxerga nada disso: a sinalização completa normalmente, a
  // chamada é atendida e o silêncio é a única pista. O sinal honesto é a
  // coleta de candidatos terminar vazia — é o que vigiamos aqui, para virar
  // mensagem em vez de mistério.
  //
  // O mesmo envelope carrega os `iceServers` do integrador: o JsSIP cria a
  // conexão com `{iceServers: []}` fixo (`cloneObject(t.pcConfig, ...)`), e
  // envolver o construtor é o único ponto de injeção que não toca no bundle.
  // Envolver depois que o bundle carregou funciona porque a conexão só nasce
  // quando há chamada, muito depois desta linha.

  var iceServers = Array.isArray(window.__bpIceServers) ? window.__bpIceServers : []
  var avisoMidiaEl = null
  var jaAvisouIce = false

  var TXT_ICE = 'O navegador bloqueou o WebRTC: a liga\u00e7\u00e3o conecta sem ' +
    '\u00e1udio. Desative extens\u00f5es de VPN ou de "prote\u00e7\u00e3o contra ' +
    'vazamento de WebRTC".'

  function envolverPeerConnection() {
    var Orig = window.RTCPeerConnection
    if (typeof Orig !== 'function' || Orig.__bpEnvolvido) return
    function Envolvida(cfg, constraints) {
      var conf = cfg || {}
      // Só completamos o que veio vazio: se um dia o bundle configurar os
      // servidores por conta própria, a configuração dele manda.
      if (iceServers.length && (!conf.iceServers || !conf.iceServers.length)) {
        var copia = {}
        for (var k in conf) {
          if (Object.prototype.hasOwnProperty.call(conf, k)) copia[k] = conf[k]
        }
        copia.iceServers = iceServers
        conf = copia
      }
      var pc = new Orig(conf, constraints)
      vigiarCandidatos(pc)
      return pc
    }
    // instanceof e os estáticos (generateCertificate) precisam continuar
    // valendo: quem envolve um construtor do navegador herda a casa inteira.
    Envolvida.prototype = Orig.prototype
    for (var e in Orig) {
      try { Envolvida[e] = Orig[e] } catch (err) { /* estático só de leitura */ }
    }
    if (typeof Orig.generateCertificate === 'function') {
      Envolvida.generateCertificate = function () {
        return Orig.generateCertificate.apply(Orig, arguments)
      }
    }
    Envolvida.__bpEnvolvido = true
    window.RTCPeerConnection = Envolvida
    if (window.webkitRTCPeerConnection) window.webkitRTCPeerConnection = Envolvida
  }

  function vigiarCandidatos(pc) {
    var achou = false
    try {
      pc.addEventListener('icecandidate', function (ev) {
        if (ev && ev.candidate && ev.candidate.candidate) achou = true
      })
      pc.addEventListener('icegatheringstatechange', function () {
        if (pc.iceGatheringState !== 'complete' || achou) return
        // A oferta é a prova. O getStats ainda mostra "candidatos" TCP
        // 0.0.0.0 porta 9 nesse estado — placeholders que não servem para
        // nada —, então contar por lá daria falso negativo.
        var sdp = (pc.localDescription && pc.localDescription.sdp) || ''
        if (/^a=candidate:/m.test(sdp)) return
        avisarMidiaBloqueada()
      })
    } catch (err) { /* conexão sem addEventListener: nada a vigiar */ }
  }

  function avisarMidiaBloqueada() {
    if (!jaAvisouIce) {
      jaAvisouIce = true
      console.warn('[bp-bridge] WebRTC sem candidatos ICE: a chamada conecta e ' +
        'fica muda. Extensao de VPN ou politica do navegador ' +
        '(webrtc.ip_handling_policy = disable_non_proxied_udp).')
    }
    // O integrador decide o que fazer com isto; a faixa é o plano B, para
    // quem não escuta o evento.
    bridge.emit('media:blocked', { reason: 'no_ice_candidates', message: TXT_ICE })
    mostrarAvisoMidia(TXT_ICE)
  }

  /**
   * Cartão no rodapé da janela.
   *
   * Em baixo, e não em cima: o aviso de ramal já mora lá e reserva espaço no
   * shell. Aqui o aviso é da chamada em curso, dura o tempo dela e não pode
   * brigar com o outro pela mesma posição.
   */
  function mostrarAvisoMidia(texto) {
    if (avisoMidiaEl) return
    var css = document.createElement('style')
    css.textContent =
      '.bp-aviso-midia{position:fixed;left:8px;bottom:8px;' +
      'width:calc(var(--bp-painel-larg,380px) - 16px);z-index:2147483000;' +
      'display:flex;align-items:flex-start;gap:9px;padding:9px 12px;' +
      'background:var(--bp-alerta-bg,#241a20);' +
      'border:1px solid var(--bp-alerta-borda,#5a2b33);border-radius:10px;' +
      'color:var(--bp-alerta-texto,#ffb3b3);' +
      'font:600 11.5px/1.45 system-ui,-apple-system,sans-serif;' +
      'box-shadow:0 10px 28px var(--bp-scrim,rgba(0,0,0,.5))}' +
      '.bp-aviso-midia svg{flex:0 0 auto;width:15px;height:15px;margin-top:1px;' +
      'color:var(--bp-alerta-titulo,#ff8a8a)}'
    document.head.appendChild(css)

    var el = document.createElement('div')
    el.className = 'bp-aviso-midia'
    el.setAttribute('role', 'alert')
    el.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>' +
      '<path d="M12 9v4"/><path d="M12 17h.01"/></svg><span></span>'
    el.querySelector('span').textContent = texto
    document.body.appendChild(el)
    avisoMidiaEl = el
  }

  function esconderAvisoMidia() {
    if (!avisoMidiaEl) return
    avisoMidiaEl.remove()
    avisoMidiaEl = null
  }

  envolverPeerConnection()


  // --- digitar pelo teclado --------------------------------------------------
  //
  // O bundle TEM um listener de teclado, mas ele é registrado numa condição
  // que não se cumpre aqui:
  //
  //     this.extension && true !== this.extension.external && (
  //       ..., this.addListenerToKeyboard(), ... )
  //
  // Sem ramal não há `extension`, então o listener nunca existe e digitar não
  // faz nada — só as teclas na tela funcionam.
  //
  // POR QUE POR CLIQUE, E NÃO PELO EMITTER: o emitter é uma variável de
  // módulo devolvida pelo `setup()`, e esta é uma build de PRODUÇÃO do Vue —
  // `app._instance` e `__vueParentComponent` não existem, então não há
  // caminho de API até ele. Medido: `tem_instance: false`, `elementos com
  // __vueParentComponent: 0`, `globalProperties: ['$store']`.
  //
  // Clicar no botão correspondente usa o mesmo caminho que já funciona para o
  // usuário, sem depender de nada interno.
  var TEC = '[bp-tecla]'

  /** Acha o botão do teclado numérico que corresponde à tecla. */
  function botaoDaTecla(k) {
    var pad = document.querySelector('.keypad')
    if (!pad) return null
    var btns = pad.querySelectorAll('button')
    for (var i = 0; i < btns.length; i++) {
      // O botão mostra o dígito e, às vezes, as letras ("2ABC"). O primeiro
      // caractere é o que importa.
      var txt = (btns[i].textContent || '').trim()
      if (txt && txt.charAt(0) === k) return btns[i]
    }
    return null
  }

  /** Acha o botão de ação pelo título, que vem do i18n. */
  function botaoPorTitulo(chaveI18n, alternativa) {
    var alvo = (chrome.i18n.getMessage(chaveI18n) || alternativa || '').toLowerCase()
    if (!alvo) return null
    var btns = document.querySelectorAll('button[title]')
    for (var i = 0; i < btns.length; i++) {
      if ((btns[i].getAttribute('title') || '').toLowerCase().indexOf(alvo) >= 0) {
        return btns[i]
      }
    }
    return null
  }

  function ligarTeclado() {
    var TECLAS = '0123456789*#+'

    function editandoOutraCoisa(alvo) {
      if (!alvo) return false
      var tag = (alvo.tagName || '').toLowerCase()
      return tag === 'input' || tag === 'textarea' || tag === 'select' ||
        alvo.isContentEditable === true
    }

    document.addEventListener('keydown', function (ev) {
      // O campo do bravophone-input.js assume a digitacao quando esta montado:
      // ele tem cursor, selecao e edicao no meio, coisas que clicar no botao
      // do dialpad nao consegue oferecer. Aqui so seguimos existindo para as
      // telas onde aquele campo nao aparece.
      if (window.__bpInputCampo && window.__bpInputCampo()) return

      var st = findStore()
      // COM ramal o bundle registra o proprio listener:
      //     this.extension && ... this.addListenerToKeyboard() ...
      // Insistir aqui faz cada tecla entrar duas vezes. Este atalho existe
      // exatamente para o caso contrario - sem ramal o bundle nao registra
      // nada e o teclado fica morto.
      if (st && st.state && st.state.extension) return

      if (ev.ctrlKey || ev.metaKey || ev.altKey) return
      if (editandoOutraCoisa(ev.target)) return

      // Só na aba do teclado: digitar no histórico não deve montar um número
      // invisível na outra tela.
      var aba = st && st.state ? st.state.currentTab : null
      if (aba && aba !== 'keypad') return

      var k = ev.key

      if (TECLAS.indexOf(k) >= 0 && k.length === 1) {
        var btn = botaoDaTecla(k)
        if (!btn) return   // teclado ainda n\u00e3o renderizou: deixa passar
        ev.preventDefault()
        btn.click()
        return
      }

      if (k === 'Backspace') {
        var apagar = botaoPorTitulo('webphoneDialBackspace', 'apagar')
        if (apagar) { ev.preventDefault(); apagar.click() }
        return
      }

      if (k === 'Enter') {
        ev.preventDefault()
        // Sem ramal o clique é interceptado e vira o aviso; com ramal, disca.
        var ligar = botaoPorTitulo('webphoneCallMake', 'ligar')
        if (ligar) ligar.click()
        return
      }

      if (k === 'Escape') {
        var limpar = botaoPorTitulo('webphoneDialClear', 'limpar')
        if (limpar) { ev.preventDefault(); limpar.click() }
      }
    }, true)   // captura: chega antes do handler do app, quando ele existe

    console.log(TEC, 'teclado ligado (por clique nos botoes do dialpad)')
  }

  // Não espera pelo emitter: ele não é alcançável em build de produção. O que
  // precisa existir é o DOM do teclado, que aparece junto com a tela.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ligarTeclado)
  } else {
    ligarTeclado()
  }

  // --- arraste a partir de DENTRO do iframe ---------------------------------
  // O host é cross-origin e não pode tocar neste DOM, então a detecção do
  // arraste tem de acontecer aqui e viajar como delta pela ponte. É isso que
  // permite arrastar o webphone pela própria UI, sem barra de título externa.
  ;(function enableInnerDrag() {
    // Qualquer coisa clicável continua clicável: só o "fundo" arrasta.
    var INTERACTIVE = 'input,button,a,select,textarea,label,option,[contenteditable],[role="button"],[role="tab"],[role="link"],[draggable="true"]'
    var dragging = false

    document.addEventListener('pointerdown', function (ev) {
      if (ev.button !== 0) return
      if (!ev.target || (ev.target.closest && ev.target.closest(INTERACTIVE))) return
      // Se o usuário está selecionando texto, não sequestra o gesto.
      var sel = window.getSelection && window.getSelection()
      if (sel && String(sel).length) return

      dragging = true
      // cx/cy: posicao dentro do iframe. O host soma a posicao da janela e
      // descobre onde o cursor esta na viewport dele — e nao pode calcular
      // isso sozinho, por ser cross-origin.
      bridge.emit('drag:start', { x: ev.screenX, y: ev.screenY, cx: ev.clientX, cy: ev.clientY })
      try { document.documentElement.setPointerCapture(ev.pointerId) } catch (_) {}
    }, true)

    document.addEventListener('pointermove', function (ev) {
      if (!dragging) return
      // screenX/screenY são absolutos na tela: imunes ao próprio iframe se
      // mover durante o arraste, o que clientX/clientY não seriam.
      bridge.emit('drag:move', { x: ev.screenX, y: ev.screenY })
    }, true)

    function stop(ev) {
      if (!dragging) return
      dragging = false
      bridge.emit('drag:end', {})
      try { document.documentElement.releasePointerCapture(ev.pointerId) } catch (_) {}
    }
    document.addEventListener('pointerup', stop, true)
    document.addEventListener('pointercancel', stop, true)
  })()

  // Sinaliza pronto assim que o DOM do app existir.
  function announceReady() {
    // Identifica o HOST, não o SDK: são artefatos com ciclos separados.
    post({ type: 'ready', payload: { host: 'bravophone-embed' } })
  }
  if (document.readyState === 'complete') announceReady()
  else window.addEventListener('load', announceReady)
})()
