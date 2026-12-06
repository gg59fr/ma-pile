import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import * as CONFIG from './config.js';
const { SUPABASE_URL, SUPABASE_ANON_KEY } = CONFIG;
const GOOGLE_BOOKS_KEY = CONFIG.GOOGLE_BOOKS_KEY || '';

(function(){
const TYPES = {
  livre:{label:'Livre',plural:'Livres',c:'var(--c-livre)',t:'var(--cover-light)',shape:'spine'},
  bd:{label:'BD',plural:'BD',c:'var(--c-bd)',t:'var(--cover-light)',shape:'spine'},
  jeu:{label:'Jeu',plural:'Jeux',c:'var(--c-jeu)',t:'var(--cover-dark)',shape:'box'},
  lego:{label:'Lego',plural:'Lego',c:'var(--c-lego)',t:'var(--cover-light)',shape:'box'},
  objet:{label:'Objet',plural:'Objets',c:'var(--c-objet)',t:'var(--cover-light)',shape:'box'}
};
// Searching your own lists ignores case, accents and punctuation ("bohe" finds "Bohème", "oeuvre" finds "Œuvre"),
// and every word typed must appear somewhere, in any order ("rail aventuriers").
const fold = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/œ/gi, 'oe').replace(/æ/gi, 'ae').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function matchesSearch(i, q){
  const words = fold(q).split(' ').filter(Boolean); if (!words.length) return true;
  const x = i.extra || {};
  const hay = fold([i.title, i.creator, i.detail, i.note, i.publisher, x.set, x.publisher, x.site].join(' '));
  return words.every(w => hay.includes(w));
}
const STATUS = {pile:'À acheter',cadeau:'Liste cadeaux',collection:'Ma collection',parti:'Plus à moi',termine:'Terminé',telecharge:'Téléchargé',achete:'Acheté',abandonne:'Abandonné'};
const SHELVES = ['termine','telecharge','abandonne'];
const COND = {boite:'En boîte', construit:'Construit', demonte:'Démonté'};
const FORMAT = {papier:'Papier', numerique:'Numérique'};
const DETAIL_LABEL = {livre:['Tome, série','Tome 2, Folio…'], bd:['Tome, série','Tome 1…'], lego:['N° de set','21335'], jeu:['Édition, extension','2e édition…'], objet:['Modèle','Taille, couleur…']};
const ICON = {
  cadeau:'<rect x="3" y="8" width="18" height="4"/><path d="M5 12v8h14v-8M12 8v12M12 8c-1-3-5-4-5-1.5S10 8 12 8zm0 0c1-3 5-4 5-1.5S14 8 12 8z"/>',
  termine:'<path d="m5 12 5 5 9-10"/>',
  telecharge:'<path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/>',
  achete:'<path d="M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2"/>',
  abandonne:'<path d="M6 6l12 12M18 6 6 18"/>',
  pile:'<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  collection:'<rect x="3" y="11" width="18" height="9" rx="1.5"/><rect x="6" y="7" width="4" height="4" rx="1"/><rect x="14" y="7" width="4" height="4" rx="1"/>',
  parti:'<path d="M14 5h5v5M19 5l-8 8M10 5H5v14h14v-5"/>'
};
const ICOLOR = {termine:'var(--ok)',telecharge:'var(--c-livre)',achete:'var(--c-objet)',abandonne:'var(--accent)',cadeau:'currentColor',pile:'var(--accent)',collection:'var(--c-lego)',parti:'currentColor'};
const svg = (k,size=24,color='currentColor') => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hash = s => { let h = 7; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
const titleOf = it => (it.title || '').trim() || (it.owned ? 'Nouvelle fiche' : 'Nouvelle envie');
const ago = ms => { if (!ms) return ''; const d = Math.floor((Date.now() - ms) / 864e5);
  if (d < 1) return 'Ajouté aujourd’hui'; if (d < 7) return `Ajouté il y a ${d} j`;
  if (d < 60) return `Ajouté il y a ${Math.floor(d / 7)} sem.`; return `Ajouté il y a ${Math.floor(d / 30)} mois`; };

// Small display preferences kept on this phone only (list or grid, sort order).
const pref = (k, d) => { try { return localStorage.getItem('mapile-' + k) || d; } catch (e) { return d; } };
const setPref = (k, v) => { try { localStorage.setItem('mapile-' + k, v); } catch (e) {} };
const state = { items: [], giftOpen: new Set(), colView: pref('colView', 'grid'), colSort: pref('colSort', 'recent'), ready: false, view: 'collection', filter: 'all', q: '', shelf: 'termine', colFilter: 'all', cq: '', envTab: 'buy', addTo: 'collection',
  openId: null, identifying: new Set(), idNote: {}, previews: {}, coverBusy: new Set(), coverTried: {}, camTarget: null, delArmed: false, accountOpen: false, catalogOpen: false };
let store = null, sb = null, user = null;
const pendingNew = new Map();
function createItem(it){ pendingNew.set(it.id, it); state.items.push(it); put(it.id, it); }

/* ---------- storage ---------- */
/* Supabase holds the records; this phone keeps a copy so the app opens offline. */
const CACHE_KEY = 'mapile-cache-v1';
const BUCKET = 'photos';
const readCache = () => { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '[]'); } catch (e) { return []; } };
const writeCache = items => { try { localStorage.setItem(CACHE_KEY, JSON.stringify(items)); } catch (e) {} };
const toRow = (id, d, uid) => ({
  id, user_id: uid, type: d.type || 'livre', status: d.status || 'pile',
  title: d.title || '', creator: d.creator || '', detail: d.detail || '', note: d.note || '',
  photo: d.photo || null, source: d.source || null, cover_from: d.coverFrom || null, isbn: d.isbn || null,
  pages: d.pages || null, pub_year: d.pubYear || null, publisher: d.publisher || null, genre: d.genre || null, meta_checked: d.metaChecked || null,
  owned: !!d.owned, owned_at: d.ownedAt ? Math.round(d.ownedAt) : null, format: d.format || null, cond: d.cond || null,
  plays: Math.max(0, d.plays | 0), extra: d.extra && typeof d.extra === 'object' ? d.extra : {}, price: d.price == null || d.price === '' ? null : Number(d.price),
  created_at: Math.round(d.createdAt || Date.now()), updated_at: Math.round(d.updatedAt || Date.now()),
  done_at: d.doneAt ? Math.round(d.doneAt) : null });
const fromRow = r => ({
  id: r.id, type: r.type, status: r.status, title: r.title, creator: r.creator, detail: r.detail, note: r.note,
  photo: r.photo, source: r.source, coverFrom: r.cover_from, isbn: r.isbn || null,
  pages: r.pages || null, pubYear: r.pub_year || null, publisher: r.publisher || null, genre: r.genre || null, metaChecked: r.meta_checked ? Number(r.meta_checked) : null,
  owned: !!r.owned, ownedAt: r.owned_at ? Number(r.owned_at) : null, format: r.format || null, cond: r.cond || null, plays: r.plays | 0, extra: r.extra || {}, price: r.price == null ? null : Number(r.price),
  createdAt: Number(r.created_at), updatedAt: Number(r.updated_at), doneAt: r.done_at == null ? null : Number(r.done_at) });
const photoPath = url => { const m = String(url || '').match(/\/storage\/v1\/object\/public\/photos\/(.+)$/); return m ? decodeURIComponent(m[1]) : null; };

function supabaseStore(client, uid){
  let items = readCache(), subs = [];
  const emit = () => { writeCache(items); subs.forEach(f => f(items.slice())); };
  const upsertLocal = it => { const i = items.findIndex(x => x.id === it.id); if (i < 0) items.push(it); else items[i] = it; };
  async function load(){
    const all = []; let from = 0;
    for (;;) {
      const { data, error } = await client.from('items').select('*').order('created_at').range(from, from + 999);
      if (error) throw error;
      all.push(...data); if (data.length < 1000) break; from += 1000;
    }
    items = all.map(fromRow); banner(''); emit();
  }
  return {
    reload: () => load(),
    newId: () => crypto.randomUUID(),
    subscribe(f){
      subs.push(f);
      if (items.length) f(items.slice());
      load().catch(() => { banner('Hors connexion : tu vois la dernière version enregistrée sur ce téléphone.'); f(items.slice()); });
      client.channel('items-sync')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, p => {
          if (p.eventType === 'DELETE') items = items.filter(x => x.id !== p.old.id);
          else upsertLocal(fromRow(p.new));
          emit();
        })
        .subscribe();
      document.addEventListener('visibilitychange', () => { if (!document.hidden) load().catch(() => {}); });
      window.addEventListener('online', () => load().catch(() => {}));
    },
    async put(id, data){
      const { error } = await client.from('items').upsert(toRow(id, data, uid));
      if (error) throw error;
      upsertLocal(fromRow(toRow(id, data, uid))); emit();
    },
    async remove(id, photo){
      const { error } = await client.from('items').delete().eq('id', id);
      if (error) throw error;
      items = items.filter(x => x.id !== id); emit();
      this.removePhoto(photo);
    },
    async uploadPhoto(blob){
      const path = `${uid}/${crypto.randomUUID()}.jpg`;
      const { error } = await client.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
      if (error) throw error;
      return client.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    },
    removePhoto(url){ const p = photoPath(url); if (p) client.storage.from(BUCKET).remove([p]).catch(() => {}); }
  };
}
async function put(id, data){
  try { await store.put(id, data); }
  catch (e) {
    if (!navigator.onLine) toast('Pas de connexion : la modification n’a pas été enregistrée.');
    else toast('Enregistrement impossible pour le moment. Réessaie.');
  }
}
function banner(msg){ const b = $('banner'); b.textContent = msg; b.hidden = !msg; }

/* ---------- covers ---------- */
function coverHTML(it, small){
  const T = TYPES[it.type] || TYPES.livre;
  const style = `--c:${T.c};--t:${T.t}`;
  const src = it.photo || state.previews[it.id];
  // Book covers fill the card; Lego boxes, game boxes and objects are shown whole (they are wide or square).
  if (src) return `<span class="cover photo${isBook(it) ? '' : ' fit'}" style="${style}"><img src="${esc(src)}" alt="" loading="lazy"><span class="tag">${T.label}</span></span>`;
  return `<span class="cover m-${esc(it.type)}" style="${style}"><span class="tag">${T.label}${it.detail ? ' · ' + esc(it.detail) : ''}</span>${small ? '' : `<span class="ttl">${esc(titleOf(it))}</span>`}</span>`;
}

/* ---------- views ---------- */
const VIEW_ALIAS = { pile: ['envies', 'buy'], cadeaux: ['envies', 'gifts'], etageres: ['lectures'] };
function setView(v){
  if (VIEW_ALIAS[v]) { const [to, tab] = VIEW_ALIAS[v]; if (tab) setEnvTab(tab, true); v = to; }
  if (!['collection','envies','lectures','stats'].includes(v)) v = 'collection';
  state.view = v;
  document.querySelectorAll('section[data-view]').forEach(s => s.hidden = s.dataset.view !== v);
  document.querySelectorAll('.tab').forEach(t => { if (t.dataset.go === v) t.setAttribute('aria-current','page'); else t.removeAttribute('aria-current'); });
  if (location.hash.slice(1) !== v) { try { history.replaceState(null, '', '#' + v); } catch (e) {} }
  window.scrollTo(0, 0);
}

function setEnvTab(tab, quiet){
  state.envTab = tab === 'gifts' ? 'gifts' : 'buy';
  $('envBuy').hidden = state.envTab !== 'buy'; $('envGifts').hidden = state.envTab !== 'gifts';
  $('envTabBuy').setAttribute('aria-selected', String(state.envTab === 'buy'));
  $('envTabGifts').setAttribute('aria-selected', String(state.envTab === 'gifts'));
}

