"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { BarChart3, Briefcase, Calculator, Cloud, Compass, Handshake, LifeBuoy, Megaphone, MessagesSquare, Network, Palette, ShieldCheck, Table2, Users, Wrench, BookOpen, Check, ChevronRight, Circle, ClipboardCheck, Code2, ExternalLink, GitBranch, Globe2, Layers3, LocateFixed, Lock, Gauge, Sparkles, Maximize2, Minimize2, Minus, Plus, RotateCcw, X } from "lucide-react";
import { FocusDialog } from "@/components/FocusDialog";
import { RoadmapResourceNotices } from "./resource-notices";
import { isUngradedResource } from "@/lib/resourceLearningScope";
import { activateModal, trapTabKey } from "@/lib/focusManagement";
import { careerSkillForName } from "@/lib/careerCatalog";
import { cn } from "@/components/ui/cn";
import { ATLAS_NODE_SIZE, ATLAS_RESOURCE_HEIGHT, ATLAS_RESOURCE_WIDTH, createAtlasLayout, fitAtlas, zoomAtlas } from "@/lib/atlasLayout";
import type { CourseAssessment, RoadmapCourse, SkillNode } from "./types";

type Camera = { x: number; y: number; scale: number };
type Props = {
  roleName: string;
  skills: SkillNode[];
  selectedSkillId: string | null;
  latestAssessmentByCourse: Map<string, CourseAssessment>;
  onSelectSkill: (id: string) => void;
  onOpenSkillAssessment: (name: string, id: string) => void;
  onOpenCourseAssessment: (course: RoadmapCourse, name: string, id: string) => void;
  onGenerateResources: () => void;
  generatingResources: boolean;
  focusSkillRequest?: number;
  recommendedSkillId?: string | null;
  /** LEARNING_V2_ADAPTIVE: link to the ability-targeted skill check. */
  adaptiveChecks?: boolean;
};

function skillIcon(name: string) {
  if (/git|version/i.test(name)) return GitBranch;
  if (/web|front/i.test(name)) return Globe2;
  if (/sql/i.test(name)) return Layers3;
  if (/cloud/i.test(name)) return Cloud;
  if (/security/i.test(name)) return ShieldCheck;
  if (/network/i.test(name)) return Network;
  if (/spreadsheet/i.test(name)) return Table2;
  const category = careerSkillForName(name)?.category;
  return ({Data: BarChart3, Finance: Calculator, People: Users, Sales: Handshake, Service: LifeBuoy, Marketing: Megaphone, Shared: MessagesSquare, Creative: Palette, Design: Palette, Engineering: Wrench, Business: Briefcase, Operations: Briefcase, Product: Compass, Tools: Wrench} as Record<string, typeof Code2>)[category || ""] || Code2;
}

function LessonPips({ done, total }: { done: number; total: number }) {
  if (!total) return null;
  const shown = Math.min(total, 10);
  const filled = Math.round(done / total * shown);
  return <span className="atlas-lesson-pips" aria-hidden="true">{Array.from({ length: shown }, (_, index) => <i key={index} className={index < filled ? "is-done" : undefined} />)}</span>;
}

/** Point on the connector just outside a node, so the arrival end of each line stays visible. */
function edgePoint(x: number, y: number, dx: number, dy: number, inset: number) {
  const length = Math.hypot(dx, dy) || 1;
  return { x: x - dx / length * inset, y: y - dy / length * inset };
}

