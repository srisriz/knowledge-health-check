export default function AccountBar({ email, mode, here }) {
  return (
    <div className="acct">
      <div className="who">
        <span>Signed in as <b>{email}</b></span>
        <span className="chip s-plain">{mode === "server" ? "Documents on the server" : "Documents on this device"}</span>
      </div>
      <nav aria-label="Account">
        {here === "settings" ? <a href="/app">Back to the app</a> : <a href="/settings">Settings</a>}
        <form action="/auth/signout" method="post"><button type="submit">Sign out</button></form>
      </nav>
    </div>
  );
}
