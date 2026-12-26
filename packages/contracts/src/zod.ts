import { z } from 'zod';

// In browsers zod tests whether it may generate code. Our pages forbid that (frontend/src/proxy.ts), so the test
// would only leave a security warning in the console. Services keep the faster generated checks.
if ('document' in globalThis) z.config({ jitless: true });

export { z };
