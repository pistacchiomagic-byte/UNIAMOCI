// Uniamoci 2.0 — frontend (nessun framework, solo fetch verso /api/*)
let user = JSON.parse(localStorage.getItem('uniamoci_user') || 'null');
let settings = { commissionBuy: 2, commissionSell: 3, totalCommission: 5 };
let groups = [];
let products = [];
let openGroupId = null;

const $ = (id) => document.getElementById(id);
const eur = (n) => Number(n).toFixed(2) + ' €';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, method = 'GET', body = null) {
  const r = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : null,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Errore di rete');
  return data;
}

function showApp() {
  $('loginBox').hidden = true;
  $('app').hidden = false;
  $('userBar').innerHTML = `Ciao <strong>${esc(user.name)}</strong> (${esc(user.role)}) — <button class="secondary" onclick="logout()">Esci</button>`;
  $('supplierFields').hidden = user.role !== 'fornitore';
  $('createTitle').textContent = user.role === 'fornitore' ? 'Inserisci un prodotto nel catalogo' : user.role === 'consumatore' ? 'Proponi / cerca un prodotto' : 'Crea un gruppo d\u2019acquisto';
  loadSettings(); loadCatalog(); loadGroups(); loadOrders(); loadComplaints(); loadNotifs(); loadOwner();
  runSimulator();
}
function logout() { localStorage.removeItem('uniamoci_user'); location.reload(); }

async function loadSettings() {
  settings = await api('/api/settings');
  $('feeLine').textContent = `Commissione totale della piattaforma: ${settings.totalCommission}% sulle vendite concluse — ${settings.commissionBuy}% a carico dell'acquirente + ${settings.commissionSell}% a carico del fornitore.`;
}

// ---------- Catalogo tipo Amazon ----------
async function loadCatalog() {
  const q = $('search').value, cat = $('filterCat').value, type = $('filterType').value;
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (cat) params.set('categoria', cat);
  if (type) params.set('tipo', type);
  const data = await api('/api/catalog?' + params.toString());
  products = data.products;
  $('catalogList').innerHTML = products.length ? products.map(productCard).join('') : '<p class="card">Ancora nessun prodotto. Proponi il primo!</p>';
}
function productCard(pr) {
  const isJoined = groups.some((g) => g.id === pr.groupId && g.members.some((m) => m.id === user.id));
  const tag = pr.type === 'fornitore' ? '<span class="pill">Prodotto fornitore</span>' : '<span class="pill request">Richiesta consumatore</span>';
  const status = pr.status === 'aperto' ? '<span class="pill">Aperto</span>'
    : pr.status === 'concluso' ? '<span class="pill closed">Concluso</span>' : '<span class="pill expired">Scaduto</span>';
  return `<article class="group product">
    <h3>${esc(pr.product)}</h3>
    <div>${tag} ${status} <span class="meta">${esc(pr.category)} · ${esc(pr.city)}</span></div>
    <p>${esc(pr.description || '')}</p>
    <p class="price">Da <strong>${pr.basePrice != null ? eur(pr.basePrice) : '—'}</strong> a 1 persona
      ${pr.bestPrice != null && pr.bestPrice !== pr.basePrice ? `· ora <strong>${eur(pr.bestPrice)}</strong>` : ''}</p>
    <p class="meta">${pr.tiers.map((t) => `${t.min} pers. — ${eur(t.price)}`).join(' · ') || 'Ancora nessuno scaglione'}</p>
    <p><strong>${pr.membersCount}</strong> persone unite ${pr.nextTier ? `· mancano ${pr.nextTier.min - pr.membersCount} persone per ${eur(pr.nextTier.price)}` : ''}</p>
    ${pr.delivery ? `<p class="meta">Consegna: ${esc(deliveryText(pr.delivery))}</p>` : ''}
    <p class="meta">${pr.supplierName ? 'Fornitore: ' + esc(pr.supplierName) + ' · ' : ''}Creato da ${esc(pr.creatorName)}</p>
    <button onclick="openGroupFromCatalog('${pr.groupId}')">Vedi scheda</button>
    ${pr.status === 'aperto' && !isJoined ? `<button class="secondary" onclick="joinGroup('${pr.groupId}')">Unisciti al gruppo</button>` : ''}
  </article>`;
}
function deliveryText(d) {
  if (!d) return '—';
  const modes = (d.modes || []).map((m) => (m === 'consegna' ? 'consegna a casa' : 'ritiro in negozio')).join(' / ');
  const extra = [];
  if ((d.modes || []).includes('consegna')) extra.push('costo ' + eur(d.cost || 0));
  if (d.days) extra.push(d.days);
  if (d.pickupPoint) extra.push('ritiro: ' + d.pickupPoint);
  return modes + (extra.length ? ' (' + extra.join(', ') + ')' : '');
}
function openGroupFromCatalog(groupId) {
  openGroupId = groupId;
  document.querySelector('[data-tab="groups"]').click();
  loadGroups();
}
async function runSimulator() {
  const base = Number($('simBase').value) || 100;
  try {
    const data = await api('/api/simulator?base=' + base);
    $('simResult').innerHTML = '<div class="sim">' + data.tiers.map((t) => `<div class="tier"><span>${t.min} ${t.min === 1 ? 'persona' : 'persone'}</span><span><strong>${eur(t.price)}</strong></span></div>`).join('') + '</div>';
  } catch (e) { $('simResult').textContent = e.message; }
}

