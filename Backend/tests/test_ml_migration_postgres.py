"""Integration test with two disposable PostgreSQL databases in CI only."""
import os
import unittest
from services.ml_database_migration import migrate, TABLE_DDL

@unittest.skipUnless(os.getenv("TEST_MIGRATION_POSTGRES"), "requires disposable CI PostgreSQL")
class PostgresMigrationTests(unittest.TestCase):
    def test_verified_copy_preserves_ids_binary_and_source(self):
        import psycopg
        from psycopg.conninfo import make_conninfo
        base = os.environ["TEST_MIGRATION_POSTGRES"]
        source = make_conninfo(base, dbname="migration_source")
        target = make_conninfo(base, dbname="migration_target")
        with psycopg.connect(base, autocommit=True) as db:
            db.execute("CREATE DATABASE migration_source")
            db.execute("CREATE DATABASE migration_target")
        payload = bytes(range(256))
        with psycopg.connect(source) as db:
            for ddl in TABLE_DDL.values():
                db.execute(ddl)
            db.execute("INSERT INTO public.bus_positions (id,bus_id,source_timestamp,event_time,latitude,longitude,speed) VALUES (7,'UPTEST','2026-12-01',123,28.5,77.5,42)")
            db.execute("INSERT INTO public.gps_validation_log (id,recorded_at,status,reason) VALUES (9,'2026-12-01','ok','test')")
            db.execute("INSERT INTO public.ingestion_log (id,recorded_at,buses_received,buses_accepted,buses_rejected) VALUES (12,'2026-12-01',1,1,0)")
            db.execute("INSERT INTO public.forecast_model_artifacts (model_key,model_payload,training_samples) VALUES ('model',%s,123)", (payload,))
            db.execute("CREATE TABLE public.analytics_events (id INT)")
            db.execute("INSERT INTO public.analytics_events VALUES (42)")
        counts = migrate(source, target)
        self.assertEqual(counts, {table: 1 for table in TABLE_DDL})
        with psycopg.connect(target) as db:
            self.assertEqual(bytes(db.execute("SELECT model_payload FROM public.forecast_model_artifacts").fetchone()[0]), payload)
            self.assertEqual(db.execute("SELECT id,speed FROM public.bus_positions").fetchone(), (7,42.0))
            # Execute the exact documented Aiven checks against the migrated DDL.
            from pathlib import Path
            text = (Path(__file__).resolve().parents[2] / "docs/operations.md").read_text()
            sql = text.split("**Aiven — read-only operator checks:**",1)[1].split("```sql",1)[1].split("```",1)[0]
            statements = [q.strip() for q in sql.split(";") if q.strip()]
            self.assertEqual(len(statements),4)
            size, read_only = db.execute(statements[0]).fetchone()
            self.assertGreater(size,0)
            self.assertIn(read_only, ("on","off"))
            self.assertEqual(len(db.execute(statements[1]).fetchall()),4)
            self.assertEqual(db.execute(statements[2]).fetchone()[0],"double precision")
            oldest,newest,count = db.execute(statements[3]).fetchone()
            self.assertEqual((oldest.timestamp(),newest.timestamp(),count),(123,123,1))
            self.assertIsNone(db.execute("SELECT to_regclass('public.analytics_events')").fetchone()[0])
            self.assertEqual(db.execute("INSERT INTO public.bus_positions (bus_id,event_time,latitude,longitude) VALUES ('NEXT',124,28.5,77.5) RETURNING id").fetchone()[0],8)
        self.assertEqual(migrate(source,target), {"already_migrated":True})
        with psycopg.connect(source) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM public.bus_positions").fetchone()[0],1)
            self.assertEqual(db.execute("SELECT id FROM public.analytics_events").fetchone()[0],42)

    def test_nonempty_target_refused_without_marker(self):
        import psycopg
        from psycopg.conninfo import make_conninfo
        base = os.environ["TEST_MIGRATION_POSTGRES"]
        source = make_conninfo(base, dbname="refusal_source")
        target = make_conninfo(base, dbname="refusal_target")
        with psycopg.connect(base, autocommit=True) as db:
            db.execute("CREATE DATABASE refusal_source")
            db.execute("CREATE DATABASE refusal_target")
        with psycopg.connect(target) as db:
            db.execute(TABLE_DDL["bus_positions"])
            db.execute("INSERT INTO public.bus_positions (bus_id,event_time,latitude,longitude) VALUES ('KEEP',123,28.5,77.5)")
        with self.assertRaisesRegex(RuntimeError,"Destination contains data"):
            migrate(source,target)
        with psycopg.connect(target) as db:
            self.assertEqual(db.execute("SELECT bus_id FROM public.bus_positions").fetchone()[0],"KEEP")
            self.assertIsNone(db.execute("SELECT to_regclass('public.tracker_ml_migration')").fetchone()[0])
