// Atmos load test. Runs inside the compose `loadtest` profile; see loadtest/README.md.
//
// Timeline (seconds): normal, one_ip_abuse and other_ip_unaffected run together from 0;
// hit_ratio reads the mock's call count once normal is over; distinct_cells then needs
// a working upstream; upstream_down runs last because it switches the shared mock to
// failing. upstream_down uses the second API (FORECAST_TTL_S=5) so stale data appears
// in seconds; everything else uses the API with the real default TTLs and limits.
import http from 'k6/http';
import exec from 'k6/execution';
import { check, sleep } from 'k6';
import { Counter, Rate } from 'k6/metrics';

const API = __ENV.API_URL || 'http://api-loadtest:8080';
const STALE_API = __ENV.STALE_API_URL || 'http://api-loadtest-stale:8080';
const MOCK = __ENV.MOCK_URL || 'http://mock-upstream:8099';
const SECRET = __ENV.ORIGIN_SECRET || '';
const RATE = Number(__ENV.NORMAL_RATE || 50); // iterations/s, 2 requests each
const NORMAL_S = Number(__ENV.NORMAL_DURATION_S || 60);
const NORMAL_CELLS = 8;
// Enough simulated visitors that each stays far below 60 requests a minute.
const NORMAL_IPS = 2000;

// Script code cannot read a Counter back, so the hit ratio is built from k6's own counts:
// one `true` per answered normal request (N) and one `false` per upstream call (U), giving
// rate = N / (N + U). "1 - U/N > 0.9" is the same as "rate > 1/1.1", i.e. rate > 0.9091.
const hitRatio = new Rate('cache_hit_ratio');
const upstreamCalls = new Counter('upstream_calls_normal');
const abuseLimited = new Counter('abuse_rate_limited');

const expect = (...codes) => ({ responseCallback: http.expectedStatuses(...codes) });

// Stop the run early on a failure that makes the rest meaningless. The delay lets the
// first samples arrive (a metric with none yet would count as failing).
const abortSoon = (threshold) => ({ threshold, abortOnFail: true, delayAbortEval: '10s' });
const afterHitRatio = (threshold) => ({
  threshold,
  abortOnFail: true,
  delayAbortEval: `${NORMAL_S + 8}s`,
});

export const options = {
  scenarios: {
    normal: {
      executor: 'constant-arrival-rate',
      exec: 'normal',
      rate: RATE,
      timeUnit: '1s',
      duration: `${NORMAL_S}s`,
      preAllocatedVUs: 50,
      maxVUs: 300,
    },
    one_ip_abuse: {
      executor: 'constant-arrival-rate',
      exec: 'abuse',
      rate: 150, // per minute, from one IP: well over the 60 allowed
      timeUnit: '1m',
      duration: `${NORMAL_S + 15}s`, // longer than one rate-limit window
      preAllocatedVUs: 5,
      maxVUs: 20,
    },
    other_ip_unaffected: {
      executor: 'constant-arrival-rate',
      exec: 'otherIp',
      rate: 30, // per minute
      timeUnit: '1m',
      duration: `${NORMAL_S + 15}s`,
      preAllocatedVUs: 2,
      maxVUs: 5,
    },
    hit_ratio: {
      executor: 'per-vu-iterations',
      exec: 'measureHitRatio',
      vus: 1,
      iterations: 1,
      startTime: `${NORMAL_S + 3}s`,
    },
    distinct_cells: {
      executor: 'per-vu-iterations',
      exec: 'distinctCells',
      vus: 1,
      iterations: 1,
      startTime: `${NORMAL_S + 5}s`,
      maxDuration: '60s',
    },
    upstream_down: {
      executor: 'per-vu-iterations',
      exec: 'upstreamDown',
      vus: 1,
      iterations: 1,
      startTime: `${NORMAL_S + 20}s`, // after abuse/other_ip and distinct_cells are done
      maxDuration: '60s',
    },
  },
  thresholds: {
    // 429 is expected only in one_ip_abuse (and for the single over-limit request of
    // distinct_cells); 503 only for the cold cells of upstream_down. Anything else fails.
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
    // Hit ratio above 90% (see hitRatio). Evaluated for aborting only after hit_ratio ran.
    cache_hit_ratio: [afterHitRatio('rate>0.9091')],
    // Proves the API really used the mock: at least one call per cell, or a ratio of
    // 100% would only mean the calls went somewhere else.
    upstream_calls_normal: [afterHitRatio(`count>=${NORMAL_CELLS}`)],
    'checks{scenario:hit_ratio}': [afterHitRatio('rate==1')],
    'dropped_iterations{scenario:normal}': ['count==0'],
    'checks{scenario:normal}': ['rate>0.99'],
    'http_reqs{scenario:one_ip_abuse}': ['count>100'],
    abuse_rate_limited: ['count>0'],
    'checks{scenario:one_ip_abuse}': [abortSoon('rate==1')],
    'checks{scenario:other_ip_unaffected}': [abortSoon('rate==1')],
    'checks{scenario:distinct_cells}': ['rate==1'],
    'checks{scenario:upstream_down}': ['rate==1'],
    // A scenario that never ran has no failed checks; these make sure each one did.
    'http_reqs{scenario:other_ip_unaffected}': ['count>=30'],
    'http_reqs{scenario:distinct_cells}': ['count>=32'],
    'http_reqs{scenario:upstream_down}': ['count>=9'],
  },
};

