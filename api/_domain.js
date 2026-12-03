import { HttpError, check, dec, publicSettings, supabase } from './_lib.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const sendJson = (res, data) => res.status(200).json(data);

export function requireId(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(400, 'Geçersiz kimlik.', 'INVALID_ID');
  return n;
}

export function requireUuid(value) {
  const s = String(value || '');
  if (!UUID_RE.test(s)) throw new HttpError(400, 'Geçersiz kimlik.', 'INVALID_ID');
  return s;
}

export function cleanText(value, max, { min = 0, label = 'Alan' } = {}) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (s.length < min) throw new HttpError(400, `${label} en az ${min} karakter olmalı.`, 'INVALID_INPUT');
  if (s.length > max) throw new HttpError(400, `${label} en fazla ${max} karakter olabilir.`, 'INVALID_INPUT');
  return s;
}

export async function profileById(id) {
  return check(await supabase.from('profiles').select('*').eq('id', id).maybeSingle());
}

export async function profilesByIds(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const rows = check(await supabase.from('profiles').select('*').in('id', unique));
  return new Map(rows.map((p) => [p.id, p]));
}

export async function listingsByIds(ids) {
  const unique = [...new Set(ids.filter((v) => v !== null && v !== undefined).map(Number))];
  if (!unique.length) return new Map();
  const rows = check(
    await supabase.from('listings').select('id,user_id,title,images,price,currency,status,published_at').in('id', unique),
  );
  return new Map(rows.map((r) => [Number(r.id), r]));
}

export function ownProfile(p, email, isAdminUser) {
  return {
    id: p.id,
    email: email || p.email || '',
    full_name: p.full_name ?? null,
    phone: dec(p.phone),
    show_phone: !!p.show_phone,
    whatsapp: !!p.whatsapp,
    avatar_url: p.avatar_url ?? null,
    country_code: p.country_code,
    city_id: p.city_id ?? null,
    city_name: p.city_name ?? null,
    bio: p.bio ?? null,
    is_admin: isAdminUser,
    is_blocked: !!p.is_blocked,
    block_reason: p.is_blocked ? p.block_reason ?? null : null,
    rt_key: p.rt_key ?? null,
    listings_created: p.listings_created || 0,
    created_at: p.created_at,
  };
}

export function quotaFor(profile, settings, paytrReady) {
  const pub = publicSettings(settings, paytrReady);
  const used = Number(profile.listings_created) || 0;
  const freeTotal = Number(settings.free_listing_count) || 0;
  return {
    free_total: freeTotal,
    used,
    free_left: Math.max(0, freeTotal - used),
    paid_enabled: pub.paid_listings_enabled,
    listing_fee: pub.listing_fee,
    next_requires_payment: used >= freeTotal,
  };
}

export async function favoriteIds(userId) {
  const rows = check(await supabase.from('favorites').select('listing_id').eq('user_id', userId));
  return rows.map((r) => Number(r.listing_id));
}

async function countWhere(query) {
  const { count, error } = await query;
  if (error) throw error;
  return count || 0;
}

export async function unreadMessageCount(userId) {
  const conversations = check(
    await supabase.from('conversations').select('id').or(`buyer_id.eq.${userId},seller_id.eq.${userId}`),
  );
  const ids = conversations.map((c) => c.id);
  if (!ids.length) return 0;
  return countWhere(
    supabase
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .in('conversation_id', ids)
      .eq('read', false)
      .neq('sender_id', userId),
  );
}

export async function sellerOf(userId) {
  const p = await profileById(userId);
  if (!p || p.is_blocked) return null;
  const activeCount = await countWhere(
    supabase.from('listings').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'active'),
  );
  return {
    id: p.id,
    full_name: p.full_name || 'Kullanıcı',
    avatar_url: p.avatar_url ?? null,
    created_at: p.created_at,
    city_name: p.city_name ?? null,
    bio: p.bio ?? null,
    has_phone: !!(p.show_phone && p.phone),
    whatsapp: !!p.whatsapp,
    active_count: activeCount,
  };
}

export const PAYMENT_COLS =
  'id,user_id,listing_id,merchant_oid,type,amount,currency,days,status,failed_reason,test_mode,created_at,paid_at';

export function paymentRow(p, listingTitle, email) {
  return {
    id: Number(p.id),
    merchant_oid: p.merchant_oid,
    listing_id: p.listing_id === null ? null : Number(p.listing_id),
    listing_title: listingTitle ?? null,
    type: p.type,
    amount: Number(p.amount),
    currency: p.currency,
    days: p.days ?? null,
    status: p.status,
    failed_reason: p.failed_reason ?? null,
    test_mode: !!p.test_mode,
    created_at: p.created_at,
    paid_at: p.paid_at ?? null,
    user_id: p.user_id,
    ...(email !== undefined ? { user_email: email } : {}),
  };
}