// ---------- Bacheca gruppi ----------
async function loadGroups() {
  const q = $('searchGroups') ? $('searchGroups').value : '';
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  const data = await api('/api/groups?' + params.toString());
  groups = data.groups;
  $('groupsList').innerHTML = groups.length ? groups.map(groupCard).join('') : '<p class="card">Ancora nessun gruppo. Crea il primo!</p>';
  if (openGroupId) renderDetail();
}
function nextTier(group) {
  const tiers = (group.offers || []).flatMap((o) => o.tiers.map((t) => ({ ...t, supplier: o.supplierName })));
  const next = tiers.filter((t) => t.min > group.members.length).sort((a, b) => a.min - b.min)[0];
  return next || null;
}
function groupCard(g) {
  const count = g.members.length;
  const best = bestPrice(g);
  const next = nextTier(g);
  const status = g.status === 'aperto' ? '<span class="pill">Aperto</span>'
    : g.status === 'concluso' ? '<span class="pill closed">Concluso</span>' : '<span class="pill expired">Scaduto</span>';
  const maxTier = Math.max(500, ...(g.offers || []).flatMap((o) => o.tiers.map((t) => t.min)));
  const progress = Math.min(100, count / maxTier * 100);
  return `<article class="group">
    <h3>${esc(g.product)}</h3>
    <div>${status} <span class="meta">${esc(g.category)} · ${esc(g.city)}${g.budget ? ' · budget max ' + eur(g.budget) : ''}</span></div>
    <p>${esc(g.description || '')}</p>
    <p><strong>${count}</strong> persone unite ${best ? '· migliore offerta: <strong>' + eur(best) + '</strong>' : '· ancora nessuna offerta'}</p>
    <div class="bar"><div style="width:${progress}%"></div></div>
    ${next ? `<p class="meta">Mancano ${next.min - count} persone per ${eur(next.price)} (${esc(next.supplier)})</p>` : ''}
    <p class="meta">Scadenza: ${g.deadline ? new Date(g.deadline).toLocaleDateString('it-IT') : '—'} · creato da ${esc(g.creatorName)}</p>
    <button onclick="openGroup('${g.id}')">Apri gruppo</button>
    ${g.status === 'aperto' && !g.members.some((m) => m.id === user.id) ? `<button class="secondary" onclick="joinGroup('${g.id}')">Unisciti</button>` : ''}
  </article>`;
}
function bestPrice(g) {
  const prices = (g.offers || []).flatMap((o) => o.tiers.filter((t) => g.members.length >= t.min).map((t) => t.price));
  return prices.length ? Math.min(...prices) : null;
}
async function joinGroup(id) {
  try {
    const data = await api(`/api/groups/${id}/join`, 'POST', { userId: user.id });
    if (data.concluded) alert('Scaglione raggiunto: acquisto concluso automaticamente! Controlla i tuoi ordini.');
    openGroupId = id; loadCatalog(); loadGroups(); loadOrders();
  } catch (e) { alert(e.message); }
}
function openGroup(id) { openGroupId = id; renderDetail(); $('groupDetail').scrollIntoView({ behavior: 'smooth' }); }

