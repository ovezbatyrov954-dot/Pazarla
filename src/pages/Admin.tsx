import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Ban, Check, Trash2, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useApp } from '../contexts/AppContext';
import { api, errMsg } from '../lib/api';
import { useLoad } from '../lib/useLoad';
import { FLAG_LABEL, formatDate, formatDateTime, formatNumber, formatPrice, PAYMENT_TYPE, REPORT_REASONS, STATUS } from '../lib/format';
import type { ListingStatus, PaymentRow } from '../lib/types';
import NotFound from './NotFound';
import { Avatar, EmptyState, ErrorBox, Field, Modal, PageLoader, Pagination, Spinner, useTitle } from '../components/ui';

type TabKey = 'ilanlar' | 'kullanicilar' | 'sikayetler' | 'odemeler';
type ListingFilter = ListingStatus | 'all';

interface Page<T> {
  items: T[];
  total: number;
  per: number;
}

interface Stats {
  users: { total: number; today: number; blocked: number; suspicious: number };
  listings: { total: number; active: number; pending: number; rejected: number; under_review: number };
  reports: { open: number };
  payments: { paid_count: number; revenue: number };
}

interface AdminListing {
  id: number;
  title: string;
  price: number;
  currency: string;
  status: ListingStatus;
  city_name: string | null;
  created_at: string;
  report_count: number;
  flags: string[];
  owner: { id: string; full_name: string | null; email: string; is_blocked: boolean } | null;
}

interface AdminUser {
  id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  city_name: string | null;
  is_admin: boolean;
  is_blocked: boolean;
  is_suspicious: boolean;
  block_reason: string | null;
  listings_created: number;
  created_at: string;
}

interface Person {
  id: string;
  full_name: string | null;
  email: string;
  is_blocked: boolean;
}

interface AdminReport {
  id: number;
  listing_id: number | null;
  listing_title: string | null;
  reason: string;
  details: string | null;
  status: 'open' | 'resolved' | 'dismissed';
  admin_note: string | null;
  created_at: string;
  reporter: Person | null;
  seller: Person | null;
}

interface Ask {
  title: string;
  text?: string;
  label?: string;
  confirm: string;
  danger?: boolean;
  onSubmit: (note: string) => Promise<void>;
}

const TABS: { key: TabKey; label: string }[] = [
  { key: 'ilanlar', label: 'İlanlar' },
  { key: 'kullanicilar', label: 'Kullanıcılar' },
  { key: 'sikayetler', label: 'Şikâyetler' },
  { key: 'odemeler', label: 'Ödemeler' },
];

const LISTING_FILTERS: { key: ListingFilter; label: string }[] = [
  { key: 'pending', label: 'Onay bekleyen' },
  { key: 'under_review', label: 'İncelemede' },
  { key: 'active', label: 'Yayında' },
  { key: 'suspended', label: 'Askıda' },
  { key: 'rejected', label: 'Reddedilen' },
  { key: 'all', label: 'Tümü' },
];

const REPORT_FILTERS: { key: AdminReport['status']; label: string }[] = [
  { key: 'open', label: 'Açık' },
  { key: 'resolved', label: 'Çözülen' },
  { key: 'dismissed', label: 'Geçersiz' },
];

const isTabKey = (value: string | null): value is TabKey => TABS.some((t) => t.key === value);

