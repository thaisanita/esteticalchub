revoke insert, update, delete, truncate, trigger, references on public.profiles from anon, authenticated;
drop policy if exists profiles_insert_own on public.profiles;
drop policy if exists profiles_update_own on public.profiles;
drop policy if exists profiles_delete_own on public.profiles;
