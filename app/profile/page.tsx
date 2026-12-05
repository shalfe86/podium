'use client';

import { useState, useEffect, Suspense, type ChangeEvent } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowLeft, Camera, Check, UserRound } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/ui/page-header';
import { FeedbackState } from '@/components/ui/feedback-state';
import { FlipCard3D, FlipTriggerButton } from '@/components/motion/flip-card-3d';
import { ScrollHeroStage } from '@/components/motion/scroll-motion';
import {
  AVATAR_ACCEPT,
  validateAvatar,
} from '@/lib/features/profile/profile-settings';
import styles from './profile.module.css';

async function readProfile<T>(init?: RequestInit): Promise<T> {
  const response = await fetch('/api/profile', { ...init, cache: 'no-store' });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? 'Profile service is unavailable.');
  return payload;
}

function saveCloudflareProfile(name: string, photo: File | null) {
  const body = new FormData();
  body.set('name', name);
  if (photo) body.set('photo', photo);
  return readProfile<{ avatarPath: string | null; avatarUrl: string; avatarWarning?: string }>({ method: 'POST', body });
}

function ProfileReturnLink() {
  const searchParams = useSearchParams();
  const rawLeagueId = searchParams.get('league');
  const leagueId =
    rawLeagueId &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      rawLeagueId,
    )
      ? rawLeagueId
      : null;
  return (
    <Link
      href={leagueId ? `/leagues/${leagueId}` : '/leagues'}
      className={styles.returnLink}
    >
      <ArrowLeft size={16} aria-hidden="true" />
      {leagueId ? 'Return to league' : 'Your leagues'}
    </Link>
  );
}

