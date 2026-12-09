import Link from "next/link";
import type { Metadata } from "next";
import {
  BadgeCheck,
  Briefcase,
  Check,
  ClipboardCheck,
  Compass,
  FileText,
  LineChart,
  Lock,
  Route,
  Search,
  SendHorizontal,
  Table2,
} from "lucide-react";
import { PublicNav } from "@/components/PublicNav";
import { PublicFooter } from "@/components/PublicFooter";
import { StitchArt } from "@/components/art/StitchArt";
import { BrandMark } from "@/components/Brand";
import { formatPlanPrice } from "@/lib/subscriptionPlans";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

const tools = [
  { icon: Compass, title: "Career explorer", text: "Search careers across fields, compare what each one asks of you and choose a direction." },
  { icon: FileText, title: "Resume studio", text: "Upload your résumé to pull out the skills and experience you already have." },
  { icon: Route, title: "Learning roadmap", text: "The skills your target role needs, ordered by what unlocks what, with resources for each." },
  { icon: ClipboardCheck, title: "Daily assessment and Practice lab", text: "Short daily questions that build a streak, plus focused practice on any single skill." },
  { icon: Table2, title: "Practical studio", text: "Hands-on SQL and spreadsheet tasks checked in the browser, with mentor review." },
  { icon: Briefcase, title: "Job preparation", text: "Paste a real job description to see where you match and what to prepare for interviews.", tier: "StitchUp" },
  { icon: LineChart, title: "Learning progress", text: "Watch scores move over time, compare assessments and see what to work on next." },
  { icon: BadgeCheck, title: "Skill Passport", text: "One record of your measured skills and practical work, ready to share." },
];

