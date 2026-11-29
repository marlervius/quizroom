# Quizrom

Norsk stue- og pubquiz-app med storskjermvisning for verten og mobil som svarkontroller for spillerne.

## Konsept (v1)

- **Format:** Storskjerm/TV viser spørsmål, nedtelling, fasit og poengtavle; spillere bruker mobilen som svarkontroller (Jackbox/Kahoot-stil).
- **Null friksjon for spillere:** Bli med via QR-kode eller 4-tegns romkode, velg kallenavn og avatar/emoji – ingen konto kreves. Spillerøkten lagres lokalt for sømløs reconnect.
- **Spillmekanikk (v1):** Flervalg (4 alternativer) med valgfri tidsbonus, streak-sporing, rundefasit med svarfordeling og «fun fact», samt podium ved slutt.
- **Quiz-laging:** AI-generert utkast fra tema, stikkord, vanskelighetsgrad og tone, med rask redigering før start (endre tekst, regenerer enkeltspørsmål, legg til/slett, endre rekkefølge).
- **Konto og lagring:** Valgfri innlogging kun for verten for å lagre og gjenbruke quizer; spillere er alltid gjester.

## Planlagt teknisk stack

- **Frontend & API:** Next.js (App Router) + React + TypeScript
- **Database, Auth & Sanntid:** Supabase (Postgres, Auth for vert, Realtime for lobby, spørsmålsflyt og live svar)
- **AI:** `@google/genai` (strukturert JSON-output for quizgenerering og enkeltspørsmål)
- **QR-kode:** `qrcode`

## Planlagt datamodell

- `quizzes` — `id`, `owner_id` (nullable), `title`, `settings` (jsonb), `created_at`
- `questions` — `id`, `quiz_id`, `position`, `prompt`, `options` (jsonb), `correct_index`, `fun_fact`, `time_limit_sec`
- `rooms` — `id`, `code`, `quiz_id`, `host_secret`, `status` (`lobby` | `question` | `reveal` | `leaderboard` | `finished`), `current_question_index`, `question_started_at`
- `players` — `id`, `room_id`, `nickname`, `avatar`, `score`, `streak`, `session_token`
- `answers` — `id`, `room_id`, `question_id`, `player_id`, `choice_index`, `points_awarded`, `answered_at`

> **Sikkerhetsprinsipp:** `correct_index` og poengberegning skjer kun på serveren mot `question_started_at`, slik at fasit aldri eksponeres til spillerklienten før reveal.

## Hovedruter

- `/` — Forside (lag ny quiz eller bli med i et rom)
- `/ny` — AI-generator + redigeringsvisning for quizen
- `/rom/[kode]/vert` — Storskjermvisning (lobby med QR/kode, spørsmål, fasit, poengtavle, podium)
- `/rom/[kode]` — Mobilkontroller for spillere (join, svarknapper, tilbakemelding)
- `/mine-quizer` — Bibliotek for innloggede verter
