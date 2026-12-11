// `.sql` files are the schema source (C5) and tsc does not copy them. Without this the built
// package has no migrations, and the daemon boots with persistence silently disabled.
import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const from = join(root, 'src', 'db', 'migrations');
const to = join(root, 'dist', 'db', 'migrations');
mkdirSync(to, { recursive: true });
cpSync(from, to, { recursive: true });
