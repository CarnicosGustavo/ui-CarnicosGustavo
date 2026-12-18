-- ============================================================================
-- Endurecimiento de la validación de saldos legacy (aplicado en producción)
-- ----------------------------------------------------------------------------
-- Companion de sql/2026-06-16_validacion_saldos.sql (migración reproducible).
-- Las funciones de saldos son SECURITY DEFINER: sin estos permisos, anon y
-- authenticated podrían ejecutarlas por /rest/v1/rpc/ y las vistas exponen
-- saldos de clientes.
--
-- Aplicado en el VPS el 18 dic 2026 sobre la base 'carnicos', como
-- supabase_admin. Equivalente a lo que hace m1-int/sql/03_security_hardening.sql
-- para las funciones que existían en la base de origen.
--
-- Verificación:
--   select has_function_privilege('anon','public.validar_saldo_legacy(integer,text)','EXECUTE');        -- f
--   select has_function_privilege('service_role','public.validar_saldo_legacy(integer,text)','EXECUTE'); -- t
--   select has_table_privilege('anon','public.v_validacion_saldos','SELECT');                            -- f
--   select has_table_privilege('service_role','public.v_validacion_saldos','SELECT');                     -- t
--   select has_schema_privilege('anon','staging','USAGE');                                              -- f
-- ============================================================================

-- 1) La RPC pública no se ejecuta desde anon/authenticated (queda solo service_role).
REVOKE ALL ON FUNCTION public.validar_saldo_legacy(integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION staging.validar_saldo_legacy(integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validar_saldo_legacy(integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION staging.validar_saldo_legacy(integer, text) TO service_role;

-- 2) search_path fijo en la funcion de staging (evita hijack por objetos del search_path).
ALTER FUNCTION staging.validar_saldo_legacy(integer, text) SET search_path = staging, public, pg_temp;

-- 3) Las vistas se leen con service-role (la UI); anon no ve saldos legacy.
REVOKE ALL ON public.v_validacion_saldos FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.v_validacion_docs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_validacion_saldos TO service_role;
GRANT SELECT ON public.v_validacion_docs TO service_role;

-- 4) El esquema staging no se expone por REST.
REVOKE ALL ON SCHEMA staging FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA staging TO service_role;

-- 5) Tablas de staging: solo el dueno (la funcion SECURITY DEFINER escribe).
REVOKE ALL ON staging.legacy_credit_clientes FROM PUBLIC, anon, authenticated;
REVOKE ALL ON staging.legacy_credit_documentos FROM PUBLIC, anon, authenticated;

-- 6) Para que las funciones nuevas en public no nazcan ejecutables por anon/authenticated.
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
