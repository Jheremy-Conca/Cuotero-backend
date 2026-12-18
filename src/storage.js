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
    // Subida firmada (válida 2 horas). El frontend la usa con
    // supabase.storage.from(bucket).uploadToSignedUrl(objeto, token, archivo)
    async urlSubida(ruta) {
      const res = await fetch(`${base}/object/upload/sign/${bucket}/${objeto(ruta)}`, { method: 'POST', headers });
      if (!res.ok) throw new Error(`Storage upload/sign ${res.status}`);
      const { url } = await res.json();
      const completa = `${base}${url}`;
      return { bucket, objeto: objeto(ruta), token: new URL(completa).searchParams.get('token'), url: completa };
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
