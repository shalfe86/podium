import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isOwnAvatarPath } from '../features/profile/profile-settings';

export const MEMBER_AVATAR_TTL = 3600;

/** Call only with the member rows of a league whose viewer membership was verified.
 * Privileged signing permits shared-league display without widening Storage RLS.
 */
export async function signMemberAvatars(
  storage: SupabaseClient['storage'],
  members: readonly {
    user_id: string;
    profiles: { avatar_url: string | null } | null;
  }[],
) {
  const paths = [
    ...new Set(
      members.flatMap((member) =>
        isOwnAvatarPath(member.user_id, member.profiles?.avatar_url)
          ? [member.profiles!.avatar_url!]
          : [],
      ),
    ),
  ];
  const urls = new Map<string, string>();
  if (!paths.length) return urls;
  try {
    const { data, error } = await storage
      .from('avatars')
      .createSignedUrls(paths, MEMBER_AVATAR_TTL);
    if (error) return urls;
    const allowed = new Set(paths);
    for (const row of data ?? []) {
      if (!row.error && row.path && allowed.has(row.path) && row.signedUrl) {
        const url = new URL(row.signedUrl);
        url.searchParams.set('cacheNonce', crypto.randomUUID());
        urls.set(row.path, url.toString());
      }
    }
  } catch {
    // A photo must never prevent league data from loading.
  }
  return urls;
}
