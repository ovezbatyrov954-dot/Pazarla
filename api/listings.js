import {
  CARD_COLS,
  HttpError,
  body,
  check,
  clientIp,
  deleteListingRows,
  dec,
  getAuth,
  getPaytr,
  getSettings,
  hasBlockingFlag,
  isAdmin,
  listingImages,
  notifyAdmin,
  rateLimit,
  requireAuth,
  route,
  spamFlags,
  supabase,
  toCard,
} from './_lib.js';
import { cleanText, profileById, quotaFor, requireId, sellerOf, sendJson } from './_domain.js';

const COUNTRY_RE = /^[A-Z]{2}$/;
const PAGE_SIZE = 24;
const MAX_PRICE = 1_000_000_000;
const SORTS = {
  new: ['published_at', false],
  cheap: ['price', true],
  expensive: ['price', false],
  views: ['view_count', false],
};
const ATTR_PARAM_RE = /^a_([a-z0-9_]+?)(?:_(min|max))?$/;
const isActiveUntil = (iso) => !!iso && new Date(iso).getTime() > Date.now();

async function loadListing(id) {
  const listing = check(await supabase.from('listings').select('*').eq('id', id).maybeSingle());
  if (!listing) throw new HttpError(404, 'İlan bulunamadı.', 'NOT_FOUND');
  return listing;
}

async function loadOwnedListing(userId, id) {
  const listing = await loadListing(id);
  if (listing.user_id !== userId) throw new HttpError(403, 'Bu ilan üzerinde işlem yapma yetkiniz yok.', 'FORBIDDEN');
  return listing;
}

async function isFavorite(userId, listingId) {
  return check(await supabase.from('favorites').select('listing_id').eq('user_id', userId).eq('listing_id', listingId).maybeSingle()) !== null;
}

function toDetail(l) {
  return {
    id: l.id,
    user_id: l.user_id,
    title: l.title,
    description: l.description,
    price: Number(l.price),
    currency: l.currency,
    category_id: l.category_id,
    subcategory_id: l.subcategory_id,
    country_code: l.country_code,
    city_id: l.city_id,
    district_id: l.district_id,
    city_name: l.city_name ?? null,
    district_name: l.district_name ?? null,
    condition: l.condition,
    images: listingImages(l.images),
    attributes: l.attributes || {},
    status: l.status,
    view_count: l.view_count || 0,
    date: l.published_at || l.created_at,
    created_at: l.created_at,
    is_featured: isActiveUntil(l.featured_until),
    is_showcase: isActiveUntil(l.showcase_until),
  };
}

function scopedListings(p, select, opts = {}) {
  let q = supabase.from('listings').select(select, opts).eq('status', 'active');
  if (p.country) q = q.eq('country_code', p.country);
  if (p.category) q = q.eq('category_id', p.category);
  if (p.sub) q = q.eq('subcategory_id', p.sub);
  if (p.city) q = q.eq('city_id', p.city);
  if (p.district) q = q.eq('district_id', p.district);
  if (p.condition) q = q.eq('condition', p.condition);
  if (p.min !== null) q = q.gte('price', p.min);
  if (p.max !== null) q = q.lte('price', p.max);
  if (p.q) q = q.or(`title.ilike.%${p.q}%,description.ilike.%${p.q}%`);
  return q;
}