async function renderDetail() {
  const g = groups.find((x) => x.id === openGroupId);
  if (!g) { $('groupDetail').innerHTML = ''; return; }
  const msgs = await api(`/api/groups/${g.id}/messages`);
  const contacts = await api(`/api/groups/${g.id}/contacts?userId=${user.id}`);
  const isMember = g.members.some((m) => m.id === user.id);
  const isSupplier = (g.offers || []).some((o) => o.supplierId === user.id);
  const isCreator = g.creatorId === user.id;
  $('groupDetail').innerHTML = `<div class="card">
    <h2>${esc(g.product)}</h2>
    <p class="meta">${g.members.length} iscritti: ${g.members.map((m) => esc(m.name)).join(', ') || 'nessuno ancora'}</p>
    <h3>Offerte dei fornitori</h3>
    ${g.offers.length ? g.offers.map((o) => `<div class="offer"><strong>${esc(o.supplierName)}</strong>: ${o.tiers.map((t) => `${t.min} persone — ${eur(t.price)}`).join(' · ')}${o.note ? ' — ' + esc(o.note) : ''}<br><span class="meta">Consegna: ${esc(deliveryText(o.delivery))}</span></div>`).join('') : '<p>Ancora nessuna offerta. I fornitori possono competere qui sotto.</p>'}
    ${g.suggestedTiers && g.suggestedTiers.length ? `<p class="meta">Scaglioni di riferimento: ${g.suggestedTiers.map((t) => `${t.min} pers. — ${eur(t.price)}`).join(' · ')}</p>` : ''}
    ${user.role === 'fornitore' && g.status === 'aperto' ? `
      <h3>Fai un'offerta (puoi anche personalizzare gli scaglioni)</h3>
      <label>Prezzo base a 1 persona (€) <input id="oBase" type="number" min="1" step="0.01" placeholder="Es. 100 — scaglioni esempio automatici"></label>
      <label>Prezzo a 10 persone (€) <input id="t10" type="number" min="1" step="0.01"></label>
      <label>Prezzo a 50 persone (€) <input id="t50" type="number" min="1" step="0.01"></label>
      <label>Prezzo a 100 persone (€) <input id="t100" type="number" min="1" step="0.01"></label>
      <label>Prezzo a 500 persone (€) <input id="t500" type="number" min="1" step="0.01"></label>
      <label>Scaglione personalizzato: persone <input id="tCustomMin" type="number" min="2" placeholder="Es. 20"> prezzo (€) <input id="tCustomPrice" type="number" min="1" step="0.01" placeholder="Es. 80"></label>
      <label>Nota <input id="offerNote" placeholder="Es. garanzia 2 anni"></label>
      <h3>Consegna (la effettui tu, fornitore)</h3>
      <label>Modalità <select id="oMode"><option value="entrambi">Consegna a casa e ritiro in negozio</option><option value="consegna">Solo consegna a casa</option><option value="ritiro">Solo ritiro in negozio</option></select></label>
      <label>Costo consegna a casa (€) <input id="oCost" type="number" min="0" step="0.01" value="0"></label>
      <label>Tempi <input id="oDays" placeholder="Es. 3-5 giorni lavorativi"></label>
      <label>Punto di ritiro <input id="oPickup" placeholder="Es. Via Roma 10, Roma"></label>
      <button onclick="sendOffer('${g.id}')">Invia offerta</button>` : ''}
    ${isCreator && g.status === 'aperto' ? `<button class="secondary" onclick="closeGroup('${g.id}')">Chiudi il gruppo ora (conclude con la migliore offerta)</button>` : ''}
    <h3>Community</h3>
    <div class="chat">${msgs.messages.map((m) => `<p><span class="who">${esc(m.userName)}</span> (${esc(m.role)}): ${esc(m.text)}</p>`).join('') || '<p>Nessun messaggio. Scrivetevi per spalleggiarvi!</p>'}</div>
    <input id="chatText" placeholder="Scrivi alla community…">
    <button onclick="sendGroupMsg('${g.id}')">Invia</button>
    <h3>Chat diretta e contatti</h3>
    ${contacts.contacts.length
      ? `<p>${contacts.contacts.map((c) => esc(c.ruolo) + ': <strong>' + esc(c.nome) + '</strong>').join('<br>')}</p>`
      : `<p class="meta">${esc(contacts.note || 'I contatti si vedono solo dopo la conclusione, solo tra le parti.')}</p>`}
    ${(isMember || isSupplier) && g.status === 'concluso' ? `
      <label>Scrivi a <select id="dmTo">${directOptions(g)}</select></label>
      <input id="dmText" placeholder="Messaggio diretto per il pagamento…">
      <button onclick="sendDirect('${g.id}')">Invia messaggio diretto</button>
      <div id="dmList"></div>` : ''}
  </div>`;
  if ((isMember || isSupplier) && g.status === 'concluso') loadDirect(g);
}
function directOptions(g) {
  const others = [];
  for (const m of g.members) if (m.id !== user.id) others.push(m);
  for (const o of g.offers || []) if (o.supplierId !== user.id) others.push({ id: o.supplierId, name: o.supplierName });
  return [...new Map(others.map((o) => [o.id, o])).values()].map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join('');
}
async function loadDirect(g) {
  const to = $('dmTo')?.value; if (!to) return;
  const data = await api(`/api/direct?userId=${user.id}&otherId=${to}&groupId=${g.id}`);
  $('dmList').innerHTML = '<div class="chat">' + (data.messages.map((m) => `<p><span class="who">${esc(m.fromName)}:</span> ${esc(m.text)}</p>`).join('') || 'Nessun messaggio diretto.') + '</div>';
}
async function sendDirect(groupId) {
  try {
    await api('/api/direct', 'POST', { fromId: user.id, toId: $('dmTo').value, groupId, text: $('dmText').value });
    $('dmText').value = ''; renderDetail();
  } catch (e) { alert(e.message); }
}
async function sendOffer(groupId) {
  const tiers = [];
  const base = Number($('oBase').value);
  if (base > 0 && !$('t10').value && !$('t50').value && !$('t100').value && !$('t500').value && !$('tCustomPrice').value) {
    // Solo prezzo base: il server genera gli scaglioni esempio.
  } else {
    for (const [min, id] of [[1, 'oBase'], [10, 't10'], [50, 't50'], [100, 't100'], [500, 't500']]) {
      const v = Number($(id).value);
      if (v > 0) tiers.push({ min, price: v });
    }
    const cm = Number($('tCustomMin').value), cp = Number($('tCustomPrice').value);
    if (cm > 1 && cp > 0) tiers.push({ min: cm, price: cp });
  }
  try {
    await api(`/api/groups/${groupId}/offers`, 'POST', {
      supplierId: user.id, tiers, basePrice: base > 0 ? base : undefined,
      note: $('offerNote').value,
      delivery: { mode: $('oMode').value, cost: $('oCost').value, days: $('oDays').value, pickupPoint: $('oPickup').value },
    });
    loadCatalog(); loadGroups();
  } catch (e) { alert(e.message); }
}
async function closeGroup(groupId) {
  try {
    await api(`/api/groups/${groupId}/close`, 'POST', { userId: user.id });
    alert('Gruppo concluso con la migliore offerta. Controlla gli ordini.');
    loadCatalog(); loadGroups(); loadOrders();
  } catch (e) { alert(e.message); }
}
async function sendGroupMsg(groupId) {
  try {
    await api(`/api/groups/${groupId}/messages`, 'POST', { userId: user.id, text: $('chatText').value });
    renderDetail();
  } catch (e) { alert(e.message); }
}

