import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();

function readJson(relPath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(root, relPath), 'utf8')) as Record<string, unknown>;
}

describe('Vercel serverless runtime resolution regressions', () => {
  it('uses ESM consistently across root and backend workspaces (prevents ERR_REQUIRE_ESM)', () => {
    const rootPkg = readJson('package.json');
    expect(rootPkg.type).toBe('module');

    for (const rel of [
      'packages/shared-types/package.json',
      'packages/validation/package.json',
      'packages/database/package.json',
      'apps/commerce-api/package.json',
      'apps/mcp-server/package.json',
      'apps/agent/package.json',
    ]) {
      const pkg = readJson(rel);
      expect(pkg.type, `${rel} must be ESM`).toBe('module');
    }
  });

  it('exports compiled JS entry points instead of raw .ts sources', () => {
    for (const rel of [
      'packages/shared-types/package.json',
      'packages/validation/package.json',
      'packages/database/package.json',
    ]) {
      const pkg = readJson(rel);
      expect(pkg.main, `${rel} main`).toBe('./dist/index.js');
      expect((pkg.exports as Record<string, string>)['.'], `${rel} exports`).toBe('./dist/index.js');
    }

    for (const rel of [
      'apps/commerce-api/package.json',
      'apps/mcp-server/package.json',
      'apps/agent/package.json',
    ]) {
      const pkg = readJson(rel);
      expect(pkg.main, `${rel} main`).toBe('./dist/app.js');
    }
  });

  it('loads compiled @twiggy/database, commerce-api, mcp-server, and agent in plain Node ESM (no tsx)', () => {
    const out = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        [
          "import { prisma } from '@twiggy/database';",
          "import { createApp } from './apps/commerce-api/dist/app.js';",
          "import { createMcpApp } from './apps/mcp-server/dist/app.js';",
          "import { createAgentApp } from './apps/agent/dist/app.js';",
          'console.log(JSON.stringify({',
          '  hasPrisma: Boolean(prisma),',
          '  hasCreateApp: typeof createApp === "function",',
          '  hasCreateMcpApp: typeof createMcpApp === "function",',
          '  hasCreateAgentApp: typeof createAgentApp === "function",',
          '}));',
        ].join(' '),
      ],
      { cwd: root, encoding: 'utf8' },
    );
    const parsed = JSON.parse(out.trim()) as Record<string, boolean>;
    expect(parsed).toEqual({
      hasPrisma: true,
      hasCreateApp: true,
      hasCreateMcpApp: true,
      hasCreateAgentApp: true,
    });
  });
});