/* Collection: everything owned. Badge = where it stands (built, games played, read…). */
const fmtN = n => Math.round(n).toLocaleString('fr-FR');
function badgeOf(it){
  if (it.status === 'parti') return 'Plus à moi';
  const bits = [];
  if (it.type === 'lego') { if (it.cond) bits.push(COND[it.cond]); if (it.extra && it.extra.pieces) bits.push(`${fmtN(it.extra.pieces)} pièces`); }
  else if (it.type === 'jeu') bits.push(it.plays ? `${it.plays} partie${it.plays > 1 ? 's' : ''}` : 'Jamais joué');
  else if (isBook(it)) {
    bits.push(it.status === 'termine' ? 'Lu' : it.status === 'abandonne' ? 'Abandonné' : 'À lire');
    if (it.format === 'numerique') bits.push('Numérique'); else if (it.pages) bits.push(`${it.pages} p.`);
  }
  return bits.join(' · ');
}
function renderCollection(){
  const owned = state.items.filter(i => i.owned), gone = state.items.filter(i => !i.owned && i.status === 'parti');
  const n = k => owned.filter(i => i.type === k).length;
  const pieces = owned.filter(i => i.type === 'lego').reduce((t, i) => t + ((i.extra && i.extra.pieces) || 0), 0);
  const parts = [n('lego') && `${n('lego')} Lego${pieces ? ` · ${fmtN(pieces)} pièces` : ''}`, n('jeu') && `${n('jeu')} jeu${n('jeu') > 1 ? 'x' : ''}`,
    (n('livre') + n('bd')) && `${n('livre') + n('bd')} livre${n('livre') + n('bd') > 1 ? 's' : ''} et BD`, n('objet') && `${n('objet')} objet${n('objet') > 1 ? 's' : ''}`].filter(Boolean);
  // One strong line: how much you own, and the Lego pieces (the filters below already count each type).
  $('colSub').textContent = !state.ready ? 'Chargement…' : owned.length ? `${fmtN(owned.length)} dans ta collection${pieces ? ` · ${fmtN(pieces)} pièces Lego` : ''}` : 'Rien pour l’instant';
  if (state.colFilter === 'parti' && !gone.length) state.colFilter = 'all';
  if (!['all', 'parti'].includes(state.colFilter) && !n(state.colFilter)) state.colFilter = 'all';
  const chips = [['all', 'Tout', owned.length], ...['lego', 'jeu', 'livre', 'bd', 'objet'].map(k => [k, TYPES[k].plural, n(k)])];
  if (gone.length) chips.push(['parti', 'Plus à moi', gone.length]);
  // Types you have none of are not offered as filters (the active one stays, so you can leave it).
  $('colChips').innerHTML = chips.filter(([k, , c]) => k === 'all' || c > 0 || state.colFilter === k).map(([k, l, c]) => `<button type="button" class="chip" data-cfilter="${k}" aria-pressed="${state.colFilter === k}">${l} ${c}</button>`).join('');
  const q = state.cq;
  const base = state.colFilter === 'parti' ? gone : owned.filter(i => state.colFilter === 'all' || i.type === state.colFilter);
  const az = (a, b) => fold(titleOf(a)).localeCompare(fold(titleOf(b)), 'fr');
  const SORTS = {
    recent: (a, b) => (b.ownedAt || b.createdAt || 0) - (a.ownedAt || a.createdAt || 0),
    az,
    plays: (a, b) => (b.type === 'jeu') - (a.type === 'jeu') || (b.plays || 0) - (a.plays || 0) || az(a, b),
    pieces: (a, b) => (b.type === 'lego') - (a.type === 'lego') || ((b.extra || {}).pieces || 0) - ((a.extra || {}).pieces || 0) || az(a, b),
  };
  const list = base.filter(i => matchesSearch(i, q)).sort(SORTS[state.colSort] || SORTS.recent);
  $('colSort').value = state.colSort;
  document.querySelectorAll('[data-cview]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.cview === state.colView)));
  const grid = $('colGrid');
  grid.className = state.colView === 'list' ? 'clist' : 'grid';
  if (!state.ready) { grid.innerHTML = ''; return; }
  if (!list.length) {
    grid.innerHTML = owned.length
      ? `<div class="empty" style="grid-column:1/-1"><strong>Rien ne correspond</strong>Essaie un autre filtre ou un autre mot.</div>`
      : `<div class="empty" style="grid-column:1/-1"><strong>Ta collection est vide</strong>Ajoute tes Lego, tes jeux, tes livres ou tes objets avec le bouton +. Une envie achetée ou reçue arrive aussi ici avec « Je l’ai ».<button type="button" class="btn sun" data-act="photo"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Ajouter à ma collection</button></div>`;
    return;
  }
  const sub = it => state.identifying.has(it.id) ? '<span class="busy"><span class="spin"></span>Envoi de la photo…</span>' : state.coverBusy.has(it.id) ? '<span class="busy"><span class="spin"></span>Recherche en ligne…</span>' : esc(it.creator || (it.type === 'lego' && it.detail ? 'Set ' + it.detail : it.type === 'jeu' && it.extra && it.extra.players ? `${it.extra.players} joueurs` : ''));
  // Compact list: about ten entries per screen, for big collections.
  if (state.colView === 'list') {
    grid.innerHTML = list.map(it => { const T = TYPES[it.type] || TYPES.livre, src = it.photo || state.previews[it.id];
      // Lego: the state as badge, the pieces in the grey line, so nothing gets cut.
      const pcs = it.type === 'lego' && it.extra && it.extra.pieces ? `${fmtN(it.extra.pieces)} pièces` : '';
      const b = it.type === 'lego' && it.status !== 'parti' ? (it.cond ? COND[it.cond] : '') : badgeOf(it);
      return `<button type="button" class="crow" data-open="${esc(it.id)}">
        <span class="mini m-${esc(it.type)}${src && !isBook(it) ? ' fit' : ''}" style="--c:${T.c}">${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : ''}</span>
        <span class="meta"><span class="t">${esc(titleOf(it))}</span><span class="w">${T.label}${sub(it) ? ' · ' + sub(it) : ''}${pcs ? ' · ' + pcs : ''}</span></span>
        ${b ? `<span class="badge${it.type === 'lego' && it.cond === 'boite' ? ' hot' : it.type === 'jeu' && !it.plays && it.status !== 'parti' ? ' quiet' : ''}">${esc(b)}</span>` : ''}</button>`; }).join('');
    return;
  }
  grid.innerHTML = list.map(it => { const b = badgeOf(it); return `<button type="button" class="card" data-open="${esc(it.id)}">
      ${coverHTML(it)}
      <span class="meta"><span class="t">${esc(titleOf(it))}</span>
      <span class="w">${sub(it)}</span></span>
      ${b ? `<span class="badge${it.type === 'lego' && it.cond === 'boite' ? ' hot' : it.type === 'jeu' && !it.plays && it.status !== 'parti' ? ' quiet' : ''}">${esc(b)}</span>` : ''}
    </button>`; }).join('');
}

function renderPile(){
  const pile = state.items.filter(i => i.status === 'pile' && !i.owned);
  const gifts = state.items.filter(i => i.status === 'cadeau' && !i.owned).length;
  $('pileSub').textContent = !state.ready ? 'Chargement…' :
    `${pile.length} à acheter · ${gifts} dans la liste cadeaux`;
  const counts = {all: pile.length}; for (const k in TYPES) counts[k] = pile.filter(i => i.type === k).length;
  if (state.filter !== 'all' && !counts[state.filter]) state.filter = 'all';
  $('chips').innerHTML = [['all','Tout'], ...Object.keys(TYPES).map(k => [k, TYPES[k].plural])].filter(([k]) => k === 'all' || counts[k] > 0)
    .map(([k, l]) => `<button type="button" class="chip" data-filter="${k}" aria-pressed="${state.filter === k}">${l} ${counts[k]}</button>`).join('');
  const q = state.q;
  const list = pile.filter(i => (state.filter === 'all' || i.type === state.filter) && matchesSearch(i, q))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const grid = $('pileGrid');
  if (!state.ready) { grid.innerHTML = ''; return; }
  if (!list.length) {
    grid.innerHTML = pile.length
      ? `<div class="empty" style="grid-column:1/-1"><strong>Rien ne correspond</strong>Essaie un autre filtre ou un autre mot.</div>`
      : `<div class="empty" style="grid-column:1/-1"><strong>Aucune envie pour l’instant</strong>Prends en photo une couverture, une boîte de jeu ou un objet, ou note une idée sans photo : la fiche arrive ici.<button type="button" class="btn sun" data-act="photo">${'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>'}Ajouter une envie</button></div>`;
    return;
  }
  grid.innerHTML = list.map(it => `<button type="button" class="card" data-open="${esc(it.id)}">
      ${coverHTML(it)}
      <span class="meta"><span class="t">${esc(titleOf(it))}</span>
      <span class="w">${state.identifying.has(it.id) ? '<span class="busy"><span class="spin"></span>Envoi de la photo…</span>' : state.coverBusy.has(it.id) ? '<span class="busy"><span class="spin"></span>Recherche de couverture…</span>' : esc(it.creator || ago(it.createdAt))}</span></span>
    </button>`).join('');
}

function giftLines(){
  return state.items.filter(i => i.status === 'cadeau' && !i.owned).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}
function renderGifts(){
  const g = giftLines();
  $('giftCount').textContent = `${g.length} envie${g.length > 1 ? 's' : ''}`;
  $('copyGifts').disabled = !g.length;
  $('giftList').innerHTML = !state.ready ? '' : g.length ? g.map(it => {
      const open = state.giftOpen.has(it.id), did = 'gd-' + esc(it.id);
      return `<li class="pub-item g-item${open ? ' open' : ''}"><div class="pub-row">
      <button type="button" class="pub-tog" data-gtog="${esc(it.id)}" aria-expanded="${open}" aria-controls="${did}">
        <span class="mini m-${esc(it.type)}" style="--c:${TYPES[it.type]?.c || TYPES.livre.c}">${it.photo ? `<img src="${esc(it.photo)}" alt="">` : ''}</span>
        <span class="meta"><span class="t">${esc(titleOf(it))}${it.detail ? ', ' + esc(it.detail) : ''}</span>
        <span class="w">${TYPES[it.type]?.label || ''}${it.creator ? ' · ' + esc(it.creator) : ''}${it.price ? ' · ' + euros(it.price) : ''}${(it.note || '').trim() ? ' · un mot' : ''}${it.extra && it.extra.url ? ' · lien' : ''}</span></span>
        <svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></div>
      <div class="drawer" id="${did}"${open ? '' : ' hidden'}>${open ? giftDrawer(it) : ''}</div></li>`; }).join('')
    : `<li class="empty"><strong>Liste vide</strong>Depuis la fiche d’une envie, choisis « Mettre dans ma liste cadeaux ».</li>`;
}
// Drawer of a gift row: what your guests see on the shared list (note, price, facts, link), plus the full sheet.
function giftDrawer(it){
  const x = it.extra || {};
  const facts = [x.players && `${esc(x.players)} joueurs`, x.time && `${esc(x.time)} min`, x.age && `dès ${+x.age} ans`,
    x.pieces && `${Number(x.pieces).toLocaleString('fr-FR')} pièces`, x.set && `set ${esc(String(x.set).replace(/-1$/, ''))}`,
    it.pages && `${it.pages} pages`, x.publisher && `éd. ${esc(x.publisher)}`, it.pubYear && it.pubYear].filter(Boolean);
  const link = /^https?:\/\//.test(x.url || '') ? x.url : '';
  const pic = (it.coverFrom === 'bgg' && x.bigImg) || it.photo;
  return `${pic ? `<img class="big" src="${esc(pic)}" alt="" loading="lazy">` : ''}
    ${(it.note || '').trim() ? `<p class="d-note"><span class="d-lbl">Ton mot (visible par tes proches)</span>${esc(it.note.trim())}</p>` : `<p class="sub">Pas de mot pour tes proches : ajoute-le dans la Note de la fiche.</p>`}
    ${it.price || facts.length ? `<p class="d-facts">${it.price ? `<strong>Environ ${euros(it.price)}</strong>` : ''}${facts.map(f => `<span>${f}</span>`).join('')}</p>` : ''}
    <div class="d-btns">${link ? `<a class="btn d-link" href="${esc(link)}" target="_blank" rel="noopener">Voir le produit${x.site ? ' sur ' + esc(x.site) : ''}</a>` : ''}
      <button type="button" class="btn d-open" data-open="${esc(it.id)}">Modifier la fiche</button></div>`;
}
function giftText(){
  return 'Ma liste cadeaux\n' + giftLines().map(it => `• ${titleOf(it)}${it.detail ? ', ' + it.detail : ''} (${TYPES[it.type]?.label || ''}${it.creator ? ', ' + it.creator : ''})${it.extra && it.extra.url ? '\n  ' + it.extra.url : ''}`).join('\n');
}

function renderShelf(){
  const counts = {}; SHELVES.forEach(s => counts[s] = state.items.filter(i => i.status === s).length);
  $('shelfTabs').innerHTML = SHELVES.map(s => `<button type="button" role="tab" data-shelf="${s}" aria-selected="${state.shelf === s}">${STATUS[s]} · ${counts[s]}</button>`).join('');
  const doneAt = i => i.doneAt || i.updatedAt || 0;
  const list = state.items.filter(i => i.status === state.shelf).sort((a, b) => doneAt(a) - doneAt(b));
  const shelf = $('shelf');
  if (!list.length) { shelf.innerHTML = `<p class="shelf-empty">${state.ready ? 'Rien sur cette étagère pour l’instant.' : 'Chargement…'}</p>`; $('shelfStat').hidden = true; return; }
  // One shelf per year, most recent year first; on each shelf, books in the order they were read.
  const spine = it => {
    const T = TYPES[it.type] || TYPES.livre, h = hash(it.id), style = `--c:${T.c};--t:${T.t}`, t = titleOf(it);
    if (T.shape === 'spine') return `<span class="slot"><button type="button" class="spine m-${esc(it.type)}" data-open="${esc(it.id)}" title="${esc(t)}" style="${style};width:${t.length > 16 ? 40 + h % 8 : 30 + h % 12}px;height:${Math.min(150, 112 + h % 24 + Math.max(0, t.length - 14) * 2)}px">${esc(t)}</button></span>`;
    return `<span class="slot"><button type="button" class="box m-${esc(it.type)}" data-open="${esc(it.id)}" style="${style};width:${88 + h % 28}px;height:${64 + h % 44}px"><span class="tag">${T.label}</span>${esc(t)}</button></span>`;
  };
  const years = new Map();
  for (const it of list) { const y = doneAt(it) ? new Date(doneAt(it)).getFullYear() : 0; if (!years.has(y)) years.set(y, []); years.get(y).push(it); }
  shelf.innerHTML = [...years.keys()].sort((a, b) => b - a).map(y => {
    const items = years.get(y);
    const by = Object.keys(TYPES).map(k => [k, items.filter(i => i.type === k).length]).filter(x => x[1]).map(([k, n]) => `${n} ${n > 1 ? TYPES[k].plural.toLowerCase() : TYPES[k].label.toLowerCase()}`);
    return `<h2 class="shelf-year">${y || 'Sans date'}<span>${esc(by.join(', '))}</span></h2><div class="shelf">${items.map(spine).join('')}</div>`;
  }).join('');
  $('shelfStat').hidden = true;
}

/* ---------- fiche (sheet) ---------- */
// What the sheet shows at a glance, as pills: the useful facts of each kind of thing.
function factsOf(it){
  const x = it.extra || {}, f = [];
  if (it.type === 'lego') { if (x.pieces) f.push(`${fmtN(x.pieces)} pièces`); if (legoNum(it)) f.push(`Set ${esc(legoNum(it))}`); if (x.theme) f.push(esc(x.theme)); if (x.year || it.pubYear) f.push(x.year || it.pubYear); }
  else if (it.type === 'jeu') { if (x.players) f.push(`${esc(x.players)} joueurs`); if (x.time) f.push(`${esc(x.time)} min`); if (x.age) f.push(`dès ${+x.age} ans`); if (x.publisher) f.push(`éd. ${esc(x.publisher)}`); if (it.pubYear) f.push(it.pubYear); }
  else if (isBook(it)) { if (it.pages) f.push(`${it.pages} pages`); if (it.genre && GENRES[it.genre]) f.push(GENRES[it.genre]); if (it.pubYear) f.push(`paru en ${it.pubYear}`); if (it.publisher) f.push(esc(it.publisher)); if (it.detail) f.push(esc(it.detail)); }
  else if (it.detail) f.push(esc(it.detail));
  return f;
}
const MOIS_L = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
// The rest of the card in reading mode: date read, price, note and link. Editing is behind "Modifier la fiche".
function viewOf(it){
  const out = [], x = it.extra || {};
  if (SHELVES.includes(it.status) && it.doneAt) {
    const d = new Date(it.doneAt), verb = { termine: 'Lu', telecharge: 'Téléchargé', abandonne: 'Abandonné' }[it.status];
    out.push(`<p class="v-line"><span class="v-lbl">${verb}</span>le ${d.getDate()} ${MOIS_L[d.getMonth()]} ${d.getFullYear()}</p>`);
  }
  if (it.price != null) out.push(`<p class="v-line"><span class="v-lbl">${it.owned ? 'Prix payé' : 'Prix'}</span>${euros(it.price)}</p>`);
  if ((it.note || '').trim()) out.push(`<p class="d-note"><span class="d-lbl">${it.status === 'cadeau' && !it.owned ? 'Note (visible par tes proches)' : 'Note'}</span>${esc(it.note.trim())}</p>`);
  if (/^https?:\/\//.test(x.url || '')) out.push(`<a class="btn d-link" href="${esc(x.url)}" target="_blank" rel="noopener">Voir la page${x.site ? ' sur ' + esc(x.site) : ''}</a>`);
  return out.join('');
}
const find = id => state.items.find(i => i.id === id);
function openSheet(id){
  state.openId = id; state.delArmed = false; state.catalogOpen = state.accountOpen = state.gameSearchOpen = state.linkOpen = state.addOpen = false;
  const it = find(id); if (!it) return;
  const T = Object.keys(TYPES);
  $('sheet').innerHTML = `
    <div class="sheet-bar"><span class="pill" id="sPill"></span>
      <button type="button" class="iconbtn" id="sClose" aria-label="Fermer la fiche"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    <div class="hero"><div class="hcover"><span id="sCover"></span>
        <button type="button" class="camdot" id="sPhoto" aria-label="${it.photo ? 'Changer la photo' : 'Ajouter une photo'}"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.5"/></svg></button></div>
      <div class="hero-txt"><h2 id="sheetTitle"></h2><p id="sCreator"></p><span id="sFind"></span></div></div>
    <ul class="facts" id="sFacts" aria-label="En bref"></ul>
    <div class="own" role="group" aria-label="Est-ce que je l’ai ?">
      <button type="button" data-own="0" id="ownNo"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg><span id="ownNoL">Envie</span></button>
      <button type="button" data-own="1" id="ownYes"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>Je l’ai</button>
    </div>
    <p class="idline" id="sBusy" aria-live="polite" hidden></p>
    <div id="sExtra" class="extra"></div>
    <div id="sView" class="view"></div>
    <details class="srcinfo" id="sSrcBox" hidden><summary>Image trouvée en ligne</summary><p class="idline" id="sId"></p></details>
    <button type="button" class="btn editbtn" id="sEdit" aria-expanded="false" aria-controls="sForm"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg><span>Modifier la fiche</span></button>
    <div id="sForm" class="sform">
    <div class="field" id="fDoneRow" hidden><label for="fDone" id="lDone">Lu le</label><input id="fDone" type="date" value="${it.doneAt ? new Date(it.doneAt - new Date(it.doneAt).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : ''}"></div>
    <div class="field"><label for="fTitle">Titre</label><input id="fTitle" autocomplete="off" value="${esc(it.title)}" placeholder="Titre"></div>
    <div class="two">
      <div class="field"><label for="fCreator">Auteur, éditeur ou marque</label><input id="fCreator" autocomplete="off" value="${esc(it.creator)}"></div>
      <div class="field"><label for="fDetail" id="lDetail">Détail</label><input id="fDetail" autocomplete="off" value="${esc(it.detail)}"></div>
    </div>
    <div class="two" id="fBookRow">
      <div class="field"><label for="fPages">Pages</label><input id="fPages" type="number" inputmode="numeric" min="1" max="20000" value="${it.pages || ''}" placeholder="—"></div>
      <div class="field"><label for="fGenre">Genre</label><select id="fGenre"><option value="">À classer</option>${Object.entries(GENRES).map(([k, l]) => `<option value="${k}"${it.genre === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    </div>
    <p class="sub publine" id="fPub"></p>
    <div class="field"><label for="fLink">Lien (où le trouver)</label>
      <div class="lk-row"><input id="fLink" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://… (affiché sur ta liste cadeaux)" value="${esc((it.extra && it.extra.url) || '')}">
        <a class="btn" id="fLinkGo" target="_blank" rel="noopener" hidden>Ouvrir</a></div></div>
    <div class="field" id="fPriceRow"><label for="fPrice">Prix payé (€)</label><input id="fPrice" type="text" inputmode="decimal" autocomplete="off" placeholder="—" value="${it.price != null ? String(it.price).replace('.', ',') : ''}"></div>
    <div class="field"><span class="flabel" id="lType">Type</span>
      <div class="chips" role="group" aria-labelledby="lType" id="fType">${T.map(k => `<button type="button" class="chip" data-type="${k}" aria-pressed="${it.type === k}">${TYPES[k].label}</button>`).join('')}</div></div>
    <div class="field"><label for="fNote" id="lNote">Note</label><textarea id="fNote" rows="2" placeholder="Conseillé par…, prix vu, édition…">${esc(it.note)}</textarea></div>
    </div>
    <div class="next"><h2>Et maintenant ?</h2><div id="sMoves" style="display:flex;flex-direction:column;gap:12px"></div></div>
    <div class="danger" id="sDanger"></div>`;
  $('sheetWrap').hidden = false;
  document.body.style.overflow = 'hidden';
  // A new entry (no title yet) opens ready to type; an existing one opens as a card to read.
  state.editOpen = !(it.title || '').trim();
  refreshSheet();
  $('sClose').focus({preventScroll: true});
}
function closeSheet(){
  if (state.accountOpen || state.catalogOpen || state.gameSearchOpen || state.linkOpen || state.addOpen) { state.accountOpen = state.catalogOpen = state.gameSearchOpen = state.linkOpen = state.addOpen = false; $('sheetWrap').hidden = true; $('sheet').innerHTML = ''; document.body.style.overflow = ''; return; }
  if (!state.openId) return;
  flushSave();
  const closed = state.openId;
  state.openId = null; $('sheetWrap').hidden = true; $('sheet').innerHTML = ''; document.body.style.overflow = '';
  autoEnrich(closed); legoEnrich(closed); gameEnrich(closed);
}
function refreshSheet(){
  const it = state.openId && find(state.openId);
  if (!state.openId) return;
  if (!it) { closeSheet(); return; }
  const titleIn = $('fTitle');
  $('sheetTitle').textContent = (titleIn && titleIn.value.trim()) || titleOf(it);
  $('sCreator').textContent = ($('fCreator') && $('fCreator').value) || '';
  const cov = coverHTML({...it, title: titleIn ? titleIn.value : it.title}, false);
  const shown = it.photo || state.previews[it.id];
  $('sCover').innerHTML = shown ? `<button type="button" class="zoom" data-act="zoom" aria-label="Voir la photo en grand">${cov}</button>` : cov;
  const pillKey = it.owned ? (isBook(it) && SHELVES.includes(it.status) ? it.status : 'collection') : it.status;
  $('sPill').innerHTML = `${svg(pillKey, 16, ICOLOR[pillKey])} ${it.owned && pillKey !== 'collection' ? `${STATUS[pillKey]} · dans ma collection` : STATUS[pillKey] || ''}`;
  $('ownNo').setAttribute('aria-pressed', String(!it.owned)); $('ownYes').setAttribute('aria-pressed', String(!!it.owned));
  // A finished, downloaded or dropped read that you do not own is not a wish: neutral wording.
  const reading = SHELVES.includes(it.status);
  $('ownNoL').textContent = reading ? 'Pas à moi' : 'Envie';
  document.querySelector('.own').classList.toggle('read', reading);
  $('sFacts').innerHTML = factsOf(it).map(f => `<li>${f}</li>`).join(''); $('sFacts').hidden = !$('sFacts').innerHTML;
  $('sView').innerHTML = viewOf(it); $('sView').hidden = !$('sView').innerHTML;
  $('sForm').hidden = !state.editOpen;
  $('sEdit').setAttribute('aria-expanded', String(!!state.editOpen));
  $('sEdit').querySelector('span').textContent = state.editOpen ? 'Fermer la modification' : 'Modifier la fiche';
  $('fDoneRow').hidden = !reading;
  // On the gift list the note is read by your guests: say so, and suggest what helps them.
  const gift = it.status === 'cadeau' && !it.owned;
  $('lNote').textContent = gift ? 'Note (visible par tes proches)' : 'Note';
  $('fNote').placeholder = gift ? 'Taille, couleur, édition, où le trouver…' : 'Conseillé par…, prix vu, édition…';
  if (document.activeElement !== $('fDone')) $('fDone').value = it.doneAt ? new Date(it.doneAt - new Date(it.doneAt).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : '';
  $('lDone').textContent = { termine: 'Lu le', telecharge: 'Téléchargé le', abandonne: 'Abandonné le' }[it.status] || 'Date';
  const [dl, dph] = DETAIL_LABEL[it.type] || DETAIL_LABEL.objet;
  $('lDetail').textContent = dl; $('fDetail').placeholder = dph; $('fDetail').inputMode = it.type === 'lego' ? 'numeric' : 'text';
  const chipRow = (label, attr, map, cur) => `<div class="field"><span class="flabel">${label}</span><div class="chips" role="group" aria-label="${label}">${Object.entries(map).map(([k, l]) => `<button type="button" class="chip" ${attr}="${k}" aria-pressed="${cur === k}">${l}</button>`).join('')}</div></div>`;
  $('sExtra').innerHTML = !it.owned ? '' :
    it.type === 'lego' ? chipRow('État', 'data-cond', COND, it.cond)
    : it.type === 'jeu' ? `<div class="field"><span class="flabel" id="lPlays">Parties jouées</span><div class="plays" role="group" aria-labelledby="lPlays"><button type="button" class="iconbtn" data-plays="-1" aria-label="Une partie de moins"${it.plays ? '' : ' disabled'}>−</button><output aria-live="polite">${it.plays || 0}</output><button type="button" class="iconbtn" data-plays="1" aria-label="Une partie de plus">+</button></div></div>`
    : isBook(it) ? chipRow('Format', 'data-format', FORMAT, it.format) : '';
  $('sExtra').hidden = !$('sExtra').innerHTML;
  $('sPhoto').setAttribute('aria-label', shown ? 'Changer la photo' : 'Ajouter une photo');
  const busy = state.identifying.has(it.id) ? 'Envoi de la photo…' : state.coverBusy.has(it.id) ? 'Recherche de couverture…' : '';
  const canCover = !shown && (it.type === 'livre' || it.type === 'bd' || it.type === 'jeu');
  const fromWeb = it.photo && it.coverFrom && it.coverFrom !== 'none';
  $('sBusy').innerHTML = busy ? `<span class="busy"><span class="spin"></span>${busy}</span>` : esc(state.idNote[it.id] || '');
  $('sBusy').hidden = !$('sBusy').innerHTML;
  const SRC = {googlebooks: 'Google Books', rebrickable: 'catalogue Rebrickable', bgg: 'BoardGameGeek', link: 'la page du produit'};
  $('sId').innerHTML = !fromWeb ? '' : esc(`Image trouvée en ligne (${SRC[it.coverFrom] || 'Open Library'}).`)
    + (it.coverFrom === 'bgg' && it.extra && it.extra.bgg ? ` <a class="link inl" href="https://boardgamegeek.com/boardgame/${+it.extra.bgg}" target="_blank" rel="noopener">Voir sur BoardGameGeek</a>` : '')
    + ' <button type="button" class="link" data-act="uncover" style="padding:4px 0">Pas la bonne ? Retirer</button>';
  $('sFind').innerHTML = canCover && !busy ? `<button type="button" class="link" data-act="cover" style="padding:4px 0">${it.type === 'jeu' ? 'Chercher une image en ligne' : 'Chercher une couverture en ligne'}</button>` : '';
  $('sSrcBox').hidden = !$('sId').innerHTML.trim();
  document.querySelectorAll('#fType .chip').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.type === it.type)));
  $('fBookRow').hidden = !isBook(it);
  $('fPriceRow').querySelector('label').textContent = it.owned ? 'Prix payé (€)' : 'Prix (€)';
  linkButton();
  const pub = [it.pubYear && `Paru en ${it.pubYear}`, it.publisher].filter(Boolean).join(' · ');
  $('fPub').textContent = pub; $('fPub').hidden = !pub || !isBook(it);
  const chev = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';
  const readMoves = isBook(it) ? ['termine', 'telecharge', 'abandonne'].filter(m => m !== it.status) : (!it.owned && it.status !== 'abandonne' ? ['abandonne'] : []);
  let html = '';
  if (!it.owned) {
    html += `<button type="button" class="big own-big" data-own="1" data-close="1">${svg('termine')}<span>Je l’ai (acheté ou reçu)</span>${chev}</button>`;
    if (it.status === 'pile') html += `<button type="button" class="big soft" data-move="cadeau">${svg('cadeau')}<span>Mettre dans ma liste cadeaux</span>${chev}</button>`;
    if (it.status === 'cadeau') html += `<button type="button" class="big soft" data-move="pile">${svg('pile', 24, 'var(--accent)')}<span>Retirer de la liste cadeaux</span>${chev}</button>`;
  }
  if (readMoves.length) html += `<div class="moves">${readMoves.map(m => `<button type="button" class="move" data-move="${m}">${svg(m, 24, ICOLOR[m])}${STATUS[m]}</button>`).join('')}</div>`;
  if (it.owned && isBook(it) && SHELVES.includes(it.status)) html += `<button type="button" class="link" data-move="collection" style="align-self:center">Remettre « à lire »</button>`;
  if (!it.owned && SHELVES.includes(it.status)) html += `<button type="button" class="link" data-move="pile" style="align-self:center">Remettre dans mes envies</button>`;
  if (it.owned) html += `<button type="button" class="link" data-act="gone" style="align-self:center">Je ne l’ai plus (vendu, donné)</button>`;
  if (!html) html = `<button type="button" class="link" data-act="close" style="align-self:center">Fermer la fiche</button>`;
  $('sMoves').innerHTML = html;
  $('sDanger').innerHTML = state.delArmed
    ? `<button type="button" class="link confirm" data-act="del-yes">Oui, supprimer la fiche</button><button type="button" class="link" data-act="del-no">Garder</button>`
    : `<button type="button" class="link" data-act="del">Supprimer la fiche</button>`;
}

let saveTimer = null;
// The sheet's link field: "amazon.fr/…" becomes "https://amazon.fr/…"; something that is not an address is ignored.
function typedLink(){
  const raw = ($('fLink') && $('fLink').value || '').trim();
  if (!raw) return '';
  const m = raw.match(/https?:\/\/\S+/i), u = m ? m[0] : /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(raw) ? 'https://' + raw : null;
  try { return u && new URL(u).hostname.includes('.') ? u.slice(0, 2000) : null; } catch (e) { return null; }
}
function linkButton(){
  const a = $('fLinkGo'); if (!a) return;
  const u = typedLink(); a.hidden = !u; if (u) a.href = u;
}
function formPatch(){
  if (!state.openId || !$('fTitle')) return {};
  const pg = parseInt($('fPages').value, 10);
  const cur = find(state.openId), ex = { ...((cur && cur.extra) || {}) }, link = typedLink();
  const dv = $('fDone') && !$('fDone').closest('[hidden]') ? $('fDone').value : '';
  const done = dv ? new Date(dv + 'T12:00:00').getTime() : (cur && cur.doneAt) || null;
  if (link === '') { delete ex.url; delete ex.site; }
  else if (link && link !== ex.url) { ex.url = link; ex.site = new URL(link).hostname.replace(/^www\./, ''); }
  return { title: $('fTitle').value.trim().slice(0, 200), creator: $('fCreator').value.trim().slice(0, 200),
    detail: $('fDetail').value.trim().slice(0, 80), note: $('fNote').value.slice(0, 2000),
    pages: pg > 0 && pg <= 20000 ? pg : null, genre: GENRES[$('fGenre').value] ? $('fGenre').value : null,
    price: (() => { const v = parseFloat(String($('fPrice').value).replace(/\s|€/g, '').replace(',', '.')); return v >= 0 && v <= 100000 ? Math.round(v * 100) / 100 : null; })(),
    extra: ex, doneAt: done };
}
function scheduleSave(){ clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 600); }
function flushSave(){
  clearTimeout(saveTimer); saveTimer = null;
  const it = state.openId && find(state.openId); if (!it || !$('fTitle')) return;
  const p = formPatch();
  if (['title','creator','detail','note','pages','genre','price'].every(k => String(it[k] ?? '') === String(p[k] ?? '')) && ((it.extra && it.extra.url) || '') === (p.extra.url || '') && (it.doneAt || null) === (p.doneAt || null)) return;
  const next = {...it, ...p, updatedAt: Date.now()};
  Object.assign(it, p);
  put(it.id, next);
}
function save(id, patch){
  const it = find(id); if (!it) return;
  const extra = id === state.openId ? formPatch() : {};
  const next = {...it, ...extra, ...patch, updatedAt: Date.now()};
  Object.assign(it, next);
  put(id, next);
}

let toastTimer = null;
function toast(msg, undo){
  const t = $('toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button" id="undo">Annuler</button>' : ''}`;
  t.hidden = false;
  if (undo) $('undo').onclick = () => { undo(); t.hidden = true; };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000);
}
function move(id, status){
  const it = find(id); if (!it) return;
  const prev = {status: it.status, doneAt: it.doneAt || null};
  save(id, {status, doneAt: SHELVES.includes(status) ? Date.now() : null});
  closeSheet();
  const msg = status === 'pile' ? (prev.status === 'cadeau' ? 'Retiré de la liste cadeaux' : 'Remis dans tes envies')
    : status === 'collection' ? 'Remis « à lire » dans ta collection' : `Rangé dans « ${STATUS[status]} »`;
  toast(msg, () => { save(id, prev); renderAll(); });
  renderAll();
}
function setOwned(id, on, close){
  const it = find(id); if (!it || !!it.owned === on) { if (close) closeSheet(); return; }
  const prev = {owned: !!it.owned, ownedAt: it.ownedAt || null, status: it.status};
  const patch = on
    ? {owned: true, ownedAt: Date.now(), status: ['pile', 'cadeau', 'parti', 'achete'].includes(it.status) ? 'collection' : it.status}
    : {owned: false, status: it.status === 'collection' ? 'pile' : it.status};
  save(id, patch);
  if (close) closeSheet(); else refreshSheet();
  toast(on ? (prev.status === 'cadeau' ? 'Dans ta collection, et retiré de la liste cadeaux' : 'Ajouté à ta collection') : 'Remis dans tes envies', () => { save(id, prev); renderAll(); });
  renderAll();
}
function markGone(id){
  const it = find(id); if (!it) return;
  const prev = {owned: !!it.owned, ownedAt: it.ownedAt || null, status: it.status};
  save(id, {owned: false, status: it.status === 'collection' ? 'parti' : it.status});
  closeSheet();
  toast('Sorti de ta collection', () => { save(id, prev); renderAll(); });
  renderAll();
}

/* ---------- photo + identification ---------- */
async function compress(file){
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    let max = 1400, q = 0.82;
    for (;;) {
      const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
      if (!blob) throw new Error('encode');
      if (blob.size < 450000 || max <= 640) return blob;
      max = Math.round(max * 0.8); q = 0.75;
    }
  } finally { URL.revokeObjectURL(url); }
}
const toDataURL = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });

