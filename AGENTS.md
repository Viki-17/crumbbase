# AGENTS.md — Crumbbase memory (revamp, started Oct 2026)

## Vision
Crumbbase = Logseq-style knowledge base fed by a learncache-style capture
pipeline. YouTube first; books/blogs later. Single user, hosted on own server,
browser-accessed.

## Locked decisions (do not relitigate without asking)
- **DB: SQLite** (`./data/crumbbase.db`, WAL, `better-sqlite3` + versioned SQL
  migrations). No Mongo, no RabbitMQ, no Ollama — all removed Oct 2026.
- **AI: OpenCode sidecar only** (`pro` heavy / `flash` light, both default to
  `opencode-go/gpt-6-luna`, overridable via `OPENCODE_*_MODEL`).
  No embedding models in v1; semantic recall via FTS5 + AI-generated aliases.
  models in v1; semantic recall via FTS5 + AI-generated search aliases.
- **Safe copy: Markdown mirror + git push** to private GitHub repo
  (`./data/pages/*.md` + assets + `manifest.json`). Never commit the `.db`.
  Frontmatter carries block ids so the mirror is reimportable.
- **Transcripts: auto-fetch primary, paste fallback first-class**
  (`awaiting_paste` is a designed state, not an error).
- **Editing: read + annotate now; parent/child block tree underneath** so full
  outliner editing is a later UI upgrade, not a remodel.

## Schema (greenfield, old Mongo collections were deleted Oct 2026)
`sources(canonical_url UNIQUE) → transcripts → pages → blocks(parent_id, order,
props_json) + links(from_block→to_page/block) + tags + jobs + processing_logs
+ review_state`. No embedding columns (door open: `note_embeddings` later).

## Phases (update checkboxes every session)
- [x] **P0 Foundation** ✅ DONE — SQLite + migrations, zod config (`DATA_DIR`,
  transcript provider, `GITHUB_BACKUP_*`), setup/status (yt-dlp/ffmpeg, backup
  health), Markdown format spec.
- [ ] **P1 MVP: capture & revisit YouTube** ⏳ IN PROGRESS — capture API + canonical/dedupe
  (409 duplicate) + yt-dlp ingest + paste fallback + AI structure
  (tldr/key-ideas/claims/questions/tags/aliases) + page/blocks outline UI +
  FTS5 search + recents/favorites + SSE + git auto-backup.
- [ ] **P2 Web of notes** — `[[link]]` parse + backlinks panel, graph from
  `links`, timestamp deep-links, daily review queue + daily-journal page.
- [ ] **P3 Breadth & polish** — PDF/book + blog ingest, AI folders, ZIP export,
  extension/PWA share (installable shell DONE Oct 2026, share-target pending),
  password auth, TTS re-wire.

## Session discipline
- Keep exactly one phase `in_progress`; mark done only when verified running.
- Update this file at session end: phase status, new decisions, new gotchas.
- Infra: Node + SQLite + `opencode serve :4096` + yt-dlp/ffmpeg + git.
  No brokers, no Atlas, no whitelist pain.

## Deployment (server: `web.chatcrumbs.com`, repo at `/root/crumbbase`)
Full guide in `DEPLOY.md`. Production shape, verified Oct 2026:
- Frontend = **static files** at `/var/www/crumbbase/dist` (owner
  `www-data:www-data`), served by nginx site `web.chatcrumbs.com`
  (`/api` → `127.0.0.1:3001/api`). NOT the pm2 `crumbbase-client` app
  (Vite dev server — never start it in production).
- Backend = pm2 `crumbbase-api` (`./server/index.js`) + sidecar pm2
  `crumbbase-opencode` (`opencode serve --port 4096 --hostname 127.0.0.1`).
  V2 `opencode serve` requires HTTP Basic auth (user `opencode`): set
  `OPENCODE_PASSWORD` in `.env`; `ecosystem.config.js` loads `.env` and passes
  it to both sidecar + API. `pm2 save` after start/delete changes. Logs are
  repo-local `logs/api-*.log`.
- After any `client/` change: `npm run build` → `rsync -a --delete
  client/dist/ /var/www/crumbbase/dist/` → `chown -R www-data:www-data` →
  `nginx -t && nginx -s reload` → verify new `index-*.js` hash is served.
  Server-only changes just need `pm2 restart crumbbase-api`.
- `better-sqlite3` pinned to **v12** (server runs Node 20; v13 needs Node
  ≥ 22 and segfaults Node 20 silently). Never upgrade without Node 22+.

