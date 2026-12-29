-- 017: a private folder for the daily backups (server/src/services/backupService.js).
-- Private and without any policy, so only our server can read or write it.
-- To undo: delete its files under Storage, then the bucket "backups".

insert into storage.buckets (id, name, public)
values ('backups', 'backups', false)
on conflict (id) do nothing;
