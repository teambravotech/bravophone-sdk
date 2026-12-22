// O webphone num site com `base-uri 'self'` na CSP (a Z-PRO da Sevix, medida em
// 21/12/2026): o navegador recusa o <base> do srcdoc, e todo caminho relativo
// passa a apontar para o site do cliente. Sumiam o logo, atender, desligar,
// mudo, espera e transferir — e nada em Node acusava, porque o <base> estava lá.
//
//   node scripts/smoke-csp.mjs

import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { imagensComBase, imagensSoltas } from './imagens.mjs'
import { buildSrcdoc } from '../src/srcdoc.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const HOST = join(ROOT, 'host')
let pass = 0, fail = 0
const check = (nome, ok, extra) => {
  if (ok) { pass++; console.log(`  ✓ ${nome}`) }
  else { fail++; console.log(`  ✗ ${nome}${extra !== undefined ? '  → ' + extra : ''}`) }
}
const CDN = 'https://cdn.x/host/'
/** Avalia um trecho com e sem o endereço do host. */
const vale = (js, base) => vm.runInNewContext(js, { window: base ? { __bcvozBase: base } : {}, n: { g: 'zpro' } })

console.log('\n▸ a troca: cada forma em que o webphone escreve uma imagem')
{
  const casos = [
    ['literal', '`', '({src:"images/answer.png"}).src', CDN + 'images/answer.png', 'images/answer.png'],
    ['atribuição minificada', '`', 'imgSrcForAnswer="images/answer.png"', CDN + 'images/answer.png', 'images/answer.png'],
    ['da raiz', '`', '"/images/dialer-button.png"', CDN + 'images/dialer-button.png', '/images/dialer-button.png'],
    ['HTML em template', '`', '`<img src="images/a.png">`', `<img src="${CDN}images/a.png">`, '<img src="images/a.png">'],
    ['HTML em aspas simples', "'", '\'<img src="images/a.svg" alt="">\'', `<img src="${CDN}images/a.svg" alt="">`, '<img src="images/a.svg" alt="">'],
    ['url() em template', '`', "`url('/images/gateways/${n.g}.png')`", `url('${CDN}images/gateways/zpro.png')`, "url('/images/gateways/zpro.png')"],
  ]
  for (const [nome, aspas, antes, comBase, semBase] of casos) {
    const { js, trocas } = imagensComBase(antes, aspas)
    check(`${nome}: aponta para o host`, trocas === 1 && vale(js, CDN) === comBase, vale(js, CDN))
    check(`${nome}: sem o endereço, fica como era`, vale(js) === semBase, vale(js))
    check(`${nome}: a conferência acusa a forma original e aceita a trocada`,
      imagensSoltas(antes).length === 1 && imagensSoltas(js).length === 0, imagensSoltas(js))
  }
}

console.log('\n▸ host/: nada depende mais do <base>')
{
  const arquivos = ['popup.js', ...readdirSync(join(HOST, 'js')).filter((f) => /^bravophone-.*\.js$/.test(f)).map((f) => 'js/' + f)]
  for (const rel of arquivos) {
    // Fora do bundle, o literal solto é argumento do getURL (o shim resolve);
    // o que não pode existir é HTML com caminho relativo.
    const js = readFileSync(join(HOST, rel), 'utf8')
    const soltas = rel === 'popup.js' ? imagensSoltas(js) : [...js.matchAll(/\ssrc="\/?images\/[^"]*/g)].map((m) => m[0])
    if (soltas.length || rel === 'popup.js' || rel === 'js/bravophone-contas.js') {
      check(`${rel}: nenhuma imagem solta`, soltas.length === 0, soltas.slice(0, 3).join(' | '))
    }
  }
  const popup = readFileSync(join(HOST, 'popup.js'), 'utf8')
  const pedidas = [...new Set([...popup.matchAll(/images\/[\w-]+\.(?:png|svg)/g)].map((m) => m[0]))]
  check('o bundle pede imagens', pedidas.length >= 12, pedidas.length)
  const faltam = pedidas.filter((p) => !existsSync(join(HOST, p)))
  check('e todas existem no pacote', faltam.length === 0, faltam.join(', '))
}

console.log('\n▸ srcdoc: informa o endereço antes de qualquer script do host')
{
  const doc = buildSrcdoc({ version: '1.2.3', parentOrigin: 'https://crm.x', base: CDN })
  const def = doc.indexOf('window.__bcvozBase = cfg.base')
  check('define window.__bcvozBase', def > 0 && doc.includes(`"base":"${CDN}"`))
  check('antes do primeiro <script src>', def > 0 && def < doc.indexOf('<script src='))
  check('sem base informado, é o CDN da versão',
    buildSrcdoc({ version: '1.2.3', parentOrigin: 'https://crm.x' }).includes('"base":"https://cdn.jsdelivr.net/npm/@bcvoz/webphone@1.2.3/host/"'))
}

console.log('\n▸ getURL do shim com o <base> recusado')
{
  const abrir = (extra) => {
    const loja = new Map()
    const win = {
      localStorage: { get length() { return loja.size }, key: () => null, getItem: () => null, setItem() {}, removeItem() {} },
      document: { baseURI: 'https://crm.x/atendimento?ticketId=1', hasFocus: () => true },
      location: { href: 'about:srcdoc' }, navigator: { language: 'pt-BR' }, console, URL, Promise, setTimeout, ...extra,
    }
    win.window = win; win.self = win
    vm.runInNewContext(readFileSync(join(HOST, 'shim/chrome-shim.js'), 'utf8'), win)
    return win.chrome.runtime
  }
  check('usa o endereço do SDK, não o da página', abrir({ __bcvozBase: CDN }).getURL('images/zpro-icone.svg') === CDN + 'images/zpro-icone.svg')
  check('a redução de ruído também', abrir({ __bcvozBase: CDN }).getURL('/js/noise/rnnoise.wasm') === CDN + 'js/noise/rnnoise.wasm')
  check('no hospedado segue o documento', abrir({}).getURL('images/a.png') === 'https://crm.x/images/a.png')
}

console.log(`\n${pass} passaram, ${fail} falharam`)
process.exit(fail ? 1 : 0)
