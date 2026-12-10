export default function AuthShell({ children }) {
  return (
    <main className="auth-wrap">
      <div className="auth-brand">
        <h1>Knowledge Health Check</h1>
        <p>Find contradictions, out-of-date content, duplicates and gaps in your documents before an AI assistant repeats them.</p>
      </div>
      {children}
    </main>
  );
}