async function onPhoto(file){
  let blob;
  try { blob = await compress(file); }
  catch (e) { toast('Cette image ne s’ouvre pas. Essaie une autre photo.'); return; }
  const now = Date.now();
  let id = state.camTarget; state.camTarget = null;
  const preview = URL.createObjectURL(blob);
  if (!(id && find(id))) {
    id = store.newId();
    const it = newBase(id);
    state.previews[id] = preview;
    createItem(it);
    showTarget();
    renderAll();
    openSheet(id);
  } else { state.previews[id] = preview; }
  state.identifying.add(id); renderAll();
  try {
    const url = await store.uploadPhoto(blob);
    const it = find(id);
    if (it) { const old = it.photo; save(id, {photo: url}); if (old && old !== url) store.removePhoto(old); }
  } catch (e) {
    toast(navigator.onLine ? 'Envoi de la photo impossible. Réessaie.' : 'Pas de connexion : la photo n’a pas été envoyée.');
  } finally {
    state.identifying.delete(id); renderAll();
    setTimeout(() => { if (state.previews[id] === preview) { delete state.previews[id]; renderAll(); } URL.revokeObjectURL(preview); }, 4000);
  }
}

function dataToBlob(u){
  const i = u.indexOf(','), bin = atob(u.slice(i + 1)), a = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) a[k] = bin.charCodeAt(k);
  return new Blob([a], {type: (u.slice(0, i).match(/data:([^;]+)/) || [])[1] || 'image/jpeg'});
}

/* New entries go where the + menu switch says: the collection, or the wishes. */
function newBase(id, extra){
  const now = Date.now(), toCol = state.addTo === 'collection';
  const f = toCol ? state.colFilter : state.filter;
  return { id, type: state.addOpen && TYPES[ad.kind] ? ad.kind : TYPES[f] ? f : 'livre', owned: toCol, ownedAt: toCol ? now : null,
    status: toCol ? 'collection' : state.addTo === 'cadeau' ? 'cadeau' : 'pile',
    title: '', creator: '', detail: '', note: '', photo: null, plays: 0, extra: {}, createdAt: now, updatedAt: now, ...extra };
}
function showTarget(){
  if (state.addTo === 'collection') { if (state.view !== 'collection') setView('collection'); return; }
  if (state.view !== 'envies') setView('envies');
  const tab = state.addTo === 'cadeau' ? 'gifts' : 'buy';
  if (state.envTab !== tab) setEnvTab(tab);
}
function addManual(){
  const id = store.newId();
  const it = newBase(id);
  showTarget();
  createItem(it); renderAll(); openSheet(id);
  setTimeout(() => $('fTitle') && $('fTitle').focus(), 50);
}

function renderAll(){ renderCollection(); renderPile(); renderGifts(); renderShelf(); renderStats(); refreshSheet(); }

/* ---------- book details: cover, pages, year, publisher, genre ----------
   Sources: BnF catalogue (best for French books), Open Library, then Google Books.
   Rule: when an author is known, a match must be by that author; with a title only,
   the title must be identical. The first matching edition wins. */
