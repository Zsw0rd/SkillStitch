import Link from "next/link";
import type { Metadata } from "next";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Route,
  Sprout,
  Target,
} from "lucide-react";
import { Brand } from "@/components/Brand";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

export default function Home() {
  return (
    <main className="landing">
      <nav className="landing-nav" aria-label="Public navigation">
        <Brand />
        <div className="hidden md:flex items-center gap-8 text-xs text-muted">
          <a href="#how-it-works" className="hover:text-ink">
            The approach
          </a>
          <Link href="/pricing" className="hover:text-ink">Pricing</Link>
          <Link href="/auth/admin-login" className="hover:text-ink">
            For mentors & teams{" "}
            <ArrowUpRight size={12} className="inline ml-1" />
          </Link>
        </div>
        <div className="flex items-center gap-5">
          <Link href="/auth/login" className="text-xs font-semibold">
            Log in
          </Link>
          <Link
            href="/auth/signup"
            className="primary-link !px-4 !py-2.5 !text-xs"
          >
            Get started <ArrowUpRight size={14} />
          </Link>
        </div>
      </nav>
      <section className="landing-hero">
        <div>
          <h1 className="landing-headline">
            Big ambitions.
            <br />
            Small gaps.
            <br />
            <em>Let’s fill them.</em>
          </h1>
          <p className="max-w-md text-sm sm:text-base leading-8 text-muted">
            Turn “where do I start?” into a path forward. Understand your
            skills, practice with purpose, and grow toward the role you want.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-5">
            <Link
              href="/auth/signup"
              className="primary-link !bg-rust hover:!bg-ink"
            >
              Find my starting point <ArrowRight size={16} />
            </Link>
            <a
              href="#how-it-works"
              className="inline-flex items-center gap-2 text-xs font-semibold"
            >
              See the approach <ArrowDown size={14} />
            </a>
          </div>
        </div>
        <div
          className="landing-preview"
          aria-label="An illustrative learning plan"
        >
          <div className="panel p-6">
            <p className="eyebrow">Example learning plan</p>
            <h2 className="mt-4 text-2xl font-semibold tracking-tight">
              Frontend Developer
            </h2>
            <div className="mt-7 space-y-5">
              {[
                {
                  name: "Find your baseline",
                  desc: "A quick check of your current skills",
                  icon: CheckCircle2,
                  done: true,
                },
                {
                  name: "Build your foundations",
                  desc: "Focus on the skills that matter most",
                  icon: Target,
                  done: false,
                },
                {
                  name: "Put it into practice",
                  desc: "Learn. Check in. See yourself grow.",
                  icon: Sprout,
                  done: false,
                },
              ].map((s, i) => (
                <div key={s.name} className="flex gap-4">
                  <span
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${s.done ? "bg-forest text-white border-forest" : i === 1 ? "bg-lime border-lime text-forest" : "bg-paper border-line text-muted"}`}
                  >
                    <s.icon size={17} />
                  </span>
                  <div className="pt-0.5">
                    <div className="text-xs font-semibold">{s.name}</div>
                    <div className="text-[10px] text-muted mt-1.5">
                      {s.desc}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
      <section id="how-it-works" className="pb-12">
        <h2 className="mb-6 text-xl font-semibold">How SkillStitch works</h2>
        <div className="landing-method">
          {[
            {
              icon: FileText,
              title: "Start with your story.",
              text: "Choose a target role or bring your resume. Create a starting point that reflects where you are.",
            },
            {
              icon: ClipboardCheck,
              title: "Make the gaps visible.",
              text: "Take adaptive assessments, see your skills against role benchmarks, and know what to work on.",
            },
            {
              icon: Route,
              title: "Make your next move.",
              text: "Follow a focused roadmap, explore learning resources, and check in with your mentor as you grow.",
            },
          ].map((s) => (
            <article key={s.title}>
              <s.icon size={22} strokeWidth={1.5} className="mb-5 text-forest" />
              <h3 className="text-lg font-semibold">{s.title}</h3>
              <p className="mt-3 text-xs text-muted leading-6">{s.text}</p>
            </article>
          ))}
        </div>
      </section>
      <footer className="landing-footer">
        <span>
          © {new Date().getFullYear()} SkillStitch. Always a work in progress.
        </span>
        <div className="flex gap-6">
          <Link href="/pricing">Plans & billing</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/auth/login">
            Your workspace <ArrowUpRight size={11} className="inline" />
          </Link>
          <Link href="/auth/admin-login">
            Staff desk <ArrowUpRight size={11} className="inline" />
          </Link>
        </div>
      </footer>
    </main>
  );
}
