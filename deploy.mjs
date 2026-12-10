import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const WORKDIR = process.cwd();
const CF_AUTH_DIR = path.join(WORKDIR, '.cf-auth');
const WRANGLER_TOML_PATH = path.join(CF_AUTH_DIR, '.wrangler', 'config', 'default.toml');
const STATE_PATH = path.join(WORKDIR, 'bpb-state.json');
const RAW_WORKER_PATH = path.join(WORKDIR, 'raw-worker.js');
const DIST_DIR = path.join(WORKDIR, 'dist');
const COMPAT_DATE = '2026-06-03';
const CF_API_BASE = 'https://api.cloudflare.com/client/v4';

function randomChars(charset, length) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += charset[bytes[i] % charset.length];
  }
  return out;
}

function runWrangler(args, { stdio = 'pipe' } = {}) {
  const env = { ...process.env, XDG_CONFIG_HOME: CF_AUTH_DIR };
  const result = spawnSync('npx', ['--yes', 'wrangler', ...args], {
    cwd: WORKDIR,
    env,
    shell: true,
    encoding: 'utf8',
    stdio,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    const details = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`wrangler ${args.join(' ')} failed (exit ${result.status})${details ? `:\n${details}` : ''}`);
  }
  return result;
}

function readOAuthToken() {
  if (!fs.existsSync(WRANGLER_TOML_PATH)) {
    throw new Error(`Missing isolated Wrangler config at ${WRANGLER_TOML_PATH}. Run "npm run login" first.`);
  }
  const toml = fs.readFileSync(WRANGLER_TOML_PATH, 'utf8');
  const match = toml.match(/^\s*oauth_token\s*=\s*"([^"]+)"/m);
  if (!match) {
    throw new Error(`Could not find oauth_token in ${WRANGLER_TOML_PATH}. Re-run "npm run login".`);
  }
  return match[1];
}

async function cfRequest(token, endpoint, { method = 'GET', body } = {}) {
  const headers = {
    Authorization: `Bearer ${token}`,
  };
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${CF_API_BASE}${endpoint}`, {
    method,
    headers,
    body: payload,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, data };
}

function unwrapCf(resp, context) {
  if (!resp.ok || !resp.data?.success) {
    const errs = resp.data?.errors?.map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${resp.status}`;
    throw new Error(`${context} failed: ${errs}`);
  }
  return resp.data.result;
}

function generatePadding() {
  const charset = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const lines = [];
  for (let i = 0; i < 80; i++) {
    lines.push(`let __var_${randomChars(charset, 10)}_${i} = ${crypto.randomInt(0, 100000)};`);
  }
  for (let i = 0; i < 80; i++) {
    lines.push(`function __func_${randomChars(charset, 10)}_${i}() { return ${crypto.randomInt(0, 1000)}; }`);
  }
  return lines.join('\n');
}

function loadOrInitState() {
  let state = {};
  if (fs.existsSync(STATE_PATH)) {
    state = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  }
  if (!state.projectName) {
    state.projectName = `weather-notes-${randomChars('abcdefghijklmnopqrstuvwxyz0123456789', 6)}`;
  }
  if (!state.vlUUID) {
    state.vlUUID = crypto.randomUUID();
  }
  if (!state.trPass) {
    state.trPass = randomChars('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@$&*_-+;:,.' , 24);
  }
  if (!state.securePath) {
    state.securePath = randomChars('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', 20);
  }
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');
  return state;
}

function saveState(state) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

