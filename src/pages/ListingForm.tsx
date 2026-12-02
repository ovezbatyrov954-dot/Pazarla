              ? `Ücretsiz ${quota.free_total} ilan hakkınızı kullandınız. Bu ilan için ${formatPrice(quota.listing_fee)} ilan ücreti ödenir; ödeme doğrulandıktan sonra ilanınız işleme alınır.`
              : quota.free_left > 0
                ? `Bu ilan ücretsiz. Kalan ücretsiz ilan hakkınız: ${quota.free_left} / ${quota.free_total}.`
                : 'İlan vermek şu anda ücretsiz.'}
          </p>
        </div>
      )}
      {editing && status === 'rejected' && (
        <div className="mt-5 flex items-start gap-3 rounded-2xl border border-[#ffc9bd] bg-coral-soft p-4 text-sm font-semibold text-coral-ink"><Info size={18} className="mt-0.5 shrink-0" /> Bu ilan reddedilmişti. Düzenleyip kaydettiğinizde yeniden onaya gönderilir.</div>
      )}
      {profile && !profile.full_name && (
        <div className="mt-5 flex items-start gap-3 rounded-2xl border border-sun/70 bg-sun-soft/70 p-4 text-sm font-semibold text-ink">
          <Info size={18} className="mt-0.5 shrink-0 text-sun-ink" />
          <span>İlan verebilmek için önce <Link to="/hesabim/profil" className="text-brand-700 underline">profilinize adınızı ve soyadınızı ekleyin</Link>.</span>
        </div>
      )}

      <form onSubmit={submit} noValidate className="mt-6 flex flex-col gap-5">
        <section className={section} data-error={!!errors.category}>
          <h2 className={h2}>{step(1)} Kategori</h2>
          {!cat ? (
            <>
              <p className="mb-3 text-sm text-muted">İlanınız için en uygun kategoriyi seçin.</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {topCats.map((c) => (
                  <button key={c.id} type="button" onClick={() => { setCatId(c.id); setSubId(null); setAttrs({}); clear('category'); }} className="flex min-h-[4.5rem] items-center gap-2 rounded-xl border border-line p-3 text-left transition-colors hover:border-brand-400 hover:bg-brand-50">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-white" style={{ background: c.color || '#1447E6' }}><CategoryIcon name={c.icon} size={20} /></span>
                    <span className="text-sm font-bold leading-tight text-ink">{c.name}</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-3 rounded-xl bg-brand-50 p-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-white" style={{ background: cat.color || '#1447E6' }}><CategoryIcon name={cat.icon} size={20} /></span>
                <span className="min-w-0 flex-1 font-bold text-ink">{cat.name}</span>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => { setCatId(null); setSubId(null); setAttrs({}); setCatWarn(null); }}>Değiştir</button>
              </div>
              <div>
                <label className="label" htmlFor="f-sub">Alt kategori<span className="ml-0.5 text-coral-ink" aria-hidden="true">*</span></label>
                <select id="f-sub" className={`input ${errors.category ? 'input-error' : ''}`} value={subId ?? ''} onChange={(e) => { setSubId(e.target.value ? Number(e.target.value) : null); clear('category'); }}>
                  <option value="">Seçin</option>
                  {subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
            </div>
          )}
          {errors.category && <p role="alert" className="mt-2 text-[0.82rem] font-semibold text-coral-ink">{errors.category}</p>}
        </section>

        <section className={section}>
          <h2 className={h2}>{step(2)} İlan bilgileri</h2>
          <div className="flex flex-col gap-4">
            <div data-error={!!errors.title}>
              <Field label="İlan başlığı" htmlFor="f-title" required error={errors.title} hint={`Ürünün adını, markasını ve modelini yazın. ${title.length}/100`}>
                <input id="f-title" className={`input ${errors.title ? 'input-error' : ''}`} maxLength={100} value={title} onChange={(e) => { setTitle(e.target.value); clear('title'); setCatWarn(null); }} placeholder="Örn. Az kullanılmış 3 kişilik kanepe" />
              </Field>
            </div>
            <div data-error={!!errors.description}>
              <Field label="Açıklama" htmlFor="f-desc" required error={errors.description} hint={`Ürünün durumunu, kusurlarını ve teslim koşullarını açıkça yazın. ${description.length}/5000`}>
                <textarea id="f-desc" className={`input !min-h-40 ${errors.description ? 'input-error' : ''}`} maxLength={5000} value={description} onChange={(e) => { setDescription(e.target.value); clear('description'); }} />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div data-error={!!errors.price}>
                <Field label={`Fiyat (${ctry?.currency === 'TRY' ? 'TL' : ctry?.currency || ''})`} htmlFor="f-price" required error={errors.price}>
                  <input id="f-price" inputMode="decimal" className={`input ${errors.price ? 'input-error' : ''}`} value={price} onChange={(e) => { setPrice(e.target.value.replace(',', '.').replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 14)); clear('price'); }} placeholder="0" />
                </Field>
                {Number(price) > 0 && <p className="mt-1 text-[0.82rem] font-bold text-brand-700">{formatPrice(Number(price), ctry?.currency)}</p>}
              </div>
              <fieldset data-error={!!errors.condition}>
                <legend className="label">Durum<span className="ml-0.5 text-coral-ink" aria-hidden="true">*</span></legend>
                <div className={`grid grid-cols-2 gap-2 rounded-[0.9rem] ${errors.condition ? 'ring-2 ring-coral-ink/50' : ''}`}>
                  {[{ v: 'new', l: 'Sıfır' }, { v: 'used', l: 'İkinci el' }].map((o) => (
                    <label key={o.v} className={`flex min-h-[2.9rem] cursor-pointer items-center justify-center rounded-[0.8rem] border-[1.5px] text-sm font-bold transition-colors has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-brand-200 ${condition === o.v ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line bg-white text-ink-soft hover:border-brand-300'}`}>
                      <input type="radio" name="condition" value={o.v} checked={condition === o.v} onChange={() => { setCondition(o.v as 'new' | 'used'); clear('condition'); }} className="sr-only" />
                      {o.l}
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
            <h2 className={h2}>{step(3)} {cat?.name} özellikleri <span className="text-sm font-medium text-muted">(isteğe bağlı)</span></h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {defs.map((d) => (
                <div key={d.key} data-error={!!errors[`a_${d.key}`]}>
                  <Field label={`${d.label}${d.unit ? ` (${d.unit})` : ''}`} htmlFor={`f-a-${d.key}`} error={errors[`a_${d.key}`]}>
                    {d.type === 'select' ? (
                      <select id={`f-a-${d.key}`} className="input" value={attrs[d.key] || ''} onChange={(e) => setAttrs((a) => ({ ...a, [d.key]: e.target.value }))}>
                        <option value="">Belirtilmedi</option>
                        {(d.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
                      </select>
                    ) : d.type === 'number' ? (
                      <input id={`f-a-${d.key}`} inputMode="numeric" className={`input ${errors[`a_${d.key}`] ? 'input-error' : ''}`} value={attrs[d.key] || ''} onChange={(e) => { setAttrs((a) => ({ ...a, [d.key]: e.target.value.replace(/[^\d]/g, '').slice(0, 9) })); clear(`a_${d.key}`); }} />
                    ) : (
                      <input id={`f-a-${d.key}`} className="input" maxLength={80} value={attrs[d.key] || ''} onChange={(e) => setAttrs((a) => ({ ...a, [d.key]: e.target.value }))} />
                    )}
                  </Field>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className={section} data-error={!!(errors.city || errors.district)}>
          <h2 className={h2}>{step(defs.length ? 4 : 3)} Konum</h2>
          <LocationSelect value={loc} required onChange={(v) => { setLoc(v); clear('city'); clear('district'); }} errors={{ city: errors.city, district: errors.district }} idPrefix="f-loc" />
        </section>

        <section className={section} data-error={!!errors.images}>
          <h2 className={h2}>{step(defs.length ? 5 : 4)} Fotoğraflar</h2>
          <PhotoUploader value={images} onChange={(u) => { setImages(u); if (u.length) clear('images'); }} onBusy={setPhotoBusy} max={maxPhotos} error={errors.images} />
        </section>

        <div className="flex items-start gap-2.5 rounded-2xl bg-white p-4 text-[0.84rem] leading-relaxed text-muted">
          <ShieldCheck size={18} className="mt-0.5 shrink-0 text-brand-600" />
          <span>
            İlanı göndererek <Link to="/kullanim-kosullari" className="font-bold text-brand-700 underline">kullanım koşullarını ve ilan kurallarını</Link> kabul etmiş olursunuz.
            {settings?.moderation_enabled ? ' İlanlar yayınlanmadan önce incelenir.' : ''} Telefon numaranız ilan metninde değil, profil ayarlarınızdaki tercihe göre gösterilir.
          </span>
        </div>

        {catWarn && (
          <div id="cat-warn" role="alert" className="rounded-2xl border border-sun bg-sun-soft p-4 sm:p-5">
            <p className="flex items-start gap-2.5 font-bold text-ink">
              <FolderSearch size={20} className="mt-0.5 shrink-0 text-sun-ink" />
              <span>Bu ilan “{catWarn.name}” kategorisine daha uygun görünüyor.</span>
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">
              Seçtiğiniz kategori: <strong>{cat?.name}</strong>. İlanların doğru yerde görünmesi için kategoriyi değiştirmenizi öneririz. Yanlış kategorideki ilanlar yönetici tarafından taşınabilir ya da kaldırılabilir.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setCatId(catWarn.id);
                  setSubId(null);
                  setAttrs({});
                  setCatWarn(null);
                  setErrors((x) => ({ ...x, category: 'Yeni kategori için bir alt kategori seçin.' }));
                  window.setTimeout(() => document.getElementById('f-sub')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
                }}
              >
                Kategoriyi “{catWarn.name}” yap
              </button>
              <button type="button" className="btn btn-outline" disabled={busy} onClick={() => submit(undefined, true)}>
                {busy && <Spinner size={16} />} Bu kategoride kalsın, onaya gönder
              </button>
            </div>
            <p className="mt-2 text-[0.8rem] text-muted">“Onaya gönder” seçeneğinde ilanınız hemen yayına girmez; yönetici inceledikten sonra yayınlanır.</p>
          </div>
        )}

        {formError && <p role="alert" className="rounded-xl bg-coral-soft px-4 py-3 text-sm font-bold text-coral-ink">{formError}</p>}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-ghost" onClick={() => nav(-1)}>Vazgeç</button>
          <button type="submit" className="btn btn-sun btn-lg" disabled={busy || photoBusy || !!profile?.is_blocked}>
            {(busy || photoBusy) && <Spinner size={18} />}
            {photoBusy ? 'Fotoğraflar yükleniyor…' : editing ? 'Değişiklikleri kaydet' : quota?.next_requires_payment ? 'Kaydet ve ödemeye geç' : 'İlanı yayınla'}
          </button>
        </div>
      </form>
    </div>
  );
          }
        
