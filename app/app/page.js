import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { supabaseConfigured } from "@/lib/supabase/env";
import AccountBar from "@/components/AccountBar";
import KnowledgeApp from "@/components/KnowledgeApp";
import AuthShell from "@/components/AuthShell";
import ConfigNotice from "@/components/ConfigNotice";

export const dynamic = "force-dynamic";

export default async function AppPage() {
  if (!supabaseConfigured) return <AuthShell><ConfigNotice /></AuthShell>;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/app");
  const mode = user.user_metadata?.storage_mode === "server" ? "server" : "local";
  return (
    <div>
      <AccountBar email={user.email} mode={mode} />
      <KnowledgeApp userId={user.id} mode={mode} />
    </div>
  );
}