export default function Admin() {
  const { profile, loading } = useAuth();
  const [params, setParams] = useSearchParams();
  useTitle('Yönetim paneli');

  if (loading) return <PageLoader />;
  if (!profile?.is_admin) return <NotFound />;

  const requested = params.get('sekme');
  const tab: TabKey = isTabKey(requested) ? requested : 'ilanlar';

  return (
    <div className="wrap py-8 sm:py-10">
      <h1 className="font-display text-3xl font-extrabold text-ink">Yönetim paneli</h1>
      <StatsSummary />

      <nav aria-label="Yönetim sekmeleri" className="no-scrollbar mt-6 flex gap-2 overflow-x-auto border-b border-line pb-px">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-current={tab === t.key ? 'page' : undefined}
            onClick={() => setParams({ sekme: t.key }, { replace: true })}
            className={`shrink-0 rounded-t-xl px-4 py-2.5 text-sm font-bold transition-colors ${
              tab === t.key ? 'border-b-2 border-brand-600 text-brand-700' : 'text-muted hover:text-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <div className="mt-6">
        {tab === 'ilanlar' && <ListingsTab />}
        {tab === 'kullanicilar' && <UsersTab />}
        {tab === 'sikayetler' && <ReportsTab />}
        {tab === 'odemeler' && <PaymentsTab />}
      </div>
    </div>
  );
}

function StatsSummary() {
  const { data, loading, error, reload } = useLoad<Stats>('admin?action=stats');
  if (loading && !data) return <div className="mt-6"><PageLoader /></div>;
  if (error || !data) return <div className="mt-6"><ErrorBox message={error || 'İstatistikler yüklenemedi.'} onRetry={reload} /></div>;

  const cards = [
    { label: 'Toplam kullanıcı', value: formatNumber(data.users.total), hint: `Bugün +${data.users.today}` },
    { label: 'Yayındaki ilan', value: formatNumber(data.listings.active), hint: `Toplam ${formatNumber(data.listings.total)} ilan` },
    { label: 'Onay bekleyen', value: formatNumber(data.listings.pending), hint: data.listings.pending ? 'İnceleme gerekiyor' : 'Bekleyen yok' },
    { label: 'Açık şikâyet', value: formatNumber(data.reports.open), hint: `${data.listings.under_review} ilan incelemede` },
  ];

  return (
    <dl className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map((c) => (
        <div key={c.label} className="card p-4">
          <dt className="text-[0.8rem] font-bold text-muted">{c.label}</dt>
          <dd className="font-display text-3xl font-extrabold text-ink">{c.value}</dd>
          <dd className="text-[0.78rem] font-semibold text-muted">{c.hint}</dd>
        </div>
      ))}
    </dl>
  );
}

function ActionDialog({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await ask.onSubmit(note.trim());
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={ask.title}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        {ask.text && <p className="text-sm leading-relaxed text-ink-soft">{ask.text}</p>}
        {ask.label && (
          <Field label={ask.label} htmlFor="admin-note">
            <textarea id="admin-note" className="input !min-h-24" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
          </Field>
        )}
        {error && <p role="alert" className="text-sm font-semibold text-coral-ink">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Vazgeç
          </button>
          <button className={`btn ${ask.danger ? 'btn-danger-solid' : 'btn-primary'}`} disabled={busy}>
            {busy && <Spinner size={16} />} {ask.confirm}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function useAdminActions(reload: () => void) {
  const { toast } = useApp();
  const run = async (task: () => Promise<unknown>, successMessage: string) => {
    try {
      await task();
      toast(successMessage);
      reload();
    } catch (err) {
      toast(errMsg(err), 'error');
    }
  };
  return { run, toast };
}

function ListingsTab() {
  const [filter, setFilter] = useState<ListingFilter>('pending');
  const [page, setPage] = useState(1);
  const [ask, setAsk] = useState<Ask | null>(null);
  const { data, loading, error, reload } = useLoad<Page<AdminListing>>(`admin?action=listings&status=${filter}&page=${page}`);
  const { run } = useAdminActions(reload);

  const changeFilter = (next: ListingFilter) => {
    setFilter(next);
    setPage(1);
  };

  const act = (listing: AdminListing, op: string, body: Record<string, unknown>, successMessage: string) =>
    run(() => api('admin?action=listing', { method: 'PUT', body: { id: listing.id, op, ...body } }), successMessage);

  return (
    <section aria-label="İlan yönetimi">
      <FilterBar options={LISTING_FILTERS} value={filter} onChange={changeFilter} />
      {loading && !data && <PageLoader />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.items.length === 0 && <EmptyState icon={<Check size={24} />} title="Bu filtrede ilan yok" text="Seçili duruma uyan ilan bulunmuyor." />}
      {data && data.items.length > 0 && (
        <>
          <p className="mb-3 text-sm font-semibold text-muted">{formatNumber(data.total)} ilan</p>
          <ul className={`flex flex-col gap-3 ${loading ? 'opacity-60' : ''}`}>
            {data.items.map((listing) => (
              <li key={listing.id} className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link to={`/ilan/${listing.id}`} className="truncate font-bold text-ink hover:text-brand-700">
                      {listing.title}
                    </Link>
                    <span className={`chip ${STATUS[listing.status].cls}`}>{STATUS[listing.status].label}</span>
                    {listing.report_count > 0 && <span className="chip bg-coral-soft text-coral-ink">{listing.report_count} şikâyet</span>}
                  </div>
                  <p className="text-sm font-semibold text-ink-soft">{formatPrice(listing.price, listing.currency)}{listing.city_name ? ` · ${listing.city_name}` : ''}</p>
                  <p className="text-[0.78rem] font-medium text-muted">
                    {listing.owner ? `${listing.owner.full_name || listing.owner.email}` : 'Sahip bilgisi yok'} · {formatDate(listing.created_at)}
                  </p>
                  {listing.flags.length > 0 && (
                    <p className="mt-1 flex flex-wrap gap-1">
                      {listing.flags.map((f) => (
                        <span key={f} className="chip bg-sun-soft text-sun-ink">
                          <AlertTriangle size={12} /> {FLAG_LABEL[f] || f}
                        </span>
                      ))}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(listing.status === 'pending' || listing.status === 'under_review') && (
                    <button className="btn btn-outline btn-sm" onClick={() => act(listing, 'approve', {}, 'İlan onaylandı.')}>
                      <Check size={15} /> Onayla
                    </button>
                  )}
                  {listing.status !== 'rejected' && (
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        setAsk({
                          title: 'İlanı reddet',
                          text: 'İlan sahibi, reddetme nedenini görür.',
                          label: 'Red nedeni',
                          confirm: 'Reddet',
                          danger: true,
                          onSubmit: (note) => run(() => api('admin?action=listing', { method: 'PUT', body: { id: listing.id, op: 'reject', reason: note } }), 'İlan reddedildi.'),
                        })
                      }
                    >
                      <X size={15} /> Reddet
                    </button>
                  )}
                  {listing.status === 'active' && (
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        setAsk({
                          title: 'İlanı askıya al',
                          text: 'İlan yayından kalkar; sahibi nedeni görür.',
                          label: 'Neden',
                          confirm: 'Askıya al',
                          onSubmit: (note) => run(() => api('admin?action=listing', { method: 'PUT', body: { id: listing.id, op: 'suspend', reason: note } }), 'İlan askıya alındı.'),
                        })
                      }
                    >
                      <Ban size={15} /> Askıya al
                    </button>
                  )}
                  <button
                    className="btn btn-danger btn-sm"
                    onClick={() =>
                      setAsk({
                        title: 'İlanı kalıcı olarak sil',
                        text: 'Bu işlem geri alınamaz.',
                        confirm: 'Sil',
                        danger: true,
                        onSubmit: () => run(() => api('admin?action=listing', { method: 'PUT', body: { id: listing.id, op: 'remove' } }), 'İlan silindi.'),
                      })
                    }
                  >
                    <Trash2 size={15} /> Sil
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <Pagination page={page} total={data.total} per={data.per} onChange={setPage} />
        </>
      )}
      {ask && <ActionDialog key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
    </section>
  );
}

function UsersTab() {
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [page, setPage] = useState(1);
  const [ask, setAsk] = useState<Ask | null>(null);
  const { data, loading, error, reload } = useLoad<Page<AdminUser>>(`admin?action=users&q=${encodeURIComponent(query)}&page=${page}`);
  const { run } = useAdminActions(reload);

  const search = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setQuery(draft.trim());
    setPage(1);
  };

  const act = (user: AdminUser, body: Record<string, unknown>, successMessage: string) =>
    run(() => api('admin?action=user', { method: 'PUT', body: { id: user.id, ...body } }), successMessage);

  return (
    <section aria-label="Kullanıcı yönetimi">
      <form onSubmit={search} role="search" className="flex gap-2">
        <label htmlFor="user-search" className="sr-only">
          Kullanıcı ara
        </label>
        <input id="user-search" className="input" placeholder="Ad veya e-posta ile ara" value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button className="btn btn-primary shrink-0">Ara</button>
      </form>

      {loading && !data && <PageLoader />}
      {error && <div className="mt-4"><ErrorBox message={error} onRetry={reload} /></div>}
      {data && data.items.length === 0 && <div className="mt-4"><EmptyState icon={<Check size={24} />} title="Kullanıcı bulunamadı" /></div>}
      {data && data.items.length > 0 && (
        <>
          <p className="mt-4 mb-3 text-sm font-semibold text-muted">{formatNumber(data.total)} kullanıcı</p>
          <ul className={`flex flex-col gap-3 ${loading ? 'opacity-60' : ''}`}>
            {data.items.map((user) => (
              <li key={user.id} className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar name={user.full_name || user.email} url={user.avatar_url} size={46} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link to={`/satici/${user.id}`} className="truncate font-bold text-ink hover:text-brand-700">
                        {user.full_name || 'Adsız üye'}
                      </Link>
                      {user.is_admin && <span className="chip bg-brand-600 text-white">Yönetici</span>}
                      {user.is_blocked && <span className="chip bg-coral-soft text-coral-ink">Engelli</span>}
                      {user.is_suspicious && <span className="chip bg-sun-soft text-sun-ink">Şüpheli</span>}
                    </div>
                    <p className="truncate text-sm text-muted">{user.email}</p>
                    <p className="text-[0.78rem] font-medium text-muted">
                      {user.city_name ? `${user.city_name} · ` : ''}
                      {user.listings_created} ilan · Üyelik: {formatDate(user.created_at)}
                    </p>
                    {user.is_blocked && user.block_reason && <p className="text-[0.78rem] font-semibold text-coral-ink">Engel nedeni: {user.block_reason}</p>}
                  </div>
                </div>
                {!user.is_admin && (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      className="btn btn-outline btn-sm"
                      onClick={() => act(user, { op: user.is_suspicious ? 'unflag' : 'flag' }, user.is_suspicious ? 'Şüpheli işareti kaldırıldı.' : 'Kullanıcı şüpheli işaretlendi.')}
                    >
                      <AlertTriangle size={15} /> {user.is_suspicious ? 'İşareti kaldır' : 'Şüpheli işaretle'}
                    </button>
                    {user.is_blocked ? (
                      <button className="btn btn-outline btn-sm" onClick={() => act(user, { op: 'unblock' }, 'Engel kaldırıldı.')}>
                        <Check size={15} /> Engeli kaldır
                      </button>
                    ) : (
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={() =>
                          setAsk({
                            title: 'Kullanıcıyı engelle',
                            text: `${user.full_name || user.email} giriş yapamayacak ve ilanları yayından kaldırılacak.`,
                            label: 'Engel nedeni',
                            confirm: 'Engelle',
                            danger: true,
                            onSubmit: (note) => run(() => api('admin?action=user', { method: 'PUT', body: { id: user.id, op: 'block', reason: note } }), 'Kullanıcı engellendi.'),
                          })
                        }
                      >
                        <Ban size={15} /> Engelle
                      </button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Pagination page={page} total={data.total} per={data.per} onChange={setPage} />
        </>
      )}
      {ask && <ActionDialog key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
    </section>
  );
}

function ReportsTab() {
  const [status, setStatus] = useState<AdminReport['status']>('open');
  const [ask, setAsk] = useState<Ask | null>(null);
  const { data, loading, error, reload } = useLoad<{ items: AdminReport[] }>(`admin?action=reports&status=${status}`);
  const { run } = useAdminActions(reload);

  const decide = (report: AdminReport, op: 'resolve' | 'dismiss' | 'remove_listing', note: string) =>
    run(() => api('admin?action=report', { method: 'PUT', body: { id: report.id, op, note } }), 'Şikâyet güncellendi.');

  return (
    <section aria-label="Şikâyet yönetimi">
      <FilterBar options={REPORT_FILTERS} value={status} onChange={setStatus} />
      {loading && !data && <PageLoader />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.items.length === 0 && <EmptyState icon={<Check size={24} />} title="Şikâyet yok" text="Bu durumda bekleyen şikâyet bulunmuyor." />}
      {data && data.items.length > 0 && (
        <ul className="flex flex-col gap-3">
          {data.items.map((report) => (
            <li key={report.id} className="card flex flex-col gap-3 p-4">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="chip bg-coral-soft text-coral-ink">{REPORT_REASONS.find((r) => r.value === report.reason)?.label || report.reason}</span>
                <span className="text-[0.78rem] font-medium text-muted">{formatDateTime(report.created_at)}</span>
              </div>
              <p className="font-bold text-ink">
                {report.listing_id ? (
                  <Link to={`/ilan/${report.listing_id}`} className="hover:text-brand-700">
                    {report.listing_title || `İlan #${report.listing_id}`}
                  </Link>
                ) : (
                  'İlan silinmiş'
                )}
              </p>
              {report.details && <p className="text-sm leading-relaxed text-ink-soft">{report.details}</p>}
              <p className="text-[0.78rem] font-medium text-muted">
                Şikâyet eden: {report.reporter?.full_name || report.reporter?.email || 'bilinmiyor'} · Satıcı: {report.seller?.full_name || report.seller?.email || 'bilinmiyor'}
              </p>
              {report.admin_note && <p className="rounded-lg bg-surface p-2.5 text-sm text-ink-soft">Not: {report.admin_note}</p>}
              {report.status === 'open' && (
                <div className="flex flex-wrap gap-1.5">
                  {report.listing_id && (
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() =>
                        setAsk({
                          title: 'İlanı kaldır',
                          text: 'İlan kalıcı olarak silinir ve açık şikâyetleri çözüldü olarak işaretlenir.',
                          confirm: 'İlanı kaldır',
                          danger: true,
                          onSubmit: (note) => decide(report, 'remove_listing', note),
                        })
                      }
                    >
                      <Trash2 size={15} /> İlanı kaldır
                    </button>
                  )}
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() => setAsk({ title: 'Şikâyeti çözüldü olarak işaretle', label: 'Not (isteğe bağlı)', confirm: 'Çözüldü', onSubmit: (note) => decide(report, 'resolve', note) })}
                  >
                    <Check size={15} /> Çözüldü
                  </button>
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() => setAsk({ title: 'Şikâyeti geçersiz say', label: 'Not (isteğe bağlı)', confirm: 'Geçersiz say', onSubmit: (note) => decide(report, 'dismiss', note) })}
                  >
                    <X size={15} /> Geçersiz
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {ask && <ActionDialog key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
    </section>
  );
}

