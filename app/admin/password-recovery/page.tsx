import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { RecoveryPanel } from '@/app/auth/recovery-panel';
import { podiumRequest } from '@/lib/server/podium-cloudflare';
import { GenerateRecoveryLink, type RecoveryUser } from './generate-recovery-link';

export default async function PasswordRecoveryAdmin() {
  const cookie = (await headers()).get('cookie');
  if (!cookie?.includes('better-auth.session_token=')) redirect('/auth');
  const response = await podiumRequest('/recovery-admin', { headers: { cookie } }).catch(() => null);
  if (response?.status === 401) redirect('/auth');
  if (response?.status === 403 || response?.status === 404) notFound();
  const data: { users: RecoveryUser[] } | null = response?.ok ? await response.json() : null;

  return (
    <RecoveryPanel title="Password recovery">
      {data
        ? <GenerateRecoveryLink users={data.users} />
        : <div className="form-stack"><p className="notice error">Couldn’t load users. Refresh the page to try again.</p></div>}
    </RecoveryPanel>
  );
}
