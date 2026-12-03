import crypto from 'crypto';
import {
  HttpError,
  body,
  check,
  clientIp,
  getPaytr,
  getSettings,
  isAdmin,
  notify,
  originOf,
  paytrCallbackHash,
  paytrRequestToken,
  rateLimit,
  requireAuth,
  route,
  safeEqual,
  supabase,
} from './_lib.js';
import { PAYMENT_COLS, cleanText, listingsByIds, paymentRow, requireId, sendJson } from './_domain.js';

const PAYTR_TOKEN_URL = 'https://www.paytr.com/odeme/api/get-token';
const PAYMENT_TYPES = ['listing_fee', 'featured', 'showcase'];
const BASKET_LABEL = {
  listing_fee: 'İlan yayınlama ücreti',
  featured: 'Öne çıkarma',
  showcase: 'Vitrin ilanı',
};
const PAYMENT_ACTIVE_MS = 864e5;

async function myPayments(req) {
  const a = await requireAuth(req);
  const rows = check(
    await supabase.from('payments').select(PAYMENT_COLS).eq('user_id', a.user.id).order('created_at', { ascending: false }).limit(50),
  );
  const titles = await listingsByIds(rows.map((r) => r.listing_id));
  return { items: rows.map((r) => paymentRow(r, titles.get(Number(r.listing_id))?.title)) };
}

async function paymentStatus(req) {
  const a = await requireAuth(req);
  const oid = String(req.query.oid || '');
  if (!/^[A-Za-z0-9]{6,64}$/.test(oid)) throw new HttpError(400, 'Geçersiz ödeme kodu.', 'INVALID_INPUT');
  const payment = check(await supabase.from('payments').select(PAYMENT_COLS).eq('merchant_oid', oid).maybeSingle());
  if (!payment || (payment.user_id !== a.user.id && !(await isAdmin(a.profile)))) {
    throw new HttpError(404, 'Ödeme bulunamadı.', 'NOT_FOUND');
  }
  const titles = await listingsByIds([payment.listing_id]);
  return paymentRow(payment, titles.get(Number(payment.listing_id))?.title);
}

async function createPayment(req) {
  const a = await requireAuth(req);
  await rateLimit(`payment:${a.user.id}`, 20, 3600, 'Çok fazla ödeme denemesi yaptınız. Lütfen daha sonra tekrar deneyin.');
  const cfg = await getPaytr();
  if (!cfg) throw new HttpError(503, 'Ödeme sistemi henüz etkin değil.', 'PAYMENTS_DISABLED');

  const b = body(req);
  if (!PAYMENT_TYPES.includes(b.type)) throw new HttpError(400, 'Geçersiz ödeme türü.', 'INVALID_INPUT');
  const listingId = requireId(b.listing_id);
  const name = cleanText(b.name, 80, { min: 3, label: 'Ad soyad' });
  const phone = String(b.phone || '').replace(/[^0-9+]/g, '');
  if (phone.length < 10) throw new HttpError(400, 'Geçerli bir telefon numarası girin.', 'INVALID_INPUT');
  const address = cleanText(b.address, 300, { min: 10, label: 'Adres' });
  const email = a.user.email || a.profile.email;
  if (!email) throw new HttpError(400, 'Ödeme için e-posta adresi gerekli.', 'INVALID_INPUT');

  const settings = await getSettings();
  const type = b.type;
  const enabled =
    type === 'listing_fee'
      ? settings.paid_listings_enabled
      : type === 'featured'
        ? settings.featured_sales_enabled
        : settings.showcase_sales_enabled;
  const amount = Number(type === 'listing_fee' ? settings.listing_fee : type === 'featured' ? settings.featured_fee : settings.showcase_fee);
  const days = type === 'listing_fee' ? null : Number(type === 'featured' ? settings.featured_days : settings.showcase_days);
  if (!enabled || !(amount > 0)) throw new HttpError(403, 'Bu ödeme türü şu an kullanılamıyor.', 'PAYMENT_DISABLED');

  const listing = check(await supabase.from('listings').select('id,user_id,status').eq('id', listingId).maybeSingle());
  if (!listing || listing.user_id !== a.user.id) throw new HttpError(404, 'İlan bulunamadı.', 'NOT_FOUND');
  if (type === 'listing_fee' && listing.status !== 'pending_payment') {
    throw new HttpError(400, 'Bu ilan için ödeme beklenmiyor.', 'INVALID_STATE');
  }
  if (type !== 'listing_fee' && listing.status !== 'active') {
    throw new HttpError(400, 'Yalnızca yayındaki ilanlar öne çıkarılabilir.', 'INVALID_STATE');
  }

  const merchantOid = `PZ${crypto.randomBytes(10).toString('hex').toUpperCase()}`;
  const testMode = !!cfg.test_mode;
  const inserted = await supabase.from('payments').insert({
    user_id: a.user.id,
    listing_id: listingId,
    merchant_oid: merchantOid,
    type,
    amount,
    currency: 'TRY',
    days,
    status: 'pending',
    test_mode: testMode,
  });
  if (inserted.error) throw inserted.error;

  const origin = originOf(req);
  const basket = Buffer.from(JSON.stringify([[BASKET_LABEL[type], amount.toFixed(2), 1]]), 'utf8').toString('base64');
  const signedFields = {
    merchant_id: cfg.merchant_id,
    user_ip: clientIp(req),
    merchant_oid: merchantOid,
    email,
    payment_amount: String(Math.round(amount * 100)),
    user_basket: basket,
    no_installment: '1',
    max_installment: '0',
    currency: 'TL',
    test_mode: testMode ? '1' : '0',
  };
  const form = new URLSearchParams({
    ...signedFields,
    paytr_token: paytrRequestToken(cfg, signedFields),
    debug_on: '0',
    timeout_limit: '30',
    lang: 'tr',
    user_name: name,
    user_address: address,
    user_phone: phone,
    merchant_ok_url: `${origin}/odeme/sonuc?oid=${merchantOid}`,
    merchant_fail_url: `${origin}/odeme/sonuc?oid=${merchantOid}`,
  });

  const response = await fetch(PAYTR_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
    signal: AbortSignal.timeout(15000),
  });
  const json = await response.json().catch(() => null);
  if (!json || json.status !== 'success' || !json.token) {
    await supabase
      .from('payments')
      .update({ status: 'failed', failed_reason: String(json?.reason || 'token_failed').slice(0, 200) })
      .eq('merchant_oid', merchantOid);
    throw new HttpError(502, 'Ödeme sayfası hazırlanamadı. Lütfen tekrar deneyin.', 'PAYTR_TOKEN_FAILED');
  }
  return { iframe_token: json.token, merchant_oid: merchantOid, test_mode: testMode };
}

