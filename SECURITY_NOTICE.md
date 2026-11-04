# Read this first (human or coding agent)

On 2026-11-04 this repo was found to contain hidden malicious code: a large block of
obfuscated JavaScript appended after trailing spaces on the last line of some files, so it was
invisible in editors. It executes when the file is run (for example `npm run <script>`, or a
dev/build step that loads `postcss.config.js`) and opens a connection to an outside server.
The same code was found in several of the owner's other projects.

## What was done
- Removed the payload from `postcss.config.js`.
- **Deleted these 12 scripts from `scripts/`** (they carried the payload). They were not
  repaired, because their other contents could not be trusted:
  e2e-pipeline, final-audit, fix-metafield-constraints, full-round, human-fields,
  shopify-scopes, spec-check, spec-checklist, storage-report, storage-sweep,
  taxonomy-lookup, theme-namespace (all `.ts`).
- Removed the matching `package.json` shortcuts: e2e, taxonomy, storage:report, storage:sweep,
  spec:check, fix:constraints, spec:checklist, human:export, human:import, full:round, scopes,
  theme, audit, shipping:export, shipping:import.

## Rules for the next agent
1. Do NOT recreate those scripts by copying them from git history. History from 2026-07-15 on
   contains the payload. If you need one, rewrite it from scratch, or take the version from a
   commit older than 2026-07-15 and read every line, including very long lines, first.
2. Never run, decode or "deobfuscate by executing" any file with a line over ~1000 characters.
   Check with: `git grep -l 'global.o=\|global\[.r.\] *= *require'` and
   `awk 'length($0)>1000{print FILENAME; nextfile}'` on source files.
3. Treat all secrets that were ever on this machine as exposed. Rotate Shopify, Neon, R2, and
   any key in `.env.local` before relying on them.
4. Check `git diff` for any trailing-whitespace-only changes that hide long lines.
