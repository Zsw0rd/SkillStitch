import Link from "next/link";
import { redirect } from "next/navigation";
import { SubscriptionUpgrade } from "@/components/SubscriptionUpgrade";
import { Button } from "@/components/ui/button";
import { getLearnerSession } from "@/lib/supabase/learner";
import { loadSkillPassport } from "@/lib/skillPassportServer";
import { focusedPracticeHref } from "@/lib/focusedPractice";
import { hasKnowledgeCoverage } from "@/lib/careerCatalog";
import { getProFeatureAccess } from "@/lib/subscriptionEntitlements";
import "./passport.css";

const dates = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });
const date = (value: string) => dates.format(new Date(value));
const judgementLabels = { demonstrated: "Demonstrated", developing: "Developing", not_yet: "Not yet demonstrated" };

export default async function SkillPassportPage() {
  const { client, user } = await getLearnerSession();
  if (!user) redirect("/auth/login");
  const [passport, access] = await Promise.all([loadSkillPassport(client, user.id), getProFeatureAccess(client, user)]);

  return (
    <article className="skill-passport mx-auto max-w-4xl space-y-6">
      <Link href="/careers" className="section-link passport-navigation">Career explorer</Link>
      {access === "available" ? <details className="panel p-5 passport-navigation">
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Download options</summary>
        <p className="mt-1 text-sm text-muted">The JSON includes the evidence below. Choose whether to include your submission text and links before sharing it. Review the downloaded file first.</p>
        <form action="/api/skill-passport" method="get" className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
          <label className="inline-flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="work" value="include" className="h-4 w-4 accent-forest" /> Include submitted work and links</label>
          <Button type="submit">Download passport JSON</Button>
        </form>
        <p className="mt-3 text-[13px] text-muted">For a readable copy, use your browser’s Print or Save as PDF option.</p>
      </details> : <div className="passport-navigation">
        <SubscriptionUpgrade feature="Download your Skill Passport" description="Export a shareable copy of your evidence with StitchUp." unavailable={access === "unavailable"} />
      </div>}
      <div className="passport-sheet">
      <header className="passport-masthead">
        <p className="eyebrow">SkillStitch learning record</p>
        <h1 className="page-title">Skill Passport</h1>
        {passport.learnerName && <p className="passport-name">{passport.learnerName}</p>}
        <p className="mt-3 text-sm text-muted">Generated <time dateTime={passport.generatedAt}>{date(passport.generatedAt)}</time></p>
        <p className="mt-1 text-sm text-muted">{passport.status}</p>
        {passport.evidenceEnvironment === "temporary_demo" && <p className="mt-2 text-sm font-semibold">Temporary demo evidence</p>}
        <p className="passport-note">This passport summarises activity recorded in SkillStitch. It is a learning record, not an accredited qualification or certification.</p>
      </header>
      <section className="passport-section" aria-labelledby="passport-scores">
        <h2 id="passport-scores" className="section-title">Knowledge by skill</h2>
        <p className="mt-1 text-sm text-muted">Rolling scores from SkillStitch assessments.</p>
        {passport.knowledgeScores.length ? <ul className="mt-3 divide-y divide-line">
          {passport.knowledgeScores.map(score => <li key={score.id} className="grid gap-1 py-2 text-sm sm:grid-cols-[1fr_9rem_8rem_auto] sm:items-center sm:gap-4">
            <span className="font-medium">{score.skill}</span>
            <span className="flex items-center gap-2 tabular-nums"><span className="passport-meter" aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, Number(score.score)))}%` }} /></span>{score.score}%</span>
            <time className="text-muted sm:text-right" dateTime={score.updatedAt}>{date(score.updatedAt)}</time>
            {score.skill && hasKnowledgeCoverage(score.skill) && <Link className="section-link passport-navigation" href={focusedPracticeHref(score.id)} aria-label={`Practice ${score.skill}`}>Practice</Link>}
          </li>)}
        </ul> : <p className="mt-3 text-sm text-muted">Complete a knowledge check to add evidence.</p>}
      </section>
      <section className="passport-section" aria-labelledby="passport-assessments">
        <h2 id="passport-assessments" className="section-title">Assessment results</h2>
        <p className="mt-1 text-sm text-muted">Up to {passport.scope.recentRecordsPerAssessmentType} recent results per assessment type.</p>
        {passport.assessments.length ? <ul className="mt-3 divide-y divide-line">
          {passport.assessments.map(assessment => <li key={`${assessment.kind}:${assessment.id}`} className="grid gap-1 py-3 text-sm sm:grid-cols-[1fr_auto_8rem] sm:gap-4">
            <div><span className="font-medium">{assessment.title}</span>{assessment.kind !== assessment.title && <span className="ml-2 text-[13px] text-muted">{assessment.kind}</span>}</div>
            <span>{assessment.percent === null ? "Score unavailable" : `${assessment.percent}%`}{"correct" in assessment && assessment.correct != null && ` · ${assessment.correct}/${assessment.questions} correct`}</span>
            <time className="text-muted sm:text-right" dateTime={assessment.date}>{date(assessment.date)}</time>
          </li>)}
        </ul> : <p className="mt-3 text-sm text-muted">Your completed results will appear here.</p>}
      </section>
      <section className="passport-section" aria-labelledby="passport-executables">
        <h2 id="passport-executables" className="section-title">Saved practical checks</h2>
        <p className="mt-1 text-sm text-muted">Up to {passport.scope.recentExecutablePracticalResults} recent automated results.</p>
        {!passport.scope.executablePracticalResultsAvailable ? <p className="mt-3 text-sm">Saved practical checks are unavailable in this environment.</p>
          : !passport.executablePracticalResults.length ? <p className="mt-3 text-sm">Save a result from SQL or spreadsheet practice to add it here.</p>
          : <ul className="mt-3 divide-y divide-line">
            {passport.executablePracticalResults.map(result => <li key={result.id} className="py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-semibold">{result.title}</h3>
                <p className="text-sm font-medium">{result.checksPassed} of {result.checks.length} checks passed</p>
              </div>
              <p className="mt-1 text-[13px] text-muted">{result.skill} · <time dateTime={result.checkedAt}>{date(result.checkedAt)}</time> · {result.challengeVersion}</p>
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer font-medium">Review checks</summary>
                <ul className="mt-2 space-y-1">
                  {result.checks.map(check => <li key={check.criterion}>{check.criterion} · {check.passed ? "Passed" : "Review"}</li>)}
                </ul>
              </details>
              <Link className="section-link passport-navigation mt-2" href={result.href}>Practice this exercise</Link>
            </li>)}
          </ul>}
      </section>
      <section className="passport-section" aria-labelledby="passport-practical">
        <h2 id="passport-practical" className="section-title">Practical work and mentor reviews</h2>
        <p className="mt-1 text-sm text-muted">Up to {passport.scope.recentActivePracticalSubmissions} recent active submissions. Each review describes the submitted version and its rubric.</p>
        {!passport.scope.practicalEvidenceAvailable ? <p className="mt-3 text-sm">Practical evidence is unavailable in this environment.</p>
          : !passport.practicalEvidence.length ? <p className="mt-3 text-sm">Work you share for review will appear here.</p>
          : <ul className="mt-3 divide-y divide-line">
            {passport.practicalEvidence.map(item => <li className="py-4" key={item.id}>
              <h3 className="font-semibold">{item.title}</h3>
              <p className="mt-1 text-[13px] text-muted">{item.career} · {item.level} · Revision {item.revision} · Brief {item.briefVersion}</p>
              <p className="mt-2 text-sm">{item.deliverable}</p>
              <p className="mt-2 text-[13px] text-muted">Submitted <time dateTime={item.submittedAt}>{date(item.submittedAt)}</time>
                {item.review && <> · Reviewed <time dateTime={item.review.reviewedAt}>{date(item.review.reviewedAt)}</time></>}</p>
              <p className="mt-2 text-sm font-semibold">{item.review?.verdict === "ready" ? "Ready for this activity" : item.review?.verdict === "revise" ? "Revision requested" : "Awaiting review"}</p>
              <ul className="mt-2 space-y-2 pl-4 text-sm list-disc">
                {item.rubric.map((result, index) => <li key={index}>{result.criterion}{result.judgement && <span className="ml-2 font-semibold text-forest">{judgementLabels[result.judgement]}</span>}</li>)}
              </ul>
            </li>)}
          </ul>}
        <Link href="/practical" className="section-link mt-4 passport-navigation">Open Practical Studio</Link>
      </section>
      </div>
    </article>
  );
}
