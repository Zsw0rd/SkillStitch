import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { createClient } from "@/lib/supabase/server";
import { SpreadsheetPractice } from "./ui";

export default async function SpreadsheetPracticePage() {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect("/auth/login");

  return <AppShell><SpreadsheetPractice /></AppShell>;
}
