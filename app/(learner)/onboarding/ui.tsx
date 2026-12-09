"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { createClient } from "@/lib/supabase/browser";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/toast/bus";
import { Input } from "@/components/ui/input";
import {
  Check,
  GraduationCap,
  Briefcase,
  ChevronRight,
  ChevronLeft,
  Sparkles,
} from "lucide-react";

import { CareerPicker, type AvailableSkill, type CareerChoice } from "@/components/careers/CareerPicker";
import { PERSONAL_GOAL_NAME } from "@/lib/careerCatalog";

type Role = { id: string; name: string; description: string | null };

export function OnboardingForm({ roles, skills }: { roles: Role[]; skills: AvailableSkill[] }) {
  const supabase = createClient();
  const router = useRouter();

  const [step, setStep] = useState(1);
  const totalSteps = 3;

  // Step 1
  const [userType, setUserType] = useState<"student" | "professional">(
    "student",
  );

  // Step 2: Student
  const [college, setCollege] = useState("");
  const [course, setCourse] = useState("");
  const [cgpa, setCgpa] = useState("");
  const [graduationYear, setGraduationYear] = useState("");
  const [educationLevel, setEducationLevel] = useState("");

  // Step 2: Professional
  const [company, setCompany] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [yearsExperience, setYearsExperience] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");

  // Step 3
  const [career, setCareer] = useState<CareerChoice>({roleId: "", goal: "", level: "foundation", focusIds: [], context: ""});
  const [futurePlans, setFuturePlans] = useState("");
  const [strengths, setStrengths] = useState("");
  const [weaknesses, setWeaknesses] = useState("");
  const [currentSkillsText, setCurrentSkillsText] = useState("");

  const [busy, setBusy] = useState(false);
  const [stepError, setStepError] = useState("");
  const saving = useRef(false);

  function fail(title: string, message: string) {
    setStepError(`${title}. ${message}`);
    toast(title, message);
  }

  function validateStep2(): boolean {
    if (yearsExperience && (!Number.isFinite(Number(yearsExperience)) || Number(yearsExperience) < 0 || Number(yearsExperience) > 80)) {
      fail("Check your experience", "Enter a number from 0 to 80, or leave it blank.");
      return false;
    }
    if (graduationYear && (!Number.isInteger(Number(graduationYear)) || Number(graduationYear) < 1900 || Number(graduationYear) > 2200)) {
      fail("Check your graduation year", "Enter a four-digit year, or leave it blank.");
      return false;
    }
    if (cgpa && (!Number.isFinite(Number(cgpa)) || Number(cgpa) < 0)) {
      fail("Check your academic result", "Enter a positive number, or leave it blank.");
      return false;
    }
    return true;
  }

  function validateStep3(): boolean {
    if (!roles.some(role => role.id === career.roleId)) {
      fail("Choose a career", "Choose a career profile or build a personal goal from focus skills.");
      return false;
    }
    if (roles.find(role => role.id === career.roleId)?.name === PERSONAL_GOAL_NAME && (!career.goal.trim() || !career.focusIds.length)) {
      fail("Complete your personal goal", "Give it a name and choose at least one focus skill.");
      return false;
    }
    return true;
  }

  function nextStep() {
    setStepError("");
    if (step === 2 && !validateStep2()) return;
    if (step < totalSteps) setStep(step + 1);
  }

  function prevStep() {
    setStepError("");
    if (step > 1) setStep(step - 1);
  }

  async function save() {
    setStepError("");
    if (saving.current || !validateStep3()) return;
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

      const profileUpdate: any = {
        user_type: userType,
        target_role_id: career.roleId,
        custom_target_role: career.goal.trim() || null,
        career_level: career.level,
        career_focus_skill_ids: career.focusIds,
        career_goal_context: career.context.trim(),
        future_plans: futurePlans,
        strengths,
        weaknesses,
        current_skills_text: currentSkillsText,
        onboarded: true,
      };

      if (userType === "student") {
        profileUpdate.previous_academics = {
          college: college || null,
          cgpa: cgpa ? Number(cgpa) : null,
        };
        profileUpdate.course = course;
        profileUpdate.education_level = educationLevel;
        profileUpdate.graduation_year = graduationYear
          ? Number(graduationYear)
          : null;
      } else {
        profileUpdate.company = company;
        profileUpdate.job_title = jobTitle;
        profileUpdate.years_experience = yearsExperience
          ? Number(yearsExperience)
          : null;
        profileUpdate.linkedin_url = linkedinUrl;
      }

      const { error } = await supabase
        .from("profiles")
        .update(profileUpdate)
        .eq("id", user.id);
      setBusy(false);
      if (error) return toast("Save failed", error.message);
      toast("Profile complete!", "Your personalized journey starts now.");
      router.replace("/dashboard");
    } catch {
      toast(
        "Save failed",
        "Check your connection and try again. Your details are still here.",
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const slideVariants = {
    enter: { opacity: 0 },
    center: { opacity: 1 },
    exit: { opacity: 0 },
  };

  const stepLabels = ["Your starting point", "Your background", "Your direction"];
  const stepHeading = step === 1
    ? "Where are you starting from?"
    : step === 2
      ? "A little about your background."
      : "What would you like to grow toward?";

  return (
    <div>
      <header className="mb-8">
        <p className="eyebrow mb-2">Before we begin</p>
        <h1 className="page-title">Make this space yours.</h1>
        <p className="page-description">
          A few details help us point you in the right direction.
        </p>
      </header>
      <section className="panel" aria-labelledby="onboarding-step-title">
        <div className="border-b border-line px-6 py-5 sm:px-8">
          <ol className="grid grid-cols-3 gap-3" aria-label="Setup progress">
            {stepLabels.map((label, i) => {
              const done = step > i + 1;
              const current = step === i + 1;
              return (
                <li
                  key={label}
                  aria-current={current ? "step" : undefined}
                  className="min-w-0"
                >
                  <span className={`block h-1 rounded-full ${done || current ? "bg-forest" : "bg-line"}`} aria-hidden="true" />
                  <span className={`mt-2 flex items-center gap-2 text-[13px] ${current ? "font-semibold text-ink" : done ? "font-medium text-forest" : "text-muted"}`}>
                    <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[11px] ${done ? "border-forest bg-forest text-white" : current ? "border-forest text-forest" : "border-line-strong"}`}>
                      {done ? <Check size={12} aria-hidden="true" /> : i + 1}
                    </span>
                    <span className="truncate">{label}</span>
                    {done && <span className="sr-only">(completed)</span>}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
        <div className="px-6 pb-6 pt-7 sm:px-8">
          <p className="text-[13px] text-muted">Step {step} of {totalSteps}</p>
          <h2 id="onboarding-step-title" className="mt-1 mb-6 font-display text-[32px] font-bold leading-tight">
            {stepHeading}
          </h2>
          <AnimatePresence mode="wait">
            {/* Step 1: Student or Professional */}
            {step === 1 && (
              <motion.div
                key="step1"
                variants={slideVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.15 }}
                className="space-y-5"
              >
                <p className="field-label text-base" id="user-type-label">I am a…</p>
                <div className="grid gap-3 sm:grid-cols-2" role="group" aria-labelledby="user-type-label">
                  {([
                    ["student", "Student", "Currently studying or recently graduated", GraduationCap],
                    ["professional", "Professional", "Working or transitioning careers", Briefcase],
                  ] as const).map(([value, title, text, Icon]) => {
                    const selected = userType === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setUserType(value)}
                        className={[
                          "flex min-h-24 items-start gap-4 rounded-xl border p-5 text-left transition duration-150",
                          selected ? "border-forest bg-sage-soft ring-1 ring-forest" : "border-line-strong bg-surface hover:border-forest/50",
                        ].join(" ")}
                      >
                        <Icon className="mt-0.5 h-6 w-6 text-forest" aria-hidden="true" />
                        <span className="flex-1">
                          <span className="block text-lg font-semibold">{title}</span>
                          <span className="mt-1 block text-sm text-muted">{text}</span>
                        </span>
                        <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border ${selected ? "border-forest bg-forest text-white" : "border-line-strong"}`} aria-hidden="true">
                          {selected && <Check size={14} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}

            {/* Step 2: Background */}
            {step === 2 && (
              <motion.div
                key="step2"
                variants={slideVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.15 }}
                className="space-y-5"
              >
                <p className="text-sm text-muted leading-6">Background details are optional. You can add them in your profile later; they do not award skill scores.</p>
                {userType === "student" ? (
                  <>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="field-college-university">
                          College / University (optional)
                        </Label>
                        <Input
                          id="field-college-university"
                          value={college}
                          onChange={(e) => setCollege(e.target.value)}
                          placeholder="e.g. Stanford University"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="field-course-major">
                          Course / Major (optional)
                        </Label>
                        <Input
                          id="field-course-major"
                          value={course}
                          onChange={(e) => setCourse(e.target.value)}
                          placeholder="e.g. B.Tech Computer Science"
                        />
                      </div>
                    </div>
                    <div className="grid sm:grid-cols-3 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="field-education-level">
                          Education Level (optional)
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
                        <Label htmlFor="field-cgpa-optional">
                          CGPA (optional)
                        </Label>
                        <Input
                          id="field-cgpa-optional"
                          value={cgpa}
                          onChange={(e) => setCgpa(e.target.value)}
                          placeholder="8.2"
                          type="number"
                          step="0.1"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="field-graduation-year">
                          Graduation Year (optional)
                        </Label>
                        <Input
                          id="field-graduation-year"
                          value={graduationYear}
                          onChange={(e) => setGraduationYear(e.target.value)}
                          placeholder="2026"
                          type="number"
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="field-company">Company (optional)</Label>
                        <Input
                          id="field-company"
                          value={company}
                          onChange={(e) => setCompany(e.target.value)}
                          placeholder="e.g. Google"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="field-job-title">Job Title (optional)</Label>
                        <Input
                          id="field-job-title"
                          value={jobTitle}
                          onChange={(e) => setJobTitle(e.target.value)}
                          placeholder="e.g. Software Engineer"
                        />
                      </div>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="field-years-of-experience">
                          Years of Experience (optional)
                        </Label>
                        <Input
                          id="field-years-of-experience"
                          value={yearsExperience}
                          onChange={(e) => setYearsExperience(e.target.value)}
                          placeholder="3"
                          type="number"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="field-linkedin-url-optional">
                          LinkedIn URL (optional)
                        </Label>
                        <Input
                          id="field-linkedin-url-optional"
                          value={linkedinUrl}
                          onChange={(e) => setLinkedinUrl(e.target.value)}
                          placeholder="https://linkedin.com/in/you"
                        />
                      </div>
                    </div>
                  </>
                )}
              </motion.div>
            )}

            {/* Step 3: Target Role & Skills */}
            {step === 3 && (
              <motion.div
                key="step3"
                variants={slideVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.15 }}
                className="space-y-5"
              >
                <CareerPicker roles={roles} skills={skills} value={career} onChange={setCareer} disabled={busy} />

                <details className="rounded-xl border border-line px-4 py-1"><summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold">Add learning context (optional)</summary><div className="space-y-5 mt-4">

                <div className="space-y-2">
                  <Label htmlFor="field-current-skills">Current Skills (optional)</Label>
                  <Textarea
                    id="field-current-skills"
                    value={currentSkillsText}
                    onChange={(e) => setCurrentSkillsText(e.target.value)}
                    placeholder="e.g. Excel, customer communication, bookkeeping, Python..."
                  />
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="field-strengths">Strengths (optional)</Label>
                    <Textarea
                      id="field-strengths"
                      value={strengths}
                      onChange={(e) => setStrengths(e.target.value)}
                      placeholder="e.g. clear communication, analysis, problem solving..."
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="field-weaknesses">Areas to improve (optional)</Label>
                    <Textarea
                      id="field-weaknesses"
                      value={weaknesses}
                      onChange={(e) => setWeaknesses(e.target.value)}
                      placeholder="e.g. presenting ideas, spreadsheet formulas, testing..."
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="field-future-plans-optional">
                    Future Plans (optional)
                  </Label>
                  <Textarea
                    id="field-future-plans-optional"
                    value={futurePlans}
                    onChange={(e) => setFuturePlans(e.target.value)}
                    placeholder="e.g. Move into customer success, lead projects, or build software..."
                  />
                </div>

                </div></details>

                <p className="flex items-start gap-3 text-sm leading-6 text-muted">
                  <Sparkles className="mt-0.5 h-4 w-4 text-moss" aria-hidden="true" />
                  <span>
                    <span className="font-semibold text-ink">What happens next? </span>
                    Your workspace will bring together assessments, skill
                    insights, and a learning roadmap for your selected role.
                    Start with a baseline assessment to measure your current
                    skills.
                  </span>
                </p>
              </motion.div>
            )}
          </AnimatePresence>

          {stepError && (
            <p className="callout mt-6" data-tone="danger" role="alert">{stepError}</p>
          )}

          {/* Navigation */}
          <div className="sticky bottom-0 -mx-6 mt-8 flex items-center justify-between gap-3 border-t border-line bg-surface/95 px-6 py-4 backdrop-blur sm:-mx-8 sm:px-8">
            {step > 1 ? (
              <Button variant="ghost" onClick={prevStep} disabled={busy}>
                <ChevronLeft className="w-4 h-4" aria-hidden="true" /> Back
              </Button>
            ) : (
              <div />
            )}
            {step < totalSteps ? (
              <Button onClick={nextStep}>
                {step === 2 ? "Continue to my direction" : "Next"} <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </Button>
            ) : (
              <Button disabled={busy} onClick={save}>
                {busy ? "Saving..." : "Finish setup"}
              </Button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
