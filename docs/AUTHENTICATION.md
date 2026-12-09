# Authentication

Email/password and Google use the same profile bootstrap and role routing. Google
is available on learner login, signup and staff login. Staff access requires an
existing row in `admin_users`; Google metadata cannot grant a staff role.

## Previously recorded provider configuration

`https://skillstitch.in` is the public hostname. These notes describe dashboard
settings recorded before this legal release. Confirm the actual configuration
and custom-domain allowlist in Google Auth Platform and Supabase before deployment.

- Google Cloud project ID: `gen-lang-client-0593769349`.
- OAuth web client: `SkillStitch Web`.
- Public client ID: `895013381788-isf38v6gdulj84mdtuqp2jr92l9cuh9b.apps.googleusercontent.com`.
- JavaScript origins include `https://skillstitch.in`, both previous
  production origins, and local ports 3000 and 3001.
- Google redirect URI: `https://duklscnzisneioiwgfao.supabase.co/auth/v1/callback`.
- Google provider is enabled in the SkillStitch Supabase project.
- Its client secret is stored in the Supabase provider settings, never in source
  code or a `NEXT_PUBLIC_*` environment variable.
- Supabase Site URL is `https://skillstitch.in`.
- Supabase redirect allowlist includes
  `http://localhost:3000/auth/callback**` and
  `http://localhost:3001/auth/callback**`,
  `https://skillstitch.in/auth/callback**`,
  `https://skillstitch.vercel.app/auth/callback**`, and the legacy
  `https://void-fill.vercel.app/auth/callback**`.
- Google audience is **External / In production**. Basic Google sign-in is no
  longer restricted to the test-user list. The updated OAuth branding uses
  `https://skillstitch.in` and `https://skillstitch.in/privacy`.
  Google requires brand verification before it shows the updated name.

The browser constructs its callback from its current origin, so both allowed local
ports work. The app only requests Google name, email and profile access. The
consent screen currently identifies the Supabase project domain.

## Sign-in behavior

1. Google returns through Supabase to `/auth/callback`. Supabase validates its
   OAuth flow and the server exchanges the PKCE code for a session.
2. The app checks `admin_users` and initializes missing learner profile fields and
   stats. It supports the existing `handle_new_user` trigger and does not insert a
   duplicate profile or overwrite a returning user's profile or earned XP.
3. A learner without current acceptance is routed to `/auth/accept-terms` to
   separately confirm adult eligibility and accept the current learner terms.
   New learners then go to onboarding and returning learners resume their requested
   page or dashboard. Account privacy controls remain available during review.
   Provisioned staff go to their authorized workspace.
4. A real login ends a previous temporary demo workspace so the demo cannot mask
   the real account. Sign-out stays on the current site origin.

Return destinations are restricted to application routes. Cancelled, missing and
invalid callbacks show a friendly error without echoing provider error details.
Protected pages refresh session cookies in middleware; the refreshed cookies also
survive redirects. Logout accepts POST only.

Email signup presents the Privacy Policy and requires explicit terms acceptance
and an 18+ self-attestation. A database trigger records the initial email signup
assertion for the current version with a database-generated timestamp. An
authenticated learner without that record uses the same gate as Google learners.
If email confirmation is
enabled in Supabase, the form shows a check-inbox state and waits for confirmation
before attempting authenticated profile writes. The same callback completes that
flow. Confirmation-enabled email delivery was not exercised in this local test.

## Verification

The production college-account acceptance run on 7 November 2026 completed a
genuinely new Google signup, first-time learner onboarding and one saved daily
assessment. Optional background/skill claims were left empty; the selected path
was AI Applications Developer at foundation level, with context identifying the
account acceptance test. The learner began at zero XP with unassessed skills.

The first saved check returned 9/10 and 95 XP. Reloading retained that result.
After ordinary logout and a new Google account selection, the returning learner
went directly to the dashboard, retained 95 XP, streak one and five skill scores,
and could reopen the same saved daily result without another award. Stale tokens
from an interrupted earlier session expired without saving progress. The live
test exposed an ambiguous original SQL item; the quality review records its
exclusion from future checks. Existing sealed attempts are preserved as graded.

The designated college identity remains a regular learner; no staff privileges
or mentor assignments were added. Its email, provider IDs, authentication data
and private screenshots remain outside this public repository. Google password
entry was completed by the account owner directly in Chrome.

The existing owner's Google login and administrator/mentoring access were also
verified in the preceding production release. First-time profile creation,
trigger races, preservation of edited profiles and role isolation have automated
Node regression coverage. Current release checks and Chrome-only UX evidence are
recorded in `VALIDATION_AND_OPERATIONS.md`; the HTTP auth script also checks
callback errors, cancellation, return-path validation and POST-only logout.

On 11 November, Chrome repeated the production callback on the release from
[PR 12](https://github.com/Zsw0rd/SkillStitch/pull/12). The returning staff account
reached its admin dashboard and opened My learners. The returning college
account reached its learner dashboard from both the login and signup forms.
Google Cloud showed the audience as **External / In production**. The original
first-time account test above supplies the separate evidence for onboarding.

```powershell
npm test
$env:TEST_BASE_URL='http://localhost:3001'
npm run test:auth
npm run test:demo
npm run test:staff-demo
```

`test:auth` runs without a user session and checks callback failures, cancellation,
safe redirects, protected pages and POST-only logout. The demo suites exercise
isolated temporary accounts, learner workflows and staff role isolation.

## Deployment

The Vercel/Supabase cloud runtime and quality evidence are documented in
[CLOUD_DEPLOYMENT.md](CLOUD_DEPLOYMENT.md). The production domain is configured.


When changing domains, update the Google origin and Supabase callback allowlist
together. Keep Google's redirect URI pointing to Supabase, and keep the public
Privacy Policy reachable at `/privacy`. Verify the verified custom domain, public
home, Privacy Policy and Terms URLs, app name/logo and official support mailbox.
See the [legal release checklist](LEGAL_PRIVACY_RELEASE.md).

The production transactional grading migration is applied. Browser roles cannot
write earned scores/XP or execute the privileged grading RPC; server-verified
results commit atomically. See [database releases](DATABASE_RELEASES.md) and
[the applied-learning release evidence](APPLIED_LEARNING_RELEASE.md).

Provider setup reference: [Supabase Google Auth documentation](https://supabase.com/docs/guides/auth/social-sign-in/auth-google).