function safeResourceUrl(url: string | null) {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

export function LearningAtlas({ roleName, skills, selectedSkillId, latestAssessmentByCourse, onSelectSkill, onOpenSkillAssessment, onOpenCourseAssessment, onGenerateResources, generatingResources, focusSkillRequest = 0, recommendedSkillId = null, adaptiveChecks = false }: Props) {
  const sectionRef = useRef<HTMLElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(true);
  const [resourceId, setResourceId] = useState<string | null>(null);
  const [showResources, setShowResources] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [visited, setVisited] = useState<Set<string>>(() => new Set());
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
  const cameraRef = useRef(camera);
  const focusNextBranch = useRef(false);
  const previousFocusRequest = useRef(0);
  const dragRef = useRef<{ id: number; x: number; y: number; camera: Camera } | null>(null);
  const skill = skills.find(item => item.skill_id === selectedSkillId) || skills[0];
  const teachingCourses = skill?.courses.filter(course => !isUngradedResource(course.url));
  const suggestedCourse = teachingCourses?.find(course => !course.completed) || teachingCourses?.[0] || skill?.courses[0];
  const course = skill?.courses.find(item => item.id === resourceId) || suggestedCourse;
  const courseUrl = safeResourceUrl(course?.url || null);
  const layout = useMemo(() => createAtlasLayout(skills.map(item => ({ id: item.skill_id, resourceIds: expanded && item.skill_id === skill?.skill_id ? item.courses.map(course => course.id) : [] })), skill?.skill_id || null), [skills, skill?.skill_id, expanded]);

  const updateCamera = useCallback((next: Camera) => {
    cameraRef.current = next;
    setCamera(next);
  }, []);
  const restoreMapFocus = useCallback(() => {
    const target = sectionRef.current?.querySelector<HTMLButtonElement>('[data-atlas-expand]');
    if (target && !target.closest("[inert]")) target.focus();
  }, []);

  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(node);
    return () => observer.disconnect();
  }, [fullscreen]);

  const fit = useCallback(() => {
    if (!size.width || !size.height) return;
    updateCamera(fitAtlas(layout.bounds, size.width, size.height));
  }, [layout.bounds, size, updateCamera]);

  useEffect(() => {
    if (!size.width || !size.height) return;
    if ((size.width < 650 || focusNextBranch.current || previousFocusRequest.current !== focusSkillRequest) && layout.selected) {
      focusNextBranch.current = false;
      previousFocusRequest.current = focusSkillRequest;
      // A phone starts at a readable branch, with the overview one tap away.
      const scale = .72;
      updateCamera({ scale, x: size.width / 2 - layout.selected.x * scale, y: size.height * .40 - layout.selected.y * scale });
    } else {
      updateCamera(fitAtlas(layout.bounds, size.width, size.height));
    }
  }, [layout, size, updateCamera, focusSkillRequest]);

  useEffect(() => {
    if (!fullscreen) return;
    const section = sectionRef.current;
    if (!section) return;
    const modal = activateModal(section);
    viewportRef.current?.focus();
    const escape = (event: globalThis.KeyboardEvent) => {
      if (!modal.isCurrent()) return;
      if (event.key === "Escape") setFullscreen(false);
      trapTabKey(event, section);
    };
    document.addEventListener("keydown", escape);
    return () => {
      modal.release();
      document.removeEventListener("keydown", escape);
      requestAnimationFrame(restoreMapFocus);
    };
  }, [fullscreen, restoreMapFocus]);

  const zoom = useCallback((factor: number, point = { x: size.width / 2, y: size.height / 2 }) => {
    const current = cameraRef.current;
    const nextScale = Math.min(1.8, Math.max(.2, current.scale * factor));
    updateCamera(zoomAtlas(current, nextScale, point));
  }, [size, updateCamera]);

  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = node.getBoundingClientRect();
      zoom(Math.exp(-event.deltaY * .003), { x: event.clientX - rect.left, y: event.clientY - rect.top });
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [zoom]);

  function chooseSkill(id: string) {
    if (id !== skill?.skill_id) focusNextBranch.current = true;
    onSelectSkill(id);
    setResourceId(null);
    setExpanded(true);
    if (id === skill?.skill_id && cameraRef.current.scale < .6) {
      const node = layout.nodes.find(item => item.id === id);
      if (node) updateCamera({ scale: .8, x: size.width / 2 - node.x * .8, y: size.height * .42 - node.y * .8 });
    }
  }

  function beginPan(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button, a, input, select")) return;
    event.currentTarget.focus({ preventScroll: true });
    dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, camera: cameraRef.current };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  }

  function movePan(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    updateCamera({ ...drag.camera, x: drag.camera.x + event.clientX - drag.x, y: drag.camera.y + event.clientY - drag.y });
  }

  function endPan(event: PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    dragRef.current = null;
    setDragging(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return;
    const directions: Record<string, [number, number]> = { ArrowLeft: [70, 0], ArrowRight: [-70, 0], ArrowUp: [0, 70], ArrowDown: [0, -70] };
    if (directions[event.key]) {
      event.preventDefault();
      const [dx, dy] = directions[event.key];
      updateCamera({ ...cameraRef.current, x: cameraRef.current.x + dx, y: cameraRef.current.y + dy });
    } else if (["+", "=", "-", "0", "Home"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "0" || event.key === "Home") fit();
      else zoom(event.key === "-" ? 1 / 1.2 : 1.2);
    }
  }

  function launchAssessment(target?: RoadmapCourse) {
    if (!skill) return;
    setFullscreen(false);
    setShowResources(false);
    if (target) onOpenCourseAssessment(target, skill.name, skill.skill_id);
    else onOpenSkillAssessment(skill.name, skill.skill_id);
  }

  function seePoint(x: number, y: number) {
    const current = cameraRef.current;
    const px = x * current.scale + current.x, py = y * current.scale + current.y;
    if (px < 100 || px > size.width - 100 || py < 70 || py > size.height - 80)
      updateCamera({ ...current, x: size.width / 2 - x * current.scale, y: size.height / 2 - y * current.scale });
  }

  if (!skill) return null;
  const bounds = layout.bounds;
  const mapWidth = bounds.right - bounds.left, mapHeight = bounds.bottom - bounds.top;
  const compact = camera.scale < .45;
  const DockIcon = skillIcon(skill.name);

  const content = (
    <section className={cn("learning-atlas", fullscreen && "atlas-fullscreen")} ref={sectionRef} role={fullscreen ? "dialog" : undefined} aria-modal={fullscreen || undefined} tabIndex={fullscreen ? -1 : undefined} aria-label={fullscreen ? "Expanded learning atlas" : "Your learning atlas"}>
      <div className="atlas-map-wrap">
        <div className="atlas-legend" aria-label="Map legend">
          <span><Gauge size={13} className="atlas-legend-ring" /> Ring: knowledge score</span>
          <span><Check size={13} className="atlas-legend-check" /> Completed resource</span>
          <span><Circle size={13} className="atlas-legend-current" /> Recommended next</span>
          <span><Circle size={13} className="atlas-legend-muted" strokeDasharray="3 3" /> Not assessed</span>
          {skills.some(item => item.assessable === false) && <span className="atlas-legend-extra"><Lock size={13} className="atlas-legend-muted" /> Knowledge check pending</span>}
        </div>
        <div className="atlas-mobile-branches">
          <label htmlFor="atlas-branch">Explore a skill</label>
          <select id="atlas-branch" value={skill.skill_id} onChange={event => chooseSkill(event.target.value)}>
            {skills.map(item => <option key={item.skill_id} value={item.skill_id}>{item.name}</option>)}
          </select>
        </div>

        <div ref={viewportRef} className={cn("atlas-viewport", dragging && "is-panning", compact && "is-overview")} tabIndex={0} role="region" aria-label="Interactive skill map. Arrow keys pan. Plus and minus zoom. Zero fits the map." onKeyDown={onKeyDown} onPointerDown={beginPan} onPointerMove={movePan} onPointerUp={endPan} onPointerCancel={endPan}>
          <div className="atlas-world" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`, "--atlas-scale": camera.scale } as CSSProperties}>
            <svg className="atlas-connections" style={{ left: bounds.left, top: bounds.top }} width={mapWidth} height={mapHeight} viewBox={`${bounds.left} ${bounds.top} ${mapWidth} ${mapHeight}`} aria-hidden="true">
              <ellipse cx="0" cy="0" rx={layout.radius} ry={layout.radius * .78} className="atlas-orbit" />
              <ellipse cx="0" cy="0" rx={layout.radius + 34} ry={layout.radius * .78 + 34} className="atlas-orbit atlas-orbit-outer" />
              {layout.nodes.map(node => {
                const item = skills.find(entry => entry.skill_id === node.id);
                const state = cn(node.id === skill.skill_id && "is-selected", item?.assessable === false && "is-practical");
                const end = edgePoint(node.x, node.y, node.x * .25, node.y * .14, ATLAS_NODE_SIZE / 2 + 4);
                return <g key={node.id}>
                  <path d={`M 0 0 C ${node.x * .3} ${node.y * .1}, ${node.x * .75} ${node.y * .86}, ${node.x} ${node.y}`} className={cn("atlas-connection", state)} />
                  <circle cx={end.x} cy={end.y} r={4} className={cn("atlas-connection-end", state)} />
                </g>;
              })}
              {layout.selected && layout.resources.map(node => {
                const resource = skill.courses.find(item => item.id === node.id);
                const done = !!resource?.completed && !isUngradedResource(resource.url);
                const side = node.x >= layout.selected!.x ? -1 : 1;
                return <g key={node.id}>
                  <path d={`M ${layout.selected!.x} ${layout.selected!.y} C ${(layout.selected!.x + node.x) / 2} ${layout.selected!.y}, ${(layout.selected!.x + node.x) / 2} ${node.y}, ${node.x} ${node.y}`} className={cn("atlas-resource-connection", done && "is-completed")} />
                  <circle cx={node.x + side * (ATLAS_RESOURCE_WIDTH / 2 + 3)} cy={node.y} r={3.5} className={cn("atlas-connection-end", done && "is-selected")} />
                </g>;
              })}
            </svg>

            <div className="atlas-goal" style={{ left: -85, top: -83 }}>
              <Compass size={29} strokeWidth={1.5} />
              <span className="atlas-goal-name">{roleName}</span>
              <span className="atlas-goal-label">Your goal</span>
            </div>

            {layout.nodes.map(node => {
              const item = skills.find(item => item.skill_id === node.id)!;
              const Icon = skillIcon(item.name);
              const active = item.skill_id === skill.skill_id;
              const ring = 2 * Math.PI * 99;
              const practical = item.assessable === false;
              const recommended = !practical && item.skill_id === recommendedSkillId;
              return (
                <div className={cn("atlas-skill", active && "is-selected", !item.assessed && "is-unassessed", practical && "is-practical")} key={node.id} style={{ left: node.x - ATLAS_NODE_SIZE / 2, top: node.y - ATLAS_NODE_SIZE / 2 }}>
                  <button className="atlas-skill-disc" aria-label={`${item.name}. ${item.assessed ? `Skill score ${item.score}%` : "Not assessed"}. ${item.completedCourses} of ${item.totalCourses} lessons completed.`} aria-pressed={active} onClick={() => chooseSkill(item.skill_id)} onFocus={() => seePoint(node.x, node.y)}>
                    <svg className="atlas-score-ring" viewBox="0 0 216 216" aria-hidden="true">
                      <circle cx="108" cy="108" r="104" className="atlas-ring-outline" />
                      <circle cx="108" cy="108" r="99" className="atlas-ring-track" />
                      {item.assessed && <circle cx="108" cy="108" r="99" className="atlas-ring-score" strokeDasharray={`${ring * item.skillProgress / 100} ${ring}`} transform="rotate(-90 108 108)" />}
                    </svg>
                    {recommended && <span className="atlas-skill-flag" aria-hidden="true"><Sparkles size={12} />Recommended</span>}
                    {practical && <span className="atlas-skill-flag is-practical" aria-hidden="true"><Lock size={12} />Check pending</span>}
                    <Icon className="atlas-skill-icon" size={24} strokeWidth={1.5} />
                    <span className="atlas-skill-name">{item.name}</span>
                    <span className={cn("atlas-score-label", item.assessed && "is-scored")}>{item.assessed ? <><Gauge size={13} />Knowledge {item.skillProgress}%</> : practical ? "Practical review" : "Not assessed"}</span>
                    <span className="atlas-resource-count"><LessonPips done={item.completedCourses} total={item.totalCourses} /><span>{item.totalCourses ? <>Lessons <strong>{item.completedCourses}/{item.totalCourses}</strong> complete</> : "No lessons yet"}</span></span>
                  </button>
                  <button className="atlas-expand" aria-expanded={active && expanded} onClick={() => { if (active) setExpanded(value => !value); else chooseSkill(item.skill_id); }}>
                    {active && expanded ? "Collapse branch" : "Expand branch"}<ChevronRight size={15} aria-hidden="true" className={active && expanded ? "rotate-90" : ""} />
                  </button>
                </div>
              );
            })}

            {layout.resources.map(node => {
              const resource = skill.courses.find(item => item.id === node.id)!;
              const guide = isUngradedResource(resource.url);
              const recommended = suggestedCourse?.id === resource.id && !resource.completed && !guide;
              const current = course?.id === resource.id;
              return (
                <button key={node.id} className={cn("atlas-resource", resource.completed && !guide && "is-completed", recommended && "is-next", current && "is-current", guide && "is-guide")} style={{ left: node.x - ATLAS_RESOURCE_WIDTH / 2, top: node.y - ATLAS_RESOURCE_HEIGHT / 2 }} aria-pressed={current} onClick={() => setResourceId(resource.id)} onFocus={() => seePoint(node.x, node.y)} title={resource.title}>
                  <span className="atlas-resource-icon">{resource.completed && !guide ? <Check size={18} strokeWidth={2.5} /> : <BookOpen size={18} strokeWidth={1.7} />}</span>
                  <span className="atlas-resource-text"><strong>{resource.title}</strong><span>{guide ? "Ungraded guide" : resource.completed ? "Completed" : recommended ? "Recommended next" : latestAssessmentByCourse.has(resource.id) || visited.has(resource.id) ? "In progress" : "Available to explore"}</span></span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              );
            })}
            {layout.more && <button className="atlas-more-resources" style={{left:layout.more.x - 103, top:layout.more.y}} onClick={() => setShowResources(true)}>View all {skill.totalCourses} resources<ChevronRight size={14} /></button>}
          </div>
        </div>

        <button className="atlas-minimap" onClick={fit} aria-label="Map overview: fit all skills" title="See the whole atlas">
          <svg viewBox={`${bounds.left - 40} ${bounds.top - 40} ${mapWidth + 80} ${mapHeight + 80}`} aria-hidden="true">
            {layout.nodes.map(node => <line key={node.id} x1="0" y1="0" x2={node.x} y2={node.y} stroke={node.id === skill.skill_id ? "#234d43" : "#a8c0b5"} strokeWidth="7" strokeLinecap="round" />)}
            {layout.nodes.map(node => <circle key={node.id} cx={node.x} cy={node.y} r="58" fill={node.id === skill.skill_id ? "#e3ece7" : "#fdfbf8"} stroke={node.id === skill.skill_id ? "#234d43" : "#a8c0b5"} strokeWidth="8" />)}
            <circle cx="0" cy="0" r="30" fill="#234d43" />
            <rect x={-camera.x / camera.scale} y={-camera.y / camera.scale} width={size.width / camera.scale} height={size.height / camera.scale} rx="10" fill="none" stroke="#397065" strokeWidth="5" strokeDasharray="14 10" />
          </svg>
        </button>
        <div className="atlas-map-tools" aria-label="Map controls">
          <button onClick={fit} aria-label="Fit whole map" title="Fit map (0)"><LocateFixed size={17} /><span>Fit</span></button>
          <span className="atlas-tool-divider" />
          <button onClick={() => zoom(1 / 1.2)} disabled={camera.scale <= .2} aria-label="Zoom out" title="Zoom out (-)"><Minus size={18} /></button>
          <output aria-label="Map zoom">{Math.round(camera.scale * 100)}%</output>
          <button onClick={() => zoom(1.2)} disabled={camera.scale >= 1.8} aria-label="Zoom in" title="Zoom in (+)"><Plus size={18} /></button>
          <span className="atlas-tool-divider" />
          <button data-atlas-expand onClick={() => setFullscreen(value => !value)} aria-label={fullscreen ? "Exit expanded map" : "Expand map"} title={fullscreen ? "Exit expanded map (Esc)" : "Expand map"}>{fullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}</button>
        </div>
        <span className="atlas-pan-hint">Drag to explore · Ctrl / ⌘ + scroll to zoom</span>
      </div>

      <div className="atlas-context-dock" aria-live="polite" aria-atomic="false">
        {skill.assessable === false && <Link href="/careers" className="atlas-secondary-action">Open practical career activity ↗</Link>}
        <div className="atlas-dock-skill"><DockIcon aria-hidden="true" strokeWidth={1.6} /><div><strong>{skill.name}</strong><span>{skill.assessable === false ? "Specialist practice · review needed" : skill.assessed ? `Knowledge score ${skill.skillProgress}%` : "Knowledge not assessed"}</span></div></div>
        <div className="atlas-dock-resource">
          {course ? <><span className={cn("atlas-status-tag", course.completed && !isUngradedResource(course.url) && "is-completed", !course.completed && !isUngradedResource(course.url) && suggestedCourse?.id === course.id && "is-next")}>{isUngradedResource(course.url) ? "Ungraded guide" : course.completed ? <><Check size={12} strokeWidth={3} aria-hidden="true" />Completed resource</> : suggestedCourse?.id === course.id ? "Recommended next" : "Selected resource"}</span><strong title={course.title}>{course.title}</strong><span>{course.provider || "Learning resource"}{course.estimated_hours ? ` · ~${course.estimated_hours} h` : ""}</span></> : <><strong>A new branch, ready to grow.</strong><span>{skill.assessable === false ? "Dedicated resources and knowledge checks are pending. Start with the practical career activity." : "Find learning resources for this skill, or start with a knowledge assessment."}</span></>}
        </div>
        <button className="atlas-dock-progress" onClick={() => setShowResources(true)} aria-label={`View all ${skill.courses.length} resources for ${skill.name}`}><Layers3 size={18} aria-hidden="true" /><span><strong>{skill.completedCourses} of {skill.totalCourses} lessons completed</strong>View all resources</span><ChevronRight size={16} aria-hidden="true" /></button>
        <div className="atlas-dock-actions">
          <button className="atlas-secondary-action" disabled={skill.assessable === false} onClick={() => void launchAssessment()}><ClipboardCheck size={17} /><span>{skill.assessable === false ? "Knowledge check pending" : "Take knowledge assessment"}</span></button>
          {courseUrl ? <a className="atlas-primary-action" href={courseUrl} target="_blank" rel="noopener noreferrer" onClick={() => setVisited(ids => new Set(ids).add(course!.id))}>Open resource<ExternalLink size={16} /></a> : <button className="atlas-primary-action" disabled={generatingResources || !!course || skill.assessable === false} onClick={onGenerateResources}>{generatingResources ? "Finding resources…" : course ? "No resource link" : skill.assessable === false ? "Resources pending" : "Find resources"}<ChevronRight size={16} /></button>}
        </div>
        {adaptiveChecks && skill.assessable !== false && <Link href={`/skill-check/${skill.skill_id}`} className="mt-2 inline-flex min-h-9 items-center gap-1 text-[13px] font-semibold text-forest underline-offset-4 hover:underline">Try an adaptive skill check<ChevronRight size={14} aria-hidden="true" /></Link>}
      </div>

      {showResources && <div className="atlas-resource-overlay" onClick={event => { if (event.target === event.currentTarget) setShowResources(false); }}>
        <div className="atlas-resource-sheet">
          <FocusDialog label={`Resources for ${skill.name}`} onClose={() => setShowResources(false)}>
            <div className="atlas-sheet-heading"><div><p className="eyebrow">Resources on this branch</p><h2>{skill.name}</h2></div><button onClick={() => setShowResources(false)} aria-label="Close resources"><X size={20} /></button></div>
            <div className="atlas-sheet-summary"><strong>{skill.completedCourses} of {skill.totalCourses} teaching lessons completed</strong><LessonPips done={skill.completedCourses} total={skill.totalCourses} /><span className={cn("atlas-score-label", skill.assessed && "is-scored")} style={{ marginTop: 0 }}>{skill.assessed ? <><Gauge size={13} aria-hidden="true" />Knowledge score {skill.skillProgress}%</> : "Knowledge not assessed"}</span></div>
            <p className="atlas-sheet-intro">Pass a lesson assessment at 65% to complete it. Opening a resource does not mark it complete. Ungraded guides provide context and are excluded from lesson completion.</p>
            {!skill.courses.length && <div className="atlas-sheet-empty"><BookOpen size={30} /><p>{skill.assessable === false ? "Dedicated resources for this specialist area are pending. Use the practical activity in Career explorer." : "No resources on this branch yet."}</p>{skill.assessable === false && <Link href="/careers" className="atlas-secondary-action">Open practical activity ↗</Link>}<button className="atlas-primary-action" onClick={onGenerateResources} disabled={generatingResources || skill.assessable === false}>{generatingResources ? "Finding resources…" : "Find learning resources"}</button></div>}
            {skill.courses.map(resource => {
              const url = safeResourceUrl(resource.url);
              const previous = latestAssessmentByCourse.get(resource.id);
              const guide = isUngradedResource(resource.url);
              const done = resource.completed && !guide;
              return <article key={resource.id} className={cn("atlas-sheet-resource", done && "is-completed")}>
                <div className="atlas-sheet-resource-title">{done ? <Check aria-hidden="true" strokeWidth={2.5} /> : <BookOpen aria-hidden="true" />}<div><h3>{resource.title}</h3><p className="atlas-sheet-provider">{resource.provider || "Learning resource"}{resource.estimated_hours ? ` · ~${resource.estimated_hours} hours` : ""}{resource.difficulty ? <> · <span>{resource.difficulty}</span></> : ""}</p></div>{guide ? <span className="atlas-status-tag">Ungraded guide</span> : done ? <span className="atlas-status-tag is-completed"><Check size={12} strokeWidth={3} aria-hidden="true" />Completed</span> : suggestedCourse?.id === resource.id && <span className="atlas-status-tag is-next">Recommended next</span>}</div>
                <div className="atlas-sheet-body">
                  {resource.description && <p>{resource.description}</p>}
                  <RoadmapResourceNotices url={resource.url} />
                  {previous && <p className={cn("atlas-sheet-previous", previous.passed && "is-passed")}>{previous.passed && <Check size={14} strokeWidth={2.5} aria-hidden="true" />}{guide ? "Earlier assessment" : "Last assessment"}: {Math.round(previous.score)}%{previous.passed ? " · passed" : " · keep practicing"}</p>}
                  <div className="atlas-sheet-resource-actions">{url && <a href={url} target="_blank" rel="noopener noreferrer" onClick={() => setVisited(ids => new Set(ids).add(resource.id))}>Open resource<ExternalLink size={15} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span></a>}{!guide && <button className={cn(!done && !previous?.passed && "is-primary")} onClick={() => void launchAssessment(resource)}>{previous ? <RotateCcw size={16} aria-hidden="true" /> : <ClipboardCheck size={16} aria-hidden="true" />}{previous ? "Retake assessment" : "Check understanding"}</button>}</div>
                </div>
              </article>;
            })}
          </FocusDialog>
        </div>
      </div>}
    </section>
  );
  return fullscreen ? createPortal(content, document.body) : content;
}
