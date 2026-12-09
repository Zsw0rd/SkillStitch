"use client";
import { useRef, useState } from "react";
import {
  ArrowRight,
  GraduationCap,
  ShieldCheck,
} from "lucide-react";
import { demoCareerProfiles, careerCatalogue } from "@/lib/careerCatalog";
import { PublicNav } from "@/components/PublicNav";
import { PublicFooter } from "@/components/PublicFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
export function DemoEntry({ entryKey }: { entryKey: string }) {
  const [role, setRole] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const submitting = useRef(false);
  async function start(staff = false) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/demo/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: entryKey,
          role,
          staff,
          ...(staff ? { email, password } : {}),
        }),
        signal: AbortSignal.timeout(20000),
      });
      const result = await response.json().catch(() => {
        throw new Error("The demo server could not respond. Please try again.");
      });
      if (!response.ok) throw new Error(result.error);
      window.location.assign(result.redirect || "/resume");
    } catch (e: any) {
      setError(
        e instanceof TypeError || e.name === "TimeoutError"
          ? "Cannot reach the local demo server. Please try again once it is available."
          : e.message,
      );
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="public-shell">
      <PublicNav />
      <main id="main-content" className="public-wrap pb-12 pt-14">
        <header className="page-header !mb-10">
          <div>
            <p className="eyebrow mb-3">A private look inside</p>
            <h1 className="page-title">Take a look around.</h1>
            <p className="page-description">
              Experience how SkillStitch brings learning, progress, and guidance
              together. Each demo starts fresh.
            </p>
          </div>
        </header>
        {error && (
          <p role="alert" className="callout mb-6" data-tone="danger">
            {error}
          </p>
        )}
        <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr]">
          <section className="panel p-7 md:p-9" aria-labelledby="demo-learner">
            <span className="icon-tile">
              <GraduationCap size={20} />
            </span>
            <p className="eyebrow mt-6 mb-2">The learner experience</p>
            <h2 id="demo-learner" className="font-display font-bold text-[28px] leading-tight">
              A path from here to what’s next.
            </h2>
            <p className="mt-3 text-[15px] leading-7 text-muted">
              Bring a resume, take an assessment, explore a roadmap, and see how
              your skills take shape. No account needed.
            </p>
            <p className="mb-3 mt-7 text-[13px] font-semibold">
              Choose a direction to explore
            </p>
            <label htmlFor="demo-career" className="sr-only">Career foundation</label>
            <select id="demo-career" value={role} onChange={event => setRole(Number(event.target.value))} disabled={busy} className="min-h-12 w-full rounded-xl border border-line-strong bg-surface px-4 text-[15px] outline-none transition focus:border-forest focus:ring-4 focus:ring-forest/10">
              {["technical", "business", "hybrid"].map(kind => <optgroup key={kind} label={kind === "technical" ? "Technical foundations" : kind === "business" ? "Non-technical foundations" : "Product & design foundations"}>{demoCareerProfiles.map((career, index) => ({career, index})).filter(({career}) => career.release_status === "pilot" && careerCatalogue.families.find(f => f.key === career.family)?.kind === kind).map(({career, index}) => <option key={career.id} value={index}>{career.name}</option>)}</optgroup>)}
            </select>
            <p className="mt-3 text-[13px] leading-6 text-muted">Start with one of {demoCareerProfiles.filter(career => career.release_status === "pilot").length} pilot foundations. Career explorer includes 60 profiles and lets you add a personal goal.</p>
            <Button
              loading={busy}
              onClick={() => void start()}
              size="lg"
              className="mt-6 w-full"
            >
              {busy ? (
                "Opening your workspace…"
              ) : (
                <>
                  Explore as a learner
                  <ArrowRight size={15} />
                </>
              )}
            </Button>
          </section>
          <section className="panel-quiet p-7 md:p-9" aria-labelledby="demo-staff">
            <span className="icon-tile">
              <ShieldCheck size={20} />
            </span>
            <p className="eyebrow mt-6 mb-2">The staff experience</p>
            <h2 id="demo-staff" className="font-display font-bold text-[28px] leading-tight">
              See the other side of growth.
            </h2>
            <p className="mt-3 text-[15px] leading-7 text-muted">
              Explore a sample community of six learners and two mentors, with
              progress, assignments, and conversations.
            </p>
            <form
              className="mt-7 space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                void start(true);
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="demo-email">Demo email</Label>
                <Input
                  id="demo-email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Your staff demo email"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="demo-password">Demo password</Label>
                <Input
                  id="demo-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Your demo password"
                />
              </div>
              <Button
                disabled={busy}
                variant="secondary"
                size="lg"
                className="mt-2 w-full"
                type="submit"
              >
                Open the staff desk
                <ArrowRight size={15} />
              </Button>
            </form>
            <p className="mt-5 text-[13px] leading-6 text-muted">
              Use the demo credentials provided to you. Each staff login opens an
              independent temporary workspace. Sample conversations are
              simulations.
            </p>
          </section>
        </div>
        <details className="mt-8 border-t border-line pt-5 text-sm text-muted">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-ink">
            How temporary workspaces handle your data
          </summary>
          <p className="mt-2 max-w-prose leading-7">
            Demo data is held in temporary server memory. Ending the demo clears
            it immediately. Closing all demo tabs clears it after a short grace
            period; a lost connection expires within about a minute. Sessions last
            at most two hours. Changes are not shared between logins. The AI
            mentor uses Gemini, so messages you send to it leave this device.
          </p>
        </details>
      </main>
      <PublicFooter />
    </div>
  );
}
