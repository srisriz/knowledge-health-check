export default function ConfigNotice() {
  return <p className="errbox">This deployment can't reach its database yet. In Vercel, check that NEXT_PUBLIC_SUPABASE_URL is exactly your Supabase Project URL (like https://abcd.supabase.co, with no quotes or spaces) and that the publishable key is set, then redeploy.</p>;
}
