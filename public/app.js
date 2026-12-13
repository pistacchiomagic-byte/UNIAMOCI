// Uniamoci — frontend (nessun framework, solo fetch verso /api/*)
let user = JSON.parse(localStorage.getItem('uniamoci_user') || 'null');
let settings = { commissionBuy: 2, commissionSell: 3 };
let groups = [];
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
  loadSettings(); loadGroups(); loadOrders(); loadNotifs(); loadOwner();
}
function logout() { localStorage.removeItem('uniamoci_user'); location.reload(); }

async function loadSettings() {
  settings = await api('/api/settings');
  $('feeLine').textContent = `Percentuali attuali: ${settings.commissionBuy}% sull'acquisto (acquirente) + ${settings.commissionSell}% sulla vendita (fornitore).`;
}

// ---------- Bacheca ----------
async function loadGroups() {
  const q = $('search').value, cat = $('filterCat').value;
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (cat) params.set('categoria', cat);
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
  const progress = Math.min(100, count / 200 * 100);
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
    openGroupId = id; loadGroups(); loadOrders();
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
  $('groupDetail').innerHTML = `<div class="card">
    <h2>${esc(g.product)}</h2>
    <p class="meta">${g.members.length} iscritti: ${g.members.map((m) => esc(m.name)).join(', ')}</p>
    <h3>Offerte dei fornitori</h3>
    ${g.offers.length ? g.offers.map((o) => `<div>${esc(o.supplierName)}: ${o.tiers.map((t) => `${t.min} persone — ${eur(t.price)}`).join(' · ')}${o.note ? ' — ' + esc(o.note) : ''}</div>`).join('') : '<p>Ancora nessuna offerta.</p>'}
    ${user.role === 'fornitore' && g.status === 'aperto' ? `
      <h3>Fai un'offerta</h3>
      <label>Prezzo a 50 persone (€) <input id="t50" type="number" min="1" step="0.01"></label>
      <label>Prezzo a 100 persone (€) <input id="t100" type="number" min="1" step="0.01"></label>
      <label>Prezzo a 200 persone (€) <input id="t200" type="number" min="1" step="0.01"></label>
      <label>Nota <input id="offerNote" placeholder="Es. consegna inclusa"></label>
      <button onclick="sendOffer('${g.id}')">Invia offerta</button>` : ''}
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
  for (const [min, id] of [[50, 't50'], [100, 't100'], [200, 't200']]) {
    const v = Number($(id).value);
    if (v > 0) tiers.push({ min, price: v });
  }
  try {
    await api(`/api/groups/${groupId}/offers`, 'POST', { supplierId: user.id, tiers, note: $('offerNote').value });
    loadGroups();
  } catch (e) { alert(e.message); }
}
async function sendGroupMsg(groupId) {
  try {
    await api(`/api/groups/${groupId}/messages`, 'POST', { userId: user.id, text: $('chatText').value });
    renderDetail();
  } catch (e) { alert(e.message); }
}

// ---------- Ordini e notifiche ----------
async function loadOrders() {
  const data = await api(`/api/orders?userId=${user.id}`);
  $('ordersList').innerHTML = data.orders.length ? data.orders.map((o) => `<div class="card">
    <strong>${esc(o.product)}</strong> — ${o.status}<br>
    Prezzo base ${eur(o.basePrice)} · ${user.id === o.buyerId ? 'tu paghi ' + eur(o.buyerPrice) : 'tu ricevi ' + eur(o.supplierAmount)} · fornitore: ${esc(o.supplierName)} · acquirente: ${esc(o.buyerName)}<br>
    <label>Aggiorna stato
      <select id="st-${o.id}">
        ${['in attesa di pagamento', 'pagato', 'spedito', 'consegnato', 'annullato'].map((s) => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}
      </select>
    </label>
    <button onclick="setOrderStatus('${o.id}')">Salva stato</button>
  </div>`).join('') : '<p>Nessun ordine ancora.</p>';
}
async function setOrderStatus(id) {
  try {
    await api(`/api/orders/${id}/status`, 'POST', { userId: user.id, status: $('st-' + id).value });
    loadOrders(); loadOwner();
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
      <p>Guadagni maturati (ordini pagati/spediti/consegnati): <strong>${eur(s.earned)}</strong></p>
      <p>Guadagni in arrivo (in attesa di pagamento): <strong>${eur(s.pending)}</strong></p>
      <p>Ordini totali: ${s.totalOrders} · Gruppi: ${s.totalGroups} · Utenti: ${s.totalUsers}</p>
      <label>% sull'acquisto (acquirente) <input id="feeBuy" type="number" step="0.1" min="0" value="${s.commissionBuy}"></label>
      <label>% sulla vendita (fornitore) <input id="feeSell" type="number" step="0.1" min="0" value="${s.commissionSell}"></label>
      <button onclick="saveFees()">Salva percentuali</button>
      <h3>Registro ordini</h3>
      ${s.orders.map((o) => `<div class="tier"><span>${esc(o.product)} — ${esc(o.buyerName)} → ${esc(o.supplierName)} (${o.status})</span><span>tu: ${eur(o.ownerAmount)}</span></div>`).join('') || '<p>Nessun ordine.</p>'}
      <p><a href="/api/owner/backup?ownerId=${user.id}" target="_blank">Scarica backup dei dati (JSON)</a></p>
    </div>`;
  } catch (e) { box.innerHTML = `<div class="card"><p>${esc(e.message)}</p></div>`; }
}
async function saveFees() {
  try {
    await api('/api/owner/settings', 'POST', { ownerId: user.id, commissionBuy: Number($('feeBuy').value), commissionSell: Number($('feeSell').value) });
    alert('Percentuali salvate.'); loadSettings(); loadOwner();
  } catch (e) { alert(e.message); }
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
    const data = await api('/api/groups', 'POST', {
      creatorId: user.id, product: $('gProduct').value, category: $('gCategory').value,
      city: $('gCity').value, budget: $('gBudget').value, deadline: $('gDeadline').value, description: $('gDesc').value,
    });
    $('createMsg').textContent = 'Gruppo creato!';
    openGroupId = data.group.id;
    document.querySelector('[data-tab="groups"]').click();
    loadGroups();
  } catch (e) { $('createMsg').textContent = e.message; }
};
$('refreshBtn').onclick = loadGroups;
$('search').oninput = loadGroups;
$('filterCat').onchange = loadGroups;
document.querySelectorAll('.tabs button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    document.querySelectorAll('.tab').forEach((t) => { t.hidden = true; });
    $('tab-' + b.dataset.tab).hidden = false;
    if (b.dataset.tab === 'orders') { loadOrders(); loadNotifs(); }
    if (b.dataset.tab === 'owner') loadOwner();
  };
});
if (user) showApp(); else loadSettings();