const GENRES = { polar: 'Polar & thriller', sf: 'Science-fiction', fantasy: 'Fantasy', horreur: 'Horreur', roman: 'Roman', essai: 'Essai & document', jeunesse: 'Jeunesse', autre: 'Autre' };
const isBook = it => it.type === 'livre' || it.type === 'bd';
const normT = t => String(t || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').replace(/\b(l|d|le|la|les|un|une|des|du|de|the|a|an)\b/g, ' ').replace(/\s+/g, ' ').trim();
const cleanTitle = t => String(t || '').replace(/\s*\((french|english) edition\)/ig, '').replace(/\s*\([^)]*\)\s*$/, '').split(/\s+[-–:]\s+/)[0].trim();
const lastNames = a => String(a || '').split(/,|&|;|\/|\bet\b|\band\b/i).map(x => normT(x).split(' ').filter(Boolean).pop()).filter(w => w && w.length > 1);
function authorMatches(wanted, names){
  const want = lastNames(wanted); if (!want.length) return true;
  const got = new Set((names || []).flatMap(n => normT(n).split(' ')));
  return want.some(w => got.has(w));
}
function genreFrom(text){
  const t = String(text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (!t.trim()) return null;
  if (/thriller|polar|policier|crime|detective|myster|suspense|espionage|espionnage/.test(t)) return 'polar';
  if (/science[- ]fiction|dystopi|cyberpunk|space opera|anticipation/.test(t)) return 'sf';
  if (/fantasy|fantastique|litrpg/.test(t)) return 'fantasy';
  if (/horror|horreur|epouvante/.test(t)) return 'horreur';
  if (/juvenile|jeunesse|young adult|children/.test(t)) return 'jeunesse';
  if (/essai|biograph|histoire|history|politi|document|nonfiction|non-fiction|memoir|temoignage/.test(t)) return 'essai';
  if (/\broman\b|fiction|novel/.test(t)) return 'roman';
  return null;
}
async function fetchWithRetry(url, as, tries = 2){
  for (let k = 1; ; k++) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
    try { const r = await fetch(url, {signal: ctl.signal}); if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), {status: r.status}); return await (as === 'text' ? r.text() : r.json()); }
    catch (e) { if (k >= tries || (e.status && e.status < 500 && e.status !== 429)) throw e; await new Promise(r => setTimeout(r, 800)); }
    finally { clearTimeout(t); }
  }
}
const fetchJSON = url => fetchWithRetry(url, 'json');
const titleOk = (found, title, author) => { const f = normT(found), w = normT(title); return author ? (f === w || f.startsWith(w)) : f === w; };
async function fromBnF(title, author, isbn){
  const ln = lastNames(author)[0];
  const q = isbn ? `bib.isbn all "${isbn}"` : `bib.title all "${title.replace(/"/g, ' ')}"` + (ln ? ` and bib.author all "${ln}"` : '');
  const xml = await fetchWithRetry('https://catalogue.bnf.fr/api/SRU?' + new URLSearchParams({version: '1.2', operation: 'searchRetrieve', query: q, recordSchema: 'dublincore', maximumRecords: '15'}), 'text');
  const doc = new DOMParser().parseFromString(xml, 'application/xml'), DC = 'http://purl.org/dc/elements/1.1/';
  let best = null;
  for (const rec of doc.getElementsByTagNameNS('*', 'recordData')) {
    const g = tag => [...rec.getElementsByTagNameNS(DC, tag)].map(e => e.textContent || '');
    const full = (g('title')[0] || '').split(' / ')[0], main = full.split(' : ')[0];
    if (!isbn && (!titleOk(main, title, author) || (author && !authorMatches(author, g('creator'))))) continue;
    const pages = Math.max(0, ...g('format').flatMap(f => [...f.matchAll(/(\d{2,4})\s*p\./g)].map(m => +m[1]))) || null;
    const yr = (g('date').join(' ').match(/\d{4}/) || [])[0];
    const cand = { pages, year: yr ? +yr : null, publisher: ((g('publisher')[0] || '').replace(/\s*\([^)]*\)\s*$/, '').trim()) || null,
      genreText: [full.includes(' : ') ? full.split(' : ').slice(1).join(' ') : '', ...g('subject')].join(' ') };
    if (!best || (!best.pages && pages)) best = cand;
    if (best.pages) break;
  }
  return best;
}
async function fromOpenLibrary(title, author, isbn){
  if (isbn) {
    const d = await fetchJSON(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`), b = d && d['ISBN:' + isbn];
    if (b) return { cover: b.cover ? (b.cover.large || b.cover.medium) : null, pages: b.number_of_pages || null,
      year: +((String(b.publish_date || '').match(/\d{4}/) || [])[0]) || null, publisher: b.publishers && b.publishers[0] ? b.publishers[0].name : null,
      genreText: (b.subjects || []).map(x => x.name || x).join(' ') };
  }
  const p = new URLSearchParams({title, fields: 'cover_i,title,author_name,number_of_pages_median,first_publish_year,subject,publisher', limit: '10'}); if (author) p.set('author', author);
  const d = await fetchJSON('https://openlibrary.org/search.json?' + p);
  const ok = (d.docs || []).filter(x => author ? authorMatches(author, x.author_name) : titleOk(x.title, title, ''));
  if (!ok.length) return null;
  const withCover = ok.find(x => x.cover_i), first = ok[0];
  return { cover: withCover ? `https://covers.openlibrary.org/b/id/${withCover.cover_i}-L.jpg` : null,
    pages: (ok.find(x => x.number_of_pages_median) || {}).number_of_pages_median || null, year: first.first_publish_year || null,
    publisher: (first.publisher || [])[0] || null, genreText: (first.subject || []).slice(0, 30).join(' ') };
}
async function fromGoogle(title, author, isbn){
  const p = new URLSearchParams({q: isbn ? 'isbn:' + isbn : `intitle:${title}` + (author ? ` inauthor:${lastNames(author)[0] || author}` : ''), maxResults: '10', printType: 'books',
    fields: 'items(id,volumeInfo(title,authors,imageLinks,pageCount,publishedDate,publisher,categories))'});
  if (GOOGLE_BOOKS_KEY) p.set('key', GOOGLE_BOOKS_KEY);
  const d = await fetchJSON('https://www.googleapis.com/books/v1/volumes?' + p);
  const ok = (d.items || []).filter(v => isbn || (author ? authorMatches(author, (v.volumeInfo || {}).authors) : titleOk((v.volumeInfo || {}).title, title, '')));
  if (!ok.length) return null;
  const vi = ok[0].volumeInfo || {}, wc = ok.find(v => (v.volumeInfo || {}).imageLinks);
  return { cover: wc ? `https://books.google.com/books/content?id=${encodeURIComponent(wc.id)}&printsec=frontcover&img=1&zoom=1` : null,
    pages: (ok.map(v => (v.volumeInfo || {}).pageCount).find(n => n > 0)) || null, year: +((vi.publishedDate || '').slice(0, 4)) || null,
    publisher: vi.publisher || null, genreText: ok.flatMap(v => (v.volumeInfo || {}).categories || []).join(' '), categories: (vi.categories || []).join(' ') };
}
async function findBook(rawTitle, author, isbn){
  const title = cleanTitle(rawTitle);
  const [bnf, ol] = await Promise.all([fromBnF(title, author, isbn).catch(() => null), fromOpenLibrary(title, author, isbn).catch(() => null)]);
  let gb = null;
  if (!(ol && ol.cover) || !((bnf && bnf.pages) || (ol && ol.pages))) gb = await fromGoogle(title, author, isbn).catch(() => null);
  const pick = k => [bnf, ol, gb].map(x => x && x[k]).find(Boolean) || null;
  return { found: !!(bnf || ol || gb),
    cover: ol && ol.cover ? {url: ol.cover, from: 'openlibrary'} : gb && gb.cover ? {url: gb.cover, from: 'googlebooks'} : null,
    pages: pick('pages'), year: pick('year'), publisher: pick('publisher'),
    genre: genreFrom([bnf, ol, gb].map(x => x && x.genreText).join(' ')), comic: !!(gb && /comics|graphic novel/i.test(gb.categories || '')) };
}
async function autoEnrich(id, force){
  const it = find(id);
  if (!it || !isBook(it) || state.coverBusy.has(id)) return null;
  const title = (it.title || '').trim(), creator = (it.creator || '').trim();
  if (title.length < 2) { if (force) { state.idNote[id] = 'Indique d’abord le titre.'; refreshSheet(); } return null; }
  const wantCover = !it.photo && !state.previews[id] && (force || it.coverFrom !== 'none');
  const wantMeta = force ? !(it.pages && it.genre && it.pubYear) : !it.metaChecked;
  if (!wantCover && !wantMeta) return null;
  const key = normT(title) + '|' + normT(creator) + '|' + (it.isbn || '');
  if (!force && state.coverTried[id] === key) return null;
  state.coverTried[id] = key; state.coverBusy.add(id); renderAll();
  let r = null;
  try { r = await findBook(title, creator, it.isbn); } catch (e) {}
  state.coverBusy.delete(id);
  const cur = find(id); if (!cur) return null;
  if (!navigator.onLine && !(r && r.found)) {
    delete state.coverTried[id]; state.idNote[id] = 'Pas de connexion : les infos seront cherchées plus tard.'; renderAll(); return null;
  }
  const patch = { metaChecked: Date.now() };
  if (r) {
    if (wantCover && r.cover && !cur.photo) { patch.photo = r.cover.url; patch.coverFrom = r.cover.from; }
    if (!cur.pages && r.pages) patch.pages = r.pages;
    if (!cur.pubYear && r.year) patch.pubYear = r.year;
    if (!cur.publisher && r.publisher) patch.publisher = r.publisher;
    if (!cur.genre && r.genre) patch.genre = r.genre;
  }
  save(id, patch);
  if (id === state.openId) {
    if (patch.pages && $('fPages')) $('fPages').value = patch.pages;
    if (patch.genre && $('fGenre')) $('fGenre').value = patch.genre;
  }
  const got = [patch.photo && 'couverture', patch.pages && `${patch.pages} pages`, patch.pubYear && `paru en ${patch.pubYear}`, patch.genre && GENRES[patch.genre].toLowerCase()].filter(Boolean);
  state.idNote[id] = got.length
    ? `Trouvé en ligne : ${got.join(', ')}.` + (patch.photo && !creator ? ' Titre seul : vérifie que c’est le bon livre.' : '')
    : wantCover && !cur.photo ? 'Pas de couverture trouvée en ligne. Tu peux ajouter une photo.' : force ? 'Rien de plus trouvé en ligne.' : '';
  renderAll();
  return patch;
}
/* Games: image, players and time from BoardGameGeek, through the bgg-game server function
   (the BGG token stays on the server). Credit to BoardGameGeek is shown wherever its images appear. */
async function gameEnrich(id, force){
  const it = find(id);
  if (!it || it.type !== 'jeu' || !sb || state.coverBusy.has(id)) return null;
  if ((!force && (it.photo || state.previews[id]) && it.extra && (it.extra.players || it.extra.time)) || (!force && (it.coverFrom === 'none' || (it.extra && (it.extra.bgg || it.extra.bgg_none))))) return null;
  const title = (it.title || '').trim(); if (title.length < 2) return null;
  const key = 'bgg|' + normT(title);
  if (!force && state.coverTried[id] === key) return null;
  state.coverTried[id] = key; state.coverBusy.add(id); renderAll();
  let r = null;
  try { const { data } = await sb.functions.invoke('bgg-game', { body: { title, year: it.pubYear || null, expansion: /^extension/i.test(it.detail || '') } }); r = data; } catch (e) {}
  state.coverBusy.delete(id);
  const cur = find(id); if (!cur) return null;
  if (!r || r.error) { delete state.coverTried[id]; state.idNote[id] = 'BoardGameGeek ne répond pas. Réessaie plus tard.'; renderAll(); return null; }
  if (!r.found) { save(id, { extra: { ...(cur.extra || {}), bgg_none: true } }); state.idNote[id] = 'Pas trouvé sur BoardGameGeek avec ce titre exact. Corrige le titre ou ajoute une photo.'; renderAll(); return null; }
  const extra = { ...(cur.extra || {}), bgg: r.bgg, bgg_info: true, fr_checked: true, fr: r.fr || undefined, publisher: r.publisher || undefined, bigImg: r.image || undefined }; delete extra.bgg_none;
  if (!extra.players && r.players) extra.players = r.players;
  if (!extra.time && r.time) extra.time = String(r.time);
  if (!extra.age && r.age) extra.age = r.age;
  const patch = { extra };
  if (r.thumb && !cur.photo && !state.previews[id]) { patch.photo = r.thumb; patch.coverFrom = 'bgg'; }
  if (!(cur.creator || '').trim() && r.designers && r.designers.length) patch.creator = r.designers.slice(0, 2).join(', ');
  if (!cur.pubYear && r.year) patch.pubYear = r.year;
  save(id, patch);
  state.idNote[id] = `Trouvé sur BoardGameGeek : ${r.name}${r.year ? ` (${r.year})` : ''}.`;
  renderAll();
  return patch;
}
async function fillGames(msg){
  let filled = 0, missed = [];
  for (let round = 0; round < 40; round++) {
    msg(`<span class="busy"><span class="spin"></span>Jeux : recherche sur BoardGameGeek… ${filled} image${filled > 1 ? 's' : ''} trouvée${filled > 1 ? 's' : ''}</span>`);
    let r = null;
    try { const { data } = await sb.functions.invoke('bgg-game', { body: { mode: 'backfill', limit: 10 } }); r = data; } catch (e) {}
    if (!r || r.error) break;
    filled += r.filled || 0; missed = missed.concat(r.missed || []);
    if (!r.done || !r.remaining) break;
  }
  if (store) await store.reload().catch(() => {});
  return { filled, missed };
}
let detailsRun = false;
async function fillDetails(){
  const msg = t => { const m = $('accMsg'); if (m) m.innerHTML = t; };
  if (detailsRun) return;
  detailsRun = true;
  const games = state.items.some(i => i.type === 'jeu' && !i.photo && !(i.extra && (i.extra.bgg || i.extra.bgg_none))) ? await fillGames(msg) : null;
  const gamesTxt = games ? ` Jeux : ${games.filled} image${games.filled > 1 ? 's' : ''} ajoutée${games.filled > 1 ? 's' : ''}${games.missed.length ? `, ${games.missed.length} non trouvé${games.missed.length > 1 ? 's' : ''}` : ''}.` : '';
  const todo = state.items.filter(i => isBook(i) && (i.title || '').trim() && ((!i.photo && i.coverFrom !== 'none') || !i.pages || !i.genre || !i.pubYear));
  if (!todo.length) { detailsRun = false; msg(`Tes livres et BD ont déjà couverture, pages, année et genre.${gamesTxt}`); return; }
  let n = 0; const got = {photo: 0, pages: 0, genre: 0};
  for (const it of todo) {
    msg(`<span class="busy"><span class="spin"></span>Recherche en ligne : ${n} / ${todo.length}</span>`);
    const p = await autoEnrich(it.id, true);
    if (p) { if (p.photo) got.photo++; if (p.pages) got.pages++; if (p.genre) got.genre++; }
    n++; await new Promise(r => setTimeout(r, 300));
  }
  detailsRun = false;
  msg(`<strong>${todo.length} fiche${todo.length > 1 ? 's' : ''} vérifiée${todo.length > 1 ? 's' : ''}</strong> : ${got.photo} couverture${got.photo > 1 ? 's' : ''}, ${got.pages} nombre${got.pages > 1 ? 's' : ''} de pages et ${got.genre} genre${got.genre > 1 ? 's' : ''} trouvés.${gamesTxt} Le reste se complète à la main dans la fiche.`);
}

/* ---------- stats ---------- */
const MOIS = ['Janvier','Février','Mars','Avril','Mai','Juin','Juillet','Août','Septembre','Octobre','Novembre','Décembre'];
const plur = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const fmtNum = n => Math.round(n).toLocaleString('fr-FR');
/* ---------- Stats: 4 tiles on top, the chosen one's details below ---------- */
const euros = n => n.toLocaleString('fr-FR', {style: 'currency', currency: 'EUR', maximumFractionDigits: n < 100 ? 2 : 0});
const lenTxt = cm => cm >= 100000 ? `${(cm / 100000).toLocaleString('fr-FR', {maximumFractionDigits: 2})} km` : cm >= 100 ? `${(cm / 100).toLocaleString('fr-FR', {maximumFractionDigits: cm >= 1000 ? 0 : 1})} m` : `${Math.round(cm)} cm`;
const kgTxt = g => g >= 1000 ? `${(g / 1000).toLocaleString('fr-FR', {maximumFractionDigits: 1})} kg` : `${Math.round(g)} g`;
function playersRange(p){
  const t = String(p || '').toLowerCase();
  if (/solo/.test(t)) return [1, 1];
  if (/duo/.test(t)) return [2, 2];
  const n = (t.match(/\d+/g) || []).map(Number);
  return n.length ? [Math.min(...n), Math.max(...n)] : null;
}
const firstNum = v => { const m = String(v || '').match(/\d+/); return m ? +m[0] : null; };
const openLink = it => `<button type="button" class="link inl" data-open="${esc(it.id)}">${esc(titleOf(it))}</button>`;
const factList = rows => `<ul class="colstats">${rows.filter(Boolean).map(([k, v]) => `<li><strong>${k}</strong><span>${v}</span></li>`).join('')}</ul>`;
function priceLine(list){
  const priced = list.filter(i => i.price != null);
  if (!priced.length) return ['Prix payé', 'Renseigne « Prix payé » dans les fiches pour voir le total.'];
  const sum = priced.reduce((t, i) => t + i.price, 0);
  return ['Prix payé', `${euros(sum)}${priced.length < list.length ? ` (${priced.length} sur ${list.length} renseignés)` : ''}`];
}
function collectionDetail(){
  const owned = state.items.filter(i => i.owned);
  if (!owned.length) return `<div class="empty"><strong>Collection vide</strong>Ajoute tes Lego, jeux, livres ou objets avec le bouton +, ou touche « Je l’ai » sur une envie.</div>`;
  const n = k => owned.filter(i => k === 'book' ? isBook(i) : i.type === k).length;
  const year = new Date().getFullYear();
  const added = owned.filter(i => i.ownedAt && new Date(i.ownedAt).getFullYear() === year).length;
  const wishes = state.items.filter(i => !i.owned && i.status === 'pile').length, gifts = state.items.filter(i => !i.owned && i.status === 'cadeau').length;
  const gone = state.items.filter(i => i.status === 'parti').length;
  const types = [['lego', 'Lego'], ['jeu', 'Jeux'], ['book', 'Livres et BD'], ['objet', 'Objets']].filter(([k]) => n(k));
  const max = Math.max(...types.map(([k]) => n(k)));
  return `<div class="chart"><div class="top"><h2>Par type</h2><span class="sub">${owned.length} au total</span></div>
      <ul class="genres">${types.map(([k, l]) => `<li><span class="gl">${l}</span><span class="gb"><i style="width:${(n(k) / max * 100).toFixed(1)}%;background:${k === 'book' ? TYPES.livre.c : TYPES[k].c}"></i></span><span class="gn">${n(k)}</span></li>`).join('')}</ul></div>
    ${factList([
      ['En ' + year, added ? `${added} ajout${added > 1 ? 's' : ''} à la collection` : 'Aucun ajout pour l’instant'],
      priceLine(owned),
      ['Envies', `${wishes} à acheter · ${gifts} dans la liste cadeaux`],
      gone && ['Plus à moi', `${gone} vendu${gone > 1 ? 's' : ''} ou donné${gone > 1 ? 's' : ''}`]
    ])}`;
}
// Fun facts use a classic 2×4 brick: 31.8 mm long, 9.6 mm high, about 2.32 g.
function legoDetail(){
  const lego = state.items.filter(i => i.owned && i.type === 'lego');
  if (!lego.length) return `<div class="empty"><strong>Aucun Lego dans ta collection</strong>Ajoute-les depuis + › Catalogue Lego : un toucher sur « Je l’ai » suffit.</div>`;
  const withP = lego.filter(i => i.extra && i.extra.pieces), pieces = withP.reduce((t, i) => t + i.extra.pieces, 0);
  const cond = k => lego.filter(i => i.cond === k).length;
  const biggest = withP.reduce((a, i) => !a || i.extra.pieces > a.extra.pieces ? i : a, null);
  const yr = i => (i.extra && i.extra.year) || i.pubYear;
  const oldest = lego.filter(yr).reduce((a, i) => !a || yr(i) < yr(a) ? i : a, null);
  const themes = {}; lego.forEach(i => { const t = i.extra && i.extra.theme; if (t) themes[t] = (themes[t] || 0) + 1; });
  const topThemes = Object.entries(themes).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const priced = lego.filter(i => i.price != null && i.extra && i.extra.pieces);
  const perPiece = priced.length ? priced.reduce((t, i) => t + i.price, 0) / priced.reduce((t, i) => t + i.extra.pieces, 0) : null;
  const lengthCm = pieces * 3.18, heightCm = pieces * 0.96, grams = pieces * 2.32;
  const fun = pieces ? `<div class="fun">
      <div class="fun-card"><b>${kgTxt(grams)}</b><span>de plastique sur tes étagères</span></div>
      <div class="fun-card"><b>${lenTxt(lengthCm)}</b><span>bout à bout${lengthCm >= 10500 ? `, soit ${(lengthCm / 10500).toLocaleString('fr-FR', {maximumFractionDigits: 1})} terrains de foot` : ''}</span></div>
      <div class="fun-card"><b>${lenTxt(heightCm)}</b><span>empilées${heightCm >= 3300 ? `, ${Math.round(heightCm / 33000 * 100)} % de la tour Eiffel` : ''}</span></div>
    </div>
    <p class="chart-note">Estimations faites comme si chaque pièce était une brique 2×4 (3,18 cm de long, 0,96 cm de haut, 2,32 g).</p>` : '';
  return `${fun}${factList([
      ['Pièces', pieces ? `${fmtNum(pieces)} au total${withP.length < lego.length ? ` (${withP.length} sets sur ${lego.length} connus)` : ''}` : 'Ajoute les n° de set pour compter les pièces'],
      ['État', [cond('construit') && `${cond('construit')} construit${cond('construit') > 1 ? 's' : ''}`, cond('boite') && `${cond('boite')} en boîte`, cond('demonte') && `${cond('demonte')} démonté${cond('demonte') > 1 ? 's' : ''}`].filter(Boolean).join(' · ') || 'À renseigner dans les fiches'],
      biggest && ['Le plus gros', `${openLink(biggest)} (${fmtNum(biggest.extra.pieces)} pièces)`],
      oldest && ['Le plus ancien', `${openLink(oldest)} (${yr(oldest)})`],
      topThemes.length && ['Thèmes', topThemes.map(([t, c]) => `${esc(t)} (${c})`).join(', ')],
      priceLine(lego),
      perPiece != null && ['Prix par pièce', `${perPiece.toLocaleString('fr-FR', {maximumFractionDigits: 3})} € en moyenne`]
    ])}`;
}
function gamesDetail(){
  const jeux = state.items.filter(i => i.owned && i.type === 'jeu');
  if (!jeux.length) return `<div class="empty"><strong>Aucun jeu dans ta collection</strong>Importe ta ludothèque Myludo depuis l’onglet Collection, ou ajoute un jeu avec le bouton +.</div>`;
  const ext = jeux.filter(i => /^extension/i.test(i.detail || '') || (i.extra && i.extra.kind === 'extension'));
  const base = jeux.filter(i => !ext.includes(i));
  const plays = jeux.reduce((t, i) => t + (i.plays || 0), 0);
  const never = base.filter(i => !i.plays).length;
  const top = jeux.filter(i => i.plays).sort((a, b) => b.plays - a.plays).slice(0, 5);
  const ranges = base.map(i => playersRange(i.extra && i.extra.players)).filter(Boolean);
  const fits = k => ranges.filter(([a, b]) => a <= k && k <= b).length;
  const big = ranges.filter(([, b]) => b >= 6).length;
  const times = base.map(i => firstNum(i.extra && i.extra.time)).filter(Boolean);
  const longest = base.filter(i => firstNum(i.extra && i.extra.time)).reduce((a, i) => !a || firstNum(i.extra.time) > firstNum(a.extra.time) ? i : a, null);
  return factList([
      ['Jeux', `${base.length} jeu${base.length > 1 ? 'x' : ''}${ext.length ? ` + ${ext.length} extension${ext.length > 1 ? 's' : ''}` : ''}`],
      ['Parties', plays ? `${fmtNum(plays)} partie${plays > 1 ? 's' : ''} notée${plays > 1 ? 's' : ''}` : 'Note tes parties avec le compteur dans la fiche'],
      top.length && ['Les plus joués', top.map(i => `${openLink(i)} (${i.plays})`).join(', ')],
      ['Jamais joués', never ? `${never} jeu${never > 1 ? 'x' : ''}, ta pile de la honte` : 'Aucun, bravo !'],
      ranges.length && ['À combien', `${fits(1)} jouables seul · ${fits(2)} à deux · ${big} pour 6 et plus`],
      times.length && ['Durée', `${Math.round(times.reduce((t, x) => t + x, 0) / times.length)} min en moyenne${longest ? ` · le plus long : ${openLink(longest)} (${esc(longest.extra.time)} min)` : ''}`],
      priceLine(jeux)
    ]) + (jeux.some(i => i.coverFrom === 'bgg') ? '<p class="chart-note">Images et infos des jeux : <a class="link inl" href="https://boardgamegeek.com" target="_blank" rel="noopener">Powered by BGG</a>.</p>' : '');
}
function renderStats(){
  $('statYears').hidden = true;
  const body = $('statBody');
  if (!state.ready) { body.innerHTML = '<p class="sub">Chargement…</p>'; return; }
  const tab = ['collection', 'lego', 'jeux', 'lectures'].includes(state.statTab) ? state.statTab : 'collection';
  const owned = state.items.filter(i => i.owned), year = new Date().getFullYear();
  const lego = owned.filter(i => i.type === 'lego'), jeux = owned.filter(i => i.type === 'jeu');
  const pieces = lego.reduce((t, i) => t + ((i.extra && i.extra.pieces) || 0), 0);
  const plays = jeux.reduce((t, i) => t + (i.plays || 0), 0);
  const readYear = state.items.filter(i => i.status === 'termine' && isBook(i) && new Date(i.doneAt || i.updatedAt || 0).getFullYear() === year).length;
  const tiles = [
    ['collection', owned.length, 'Collection', 'var(--c-objet)', `${owned.filter(i => i.ownedAt && new Date(i.ownedAt).getFullYear() === year).length} en ${year}`],
    ['lego', lego.length, 'Lego', TYPES.lego.c, pieces ? `${compact(pieces)} pièces` : 'sets'],
    ['jeux', jeux.length, 'Jeux', TYPES.jeu.c, `${compact(plays)} partie${plays > 1 ? 's' : ''}`],
    ['lectures', readYear, 'Lectures', TYPES.livre.c, `en ${year}`]
  ];
  const detail = tab === 'lego' ? legoDetail() : tab === 'jeux' ? gamesDetail() : tab === 'lectures' ? readingStats() : collectionDetail();
  body.innerHTML = `<div class="stab" role="tablist" aria-label="Statistiques">${tiles.map(([k, n, l, c, sub]) => `<button type="button" role="tab" id="stab-${k}" class="stile" data-stab="${k}" aria-selected="${tab === k}" aria-controls="stPanel" style="--c:${c}"><b>${fmtNum(n)}</b><span class="sl">${l}</span><span class="ss">${sub}</span></button>`).join('')}</div>
    <div class="stat-detail" id="stPanel" role="tabpanel" aria-labelledby="stab-${tab}">${detail}</div>`;
}
const compact = n => n >= 1000 ? (n / 1000).toLocaleString('fr-FR', {maximumFractionDigits: 1}) + 'k' : String(n);
function readingStats(){
  const when = i => new Date(i.doneAt || i.updatedAt || 0);
  const reads = state.items.filter(i => i.status === 'termine' && isBook(i));
  const now = new Date(), cur = now.getFullYear();
  const years = [...new Set(reads.map(i => when(i).getFullYear()).concat(cur))].sort((a, b) => b - a);
  if (!years.includes(state.statYear)) state.statYear = cur;
  const y = state.statYear, mode = state.statMode === 'pages' ? 'pages' : 'count';
  const yearChips = years.length > 1 ? `<div class="chips" role="group" aria-label="Année des lectures">${years.map(yy => `<button type="button" class="chip" data-syear="${yy}" aria-pressed="${yy === y}">${yy}</button>`).join('')}</div>` : '';
  const list = reads.filter(i => when(i).getFullYear() === y).sort((a, b) => when(a) - when(b));
  if (!list.length) {
    return `<h2 class="stat-h">Lectures ${y}</h2>${yearChips}<div class="empty"><strong>Aucune lecture terminée en ${y}</strong>Range un livre ou une BD dans « Terminé » depuis sa fiche, ou importe tes lectures Goodreads depuis l’onglet Lectures.</div>`;
  }
  const val = i => mode === 'pages' ? (i.pages || 0) : 1;
  const m = Array.from({length: 12}, () => ({livre: [], bd: []}));
  list.forEach(i => m[when(i).getMonth()][i.type].push(i));
  const sum = arr => arr.reduce((t, i) => t + val(i), 0);
  const tot = k => sum(m[k].livre) + sum(m[k].bd);
  const max = Math.max(1, ...m.map((_, k) => tot(k)));
  const nl = list.filter(i => i.type === 'livre').length, nb = list.length - nl;
  const withPages = list.filter(i => i.pages), pagesTotal = withPages.reduce((t, i) => t + i.pages, 0);
  const avgPages = withPages.length ? pagesTotal / withPages.length : 0;
  const longest = withPages.reduce((a, i) => !a || i.pages > a.pages ? i : a, null);
  const missing = list.length - withPages.length;
  const lastM = y === cur ? now.getMonth() : 11;
  let best = 0; for (let k = 1; k < 12; k++) if (tot(k) > tot(best)) best = k;
  const piece = (arr, type) => { const n = sum(arr); return n ? `<span class="piece m-${type}" style="--c:${TYPES[type].c};height:${(n / max * 100).toFixed(2)}%"></span>` : ''; };
  const label = MOIS.map((mm, k) => `${mm} ${tot(k)}`).join(', ');
  const note = mode === 'pages'
    ? `${fmtNum(pagesTotal / (lastM + 1))} pages par mois en moyenne${y === cur ? ' depuis janvier' : ''} · meilleur mois : ${MOIS[best].toLowerCase()} (${fmtNum(tot(best))} p.)${missing ? ` · ${missing} lecture${missing > 1 ? 's' : ''} sans nombre de pages, non comptée${missing > 1 ? 's' : ''}` : ''}`
    : `${(list.length / (lastM + 1)).toLocaleString('fr-FR', {maximumFractionDigits: 1})} par mois en moyenne${y === cur ? ' depuis janvier' : ''} · meilleur mois : ${MOIS[best].toLowerCase()} (${tot(best)})`;
  // genres
  const gc = {}; list.forEach(i => { const g = i.genre || ''; gc[g] = (gc[g] || 0) + 1; });
  const grows = Object.entries(gc).sort((a, b) => (a[0] === '') - (b[0] === '') || b[1] - a[1]);
  const gmax = Math.max(...grows.map(r => r[1]));
  return `<h2 class="stat-h">Lectures ${y}</h2>${yearChips}<div style="display:flex;flex-direction:column;gap:16px;margin-top:12px">
    <div class="tiles">
      <div class="tile"><b>${list.length}</b><span>${list.length > 1 ? 'lectures' : 'lecture'}</span></div>
      <div class="tile"><b>${nl}</b><span><i class="sw" style="--c:${TYPES.livre.c}"></i>${nl > 1 ? 'livres' : 'livre'}</span></div>
      <div class="tile"><b>${nb}</b><span><i class="sw m-bd" style="--c:${TYPES.bd.c}"></i>BD</span></div>
    </div>
    <div class="tiles">
      <div class="tile"><b>${withPages.length ? compact(pagesTotal) : '—'}</b><span>pages lues</span></div>
      <div class="tile"><b>${withPages.length ? fmtNum(avgPages) : '—'}</b><span>pages par livre</span></div>
      ${longest ? `<button type="button" class="tile tile-link" data-open="${esc(longest.id)}" aria-label="Plus long : ${esc(titleOf(longest))}, ${longest.pages} pages. Ouvrir la fiche"><b>${fmtNum(longest.pages)}</b><span>plus long</span><span class="tile-sub">${esc(titleOf(longest))}</span></button>` : '<div class="tile"><b>—</b><span>plus long</span></div>'}
    </div>
    ${missing ? `<p class="chart-note">${missing} lecture${missing > 1 ? 's' : ''} sans nombre de pages. Complète-les dans la fiche, ou avec « Compléter mes fiches » dans ton compte.</p>` : ''}
    <div class="chart">
      <div class="top"><h2>Par mois</h2>
        <div class="mini-seg" role="group" aria-label="Compter en"><button type="button" data-smode="count" aria-pressed="${mode === 'count'}">Lectures</button><button type="button" data-smode="pages" aria-pressed="${mode === 'pages'}">Pages</button></div></div>
      <div class="legend" aria-hidden="true"><span><i class="sw" style="--c:${TYPES.livre.c}"></i>Livres</span><span><i class="sw m-bd" style="--c:${TYPES.bd.c}"></i>BD</span></div>
      <div class="cols" role="img" aria-label="${mode === 'pages' ? 'Pages lues' : 'Lectures terminées'} par mois en ${y} : ${esc(label)}">
        ${m.map((x, k) => `<button type="button" class="col" data-smonth="${k}" ${tot(k) ? '' : 'disabled'} aria-hidden="true" tabindex="-1"><span class="n">${tot(k) ? (mode === 'pages' ? compact(tot(k)) : tot(k)) : ''}</span><span class="bar">${piece(x.bd, 'bd')}${piece(x.livre, 'livre')}</span></button>`).join('')}
      </div>
      <div class="mos" aria-hidden="true">${MOIS.map((mm, k) => `<span class="${y === cur && k === lastM ? 'now' : ''}">${mm[0]}</span>`).join('')}</div>
      <p class="chart-note">${note}</p>
    </div>
    <div class="chart">
      <div class="top"><h2>Par genre</h2><span class="sub">${list.length - (gc[''] || 0)} classée${list.length - (gc[''] || 0) > 1 ? 's' : ''} sur ${list.length}</span></div>
      <ul class="genres">${grows.map(([g, n]) => `<li class="${g ? '' : 'todo'}"><span class="gl">${g ? GENRES[g] : 'À classer'}</span><span class="gb"><i style="width:${(n / gmax * 100).toFixed(1)}%"></i></span><span class="gn">${n}</span></li>`).join('')}</ul>
      ${gc[''] ? '<p class="chart-note">Choisis le genre dans la fiche du livre pour classer les autres.</p>' : ''}
    </div>
    <div class="months">
      ${m.map((x, k) => ({x, k})).filter(o => o.x.livre.length + o.x.bd.length).reverse().map(({x, k}) => `<section class="mrow" id="sm-${k}" aria-labelledby="smh-${k}">
        <div class="mhead"><h3 id="smh-${k}">${MOIS[k]}</h3><span>${[x.livre.length ? plur(x.livre.length, 'livre', 'livres') : '', x.bd.length ? `${x.bd.length} BD` : '', [...x.livre, ...x.bd].some(i => i.pages) ? `${fmtNum([...x.livre, ...x.bd].reduce((t, i) => t + (i.pages || 0), 0))} p.` : ''].filter(Boolean).join(' · ')}</span></div>
        <ul class="mlist">${[...x.livre, ...x.bd].sort((a, b) => when(a) - when(b)).map(i => `<li><button type="button" class="mitem" data-open="${esc(i.id)}"><i class="sw${i.type === 'bd' ? ' m-bd' : ''}" style="--c:${TYPES[i.type].c}" aria-label="${TYPES[i.type].label}"></i><span class="t">${esc(titleOf(i))}${i.detail ? ', ' + esc(i.detail) : ''}</span><span class="w">${esc(i.creator || '')}${i.pages ? ` · ${i.pages} p.` : ''}</span></button></li>`).join('')}</ul>
      </section>`).join('')}
    </div>
  </div>`;
}

/* ---------- Goodreads import (CSV export) ---------- */
function parseCSV(text, delim = ','){
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const grDate = s => { const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})/.exec((s || '').trim()); return m ? new Date(+m[1], +m[2] - 1, +m[3], 12).getTime() : null; };
/* ---------- Myludo import (JSON export, CSV accepted) ----------
   Keys seen in Myludo exports: ID, Titre, Sous-titre, Édition (year), Type (basegame, standalone,
   extension), Joueur(s) "2 — 4", Durée 90 or "30 — 45", Gamme(s), EAN. Flags vary, so they are read loosely. */
