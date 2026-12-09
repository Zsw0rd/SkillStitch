"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, CheckCircle2, FileText, LockKeyhole, Send, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CareerLevel } from "@/lib/careerCatalog";
import { PracticalCaseInputs, PracticalCaseReferences } from "@/components/practical-case-inputs";
import { parsePracticalLinks } from "@/lib/practicalLinks";
import type { PracticalBrief, PracticalSubmission, PracticalWorkspace } from "@/lib/practical";

type Choice = {id: string; name: string; foundation: PracticalBrief; intermediate: PracticalBrief | null};
const date = (value: string) => new Date(value).toLocaleString(undefined, {dateStyle: "medium", timeStyle: "short"});
async function change(body: unknown) {
  const response = await fetch("/api/practical", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Could not save practical work.");
  return result;
}
export function PracticalStudio({initial, choices, initialRole, initialLevel, advancedAccess}: {initial: PracticalWorkspace; choices: Choice[]; initialRole: string; initialLevel: CareerLevel; advancedAccess: "available" | "upgrade" | "unavailable"}) {
  const [workspace, setWorkspace] = useState(initial);
  const [roleId, setRoleId] = useState(choices.some(role => role.id === initialRole) ? initialRole : choices[0].id);
  const [level, setLevel] = useState<CareerLevel>(initialLevel);
  const project = workspace.projects.find(item => item.role_id === roleId && item.level === level);
  const [content, setContent] = useState(project?.content || "");
  const [links, setLinks] = useState(project?.links.join("\n") || "");
  const [dirty, setDirty] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [linkError, setLinkError] = useState("");
  const linksField = useRef<HTMLTextAreaElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const focusFeedback = useRef(false);
  const writing = useRef(false);
  const [opened, setOpened] = useState<string | null>(null);
  const choice = choices.find(role => role.id === roleId)!;
  const brief = project?.brief || choice[level] || choice.foundation;
  const history = workspace.submissions.filter(item => item.project_id === project?.id);
  const canUseAdvanced = advancedAccess === "available";
  const readOnly = level === "intermediate" && !canUseAdvanced;
  useEffect(() => {
    if (!busy && (message || error) && focusFeedback.current) {
      focusFeedback.current = false;
      feedback.current?.focus();
    }
  }, [busy, error, message]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) {event.preventDefault(); event.returnValue = "";} };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function select(nextRole: string, nextLevel: CareerLevel) {
    if (writing.current) return;
    if (dirty) {
      setMessage(""); setError("Save your draft before changing activities.");
      requestAnimationFrame(() => feedback.current?.focus());
      return;
    }
    if (nextLevel === "intermediate" && !canUseAdvanced && !workspace.projects.some(item => item.role_id === nextRole && item.level === "intermediate")) nextLevel = "foundation";
    const existing = workspace.projects.find(item => item.role_id === nextRole && item.level === nextLevel);
    setRoleId(nextRole); setLevel(nextLevel); setContent(existing?.content || ""); setLinks(existing?.links.join("\n") || ""); setConsent(false); setError(""); setLinkError(""); setMessage(""); setOpened(null);
  }
  async function refresh() {
    const response = await fetch("/api/practical", {cache: "no-store"});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not refresh practical work.");
    setWorkspace(result);
  }
  async function save() {
    if (writing.current || readOnly) return;
    const parsed = parsePracticalLinks(links);
    if (parsed.error) {
      setError(""); setMessage(""); setLinkError(parsed.error);
      requestAnimationFrame(() => linksField.current?.focus());
      return;
    }
    writing.current = true; setLinkError(""); focusFeedback.current = true;
    setBusy("save"); setError(""); setMessage("");
    try {
      const result = await change({action: "save", ...(project ? {project_id: project.id} : {}), expected_version: project?.draft_version || 0, role_id: roleId, level, content, links: parsed.links});
      setWorkspace(current => ({...current, projects: [result.project, ...current.projects.filter(item => item.id !== result.project.id)]}));
      setContent(result.project.content); setLinks(result.project.links.join("\n")); setDirty(false); setConsent(false); setMessage("Draft saved privately. Your mentor has not received this version.");
    } catch (issue) {setError(issue instanceof Error ? issue.message : "Could not save your draft.");}
    finally {writing.current = false; setBusy("");}
  }
  async function submit() {
    if (writing.current || readOnly || !project || !workspace.mentor) return;
    writing.current = true; focusFeedback.current = true;
    setBusy("submit"); setError(""); setMessage("");
    try {
      await change({action: "submit", project_id: project.id, expected_version: project.draft_version, mentor_id: workspace.mentor.id, consent: true, request_id: crypto.randomUUID()});
      setConsent(false); await refresh(); setMessage("Saved evidence shared with your assigned mentor for review.");
    } catch (issue) {setError(issue instanceof Error ? issue.message : "Could not share this version.");}
    finally {writing.current = false; setBusy("");}
  }
  async function withdraw(submission: PracticalSubmission) {
    if (writing.current) return;
    writing.current = true; focusFeedback.current = true;
    setBusy(submission.id); setError(""); setMessage("");
    try {await change({action: "withdraw", submission_id: submission.id}); await refresh(); setMessage("Sharing withdrawn. This version and its feedback remain in your private history.");}
    catch (issue) {setError(issue instanceof Error ? issue.message : "Could not withdraw sharing.");}
    finally {writing.current = false; setBusy("");}
  }

  return <div className="practical-studio">
    <Link href="/roadmap" className="practical-back"><ArrowLeft size={15} /> Back to your atlas</Link>
    <header className="page-header">
      <div>
        <p className="eyebrow">Practical studio</p>
        <h1 className="page-title">Turn learning into something real.</h1>
        <p className="page-description">Build a small piece of work, explain your choices, and improve it with mentor feedback.</p>
      </div>
    </header>
    <nav aria-label="Guided practice tools" className="practical-tools">
      <Link href="/practical/sql" className="practical-tool" aria-label="Run a SQL challenge" aria-describedby="tool-sql"><strong>Run a SQL challenge <ArrowUpRight size={15} aria-hidden="true" /></strong><span id="tool-sql"><span className="practical-tool-type">SQL</span> · Write a query against synthetic order data.</span></Link>
      <Link href="/practical/spreadsheet" className="practical-tool" aria-label="Try spreadsheet practice" aria-describedby="tool-sheet"><strong>Try spreadsheet practice <ArrowUpRight size={15} aria-hidden="true" /></strong><span id="tool-sheet"><span className="practical-tool-type">Spreadsheet</span> · Build formulas on a fictional invoice ledger.</span></Link>
    </nav>
    {!workspace.available ? <section className="practical-notice" role="status"><h2>Practical work is being prepared</h2><p>Your existing learning and private reflections are available. This workspace will open once its database update is applied.</p><Link href="/careers" className="primary-link">Explore career activities</Link></section> : <>
      {workspace.demo && <p className="practical-notice">Disposable preview: work stays in this demo session. Live mentor sharing needs an assigned mentor.</p>}
      <div className="practical-selection">
        <label htmlFor="practical-career">
          Your activity
          <select id="practical-career" disabled={!!busy} value={roleId} onChange={event => select(event.target.value, level)}>
            {choices.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
          </select>
        </label>
        <label htmlFor="practical-level">
          Learning stage
          <select id="practical-level" disabled={!!busy} value={level} onChange={event => select(roleId, event.target.value as CareerLevel)}>
            <option value="foundation">Foundation</option>
            <option value="intermediate" disabled={!canUseAdvanced && !workspace.projects.some(item => item.role_id === roleId && item.level === "intermediate")}>Intermediate{!canUseAdvanced ? " · StitchUp" : ""}</option>
          </select>
        </label>
        <p>Viewing <strong>{choice.name}</strong>. Your career goal stays the same.</p>
      </div>
      {!canUseAdvanced && <p className="practical-notice">{advancedAccess === "unavailable" ? "Could not check your plan for intermediate projects." : <>Intermediate projects are included with <Link className="secondary-link" href="/pricing">StitchUp</Link>.</>}{readOnly && " You can review your saved work and withdraw shared evidence."}</p>}
      <div className="practical-layout"><aside className="practical-brief"><span className="practical-chip">Brief · {level === "foundation" ? "Foundation" : "Intermediate"} · Written project</span><h2>{brief.title}</h2><p className="practical-instructions">{brief.instructions}</p><PracticalCaseInputs inputs={brief.case_inputs} /><PracticalCaseReferences sources={brief.case_sources} /><div className="practical-deliverable"><FileText size={18} /><div><h3>What to produce</h3><p>{brief.deliverable}</p></div></div><h3>Review checklist</h3><ol className="practical-checklist">{brief.rubric.map((criterion, index) => <li key={index}><span>{String(index + 1).padStart(2, "0")}</span>{criterion}</li>)}</ol><p className="practical-fineprint">{brief.note}</p><p className="practical-fineprint">Brief {brief.version}. Submitted copies keep this rubric, even when the curriculum changes.</p></aside>
        {readOnly ? <section className="practical-editor"><h2 className="!font-sans !text-lg !font-semibold">Your saved evidence</h2><p className="practical-evidence-copy">{content || "There is no text in this draft."}</p>{project?.links.map(link => <a key={link} href={link} target="_blank" rel="noopener noreferrer" className="practical-project-link">{link}<ArrowUpRight size={14} /></a>)}</section> :
        <section className="practical-editor" aria-labelledby="evidence-heading" aria-busy={!!busy}><div className="practical-section-heading"><div><p className="practical-eyebrow">Your workbench</p><h2 id="evidence-heading">Show your thinking.</h2></div><span className="practical-chip"><LockKeyhole size={13} /> {dirty ? "Unsaved changes" : "Private draft"}</span></div><p>Describe your work, decisions, results and what you would improve. Use fictional or anonymized examples.</p><label className="practical-field" htmlFor="practical-evidence"><span id="practical-evidence-label">Evidence and explanation</span><textarea disabled={!!busy} id="practical-evidence" aria-labelledby="practical-evidence-label" aria-describedby="practical-evidence-help" rows={12} maxLength={12000} value={content} onChange={event => {setContent(event.target.value); setDirty(true); setConsent(false); setMessage("");}} placeholder="What did you create? Why did you choose this approach? What happened, and what would you change?" /><span id="practical-evidence-help" className="practical-field-hint">{content.length.toLocaleString()} / 12,000 characters · at least 40 to share</span></label><label className="practical-field" htmlFor="practical-links"><span id="practical-links-label">Project links <span className="font-normal text-muted">(optional)</span></span><textarea ref={linksField} disabled={!!busy} aria-invalid={!!linkError || undefined} id="practical-links" aria-labelledby="practical-links-label" rows={3} value={links} onChange={event => {setLinks(event.target.value); setDirty(true); setConsent(false); setLinkError(""); setMessage("");}} placeholder="https://example.com/your-project" aria-describedby={linkError ? "practical-link-help practical-link-error" : "practical-link-help"} /><span id="practical-link-help" className="practical-field-hint">Up to 3 public HTTPS links, one per line. Check link permissions before sharing. SkillStitch does not copy linked files.</span>{linkError && <span id="practical-link-error" className="practical-field-error">{linkError}</span>}</label><div className="practical-save-row"><Button onClick={save} loading={busy === "save"} disabled={!!busy || (!dirty && !!project)}>Save private draft</Button><span>{project ? `Saved ${date(project.updated_at)}` : "Only you can see your draft"}</span></div><div className="practical-editor-feedback">{(message || error) && <p ref={feedback} tabIndex={-1} role={error ? "alert" : "status"} className={error ? "practical-error" : "practical-success"}>{!error && <CheckCircle2 size={17} />}{error || message}</p>}</div>
          <div className="practical-sharing"><ShieldCheck size={22} /><div><h3>Ready for a second pair of eyes?</h3>{workspace.mentor ? <><p>Share a saved copy with <strong>{workspace.mentor.name}</strong>. Draft edits stay private until you share another version.</p><label className="practical-consent"><input type="checkbox" checked={consent} disabled={dirty || !project || !!busy} onChange={event => setConsent(event.target.checked)} />I agree to share this evidence, its links and this rubric with my currently assigned mentor.</label><Button variant="soft" onClick={submit} loading={busy === "submit"} disabled={!!busy || !consent || dirty || !project || content.trim().length < 40}><Send size={15} /> Share for review</Button>{dirty && <p className="practical-field-hint">Save and review your changes before sharing.</p>}</> : <p>No mentor is assigned yet. You can keep building privately; an administrator can arrange an assignment. Nothing is shared automatically.</p>}</div></div>
          <p className="practical-fineprint">Practical feedback is separate from quiz scores and XP. A positive review applies to this activity; it is not a professional qualification. Private Career explorer reflections are never imported here.</p>
        </section>}</div>

      <section className="practical-history"><div className="practical-section-heading"><div><p className="practical-eyebrow">Iteration log</p><h2>Every version tells a story.</h2></div><span className="practical-chip">{history.length} shared {history.length === 1 ? "version" : "versions"}</span></div>{history.length === 0 ? <p className="practical-empty">Your shared versions and mentor feedback will appear here. Your draft stays above, ready when you are.</p> : history.map(submission => {
        const review = workspace.reviews.find(item => item.submission_id === submission.id);
        return <article className="practical-history-item" key={submission.id}><button className="practical-history-toggle" aria-expanded={opened === submission.id} onClick={() => setOpened(opened === submission.id ? null : submission.id)}><span><strong>Version {submission.revision}</strong><small>{date(submission.submitted_at)} · {submission.mentor_name}</small></span><span className={`practical-status ${review?.verdict === "ready" ? "is-ready" : ""}`}>{submission.withdrawn_at ? "Sharing withdrawn" : review?.verdict === "ready" ? "Reviewed · ready" : review ? "Feedback to apply" : "Awaiting feedback"}</span></button>{opened === submission.id && <div className="practical-history-body"><p className="practical-evidence-copy">{submission.content}</p>{submission.links.map(link => <a key={link} href={link} target="_blank" rel="noopener noreferrer" className="practical-project-link">{link}<ArrowUpRight size={14} /></a>)}{review && <section className="practical-feedback"><h3>{review.mentor_name}’s feedback</h3><p className="practical-evidence-copy">{review.feedback}</p><ol>{review.criteria.map(item => <li key={item.criterion}><strong>{submission.brief.rubric[item.criterion]}</strong><span className="practical-field-hint">{item.judgement.replaceAll("_", " ")}</span>{item.comment && <p>{item.comment}</p>}</li>)}</ol><p className="practical-field-hint">Reviewed {date(review.created_at)}. Apply feedback in your private draft, save, then share a new version.</p></section>}{!submission.withdrawn_at && <Button variant="ghost" onClick={() => withdraw(submission)} disabled={!!busy} loading={busy === submission.id}>Withdraw mentor access to this version</Button>}</div>}</article>;
      })}</section>
    </>}
  </div>;
}
