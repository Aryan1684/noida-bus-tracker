# MARGDARSHI access review

Reviewed 19 December 2026 (IST) for Noida Bus Tracker. No official API key or data-sharing agreement was verified.

## What UPSRTC publishes

- [MARGDARSHI](https://margdarshi.upsrtcvlt.com/) provides public bus tracking.
- [Terms, copyright and privacy](https://margdarshi.upsrtcvlt.com/privacy_policy.html) are on one page, last updated 16 April 2024. UPSRTC permits free, accurate reproduction of covered application material with prominent credit. Photos and videos are excluded. Material identified as third-party content requires authorization from the relevant holder. Avoid misleading use or any implication of endorsement. UPSRTC disclaims accuracy guarantees. Its personal data policy describes the operator’s own processing.
- No separate open GPS dataset licence, polling quota, API agreement or explicit grant for automated collection, history storage, model training and redistribution was located in this review. Ask for the scope in writing.
- [robots.txt](https://margdarshi.upsrtcvlt.com/robots.txt) was inaccessible to the review tool. Its directives remain unverified. Recheck before rollout. A crawler directive alone would not establish data reuse rights.
- [UPSRTC timing lookup](https://margdarshi.upsrtcvlt.com/views/traveller_information_view1.html) lists scheduled times by stop and date. Coverage for specific Noida city routes was not verified. No unverified times are shown as scheduled departures.
- The policy contact is vltpsis@gmail.com. [UPSRTC contact page](https://margdarshi.upsrtcvlt.com/contactUs.html) lists info@upsrtc.com. Ask about the approved feed, interval, retention, attribution, distribution and a named technical contact.

## Operating limits

Keep the public website open during upstream errors. Only the existing operator-controlled maintenance and sleep modes should redirect users. Serve last known fixes with freshness flags, then static corridors and the timing lookup. The latter needs a network connection. A radius with no vehicles while the wider fleet is healthy is a normal empty result.

Use one backend instance and one Uvicorn worker for a monolith. In a split deployment use one processing server with the existing PostgreSQL collector guard and API-only replicas. Never start a second collector in staging or previews. Set `MARGDARSHI_POLLING_ENABLED=false` there and use fixtures. This switch only suppresses upstream requests. It does not close the tracker.

The poll deadline is process-local and resets on restart. Avoid overlapping deployments or a restart during provider backoff. Set `GPS_REFRESH_INTERVAL_SECONDS` to at least 60 seconds or a longer approved interval. The night interval is at least 300 seconds. The client identifies the project and its published contact. No alternate IP or browser impersonation is used. A 403 or 401 pauses polling for at least six hours. A 429 pauses for at least five minutes. Transient errors start at twice the polling interval and back off to an hour. Longer Retry-After instructions take precedence. Investigate repeated refusals with UPSRTC. Do not spend on additional capacity before access is agreed.

## Optional Cloudflare deployment

The Worker in [edge](../edge/fleet.mjs) only reads the public fleet snapshot from the tracker. It never polls UPSRTC. It caches successful fresh snapshots for five seconds. It rejects query strings and credentials. Nearby searches with coordinates, app-specific version checks, admin requests and feedback stay on the existing backend.

1. Verify the account, free limits, origin and permitted web domain. Run `node --test edge/fleet.test.mjs`.
2. Deploy from `edge/` using the included Wrangler configuration on the approved account. Check the public GET at `/api/buses`, failure responses and origin logs.
3. Set `FLEET_EDGE_ORIGIN` in `frontend/api-config.js` to the verified HTTPS origin without a path. Leave empty to keep direct service. Clear it and redeploy to roll back. No DNS or billing changes are required by the code itself.

The web release and Android build are independent. Installed native clients need a future release for new map controls.
