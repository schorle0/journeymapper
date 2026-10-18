import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Runs before every web test file. Testing Library cleans up after each test and tells React
// it runs under act() only when the test functions are globals; ours are imported, so do both.

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

afterEach(() => {
  cleanup();
});
