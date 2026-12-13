// Uniamoci 2.0 — versione autonoma per Render
// Node.js solo con moduli standard: nessuna dipendenza da installare.
// Dati salvati in data/data.json (file JSON sul disco del server).
// Pagamento vero con carta NON collegato: acquirente e fornitore lo
// concordano in chat e segnano gli stati dell'ordine nell'app.
// Novità 2.0: catalogo tipo Amazon, scaglioni 1/10/50/100/500 con
// simulatore, commissione totale 5% (2% acquirente + 3% fornitore),
// consegne a casa / ritiro in negozio organizzate dall'app, reclami.
// Novità 2.1: pulsante Resetta in fondo al cruscotto Proprietario
// (solo proprietario, con conferma definitiva): "Resetta i dati"
// tiene proprietario e percentuali, "Resetta tutto" azzera anche
// proprietario e impostazioni (percentuali a 2% + 3%).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'data.json');
const TOTAL_COMMISSION = 5; // % totale della piattaforma, fissa

function defaultData() {
  return {
    settings: {
      commissionBuy: 2,   // % pagata dall'acquirente
      commissionSell: 3,  // % pagata dal fornitore (2 + 3 = 5% totale)
      ownerName: null,
      ownerCodeHash: null,
    },
    users: [],            // {id, name, codeHash, role}
    groups: [],           // vedi createGroup
    orders: [],
    complaints: [],       // {id, orderId, groupId, product, buyerId, buyerName, supplierId, supplierName, reason, description, status, responses[], createdAt, resolvedAt}
    notifications: [],    // {id, userId, text, groupId, createdAt, read}
    groupMessages: [],    // {id, groupId, userId, userName, role, text, createdAt}
    directMessages: [],   // {id, groupId, fromId, fromName, toId, toName, text, createdAt}
  };
}

function loadData() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DATA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      const d = defaultData();
      return { ...d, ...parsed, settings: { ...d.settings, ...(parsed.settings || {}) }, complaints: parsed.complaints || [] };
    }
  } catch (e) { console.error('Errore lettura dati:', e.message); }
  const d = defaultData();
  saveData(d);
  return d;
}
let db = loadData();
function saveData(data = db) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
  } catch (e) { console.error('Errore salvataggio dati:', e.message); }
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const round2 = (n) => Math.round(n * 100) / 100;
const publicUser = (u) => ({ id: u.id, name: u.name, role: u.role });

function notify(userId, text, groupId = null) {
  db.notifications.push({ id: uid(), userId, text, groupId, createdAt: new Date().toISOString(), read: false });
}

// Scaglioni esempio 2.0: 1 persona 100 €, 10 persone 85 €, 50 persone
// 70 €, 100 persone 55 €, 500 persone 40 € (cioè 100% / 85% / 70% /
// 55% / 40% del prezzo base). Usati dal simulatore e come default.
function exampleTiers(basePrice) {
  const base = Number(basePrice);
  if (!base || base <= 0) return [];
  return [
    { min: 1, price: round2(base) },
    { min: 10, price: round2(base * 0.85) },
    { min: 50, price: round2(base * 0.70) },
    { min: 100, price: round2(base * 0.55) },
    { min: 500, price: round2(base * 0.40) },
  ];
}
function parseTiers(raw) {
  return (raw || []).map((t) => ({ min: Number(t.min), price: Number(t.price) }))
    .filter((t) => t.min > 0 && t.price > 0).sort((a, b) => a.min - b.min);
}
function parseDelivery(raw) {
  const d = raw || {};
  let modes = Array.isArray(d.modes) ? d.modes.filter((m) => ['consegna', 'ritiro'].includes(m)) : [];
  if (d.mode && ['consegna', 'ritiro', 'entrambi'].includes(d.mode)) {
    modes = d.mode === 'entrambi' ? ['consegna', 'ritiro'] : [d.mode];
  }
  if (!modes.length) modes = ['consegna'];
  return {
    modes,
    cost: Number(d.cost) || 0,
    days: String(d.days || ''),
    pickupPoint: String(d.pickupPoint || ''),
    note: String(d.note || ''),
  };
}
function deliveryLabel(d) {
  if (!d) return '—';
  const modes = (d.modes || []).map((m) => (m === 'consegna' ? 'Consegna a casa' : 'Ritiro in negozio')).join(' / ');
  const extra = [];
  if (d.modes.includes('consegna')) extra.push(`costo consegna ${round2(d.cost).toFixed(2)} €`);
  if (d.days) extra.push(`tempi: ${d.days}`);
  if (d.pickupPoint) extra.push(`ritiro: ${d.pickupPoint}`);
  return modes + (extra.length ? ` (${extra.join(', ')})` : '');
}

