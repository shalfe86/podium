-- Increase only the existing avatar bucket upload cap; preserve MIME and access policies.
update storage.buckets
set file_size_limit = 10485760
where id = 'avatars';
