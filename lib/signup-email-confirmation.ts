// Supabase can prefix signup tokens issued during a PKCE flow.
export function isSignupEmailTokenHash(value: unknown): value is string {
  return typeof value === "string" && /^(?:pkce_)?[a-f0-9]{56}$/i.test(value)
}
