export default function Loading() {
  return (
    <main className="page" aria-busy="true">
      <h1>Loading your league…</h1>
      <div className="summary-grid" style={{ marginTop: 30 }}>
        {[1, 2, 3].map((i) => (
          <div
            key={i}
            className="summary-card"
            style={{ height: 160, opacity: 0.5 }}
          />
        ))}
      </div>
    </main>
  );
}
