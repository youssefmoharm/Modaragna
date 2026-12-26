// Starts the built web app in several processes. One Node process uses one processor core, which is not
// enough for a whole campus opening pages at once. WEB_PROCESSES sets the number; the default is one
// per core, up to 4, so the services and the database keep room to work.
import cluster from 'node:cluster';
import { availableParallelism } from 'node:os';

const wanted = Number(process.env.WEB_PROCESSES) || Math.min(4, availableParallelism());
if (wanted > 1 && cluster.isPrimary) {
  let stopping = false;
  for (let i = 0; i < wanted; i++) cluster.fork();
  cluster.on('exit', (worker, code, signal) => {
    if (stopping) return;
    console.error(`web process ${worker.process.pid} ended (${signal ?? code}); starting another`);
    // The pause keeps a process that cannot start from being restarted in a tight loop.
    setTimeout(() => stopping || cluster.fork(), 1000);
  });
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.on(signal, () => {
      stopping = true;
      for (const w of Object.values(cluster.workers)) w.process.kill(signal);
    });
} else {
  await import('./frontend/server.js');
}
