import type { SupabaseClient } from '@supabase/supabase-js';

export const AVATAR_MAX_BYTES = 10 * 1024 * 1024;
export const AVATAR_ACCEPT = 'image/png,image/jpeg,image/webp';
const extensions = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
]);

/** avatar_url stores an object path, never a public or expiring signed URL. */
export function isOwnAvatarPath(
  userId: string,
  path: string | null | undefined,
): path is string {
  if (!path || !userId || !path.startsWith(`${userId}/`)) return false;
  const parts = path.split('/');
  return (
    parts.length === 2 &&
    /^avatar(?:-[a-z0-9-]+)?\.(png|jpe?g|webp)$/i.test(parts[1])
  );
}

function photoError(stage: 'upload' | 'read', error: unknown): Error {
  const detail = error as {
    code?: string;
    status?: number | string;
    statusCode?: number | string;
    message?: string;
  } | null;
  // Never log a signed URL, user path, credentials, or provider error detail.
  console.warn(`Profile photo ${stage} failed`, {
    code: /^[a-z0-9_]+$/i.test(detail?.code ?? '') ? detail?.code : undefined,
    status: Number(detail?.status ?? detail?.statusCode) || undefined,
  });
  if (stage === 'read')
    return new Error(
      'Your photo could not be displayed. Please reload your profile to try again.',
    );
  if (/bucket.*not found/i.test(detail?.message ?? ''))
    return new Error(
      'Photo storage is unavailable. Your profile was not saved. Please try again shortly.',
    );
  if (
    /row.level security|unauthorized|permission|access denied/i.test(
      detail?.message ?? '',
    )
  )
    return new Error(
      'Photo upload was denied. Your profile was not saved. Please sign in again and retry.',
    );
  return new Error(
    'Photo upload failed. Your profile was not saved. Please try again.',
  );
}

/** Storage also enforces its MIME/size policy; reject invalid selections locally. */
export async function validateAvatar(file: File): Promise<string> {
  const extension = extensions.get(file.type);
  if (!extension || file.size === 0 || file.size > AVATAR_MAX_BYTES)
    throw new Error('Choose a PNG, JPEG, or WebP photo up to 10 MB.');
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
  let avatar = '';
  let avatarWarning = '';
  try {
    avatar = await loadProfileAvatar(db, user.id, data?.avatar_url);
  } catch (error) {
    avatarWarning =
      error instanceof Error
        ? error.message
        : 'Your photo could not be displayed.';
  }
  return {
    name: data?.display_name ?? user.user_metadata.display_name ?? '',
    email: user.email ?? '',
    avatar,
    avatarWarning,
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
    // At most one object per supported format; repeated saves cannot accumulate
    // unlimited photos. Own-folder SELECT/INSERT/UPDATE policies govern upsert.
    path = `${user.id}/avatar.${extension}`;
    try {
      const { error } = await db.storage.from('avatars').upload(path, file, {
        contentType: file.type,
        cacheControl: '0',
        upsert: true,
      });
      if (error) throw error;
    } catch (error) {
      throw photoError('upload', error);
    }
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
  let avatarWarning = '';
  if (path) {
    try {
      avatarUrl = await loadProfileAvatar(db, user.id, path);
    } catch {
      // A committed profile must not be reported as an upload/save failure.
      avatarWarning =
        'Profile saved, but your photo could not be displayed. Please reload your profile to try again.';
    }
  }
  return { avatarPath: path ?? null, avatarUrl, avatarWarning };
}

/** Canonical private avatar paths may be signed only for the current viewer's folder. */
export async function loadProfileAvatar(
  db: SupabaseClient,
  userId: string,
  path: string | null | undefined,
): Promise<string> {
  if (!isOwnAvatarPath(userId, path)) return '';
  try {
    const { data, error } = await db.storage
      .from('avatars')
      .createSignedUrl(path, 3600);
    if (error || !data?.signedUrl) throw error;
    // Storage/CDN and the browser must not reuse a prior deterministic object's
    // bytes. This revision is display-only and never enters the profile row.
    const url = new URL(data.signedUrl);
    url.searchParams.set('cacheNonce', crypto.randomUUID());
    return url.toString();
  } catch (error) {
    throw photoError('read', error);
  }
}
