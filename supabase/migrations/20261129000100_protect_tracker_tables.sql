-- These tables contain shared fleet and operator data. Access is through the backend.
DO $migration$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'analytics_events', 'bus_positions', 'gps_validation_log', 'ingestion_log',
    'forecast_model_artifacts', 'maintenance_settings'
  ] LOOP
    IF to_regclass(format('public.%I', table_name)) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC, anon, authenticated', table_name);
    EXECUTE format('DROP POLICY IF EXISTS tracker_backend_only ON public.%I', table_name);
    EXECUTE format('CREATE POLICY tracker_backend_only ON public.%I AS RESTRICTIVE
      FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)', table_name);
  END LOOP;
END
$migration$;
