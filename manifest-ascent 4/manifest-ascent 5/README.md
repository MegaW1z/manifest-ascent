# Manifest Ascent: Vercel deployment

This folder is the whole site: `index.html` (the game), `thumb.png`, and `api/` (four small serverless functions).

The game works without any setup. The three online features turn on by themselves once the matching settings below exist:

| Feature | Needs |
|---|---|
| AI judge for answers that aren't on the board, plus "About your answer" notes | `GEMINI_API_KEY` (free, from aistudio.google.com) or `ANTHROPIC_API_KEY` |
| Real percentiles, Daily class leaderboard | An Upstash Redis database |
| Students' "unfair answer" reports, viewable by you | Upstash Redis + `ADMIN_KEY` |

## 1. Deploy the folder (functions need the CLI or Git)

Vercel Drop serves static files, so to run the `api/` functions, deploy with the CLI or from GitHub.

```bash
cd manifest-ascent        # this folder
npx vercel@latest         # first time: link or create the project (pick your existing one)
npx vercel@latest --prod  # publish
```

Or push this folder to a GitHub repo and import it in Vercel (Add New → Project). Leave the framework preset as "Other" with no build command.

## 2. Add the database (free tier is plenty)

Vercel dashboard → your project → **Storage** → **Create / Connect** → **Upstash for Redis** → connect it to the project.
That adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` / `_TOKEN`) automatically. Both naming schemes work.

## 3. Add environment variables

Project → **Settings → Environment Variables** (Production):

- `GEMINI_API_KEY`: a free key from aistudio.google.com → Get API key (no billing needed; free-tier limits apply). Used first if set.
- `GEMINI_MODEL` (optional): pin a model; otherwise a fast Flash model is picked automatically.
- `ANTHROPIC_API_KEY`: your key from console.anthropic.com. Keep it secret: it lives only on the server and is never sent to students' browsers.
- `ADMIN_KEY`: any password you choose. Type it into **Stats & Badges → Teacher key** on your own device to see everyone's reports.
- `AI_MODEL` (optional): defaults to `claude-haiku-5-5`, which is fast and inexpensive.

Then redeploy (`npx vercel@latest --prod`, or "Redeploy" in the dashboard). Environment changes only apply to new deployments.

## 4. Check it

Open `https://YOUR-SITE.vercel.app/api/health`. You should see `{"ok":true,"ai":true,"db":true}`.

## Safety notes

- `/api/ai` only accepts the game's own two prompt templates and is rate-limited per IP (40/min), so it can't be used as a free general chatbot.
- Scores are validated server-side: one Daily score per player per day, and no impossible totals. Names and class codes are optional, trimmed and cleaned.
- Student names appear only if a student types one under **Stats & Badges**. Otherwise entries are anonymous.
- To check spending, set a monthly limit in the Anthropic console.
