import Link from "next/link";
import { ArrowUpRight, Route } from "lucide-react";
import type { WeeklyAction } from "@/lib/learningPlan";

export function WeeklyRoute({ actions }: { actions: WeeklyAction[] }) {
  return (
    <section className="weekly-route" aria-labelledby="weekly-route-title">
      <div className="weekly-route-heading">
        <h2 id="weekly-route-title"><Route size={20} /> This week’s route</h2>
      </div>
      <ol className="weekly-route-grid">
        {actions.map((item) => (
          <li key={item.key}>
            <h3>{item.title}</h3>
            <p>{item.description}</p>
            <Link href={item.href}>{item.action}<ArrowUpRight size={15} /></Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