// ---------- Ordini, consegne e reclami ----------
const ORDER_STATUSES = ['in attesa di pagamento', 'pagato', 'spedito', 'pronto per il ritiro', 'consegnato', 'ritirato', 'annullato'];
async function loadOrders() {
  const data = await api(`/api/orders?userId=${user.id}`);
  $('ordersList').innerHTML = data.orders.length ? data.orders.map((o) => {
    const isBuyer = user.id === o.buyerId;
    const deliveryInfo = `Consegna offerta: ${(o.deliveryModes || []).map((m) => (m === 'consegna' ? 'a casa' : 'ritiro in negozio')).join(' / ')}${o.deliveryModes.includes('consegna') ? ' · costo ' + eur(o.deliveryCost) : ''}${o.deliveryDays ? ' · ' + esc(o.deliveryDays) : ''}${o.pickupPoint ? ' · ritiro: ' + esc(o.pickupPoint) : ''}`;
    return `<div class="card">
    <strong>${esc(o.product)}</strong> — ${o.status}<br>
    Prezzo base ${eur(o.basePrice)} · ${isBuyer ? 'tu paghi ' + eur(o.buyerPrice) : 'tu ricevi ' + eur(o.supplierAmount)} · fornitore: ${esc(o.supplierName)} · acquirente: ${esc(o.buyerName)}<br>
    <span class="meta">${deliveryInfo}</span><br>
    ${isBuyer && !o.deliveryChoice ? `
      <label>Scegli come riceverlo
        <select id="del-${o.id}">
          ${(o.deliveryModes || []).map((m) => `<option value="${m}">${m === 'consegna' ? 'Consegna a casa' : 'Ritiro in negozio'}</option>`).join('')}
        </select>
      </label>
      <button onclick="chooseDelivery('${o.id}')">Conferma consegna / ritiro</button><br>` : ''}
    ${o.deliveryChoice ? `<p>Hai scelto: <strong>${o.deliveryChoice === 'consegna' ? 'consegna a casa' : 'ritiro in negozio'}</strong> · costo consegna ${eur(o.deliveryCostApplied)} · <strong>totale ${eur(o.totalPrice)}</strong></p>` : ''}
    <p class="meta">Conferma consegna: acquirente ${o.deliveryConfirmedBuyer ? '✓' : 'in attesa'} · fornitore ${o.deliveryConfirmedSupplier ? '✓' : 'in attesa'}</p>
    ${(o.status === 'spedito' || o.status === 'pronto per il ritiro') ? `<button onclick="confirmDelivery('${o.id}')">Conferma consegna / ritiro ricevuto</button><br>` : ''}
    <label>Aggiorna stato
      <select id="st-${o.id}">
        ${ORDER_STATUSES.map((s) => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}
      </select>
    </label>
    <button onclick="setOrderStatus('${o.id}')">Salva stato</button>
    ${isBuyer ? `
      <h3>Apri un reclamo</h3>
      <label>Motivo <select id="cr-${o.id}"><option>Prodotto danneggiato</option><option>Prodotto diverso da quello ordinato</option><option>Consegna in ritardo</option><option>Prodotto mancante</option><option>Altro</option></select></label>
      <label>Descrizione <textarea id="cd-${o.id}" placeholder="Cosa è successo?"></textarea></label>
      <button class="secondary" onclick="openComplaint('${o.id}')">Invia reclamo</button>` : ''}
  </div>`;
  }).join('') : '<p>Nessun ordine ancora.</p>';
}
async function chooseDelivery(id) {
  try {
    await api(`/api/orders/${id}/delivery`, 'POST', { userId: user.id, choice: $('del-' + id).value });
    loadOrders();
  } catch (e) { alert(e.message); }
}
async function confirmDelivery(id) {
  try {
    const data = await api(`/api/orders/${id}/confirm-delivery`, 'POST', { userId: user.id });
    if (data.order.status === 'consegnato' || data.order.status === 'ritirato') alert('Consegna confermata da entrambe le parti: ' + data.order.status + '.');
    else alert('Conferma registrata. Serve anche la conferma dell\u2019altra parte.');
    loadOrders(); loadOwner();
  } catch (e) { alert(e.message); }
}
async function setOrderStatus(id) {
  try {
    await api(`/api/orders/${id}/status`, 'POST', { userId: user.id, status: $('st-' + id).value });
    loadOrders(); loadOwner();
  } catch (e) { alert(e.message); }
}
async function openComplaint(orderId) {
  try {
    await api('/api/complaints', 'POST', { userId: user.id, orderId, reason: $('cr-' + orderId).value, description: $('cd-' + orderId).value });
    alert('Reclamo inviato al fornitore.');
    loadComplaints(); loadOwner();
  } catch (e) { alert(e.message); }
}
async function loadComplaints() {
  const data = await api(`/api/complaints?userId=${user.id}`);
  $('complaintsList').innerHTML = data.complaints.length ? data.complaints.map((c) => `<div class="card">
    <strong>${esc(c.product)}</strong> — ${esc(c.reason)} · stato: <strong>${esc(c.status)}</strong><br>
    <span class="meta">${esc(c.description)} · acquirente ${esc(c.buyerName)} · fornitore ${esc(c.supplierName)}</span>
    ${c.responses.map((r) => `<p><span class="who">${esc(r.userName)}</span> (${esc(r.role)}): ${esc(r.text)}</p>`).join('')}
    ${c.status !== 'risolto' ? `
      <input id="resp-${c.id}" placeholder="Scrivi una risposta…">
      <button onclick="respondComplaint('${c.id}')">Rispondi</button>
      ${user.id === c.buyerId ? `<button class="secondary" onclick="resolveComplaint('${c.id}')">Conferma soluzione: reclamo risolto</button>` : ''}` : `<p class="meta">Risolto il ${c.resolvedAt ? new Date(c.resolvedAt).toLocaleString('it-IT') : ''}.</p>`}
  </div>`).join('') : '<p>Nessun reclamo.</p>';
}
async function respondComplaint(id) {
  try {
    await api(`/api/complaints/${id}/respond`, 'POST', { userId: user.id, text: $('resp-' + id).value });
    loadComplaints(); loadOwner();
  } catch (e) { alert(e.message); }
}
async function resolveComplaint(id) {
  try {
    await api(`/api/complaints/${id}/resolve`, 'POST', { userId: user.id });
    alert('Reclamo segnato come risolto.');
    loadComplaints(); loadOwner();
  } catch (e) { alert(e.message); }
}
async function loadNotifs() {
  const data = await api(`/api/notifications?userId=${user.id}`);
  $('notifList').innerHTML = data.notifications.map((n) => `<div class="card">${esc(n.text)} <span class="meta">(${new Date(n.createdAt).toLocaleString('it-IT')})</span></div>`).join('') || '<p>Nessuna notifica.</p>';
}

