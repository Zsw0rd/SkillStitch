import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Brand } from "@/components/Brand";
import { StitchArt } from "@/components/art/StitchArt";
export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 py-12 text-center">
      <Brand />
      <div className="mt-10 w-full max-w-md" aria-hidden="true">
        <StitchArt variant="band" interactive={false} />
      </div>
      <p className="eyebrow mt-8 mb-3">Page not found</p>
      <h1 className="page-title">This path doesn’t lead anywhere.</h1>
      <p className="page-description mx-auto max-w-md">
        The page may have moved, or this link may no longer be available.
        There’s still plenty to explore.
      </p>
      <Link href="/" className="primary-link mt-8">
        Back to the beginning
        <ArrowRight size={15} />
      </Link>
    </main>
  );
}
