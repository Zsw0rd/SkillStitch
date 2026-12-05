import Link from "next/link";

export function SubscriptionUpgrade({ feature, description, unavailable }: {
  feature?: string;
  description?: string;
  unavailable?: boolean;
}) {
  return <section className="panel mx-auto max-w-3xl space-y-3 p-5 sm:p-6">
    <h2 className="text-lg font-semibold">{feature || "SkillStitch Pro"}</h2>
    {unavailable ? <p className="text-sm text-muted" role="status">Could not check your plan. Please try again shortly.</p> : <>
      {description && <p className="text-sm text-muted">{description}</p>}
      <Link href="/pricing" className="primary-link">Explore Pro plans</Link>
    </>}
  </section>;
}
