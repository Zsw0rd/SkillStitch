"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export default function LearnerError({ reset }: { reset: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <section className="panel mx-auto max-w-6xl p-6" aria-labelledby="learner-error-title">
      <h1 id="learner-error-title" className="page-title">This page couldn’t load</h1>
      <p className="page-description">Try again or choose another workspace feature from the menu.</p>
      <Button variant="soft" className="mt-4" loading={pending} onClick={() => startTransition(() => {
        router.refresh();
        reset();
      })}>Try again</Button>
    </section>
  );
}
