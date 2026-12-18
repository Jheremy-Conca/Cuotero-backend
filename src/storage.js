// Fotos de tarjetas en Supabase Storage (bucket PRIVADO). Solo URLs firmadas.
// Se usa la API REST de Storage con la service role key (secreto del Worker).
export function storageSupabase(env) {
  const base = `${env.SUPABASE_URL}/storage/v1`;
  const bucket = env.FOTOS_BUCKET || 'tarjetas';
  const headers = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    'Content-Type': 'application/json',
  };
  // La ruta guardada es "tarjetas/<uuid>.jpg"; dentro del bucket el objeto es "<uuid>.jpg"
  const objeto = (ruta) => ruta.replace(/^tarjetas\//, '');

  return {
    // URL para que el frontend suba el archivo con PUT (válida 2 horas)
    async urlSubida(ruta) {
      const res = await fetch(`${base}/object/upload/sign/${bucket}/${objeto(ruta)}`, { method: 'POST', headers });
      if (!res.ok) throw new Error(`Storage upload/sign ${res.status}`);
      const { url } = await res.json();
      return `${base}${url}`;
    },
    // URL temporal para ver la foto
    async urlLectura(ruta, segundos = 3600) {
      const res = await fetch(`${base}/object/sign/${bucket}/${objeto(ruta)}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ expiresIn: segundos }),
      });
      if (!res.ok) return null;
      const { signedURL } = await res.json();
      return signedURL ? `${base}${signedURL}` : null;
    },
  };
}