const ml = { games: [], withExt: false, busy: false };
const plain = k => String(k).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const mlKey = (o, rx) => { const k = Object.keys(o).find(k => rx.test(plain(k))); return k === undefined ? undefined : o[k]; };
const mlRange = v => v == null || v === '' ? '' : String(v).replace(/\s*[—–]\s*|\s+-\s+/g, ' à ').trim();
const truthy = v => v === true || v === 1 || /^(1|oui|yes|true|x|vrai)$/i.test(String(v ?? '').trim());
function mlParse(text){
  const t = text.replace(/^﻿/, '').trim();
  let rows;
  if (t.startsWith('[') || t.startsWith('{')) {
    const j = JSON.parse(t);
    rows = Array.isArray(j) ? j : (j.games || j.jeux || j.items || Object.values(j).find(Array.isArray) || []);
  } else {
    const first = t.split('\n')[0], d = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
    const r = parseCSV(t, d), h = (r[0] || []).map(x => x.trim());
    rows = r.slice(1).filter(x => x.length > 1).map(x => Object.fromEntries(h.map((k, i) => [k, x[i]])));
  }
  if (!rows.length || !rows.some(o => o && typeof o === 'object' && mlKey(o, /^(titre|title|nom|name)$/) !== undefined)) return null;
  return rows.map(o => {
    const title = String(mlKey(o, /^(titre|title|nom|name)$/) ?? '').trim(), sub = String(mlKey(o, /^sous-?titre$/) ?? '').trim();
    const kind = plain(mlKey(o, /^type$/) ?? '');
    const playsRaw = mlKey(o, /parties|nb.*jou|played|plays/);
    return {
      id: String(mlKey(o, /^id$/) ?? '').trim(), title: sub ? `${title} : ${sub}` : title, kind, ext: /extension|expansion/.test(kind),
      year: +(mlKey(o, /^edition$/) ?? mlKey(o, /annee|year/)) || null,
      players: mlRange(mlKey(o, /^joueur/)), time: mlRange(mlKey(o, /^duree/)),
      line: [].concat(mlKey(o, /^gamme/) ?? []).filter(Boolean).join(', '),
      ean: [].concat(mlKey(o, /^ean$/) ?? []).map(String).filter(Boolean)[0] || null,
      wish: truthy(mlKey(o, /envie|souhait|wish/)), plays: Math.max(0, parseInt(playsRaw, 10) || 0) };
  }).filter(g => g.title);
}
const mlFind = g => find('ml-' + g.id) || state.items.find(i => i.type === 'jeu' && (i.title || '').toLowerCase() === g.title.toLowerCase());
function mlRender(msg){
  const box = $('mlBox'); box.hidden = false;
  if (msg) { box.innerHTML = `<p>${msg}</p><div class="acts"><button type="button" class="link" data-ml="close">Fermer</button></div>`; return; }
  const exts = ml.games.filter(g => g.ext).length;
  const pick = ml.games.filter(g => ml.withExt || !g.ext);
  const fresh = pick.filter(g => !mlFind(g)), known = pick.length - fresh.length, wish = fresh.filter(g => g.wish).length;
  box.innerHTML = `<div class="top"><h2>Import Myludo</h2><span class="sub">${ml.games.length} fiche${ml.games.length > 1 ? 's' : ''} dans le fichier</span></div>
    ${exts ? `<label class="check"><input type="checkbox" id="mlExt"${ml.withExt ? ' checked' : ''}> Importer aussi ${exts > 1 ? `les ${exts} extensions` : 'l’extension'}</label>` : ''}
    <p>${fresh.length ? `<strong>${fresh.length} jeu${fresh.length > 1 ? 'x' : ''} à ajouter</strong> : ${fresh.length - wish} dans ta collection${wish ? `, ${wish} dans tes envies` : ''}.` : '<strong>Aucun nouveau jeu.</strong>'}${known ? ` ${known} déjà là : je complète leurs fiches, sans doublon.` : ''}</p>
    ${fresh.length ? `<ol>${fresh.slice(0, 5).map(g => `<li>${esc(g.title)}${g.players ? ` · ${esc(g.players)} joueurs` : ''}${g.time ? ` · ${esc(g.time)} min` : ''}</li>`).join('')}${fresh.length > 5 ? `<li style="list-style:none;color:var(--muted)">et ${fresh.length - 5} autres</li>` : ''}</ol>` : ''}
    <div class="acts">${fresh.length || known ? `<button type="button" class="btn sun" data-ml="go">${fresh.length ? `Importer ${fresh.length} jeu${fresh.length > 1 ? 'x' : ''}` : 'Compléter les fiches'}</button>` : ''}<button type="button" class="link" data-ml="close">Annuler</button></div>`;
}
async function mlImport(){
  if (ml.busy || !store) return;
  ml.busy = true;
  const pick = ml.games.filter(g => ml.withExt || !g.ext), now = Date.now();
  let added = 0, filled = 0, fail = 0;
  for (const g of pick) {
    $('mlBox').innerHTML = `<p class="busy"><span class="spin"></span>Import en cours : ${added + filled + fail} / ${pick.length}</p>`;
    const ex = { players: g.players || undefined, time: g.time || undefined, myludo: g.id || undefined, ean: g.ean || undefined, kind: g.kind || undefined };
    const it = mlFind(g);
    if (it) {
      const extra = { ...ex, ...(it.extra || {}) }, patch = {};
      if (JSON.stringify(extra) !== JSON.stringify(it.extra || {})) patch.extra = extra;
      if (!it.pubYear && g.year) patch.pubYear = g.year;
      if (!it.plays && g.plays) patch.plays = g.plays;
      if (Object.keys(patch).length) { save(it.id, patch); filled++; }
      continue;
    }
    try {
      await store.put(g.id ? 'ml-' + g.id : store.newId(), { type: 'jeu', owned: !g.wish, ownedAt: g.wish ? null : now, status: g.wish ? 'pile' : 'collection',
        title: g.title.slice(0, 200), creator: '', detail: g.ext ? ['Extension', g.line].filter(Boolean).join(' · ').slice(0, 80) : '', note: 'Importé de Myludo',
        photo: null, pubYear: g.year, plays: g.plays, extra: JSON.parse(JSON.stringify(ex)), source: 'myludo', createdAt: now, updatedAt: now });
      added++;
    } catch (e) { fail++; }
    await new Promise(r => setTimeout(r, 60));
  }
  ml.busy = false;
  state.colFilter = 'jeu'; renderAll();
  mlRender(`<strong>${added} jeu${added > 1 ? 'x' : ''} ajouté${added > 1 ? 's' : ''}</strong>${filled ? `, ${filled} fiche${filled > 1 ? 's' : ''} complétée${filled > 1 ? 's' : ''}` : ''}.${fail ? ` ${fail} en échec : relance l’import pour les reprendre.` : ''} Les images arriveront avec la recherche automatique des jeux ; en attendant, ajoute une photo depuis la fiche si tu veux.`);
}
$('mlBtn').onclick = () => { if (!store) { toast('Encore un instant, tes fiches se chargent.'); return; } $('mlFile').click(); };
$('mlFile').onchange = async e => {
  const f = e.target.files && e.target.files[0]; e.target.value = ''; if (!f) return;
  if (/\.xlsx?$/i.test(f.name)) { mlRender('Les fichiers Excel ne sont pas lus. Dans Myludo, choisis l’export JSON (ou CSV).'); return; }
  try {
    const games = mlParse(await f.text());
    if (!games) { mlRender('Ce fichier ne ressemble pas à un export Myludo. Choisis l’export JSON de ta ludothèque.'); return; }
    ml.games = games; ml.withExt = false; mlRender(); $('mlBox').scrollIntoView({behavior: 'smooth', block: 'nearest'});
  } catch (err) { mlRender('Impossible de lire ce fichier. Choisis l’export JSON de ta ludothèque Myludo.'); }
};
$('mlBox').addEventListener('change', e => { if (e.target.id === 'mlExt') { ml.withExt = e.target.checked; mlRender(); } });
$('mlBox').addEventListener('click', e => { const b = e.target.closest('[data-ml]'); if (!b) return;
  if (b.dataset.ml === 'go') mlImport(); else if (!ml.busy) { $('mlBox').hidden = true; $('mlBox').innerHTML = ''; } });

const gr = { books: [], year: null, busy: false };
function grParse(text){
  const rows = parseCSV(text.replace(/^﻿/, ''));
  const head = (rows[0] || []).map(h => h.trim());
  const col = n => head.indexOf(n);
  if (col('Title') < 0 || col('Exclusive Shelf') < 0) return null;
  const get = (r, n) => col(n) < 0 ? '' : (r[col(n)] || '').trim();
  return rows.slice(1).filter(r => r.length > 2 && get(r, 'Exclusive Shelf') === 'read').map(r => {
    let title = get(r, 'Title'), detail = '';
    const m = /\s*\(([^()]*#[^()]*)\)\s*$/.exec(title);
    if (m) { detail = m[1].slice(0, 80); title = title.slice(0, m.index); }
    const tags = (get(r, 'Bookshelves') + ' ' + get(r, 'Binding')).toLowerCase();
    return { gid: get(r, 'Book Id').replace(/\D/g, ''), title: title.slice(0, 200), detail,
      creator: get(r, 'Author').slice(0, 200), readAt: grDate(get(r, 'Date Read')), addedAt: grDate(get(r, 'Date Added')),
      pages: +get(r, 'Number of Pages') || null, pubYear: +(get(r, 'Original Publication Year') || get(r, 'Year Published')) || null,
      publisher: get(r, 'Publisher').slice(0, 120) || null, genre: genreFrom(get(r, 'Bookshelves')), isbn: (get(r, 'ISBN13').replace(/\D/g, '').match(/^97[89]\d{10}$/) || [null])[0],
      get doneAt(){ return this.readAt || this.addedAt; }, get byAdded(){ return !this.readAt && !!this.addedAt; },
      type: /\b(bd|comics?|graphic|manga|bande)/.test(tags) ? 'bd' : 'livre' };
  });
}
function grKnown(b){
  const t = b.title.toLowerCase();
  return state.items.some(i => i.id === 'gr-' + b.gid || ((i.title || '').toLowerCase() === t && SHELVES.includes(i.status)));
}
function grRender(msg){
  const box = $('grBox'); box.hidden = false;
  if (msg) { box.innerHTML = `<p>${msg}</p><div class="acts"><button type="button" class="link" data-gr="close">Fermer</button></div>`; return; }
  const years = {}; let undated = 0;
  gr.books.forEach(b => { if (b.doneAt) { const y = new Date(b.doneAt).getFullYear(); years[y] = (years[y] || 0) + 1; } else undated++; });
  const ys = Object.keys(years).sort((a, b) => b - a);
  if (!ys.length) { grRender(`J’ai trouvé ${gr.books.length} livres lus, mais aucun n’a de date de lecture ni d’ajout. Vérifie que tu as bien choisi le fichier d’export d’origine, sans l’ouvrir dans Excel ou Numbers.`); return; }
  if (!gr.year || !years[gr.year]) gr.year = ys.includes(String(new Date().getFullYear())) ? String(new Date().getFullYear()) : ys[0];
  const pick = gr.books.filter(b => b.doneAt && String(new Date(b.doneAt).getFullYear()) === gr.year);
  const fresh = pick.filter(b => !grKnown(b)), bd = fresh.filter(b => b.type === 'bd').length, added = fresh.filter(b => b.byAdded).length;
  const fill = grFillable(pick);
  box.innerHTML = `<div class="top"><h2>Import Goodreads</h2><span class="sub">${gr.books.length} lus au total</span></div>
    <div class="field"><label for="grYear">Année de lecture</label>
      <select id="grYear">${ys.map(y => `<option value="${y}"${y === gr.year ? ' selected' : ''}>${y} · ${years[y]} livre${years[y] > 1 ? 's' : ''} lu${years[y] > 1 ? 's' : ''}</option>`).join('')}</select></div>
    <p><strong>${fresh.length} à ajouter</strong> dans « Terminé »${bd ? ` (dont ${bd} rangés en BD d’après tes étagères Goodreads)` : ''}${pick.length - fresh.length ? `. ${pick.length - fresh.length} y sont déjà, je les saute` : ''}.${added ? ` ${added} n’ont pas de date de lecture : je prends leur date d’ajout dans Goodreads.` : ''}${undated ? ` ${undated} livres sans aucune date sont ignorés.` : ''}${fill.length ? ` ${fill.length} fiche${fill.length > 1 ? 's' : ''} déjà importée${fill.length > 1 ? 's' : ''} seront complétée${fill.length > 1 ? 's' : ''} (pages, année, éditeur).` : ''}</p>
    ${fresh.length ? `<ol>${fresh.slice(0, 5).map(b => `<li>${esc(b.title)} · ${esc(b.creator)}</li>`).join('')}${fresh.length > 5 ? `<li style="list-style:none;color:var(--muted)">et ${fresh.length - 5} autres</li>` : ''}</ol>` : ''}
    <div class="acts">${fresh.length || fill.length ? `<button type="button" class="btn sun" data-gr="go">${fresh.length ? `Importer ${fresh.length} livre${fresh.length > 1 ? 's' : ''}` : `Compléter ${fill.length} fiche${fill.length > 1 ? 's' : ''}`}</button>` : ''}<button type="button" class="link" data-gr="close">Annuler</button></div>`;
}
function grFillable(books){
  const byTitle = b => state.items.find(i => SHELVES.includes(i.status) && (i.title || '').toLowerCase() === b.title.toLowerCase());
  return books.map(b => ({b, it: find('gr-' + b.gid) || byTitle(b)})).filter(({b, it}) => it &&
    ((!it.pages && b.pages) || (!it.pubYear && b.pubYear) || (!it.publisher && b.publisher) || (!it.isbn && b.isbn) || (!it.genre && b.genre)));
}
async function grImport(){
  if (gr.busy || !store) return;
  const inYear = gr.books.filter(b => b.doneAt && String(new Date(b.doneAt).getFullYear()) === gr.year);
  const fill = grFillable(inYear);
  for (const {b, it} of fill) {
    const patch = {};
    if (!it.pages && b.pages) patch.pages = b.pages;
    if (!it.pubYear && b.pubYear) patch.pubYear = b.pubYear;
    if (!it.publisher && b.publisher) patch.publisher = b.publisher;
    if (!it.isbn && b.isbn) patch.isbn = b.isbn;
    if (!it.genre && b.genre) patch.genre = b.genre;
    save(it.id, patch);
  }
  const pick = inYear.filter(b => !grKnown(b));
  gr.busy = true; let done = 0;
  const now = Date.now();
  for (const b of pick) {
    $('grBox').innerHTML = `<p class="busy"><span class="spin"></span>Import en cours : ${done} / ${pick.length}</p>`;
    const id = b.gid ? 'gr-' + b.gid : store.newId();
    try {
      await store.put(id, { type: b.type, status: 'termine', title: b.title, creator: b.creator, detail: b.detail,
        note: 'Importé de Goodreads', photo: null, createdAt: b.addedAt || b.doneAt, updatedAt: now, doneAt: b.doneAt, source: 'goodreads',
        pages: b.pages, pubYear: b.pubYear, publisher: b.publisher, isbn: b.isbn, genre: b.genre });
      done++;
    } catch (e) {
      gr.busy = false;
      grRender(e && e.code === 'resource_exhausted' ? `${done} livres importés, puis le serveur a demandé une pause. Relance l’import dans une minute : les livres déjà importés seront sautés.` : `${done} livres importés, puis l’enregistrement a échoué. Relance l’import pour finir.`);
      return;
    }
    await new Promise(r => setTimeout(r, 80));
  }
  gr.busy = false;
  state.shelf = 'termine'; renderShelf();
  grRender(`<strong>${done} livre${done > 1 ? 's' : ''} ajouté${done > 1 ? 's' : ''}</strong> à l’étagère « Terminé » pour ${gr.year}${fill.length ? `, ${fill.length} fiche${fill.length > 1 ? 's' : ''} complétée${fill.length > 1 ? 's' : ''}` : ''}.`);
}
$('grBtn').onclick = () => { if (!store) { toast('Encore un instant, tes fiches se chargent.'); return; } $('grFile').click(); };
$('grFile').onchange = async e => {
  const f = e.target.files && e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const books = grParse(await f.text());
    if (!books) { grRender('Ce fichier ne ressemble pas à un export Goodreads. Choisis le fichier goodreads_library_export.csv.'); return; }
    gr.books = books; gr.year = null; grRender(); $('grBox').scrollIntoView({behavior: 'smooth', block: 'nearest'});
  } catch (err) { grRender('Impossible de lire ce fichier.'); }
};
$('grBox').addEventListener('change', e => { if (e.target.id === 'grYear') { gr.year = e.target.value; grRender(); } });
$('grBox').addEventListener('click', e => { const b = e.target.closest('[data-gr]'); if (!b) return;
  if (b.dataset.gr === 'go') grImport(); else if (!gr.busy) { $('grBox').hidden = true; $('grBox').innerHTML = ''; } });

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.id === 'sEdit') { if (state.editOpen) flushSave(); state.editOpen = !state.editOpen; refreshSheet(); if (state.editOpen) setTimeout(() => $('fTitle') && $('fTitle').focus({preventScroll: true}), 30); return; }
  if (t.dataset.gtog) { const id = t.dataset.gtog; state.giftOpen.has(id) ? state.giftOpen.delete(id) : state.giftOpen.add(id); renderGifts(); return; }
  if (t.dataset.open) { openSheet(t.dataset.open); return; }
  if (t.dataset.go) { setView(t.dataset.go); return; }
  if (t.dataset.filter) { state.filter = t.dataset.filter; renderPile(); return; }
  if (t.dataset.cfilter) { state.colFilter = t.dataset.cfilter; renderCollection(); return; }
  if (t.dataset.env) { setEnvTab(t.dataset.env); return; }
  if (t.dataset.own && state.openId) { flushSave(); setOwned(state.openId, t.dataset.own === '1', !!t.dataset.close); return; }
  if (t.dataset.cond && state.openId) { const it = find(state.openId); save(state.openId, {cond: it && it.cond === t.dataset.cond ? null : t.dataset.cond}); renderAll(); return; }
  if (t.dataset.format && state.openId) { const it = find(state.openId); save(state.openId, {format: it && it.format === t.dataset.format ? null : t.dataset.format}); renderAll(); return; }
  if (t.dataset.plays && state.openId) { const it = find(state.openId); if (it) { save(state.openId, {plays: Math.max(0, (it.plays || 0) + (+t.dataset.plays))}); renderAll(); } return; }
  if (t.dataset.shelf) { state.shelf = t.dataset.shelf; renderShelf(); return; }
  if (t.dataset.syear) { state.statYear = +t.dataset.syear; renderStats(); return; }
  if (t.dataset.smode) { state.statMode = t.dataset.smode; renderStats(); return; }
  if (t.dataset.stab) { state.statTab = t.dataset.stab; renderStats(); return; }
  if (t.dataset.smonth) { const el = $('sm-' + t.dataset.smonth); if (el) el.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start'}); return; }
  if (t.dataset.type && state.openId) { save(state.openId, {type: t.dataset.type}); renderAll(); return; }
  if (t.dataset.move && state.openId) { move(state.openId, t.dataset.move); return; }
  const act = t.dataset.act;
  if (act === 'photo') { if (!store) return; setMenu(true); }
  else if (act === 'library') { state.camTarget = null; $('lib').click(); }
  else if (act === 'zoom' && state.openId) { const it = find(state.openId); const src = it && ((it.coverFrom === 'bgg' && it.extra && it.extra.bigImg) || it.photo || state.previews[it.id]); if (src) openPhoto(src, t); }
  else if (act === 'close') closeSheet();
  else if (act === 'gone' && state.openId) { flushSave(); markGone(state.openId); }
  else if (act === 'cover' && state.openId) { flushSave(); delete state.idNote[state.openId]; const it = find(state.openId); if (it && it.type === 'jeu') gameEnrich(state.openId, true); else autoEnrich(state.openId, true); }
  else if (act === 'uncover' && state.openId) {
    const it = find(state.openId); const patch = {photo: null, coverFrom: 'none'};
    if (it && it.extra && (it.extra.bgg || it.extra.bigImg)) { const extra = {...it.extra}; delete extra.bgg; delete extra.bigImg; patch.extra = extra; }
    delete state.idNote[state.openId]; save(state.openId, patch); renderAll();
    toast(it && it.type === 'jeu' ? 'Image retirée. Tu peux ajouter une photo ou corriger le titre puis relancer la recherche.' : 'Couverture retirée. Tu peux ajouter une photo ou relancer la recherche.');
  }
  else if (act === 'del') { state.delArmed = true; refreshSheet(); }
  else if (act === 'del-no') { state.delArmed = false; refreshSheet(); }
  else if (act === 'del-yes') { const id = state.openId; clearTimeout(saveTimer); state.openId = null; $('sheetWrap').hidden = true; document.body.style.overflow = '';
    const gone = find(id); pendingNew.delete(id); state.items = state.items.filter(i => i.id !== id); store.remove(id, gone && gone.photo).catch(() => toast('Suppression impossible. Réessaie.')); renderAll(); toast('Fiche supprimée'); }
});
function setAddTo(to){
  state.addTo = ['envie', 'cadeau'].includes(to) ? to : 'collection';
  document.querySelectorAll('[data-to]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.to === state.addTo)));
}
const ADDED_TO = { collection: 'à ta collection', envie: 'à tes envies', cadeau: 'à ta liste cadeaux' };
function setMenu(open){
  if (open) setAddTo(state.view === 'envies' ? (state.envTab === 'gifts' ? 'cadeau' : 'envie') : 'collection');
  $('addMenu').hidden = !open; $('fab').setAttribute('aria-expanded', String(open));
  if (open) $('addMenu').querySelector('[data-add]').focus({preventScroll: true});
}
$('fab').onclick = () => { if (!store) { toast('Encore un instant, tes fiches se chargent.'); return; } openAdd(); };
$('addMenu').addEventListener('click', e => {
  const to = e.target.closest('[data-to]'); if (to) { setAddTo(to.dataset.to); return; }
  const b = e.target.closest('[data-add]'); if (!b) return;
  setMenu(false); state.camTarget = null;
  if (b.dataset.add === 'scan') openScanner();
  else if (b.dataset.add === 'lego') openCatalog();
  else if (b.dataset.add === 'bgg') openGameSearch();
  else if (b.dataset.add === 'link') openLinkSheet();
  else if (b.dataset.add === 'cam') $('cam').click(); else if (b.dataset.add === 'lib') $('lib').click(); else addManual();
});
document.addEventListener('pointerdown', e => { if (!$('addMenu').hidden && !e.target.closest('#addMenu, #fab')) setMenu(false); });
$('cam').onchange = $('lib').onchange = e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) onPhoto(f); };
$('q').oninput = e => { state.q = e.target.value; renderPile(); };
// Every search field gets a ✕ that empties it in one touch, shown only when there is something to clear.
// Fields added later (sheets) get theirs as soon as they appear.
const CLR = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
function addClear(root){
  root.querySelectorAll('.search input:not([data-clr])').forEach(inp => {
    inp.dataset.clr = '1';
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'clr'; b.innerHTML = CLR; b.hidden = !inp.value;
    b.setAttribute('aria-label', 'Effacer la recherche');
    inp.after(b);
  });
}
document.addEventListener('input', e => { const b = e.target.closest('.search') && e.target.nextElementSibling; if (b && b.classList.contains('clr')) b.hidden = !e.target.value; });
document.addEventListener('click', e => {
  const b = e.target.closest('.search .clr'); if (!b) return;
  const inp = b.previousElementSibling;
  inp.value = ''; b.hidden = true;
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.focus();
});
addClear(document);
new MutationObserver(() => addClear(document)).observe(document.body, { childList: true, subtree: true });
$('cq').oninput = e => { state.cq = e.target.value; renderCollection(); };
$('colSort').onchange = e => { state.colSort = e.target.value; setPref('colSort', state.colSort); renderCollection(); };
document.querySelector('.viewtog').onclick = e => { const b = e.target.closest('[data-cview]'); if (!b) return; state.colView = b.dataset.cview; setPref('colView', state.colView); renderCollection(); };
$('sheetWrap').addEventListener('click', e => { if (e.target === $('sheetWrap')) closeSheet(); });
$('sheet').addEventListener('change', e => { if (e.target.id === 'fDetail' && state.openId) { const it = find(state.openId); if (it && it.type === 'lego') { flushSave(); legoEnrich(state.openId); } } });
$('sheet').addEventListener('input', e => { if (e.target.id === 'fLink') linkButton();
  if (e.target.id === 'fDone') { scheduleSave(); return; }
  if (['fTitle','fCreator','fDetail','fNote','fPages','fGenre','fPrice','fLink'].includes(e.target.id)) { scheduleSave(); $('sheetTitle').textContent = $('fTitle').value.trim() || 'Nouvelle envie'; $('sCreator').textContent = $('fCreator').value; } });
