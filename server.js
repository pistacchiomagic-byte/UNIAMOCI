// Uniamoci — versione autonoma per Render
// Node.js solo con moduli standard: nessuna dipendenza da installare.
// Dati salvati in data/data.json (file JSON sul disco del server).
// Pagamento vero con carta NON collegato: acquirente e fornitore lo
// concordano in chat e segnano gli stati dell'ordine nell'app.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'data.json');

function defaultData() {
  return {
    settings: {
      commissionBuy: 2,   // % pagata dall'acquirente
      commissionSell: 3,  // % pagata dal fornitore
      ownerName: null,
      ownerCodeHash: null,
    },
    users: [],            // {id, name, codeHash, role}
    groups: [],           // vedi createGroup
    orders: [],
    notifications: [],    // {id, userId, text, groupId, createdAt, read}
    groupMessages: [],    // {id, groupId, userId, userName, role, text, createdAt}
    directMessages: [],   // {id, groupId, fromId, fromName, toId, toName, text, createdAt}
  };
}

function loadData() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DATA_FILE)) {
      return { ...defaultData(), ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) };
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

// Migliore offerta ammissibile: prezzo più basso tra gli scaglioni
// il cui minimo è già raggiunto dal numero di iscritti.
function bestOfferFor(group) {
  const count = group.members.length;
  let best = null;
  for (const offer of group.offers || []) {
    for (const tier of offer.tiers || []) {
      if (count >= tier.min) {
        if (!best || tier.price < best.price) {
          best = { offerId: offer.id, supplierId: offer.supplierId, supplierName: offer.supplierName, price: tier.price, tierMin: tier.min };
        }
      }
    }
  }
  return best;
}

// Conclude un gruppo: crea un ordine per ogni iscritto, calcola le
// percentuali e avvisa tutti. Esempio verificato: base 90 € ->
// acquirente 91,80 €, fornitore 87,30 €, proprietario 4,50 €.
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
    db.orders.push({
      id: uid(), groupId: group.id, product: group.product,
      buyerId: m.id, buyerName: m.name,
      supplierId: best.supplierId, supplierName: best.supplierName,
      basePrice: base, buyerPrice, supplierAmount, ownerAmount,
      commissionBuy: db.settings.commissionBuy, commissionSell: db.settings.commissionSell,
      status: 'in attesa di pagamento', createdAt: new Date().toISOString(),
    });
    notify(m.id, `Acquisto concluso per "${group.product}": prezzo ${base.toFixed(2)} €, tu paghi ${buyerPrice.toFixed(2)} €. Contatta il fornitore in chat per il pagamento.`, group.id);
  }
  notify(best.supplierId, `Il gruppo "${group.product}" si è concluso con la tua offerta (${best.price.toFixed(2)} €, ${group.members.length} acquirenti). Contatta gli acquirenti in chat.`, group.id);
  saveData();
  return true;
}

function evaluateGroup(group) {
  if (!group || group.status !== 'aperto') return;
  const best = bestOfferFor(group);
  if (best) {
    // Scaglione raggiunto: c'è già un'offerta ammissibile.
    concludeGroup(group, 'scaglione raggiunto');
    return;
  }
  if (group.deadline && new Date() > new Date(group.deadline)) {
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

    // --- impostazioni pubbliche (solo percentuali e nome proprietario) ---
    if (p === '/api/settings' && req.method === 'GET') {
      return sendJson(res, 200, { commissionBuy: db.settings.commissionBuy, commissionSell: db.settings.commissionSell, ownerName: db.settings.ownerName });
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
      const g = {
        id: uid(), product, category: body.category || 'Altro', city: body.city || '',
        budget: Number(body.budget) || null, deadline: body.deadline || null,
        description: String(body.description || ''), creatorId: creator.id, creatorName: creator.name,
        members: [{ id: creator.id, name: creator.name, joinedAt: new Date().toISOString() }],
        offers: [], status: 'aperto', createdAt: new Date().toISOString(),
      };
      db.groups.push(g); saveData(); evaluateGroup(g);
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

    // --- offerta del fornitore ---
    if (seg[0] === 'api' && seg[1] === 'groups' && seg[3] === 'offers' && req.method === 'POST') {
      const g = db.groups.find((x) => x.id === seg[2]);
      const u = db.users.find((x) => x.id === body.supplierId);
      if (!g || !u) return sendJson(res, 404, { error: 'Gruppo o fornitore non trovato.' });
      if (u.role !== 'fornitore') return sendJson(res, 403, { error: 'Solo un fornitore può fare offerte.' });
      if (g.status !== 'aperto') return sendJson(res, 400, { error: 'Gruppo non più aperto.' });
      const tiers = (body.tiers || []).map((t) => ({ min: Number(t.min), price: Number(t.price) }))
        .filter((t) => t.min > 0 && t.price > 0).sort((a, b) => a.min - b.min);
      if (!tiers.length) return sendJson(res, 400, { error: 'Inserisci almeno uno scaglione valido (es. 50 persone — 500 €).' });
      const offer = { id: uid(), supplierId: u.id, supplierName: u.name, tiers, note: String(body.note || ''), createdAt: new Date().toISOString() };
      g.offers.push(offer);
      for (const m of g.members) notify(m.id, `Nuova offerta di ${u.name} per "${g.product}": da ${tiers[0].price.toFixed(2)} € a ${tiers[0].min} persone.`, g.id);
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
    if (seg[0] === 'api' && seg[1] === 'orders' && seg[3] === 'status' && req.method === 'POST') {
      const o = db.orders.find((x) => x.id === seg[2]);
      const allowed = ['in attesa di pagamento', 'pagato', 'spedito', 'consegnato', 'annullato'];
      if (!o || !allowed.includes(body.status)) return sendJson(res, 400, { error: 'Ordine o stato non valido.' });
      if (o.buyerId !== body.userId && o.supplierId !== body.userId) return sendJson(res, 403, { error: 'Solo acquirente o fornitore di questo ordine possono aggiornarlo.' });
      o.status = body.status;
      const other = o.buyerId === body.userId ? o.supplierId : o.buyerId;
      notify(other, `Ordine "${o.product}" aggiornato: ${o.status}.`, o.groupId);
      saveData();
      return sendJson(res, 200, { order: o });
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
      const matured = db.orders.filter((o) => ['pagato', 'spedito', 'consegnato'].includes(o.status));
      const pending = db.orders.filter((o) => o.status === 'in attesa di pagamento');
      const sum = (arr) => round2(arr.reduce((s, o) => s + o.ownerAmount, 0));
      return sendJson(res, 200, {
        ownerName: db.settings.ownerName,
        commissionBuy: db.settings.commissionBuy, commissionSell: db.settings.commissionSell,
        earned: sum(matured), pending: sum(pending), totalOrders: db.orders.length,
        totalGroups: db.groups.length, totalUsers: db.users.length,
        orders: [...db.orders].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)),
      });
    }
    if (p === '/api/owner/settings' && req.method === 'POST') {
      const owner = db.users.find((u) => u.id === body.ownerId && u.role === 'proprietario');
      if (!owner) return sendJson(res, 403, { error: 'Accesso riservato al proprietario.' });
      if (Number.isFinite(Number(body.commissionBuy))) db.settings.commissionBuy = Number(body.commissionBuy);
      if (Number.isFinite(Number(body.commissionSell))) db.settings.commissionSell = Number(body.commissionSell);
      saveData();
      return sendJson(res, 200, { commissionBuy: db.settings.commissionBuy, commissionSell: db.settings.commissionSell });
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
