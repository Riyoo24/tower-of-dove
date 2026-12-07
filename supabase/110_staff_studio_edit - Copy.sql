-- =====================================================================
-- 110_staff_studio_edit.sql
-- Staff can edit and disable a studio (and manage its photos). They still cannot add or delete one:
-- insert / delete on studio stay owner-only (studio_write, 03_security.sql). Equipment stays owner-only.
-- Run once in the Supabase SQL Editor. Safe to run again.
-- =====================================================================

drop policy if exists studio_staff_update on public.studio;
create policy studio_staff_update on public.studio for update to authenticated
  using (public.is_staff()) with check (public.is_staff());

drop policy if exists studio_photo_staff_write on public.studio_photo;
create policy studio_photo_staff_write on public.studio_photo for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

-- room photos are uploaded to the studio-images bucket (equipment-images stays owner-only)
drop policy if exists tod_staff_studio_images on storage.objects;
create policy tod_staff_studio_images on storage.objects for insert to authenticated
  with check (bucket_id = 'studio-images' and public.is_staff());
drop policy if exists tod_staff_studio_images_upd on storage.objects;
create policy tod_staff_studio_images_upd on storage.objects for update to authenticated
  using (bucket_id = 'studio-images' and public.is_staff()) with check (bucket_id = 'studio-images' and public.is_staff());
