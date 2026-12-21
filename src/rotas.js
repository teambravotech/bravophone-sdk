// A ESCOLHA DO NÚMERO DE SAÍDA dos botões "Ligar pelo WhatsApp" e "Ligar convencional".
//
// PORTADA, NÃO REESCRITA: o bloco <pura:rotas> de js/crm/bp-crm-nucleo.js, da
// extensão (origin/main 2111d43, v2.6.45), com as funções viradas em export. A
// regra é a mesma nas duas pontas de propósito: um botão do SDK que escolhesse
// outro número para a mesma conversa seria um defeito a mais para explicar.
// scripts/smoke-crm-rotas.mjs roda as duas versões lado a lado e reprova
// quando divergem.
//
// O que a extensão tem e o SDK não: o status dos aparelhos na Wavoip
// (`statusWa`). A extensão consulta devices.wavoip.com pelo background, que tem
// permissão de host; da página do integrador o CORS barraria. Sem ele, as
// funções seguem o caminho que a extensão segue quando a consulta falha.

/** Sem acento, minúsculo e só [a-z0-9]: a mesma do núcleo, que mora fora do bloco puro. */
export function norm(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** host casa com *.wavoip.com (o próprio domínio também conta), como em js/bravophone-route-selector.js. */
export function ehHostWhatsapp(host) {
  if (!host) return false
  const h = String(host).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').split('/')[0].split('@').pop().split(':')[0]
  return h === 'wavoip.com' || /\.wavoip\.com$/.test(h)
}

/** As rotas do webphone ({ id, name, host, prefix }) com o `whatsapp` que a extensão calcula no background. */
export function comTipo(rotas) {
  return (rotas || []).map((r) => ({ ...r, whatsapp: ehHostWhatsapp(r && r.host) }))
}

/* <pura:rotas> — sem DOM nem chrome: o teste (scripts/testar-crm-rotas.js) avalia este bloco.

   DOIS BOTOES: "Ligar pelo WhatsApp" e "Ligar convencional". Cada um escolhe
   SO entre os numeros do seu tipo — WhatsApp = tronco da Wavoip (background:
   isWhatsappHost), convencional = qualquer outro (Bina, operadora propria). O
   convencional so fica ATIVO quando o PABX da empresa tem numero convencional;
   o do WhatsApp, quando tem numero de WhatsApp. */

/** 'whatsapp' | 'convencional' — o tipo de um numero do PABX. */
export function tipoDaRota(r) { return r && r.whatsapp ? 'whatsapp' : 'convencional' }

export function rotasDoTipo(lista, tipo) {
  return (lista || []).filter(function (r) { return tipoDaRota(r) === tipo })
}

/** A escolha guardada e por canal E por tipo: escolher o WhatsApp nao mexe no convencional. */
export function chaveDaEscolha(canal, tipo) { return canal ? String(canal.id) + '|' + tipo : null }

/** Os dígitos que comparam dois telefones: os 8 últimos (o 9º dígito e o DDI não atrapalham). */
export function finalDoTelefone(t) { var d = String(t == null ? '' : t).replace(/\D/g, ''); return d.length >= 8 ? d.slice(-8) : '' }

/**
 * O número do BCVOZ que É o número que está falando com o lead (16/12/2026): o
 * canal da conversa traz o telefone da conexão (`canal.telefone`, a Leona), e a
 * Wavoip diz o telefone de cada aparelho (`statusWa[id].telefone`). Casou um só:
 * é ele. Sem o telefone dos aparelhos, o nome do número terminado nos 4 últimos
 * dígitos ("Numero_final_7183" para a conexão "API - 7183"), se for um só. Senão, null.
 */
export function rotaPeloNumero(canal, doTipo, statusWa) {
  if (!doTipo || !doTipo.length || !canal) return null
  var st = statusWa || {}
  var tel = finalDoTelefone(canal.telefone)
  var fim4 = tel ? tel.slice(-4) : ''
  if (tel) {
    var pelo = doTipo.filter(function (r) { var s = st[r.id]; return !!(s && finalDoTelefone(s.telefone) === tel) })
    if (pelo.length === 1) return pelo[0]
    if (pelo.length > 1) return null
  } else {
    /* Sem o telefone da conexão (DataCrazy e Fluxo Jurídico não o expõem — medido em
       16/12/2026): o FINAL do número no nome do canal ("LIA COMERCIAL - 2992"), com
       4 dígitos ou mais no fim. Casa com o aparelho cujo telefone termina neles, e
       depois com o nome do número terminado neles — sempre um só. */
    var m = /(\d{4,})\D*$/.exec(String(canal.nome || ''))
    if (!m) return null
    fim4 = m[1].slice(-4)
    var peloAparelho = doTipo.filter(function (r) { var s = st[r.id]; var d = s ? String(s.telefone || '').replace(/\D/g, '') : ''; return d.length >= 8 && d.slice(-4) === fim4 })
    if (peloAparelho.length === 1) return peloAparelho[0]
    if (peloAparelho.length > 1) return null
  }
  var peloNome = doTipo.filter(function (r) { var d = String(r.name || '').replace(/\D/g, ''); return d.length >= 4 && d.slice(-4) === fim4 })
  return peloNome.length === 1 ? peloNome[0] : null
}

/**
 * O numero deste canal, entre os do tipo pedido, ou null quando so a pessoa
 * pode decidir. Ordem: escolha guardada (a nova, por tipo; e a antiga, so do
 * canal, quando o numero dela e do tipo), unico do tipo, nome do canal igual
 * ou contido no nome do numero.
 */
export function rotaDoCanal(canal, lista, guardadas, tipo) {
  var doTipo = rotasDoTipo(lista, tipo)
  if (!doTipo.length) return null
  guardadas = guardadas || {}
  var salvas = canal ? [guardadas[chaveDaEscolha(canal, tipo)], guardadas[canal.id]] : []
  for (var s = 0; s < salvas.length; s++) {
    if (salvas[s] == null) continue
    for (var i = 0; i < doTipo.length; i++) if (String(doTipo[i].id) === String(salvas[s])) return doTipo[i]
  }
  if (doTipo.length === 1) return doTipo[0]
  if (canal && canal.nome) {
    var n = norm(canal.nome)
    var iguais = doTipo.filter(function (r) { return norm(r.name) === n })
    if (iguais.length === 1) return iguais[0]
    if (n.length >= 3) {
      var contem = doTipo.filter(function (r) { var rn = norm(r.name); return rn.indexOf(n) >= 0 || (rn.length >= 3 && n.indexOf(rn) >= 0) })
      if (contem.length === 1) return contem[0]
    }
  }
  return null
}

/** Telefone fixo brasileiro (55 + DDD + 8 digitos comecando em 2–5): WhatsApp improvavel. */
export function ehFixo(tel) {
  var d = String(tel || '').replace(/\D/g, '')
  if (d.length === 10) d = '55' + d
  return /^55\d{2}[2-5]\d{7}$/.test(d)
}

/**
 * Tira da lista os numeros de WhatsApp com o aparelho DESCONECTADO na Wavoip
 * (status conhecido e diferente de "open"). Medido em 06/11/2026: um tronco
 * nunca pareado era escolhido pelo canal e a Wavoip respondia "404 Nao existe
 * nenhum dispositivo". Status desconhecido FICA: melhor tentar do que
 * esconder um numero bom por causa da rede.
 *   status: { <rotaId>: { conectado: true | false | null } }
 * Devolve { lista, desconectados: [nomes] }.
 */
export function semWhatsappDesconectado(lista, status) {
  var fora = []
  var ficam = (lista || []).filter(function (r) {
    if (!r || !r.whatsapp) return true
    var s = status && status[r.id]
    if (s && s.conectado === false) { fora.push(r.name); return false }
    return true
  })
  return { lista: ficam, desconectados: fora }
}

/* MODO DA ESCOLHA, por conta e por tipo de botão (os itens "Número no
   WhatsApp" e "Número convencional" do menu da conta):
     'match'     (padrão) o número do canal da conversa — rotaDoCanal; sem
                 match, a pessoa escolhe no menu;
     'aleatorio' sorteia entre os números do tipo, sem repetir o da última
                 ligação quando há mais de um.
   Vale só para os botões dos CRMs de chat: o discador do webphone não muda. */

/**
 * O modo do botão `tipo` ('whatsapp' | 'convencional') no valor guardado.
 * Objeto { whatsapp, convencional }: o do tipo. String 'aleatorio' (o formato
 * antigo, de antes da separação por tipo): os dois. Ausente, lixo ou
 * qualquer outra coisa: 'match'.
 */
export function modoDaRota(valor, tipo) {
  if (valor === 'aleatorio') return 'aleatorio'
  var v = valor && typeof valor === 'object' ? valor[tipo] : null
  return v === 'aleatorio' ? 'aleatorio' : 'match'
}

/**
 * Sorteia um número de `doTipo` (já sem os WhatsApp desconectados), sem
 * repetir `anteriorId` — o da ligação anterior — quando há outro disponível.
 * Com um número só, é ele. `sortear` devolve [0, 1) (padrão Math.random).
 */
export function rotaSorteada(doTipo, anteriorId, sortear) {
  var lista = doTipo || []
  if (!lista.length) return null
  if (lista.length === 1) return lista[0]
  var outras = anteriorId == null ? lista
    : lista.filter(function (r) { return String(r.id) !== String(anteriorId) })
  if (!outras.length) outras = lista
  var x = Number((typeof sortear === 'function' ? sortear : Math.random)())
  var i = Math.floor((x >= 0 && x < 1 ? x : 0) * outras.length)
  return outras[Math.min(Math.max(i, 0), outras.length - 1)]
}

/**
 * No sorteio do WhatsApp só entra número CONFIRMADO conectado na Wavoip
 * (status conectado === true). Medido em 06/12/2026: aparelho "Sem número"
 * na Wavoip volta sem status (nem conectado, nem desconectado), ficava no
 * sorteio e a ligação travava. Se nenhum está confirmado (a consulta falhou
 * para todos), fica a lista como veio — melhor tentar do que travar o botão.
 *   status: { <rotaId>: { conectado: true | false | null } }
 */
export function soConectadosNoSorteio(doTipo, status) {
  var lista = doTipo || []
  var ok = lista.filter(function (r) {
    var st = r && r.whatsapp && status && status[r.id]
    return !!(st && st.conectado === true)
  })
  return ok.length ? ok : lista
}

/**
 * O número do clique num botão, ou null quando quem decide é a pessoa (o
 * menu). `trocar` (clique direito) sempre abre o menu. `lista` já vem sem os
 * WhatsApp desconectados; `modos` (bravophoneModoRota) e `anteriorId`
 * (bravophoneSelectedRoute) são os valores crus do storage. A anterior de
 * outro tipo não está em `doTipo`: aí o sorteio é entre todos do tipo.
 */
export function rotaDoClique(modos, canal, lista, guardadas, tipo, anteriorId, trocar, sortear, statusWa) {
  if (trocar) return null
  var doTipo = rotasDoTipo(lista, tipo)
  if (!doTipo.length) return null
  if (modoDaRota(modos, tipo) === 'aleatorio') {
    var pool = tipo === 'whatsapp' ? soConectadosNoSorteio(doTipo, statusWa) : doTipo
    return rotaSorteada(pool, anteriorId, sortear)
  }
  /* MATCH PELO NÚMERO, antes de tudo: o número do BCVOZ que é o número da conversa
     vale mais que a escolha guardada e que o nome (pedido do Vinicius, 16/12/2026). */
  if (tipo === 'whatsapp') {
    var doNumero = rotaPeloNumero(canal, doTipo, statusWa)
    if (doNumero) return doNumero
  }
  /*
   * MATCH NO WHATSAPP: com algum número CONFIRMADO conectado na Wavoip, o que não
   * está confirmado (status desconhecido, "Sem número") sai da decisão — a escolha
   * guardada que aponta para ele e o nome do canal parecido com o dele não valem.
   * Sobra um confirmado só: é ele. Sobra mais de um sem match: o menu abre.
   * Medido em 16/12/2026 na A&J (2276): o canal "API - 7183" guardado no WAVOIP3,
   * aparelho sem conexão na Wavoip — 17 ligações recusadas (403) seguidas, sem aviso.
   * Ninguém confirmado (a consulta falhou para todos): a decisão de sempre.
   */
  if (tipo === 'whatsapp' && statusWa) {
    var confirmados = doTipo.filter(function (r) { var st = statusWa[r.id]; return !!(st && st.conectado === true) })
    if (confirmados.length && confirmados.length < doTipo.length) {
      var semIncertos = (lista || []).filter(function (r) { return tipoDaRota(r) !== 'whatsapp' || confirmados.indexOf(r) >= 0 })
      return rotaDoCanal(canal, semIncertos, guardadas, tipo) || (confirmados.length === 1 ? confirmados[0] : null)
    }
  }
  return rotaDoCanal(canal, lista, guardadas, tipo) || (doTipo.length === 1 ? doTipo[0] : null)
}

/** O texto de um número no menu: o WhatsApp sem conexão confirmada na Wavoip vem marcado. Pura. */
export function rotuloNoMenu(rota, statusWa) {
  var st = rota && rota.whatsapp && statusWa ? statusWa[rota.id] : null
  var incerto = !!(rota && rota.whatsapp && statusWa && !(st && st.conectado === true))
  return String(rota && rota.name || '') + (rota && rota.whatsapp ? '  · WhatsApp' : '') + (incerto ? ' · sem conexão confirmada' : '')
}
/** No menu, os confirmados primeiro (a ordem entre eles é a de sempre). Pura. */
export function ordemDoMenu(lista, statusWa) {
  if (!statusWa) return (lista || []).slice()
  var ok = [], resto = []
  ;(lista || []).forEach(function (r) { var st = statusWa[r.id]; (r.whatsapp && !(st && st.conectado === true) ? resto : ok).push(r) })
  return ok.concat(resto)
}

/** O estado de cada botao: ativo, e o texto da dica. `lista` null = ainda nao sabemos. */
export function estadoDosBotoes(lista) {
  if (!lista) return { whatsapp: { ativo: true }, convencional: { ativo: true } }
  var wa = rotasDoTipo(lista, 'whatsapp').length
  var cv = rotasDoTipo(lista, 'convencional').length
  return {
    whatsapp: { ativo: wa > 0, motivo: wa ? '' : 'Esta empresa não tem número de WhatsApp no PABX.' },
    convencional: { ativo: cv > 0, motivo: cv ? '' : 'Esta empresa não tem número convencional no PABX.' }
  }
}
