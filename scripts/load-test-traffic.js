import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

// Explicit staging target required. Never run this against the public service.
const base = (__ENV.STAGING_API_URL || '').replace(/\/$/, '');
if (!/^https?:\/\//.test(base) ||
    !/^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|https:\/\/[a-z0-9.-]*staging[a-z0-9.-]*\.onrender\.com)$/i.test(base)) {
  throw new Error('Set STAGING_API_URL to localhost or a dedicated staging Render service (hostname must contain staging).');
}
const healthy = new Rate('healthy_fleet_response');
export const options = {
  stages: [
    { duration: '1m', target: 50 },
    { duration: '5m', target: 50 },
    { duration: '2m', target: 100 },
    { duration: '10m', target: 100 },
    { duration: '2m', target: 250 },
    { duration: '10m', target: 250 },
    { duration: '2m', target: 500 },
    { duration: '15m', target: 500 },
    { duration: '3m', target: 1000 },
    { duration: '15m', target: 1000 },
    { duration: '2m', target: 0 },
  ],
  thresholds: {
    healthy_fleet_response: ['rate>=0.999'],
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.001'],
  },
  discardResponseBodies: true,
};

export default function () {
  // Spread initial polls rather than synchronize clients.
  if (__ITER === 0) sleep(Math.random() * 15);
  const path = Math.random() < 0.2 ? '/api/buses' : '/api/buses/nearby?lat=28.5355&lon=77.3910&radius=5';
  const response = http.get(base + path, { timeout: '10s', tags: { name: path.split('?')[0] } });
  healthy.add(response.status === 200);
  check(response, { 'fleet status 200': (r) => r.status === 200 });
  const retry = Number(response.headers['Retry-After']) || 0;
  sleep(Math.max(12 + Math.random() * 6, Math.min(retry, 60)));
}
