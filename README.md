# Quizrom

Norsk AI-produsert stue- og pubquiz-app med direktesendt TV-show-visning på storskjermen, mobil som svarkontroller for spillerne, og egen mobil-fjernkontroll for verten.

## Funksjoner (v2)

- **4 spillformater i samme quiz:**
  - **Flervalg (A–D):** Klassiske 4 alternativer med fargekoder, tidsbonus og streak.
  - **Nærmest vinner:** Tall- og årstallsgjetting med slider/input på mobilen — nærmest fasit tar seieren.
  - **Fritekst med AI-dommer:** Spillerne skriver svaret selv; Gemini retter automatisk (tåler stavefeil og synonymer), og verten kan overstyre med ett trykk.
  - **Bløffmaker (Jackbox-stil):** Fase 1: spillerne dikter opp troverdige løgner. Fase 2: løgner + ekte fasit blandes og stemmes over — +1000p for sannheten og +500p per spiller du lurer!
- **Quizstudio – lag quiz fra hva som helst (`/ny`):**
  - Generer fra **tema**, **innlimt tekst/notater**, **nettside-URL** (`url_context`), eller opplastet **PDF / bilde / tekstfil**, pluss valgfri **Dagsaktuelt (Google-søk)**-bryter.
  - Full redigering av alle rundeformater, regenerering av enkeltspørsmål, lagring av utkast og redigering av lagrede quizer i `/mine-quizer`.
- **TV-show-produksjon & Vert-fjernkontroll (`/rom/[kode]/vert` & `/rom/[kode]/fjernkontroll`):**
  - Egen **mobil-fjernkontroll** via QR-kode: manuskort med fasit på forhånd, neste spørsmål, `+10s`, spiller-moderering, AI-dommer-overstyring og live lydbrett (trommevirvel, applaus, buzzer, fanfare).
  - **Kino-modus** på TV-en for ren storskjermvisning uten admin-knapper.
  - **AI-programleder** med valgbar persona (*Tørrvittig pubvert*, *TV-programleder*, *Koselig hyttevert*), live-kommentarer etter runder og opplesing med **Gemini 3.8 TTS** (med nettleser-fallback).
  - Konfetti på podium, **Kveldens kåringer** (*Raskeste avtrekker*, *Skarpskytter*, *Største bløffmaker*, *Ustoppelig avslutning*) og kopierbart resultatkort på mobilen.
- **Sikkerhet & robusthet:**
  - Fasit, vertsnøkkel og poengberegning ligger strengt på serveren og i atomiske Postgres RPC-er (`record_answer_atomic`, `apply_reveal_scores`, `override_answer_judgment`).
  - Rate limiting på AI- og opprettelsesendepunkter.
  - Mobil-reconnect ved skjermlås og nettverksbytte (`visibilitychange` / `online`).

## Teknisk stack

- **Frontend & API:** Next.js 16 (App Router) + React 19 + TypeScript + Tailwind CSS 4
- **Database, Auth & Sanntid:** Supabase (Postgres + RLS + RPC-er, Supabase Auth for valgfri vertskonto, Realtime Broadcast)
- **AI:** `@google/genai` (`gemini-4-hydrogen` for quiz & dommer, `gemini-3.5-flash-lite` for live-kommentator, `gemini-3.8-flash-lite-tts` for norsk stemme)

## Kom i gang

1. Kopier miljøvariablene:
   ```bash
   cp .env.example .env.local
   ```
   Fyll inn `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` og `GEMINI_API_KEY`.
2. Kjør migrasjonene i `supabase/migrations/` mot Supabase-databasen din.
3. Installer avhengigheter og start utviklingsserveren:
   ```bash
   npm install
   npm run dev
   ```

## Hovedruter

- `/` — Forside (bli med i rom eller åpne Quizstudio)
- `/ny` — Quizstudio (AI-generering fra tema/tekst/URL/fil + redigering, også `/ny?edit=<id>`)
- `/rom/[kode]/vert` — Storskjermvisning (lobby med QR, alle 4 spillformater, lyd, AI-stemme, podium & kåringer)
- `/rom/[kode]/fjernkontroll` — Mobil-fjernkontroll for verten (manuskort, lydbrett, +10s, AI-dommer-overstyring)
- `/rom/[kode]` — Mobilkontroller for spillere (null innlogging, lokal reconnect)
- `/mine-quizer` — Bibliotek for innloggede verter (rediger, start nytt rom, slett)
