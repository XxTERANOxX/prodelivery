// netlify/functions/admin-action.js
// Ações administrativas protegidas por ADMIN_SECRET
//
// Variáveis de ambiente necessárias:
//   FIREBASE_SA    → JSON Service Account
//   ADMIN_SECRET   → senha secreta para autenticar chamadas do painel admin

let _db = null;
async function getDb() {
  if (_db) return _db;
  const admin = require('firebase-admin');
  if (!admin.apps.length) {
    const sa = JSON.parse(process.env.FIREBASE_SA);
    admin.initializeApp({ credential: admin.credential.cert(sa) });
  }
  _db = admin.firestore();
  return _db;
}

const headers = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json'
};

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
  if (event.httpMethod !== 'POST')   return { statusCode: 405, headers, body: 'Method Not Allowed' };

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'JSON inválido' }) };
  }

  // Autenticação simples via secret
  if (body.secret !== process.env.ADMIN_SECRET) {
    return { statusCode: 401, headers, body: JSON.stringify({ error: 'Não autorizado' }) };
  }

  const db = await getDb();
  const { action, uid, dias } = body;

  try {
    if (action === 'listar') {
      const snap = await db.collection('tenants').orderBy('createdAt', 'desc').get();
      const tenants = snap.docs.map(d => ({ uid: d.id, ...d.data() }));
      return { statusCode: 200, headers, body: JSON.stringify({ tenants }) };
    }

    if (action === 'ativar') {
      await db.collection('tenants').doc(uid).update({
        status: 'active', activatedAt: new Date().toISOString(), activatedBy: 'admin_manual'
      });
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
    }

    if (action === 'bloquear') {
      await db.collection('tenants').doc(uid).update({
        status: 'blocked', blockedAt: new Date().toISOString()
      });
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
    }

    if (action === 'expirar') {
      await db.collection('tenants').doc(uid).update({
        status: 'expired', expiredAt: new Date().toISOString()
      });
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
    }

    if (action === 'trial') {
      const snap = await db.collection('tenants').doc(uid).get();
      const data = snap.data();
      const base = data?.trialEnd ? new Date(data.trialEnd) : new Date();
      if (base < new Date()) base.setTime(new Date().getTime());
      base.setDate(base.getDate() + parseInt(dias || 7));
      await db.collection('tenants').doc(uid).update({
        status: 'trial', trialEnd: base.toISOString()
      });
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true, trialEnd: base.toISOString() }) };
    }

    if (action === 'webhooks') {
      const snap = await db.collection('webhook_logs')
        .orderBy('receivedAt', 'desc').limit(30).get();
      const logs = snap.docs.map(d => {
        const data = d.data();
        return { ...data, receivedAt: data.receivedAt?.toDate?.()?.toISOString() || null };
      });
      return { statusCode: 200, headers, body: JSON.stringify({ logs }) };
    }

    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Ação desconhecida' }) };

  } catch (err) {
    console.error('[admin-action]', err);
    return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
  }
};
