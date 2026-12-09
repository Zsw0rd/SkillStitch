"use client";
import { useEffect, useId, useRef } from "react";
import "./stitch-art.css";

/**
 * The SkillStitch sculpture: three ceramic arches rising toward a forest-green
 * goal ring, with one translucent sage thread woven through them all.
 * Pure SVG + CSS — no 3D runtime. Motion pauses off-screen and under
 * prefers-reduced-motion.
 */
type Variant = "hero" | "portrait" | "band";

const ARCHES = [
  { l: 104, w: 124, t: 30, h: 176, b: 512, face: "porcelain" },
  { l: 226, w: 134, t: 33, h: 248, b: 494, face: "sand" },
  { l: 356, w: 144, t: 35, h: 322, b: 476, face: "glass" },
] as const;

function archPath(l: number, w: number, t: number, h: number, b: number) {
  const r = w / 2;
  const top = b - h + r;
  const ir = r - t;
  return `M${l} ${b}V${top}A${r} ${r} 0 0 1 ${l + w} ${top}V${b}H${l + w - t}V${top}A${ir} ${ir} 0 0 0 ${l + t} ${top}V${b}Z`;
}

const THREAD = "M18 478C92 474 128 452 166 446S248 398 293 382S388 318 428 302S528 284 574 296S664 262 706 160";

const VIEWBOX: Record<Variant, string> = {
  hero: "0 90 720 500",
  portrait: "70 110 600 470",
  band: "80 150 640 400",
};

