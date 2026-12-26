import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pkgPath = path.join(__dirname, 'package.json');
const tauriConfPath = path.join(rootDir, 'src-tauri', 'tauri.conf.json');
const cargoTomlPath = path.join(rootDir, 'src-tauri', 'Cargo.toml');

const pkg = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : { version: '1.0.0' };
const tauriConf = fs.existsSync(tauriConfPath)
  ? JSON.parse(fs.readFileSync(tauriConfPath, 'utf8'))
  : null;

function normalizeSemver(raw) {
  if (!raw) return null;
  const cleaned = String(raw).trim().replace(/^v/i, '');
  // Windows NSIS / MSI expects numeric major.minor.patch (optional prerelease suffix)
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?$/);
  return match ? cleaned : null;
}

const cliArg = process.argv[2];
const explicitVersion = normalizeSemver(cliArg || process.env.APP_VERSION);

const tagRaw =
  process.env.GITHUB_REF_TYPE === 'tag'
    ? process.env.GITHUB_REF_NAME
    : process.env.CI_COMMIT_TAG || '';
const tagVersion = normalizeSemver(tagRaw);

const currentVersion = tauriConf?.version || pkg.version || '1.0.0';
const baseMatch = String(currentVersion).match(/^(\d+)\.(\d+)\.(\d+)/);
const baseMajor = baseMatch ? baseMatch[1] : '1';
const baseMinor = baseMatch ? baseMatch[2] : '0';

const ciBuildNumber = process.env.GITHUB_RUN_NUMBER || process.env.CI_PIPELINE_IID || '';
const autoVersion =
  ciBuildNumber && /^\d+$/.test(ciBuildNumber)
    ? `${baseMajor}.${baseMinor}.${ciBuildNumber}`
    : null;

const resolvedVersion = explicitVersion || tagVersion || autoVersion || currentVersion;
const envGithubRepo = String(process.env.GITHUB_REPOSITORY || '').trim();
const validGithubRepo = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(envGithubRepo)
  ? envGithubRepo
  : null;

if (fs.existsSync(pkgPath)) {
  let pkgUpdated = false;
  if (pkg.version !== resolvedVersion) {
    pkg.version = resolvedVersion;
    pkgUpdated = true;
  }
  if (validGithubRepo && pkg.githubRepo !== validGithubRepo) {
    pkg.githubRepo = validGithubRepo;
    pkgUpdated = true;
  }
  if (pkgUpdated) {
    fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
  }
}

if (tauriConf) {
  if (tauriConf.version !== resolvedVersion) {
    tauriConf.version = resolvedVersion;
    fs.writeFileSync(tauriConfPath, `${JSON.stringify(tauriConf, null, 2)}\n`, 'utf8');
  }
}

if (fs.existsSync(cargoTomlPath)) {
  const cargoRaw = fs.readFileSync(cargoTomlPath, 'utf8');
  const updatedCargo = cargoRaw.replace(
    /(^\[package\][\s\S]*?^version\s*=\s*")([^"]+)(")/m,
    `$1${resolvedVersion}$3`
  );
  if (updatedCargo !== cargoRaw) {
    fs.writeFileSync(cargoTomlPath, updatedCargo, 'utf8');
  }
}

if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${resolvedVersion}\n`, 'utf8');
}

console.log(`Resolved desktop installer version: ${resolvedVersion}`);
