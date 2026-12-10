import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AccountBar from "@/components/AccountBar";
import SettingsForm from "@/components/SettingsForm";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/settings");
  const mode = user.user_metadata?.storage_mode === "server" ? "server" : "local";
  return (
    <div>
      <AccountBar email={user.email} mode={mode} here="settings" />
      <SettingsForm userId={user.id} email={user.email} mode={mode} />
    </div>
  );
}