export default function Home() {
  return (
    <div className="public-shell">
      <PublicNav />
      <main id="main-content">
        <section className="public-wrap lp-hero" aria-labelledby="hero-title">
          <div className="lp-hero-copy">
            <h1 id="hero-title">Stitch your skills into a career.</h1>
            <p className="lp-lead">
              SkillStitch measures where you are, shows the gap between you and the role you want,
              and turns it into a plan you can practise, prove and keep improving.
            </p>
            <div className="lp-actions">
              <Link href="/auth/signup" className="primary-link !min-h-12 !px-6 !text-[15px]">Find my starting point</Link>
              <a href="#journey" className="secondary-link !min-h-12 !px-6 !text-[15px]">See how it works</a>
            </div>
            <p className="lp-note">Start on the Free plan. Upgrade to StitchUp only if you want more.</p>
          </div>
          <div className="lp-hero-art">
            <StitchArt variant="hero" />
          </div>
        </section>

        <section id="journey" className="public-wrap lp-section" aria-labelledby="journey-title">
          <div className="lp-section-head">
            <h2 id="journey-title">From where you are to where you’re going.</h2>
            <p>Four steps, one thread. Each step uses your real results, so the plan changes as you do.</p>
          </div>
          <ol className="lp-steps">
            <li className="lp-step">
              <div className="lp-step-copy">
                <div className="lp-step-index"><span>1</span>Choose a direction</div>
                <h3>Pick the role you’re working toward.</h3>
                <p>Explore careers by field, compare what they ask for, and set one as your target. Change it later without losing your history.</p>
                <ul className="lp-step-tools"><li>Career explorer</li><li>Resume studio</li></ul>
              </div>
              <figure className="lp-frame">
                <div className="lp-frame-card">
                  <div className="lp-search"><Search size={16} aria-hidden="true" /> data</div>
                  <div className="mt-4">
                    {[["Data Analyst", "Data and analytics"], ["Business Analyst", "Business and operations"], ["Frontend Developer", "Software engineering"]].map(([name, field], index) => (
                      <div className="lp-row" key={name}>
                        <span className={`grid h-9 w-9 place-items-center rounded-lg ${index === 0 ? "bg-forest text-white" : "bg-paper-soft text-forest"}`}><Compass size={16} aria-hidden="true" /></span>
                        <span><strong className="font-semibold">{name}</strong><small>{field}</small></span>
                        <span className={`text-[13px] font-semibold ${index === 0 ? "text-forest" : "text-muted"}`}>{index === 0 ? "Target" : "Compare"}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <figcaption className="lp-frame-caption">Example from the Career explorer</figcaption>
              </figure>
            </li>

            <li className="lp-step">
              <div className="lp-step-copy">
                <div className="lp-step-index"><span>2</span>Measure the gap</div>
                <h3>See exactly what’s missing.</h3>
                <p>Short assessments score each skill against what your target role expects. Strengths stay visible, gaps become specific.</p>
                <ul className="lp-step-tools"><li>Daily assessment</li><li>Practice lab</li></ul>
              </div>
              <figure className="lp-frame">
                <div className="lp-frame-card">
                  <p className="lp-mini-title">Data Analyst</p>
                  <p className="mt-1 text-[13px] text-muted">Your score and the role’s target</p>
                  <div className="mt-5 grid gap-5">
                    {[["SQL", 62, 75], ["Spreadsheets", 81, 70], ["Statistics", 34, 65], ["Data visualisation", 48, 60]].map(([skill, score, target]) => (
                      <div key={skill as string}>
                        <div className="mb-2 flex justify-between text-[14px]">
                          <span className="font-medium">{skill}</span>
                          <span className="text-muted">{score} <span className="text-muted/70">/ target {target}</span></span>
                        </div>
                        <div className="lp-bar"><i style={{ width: `${score}%`, background: (score as number) >= (target as number) ? "var(--forest)" : "var(--sage)" }} /><b style={{ left: `${target}%` }} /></div>
                      </div>
                    ))}
                  </div>
                </div>
                <figcaption className="lp-frame-caption">Example scores, for illustration</figcaption>
              </figure>
            </li>

            <li className="lp-step">
              <div className="lp-step-copy">
                <div className="lp-step-index"><span>3</span>Follow the roadmap</div>
                <h3>Learn in the order that makes sense.</h3>
                <p>Your roadmap lays out skills by what they depend on, with curated resources for each. A skill completes when you pass its check, not when you click a link.</p>
                <ul className="lp-step-tools"><li>Learning roadmap</li><li>Practical studio</li></ul>
              </div>
              <figure className="lp-frame">
                <div className="lp-frame-card">
                  <ol className="lp-path">
                    <li><span className="lp-node" data-state="done"><Check size={16} aria-hidden="true" /></span><span className="font-medium">Spreadsheet foundations</span><span className="text-[13px] text-muted">Passed</span></li>
                    <li><span className="lp-node" data-state="active"><BrandMark size={18} /></span><span><span className="font-semibold">SQL joins and aggregation</span><small className="block text-[12.5px] text-muted">2 of 4 resources</small></span><span className="text-[13px] font-semibold text-forest">In progress</span></li>
                    <li><span className="lp-node" /><span className="font-medium">Statistics basics</span><span className="text-[13px] text-muted">Next</span></li>
                    <li><span className="lp-node"><Lock size={14} aria-hidden="true" /></span><span className="text-muted">Dashboard storytelling</span><span className="text-[13px] text-muted">Needs SQL</span></li>
                  </ol>
                </div>
                <figcaption className="lp-frame-caption">Example roadmap</figcaption>
              </figure>
            </li>

            <li className="lp-step">
              <div className="lp-step-copy">
                <div className="lp-step-index"><span>4</span>Show your work</div>
                <h3>Keep the evidence in one place.</h3>
                <p>Your Skill Passport gathers measured scores and completed practical work into a single record you can share with mentors and employers.</p>
                <ul className="lp-step-tools"><li>Learning progress</li><li>Skill Passport</li></ul>
              </div>
              <figure className="lp-frame">
                <div className="lp-passport">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-[13px] font-semibold text-moss">Skill Passport</p>
                      <p className="lp-mini-title mt-2">Your name</p>
                      <p className="text-[13px] text-muted">Working toward Data Analyst</p>
                    </div>
                    <span className="text-forest"><BrandMark size={40} /></span>
                  </div>
                  <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-[#e3d8c8] pt-5 text-[14px]">
                    {[["Spreadsheets", "Measured 81"], ["SQL", "Measured 62"], ["Practical work", "2 tasks reviewed"], ["Assessments", "14 completed"]].map(([label, value]) => (
                      <div key={label}><dt className="text-[12.5px] text-muted">{label}</dt><dd className="font-semibold">{value}</dd></div>
                    ))}
                  </dl>
                </div>
                <figcaption className="lp-frame-caption">Example passport</figcaption>
              </figure>
            </li>
          </ol>
        </section>

        <section id="tools" className="public-wrap lp-section" aria-labelledby="tools-title">
          <div className="lp-section-head">
            <h2 id="tools-title">Everything between today and the role.</h2>
            <p>Each tool feeds the same picture of your skills, so nothing you do is wasted.</p>
          </div>
          <ul className="lp-tools">
            {tools.map(({ icon: Icon, title, text, tier }) => (
              <li key={title}>
                <span className="icon-tile"><Icon size={18} strokeWidth={1.7} aria-hidden="true" /></span>
                <div>
                  <h3>{title}{tier && <span className="lp-tier">{tier}</span>}</h3>
                  <p>{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section id="sage" className="public-wrap" aria-labelledby="sage-title">
          <div className="lp-sage">
            <div className="relative">
              <h2 id="sage-title">Sage knows your plan, so its advice fits.</h2>
              <p>Sage is the AI guide inside SkillStitch. It reads your target role, scores and roadmap before it answers, and can hand you to a human mentor when one is assigned.</p>
              <ul>
                <li><Check size={16} aria-hidden="true" />Ask what to study next and why</li>
                <li><Check size={16} aria-hidden="true" />Talk through a job description or a tough topic</li>
                <li><Check size={16} aria-hidden="true" />Switch to your human mentor in the same space</li>
              </ul>
            </div>
            <div className="lp-chat" aria-label="Example conversation with Sage" role="img">
              <div className="lp-bubble" data-from="you">I have an hour tonight. What should I do?</div>
              <div className="lp-bubble" data-from="sage">
                Your <strong>Statistics</strong> score is the furthest from the Data Analyst target. Spend 40 minutes on the next roadmap resource, then take the 10-question check to see if it moved.
              </div>
              <div className="lp-bubble" data-from="you">And the other 20 minutes?</div>
              <div className="lp-bubble" data-from="sage">Today’s daily assessment. It keeps your streak and tells us where SQL stands.</div>
              <div className="lp-chat-input"><span>Ask Sage anything about your plan</span><span><SendHorizontal size={15} /></span></div>
            </div>
          </div>
        </section>

        <section className="public-wrap lp-section" aria-labelledby="plans-title">
          <div className="lp-section-head">
            <h2 id="plans-title">Start free. Go further with StitchUp.</h2>
            <p>The Free plan covers assessments, one roadmap and progress tracking. StitchUp adds deeper tools when you’re ready.</p>
          </div>
          <div className="lp-plans">
            <article className="lp-plan">
              <h3>Free</h3>
              <div className="lp-price"><strong>₹0</strong><span>always</span></div>
              <ul>
                {["Résumé analysis", "Basic skill gap analysis", "One active roadmap", "Daily assessments", "Limited Sage access"].map((item) => <li key={item}><Check size={15} aria-hidden="true" />{item}</li>)}
              </ul>
              <Link href="/auth/signup" className="secondary-link mt-7 w-full">Create a free account</Link>
            </article>
            <article className="lp-plan" data-featured="true">
              <h3>StitchUp</h3>
              <div className="lp-price"><strong>{formatPlanPrice("monthly")}</strong><span>per month, or {formatPlanPrice("yearly")} per year</span></div>
              <ul>
                {["Multiple saved roadmaps", "Job description matching and interview preparation", "Advanced practical projects", "Downloadable Skill Passport", "Higher Sage limits and detailed analytics"].map((item) => <li key={item}><Check size={15} aria-hidden="true" />{item}</li>)}
              </ul>
              <Link href="/pricing" className="primary-link mt-7 w-full">Compare plans</Link>
            </article>
          </div>
        </section>

        <section className="public-wrap lp-section" aria-labelledby="close-title">
          <div className="lp-close">
            <div>
              <h2 id="close-title">Your next role is a set of skills. Start with the first one.</h2>
              <div className="lp-actions">
                <Link href="/auth/signup" className="primary-link !min-h-12 !px-6 !text-[15px]">Find my starting point</Link>
                <Link href="/auth/login" className="ghost-link !min-h-12">I already have an account</Link>
              </div>
            </div>
          </div>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
