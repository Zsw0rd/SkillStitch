import { redirect } from "next/navigation";

export default function AIInsightsPage() {
  redirect("/progress?show=insights#learning-insights");
}
