// Fuel — fonctions pures (calculs, formats, CSV). Aucune dépendance.
export const BUILD = 'Fuel Build 1.0 - Suivi Carburant';
export const FUELS = { e10: 'Essence 95', sp98: 'Essence 98', diesel: 'Diesel' };
export const PAYMENTS = { essence: 'Carte essence', ing: 'Carte ING', cbc: 'Carte CBC' };
export const paymentLabel = p => PAYMENTS[p] || 'Non renseigné';

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Accepte la virgule ou le point décimal ; renvoie null si vide ou invalide
export function num(v) {
  const s = String(v ?? '').replace(/\s/g, '').replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
export const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export const fmt = (n, d = 2) => n == null || !Number.isFinite(n) ? '—'
  : n.toLocaleString('fr-BE', { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmtDate = s => s ? s.slice(0, 10).split('-').reverse().join('/') : '—';
export function nowLocal() {
  const d = new Date();
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export const sortFills = fills => [...fills].sort((a, b) => a.odo - b.odo || a.date.localeCompare(b.date));

// Consommation « de plein à plein », sur les pleins d'UN véhicule
export function computeVehicle(fills) {
  let prevFull = null, segL = 0, segCost = 0, broken = false;
  let km = 0, litres = 0, cost = 0;
  const rows = sortFills(fills).map(f => {
    let cons = null, dist = null;
    if (prevFull !== null) {
      segL += f.liters;
      segCost += f.total || 0;
      if (f.missed) broken = true;
    }
    if (f.full) {
      if (prevFull !== null && !broken && f.odo > prevFull) {
        dist = f.odo - prevFull;
        cons = segL / dist * 100;
        km += dist; litres += segL; cost += segCost;
      }
      prevFull = f.odo; segL = 0; segCost = 0; broken = false;
    }
    return { ...f, cons, dist, suspect: cons !== null && (cons < 3 || cons > 20) };
  });
  const spent = fills.reduce((s, f) => s + (f.total || 0), 0);
  const byPayment = {};
  fills.forEach(f => { const k = f.payment || ''; byPayment[k] = (byPayment[k] || 0) + (f.total || 0); });
  const measured = rows.filter(r => r.cons !== null);
  return {
    rows,
    avg: km ? litres / km * 100 : null,
    last: measured.length ? measured[measured.length - 1].cons : null,
    costPer100: km ? cost / km * 100 : null,
    km, spent, byPayment,
    liters: fills.reduce((s, f) => s + f.liters, 0),
    maxOdo: rows.length ? rows[rows.length - 1].odo : null,
    count: fills.length
  };
}

export function distanceM(a, b, c, d) {
  const r = x => x * Math.PI / 180;
  const h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}

/* ---------- CSV (format Fuelio, avec colonnes Payment et PurchaseOdo) ---------- */
export function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(v => v !== ''));
}

function sections(rows) {
  const out = {};
  let name = null;
  for (const r of rows) {
    if (r[0].startsWith('## ')) { name = r[0].slice(3).trim(); out[name] = { head: null, rows: [] }; }
    else if (name) {
      if (!out[name].head) out[name].head = r.map(h => h.trim());
      else out[name].rows.push(Object.fromEntries(out[name].head.map((h, i) => [h, (r[i] ?? '').trim()])));
    }
  }
  return out;
}

const safeId = s => String(s).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);

export function parseFuelio(text) {
  const s = sections(parseCSV(text));
  if (!s.Log || !s.Log.head) throw new Error('Format non reconnu : section « ## Log » absente.');
  const v = s.Vehicle?.rows[0] || {};
  const fills = [], errors = [], warnings = [];
  s.Log.rows.forEach((r, i) => {
    const date = (r.Data || '').replace(' ', 'T').slice(0, 16);
    const odo = num(r['Odo (km)']), liters = num(r['Fuel (litres)']);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(date) || odo === null || !(liters > 0)) {
      errors.push(`Ligne ${i + 1} ignorée (date, km ou litres invalides).`);
      return;
    }
    let total = num(r['Price (optional)']), ppl = num(r.VolumePrice);
    if (total === null && ppl !== null) total = round(liters * ppl);
    if (ppl === null && total !== null) ppl = round(total / liters, 3);
    if (ppl !== null && (ppl > 4 || ppl < 0.4)) warnings.push(`${fmtDate(date)} : prix au litre anormal (${fmt(ppl, 3)} €), litres et prix sont peut-être inversés.`);
    const lat = num(r['latitude (optional)']), lng = num(r['longitude (optional)']);
    fills.push({
      id: safeId(r.guid) || safeId(`${date}-${odo}`),
      date, odo, liters, total, ppl,
      full: r.Full !== '0',
      missed: r.Missed === '1',
      payment: PAYMENTS[r.Payment] ? r.Payment : '',
      station: r['City (optional)'] || '',
      stationId: r['StationID (optional)'] && r['StationID (optional)'] !== '0' ? r['StationID (optional)'] : '',
      lat, lng,
      notes: r['Notes (optional)'] || ''
    });
  });
  const byOdo = sortFills(fills);
  for (let i = 1; i < byOdo.length; i++) {
    if (byOdo[i].date < byOdo[i - 1].date) warnings.push(`${fmtDate(byOdo[i].date)} : l'ordre des dates ne suit pas celui des kilométrages.`);
  }
  const stations = (s.FavStations?.rows || []).map(r => ({
    id: safeId(r.StationID || r.guid), name: r.NameBrand || 'Station', description: r.Description || '',
    lat: num(r.Latitude), lng: num(r.Longitude)
  })).filter(x => x.id && x.lat !== null && x.lng !== null);
  return {
    vehicle: { name: v.Name || '', description: v.Description || '', model: v.Model || '', plate: v.Plate || '', purchaseOdo: num(v.PurchaseOdo) },
    fills, stations, errors, warnings
  };
}

