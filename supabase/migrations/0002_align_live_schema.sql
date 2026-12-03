-- Canli veritabanini supabase/schema.sql ile hizalar.
-- Bu dosya schema.sql'den ONCE calistirilmalidir. Yalnizca tablolar bostur; dolu bir tablo varsa
-- islem hata vererek durur ve hicbir sey silinmez.

begin;

do $$
declare
  t text;
  has_rows boolean;
begin
  foreach t in array array['favorites', 'messages', 'conversations', 'reports', 'payments', 'listings', 'profiles'] loop
    if to_regclass('public.' || t) is not null then
      execute format('select exists (select 1 from public.%I)', t) into has_rows;
      if has_rows then
        raise exception 'Tablo dolu, hizalama durduruldu: %', t;
      end if;
    end if;
  end loop;
end $$;

drop table if exists public.messages, public.conversations, public.favorites, public.reports, public.payments,
  public.listings, public.profiles cascade;

commit;
