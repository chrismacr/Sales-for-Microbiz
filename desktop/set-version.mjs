import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgPath = path.join(__dirname, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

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

const baseMatch = String(pkg.version || '1.0.0').match(/^(\d+)\.(\d+)\.(\d+)/);
const baseMajor = baseMatch ? baseMatch[1] : '1';
const baseMinor = baseMatch ? baseMatch[2] : '0';

const ciBuildNumber = process.env.GITHUB_RUN_NUMBER || process.env.CI_PIPELINE_IID || '';
const autoVersion =
  ciBuildNumber && /^\d+$/.test(ciBuildNumber)
    ? `${baseMajor}.${baseMinor}.${ciBuildNumber}`
    : null;

const resolvedVersion = explicitVersion || tagVersion || autoVersion || pkg.version || '1.0.0';

if (pkg.version !== resolvedVersion) {
  pkg.version = resolvedVersion;
  fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
}

if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${resolvedVersion}\n`, 'utf8');
}

console.log(`Resolved desktop installer version: ${resolvedVersion}`);
