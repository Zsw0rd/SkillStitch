export const PRODUCTION_ORIGIN = "https://skillstitch.in";

export function isHostedSkillStitchOrigin(url) {
  return (
    url.origin === PRODUCTION_ORIGIN ||
    (url.protocol === "https:" &&
      /^skillstitch-[a-z0-9-]+-zsw0rds-projects\.vercel\.app$/.test(url.hostname))
  );
}
