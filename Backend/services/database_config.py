"""Storage routing, with an explicit, reversible ML cutover switch."""
import os

def get_database_config(env=None):
    env = os.environ if env is None else env
    legacy = (env.get("DATABASE_URL") or "").strip()
    analytics = (env.get("ANALYTICS_DATABASE_URL") or legacy).strip()
    target = (env.get("ML_DATABASE_URL") or "").strip()
    source = (env.get("ML_MIGRATION_SOURCE_URL") or legacy or analytics).strip()
    cutover = (env.get("ML_DATABASE_CUTOVER") or "").strip().lower() in {"1", "true", "yes"}
    if cutover and not target:
        raise ValueError("ML_DATABASE_CUTOVER requires ML_DATABASE_URL")
    if cutover and not source:
        raise ValueError("ML_DATABASE_CUTOVER requires a legacy migration source")
    if cutover and target in {source, analytics}:
        raise ValueError("ML target must be separate from the source and analytics database")
    return dict(legacy=legacy, analytics=analytics, target=target, source=source,
                cutover=cutover, ml=target if cutover else (legacy or analytics))

CONFIG = get_database_config()
