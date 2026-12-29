import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTsFiles(full));
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

describe('Apps Script V8 Runtime Tripwires (CLAUDE.md invariants)', () => {
  const files = [
    ...listTsFiles(path.resolve('src/server')),
    ...listTsFiles(path.resolve('src/shared')),
  ];

  it('scans server and shared source files', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('forbids WHATWG new URL(...) in src/server and src/shared (missing in Apps Script V8)', () => {
    const offenders: string[] = [];
    for (const f of files) {
      const code = stripComments(fs.readFileSync(f, 'utf8'));
      if (/\bnew\s+URL\s*\(/.test(code)) {
        offenders.push(path.relative(process.cwd(), f));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('forbids new URLSearchParams(...) in src/server and src/shared (missing in Apps Script V8)', () => {
    const offenders: string[] = [];
    for (const f of files) {
      const code = stripComments(fs.readFileSync(f, 'utf8'));
      if (/\bnew\s+URLSearchParams\s*\(/.test(code)) {
        offenders.push(path.relative(process.cwd(), f));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('forbids DriveApp calls when appsscript.json uses drive.file instead of full drive scope', () => {
    const manifest = JSON.parse(fs.readFileSync(path.resolve('appsscript.json'), 'utf8')) as {
      oauthScopes?: string[];
    };
    const scopes = manifest.oauthScopes ?? [];
    const hasFullDrive = scopes.includes('https://www.googleapis.com/auth/drive');
    if (hasFullDrive) return;

    const offenders: string[] = [];
    for (const f of files) {
      const code = stripComments(fs.readFileSync(f, 'utf8'));
      if (/\bDriveApp\s*\./.test(code)) {
        offenders.push(path.relative(process.cwd(), f));
      }
    }
    expect(offenders).toEqual([]);
  });
});
