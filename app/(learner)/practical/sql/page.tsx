import { redirect } from "next/navigation";
import { SubscriptionUpgrade } from "@/components/SubscriptionUpgrade";
import { getLearnerSession } from "@/lib/supabase/learner";
import { getProFeatureAccess } from "@/lib/subscriptionEntitlements";
import { SqlPractice } from "./ui";

export default async function SqlPracticePage() {
  const { client, user } = await getLearnerSession();
  if (!user) redirect("/auth/login");
  const access = await getProFeatureAccess(client, user);
  if (access !== "available") return (
    <SubscriptionUpgrade feature="SQL sandbox" description="Run SQL queries on practice datasets and save your checked results with StitchUp." unavailable={access === "unavailable"} />
  );
  return <SqlPractice />;
}
