'use client';
import { useState, useEffect, Suspense } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { browserClient } from '@/lib/supabase/browser';
import { useSearchParams } from 'next/navigation';

function ProfileReturnLink() {
  const searchParams = useSearchParams();
  const rawLeagueId = searchParams.get('league');
  const leagueId = rawLeagueId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawLeagueId) ? rawLeagueId : null;
  const returnHref = leagueId ? `/leagues/${leagueId}` : '/leagues';
  return (
    <Link href={returnHref} className="gold">
      ← {leagueId ? 'Return to league' : 'Your leagues'}
    </Link>
  );
}

export default function Profile() {
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    async function load() {
      const db = browserClient();
      const {
        data: { user },
      } = await db.auth.getUser();
      if (!user) throw new Error('Sign in to manage your profile');
      const { data } = await db
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();
      setName(data?.display_name ?? user.user_metadata.display_name ?? '');
      if (data?.avatar_url) {
        const { data: signed } = await db.storage
          .from('avatars')
          .createSignedUrl(data.avatar_url, 3600);
        setAvatar(signed?.signedUrl ?? '');
      }
    }
    load().catch((e) => setMessage(e.message));
  }, []);
  async function save(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      const db = browserClient();
      const {
        data: { user },
      } = await db.auth.getUser();
      if (!user) throw new Error('Sign in to continue');
      const form = new FormData(e.currentTarget);
      const file = form.get('avatar') as File;
      let path: string | undefined;
      if (file?.size) {
        if (
          file.size > 2097152 ||
          !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
        )
          throw new Error('Use a PNG, JPEG, or WebP under 2 MB');
        path = `${user.id}/avatar.${file.type.split('/')[1]}`;
        const { error } = await db.storage
          .from('avatars')
          .upload(path, file, { upsert: true });
        if (error) throw error;
        setAvatar(URL.createObjectURL(file));
      }
      const { error } = await db.from('profiles').upsert({
        id: user.id,
        display_name: name,
        ...(path ? { avatar_url: path } : {}),
        updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      setMessage('Profile saved.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Unable to save');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="page" style={{ maxWidth: 600 }}>
      <Suspense fallback={<Link href="/leagues" className="gold">← Your leagues</Link>}>
        <ProfileReturnLink />
      </Suspense>
      <h1 style={{ margin: '25px 0' }}>Make it yours.</h1>
      <section className="panel">
        <div className="panel-heading">
          <h2>Your profile</h2>
          {avatar && (
            <Image
              unoptimized
              src={avatar}
              alt="Your avatar"
              width="60"
              height="60"
              style={{ borderRadius: '50%', objectFit: 'cover' }}
            />
          )}
        </div>
        <form className="form-stack" onSubmit={save}>
          <label>
            Display name
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              minLength={2}
              maxLength={40}
              required
            />
          </label>
          <label>
            Avatar · PNG, JPEG, WebP · up to 2 MB
            <input
              className="input"
              name="avatar"
              type="file"
              accept="image/png,image/jpeg,image/webp"
            />
          </label>
          {message && <output className="notice">{message}</output>}
          <button className="btn primary" disabled={busy}>
            Save profile
          </button>
        </form>
      </section>
    </main>
  );
}