// Prezzo applicabile ora: scaglione più alto già raggiunto (incluso 1).
function priceTierFor(group, offer) {
  const count = group.members.length;
  const reached = (offer.tiers || []).filter((t) => count >= t.min);
  return reached.length ? reached[reached.length - 1] : null;
}
function bestOfferFor(group) {
  let best = null;
  for (const offer of group.offers || []) {
    const tier = priceTierFor(group, offer);
    if (tier && (!best || tier.price < best.price)) {
      best = { offerId: offer.id, supplierId: offer.supplierId, supplierName: offer.supplierName, price: tier.price, tierMin: tier.min, delivery: offer.delivery || null };
    }
  }
  return best;
}
// Scaglione che fa concludere il gruppo: solo scaglioni con min > 1.
// Lo scaglione "1 persona" è il prezzo di partenza, non chiude il gruppo:
// il gruppo si chiude al primo scaglione di sconto raggiunto (es. 10),
// alla scadenza, o quando chi ha creato il gruppo lo chiude a mano.
function triggerOfferFor(group) {
  const count = group.members.length;
  let best = null;
  for (const offer of group.offers || []) {
    for (const tier of offer.tiers || []) {
      if (tier.min > 1 && count >= tier.min) {
        if (!best || tier.price < best.price) {
          best = { offerId: offer.id, supplierId: offer.supplierId, supplierName: offer.supplierName, price: tier.price, tierMin: tier.min, delivery: offer.delivery || null };
        }
      }
    }
  }
  return best;
}

// Conclude un gruppo: crea un ordine per ogni iscritto, calcola la
// commissione totale 5% (2% acquirente + 3% fornitore di base).
// Esempio verificato: base 90 € -> acquirente 91,80 €, fornitore
// 87,30 €, proprietario 4,50 €. Con gli scaglioni esempio, base
// 100 € a 1 persona -> acquirente 102 €, fornitore 97 €, proprietario 5 €.
function concludeGroup(group, reason) {
  const best = bestOfferFor(group);
  if (!best) return false;
  group.status = 'concluso';
  group.concludedAt = new Date().toISOString();
  group.concludedReason = reason;
  group.bestOffer = best;
  for (const m of group.members) {
    const base = best.price;
    const buyerPrice = round2(base * (1 + db.settings.commissionBuy / 100));
    const supplierAmount = round2(base * (1 - db.settings.commissionSell / 100));
    const ownerAmount = round2(buyerPrice - supplierAmount);
    const delivery = best.delivery || { modes: ['consegna'], cost: 0, days: '', pickupPoint: '' };
    db.orders.push({
      id: uid(), groupId: group.id, product: group.product,
      buyerId: m.id, buyerName: m.name,
      supplierId: best.supplierId, supplierName: best.supplierName,
      basePrice: base, buyerPrice, supplierAmount, ownerAmount,
      commissionBuy: db.settings.commissionBuy, commissionSell: db.settings.commissionSell,
      totalCommission: round2(db.settings.commissionBuy + db.settings.commissionSell),
      deliveryModes: delivery.modes, deliveryCost: round2(delivery.cost),
      deliveryDays: delivery.days || '', pickupPoint: delivery.pickupPoint || '',
      deliveryChoice: null, deliveryCostApplied: 0, totalPrice: buyerPrice,
      deliveryConfirmedBuyer: false, deliveryConfirmedSupplier: false,
      status: 'in attesa di pagamento', createdAt: new Date().toISOString(),
    });
    notify(m.id, `Acquisto concluso per "${group.product}": prezzo ${base.toFixed(2)} €, tu paghi ${buyerPrice.toFixed(2)} €. Scegli consegna o ritiro nel tuo ordine e contatta il fornitore in chat per il pagamento.`, group.id);
  }
  notify(best.supplierId, `Il gruppo "${group.product}" si è concluso con la tua offerta (${best.price.toFixed(2)} €, ${group.members.length} acquirenti). Contatta gli acquirenti in chat.`, group.id);
  saveData();
  return true;
}

function evaluateGroup(group) {
  if (!group || group.status !== 'aperto') return;
  if (triggerOfferFor(group)) {
    concludeGroup(group, 'scaglione raggiunto');
    return;
  }
  if (group.deadline && new Date() > new Date(group.deadline)) {
    const best = bestOfferFor(group);
    if (best) { concludeGroup(group, 'scadenza'); return; }
    group.status = 'scaduto';
    group.concludedAt = new Date().toISOString();
    for (const m of group.members) notify(m.id, `Il gruppo "${group.product}" è scaduto senza un'offerta valida.`, group.id);
    saveData();
  }
}
function evaluateAll() { db.groups.forEach(evaluateGroup); }
setInterval(evaluateAll, 60 * 1000); // controllo scadenze ogni minuto

