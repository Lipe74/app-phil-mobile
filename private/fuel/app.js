// Fuel — Firebase (session séparée du Hub), connexion, données et composants communs
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.1.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, collection, doc, onSnapshot, setDoc, deleteDoc, writeBatch
} from 'https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js';
import { BUILD, FUELS, PAYMENTS, esc, num, round, nowLocal } from './core.js';

const OWNER = 'infos@phil-mobile.be';
const app = initializeApp({
  apiKey: 'AIzaSyDagghvP8ujE0fdUcYsOfmLaXps2ZSUexo',
  authDomain: 'phil-mobile.firebaseapp.com',
  projectId: 'phil-mobile',
  storageBucket: 'phil-mobile.firebasestorage.app',
  messagingSenderId: '193213939481',
  appId: '1:193213939481:web:f8a750e89f0e645b62cf88'
}, 'fuel'); // nom distinct : la session Fuel ne remplace pas celle du Hub
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache() });

const col = name => collection(db, 'fuel', 'main', name);
const ref = (name, id) => doc(db, 'fuel', 'main', name, id);

export const state = { vehicles: [], fills: [], stations: [], prices: {} };

const DEFAULT_VEHICLES = [
  { id: 'golf', name: 'Golf', company: 'Phil-Mobile', fuel: 'e10', plate: '', purchaseOdo: null, active: true, order: 1 },
  { id: 'kangoo', name: 'Kangoo', company: 'Lylou-Vely', fuel: 'diesel', plate: '', purchaseOdo: null, active: true, order: 2 }
];

export const $ = sel => document.querySelector(sel);

export function toast(message, isError = false) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = message;
  t.className = 'show' + (isError ? ' error' : '');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.className = ''; }, isError ? 6000 : 3000);
}

function fail(e) {
  console.error(e);
  toast(e.code === 'permission-denied'
    ? 'Accès refusé : publiez les nouvelles règles Firestore.'
    : 'Erreur : ' + (e.message || e), true);
}

/* ---------- Écritures ---------- */
// Firestore applique l'écriture localement tout de suite (même hors ligne) puis synchronise
const clean = o => { const data = { ...o }; delete data.id; return data; };
export function save(name, item) {
  const id = item.id || doc(col(name)).id;
  setDoc(ref(name, id), clean({ ...item, updatedAt: Date.now() })).catch(fail);
  return id;
}
export function remove(name, id) { deleteDoc(ref(name, id)).catch(fail); }

// entries : [{ col, id, data }]
export async function saveMany(entries) {
  if (!navigator.onLine) throw new Error('Connexion internet requise.');
  for (let i = 0; i < entries.length; i += 400) {
    const batch = writeBatch(db);
    entries.slice(i, i + 400).forEach(e => batch.set(ref(e.col, e.id), clean(e.data)));
    await batch.commit();
  }
}

/* ---------- Connexion et démarrage ---------- */
function loginScreen() {
  const el = document.createElement('div');
  el.id = 'login';
  el.hidden = true;
  el.innerHTML = `
    <form class="card login-card">
      <img src="icons/icon-192.png" alt="" width="80" height="80">
      <h1>Fuel</h1>
      <p class="muted">Accès privé</p>
      <label>E-mail<input name="email" type="email" autocomplete="username" value="${OWNER}" required></label>
      <label>Mot de passe<input name="password" type="password" autocomplete="current-password" required></label>
      <p class="error-text" hidden></p>
      <button class="btn primary" type="submit">Se connecter</button>
    </form>`;
  document.body.appendChild(el);
  const form = el.querySelector('form');
  const error = el.querySelector('.error-text');
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    error.hidden = true;
    try {
      await signInWithEmailAndPassword(auth, form.email.value.trim(), form.password.value);
      form.password.value = '';
    } catch (e) {
      error.textContent = e.code === 'auth/network-request-failed' ? 'Pas de connexion internet.' : 'Identifiants incorrects.';
      error.hidden = false;
    }
  });
  return el;
}

export function start(render) {
  const login = loginScreen();
  const main = $('#app');
  document.querySelectorAll('[data-build]').forEach(e => { e.textContent = BUILD; });
  $('#logout')?.addEventListener('click', () => signOut(auth).then(() => location.reload()));

  let unsubscribe = [];
  onAuthStateChanged(auth, async user => {
    unsubscribe.forEach(u => u());
    unsubscribe = [];
    if (user && user.email?.toLowerCase() !== OWNER) {
      await signOut(auth);
      toast('Ce compte n’a pas accès à Fuel.', true);
      return;
    }
    login.hidden = !!user;
    main.hidden = !user;
    $('#splash')?.remove();
    if (!user) return;

    const loaded = new Set();
    let seeded = false;
    const listen = (name, apply) => onSnapshot(col(name), { includeMetadataChanges: name === 'vehicles' }, snap => {
      apply(snap.docs.map(d => ({ id: d.id, ...d.data() })), snap);
      loaded.add(name);
      if (loaded.size === 4) render();
    }, fail);

    unsubscribe = [
      listen('vehicles', (list, snap) => {
        // Premier lancement : crée la Golf et la Kangoo (uniquement après réponse du serveur)
        if (!list.length && !snap.metadata.fromCache && !seeded) {
          seeded = true;
          DEFAULT_VEHICLES.forEach(v => save('vehicles', v));
        }
        state.vehicles = list.sort((a, b) => (a.order || 99) - (b.order || 99));
      }),
      listen('fills', list => { state.fills = list; }),
      listen('stations', list => { state.stations = list; }),
      listen('config', list => { state.prices = list.find(d => d.id === 'prices') || {}; })
    ];
  });
}

