import { redirect } from 'next/navigation';
import { primaryLeaguePath } from '@/lib/server/league-navigation';

export const dynamic = 'force-dynamic';

export default async function Page() {
  redirect(await primaryLeaguePath('standings'));
}
