import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { SubscriptionUpgrade } from "@/components/SubscriptionUpgrade";
import { createClient } from "@/lib/supabase/server";
import { getProFeatureAccess } from "@/lib/subscriptionEntitlements";
import { SpreadsheetPractice } from "./ui";

export default async function SpreadsheetPracticePage() {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect("/auth/login");
  const access = await getProFeatureAccess(client, user);
  if (access !== "available") return <AppShell>
    <SubscriptionUpgrade feature="Spreadsheet practice" description="Check spreadsheet formulas on practice datasets and save your checked results with Pro." unavailable={access === "unavailable"} />
  </AppShell>;

  return <AppShell><SpreadsheetPractice /></AppShell>;
}
