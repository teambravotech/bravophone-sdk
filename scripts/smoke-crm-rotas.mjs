// A escolha do número dos botões é a MESMA da extensão.
//
// POR QUE EXISTE: src/rotas.js é uma cópia do bloco <pura:rotas> de
// js/crm/bp-crm-nucleo.js. Cópia envelhece calada: a extensão ganha uma regra
// (o match pelo número, de 16/12/2026, é o exemplo) e o botão do SDK continua
// ligando pelo número antigo para a mesma conversa. Este arquivo lê o bloco da
// extensão ao lado, roda as duas versões nos mesmos casos — os de sempre e
// algumas centenas gerados — e reprova quando a resposta diverge. Divergiu:
// porte o bloco de novo, não mexa aqui.

import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import { caminhoDaExtensao } from './extensao.mjs'

const sdk = await import('../src/rotas.js')

let pass = 0, fail = 0
const check = (nome, cond, extra) => {
  if (cond) { pass++; console.log(`  ✓ ${nome}`) }
  else { fail++; console.log(`  ✗ ${nome}${extra !== undefined ? '  → ' + extra : ''}`) }
}

const NUCLEO = join(caminhoDaExtensao(process.env.BCVOZ_EXTENSAO), 'js', 'crm', 'bp-crm-nucleo.js')
if (!existsSync(NUCLEO)) {
  console.log(`\n✗ não achei o núcleo da extensão em ${NUCLEO} (BCVOZ_EXTENSAO aponta outro lugar)`)
  process.exit(1)
}
const fonte = readFileSync(NUCLEO, 'utf8')
const a = fonte.indexOf('/* <pura:rotas>'), b = fonte.indexOf('/* </pura:rotas> */')
if (a < 0 || b < 0) { console.log('\n✗ o núcleo não tem mais o bloco <pura:rotas>'); process.exit(1) }

const NOMES = ['tipoDaRota', 'rotasDoTipo', 'chaveDaEscolha', 'finalDoTelefone', 'rotaPeloNumero', 'rotaDoCanal',
  'ehFixo', 'semWhatsappDesconectado', 'modoDaRota', 'rotaSorteada', 'soConectadosNoSorteio', 'rotaDoClique',
  'rotuloNoMenu', 'ordemDoMenu', 'estadoDosBotoes']
const ctx = { norm: sdk.norm }
vm.runInNewContext(fonte.slice(a, b) + '\n;this.__f = {' + NOMES.join(',') + '}', ctx)
const ext = ctx.__f

console.log('\n▸ as funções existem nas duas pontas')
for (const n of NOMES) check(n, typeof ext[n] === 'function' && typeof sdk[n] === 'function')

// Gerador determinístico: a mesma semente dá os mesmos casos em toda máquina.
let semente = 20261221
const aleat = () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648 }
const um = (xs) => xs[Math.floor(aleat() * xs.length)]

const NOMES_ROTA = ['WAVOIP 1', 'WAVOIP 2', 'Numero_final_7183', 'LIA COMERCIAL', 'Bina SP', 'Operadora', 'API - 2992', 'Comercial']
function rotas() {
  const n = Math.floor(aleat() * 5)
  return Array.from({ length: n }, (_, i) => ({ id: String(100 + i), name: um(NOMES_ROTA), whatsapp: aleat() < 0.6 }))
}
function canal() {
  if (aleat() < 0.2) return null
  return { id: um(['c1', 'c2', 'c3']), nome: um(['', 'LIA COMERCIAL - 2992', 'API - 7183', 'Comercial', 'wavoip 2']), telefone: um(['', '5583998737183', '11 9999-2992']) }
}
function status(lista) {
  if (aleat() < 0.3) return null
  const st = {}
  for (const r of lista) if (aleat() < 0.7) st[r.id] = { conectado: um([true, false, null]), telefone: um(['', '5583998737183', '5511999992992']) }
  return st
}

/** Compara pelo que importa: o id da rota escolhida, ou o JSON. */
const igual = (x, y) => JSON.stringify(x && x.id !== undefined ? x.id : x) === JSON.stringify(y && y.id !== undefined ? y.id : y)

