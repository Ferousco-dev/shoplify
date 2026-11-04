# Change requests

CR-001 | 2026-08-29 | proposed | Raise i2i first-attempt verification pass rate
(both live turns converged only via regen fallback at 3-call cap). Candidates:
strengthen editImage preface with the plan's keep-clause verbatim; soften the
diff noop threshold for subtle global tone shifts. Not blocking release.
CR-001 | 2026-08-29 | CLOSED | Race replaces ladder: i2i + regen generate
concurrently, i2i assessed first, regen a verify away, one feedback retry.
Live: 124s/3 calls -> 54s/2 calls with the i2i winning outright. Two calibration
defects found and fixed in the process: the pixel-diff was grayscale (blind to
warmth/chroma - vetoed a judge-confirmed edit as a noop) and background/tone
targets were held to a small-element footprint. RGB per-channel diff at
threshold 20, global cap 0.95, scope defence for background/tone targets.
CR-002 | 2026-08-29 | WITHDRAWN before opening | GitHub-Action bug pipeline +
Claude standby auto-fix. User: client reports bugs directly; not wanted.
