// O código de CRM que o SDK entrega é o DA EXTENSÃO, inteiro e na ordem dela.
//
// POR QUE EXISTE: o SDK roda nos CRMs o núcleo e os adaptadores da extensão
// (host/crm/<id>.js, montados por scripts/sync-from-extension.mjs), e não uma
// cópia. O que pode dar errado em silêncio é a montagem: um arquivo a menos,
// fora de ordem, um domínio novo no manifest sem linha em
// src/crm/adaptadores.js, ou o webphone sem a peça que aplica a sessão do
// login rápido. Este arquivo confere tudo isso contra a extensão ao lado
// (BCVOZ_EXTENSAO aponta outra).

import { readFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { caminhoDaExtensao } from './extensao.mjs'
import { comNomeDaChave, PONTOS } from './nome-da-chave.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const EXT = caminhoDaExtensao(process.env.BCVOZ_EXTENSAO)
const { ADAPTADORES, adaptadorDaPagina, idsDosBotoes, idsDoLogarCom } = await import('../src/crm/adaptadores.js')

let pass = 0, fail = 0
const check = (nome, cond, extra) => {
  if (cond) { pass++; console.log(`  ✓ ${nome}`) }
  else { fail++; console.log(`  ✗ ${nome}${extra !== undefined ? '  → ' + extra : ''}`) }
}
const ler = (p) => readFileSync(p, 'utf8')

if (!existsSync(join(EXT, 'manifest.json'))) {
  console.log(`\n✗ extensão não encontrada em ${EXT} (BCVOZ_EXTENSAO aponta outra)`)
  process.exit(1)
}
if (!existsSync(join(ROOT, 'host', 'crm'))) {
  console.log('\n✗ host/crm/ não existe — rode `npm run sync` antes.')
  process.exit(1)
}
const manifest = JSON.parse(ler(join(EXT, 'manifest.json')))
const versaoExt = manifest.version_name || manifest.version

console.log('\n▸ a lista do SDK é a do manifest da extensão')
for (const a of ADAPTADORES) {
  const adaptador = a.arquivos[a.arquivos.length - 1]
  const cs = manifest.content_scripts.find((c) => c.js.some((j) => j.replace(/^\//, '') === adaptador))
  check(`${a.id}: o adaptador está no manifest`, !!cs)
  if (!cs) continue
  check(`${a.id}: mesmos arquivos, na mesma ordem`,
    JSON.stringify(cs.js.map((j) => j.replace(/^\//, ''))) === JSON.stringify(a.arquivos), JSON.stringify(cs.js))
  const doms = cs.matches.filter((m) => m !== '<all_urls>').map((m) => m.replace(/^https:\/\//, '').replace(/\/\*$/, '')).sort()
  check(`${a.id}: mesmos domínios`, JSON.stringify(doms) === JSON.stringify([...a.dominios].sort()), JSON.stringify(doms))
  const main = manifest.content_scripts.find((c) => c.world === 'MAIN' && c.js.some((j) => /content-script-[a-z]+-main\.js$/.test(j)) &&
    c.js.some((j) => j.includes('content-script-' + a.id + '-main')))
  check(`${a.id}: script MAIN ${a.main ? 'é o do manifest' : 'não existe no manifest'}`,
    a.main ? !!main && main.js[0].replace(/^\//, '') === a.main : !main)
}
{
  const comNucleo = manifest.content_scripts.filter((c) => c.js.some((j) => j.includes('bp-crm-nucleo.js')))
  check('nenhum CRM com núcleo no manifest ficou fora da lista', comNucleo.length === ADAPTADORES.length,
    comNucleo.map((c) => c.js.at(-1)).join(', '))
}

console.log(`\n▸ host/crm/<id>.js tem o código da extensão ${versaoExt}, byte a byte (menos o nome da chave de API)`)
for (const a of ADAPTADORES) {
  const arq = join(ROOT, 'host', 'crm', a.id + '.js')
  if (!existsSync(arq)) { check(`${a.id}: gerado`, false); continue }
  const g = ler(arq)
  check(`${a.id}: da versão da extensão ao lado`, g.includes(`window.__bcvozCrmExtensao = ${JSON.stringify(versaoExt)};`))
  let pos = 0, ok = true, onde = ''
  const partes = [...(a.main ? [[a.main, false]] : []), ...a.arquivos.map((f) => [f, true])]
  for (const [f, embrulhado] of partes) {
    const corpo = comNomeDaChave(f, ler(join(EXT, f)))
    const trecho = embrulhado ? ';(function (chrome, fetch) {\n' + corpo + '\n})(window.__bcvozChrome, window.__bcvozFetch);' : corpo
    const i = g.indexOf(trecho, pos)
    if (i < 0) { ok = false; onde = f; break }
    pos = i + trecho.length
  }
  check(`${a.id}: ${partes.map((p) => p[0].split('/').pop()).join(' → ')}`, ok, onde && 'faltou ou fora de ordem: ' + onde)
}

console.log('\n▸ o webphone traz as peças de CRM da extensão, na ordem do popup.html')
{
  const popup = ler(join(EXT, 'popup.html'))
  const daExt = [...popup.matchAll(/src="\/?(js\/[a-z0-9-]+\.js|popup\.js)"/g)].map((m) => m[1])
  const PECAS = ['js/bravophone-destino.js', 'js/bravophone-entrada-externa.js', 'js/bravophone-saida-externa.js',
    'js/bravophone-jurichat-loading.js', 'js/bravophone-crm-login.js',
    ...['jurichat', 'bravochat', 'fluxojuridico', 'zpro', 'leona', 'datacrazy'].map((c) => `js/bravophone-${c}-onboard.js`)]
  // Fora de propósito: a chave da ligação em grupo, ainda desligada na extensão.
  const FORA_DO_SDK = ['js/bravophone-recursos.js']
  for (const [nome, texto] of [['srcdoc', ler(join(ROOT, 'src', 'srcdoc.js'))], ['index.html', ler(join(ROOT, 'host', 'index.html'))]]) {
    // Só os src="…": a palavra "popup.js" também aparece nos comentários.
    const doSdk = [...texto.matchAll(/src="[^"]*?(js\/[a-z0-9-]+\.js|popup\.js)"/g)].map((m) => m[1]).filter((x, i, l) => l.indexOf(x) === i)
    const faltam = PECAS.filter((p) => !doSdk.includes(p))
    check(`${nome}: tem as ${PECAS.length} peças`, faltam.length === 0, faltam.join(', '))
    // Peça nova no popup.html da extensão que o SDK não carrega some sem erro
    // nenhum: foi o que quase aconteceu com a animação da chamada (trajeto).
    const novas = daExt.filter((x) => !doSdk.includes(x) && !FORA_DO_SDK.includes(x))
    check(`${nome}: nenhuma peça da extensão ficou de fora`, novas.length === 0, novas.join(', '))
    const comuns = daExt.filter((x) => doSdk.includes(x))
    const ordem = doSdk.filter((x) => comuns.includes(x))
    check(`${nome}: mesma ordem relativa da extensão`, JSON.stringify(ordem) === JSON.stringify(comuns),
      ordem.find((x, i) => x !== comuns[i]))
    for (const p of PECAS) {
      if (!existsSync(join(ROOT, 'host', p))) { check(`${p} copiado para host/`, false); break }
    }
  }
}

console.log('\n▸ reconhecer o CRM pelo endereço')
check('cada domínio leva ao seu CRM', ADAPTADORES.every((a) => a.dominios.every((d) => adaptadorDaPagina(d) === a.id)))
check('endereço de nenhum deles: Z-PRO (que se prova sozinha)', adaptadorDaPagina('app.sevixchat.com.br') === 'zpro')
check('maiúsculas não atrapalham', adaptadorDaPagina('APP.JURICHAT.COM') === 'jurichat')
check('um id força o CRM', adaptadorDaPagina('app.jurichat.com', 'leona') === 'leona')
check('id desconhecido: nenhum', adaptadorDaPagina('x.com', 'hubspot') === null)

console.log('\n▸ os ids do DOM são os do núcleo e dos adaptadores')
{
  const nucleo = ler(join(EXT, 'js', 'crm', 'bp-crm-nucleo.js'))
  check('idDoBotao do núcleo ainda é _bp_<id>_wa / _conv',
    nucleo.includes("function idDoBotao(tipo) { return '_bp_' + A.id + '_' + (tipo === 'whatsapp' ? 'wa' : 'conv') }"))
  check('o SDK calcula igual', idsDosBotoes('zpro').whatsapp === '_bp_zpro_wa' && idsDosBotoes('zpro').convencional === '_bp_zpro_conv')
  for (const a of ADAPTADORES) {
    const src = ler(join(EXT, a.arquivos[a.arquivos.length - 1]))
    const m = /var ID_FLUT\s*=\s*'([^']+)'/.exec(src)
    check(`${a.id}: o "Logar com" é ${idsDoLogarCom(a.id).botao}`, m && m[1] === idsDoLogarCom(a.id).botao, m && m[1])
  }
  check("o × do \"Logar com\" é o id + 'Fechar'", nucleo.includes("var id = idBotao + 'Fechar'"))
}

console.log(`\n${pass} passaram, ${fail} falharam`)
process.exit(fail ? 1 : 0)
