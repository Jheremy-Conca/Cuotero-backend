// Valida el access token de Supabase Auth y que el correo sea el del dueño (OWNER_EMAIL).
const CACHE_MS = 60_000;
const cache = new Map(); // token -> { email, expira } (por isolate del Worker)

export async function verificarTokenSupabase(token, env) {
  const ahora = Date.now();
  const enCache = cache.get(token);
  if (enCache && enCache.expira > ahora) return enCache.email;

  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const user = await res.json();
  const email = user?.email?.toLowerCase() ?? null;

  if (cache.size > 100) cache.clear();
  if (email) cache.set(token, { email, expira: ahora + CACHE_MS });
  return email;
}
