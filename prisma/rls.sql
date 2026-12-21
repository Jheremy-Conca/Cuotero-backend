-- Row Level Security: la base solo se usa desde la API (rol postgres vía Hyperdrive).
-- Se activa RLS SIN políticas y se quitan permisos a anon/authenticated, así ninguna
-- tabla queda expuesta por la API REST de Supabase con la anon key.
-- Ejecutar después de cada `prisma db push`:  npm run db:rls
ALTER TABLE "Cliente"     ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Venta"       ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Pago"        ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Seguimiento" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Producto"     ENABLE ROW LEVEL SECURITY;
ALTER TABLE "VentaDetalle" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Agregado"     ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON "Cliente", "Venta", "Pago", "Seguimiento", "Producto", "VentaDetalle", "Agregado" FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
