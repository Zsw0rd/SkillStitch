"use client";
import { useEffect, useRef, useState } from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { MotionConfig } from "framer-motion";
import { activateModal, trapTabKey } from "@/lib/focusManagement";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Dumbbell,
  Flag,
  Inbox,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Menu,
  MessageCircle,
  Radar,
  Route,
  UserCheck,
  Users,
  X,
  Compass,
  Sparkles,
} from "lucide-react";
import { Brand } from "./Brand";

const learnerSections = [
  { label: "Overview", icon: LayoutDashboard, pages: [{ href: "/dashboard", label: "Overview" }] },
  {
    label: "Career",
    icon: Compass,
    pages: [
      { href: "/careers", label: "Career explorer" },
      { href: "/resume", label: "Resume studio" },
      { href: "/careers/job-gap", label: "Job preparation" },
    ],
  },
  {
    label: "Roadmap",
    icon: Route,
    pages: [
      { href: "/roadmap", label: "Learning roadmap" },
      { href: "/roadmap/saved", label: "Saved roadmaps" },
    ],
  },
  {
    label: "Practice",
    icon: Dumbbell,
    pages: [
      { href: "/daily-test", label: "Daily assessment" },
      { href: "/practice-test", label: "Practice lab" },
      { href: "/practical", label: "Practical studio" },
    ],
  },
  {
    label: "Progress",
    icon: Radar,
    pages: [
      { href: "/progress", label: "Learning progress" },
      { href: "/skill-passport", label: "Skill Passport" },
    ],
  },
  {
    label: "Guidance",
    icon: MessageCircle,
    pages: [
      { href: "/mentor-chat", label: "Mentor space" },
      { href: "/agent", label: "Sage agent" },
    ],
  },
];

const learnerPageTitles = new Map([
  ...learnerSections.flatMap(({ pages }) => pages.map(({ href, label }) => [href, label] as const)),
  ["/account", "Account settings"],
  ["/onboarding", "Getting started"],
  ["/profile", "My profile"],
  ["/practical/spreadsheet", "Spreadsheet practical"],
  ["/practical/sql", "SQL practical"],
]);

export function learnerPageTitle(pathname: string) {
  return learnerPageTitles.get(pathname) ?? "Workspace";
}

function LinkPendingIndicator() {
  const { pending } = useLinkStatus();
  return pending ? <LoaderCircle size={14} className="workspace-route-status ml-auto motion-safe:animate-spin" aria-hidden="true" /> : null;
}

function staffGroups(role: string) {
  const groups = [
    {
      label: role === "mentor" ? "Mentoring workspace" : "Platform workspace",
      items:
        role === "mentor"
          ? [
              { href: "/admin/mentor", icon: Users, label: "My learners" },
              { href: "/admin/mentor/reviews", icon: ClipboardCheck, label: "Practical reviews" },
              {
                href: "/admin/mentor/chat",
                icon: MessageCircle,
                label: "Conversations",
              },
            ]
          : [
              {
                href: "/admin/dashboard",
                icon: LayoutDashboard,
                label: "Overview",
              },
              { href: "/admin/users", icon: Users, label: "Learner directory" },
              {
                href: "/admin/mentors",
                icon: UserCheck,
                label: "Staff & assignments",
              },
              { href: "/admin/flagged", icon: Flag, label: "Moderation" },
              { href: "/admin/content-quality", icon: ClipboardCheck, label: "Content quality" },
              { href: "/admin/account-requests", icon: Inbox, label: "Account requests" },
            ],
    },
  ];
  if (role !== "mentor") groups.push({label: "Your mentoring workspace", items: [{href: "/admin/mentor", icon: Users, label: "My learners"}, {href: "/admin/mentor/reviews", icon: ClipboardCheck, label: "Practical reviews"}, {href: "/admin/mentor/chat", icon: MessageCircle, label: "Conversations"}]});
  return groups;
}

