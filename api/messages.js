import { HttpError, body, check, dec, enc, listingImages, notify, rateLimit, requireAuth, route, supabase, thumbOf } from './_lib.js';
import {
  cleanText,
  listingsByIds,
  profilesByIds,
  requireId,
  requireUuid,
  sendJson,
  unreadMessageCount,
} from './_domain.js';

const MAX_MESSAGE_LENGTH = 1000;

const decodeBody = (value) => dec(value) ?? '';
const toMessage = (m) => ({ id: Number(m.id), sender_id: m.sender_id, body: decodeBody(m.body), created_at: m.created_at });

async function ownConversation(id, userId) {
  const conversation = check(await supabase.from('conversations').select('*').eq('id', id).maybeSingle());
  if (!conversation || (conversation.buyer_id !== userId && conversation.seller_id !== userId)) {
    throw new HttpError(404, 'Konuşma bulunamadı.', 'NOT_FOUND');
  }
  return conversation;
}

async function insertMessage(conversation, sender, text) {
  const { data, error } = await supabase
    .from('messages')
    .insert({ conversation_id: conversation.id, sender_id: sender.user.id, body: enc(text), read: false })
    .select('id,sender_id,body,created_at')
    .single();
  if (error) throw error;
  const touched = await supabase
    .from('conversations')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', conversation.id);
  if (touched.error) throw touched.error;
  const recipientId = conversation.buyer_id === sender.user.id ? conversation.seller_id : conversation.buyer_id;
  await notify(recipientId, {
    type: 'message',
    title: `${sender.profile.full_name || 'Bir kullanıcı'} size mesaj gönderdi`,
    body: text.slice(0, 120),
    link: `/mesajlar/${conversation.id}`,
  });
  return toMessage(data);
}

async function thread(req) {
  const a = await requireAuth(req);
  const id = requireUuid(req.query.id);
  const conversation = await ownConversation(id, a.user.id);
  const otherId = conversation.buyer_id === a.user.id ? conversation.seller_id : conversation.buyer_id;
  const [listings, profiles] = await Promise.all([
    listingsByIds([conversation.listing_id]),
    profilesByIds([otherId]),
  ]);
  const listing = conversation.listing_id ? listings.get(Number(conversation.listing_id)) : null;
  const other = profiles.get(otherId);

  const info = {
    id: conversation.id,
    listing_id: conversation.listing_id === null ? null : Number(conversation.listing_id),
    listing_title: listing?.title ?? null,
    listing_image: thumbOf(listing ? listingImages(listing.images)[0] : null),
    listing_price: listing ? Number(listing.price) : null,
    listing_currency: listing?.currency ?? null,
    listing_active: listing?.status === 'active',
    other: {
      id: otherId,
      full_name: other?.full_name || 'Kullanıcı',
      avatar_url: other?.avatar_url ?? null,
      exists: !!other,
    },
    role: conversation.buyer_id === a.user.id ? 'buyer' : 'seller',
  };

  const after = Number(req.query.after) || 0;
  const base = supabase.from('messages').select('id,sender_id,body,created_at').eq('conversation_id', id);
  const rows =
    after > 0
      ? check(await base.gt('id', after).order('id', { ascending: true }).limit(200))
      : check(await base.order('id', { ascending: false }).limit(100)).reverse();

  const marked = await supabase
    .from('messages')
    .update({ read: true })
    .eq('conversation_id', id)
    .neq('sender_id', a.user.id)
    .eq('read', false);
  if (marked.error) throw marked.error;

  return { conversation: info, messages: rows.map(toMessage) };
}

async function send(req) {
  const a = await requireAuth(req);
  await rateLimit(`msg:${a.user.id}`, 120, 3600, 'Çok fazla mesaj gönderdiniz. Lütfen biraz bekleyin.');
  const b = body(req);
  const conversation = await ownConversation(requireUuid(b.conversation_id), a.user.id);
  const text = cleanText(b.body, MAX_MESSAGE_LENGTH, { min: 1, label: 'Mesaj' });
  return { message: await insertMessage(conversation, a, text) };
}