const headers = (ip) => ({ 'X-Origin-Secret': SECRET, 'CF-Connecting-IP': ip });

// A precise point inside the 0.1-degree cell, so the API's rounding is exercised.
const coords = (lat, lon) =>
  `lat=${(lat + 0.02).toFixed(4)}&lon=${(lon + 0.03).toFixed(4)}`;

const cell = (data, row, i) => [data.lat + row, data.lon + i * 0.1];

function get(base, path, lat, lon, ip, params = {}) {
  return http.get(`${base}/api/v1/${path}?${coords(lat, lon)}`, {
    headers: headers(ip),
    ...params,
  });
}

function json(res) {
  try {
    return res.json();
  } catch (e) {
    return null;
  }
}

export function setup() {
  if (!SECRET) {
    throw new Error('ORIGIN_SECRET is empty: export LOADTEST_ORIGIN_SECRET before running');
  }
  const reset = http.post(`${MOCK}/__reset`, null, expect(200));
  if (reset.status !== 200) {
    throw new Error(
      `mock upstream not reachable at ${MOCK} (status ${reset.status}, ${reset.error})`,
    );
  }
  for (const base of [API, STALE_API]) {
    // Without the lock CF-Connecting-IP is ignored and every request shares one IP.
    const res = http.get(`${base}/api/v1/weather?lat=0&lon=0`, expect(403));
    if (res.status !== 403) {
      throw new Error(`${base} must answer 403 without the secret, got ${res.status}`);
    }
  }
  // Fresh IPs and cold cells each run, so limiter and cache state of earlier runs
  // does not leak in (restart the API containers to be certain).
  return {
    net: `10.${1 + Math.floor(Math.random() * 254)}`,
    lat: Math.round(-400 + Math.random() * 800) / 10, // -40.0 .. 40.0
    lon: Math.round(-1700 + Math.random() * 3000) / 10, // -170.0 .. 130.0
  };
}

export function teardown() {
  http.get(`${MOCK}/__mode?fail=0`);
}

export function normal(data) {
  const n = exec.scenario.iterationInTest;
  const k = n % NORMAL_IPS;
  const ip = `${data.net}.${k >> 8}.${k & 255}`;
  const [lat, lon] = cell(data, 0, n % NORMAL_CELLS);
  const weather = get(API, 'weather', lat, lon, ip);
  const air = get(API, 'air-quality', lat, lon, ip);
  check(weather, { 'weather 200': (r) => r.status === 200 });
  check(air, { 'air quality 200': (r) => r.status === 200 });
  // Every answered request counts towards the denominator, whatever its status.
  for (const res of [weather, air]) if (res.status !== 0) hitRatio.add(true);
}