console.log('\n▸ as mesmas respostas, caso a caso')
const CASOS = 600
const div = {}
for (let i = 0; i < CASOS; i++) {
  const lista = rotas(), c = canal(), st = status(lista)
  const tipo = um(['whatsapp', 'convencional'])
  const guardadas = aleat() < 0.5 ? {} : { [c ? c.id + '|' + tipo : 'x']: lista.length ? um(lista).id : '1', [c ? c.id : 'y']: lista.length ? um(lista).id : '2' }
  const modos = um([undefined, 'aleatorio', { whatsapp: 'aleatorio' }, { convencional: 'aleatorio' }, 'lixo'])
  const anterior = lista.length && aleat() < 0.5 ? um(lista).id : null
  const trocar = aleat() < 0.1
  const sorte = aleat()
  const sortear = () => sorte
  const pares = [
    ['rotaDoClique', [modos, c, lista, guardadas, tipo, anterior, trocar, sortear, st]],
    ['rotaDoCanal', [c, lista, guardadas, tipo]],
    ['rotaPeloNumero', [c, sdk.rotasDoTipo(lista, tipo), st]],
    ['rotaSorteada', [sdk.rotasDoTipo(lista, tipo), anterior, sortear]],
    ['estadoDosBotoes', [aleat() < 0.1 ? null : lista]],
    ['modoDaRota', [modos, tipo]],
    ['ordemDoMenu', [lista, st]],
    ['semWhatsappDesconectado', [lista, st]],
    ['soConectadosNoSorteio', [sdk.rotasDoTipo(lista, tipo), st]],
  ]
  for (const [n, args] of pares) {
    const x = ext[n](...args), y = sdk[n](...args)
    if (!(Array.isArray(x) ? JSON.stringify(x) === JSON.stringify(y) : igual(x, y))) {
      div[n] = div[n] || { vezes: 0, exemplo: JSON.stringify(args).slice(0, 300) }
      div[n].vezes++
    }
  }
  for (const r of lista) if (ext.rotuloNoMenu(r, st) !== sdk.rotuloNoMenu(r, st)) { div.rotuloNoMenu = div.rotuloNoMenu || { vezes: 0 }; div.rotuloNoMenu.vezes++ }
}
for (const n of NOMES.filter((x) => !['tipoDaRota', 'rotasDoTipo', 'chaveDaEscolha', 'finalDoTelefone', 'ehFixo'].includes(x))) {
  check(`${n}: ${CASOS} casos iguais`, !div[n], div[n] && `${div[n].vezes} divergência(s), ex.: ${div[n].exemplo}`)
}

console.log('\n▸ os casos que já custaram caro')
{
  // A&J, 16/12/2026: o número cujo final é o do canal vence a escolha guardada.
  const lista = [{ id: '1', name: 'WAVOIP 3', whatsapp: true }, { id: '2', name: 'Numero_final_7183', whatsapp: true }]
  const r = sdk.rotaDoClique(undefined, { id: 'c', nome: 'API - 7183', telefone: '' }, lista, { 'c|whatsapp': '1' }, 'whatsapp', null, false, Math.random, null)
  check('o final do número no nome do canal vence a escolha guardada', r && r.id === '2', r && r.id)
}
{
  const lista = [{ id: '1', name: 'A', whatsapp: true }, { id: '2', name: 'B', whatsapp: true }]
  const r = sdk.rotaSorteada(lista, '1', () => 0)
  check('o sorteio não repete o número da ligação anterior', r.id === '2')
}
{
  const lista = [{ id: '1', name: 'Bina', whatsapp: false }]
  check('sem número de WhatsApp, o botão dele apaga', sdk.estadoDosBotoes(lista).whatsapp.ativo === false && sdk.estadoDosBotoes(lista).convencional.ativo === true)
}
{
  check('host da Wavoip é WhatsApp', sdk.ehHostWhatsapp('sip.wavoip.com') && sdk.ehHostWhatsapp('wavoip.com:5060') && !sdk.ehHostWhatsapp('wavoip.com.evil.net') && !sdk.ehHostWhatsapp(''))
  const t = sdk.comTipo([{ id: 1, host: 'a.wavoip.com' }, { id: 2, host: 'sip.voxfree.com.br' }])
  check('comTipo marca o whatsapp pelo host', t[0].whatsapp === true && t[1].whatsapp === false)
}

console.log(`\n${pass} passaram, ${fail} falharam`)
process.exit(fail ? 1 : 0)
