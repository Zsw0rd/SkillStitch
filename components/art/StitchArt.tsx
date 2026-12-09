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

// Everything stands on one ground line, so nothing needs depth sorting.
const GROUND = 480;
// Extrusion runs up and to the right, drawn in 1px slices for a clean edge.
const DEPTH = Array.from({ length: 12 }, (_, i) => 12 - i);
const extrude = (step: number) => `translate(${step} ${(-step * 0.66).toFixed(2)})`;

const ARCHES = [
  { l: 80, w: 118, t: 30, h: 170, face: "porcelain" },
  { l: 226, w: 126, t: 32, h: 240, face: "sand" },
  { l: 380, w: 134, t: 34, h: 310, face: "glass" },
] as const;
const RING = { cx: 618, cy: 300, r: 62, stroke: 26 };

function archPath(l: number, w: number, t: number, h: number, b = GROUND) {
  const r = w / 2;
  const top = b - h + r;
  const ir = r - t;
  return `M${l} ${b}V${top}A${r} ${r} 0 0 1 ${l + w} ${top}V${b}H${l + w - t}V${top}A${ir} ${ir} 0 0 0 ${l + t} ${top}V${b}Z`;
}

// Over the first arch, under the second, over the third, then through the ring.
const THREAD = "M8 470C80 468 140 440 200 428S300 396 360 384S470 352 520 336S590 304 640 296S700 282 716 270";

const VIEWBOX: Record<Variant, string> = {
  hero: "0 120 720 420",
  portrait: "50 120 680 430",
  band: "30 140 690 380",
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
            {/* In front of arch one, behind arch two, in front of arch three, then into the ring */}
            <rect x="0" y="0" width="218" height="700" />
            <rect x="370" y="0" width={RING.cx - 370} height="700" />
          </clipPath>
        </defs>

        {/* Ground and contact shadows */}
        <ellipse cx="380" cy={GROUND + 6} rx="370" ry="58" fill={`url(#${g("ground")})`} />
        <g className="stitch-art__shadows" filter={`url(#${g("soft")})`} fill="#5b4f3f" opacity=".16">
          {ARCHES.map((a) => (
            <ellipse key={a.l} cx={a.l + a.w / 2 + 8} cy={GROUND + 2} rx={a.w / 2 + 14} ry="8" />
          ))}
          <ellipse cx={RING.cx + 6} cy={GROUND + 2} rx="34" ry="6" />
        </g>

        <g className="stitch-art__float">
          {/* Thread, behind everything */}
          <g className="stitch-art__layer" style={{ ["--depth" as string]: 6 }}>
            <path d={THREAD} stroke={`url(#${g("thread")})`} strokeWidth="15" strokeLinecap="round" fill="none" />
          </g>

          {/* Arches with extruded depth */}
          <g className="stitch-art__layer" style={{ ["--depth" as string]: 8 }}>
            {ARCHES.map((a) => {
              const d = archPath(a.l, a.w, a.t, a.h);
              const glass = a.face === "glass";
              return (
                <g key={a.l}>
                  {DEPTH.map((step) => (
                    <path key={step} d={d} transform={extrude(step)}
                      fill={`url(#${g(glass ? "glass-side" : "side")})`} />
                  ))}
                  <path d={d} fill={`url(#${g(a.face)})`} />
                  <path d={d} fill="none" stroke="#fff" strokeOpacity={glass ? 0.55 : 0.7} strokeWidth="1.2" />
                </g>
              );
            })}
          </g>

          {/* Goal ring on a slim stand, standing on the same ground */}
          <g className="stitch-art__layer" style={{ ["--depth" as string]: 8 }}>
            <ellipse cx={RING.cx + 2} cy={GROUND - 1} rx="24" ry="5" fill="#c8b7a1" />
            <ellipse cx={RING.cx} cy={GROUND - 3} rx="22" ry="4.5" fill="#dccdbb" />
            <rect x={RING.cx - 4} y={RING.cy + RING.r} width="8" height={GROUND - 3 - RING.cy - RING.r} rx="3" fill="#c8b7a1" />
            <rect x={RING.cx - 4} y={RING.cy + RING.r} width="3" height={GROUND - 3 - RING.cy - RING.r} rx="1.5" fill="#e6dacb" />
            {DEPTH.map((step) => (
              <circle key={step} cx={RING.cx} cy={RING.cy} r={RING.r} fill="none" stroke="#173a32" strokeWidth={RING.stroke} transform={extrude(step)} />
            ))}
            <circle cx={RING.cx} cy={RING.cy} r={RING.r} fill="none" stroke={`url(#${g("ring")})`} strokeWidth={RING.stroke} />
            <path d={`M${RING.cx - 50} ${RING.cy - 36}a${RING.r} ${RING.r} 0 0 1 78-24`} stroke="#fff" strokeOpacity=".28" strokeWidth="5" strokeLinecap="round" fill="none" />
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