export function StitchArt({ variant = "hero", className = "", interactive = variant === "hero" }: {
  variant?: Variant;
  className?: string;
  interactive?: boolean;
}) {
  const id = useId().replace(/:/g, "");
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => {
      node.dataset.inview = String(entry.isIntersecting);
    });
    observer.observe(node);
    if (!interactive) return () => observer.disconnect();
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fine = window.matchMedia("(pointer: fine)");
    let frame = 0;
    const move = (event: PointerEvent) => {
      if (still.matches || !fine.matches) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = node.getBoundingClientRect();
        const x = (event.clientX - (box.left + box.width / 2)) / window.innerWidth;
        const y = (event.clientY - (box.top + box.height / 2)) / window.innerHeight;
        node.style.setProperty("--px", Math.max(-1, Math.min(1, x * 2)).toFixed(3));
        node.style.setProperty("--py", Math.max(-1, Math.min(1, y * 2)).toFixed(3));
      });
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
    };
  }, [interactive]);

  const g = (name: string) => `${name}-${id}`;
  return (
    <div ref={root} className={`stitch-art stitch-art--${variant} ${className}`} aria-hidden="true">
      <svg viewBox={VIEWBOX[variant]} role="presentation" focusable="false">
        <defs>
          <linearGradient id={g("porcelain")} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#fffdf9" />
            <stop offset=".55" stopColor="#f3eee6" />
            <stop offset="1" stopColor="#e2dace" />
          </linearGradient>
          <linearGradient id={g("sand")} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#efe4d5" />
            <stop offset=".6" stopColor="#dccdbb" />
            <stop offset="1" stopColor="#c8b7a1" />
          </linearGradient>
          <linearGradient id={g("glass")} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#d8e6df" stopOpacity=".95" />
            <stop offset=".5" stopColor="#b5ccc1" stopOpacity=".88" />
            <stop offset="1" stopColor="#8fae9f" stopOpacity=".9" />
          </linearGradient>
          <linearGradient id={g("side")} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#d3c8b8" />
            <stop offset="1" stopColor="#b9ab97" />
          </linearGradient>
          <linearGradient id={g("glass-side")} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#97b3a6" />
            <stop offset="1" stopColor="#6f9282" />
          </linearGradient>
          <linearGradient id={g("ring")} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#3f7566" />
            <stop offset=".5" stopColor="#234d43" />
            <stop offset="1" stopColor="#163630" />
          </linearGradient>
          <linearGradient id={g("thread")} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#b8cfc4" stopOpacity="0" />
            <stop offset=".12" stopColor="#a9c4b8" stopOpacity=".7" />
            <stop offset=".55" stopColor="#8fb3a3" stopOpacity=".9" />
            <stop offset=".9" stopColor="#5f8f7d" stopOpacity=".95" />
            <stop offset="1" stopColor="#5f8f7d" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={g("hl")} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset=".15" stopColor="#fff" stopOpacity=".5" />
            <stop offset=".88" stopColor="#fff" stopOpacity=".4" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <radialGradient id={g("ground")} cx=".5" cy=".5" r=".5">
            <stop offset="0" stopColor="#e7e0d5" />
            <stop offset=".7" stopColor="#efeae3" />
            <stop offset="1" stopColor="#efeae3" stopOpacity="0" />
          </radialGradient>
          <filter id={g("soft")} x="-20%" y="-50%" width="140%" height="200%">
            <feGaussianBlur stdDeviation="7" />
          </filter>
          <clipPath id={g("front")}>
            <rect x="0" y="0" width="226" height="700" />
            <rect x="356" y="0" width="219" height="700" />
          </clipPath>
        </defs>

        {/* Ground and contact shadows */}
        <ellipse cx="380" cy="505" rx="360" ry="70" fill={`url(#${g("ground")})`} />
        <g className="stitch-art__shadows" filter={`url(#${g("soft")})`} fill="#5b4f3f" opacity=".16">
          <ellipse cx="172" cy="514" rx="74" ry="9" />
          <ellipse cx="298" cy="497" rx="80" ry="10" />
          <ellipse cx="434" cy="480" rx="86" ry="11" />
          <ellipse cx="582" cy="404" rx="62" ry="8" />
        </g>

        <g className="stitch-art__float">
          {/* Thread, behind everything */}
          <g className="stitch-art__layer" style={{ ["--depth" as string]: 6 }}>
            <path d={THREAD} stroke={`url(#${g("thread")})`} strokeWidth="15" strokeLinecap="round" fill="none" />
          </g>

          {/* Arches with extruded depth */}
          <g className="stitch-art__layer" style={{ ["--depth" as string]: 10 }}>
            {ARCHES.map((a) => {
              const d = archPath(a.l, a.w, a.t, a.h, a.b);
              const glass = a.face === "glass";
              return (
                <g key={a.l}>
                  {[10, 8, 6, 4, 2].map((step) => (
                    <path key={step} d={d} transform={`translate(${step} ${-step * 0.7})`}
                      fill={`url(#${g(glass ? "glass-side" : "side")})`} />
                  ))}
                  <path d={d} fill={`url(#${g(a.face)})`} />
                  <path d={d} fill="none" stroke="#fff" strokeOpacity={glass ? 0.55 : 0.7} strokeWidth="1.2" />
                </g>
              );
            })}
          </g>

          {/* Goal ring with a slim stand */}
          <g className="stitch-art__layer stitch-art__goal" style={{ ["--depth" as string]: 16 }}>
            <rect x="571" y="372" width="10" height="34" rx="3" fill="#c8b7a1" />
            <ellipse cx="576" cy="406" rx="30" ry="6" fill="#dccdbb" />
            {[10, 8, 6, 4, 2].map((step) => (
              <circle key={step} cx="576" cy="294" r="76" fill="none" stroke="#173a32" strokeWidth="30" transform={`translate(${step} ${-step * 0.7})`} />
            ))}
            <circle cx="576" cy="294" r="76" fill="none" stroke={`url(#${g("ring")})`} strokeWidth="30" />
            <path d="M516 250a76 76 0 0 1 96-30" stroke="#fff" strokeOpacity=".28" strokeWidth="6" strokeLinecap="round" fill="none" />
          </g>

          {/* Thread again where it passes in front — this is the weave */}
          <g className="stitch-art__layer" style={{ ["--depth" as string]: 6 }} clipPath={`url(#${g("front")})`}>
            <path d={THREAD} stroke={`url(#${g("thread")})`} strokeWidth="15" strokeLinecap="round" fill="none" />
            <path d={THREAD} stroke={`url(#${g("hl")})`} strokeWidth="3" strokeLinecap="round" fill="none" transform="translate(-2 -4)" />
            <path className="stitch-art__glint" d={THREAD} stroke="#fff" strokeOpacity=".85" strokeWidth="3" strokeLinecap="round" fill="none" transform="translate(-2 -4)" pathLength={1000} />
          </g>
        </g>
      </svg>
    </div>
  );
}
