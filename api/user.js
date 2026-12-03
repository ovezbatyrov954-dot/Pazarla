import crypto from 'crypto';
import {
  ADMIN_SETUP_HASH,
  CARD_COLS,
  HttpError,
  OWNER_USER_ID,
  body,
  check,
  dec,
  deleteListingRows,
  enc,
  getPaytr,
  getSettings,
  isAdmin,
  notifyAdmin,
  rateLimit,
  requireAuth,
  route,
  safeEqual,
  safeLink,
  setSecret,
  sign,
  supabase,
  toCard,
} from './_lib.js';
import {
  cleanText,
  favoriteIds,
  ownProfile,
  quotaFor,
  requireId,
  requireUuid,
  sellerOf,
  sendJson,
  unreadMessageCount,
} from './_domain.js';

const REPORT_REASONS = ['sahte_ilan', 'dolandiricilik', 'yasakli_urun', 'yanlis_kategori', 'uygunsuz_icerik', 'mukerrer', 'diger'];
const PHONE_RE = /^\+?[0-9 ()-]{10,20}$/;

async function me(req) {
  const a = await requireAuth(req, { allowBlocked: true });
  const [admin, settings, paytr, favorite_ids, unread] = await Promise.all([
    isAdmin(a.profile),
    getSettings(),
    getPaytr(),
    favoriteIds(a.user.id),
    unreadMessageCount(a.user.id),
  ]);
  return {
    profile: ownProfile(a.profile, a.user.email, admin),
    unread,
    favorite_ids,
    quota: quotaFor(a.profile, settings, !!paytr),
  };
}

async function favorites(req) {
  const a = await requireAuth(req);
  const ids = await favoriteIds(a.user.id);
  if (!ids.length) return { items: [] };
  const rows = check(
    await supabase
      .from('listings')
      .select(CARD_COLS)
      .in('id', ids)
      .eq('status', 'active')
      .order('published_at', { ascending: false, nullsFirst: false }),
  );
  return { items: rows.map(toCard) };
}

async function toggleFavorite(req) {
  const a = await requireAuth(req);
  await rateLimit(`fav:${a.user.id}`, 300, 3600, 'Çok fazla favori işlemi yaptınız. Lütfen biraz bekleyin.');
  const listingId = requireId(body(req).listing_id);
  const listing = check(await supabase.from('listings').select('id,status').eq('id', listingId).maybeSingle());
  if (!listing) throw new HttpError(404, 'İlan bulunamadı.', 'NOT_FOUND');

  const existing = check(
    await supabase.from('favorites').select('listing_id').eq('user_id', a.user.id).eq('listing_id', listingId).maybeSingle(),
  );
  if (existing) {
    const { error } = await supabase.from('favorites').delete().eq('user_id', a.user.id).eq('listing_id', listingId);
    if (error) throw error;
    return { favorite: false };
  }
  if (listing.status !== 'active') {
    throw new HttpError(400, 'Yalnızca yayındaki ilanlar favorilere eklenebilir.', 'NOT_ACTIVE');
  }
  const { error } = await supabase.from('favorites').insert({ user_id: a.user.id, listing_id: listingId });
  if (error) throw error;
  return { favorite: true };
}

async function seller(req) {
  const id = requireUuid(req.query.id);
  const s = await sellerOf(id);
  if (!s) throw new HttpError(404, 'Satıcı bulunamadı.', 'NOT_FOUND');
  const rows = check(
    await supabase
      .from('listings')
      .select(CARD_COLS)
      .eq('user_id', id)
      .eq('status', 'active')
      .order('published_at', { ascending: false, nullsFirst: false })
      .limit(60),
  );
  return { seller: s, items: rows.map(toCard) };
}

const parseNotification = (raw) => {
  try {
    return JSON.parse(dec(raw) || '{}');
  } catch {
    return {};
  }
};

async function notifications(req) {
  const a = await requireAuth(req);
  const rows = check(
    await supabase
      .from('notifications')
      .select('id,data,is_read,created_at')
      .eq('user_id', a.user.id)
      .order('created_at', { ascending: false })
      .limit(50),
  );
  return {
    items: rows.map((r) => {
      const n = parseNotification(r.data);
      return {
        id: `n:${r.id}`,
        type: String(n.type || 'info'),
        title: String(n.title || ''),
        body: String(n.body || ''),
        link: safeLink(n.link),
        is_read: !!r.is_read,
        created_at: r.created_at,
      };
    }),
  };
}

async function markNotificationsRead(req) {
  const a = await requireAuth(req);
  const { error } = await supabase.from('notifications').update({ is_read: true }).eq('user_id', a.user.id).eq('is_read', false);
  if (error) throw error;
  return { ok: true };
}

async function clearNotifications(req) {
  const a = await requireAuth(req);
  const { error } = await supabase.from('notifications').delete().eq('user_id', a.user.id);
  if (error) throw error;
  return { ok: true };
}

