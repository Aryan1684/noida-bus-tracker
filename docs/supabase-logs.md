# Supabase log-query usage

Log Query usage is the volume of log data scanned by Logs Explorer, the management API and other log-reading interfaces, not the ordinary SQL reads/writes of the tracker. The organization usage dashboard aggregates projects. See [Supabase's log-query guide](https://supabase.com/docs/guides/platform/manage-your-usage/logs-query).

For diagnosis, choose the affected project, narrow the time range (start with 5–15 minutes) and apply service/error filters before querying. Avoid repeated refreshes of broad log windows or scheduled log scans. For routine checks use the tracker's /api/health and bounded ingestion dashboard, not repeated Supabase log queries. Inspect existing integrations for log polling. Do not disable error logs, delete GPS history or turn off analytics to try to reduce this metric. Monitor the trend over several days.

The reported 100.86 GB against a 100 GB allowance is a 0.86 GB excess, not a direct log-query charge. At the time of this review, Supabase describes the allowance consequences as not yet enforced. Recheck the official guidance for changes.
