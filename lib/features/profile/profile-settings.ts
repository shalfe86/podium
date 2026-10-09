import type { SupabaseClient } from '@supabase/supabase-js';

export const AVATAR_MAX_BYTES = 3 * 1024 * 1024;
export const AVATAR_ACCEPT = 'image/png,image/jpeg,image/webp';
const extensions = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
]);

/** Storage also enforces its MIME/size policy; reject invalid selections locally. */
export async function validateAvatar(file: File): Promise<string> {
  const extension = extensions.get(file.type);
  if (!extension || file.size === 0 || file.size > AVATAR_MAX_BYTES)
    throw new Error('Choose a PNG, JPEG, or WebP photo up to 3 MB.');
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const matches =
    file.type === 'image/png'
      ? [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte)
      : file.type === 'image/jpeg'
        ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : [82, 73, 70, 70].every((byte, i) => bytes[i] === byte) &&
          [87, 69, 66, 80].every((byte, i) => bytes[i + 8] === byte);
  if (!matches)
    throw new Error(
      'This photo does not match its PNG, JPEG, or WebP file type.',
    );
  return extension;
}

export async function loadProfileSettings(db: SupabaseClient) {
  const {
    data: { user },
    error: authError,
  } = await db.auth.getUser();
  if (authError || !user) throw new Error('Sign in to manage your profile.');
  const { data, error } = await db
    .from('profiles')
    .select('display_name,avatar_url')
    .eq('id', user.id)
    .maybeSingle();
  if (error)
    throw new Error('Your profile could not be loaded. Please try again.');
  const avatar = await loadProfileAvatar(db, user.id, data?.avatar_url);
  return {
    name: data?.display_name ?? user.user_metadata.display_name ?? '',
    email: user.email ?? '',
    avatar,
  };
}

/** Uses the signed-in client's own-folder Storage policies and own-profile RLS. */
export async function saveProfileSettings(
  db: SupabaseClient,
  name: string,
  file: File | null,
) {
  const {
    data: { user },
    error: authError,
  } = await db.auth.getUser();
  if (authError || !user) throw new Error('Sign in to save your profile.');
  const { data: existing, error: readError } = await db
    .from('profiles')
    .select('id')
    .eq('id', user.id)
    .maybeSingle();
  if (readError)
    throw new Error('Your profile could not be saved. Please try again.');
  let path: string | undefined;
  if (file) {
    const extension = await validateAvatar(file);
    // A new path avoids serving a cached prior photo after an overwrite.
    path = `${user.id}/avatar-${crypto.randomUUID()}.${extension}`;
    const { error } = await db.storage.from('avatars').upload(path, file, {
      contentType: file.type,
      upsert: false,
    });
    if (error)
      throw new Error(
        'Photo upload failed. Your profile was not saved. Please try again.',
      );
  }
  const changes = {
    display_name: name,
    ...(path ? { avatar_url: path } : {}),
    updated_at: new Date().toISOString(),
  };
  // profiles grants UPDATE to these fields, but deliberately excludes id.
  // An upsert would also try to update id and fail for an existing profile.
  const query = existing
    ? db.from('profiles').update(changes).eq('id', user.id)
    : db.from('profiles').insert({ id: user.id, ...changes });
  const { error } = await query.select('id').single();
  if (error)
    throw new Error(
      'Your profile could not be saved. Your changes are still here; please try again.',
    );
  let avatarUrl: string | null = null;
  if (path) {
    try {
      const { data: signed } = await db.storage
        .from('avatars')
        .createSignedUrl(path, 3600);
      avatarUrl = signed?.signedUrl ?? null;
    } catch {
      // The canonical profile is already saved; a preview failure is not a failed save.
    }
  }
  return { avatarPath: path ?? null, avatarUrl };
}

/** Canonical private avatar paths may be signed only for the current viewer's folder. */
export async function loadProfileAvatar(
  db: SupabaseClient,
  userId: string,
  path: string | null | undefined,
): Promise<string> {
  if (!path?.startsWith(`${userId}/`)) return '';
  const { data } = await db.storage.from('avatars').createSignedUrl(path, 3600);
  return data?.signedUrl ?? '';
}
