// Carte utilisée par les devis du CRM (/admin) : générée à chaque mise en ligne depuis src/data/menu.json,
// pour que les devis suivent les prix publiés depuis l'onglet « Carte du site ». Les plats retirés (hidden) n'y sont pas.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const menu = JSON.parse(readFileSync(join(root, 'src', 'data', 'menu.json'), 'utf8'))
const shown = (items) => items.filter((i) => !i.hidden)

// « 10,50 € » → 10.5
const eur = (s) => (s ? Number(String(s).replace(/[^\d,.]/g, '').replace(',', '.')) : null)

const sections = []
const add = (title, items) => { if (items.length) sections.push({ title, items }) }

add('Formules', shown(menu.formules.items).flatMap((f) =>
  f.lines
    ? f.lines.map((l) => ({ name: `${f.name.replace(' *', '')} : ${l.label}`, price: eur(l.price) }))
    : [{ name: f.name, detail: [f.subtitle, f.description].filter(Boolean).join(' · '), price: eur(f.price) }],
))
for (const s of menu.menuSections) {
  add(s.title.replace(/^Les /, '').replace(/^./, (c) => c.toUpperCase()), shown(s.items).flatMap((i) =>
    i.priceOptions
      ? i.priceOptions.map((o) => ({ name: `${i.name} (${o.label})`, detail: i.description || '', price: eur(o.price) }))
      : [{ name: i.name, detail: i.description || '', price: eur(i.price) }],
  ))
}
for (const s of [...menu.drinksSections, ...menu.cocktailSections]) {
  add(s.title, shown(s.items).map((i) => ({ name: i.name, detail: i.tag || '', price: eur(i.price) })))
}
for (const s of menu.wineSections) {
  add(s.title, shown(s.items).flatMap((i) => [
    i.glass ? { name: `${i.name} (verre)`, price: eur(i.glass) } : null,
    i.bottle ? { name: `${i.name} (bouteille)`, price: eur(i.bottle), unit: 'bouteille' } : null,
  ].filter(Boolean)))
}

const out = `// Généré à la mise en ligne par scripts/carte-admin.js depuis src/data/menu.json. Ne pas modifier à la main.
window.CARTE = ${JSON.stringify(sections, null, 1)};
`
writeFileSync(join(root, 'dist', 'admin', 'carte.js'), out)
console.log(`admin/carte.js : ${sections.length} rubriques, ${sections.reduce((n, s) => n + s.items.length, 0)} articles.`)
