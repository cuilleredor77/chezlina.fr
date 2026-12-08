// Carte du site modifiable depuis l'admin, sans coder.
// La carte vit dans src/data/menu.json sur GitHub : publier = enregistrer ce fichier (un commit),
// ce qui relance la mise en ligne Cloudflare Pages (environ 30 s). L'historique GitHub sert de sauvegarde.
// Variables Cloudflare : GITHUB_TOKEN (jeton « fine-grained », droit Contents en écriture sur le dépôt),
// facultatives : GITHUB_REPO (par défaut cuilleredor77/chezlina.fr), GITHUB_BRANCH (par défaut main).
// Ce fichier n'exporte aucun onRequest : ce n'est pas une route.
import { json } from './lib.js'

const PATH = 'src/data/menu.json'
const SECTION_KEYS = ['menuSections', 'drinksSections', 'cocktailSections', 'wineSections']
const PRICE = /^\d{1,4}(,\d{1,2})? €$/
const MAX_TEXT = 400
// Photos envoyées depuis l'admin : déjà réduites dans le navigateur (≈ 200 Ko chacune).
const PHOTO_PATH = /^public\/images\/carte\/[a-z0-9-]{1,80}\.(webp|jpg)$/
const MAX_PHOTO_B64 = 2_000_000
const MAX_PHOTOS = 8
const MAX_BODY = 12_000_000

// Toutes les photos citées dans la carte (pour n'envoyer que celles réellement utilisées).
function usedImages(carte) {
  const set = new Set()
  const add = (items) => items.forEach((it) => it.image && set.add(it.image))
  add(carte.formules.items)
  for (const key of SECTION_KEYS) carte[key].forEach((s) => add(s.items))
  return set
}

const repo = (env) => env.GITHUB_REPO || 'cuilleredor77/chezlina.fr'
const branch = (env) => env.GITHUB_BRANCH || 'main'

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

async function gh(env, path, init = {}) {
  if (!env.GITHUB_TOKEN) throw fail('Publication pas encore configurée : il manque la variable GITHUB_TOKEN sur Cloudflare.', 503)
  const res = await fetch('https://api.github.com/repos/' + repo(env) + path, {
    ...init,
    headers: {
      authorization: 'Bearer ' + env.GITHUB_TOKEN,
      accept: 'application/vnd.github+json',
      'user-agent': 'chezlina-admin',
      'x-github-api-version': '2022-11-28',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  })
  const data = await res.json().catch(() => ({}))
  if (res.status === 409 || res.status === 422) throw fail('La carte a été modifiée entre-temps (autre appareil). Rechargez la page avant de publier.', 409)
  if (res.status === 401 || res.status === 403) throw fail('GitHub refuse l’accès : vérifiez le jeton GITHUB_TOKEN (droits ou date d’expiration).', 502)
  if (!res.ok) throw fail('GitHub indisponible (' + res.status + ').', 502)
  return data
}

const b64decode = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), (c) => c.charCodeAt(0)))

// Contrôle la carte reçue avant de l'enregistrer : structure attendue, prix au format « 12 € » ou « 10,50 € ».
function check(carte) {
  const text = (v, where, required = false) => {
    if (v === undefined || v === null || v === '') { if (required) throw fail(where + ' : champ obligatoire.'); return }
    if (typeof v !== 'string' || v.length > MAX_TEXT) throw fail(where + ' : texte invalide.')
  }
  const price = (v, where) => {
    if (v === undefined) return
    if (typeof v !== 'string' || !PRICE.test(v)) throw fail(where + ' : prix invalide (exemple : 12 € ou 10,50 €).')
  }
  const item = (it, where) => {
    if (!it || typeof it !== 'object') throw fail(where + ' : élément invalide.')
    text(it.name, where + ' · nom', true)
    for (const k of ['description', 'subtitle', 'note', 'tag', 'image']) text(it[k], where + ' · ' + k)
    for (const k of ['price', 'glass', 'bottle']) price(it[k], where + ' (' + it.name + ')')
    for (const opt of it.priceOptions || []) { text(opt.label, where + ' · option', true); price(opt.price, where + ' (' + it.name + ')') }
    for (const line of it.lines || []) { text(line.label, where + ' · ligne', true); price(line.price, where + ' (' + it.name + ')') }
    if (it.image && (!/^\/images\/[\w./-]+\.(webp|jpe?g|png)$/.test(it.image) || it.image.includes('..'))) throw fail(where + ' : photo invalide.')
  }
  if (!carte || typeof carte !== 'object' || !carte.formules || !Array.isArray(carte.formules.items)) throw fail('Carte invalide.')
  carte.formules.items.forEach((it, i) => item(it, 'Formules n° ' + (i + 1)))
  for (const key of SECTION_KEYS) {
    if (!Array.isArray(carte[key])) throw fail('Carte invalide (' + key + ').')
    for (const s of carte[key]) {
      text(s.title, 'Rubrique', true)
      if (!Array.isArray(s.items)) throw fail(s.title + ' : liste invalide.')
      s.items.forEach((it, i) => item(it, s.title + ' n° ' + (i + 1)))
    }
  }
  return carte
}