// Protège contre l'interprétation de formules dans un tableur
const csvCell = v => {
  let s = String(v ?? '');
  if (/^[=+@]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
};
const csvLine = a => a.map(csvCell).join(',');

export function buildCSV(vehicle, fills, stations) {
  const lines = [
    csvLine(['## Vehicle']),
    csvLine(['Name', 'Description', 'Plate', 'Model', 'PurchaseOdo']),
    csvLine([vehicle.name, vehicle.company, vehicle.plate, '', vehicle.purchaseOdo]),
    csvLine(['## Log']),
    csvLine(['Data', 'Odo (km)', 'Fuel (litres)', 'Full', 'Price (optional)', 'l/100km (optional)', 'latitude (optional)', 'longitude (optional)', 'City (optional)', 'Notes (optional)', 'Missed', 'VolumePrice', 'StationID (optional)', 'Payment', 'guid'])
  ];
  computeVehicle(fills).rows.forEach(f => lines.push(csvLine([
    f.date.replace('T', ' '), f.odo, f.liters, f.full ? 1 : 0, f.total, f.cons === null ? '' : round(f.cons),
    f.lat, f.lng, f.station, f.notes, f.missed ? 1 : 0, f.ppl, f.stationId, f.payment, f.id
  ])));
  lines.push(csvLine(['## FavStations']), csvLine(['NameBrand', 'Latitude', 'Longitude', 'StationID', 'Description']));
  stations.forEach(s => lines.push(csvLine([s.name, s.lat, s.lng, s.id, s.description])));
  return lines.join('\n') + '\n';
}

// Associe un fichier importé à un véhicule existant (nom, plaque ou description)
export function guessVehicle(parsed, vehicles) {
  const hay = Object.values(parsed.vehicle).join(' ').toLowerCase();
  return vehicles.find(v => v.plate && hay.includes(v.plate.toLowerCase()))
    || vehicles.find(v => v.name && hay.includes(v.name.toLowerCase()))
    || null;
}