/* ---------- Composants communs ---------- */
export const vehicleClass = v => v.id === 'golf' ? 'v-golf' : v.id === 'kangoo' ? 'v-kangoo' : 'v-other';
export const activeVehicles = () => state.vehicles.filter(v => v.active !== false);
export const fillsOf = vehicleId => state.fills.filter(f => f.vehicleId === vehicleId);

const val = v => v === null || v === undefined ? '' : esc(String(v).replace('.', ','));

export function fillFormHTML(f = {}) {
  const payment = f.id ? (f.payment || '') : 'essence';
  const options = [...Object.entries(PAYMENTS), ['', 'Non renseigné']]
    .filter(([k]) => k !== '' || f.id);
  return `
    <div class="grid2">
      <label class="wide">Date et heure<input name="date" type="datetime-local" value="${esc(f.date || nowLocal())}" required></label>
      <label class="wide">Kilométrage (compteur)<input type="text" name="odo" inputmode="numeric" value="${val(f.odo)}" required></label>
      <label>Litres<input type="text" name="liters" inputmode="decimal" value="${val(f.liters)}" required></label>
      <label>Prix au litre (€)<input type="text" name="ppl" inputmode="decimal" value="${val(f.ppl)}"></label>
      <label class="wide">Montant total (€)<input type="text" name="total" inputmode="decimal" value="${val(f.total)}"></label>
    </div>
    <fieldset class="chips"><legend>Paiement</legend>
      ${options.map(([k, label]) => `<label><input type="radio" name="payment" value="${k}" ${k === payment ? 'checked' : ''}><span>${label}</span></label>`).join('')}
    </fieldset>
    <label>Station<input type="text" name="station" value="${esc(f.station)}" list="station-list" autocomplete="off"></label>
    <datalist id="station-list">${[...new Set([...state.stations.map(s => `${s.name} - ${s.description}`), ...state.fills.map(x => x.station)].filter(Boolean))].map(s => `<option value="${esc(s)}">`).join('')}</datalist>
    <label class="check"><input type="checkbox" name="full" ${f.full === false ? '' : 'checked'}> Plein complet</label>
    <label class="check"><input type="checkbox" name="missed" ${f.missed ? 'checked' : ''}> J'ai oublié d'encoder un plein avant celui-ci</label>
    <label>Remarque<input type="text" name="notes" value="${esc(f.notes)}"></label>`;
}

// Deux valeurs saisies parmi litres / prix au litre / total suffisent : la troisième est calculée
export function wireFillForm(form) {
  const get = n => num(form.elements[n].value);
  const set = (n, v, d) => { form.elements[n].value = v.toFixed(d).replace('.', ','); };
  let lastPrice = 'ppl';
  form.addEventListener('input', ev => {
    const n = ev.target.name;
    if (!['liters', 'ppl', 'total'].includes(n)) return;
    if (n !== 'liters') lastPrice = n;
    const l = get('liters'), p = get('ppl'), t = get('total');
    if (!(l > 0)) return;
    if (lastPrice === 'ppl' && p > 0) set('total', l * p, 2);
    else if (lastPrice === 'total' && t > 0) set('ppl', t / l, 3);
  });
}

// Renvoie le plein validé, ou null (saisie refusée ou annulée)
export function readFillForm(form, vehicleId, existing = {}) {
  const e = form.elements;
  const odo = num(e.odo.value), liters = num(e.liters.value);
  let ppl = num(e.ppl.value), total = num(e.total.value);
  if (!e.date.value) return toast('Indiquez la date.', true), null;
  if (!(odo > 0)) return toast('Kilométrage invalide.', true), null;
  if (!(liters > 0)) return toast('Nombre de litres invalide.', true), null;
  if (total === null && ppl !== null) total = round(liters * ppl);
  if (ppl === null && total !== null) ppl = round(total / liters, 3);
  if (!(total >= 0)) return toast('Indiquez le montant ou le prix au litre.', true), null;

  const doubts = [];
  const others = fillsOf(vehicleId).filter(f => f.id !== existing.id);
  const date = e.date.value.slice(0, 16);
  const before = others.filter(f => f.date < date).map(f => f.odo);
  const after = others.filter(f => f.date > date).map(f => f.odo);
  if (before.length && odo <= Math.max(...before)) doubts.push('le kilométrage est inférieur ou égal à celui d’un plein plus ancien');
  if (after.length && odo >= Math.min(...after)) doubts.push('le kilométrage est supérieur ou égal à celui d’un plein plus récent');
  if (liters > 100) doubts.push('plus de 100 litres');
  if (ppl > 4 || ppl < 0.4) doubts.push('prix au litre anormal');
  if (doubts.length && !confirm(`À vérifier : ${doubts.join(', ')}.\nEnregistrer quand même ?`)) return null;

  return {
    ...existing,
    vehicleId, date, odo, liters, total, ppl,
    full: e.full.checked,
    missed: e.missed.checked,
    payment: e.payment.value,
    station: e.station.value.trim(),
    notes: e.notes.value.trim()
  };
}

export const fuelLabel = v => FUELS[v.fuel] || v.fuel;