$('sheet').addEventListener('click', e => { if (e.target.closest('#sClose')) closeSheet(); if (e.target.closest('#sPhoto')) { flushSave(); state.camTarget = state.openId; $('lib').click(); } });
let lbReturn = null;
function openPhoto(src, from){ lbReturn = from || null; const big = RB_THUMB.exec(src || ''); $('lbImg').src = big ? `${big[1]}/1000x800p.jpg` : src; $('lightbox').hidden = false; $('lbClose').focus({preventScroll: true}); }
function closePhoto(){ if ($('lightbox').hidden) return false; $('lightbox').hidden = true; $('lbImg').removeAttribute('src'); if (lbReturn && document.contains(lbReturn)) lbReturn.focus({preventScroll: true}); lbReturn = null; return true; }
$('lightbox').addEventListener('click', e => { e.stopPropagation(); closePhoto(); });
document.addEventListener('keydown', e => { if (e.key !== 'Escape') return; if (!$('scanner').hidden) { closeScanner(); return; } if (closePhoto()) return; if (!$('addMenu').hidden) { setMenu(false); $('fab').focus(); return; } if (state.openId || state.accountOpen || state.catalogOpen || state.gameSearchOpen || state.linkOpen || state.addOpen) closeSheet(); });
window.addEventListener('hashchange', () => setView(location.hash.slice(1)));
$('copyGifts').onclick = () => {
  const text = giftText(), ta = $('giftText');
  const fallback = () => { ta.value = text; ta.hidden = false; ta.focus(); ta.select(); toast('Sélectionne le texte et copie-le.'); };
  try { navigator.clipboard.writeText(text).then(() => toast('Liste copiée. Colle-la dans un message.'), fallback); } catch (err) { fallback(); }
};

/* ---------- shared gift list (public link) ---------- */
let giftLink = null, giftLinkArmed = false;
const newToken = () => { const a = new Uint8Array(18); crypto.getRandomValues(a); return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const giftUrl = t => new URL('cadeaux.html#' + t, location.href.split('#')[0]).href;
let giftLinkSeen = null;
function renderGiftLink(){
  $('shareLabel').textContent = giftLink ? 'Partager le lien' : 'Créer le lien de partage';
  // Once the list is shared, the panel shrinks to its share button; the settings fold away.
  const linked = !!giftLink;
  $('giftIntro').hidden = linked; $('giftLinkInfo').hidden = linked;
  $('giftPanel').classList.toggle('compact', linked);
  if (giftLinkSeen !== linked) { $('giftMore').open = !linked; giftLinkSeen = linked; }
  if (document.activeElement !== $('giftTitle')) $('giftTitle').value = giftLink ? giftLink.title : '';
  $('newGiftLink').hidden = !giftLink;
  $('newGiftLink').textContent = giftLinkArmed ? 'Confirmer : l’ancien lien ne marchera plus' : 'Changer le lien';
}
async function loadGiftLink(){
  try { const { data } = await sb.from('gift_lists').select('token,title').maybeSingle(); giftLink = data || null; } catch (e) {}
  renderGiftLink();
}
async function shareText(url, title){
  if (navigator.share) {
    try { await navigator.share({ title, text: `${title} : mes idées de cadeaux`, url }); return; }
    catch (e) { if (e && e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Lien copié. Colle-le dans un message.'); }
  catch (e) { const ta = $('giftText'); ta.value = url; ta.hidden = false; ta.focus(); ta.select(); toast('Sélectionne le lien et copie-le.'); }
}
$('shareGifts').onclick = async () => {
  if (!sb || !user) return;
  if (giftLink) { shareText(giftUrl(giftLink.token), giftLink.title); return; }
  // First time: create the link, then a second tap shares it (iOS only opens the share sheet straight from a tap).
  const title = $('giftTitle').value.trim() || 'Ma liste cadeaux';
  const { data, error } = await sb.from('gift_lists').insert({ user_id: user.id, token: newToken(), title }).select('token,title').single();
  if (error) { toast('Création du lien impossible. Vérifie ta connexion et réessaie.'); return; }
  giftLink = data; renderGiftLink();
  toast('Lien créé. Touche « Partager le lien » pour l’envoyer.');
};
$('giftTitle').addEventListener('change', async () => {
  const title = $('giftTitle').value.trim().slice(0, 80) || 'Ma liste cadeaux';
  if (!giftLink) return;
  const { error } = await sb.from('gift_lists').update({ title }).eq('user_id', user.id);
  if (error) toast('Titre non enregistré. Réessaie.'); else { giftLink.title = title; toast('Titre enregistré'); }
});
$('newGiftLink').onclick = async () => {
  if (!giftLink) return;
  if (!giftLinkArmed) { giftLinkArmed = true; renderGiftLink(); setTimeout(() => { giftLinkArmed = false; renderGiftLink(); }, 6000); return; }
  giftLinkArmed = false;
  const token = newToken();
  const { error } = await sb.from('gift_lists').update({ token }).eq('user_id', user.id);
  if (error) { toast('Changement impossible. Réessaie.'); renderGiftLink(); return; }
  giftLink.token = token; renderGiftLink();
  toast('Nouveau lien créé. L’ancien ne s’ouvre plus.');
};

/* ---------- barcode scan (ISBN) ---------- */
const ZXING_URL = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
let zxingLoad = null;
function loadZXing(){
  if (window.ZXing) return Promise.resolve(window.ZXing);
  return zxingLoad || (zxingLoad = new Promise((res, rej) => {
    const sc = document.createElement('script'); sc.src = ZXING_URL; sc.async = true;
    sc.onload = () => window.ZXing ? res(window.ZXing) : rej(new Error('zxing'));
    sc.onerror = () => { zxingLoad = null; rej(new Error('zxing')); };
    document.head.appendChild(sc);
  }));
}
function zxingReader(Z){
  const hints = new Map();
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A]);
  hints.set(Z.DecodeHintType.TRY_HARDER, true);
  const reader = new Z.MultiFormatReader(); reader.setHints(hints);
  return canvas => { try { return reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)))).getText(); } catch (e) { return null; } };
}
const check13 = b => String((10 - [...b].reduce((t, d, i) => t + (+d) * (i % 2 ? 3 : 1), 0) % 10) % 10);
function toIsbn13(raw){
  const v = String(raw || '').toUpperCase().replace(/[^0-9X]/g, '');
  if (/^97[89]\d{10}$/.test(v)) return check13(v.slice(0, 12)) === v[12] ? v : null;
  if (/^\d{9}[\dX]$/.test(v)) { const sum = [...v].reduce((t, c, i) => t + (c === 'X' ? 10 : +c) * (10 - i), 0); if (sum % 11) return null; const b = '978' + v.slice(0, 9); return b + check13(b); }
  return null;
}
// Only Google Books categories are reliable enough to call something a comic;
// Open Library mixes the subjects of every edition (a novel's comic adaptation, for one).
const BD_RX = /comics|graphic novel|bande[s]?[ -]dessin|manga/i;
async function lookupIsbn(isbn){
  try {
    const d = await fetchJSON(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
    const b = d && d['ISBN:' + isbn];
    if (b && b.title) return {
      title: b.title, creator: (b.authors || []).map(a => a.name).join(', '),
      photo: b.cover ? (b.cover.large || b.cover.medium || null) : null, coverFrom: 'openlibrary' };
  } catch (e) {}
  try {
    const p = new URLSearchParams({q: 'isbn:' + isbn, maxResults: '1', fields: 'items(id,volumeInfo(title,subtitle,authors,imageLinks,categories))'});
    if (GOOGLE_BOOKS_KEY) p.set('key', GOOGLE_BOOKS_KEY);
    const d = await fetchJSON('https://www.googleapis.com/books/v1/volumes?' + p);
    const v = d.items && d.items[0], vi = v && v.volumeInfo;
    if (vi && vi.title) return {
      title: vi.title, creator: (vi.authors || []).join(', '),
      photo: vi.imageLinks ? `https://books.google.com/books/content?id=${encodeURIComponent(v.id)}&printsec=frontcover&img=1&zoom=1` : null, coverFrom: 'googlebooks',
      type: BD_RX.test((vi.categories || []).join(' ')) ? 'bd' : undefined };
  } catch (e) {}
  return null;
}
const scan = { stream: null, timer: null, busy: false, session: 0 };
const scanHint = t => { $('scanHint').textContent = t; };
async function openScanner(){
  if (!store) { toast('Encore un instant, tes fiches se chargent.'); return; }
  const session = ++scan.session;
  scan.busy = false; $('isbnIn').value = '';
  $('scanner').hidden = false; document.body.style.overflow = 'hidden';
  scanHint('Vise le code-barres au dos du livre.');
  $('scanClose').focus({preventScroll: true});
  loadZXing().catch(() => {});
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { scanHint('Caméra indisponible ici. Prends le code-barres en photo ou tape l’ISBN.'); return; }
  try {
    scan.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch (e) { scanHint('Pas d’accès à la caméra. Autorise-la dans Réglages, prends le code-barres en photo ou tape l’ISBN.'); return; }
  if (session !== scan.session || $('scanner').hidden) { stopStream(); return; }
  const v = $('scanVideo'); v.srcObject = scan.stream; await v.play().catch(() => {});
  let detect = null;
  if ('BarcodeDetector' in window) {
    try {
      const fm = await window.BarcodeDetector.getSupportedFormats();
      if (fm.includes('ean_13')) { const bd = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a'] }); detect = async () => { const r = await bd.detect(v); return r[0] ? r[0].rawValue : null; }; }
    } catch (e) {}
  }
  if (!detect) {
    let Z; try { Z = await loadZXing(); } catch (e) { scanHint('Le lecteur de code-barres n’a pas pu se charger. Tape l’ISBN.'); return; }
    const read = zxingReader(Z), c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true });
    detect = async () => {
      const w = v.videoWidth, h = v.videoHeight; if (!w) return null;
      const cw = Math.round(w * 0.85), ch = Math.round(h * 0.45);
      c.width = cw; c.height = ch; ctx.drawImage(v, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, cw, ch);
      return read(c);
    };
  }
  const loop = async () => {
    if (session !== scan.session || $('scanner').hidden || scan.busy) return;
    let code = null; try { code = await detect(); } catch (e) {}
    if (code && toIsbn13(code) !== null || code && /^\d{8,13}$/.test(code)) { onCode(code); return; }
    scan.timer = setTimeout(loop, 160);
  };
  loop();
}
function stopStream(){ if (scan.stream) { scan.stream.getTracks().forEach(t => t.stop()); scan.stream = null; } }
function closeScanner(){
  scan.session++; clearTimeout(scan.timer); stopStream();
  const v = $('scanVideo'); v.pause(); v.srcObject = null;
  $('scanner').hidden = true; document.body.style.overflow = '';
}
async function decodePhoto(file){
  scanHint('Lecture de la photo…');
  let Z; try { Z = await loadZXing(); } catch (e) { scanHint('Le lecteur de code-barres n’a pas pu se charger. Tape l’ISBN.'); return; }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const read = zxingReader(Z), c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true });
    const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const W = Math.round(img.naturalWidth * s), H = Math.round(img.naturalHeight * s);
    const tries = [[0, 0, W, H], [0, H * 0.25, W, H * 0.5], [W * 0.1, H * 0.35, W * 0.8, H * 0.3]];
    for (const [x, y, w, h] of tries) {
      c.width = Math.round(w); c.height = Math.round(h);
      ctx.drawImage(img, x / s, y / s, w / s, h / s, 0, 0, c.width, c.height);
      const code = read(c); if (code) { onCode(code); return; }
    }
    scanHint('Je ne trouve pas de code-barres sur cette photo. Rapproche-toi, ou tape l’ISBN.');
  } catch (e) { scanHint('Cette image ne s’ouvre pas. Essaie une autre photo.'); }
  finally { URL.revokeObjectURL(url); }
}
async function onCode(raw){
  if (scan.busy) return; scan.busy = true;
  clearTimeout(scan.timer);
  const code = String(raw).replace(/[^0-9X]/gi, '');
  const isbn = toIsbn13(code);
  if (!isbn) {
    const lego = /^\d{3,7}$/.test(code) ? await legoByNum(code) : /^\d{8,14}$/.test(code) && !/^97[89]/.test(code) ? await legoByEan(code) : null;
    if (lego) {
      const dupL = state.items.find(i => i.type === 'lego' && legoNum(i) === lego.num);
      closeScanner();
      if (dupL) { openSheet(dupL.id); toast(`Déjà dans tes fiches : « ${STATUS[dupL.status] || ''} »`); return; }
      createFromScan({ ...legoFields(lego), type: 'lego' }, 'Fiche remplie d’après le catalogue Lego : vérifie et corrige si besoin.');
      return;
    }
    if (/^\d{3,7}$/.test(code)) { scan.busy = false; scanHint(`Aucun set Lego n° ${code} dans le catalogue. Vérifie le numéro.`); return; }
    if (/^\d{8,13}$/.test(code) && !/^97[89]/.test(code)) {
      closeScanner();
      createFromScan({ note: `Code-barres ${code}`, type: ['jeu', 'lego', 'objet'].includes(state.filter) ? state.filter : 'objet' }, 'Ce code-barres n’est pas celui d’un livre : indique le titre et choisis le type.');
    } else { scan.busy = false; scanHint('Ce numéro n’est pas un ISBN valide. Vérifie les chiffres.'); }
    return;
  }
  const dup = state.items.find(i => i.isbn === isbn);
  if (dup) { closeScanner(); openSheet(dup.id); toast(`Déjà dans tes fiches : « ${STATUS[dup.status] || ''} »`); return; }
  stopStream(); scanHint(`ISBN ${isbn} lu. Recherche du livre…`);
  const info = await lookupIsbn(isbn);
  closeScanner();
  if (info) createFromScan({ ...info, isbn }, info.photo ? 'Fiche remplie d’après le code-barres : vérifie et corrige si besoin.' : 'Livre trouvé, sans couverture : je cherche une couverture ailleurs en fermant la fiche.');
  else createFromScan({ isbn, note: `ISBN ${isbn}` }, navigator.onLine ? 'ISBN introuvable en ligne : indique le titre et l’auteur.' : 'Pas de connexion : indique le titre, la couverture sera cherchée plus tard.');
}
function createFromScan(d, note){
  const id = store.newId(), base = newBase(id);
  const it = { ...base, type: d.type || (['livre', 'bd'].includes(base.type) ? base.type : 'livre'),
    title: d.title || '', creator: d.creator || '', note: d.note || '', photo: d.photo || null, coverFrom: d.photo ? d.coverFrom : null, isbn: d.isbn || null,
    detail: d.detail || '', extra: d.extra || {}, pubYear: d.pubYear || null };
  showTarget();
  createItem(it); state.idNote[id] = note; renderAll(); openSheet(id);
  if (!it.title) setTimeout(() => $('fTitle') && $('fTitle').focus(), 60);
}
$('scanClose').onclick = closeScanner;
$('scanPhoto').onclick = () => $('scanFile').click();
$('scanFile').onchange = e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) decodePhoto(f); };
$('isbnForm').addEventListener('submit', e => { e.preventDefault(); const v = $('isbnIn').value.trim(); if (!v) { scanHint('Tape les 10 ou 13 chiffres de l’ISBN.'); return; } scan.busy = false; onCode(v); });
document.addEventListener('visibilitychange', () => { if (document.hidden && !$('scanner').hidden) closeScanner(); });