## Gotchas log
- better-sqlite3 repos are synchronous: they return values, not promises.
  `await` on them is harmless but `.catch()` chaining throws
  (`... .catch is not a function`) — guard with try/catch instead.
  Audited Oct 2026: worker tick was the only `.catch` offender.
- `fetch failed` from OpenCode calls = sidecar not running. It must be up
  (`opencode serve --port 4096 --hostname 127.0.0.1`) before any structure job
  runs; client error now names the URL. A `failed` source needs manual reset
  to `processing` + a fresh `structure` job (retries are exhausted).
- OpenCode **V2** (`opencode v2.6.6`, auto-active by Dec 25 2026) broke the V1
  API our client used: `/session` routes are gone (405) and `/api/*` needs
  HTTP Basic auth (`opencode` + `OPENCODE_PASSWORD`). V2 `opencode serve`
  generates a random password on every start unless `OPENCODE_PASSWORD` is in
  its env (we load `.env` from `ecosystem.config.js`). Sidecar model catalog
  (`/api/model`) is empty for ~20-30s after a restart while it warms up —
  calls in that window get 404 `ModelNotFoundError`; wait/retry. Our client
  now POSTs `/api/experimental/generate/text` with
  `{prompt, model:{providerID, id}}`. `@opencode-ai/sdk` removed.
- Mongoose buffers ops while disconnected: guard queue tick and endpoints with
  `mongoose.connection.readyState !== 1`. (Kept as a lesson for SQLite: never
  let a health endpoint hang on a down dependency.)
- better-sqlite3 v13 requires Node ≥ 22 — on Node 20 it segfaults with a core
  dump and ZERO log output (even `:memory:` open crashes; pm2 shows restarts
  climbing, err log empty). Pinned to v12; diagnose with
  `timeout 20 node server/index.js` in the foreground.
- Old-stack strings (Mongo/Rabbit/Ollama) in `logs/*.log` are stale file
  content from pre-revamp runs — `truncate -s 0 logs/api-*.log` after restart
  for a clean view. Revamp code has zero references to those services.
- YouTube fetch needs **deno** (`/usr/local/bin/deno`, installed Oct 2026):
  yt-dlp must solve YouTube's JS bot-challenge and deno is the only runtime
  it enables by default (Node 20 reports "unsupported", all others show
  "unavailable"). Without deno every fetch fails with `The page needs to be
  reloaded` even with valid cookies. Surfaced as `denoAvailable` in
  setup/status + Settings; ingest logs name deno when that error hits.
  Re-run a stuck `awaiting_paste` source by enqueueing a fresh `ingest` job —
  no endpoint for it, use `enqueueJob({type:'ingest',sourceId})` directly.
- Backup push uses its own deploy key: `~/.ssh/id_ed25519_crumbbase_backup`
  via ssh alias `github.com-crumbbase-backup` (`.env` `GITHUB_BACKUP_REPO`
  uses that host). The server's default key belongs to another repo and gets
  `Permission ... denied to deploy key`. Add the `crumbbase-backup-deploy`
  pubkey to the backup repo with write access. If push is rejected with
  `fetch first` (diverged histories), merge in `./data` (manifest conflicts:
  keep local — it matches `pages/` on disk) and push.

- YouTube cookies: a Netscape file that passes the Settings validator can
  still be a logged-out export. Logged-in sessions carry `LOGIN_INFO` (plus
  `__Secure-3PSID`/`3PAPISID`); the 16:07 Nov 18 export lost `LOGIN_INFO` and
  hit `Sign in to confirm you’re not a bot` on every fetch. Even valid cookies
  are flaky from the datacenter IP (same file: 1 success / 3 failures / then
  success again) — use ↻ Retry fetch (below) rather than re-capturing.
