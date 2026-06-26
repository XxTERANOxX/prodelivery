/**
 * PRO DELIVERY — Cloud Functions
 * Webhook Mercado Pago → ativa/bloqueia tenant automaticamente
 *
 * SETUP:
 *   npm install -g firebase-tools
 *   cd functions && npm install
 *   firebase deploy --only functions
 */

const functions   = require('firebase-functions');
const admin       = require('firebase-admin');
const fetch       = require('node-fetch');

admin.initializeApp();
const db = admin.firestore();

// ─────────────────────────────────────────────────────────────
//  CONFIG — preencha com seus dados do Mercado Pago
// ─────────────────────────────────────────────────────────────
const MP_ACCESS_TOKEN = functions.config().mp?.access_token || 'SEU_ACCESS_TOKEN_MP_AQUI';

// Status do MP que significam pagamento aprovado
const STATUS_APROVADO = ['authorized', 'active'];
// Status que significam cancelamento/falha
const STATUS_CANCELADO = ['cancelled', 'paused', 'ended', 'charged_back', 'rejected'];

// ─────────────────────────────────────────────────────────────
//  WEBHOOK PRINCIPAL — recebe notificações do MP
// ─────────────────────────────────────────────────────────────
exports.mpWebhook = functions.https.onRequest(async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');

  // MP envia POST com o ID do recurso alterado
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  const body = req.body;
  const tipo = body.type || body.topic || '';

  // MP manda um ping de validação — responder 200 imediatamente
  if (!tipo || tipo === 'test') {
    console.log('[MP Webhook] Ping de validação recebido');
    return res.status(200).send('OK');
  }

  console.log('[MP Webhook] Recebido:', JSON.stringify(body));

  try {
    let mpData = null, payerEmail = null, mpStatus = null, subscriptionId = null, amount = 0;
    let acaoTomada = 'ignorado';

    // ── ASSINATURAS (preapproval) ──
    if (tipo === 'subscription_preapproval' || tipo === 'preapproval') {
      subscriptionId = body.id || body.data?.id;
      if (!subscriptionId) return res.status(400).send('ID ausente');

      // Busca detalhes no MP
      const mpRes = await fetch(`https://api.mercadopago.com/preapproval/${subscriptionId}`, {
        headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` }
      });
      mpData = await mpRes.json();

      mpStatus      = mpData.status;
      payerEmail    = mpData.payer_email;
      amount        = mpData.auto_recurring?.transaction_amount || 0;

      // Encontra o tenant pelo e-mail do pagador
      const tenant = await buscarTenantPorEmail(payerEmail);

      if (STATUS_APROVADO.includes(mpStatus)) {
        if (tenant) {
          await db.collection('tenants').doc(tenant.uid).update({
            status:            'active',
            mpSubscriptionId:  subscriptionId,
            mpPayerId:         mpData.payer_id?.toString() || null,
            activatedAt:       new Date().toISOString(),
            activatedBy:       'mp_webhook'
          });
          acaoTomada = `ativado: ${tenant.uid}`;
          console.log('[MP Webhook] Tenant ativado:', tenant.uid, tenant.email);
        } else {
          acaoTomada = `email_nao_encontrado: ${payerEmail}`;
          console.warn('[MP Webhook] Tenant não encontrado para:', payerEmail);
        }
      } else if (STATUS_CANCELADO.includes(mpStatus)) {
        if (tenant) {
          await db.collection('tenants').doc(tenant.uid).update({
            status:    'expired',
            cancelledAt: new Date().toISOString(),
            cancelReason: mpStatus
          });
          acaoTomada = `expirado: ${tenant.uid}`;
          console.log('[MP Webhook] Tenant expirado:', tenant.uid);
        }
      }
    }

    // ── PAGAMENTO AVULSO (payment) ──
    else if (tipo === 'payment') {
      const paymentId = body.data?.id || body.id;
      if (!paymentId) return res.status(400).send('Payment ID ausente');

      const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
        headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` }
      });
      mpData     = await mpRes.json();
      mpStatus   = mpData.status;
      payerEmail = mpData.payer?.email;
      amount     = mpData.transaction_amount || 0;

      if (mpStatus === 'approved') {
        const tenant = await buscarTenantPorEmail(payerEmail);
        if (tenant) {
          // Pagamento avulso → ativa por 30 dias
          const expira = new Date();
          expira.setDate(expira.getDate() + 30);
          await db.collection('tenants').doc(tenant.uid).update({
            status:     'active',
            activatedAt: new Date().toISOString(),
            activatedBy: 'mp_payment',
            trialEnd:    expira.toISOString()
          });
          acaoTomada = `ativado_pagamento: ${tenant.uid}`;
        } else {
          acaoTomada = `email_nao_encontrado: ${payerEmail}`;
        }
      }
    }

    // ── SALVA LOG DO WEBHOOK ──
    await db.collection('webhook_logs').add({
      receivedAt:     admin.firestore.FieldValue.serverTimestamp(),
      type:           tipo,
      mpStatus:       mpStatus || body.status || '—',
      payerEmail:     payerEmail || '—',
      amount:         amount,
      subscriptionId: subscriptionId || null,
      action:         acaoTomada,
      rawBody:        JSON.stringify(body).substring(0, 500)
    });

    return res.status(200).send('OK');

  } catch (error) {
    console.error('[MP Webhook] Erro:', error);
    // Salva log do erro
    await db.collection('webhook_logs').add({
      receivedAt: admin.firestore.FieldValue.serverTimestamp(),
      type:       tipo,
      action:     'ERRO: ' + error.message,
      rawBody:    JSON.stringify(body).substring(0, 500)
    }).catch(() => {});
    return res.status(500).send('Internal Error');
  }
});

// ─────────────────────────────────────────────────────────────
//  HELPER — busca tenant pelo e-mail no Firestore
// ─────────────────────────────────────────────────────────────
async function buscarTenantPorEmail(email) {
  if (!email) return null;
  const snap = await db.collection('tenants')
    .where('email', '==', email.toLowerCase().trim())
    .limit(1)
    .get();
  if (snap.empty) return null;
  const doc = snap.docs[0];
  return { uid: doc.id, ...doc.data() };
}

// ─────────────────────────────────────────────────────────────
//  JOB DIÁRIO — verifica trials e assinaturas expiradas
// ─────────────────────────────────────────────────────────────
exports.verificarExpiracoes = functions.pubsub
  .schedule('every 24 hours')
  .onRun(async () => {
    const agora    = new Date().toISOString();
    const trialsSnap = await db.collection('tenants')
      .where('status', '==', 'trial')
      .where('trialEnd', '<', agora)
      .get();

    const batch = db.batch();
    trialsSnap.forEach(doc => {
      console.log('[Job] Trial expirado:', doc.id);
      batch.update(doc.ref, { status: 'expired' });
    });
    await batch.commit();
    console.log(`[Job] ${trialsSnap.size} trials expirados processados.`);
    return null;
  });