// ---------- HTTP helpers ----------
function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch { resolve({}); } });
  });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function catalogItem(g) {
  const best = bestOfferFor(g);
  const tiers = (g.offers && g.offers.length ? g.offers[0].tiers : null) || g.suggestedTiers || [];
  const basePrice = g.basePrice ?? tiers.find((t) => t.min === 1)?.price ?? tiers[0]?.price ?? g.budget ?? null;
  const count = g.members.length;
  const next = tiers.filter((t) => t.min > count).sort((a, b) => a.min - b.min)[0] || null;
  return {
    groupId: g.id, product: g.product, category: g.category, city: g.city || '',
    description: g.description || '', status: g.status, createdAt: g.createdAt,
    creatorName: g.creatorName, membersCount: count,
    type: (g.offers && g.offers.length) ? 'fornitore' : 'richiesta',
    supplierName: g.offers && g.offers.length ? g.offers[0].supplierName : null,
    basePrice, tiers, bestPrice: best ? best.price : null, nextTier: next,
    delivery: best ? best.delivery : (g.offers && g.offers.length ? g.offers[0].delivery : null),
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  // --- file statici ---
  if (req.method === 'GET' && !p.startsWith('/api/')) {
    const file = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
    const safe = path.normalize(path.join(PUBLIC_DIR, file));
    if (!safe.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'Percorso non valido' });
    if (fs.existsSync(safe) && fs.statSync(safe).isFile()) {
      res.writeHead(200, { 'Content-Type': MIME[path.extname(safe)] || 'application/octet-stream' });
      return fs.createReadStream(safe).pipe(res);
    }
    return sendJson(res, 404, { error: 'File non trovato' });
  }

  const body = req.method === 'POST' ? await readBody(req) : {};
  const seg = p.split('/').filter(Boolean); // ['api', 'groups', id, ...]

  try {
    // --- accesso: nome + codice personale, ruolo scelto ---
    if (p === '/api/auth' && req.method === 'POST') {
      const name = String(body.name || '').trim();
      const code = String(body.code || '').trim();
      const role = body.role;
      if (!name || !code || !['consumatore', 'fornitore', 'proprietario'].includes(role)) {
        return sendJson(res, 400, { error: 'Servono nome, codice e ruolo.' });
      }
      if (role === 'proprietario') {
        if (!db.settings.ownerName) {
          db.settings.ownerName = name;
          db.settings.ownerCodeHash = hash(code);
          const u = { id: uid(), name, codeHash: hash(code), role };
          db.users.push(u); saveData();
          return sendJson(res, 200, { user: publicUser(u), firstOwner: true });
        }
        if (db.settings.ownerName === name && db.settings.ownerCodeHash === hash(code)) {
          let u = db.users.find((x) => x.role === 'proprietario');
          if (!u) { u = { id: uid(), name, codeHash: hash(code), role }; db.users.push(u); saveData(); }
          return sendJson(res, 200, { user: publicUser(u) });
        }
        return sendJson(res, 403, { error: 'Nome o codice proprietario non corretti.' });
      }
      let u = db.users.find((x) => x.name === name && x.codeHash === hash(code) && x.role === role);
      if (!u) { u = { id: uid(), name, codeHash: hash(code), role }; db.users.push(u); saveData(); }
      return sendJson(res, 200, { user: publicUser(u) });
    }

    // --- impostazioni pubbliche (percentuali e nome proprietario) ---
    if (p === '/api/settings' && req.method === 'GET') {
      return sendJson(res, 200, {
        commissionBuy: db.settings.commissionBuy, commissionSell: db.settings.commissionSell,
        totalCommission: round2(db.settings.commissionBuy + db.settings.commissionSell),
        ownerName: db.settings.ownerName,
      });
    }

    // --- simulatore di prezzo: scaglioni esempio 1/10/50/100/500 ---
    if (p === '/api/simulator' && req.method === 'GET') {
      const base = Number(url.searchParams.get('base')) || 100;
      return sendJson(res, 200, { basePrice: base, tiers: exampleTiers(base) });
    }

    // --- catalogo tipo Amazon: prodotti = gruppi, con ricerca/filtri ---
    if (p === '/api/catalog' && req.method === 'GET') {
      evaluateAll();
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const cat = url.searchParams.get('categoria') || '';
      const type = url.searchParams.get('tipo') || ''; // fornitore | richiesta
      let list = [...db.groups].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).map(catalogItem);
      if (q) list = list.filter((g) => (g.product + ' ' + g.city + ' ' + g.description).toLowerCase().includes(q));
      if (cat) list = list.filter((g) => g.category === cat);
      if (type) list = list.filter((g) => g.type === type);
      return sendJson(res, 200, { products: list });
    }

    // --- inserisci un prodotto nel catalogo ---
    // Fornitore: crea il prodotto con prezzo base e scaglioni esempio
    // (o personalizzati) + offerta e consegna; il gruppo parte con 0 iscritti.
    // Consumatore: propone/cerca un prodotto -> crea una richiesta (gruppo).
    if (p === '/api/products' && req.method === 'POST') {
      const creator = db.users.find((u) => u.id === body.creatorId);
      const name = String(body.name || body.product || '').trim();
      if (!creator || !name) return sendJson(res, 400, { error: 'Servono prodotto e utente.' });
      const basePrice = Number(body.basePrice) || null;
      const tiers = parseTiers(body.tiers);
      const suggestedTiers = tiers.length ? tiers : (basePrice ? exampleTiers(basePrice) : []);
      const g = {
        id: uid(), product: name, category: body.category || 'Altro', city: body.city || '',
        budget: basePrice || (Number(body.budget) || null), basePrice, suggestedTiers,
        deadline: body.deadline || null,
        description: String(body.description || ''), creatorId: creator.id, creatorName: creator.name,
        members: creator.role === 'fornitore' ? [] : [{ id: creator.id, name: creator.name, joinedAt: new Date().toISOString() }],
        offers: [], status: 'aperto', createdAt: new Date().toISOString(),
      };
      if (creator.role === 'fornitore') {
        g.offers.push({
          id: uid(), supplierId: creator.id, supplierName: creator.name,
          tiers: suggestedTiers.length ? suggestedTiers : [{ min: 1, price: basePrice || 0 }],
          note: String(body.note || ''), delivery: parseDelivery(body.delivery),
          createdAt: new Date().toISOString(),
        });
      }
      db.groups.push(g); saveData(); evaluateGroup(g);
      return sendJson(res, 200, { group: g, product: catalogItem(g) });
    }

    // --- gruppi ---
    if (p === '/api/groups' && req.method === 'GET') {
      evaluateAll();
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const cat = url.searchParams.get('categoria') || '';
      let list = [...db.groups].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      if (q) list = list.filter((g) => (g.product + ' ' + g.city + ' ' + g.description).toLowerCase().includes(q));
      if (cat) list = list.filter((g) => g.category === cat);
      return sendJson(res, 200, { groups: list });
    }
    if (p === '/api/groups' && req.method === 'POST') {
      const product = String(body.product || '').trim();
      if (!product || !body.creatorId) return sendJson(res, 400, { error: 'Servono prodotto e utente.' });
      const creator = db.users.find((u) => u.id === body.creatorId);
      if (!creator) return sendJson(res, 400, { error: 'Utente non trovato. Accedi di nuovo.' });
      const basePrice = Number(body.basePrice) || null;
      const tiers = parseTiers(body.tiers);
      const g = {
        id: uid(), product, category: body.category || 'Altro', city: body.city || '',
        budget: basePrice || (Number(body.budget) || null), basePrice,
        suggestedTiers: tiers.length ? tiers : (basePrice ? exampleTiers(basePrice) : []),
        deadline: body.deadline || null,
        description: String(body.description || ''), creatorId: creator.id, creatorName: creator.name,
        members: creator.role === 'fornitore' ? [] : [{ id: creator.id, name: creator.name, joinedAt: new Date().toISOString() }],
        offers: [], status: 'aperto', createdAt: new Date().toISOString(),
      };
      if (creator.role === 'fornitore' && (tiers.length || basePrice)) {
        g.offers.push({ id: uid(), supplierId: creator.id, supplierName: creator.name, tiers: g.suggestedTiers, note: String(body.note || ''), delivery: parseDelivery(body.delivery), createdAt: new Date().toISOString() });
      }
      db.groups.push(g); saveData(); evaluateGroup(g);
      return sendJson(res, 200, { group: g });
    }

    // --- chiudi un gruppo a mano (chi l'ha creato): conclude con la migliore offerta ---
    if (seg[0] === 'api' && seg[1] === 'groups' && seg[3] === 'close' && req.method === 'POST') {
      const g = db.groups.find((x) => x.id === seg[2]);
      if (!g) return sendJson(res, 404, { error: 'Gruppo non trovato.' });
      if (g.creatorId !== body.userId) return sendJson(res, 403, { error: 'Solo chi ha creato il gruppo può chiuderlo.' });
      if (g.status !== 'aperto') return sendJson(res, 400, { error: 'Gruppo non più aperto.' });
      if (!concludeGroup(g, 'chiuso da chi ha creato il gruppo')) return sendJson(res, 400, { error: 'Nessuna offerta valida per concludere.' });
      return sendJson(res, 200, { group: g });
    }

    // --- adesione a un gruppo ---
    if (seg[0] === 'api' && seg[1] === 'groups' && seg[3] === 'join' && req.method === 'POST') {
      const g = db.groups.find((x) => x.id === seg[2]);
      const u = db.users.find((x) => x.id === body.userId);
      if (!g || !u) return sendJson(res, 404, { error: 'Gruppo o utente non trovato.' });
      if (g.status !== 'aperto') return sendJson(res, 400, { error: 'Gruppo non più aperto.' });
      if (g.members.some((m) => m.id === u.id)) return sendJson(res, 400, { error: 'Sei già in questo gruppo.' });
      g.members.push({ id: u.id, name: u.name, joinedAt: new Date().toISOString() });
      saveData(); evaluateGroup(g);
      return sendJson(res, 200, { group: g, concluded: g.status === 'concluso' });
    }

    // --- offerta del fornitore (con consegna/ritiro) ---
    if (seg[0] === 'api' && seg[1] === 'groups' && seg[3] === 'offers' && req.method === 'POST') {
      const g = db.groups.find((x) => x.id === seg[2]);
      const u = db.users.find((x) => x.id === body.supplierId);
      if (!g || !u) return sendJson(res, 404, { error: 'Gruppo o fornitore non trovato.' });
      if (u.role !== 'fornitore') return sendJson(res, 403, { error: 'Solo un fornitore può fare offerte.' });
      if (g.status !== 'aperto') return sendJson(res, 400, { error: 'Gruppo non più aperto.' });
      let tiers = parseTiers(body.tiers);
      if (!tiers.length && Number(body.basePrice) > 0) tiers = exampleTiers(Number(body.basePrice));
      if (!tiers.length) return sendJson(res, 400, { error: 'Inserisci almeno uno scaglione valido (es. 10 persone — 85 €) o un prezzo base.' });
      const delivery = parseDelivery(body.delivery);
      const offer = { id: uid(), supplierId: u.id, supplierName: u.name, tiers, note: String(body.note || ''), delivery, createdAt: new Date().toISOString() };
      // Un fornitore sostituisce la sua offerta precedente sullo stesso gruppo.
      g.offers = (g.offers || []).filter((o) => o.supplierId !== u.id);
      g.offers.push(offer);
      for (const m of g.members) notify(m.id, `Nuova offerta di ${u.name} per "${g.product}": da ${tiers[0].price.toFixed(2)} € a ${tiers[0].min} persone. ${deliveryLabel(delivery)}`, g.id);
      saveData(); evaluateGroup(g);
      return sendJson(res, 200, { group: g });
    }

    // --- messaggi della community di un gruppo ---
    if (seg[0] === 'api' && seg[1] === 'groups' && seg[3] === 'messages' && req.method === 'GET') {
      return sendJson(res, 200, { messages: db.groupMessages.filter((m) => m.groupId === seg[2]) });
    }
    if (seg[0] === 'api' && seg[1] === 'groups' && seg[3] === 'messages' && req.method === 'POST') {
      const u = db.users.find((x) => x.id === body.userId);
      if (!u || !String(body.text || '').trim()) return sendJson(res, 400, { error: 'Servono utente e messaggio.' });
      const m = { id: uid(), groupId: seg[2], userId: u.id, userName: u.name, role: u.role, text: String(body.text).trim(), createdAt: new Date().toISOString() };
      db.groupMessages.push(m); saveData();
      return sendJson(res, 200, { message: m });
    }

    // --- contatti: visibili solo tra le parti di un ordine concluso ---
    if (seg[0] === 'api' && seg[1] === 'groups' && seg[3] === 'contacts' && req.method === 'GET') {
      const userId = url.searchParams.get('userId');
      const orders = db.orders.filter((o) => o.groupId === seg[2] && (o.buyerId === userId || o.supplierId === userId));
      if (!orders.length) return sendJson(res, 200, { contacts: [], note: 'I contatti si vedono solo dopo che l\u2019acquisto si conclude, e solo tra acquirente e fornitore di quell\u2019ordine.' });
      const contacts = orders.map((o) => (o.buyerId === userId ? { ruolo: 'fornitore', nome: o.supplierName } : { ruolo: 'acquirente', nome: o.buyerName }));
      return sendJson(res, 200, { contacts });
    }

    // --- chat diretta acquirente-fornitore ---
    if (p === '/api/direct' && req.method === 'GET') {
      const { userId, otherId, groupId } = Object.fromEntries(url.searchParams);
      const list = db.directMessages.filter((m) => m.groupId === groupId && ((m.fromId === userId && m.toId === otherId) || (m.fromId === otherId && m.toId === userId)));
      return sendJson(res, 200, { messages: list });
    }
    if (p === '/api/direct' && req.method === 'POST') {
      const from = db.users.find((x) => x.id === body.fromId);
      const to = db.users.find((x) => x.id === body.toId);
      const g = db.groups.find((x) => x.id === body.groupId);
      if (!from || !to || !g || !String(body.text || '').trim()) return sendJson(res, 400, { error: 'Dati chat non validi.' });
      const involved = (id) => g.members.some((m) => m.id === id) || (g.offers || []).some((o) => o.supplierId === id);
      if (!involved(from.id) || !involved(to.id)) return sendJson(res, 403, { error: 'La chat diretta è solo tra chi partecipa a questo gruppo.' });
      const m = { id: uid(), groupId: g.id, fromId: from.id, fromName: from.name, toId: to.id, toName: to.name, text: String(body.text).trim(), createdAt: new Date().toISOString() };
      db.directMessages.push(m);
      notify(to.id, `Messaggio diretto da ${from.name} per "${g.product}".`, g.id);
      saveData();
      return sendJson(res, 200, { message: m });
    }

    // --- ordini ---
    if (p === '/api/orders' && req.method === 'GET') {
      const userId = url.searchParams.get('userId');
      const list = db.orders.filter((o) => o.buyerId === userId || o.supplierId === userId)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      return sendJson(res, 200, { orders: list });
    }
    // Scelta consegna / ritiro da parte dell'acquirente: organizza il totale.
    if (seg[0] === 'api' && seg[1] === 'orders' && seg[3] === 'delivery' && req.method === 'POST') {
      const o = db.orders.find((x) => x.id === seg[2]);
      if (!o) return sendJson(res, 404, { error: 'Ordine non trovato.' });
      if (o.buyerId !== body.userId) return sendJson(res, 403, { error: 'Solo l\u2019acquirente sceglie consegna o ritiro.' });
      if (!['consegna', 'ritiro'].includes(body.choice)) return sendJson(res, 400, { error: 'Scegli consegna a casa o ritiro in negozio.' });
      if (!(o.deliveryModes || []).includes(body.choice)) return sendJson(res, 400, { error: 'Il fornitore non offre questa modalità per questo ordine.' });
      if (o.status === 'consegnato' || o.status === 'ritirato' || o.status === 'annullato') return sendJson(res, 400, { error: 'Ordine già chiuso.' });
      o.deliveryChoice = body.choice;
      o.deliveryCostApplied = body.choice === 'consegna' ? round2(o.deliveryCost || 0) : 0;
      o.totalPrice = round2(o.buyerPrice + o.deliveryCostApplied);
      notify(o.supplierId, `L'acquirente di "${o.product}" ha scelto: ${body.choice === 'consegna' ? 'consegna a casa' : 'ritiro in negozio'}. Totale ${o.totalPrice.toFixed(2)} €.`, o.groupId);
      saveData();
      return sendJson(res, 200, { order: o });
    }
    // Conferma di consegna/ritiro da entrambe le parti.
    if (seg[0] === 'api' && seg[1] === 'orders' && seg[3] === 'confirm-delivery' && req.method === 'POST') {
      const o = db.orders.find((x) => x.id === seg[2]);
      if (!o) return sendJson(res, 404, { error: 'Ordine non trovato.' });
      if (o.buyerId === body.userId) o.deliveryConfirmedBuyer = true;
      else if (o.supplierId === body.userId) o.deliveryConfirmedSupplier = true;
      else return sendJson(res, 403, { error: 'Solo acquirente o fornitore di questo ordine possono confermare.' });
      if (o.deliveryConfirmedBuyer && o.deliveryConfirmedSupplier) {
        if (o.status === 'spedito') o.status = 'consegnato';
        else if (o.status === 'pronto per il ritiro') o.status = 'ritirato';
        notify(o.buyerId, `Consegna confermata da entrambe le parti per "${o.product}": ${o.status}.`, o.groupId);
        notify(o.supplierId, `Consegna confermata da entrambe le parti per "${o.product}": ${o.status}.`, o.groupId);
      }
      saveData();
      return sendJson(res, 200, { order: o });
    }
    if (seg[0] === 'api' && seg[1] === 'orders' && seg[3] === 'status' && req.method === 'POST') {
      const o = db.orders.find((x) => x.id === seg[2]);
      const allowed = ['in attesa di pagamento', 'pagato', 'spedito', 'pronto per il ritiro', 'consegnato', 'ritirato', 'annullato'];
      if (!o || !allowed.includes(body.status)) return sendJson(res, 400, { error: 'Ordine o stato non valido.' });
      if (o.buyerId !== body.userId && o.supplierId !== body.userId) return sendJson(res, 403, { error: 'Solo acquirente o fornitore di questo ordine possono aggiornarlo.' });
      if (body.status === 'spedito' && o.deliveryChoice !== 'consegna') return sendJson(res, 400, { error: 'Per segnare "spedito" l\u2019acquirente deve prima scegliere la consegna a casa.' });
      if (body.status === 'pronto per il ritiro' && o.deliveryChoice !== 'ritiro') return sendJson(res, 400, { error: 'Per segnare "pronto per il ritiro" l\u2019acquirente deve prima scegliere il ritiro in negozio.' });
      if ((body.status === 'consegnato' || body.status === 'ritirato') && !(o.deliveryConfirmedBuyer && o.deliveryConfirmedSupplier)) {
        return sendJson(res, 400, { error: 'Consegna/ritiro vanno confermati da acquirente e fornitore con il pulsante "Conferma consegna".' });
      }
      o.status = body.status;
      const other = o.buyerId === body.userId ? o.supplierId : o.buyerId;
      notify(other, `Ordine "${o.product}" aggiornato: ${o.status}.`, o.groupId);
      saveData();
      return sendJson(res, 200, { order: o });
    }

    // --- reclami ---
    if (p === '/api/complaints' && req.method === 'GET') {
      const userId = url.searchParams.get('userId');
      const ownerId = url.searchParams.get('ownerId');
      if (ownerId) {
        const owner = db.users.find((u) => u.id === ownerId && u.role === 'proprietario');
        if (!owner) return sendJson(res, 403, { error: 'Accesso riservato al proprietario.' });
        return sendJson(res, 200, { complaints: [...db.complaints].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)) });
      }
      const list = db.complaints.filter((c) => c.buyerId === userId || c.supplierId === userId)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      return sendJson(res, 200, { complaints: list });
    }
    if (p === '/api/complaints' && req.method === 'POST') {
      const o = db.orders.find((x) => x.id === body.orderId);
      if (!o) return sendJson(res, 404, { error: 'Ordine non trovato.' });
      if (o.buyerId !== body.userId) return sendJson(res, 403, { error: 'Solo l\u2019acquirente può aprire un reclamo per questo ordine.' });
      if (!String(body.reason || '').trim() || !String(body.description || '').trim()) return sendJson(res, 400, { error: 'Servono motivo e descrizione del reclamo.' });
      if (db.complaints.some((c) => c.orderId === o.id && c.status !== 'risolto')) return sendJson(res, 400, { error: 'C\u2019è già un reclamo aperto per questo ordine.' });
      const c = {
        id: uid(), orderId: o.id, groupId: o.groupId, product: o.product,
        buyerId: o.buyerId, buyerName: o.buyerName, supplierId: o.supplierId, supplierName: o.supplierName,
        reason: String(body.reason).trim(), description: String(body.description).trim(),
        status: 'aperto', responses: [], createdAt: new Date().toISOString(), resolvedAt: null,
      };
      db.complaints.push(c);
      notify(o.supplierId, `Nuovo reclamo per "${o.product}" (${c.reason}). Rispondi dalla sezione Reclami.`, o.groupId);
      saveData();
      return sendJson(res, 200, { complaint: c });
    }
    if (seg[0] === 'api' && seg[1] === 'complaints' && seg[3] === 'respond' && req.method === 'POST') {
      const c = db.complaints.find((x) => x.id === seg[2]);
      if (!c) return sendJson(res, 404, { error: 'Reclamo non trovato.' });
      const u = db.users.find((x) => x.id === body.userId);
      if (!u || (u.id !== c.buyerId && u.id !== c.supplierId && u.role !== 'proprietario')) return sendJson(res, 403, { error: 'Solo acquirente, fornitore o proprietario possono rispondere.' });
      if (c.status === 'risolto') return sendJson(res, 400, { error: 'Reclamo già risolto.' });
      if (!String(body.text || '').trim()) return sendJson(res, 400, { error: 'Scrivi una risposta.' });
      c.responses.push({ id: uid(), userId: u.id, userName: u.name, role: u.role, text: String(body.text).trim(), createdAt: new Date().toISOString() });
      if (u.id === c.supplierId && c.status === 'aperto') c.status = 'in trattativa';
      const other = u.id === c.supplierId ? c.buyerId : c.supplierId;
      notify(other, `Risposta al reclamo per "${c.product}" da ${u.name}.`, c.groupId);
      saveData();
      return sendJson(res, 200, { complaint: c });
    }
    if (seg[0] === 'api' && seg[1] === 'complaints' && seg[3] === 'resolve' && req.method === 'POST') {
      const c = db.complaints.find((x) => x.id === seg[2]);
      if (!c) return sendJson(res, 404, { error: 'Reclamo non trovato.' });
      if (c.buyerId !== body.userId) return sendJson(res, 403, { error: 'Solo l\u2019acquirente conferma che il reclamo è risolto.' });
      c.status = 'risolto';
      c.resolvedAt = new Date().toISOString();
      notify(c.supplierId, `Il reclamo per "${c.product}" è stato confermato come risolto dall'acquirente.`, c.groupId);
      saveData();
      return sendJson(res, 200, { complaint: c });
    }

    // --- notifiche ---
    if (p === '/api/notifications' && req.method === 'GET') {
      const userId = url.searchParams.get('userId');
      return sendJson(res, 200, { notifications: db.notifications.filter((n) => n.userId === userId).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 50) });
    }

    // --- cruscotto proprietario ---
    if (p === '/api/owner/stats' && req.method === 'GET') {
      const owner = db.users.find((u) => u.id === url.searchParams.get('ownerId') && u.role === 'proprietario');
      if (!owner) return sendJson(res, 403, { error: 'Accesso riservato al proprietario.' });
      const matured = db.orders.filter((o) => ['pagato', 'spedito', 'pronto per il ritiro', 'consegnato', 'ritirato'].includes(o.status));
      const pending = db.orders.filter((o) => o.status === 'in attesa di pagamento');
      const sum = (arr) => round2(arr.reduce((s, o) => s + o.ownerAmount, 0));
      return sendJson(res, 200, {
        ownerName: db.settings.ownerName,
        commissionBuy: db.settings.commissionBuy, commissionSell: db.settings.commissionSell,
        totalCommission: round2(db.settings.commissionBuy + db.settings.commissionSell),
        earned: sum(matured), pending: sum(pending), totalOrders: db.orders.length,
        totalGroups: db.groups.length, totalUsers: db.users.length,
        orders: [...db.orders].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)),
        complaints: [...db.complaints].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)),
      });
    }
    // Il proprietario può cambiare solo la DIVISIONE del 5% totale
    // (es. 2% + 3%, oppure 1% + 4%): la somma deve restare 5%.
    if (p === '/api/owner/settings' && req.method === 'POST') {
      const owner = db.users.find((u) => u.id === body.ownerId && u.role === 'proprietario');
      if (!owner) return sendJson(res, 403, { error: 'Accesso riservato al proprietario.' });
      const buy = Number(body.commissionBuy);
      const sell = Number(body.commissionSell);
      if (!Number.isFinite(buy) || !Number.isFinite(sell) || buy < 0 || sell < 0 || round2(buy + sell) !== TOTAL_COMMISSION) {
        return sendJson(res, 400, { error: `La divisione deve sommare al ${TOTAL_COMMISSION}% totale (es. 2% acquirente + 3% fornitore).` });
      }
      db.settings.commissionBuy = buy;
      db.settings.commissionSell = sell;
      saveData();
      return sendJson(res, 200, { commissionBuy: buy, commissionSell: sell, totalCommission: TOTAL_COMMISSION });
    }

    // --- reset (solo proprietario, con conferma definitiva) ---
    // mode 'dati': cancella gruppi/prodotti, offerte, ordini, reclami,
    // messaggi, chat, notifiche e account di consumatori/fornitori;
    // tiene il proprietario registrato e le percentuali impostate.
    // mode 'tutto': cancella anche proprietario e impostazioni;
    // le percentuali tornano a 2% acquisto + 3% vendita e l'app
    // chiede di registrarsi di nuovo come proprietario.
    if (p === '/api/owner/reset' && req.method === 'POST') {
      const owner = db.users.find((u) => u.id === body.ownerId && u.role === 'proprietario');
      if (!owner) return sendJson(res, 403, { error: 'Accesso riservato al proprietario.' });
      if (body.confirm !== true) return sendJson(res, 400, { error: 'Per resettare devi spuntare la conferma che la cancellazione è definitiva.' });
      if (body.mode !== 'dati' && body.mode !== 'tutto') return sendJson(res, 400, { error: 'Scegli cosa resettare: i dati oppure tutto.' });
      if (body.mode === 'tutto') {
        db = defaultData();
        saveData();
        return sendJson(res, 200, { reset: 'tutto', message: 'Tutto resettato: proprietario e impostazioni azzerati.' });
      }
      const ownerUser = db.users.find((u) => u.role === 'proprietario');
      db.groups = [];
      db.orders = [];
      db.complaints = [];
      db.notifications = [];
      db.groupMessages = [];
      db.directMessages = [];
      db.users = ownerUser ? [ownerUser] : [];
      saveData();
      return sendJson(res, 200, { reset: 'dati', message: 'Dati resettati: gruppi, prodotti, ordini, reclami, messaggi e account cancellati. Proprietario e percentuali invariati.' });
    }

    // --- backup: esporta tutti i dati (solo proprietario) ---
    if (p === '/api/owner/backup' && req.method === 'GET') {
      const owner = db.users.find((u) => u.id === url.searchParams.get('ownerId') && u.role === 'proprietario');
      if (!owner) return sendJson(res, 403, { error: 'Accesso riservato al proprietario.' });
      return sendJson(res, 200, db);
    }

    return sendJson(res, 404, { error: 'API non trovata' });
  } catch (e) {
    console.error(e);
    return sendJson(res, 500, { error: 'Errore del server: ' + e.message });
  }
});

server.listen(PORT, () => console.log(`Uniamoci in ascolto sulla porta ${PORT}`));
