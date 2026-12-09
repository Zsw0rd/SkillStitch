import Link from "next/link";
import { Aperture } from "lucide-react";

/** The SkillStitch mark (the original aperture logo). */
export function BrandMark({ size = 32 }: { size?: number }) {
  return <Aperture size={size} strokeWidth={2.3} aria-hidden="true" className="text-[#bd482c]" />;
}

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="brand" aria-label="SkillStitch home">
      <span className="brand-mark">
        <Aperture size={32} strokeWidth={2.3} aria-hidden="true" />
      </span>
      <span>
        SkillStitch<span className="text-[#bd482c]">.</span>
      </span>
    </Link>
  );
}
