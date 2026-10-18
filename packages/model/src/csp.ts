// Imported for its effect, before anything else, by code that runs under a strict Content
// Security Policy: the web app (docs/APP-CONTRACT.md 3.3, B34). Zod decides whether it may
// compile parsers with `new Function` while it builds each object schema, by calling
// `Function('')`, and a browser with no `'unsafe-eval'` reports that probe as a violation. The
// model builds its schemas when it is imported, so this has to run first. The server and the
// tests don't import it and keep the compiled parsers.
import { z } from 'zod';

z.config({ jitless: true });
