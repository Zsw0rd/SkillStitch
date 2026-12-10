"use client";

import "./atlas.css";
import "./route-tools.css";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/browser";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SkillMasteryDetail } from "@/components/learning/SkillMasteryDetail";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/components/ui/cn";
import { toast } from "@/components/toast/bus";
import { categoryFromScore, legacyPlan } from "@/lib/gapLogic";
import { AnimatePresence, motion } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import {
  BookOpen,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Code,
  ExternalLink,
  Map as MapIcon,
  RefreshCw,
  GraduationCap,
  LayoutList,
  Loader2,
  Play,
  Sparkles,
  Search,
  ArrowUpRight,
  Compass,
  XCircle,
} from "lucide-react";

import { QuestionOptions } from "@/components/QuestionOptions";
import { FocusDialog } from "@/components/FocusDialog";
import { useAssessmentDraft } from "@/components/useAssessmentDraft";
import { AssessmentDraftNotice } from "@/components/AssessmentDraftNotice";
import { RoadmapResourceNotices } from "./resource-notices";
import { isUngradedResource, UNGRADED_GUIDE_MESSAGE } from "@/lib/resourceLearningScope";
import { roadmapProgress } from "@/lib/roadmapProgress";
import { useQuestionNavigation } from "@/components/useQuestionNavigation";
import { LearningAtlas } from "./atlas-canvas";
import type { Category, CourseAssessment, CourseType, RoadmapCourse, SkillNode } from "./types";

import { loadCareerRequirements, type CareerPreferences } from "@/lib/careerRequirements";
import { careerForName, hasKnowledgeCoverage } from "@/lib/careerCatalog";
import { CareerJourney } from "@/components/careers/CareerJourney";
import { rankLearningSkills } from "@/lib/learningPlan";
import Link from "next/link";

type RoadmapViewMode = "tree" | "list";
type AssessmentTarget = {
  type: "course" | "skill";
  course?: Pick<RoadmapCourse, "id" | "title">;
  skillName: string;
  skillId: string;
} | null;

const typeIcons: Record<CourseType, LucideIcon> = {
  course: GraduationCap,
  book: BookOpen,
  project: Code,
  tutorial: Play,
  practice: Code,
};

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function categoryTone(category: Category): "good" | "warn" | "bad" {
  if (category === "Strong") return "good";
  if (category === "Moderate") return "warn";
  return "bad";
}

