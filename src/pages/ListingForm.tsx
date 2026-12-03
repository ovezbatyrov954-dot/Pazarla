import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Info, ShieldCheck } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { api, errMsg } from '../lib/api';
import { useLoad } from '../lib/useLoad';
import { formatPrice } from '../lib/format';
import type { ListingDetail, ListingStatus } from '../lib/types';
import type { Loc } from '../components/LocationSelect';
import LocationSelect from '../components/LocationSelect';
import PhotoUploader from '../components/PhotoUploader';
import CategoryIcon from '../components/CategoryIcon';
import { Crumbs, ErrorBox, Field, PageLoader, Spinner, useTitle } from '../components/ui';

interface EditableListing {
  listing: ListingDetail;
  is_owner: boolean;
}

interface SaveResult {
  id: number;
  status: ListingStatus;
  requires_payment?: boolean;
}

const section = 'card p-5 sm:p-6';
const sectionTitle = 'mb-4 text-base font-bold text-ink';

function toAttributeStrings(attributes: Record<string, string | number> | undefined) {
  return Object.fromEntries(Object.entries(attributes ?? {}).map(([key, value]) => [key, String(value)]));
}

export default function ListingForm() {
  const { id } = useParams();
  const editId = id && Number.isInteger(Number(id)) ? Number(id) : null;
  const { data, loading, error, reload } = useLoad<EditableListing>(editId ? `listings?id=${editId}` : null);
  useTitle(editId ? 'İlanı düzenle' : 'İlan ver');

  if (editId && error) return <div className="wrap py-16"><ErrorBox message={error} onRetry={reload} /></div>;
  if (editId && (loading || !data)) return <PageLoader />;
  if (editId && data && !data.is_owner) return <div className="wrap py-16"><ErrorBox message="Bu ilanı düzenleme yetkiniz yok." /></div>;

  return <ListingFormFields key={editId ?? 'new'} editId={editId} initial={data?.listing ?? null} />;
}

interface FieldsProps {
  editId: number | null;
  initial: ListingDetail | null;
}