function PaymentsTab() {
  const { data, loading, error, reload } = useLoad<{ items: PaymentRow[] }>('admin?action=payments');

  return (
    <section aria-label="Ödemeler">
      {loading && !data && <PageLoader />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.items.length === 0 && <EmptyState icon={<Check size={24} />} title="Ödeme yok" text="Henüz kayıtlı bir ödeme bulunmuyor." />}
      {data && data.items.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <caption className="sr-only">Ödeme kayıtları</caption>
            <thead className="bg-surface text-[0.78rem] font-bold uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" className="px-4 py-3">Tarih</th>
                <th scope="col" className="px-4 py-3">Tür</th>
                <th scope="col" className="px-4 py-3">İlan</th>
                <th scope="col" className="px-4 py-3">Tutar</th>
                <th scope="col" className="px-4 py-3">Durum</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id} className="border-t border-line">
                  <td className="px-4 py-3 text-muted">{formatDateTime(p.created_at)}</td>
                  <td className="px-4 py-3 font-semibold text-ink">{PAYMENT_TYPE[p.type] || p.type}</td>
                  <td className="px-4 py-3 text-ink-soft">{p.listing_title || '—'}</td>
                  <td className="px-4 py-3 font-bold text-ink">
                    {formatPrice(p.amount, p.currency)}
                    {p.test_mode && <span className="ml-2 chip bg-sun-soft text-sun-ink">Test</span>}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`chip ${p.status === 'paid' ? 'bg-mint-soft text-mint-ink' : p.status === 'failed' ? 'bg-coral-soft text-coral-ink' : 'bg-slate-100 text-slate-700'}`}
                    >
                      {p.status === 'paid' ? 'Ödendi' : p.status === 'failed' ? 'Başarısız' : 'Bekliyor'}
                    </span>
                    {p.status === 'failed' && p.failed_reason && <p className="mt-1 text-[0.78rem] text-coral-ink">{p.failed_reason}</p>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function FilterBar<T extends string>({ options, value, onChange }: { options: { key: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label="Filtre" className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
          className={`shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-bold transition-colors ${
            value === o.key ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white text-ink-soft hover:border-brand-300'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