export async function carteRoute(request, env, parts) {
  const [, sub, ref] = parts
  const method = request.method

  // GET /api/crm/carte : carte actuelle + sha (pour éviter d'écraser une modification faite ailleurs)
  if (method === 'GET' && !sub) {
    const file = await gh(env, '/contents/' + PATH + '?ref=' + branch(env))
    return json({ carte: JSON.parse(b64decode(file.content)), sha: file.sha })
  }

  // PUT /api/crm/carte { carte, sha, message, photos: [{ path, content (base64) }] } : publie
  // La carte et ses nouvelles photos partent dans un seul commit (API Git de GitHub).
  if (method === 'PUT' && !sub) {
    const text = await request.text()
    if (text.length > MAX_BODY) throw fail('Photos trop lourdes : publiez-en moins à la fois.', 413)
    let payload
    try { payload = JSON.parse(text) } catch { throw fail('JSON invalide.') }
    const carte = check(payload.carte)
    if (typeof payload.sha !== 'string') throw fail('Version de départ manquante : rechargez la page.')
    const note = typeof payload.message === 'string' ? payload.message.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
    const used = usedImages(carte)
    const photos = (Array.isArray(payload.photos) ? payload.photos : []).filter((p) => p && used.has('/' + String(p.path).replace(/^public\//, '')))
    if (photos.length > MAX_PHOTOS) throw fail('Trop de photos d’un coup : ' + MAX_PHOTOS + ' au maximum par publication.')
    for (const p of photos) {
      if (!PHOTO_PATH.test(p.path)) throw fail('Nom de photo invalide.')
      if (typeof p.content !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(p.content) || p.content.length > MAX_PHOTO_B64) throw fail('Photo invalide ou trop lourde.')
      // Vraie image seulement : WebP (« RIFF....WEBP ») ou JPEG (FF D8 FF), pas un autre fichier renommé.
      const head = atob(p.content.slice(0, 24))
      const isWebp = head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP'
      const isJpeg = head.charCodeAt(0) === 0xff && head.charCodeAt(1) === 0xd8 && head.charCodeAt(2) === 0xff
      if (!(p.path.endsWith('.webp') ? isWebp : isJpeg)) throw fail('Ce fichier n’est pas une vraie photo (WebP ou JPEG).')
    }

    const ref = await gh(env, '/git/ref/heads/' + branch(env))
    const head = ref.object.sha
    const current = await gh(env, '/contents/' + PATH + '?ref=' + head)
    if (current.sha !== payload.sha) throw fail('La carte a été modifiée entre-temps (autre appareil). Rechargez la page avant de publier.', 409)
    const headCommit = await gh(env, '/git/commits/' + head)

    const entries = []
    for (const p of photos) {
      const blob = await gh(env, '/git/blobs', { method: 'POST', body: JSON.stringify({ content: p.content, encoding: 'base64' }) })
      entries.push({ path: p.path, mode: '100644', type: 'blob', sha: blob.sha })
    }
    entries.push({ path: PATH, mode: '100644', type: 'blob', content: JSON.stringify(carte, null, 2) + '\n' })
    const tree = await gh(env, '/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: headCommit.tree.sha, tree: entries }) })
    const commit = await gh(env, '/git/commits', {
      method: 'POST',
      body: JSON.stringify({
        message: 'Carte du site modifiée depuis l’admin' + (note ? ' : ' + note : '') + (photos.length ? ' (' + photos.length + ' photo' + (photos.length > 1 ? 's' : '') + ')' : ''),
        tree: tree.sha,
        parents: [head],
      }),
    })
    // Sans « force » : refusé (409/422) si quelqu'un a publié entre-temps.
    await gh(env, '/git/refs/heads/' + branch(env), { method: 'PATCH', body: JSON.stringify({ sha: commit.sha, force: false }) })
    const after = await gh(env, '/contents/' + PATH + '?ref=' + commit.sha)
    return json({ ok: true, sha: after.sha, commit: commit.sha, photos: photos.length })
  }

  // GET /api/crm/carte/historique : 15 dernières publications
  if (method === 'GET' && sub === 'historique') {
    const list = await gh(env, '/commits?path=' + PATH + '&sha=' + branch(env) + '&per_page=15')
    return json({ versions: list.map((c) => ({ ref: c.sha, date: c.commit.author.date, message: c.commit.message.split('\n')[0] })) })
  }

  // GET /api/crm/carte/version/:ref : une ancienne version (pour la restaurer)
  if (method === 'GET' && sub === 'version' && /^[0-9a-f]{7,40}$/.test(ref || '')) {
    const file = await gh(env, '/contents/' + PATH + '?ref=' + ref)
    return json({ carte: JSON.parse(b64decode(file.content)) })
  }

  return json({ error: 'Introuvable.' }, 404)
}