function ListingFormFields({ editId, initial }: FieldsProps) {
  const navigate = useNavigate();
  const { topCats, subsOf, catById, country, countryOf, settings, toast } = useApp();
  const { profile, quota, refresh } = useAuth();
  const editing = editId !== null;

  const [catId, setCatId] = useState<number | null>(initial?.category_id ?? null);
  const [subId, setSubId] = useState<number | null>(initial?.subcategory_id ?? null);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [price, setPrice] = useState(initial ? String(initial.price) : '');
  const [condition, setCondition] = useState<'new' | 'used' | null>(initial?.condition ?? null);
  const [attrs, setAttrs] = useState<Record<string, string>>(() => toAttributeStrings(initial?.attributes));
  const [loc, setLoc] = useState<Loc>({
    country_code: initial?.country_code ?? country,
    city_id: initial?.city_id ?? null,
    district_id: initial?.district_id ?? null,
  });
  const [images, setImages] = useState<string[]>(initial?.images ?? []);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const cat = catId ? catById(catId) : undefined;
  const subs = catId ? subsOf(catId) : [];
  const ctry = countryOf(loc.country_code);
  const defs = (cat?.filters ?? []).filter((d) => !d.only || (subId !== null && d.only.includes(subId)));
  const maxPhotos = settings?.max_photos ?? 10;
  const blocked = !!profile?.is_blocked;
  const needsName = !!profile && !profile.full_name;
  const priceNumber = Number(price);

  const clearError = (key: string) =>
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });

  const chooseCategory = (nextId: number) => {
    setCatId(nextId);
    setSubId(null);
    setAttrs({});
    clearError('category');
  };

  const changeCategory = () => {
    setCatId(null);
    setSubId(null);
    setAttrs({});
  };

  const validate = () => {
    const found: Record<string, string> = {};
    if (!catId || !subId) found.category = 'Kategori ve alt kategori seçin.';
    if (title.trim().length < 3) found.title = 'İlan başlığı en az 3 karakter olmalı.';
    if (description.trim().length < 20) found.description = 'Açıklama en az 20 karakter olmalı.';
    if (!price || !Number.isFinite(priceNumber) || priceNumber <= 0 || priceNumber > 1_000_000_000) found.price = 'Geçerli bir fiyat girin.';
    if (!condition) found.condition = 'Ürünün durumunu seçin.';
    if (!loc.city_id) found.city = 'Şehir seçin.';
    if (!loc.district_id) found.district = 'İlçe seçin.';
    if (images.length === 0) found.images = 'En az bir fotoğraf ekleyin.';
    for (const d of defs) {
      if (d.type !== 'number' || !attrs[d.key]) continue;
      const n = Number(attrs[d.key]);
      if ((d.min !== undefined && n < d.min) || (d.max !== undefined && n > d.max)) {
        found[`a_${d.key}`] = `${d.label} için geçerli bir değer girin.`;
      }
    }
    return found;
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy || photoBusy || blocked) return;
    setFormError(null);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) {
      document.querySelector<HTMLElement>('[data-error="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setBusy(true);
    const payload = {
      category_id: catId,
      subcategory_id: subId,
      title: title.trim(),
      description: description.trim(),
      price: priceNumber,
      currency: ctry?.currency ?? 'TRY',
      condition,
      country_code: loc.country_code,
      city_id: loc.city_id,
      district_id: loc.district_id,
      images,
      attributes: Object.fromEntries(
        defs
          .filter((d) => attrs[d.key])
          .map((d) => [d.key, d.type === 'number' ? Number(attrs[d.key]) : attrs[d.key]]),
      ),
    };
    try {
      const saved = editing
        ? await api<SaveResult>('listings', { method: 'PUT', body: { id: editId, ...payload } })
        : await api<SaveResult>('listings', { method: 'POST', body: payload });
      await refresh();
      if (!editing && saved.requires_payment) {
        toast('İlanınız kaydedildi. Ödeme adımına geçiliyor.', 'info');
        navigate(`/odeme/listing_fee/${saved.id}`);
        return;
      }
      toast(editing ? 'İlanınız güncellendi.' : saved.status === 'active' ? 'İlanınız yayınlandı.' : 'İlanınız onaya gönderildi.');
      navigate(saved.status === 'active' ? `/ilan/${saved.id}` : '/hesabim');
    } catch (err) {
      setFormError(errMsg(err));
      setBusy(false);
    }
  };

  const submitDisabled = busy || photoBusy || blocked;

  return (
    <div className="wrap py-8 sm:py-10">
      <Crumbs items={[{ label: 'Ana sayfa', to: '/' }, { label: editing ? 'İlanı düzenle' : 'İlan ver' }]} />
      <h1 className="mt-4 font-display text-3xl font-extrabold text-ink">{editing ? 'İlanınızı düzenleyin' : 'Yeni ilan ver'}</h1>

      {blocked && (
        <div role="alert" className="mt-5 flex items-start gap-3 rounded-2xl border border-[#ffc9bd] bg-coral-soft p-4 text-sm font-semibold text-coral-ink">
          <Info size={18} className="mt-0.5 shrink-0" />
          <span>Hesabınız engellendiği için ilan veremezsiniz.</span>
        </div>
      )}
      {!editing && quota && !blocked && (
        <p className="mt-5 rounded-2xl bg-brand-50 p-4 text-sm font-semibold text-brand-800">
          {quota.next_requires_payment
            ? `Ücretsiz ${quota.free_total} ilan hakkınızı kullandınız. Bu ilan için ${formatPrice(quota.listing_fee)} ilan ücreti ödenir.`
            : quota.free_left > 0
              ? `Kalan ücretsiz ilan hakkınız: ${quota.free_left} / ${quota.free_total}.`
              : 'İlan vermek şu anda ücretsiz.'}
        </p>
      )}
      {needsName && (
        <div className="mt-5 flex items-start gap-3 rounded-2xl border border-sun/70 bg-sun-soft/70 p-4 text-sm font-semibold text-ink">
          <Info size={18} className="mt-0.5 shrink-0 text-sun-ink" />
          <span>
            İlan verebilmek için önce <Link to="/hesabim/profil" className="text-brand-700 underline">profilinize adınızı ve soyadınızı ekleyin</Link>.
          </span>
        </div>
      )}

      <form onSubmit={submit} noValidate className="mt-6 flex flex-col gap-5">
        <section className={section} data-error={!!errors.category}>
          <h2 className={sectionTitle}>Kategori</h2>
          {!cat ? (
            <>
              <p className="mb-3 text-sm text-muted">İlanınız için en uygun kategoriyi seçin.</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {topCats.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => chooseCategory(c.id)}
                    className="flex min-h-[4.5rem] items-center gap-2 rounded-xl border border-line p-3 text-left transition-colors hover:border-brand-400 hover:bg-brand-50"
                  >
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-white" style={{ background: c.color || '#1447E6' }}>
                      <CategoryIcon name={c.icon} size={20} />
                    </span>
                    <span className="text-sm font-bold leading-tight text-ink">{c.name}</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-3 rounded-xl bg-brand-50 p-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-white" style={{ background: cat.color || '#1447E6' }}>
                  <CategoryIcon name={cat.icon} size={20} />
                </span>
                <span className="min-w-0 flex-1 font-bold text-ink">{cat.name}</span>
                <button type="button" className="btn btn-outline btn-sm" onClick={changeCategory}>
                  Değiştir
                </button>
              </div>
              <Field label="Alt kategori" htmlFor="f-sub" required error={errors.category}>
                <select
                  id="f-sub"
                  className={`input ${errors.category ? 'input-error' : ''}`}
                  value={subId ?? ''}
                  onChange={(e) => {
                    setSubId(e.target.value ? Number(e.target.value) : null);
                    clearError('category');
                  }}
                >
                  <option value="">Seçin</option>
                  {subs.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          )}
          {!cat && errors.category && <p role="alert" className="mt-2 text-[0.82rem] font-semibold text-coral-ink">{errors.category}</p>}
        </section>

        <section className={section}>
          <h2 className={sectionTitle}>İlan bilgileri</h2>
          <div className="flex flex-col gap-4">
            <div data-error={!!errors.title}>
              <Field
                label="İlan başlığı"
                htmlFor="f-title"
                required
                error={errors.title}
                hint={`Ürünün adını, markasını ve modelini yazın. ${title.length}/100`}
              >
                <input
                  id="f-title"
                  className={`input ${errors.title ? 'input-error' : ''}`}
                  maxLength={100}
                  value={title}
                  placeholder="Örn. Az kullanılmış 3 kişilik kanepe"
                  onChange={(e) => {
                    setTitle(e.target.value);
                    clearError('title');
                  }}
                />
              </Field>
            </div>

            <div data-error={!!errors.description}>
              <Field
                label="Açıklama"
                htmlFor="f-desc"
                required
                error={errors.description}
                hint={`Ürünün durumunu, kusurlarını ve teslim koşullarını açıkça yazın. ${description.length}/5000`}
              >
                <textarea
                  id="f-desc"
                  className={`input !min-h-40 ${errors.description ? 'input-error' : ''}`}
                  maxLength={5000}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    clearError('description');
                  }}
                />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div data-error={!!errors.price}>
                <Field label={`Fiyat (${ctry?.currency === 'TRY' || !ctry ? 'TL' : ctry.currency})`} htmlFor="f-price" required error={errors.price}>
                  <input
                    id="f-price"
                    inputMode="decimal"
                    className={`input ${errors.price ? 'input-error' : ''}`}
                    value={price}
                    placeholder="0"
                    onChange={(e) => {
                      const cleaned = e.target.value.replace(',', '.').replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 14);
                      setPrice(cleaned);
                      clearError('price');
                    }}
                  />
                </Field>
                {priceNumber > 0 && <p className="mt-1 text-[0.82rem] font-bold text-brand-700">{formatPrice(priceNumber, ctry?.currency)}</p>}
              </div>

              <fieldset data-error={!!errors.condition}>
                <legend className="label">
                  Durum<span className="ml-0.5 text-coral-ink" aria-hidden="true">*</span>
                </legend>
                <div className={`grid grid-cols-2 gap-2 rounded-[0.9rem] ${errors.condition ? 'ring-2 ring-coral-ink/50' : ''}`}>
                  {(
                    [
                      { value: 'new', label: 'Sıfır' },
                      { value: 'used', label: 'İkinci el' },
                    ] as const
                  ).map((option) => (
                    <label
                      key={option.value}
                      className={`flex min-h-[2.9rem] cursor-pointer items-center justify-center rounded-[0.8rem] border-[1.5px] text-sm font-bold transition-colors has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-brand-200 ${
                        condition === option.value ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line bg-white text-ink-soft hover:border-brand-300'
                      }`}
                    >
                      <input
                        type="radio"
                        name="condition"
                        value={option.value}
                        checked={condition === option.value}
                        onChange={() => {
                          setCondition(option.value);
                          clearError('condition');
                        }}
                        className="sr-only"
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
                {errors.condition && <p role="alert" className="mt-1.5 text-[0.82rem] font-semibold text-coral-ink">{errors.condition}</p>}
              </fieldset>
            </div>
          </div>
        </section>

        {defs.length > 0 && (
          <section className={section}>
            <h2 className={sectionTitle}>
              {cat?.name} özellikleri <span className="text-sm font-medium text-muted">(isteğe bağlı)</span>
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {defs.map((d) => {
                const errorKey = `a_${d.key}`;
                return (
                  <div key={d.key} data-error={!!errors[errorKey]}>
                    <Field label={`${d.label}${d.unit ? ` (${d.unit})` : ''}`} htmlFor={`f-a-${d.key}`} error={errors[errorKey]}>
                      {d.type === 'select' ? (
                        <select
                          id={`f-a-${d.key}`}
                          className="input"
                          value={attrs[d.key] || ''}
                          onChange={(e) => setAttrs((a) => ({ ...a, [d.key]: e.target.value }))}
                        >
                          <option value="">Belirtilmedi</option>
                          {(d.options || []).map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      ) : d.type === 'number' ? (
                        <input
                          id={`f-a-${d.key}`}
                          inputMode="numeric"
                          className={`input ${errors[errorKey] ? 'input-error' : ''}`}
                          value={attrs[d.key] || ''}
                          onChange={(e) => {
                            setAttrs((a) => ({ ...a, [d.key]: e.target.value.replace(/\D/g, '').slice(0, 9) }));
                            clearError(errorKey);
                          }}
                        />
                      ) : (
                        <input
                          id={`f-a-${d.key}`}
                          className="input"
                          maxLength={80}
                          value={attrs[d.key] || ''}
                          onChange={(e) => setAttrs((a) => ({ ...a, [d.key]: e.target.value }))}
                        />
                      )}
                    </Field>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section className={section} data-error={!!(errors.city || errors.district)}>
          <h2 className={sectionTitle}>Konum</h2>
          <LocationSelect
            value={loc}
            required
            idPrefix="f-loc"
            errors={{ city: errors.city, district: errors.district }}
            onChange={(next) => {
              setLoc(next);
              clearError('city');
              clearError('district');
            }}
          />
        </section>

        <section className={section} data-error={!!errors.images}>
          <h2 className={sectionTitle}>Fotoğraflar</h2>
          <PhotoUploader
            value={images}
            max={maxPhotos}
            error={errors.images}
            onBusy={setPhotoBusy}
            onChange={(urls) => {
              setImages(urls);
              if (urls.length > 0) clearError('images');
            }}
          />
        </section>

        <div className="flex items-start gap-2.5 rounded-2xl bg-white p-4 text-[0.84rem] leading-relaxed text-muted">
          <ShieldCheck size={18} className="mt-0.5 shrink-0 text-brand-600" />
          <span>
            İlanı göndererek{' '}
            <Link to="/kullanim-kosullari" className="font-bold text-brand-700 underline">
              kullanım koşullarını ve ilan kurallarını
            </Link>{' '}
            kabul etmiş olursunuz.
            {settings?.moderation_enabled ? ' İlanlar yayınlanmadan önce incelenir.' : ''} Telefon numaranız ilan metninde değil, profil ayarlarınızdaki tercihe göre gösterilir.
          </span>
        </div>

        {formError && (
          <p role="alert" className="rounded-xl bg-coral-soft px-4 py-3 text-sm font-bold text-coral-ink">
            {formError}
          </p>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-ghost" onClick={() => navigate(-1)}>
            Vazgeç
          </button>
          <button type="submit" className="btn btn-sun btn-lg" disabled={submitDisabled}>
            {(busy || photoBusy) && <Spinner size={18} />}
            {photoBusy
              ? 'Fotoğraflar yükleniyor…'
              : editing
                ? 'Değişiklikleri kaydet'
                : quota?.next_requires_payment
                  ? 'Kaydet ve ödemeye geç'
                  : 'İlanı yayınla'}
          </button>
        </div>
      </form>
    </div>
  );
}