async function start(req) {
  const a = await requireAuth(req);
  await rateLimit(`start:${a.user.id}`, 30, 3600, 'Çok fazla konuşma başlattınız. Lütfen daha sonra tekrar deneyin.');
  const b = body(req);
  const listingId = requireId(b.listing_id);
  const text = cleanText(b.body, MAX_MESSAGE_LENGTH, { min: 1, label: 'Mesaj' });
  const listing = check(await supabase.from('listings').select('id,user_id,status').eq('id', listingId).maybeSingle());
  if (!listing || listing.status !== 'active') throw new HttpError(404, 'İlan bulunamadı.', 'NOT_FOUND');
  if (listing.user_id === a.user.id) {
    throw new HttpError(400, 'Kendi ilanınıza mesaj gönderemezsiniz.', 'SELF_MESSAGE');
  }

  let conversation = check(
    await supabase.from('conversations').select('*').eq('listing_id', listingId).eq('buyer_id', a.user.id).maybeSingle(),
  );
  if (!conversation) {
    const created = await supabase
      .from('conversations')
      .insert({ listing_id: listingId, buyer_id: a.user.id, seller_id: listing.user_id })
      .select('*')
      .single();
    if (created.error) throw created.error;
    conversation = created.data;
  }
  await insertMessage(conversation, a, text);
  return { conversation_id: conversation.id };
}

async function conversations(req) {
  const a = await requireAuth(req);
  const uid = a.user.id;
  const rows = check(
    await supabase
      .from('conversations')
      .select('*')
      .or(`buyer_id.eq.${uid},seller_id.eq.${uid}`)
      .order('updated_at', { ascending: false })
      .limit(100),
  );
  if (!rows.length) return { items: [] };

  const otherIdOf = (c) => (c.buyer_id === uid ? c.seller_id : c.buyer_id);
  const [listings, profiles] = await Promise.all([
    listingsByIds(rows.map((c) => c.listing_id)),
    profilesByIds(rows.map(otherIdOf)),
  ]);

  const items = await Promise.all(
    rows.map(async (c) => {
      const otherId = otherIdOf(c);
      const other = profiles.get(otherId);
      const listing = c.listing_id === null ? null : listings.get(Number(c.listing_id));
      const lastRows = check(
        await supabase
          .from('messages')
          .select('sender_id,body,created_at')
          .eq('conversation_id', c.id)
          .order('id', { ascending: false })
          .limit(1),
      );
      const last = lastRows[0] ?? null;
      const { count, error } = await supabase
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('conversation_id', c.id)
        .eq('read', false)
        .neq('sender_id', uid);
      if (error) throw error;
      return {
        id: c.id,
        listing_id: c.listing_id === null ? null : Number(c.listing_id),
        listing_title: listing?.title ?? null,
        listing_image: thumbOf(listing ? listingImages(listing.images)[0] : null),
        other: { id: otherId, full_name: other?.full_name || 'Kullanıcı', avatar_url: other?.avatar_url ?? null },
        last_message: last ? decodeBody(last.body) : null,
        last_message_at: last?.created_at ?? null,
        last_from_me: last ? last.sender_id === uid : false,
        unread: count || 0,
        role: c.buyer_id === uid ? 'buyer' : 'seller',
      };
    }),
  );
  return { items };
}

export default route(async (req, res) => {
  const action = String(req.query.action || '');

  if (req.method === 'GET') {
    if (action === 'unread') {
      const a = await requireAuth(req);
      return sendJson(res, { unread: await unreadMessageCount(a.user.id) });
    }
    if (action === 'conversations') return sendJson(res, await conversations(req));
    if (action === 'thread') return sendJson(res, await thread(req));
  }
  if (req.method === 'POST') {
    if (action === 'send') return sendJson(res, await send(req));
    if (action === 'start') return sendJson(res, await start(req));
  }

  throw new HttpError(400, 'Geçersiz istek.', 'INVALID_ACTION');
});
