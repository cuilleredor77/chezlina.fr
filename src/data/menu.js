// La carte du site vient de menu.json, modifiable sans coder depuis chezlina.fr/admin/ (onglet « Carte du site »).
// Chaque publication depuis l'admin enregistre menu.json sur GitHub, ce qui relance la mise en ligne (environ 30 s).
// Un plat marqué « hidden » (retiré de la carte) n'apparaît nulle part sur le site.
// Un plat marqué « takeaway: false » reste sur la carte mais n'est pas proposé à la commande à emporter.
import data from './menu.json' with { type: 'json' }

const visible = (sections) => sections
  .map((section) => ({ ...section, items: section.items.filter((item) => !item.hidden) }))
  .filter((section) => section.items.length > 0)

export const formules = { ...data.formules, items: data.formules.items.filter((item) => !item.hidden) }
export const menuSections = visible(data.menuSections)
export const drinksSections = visible(data.drinksSections)
export const cocktailSections = visible(data.cocktailSections)
export const wineSections = visible(data.wineSections)
