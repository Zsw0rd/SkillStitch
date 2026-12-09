"use client";

import {
  ResponsiveContainer,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";

const FOREST = "#234D43";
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
  avgSkillData: { skill: string; avgScore: number }[];
  studentProgressData: { name: string; xp: number; level: number }[];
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
      <div className="mt-4 h-64 w-full">{children}</div>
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

export function MentorDashboardCharts({
  avgSkillData,
  studentProgressData,
}: Props) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChartPanel
        title="Skill overview"
        description="Average scores across students"
      >
        {avgSkillData.length > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <RadarChart data={avgSkillData} cx="50%" cy="50%" outerRadius="70%">
              <PolarGrid stroke={LINE} />
              <PolarAngleAxis
                dataKey="skill"
                tick={{ fill: MUTED, fontSize: 12 }}
              />
              <PolarRadiusAxis
                domain={[0, 100]}
                tick={{ fill: MUTED, fontSize: 11 }}
                axisLine={false}
              />
              <Radar
                name="Avg score"
                dataKey="avgScore"
                stroke={FOREST}
                strokeWidth={2}
                fill={SAGE}
                fillOpacity={0.35}
                dot={{ r: 3, fill: FOREST }}
              />
              <Tooltip contentStyle={tooltipStyle} />
            </RadarChart>
          </ResponsiveContainer>
        ) : (
          <ChartEmpty>No skill data yet</ChartEmpty>
        )}
      </ChartPanel>

      <ChartPanel title="Student XP" description="XP earned by each student">
        {studentProgressData.length > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={studentProgressData}
              layout="vertical"
              margin={{ top: 4, right: 8, left: 0, bottom: 0 }}
            >
              <CartesianGrid stroke={LINE} horizontal={false} />
              <XAxis
                type="number"
                tick={{ fill: MUTED, fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                dataKey="name"
                type="category"
                tick={{ fill: MUTED, fontSize: 12 }}
                width={90}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "#EFEAE3" }} />
              <Bar
                dataKey="xp"
                fill={SAGE}
                stroke={FOREST}
                strokeWidth={1}
                radius={[0, 4, 4, 0]}
                name="XP"
                barSize={20}
              />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <ChartEmpty>No students yet</ChartEmpty>
        )}
      </ChartPanel>
    </div>
  );
}