export default function Profile() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [avatar, setAvatar] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [checkingPhoto, setCheckingPhoto] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => readProfile<{ name: string; email: string; avatar: string; avatarWarning?: string }>())
      .then((data) => {
        if (!active) return;
        setName(data.name);
        setEmail(data.email);
        setAvatar(data.avatar);
        if (data.avatarWarning) setMessage(data.avatarWarning);
      })
      .catch((error) => {
        if (active)
          setMessage(
            error instanceof Error
              ? error.message
              : 'Your profile could not be loaded.',
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  async function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setCheckingPhoto(true);
    setSaved(false);
    setMessage('');
    try {
      if (file.size > 4_000_000) throw new Error('Choose a photo under 4 MB.');
      await validateAvatar(file);
      setPhoto(file);
      setPreview(URL.createObjectURL(file));
    } catch (error) {
      input.value = '';
      setPhoto(null);
      setPreview('');
      setMessage(
        error instanceof Error
          ? error.message
          : 'This photo could not be selected.',
      );
    } finally {
      setCheckingPhoto(false);
    }
  }

  async function save(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setSaved(false);
    setMessage('');
    try {
      const result = await saveCloudflareProfile(name, photo);
      if (result.avatarPath) setAvatar(result.avatarUrl ?? '');
      setPhoto(null);
      setPreview('');
      const input = form.elements.namedItem(
        'avatar',
      ) as HTMLInputElement | null;
      if (input) input.value = '';
      setSaved(true);
      setMessage(
        result.avatarWarning ||
          (result.avatarPath && !result.avatarUrl
            ? 'Profile saved. Your photo preview is temporarily unavailable.'
            : 'Profile saved.'),
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Your profile could not be saved. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  const initials =
    name
      .trim()
      .split(/\s+/)
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'P';
  const displayedAvatar = preview || avatar;
  const disabled = loading || busy || checkingPhoto;

  return (
    <main className={styles.page}>
      <Suspense
        fallback={
          <Link href="/leagues" className={styles.returnLink}>
            Your leagues
          </Link>
        }
      >
        <ProfileReturnLink />
      </Suspense>
      <PageHeader
        title="Your profile"
        eyebrow="Account"
        subtitle="Your identity across Podium."
      />
      <form
        className={styles.settings}
        onSubmit={save}
        aria-busy={loading || busy}
      >
        <ScrollHeroStage>
          <FlipCard3D
            front={({ flipped, toggle }) => (
              <section
                className={styles.photoSection}
                aria-labelledby="profile-photo-heading"
              >
                <div className={styles.avatar}>
                  {displayedAvatar ? (
                    <Image
                      unoptimized
                      src={displayedAvatar}
                      alt="Your profile photo"
                      width={72}
                      height={72}
                      onError={() => {
                        if (preview) {
                          setPreview('');
                          setPhoto(null);
                          setSaved(false);
                          setMessage(
                            'This photo could not be displayed. Please choose another PNG, JPEG, or WebP image.',
                          );
                        } else {
                          setAvatar('');
                          setMessage(
                            'Your photo could not be displayed. Please reload your profile to try again.',
                          );
                        }
                      }}
                    />
                  ) : (
                    <span aria-label="Profile initials">{initials}</span>
                  )}
                </div>
                <div className={styles.photoDetails}>
                  <div className={styles.badgeTopRow}>
                    <h2 id="profile-photo-heading">Profile photo</h2>
                    <FlipTriggerButton
                      flipped={flipped}
                      onToggle={toggle}
                      frontLabel="Pass ↻"
                      backLabel="Photo ↺"
                    />
                  </div>
                  <p>{photo ? photo.name : 'PNG, JPEG or WebP · up to 4 MB'}</p>
                  <div className={styles.photoControl}>
                    <input
                      id="profile-avatar"
                      name="avatar"
                      type="file"
                      accept={AVATAR_ACCEPT}
                      onChange={choosePhoto}
                      disabled={disabled}
                      aria-label="Choose profile photo"
                      aria-describedby="photo-save-context"
                    />
                    <span aria-hidden="true">
                      <Camera size={16} />
                      {checkingPhoto
                        ? 'Checking photo…'
                        : photo
                          ? 'Change photo'
                          : 'Choose photo'}
                    </span>
                  </div>
                  <p id="photo-save-context" className={styles.photoHint}>
                    {photo
                      ? 'Photo ready to save'
                      : 'Your photo is saved with your profile.'}
                  </p>
                </div>
              </section>
            )}
            back={({ flipped, toggle }) => (
              <section className={`${styles.photoSection} ${styles.photoSectionBack}`}>
                <div className={styles.photoDetails} style={{ width: '100%' }}>
                  <div className={styles.badgeTopRow}>
                    <h2>Podium All-Access ID</h2>
                    <FlipTriggerButton
                      flipped={flipped}
                      onToggle={toggle}
                      frontLabel="Pass ↻"
                      backLabel="Photo ↺"
                    />
                  </div>
                  <p style={{ color: '#e5b84b', fontWeight: 700 }}>
                    {name || 'Sunday Competitor'} · {email || 'Verified Account'}
                  </p>
                  <p className={styles.photoHint}>
                    Your display name and avatar appear on the 3D Season Podium and live Sunday leaderboards across all leagues.
                  </p>
                </div>
              </section>
            )}
          />
        </ScrollHeroStage>
        <section
          className={styles.fields}
          aria-labelledby="profile-details-heading"
        >
          <h2 id="profile-details-heading">
            <UserRound size={16} aria-hidden="true" />
            Account details
          </h2>
          <label className={styles.field}>
            Display name
            <input
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setSaved(false);
                setMessage('');
              }}
              minLength={2}
              maxLength={40}
              required
              autoComplete="name"
              disabled={disabled}
              aria-describedby="display-name-help"
            />
            <span id="display-name-help">
              Shown to your league · 2–40 characters
            </span>
          </label>
          <div className={styles.accountEmail}>
            <span>Email</span>
            <strong>{email || (loading ? 'Loading…' : '—')}</strong>
          </div>
        </section>
        {message && (
          <FeedbackState tone={saved ? 'info' : 'error'}>
            {saved && <Check size={16} aria-hidden="true" />} {message}
          </FeedbackState>
        )}
        <footer className={styles.actions}>
          <span>
            {loading
              ? 'Loading your profile…'
              : photo
                ? 'Unsaved photo'
                : 'Keep your league identity up to date.'}
          </span>
          <button type="submit" className={styles.save} disabled={disabled}>
            {busy ? 'Saving…' : 'Save profile'}
          </button>
        </footer>
      </form>
    </main>
  );
}
