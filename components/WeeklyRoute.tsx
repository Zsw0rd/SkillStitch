import Link from "next/link";
import { ArrowRight, ArrowUpRight, Route } from "lucide-react";
import type { WeeklyAction } from "@/lib/learningPlan";

export function WeeklyRoute({ actions }: { actions: WeeklyAction[] }) {
  const [next, ...rest] = actions;
  return (
    <section className="panel overflow-hidden" aria-labelledby="weekly-route-title">
      <div className="flex items-center gap-2.5 border-b border-line px-6 py-4 sm:px-8">
        <Route size={18} className="text-moss" aria-hidden="true" />
        <h2 id="weekly-route-title" className="section-title">This week’s route</h2>
      </div>
      {next && (
        <div className="grid gap-5 bg-sage-soft/60 px-6 py-7 sm:px-8 md:grid-cols-[1fr_auto] md:items-center">
          <div className="min-w-0">
            <p className="eyebrow">Do this next</p>
            <h3 className="mt-1 font-display text-[28px] font-bold leading-tight text-ink">{next.title}</h3>
            <p className="mt-2 max-w-prose text-[15px] leading-7 text-muted [overflow-wrap:anywhere]">{next.description}</p>
          </div>
          <Link href={next.href} className="primary-link w-full md:w-auto">
            {next.action}
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      )}
      {rest.length > 0 && (
        <ol className={`divided grid ${rest.length > 1 ? "md:grid-cols-2" : ""}`}>
          {rest.map((item, index) => (
            <li
              key={item.key}
              className={`flex min-w-0 flex-col gap-1 px-6 py-5 sm:px-8 ${index > 0 ? "md:border-l md:border-t-0 md:border-line" : ""}`}
            >
              <h3 className="text-[15px] font-semibold leading-6">{item.title}</h3>
              <p className="text-sm leading-6 text-muted [overflow-wrap:anywhere]">{item.description}</p>
              <Link href={item.href} className="section-link mt-2 min-h-11 self-start">
                {item.action}
                <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
