import { HttpError, OWNER_USER_ID, body, check, deleteListingRows, notify, requireAdmin, route, spamFlags, supabase } from './_lib.js';
import {
  PAYMENT_COLS,
  cleanText,
  listingsByIds,
  paymentRow,
  profileById,
  profilesByIds,
  requireId,
  requireUuid,
  sendJson,
} from './_domain.js';

const PAGE_SIZE = 30;
const LISTING_STATUSES = ['active', 'pending', 'pending_payment', 'rejected', 'passive', 'under_review', 'suspended'];
const REPORT_STATUSES = ['open', 'resolved', 'dismissed'];

const pageOf = (value) => Math.max(1, Number(value) || 1);
const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
};
const searchTerm = (value) => String(value || '').replace(/[,()%*\\"]/g, ' ').trim().slice(0, 80);

async function countOf(query) {
  const { count, error } = await query;
  if (error) throw error;
  return count || 0;
}

const countTable = (table) => supabase.from(table).select('id', { count: 'exact', head: true });

async function stats() {
  const [
    usersTotal,
    usersToday,
    usersBlocked,
    usersSuspicious,
    listingsTotal,
    listingsActive,
    listingsPending,
    listingsRejected,
    listingsReview,
    reportsOpen,
    paidRows,
  ] = await Promise.all([
    countOf(countTable('profiles')),
    countOf(countTable('profiles').gte('created_at', startOfToday())),
    countOf(countTable('profiles').eq('is_blocked', true)),
    countOf(countTable('profiles').eq('is_suspicious', true)),
    countOf(countTable('listings')),
    countOf(countTable('listings').eq('status', 'active')),
    countOf(countTable('listings').eq('status', 'pending')),
    countOf(countTable('listings').eq('status', 'rejected')),
    countOf(countTable('listings').eq('status', 'under_review')),
    countOf(countTable('reports').eq('status', 'open')),
    Promise.resolve(check(await supabase.from('payments').select('amount').eq('status', 'paid'))),
  ]);
  return {
    users: { total: usersTotal, today: usersToday, blocked: usersBlocked, suspicious: usersSuspicious },
    listings: {
      total: listingsTotal,
      active: listingsActive,
      pending: listingsPending,
      rejected: listingsRejected,
      under_review: listingsReview,
    },
    reports: { open: reportsOpen },
    payments: {
      paid_count: paidRows.length,
      revenue: paidRows.reduce((sum, r) => sum + Number(r.amount), 0),
    },
  };
}

async function listingsPage(query) {
  const status = String(query.status || 'all');
  if (status !== 'all' && !LISTING_STATUSES.includes(status)) throw new HttpError(400, 'Geçersiz durum.', 'INVALID_INPUT');
  const page = pageOf(query.page);
  let q = supabase
    .from('listings')
    .select('id,user_id,title,description,price,currency,status,city_name,created_at,category_id,subcategory_id,published_at', {
      count: 'exact',
    });
  if (status !== 'all') q = q.eq('status', status);
  const from = (page - 1) * PAGE_SIZE;
  const { data, count, error } = await q.order('created_at', { ascending: false }).range(from, from + PAGE_SIZE - 1);
  if (error) throw error;
  const rows = data || [];
  const ids = rows.map((r) => r.id);
  const [owners, reports] = await Promise.all([
    profilesByIds(rows.map((r) => r.user_id)),
    ids.length ? Promise.resolve(check(await supabase.from('reports').select('listing_id').in('listing_id', ids))) : [],
  ]);
  const reportCounts = new Map();
  for (const r of reports) {
    const key = Number(r.listing_id);
    reportCounts.set(key, (reportCounts.get(key) || 0) + 1);
  }
  return {
    items: rows.map((r) => {
      const owner = owners.get(r.user_id);
      return {
        id: Number(r.id),
        title: r.title,
        price: Number(r.price),
        currency: r.currency,
        status: r.status,
        city_name: r.city_name ?? null,
        created_at: r.created_at,
        report_count: reportCounts.get(Number(r.id)) || 0,
        flags: owner
          ? spamFlags({
              title: r.title,
              description: r.description,
              price: Number(r.price),
              categoryId: r.category_id,
              subcategoryId: r.subcategory_id,
              profile: owner,
              recentCount: 0,
            })
          : [],
        owner: owner ? { id: owner.id, full_name: owner.full_name, email: owner.email, is_blocked: !!owner.is_blocked } : null,
      };
    }),
    total: count || 0,
    per: PAGE_SIZE,
  };
}

async function usersPage(query) {
  const page = pageOf(query.page);
  const term = searchTerm(query.q);
  let q = supabase
    .from('profiles')
    .select('id,email,full_name,avatar_url,city_name,is_admin,is_blocked,is_suspicious,block_reason,listings_created,created_at', {
      count: 'exact',
    });
  if (term) q = q.or(`full_name.ilike.%${term}%,email.ilike.%${term}%`);
  const from = (page - 1) * PAGE_SIZE;
  const { data, count, error } = await q.order('created_at', { ascending: false }).range(from, from + PAGE_SIZE - 1);
  if (error) throw error;
  return {
    items: (data || []).map((u) => ({
      id: u.id,
      email: u.email || '',
      full_name: u.full_name ?? null,
      avatar_url: u.avatar_url ?? null,
      city_name: u.city_name ?? null,
      is_admin: u.id === OWNER_USER_ID || !!u.is_admin,
      is_blocked: !!u.is_blocked,
      is_suspicious: !!u.is_suspicious,
      block_reason: u.block_reason ?? null,
      listings_created: u.listings_created || 0,
      created_at: u.created_at,
    })),
    total: count || 0,
    per: PAGE_SIZE,
  };
}

async function reportsList(query) {
  const status = REPORT_STATUSES.includes(query.status) ? query.status : 'open';
  const rows = check(
    await supabase
      .from('reports')
      .select('id,reporter_id,listing_id,reason,details,status,admin_note,created_at')
      .eq('status', status)
      .order('created_at', { ascending: false })
      .limit(200),
  );
  const listings = await listingsByIds(rows.map((r) => r.listing_id));
  const people = await profilesByIds([
    ...rows.map((r) => r.reporter_id),
    ...[...listings.values()].map((l) => l.user_id),
  ]);
  const person = (id) => {
    const p = people.get(id);
    return p ? { id: p.id, full_name: p.full_name ?? null, email: p.email || '', is_blocked: !!p.is_blocked } : null;
  };
  return {
    items: rows.map((r) => {
      const listing = r.listing_id === null ? null : listings.get(Number(r.listing_id));
      return {
        id: Number(r.id),
        listing_id: r.listing_id === null ? null : Number(r.listing_id),
        listing_title: listing?.title ?? null,
        reason: r.reason,
        details: r.details ?? null,
        status: r.status,
        admin_note: r.admin_note ?? null,
        created_at: r.created_at,
        reporter: person(r.reporter_id),
        seller: listing ? person(listing.user_id) : null,
      };
    }),
  };
}

async function paymentsList() {
  const rows = check(await supabase.from('payments').select(PAYMENT_COLS).order('created_at', { ascending: false }).limit(200));
  const [titles, people] = await Promise.all([
    listingsByIds(rows.map((r) => r.listing_id)),
    profilesByIds(rows.map((r) => r.user_id)),
  ]);
  return {
    items: rows.map((r) =>
      paymentRow(r, titles.get(Number(r.listing_id))?.title, people.get(r.user_id)?.email || ''),
    ),
  };
}

async function updateListing(b) {
  const id = requireId(b.id);
  const listing = check(
    await supabase.from('listings').select('id,user_id,title,status,published_at,images').eq('id', id).maybeSingle(),
  );
  if (!listing) throw new HttpError(404, 'İlan bulunamadı.', 'NOT_FOUND');

  const write = async (values) => {
    const { error } = await supabase.from('listings').update(values).eq('id', id);
    if (error) throw error;
  };

  switch (b.op) {
    case 'approve': {
      const now = new Date().toISOString();
      await write({ status: 'active', reject_reason: null, published_at: listing.published_at || now });
      await notify(listing.user_id, { type: 'listing', title: 'İlanınız yayında', body: listing.title, link: `/ilan/${id}` });
      break;
    }
    case 'reject': {
      const reason = cleanText(b.reason, 300, { min: 3, label: 'Ret nedeni' });
      await write({ status: 'rejected', reject_reason: reason });
      await notify(listing.user_id, { type: 'listing', title: 'İlanınız reddedildi', body: reason, link: '/hesabim' });
      break;
    }
    case 'suspend': {
      const reason = cleanText(b.reason, 300, { label: 'Askı nedeni' }) || null;
      await write({ status: 'suspended', reject_reason: reason });
      await notify(listing.user_id, { type: 'listing', title: 'İlanınız askıya alındı', body: reason || listing.title, link: '/hesabim' });
      break;
    }
    case 'remove': {
      await deleteListingRows([listing]);
      await notify(listing.user_id, { type: 'listing', title: 'İlanınız kaldırıldı', body: listing.title, link: '/hesabim' });
      break;
    }
    default:
      throw new HttpError(400, 'Geçersiz işlem.', 'INVALID_OP');
  }
  return { ok: true };
}

async function updateUser(b, admin) {
  const id = requireUuid(b.id);
  const target = await profileById(id);
  if (!target) throw new HttpError(404, 'Kullanıcı bulunamadı.', 'NOT_FOUND');

  const write = async (values) => {
    const { error } = await supabase.from('profiles').update(values).eq('id', id);
    if (error) throw error;
  };

  switch (b.op) {
    case 'block': {
      if (id === admin.user.id) throw new HttpError(400, 'Kendi hesabınızı engelleyemezsiniz.', 'INVALID_OP');
      if (id === OWNER_USER_ID || target.is_admin) throw new HttpError(400, 'Yönetici hesapları engellenemez.', 'INVALID_OP');
      const reason = cleanText(b.reason, 300, { min: 3, label: 'Engelleme nedeni' });
      await write({ is_blocked: true, block_reason: reason });
      break;
    }
    case 'unblock':
      await write({ is_blocked: false, block_reason: null });
      break;
    case 'flag':
      await write({ is_suspicious: true });
      break;
    case 'unflag':
      await write({ is_suspicious: false });
      break;
    default:
      throw new HttpError(400, 'Geçersiz işlem.', 'INVALID_OP');
  }
  return { ok: true };
}

async function updateReport(b) {
  const id = requireId(b.id);
  const note = cleanText(typeof b.note === 'string' ? b.note : '', 500, { label: 'Not' }) || null;
  const report = check(await supabase.from('reports').select('id,listing_id').eq('id', id).maybeSingle());
  if (!report) throw new HttpError(404, 'Şikâyet bulunamadı.', 'NOT_FOUND');

  const setReport = async (status) => {
    const { error } = await supabase.from('reports').update({ status, admin_note: note }).eq('id', id);
    if (error) throw error;
  };

  if (b.op === 'resolve') await setReport('resolved');
  else if (b.op === 'dismiss') await setReport('dismissed');
  else if (b.op === 'remove_listing') {
    if (report.listing_id === null) throw new HttpError(400, 'Bu şikâyetin ilanı yok.', 'INVALID_STATE');
    const listing = check(
      await supabase.from('listings').select('id,user_id,title,images').eq('id', report.listing_id).maybeSingle(),
    );
    if (listing) {
      await deleteListingRows([listing]);
      await notify(listing.user_id, { type: 'listing', title: 'İlanınız kaldırıldı', body: listing.title, link: '/hesabim' });
    }
    await setReport('resolved');
  } else {
    throw new HttpError(400, 'Geçersiz işlem.', 'INVALID_OP');
  }
  return { ok: true };
}

export default route(async (req, res) => {
  const admin = await requireAdmin(req);
  const action = String(req.query.action || '');

  if (req.method === 'GET') {
    if (action === 'stats') return sendJson(res, await stats());
    if (action === 'listings') return sendJson(res, await listingsPage(req.query));
    if (action === 'users') return sendJson(res, await usersPage(req.query));
    if (action === 'reports') return sendJson(res, await reportsList(req.query));
    if (action === 'payments') return sendJson(res, await paymentsList());
  }
  if (req.method === 'PUT') {
    if (action === 'listing') return sendJson(res, await updateListing(body(req)));
    if (action === 'user') return sendJson(res, await updateUser(body(req), admin));
    if (action === 'report') return sendJson(res, await updateReport(body(req)));
  }

  throw new HttpError(400, 'Geçersiz istek.', 'INVALID_ACTION');
});
