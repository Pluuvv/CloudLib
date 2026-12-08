#!/usr/bin/env node
/**
 * CloudLib Milestone 9 - Capacity & Load Testing Suite
 * Track: Campus Services | Kelompok: 6 (Kelas B, UPN Veteran Jakarta)
 * 
 * Menguji throughput (RPS), latensi (p50, p90, p95, p99), error rate,
 * dan kapasitas tersisa (headroom) sesuai konteks bisnis perpustakaan CloudLib.
 */

import { performance } from 'node:perf_hooks';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';

const execFileAsync = promisify(execFile);

// Parse command line arguments
const args = process.argv.slice(2);
function getArg(flag, fallback) {
  const index = args.indexOf(flag);
  if (index !== -1 && args[index + 1]) return args[index + 1];
  return fallback;
}

const BASE_URL = getArg('--target', process.env.CLOUDLIB_URL || 'http://localhost:8080');
const HOST_HEADER = getArg('--host-header', process.env.CLOUDLIB_HOST_HEADER || '');
const CONCURRENCY = parseInt(getArg('--vus', getArg('-c', '25')), 10);
const DURATION_SEC = parseInt(getArg('--duration', getArg('-d', '30')), 10);
const COOLDOWN_SEC = parseInt(getArg('--cooldown', '0'), 10);
const POLL_INTERVAL_SEC = parseInt(getArg('--poll-interval', '10'), 10);
const TENANT_CODE = getArg('--tenant', 'upnvj');
let AUTH_TOKEN = getArg('--token', process.env.CLOUDLIB_TOKEN || '');
const KEYCLOAK_URL = getArg('--keycloak', process.env.KEYCLOAK_URL || 'http://localhost:8081');
const OUT_FILE = getArg('--out', 'docs/evidence/M9/capacity-metrics.json');
const rawMaxPods = parseInt(getArg('--max-pods', process.env.CLOUDLIB_MAX_PODS || '3'), 10);
const MAX_PODS = Number.isFinite(rawMaxPods) && rawMaxPods > 0 ? rawMaxPods : 3;
const K8S_CONTEXT = getArg('--context', process.env.CLOUDLIB_KUBE_CONTEXT || '');
const K8S_NAMESPACE = getArg('--namespace', process.env.CLOUDLIB_NAMESPACE || 'cloudlib');
const K8S_DEPLOYMENT = getArg('--deployment', process.env.CLOUDLIB_DEPLOYMENT || 'cloudlib-app');

function kubectlArgs(extra) {
  return K8S_CONTEXT ? ['--context', K8S_CONTEXT, ...extra] : extra;
}

async function getClusterPodState() {
  try {
    const depRes = await execFileAsync(
      'kubectl',
      kubectlArgs(['-n', K8S_NAMESPACE, 'get', 'deployment', K8S_DEPLOYMENT, '-o', 'json']),
      { encoding: 'utf8', timeout: 4000 }
    );
    const dep = JSON.parse(depRes.stdout);
    const desired = dep?.spec?.replicas ?? dep?.status?.replicas ?? null;
    const ready = dep?.status?.readyReplicas ?? 0;

    let hpa = null;
    try {
      const hpaRes = await execFileAsync(
        'kubectl',
        kubectlArgs(['-n', K8S_NAMESPACE, 'get', 'hpa', K8S_DEPLOYMENT, '-o', 'json']),
        { encoding: 'utf8', timeout: 4000 }
      );
      const hpaObj = JSON.parse(hpaRes.stdout);
      const cpuMetric = (hpaObj?.status?.currentMetrics || []).find(
        m => m.type === 'Resource' && m.resource?.name === 'cpu'
      );
      const cpuTarget = (hpaObj?.spec?.metrics || []).find(
        m => m.type === 'Resource' && m.resource?.name === 'cpu'
      );
      hpa = {
        minReplicas: hpaObj?.spec?.minReplicas ?? null,
        maxReplicas: hpaObj?.spec?.maxReplicas ?? null,
        desiredReplicas: hpaObj?.status?.desiredReplicas ?? null,
        currentCpuPercent: cpuMetric?.resource?.current?.averageUtilization ?? null,
        targetCpuPercent: cpuTarget?.resource?.target?.averageUtilization ?? null
      };
    } catch {
      // HPA may not exist in standalone deployments
    }

    return {
      namespace: K8S_NAMESPACE,
      deployment: K8S_DEPLOYMENT,
      desiredReplicas: desired,
      readyReplicas: ready,
      withinMaxPods: ready <= MAX_PODS,
      hpa
    };
  } catch {
    return null;
  }
}