const COURSE_PASS_THRESHOLD = 65;
const SKILL_PASS_THRESHOLD = 65;
export function RoadmapClient({
  ownerId,
  contextKey,
  role,
  preferences,
  initialViewMode = "tree",
  initialSkillId,
  masteryOn = false,
  adaptiveChecks = false,
}: {
  masteryOn?: boolean;
  adaptiveChecks?: boolean;
  ownerId: string;
  contextKey: string;
  role: any;
  preferences: CareerPreferences;
  initialViewMode?: RoadmapViewMode;
  initialSkillId?: string;
}) {
  const [supabase] = useState(() => createClient());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [roleSkills, setRoleSkills] = useState<any[]>([]);
  const [deps, setDeps] = useState<any[]>([]);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [courses, setCourses] = useState<RoadmapCourse[]>([]);
  const [assessments, setAssessments] = useState<CourseAssessment[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(initialSkillId || null);
  const [skillQuery, setSkillQuery] = useState("");
  const [skillFilter, setSkillFilter] = useState("all");
  const [focusSkillRequest, setFocusSkillRequest] = useState(initialSkillId ? 1 : 0);
  const appliedRequestedSkill = useRef<string | undefined>(undefined);
  const [viewMode, setViewMode] = useState<RoadmapViewMode>(
    initialViewMode === "list" ? "list" : "tree",
  );
  const [savingViewMode, setSavingViewMode] = useState(false);
  const [generatingCourses, setGeneratingCourses] = useState(false);
  const [assessTarget, setAssessTarget] = useState<AssessmentTarget>(null);
  const [assessQuestions, setAssessQuestions] = useState<any[]>([]);
  const [assessToken, setAssessToken] = useState("");
  const [assessIndex, setAssessIndex] = useState(0);
  const { questionHeading: assessmentQuestionHeading, moveQuestion: moveAssessmentQuestion } = useQuestionNavigation(assessIndex, setAssessIndex);
  const [assessAnswers, setAssessAnswers] = useState<Record<string, number>>(
    {},
  );
  const [assessLoading, setAssessLoading] = useState(false);
  const [assessResult, setAssessResult] = useState<any>(null);
  const [assessError, setAssessError] = useState<{message: string; restart: boolean} | null>(null);
  const [assessGenerationError, setAssessGenerationError] = useState<string | null>(null);
  const assessmentGenerationNotice = useRef<HTMLDivElement>(null);
  const [pausedAssessment, setPausedAssessment] = useState(false);
  const resumeAssessmentTrigger = useRef<HTMLButtonElement>(null);
  const roadmapHeading = useRef<HTMLHeadingElement>(null);
  const assessmentRequest = useRef<AbortController | null>(null);
  const assessmentVersion = useRef(0);
  const draft = useAssessmentDraft({ ownerId, contextKey, slot: "roadmap", onRestore: (session, saved) => {
    if (!session.target || (session.purpose !== "course" && session.purpose !== "skill")) return;
    assessmentRequest.current?.abort(); ++assessmentVersion.current;
    setAssessTarget({ type: session.purpose, ...session.target });
    setAssessQuestions(session.questions); setAssessToken(saved.token); setAssessAnswers(saved.answers);
    setAssessIndex(saved.index); setAssessResult(null); setAssessError(null); setAssessGenerationError(null); setAssessLoading(false); setPausedAssessment(false);
  } });
  const { persist: persistDraft, expiresAt } = draft;
  useEffect(() => {
    if (assessTarget && assessToken && expiresAt && !assessResult) persistDraft({ purpose: assessTarget.type, token: assessToken, expiresAt, index: assessIndex, answers: assessAnswers });
  }, [assessTarget, assessToken, expiresAt, assessIndex, assessAnswers, assessResult, persistDraft]);

  useEffect(() => () => assessmentRequest.current?.abort(), []);

  useEffect(() => {
    if (assessGenerationError && !assessLoading) assessmentGenerationNotice.current?.focus();
  }, [assessGenerationError, assessLoading]);

  useEffect(() => {
    if (assessToken) assessmentQuestionHeading.current?.focus();
  }, [assessToken, assessmentQuestionHeading]);

  const roleId = role?.id;

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        toast("Not logged in");
        setRoleSkills([]);
        setDeps([]);
        setScores({});
        setCourses([]);
        setAssessments([]);
        return;
      }

      if (!roleId) {
        setRoleSkills([]);
        setDeps([]);
        setScores({});
        setCourses([]);
        setAssessments([]);
        return;
      }

      const [requirements, depRows, userScores, courseRows, assessmentRows] =
        await Promise.all([
          loadCareerRequirements(supabase, preferences),
          supabase
            .from("skill_dependencies")
            .select("prerequisite_skill_id, dependent_skill_id"),
          supabase
            .from("user_skill_scores")
            .select("skill_id, score")
            .eq("user_id", user.id),
          supabase
            .from("roadmap_courses")
            .select("*")
            .eq("user_id", user.id)
            .order("sort_order"),
          supabase
            .from("course_assessments")
            .select("*")
            .eq("user_id", user.id)
            .order("created_at", { ascending: false }),
        ]);

      const firstError =
        depRows.error ||
        userScores.error ||
        courseRows.error ||
        assessmentRows.error;
      if (firstError) {
        setLoadError(firstError.message || "Your roadmap could not be loaded.");
        toast("Load failed", firstError.message);
        return;
      }

      setRoleSkills(requirements);
      setDeps(depRows.data || []);

      const nextScores: Record<string, number> = {};
      (userScores.data || []).forEach((row: any) => {
        nextScores[row.skill_id] = Number(row.score ?? 0);
      });

      setScores(nextScores);
      setCourses((courseRows.data || []) as RoadmapCourse[]);
      setAssessments((assessmentRows.data || []) as CourseAssessment[]);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Your roadmap could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [supabase, roleId, preferences]);

  useEffect(() => {
    void load();
  }, [load]);

  const latestAssessmentByCourse = useMemo(() => {
    const map = new Map<string, CourseAssessment>();
    assessments.forEach((assessment) => {
      if (!map.has(assessment.course_id)) {
        map.set(assessment.course_id, assessment);
      }
    });
    return map;
  }, [assessments]);

  const computed = useMemo<SkillNode[]>(() => {
    if (!roleSkills.length) return [];

    const dependencyMap = new Map<string, Set<string>>();
    deps.forEach((row: any) => {
      const set =
        dependencyMap.get(row.prerequisite_skill_id) || new Set<string>();
      set.add(row.dependent_skill_id);
      dependencyMap.set(row.prerequisite_skill_id, set);
    });

    const canonical = new Map(legacyPlan(roleSkills.map((row: any) => ({
      id: row.skill_id, name: row.skills?.name || "Skill",
      score: Object.prototype.hasOwnProperty.call(scores, row.skill_id) ? Number(scores[row.skill_id]) : null,
      target: Number(row.target ?? 70), importance: Number(row.weight ?? 0.8),
    })), deps).map(plan => [plan.id, plan.priority]));
    const coursesBySkill = new Map<string, RoadmapCourse[]>();
    courses.forEach((course) => {
      const list = coursesBySkill.get(course.skill_id) || [];
      list.push(course);
      coursesBySkill.set(course.skill_id, list);
    });

    const assessmentsByCourse = new Map<string, CourseAssessment[]>();
    assessments.forEach((assessment) => {
      const list = assessmentsByCourse.get(assessment.course_id) || [];
      list.push(assessment);
      assessmentsByCourse.set(assessment.course_id, list);
    });

    const rows = roleSkills.map((row: any) => {
      const score = Number(scores[row.skill_id] ?? 0);
      const category = categoryFromScore(score) as Category;
      const dependencySet = dependencyMap.get(row.skill_id);
      const dependencyBonus = dependencySet && [...dependencySet].some(id => roleSkills.some((r: any) => r.skill_id === id)) ? 2 : 1;
      const priority = Number((canonical.get(row.skill_id) ?? 0).toFixed(3));

      const skillCourses = [...(coursesBySkill.get(row.skill_id) || [])].sort(
        (a, b) => a.sort_order - b.sort_order,
      );
      const skillAssessments = skillCourses.flatMap(
        (course) => assessmentsByCourse.get(course.id) || [],
      );
      const teachingCourses = skillCourses.filter(course => !isUngradedResource(course.url));
      const completedCourses = teachingCourses.filter(
        (course) => course.completed,
      ).length;
      const totalCourses = teachingCourses.length;
      const courseProgress = totalCourses
        ? Math.round((completedCourses / totalCourses) * 100)
        : 0;
      const skillProgress = clamp(Math.round(score), 0, 100);
      const branchProgress = roadmapProgress(score, skillCourses);

      return {
        skill_id: row.skill_id,
        name: row.skills?.name || "Skill",
        score,
        target: Number(row.target ?? 70),
        assessed: Object.prototype.hasOwnProperty.call(scores, row.skill_id),
        assessable: hasKnowledgeCoverage(row.skills?.name || ""),
        category,
        role_weight: Number(row.weight ?? 0.8),
        dependency_bonus: dependencyBonus,
        priority,
        courses: skillCourses,
        assessments: skillAssessments,
        completedCourses,
        totalCourses,
        courseProgress,
        skillProgress,
        branchProgress,
      };
    });

    rows.sort(
      (a, b) => b.priority - a.priority || a.name.localeCompare(b.name),
    );
    return rows;
  }, [assessments, courses, deps, roleSkills, scores]);

  const recommendations = useMemo(() => rankLearningSkills(computed.map(skill => ({id: skill.skill_id, name: skill.name, score: skill.assessed ? skill.score : null, target: skill.target ?? 70, importance: skill.role_weight})), deps), [computed, deps]);
  const nextSkill = computed.find(skill => skill.skill_id === recommendations[0]?.id);
  const visibleSkills = computed.filter(skill => skill.name.toLowerCase().includes(skillQuery.trim().toLowerCase()) && (skillFilter === "all" || (skillFilter === "baseline" && !skill.assessed) || (skillFilter === "attention" && skill.assessed && skill.score < (skill.target ?? 70)) || (skillFilter === "target" && skill.assessed && skill.score >= (skill.target ?? 70))));
  const career = careerForName(role?.trackName || role?.name);

  function focusRecommendation() {
    if (!nextSkill) return;
    setSkillQuery(""); setSkillFilter("all"); setSelectedSkillId(nextSkill.skill_id); setExpanded(nextSkill.skill_id);
    setFocusSkillRequest(value => value + 1);
    document.getElementById("learning-map")?.scrollIntoView({behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start"});
  }

  useEffect(() => {
    if (!computed.length) {
      if (!loading) { setSelectedSkillId(null); setExpanded(null); }
      return;
    }

    setSelectedSkillId((current) => {
      if (current && computed.some((skill) => skill.skill_id === current))
        return current;
      return computed[0].skill_id;
    });

    setExpanded((current) => {
      if (!current) return current;
      return computed.some((skill) => skill.skill_id === current)
        ? current
        : null;
    });
  }, [computed, loading]);

  useEffect(() => {
    if (!initialSkillId) { appliedRequestedSkill.current = undefined; return; }
    if (loading || !computed.length || appliedRequestedSkill.current === initialSkillId) return;
    appliedRequestedSkill.current = initialSkillId;
    if (computed.some(skill => skill.skill_id === initialSkillId)) {
      setSelectedSkillId(initialSkillId); setExpanded(initialSkillId);
      setSkillQuery(""); setSkillFilter("all"); setFocusSkillRequest(value => value + 1);
    }
  }, [initialSkillId, computed, loading]);

  async function persistViewMode(nextMode: RoadmapViewMode) {
    if (nextMode === viewMode) return;

    const previousMode = viewMode;
    setViewMode(nextMode);
    setSavingViewMode(true);

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) throw new Error("Not logged in");

      const { error } = await supabase
        .from("profiles")
        .update({ roadmap_view_mode: nextMode })
        .eq("id", user.id);
      if (error) throw error;
    } catch (err: any) {
      setViewMode(previousMode);
      toast(
        "Layout save failed",
        err.message || "Could not save roadmap layout.",
      );
    } finally {
      setSavingViewMode(false);
    }
  }

  async function generateCourses() {
    setGeneratingCourses(true);
    try {
      const res = await fetch("/api/ai/recommend-courses", { method: "POST" });
      const data = await res.json();

      if (!res.ok) {
        toast("Generate failed", data.error || data.detail || "Unknown error");
        return;
      }

      toast(
        "Courses generated",
        data.message || `${data.saved} resources saved.`,
      );
      if (data.unmatched?.length) {
        console.warn("Unmatched skills:", data.unmatched);
      }

      await load();
    } catch (err: any) {
      toast("Network error", err.message);
    } finally {
      setGeneratingCourses(false);
    }
  }

  async function generate() {
    setLoading(true);
    try {
      const res = await fetch("/api/roadmap/generate", { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: "Unknown error" }));
        toast("Generate failed", data.error || "Unknown error");
        return;
      }

      toast("Roadmap saved", "Priorities updated.");
      await load();
    } catch (error) {
      toast("Could not refresh priorities", error instanceof Error ? error.message : "Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function startCourseAssessment(
    course: RoadmapCourse,
    skillName: string,
    skillId: string,
  ) {
    if (isUngradedResource(course.url)) return toast("Ungraded guide", UNGRADED_GUIDE_MESSAGE);
    await startAssessment({ type: "course", course, skillName, skillId }, { purpose: "course", course_id: course.id });
  }

  async function startSkillAssessment(skillName: string, skillId: string) {
    if (!hasKnowledgeCoverage(skillName)) return toast("Practical review", "This skill has no knowledge check yet. Use the practical activity in Career explorer.");
    await startAssessment({ type: "skill", skillName, skillId }, { purpose: "skill", skill_id: skillId });
  }

  async function startAssessment(target: NonNullable<AssessmentTarget>, payload: Record<string, string>) {
    if (!draft.ready) return toast("Restoring assessment", "Please restore or discard your saved draft first.");
    draft.discard(); setPausedAssessment(false); setAssessError(null); setAssessGenerationError(null);
    assessmentRequest.current?.abort();
    const controller = new AbortController();
    assessmentRequest.current = controller;
    const version = ++assessmentVersion.current;
    setAssessLoading(true);
    setAssessTarget(target);
    setAssessResult(null);
    setAssessAnswers({});
    setAssessIndex(0);
    setAssessToken("");
    setAssessQuestions([]);

    try {
      const res = await fetch("/api/roadmap/assess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok || !data.questions?.length || !data.assessment_token)
        throw new Error(data.error || "No questions were available. Please try again.");
      if (version !== assessmentVersion.current) return;
      setAssessQuestions(data.questions);
      setAssessToken(data.assessment_token);
      draft.setExpiresAt(data.expires_at);
    } catch (error) {
      if (controller.signal.aborted || version !== assessmentVersion.current) return;
      setAssessGenerationError(error instanceof Error ? error.message : "Please try again.");
    } finally {
      if (version === assessmentVersion.current) {
        assessmentRequest.current = null;
        setAssessLoading(false);
      }
    }
  }

  async function submitAssessment() {
    if (!assessTarget || assessLoading || !assessToken || draft.expired) return;
    const version = assessmentVersion.current;
    setAssessLoading(true);
    setAssessError(null);
    try {
      const res = await fetch("/api/roadmap/submit-assessment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: assessTarget.type,
          assessment_token: assessToken,
          answers: assessQuestions.map((question) => ({
            question_id: question.id,
            selected_index: assessAnswers[question.id] ?? -1,
          })),
        }),
      });
      const data = await res.json();
      if (version !== assessmentVersion.current) {
        void load();
        return;
      }
      if (!res.ok) {
        const message = data.error || "Your result could not be confirmed. Please retry saving.";
        setAssessError({ message, restart: res.status === 400 && /assessment.*(?:invalid|expired)/i.test(message) });
        return;
      }
      draft.discard();
      setAssessQuestions((current) =>
        current.map((q) => ({
          ...q,
          ...data.review?.find((r: any) => r.id === q.id),
        })),
      );
      setScores((current) => {
        const next = { ...current };
        (data.skillScores || []).forEach((s: any) => {
          next[s.skill_id] = s.score;
        });
        return next;
      });
      if (
        assessTarget.type === "course" &&
        data.passed &&
        assessTarget.course
      ) {
        setCourses((current) =>
          current.map((course) =>
            course.id === assessTarget.course?.id
              ? { ...course, completed: true }
              : course,
          ),
        );
      }
      setAssessResult({
        score: data.score,
        correct: data.correct,
        total: data.total,
        passed: data.passed,
      });
    } catch (error: any) {
      if (version === assessmentVersion.current) setAssessError({ message: error.message || "Your result could not be confirmed. Please retry saving.", restart: false });
    } finally {
      if (version === assessmentVersion.current) setAssessLoading(false);
    }
  }

  function closeAssessment(discard = false) {
    if (discard) draft.discard();
    setPausedAssessment(!discard && !!assessToken && !assessResult);
    ++assessmentVersion.current;
    assessmentRequest.current?.abort();
    assessmentRequest.current = null;
    setAssessLoading(false);
    setAssessTarget(null);
    setAssessToken("");
    setAssessQuestions([]);
    setAssessResult(null);
    setAssessGenerationError(null);
    void load();
  }

  const activeQuestion = assessQuestions[assessIndex];
  const assessTitle =
    assessTarget?.type === "course"
      ? `Assessment: ${assessTarget.course?.title}`
      : `Skill Assessment: ${assessTarget?.skillName}`;

  function discardPausedAssessment() {
    draft.discard(); setPausedAssessment(false);
    roadmapHeading.current?.focus({preventScroll: true});
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
      className="space-y-6"
    >
      <header className="atlas-page-header">
        <div>
          <p className="eyebrow">Living atlas</p>
          <h1 ref={roadmapHeading} tabIndex={-1} className="atlas-page-title">A map of what comes next.</h1>
          <p className="atlas-page-target">Target: <strong>{role?.name || "Choose a learning track"}</strong>{role && <Link href="/careers" title="Change your direction in Career explorer" aria-label="Change career direction"><ChevronDown size={16} /></Link>}</p>
        </div>
        {role && <div className="atlas-page-actions">
          <div className="atlas-view-switch" aria-label="Roadmap view">
            <button aria-pressed={viewMode === "tree"} onClick={() => void persistViewMode("tree")}><MapIcon size={18} />Map</button>
            <button aria-pressed={viewMode === "list"} onClick={() => void persistViewMode("list")}><LayoutList size={18} />List</button>
          </div>
          <div className="atlas-page-utilities">
            <button onClick={generateCourses} disabled={generatingCourses || loading || !computed.some(skill => skill.assessable !== false)}><Sparkles size={16} />{generatingCourses ? "Finding resources…" : computed.length > 0 && !computed.some(skill => skill.assessable !== false) ? "Resources pending" : "Find resources"}</button>
            <button onClick={generate} disabled={loading} aria-label="Refresh learning priorities" title="Refresh priorities"><RefreshCw size={16} className={loading ? "animate-spin motion-reduce:animate-none" : ""} /></button>
          </div>
          {savingViewMode && <span className="text-xs text-muted" role="status">Saving view…</span>}
        </div>}
      </header>
      {!assessTarget && <>
        <AssessmentDraftNotice message={draft.message} storageAvailable={draft.storageAvailable} retry={draft.retry} expired={draft.expired} onRetry={draft.retryRestore} onDiscard={discardPausedAssessment} />
        {pausedAssessment && !draft.expired && <div className="callout flex-wrap items-center" data-tone="info"><p className="mr-auto">Your unfinished assessment is saved in this tab.</p><button ref={resumeAssessmentTrigger} className="inline-flex min-h-9 items-center rounded-lg bg-forest px-3 text-[13px] font-semibold text-white hover:bg-[#1b3d35]" onClick={draft.retryRestore}>Resume saved assessment</button><button className="min-h-9 px-2 text-[13px] font-semibold text-rust underline-offset-4 hover:underline" onClick={discardPausedAssessment}>Discard saved draft</button></div>}
      </>}
      {loadError && <div className="atlas-load-error" role="alert"><div><strong>Your map couldn’t load completely.</strong><p>{loadError}</p></div><button onClick={() => void load()} disabled={loading}>Try again</button></div>}
      {loading && computed.length === 0 && <div className="atlas-loading" role="status"><Loader2 className="animate-spin motion-reduce:animate-none" size={22} /><span>Finding your place on the map…</span></div>}

      {!role && (
        <div className="panel empty-state max-w-none">
          <span className="icon-tile"><Compass size={20} /></span>
          <h2>Choose a direction first</h2>
          <p>Go to onboarding and pick a target role to unlock the roadmap.</p>
          <Link href="/onboarding" className="primary-link mt-5">Go to onboarding</Link>
        </div>
      )}

      {nextSkill && !loading && !loadError && <section className="atlas-next-step" aria-labelledby="atlas-next-title"><div className="atlas-next-symbol"><Compass size={25} strokeWidth={1.4} /></div><div><p className="eyebrow">Your next branch</p><h2 id="atlas-next-title">{nextSkill.name}</h2><p>{recommendations[0].reason}</p></div><div className="atlas-next-actions"><button onClick={focusRecommendation}>Focus this skill <ArrowUpRight size={15} /></button><Link href="/practical">Build practical evidence <ArrowUpRight size={14} /></Link></div></section>}

      {role && computed.length > 0 && <div className="atlas-discovery" id="learning-map"><label className="atlas-search"><Search size={17} /><span className="sr-only">Search skills in your roadmap</span><input type="search" value={skillQuery} onChange={event => setSkillQuery(event.target.value)} placeholder="Find a skill in your atlas" /></label><label className="atlas-filter"><span className="sr-only">Filter skills by learning progress</span><select value={skillFilter} onChange={event => setSkillFilter(event.target.value)}><option value="all">All learning areas</option><option value="baseline">Need a baseline</option><option value="attention">Below learning target</option><option value="target">Learning target reached</option></select></label><span role="status">{visibleSkills.length} of {computed.length} areas</span></div>}

      {role && visibleSkills.length > 0 && viewMode === "tree" && (
        <LearningAtlas
          roleName={role?.name || "Target Role"}
          focusSkillRequest={focusSkillRequest}
          recommendedSkillId={nextSkill?.skill_id}
          adaptiveChecks={adaptiveChecks}
          onGenerateResources={generateCourses}
          generatingResources={generatingCourses}
          skills={visibleSkills}
          selectedSkillId={selectedSkillId}
          latestAssessmentByCourse={latestAssessmentByCourse}
          onSelectSkill={(skillId) => setSelectedSkillId(skillId)}
          onOpenSkillAssessment={startSkillAssessment}
          onOpenCourseAssessment={startCourseAssessment}
        />
      )}

      {role && visibleSkills.length > 0 && viewMode === "list" && (
        <RoadmapClassicView
          masteryOn={masteryOn}
          adaptiveChecks={adaptiveChecks}
          skills={visibleSkills}
          expanded={expanded}
          latestAssessmentByCourse={latestAssessmentByCourse}
          onToggle={(skillId) => {
            setSelectedSkillId(skillId);
            setExpanded((current) => (current === skillId ? null : skillId));
          }}
          onOpenSkillAssessment={startSkillAssessment}
          onOpenCourseAssessment={startCourseAssessment}
        />
      )}

      {computed.length > 0 && visibleSkills.length === 0 && <div className="atlas-filter-empty" role="status"><div className="empty-state"><span className="icon-tile"><Search size={20} /></span><h2>No skills match this view.</h2><p>Try a different search or learning progress filter.</p><button onClick={() => {setSkillQuery(""); setSkillFilter("all");}}>Show all learning areas</button></div></div>}

      {career && <CareerJourney career={career} level={preferences.career_level === "intermediate" ? "intermediate" : "foundation"} branchLinks practicalRoleId={role?.id} branchSkillIds={Object.fromEntries(computed.map(skill => [skill.name,skill.skill_id]))} />}

      {role && computed.length === 0 && !loading && !loadError && (
        <div className="panel empty-state max-w-none">
          <span className="icon-tile"><MapIcon size={20} /></span>
          <h2>This map has no skills yet</h2>
          <p>This track does not have any skills yet. Choose a supported learning track in your profile to start your map.</p>
          <Link href="/careers" className="secondary-link mt-5">Explore career directions</Link>
        </div>
      )}

      <AnimatePresence>
        {assessTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[90] flex items-center justify-center bg-ink/50 p-4 backdrop-blur-sm"
            onClick={(event) => {
              if (event.target === event.currentTarget) closeAssessment();
            }}
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-line bg-surface p-6 shadow-lift md:p-8"
            >
              <FocusDialog label={assessTitle} onClose={() => closeAssessment()} returnFocus={() => resumeAssessmentTrigger.current || roadmapHeading.current}>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="eyebrow mb-2">Check your understanding</p>
                    <h3 className="text-xl font-semibold leading-snug">{assessTitle}</h3>
                  </div>
                  <button
                    onClick={() => closeAssessment()}
                    aria-label="Close assessment"
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-paper-soft hover:text-ink"
                  >
                    <XCircle size={20} />
                  </button>
                </div>

                {!assessResult && !assessGenerationError && <AssessmentDraftNotice message={draft.message} storageAvailable={draft.storageAvailable} expired={draft.expired} onDiscard={() => closeAssessment(true)} />}

                {assessLoading && (
                  <div className="mt-6 flex items-center justify-center gap-2 text-sm text-muted" role="status">
                    <Loader2 className="h-5 w-5 animate-spin text-forest motion-reduce:animate-none" />
                    Generating assessment...
                  </div>
                )}

                {!assessLoading && assessGenerationError && (
                  <div ref={assessmentGenerationNotice} tabIndex={-1} role="alert" className="mt-6 rounded-xl border border-rust/30 bg-peach p-4 text-sm text-ink">
                    <p className="font-semibold">Your check couldn’t start</p>
                    <p className="mt-2">{assessGenerationError}</p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      {assessTarget.type === "course" && <Button onClick={() => void startSkillAssessment(assessTarget.skillName, assessTarget.skillId)}>Check the broader skill</Button>}
                      <Button variant="ghost" onClick={() => closeAssessment(true)}>Back to your atlas</Button>
                    </div>
                  </div>
                )}

                {!assessLoading && !assessResult && activeQuestion && (
                  <div className="mt-6 space-y-5">
                    <div className="flex items-center justify-between gap-4 text-sm text-muted">
                      <span>
                        Question {assessIndex + 1} of {assessQuestions.length}
                      </span>
                      <span>
                        Pass mark:{" "}
                        {assessTarget?.type === "course"
                          ? COURSE_PASS_THRESHOLD
                          : SKILL_PASS_THRESHOLD}
                        %
                      </span>
                    </div>
                    <Progress
                      value={
                        (assessIndex / Math.max(assessQuestions.length, 1)) *
                        100
                      }
                    />
                    <div ref={assessmentQuestionHeading} role="heading" aria-level={4} tabIndex={-1} className="text-lg font-medium" aria-live="polite" aria-atomic="true">
                      {activeQuestion.prompt}
                    </div>
                    <QuestionOptions
                      question={activeQuestion.prompt}
                      options={activeQuestion.options || []}
                      value={assessAnswers[activeQuestion.id]}
                      onChange={(index) =>
                        setAssessAnswers((current) => ({
                          ...current,
                          [activeQuestion.id]: index,
                        }))
                      }
                      disabled={assessLoading}
                    />

                    {assessError && <div role="alert" className="rounded-xl border border-rust/30 bg-peach p-4 text-sm text-ink"><p className="font-semibold">Your result has not been confirmed</p><p className="mt-2">{assessError.message}</p>{assessError.restart ? <button className="mt-2 font-semibold underline text-rust" onClick={() => closeAssessment(true)}>Discard this assessment and start again</button> : <p className="mt-2">Your selected answers remain in this tab. Submit again to retry the same check safely.</p>}</div>}

                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        variant="ghost"
                        disabled={assessIndex === 0}
                        onClick={() =>
                          moveAssessmentQuestion(Math.max(0, assessIndex - 1))
                        }
                      >
                        Previous
                      </Button>
                      <Button variant="soft" onClick={() => closeAssessment(true)}>
                        Discard
                      </Button>
                      <Button
                        disabled={draft.expired}
                        onClick={() => {
                          if (assessAnswers[activeQuestion.id] === undefined) {
                            toast("Pick an answer");
                            return;
                          }

                          if (assessIndex + 1 < assessQuestions.length) {
                            moveAssessmentQuestion(assessIndex + 1);
                            return;
                          }

                          void submitAssessment();
                        }}
                      >
                        {assessIndex + 1 < assessQuestions.length
                          ? "Next"
                          : "Submit"}
                      </Button>
                    </div>
                  </div>
                )}

                {assessResult && (
                  <div className="mt-6 space-y-5 text-center">
                    <div
                      className={cn(
                        "display-number text-7xl",
                        assessResult.passed ? "text-forest" : "text-ink",
                      )}
                    >
                      {assessResult.score}%
                    </div>
                    <div className="text-lg font-medium">
                      {assessResult.correct}/{assessResult.total} correct
                    </div>
                    <Badge tone={assessResult.passed ? "good" : "bad"}>
                      {assessResult.passed
                        ? assessTarget?.type === "course"
                          ? "Passed. Course completed."
                          : "Passed. Skill score updated."
                        : `Not passed. ${assessTarget?.type === "course" ? "Course stays incomplete until you reach" : "You need"} ${assessTarget?.type === "course" ? COURSE_PASS_THRESHOLD : SKILL_PASS_THRESHOLD}% or higher.`}
                    </Badge>

                    <div className="mt-4 space-y-3 text-left">
                      {assessQuestions.map((question, index) => {
                        const userAnswer = assessAnswers[question.id];
                        const isCorrect = userAnswer === question.correct_index;
                        return (
                          <div
                            key={index}
                            className={cn(
                              "rounded-xl border p-3 text-sm",
                              isCorrect
                                ? "border-forest/20 bg-sage-soft/60"
                                : "border-rust/20 bg-peach/60",
                            )}
                          >
                            <div className="flex items-start gap-2">
                              {isCorrect ? (
                                <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-forest" />
                              ) : (
                                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rust" />
                              )}
                              <div>
                                <div className="whitespace-pre-wrap font-medium">
                                  {question.prompt}
                                </div>
                                {!isCorrect && (
                                  <div className="mt-1 text-[13px] text-muted">
                                    Correct answer:{" "}
                                    {question.options[question.correct_index]}
                                  </div>
                                )}
                                {question.explanation && (
                                  <div className="mt-1 text-[13px] text-muted">
                                    {question.explanation}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <Button onClick={() => closeAssessment()}>Close</Button>
                  </div>
                )}
              </FocusDialog>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function RoadmapClassicView(_: {
  masteryOn?: boolean;
  adaptiveChecks?: boolean;
  skills: SkillNode[];
  expanded: string | null;
  latestAssessmentByCourse: Map<string, CourseAssessment>;
  onToggle: (skillId: string) => void;
  onOpenSkillAssessment: (skillName: string, skillId: string) => void;
  onOpenCourseAssessment: (
    course: RoadmapCourse,
    skillName: string,
    skillId: string,
  ) => void;
}) {
  const {
    skills,
    expanded,
    latestAssessmentByCourse,
    onToggle,
    onOpenSkillAssessment,
    onOpenCourseAssessment,
  } = _;

  return (
    <div className="panel divided overflow-hidden">
      {skills.map((skill) => {
        const isExpanded = expanded === skill.skill_id;

        return (
          <section key={skill.skill_id} className={cn("transition-colors", isExpanded && "bg-paper/60")}>
            <button
              onClick={() => onToggle(skill.skill_id)}
              aria-expanded={isExpanded}
              className="group w-full px-5 py-5 text-left transition-colors hover:bg-paper/70 sm:px-6"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="text-[17px] font-semibold text-ink">{skill.name}</div>
                    <Badge tone={skill.assessed ? categoryTone(skill.category) : "neutral"}>
                      {skill.assessed ? skill.category : "Not assessed"}
                    </Badge>
                  </div>
                  <div className="mt-3 grid gap-x-8 gap-y-3 sm:grid-cols-[auto_auto_1fr] sm:items-end">
                    <div className="stat">
                      <span className="stat-label">Knowledge score</span>
                      <span className="text-[15px] font-semibold text-ink">{skill.assessed ? `${skill.score}%` : "Not assessed"}</span>
                    </div>
                    <div className="stat">
                      <span className="stat-label">Lessons completed</span>
                      <span className="text-[15px] font-semibold text-ink">{skill.completedCourses}/{skill.totalCourses || 0}</span>
                    </div>
                    <div className="min-w-0">
                      <div className="mb-1.5 flex items-center justify-between gap-3 text-[13px] text-muted">
                        <span>Branch progress</span>
                        <span className="font-semibold text-ink tabular-nums">{skill.branchProgress}%</span>
                      </div>
                      <Progress value={skill.branchProgress} />
                    </div>
                  </div>
                  <div className="mt-2 text-[13px] text-muted">
                    Priority {skill.priority} · Lesson completion {skill.courseProgress}%
                  </div>
                </div>
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted transition-colors group-hover:bg-paper-soft group-hover:text-ink">
                  {isExpanded ? (
                    <ChevronUp className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-5 w-5" aria-hidden="true" />
                  )}
                </span>
              </div>
            </button>

            <AnimatePresence initial={false}>
              {isExpanded && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.22 }}
                  className="overflow-hidden"
                >
                  <div className="px-5 pb-6 sm:px-6">
                    <SkillDetailPanel
                      masteryOn={_.masteryOn}
                      adaptiveChecks={_.adaptiveChecks}
                      skill={skill}
                      latestAssessmentByCourse={latestAssessmentByCourse}
                      onOpenSkillAssessment={onOpenSkillAssessment}
                      onOpenCourseAssessment={onOpenCourseAssessment}
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        );
      })}
    </div>
  );
}

function SkillDetailPanel(_: {
  masteryOn?: boolean;
  adaptiveChecks?: boolean;
  skill: SkillNode;
  latestAssessmentByCourse: Map<string, CourseAssessment>;
  onOpenSkillAssessment: (skillName: string, skillId: string) => void;
  onOpenCourseAssessment: (
    course: RoadmapCourse,
    skillName: string,
    skillId: string,
  ) => void;
}) {
  const {
    skill,
    latestAssessmentByCourse,
    onOpenSkillAssessment,
    onOpenCourseAssessment,
  } = _;

  return (
    <div className="space-y-5">
      <SkillMasteryDetail skillId={skill.skill_id} enabled={_.masteryOn === true} />
      <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-ink">{skill.assessable === false ? "Practical review · knowledge check pending" : "Knowledge assessment"}</p>
          <p className="mt-1 text-sm leading-6 text-muted">
            {skill.assessable === false ? "Use the practical activity in Career explorer; this area has no dedicated knowledge bank yet." : `Check your understanding of ${skill.name}. Passing is ${SKILL_PASS_THRESHOLD}%.`}
          </p>
          <p className="mt-1 text-[13px] text-muted">
            Branch progress combines your knowledge score and completed teaching
            lessons. Ungraded guides are excluded from lesson completion.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {skill.assessable === false && <Link href="/careers" className="secondary-link">Open practical career activity ↗</Link>}
          {_.adaptiveChecks && skill.assessable !== false && <Link href={`/skill-check/${skill.skill_id}`} className="secondary-link">Adaptive skill check</Link>}
          <Button
            disabled={skill.assessable === false}
            onClick={() => onOpenSkillAssessment(skill.name, skill.skill_id)}
          >
            <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
            {skill.assessable === false ? "Knowledge check pending" : "Take knowledge assessment"}
          </Button>
        </div>
      </div>

      {skill.courses.length > 0 ? (
        <ul className="divided">
          {skill.courses.map((course) => {
            const Icon = typeIcons[course.type] || BookOpen;
            const lastAssessment = latestAssessmentByCourse.get(course.id);
            const guide = isUngradedResource(course.url);
            const completed = course.completed && !guide;

            return (
              <li key={course.id} className="flex items-start gap-3.5 py-4">
                <span
                  className={cn(
                    "mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full border-[1.5px]",
                    completed
                      ? "border-forest bg-forest text-white"
                      : "border-line-strong bg-paper-soft text-moss",
                    guide && "border-dashed",
                  )}
                >
                  {completed ? <CheckCircle className="h-4 w-4" aria-hidden="true" /> : <Icon className="h-4 w-4" aria-hidden="true" />}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 text-[15px] font-semibold text-ink">{course.title}</div>
                    {guide && <Badge tone="neutral">Ungraded guide</Badge>}
                    {completed && <Badge tone="good">Completed</Badge>}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
                    <span>{course.provider || "Unknown provider"}{course.estimated_hours ? ` · ~${course.estimated_hours}h` : ""}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{course.difficulty || "intermediate"}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{course.type}</span>
                    {lastAssessment && (
                      <span className={cn("ml-1 inline-flex items-center gap-1 font-semibold", lastAssessment.passed ? "text-forest" : "text-ink")}>
                        {lastAssessment.passed && <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />}
                        {guide ? "Earlier assessment: " : "Last: "}{lastAssessment.score}%{" "}
                        {lastAssessment.passed ? "Passed" : "Retry"}
                      </span>
                    )}
                  </div>
                  {course.description && (
                    <p className="mt-2 max-w-prose text-sm leading-6 text-muted">
                      {course.description}
                    </p>
                  )}

                  <RoadmapResourceNotices url={course.url} />

                  <div className="mt-3 flex flex-wrap gap-2">
                    {course.url && (
                      <a
                        href={course.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line-strong bg-surface px-3.5 text-[13px] font-semibold text-ink transition hover:border-ink/30 hover:bg-white"
                        title="Open resource"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        Open resource
                        <span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    )}
                    {!completed && !guide && (
                      <button
                        onClick={() =>
                          onOpenCourseAssessment(
                            course,
                            skill.name,
                            skill.skill_id,
                          )
                        }
                        className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-forest px-3.5 text-[13px] font-semibold text-white transition hover:bg-[#1b3d35]"
                        title="Complete a lesson assessment"
                      >
                        <GraduationCap className="h-3.5 w-3.5" aria-hidden="true" />
                        Mark complete
                      </button>
                    )}
                  </div>
                  {!completed && !guide && (
                    <p className="mt-2 text-[13px] text-muted">
                      Mark complete runs an assessment on this course. The
                      leaf is only completed after scoring{" "}
                      {COURSE_PASS_THRESHOLD}% or higher.
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="rounded-xl border border-dashed border-line-strong px-4 py-8 text-center text-sm text-muted">
          No resources yet. Use <strong className="text-ink">Find resources</strong> above
          to generate the leaves for this branch.
        </div>
      )}
    </div>
  );
}