/* ---------- Lego catalog (Rebrickable sets, refreshed by the lego-catalog-sync function) ---------- */
const LEGO_COLS = 'set_num,num,name,year,theme,theme_path,pieces,img';
// Rebrickable's original images weigh several MB: lists and cards use the 250 px thumbnail,
// the full-screen view switches to the 1000 px one.
const RB_SET = /^https:\/\/cdn\.rebrickable\.com\/media\/sets\/([^?#]+\.(?:jpg|png))$/i;
const RB_THUMB = /^(https:\/\/cdn\.rebrickable\.com\/media\/thumbs\/sets\/[^/]+)\/\d+x\d+p\.jpg$/i;
const legoThumb = (img, size = '250x250') => { const m = RB_SET.exec(img || ''); return m ? `https://cdn.rebrickable.com/media/thumbs/sets/${m[1]}/${size}p.jpg` : img; };
const legoNum = it => (it.extra && it.extra.set ? String(it.extra.set).split('-')[0] : String(it.detail || '').trim().split(/[-\s]/)[0]);
const legoFields = l => ({ title: l.name, detail: l.num, photo: l.img ? legoThumb(l.img) : null, coverFrom: l.img ? 'rebrickable' : null, pubYear: l.year || null,
  extra: { set: l.set_num, pieces: l.pieces || undefined, theme: l.theme || undefined, year: l.year || undefined } });
async function legoByNum(n){
  const num = String(n).trim().split('-')[0];
  if (!sb || !/^\d{3,7}$/.test(num)) return null;
  try { const { data } = await sb.from('lego_sets').select(LEGO_COLS).eq('num', num).order('set_num').limit(1); return data && data[0] || null; } catch (e) { return null; }
}
async function legoByEan(code){
  if (!sb) return null;
  try { const { data } = await sb.from('lego_sets').select(LEGO_COLS).contains('ean', [code]).limit(1); return data && data[0] || null; } catch (e) { return null; }
}
/* Fill a Lego entry from its set number: name if empty, image if none, pieces, theme and year. */
async function legoEnrich(id){
  const it = find(id); if (!it || it.type !== 'lego') return;
  const num = legoNum(it); if (!num || (it.extra && it.extra.set && String(it.extra.set).split('-')[0] === num && it.extra.pieces)) return;
  const l = await legoByNum(num); const cur = find(id); if (!cur) return;
  if (!l) { state.idNote[id] = `Aucun set n° ${num} dans le catalogue Lego.`; renderAll(); return; }
  const f = legoFields(l), patch = { extra: { ...(cur.extra || {}), ...f.extra } };
  if (!(cur.title || '').trim()) patch.title = f.title;
  if (!cur.photo && f.photo) { patch.photo = f.photo; patch.coverFrom = f.coverFrom; }
  if (!cur.pubYear && f.pubYear) patch.pubYear = f.pubYear;
  save(id, patch);
  if (id === state.openId && patch.title && $('fTitle')) $('fTitle').value = patch.title;
  state.idNote[id] = `Trouvé dans le catalogue : ${l.name}, ${fmtN(l.pieces || 0)} pièces, ${l.year}.`;
  renderAll();
}

const cat = { q: '', theme: 'Modular Buildings', rows: [], busy: false, seq: 0, timer: null };
function openCatalog(){
  if (!sb) return;
  state.catalogOpen = true;
  $('sheet').innerHTML = `
    <div class="sheet-bar"><h2 id="sheetTitle">Catalogue Lego</h2>
      <button type="button" class="iconbtn" id="sClose" aria-label="Fermer"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    <label for="catQ" class="sr">Numéro ou nom du set</label>
    <div class="search"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input id="catQ" type="search" inputmode="search" autocomplete="off" placeholder="N° de set ou nom anglais (Bookshop…)" value="${esc(cat.q)}"></div>
    <div class="chips" role="group" aria-label="Raccourcis">
      <button type="button" class="chip" data-ctheme="Modular Buildings" aria-pressed="${cat.theme === 'Modular Buildings'}">Modulaires</button>
      <button type="button" class="chip" data-ctheme="LEGO Ideas and CUUSOO" aria-pressed="${cat.theme === 'LEGO Ideas and CUUSOO'}">Ideas</button>
      <button type="button" class="chip" data-ctheme="Botanicals" aria-pressed="${cat.theme === 'Botanicals'}">Botanique</button>
    </div>
    <ul class="rows" id="catList" aria-live="polite"></ul>
    <p class="chart-note">Catalogue Rebrickable, noms en anglais, mis à jour automatiquement. Touche « Je l’ai » ou le cœur pour ajouter un set en un geste.</p>`;
  $('sheetWrap').hidden = false; document.body.style.overflow = 'hidden';
  catSearch();
  setTimeout(() => $('catQ') && $('catQ').focus({preventScroll: true}), 60);
}
async function catSearch(){
  const seq = ++cat.seq, q = cat.q.trim();
  const list = $('catList'); if (!list) return;
  if (!q && !cat.theme) { list.innerHTML = '<li class="sub">Tape un numéro de set ou un nom.</li>'; return; }
  list.innerHTML = '<li class="busy"><span class="spin"></span>Recherche…</li>';
  let query = sb.from('lego_sets').select(LEGO_COLS);
  if (/^\d{3,7}(-\d+)?$/.test(q)) query = query.eq('num', q.split('-')[0]).order('set_num').limit(10);
  // Name and theme lists show buildable sets only: bags, key chains, books and clothing have no pieces.
  else if (q) query = query.ilike('name', `%${q.replace(/[%_]/g, ' ')}%`).gt('pieces', 0).order('year', {ascending: false}).limit(40);
  else query = query.eq('theme', cat.theme).gt('pieces', 0).order('year', {ascending: false}).limit(60);
  const { data, error } = await query;
  if (seq !== cat.seq || !$('catList')) return;
  if (error) { list.innerHTML = '<li class="sub">Recherche impossible. Vérifie ta connexion.</li>'; return; }
  cat.rows = data || [];
  renderCatalog();
}
function renderCatalog(){
  const list = $('catList'); if (!list) return;
  if (!cat.rows.length) { list.innerHTML = '<li class="sub">Aucun set trouvé. Essaie le numéro imprimé sur la boîte.</li>'; return; }
  const mine = new Map(state.items.filter(i => i.type === 'lego').map(i => [legoNum(i), i]));
  list.innerHTML = cat.rows.map(l => {
    const it = mine.get(l.num);
    const act = it
      ? `<button type="button" class="pill-btn ${it.owned ? 'is-own' : ''}" data-open="${esc(it.id)}">${it.owned ? 'Dans ma collection' : 'En envie'}</button>`
      : `<button type="button" class="btn sun cat-own" data-cadd="${esc(l.set_num)}" data-cto="collection">Je l’ai</button><button type="button" class="iconbtn" data-cadd="${esc(l.set_num)}" data-cto="envie" aria-label="Ajouter ${esc(l.name)} à mes envies"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg></button>`;
    return `<li class="cat-row"><span class="mini" style="--c:var(--c-lego)">${l.img ? `<img src="${esc(legoThumb(l.img))}" alt="" loading="lazy">` : ''}</span>
      <span class="meta"><span class="t">${esc(l.name)}</span><span class="w">${esc(l.num)} · ${l.year || '—'}${l.pieces ? ` · ${fmtN(l.pieces)} pièces` : ''}</span></span>
      <span class="cat-act">${act}</span></li>`;
  }).join('');
}
function catAdd(setNum, to){
  if (to === 'envie' && state.addTo === 'cadeau') to = 'cadeau';
  const l = cat.rows.find(r => r.set_num === setNum); if (!l || !store) return;
  const prev = state.addTo; state.addTo = to;
  const id = store.newId(), base = newBase(id);
  state.addTo = prev;
  createItem({ ...base, type: 'lego', ...legoFields(l) });
  renderAll(); renderCatalog();
  toast(`${l.name} ajouté ${ADDED_TO[to]}`);
}
$('sheet').addEventListener('input', e => { if (e.target.id === 'catQ') { cat.q = e.target.value; if (cat.q.trim()) cat.theme = ''; clearTimeout(cat.timer); cat.timer = setTimeout(catSearch, 250); } });
$('sheet').addEventListener('click', e => {
  const th = e.target.closest('[data-ctheme]'); if (th) { cat.theme = th.dataset.ctheme; cat.q = ''; openCatalog(); return; }
  const add = e.target.closest('[data-cadd]'); if (add) { catAdd(add.dataset.cadd, add.dataset.cto); return; }
});

/* ---------- Board game search (BoardGameGeek, through the bgg-game function) ----------
   Typing a name lists BGG games with French titles when BGG has them; one touch adds the game
   with its image, players, time, age, designers and year. */
const gs = { q: '', rows: [], seq: 0, timer: null, err: '' };
const gameFields = g => ({
  title: g.name, creator: (g.designers || []).slice(0, 2).join(', '), detail: g.expansion ? 'Extension' : '',
  photo: g.thumb || null, coverFrom: g.thumb ? 'bgg' : null, pubYear: g.year || null,
  extra: { bgg: g.bgg, bgg_info: true, fr_checked: true, fr: g.fr || undefined, publisher: g.publisher || undefined, bigImg: g.image || undefined, players: g.players || undefined, time: g.time ? String(g.time) : undefined, age: g.age || undefined }
});
function openGameSearch(){
  if (!sb) return;
  state.gameSearchOpen = true;
  $('sheet').innerHTML = `
    <div class="sheet-bar"><h2 id="sheetTitle">Ajouter un jeu</h2>
      <button type="button" class="iconbtn" id="sClose" aria-label="Fermer"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    <label for="gsQ" class="sr">Nom du jeu</label>
    <div class="search"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input id="gsQ" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" placeholder="Nom du jeu (Azul, Les Aventuriers du Rail…)" value="${esc(gs.q)}"></div>
    <ul class="rows" id="gsList" aria-live="polite"></ul>
    <p class="chart-note">Recherche sur BoardGameGeek : touche « Je l’ai » ou le cœur : image de l’édition française quand elle existe (VF), joueurs, durée, auteur et éditeur sont remplis. <a class="link inl" href="https://boardgamegeek.com" target="_blank" rel="noopener">Powered by BGG</a>.</p>`;
  $('sheetWrap').hidden = false; document.body.style.overflow = 'hidden';
  renderGameSearch();
  setTimeout(() => $('gsQ') && $('gsQ').focus({preventScroll: true}), 60);
}
async function gameSearch(){
  const seq = ++gs.seq, q = gs.q.trim();
  if (q.length < 2) { gs.rows = []; gs.err = ''; renderGameSearch(); return; }
  const list = $('gsList'); if (list) list.innerHTML = '<li class="busy"><span class="spin"></span>Recherche sur BoardGameGeek…</li>';
  let r = null;
  try { const { data } = await sb.functions.invoke('bgg-game', { body: { mode: 'search', q } }); r = data; } catch (e) {}
  if (seq !== gs.seq) return;
  gs.err = !r || r.error ? 'BoardGameGeek ne répond pas. Réessaie dans un instant.' : '';
  gs.rows = (r && r.results) || [];
  renderGameSearch();
}
function renderGameSearch(){
  const list = $('gsList'); if (!list) return;
  const q = gs.q.trim();
  const manual = q ? `<li class="sub"><button type="button" class="link" data-gsmanual>Pas dans la liste ? Ajouter « ${esc(q)} » sans BoardGameGeek</button></li>` : '';
  if (gs.err) { list.innerHTML = `<li class="sub">${esc(gs.err)}</li>` + manual; return; }
  if (q.length < 2) { list.innerHTML = '<li class="sub">Tape le nom du jeu, en français ou en anglais.</li>'; return; }
  if (!gs.rows.length) { list.innerHTML = '<li class="sub">Aucun jeu trouvé. Essaie un autre mot du titre.</li>' + manual; return; }
  const mine = new Map(state.items.filter(i => i.type === 'jeu' && i.extra && i.extra.bgg).map(i => [String(i.extra.bgg), i]));
  list.innerHTML = gs.rows.map(g => {
    const it = mine.get(String(g.bgg));
    const act = it
      ? `<button type="button" class="pill-btn ${it.owned ? 'is-own' : ''}" data-open="${esc(it.id)}">${it.owned ? 'Dans ma collection' : 'En envie'}</button>`
      : `<button type="button" class="btn sun cat-own" data-gsadd="${g.bgg}" data-gsto="collection">Je l’ai</button><button type="button" class="iconbtn" data-gsadd="${g.bgg}" data-gsto="envie" aria-label="Ajouter ${esc(g.name)} à mes envies"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg></button>`;
    const bits = [g.fr ? `VF ${g.year || ''}`.trim() : g.year, g.publisher, g.players && `${g.players} j.`, g.time && `${g.time} min`, g.expansion && 'extension'].filter(Boolean).join(' · ');
    const other = g.mainName && normT(g.mainName) !== normT(g.name) ? `<span class="w">${esc(g.mainName)}</span>` : '';
    return `<li class="cat-row"><span class="mini" style="--c:var(--c-jeu)">${g.thumb ? `<img src="${esc(g.thumb)}" alt="" loading="lazy">` : ''}</span>
      <span class="meta"><span class="t">${esc(g.name)}</span>${other}<span class="w">${esc(bits)}${g.designers && g.designers.length ? ' · ' + esc(g.designers.slice(0, 2).join(', ')) : ''}</span></span>
      <span class="cat-act">${act}</span></li>`;
  }).join('') + manual;
}
function gameAdd(bggId, to){
  if (to === 'envie' && state.addTo === 'cadeau') to = 'cadeau';
  const g = gs.rows.find(r => String(r.bgg) === String(bggId)); if (!g || !store) return;
  const prev = state.addTo; state.addTo = to;
  const id = store.newId(), base = newBase(id);
  state.addTo = prev;
  createItem({ ...base, type: 'jeu', ...gameFields(g) });
  renderAll(); renderGameSearch();
  toast(`${g.name} ajouté ${ADDED_TO[to]}`);
}
function gameManual(){
  const title = gs.q.trim(); if (!title || !store) return;
  const id = store.newId(), it = { ...newBase(id), type: 'jeu', title, extra: { bgg_none: true } };
  createItem(it); renderAll(); showTarget(); openSheet(id);
}
$('sheet').addEventListener('input', e => { if (e.target.id === 'gsQ') { gs.q = e.target.value; clearTimeout(gs.timer); gs.timer = setTimeout(gameSearch, 700); } });
$('sheet').addEventListener('keydown', e => { if (e.target.id === 'gsQ' && e.key === 'Enter') { e.preventDefault(); clearTimeout(gs.timer); gameSearch(); e.target.blur(); } });
$('sheet').addEventListener('click', e => {
  const add = e.target.closest('[data-gsadd]'); if (add) { gameAdd(add.dataset.gsadd, add.dataset.gsto); return; }
  if (e.target.closest('[data-gsmanual]')) gameManual();
});

/* ---------- The add sheet: one search for everything ----------
   + opens this sheet. On top: where the new entry goes (collection, wish, gift). Then one search field:
   a title finds books and comics (Google Books, then Open Library), board games (BoardGameGeek) and Lego
   sets (catalogue); a set number goes to Lego, an ISBN to books, a pasted address to "add from a link".
   With an empty field: scan a barcode, add a photo, or start an entry with no photo. */
const ad = { q: '', kind: 'all', seq: 0, timer: null, books: null, games: null, lego: null, busy: {} };
const AD_KINDS = [['all', 'Tout'], ['livre', 'Livres & BD'], ['jeu', 'Jeux'], ['lego', 'Lego']];
const isUrl = q => /^(https?:\/\/|www\.)\S+$/i.test(q) || /https?:\/\/\S+/i.test(q) && q.split(/\s+/).length > 1;
function openAdd(){
  state.addOpen = true;
  setAddTo(state.view === 'envies' ? (state.envTab === 'gifts' ? 'cadeau' : 'envie') : 'collection');
  const f = state.view === 'collection' ? state.colFilter : state.filter;
  ad.kind = f === 'livre' || f === 'bd' ? 'livre' : f === 'jeu' || f === 'lego' ? f : 'all';
  Object.assign(ad, { q: '', books: null, games: null, lego: null, busy: {} });
  $('sheet').innerHTML = `
    <div class="sheet-bar"><h2 id="sheetTitle">Ajouter</h2>
      <button type="button" class="iconbtn" id="sClose" aria-label="Fermer"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    <div class="seg ad-to" role="radiogroup" aria-label="Où l’ajouter" id="adTo"></div>
    <label for="adQ" class="sr">Titre, numéro de set Lego, ISBN ou lien</label>
    <div class="search"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input id="adQ" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" placeholder="Titre, n° de set Lego ou lien…"></div>
    <div class="chips lk-wrap" role="group" aria-label="Type" id="adKinds"></div>
    <div id="adOut" aria-live="polite"></div>`;
  $('sheetWrap').hidden = false; document.body.style.overflow = 'hidden';
  renderAdd();
}
function adKindOf(q){
  if (/^\d{3,7}(-\d+)?$/.test(q)) return 'set';
  if (/^(97[89])?\d{9}[\dX]$/i.test(q.replace(/[-\s]/g, ''))) return 'isbn';
  return 'text';
}
async function addSearch(){
  const q = ad.q.trim(), seq = ++ad.seq;
  ad.books = ad.games = ad.lego = null; ad.busy = {};
  if (q.length < 2) { renderAdd(); return; }
  if (isUrl(q)) { openLinkSheet((q.match(/https?:\/\/\S+/i) || [q])[0].replace(/^www\./i, 'https://www.')); return; }
  const k = adKindOf(q), want = x => ad.kind === 'all' || ad.kind === x;
  const jobs = [];
  // A set number always searches Lego, an ISBN always searches books, whatever type is selected.
  if ((want('lego') && k !== 'isbn') || k === 'set') jobs.push(['lego', legoLookup(q)]);
  if ((want('livre') && k !== 'set') || k === 'isbn') jobs.push(['books', bookLookup(q, k === 'isbn')]);
  if (want('jeu') && k === 'text' && q.length >= 3) jobs.push(['games', gameLookup(q)]);
  jobs.forEach(([key, p]) => { ad.busy[key] = true; p.then(rows => { if (seq !== ad.seq) return; ad[key] = rows; ad.busy[key] = false; renderAdd(); }); });
  renderAdd();
}
async function legoLookup(q){
  let query = sb.from('lego_sets').select(LEGO_COLS);
  if (/^\d{3,7}(-\d+)?$/.test(q)) query = query.eq('num', q.split('-')[0]).order('set_num').limit(10);
  else query = query.ilike('name', `%${q.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[%_]/g, ' ')}%`).gt('pieces', 0).order('year', {ascending: false}).limit(30);
  const { data, error } = await query; return error ? [] : data || [];
}
async function gameLookup(q){
  try { const { data } = await sb.functions.invoke('bgg-game', { body: { mode: 'search', q } }); return (data && data.results) || []; } catch (e) { return []; }
}
// Books and comics: Google Books first (French editions first), Open Library when Google has nothing.
async function bookLookup(q, isbn){
  const clean = isbn ? q.replace(/[-\s]/g, '') : q;
  const google = async lang => {
    const p = new URLSearchParams({ q: isbn ? 'isbn:' + clean : clean, maxResults: '20', printType: 'books', orderBy: 'relevance',
      fields: 'items(id,volumeInfo(title,subtitle,authors,imageLinks,pageCount,publishedDate,publisher,categories,industryIdentifiers,language,seriesInfo))' });
    if (lang) p.set('langRestrict', lang);
    if (GOOGLE_BOOKS_KEY) p.set('key', GOOGLE_BOOKS_KEY);
    // One try only: without a key Google often answers "too many requests", and Open Library is already searching.
    const d = await fetchWithRetry('https://www.googleapis.com/books/v1/volumes?' + p, 'json', 1);
    return (d.items || []).map(v => { const vi = v.volumeInfo || {};
      const ids = vi.industryIdentifiers || [], i13 = ids.find(x => x.type === 'ISBN_13'), i10 = ids.find(x => x.type === 'ISBN_10');
      return { title: vi.title + (vi.subtitle && vi.subtitle.length < 40 ? ' : ' + vi.subtitle : ''), authors: vi.authors || [], year: +((vi.publishedDate || '').slice(0, 4)) || null,
        pages: vi.pageCount || null, publisher: vi.publisher || null, isbn: (i13 || i10 || {}).identifier || null,
        cover: vi.imageLinks ? `https://books.google.com/books/content?id=${encodeURIComponent(v.id)}&printsec=frontcover&img=1&zoom=1` : null,
        comic: /comics|graphic novel|bande dessin|manga/i.test((vi.categories || []).join(' ')), from: 'googlebooks' }; });
  };
  const ol = async () => {
    const p = new URLSearchParams({ q: isbn ? 'isbn:' + clean : clean, limit: '20', lang: 'fre', fields: 'title,author_name,first_publish_year,cover_i,number_of_pages_median,isbn,publisher,subject' });
    const d = await fetchWithRetry('https://openlibrary.org/search.json?' + p, 'json', 1);
    return (d.docs || []).map(x => ({ title: x.title, authors: x.author_name || [], year: x.first_publish_year || null, pages: x.number_of_pages_median || null,
      publisher: (x.publisher || [])[0] || null, isbn: (x.isbn || []).find(i => /^97/.test(i)) || null,
      cover: x.cover_i ? `https://covers.openlibrary.org/b/id/${x.cover_i}-M.jpg` : null,
      comic: /comic|graphic novel|bande dessin|manga/i.test((x.subject || []).slice(0, 20).join(' ')), from: 'openlibrary' }));
  };
  // BnF catalogue: every French book and comic (legal deposit), fast and reliable. No cover there:
  // Google's cover by ISBN is kept only when it is a real one (its "no image" placeholder is 128 x 170).
  const bnf = async () => {
    const cq = clean.replace(/"/g, ' ');
    const q = (isbn ? `bib.isbn all "${cq}"` : `bib.title all "${cq}" and bib.doctype any "a" and bib.language any "fre"`);
    const xml = await fetchWithRetry('https://catalogue.bnf.fr/api/SRU?' + new URLSearchParams({version: '1.2', operation: 'searchRetrieve', query: q, recordSchema: 'dublincore', maximumRecords: '20'}), 'text', 1);
    const doc = new DOMParser().parseFromString(xml, 'application/xml'), DC = 'http://purl.org/dc/elements/1.1/';
    const person = s => { const m = s.replace(/\s*\([^)]*\)/g, '').replace(/\.\s*[^.]*$/, '').trim().split(/,\s*/); return m.length > 1 ? m[1] + ' ' + m[0] : m[0]; };
    const rows = [...doc.getElementsByTagNameNS('*', 'recordData')].map(rec => {
      const g = tag => [...rec.getElementsByTagNameNS(DC, tag)].map(e => (e.textContent || '').trim());
      const full = g('title')[0] || '', [left, right = ''] = full.split(' / ');
      const tome = (right.match(/\.\s+(\d+\s*,\s*[^;/]+)$/) || [])[1];
      const title = (left + (tome ? '. ' + tome : '')).replace(/\s+/g, ' ').trim().slice(0, 90);
      const ids = g('identifier').concat(g('description')).join(' ');
      const i = (ids.match(/97[89]\d{10}/) || ids.match(/ISBN\s+([\dX-]{10,17})/i) || [])[0];
      const isbnF = i ? i.replace(/^ISBN\s+/i, '').replace(/-/g, '') : null;
      const roles = g('creator').concat(g('contributor')).join(' ');
      return { title, authors: g('creator').concat(g('contributor')).map(person).filter(Boolean).slice(0, 2),
        year: +((g('date').join(' ').match(/\d{4}/) || [])[0]) || null,
        pages: Math.max(0, ...g('format').flatMap(f => [...f.matchAll(/(\d{2,4})\s*p\./g)].map(m => +m[1]))) || null,
        publisher: (g('publisher')[0] || '').replace(/\s*\([^)]*\)\s*$/, '').replace(/^Éd\.\s*/, '') || null, isbn: isbnF,
        cover: isbnF ? `https://books.google.com/books/content?vid=ISBN${isbnF}&printsec=frontcover&img=1&zoom=1` : null,
        comic: /sc[ée]nario|dessin|roman graphique|bande dessin|manga|Illustrateur|Dessinateur|Coloriste/i.test(right + ' ' + roles + ' ' + g('subject').join(' ')),
        from: 'googlebooks' };
    }).filter(r => r.title);
    const real = url => new Promise(res => { const im = new Image(), t = setTimeout(() => res(false), 5000);
      im.onload = () => { clearTimeout(t); res(!(im.naturalWidth === 128 && im.naturalHeight === 170)); };
      im.onerror = () => { clearTimeout(t); res(false); }; im.src = url; });
    await Promise.all(rows.map(async r => { if (r.cover && !(await real(r.cover))) r.cover = null; }));
    return rows;
  };
  // All sources at once: Google's editions first when it answers, then Open Library and the BnF side by side.
  const [g, o, b] = await Promise.all([google(isbn ? '' : 'fr').catch(() => []), Promise.race([ol(), new Promise(r => setTimeout(() => r([]), 7000))]).catch(() => []), bnf().catch(() => [])]);
  let rows = g.slice();
  for (let n = 0; n < Math.max(o.length, b.length); n++) { if (o[n]) rows.push(o[n]); if (b[n]) rows.push(b[n]); }
  if (!rows.length && !isbn) rows = await google('').catch(() => []);
  // One line per book: the same title and author come back once per edition; keep the one with a cover.
  const seen = new Map();
  for (const r of rows) {
    if (!r.title) continue;
    const key = normT(r.title) + '|' + normT(r.authors[0] || '');
    const prev = seen.get(key);
    if (!prev || (!prev.cover && r.cover)) seen.set(key, prev && !r.cover ? prev : { ...r, pages: r.pages || (prev && prev.pages) || null });
  }
  // Exact title first, then titles that start with the search, then titles containing every word; the sources' order otherwise.
  const nq = normT(clean), words = nq.split(' ').filter(w => w.length > 1);
  const rank = r => { const t = normT(r.title); return isbn ? 0 : t === nq ? 0 : t.startsWith(nq) ? 1 : words.every(w => t.includes(w)) ? 2 : 3; };
  return [...seen.values()].map((r, n) => [rank(r), n, r]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]).slice(0, 20);
}
function adMine(type, keyOf){ return new Map(state.items.filter(i => i.type === type || (type === 'livre' && i.type === 'bd')).map(i => [keyOf(i), i])); }
function adPill(it){ return `<button type="button" class="pill-btn ${it.owned ? 'is-own' : ''}" data-open="${esc(it.id)}">${it.owned ? 'Dans ma collection' : it.status === 'cadeau' ? 'Liste cadeaux' : STATUS[it.status] || 'En envie'}</button>`; }
const adBtn = (key, id) => `<button type="button" class="btn sun ad-add" data-adadd="${key}" data-adid="${esc(String(id))}" aria-label="Ajouter">Ajouter</button>`;
function renderAdd(){
  const out = $('adOut'); if (!out) return;
  const where = [['collection', 'Collection', '<path d="m5 12 5 5 9-10"/>'], ['envie', 'Envie', '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>'], ['cadeau', 'Cadeau', '<rect x="4" y="9" width="16" height="11" rx="1.5"/><path d="M3 9h18M12 9v11"/>']];
  $('adTo').innerHTML = where.map(([k, l, ic]) => `<button type="button" role="radio" data-adto="${k}" aria-checked="${state.addTo === k}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ic}</svg>${l}</button>`).join('');
  $('adKinds').innerHTML = AD_KINDS.map(([k, l]) => `<button type="button" class="chip" data-adkind="${k}" aria-pressed="${ad.kind === k}">${l}</button>`).join('');
  const q = ad.q.trim();
  if (q.length < 2) {
    out.innerHTML = `<div class="ad-tiles">
      <button type="button" class="ad-tile" data-add="scan"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M8 8v8M11 8v8M14 8v8M17 8v8"/></svg>Scanner<span>code-barres</span></button>
      <button type="button" class="ad-tile" data-add="lib"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.5"/></svg>Photo<span>appareil ou photothèque</span></button>
      <button type="button" class="ad-tile" data-add="none"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>Sans photo<span>je tape le titre</span></button>
    </div>
    <p class="sub ad-hint">Tape un titre pour chercher un livre, une BD, un jeu ou un Lego. Un numéro de set ou un ISBN marchent aussi, et un lien colle une page de boutique.</p>`;
    return;
  }
  const section = (key, label, rows, row, more) => {
    if (ad.busy[key]) return `<section class="ad-sec"><h3>${label}</h3><p class="busy"><span class="spin"></span>Recherche…</p></section>`;
    if (!rows) return '';
    if (!rows.length) return ad.kind === 'all' ? '' : `<section class="ad-sec"><h3>${label}</h3><p class="sub">Rien trouvé. Essaie un autre mot du titre.</p></section>`;
    const shown = ad.kind === 'all' ? rows.slice(0, 3) : rows;
    return `<section class="ad-sec"><h3>${label}</h3><ul class="rows">${shown.map(row).join('')}</ul>
      ${ad.kind === 'all' && rows.length > 3 ? `<button type="button" class="link" data-adkind="${more}">Voir les ${rows.length} résultats</button>` : ''}</section>`;
  };
  const myBooks = adMine('livre', i => normT(i.title) + '|' + normT((i.creator || '').split(',')[0]));
  const myGames = adMine('jeu', i => String((i.extra || {}).bgg || ''));
  const myLego = adMine('lego', i => legoNum(i));
  const html = [
    section('books', 'Livres et BD', ad.books, (b, n) => {
      const it = myBooks.get(normT(b.title) + '|' + normT(b.authors[0] || ''));
      const bits = [b.comic ? 'BD' : null, b.authors.slice(0, 2).join(', '), b.year, b.pages && `${b.pages} p.`].filter(Boolean).join(' · ');
      return `<li class="cat-row"><span class="mini" style="--c:var(--c-${b.comic ? 'bd' : 'livre'})">${b.cover ? `<img src="${esc(b.cover)}" alt="" loading="lazy">` : ''}</span>
        <span class="meta"><span class="t">${esc(b.title)}</span><span class="w">${esc(bits)}</span></span>
        <span class="cat-act">${it ? adPill(it) : adBtn('book', ad.books.indexOf(b))}</span></li>`; }, 'livre'),
    section('games', 'Jeux de société', ad.games, g => {
      const it = myGames.get(String(g.bgg));
      const bits = [g.fr ? `VF ${g.year || ''}`.trim() : g.year, g.publisher, g.players && `${g.players} j.`, g.expansion && 'extension'].filter(Boolean).join(' · ');
      return `<li class="cat-row"><span class="mini" style="--c:var(--c-jeu)">${g.thumb ? `<img src="${esc(g.thumb)}" alt="" loading="lazy">` : ''}</span>
        <span class="meta"><span class="t">${esc(g.name)}</span><span class="w">${esc(bits)}</span></span>
        <span class="cat-act">${it ? adPill(it) : adBtn('game', g.bgg)}</span></li>`; }, 'jeu'),
    section('lego', 'Lego', ad.lego, l => {
      const it = myLego.get(l.num);
      return `<li class="cat-row"><span class="mini" style="--c:var(--c-lego)">${l.img ? `<img src="${esc(legoThumb(l.img))}" alt="" loading="lazy">` : ''}</span>
        <span class="meta"><span class="t">${esc(l.name)}</span><span class="w">${esc(l.num)} · ${l.year || '—'}${l.pieces ? ` · ${fmtN(l.pieces)} pièces` : ''}</span></span>
        <span class="cat-act">${it ? adPill(it) : adBtn('lego', l.set_num)}</span></li>`; }, 'lego'),
  ].join('');
  const waiting = Object.values(ad.busy).some(Boolean);
  out.innerHTML = (html || (waiting ? '' : `<p class="sub">Rien trouvé${ad.kind !== 'all' ? ' dans ce type' : ''}. Vérifie l’orthographe, ou ajoute-le à la main.</p>`)) +
    `<button type="button" class="btn ad-manual" data-admanual>Ajouter « ${esc(q)} » à la main</button>` +
    (ad.games && ad.games.length ? '<p class="chart-note">Jeux : <a class="link inl" href="https://boardgamegeek.com" target="_blank" rel="noopener">Powered by BGG</a>.</p>' : '');
}
function addFrom(key, id){
  if (!store) return;
  let it = null, label = '';
  const nid = store.newId(), base = newBase(nid);
  if (key === 'book') {
    const b = ad.books[+id]; if (!b) return;
    it = { ...base, type: b.comic ? 'bd' : 'livre', title: b.title, creator: b.authors.slice(0, 2).join(', '), isbn: b.isbn || undefined,
      photo: b.cover, coverFrom: b.cover ? b.from : null, pages: b.pages, pubYear: b.year, publisher: b.publisher };
    label = b.title;
  } else if (key === 'game') {
    const g = (ad.games || []).find(r => String(r.bgg) === String(id)); if (!g) return;
    it = { ...base, type: 'jeu', ...gameFields(g) }; label = g.name;
  } else if (key === 'lego') {
    const l = (ad.lego || []).find(r => r.set_num === id); if (!l) return;
    it = { ...base, type: 'lego', ...legoFields(l) }; label = l.name;
  }
  if (!it) return;
  createItem(it); renderAll(); renderAdd();
  toast(`${label} ajouté ${ADDED_TO[state.addTo]}`);
  if (key === 'book') autoEnrich(nid);       // genre, and pages or year if this edition lacked them
}
$('sheet').addEventListener('input', e => {
  if (e.target.id !== 'adQ') return;
  ad.q = e.target.value; clearTimeout(ad.timer);
  if (isUrl(ad.q.trim())) { addSearch(); return; }       // a pasted address opens "add from a link" at once
  ad.timer = setTimeout(addSearch, 600);
});
$('sheet').addEventListener('keydown', e => { if (e.target.id === 'adQ' && e.key === 'Enter') { e.preventDefault(); clearTimeout(ad.timer); e.target.blur(); addSearch(); } });
$('sheet').addEventListener('click', e => {
  if (!state.addOpen) return;
  const to = e.target.closest('[data-adto]'); if (to) { setAddTo(to.dataset.adto); renderAdd(); return; }
  const k = e.target.closest('[data-adkind]'); if (k) { ad.kind = k.dataset.adkind; addSearch(); $('sheet').scrollTop = 0; return; }
  const a = e.target.closest('[data-adadd]'); if (a) { addFrom(a.dataset.adadd, a.dataset.adid); return; }
  if (e.target.closest('[data-admanual]')) {
    const title = ad.q.trim(), kind = ad.kind === 'all' ? null : ad.kind;
    const id = store.newId(), it = { ...newBase(id), title, ...(kind ? { type: kind } : {}) };
    state.addOpen = false; showTarget(); createItem(it); renderAll(); openSheet(id); return;
  }
  const t = e.target.closest('.ad-tile'); if (!t) return;
  const what = t.dataset.add;
  if (what === 'scan') { closeSheet(); openScanner(); }
  else if (what === 'lib') $('lib').click();          // iPhone offers: take a photo, photo library or file
  else { state.addOpen = true; const id = store.newId(), it = newBase(id); state.addOpen = false; showTarget(); createItem(it); renderAll(); openSheet(id); setTimeout(() => $('fTitle') && $('fTitle').focus(), 50); }
});

