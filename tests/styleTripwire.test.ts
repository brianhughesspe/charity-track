import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

function listClientTsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listClientTsxFiles(full));
    else if (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('Style & UX Tripwires (CLAUDE.md invariants)', () => {
  const clientDir = path.resolve('src/client');
  const files = listClientTsxFiles(clientDir);

  it('forbids backdrop-blur on modals/overlays (prevents GPU scroll flicker)', () => {
    const offenders: string[] = [];
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      if (/\bbackdrop-blur\b/.test(content)) {
        offenders.push(path.relative(process.cwd(), f));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('forbids native window.confirm / confirm() dialogs (use ConfirmDeleteModal)', () => {
    const offenders: string[] = [];
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      if (/(?:window\.)?\bconfirm\s*\(/.test(content)) {
        offenders.push(path.relative(process.cwd(), f));
      }
    }
    expect(offenders).toEqual([]);
  });
});
