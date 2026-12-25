import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const sourceDist = path.join(rootDir, 'dist');
const targetDist = path.join(__dirname, 'app-dist');
const sourceIcon = path.join(rootDir, 'public', 'pwa-512x512.png');
const buildDir = path.join(__dirname, 'build');
const targetIcon = path.join(buildDir, 'icon.png');

if (!fs.existsSync(sourceDist)) {
  console.error('Missing root dist/ folder. Run "npm run build" in the repository root first.');
  process.exit(1);
}

fs.rmSync(targetDist, { recursive: true, force: true });
fs.cpSync(sourceDist, targetDist, { recursive: true });

if (fs.existsSync(sourceIcon)) {
  fs.mkdirSync(buildDir, { recursive: true });
  fs.copyFileSync(sourceIcon, targetIcon);
}

console.log('Prepared desktop/app-dist and desktop/build/icon.png successfully.');