/* ---------- Add from a link ----------
   The link-preview server function reads the product page (the phone's browser may not read other
   sites): suggested title, brand, price and the page's pictures. The chosen picture is copied into
   our own storage, shrunk like a photo, so it stays even if the shop changes its page. */
const lk = { url: '', busy: false, data: null, pic: 0, type: 'objet', err: '', bad: new Set() };
const LK_ERR = { bad_url: 'Ce n’est pas une adresse de page web valide.', timeout: 'La page met trop de temps à répondre. Réessaie.', unreachable: 'La page ne répond pas. Vérifie l’adresse.' };
function openLinkSheet(prefill){
  if (!sb) return;
  state.linkOpen = true;
  Object.assign(lk, { url: prefill || '', busy: false, data: null, pic: 0, type: 'objet', err: '', bad: new Set() });
  $('sheet').innerHTML = `
    <div class="sheet-bar"><h2 id="sheetTitle">Ajouter depuis un lien</h2>
      <button type="button" class="iconbtn" id="sClose" aria-label="Fermer"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    <div class="field"><label for="lkUrl">Adresse de la page du produit</label>
      <div class="lk-row"><input id="lkUrl" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://…" value="${esc(lk.url)}">
        <button type="button" class="btn" id="lkPaste">Coller</button></div></div>
    <button type="button" class="btn sun" id="lkGo">Lire la page</button>
    <div id="lkOut" aria-live="polite" style="display:flex;flex-direction:column;gap:14px"></div>`;
  $('sheetWrap').hidden = false; document.body.style.overflow = 'hidden';
  if (prefill) linkRead(); else setTimeout(() => $('lkUrl') && $('lkUrl').focus({preventScroll: true}), 60);
}
async function linkRead(){
  const raw = ($('lkUrl').value || '').trim();
  const m = raw.match(/https?:\/\/\S+/i);                 // shared text often wraps the address in a sentence
  const url = m ? m[0] : raw && !/\s/.test(raw) && raw.includes('.') ? 'https://' + raw.replace(/^\/+/, '') : '';
  if (!url) { lk.err = 'Colle l’adresse de la page du produit (elle commence par https://).'; renderLink(); return; }
  $('lkUrl').value = lk.url = url;
  lk.busy = true; lk.err = ''; lk.data = null; renderLink();
  let r = null;
  try { const { data } = await sb.functions.invoke('link-preview', { body: { url } }); r = data; } catch (e) {}
  lk.busy = false;
  if (!r || r.error) { lk.err = (r && LK_ERR[r.error]) || (navigator.onLine ? 'Lecture impossible pour le moment. Réessaie.' : 'Pas de connexion.'); renderLink(); return; }
  lk.data = r; lk.bad = new Set(); lk.pic = r.images && r.images.length ? 0 : -1;
  lk.type = /lego\./.test(r.url) ? 'lego' : 'objet';
  renderLink();
}
function renderLink(){
  const out = $('lkOut'); if (!out) return;
  $('lkGo').disabled = lk.busy;
  if (lk.busy) { out.innerHTML = '<p class="busy"><span class="spin"></span>Lecture de la page…</p>'; return; }
  if (lk.err) { out.innerHTML = `<p class="sub">${esc(lk.err)}</p>`; return; }
  const d = lk.data; if (!d) { out.innerHTML = ''; return; }
  const pics = d.images || [];
  const where = { collection: 'Ma collection', envie: 'Mes envies', cadeau: 'Liste cadeaux' };
  const T = ['objet', 'livre', 'bd', 'jeu', 'lego'];
  out.innerHTML = `
    ${d.blocked ? `<p class="sub">Ce site ne laisse pas lire sa page : le titre vient de l’adresse. Ajoute une photo ensuite si tu veux.</p>` : ''}
    ${pics.length ? `<div class="field"><span class="flabel" id="lkPicL">Image${pics.length > 1 ? ' (touche la plus représentative)' : ''}</span>
      <div class="lk-pics" role="radiogroup" aria-labelledby="lkPicL">${pics.map((src, i) => `<button type="button" role="radio" class="lk-pic" data-pic="${i}" aria-checked="${lk.pic === i}" aria-label="Image ${i + 1}"${lk.bad.has(i) ? ' hidden' : ''}><img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer"></button>`).join('')}
        <button type="button" role="radio" class="lk-pic none" data-pic="-1" aria-checked="${lk.pic === -1}">Sans image</button></div></div>` : ''}
    <div class="field"><label for="lkTitle">Titre</label><input id="lkTitle" type="text" autocomplete="off" value="${esc(d.title || '')}" placeholder="Nom de l’objet"></div>
    <div class="two">
      <div class="field"><label for="lkBrand">Marque</label><input id="lkBrand" type="text" autocomplete="off" value="${esc(d.brand || '')}" placeholder="—"></div>
      <div class="field"><label for="lkPrice">Prix (€)</label><input id="lkPrice" type="text" inputmode="decimal" autocomplete="off" value="${d.price != null && (!d.currency || d.currency === 'EUR') ? String(d.price).replace('.', ',') : ''}" placeholder="—"></div>
    </div>
    <div class="field"><span class="flabel" id="lkTypeL">Type</span><div class="chips lk-wrap" role="group" aria-labelledby="lkTypeL">${T.map(k => `<button type="button" class="chip" data-lktype="${k}" aria-pressed="${lk.type === k}">${TYPES[k].label}</button>`).join('')}</div></div>
    <div class="field"><span class="flabel" id="lkToL">Ajouter à</span><div class="chips lk-wrap" role="radiogroup" aria-labelledby="lkToL">${Object.entries(where).map(([k, l]) => `<button type="button" class="chip" role="radio" data-lkto="${k}" aria-checked="${state.addTo === k}" aria-pressed="${state.addTo === k}">${l}</button>`).join('')}</div></div>
    <button type="button" class="btn sun" id="lkAdd">Ajouter ${ADDED_TO[state.addTo]}</button>
    <p class="chart-note">Lu sur ${esc(d.site || new URL(d.url).hostname)}. Le lien est gardé dans la fiche${state.addTo === 'cadeau' ? ' et visible sur ta liste cadeaux' : ''}.</p>`;
}
async function linkAdd(){
  const d = lk.data; if (!d || !store) return;
  const title = ($('lkTitle').value || '').trim();
  if (!title) { $('lkTitle').focus(); toast('Donne un titre à la fiche.'); return; }
  const pv = parseFloat(String($('lkPrice').value).replace(/\s|€/g, '').replace(',', '.'));
  const id = store.newId();
  const it = { ...newBase(id), type: lk.type, title, creator: ($('lkBrand').value || '').trim(),
    price: pv >= 0 && pv <= 100000 ? Math.round(pv * 100) / 100 : null, extra: { url: d.url, site: d.site || '' } };
  const pic = lk.pic >= 0 ? (d.images || [])[lk.pic] : null;
  createItem(it);
  state.linkOpen = false; $('sheetWrap').hidden = true; document.body.style.overflow = '';
  showTarget(); renderAll();
  toast(`Ajouté ${ADDED_TO[state.addTo]}`);
  if (!pic) return;
  state.identifying.add(id); renderAll();
  try {
    const { data: { session } } = await sb.auth.getSession();
    const res = await fetch(`${CONFIG.SUPABASE_URL}/functions/v1/link-preview`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: CONFIG.SUPABASE_ANON_KEY, Authorization: `Bearer ${session ? session.access_token : CONFIG.SUPABASE_ANON_KEY}` },
      body: JSON.stringify({ image: pic, page: d.url }) });
    if (!res.ok || !/^image\//.test(res.headers.get('content-type') || '')) throw new Error('image');
    const url = await store.uploadPhoto(await compress(await res.blob()));
    if (find(id)) save(id, { photo: url, coverFrom: 'link' });
  } catch (e) {
    // The shop's own picture as a last resort: it shows as long as the shop keeps it online.
    if (find(id)) save(id, { photo: pic, coverFrom: 'link' });
  } finally { state.identifying.delete(id); renderAll(); }
}
$('sheet').addEventListener('click', async e => {
  if (!state.linkOpen) return;
  if (e.target.closest('#lkGo')) { linkRead(); return; }
  if (e.target.closest('#lkAdd')) { linkAdd(); return; }
  if (e.target.closest('#lkPaste')) {
    try { const t = await navigator.clipboard.readText(); if (t) { $('lkUrl').value = t.trim(); linkRead(); } }
    catch (err) { $('lkUrl').focus(); toast('Touche le champ puis « Coller ».'); }
    return;
  }
  const keep = () => { const t = $('lkTitle'), b = $('lkBrand'), p = $('lkPrice'); return t ? [t.value, b.value, p.value] : null; };
  const restore = v => { if (v) { $('lkTitle').value = v[0]; $('lkBrand').value = v[1]; $('lkPrice').value = v[2]; } };
  const pic = e.target.closest('[data-pic]'); if (pic) { const v = keep(); lk.pic = +pic.dataset.pic; renderLink(); restore(v); return; }
  const ty = e.target.closest('[data-lktype]'); if (ty) { const v = keep(); lk.type = ty.dataset.lktype; renderLink(); restore(v); return; }
  const to = e.target.closest('[data-lkto]'); if (to) { const v = keep(); setAddTo(to.dataset.lkto); renderLink(); restore(v); }
});
// A shop picture that does not load is hidden; if it was the chosen one, the next good one is chosen.
$('sheet').addEventListener('error', e => {
  const b = e.target.tagName === 'IMG' && e.target.closest('.lk-pic'); if (!b) return;
  const i = +b.dataset.pic; lk.bad.add(i); b.hidden = true;
  if (lk.pic === i) {
    const n = (lk.data.images || []).findIndex((_, k) => !lk.bad.has(k));
    lk.pic = n; document.querySelectorAll('.lk-pic').forEach(x => x.setAttribute('aria-checked', String(+x.dataset.pic === n)));
  }
}, true);
$('sheet').addEventListener('keydown', e => { if (e.target.id === 'lkUrl' && e.key === 'Enter') { e.preventDefault(); e.target.blur(); linkRead(); } });

/* ---------- account + backup ---------- */
const USER_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>';
function openAccount(){
  if (!user) return;
  state.accountOpen = true;
  $('sheet').innerHTML = `
    <div class="sheet-bar"><h2 id="sheetTitle">Mon compte</h2>
      <button type="button" class="iconbtn" id="sClose" aria-label="Fermer"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    <p class="sub">Connecté avec <strong>${esc(user.email)}</strong> · ${state.items.length} fiche${state.items.length > 1 ? 's' : ''}</p>
    <div class="panel">
      <h2>Sauvegarde</h2>
      <p class="sub">Télécharge toutes tes fiches dans un fichier, ou importe un fichier de sauvegarde, par exemple celui de la version de test.</p>
      <div class="acts"><button type="button" class="btn" data-acc="export">Exporter mes fiches</button><button type="button" class="btn" data-acc="import">Importer une sauvegarde</button></div>
    </div>
    <div class="panel">
      <h2>Infos des livres et jeux</h2>
      <p class="sub">Cherche en ligne ce qui manque : couverture, pages, année et genre des livres et BD, image des jeux (BoardGameGeek).</p>
      <div class="acts"><button type="button" class="btn" data-acc="covers">Compléter mes fiches</button></div>
    </div>
    <div class="panel">
      <h2>Importer</h2>
      <p class="sub">Reprends tes données d’autres apps. Un nouvel import met à jour les fiches déjà importées, sans doublon.</p>
      <div class="acts"><button type="button" class="btn" data-acc="ml">Jeux Myludo</button><button type="button" class="btn" data-acc="gr">Lectures Goodreads</button></div>
    </div>
    <p id="accMsg" aria-live="polite"></p>
    <button type="button" class="link" data-acc="logout" style="align-self:flex-start">Se déconnecter</button>`;
  $('sheetWrap').hidden = false; document.body.style.overflow = 'hidden';
  $('sClose').focus({preventScroll: true});
}
function exportBackup(){
  const data = {app: 'ma-pile', version: 1, exportedAt: new Date().toISOString(), items: state.items};
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], {type: 'application/json'}));
  a.download = `ma-pile-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
let importing = false;
async function importBackup(file){
  const msg = t => { const m = $('accMsg'); if (m) m.innerHTML = t; };
  let list;
  try { const j = JSON.parse(await file.text()); list = Array.isArray(j) ? j : j && j.items; } catch (e) { list = null; }
  if (!Array.isArray(list)) { msg('Ce fichier n’est pas une sauvegarde Ma Pile.'); return; }
  const have = new Set(state.items.map(i => i.id));
  const todo = list.filter(x => x && x.id && !have.has(String(x.id)) && TYPES[x.type] && STATUS[x.status]);
  if (!todo.length) { msg('Rien à importer : toutes ces fiches sont déjà là.'); return; }
  importing = true; let done = 0, fail = 0, firstErr = '';
  for (const x of todo) {
    msg(`<span class="busy"><span class="spin"></span>Import en cours : ${done + fail} / ${todo.length}</span>`);
    let uploaded = null;
    try {
      let photo = typeof x.photo === 'string' ? x.photo : null;
      if (photo && photo.startsWith('data:')) photo = uploaded = await store.uploadPhoto(dataToBlob(photo));
      await store.put(String(x.id), {...x, photo});
      done++;
    } catch (e) {
      fail++; if (!firstErr) firstErr = String(e && e.message || e);
      if (uploaded) store.removePhoto(uploaded);
    }
  }
  importing = false;
  if (fail && !done) { msg(`Aucune fiche importée. Le serveur a répondu : « ${esc(firstErr)} ». Envoie-moi ce message si ça se reproduit.`); return; }
  const skipped = list.length - todo.length;
  msg(`<strong>${done} fiche${done > 1 ? 's' : ''} importée${done > 1 ? 's' : ''}.</strong>${skipped ? ` ${skipped} déjà présente${skipped > 1 ? 's' : ''}, ignorée${skipped > 1 ? 's' : ''}.` : ''}${fail ? ` ${fail} en échec : relance l’import pour réessayer.` : ''}`);
  store.reload().catch(() => {});
}
$('sheet').addEventListener('click', e => {
  const b = e.target.closest('[data-acc]'); if (!b) return;
  if (b.dataset.acc === 'export') exportBackup();
  else if (b.dataset.acc === 'import') { if (!importing) $('backupFile').click(); }
  // Imports used to sit at the bottom of Collection and Lectures; their progress still shows there.
  else if (b.dataset.acc === 'ml' || b.dataset.acc === 'gr') {
    const ml = b.dataset.acc === 'ml';
    closeSheet(); setView(ml ? 'collection' : 'lectures');
    $(ml ? 'mlFile' : 'grFile').click();
  }
  else if (b.dataset.acc === 'covers') fillDetails();
  else if (b.dataset.acc === 'logout') { try { localStorage.removeItem(CACHE_KEY); } catch (err) {} sb.auth.signOut().finally(() => location.reload()); }
});
$('backupFile').onchange = e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) importBackup(f); };
$('acctBtn').onclick = openAccount;

/* ---------- sign in ---------- */
function lock(on){ document.body.classList.toggle('locked', on); $('auth').hidden = !on; }
function authMsg(t, bad){ const m = $('authMsg'); m.textContent = t; m.classList.toggle('bad', !!bad); }
const frErr = e => {
  const m = String(e && e.message || '');
  if (/invalid login/i.test(m)) return 'E-mail ou mot de passe incorrect.';
  if (/not confirmed/i.test(m)) return 'Confirme d’abord ton adresse : ouvre l’e-mail reçu, puis reviens te connecter.';
  if (/signups? not allowed|disabled/i.test(m)) return 'La création de compte est fermée sur cette app.';
  if (/password/i.test(m) && /6|short|least/i.test(m)) return 'Mot de passe trop court : 6 caractères minimum.';
  if (/already registered|already exists/i.test(m)) return 'Ce compte existe déjà : utilise « Se connecter ».';
  if (/fetch|network/i.test(m)) return 'Pas de connexion. Réessaie quand tu as du réseau.';
  return m || 'Une erreur est survenue. Réessaie.';
};
$('authForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!sb) return;
  const email = $('aEmail').value.trim(), password = $('aPass').value;
  if (!email || !password) { authMsg('Indique ton e-mail et ton mot de passe.', true); return; }
  const signup = e.submitter && e.submitter.dataset.mode === 'signup';
  const btns = $('authForm').querySelectorAll('button'); btns.forEach(b => b.disabled = true);
  authMsg(signup ? 'Création du compte…' : 'Connexion…');
  try {
    if (signup) {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) authMsg(frErr(error), true);
      else if (data.session) enter(data.session.user);
      else authMsg('Compte créé. Ouvre l’e-mail de confirmation, puis reviens ici pour te connecter.');
    } else {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) authMsg(frErr(error), true); else enter(data.user);
    }
  } catch (err) { authMsg(frErr(err), true); }
  finally { btns.forEach(b => b.disabled = false); }
});

function enter(u){
  if (user) return;
  user = u; lock(false);
  store = supabaseStore(sb, u.id);
  loadGiftLink();
  store.subscribe(items => {
    for (const [id, it] of pendingNew) { if (items.some(x => x.id === id)) pendingNew.delete(id); else items.push(it); }
    state.items = items; state.ready = true; renderAll();
  });
}

/* ---------- start ---------- */
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
renderAll();
(async () => {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    lock(true); $('authForm').hidden = true;
    authMsg('Configuration manquante : renseigne l’adresse et la clé Supabase dans config.js.', true);
    return;
  }
  sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  let session = null;
  try { session = (await sb.auth.getSession()).data.session; } catch (e) {}
  setView(location.hash.slice(1) || 'collection');
  if (session) enter(session.user); else lock(true);
  sb.auth.onAuthStateChange((ev, s) => { if (s && !user) enter(s.user); });
})();
})();