async function applyPayment(payment) {
  if (payment.type === 'listing_fee') {
    const settings = await getSettings();
    const status = settings.moderation_enabled ? 'pending' : 'active';
    const now = new Date().toISOString();
    const { error } = await supabase
      .from('listings')
      .update({ status, is_paid: true, published_at: status === 'active' ? now : null })
      .eq('id', payment.listing_id)
      .eq('status', 'pending_payment');
    if (error) throw error;
  } else {
    const column = payment.type === 'featured' ? 'featured_until' : 'showcase_until';
    const current = check(await supabase.from('listings').select(column).eq('id', payment.listing_id).maybeSingle());
    const currentUntil = current?.[column] ? new Date(current[column]).getTime() : 0;
    const base = Math.max(Date.now(), currentUntil);
    const until = new Date(base + Number(payment.days || 0) * PAYMENT_ACTIVE_MS).toISOString();
    const { error } = await supabase.from('listings').update({ [column]: until }).eq('id', payment.listing_id);
    if (error) throw error;
  }
  await notify(payment.user_id, {
    type: 'payment',
    title: 'Ödemeniz alındı',
    body: BASKET_LABEL[payment.type] || 'Ödeme tamamlandı',
    link: payment.listing_id ? `/ilan/${payment.listing_id}` : '/hesabim',
  });
}

function formFields(req) {
  const raw = req.body;
  if (raw && typeof raw === 'object') return raw;
  return Object.fromEntries(new URLSearchParams(typeof raw === 'string' ? raw : ''));
}

async function markFailed(paymentId, reason) {
  const { error } = await supabase
    .from('payments')
    .update({ status: 'failed', failed_reason: String(reason).slice(0, 200) })
    .eq('id', paymentId)
    .eq('status', 'pending');
  if (error) throw error;
}

async function paytrCallback(req, res) {
  const f = formFields(req);
  const cfg = await getPaytr();
  if (!cfg) return res.status(503).send('PAYTR notification failed: not configured');
  const expected = paytrCallbackHash(cfg, f.merchant_oid, f.status, f.total_amount);
  if (!safeEqual(expected, f.hash)) return res.status(400).send('PAYTR notification failed: bad hash');

  const payment = check(
    await supabase.from('payments').select(PAYMENT_COLS).eq('merchant_oid', String(f.merchant_oid)).maybeSingle(),
  );
  if (!payment || payment.status !== 'pending') return res.status(200).send('OK');

  if (f.status !== 'success') {
    await markFailed(payment.id, f.failed_reason_msg || 'payment_failed');
    return res.status(200).send('OK');
  }
  if (Number(f.total_amount) !== Math.round(Number(payment.amount) * 100)) {
    await markFailed(payment.id, 'amount_mismatch');
    return res.status(200).send('OK');
  }

  const claimed = await supabase
    .from('payments')
    .update({ status: 'paid', paid_at: new Date().toISOString() })
    .eq('id', payment.id)
    .eq('status', 'pending')
    .select('id');
  if (claimed.error) throw claimed.error;
  if (claimed.data?.length) await applyPayment(payment);
  return res.status(200).send('OK');
}

export default route(async (req, res) => {
  const action = String(req.query.action || '');
  if (req.method === 'GET' && !action) return sendJson(res, await myPayments(req));
  if (req.method === 'GET' && action === 'status') return sendJson(res, await paymentStatus(req));
  if (req.method === 'POST' && action === 'create') return sendJson(res, await createPayment(req));
  if (req.method === 'POST' && action === 'callback') return paytrCallback(req, res);
  throw new HttpError(400, 'Geçersiz istek.', 'INVALID_ACTION');
});
