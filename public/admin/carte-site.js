// Éditeur de la carte du site (chezlina.fr/admin/carte-site).
// Lit et publie src/data/menu.json via /api/crm/carte (voir functions/_crm/carte.js).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  let C = null;          // carte en cours d'édition
  let saved = '';        // dernière version publiée (JSON)
  let sha = null;        // version GitHub de départ
  let tab = 'formules';
  let busy = false;
  const pending = {};    // photos choisies mais pas encore publiées : chemin → { content (base64), url (aperçu) }
  const previews = {};   // aperçus gardés après publication (le site met ~1 min à servir la nouvelle photo)
  const WITH_PHOTO = ['plat', 'cocktail'];

  // Rubriques affichées en onglets. kind : champs proposés pour chaque élément.
  const GROUPS = [
    { id: 'formules', label: 'Formules', list: () => [{ title: 'Formules', items: C.formules.items }], kind: 'formule' },
    { id: 'plats', label: 'Plats, entrées, desserts', short: 'Plats', list: () => C.menuSections, kind: 'plat' },
    { id: 'boissons', label: 'Boissons', list: () => C.drinksSections, kind: 'boisson' },
    { id: 'cocktails', label: 'Cocktails', list: () => C.cocktailSections, kind: 'cocktail' },
    { id: 'vins', label: 'Vins', list: () => C.wineSections, kind: 'vin' },
  ];

  // Prix : « 12 », « 12 € », « 10.5 », « 10,50 » → « 12 € », « 10,50 € ». Renvoie null si illisible.
  function toPrice(raw) {
    let v = String(raw || '').replace(/€/g, '').replace(/\s/g, '').replace('.', ',');
    if (!v) return '';
    if (!/^\d{1,4}(,\d{1,2})?$/.test(v)) return null;
    let [euros, cents] = v.split(',');
    euros = String(Number(euros));
    if (cents === undefined || /^0+$/.test(cents)) return euros + ' €';
    if (cents.length === 1) cents += '0';
    return euros + ',' + cents + ' €';
  }
  const showPrice = (p) => (p ? String(p).replace(/\s?€$/, '') : '');

  function message(kind, html) {
    $('msg').innerHTML = html ? '<div class="msg ' + kind + '">' + html + '</div>' : '';
    if (html) $('msg').scrollIntoView({ block: 'nearest' });
  }

  async function api(path, init) {
    const res = await fetch('/api/crm/carte' + path, { credentials: 'same-origin', ...init, headers: { 'content-type': 'application/json' } });
    if (res.status === 401) { location.href = '/admin/connexion'; throw new Error('Connexion requise.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erreur ' + res.status);
    return data;
  }

  const dirty = () => C && JSON.stringify(C) !== saved;
  function refreshBar() {
    const bad = document.querySelectorAll('input.bad').length;
    const d = dirty();
    $('state').textContent = bad ? bad + ' prix à corriger' : d ? 'Modifications non publiées' : 'Aucune modification';
    $('publish').disabled = busy || !d || bad > 0;
  }

  // ---------- Rendu ----------
  function field(label, path, value, opts = {}) {
    const tag = opts.area ? 'textarea' : 'input';
    const attrs = ' data-path="' + path + '"' + (opts.price ? ' data-price="1" inputmode="decimal"' : '') + (opts.ph ? ' placeholder="' + esc(opts.ph) + '"' : '');
    const inner = opts.area || opts.grow ? '<textarea rows="1"' + attrs + (opts.grow ? ' class="grow" enterkeyhint="done"' : '') + '>' + esc(value) + '</textarea>' : '<input' + attrs + ' value="' + esc(value) + '">';
    return '<label class="f' + (opts.wide ? ' wide' : '') + '"><span>' + label + '</span>' + inner + '</label>';
  }

  function itemHTML(g, si, ii, it, count) {
    const p = g.id + '.' + si + '.' + ii;
    const hasOpts = Array.isArray(it.priceOptions) || Array.isArray(it.lines);
    let f = '';
    if (g.kind === 'vin') {
      f = '<div class="fields wine">' + field('Nom du vin', p + '.name', it.name, { grow: 1 }) + field('Prix au verre', p + '.glass', showPrice(it.glass), { price: 1, ph: '—' }) + field('Prix bouteille', p + '.bottle', showPrice(it.bottle), { price: 1 }) + '</div>';
    } else {
      f = '<div class="fields">' + field(g.kind === 'boisson' ? 'Boisson' : 'Nom', p + '.name', it.name, { grow: 1 });
      f += hasOpts ? '<span></span>' : field('Prix', p + '.price', showPrice(it.price), { price: 1 });
      if (g.kind === 'formule') f += field('Sous-titre', p + '.subtitle', it.subtitle, { wide: 1 });
      if (g.kind === 'formule' || g.kind === 'plat') f += field('Description', p + '.description', it.description, { wide: 1, area: 1 });
      if (g.kind === 'cocktail') f += field('Accroche', p + '.tag', it.tag, { wide: 1 });
      if (g.kind === 'formule' && it.note !== undefined) f += field('Précision', p + '.note', it.note, { wide: 1 });
      f += '</div>';
    }
    if (hasOpts) {
      const key = it.priceOptions ? 'priceOptions' : 'lines';
      f += '<div class="opts"><span class="small muted">Plusieurs prix :</span>' + it[key].map((o, oi) =>
        '<div class="opt">' + field('Libellé', p + '.' + key + '.' + oi + '.label', o.label) + field('Prix', p + '.' + key + '.' + oi + '.price', showPrice(o.price), { price: 1 }) +
        '<button class="btn small danger" data-act="optdel" data-p="' + p + '" data-k="' + key + '" data-i="' + oi + '" ' + (it[key].length < 2 ? 'disabled' : '') + '>Retirer</button></div>').join('') +
        '<div><button class="btn small" data-act="optadd" data-p="' + p + '" data-k="' + key + '">+ Ajouter un prix</button></div></div>';
    }
    const name = it.name || 'cet élément';
    const side = '<div class="side">' +
      '<label class="sw">Sur la carte<input type="checkbox" data-act="toggle" data-p="' + p + '"' + (it.hidden ? '' : ' checked') + '></label>' +
      (g.kind === 'plat' ? '<label class="sw" title="Proposé dans la commande à emporter en ligne">À emporter<input type="checkbox" data-act="takeaway" data-p="' + p + '"' + (it.takeaway === false || it.hidden ? '' : ' checked') + (it.hidden ? ' disabled' : '') + '></label>' : '') +
      (WITH_PHOTO.includes(g.kind) ? photoHTML(p, it) : '') + '</div>';
    const actions = '<div class="actions">' +
      '<button class="btn move" title="Monter « ' + esc(name) + ' »" aria-label="Monter" data-act="up" data-p="' + p + '" ' + (ii === 0 ? 'disabled' : '') + '>↑</button>' +
      '<button class="btn move" title="Descendre « ' + esc(name) + ' »" aria-label="Descendre" data-act="down" data-p="' + p + '" ' + (ii === count - 1 ? 'disabled' : '') + '>↓</button>' +
      '<span class="badge">Masqué sur le site</span><span class="grow"></span>' +
      '<button class="btn small danger" data-act="del" data-p="' + p + '">Supprimer</button></div>';
    return '<div class="item' + (it.hidden ? ' off' : '') + '"><div>' + f + '</div>' + side + actions + '</div>';
  }

  function photoHTML(p, it) {
    const src = it.image ? (pending[it.image] || previews[it.image] || {}).url || it.image : '';
    return '<div class="photo">' + (src ? '<img src="' + esc(src) + '" alt="">' : '<span class="nophoto">Sans photo</span>') +
      '<div class="row"><label class="btn small">' + (src ? 'Changer la photo' : 'Ajouter une photo') + '<input type="file" accept="image/*" hidden data-photo="' + p + '"></label>' +
      (src ? '<button class="btn small danger" data-act="nophoto" data-p="' + p + '">Retirer la photo</button>' : '') + '</div></div>';
  }

  // Réduit la photo dans le navigateur : 1400 px de côté au plus, WebP (ou JPEG si le navigateur ne sait pas faire de WebP).
  async function shrink(file) {
    let img;
    try { img = await createImageBitmap(file); } catch {
      img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(file); });
    }
    const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const toBlob = (type) => new Promise((ok) => canvas.toBlob(ok, type, 0.82));
    let blob = await toBlob('image/webp');
    let ext = 'webp';
    if (!blob || blob.type !== 'image/webp') { blob = await toBlob('image/jpeg'); ext = 'jpg'; }
    const dataUrl = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); });
    return { ext, content: String(dataUrl).split(',')[1], url: URL.createObjectURL(blob), kb: Math.round(blob.size / 1024) };
  }
  function slug(name) {
    const s = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
    return s || 'plat';
  }
  async function choosePhoto(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const { item } = itemAt(input.dataset.photo);
    try {
      const out = await shrink(file);
      const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
      const path = '/images/carte/' + slug(item.name) + '-' + stamp + '.' + out.ext;
      pending[path] = { content: out.content, url: out.url };
      item.image = path;
      message('', '');
      render();
    } catch {
      message('err', 'Cette photo ne peut pas être lue. Essayez une photo au format JPEG ou PNG (sur iPhone : partager la photo puis « Enregistrer dans Fichiers » en JPEG).');
    }
  }

  const ADD_LABEL = { vin: 'un vin', boisson: 'une boisson', cocktail: 'un cocktail', formule: 'une formule', plat: 'un plat' };
  const countOf = (g) => g.list().reduce((n, s) => n + s.items.length, 0);
  function render() {
    $('tabs').innerHTML = GROUPS.map((g) => '<button class="tab' + (g.id === tab ? ' on' : '') + '" data-tab="' + g.id + '">' + (g.short ? '<span class="long">' + g.label + '</span><span class="short">' + g.short + '</span>' : g.label) + ' <span class="n">' + countOf(g) + '</span></button>').join('');
    const g = GROUPS.find((x) => x.id === tab);
    const sections = g.list();
    $('jump').innerHTML = sections.length > 1 ? sections.map((s, si) => '<a href="#sec-' + si + '" data-jump="' + si + '">' + esc(s.title) + '</a>').join('') : '';
    $('jump').hidden = sections.length < 2;
    $('editor').innerHTML = sections.map((s, si) =>
      '<div class="section" id="sec-' + si + '"><h2>' + esc(s.title) + ' <span class="n">' + s.items.length + '</span></h2>' +
      s.items.map((it, ii) => itemHTML(g, si, ii, it, s.items.length)).join('') +
      '<button class="btn addbtn" data-act="add" data-g="' + g.id + '" data-s="' + si + '">+ Ajouter ' + ADD_LABEL[g.kind] + ' dans « ' + esc(s.title) + ' »</button></div>').join('');
    document.querySelectorAll('[data-price]').forEach(checkPriceInput);
    document.querySelectorAll('textarea').forEach(fit);
    refreshBar();
  }
  function fit(t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; }
  window.addEventListener('resize', () => document.querySelectorAll('textarea').forEach(fit));
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('grow')) { e.preventDefault(); e.target.blur(); } });
  // Hauteur de l'en-tête (elle change sur téléphone) : la barre des rubriques se colle juste dessous.
  function setTop() { const top = document.querySelector('.top'); document.documentElement.style.setProperty('--top', (getComputedStyle(top).position === 'sticky' ? top.offsetHeight : 0) + 'px'); }
  window.addEventListener('resize', setTop); setTop();
  // « Comment faire » ouvert à la première visite seulement.
  try { if (!localStorage.getItem('carteAide')) { $('help').open = true; localStorage.setItem('carteAide', '1'); } } catch { /* navigation privée */ }

  // ---------- Accès aux données par chemin « groupe.rubrique.élément[.clé[.n.clé]] » ----------
  function itemAt(p) {
    const [gid, si, ii] = p.split('.');
    const s = GROUPS.find((x) => x.id === gid).list()[+si];
    return { section: s, index: +ii, item: s.items[+ii] };
  }
  function setPath(path, value) {
    const parts = path.split('.');
    const { item } = itemAt(parts.slice(0, 3).join('.'));
    let o = item;
    const rest = parts.slice(3);
    for (let i = 0; i < rest.length - 1; i++) o = o[rest[i]];
    const k = rest[rest.length - 1];
    if (value === '' && ['description', 'subtitle', 'note', 'tag', 'glass'].includes(k)) delete o[k];
    else o[k] = value;
  }
  function checkPriceInput(input) {
    const raw = input.value.trim();
    const optional = /\.glass$/.test(input.dataset.path);
    const v = toPrice(raw);
    input.classList.toggle('bad', v === null || (v === '' && !optional));
    return v;
  }

  // ---------- Événements ----------
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el.dataset || !el.dataset.path || !C) return;
    if (el.tagName === 'TEXTAREA') { if (el.classList.contains('grow') && /\n/.test(el.value)) el.value = el.value.replace(/\s*\n\s*/g, ' '); fit(el); }
    if (el.dataset.price) {
      const v = checkPriceInput(el);
      if (v !== null) setPath(el.dataset.path, v);
    } else {
      setPath(el.dataset.path, el.tagName === 'TEXTAREA' ? el.value : el.value);
    }
    refreshBar();
  });
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.photo) { choosePhoto(el); return; }
    if (el.dataset && el.dataset.price) { const v = checkPriceInput(el); if (v) el.value = showPrice(v); }
    if (el.dataset && el.dataset.path && !el.dataset.price && el.dataset.path.endsWith('.name')) {
      el.value = el.value.trim(); setPath(el.dataset.path, el.value); refreshBar();
    }
  });
  document.addEventListener('click', async (e) => {
    const j = e.target.closest('[data-jump]');
    if (j) { e.preventDefault(); $('sec-' + j.dataset.jump).scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    const b = e.target.closest('[data-tab],[data-act],#publish,[data-restore]');
    if (!b) return;
    if (b.dataset.tab) {
      tab = b.dataset.tab; render();
      // Si on était descendu dans la liste, on remonte au début de la nouvelle rubrique.
      const target = $('editor').getBoundingClientRect().top + window.scrollY - document.querySelector('.navbar').offsetHeight - parseInt(getComputedStyle(document.documentElement).getPropertyValue('--top') || 0) - 8;
      if (window.scrollY > target) window.scrollTo({ top: target });
      return;
    }
    if (b.id === 'publish') { publish(); return; }
    if (b.dataset.restore) { restore(b.dataset.restore, b.dataset.label); return; }
    const act = b.dataset.act;
    if (act === 'takeaway') {
      const { item } = itemAt(b.dataset.p);
      if (b.checked) delete item.takeaway; else item.takeaway = false;
      render(); return;
    }
    if (act === 'toggle') {
      const { item } = itemAt(b.dataset.p);
      if (b.checked) delete item.hidden; else item.hidden = true;
      render(); return;
    }
    e.preventDefault();
    if (act === 'add') {
      const g = GROUPS.find((x) => x.id === b.dataset.g);
      const s = g.list()[+b.dataset.s];
      s.items.push(g.kind === 'vin' ? { name: '', bottle: '' } : { name: '', price: '' });
      render();
      const inputs = $('editor').querySelectorAll('[data-path$=".name"]');
      const last = [...inputs].filter((i) => i.dataset.path.startsWith(g.id + '.' + b.dataset.s + '.')).pop();
      if (last) last.focus();
      return;
    }
    const { section, index, item } = itemAt(b.dataset.p);
    if (act === 'del') {
      if (!confirm('Supprimer « ' + (item.name || 'cet élément') + ' » de la carte ?\n\nPour un plat simplement épuisé, décochez plutôt « Sur la carte ».')) return;
      section.items.splice(index, 1);
    } else if (act === 'up' && index > 0) {
      section.items.splice(index - 1, 0, section.items.splice(index, 1)[0]);
    } else if (act === 'down' && index < section.items.length - 1) {
      section.items.splice(index + 1, 0, section.items.splice(index, 1)[0]);
    } else if (act === 'nophoto') {
      delete item.image;
    } else if (act === 'optadd') {
      item[b.dataset.k].push({ label: '', price: '' });
    } else if (act === 'optdel') {
      item[b.dataset.k].splice(+b.dataset.i, 1);
    }
    render();
  });
  window.addEventListener('beforeunload', (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- Vérification avant publication ----------
  function problems() {
    const out = [];
    const each = (items, where, kind) => items.forEach((it, i) => {
      const n = it.name ? '« ' + it.name + ' »' : where + ' n° ' + (i + 1);
      if (!it.name || !it.name.trim()) out.push(where + ' n° ' + (i + 1) + ' : nom manquant.');
      if (kind === 'vin') { if (!it.bottle && !it.glass) out.push(n + ' : prix manquant.'); return; }
      const opts = it.priceOptions || it.lines;
      if (opts) opts.forEach((o) => { if (!o.label || !o.price) out.push(n + ' : un des prix est incomplet.'); });
      else if (!it.price) out.push(n + ' : prix manquant.');
    });
    each(C.formules.items, 'Formules', 'formule');
    GROUPS.slice(1).forEach((g) => g.list().forEach((s) => each(s.items, s.title, g.kind)));
    return out;
  }

  async function publish() {
    if (busy || !dirty()) return;
    const list = problems();
    if (list.length) { message('err', '<b>À corriger avant de publier :</b><br>' + list.map(esc).join('<br>')); return; }
    if (!confirm('Publier ces modifications sur chezlina.fr ?\n\nLe site sera à jour dans environ 1 minute.')) return;
    busy = true; refreshBar(); $('publish').textContent = 'Publication…';
    try {
      const used = new Set();
      [C.formules.items, ...GROUPS.slice(1).flatMap((g) => g.list().map((s) => s.items))].forEach((items) => items.forEach((it) => it.image && used.add(it.image)));
      const photos = Object.keys(pending).filter((path) => used.has(path)).map((path) => ({ path: 'public' + path, content: pending[path].content }));
      const r = await api('', { method: 'PUT', body: JSON.stringify({ carte: C, sha, message: $('note').value, photos }) });
      sha = r.sha; saved = JSON.stringify(C); $('note').value = '';
      for (const path of Object.keys(pending)) { previews[path] = pending[path]; delete pending[path]; }
      message('ok', '<b>Carte publiée.</b> Le site sera à jour dans environ 1 minute : <a href="https://chezlina.fr/la-carte" target="_blank" rel="noopener">voir la carte en ligne</a>.');
      loadHistory();
    } catch (err) {
      message('err', esc(err.message));
    } finally {
      busy = false; $('publish').textContent = 'Publier sur le site'; refreshBar();
    }
  }

  // ---------- Historique ----------
  async function loadHistory() {
    try {
      const { versions } = await api('/historique');
      $('hist').innerHTML = versions.map((v, i) => '<li><span><b>' + new Date(v.date).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) + '</b> · ' + esc(v.message) + (i === 0 ? ' <span class="small muted">(en ligne)</span>' : '') + '</span>' +
        (i === 0 ? '' : '<button class="btn small" data-restore="' + v.ref + '" data-label="' + esc(new Date(v.date).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })) + '">Restaurer</button>') + '</li>').join('');
      $('histBox').hidden = false;
    } catch { /* l'historique est facultatif */ }
  }
  async function restore(ref, label) {
    if (dirty() && !confirm('Vos modifications non publiées seront perdues. Continuer ?')) return;
    try {
      const { carte } = await api('/version/' + ref);
      C = carte; render();
      message('info', 'Version du ' + esc(label) + ' chargée. Vérifiez-la, puis cliquez sur <b>Publier sur le site</b> pour la remettre en ligne.');
    } catch (err) { message('err', esc(err.message)); }
  }

  // ---------- Connexion : admin complet ou lien « carte seule » ----------
  async function call(method, path) {
    const res = await fetch('/api/crm' + path, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erreur ' + res.status);
    return data;
  }
  function showLink(link) {
    const date = link.created_at ? new Date(link.created_at).toLocaleDateString('fr-FR', { dateStyle: 'long' }) : '';
    $('linkBody').innerHTML = link.url
      ? '<p style="margin:0 0 8px">Lien actif depuis le ' + esc(date) + ' :</p>' +
        '<input id="linkUrl" readonly value="' + esc(link.url) + '" style="width:100%;margin-bottom:8px">' +
        '<button class="btn primary small" data-link="copy">Copier le lien</button> ' +
        '<button class="btn small" data-link="new">Créer un nouveau lien</button> ' +
        '<button class="btn small" data-link="off">Désactiver le lien</button>'
      : '<p style="margin:0 0 8px">Aucun lien actif.</p><button class="btn primary small" data-link="new">Créer le lien</button>';
    $('linkBox').hidden = false;
  }
  $('linkBody').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-link]');
    if (!b) return;
    const what = b.dataset.link;
    if (what === 'copy') {
      $('linkUrl').select();
      try { await navigator.clipboard.writeText($('linkUrl').value); b.textContent = 'Lien copié'; } catch { document.execCommand('copy'); b.textContent = 'Lien copié'; }
      return;
    }
    if (what === 'new' && $('linkUrl') && !confirm('L’ancien lien ne fonctionnera plus. Créer un nouveau lien ?')) return;
    if (what === 'off' && !confirm('Désactiver le lien ? Les personnes qui l’utilisent n’auront plus accès à la carte.')) return;
    try { showLink(await call(what === 'off' ? 'DELETE' : 'POST', '/lien-carte')); } catch (err) { message('err', esc(err.message)); }
  });
  $('logout').addEventListener('click', async (e) => {
    e.preventDefault();
    try { await call('POST', '/deconnexion'); } catch { /* déjà déconnecté */ }
    location.href = '/admin/connexion';
  });
  async function setupRole() {
    // Liens du CRM cachés par défaut : affichés seulement si la connexion admin est confirmée.
    let role = 'carte';
    try { role = (await call('GET', '/session')).role || 'admin'; } catch { /* reste caché */ }
    if (role !== 'carte') document.body.classList.add('admin');
    if (role === 'carte') {
      document.querySelectorAll('[data-admin],[data-admin-text]').forEach((a) => a.remove());
      $('brand').href = 'carte-site';
      $('brandSub').textContent = 'Carte du site';
      $('logout').remove();
      return;
    }
    try { showLink(await call('GET', '/lien-carte')); } catch { /* facultatif */ }
  }

  // ---------- Démarrage ----------
  setupRole();
  (async function start() {
    try {
      const r = await api('');
      C = r.carte; sha = r.sha; saved = JSON.stringify(C);
      render();
      loadHistory();
    } catch (err) {
      $('editor').innerHTML = '';
      message('err', esc(err.message));
    }
  })();
})();
