// Entry of the daemon's utility process. The daemon's graceful shutdown is its SIGTERM handler,
// and Windows has no SIGTERM to deliver, so the app asks over the parent port on every platform.
import { pathToFileURL } from 'node:url';

process.parentPort.once('message', (event) => {
  if (event.data === 'stop') process.emit('SIGTERM', 'SIGTERM');
});

const entry = process.argv.at(-1);
if (entry === undefined) throw new Error('no daemon entry given');
await import(pathToFileURL(entry).href);
