-- Buckets PRIVADOS. Fotos de las tarjetas (ejecutar una vez en el SQL Editor de Supabase).
-- Sin políticas sobre storage.objects: solo la API (service role) firma URLs de subida y lectura.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('tarjetas', 'tarjetas', false, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = false;

-- Bucket PRIVADO para las copias de seguridad diarias (la API también lo crea sola si no existe).
INSERT INTO storage.buckets (id, name, public, allowed_mime_types)
VALUES ('copias', 'copias', false, ARRAY['application/json'])
ON CONFLICT (id) DO UPDATE SET public = false;