// ---------- Proprietario ----------
async function loadOwner() {
  const box = $('ownerBox');
  if (user.role !== 'proprietario') { box.innerHTML = '<div class="card"><p>Questa sezione è solo per il proprietario della piattaforma.</p></div>'; return; }
  try {
    const s = await api(`/api/owner/stats?ownerId=${user.id}`);
    box.innerHTML = `<div class="card">
      <h2>Cruscotto proprietario</h2>
      <p>Commissione totale: <strong>${s.totalCommission}%</strong> sulle vendite concluse (fissa, non si cambia il totale).</p>
      <p>Guadagni maturati (ordini pagati/spediti/consegnati): <strong>${eur(s.earned)}</strong></p>
      <p>Guadagni in arrivo (in attesa di pagamento): <strong>${eur(s.pending)}</strong></p>
      <p>Ordini totali: ${s.totalOrders} · Gruppi: ${s.totalGroups} · Utenti: ${s.totalUsers} · Reclami: ${s.complaints.length}</p>
      <h3>Divisione della commissione (la somma deve fare 5%)</h3>
      <label>% a carico dell'acquirente <input id="feeBuy" type="number" step="0.1" min="0" max="5" value="${s.commissionBuy}"></label>
      <label>% a carico del fornitore <input id="feeSell" type="number" step="0.1" min="0" max="5" value="${s.commissionSell}"></label>
      <button onclick="saveFees()">Salva divisione</button>
      <h3>Reclami — supervisione</h3>
      ${s.complaints.map((c) => `<div class="tier"><span>${esc(c.product)} — ${esc(c.reason)} (${esc(c.status)}) · ${esc(c.buyerName)} → ${esc(c.supplierName)}</span></div>`).join('') || '<p>Nessun reclamo.</p>'}
      <h3>Registro ordini</h3>
      ${s.orders.map((o) => `<div class="tier"><span>${esc(o.product)} — ${esc(o.buyerName)} → ${esc(o.supplierName)} (${o.status})</span><span>tu: ${eur(o.ownerAmount)}</span></div>`).join('') || '<p>Nessun ordine.</p>'}
      <p><a href="/api/owner/backup?ownerId=${user.id}" target="_blank">Scarica backup dei dati (JSON)</a></p>
      <h3>Resetta l'app</h3>
      <p class="meta">Solo tu, proprietario, puoi resettare. Prima scarica il backup se vuoi tenere i dati.</p>
      <button class="danger" onclick="showResetPanel()">Resetta</button>
      <div id="resetPanel" hidden>
        <label><input type="radio" name="resetMode" value="dati" checked style="width:auto"> <strong>Resetta i dati</strong> — cancella gruppi, prodotti del catalogo, offerte, ordini, reclami, messaggi, chat, notifiche e account di consumatori/fornitori. Tieni il proprietario registrato e le percentuali impostate.</label>
        <label><input type="radio" name="resetMode" value="tutto" style="width:auto"> <strong>Resetta tutto</strong> — cancella anche il proprietario e le impostazioni. Le percentuali tornano a 2% acquisto + 3% vendita e dopo dovrai registrarti di nuovo come proprietario.</label>
        <label><input type="checkbox" id="resetConfirm" style="width:auto"> Ho capito: la cancellazione è definitiva e non si può annullare.</label>
        <button class="danger" onclick="doReset()">Conferma reset</button>
        <button class="secondary" onclick="hideResetPanel()">Annulla</button>
        <p id="resetMsg" class="msg"></p>
      </div>
    </div>`;
  } catch (e) { box.innerHTML = `<div class="card"><p>${esc(e.message)}</p></div>`; }
}
async function saveFees() {
  try {
    await api('/api/owner/settings', 'POST', { ownerId: user.id, commissionBuy: Number($('feeBuy').value), commissionSell: Number($('feeSell').value) });
    alert('Divisione salvata: il totale resta 5%.'); loadSettings(); loadOwner();
  } catch (e) { alert(e.message); }
}
function showResetPanel() { $('resetPanel').hidden = false; }
function hideResetPanel() { $('resetPanel').hidden = true; const c = $('resetConfirm'); if (c) c.checked = false; }
async function doReset() {
  const confirmBox = $('resetConfirm');
  if (!confirmBox || !confirmBox.checked) { $('resetMsg').textContent = 'Spunta la conferma: la cancellazione è definitiva.'; return; }
  const mode = (document.querySelector('input[name="resetMode"]:checked') || {}).value || 'dati';
  try {
    const data = await api('/api/owner/reset', 'POST', { ownerId: user.id, mode, confirm: true });
    if (mode === 'tutto') {
      alert(data.message + ' Ora registrati di nuovo come proprietario.');
      logout();
      return;
    }
    alert(data.message);
    hideResetPanel();
    loadSettings(); loadCatalog(); loadGroups(); loadOrders(); loadComplaints(); loadNotifs(); loadOwner();
  } catch (e) { $('resetMsg').textContent = e.message; }
}