async function updateProfile(req) {
  const a = await requireAuth(req);
  const b = body(req);
  const fullName = cleanText(b.full_name, 60, { min: 2, label: 'Ad soyad' });
  const phoneRaw = typeof b.phone === 'string' ? b.phone.trim() : '';
  if (phoneRaw && !PHONE_RE.test(phoneRaw)) throw new HttpError(400, 'Geçerli bir telefon numarası girin.', 'INVALID_INPUT');
  const phone = phoneRaw.replace(/[^0-9+]/g, '');
  const bio = cleanText(typeof b.bio === 'string' ? b.bio : '', 300, { label: 'Hakkında' });

  let cityId = null;
  let cityName = null;
  if (b.city_id !== null && b.city_id !== undefined && b.city_id !== '') {
    cityId = requireId(b.city_id);
    const city = check(
      await supabase.from('cities').select('id,name').eq('id', cityId).eq('country_code', a.profile.country_code).maybeSingle(),
    );
    if (!city) throw new HttpError(400, 'Geçersiz şehir.', 'INVALID_CITY');
    cityName = city.name;
  }

  const { data, error } = await supabase
    .from('profiles')
    .update({
      full_name: fullName,
      phone: phone ? enc(phone) : null,
      show_phone: !!b.show_phone,
      whatsapp: !!b.whatsapp && !!phone,
      city_id: cityId,
      city_name: cityName,
      bio: bio || null,
    })
    .eq('id', a.user.id)
    .select('*')
    .single();
  if (error) throw error;
  return { profile: ownProfile(data, a.user.email, await isAdmin(data)) };
}

async function report(req) {
  const a = await requireAuth(req);
  const b = body(req);
  const listingId = requireId(b.listing_id);
  if (!REPORT_REASONS.includes(b.reason)) throw new HttpError(400, 'Geçersiz şikâyet nedeni.', 'INVALID_INPUT');
  const details = cleanText(typeof b.details === 'string' ? b.details : '', 500, { label: 'Açıklama' });
  await rateLimit(`report:${a.user.id}`, 10, 86400, 'Bugün çok fazla şikâyet gönderdiniz.');
  const listing = check(await supabase.from('listings').select('id,user_id').eq('id', listingId).maybeSingle());
  if (!listing) throw new HttpError(404, 'İlan bulunamadı.', 'NOT_FOUND');
  if (listing.user_id === a.user.id) throw new HttpError(400, 'Kendi ilanınızı şikâyet edemezsiniz.', 'SELF_REPORT');
  const { error } = await supabase.from('reports').insert({
    reporter_id: a.user.id,
    listing_id: listingId,
    reason: b.reason,
    details: details || null,
    status: 'open',
  });
  if (error) throw error;
  await notifyAdmin({ type: 'report', title: 'Yeni şikâyet', body: b.reason, link: '/yonetim' }, a.user.id);
  return { ok: true };
}

async function deleteAccount(req) {
  const a = await requireAuth(req, { allowBlocked: true });
  if (OWNER_USER_ID && a.user.id === OWNER_USER_ID) {
    throw new HttpError(403, 'Site sahibinin hesabı bu ekrandan silinemez.', 'FORBIDDEN');
  }
  if (body(req).confirm !== 'SİL') throw new HttpError(400, 'Onay metni hatalı.', 'INVALID_INPUT');
  const owned = check(await supabase.from('listings').select('id,images').eq('user_id', a.user.id));
  await deleteListingRows(owned || []);
  const { error } = await supabase.auth.admin.deleteUser(a.user.id);
  if (error) throw error;
  return { ok: true };
}

async function adminSetup(req) {
  const a = await requireAuth(req, { allowBlocked: true });
  return { available: !OWNER_USER_ID, is_admin: await isAdmin(a.profile) };
}

async function claimAdmin(req) {
  const a = await requireAuth(req);
  if (OWNER_USER_ID) throw new HttpError(404, 'Bu sayfa kullanılamıyor.', 'NOT_FOUND');
  await rateLimit(`claim-admin:${a.user.id}`, 5, 900, 'Çok fazla deneme yaptınız. Lütfen daha sonra tekrar deneyin.');
  const digest = crypto.createHash('sha256').update(String(body(req).code || '')).digest('hex');
  if (!safeEqual(digest, ADMIN_SETUP_HASH)) throw new HttpError(403, 'Kurulum kodu hatalı.', 'INVALID_CODE');
  await setSecret(`admin:${a.user.id}`, sign(`admin:${a.user.id}`));
  const { error } = await supabase.from('profiles').update({ is_admin: true }).eq('id', a.user.id);
  if (error) throw error;
  return { ok: true };
}

export default route(async (req, res) => {
  const action = String(req.query.action || '');
  const m = req.method;

  if (m === 'GET') {
    if (action === 'me') return sendJson(res, await me(req));
    if (action === 'favorites') return sendJson(res, await favorites(req));
    if (action === 'seller') return sendJson(res, await seller(req));
    if (action === 'notifications') return sendJson(res, await notifications(req));
    if (action === 'admin-setup') return sendJson(res, await adminSetup(req));
  }
  if (m === 'POST') {
    if (action === 'favorite') return sendJson(res, await toggleFavorite(req));
    if (action === 'report') return sendJson(res, await report(req));
    if (action === 'claim-admin') return sendJson(res, await claimAdmin(req));
  }
  if (m === 'PUT') {
    if (action === 'profile') return sendJson(res, await updateProfile(req));
    if (action === 'notifications') return sendJson(res, await markNotificationsRead(req));
  }
  if (m === 'DELETE') {
    if (action === 'notifications') return sendJson(res, await clearNotifications(req));
    if (action === 'account') return sendJson(res, await deleteAccount(req));
  }

  throw new HttpError(400, 'Geçersiz istek.', 'INVALID_ACTION');
});
