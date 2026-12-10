# Knowledge Health Check

Find contradictions, out-of-date content, duplicates and unanswered questions in a document library before an AI assistant repeats them.

- **Sign in with email.** Registration, email verification and "forgot my password" are handled by Supabase Auth.
- **Your choice of storage.** Each user chooses where documents are kept, and can switch later in Settings:
  - **On this device:** in the browser (IndexedDB). Nothing is uploaded.
  - **On the server:** in Supabase, private to that user, with the original files.
- **Conflict check on upload.** Each new document is compared with similar documents already in the library. If they conflict, it is parked for review until someone approves or rejects it.
- **Health check.** Scores the whole library for contradictions, out-of-date statements, duplicates and coverage gaps, with a ranked fix list and a Markdown export.
- **AI: Google Gemini.** Calls go through the app's server, so the API key is never sent to browsers. Only signed-in users can make calls, within a daily allowance.

## How it is built

| Part | Where |
| --- | --- |
| Next.js app (App Router) | `app/` |
| Sign-in screens | `app/login`, `app/register`, `app/forgot-password`, `app/reset-password`, `app/auth/*` |
| Route protection | `middleware.js` |
| Health check app logic | `public/khc-app.js`, `components/appMarkup.js`, `app/khc.css` |
| Storage backends (device / server) | `lib/stores/` |
| AI endpoint (Gemini) | `app/api/ai/route.js` |
| Database setup | `supabase/schema.sql` |

The health check logic talks to storage and AI only through `window.claude.use(name)`, which `components/KnowledgeApp.js` provides. To swap the AI provider, change `app/api/ai/route.js`; nothing else needs to change.

## Setup

1. **Supabase.** Add the Supabase integration to the Vercel project. This sets `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Then, in the Supabase dashboard:
   - **SQL Editor:** run `supabase/schema.sql`.
   - **Authentication → URL Configuration:** set **Site URL** to the app's address, for example `https://knowledge-health-check.vercel.app`. Under **Redirect URLs**, add `https://<your-domain>/**`.
   - **Authentication → Sign In / Providers → Email:** keep **Confirm email** switched on.
2. **Gemini.** Create a key in Google AI Studio. In Vercel → Project → Settings → Environment Variables, add `GEMINI_API_KEY`. Optionally also set `GEMINI_MODEL` (default `gemini-3.5-flash`) and `AI_DAILY_LIMIT` (AI requests per user per day, default 200).
3. **Redeploy** so the variables take effect.

### Emails

Supabase's built-in email sender is for testing and only sends a few emails an hour. Before inviting real users, connect your own SMTP service, such as Resend, under Authentication → Emails → SMTP Settings.

## Running locally

```bash
cp .env.example .env.local   # fill in the values
npm install
npm run dev
```

Add `http://localhost:3000/**` to Supabase's redirect URLs to test email links locally.

## Privacy

On either storage setting, short passages from documents are sent to Google Gemini while a check runs. Google's free tier may use prompts to improve its products, so use a paid Gemini tier before checking confidential documents.
