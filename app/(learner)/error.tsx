"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export default function LearnerError({ reset }: { reset: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <section className="mx-auto max-w-6xl" aria-labelledby="learner-error-title">
      <div className="empty-state">
        <h1 id="learner-error-title" className="font-display text-[32px] font-bold leading-tight">This page couldn’t load</h1>
        <p>Try again or choose another workspace feature from the menu.</p>
        <Button variant="primary" className="mt-6" loading={pending} onClick={() => startTransition(() => {
          router.refresh();
          reset();
        })}>Try again</Button>
      </div>
    </section>
  );
}
