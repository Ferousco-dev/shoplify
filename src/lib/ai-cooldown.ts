/**
 * Tiny circuit-breaker for the Anthropic (Claude) provider.
 *
 * The AI stack falls back Claude → Gemini everywhere. But without a breaker,
 * every call re-tries a dead Claude first (a wasted ~1s round-trip + the 400)
 * before falling back. Once Claude fails with a persistent error (no credit,
 * bad key, quota), we skip it for a cooldown window and go straight to the
 * fallback — then retry Claude after the window so it self-heals automatically
 * when credits/keys are fixed (no restart needed).
 */

const COOLDOWN_MS = Number(process.env.CLAUDE_COOLDOWN_MS) || 5 * 60 * 1000;
let claudeDownUntil = 0;

export function claudeInCooldown(): boolean {
  return Date.now() < claudeDownUntil;
}

export function markClaudeDown(): void {
  claudeDownUntil = Date.now() + COOLDOWN_MS;
}

export function markClaudeUp(): void {
  claudeDownUntil = 0;
}
