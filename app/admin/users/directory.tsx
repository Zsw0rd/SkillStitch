"use client";
import { useMemo, useState } from "react";
import { Search, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";

type Learner = {
  id: string;
  name: string;
  email: string;
  course: string;
  active: boolean;
  xp: number;
  level: number;
  streak: number;
  score: number | null;
};
export function LearnerDirectory({ learners }: { learners: Learner[] }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("name");
  const visible = useMemo(
    () =>
      learners
        .filter(
          (p) =>
            `${p.name} ${p.email} ${p.course}`
              .toLowerCase()
              .includes(search.toLowerCase()) &&
            (status === "all" || p.active === (status === "active")),
        )
        .sort((a, b) =>
          sort === "xp"
            ? b.xp - a.xp
            : sort === "score"
              ? (b.score ?? -1) - (a.score ?? -1)
              : a.name.localeCompare(b.name),
        ),
    [learners, search, status, sort],
  );
  const selectClass =
    "min-h-11 rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink outline-none focus:border-forest focus-visible:ring-2 focus-visible:ring-forest/20";
  const readyCount = learners.filter((l) => l.active).length;
  return (
    <div className="mx-auto max-w-6xl">
      <header className="page-header">
        <div>
          <h1 className="page-title">Learner directory</h1>
          <p className="page-description">
            Find a learner, understand their momentum, and see where they
            stand.
          </p>
        </div>
      </header>
      <section
        aria-label="Directory summary"
        className="panel grid grid-cols-3 divide-x divide-line"
      >
        {[
          { title: "Learners", value: learners.length },
          { title: "Ready to learn", value: readyCount },
          { title: "Getting started", value: learners.length - readyCount },
        ].map((s) => (
          <div className="stat p-4 sm:p-5" key={s.title}>
            <span className="stat-label">{s.title}</span>
            <span className="stat-value !text-3xl">{s.value}</span>
          </div>
        ))}
      </section>
      <section className="panel mt-6 overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
          <div className="relative min-w-[200px] flex-1">
            <Search
              size={16}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-3.5 text-muted"
            />
            <input
              aria-label="Search learners"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Find a name, email, or course…"
              className="min-h-11 w-full rounded-lg border border-line-strong bg-surface py-2 pl-9 pr-3 text-sm outline-none focus:border-forest focus-visible:ring-2 focus-visible:ring-forest/20"
            />
          </div>
          <select
            aria-label="Filter learners by status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className={selectClass}
          >
            <option value="all">All profiles</option>
            <option value="active">Ready to learn</option>
            <option value="new">Getting started</option>
          </select>
          <select
            aria-label="Sort learners"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className={selectClass}
          >
            <option value="name">Name A–Z</option>
            <option value="xp">Most experience</option>
            <option value="score">Highest score</option>
          </select>
          <p className="text-[13px] text-muted" role="status">
            Showing {visible.length} of {learners.length} learners
          </p>
        </div>
        {visible.length > 0 && (
          <div className="max-h-[70vh] overflow-auto">
            <table className="data-table min-w-[720px]">
              <thead>
                <tr>
                  <th scope="col">Learner</th>
                  <th scope="col">Profile status</th>
                  <th scope="col">Assessed average</th>
                  <th scope="col">Level</th>
                  <th scope="col" className="text-right">
                    Experience
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="avatar" aria-hidden="true">
                          {p.name
                            .split(" ")
                            .slice(0, 2)
                            .map((n) => n[0])
                            .join("")}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-ink">
                            {p.name}
                          </p>
                          <p className="truncate text-xs text-muted">
                            {p.email}
                          </p>
                          <p className="truncate text-xs text-muted">
                            {p.course || "Background not added"}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td>
                      <Badge tone={p.active ? "good" : "warn"}>
                        {p.active ? "Ready to learn" : "Getting started"}
                      </Badge>
                    </td>
                    <td>
                      <span className="text-sm font-semibold">
                        {p.score === null ? "Not assessed" : `${p.score}%`}
                      </span>
                      <div className="mt-1.5 max-w-[110px]">
                        <Progress value={p.score || 0} />
                      </div>
                    </td>
                    <td className="text-sm font-semibold">{p.level}</td>
                    <td className="text-right text-sm font-semibold">
                      {p.xp.toLocaleString()}
                      <span className="ml-1 text-xs font-normal text-muted">
                        XP
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!visible.length && (
          <div className="empty-state">
            <Users
              size={28}
              className="text-forest"
              strokeWidth={1.4}
              aria-hidden="true"
            />
            <h3>
              {learners.length
                ? "No learners match"
                : "No learners yet"}
            </h3>
            <p>
              {learners.length
                ? "Try another name or reset the filters."
                : "Registered learners will appear here."}
            </p>
            {learners.length > 0 && (
              <button
                className="section-link mt-4 min-h-11"
                onClick={() => {
                  setSearch("");
                  setStatus("all");
                }}
              >
                Reset search & filters
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
