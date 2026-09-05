'use client';
export default function ErrorPage({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <main className="page">
      <h1>We dropped the ball.</h1>
      <p className="heading-sub">
        Your saved lineup is safe. Try loading the page again.
      </p>
      <button className="btn primary" style={{ marginTop: 24 }} onClick={reset}>
        Try again
      </button>
    </main>
  );
}
