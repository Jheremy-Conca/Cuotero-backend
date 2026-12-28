// Fotos de tarjetas y copias de seguridad en Supabase Storage (buckets PRIVADOS). Solo URLs firmadas.
// Se usa la API REST de Storage con la service role key (secreto del Worker).
import { infoCopia, ordenarCopias } from './lib/copia.js';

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
    copias: copiasSupabase(env, base, headers),
  };
}

// Copias de seguridad (JSON) en el bucket privado `copias`. Si el bucket no existe, se crea privado.
function copiasSupabase(env, base, headers) {
  const bucket = env.COPIAS_BUCKET || 'copias';

  async function crearBucket() {
    const res = await fetch(`${base}/bucket`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: bucket, name: bucket, public: false, allowed_mime_types: ['application/json'] }),
    });
    if (!res.ok && res.status !== 409) throw new Error(`Storage crear bucket ${res.status}`);
  }

  const noExiste = async (res) => res.status === 404 || /not found/i.test(await res.clone().text());

  return {
    async guardar(nombre, texto) {
      const subir = () =>
        fetch(`${base}/object/${bucket}/${nombre}`, {
          method: 'POST',
          headers: { ...headers, 'x-upsert': 'true' },
          body: texto,
        });
      let res = await subir();
      if (!res.ok && (await noExiste(res))) {
        await crearBucket();
        res = await subir();
      }
      if (!res.ok) throw new Error(`Storage subir copia ${res.status}`);
    },

    // [{ nombre, fecha, hora, bytes }], más nueva primero
    async listar() {
      const res = await fetch(`${base}/object/list/${bucket}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ prefix: '', limit: 1000, sortBy: { column: 'name', order: 'desc' } }),
      });
      if (!res.ok) {
        if (await noExiste(res)) return [];
        throw new Error(`Storage listar copias ${res.status}`);
      }
      const lista = await res.json();
      return ordenarCopias(lista.map((o) => infoCopia(o.name, o.metadata?.size ?? null)));
    },

    // Contenido de una copia (objeto) o null si no existe
    async leer(nombre) {
      const res = await fetch(`${base}/object/${bucket}/${nombre}`, { headers });
      if (!res.ok) {
        if (await noExiste(res)) return null;
        throw new Error(`Storage leer copia ${res.status}`);
      }
      return res.json();
    },

    async borrar(nombres) {
      const res = await fetch(`${base}/object/${bucket}`, {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ prefixes: nombres }),
      });
      if (!res.ok) throw new Error(`Storage borrar copias ${res.status}`);
    },

    // URL temporal que descarga el archivo (no lo abre en el navegador)
    async urlDescarga(nombre, segundos = 300) {
      const res = await fetch(`${base}/object/sign/${bucket}/${nombre}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ expiresIn: segundos }),
      });
      if (!res.ok) return null;
      const { signedURL } = await res.json();
      return signedURL ? `${base}${signedURL}&download=${encodeURIComponent(nombre)}` : null;
    },
  };
}
