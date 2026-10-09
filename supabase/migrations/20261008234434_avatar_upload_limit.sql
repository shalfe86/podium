-- Raise the existing private avatar upload cap without changing bucket access.
update storage.buckets
set file_size_limit = 3145728
where id = 'avatars';