export function abuse(data) {
  const [lat, lon] = cell(data, 0, 0);
  const res = get(API, 'weather', lat, lon, `${data.net}.200.1`, expect(200, 429));
  if (res.status === 429) abuseLimited.add(1);
  check(res, {
    'abuse: 200 or 429': (r) => r.status === 200 || r.status === 429,
    'abuse: 429 has Retry-After': (r) =>
      r.status !== 429 || Number(r.headers['Retry-After']) >= 1,
  });
}

export function otherIp(data) {
  const [lat, lon] = cell(data, 0, 1);
  const res = get(API, 'weather', lat, lon, `${data.net}.200.2`);
  check(res, { 'other IP: 200': (r) => r.status === 200 });
}

export function measureHitRatio() {
  const res = http.get(`${MOCK}/__count`);
  const counts = json(res);
  const readable = check(res, {
    'hit ratio: /__count readable': (r) =>
      r.status === 200 && counts !== null && Number.isInteger(counts.total),
  });
  if (!readable) {
    throw new Error(`mock /__count unusable (status ${res.status}): hit ratio unknown`);
  }
  upstreamCalls.add(counts.total);
  for (let i = 0; i < counts.total; i++) hitRatio.add(false);
  console.log(`normal: ${counts.total} upstream calls ${JSON.stringify(counts)}`);
}

export function distinctCells(data) {
  const ip = `${data.net}.200.3`;
  const at = (i) => cell(data, 2, i);
  let allowed = 0;
  for (let i = 0; i < 30; i++) {
    if (get(API, 'air-quality', ...at(i), ip).status === 200) allowed++;
  }
  const extra = get(API, 'air-quality', ...at(30), ip, expect(429));
  const repeat = get(API, 'air-quality', ...at(5), ip);
  check(null, { 'cells: first 30 cells 200': () => allowed === 30 });
  check(extra, {
    'cells: 31st new cell 429': (r) => r.status === 429,
    'cells: 429 has Retry-After': (r) => Number(r.headers['Retry-After']) >= 1,
  });
  check(repeat, { 'cells: repeat cell still 200': (r) => r.status === 200 });
}

export function upstreamDown(data) {
  const ip = `${data.net}.200.4`;
  const warm = [0, 1, 2].map((i) => cell(data, 4, i));
  const cold = [3, 4, 5].map((i) => cell(data, 4, i));
  for (const [lat, lon] of warm) {
    const res = get(STALE_API, 'weather', lat, lon, ip);
    check(res, { 'down: warm-up 200, not stale': (r) => r.status === 200 && json(r).stale === false });
  }
  sleep(6); // FORECAST_TTL_S=5 on this API: the warm cells are now expired
  const mode = http.get(`${MOCK}/__mode?fail=1`);
  check(mode, { 'down: mock switched to failing': (r) => r.status === 200 });
  for (const [lat, lon] of warm) {
    const res = get(STALE_API, 'weather', lat, lon, ip);
    check(res, {
      'down: warm cell 200 stale:true': (r) => r.status === 200 && json(r).stale === true,
    });
  }
  for (const [lat, lon] of cold) {
    const res = get(STALE_API, 'weather', lat, lon, ip, expect(503));
    const body = json(res) || {};
    check(res, {
      'down: cold cell 503 busy JSON': (r) =>
        r.status === 503 && body.error === 'busy' && body.retry_after >= 1,
      'down: cold cell has Retry-After': (r) => Number(r.headers['Retry-After']) >= 1,
    });
  }
  http.get(`${MOCK}/__mode?fail=0`);
}