function searchParams(query) {
  const country = String(query.country || 'TR').toUpperCase();
  if (!COUNTRY_RE.test(country)) throw new HttpError(400, 'Geçersiz ülke kodu.', 'INVALID_COUNTRY');
  const num = (v) => {
    const n = Number(v);
    return v !== undefined && v !== '' && Number.isFinite(n) ? n : null;
  };
  const id = (v) => {
    const n = Number(v);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  };
  return {
    country,
    category: id(query.category),
    sub: id(query.sub),
    city: id(query.city),
    district: id(query.district),
    condition: ['new', 'used'].includes(query.condition) ? query.condition : null,
    min: num(query.min),
    max: num(query.max),
    q: String(query.q || '').replace(/[,()%*\\"]/g, ' ').trim().slice(0, 80),
    sort: SORTS[query.sort] ? query.sort : 'new',
    page: Math.max(1, Number(query.page) || 1),
  };
}

function attributeFilters(query) {
  const filters = [];
  for (const [key, raw] of Object.entries(query)) {
    const m = ATTR_PARAM_RE.exec(key);
    if (!m || raw === '' || raw === undefined) continue;
    if (m[2]) {
      const n = Number(raw);
      if (Number.isFinite(n)) filters.push({ key: m[1], bound: m[2], n });
    } else {
      filters.push({ key: m[1], eq: String(raw) });
    }
  }
  return filters;
}

function matchesAttributes(attributes, filters) {
  return filters.every((f) => {
    const value = attributes?.[f.key];
    if (f.eq !== undefined) return String(value) === f.eq;
    const n = Number(value);
    if (!Number.isFinite(n)) return false;
    return f.bound === 'min' ? n >= f.n : n <= f.n;
  });
}

async function search(query) {
  const p = searchParams(query);
  const filters = attributeFilters(query);
  const [column, ascending] = SORTS[p.sort];
  const ordered = (q) => q.order(column, { ascending, nullsFirst: false }).order('id', { ascending: false });
  let items;
  let total;
  if (filters.length) {
    const rows = check(await ordered(scopedListings(p, `${CARD_COLS},attributes`)).limit(1000));
    const matched = rows.filter((r) => matchesAttributes(r.attributes, filters));
    total = matched.length;
    items = matched.slice((p.page - 1) * PAGE_SIZE, p.page * PAGE_SIZE).map(toCard);
  } else {
    const from = (p.page - 1) * PAGE_SIZE;
    const result = await ordered(scopedListings(p, CARD_COLS, { count: 'exact' })).range(from, from + PAGE_SIZE - 1);
    if (result.error) throw result.error;
    total = result.count || 0;
    items = (result.data || []).map(toCard);
  }
  const featured = check(
    await scopedListings(p, CARD_COLS).gt('featured_until', new Date().toISOString()).order('featured_until', { ascending: false }).limit(8),
  ).map(toCard);
  return { items, total, page: p.page, per: PAGE_SIZE, featured };
}

async function home(query) {
  const p = searchParams({ country: query.country });
  const now = new Date().toISOString();
  const showcase = check(
    await scopedListings(p, CARD_COLS).gt('showcase_until', now).order('showcase_until', { ascending: false }).limit(12),
  ).map(toCard);
  const featured = check(
    await scopedListings(p, CARD_COLS).gt('featured_until', now).order('featured_until', { ascending: false }).limit(12),
  ).map(toCard);
  const latest = check(
    await scopedListings(p, CARD_COLS).order('published_at', { ascending: false, nullsFirst: false }).limit(24),
  ).map(toCard);
  const total = await scopedListings(p, 'id', { count: 'exact', head: true });
  if (total.error) throw total.error;
  return { showcase, featured, latest, total: total.count || 0 };
}

async function mine(req) {
  const a = await requireAuth(req);
  const rows = check(
    await supabase.from('listings').select('*').eq('user_id', a.user.id).order('created_at', { ascending: false }).limit(200),
  );
  const [settings, paytr] = await Promise.all([getSettings(), getPaytr()]);
  return {
    items: rows.map((l) => ({
      ...toCard(l),
      created_at: l.created_at,
      reject_reason: l.reject_reason ?? null,
      featured_until: l.featured_until ?? null,
      showcase_until: l.showcase_until ?? null,
      is_paid: !!l.is_paid,
    })),
    quota: quotaFor(a.profile, settings, !!paytr),
  };
}

async function similarTo(l) {
  return check(
    await supabase
      .from('listings')
      .select(CARD_COLS)
      .eq('status', 'active')
      .eq('subcategory_id', l.subcategory_id)
      .neq('id', l.id)
      .order('published_at', { ascending: false, nullsFirst: false })
      .limit(8),
  ).map(toCard);
}

async function detail(req) {
  const id = requireId(req.query.id);
  const l = await loadListing(id);
  const auth = await getAuth(req);
  const isOwner = !!auth && auth.user.id === l.user_id;
  const isAdminUser = !!auth && (await isAdmin(auth.profile));
  if (l.status !== 'active' && !isOwner && !isAdminUser) {
    throw new HttpError(404, 'İlan bulunamadı.', 'NOT_FOUND');
  }
  const [seller, similar, favorite] = await Promise.all([
    sellerOf(l.user_id),
    similarTo(l),
    auth ? isFavorite(auth.user.id, id) : false,
  ]);
  const listing = toDetail(l);
  if (isOwner || isAdminUser) {
    Object.assign(listing, {
      reject_reason: l.reject_reason ?? null,
      featured_until: l.featured_until ?? null,
      showcase_until: l.showcase_until ?? null,
      is_paid: !!l.is_paid,
    });
  }
  if (isAdminUser) {
    const owner = await profileById(l.user_id);
    listing.flags = owner
      ? spamFlags({
          title: l.title,
          description: l.description,
          price: Number(l.price),
          categoryId: l.category_id,
          subcategoryId: l.subcategory_id,
          profile: owner,
          recentCount: 0,
        })
      : [];
  }
  return { listing, seller, similar, is_favorite: favorite, is_owner: isOwner };
}

async function phone(req) {
  const a = await requireAuth(req);
  await rateLimit(`phone:${a.user.id}`, 40, 3600, 'Çok fazla telefon görüntülediniz. Lütfen daha sonra tekrar deneyin.');
  const l = await loadListing(requireId(req.query.id));
  const seller = await profileById(l.user_id);
  if (l.status !== 'active' || !seller || !seller.show_phone || !seller.phone) {
    throw new HttpError(404, 'Satıcı telefon numarasını paylaşmıyor.', 'NOT_FOUND');
  }
  return { phone: dec(seller.phone), whatsapp: !!seller.whatsapp };
}

async function view(req) {
  const id = requireId(body(req).id);
  await rateLimit(`view:${clientIp(req)}:${id}`, 30, 3600, 'Çok fazla istek gönderdiniz.');
  const l = await loadListing(id);
  if (l.status === 'active') {
    const { error } = await supabase.from('listings').update({ view_count: (l.view_count || 0) + 1 }).eq('id', id);
    if (error) throw error;
  }
  return { ok: true };
}

function validateAttributes(raw, filters, subcategoryId) {
  const defs = (filters || []).filter((d) => !d.only || d.only.includes(subcategoryId));
  const input = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const d of defs) {
    const value = input[d.key];
    if (value === undefined || value === null || value === '') continue;
    if (d.type === 'number') {
      const n = Number(value);
      if (!Number.isFinite(n) || (d.min !== undefined && n < d.min) || (d.max !== undefined && n > d.max)) {
        throw new HttpError(400, `${d.label} için geçerli bir değer girin.`, 'INVALID_INPUT');
      }
      out[d.key] = n;
    } else if (d.type === 'select') {
      const s = String(value);
      if (d.options && !d.options.includes(s)) throw new HttpError(400, `${d.label} için geçersiz seçim.`, 'INVALID_INPUT');
      out[d.key] = s;
    } else {
      out[d.key] = cleanText(String(value), 200, { label: d.label });
    }
  }
  return out;
}

async function validateInput(b, settings) {
  const categoryId = requireId(b.category_id);
  const subcategoryId = requireId(b.subcategory_id);
  const category = check(await supabase.from('categories').select('id,filters').eq('id', categoryId).maybeSingle());
  const subcategory = check(await supabase.from('categories').select('id,parent_id').eq('id', subcategoryId).maybeSingle());
  if (!category || !subcategory || subcategory.parent_id !== categoryId) {
    throw new HttpError(400, 'Geçersiz kategori seçimi.', 'INVALID_CATEGORY');
  }
  const title = cleanText(b.title, 120, { min: 3, label: 'İlan başlığı' });
  const description = cleanText(b.description, 5000, { min: 20, label: 'Açıklama' });
  const price = Number(b.price);
  if (!Number.isFinite(price) || price <= 0 || price > MAX_PRICE) throw new HttpError(400, 'Geçerli bir fiyat girin.', 'INVALID_INPUT');
  if (!['new', 'used'].includes(b.condition)) throw new HttpError(400, 'Ürünün durumunu seçin.', 'INVALID_INPUT');

  const countryCode = String(b.country_code || '').toUpperCase();
  const country = check(
    await supabase.from('countries').select('code,currency').eq('code', countryCode).eq('is_active', true).maybeSingle(),
  );
  if (!country) throw new HttpError(400, 'Geçersiz ülke.', 'INVALID_COUNTRY');
  const cityId = requireId(b.city_id);
  const city = check(await supabase.from('cities').select('id,name').eq('id', cityId).eq('country_code', countryCode).maybeSingle());
  if (!city) throw new HttpError(400, 'Geçersiz şehir.', 'INVALID_CITY');
  const districtId = requireId(b.district_id);
  const district = check(await supabase.from('districts').select('id,name').eq('id', districtId).eq('city_id', cityId).maybeSingle());
  if (!district) throw new HttpError(400, 'Geçersiz ilçe.', 'INVALID_DISTRICT');

  if (!Array.isArray(b.images)) throw new HttpError(400, 'En az bir fotoğraf ekleyin.', 'INVALID_INPUT');
  const images = listingImages(b.images);
  if (!images.length || images.length !== b.images.length) throw new HttpError(400, 'Geçersiz fotoğraf.', 'INVALID_INPUT');
  if (images.length > settings.max_photos) {
    throw new HttpError(400, `En fazla ${settings.max_photos} fotoğraf ekleyebilirsiniz.`, 'INVALID_INPUT');
  }

  return {
    category_id: categoryId,
    subcategory_id: subcategoryId,
    title,
    description,
    price,
    currency: country.currency,
    condition: b.condition,
    country_code: countryCode,
    city_id: cityId,
    city_name: city.name,
    district_id: districtId,
    district_name: district.name,
    images,
    attributes: validateAttributes(b.attributes, category.filters, subcategoryId),
  };
}

async function recentListingCount(userId) {
  const since = new Date(Date.now() - 864e5).toISOString();
  const { count, error } = await supabase
    .from('listings')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .gte('created_at', since);
  if (error) throw error;
  return count || 0;
}

async function create(req) {
  const a = await requireAuth(req);
  await rateLimit(`listing-create:${a.user.id}`, 20, 3600, 'Kısa sürede çok fazla ilan gönderdiniz. Lütfen biraz bekleyin.');
  const b = body(req);
  const [settings, paytr] = await Promise.all([getSettings(), getPaytr()]);
  const quota = quotaFor(a.profile, settings, !!paytr);
  const input = await validateInput(b, settings);
  if (quota.next_requires_payment && !quota.paid_enabled) {
    throw new HttpError(402, 'Ücretsiz ilan hakkınız doldu.', 'LIMIT_REACHED');
  }
  const flags = spamFlags({
    title: input.title,
    description: input.description,
    price: input.price,
    categoryId: input.category_id,
    subcategoryId: input.subcategory_id,
    profile: a.profile,
    recentCount: await recentListingCount(a.user.id),
  });
  const status = quota.next_requires_payment
    ? 'pending_payment'
    : hasBlockingFlag(flags) || settings.moderation_enabled
      ? 'pending'
      : 'active';
  const { data, error } = await supabase
    .from('listings')
    .insert({
      ...input,
      user_id: a.user.id,
      status,
      published_at: status === 'active' ? new Date().toISOString() : null,
    })
    .select('id,status')
    .single();
  if (error) throw error;
  const counted = await supabase
    .from('profiles')
    .update({ listings_created: (a.profile.listings_created || 0) + 1 })
    .eq('id', a.user.id);
  if (counted.error) throw counted.error;
  if (status === 'pending') {
    await notifyAdmin({ type: 'listing', title: 'Yeni ilan onay bekliyor', body: input.title, link: '/yonetim' }, a.user.id);
  }
  return { id: data.id, status: data.status, requires_payment: status === 'pending_payment' };
}

async function update(req) {
  const a = await requireAuth(req);
  const b = body(req);
  const id = requireId(b.id);
  const current = await loadOwnedListing(a.user.id, id);
  if (current.status === 'suspended') throw new HttpError(403, 'Askıya alınmış ilan düzenlenemez.', 'SUSPENDED');
  const settings = await getSettings();
  const input = await validateInput(b, settings);
  const flags = spamFlags({
    title: input.title,
    description: input.description,
    price: input.price,
    categoryId: input.category_id,
    subcategoryId: input.subcategory_id,
    profile: a.profile,
    recentCount: 0,
  });
  const status =
    current.status === 'pending_payment'
      ? 'pending_payment'
      : current.status === 'passive'
        ? 'passive'
        : hasBlockingFlag(flags) || settings.moderation_enabled
          ? 'pending'
          : 'active';
  const publishedAt = status === 'active' ? current.published_at || new Date().toISOString() : current.published_at;
  const { error } = await supabase
    .from('listings')
    .update({ ...input, status, published_at: publishedAt })
    .eq('id', id)
    .eq('user_id', a.user.id);
  if (error) throw error;
  return { id, status, requires_payment: status === 'pending_payment' };
}

async function changeStatus(req) {
  const a = await requireAuth(req);
  const b = body(req);
  const id = requireId(b.id);
  const next = b.status;
  if (!['active', 'passive'].includes(next)) throw new HttpError(400, 'Geçersiz ilan durumu.', 'INVALID_INPUT');
  const current = await loadOwnedListing(a.user.id, id);
  if (next === 'passive' && current.status !== 'active') {
    throw new HttpError(400, 'Yalnızca yayındaki ilan kaldırılabilir.', 'INVALID_STATE');
  }
  if (next === 'active' && current.status !== 'passive') {
    throw new HttpError(400, 'Yalnızca yayından kaldırılmış ilan yeniden yayınlanabilir.', 'INVALID_STATE');
  }
  const { error } = await supabase.from('listings').update({ status: next }).eq('id', id).eq('user_id', a.user.id);
  if (error) throw error;
  return { status: next };
}

async function remove(req) {
  const a = await requireAuth(req);
  const id = requireId(body(req).id);
  const current = await loadOwnedListing(a.user.id, id);
  await deleteListingRows([current]);
  return { ok: true };
}

export default route(async (req, res) => {
  const action = String(req.query.action || '');
  const m = req.method;

  if (m === 'GET') {
    if (action === 'search') return sendJson(res, await search(req.query));
    if (action === 'home') return sendJson(res, await home(req.query));
    if (action === 'mine') return sendJson(res, await mine(req));
    if (action === 'phone') return sendJson(res, await phone(req));
    if (!action && req.query.id !== undefined) return sendJson(res, await detail(req));
  }
  if (m === 'POST') {
    if (action === 'view') return sendJson(res, await view(req));
    if (!action) return sendJson(res, await create(req));
  }
  if (m === 'PUT') {
    if (action === 'status') return sendJson(res, await changeStatus(req));
    if (!action) return sendJson(res, await update(req));
  }
  if (m === 'DELETE' && !action) return sendJson(res, await remove(req));

  throw new HttpError(400, 'Geçersiz istek.', 'INVALID_ACTION');
});