// Skenario Beban Relevan Konteks CloudLib
// Distribusi: 65% Katalog (Read-heavy), 20% Presensi Kehadiran (Write), 10% Sirkulasi/Fasilitas, 5% Dashboard Admin
const SCENARIOS = [
  {
    name: 'Katalog Buku',
    weight: 35,
    method: 'GET',
    path: '/books',
    body: null
  },
  {
    name: 'Stok Eksemplar',
    weight: 30,
    method: 'GET',
    path: '/books/copies',
    body: null
  },
  {
    name: 'Presensi Check-in',
    weight: 20,
    method: 'POST',
    path: '/attendance/checkin',
    getBody: () => ({ memberRef: `mhs-${Math.floor(Math.random() * 1000) + 1000}` })
  },
  {
    name: 'Fasilitas Komputer',
    weight: 10,
    method: 'GET',
    path: '/computers',
    body: null
  },
  {
    name: 'Pinjaman Aktif',
    weight: 5,
    method: 'GET',
    path: '/loans/active',
    body: null
  }
];

function pickScenario() {
  const totalWeight = SCENARIOS.reduce((sum, s) => sum + s.weight, 0);
  let random = Math.random() * totalWeight;
  for (const scenario of SCENARIOS) {
    if (random < scenario.weight) return scenario;
    random -= scenario.weight;
  }
  return SCENARIOS[0];
}

// Data Collector
const latencies = [];
const endpointStats = {};
SCENARIOS.forEach(s => {
  endpointStats[s.name] = { requests: 0, errors: 0, latencies: [] };
});
const statusCodes = {};
let totalRequests = 0;
let totalErrors = 0;

function sendHttpRequest(targetUrl, method, headers, body) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const transport = parsed.protocol === 'https:' ? https : http;
    const req = transport.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers,
        timeout: 10000
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode || 0));
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Request timeout'));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function executeRequest(scenario) {
  const url = `${BASE_URL}${scenario.path}`;
  const headers = {
    'Accept': 'application/json',
    'X-Tenant': TENANT_CODE
  };
  if (HOST_HEADER) {
    headers['Host'] = HOST_HEADER;
  }
  if (AUTH_TOKEN) {
    headers['Authorization'] = `Bearer ${AUTH_TOKEN}`;
  }

  let body = null;
  if (scenario.method === 'POST') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(scenario.getBody ? scenario.getBody() : scenario.body);
    headers['Content-Length'] = Buffer.byteLength(body);
  }

  const start = performance.now();
  totalRequests++;
  endpointStats[scenario.name].requests++;

  try {
    const status = await sendHttpRequest(url, scenario.method, headers, body);
    const duration = performance.now() - start;
    latencies.push(duration);
    endpointStats[scenario.name].latencies.push(duration);

    statusCodes[status] = (statusCodes[status] || 0) + 1;

    // Anggap non-2xx sebagai error
    if (status < 200 || status >= 300) {
      totalErrors++;
      endpointStats[scenario.name].errors++;
    }
  } catch (err) {
    const duration = performance.now() - start;
    latencies.push(duration);
    endpointStats[scenario.name].latencies.push(duration);
    totalErrors++;
    endpointStats[scenario.name].errors++;
    statusCodes['ERR_NET'] = (statusCodes['ERR_NET'] || 0) + 1;
  }
}

function calculatePercentiles(arr) {
  if (arr.length === 0) return { min: 0, max: 0, avg: 0, p50: 0, p90: 0, p95: 0, p99: 0 };
  const sorted = [...arr].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, val) => acc + val, 0);
  const getP = (p) => {
    const index = Math.ceil((p / 100) * sorted.length) - 1;
    return sorted[Math.max(0, Math.min(index, sorted.length - 1))];
  };
  return {
    min: sorted[0],
    max: sorted[sorted.length - 1],
    avg: sum / sorted.length,
    p50: getP(50),
    p90: getP(90),
    p95: getP(95),
    p99: getP(99)
  };
}

