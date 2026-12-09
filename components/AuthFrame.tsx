import { Brand } from "./Brand";
import { StitchArt } from "./art/StitchArt";

export function AuthFrame({
  children,
  staff = false,
}: {
  children: React.ReactNode;
  staff?: boolean;
}) {
  return (
    <main className="auth-layout">
      <aside className="auth-story">
        <Brand />
        <div className="auth-story-content mt-auto pt-10">
          <h2 className="max-w-[13ch]">
            {staff ? "Guide the people behind the progress." : "Your skills, stitched into what’s next."}
          </h2>
          <p className="mt-5 max-w-[42ch] text-[15px] leading-7 text-muted">
            {staff
              ? "See each learner’s scores, roadmap and practical work in context, and keep every conversation connected."
              : "Measure where you are, see what your target role needs, and follow a plan that updates as you learn."}
          </p>
        </div>
        <div className="auth-story-content auth-art mt-6">
          <StitchArt variant="portrait" interactive={false} />
        </div>
        <p className="auth-story-content mt-auto pt-6 text-[13px] text-muted">
          {staff ? "Staff access is limited to invited mentors and administrators." : "Free to start. Export your data or request deletion from account settings."}
        </p>
      </aside>
      <div className="auth-form-side">{children}</div>
    </main>
  );
}
