// Starts all fixture websites and keeps running until killed (used by Playwright's webServer).
import { startAllFixtures } from './site-server.ts';

const all = await startAllFixtures();
for (const f of Object.values(all)) console.log(`fixture ${f.kind} ready at ${f.origin}`);
console.log('FIXTURES_READY');
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
setInterval(() => undefined, 1 << 30);