// ---------- Avvio ----------
$('loginBtn').onclick = async () => {
  try {
    const data = await api('/api/auth', 'POST', { name: $('loginName').value, code: $('loginCode').value, role: $('loginRole').value });
    user = data.user;
    localStorage.setItem('uniamoci_user', JSON.stringify(user));
    if (data.firstOwner) alert('Sei il primo proprietario registrato. Ricorda bene nome e codice: servono per il cruscotto.');
    showApp();
  } catch (e) { $('loginMsg').textContent = e.message; }
};
$('createGroupBtn').onclick = async () => {
  try {
    const tiers = [];
    const cm1 = Number($('cMin1').value), cp1 = Number($('cPrice1').value);
    const cm2 = Number($('cMin2').value), cp2 = Number($('cPrice2').value);
    if (cm1 > 1 && cp1 > 0) tiers.push({ min: cm1, price: cp1 });
    if (cm2 > 1 && cp2 > 0) tiers.push({ min: cm2, price: cp2 });
    const data = await api('/api/products', 'POST', {
      creatorId: user.id, name: $('gProduct').value, category: $('gCategory').value,
      city: $('gCity').value, basePrice: $('gBasePrice').value, budget: $('gBudget').value,
      deadline: $('gDeadline').value, description: $('gDesc').value, tiers,
      delivery: { mode: $('dMode').value, cost: $('dCost').value, days: $('dDays').value, pickupPoint: $('dPickup').value },
    });
    $('createMsg').textContent = 'Prodotto inserito nel catalogo!';
    openGroupId = data.group.id;
    document.querySelector('[data-tab="catalog"]').click();
    loadCatalog(); loadGroups();
  } catch (e) { $('createMsg').textContent = e.message; }
};
$('refreshBtn').onclick = loadCatalog;
$('search').oninput = loadCatalog;
$('filterCat').onchange = loadCatalog;
$('filterType').onchange = loadCatalog;
$('simBtn').onclick = runSimulator;
$('simBase').oninput = runSimulator;
$('refreshGroupsBtn').onclick = loadGroups;
if ($('searchGroups')) $('searchGroups').oninput = loadGroups;
document.querySelectorAll('.tabs button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    document.querySelectorAll('.tab').forEach((t) => { t.hidden = true; });
    $('tab-' + b.dataset.tab).hidden = false;
    if (b.dataset.tab === 'catalog') loadCatalog();
    if (b.dataset.tab === 'groups') loadGroups();
    if (b.dataset.tab === 'orders') { loadOrders(); loadComplaints(); loadNotifs(); }
    if (b.dataset.tab === 'owner') loadOwner();
  };
});
if (user) showApp(); else loadSettings();
