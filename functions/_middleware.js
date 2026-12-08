import { getSession, login, loginPage, json, passwordConfigured, openCarteAccess } from './_crm/lib.js'

// Redirige les adresses secondaires vers le domaine principal (301),
// pour qu'une seule version du site soit indexée.
const CANONICAL_HOST = 'chezlina.fr'
const REDIRECT_HOSTS = new Set(['www.chezlina.fr', 'chezlina-fr.pages.dev'])

const isAdmin = (p) => p === '/admin' || p.startsWith('/admin/')
const isCrmApi = (p) => p === '/api/crm' || p.startsWith('/api/crm/')

// Connexion « carte seule » (lien d'accès) : uniquement l'éditeur de la carte et son API.
const CARTE_PAGES = new Set(['/admin/carte-site', '/admin/carte-site.html', '/admin/carte-site.js', '/admin/logo-chez-lina.png'])
const carteAllowed = (p) => CARTE_PAGES.has(p) || p === '/api/crm/carte' || p.startsWith('/api/crm/carte/') || p === '/api/crm/session' || p === '/api/crm/deconnexion'

// Page intermédiaire : le cookie (SameSite=Strict) n'est envoyé qu'à une navigation partie du site lui-même,
// pas à une redirection depuis WhatsApp ou un e-mail.
const enterPage = (cookie) => new Response(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta http-equiv="refresh" content="0;url=/admin/carte-site"><title>Chez Lina · Carte</title></head><body style="font-family:sans-serif;padding:24px"><p><a href="/admin/carte-site">Ouvrir la carte du site</a></p></body></html>`, {
  status: 200,
  headers: { 'content-type': 'text/html; charset=utf-8', 'set-cookie': cookie, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' },
})

export async function onRequest(context) {
  const { request, next, env } = context
  const url = new URL(request.url)
  if (REDIRECT_HOSTS.has(url.hostname)) {
    url.hostname = CANONICAL_HOST
    url.protocol = 'https:'
    url.port = ''
    return Response.redirect(url.toString(), 301)
  }
  const path = url.pathname
  if (!isAdmin(path) && !isCrmApi(path)) return next()
  let res
  try {
    res = await guard(context, url, path)
  } catch (e) {
    res = isCrmApi(path) ? json({ error: e.message }, 500) : loginPage('Service indisponible : ' + e.message, 500)
  }
  // Toutes les réponses de l'admin (connexion comprise) : jamais dans un cadre, jamais « devinées » par le navigateur.
  const out = new Response(res.body, res)
  out.headers.set('x-frame-options', 'DENY')
  out.headers.set('x-content-type-options', 'nosniff')
  out.headers.set('referrer-policy', 'same-origin')
  return out
}

// CRM (chezlina.fr/admin) : tout est fermé sans connexion, et jamais indexé.
async function guard({ request, next, env, data }, url, path) {
  // Écritures : seulement depuis le site lui-même.
  const origin = request.headers.get('origin')
  if (request.method !== 'GET' && request.method !== 'HEAD' && origin && origin !== url.origin) return json({ error: 'Origine refusée.' }, 403)

  if (path === '/admin/connexion') {
    if (!passwordConfigured(env)) return loginPage('Mot de passe pas encore configuré (variable ADMIN_PASSWORD sur Cloudflare).', 503)
    if (request.method === 'POST') {
      const form = await request.formData().catch(() => null)
      const result = await login(env, request, form?.get('password'))
      if (result.error) return loginPage(result.error, 401)
      return new Response(null, { status: 303, headers: { location: '/admin/', 'set-cookie': result.cookie, 'cache-control': 'no-store' } })
    }
    if ((await getSession(env, request))?.role === 'admin') return Response.redirect(url.origin + '/admin/', 303)
    return loginPage()
  }

  // Lien d'accès « carte seule » : chezlina.fr/admin/acces/<jeton>
  const access = path.match(/^\/admin\/acces\/([^/]*)$/)
  if (access) {
    if (request.method !== 'GET') return json({ error: 'Méthode refusée.' }, 405)
    const result = await openCarteAccess(env, request, access[1])
    if (result.error) return loginPage(result.error, 403)
    return enterPage(result.cookie)
  }

  const session = await getSession(env, request)
  if (!session) {
    if (isCrmApi(path)) return json({ error: 'Connexion requise.' }, 401)
    return Response.redirect(url.origin + '/admin/connexion', 303)
  }
  if (session.role === 'carte' && !carteAllowed(path)) {
    if (isCrmApi(path)) return json({ error: 'Accès réservé à la carte du site.' }, 403)
    return Response.redirect(url.origin + '/admin/carte-site', 303)
  }
  data.role = session.role
  // Les fichiers du CRM sont dans public/admin/ ; /admin sans barre finale casserait les liens relatifs.
  if (path === '/admin') return Response.redirect(url.origin + '/admin/', 301)

  const res = await next()
  const out = new Response(res.body, res)
  out.headers.set('x-robots-tag', 'noindex, nofollow')
  out.headers.set('cache-control', 'no-store')
  // Admin : pas d'affichage dans un cadre d'un autre site, pas de script ou de connexion vers l'extérieur.
  out.headers.set('content-security-policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
  return out
}
