import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Opens a stored original file: checks the signed-in user owns it, then redirects to a short-lived link.
export async function GET(request, { params }) {
  const { path } = await params;
  const id = (path || []).join("/");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !id.startsWith(`${user.id}/`)) return new NextResponse("Not found", { status: 404 });
  const { data, error } = await supabase.storage.from("originals").createSignedUrl(id, 60);
  if (error || !data?.signedUrl) return new NextResponse("Not found", { status: 404 });
  return NextResponse.redirect(data.signedUrl);
}
