"use client";
export default function StorageChoice({ value, onChange, name = "storage" }) {
  return (
    <div className="choice" role="radiogroup">
      <label>
        <input type="radio" name={name} value="local" checked={value === "local"} onChange={() => onChange("local")} />
        <span><b>On this device</b>Documents stay in this browser and are never uploaded. They are only available on this device.</span>
      </label>
      <label>
        <input type="radio" name={name} value="server" checked={value === "server"} onChange={() => onChange("server")} />
        <span><b>On the server</b>Documents and their original files are stored securely, private to your account, and available from any device.</span>
      </label>
    </div>
  );
}
