// netlify/functions/mp-webhook.js
// Recebe notificações do Mercado Pago e ativa/bloqueia tenants no Firestore
//
// Variáveis de ambiente necessárias no Netlify Dashboard:
//   MP_ACCESS_TOKEN  → seu access token do Mercado Pago (produção)
//   FIREBASE_SA      → JSON da Service Account do Firebase (em uma linha só)

const fetch = require('node-fetch');

// ── Firebase Admin (inicializa uma vez) ──────────────────────────────────────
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

// ── Status do MP ─────────────────────────────────────────────────────────────
const STATUS_APROVADO  = ['authorized', 'active', 'approved'];
const STATUS_CANCELADO = ['cancelled', 'paused', 'ended', 'charged_back', 'rejected'];

// ── Handler principal ─────────────────────────────────────────────────────────
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { body = {}; }

  const tipo = body.type || body.topic || '';
  console.log('[MP Webhook] tipo:', tipo, '| body:', JSON.stringify(body));

  // Ping de validação do MP
  if (!tipo || tipo === 'test') {
    return { statusCode: 200, body: 'OK' };
  }

  const db = await getDb();
  const admin = require('firebase-admin');

  let mpStatus = null, payerEmail = null, subscriptionId = null, amount = 0;
  let acaoTomada = 'ignorado';

  try {
    // ── ASSINATURAS RECORRENTES ───────────────────────────────────────────────
    if (tipo === 'subscription_preapproval' || tipo === 'preapproval') {
      subscriptionId = body.id || body.data?.id;
      if (!subscriptionId) return { statusCode: 400, body: 'ID ausente' };

      const mpRes = await fetch(
        `https://api.mercadopago.com/preapproval/${subscriptionId}`,
        { headers: { Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}` } }
      );
      const mpData = await mpRes.json();
      mpStatus   = mpData.status;
      payerEmail = mpData.payer_email;
      amount     = mpData.auto_recurring?.transaction_amount || 0;

      const tenant = await buscarTenantPorEmail(db, payerEmail);

      if (STATUS_APROVADO.includes(mpStatus)) {
        if (tenant) {
          await db.collection('tenants').doc(tenant.uid).update({
            status:           'active',
            mpSubscriptionId: subscriptionId,
            mpPayerId:        String(mpData.payer_id || ''),
            activatedAt:      new Date().toISOString(),
            activatedBy:      'mp_webhook_preapproval'
          });
          acaoTomada = `ativado:${tenant.uid}`;
        } else {
          acaoTomada = `email_nao_encontrado:${payerEmail}`;
        }
      } else if (STATUS_CANCELADO.includes(mpStatus)) {
        if (tenant) {
          await db.collection('tenants').doc(tenant.uid).update({
            status:       'expired',
            cancelledAt:  new Date().toISOString(),
            cancelReason: mpStatus
          });
          acaoTomada = `expirado:${tenant.uid}`;
        }
      }
    }

    // ── PAGAMENTO AVULSO ──────────────────────────────────────────────────────
    else if (tipo === 'payment') {
      const paymentId = body.data?.id || body.id;
      if (!paymentId) return { statusCode: 400, body: 'Payment ID ausente' };

      const mpRes = await fetch(
        `https://api.mercadopago.com/v1/payments/${paymentId}`,
        { headers: { Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}` } }
      );
      const mpData = await mpRes.json();
      mpStatus   = mpData.status;
      payerEmail = mpData.payer?.email;
      amount     = mpData.transaction_amount || 0;

      if (mpStatus === 'approved') {
        const tenant = await buscarTenantPorEmail(db, payerEmail);
        if (tenant) {
          const expira = new Date();
          expira.setDate(expira.getDate() + 30);
          await db.collection('tenants').doc(tenant.uid).update({
            status:      'active',
            activatedAt: new Date().toISOString(),
            activatedBy: 'mp_payment',
            trialEnd:    expira.toISOString()
          });
          acaoTomada = `ativado_pagamento:${tenant.uid}`;
        } else {
          acaoTomada = `email_nao_encontrado:${payerEmail}`;
        }
      }
    }

    // ── Log do webhook ────────────────────────────────────────────────────────
    await db.collection('webhook_logs').add({
      receivedAt:     admin.firestore.FieldValue.serverTimestamp(),
      type:           tipo,
      mpStatus:       mpStatus || '—',
      payerEmail:     payerEmail || '—',
      amount,
      subscriptionId: subscriptionId || null,
      action:         acaoTomada,
      rawBody:        JSON.stringify(body).substring(0, 500)
    });

    return { statusCode: 200, body: 'OK' };

  } catch (err) {
    console.error('[MP Webhook] Erro:', err);
    try {
      const db2 = await getDb();
      const admin2 = require('firebase-admin');
      await db2.collection('webhook_logs').add({
        receivedAt: admin2.firestore.FieldValue.serverTimestamp(),
        type:       tipo,
        action:     'ERRO: ' + err.message,
        rawBody:    JSON.stringify(body).substring(0, 300)
      });
    } catch (_) {}
    return { statusCode: 500, body: 'Internal Error' };
  }
};

// ── Helper: busca tenant pelo e-mail ─────────────────────────────────────────
async function buscarTenantPorEmail(db, email) {
  if (!email) return null;
  const snap = await db.collection('tenants')
    .where('email', '==', email.toLowerCase().trim())
    .limit(1).get();
  if (snap.empty) return null;
  const doc = snap.docs[0];
  return { uid: doc.id, ...doc.data() };
}
