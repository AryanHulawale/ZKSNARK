-- The one table in which the public website keeps its organisations and accounts.
-- Paste all of this into the SQL Editor of your Supabase project, and press Run. It can be
-- run again without harm.
--
-- Only the website's server gets in, with the project's secret key. What it stores of a
-- person is a hash made from their password, and their keys, locked with it.

create table if not exists public.queryguard (
  name text primary key,
  version bigint not null,
  data text not null
);

alter table public.queryguard enable row level security;
revoke all on table public.queryguard from anon, authenticated;
grant select, insert, update, delete on table public.queryguard to service_role;

-- So that the new table can be asked for at once.
notify pgrst, 'reload schema';