export function WorkspaceShell({
  displayName,
  role,
  learnerAccess = false,
  children,
}: {
  displayName: string;
  role?: string;
  learnerAccess?: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const sidebar = useRef<HTMLElement>(null);
  const backdrop = useRef<HTMLButtonElement>(null);
  const workspaceContent = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const previousPathname = useRef(pathname);
  const pendingArrivalFocus = useRef(true);
  const groups = role ? staffGroups(role) : [];
  const navigationGroups = role && learnerAccess
    ? [...groups, { label: "Learning", items: [{ href: "/dashboard", icon: BookOpen, label: "My learning workspace" }] }]
    : groups;
  const profileHref = role ? "/admin/profile" : "/profile";
  const home = role
    ? role === "mentor"
      ? "/admin/mentor"
      : "/admin/dashboard"
    : "/dashboard";
  const pages = role ? navigationGroups.flatMap((group) => group.items) : learnerSections.flatMap((section) => section.pages);
  const current = [...pages, { href: profileHref, label: "My profile" }]
    .filter((page) => pathname === page.href || pathname.startsWith(page.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0];
  const section = role ? undefined : learnerSections.find(({ pages }) => pages.some(({ href }) => current?.href === href));
  const [openCategory, setOpenCategory] = useState<string | null>(section?.label ?? null);
  const pageTitle = role ? current?.label ?? "Workspace" : learnerPageTitle(pathname);
  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((n) => n[0])
    .join("")
    .toUpperCase();
  useEffect(() => {
    setMenuOpen(false);
    setOpenCategory(section?.label ?? null);
  }, [pathname, section]);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 901px)");
    const closeOnDesktop = () => { if (desktop.matches) setMenuOpen(false); };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);
  useEffect(() => {
    const previous = document.title;
    document.title = `${pageTitle} · SkillStitch`;
    return () => { document.title = previous; };
  }, [pageTitle]);
  useEffect(() => {
    if (previousPathname.current !== pathname) {
      pendingArrivalFocus.current = true;
      previousPathname.current = pathname;
    }
    // Escape/close without navigation keeps focus on the menu trigger. A real
    // route change waits until menu cleanup has removed inert and restored it.
    if (menuOpen || !pendingArrivalFocus.current) return;
    // Page transitions can remove the clicked navigation link and leave focus
    // on body. Wait for the menu cleanup, then start at the new main landmark.
    const frame = requestAnimationFrame(() => {
      const content = workspaceContent.current;
      const active = document.activeElement;
      pendingArrivalFocus.current = false;
      if (!content || content.querySelector('[role="dialog"]')) return;
      if (!active || active === document.body || active === trigger.current || sidebar.current?.contains(active)) {
        content.querySelector<HTMLElement>("main")?.focus({preventScroll: true});
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [menuOpen, pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const menu = sidebar.current;
    if (!menu) return;
    const modal = activateModal(menu, backdrop.current);
    const menuTrigger = trigger.current;
    const content = workspaceContent.current;
    sidebar.current
      ?.querySelector<HTMLButtonElement>(".sidebar-close")
      ?.focus();
    const handler = (event: KeyboardEvent) => {
      if (!modal.isCurrent()) return;
      if (event.key === "Escape") { event.preventDefault(); setMenuOpen(false); }
      trapTabKey(event, menu);
    };
    document.addEventListener("keydown", handler);
    return () => {
      modal.release();
      document.removeEventListener("keydown", handler);
      if (menuTrigger?.getClientRects().length) menuTrigger.focus();
      else content?.querySelector<HTMLElement>("main")?.focus({preventScroll: true});
    };
  }, [menuOpen]);
  return (
    <MotionConfig reducedMotion="user"><div className="workspace">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      {menuOpen && (
        <button
          ref={backdrop}
          className="sidebar-backdrop"
          aria-label="Close navigation"
          onClick={() => setMenuOpen(false)}
          tabIndex={-1}
        />
      )}
      <aside
        ref={sidebar}
        role={menuOpen ? "dialog" : undefined}
        aria-modal={menuOpen || undefined}
        aria-label={menuOpen ? "Workspace navigation" : undefined}
        tabIndex={menuOpen ? -1 : undefined}
        id="workspace-navigation"
        className="workspace-sidebar"
        data-open={menuOpen}
      >
        <Brand href={home} />
        <button
          className="sidebar-close"
          onClick={() => setMenuOpen(false)}
          aria-label="Close navigation"
        >
          <X size={18} />
        </button>
        <nav aria-label="Main navigation" className={role ? "pb-6" : "pt-7 pb-6"}>
          {role ? navigationGroups.map((group) => (
            <div key={group.label}>
              {group.label && <div className="nav-group-label">{group.label}</div>}
              {group.items.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="workspace-nav-link"
                  data-active={current?.href === item.href}
                  aria-current={
                    current?.href === item.href
                      ? pathname === item.href ? "page" : "location"
                      : undefined
                  }
                  onClick={() => setMenuOpen(false)}
                >
                  <item.icon size={17} strokeWidth={1.65} />
                  <span>{item.label}</span>
                </Link>
              ))}
            </div>
          )) : learnerSections.map(({ label, icon: Icon, pages }) => {
            const firstPage = pages[0];
            const expanded = openCategory === label;
            const active = section?.label === label;
            const listId = `workspace-category-${firstPage.href.slice(1)}`;

            if (pages.length === 1) {
              return (
                <Link key={label} href={firstPage.href} className="workspace-nav-link" data-active={active}
                  aria-current={active ? "page" : undefined} onClick={() => setMenuOpen(false)}>
                  <Icon size={17} strokeWidth={1.65} />
                  <span>{label}</span>
                  <LinkPendingIndicator />
                </Link>
              );
            }

            return (
              <div key={label}>
                <button
                  type="button"
                  className="workspace-nav-link w-full text-left"
                  data-active={active}
                  aria-expanded={expanded}
                  aria-controls={listId}
                  onClick={() => setOpenCategory(expanded ? null : label)}
                >
                  <Icon size={17} strokeWidth={1.65} />
                  <span>{label}</span>
                  <ChevronDown size={15} aria-hidden="true" className={`ml-auto ${expanded ? "rotate-180" : ""}`} />
                </button>
                <ul id={listId} hidden={!expanded} className="workspace-nav-sub">
                  {pages.map(({ href, label: pageLabel }) => (
                    <li key={href}>
                      <Link
                        href={href}
                        className="workspace-nav-link"
                        data-active={current?.href === href}
                        aria-current={current?.href === href ? pathname === href ? "page" : "location" : undefined}
                        onClick={() => setMenuOpen(false)}
                      >
                        {pageLabel}
                        <LinkPendingIndicator />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </nav>
        <div className="mt-auto shrink-0">
          {!role && (
            <Link href="/pricing" className="workspace-nav-link" onClick={() => setMenuOpen(false)}>
              <Sparkles size={17} strokeWidth={1.65} />
              Plans &amp; billing
            </Link>
          )}
          <div className="workspace-user">
            <Link
              href={profileHref}
              className="flex min-w-0 flex-1 items-center gap-2.5"
              aria-label="Open my profile"
              onClick={() => setMenuOpen(false)}
            >
              <span className="avatar">{initials}</span>
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-semibold">{displayName}</span>
                {role ? <span className="block text-[12px] capitalize text-muted">{role.replace("_", " ")}</span> : <span className="block text-[12px] text-muted">View profile</span>}
              </span>
            </Link>
            <form action="/auth/logout" method="post">
              <button
                type="submit"
                className="grid h-10 w-10 place-items-center rounded-lg text-muted hover:bg-paper hover:text-ink"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut size={15} />
              </button>
            </form>
          </div>
        </div>
      </aside>
      <div className="workspace-body" ref={workspaceContent}>
        <header className="workspace-header">
          <div className="workspace-crumbs">
            <button
              ref={trigger}
              className="mobile-menu-button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open navigation"
              aria-expanded={menuOpen}
              aria-controls="workspace-navigation"
            >
              <Menu size={20} />
            </button>
            <span className="hidden sm:inline">
              {role ? "Staff desk" : "My workspace"}
            </span>
            <ChevronRight
              size={13}
              className="hidden sm:inline text-muted/50" aria-hidden="true"
            />
            <strong className="truncate">{pageTitle}</strong>
          </div>
          <Link href={profileHref} className="avatar" aria-label="My profile">
            {initials}
          </Link>
        </header>
        <main id="main-content" className="workspace-main" tabIndex={-1}>
          {section && section.pages.length > 1 && (
            <nav aria-label={`${section.label} tools`} className="workspace-section-nav">
              {section.pages.map(({ href, label }) => (
                <Link key={href} href={href} className="inline-flex items-center gap-1.5" aria-current={current?.href === href
                  ? pathname === href ? "page" : "location"
                  : undefined}>
                  {label}
                  <LinkPendingIndicator />
                </Link>
              ))}
            </nav>
          )}
          {children}
        </main>
      </div>
    </div></MotionConfig>
  );
}
