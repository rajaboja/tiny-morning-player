import path from 'node:path';
import { createStore } from '../lib/db.js';
import { buildStaticSite } from '../lib/static-site.js';

function parseArgs(argv = []) {
  const opts = {
    outDir: path.resolve(process.cwd(), 'dist'),
    requireRemote: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--require-remote') {
      opts.requireRemote = true;
    } else if (arg.startsWith('--out=')) {
      opts.outDir = path.resolve(process.cwd(), arg.slice('--out='.length));
    } else if (arg === '--out' && i + 1 < argv.length) {
      opts.outDir = path.resolve(process.cwd(), argv[++i]);
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.requireRemote && !process.env.TURSO_DATABASE_URL) {
    console.error('TURSO_DATABASE_URL is required when running with --require-remote');
    process.exit(1);
  }

  const store = createStore({ readOnly: true });
  try {
    const summary = await buildStaticSite(store, { outDir: opts.outDir });
    console.log(JSON.stringify(summary, null, 2));
    if (summary.episodeCount === 0) {
      console.error('Refusing to publish empty site: 0 episodes found in database.');
      process.exitCode = 1;
    }
  } finally {
    await store.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
