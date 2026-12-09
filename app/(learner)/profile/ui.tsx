"use client";

import { useState, useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import { createClient } from "@/lib/supabase/browser";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/toast/bus";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { LogOut, Pencil, Copy } from "lucide-react";


import { CareerPicker, type AvailableSkill, type CareerChoice } from "@/components/careers/CareerPicker";
import { PERSONAL_GOAL_NAME } from "@/lib/careerCatalog";



const ProfileCharts = dynamic(() => import("./charts").then(module => module.ProfileCharts), {ssr:false, loading:() => <div role="status" style={{minHeight:260}}><div className="skeleton h-64 w-full" /><span className="sr-only">Loading your learning charts…</span></div>});

interface Props {
  initial: any;
  roles: { id: string; name: string }[];
  skills: AvailableSkill[];
  userId: string;
  roleSkills: any[];
  userScores: any[];
  stats: any;
  attemptHistory: any[];
}

export function ProfileEditor({
  initial,
  roles,
  skills,
  userId,
  roleSkills,
  userScores,
  stats,
  attemptHistory,
}: Props) {
  const supabase = createClient();
  const router = useRouter();
  const [editMode, setEditMode] = useState(false);

  const isStudent = initial.user_type === "student" || !initial.user_type;
  const roleName =
    initial.custom_target_role ||
    initial.roles?.name ||
    "Choose a learning track";

  const initialCareer: CareerChoice = {roleId: initial.target_role_id || "", goal: initial.custom_target_role || "", level: initial.career_level === "intermediate" ? "intermediate" : "foundation", focusIds: initial.career_focus_skill_ids || [], context: initial.career_goal_context || ""};
  const [career, setCareer] = useState<CareerChoice>(initialCareer);

  const [fullName, setFullName] = useState(initial.full_name || "");
  const [phone, setPhone] = useState(initial.phone || "");
  const [course, setCourse] = useState(initial.course || "");
  const [futurePlans, setFuturePlans] = useState(initial.future_plans || "");
  const [strengths, setStrengths] = useState(initial.strengths || "");
  const [weaknesses, setWeaknesses] = useState(initial.weaknesses || "");
  const [currentSkillsText, setCurrentSkillsText] = useState(
    initial.current_skills_text || "",
  );
  const [college, setCollege] = useState(
    initial.previous_academics?.college || "",
  );
  const [cgpa, setCgpa] = useState(
    initial.previous_academics?.cgpa?.toString() || "",
  );
  const [educationLevel, setEducationLevel] = useState(
    initial.education_level || "",
  );
  const [graduationYear, setGraduationYear] = useState(
    initial.graduation_year?.toString() || "",
  );
  const [company, setCompany] = useState(initial.company || "");
  const [jobTitle, setJobTitle] = useState(initial.job_title || "");
  const [yearsExperience, setYearsExperience] = useState(
    initial.years_experience?.toString() || "",
  );
  const [linkedinUrl, setLinkedinUrl] = useState(initial.linkedin_url || "");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  function toggleEdit() {
    if (editMode) {
      setFullName(initial.full_name || "");
      setPhone(initial.phone || "");
      setCourse(initial.course || "");
      setFuturePlans(initial.future_plans || "");
      setStrengths(initial.strengths || "");
      setWeaknesses(initial.weaknesses || "");
      setCurrentSkillsText(initial.current_skills_text || "");
      setCollege(initial.previous_academics?.college || "");
      setCgpa(initial.previous_academics?.cgpa?.toString() || "");
      setEducationLevel(initial.education_level || "");
      setGraduationYear(initial.graduation_year?.toString() || "");
      setCompany(initial.company || "");
      setJobTitle(initial.job_title || "");
      setYearsExperience(initial.years_experience?.toString() || "");
      setLinkedinUrl(initial.linkedin_url || "");
      setCareer(initialCareer);
    }
    setEditMode(!editMode);
  }

  // Radar data
  const radarData = useMemo(() => {
    const scoreMap = new Map<string, number>();
    userScores.forEach((s: any) =>
      scoreMap.set(s.skill_id, Number(s.score ?? 0)),
    );
    return roleSkills.map((rs: any) => ({
      skill: rs.skills?.name ?? "?",
      you: scoreMap.get(rs.skill_id) ?? null,
      benchmark: rs.target ?? 75,
    }));
  }, [roleSkills, userScores]);

  // Trend data
  const trendData = useMemo(() => {
    if (!attemptHistory.length) return null;
    const skillNames = new Set<string>();
    const rows: any[] = [];
    attemptHistory.forEach((attempt: any) => {
      const row: any = { date: attempt.attempt_date };
      (attempt.attempt_skill_scores || []).forEach((ss: any) => {
        const name = ss.skills?.name || "Unknown";
        skillNames.add(name);
        row[name] = ss.score;
      });
      rows.push(row);
    });
    return { rows, skillNames: Array.from(skillNames) };
  }, [attemptHistory]);

  async function save() {
    if (saving.current) return;
    if (!roles.some((role) => role.id === career.roleId)) {
      return toast(
        "Choose a learning track",
        "Select the foundation for your assessments and learning resources.",
      );
    }
    if (roles.find(role => role.id === career.roleId)?.name === PERSONAL_GOAL_NAME && (!career.goal.trim() || !career.focusIds.length)) return toast("Complete your personal goal", "Name your goal and choose at least one focus skill.");
    saving.current = true;
    setBusy(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setBusy(false);
        return toast("Not logged in", "Please login again.");
      }

      const update: any = {
        full_name: fullName,
        phone,
        course,
        future_plans: futurePlans,
        strengths,
        weaknesses,
        current_skills_text: currentSkillsText,
        target_role_id: career.roleId,
        custom_target_role: career.goal.trim() || null,
        career_level: career.level,
        career_focus_skill_ids: career.focusIds,
        career_goal_context: career.context.trim(),
      };

      if (isStudent) {
        update.previous_academics = {
          college,
          cgpa: cgpa ? Number(cgpa) : null,
        };
        update.education_level = educationLevel;
        update.graduation_year = graduationYear ? Number(graduationYear) : null;
      } else {
        update.company = company;
        update.job_title = jobTitle;
        update.years_experience = yearsExperience
          ? Number(yearsExperience)
          : null;
        update.linkedin_url = linkedinUrl;
      }

      const { error } = await supabase
        .from("profiles")
        .update(update)
        .eq("id", user.id);
      setBusy(false);
      if (error) return toast("Save failed", error.message);
      toast("Saved", "Profile updated.");
      setEditMode(false);
      router.refresh();
    } catch {
      toast(
        "Save failed",
        "Check your connection and try again. Your edits are still here.",
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function logout() {
    const { error } = await supabase.auth.signOut();
    if (error) return toast("Logout failed", error.message);
    window.location.href = "/";
  }

  function copyUUID() {
    navigator.clipboard.writeText(userId);
    toast("Copied", "User ID copied to clipboard");
  }

  return (
    <div className="space-y-12">
      {/* ═══════════ Overview Section ═══════════ */}
      <section aria-labelledby="profile-name">
        <div className="flex items-start gap-4">
          <div className="grid h-14 w-14 shrink-0 place-items-center rounded-xl border border-line bg-sage-soft font-display font-bold text-3xl text-forest" aria-hidden="true">
            {(fullName || "?")[0].toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <h2 id="profile-name" className="font-display text-[32px] font-bold leading-tight">
              {fullName || "Learner"}
            </h2>
            <div className="mt-1 text-sm text-muted">
              {roleName} · {course || "N/A"}
            </div>
            {initial.custom_target_role && initial.roles?.name && (
              <p className="mt-1 text-[13px] text-muted">
                Learning track: {initial.roles.name}
              </p>
            )}
            <div className="mt-2 flex items-center gap-1">
              <code className="max-w-[200px] truncate rounded-lg bg-paper-soft px-2 py-1 font-mono text-xs text-muted sm:max-w-none">
                {userId}
              </code>
              <button
                onClick={copyUUID}
                className="grid h-11 w-11 place-items-center rounded-lg text-muted transition hover:bg-paper-soft hover:text-ink"
                title="Copy UUID"
                aria-label="Copy user ID"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
          <Badge tone={isStudent ? "good" : "warn"}>
            {isStudent ? "Student" : "Professional"}
          </Badge>
        </div>

        {stats && (
          <div className="mt-8 grid grid-cols-3 gap-6 border-t border-line pt-6">
            <div className="stat"><span className="stat-value">{stats.level}</span><span className="stat-label">Level</span></div>
            <div className="stat"><span className="stat-value">{stats.xp}</span><span className="stat-label">XP</span></div>
            <div className="stat"><span className="stat-value">{stats.streak} days</span><span className="stat-label">Streak</span></div>
          </div>
        )}
      </section>

      {radarData.length > 0 && <ProfileCharts radarData={radarData} trendData={trendData} />}

      {/* ═══════════ Skill Scores List ═══════════ */}
      {userScores.length > 0 && (
        <section aria-labelledby="skill-scores-title">
          <h2 id="skill-scores-title" className="section-title border-b border-line pb-3">Skill scores</h2>
          <div className="divided">
            {userScores.map((s: any) => (
              <div key={s.skill_id} className="flex items-center gap-4 py-3">
                <div className="w-36 truncate text-sm sm:w-48">
                  {s.skills?.name}
                </div>
                <Progress value={s.score} className="flex-1" />
                <div className="w-12 text-right text-sm font-medium tabular-nums">
                  {s.score}%
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ═══════════ Profile details Section ═══════════ */}
      <section aria-labelledby="profile-details-title">
        <div className="flex items-center justify-between gap-3 border-b border-line pb-3">
          <h2 id="profile-details-title" className="section-title flex items-center gap-2">
            <Pencil className="h-4 w-4 text-muted" aria-hidden="true" />
            Profile details
          </h2>
          <Button
            variant="soft"
            onClick={toggleEdit}
            disabled={busy}
          >
            {editMode ? "Cancel" : "Edit"}
          </Button>
        </div>
        <div className="pt-6">
          {!editMode ? (
            <dl className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
              {[
                {
                  label: isStudent ? "Education" : "Current role",
                  value: isStudent
                    ? [course, college].filter(Boolean).join(" · ")
                    : [jobTitle, company].filter(Boolean).join(" · "),
                },
                { label: "Current skills", value: currentSkillsText },
                { label: "Strengths", value: strengths },
                { label: "Growth areas", value: weaknesses },
                { label: "Looking ahead", value: futurePlans },
              ].map((item) => (
                <div key={item.label}>
                  <dt className="eyebrow">{item.label}</dt>
                  <dd className="mt-1.5 whitespace-pre-wrap text-sm leading-6 text-muted">
                    {item.value || "Add this to make your profile more useful."}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <fieldset disabled={busy} className="space-y-5 disabled:opacity-70">
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="field-full-name">Full name</Label>
                  <Input
                    id="field-full-name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="field-phone">Phone</Label>
                  <Input
                    id="field-phone"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
              </div>

              {isStudent && (
                <>
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="field-college">College</Label>
                      <Input
                        id="field-college"
                        value={college}
                        onChange={(e) => setCollege(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="field-course">Course</Label>
                      <Input
                        id="field-course"
                        value={course}
                        onChange={(e) => setCourse(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-3 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="field-education-level">
                        Education Level
                      </Label>
                      <select
                        id="field-education-level"
                        value={educationLevel}
                        onChange={(e) => setEducationLevel(e.target.value)}
                        className="min-h-11 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink outline-none focus:border-forest focus-visible:ring-2 focus-visible:ring-forest/30"
                        style={{ colorScheme: "light" }}
                      >
                        <option value="">Select</option>
                        <option value="high_school">High School</option>
                        <option value="undergraduate">Undergraduate</option>
                        <option value="postgraduate">Postgraduate</option>
                        <option value="phd">PhD</option>
                      </select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="field-cgpa">CGPA</Label>
                      <Input
                        id="field-cgpa"
                        value={cgpa}
                        onChange={(e) => setCgpa(e.target.value)}
                        type="number"
                        step="0.1"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="field-graduation-year">
                        Graduation Year
                      </Label>
                      <Input
                        id="field-graduation-year"
                        value={graduationYear}
                        onChange={(e) => setGraduationYear(e.target.value)}
                        type="number"
                      />
                    </div>
                  </div>
                </>
              )}

              {!isStudent && (
                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="field-company">Company</Label>
                    <Input
                      id="field-company"
                      value={company}
                      onChange={(e) => setCompany(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="field-job-title">Job Title</Label>
                    <Input
                      id="field-job-title"
                      value={jobTitle}
                      onChange={(e) => setJobTitle(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="field-years-of-experience">
                      Years of Experience
                    </Label>
                    <Input
                      id="field-years-of-experience"
                      value={yearsExperience}
                      onChange={(e) => setYearsExperience(e.target.value)}
                      type="number"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="field-linkedin-url">LinkedIn URL</Label>
                    <Input
                      id="field-linkedin-url"
                      value={linkedinUrl}
                      onChange={(e) => setLinkedinUrl(e.target.value)}
                      placeholder="https://linkedin.com/in/you"
                    />
                  </div>
                </div>
              )}

              <CareerPicker roles={roles} skills={skills} value={career} onChange={setCareer} disabled={busy} />
              <div className="space-y-2">
                <Label htmlFor="field-current-skills">Current Skills</Label>
                <Textarea
                  id="field-current-skills"
                  value={currentSkillsText}
                  onChange={(e) => setCurrentSkillsText(e.target.value)}
                  placeholder="e.g. Excel, communication, recruitment, Python..."
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="field-strengths">Strengths</Label>
                  <Textarea
                    id="field-strengths"
                    value={strengths}
                    onChange={(e) => setStrengths(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="field-weaknesses">Weaknesses</Label>
                  <Textarea
                    id="field-weaknesses"
                    value={weaknesses}
                    onChange={(e) => setWeaknesses(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="field-future-plans">Future plans</Label>
                <Textarea
                  id="field-future-plans"
                  value={futurePlans}
                  onChange={(e) => setFuturePlans(e.target.value)}
                />
              </div>

              {editMode && (
                <Button disabled={busy} onClick={save} size="lg">
                  {busy ? "Saving..." : "Save changes"}
                </Button>
              )}
            </fieldset>
          )}
        </div>
      </section>

      {/* ═══════════ Logout ═══════════ */}
      <section className="border-t border-line pt-6">
        <Button variant="secondary" onClick={logout} className="gap-2">
          <LogOut className="h-4 w-4" aria-hidden="true" /> Logout
        </Button>
      </section>
    </div>
  );
}