// Worker loop
let isRunning = true;
async function worker() {
  while (isRunning) {
    const scenario = pickScenario();
    await executeRequest(scenario);
  }
}

async function run() {
  if (!AUTH_TOKEN) {
    try {
      const tokenRes = await fetch(`${KEYCLOAK_URL}/realms/cloudlib/protocol/openid-connect/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: 'cloudlib-frontend',
          grant_type: 'password',
          username: 'mhs_upn',
          password: 'mhs123'
        }),
        signal: AbortSignal.timeout(5000)
      });
      if (tokenRes.ok) {
        const data = await tokenRes.json();
        AUTH_TOKEN = data.access_token;
        console.log(' [IAM/OIDC] Berhasil mengautentikasi ke Keycloak sebagai: mhs_upn');
      }
    } catch (e) {
      // Keycloak unavailable or offline, continue with unauthenticated/header-based test
    }
  }

  const podState = await getClusterPodState();
  const autoscalingTimeline = [];

  console.log('='.repeat(70));
  console.log(' CLOUDLIB CAPACITY, LOAD & AUTOSCALING BENCHMARK');
  console.log('='.repeat(70));
  console.log(` Target URL     : ${BASE_URL}${HOST_HEADER ? ` (Host: ${HOST_HEADER})` : ''}`);
  console.log(` Tenant         : ${TENANT_CODE}`);
  console.log(` Virtual Users  : ${CONCURRENCY} concurrent workers`);
  console.log(` Durasi Uji     : ${DURATION_SEC} detik${COOLDOWN_SEC > 0 ? ` (+ ${COOLDOWN_SEC} detik cooldown)` : ''}`);
  console.log(` Batas Maks Pod : ${MAX_PODS} pod`);
  if (podState) {
    const hpaInfo = podState.hpa
      ? ` | HPA min=${podState.hpa.minReplicas}, max=${podState.hpa.maxReplicas}, targetCPU=${podState.hpa.targetCpuPercent}%`
      : '';
    console.log(` Pod Terdeteksi : ${podState.readyReplicas}/${podState.desiredReplicas ?? '?'} ready (${podState.namespace}/${podState.deployment})${hpaInfo}`);
    if (!podState.withinMaxPods) {
      console.log(` [PERINGATAN] Jumlah pod ready (${podState.readyReplicas}) melebihi batas maksimal ${MAX_PODS} pod.`);
    }
    autoscalingTimeline.push({
      elapsedSec: 0,
      phase: 'baseline',
      readyReplicas: podState.readyReplicas,
      desiredReplicas: podState.desiredReplicas,
      hpaDesired: podState.hpa?.desiredReplicas ?? null,
      cpuPercent: podState.hpa?.currentCpuPercent ?? null,
      totalRequests: 0
    });
  }
  console.log(` Profil Beban   : Katalog (65%), Presensi (20%), Fasilitas (10%), Dashboard (5%)`);
  console.log('-'.repeat(70));
  console.log(' Menjalankan uji beban, mohon tunggu...\n');

  const startTime = performance.now();
  let pollingActive = Boolean(podState);

  const pollLoop = async (phaseRef) => {
    while (pollingActive) {
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_SEC * 1000));
      if (!pollingActive) break;
      const sample = await getClusterPodState();
      if (!sample) continue;
      const elapsedSec = Math.round((performance.now() - startTime) / 1000);
      const entry = {
        elapsedSec,
        phase: phaseRef.current,
        readyReplicas: sample.readyReplicas,
        desiredReplicas: sample.desiredReplicas,
        hpaDesired: sample.hpa?.desiredReplicas ?? null,
        cpuPercent: sample.hpa?.currentCpuPercent ?? null,
        totalRequests
      };
      autoscalingTimeline.push(entry);
      const cpuLabel = entry.cpuPercent !== null ? `${entry.cpuPercent}%` : 'n/a';
      console.log(` [HPA ${String(elapsedSec).padStart(3)}s | ${phaseRef.current}] Pods ready: ${entry.readyReplicas}/${entry.desiredReplicas ?? '?'} (HPA desired: ${entry.hpaDesired ?? '?'}) | CPU: ${cpuLabel} | Req: ${totalRequests.toLocaleString('id-ID')}`);
    }
  };

  const phaseRef = { current: 'load' };
  const pollPromise = pollingActive ? pollLoop(phaseRef) : Promise.resolve();

  // Jalankan sejumlah CONCURRENCY workers
  const workers = Array.from({ length: CONCURRENCY }, () => worker());

  // Timer countdown
  const timerPromise = new Promise((resolve) => {
    setTimeout(() => {
      isRunning = false;
      resolve();
    }, DURATION_SEC * 1000);
  });

  await timerPromise;
  await Promise.all(workers);

  const totalTimeSec = (performance.now() - startTime) / 1000;

  if (COOLDOWN_SEC > 0 && pollingActive) {
    phaseRef.current = 'cooldown';
    console.log(`\n [Cooldown] Beban dihentikan. Memantau scale-down HPA selama ${COOLDOWN_SEC} detik...`);
    await new Promise((r) => setTimeout(r, COOLDOWN_SEC * 1000));
  }

  pollingActive = false;
  await pollPromise;

  const finalPodState = podState ? await getClusterPodState() : null;
  if (finalPodState) {
    autoscalingTimeline.push({
      elapsedSec: Math.round((performance.now() - startTime) / 1000),
      phase: 'final',
      readyReplicas: finalPodState.readyReplicas,
      desiredReplicas: finalPodState.desiredReplicas,
      hpaDesired: finalPodState.hpa?.desiredReplicas ?? null,
      cpuPercent: finalPodState.hpa?.currentCpuPercent ?? null,
      totalRequests
    });
  }
  const overall = calculatePercentiles(latencies);
  const rps = totalRequests / totalTimeSec;
  const errorRatePct = (totalErrors / (totalRequests || 1)) * 100;

  // Cetak Hasil Tabel Utama
  console.log('='.repeat(70));
  console.log(' RINGKASAN HASIL PENGUKURAN METRIK KAPASITAS (M9)');
  console.log('='.repeat(70));
  console.log(` Total Permintaan (Requests) : ${totalRequests.toLocaleString('id-ID')} req`);
  console.log(` Total Waktu Eksekusi        : ${totalTimeSec.toFixed(2)} s`);
  console.log(` Throughput Aktual (RPS)     : ${rps.toFixed(2)} req/sec`);
  console.log(` Error Rate                  : ${errorRatePct.toFixed(2)}% (${totalErrors} gagal)`);
  console.log('-'.repeat(70));
  console.log(' STATISTIK LATENSI (RESPONS WAKTU):');
  console.log(` - Rata-rata (Avg)           : ${overall.avg.toFixed(2)} ms`);
  console.log(` - Min / Max                 : ${overall.min.toFixed(2)} ms / ${overall.max.toFixed(2)} ms`);
  console.log(` - Median (p50)              : ${overall.p50.toFixed(2)} ms`);
  console.log(` - 90th Percentile (p90)     : ${overall.p90.toFixed(2)} ms`);
  console.log(` - 95th Percentile (p95)     : ${overall.p95.toFixed(2)} ms  <-- Indikator Utama SLO`);
  console.log(` - 99th Percentile (p99)     : ${overall.p99.toFixed(2)} ms`);
  console.log('-'.repeat(70));

  console.log(' DISTRIBUSI STATUS CODE HTTP:');
  Object.keys(statusCodes).forEach(code => {
    const count = statusCodes[code];
    const pct = ((count / totalRequests) * 100).toFixed(1);
    console.log(`   HTTP ${code.padEnd(7)} : ${count.toString().padStart(6)} (${pct}%)`);
  });
  console.log('-'.repeat(70));

  console.log(' RINCIAN PERFORMA PER ENDPOINT / SKENARIO:');
  console.log(' '.padEnd(25) + 'Req'.padStart(8) + 'RPS'.padStart(10) + 'Avg(ms)'.padStart(10) + 'p95(ms)'.padStart(10) + 'Err%'.padStart(8));
  Object.keys(endpointStats).forEach(name => {
    const s = endpointStats[name];
    const p = calculatePercentiles(s.latencies);
    const sRps = (s.requests / totalTimeSec).toFixed(1);
    const errPct = ((s.errors / (s.requests || 1)) * 100).toFixed(1);
    console.log(
      name.padEnd(25) +
      s.requests.toString().padStart(8) +
      sRps.padStart(10) +
      p.avg.toFixed(1).padStart(10) +
      p.p95.toFixed(1).padStart(10) +
      `${errPct}%`.padStart(8)
    );
  });
  console.log('='.repeat(70));

  // Evaluasi Headroom & Kapasitas Tersisa (Berdasarkan Target Sizing 100 RPS Baseline)
  const BASELINE_TARGET_RPS = 100;
  const headroomPct = Math.max(0, ((BASELINE_TARGET_RPS - rps) / BASELINE_TARGET_RPS) * 100);

  let autoscalingSummary = null;
  if (autoscalingTimeline.length > 0) {
    const readyCounts = autoscalingTimeline.map(t => t.readyReplicas);
    const initialReady = autoscalingTimeline[0].readyReplicas;
    const maxReady = Math.max(...readyCounts);
    const finalReady = autoscalingTimeline[autoscalingTimeline.length - 1].readyReplicas;
    autoscalingSummary = {
      initialReady,
      maxReady,
      finalReady,
      scaleUpObserved: maxReady > initialReady,
      scaleDownObserved: COOLDOWN_SEC > 0 ? finalReady < maxReady : null,
      withinMaxPods: maxReady <= MAX_PODS
    };
  }

  console.log(' ANALISIS KAPASITAS, AUTOSCALING & HEADROOM:');
  console.log(` - Beban Uji Saat Ini        : ${rps.toFixed(2)} RPS (${CONCURRENCY} concurrent users)`);
  console.log(` - Batas Maksimal Pod        : ${MAX_PODS} pod`);
  if (autoscalingSummary) {
    console.log(` - Pod (Awal -> Maks -> Akhir): ${autoscalingSummary.initialReady} -> ${autoscalingSummary.maxReady} -> ${autoscalingSummary.finalReady} pod`);
    console.log(` - Scale-Up Teramati         : ${autoscalingSummary.scaleUpObserved ? 'YA (HPA aktif)' : 'TIDAK (durasi/CPU belum cukup atau sudah maks)'}`);
    if (COOLDOWN_SEC > 0) {
      console.log(` - Scale-Down Teramati       : ${autoscalingSummary.scaleDownObserved ? 'YA (pulih ke baseline)' : 'BELUM (butuh cooldown lebih lama)'}`);
    }
    console.log(` - Status Batas Pod          : ${autoscalingSummary.withinMaxPods ? 'MEMENUHI BATAS' : 'MELEBIHI BATAS'} (${autoscalingSummary.maxReady}/${MAX_PODS} pod)`);
  }
  console.log(` - Ambang Target SLO Latensi : 200.00 ms (p95)`);
  console.log(` - Status SLO Latensi        : ${overall.p95 <= 200 ? 'MEMENUHI SLO (PASS)' : 'MELEBIHI AMBANG (WARNING)'}`);
  console.log(` - Status Error Rate         : ${errorRatePct <= 1.0 ? 'MEMENUHI SLO (PASS < 1%)' : 'TINGGI (FAIL > 1%)'}`);
  console.log('='.repeat(70));

  // Simpan output ke format JSON untuk diintegrasikan ke laporan M8 & FinOps
  const reportData = {
    timestamp: new Date().toISOString(),
    config: {
      baseUrl: BASE_URL,
      hostHeader: HOST_HEADER || null,
      tenant: TENANT_CODE,
      virtualUsers: CONCURRENCY,
      durationSeconds: DURATION_SEC,
      cooldownSeconds: COOLDOWN_SEC,
      maxPods: MAX_PODS
    },
    metrics: {
      totalRequests,
      totalErrors,
      errorRatePercent: errorRatePct,
      throughputRps: rps,
      latencyMs: overall,
      statusCodes,
      endpointBreakdown: endpointStats,
      podState: finalPodState || podState,
      autoscalingSummary,
      autoscalingTimeline
    }
  };

  try {
    const dir = path.dirname(OUT_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(OUT_FILE, JSON.stringify(reportData, null, 2), 'utf8');
    console.log(`\n Laporan metrik berhasil disimpan ke: ${OUT_FILE}`);
  } catch (e) {
    console.log(`\n Gagal menyimpan file JSON: ${e.message}`);
  }
}

run().catch(err => {
  console.error('Error saat uji kapasitas:', err);
  process.exit(1);
});