- YouTube "The page needs to be reloaded" with valid cookies + deno present =
  stale yt-dlp, not cookies. yt-dlp 2026.08.19 + deno 2.9.x fails n-challenge
  solve (`a.addOnDisposeCallback is not a function`, solver v0.8.0) on new
  players; fixed upstream in 2026.11.23 (yt-dlp#18123). Fix is `yt-dlp -U`
  (Dec 7 2026: 2026.08.19 → 2026.12.06, verified 3/3 previously-failing IDs
  fetch cleanly). No pm2 restart needed (worker spawns yt-dlp per job).
## Sessions
- Oct 2026 (revamp kickoff): replaced memory; removed Ollama dep + all
  embedding call sites (ask/auto-connect/suggest-links return 501 until P1/P2
  rebuilds them on FTS/LLM). P0 not started.
- Oct 2026 (P0 done): SQLite layer (`server/db/`: db.js WAL+FK, migrate runner,
  001_init.sql with 10 tables + blocks_fts), config gains DATA_DIR /
  TRANSCRIPT_PROVIDER / GITHUB_BACKUP_*, setup/status gains sqlite+tools+backup
  sections via `server/services/setup-checks.js`, Markdown mirror spec frozen
  (`server/db/MARKDOWN_FORMAT.md`), `/data/` gitignored. Verified: fresh
  migrate, round-trip, FTS alias search, FK enforcement, idempotency.
  Live boot/endpoint confirmation pending on user server (Atlas + yt-dlp).
- Oct 2026 (P1 cutover): deleted all Mongo surface (models/index.js, storage.js,
  Mongo jobs.js, rabbitmq.js, migrate-*.js scripts, old index.js routes, old
  worker handlers) + uninstalled mongoose/amqplib/uuid/multer. New shell:
  `server/index.js` (setup/status on sqlite, generic SSE `/api/events/:scope`,
  404 JSON), `server/worker.js` (SQLite poll + empty DISPATCH), `server/db/jobs.js`
  (SQLite queue/logs port). Config has no connection strings. Verified: local
  boot with zero external services, setup/status green, old routes 404,
  synthetic job queued→complete with warn log. Fixed `getLogsForSource(null)`
  (`IS` not `=`). Old React views will 404 until P1 rebuilds them.
- Oct 2026 (P1 capture+ingest): `server/lib/urls.js` (canonical/dedupe, YT
  shorts/embed/live + t= parse), `server/db/sources.js` repo,
  `POST /api/capture` (201 / 409 duplicate / 400) + sources list/detail/paste/
  delete, `server/handlers/ingest.js` (yt-dlp meta+captions, VTT parse with
  dupe-collapse, auto→awaiting_paste / yt-dlp→throw / paste→skip). Verified
  live: 400/409/paste flows green, real YouTube fetch (60 segments) works,
  cascades wipe clean. Structure handler + outline UI still to come.
- Oct 2026 (P1 structure): `server/db/pages.js` repo (blocks/tags/FTS/search),
  `server/services/mirror.js` (MARKDOWN_FORMAT writer + manifest),
  `server/handlers/structure.js` (pro generateJSON → zod → page replace +
  tagged/indexed blocks + mirror, final-attempt marks source failed).
  Verified offline with stubbed AI: 8 blocks, tag normalize, FTS alias hit,
  mirror sections/deep-links, idempotent replace, failure semantics, paste
  chunks carry no timestamps. Fixed mirror.js require paths (`../db/*`).
  Live AI run needs OpenCode sidecar (not running in sandbox).
- Oct 2026 (P1 backup): `server/handlers/backup.js` (`backup` jobs: debounce
  5min, init+remote+branch ensure, commit pages/assets/manifest, push, state;
  `.db*` + state never committed via `data/.gitignore`), wired in DISPATCH +
  structure completion + `POST /api/backup/run` (202). Verified live against
  real repo `Viki-17/crumbbase-backup` (SSH): push, excludes, state, debounce,
  remote cleaned; route→worker→skip path green. P1 stays open pending a
  real end-to-end on user server (sidecar AI + human UI pass).
- Oct 2026 (model switch): pro/flash now default to
  `opencode-go/muse-spark-1.3-contributor` (`OPENCODE_*_MODEL` overridable);
  client error names sidecar URL. Verified live via sidecar (1.9s JSON
  roundtrip). Failed source requeued → completed (20 blocks, 12 tags).
- Oct 2026 (P1 UI): backend `GET /api/pages/:id` (tree+source),
  `GET /api/search` (FTS+context, 400 if <2 chars), `PATCH /sources/:id`
  (star), list gains starred/sort=opened. Frontend rewritten: App shell +
  Library (capture bar+filters+cards) / SourceView (status pipeline, paste
  box, outline, transcript, logs, 3s poll) / SearchView + Outline renderer
  (kind sections, ts deep-links, collapsible transcript) + fresh index.css.
  Deleted all old book UI components/styles. Verified: vite build, live page/
  search/star/filter/404 flows, cascade wipe clean. Backup job still to come.
- Oct 2026 (P1 UI polish + cards): Library grid (thumbnail/avatar, TLDR
  snippet, top-3 tags, note count via `listSourcesWithPreview`/`getSourcePreview`;
  Starred checkbox → pill toggle), SourceView hero + sticky head + Outline/Cards/
  Focus toggle + Copy MD + clickable hero tags, Outline restyled (TLDR callout,
  idea/claim cards, question checklist, `stripHashtags` render fix, prominent
  ▶ timestamps, per-card copy), new `CardDeck.jsx` (visual Zettel preview, no DB
  change). `structure.js` stops baking `tagInline` into blocks (tags stay in
  tags table + mirror ## Tags). Atomize draft (manual, no auto-enqueue):
  `server/handlers/atomize.js` (zod schema, flash prompt, local sentence-split
  fallback ≤280 chars, idempotent `commitZettels` with links edges) +
  `GET/POST /sources/:id/zettels/preview|commit` + mirror `## Zettels` section +
  `✨ Make cards` button (AI draft w/ local fallback). Verified: vite build,
  syntax checks, local draft (3 cards, long→2 split), preview/commit
  idempotency + mirror sections on temp DATA_DIR.
- Oct 2026 (P2a search recall + P2b concepts): FTS now indexes tags in the
  aliases column (`indexBlock` gains `tags`), claims gain AI aliases + entity-
  aware alias rule, `searchBlocksWithContext` is AND-then-OR (exact first,
  `or` fills to limit) with `<mark>` snippets + `matchedTags` + per-block
  concepts, `scripts/reindex-fts.js` backfills old rows. Concepts layer:
  `003_concepts.sql` (concepts/concept_links/rejections; blocks cascade,
  concepts survive), `server/db/concepts.js` (autocreate+alias merge, content-
  match assignment 1.0/0.8, tag edges 0.6, `[[wikilink]]` parse, unlinked
  suggest via FTS AND, graph rollup), entities extracted in the same pro call
  (no extra latency) + `link_index` job (`handlers/concepts.js`, flash w/
  local fallback) for backfill via `POST /sources/:id/concepts/extract`,
  hybrid accept/reject endpoints, `GET /graph`, mirror `## Concepts`
  (export-only) + spec update. UI: Search groups by source w/ exact+related
  counts + why-matched chips, `[[concept]]` chips on all cards, Concepts list/
  detail (linked + unlinked accept/dismiss), bipartite Graph view, `Link
  concepts` button on old pages. Verified on scratch + real-DB copy + live:
  `palantir impact` → 1 exact + 9 related (tagged-only FDE idea found), link/
  accept/reject/graph/mirror green, reindex idempotent, live DB migrated +
  reindexed (157 blocks), vite build green. Sidecar confirmed up (link_index
  ran via flash).
- Oct 2026 (concept query expansion): OR pass widened with concept-alias words
  (`findConceptsForTokens`/`conceptAliasWords`, `GET /search` reports
  `expanded`), so acronyms coined after indexing still retrieve (`quuxrunner`
  test green, AND stays strict). Verified generic with made-up terms (Zeftron),
  client shows `via [[...]]`, vite build green.
- Oct 2026 (E1+E2+E3 smart entities): `004_concept_evidence.sql` (edge
  evidence, concept status provisional/established + first_seen, link_state
  fingerprint, concept_suggestions queue). E1: entities carry verbatim
  evidence sentences (schema+prompt+pass-through) + safety-net link_index when
  empty. E2: catalog-aware flash extraction (reuses existing names verbatim),
  evidence-anchored assignment (quote match 1.0, else name/alias/tag), edge
  evidence backfill, multi-source promotion, pre-AI fingerprint gate
  (`{refresh:true}` forces; manual button sends it). E3: sweep job (local
  promotion + flash-judged duplicate pairs by index ref → pending merge
  suggestions, never silent) every 3rd capture + manual Sweep button, Emerging
  radar, evidence shown on concept pages + chip tooltips, `[[*]]` marks
  provisional chips. Fixed pair-skip bug (alias overlap hid split rows) +
  name-match fragility (index refs). Verified live-AI end-to-end: evidence on
  edges, provisional→established, cached retry, merge accept absorbs loser as
  alias, sweep judged FDE-team distinct + Palantir-Tech same, 004 migrates
  real-DB copy cleanly, vite build green.
- Oct 2026 (sweep clarity): sweep reports `scanned{concepts,links}` and
  short-circuits with guidance when zero concepts exist (both live link_index
  jobs were sweeps over an empty table — per-page extraction never ran, so
  0/0/0 was correct, not a failure). Diagnosis: old pages need one Link
  concepts run; new captures auto-link in structure.
- Oct 2026 (mobile UI): bottom tab bar + static top brand bar ≤860px (sidebar
  hidden), 16px inputs (no iOS zoom), stacked capture bar, single-column grids,
  SourceView single-row sticky head (sticks to top:0, no gap sliver), compact
  hero row (92px thumb), 2-col action grid with subtle Delete, tags collapsed
  to 8 + show-all toggle, graph scrolls horizontally, toasts bottom-center
  above tab bar. Verified: vite build green.
- Oct 2026 (reading font): Libron v0.31 (OFL, self-hosted `client/public/fonts/
  libron/` + OFL.txt) for prose surfaces only (TLDR, card bodies, questions,
  snippets, transcript, evidence, library preview); UI chrome stays Inter.
  Unused Merriweather dropped from index.html. Verified: vite build green.
- Oct 2026 (daily backup): at most one push/day, no push when mirror unchanged
  (`BACKUP_INTERVAL_MS` 24h replaces 5-min debounce; `lastCheckedAt` tracked
  alongside `lastBackupAt`; manual `/backup/run` bypasses gate but still skips
  empty pushes). Worker self-schedules an hourly due-check at boot + hourly
  (`hasPendingJob` guard). Verified live against local bare repo: push →
  gated skip → manual push on change → manual unchanged-skip, no empty push.
- Oct 2026 (server deploy): pulled revamp to `/root/crumbbase` (dropped 3
  local old-stack commits + stashed old-UI work per user — superseded by the
  SQLite rewrite), installed ffmpeg + yt-dlp binary, downgraded
  better-sqlite3 v13→v12 (Node 20 segfault), clean `.env` (old Mongo-secrets
  `.env` kept as `.env.old-stack.bak`, gitignored), rebuilt client and synced
  `/var/www/crumbbase/dist`, pm2 `crumbbase-opencode` + `crumbbase-api` online
  (`pm2 save`). Verified: setup/status green (sqlite 21 tables, tools true,
  sidecar reachable), paste→structure→complete smoke test with live AI
  (page + 12 search hits, then deleted), web + nginx API agree. Completed
  truncated `DEPLOY.md` (§7 tail + §8 nginx + §9 update flow + §10
  troubleshooting) and added Deployment section + gotchas here.
- Oct 2026 (ops: solace stop + opencode retry): stopped pm2 `solace` (clean
  SIGINT shutdown, `pm2 save`); it is unrelated to crumbbase (own Telegram/
  Mongo/Ollama stack). crumbbase-api 47 restarts is a historical pm2 counter —
  process stable, err log empty. Two `structure` jobs failed 4x with
  `[OpenCode] Empty response from model` (transient model-side empties, not a
  sidecar outage — PONG + real-prompt tests passed); manual reset to
  `processing` + fresh `structure` jobs completed both (31 + 69 blocks).
  LANDMINE: a `git pull` fast-forwarded the tree to OKF `aedeed6` while pm2
  still runs pre-OKF code, and `npm install` was never re-run (`js-yaml`
  missing). Do NOT `pm2 restart crumbbase-api` until deps are installed, and
  even then it deploys OKF server code — follow `OKF_SWITCH_RUNBOOK.md`.
- Oct 2026 (settings page): sidebar `setup status` link + new Settings view
  (desktop sidebar, 5th mobile tab): status dashboard, transcript-provider
  select (DB `app_settings` via `005_settings.sql`, effective immediately, no
  restart), YouTube cookies paste (validates Netscape + youtube.com, writes
  `0600 <DATA_DIR>/youtube-cookies.txt`, metadata-only responses + test-fetch
  button). All `/api/settings*` gated by `SETTINGS_TOKEN` (timing-safe
  compare, fail-closed when empty; UI keeps it in sessionStorage). Ingest
  prefers the UI cookies file, then `YTDLP_COOKIES`. Verified: 403/403/200
  gate, 400 validation, save→0600→test→delete round-trip, provider override
  live, 005 migrates (22 tables), new bundle served, pushed.
- Oct 2026 (PWA installable shell): `vite-plugin-pwa@0.21` (Vite 5-compatible
  pin) with `autoUpdate` generateSW (shell + woff2 precache, no API caching,
  no navigateFallback — app boots to Library from memory), manifest
  (standalone, `#0f1115`, 192/512 + maskable). Custom crumb-trail icon replaces
  `vite.svg`: `public/icon.svg` source of truth + `scripts/gen-icons.py` (PIL,
  4x supersample) renders `public/icons/` set. `main.jsx` registers SW via
  `virtual:pwa-register`. Verified: vite build, manifest JSON valid, SW fetch
  handler via workbox, preview serves manifest/sw/icons byte-identical with
  correct MIME, eslint clean. Deploy rides the normal client flow (rebuild +
  rsync dist); share-target still pending. Gotcha: local preview ports collide
  with other projects' vite servers — verify with `--strictPort --host` + byte
  compare, not just status codes.
- Oct 2026 (hub sync): manual content sync between machines via the backup
  repo as hub (`POST /api/sync/run` → `sync` job, ⇅ Sync button in Library).
  Identity is `canonical_url` (UUIDs are per-machine). New pieces:
  `services/mirror-import.js` (parser half of MARKDOWN_FORMAT — block ids
  reused for stable re-export, tags/aliases/timestamps/zettel edges, paste-vs-
  caption origin heuristic, per-page transactions), `handlers/sync.js` (fetch +
  `git show` pull, newer-wins by `updated_at`, then manual backup push),
  `006_sync_job.sql` (jobs CHECK rebuild, data-preserving). Renderer now emits
  `<!-- source: -->` on zettel bullets (edge survived reimport); `addBlock`/
  `createPage` accept explicit ids; backup push failures name divergence +
  point at sync; sync push auto-merges (`-X ours` + manifest entry-union, safe
  because pull already resolved content). Verified on scratch DBs + file://
  hub + live boot: 2+5 union both directions, hub-newer update applied,
  idempotent re-run (all skipped, no empty push), FTS/concept-link rebuild on
  imports, `.db` never tracked, 006 migrates a real-DB copy intact, 400/202/
  409 routes, vite build + eslint clean. Server deploy needs only restart
  (migration auto-runs); client button rides the normal dist flow.
- Oct 2026 (OKF switch): mirror is now a conformant Google OKF v0.2 bundle
  (`type: Video Notes`, description/resource/tags/sources/generated/status,
  `pipeline_status` rename — old `status` collided with lifecycle, `## Tags`
  section dropped for frontmatter `tags:`, bundle-root `index.md` with
  `okf_version`). New dep `js-yaml` (pure JS). Importer is dual-format (YAML
  parse, legacy ## Tags/exported_at/status fallbacks), preserves `link_state`
  across replace-imports (no link_index AI storm on identical pages), adopts
  hub page ids (no parallel manifest entries), prunes stale id entries/files.
  Backup tracks `index.md`; sync merge regenerates (never merges) the index.
  Scripts: `reexport-okf.js` (flag day) + `check-okf.js` (§11 self-check).
  Runbook: `OKF_SWITCH_RUNBOOK.md` (pre-flight → code-everywhere-first →
  canary → re-export → sync → rollback). Verified on scratch + file-hub +
  live boot + real-DB copy: lossless legacy import (27/27 tags), round-trip
  stable, old-hub sync converts + converges, second sync all-skipped, DB
  counts intact, no migration (rollback = revert + restart). NOT YET DEPLOYED
  — prod still on old format; run the runbook top to bottom.
- Oct 2026 (dense summary): new `Detailed summary` section alongside TL;DR
  (300-600 words, same `pro` call, zero extra latency — `detailedSummary`
  field in `notesSchema` with `""` default so legacy payloads validate, block
  kind `detailed-summary` at position 1, FTS-indexed + tag-attached like TL;DR).
  Mirror `## Detailed summary` is multiline prose (content verbatim + id on its
  own `<!-- block:uuid -->` line; importer re-joins paragraphs into one block,
  id-stable, byte-identical round-trip, legacy mirrors import cleanly). UI:
  Outline prose callout between TL;DR and ideas, CardDeck untouched (whitelist),
  concept extraction reads the new prose. Old pages: `POST
  /api/sources/:id/summary/backfill` (additive insert at position 1 + mirror +
  backup + link_index; skips when present; never replaces, so zettels survive)
  with a `✨ Detailed summary` button in SourceView shown only when missing.
  Verified on scratch DB (9/9: schema/prompt/render/parse/reimport/legacy/FTS/
  skip/404), vite build + eslint (7 pre-existing errors, none new). Gotcha:
  `renderMarkdown` takes `source.url` — a bare `sourceUrl` there throws.
- Oct 2026 (drop follow-up questions): section removed everywhere — schema/
  prompt/block loop (`structure.js`), mirror `SECTIONS` + spec example,
  Outline/CardDeck render + orphaned CSS (incl. dead `SECTION_ORDER`
  fallback), concept/atomize kind filters, `reindex-fts` kind set. Old records:
  `007_drop_questions.sql` purges question blocks + FTS rows on boot (tags/
  links/concept edges cascade via FK), importer unmaps `## Follow-up
  questions` so legacy mirrors + hub sync converge instead of reintroducing,
  `scripts/purge-questions.js` rewrites all mirrors in one shot. Verified on
  scratch DB (6/6: schema strips legacy field, 007 SQL purges blocks+FTS+tags,
  purge script rewrites, legacy import drops, renderer clean), vite build +
  eslint (7 pre-existing errors, none new).
- Oct 2026 (deploy: dense summary + question drop): shipped working tree to
  prod (client build `index-CSVAVBgi.js` rsynced + nginx reloaded, hash
  verified 200; `pm2 restart crumbbase-api` healthy, 22 tables, sidecar
  reachable). Boot auto-ran 007 (509 question blocks purged, 17370→16861,
  sources/pages intact at 139). `purge-questions.js` rewrote 139 mirrors;
  removed one orphan smoke-test ghost (`e1f75b05…`, no DB page) via
  removeManifestEntry/removePageMirror; `check-okf.js` conformant (139 +
  index). Manual backup pushed (`4de0f55`, 139 pages). Live smoke: backfill on
  one prod page via sidecar pro call → 4029-char summary block + mirror.
  Backup of that lands on the daily gate (no forced second push). Other sync
  machines still need pull + restart before their next sync (runbook §3).
- Oct 2026 (Dev Core reader): new sidebar entry "Dev Core" (right after
  Library; mobile tab "Study" replaces Settings in the bottom bar — Settings
  gear moved to mobile-topbar top-right). Verbatim reader for a 62-file
  SingleFile save of Hello Interview's "System Design in a Hurry":
  originals copied untouched to `data/hurry-course/` (gitignored, 163MB,
  never mirrored/backed-up). `server/handlers/course.js`: GET `/api/course/
  lessons` (filename-derived title/num + SingleFile `url:` head comment,
  cache keyed on dir mtimes, subfolders → their own groups) + GET
  `/api/course/raw/{*raw}` (`res.sendFile` — byte-for-byte; verified 62/62
  cmp-identical; path-traversal-safe). NEW `CourseView.jsx`: lesson list +
  filter + iframe reader, prev/next, original-link; desktop two-pane, mobile
  uses a select dropdown + jump buttons. Dark toggle added later (Moon/Sun
  button): injects an `invert(1) hue-rotate(180deg)` stylesheet into the
  same-origin iframe document at display time (`#crumbbase-dark`), media
  double-inverted to keep true colors; filter targets `body` (html only gets
  a black canvas — avoids root-filter propagation quirks); files on disk stay
  byte-identical, removal of the style restores the saved look; preference
  kept in localStorage `devcore-dark` (dark is the default; only an explicit
  "0" opts out). Fixed along the way: mobile had NO way
  to open a lesson (side list hidden, picker only rendered post-selection) —
  empty state now shows a `course-pick` select on ≤860px. Verified with
  headless Chrome + CDP (style injects, computed filter set, survives 15s +
  Next-nav, desktop+mobile screenshots dark): toggle works — a "not
  switching" report with the button visible means a stale bundle/SW on that
  device (rebuild + rsync dist + hard refresh). Gotchas: Express 5 wildcard routes
  need `{*name}` (bare `*` throws path-to-regexp v8 PathError) and `{*raw}`
  params arrive as an **array with one element per path segment** (split on
  `/` then decoded) — rejoin with `rawParam.join("/")`; URLs built client-
  side via `id.split("/").map(encodeURIComponent).join("/")`. To add more
  packs later: drop HTML files (root = "Lessons" group, subfolders = named
  groups) into `data/hurry-course/` and reload — no code change.
- Nov 2026 (grills): added `data/hurry-course/Grills/` with
  `backend-scaling-grill.html` + `data-modelling-grill.html` (byte-identical
  `cp`, cmp-verified) → separate **Grills** group via the subfolder rule;
  no other saves in `~/Downloads/notes/` were added (11 grill files exist
  there — ask before bulk-dropping). `course.js lessonMeta` now humanizes
  all-lowercase dashed filenames into titles ("Data Modelling Grill"),
  gated on `title === title.toLowerCase()` so existing mixed-case lessons
  ("Real-time…", "Multi-step…") are byte-untouched. Not deployed (copy the
  folder + rsync/restart for the title fix).
- Nov 2026 (Dev Core mobile revamp): real grouped lesson list on mobile
  ≤860px (was select-only; groups + in-panel filter, 44px rows,
  3-line titles) — empty-state `course-pick` select deleted. Lesson open =
  **full-screen fixed sheet** (`.course-view.reading`: `position:fixed`,
  bottom = tab-bar top `calc(65px + safe)`, z-25, open animation) — no more
  `calc(100vh - 240px)` guessing; view-head hidden while reading; original
  link + dark toggle moved to icon buttons in the reader head (all
  viewports, desktop regressed cleanly); close returns to the list at top.
  **CRITICAL SW GOTCHA: vite-plugin-pwa silently defaults workbox
  `navigateFallback` to `index.html` — the generated NavigationRoute served
  the app shell for same-origin IFRAME navigations**, i.e. `/api/course/raw/*`
  lesson loads rendered Crumbbase inside the iframe (preview AND any
  browser with the SW active — likely broken in prod since the PWA drop).
  Fixed via `workbox.navigateFallbackDenylist: [/^\/api\//]` in
  vite.config.js. Verified headless-Chrome CDP at 390×844: list render,
  Grills group scroll, open/close round-trip, iframe doc = real lesson
  (title+176K chars) + dark style injected, desktop two-pane intact after
  button move; vite build green. Deploy: normal rebuild+rsync flow —
  devices get the fixed SW on next autoUpdate; hard refresh if stale.
- Nov 2026 (Dev Core jump-bar icons): prev/next chevrons were rendering as
  EMPTY boxes on mobile — root cause: `.course-select` had `flex: 1 1 auto`,
  its flex-basis tracked the LONGEST `<option>` (60+ lessons), overflowed the
  row and squeezed the buttons until their SVGs collapsed to width 0 (via
  global `img, svg { max-width: 100% }`). Fix: select `flex: 1 1 0;
  min-width: 0`, jump buttons/wrapper `flex-shrink: 0; min-width: 44px`
  centered inline-flex, chevrons 16→20px (aria-labels), select
  `appearance: none` + inline-SVG chevron background (`--text-dim`, 14px at
  right 12px) replacing the tiny native spinner, font 15→16px (iOS zoom).
  Verified headless-CDP 390×844: SVGs non-zero, no row overflow, prev
  disabled on first lesson / next on last, desktop two-pane untouched,
  vite build green. Deploy = normal client rebuild+rsync; hard refresh
  phones for the new SW.
- Nov 2026 (deploy: Dev Core reader + mobile revamp + grills): shipped HEAD
  `874927d` to prod. Client rebuilt (`index-CJsORHnF.js`) → rsync dist →
  chown www-data → `nginx -t`/reload; served hash verified. `pm2 restart`
  crumbbase-api healthy; live checks: setup/status green, `/api/course/lessons`
  = Lessons(56) + Grills(2) + Updates Jan 2026(5) + Updates Feb 2026(1),
  grill titles humanized ("Backend Scaling Grill"), `/api/course/raw/Grills/
  backend-scaling-grill` 200 byte-size match, sw.js served with
  `denylist:[/^\/api\//]`. Note: lesson ids carry NO `.html`; raw URL is id
  as-is (route appends `.html`) — appending `.html` yourself 404s. Phones
  need a hard refresh to pick up the fixed SW.
- Nov 2026 (retry fetch + missing thumbnails): pasted sources had null
  title/thumbnail — auto-fetch aborted before yt-dlp ran, and paste never
  backfilled metadata, with no way to retry. Added `refresh` ingest payload:
  `POST /api/sources/:id/refetch` (404/409 guards via new
  `jobs.hasPendingJobForSource`; complete→keeps status, else sets queued).
  Ingest with `{refresh:true}` is metadata-only when a transcript exists
  (sets fetching then restores previous status; touches only
  title/creator/duration/thumbnail_url — transcripts, blocks, zettels and
  concept links untouched); sources without a transcript retry the full
  yt-dlp→captions→structure flow. UI: `↻ Retry fetch` in SourceView for
  awaiting_paste/failed/complete-missing-title-or-thumb + banner copy.
  Verified on scratch DB with a stub yt-dlp (metadata-only kept transcript
  byte-identical; awaiting source fetched captions and queued structure;
  duplicate POST 409) and live route/worker. Deployed (client
  `index-CCwgJdKG.js`, api restart) and backfilled the two pasted videos
  (xWk9MP4ed-4 needed 3 retries; du5nJ4luqMI one) — titles + thumbnails now
  in Library, transcripts 19.7K/26.4K chars and blocks 96/63 intact, no
  structure jobs. Gotcha: the user's newer cookie export lacked LOGIN_INFO
  and was mostly unusable; see Gotchas log.
