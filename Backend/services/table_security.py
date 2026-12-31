"""Keep operational tracker tables behind the trusted backend connection."""

TRACKER_TABLES = frozenset({
    "push_history", "analytics_events", "bus_positions", "gps_validation_log",
    "ingestion_log", "forecast_model_artifacts", "maintenance_settings", "traffic_history_hourly", "feedback_receipts", "feedback_inbox", "bus_route_observations",
})


def secure_tracker_table(cursor, table):
    if table not in TRACKER_TABLES:
        raise ValueError("Unknown tracker table")
    qualified = f"public.{table}"
    cursor.execute(f"ALTER TABLE {qualified} ENABLE ROW LEVEL SECURITY")
    cursor.execute(f"REVOKE ALL PRIVILEGES ON TABLE {qualified} FROM PUBLIC")
    # Plain PostgreSQL deployments may have neither Supabase client role.
    cursor.execute("""
        SELECT rolname FROM pg_roles
        WHERE rolname IN ('anon', 'authenticated') ORDER BY rolname
    """)
    roles = [row[0] for row in cursor.fetchall() if row[0] in ("anon", "authenticated")]
    if roles:
        clients = ", ".join(roles)
        cursor.execute(f"REVOKE ALL PRIVILEGES ON TABLE {qualified} FROM {clients}")
        # Restrictive even when another permissive policy or column grant exists.
        cursor.execute(f"DROP POLICY IF EXISTS tracker_backend_only ON {qualified}")
        cursor.execute(f"""
            CREATE POLICY tracker_backend_only ON {qualified} AS RESTRICTIVE
            FOR ALL TO {clients} USING (false) WITH CHECK (false)
        """)
