import type { Server as HttpServer } from 'node:http';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { BIND_HOST, augdeckHome, augdeckPort } from '@augdeck/shared';
import { attachRemoteListener } from './auth/index.js';
import { attachFeedback } from './feedback/index.js';
import { attachGitDiff } from './git-diff/index.js';
import { attachGlossary } from './glossary/index.js';
import { attachGroups } from './groups/index.js';
import { attachParking } from './parking/index.js';
import { attachPersistence, readKeybindings } from './persist/index.js';
import { createBus } from './bus/index.js';
import { attachCanvas } from './canvas/index.js';
import { attachLiveSessions } from './conversations/live.js';
import { registerHookRoutes } from './hooks/index.js';
import { pinHome } from './home.js';
import { resolveIdentity } from './identity.js';
import { log } from './log.js';
import { registerLoopbackGuard } from './loopback.js';
import { registerMcpRoutes } from './mcp/index.js';
import { attachReview } from './review/index.js';
import { registerWebUi } from './webui/index.js';
import { createPtyManager } from './pty/index.js';
import { attachHookIngest, createSessionRegistry } from './state/index.js';
import type { DaemonContext } from './seams.js';

export const VERSION = '0.12.0';

export interface StartOptions {
  port?: number;
  host?: string;
}

export interface Daemon {
  app: Hono;
  port: number;
  host: string;
  context: DaemonContext;
  close(): Promise<void>;
}

export async function startDaemon(options: StartOptions = {}): Promise<Daemon> {
  const host = options.host ?? BIND_HOST;
  const port = options.port ?? augdeckPort();

  // Ahead of `resolveIdentity`, the first opener of state.db.
  pinHome();

  const app = new Hono();
  const bus = createBus({ version: VERSION, identity: resolveIdentity() });
  const pty = createPtyManager();
  const registry = createSessionRegistry();
  const context: DaemonContext = { log, bus, pty, registry, version: VERSION };

  bus.bindRuntime({ pty, registry });
  bus.snapshotProvider('sessions', () => registry.list());
  registry.onUpsert((session) => bus.publish('session.upsert', { session }));
  registry.onRemoved((sid) => bus.publish('session.removed', { sid }));

  registerLoopbackGuard(app, context);
  app.get('/healthz', (c) => c.json({ ok: true, version: VERSION }));
  const ingest = registerHookRoutes(app, context);
  // Before the C4 machine: `session.park` fans out in registration order, and F07 kills the
  // process the moment it transitions -- too early to measure what it was costing.
  const parking = attachParking(context);
  attachHookIngest(context, ingest);
  const panels = registerMcpRoutes(app, context);

  // After the MCP routes so persistence owns the `panels` provider, and before `listen` so
  // rehydration finishes before any client can connect.
  // Before persistence so the `groups` snapshot provider exists when rehydration runs.
  const groups = attachGroups(context);
  const persistence = attachPersistence(context);
  const feedback = attachFeedback(context);
  // After persistence: it reads the files of the sessions the registry holds.
  const glossary = attachGlossary(context);
  attachGitDiff(context, panels);
  attachReview(context, panels);
  attachCanvas(context, panels, ingest);
  attachLiveSessions(context);
  const remote = attachRemoteListener(context, app);
  bus.keybindingsProvider(() => readKeybindings(augdeckHome()));

  // Registered last on purpose: the catch-all must never shadow /healthz, /hooks or /mcp.
  registerWebUi(app, context);

  const { server, boundPort } = await listen(app, port, host);
  bus.attach(server);

  log.info({ host, port: boundPort }, 'augdeckd listening');

  const shutdown = async (): Promise<void> => {
    const closed = new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
    // First, so a park in flight stops waiting on its child and lands inside the bus drain.
    parking.close();
    await bus.close();
    await feedback.close();
    remote.close();
    groups.close();
    glossary.close();
    // `close` ends only idle connections, so a socket a browser opened and never used, or a stream
    // still open, would hold it forever. In the db close's tick: no request lands after it.
    server.closeAllConnections();
    await persistence.close();
    pty.disposeAll();
    await closed;
  };
  let closing: Promise<void> | null = null;

  return {
    app,
    port: boundPort,
    host,
    context,
    close() {
      closing ??= shutdown();
      return closing;
    },
  };
}

function listen(
  app: Hono,
  port: number,
  hostname: string,
): Promise<{ server: HttpServer; boundPort: number }> {
  return new Promise((resolve, reject) => {
    // A missing Host reaches the loopback guard, which answers 403 instead of node's 400.
    const server = serve(
      { fetch: app.fetch, port, hostname, serverOptions: { requireHostHeader: false } },
      (info) => resolve({ server: server as unknown as HttpServer, boundPort: info.port }),
    );
    server.on('error', reject);
  });
}
