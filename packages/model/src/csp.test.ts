import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import './csp.js';
import { CommandSchema } from './schemas/index.js';

describe('the csp module', () => {
  it('turns off compiled parsers on import, and schemas still parse and reject as before', () => {
    expect(z.config().jitless).toBe(true);
    const command = { type: 'renameStage', stageId: '01J9ZQ3W5Y8X7V6T4R2P0N1M3K', name: 'Arrive' };
    expect(CommandSchema.safeParse(command).success).toBe(true);
    expect(CommandSchema.safeParse({ ...command, extra: 1 }).success).toBe(false);
  });
});
