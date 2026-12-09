"use client";

import {
  ResponsiveContainer,
  LineChart,
  Line,
  Legend,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  BarChart,
  Bar,
} from "recharts";

const FOREST = "#234D43";
const MOSS = "#397065";
const SAGE = "#A8C0B5";
const MUTED = "#5F6863";
const LINE = "#E3DED6";

const tooltipStyle = {
  background: "#FDFBF8",
  border: `1px solid ${LINE}`,
  borderRadius: 10,
  fontSize: 13,
  padding: "8px 12px",
};

interface Props {
  userGrowthData: { date: string; users: number; newUsers: number }[];
  levelDistribution: { level: string; count: number }[];
}

function ChartPanel({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="panel p-5">
      <h2 className="section-title">{title}</h2>
      <p className="text-[13px] text-muted">{description}</p>
      <div className="mt-4 h-60 w-full">{children}</div>
    </section>
  );
}

function ChartEmpty({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center rounded-xl bg-paper-soft text-sm text-muted">
      {children}
    </div>
  );
}

export function AdminDashboardCharts({
  userGrowthData,
  levelDistribution,
}: Props) {
  return (
    <div className="mt-6 grid gap-4 lg:grid-cols-2">
      <ChartPanel
        title="User growth"
        description="Cumulative registrations and new sign-ups per day"
      >
        {userGrowthData.length > 1 ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={userGrowthData}
              margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
            >
              <CartesianGrid stroke={LINE} vertical={false} />
              <XAxis
                dataKey="date"
                tick={{ fill: MUTED, fontSize: 12 }}
                axisLine={{ stroke: LINE }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: MUTED, fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
              />
              <Tooltip
                contentStyle={tooltipStyle}
                labelStyle={{ color: MUTED, marginBottom: 4 }}
              />
              <Legend
                iconType="plainline"
                wrapperStyle={{ fontSize: 12, color: MUTED }}
              />
              <Line
                type="monotone"
                dataKey="users"
                stroke={FOREST}
                strokeWidth={2}
                name="Total"
                dot={false}
              />
              <Line
                type="monotone"
                dataKey="newUsers"
                stroke={MOSS}
                strokeWidth={1.5}
                name="New"
                dot={false}
                strokeDasharray="4 3"
              />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <ChartEmpty>
            {userGrowthData.length === 1
              ? "Need 2+ data points"
              : "No users yet"}
          </ChartEmpty>
        )}
      </ChartPanel>

      <ChartPanel
        title="Level distribution"
        description="Learners by level range"
      >
        {levelDistribution.some((d) => d.count > 0) ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={levelDistribution}
              margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
            >
              <CartesianGrid stroke={LINE} vertical={false} />
              <XAxis
                dataKey="level"
                tick={{ fill: MUTED, fontSize: 12 }}
                axisLine={{ stroke: LINE }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: MUTED, fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
              />
              <Tooltip
                contentStyle={tooltipStyle}
                cursor={{ fill: "#EFEAE3" }}
              />
              <Bar
                dataKey="count"
                fill={SAGE}
                stroke={FOREST}
                strokeWidth={1}
                radius={[4, 4, 0, 0]}
                name="Learners"
                barSize={36}
              />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <ChartEmpty>No data yet</ChartEmpty>
        )}
      </ChartPanel>
    </div>
  );
}