async function main() {
  if (!fs.existsSync(RAW_WORKER_PATH)) {
    throw new Error(`Missing ${RAW_WORKER_PATH}. Download BPB worker.js first.`);
  }

  console.log('Checking isolated Wrangler session...');
  const whoamiRes = runWrangler(['whoami']);
  const whoamiOutput = `${whoamiRes.stdout || ''}\n${whoamiRes.stderr || ''}`;

  const oauthToken = readOAuthToken();

  const accountsResp = await cfRequest(oauthToken, '/accounts');
  const accounts = unwrapCf(accountsResp, 'GET /accounts');
  if (!Array.isArray(accounts) || accounts.length === 0) {
    throw new Error('No Cloudflare accounts found for this login.');
  }
  const accID = accounts[0].id;

  let accEmail = '';
  const userResp = await cfRequest(oauthToken, '/user');
  if (userResp.ok && userResp.data?.success && userResp.data.result?.email) {
    accEmail = String(userResp.data.result.email).toLowerCase();
  } else {
    const emailMatch = whoamiOutput.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    if (emailMatch) {
      accEmail = emailMatch[0].toLowerCase();
    }
  }
  if (!accEmail) {
    throw new Error('Could not determine Cloudflare account email from /user or wrangler whoami.');
  }

  const state = loadOrInitState();
  const kvTitle = `${state.projectName}-kv`;

  console.log(`Using account: ${accEmail} (${accID})`);
  const kvListResp = await cfRequest(oauthToken, `/accounts/${accID}/storage/kv/namespaces?per_page=100`);
  const namespaces = unwrapCf(kvListResp, 'List KV namespaces');

  let kvNamespace = namespaces.find((ns) => ns.id === state.kvNamespaceId) || namespaces.find((ns) => ns.title === kvTitle);
  if (!kvNamespace) {
    console.log(`Creating KV namespace "${kvTitle}"...`);
    const createKvResp = await cfRequest(oauthToken, `/accounts/${accID}/storage/kv/namespaces`, {
      method: 'POST',
      body: { title: kvTitle },
    });
    kvNamespace = unwrapCf(createKvResp, 'Create KV namespace');
  }
  state.kvNamespaceId = kvNamespace.id;
  saveState(state);

  const deploymentConfigs = {
    production: {
      compatibility_date: COMPAT_DATE,
      compatibility_flags: ['nodejs_compat'],
      kv_namespaces: {
        kv: { namespace_id: state.kvNamespaceId },
      },
    },
    preview: {
      compatibility_date: COMPAT_DATE,
      compatibility_flags: ['nodejs_compat'],
      kv_namespaces: {
        kv: { namespace_id: state.kvNamespaceId },
      },
    },
  };

  console.log(`Ensuring Cloudflare Pages project "${state.projectName}"...`);
  const getProjResp = await cfRequest(oauthToken, `/accounts/${accID}/pages/projects/${state.projectName}`);
  let project;
  if (getProjResp.status === 404) {
    const createProjResp = await cfRequest(oauthToken, `/accounts/${accID}/pages/projects`, {
      method: 'POST',
      body: {
        name: state.projectName,
        production_branch: 'main',
        deployment_configs: deploymentConfigs,
      },
    });
    project = unwrapCf(createProjResp, 'Create Pages project');
  } else {
    unwrapCf(getProjResp, 'Get Pages project');
    const patchProjResp = await cfRequest(oauthToken, `/accounts/${accID}/pages/projects/${state.projectName}`, {
      method: 'PATCH',
      body: {
        deployment_configs: deploymentConfigs,
      },
    });
    project = unwrapCf(patchProjResp, 'Patch Pages project');
  }

  const mainDomain = project.subdomain || `${state.projectName}.pages.dev`;
  state.mainDomain = mainDomain;
  saveState(state);

  const rawWorker = fs.readFileSync(RAW_WORKER_PATH, 'utf8');
  const exportMarker = 'export{Bo as default};';
  if (!rawWorker.includes(exportMarker)) {
    throw new Error(`Expected "${exportMarker}" at the end of ${RAW_WORKER_PATH}`);
  }
  const gcoreHost = String(state.gcoreDomain || process.env.GCORE_DOMAIN || 'your-resource.gcorecdn.com').replace(/[^A-Za-z0-9.-]/g, '');
  const gcoreWrapper = `
const __gcoreSubWrapper = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/" + EMBEDED_SETTINGS.securePath + "/gcore") {
      const host = "${gcoreHost}";
      const uuid = EMBEDED_SETTINGS.vlUUID;
      const nodes = [
        ["92.223.84.84", "1. Gcore Fast IPv4 (92.223)"],
        ["185.158.211.186", "2. Gcore IPv4 (185.158)"],
        ["185.48.136.150", "3. Gcore IPv4 (185.48)"],
        ["212.47.156.36", "4. Gcore IPv4 (212.47)"],
        ["130.193.165.50", "5. Gcore IPv4 (130.193)"]
      ];
      const links = nodes.map(([addr, name]) =>
        "vless://" + uuid + "@" + addr + ":443?encryption=none&security=tls&sni=" + host + "&fp=chrome&alpn=http%2F1.1&type=ws&host=" + host + "&eh=Sec-WebSocket-Protocol&ed=2560&path=%2Fvl%2Fgcore#" + encodeURIComponent(name)
      );
      return new Response(btoa(links.join("\\n")), {
        status: 200,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "profile-title": "WeatherNotes Gcore",
          "cache-control": "no-store, no-cache, must-revalidate, max-age=0"
        }
      });
    }
    return Bo.fetch(request, env, ctx);
  }
};
export { __gcoreSubWrapper as default };
`;
  const patchedWorker = rawWorker.replace(exportMarker, gcoreWrapper);
  const embeddedSettings = {
    accID,
    accEmail,
    apiToken: process.env.CF_API_TOKEN || '',
    vlUUID: state.vlUUID,
    trPass: state.trPass,
    securePath: state.securePath,
    proxyIpMode: 'proxyip',
    proxyIPs: [],
    prefixes: [],
    fallback: '',
    dohUrl: '',
    mainDomain,
  };

  const randCode = generatePadding();
  const bundledWorker = [
    `// ${accEmail}`,
    `// ${new Date().toISOString()}`,
    '// @ts-nocheck',
    randCode,
    `const EMBEDED_SETTINGS = ${JSON.stringify(embeddedSettings)};${patchedWorker}`,
  ].join('\n');

  fs.mkdirSync(DIST_DIR, { recursive: true });
  fs.writeFileSync(path.join(DIST_DIR, '_worker.js'), bundledWorker, 'utf8');

  const wranglerConfig = {
    name: state.projectName,
    pages_build_output_dir: './dist',
    compatibility_date: COMPAT_DATE,
    compatibility_flags: ['nodejs_compat'],
    kv_namespaces: [
      {
        binding: 'kv',
        id: state.kvNamespaceId,
      },
    ],
  };
  fs.writeFileSync(path.join(WORKDIR, 'wrangler.jsonc'), JSON.stringify(wranglerConfig, null, 2) + '\n', 'utf8');

  console.log('Deploying to Cloudflare Pages...');
  runWrangler(
    ['pages', 'deploy', 'dist', '--project-name', state.projectName, '--branch', 'main', '--commit-dirty=true'],
    { stdio: 'inherit' }
  );

  const baseUrl = `https://${mainDomain}/${state.securePath}`;
  console.log('\n=== BPB Panel Deployment Summary ===');
  console.log(`Account Email:       ${accEmail}`);
  console.log(`Project Name:        ${state.projectName}`);
  console.log(`Main Domain:         ${mainDomain}`);
  console.log(`Panel URL:           ${baseUrl}/panel`);
  console.log(`Panel Username:      ${accEmail}`);
  console.log(`Fragment (Xray):     ${baseUrl}/sub/fragment?app=xray`);
  console.log(`Fragment (sing-box): ${baseUrl}/sub/fragment?app=sing-box`);
  console.log(`Raw (Xray):          ${baseUrl}/sub/raw?app=xray`);
  console.log(`Normal (Xray):       ${baseUrl}/sub/normal?app=xray`);
  console.log(`VLESS UUID:          ${state.vlUUID}`);
}

main().catch((err) => {
  console.error('Deployment failed:', err?.message || err);
  process.exit(1);
});
