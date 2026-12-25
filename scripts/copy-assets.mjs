import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'src', 'web', 'public');
const destination = path.join(root, 'dist', 'web', 'public');
if (fs.existsSync(source)) {
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(source, destination, { recursive: true });
  console.log('Copied web assets to dist/web/public');
} else {
  console.warn('No web assets found at', source);
}
