"use client";
import {
  ResponsiveContainer,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
  Tooltip,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Legend,
} from "recharts";
// Design-system tokens (forest, sky, moss, sage, ink, muted) as literal values for SVG.
const LINE_COLORS = ["#234D43", "#2F5A73", "#397065", "#A8C0B5", "#202723", "#5F6863"];
const TOOLTIP_STYLE = { background: "#FDFBF8", border: "1px solid #E3DED6", borderRadius: 10, fontSize: 13, padding: "8px 12px" };
export function ProfileCharts({radarData,trendData}: {radarData:{skill:string;you:number|null;benchmark:number}[];trendData:{rows:Record<string,any>[];skillNames:string[]}|null}) {
  return (
        <div className="grid gap-x-12 gap-y-8 lg:grid-cols-2">
          <section aria-labelledby="skill-radar-title">
            <h2 id="skill-radar-title" className="section-title">Skill radar</h2>
            <div className="mt-3">
              <div style={{ height: 260 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart
                    data={radarData}
                    cx="50%"
                    cy="50%"
                    outerRadius="65%"
                  >
                    <PolarGrid stroke="#E3DED6" />
                    <PolarAngleAxis
                      dataKey="skill"
                      tick={{ fill: "#5F6863", fontSize: 12 }}
                    />
                    <PolarRadiusAxis
                      domain={[0, 100]}
                      tick={{ fill: "#5F6863", fontSize: 11 }}
                      axisLine={false}
                    />
                    <Radar
                      name="You"
                      dataKey="you"
                      stroke="#234D43"
                      strokeWidth={2}
                      fill="#234D43"
                      fillOpacity={0.15}
                      dot={{ r: 3, fill: "#234D43" }}
                    />
                    <Radar
                      name="Learning target"
                      dataKey="benchmark"
                      stroke="#2F5A73"
                      strokeWidth={1.5}
                      fill="#2F5A73"
                      fillOpacity={0.06}
                      dot={false}
                    />
                    <Tooltip
                      contentStyle={TOOLTIP_STYLE}
                    />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>

          {trendData && trendData.rows.length > 0 ? (
            <section aria-labelledby="score-trends-title">
              <h2 id="score-trends-title" className="section-title">Score trends</h2>
              <div className="mt-3">
                <div style={{ height: 260 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={trendData.rows}
                      margin={{ top: 8, right: 8, left: -20, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E3DED6" />
                      <XAxis
                        dataKey="date"
                        tick={{ fill: "#5F6863", fontSize: 12 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        domain={[0, 100]}
                        tick={{ fill: "#5F6863", fontSize: 12 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={TOOLTIP_STYLE}
                      />
                      <Legend iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                      {trendData.skillNames.map((name: string, i: number) => (
                        <Line
                          key={name}
                          type="monotone"
                          dataKey={name}
                          stroke={LINE_COLORS[i % LINE_COLORS.length]}
                          strokeWidth={2}
                          dot={{ r: 2 }}
                          connectNulls
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </section>
          ) : (
            <section aria-labelledby="score-trends-title">
              <h2 id="score-trends-title" className="section-title">Score trends</h2>
              <p className="mt-3 flex items-center justify-center rounded-xl bg-paper-soft text-sm text-muted" style={{ height: 260 }}>
                Take daily tests to see score trends
              </p>
            </section>
          )}
        </div>
  );
}
