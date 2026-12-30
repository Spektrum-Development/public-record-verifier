#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import {
  verifyExport,
  verifyExportTimestamps,
  type ExportFiles,
  type ExportReport,
  type TimestampReport,
} from './export.js';
import { isHexDigest } from './hash.js';
import { certificatesInPem } from './timestamp.js';

const USAGE = `Usage: verify-record [--trust <key id>] [--timestamp-roots <file.pem>] [--json] <export folder>

Verifies a consultation platform public record export offline: every entry,
every checkpoint and its range, every signature against the published key
history, every redaction, and every timestamp. --trust names the first signing
key's id, known from somewhere other than the export; without it the first key
published is trusted, and the report says so. --timestamp-roots names a file of
the timestamp authorities' root certificates, obtained from the authorities;
without it each timestamp is checked against the certificate it carries, and
the report says so.`;

/** Every file under a folder, named as the export names them: relative, with forward slashes. */
export function folderFiles(root: string): ExportFiles {
  const names: string[] = [];
  const walk = (folder: string): void => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) {
        walk(path);
      } else {
        names.push(relative(root, path).split(sep).join('/'));
      }
    }
  };
  walk(root);
  const known = new Set(names);
  return {
    names: () => names,
    read: (name) => (known.has(name) ? readFileSync(join(root, name), 'utf8') : null),
  };
}

const timestampLines = (stamps: TimestampReport): string[] => {
  const lines: string[] = [];
  const [failure] = stamps.failures;
  if (failure !== undefined) {
    lines.push(`A timestamp does NOT verify: ${failure.where}: ${failure.detail}`);
  }
  const stamped = stamps.days.filter((day) => day.timestamps.length > 0);
  const tokens = stamped.flatMap((day) => day.timestamps);
  if (tokens.length > 0) {
    const authorities = [...new Set(tokens.map((token) => token.authority))].sort();
    lines.push(
      `Timestamps: ${tokens.length} over ${stamped.length} checkpoints, from ${authorities.join(' and ')}.`,
    );
    lines.push(
      tokens.every((token) => token.anchored)
        ? 'Every timestamp leads to a root certificate you supplied.'
        : "The timestamps were checked against the certificates they carry. Supply the authorities' roots with --timestamp-roots to anchor them.",
    );
  }
  if (stamps.short.length > 0) {
    lines.push(`Checkpoints with fewer than two timestamps: ${stamps.short.join(', ')}.`);
  }
  return lines;
};

const summary = (report: ExportReport, stamps: TimestampReport): string => {
  const lines: string[] = [];
  if (report.ok) {
    const signed = report.days.filter((day) => day.signature === 'valid').length;
    lines.push(
      `The record holds: ${report.entries} entries over ${report.days.length} checkpoints, ${signed} of them signed.`,
    );
    const unsigned = report.days.filter((day) => day.signature === 'unsigned');
    if (unsigned.length > 0) {
      lines.push(`Not yet signed: ${unsigned.map((day) => day.day.slice(0, 10)).join(', ')}.`);
    }
  } else {
    const [failure] = report.failures;
    lines.push(
      `The record does NOT verify: ${failure?.where}: ${failure?.kind}: ${failure?.detail}`,
    );
  }
  if (report.keys > 0) {
    lines.push(
      report.firstKeyAnchored
        ? `Signing keys: ${report.keys}, the first matching the one trusted.`
        : `Signing keys: ${report.keys}; the first was trusted as published. Check its id against an independent source.`,
    );
  }
  if (report.redacted.length > 0) {
    lines.push(
      `Erased items: ${report.redacted.length} (redaction entries ${report.redacted.map((each) => each.sequence).join(', ')}).`,
    );
  }
  if (report.calendarGaps.length > 0) {
    lines.push(`Days with no checkpoint of their own: ${report.calendarGaps.join(', ')}.`);
  }
  // A chain that does not hold makes its timestamps beside the point
  if (report.ok) {
    lines.push(...timestampLines(stamps));
  }
  return lines.join('\n');
};

/** The command, apart from the process: its arguments in, its output and exit code out. */
export async function run(args: readonly string[], write: (text: string) => void): Promise<number> {
  let trustedKey: string | undefined;
  let rootsFile: string | undefined;
  let json = false;
  let folder: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--trust') {
      trustedKey = args[index + 1];
      index += 1;
    } else if (arg === '--timestamp-roots') {
      rootsFile = args[index + 1];
      index += 1;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--help' || arg === '-h') {
      write(USAGE);
      return 0;
    } else if (folder === undefined && arg !== undefined && !arg.startsWith('-')) {
      folder = arg;
    } else {
      write(USAGE);
      return 2;
    }
  }
  // A key id is always a digest; anything else is a mistake in the command, not a failing record
  const badTrust = args.includes('--trust') && !isHexDigest(trustedKey);
  if (folder === undefined || badTrust || (args.includes('--timestamp-roots') && !rootsFile)) {
    write(USAGE);
    return 2;
  }
  let roots: Uint8Array[] = [];
  if (rootsFile !== undefined) {
    try {
      roots = certificatesInPem(readFileSync(rootsFile, 'utf8'));
    } catch {
      roots = [];
    }
    // A roots file with no certificate in it would silently anchor nothing
    if (roots.length === 0) {
      write(`${rootsFile} holds no certificate in PEM.\n\n${USAGE}`);
      return 2;
    }
  }
  const files = folderFiles(folder);
  const report = verifyExport(files, { trustedKey });
  const timestamps = await verifyExportTimestamps(files, { roots });
  write(
    json
      ? JSON.stringify({ ...report, ok: report.ok && timestamps.ok, timestamps }, null, 2)
      : summary(report, timestamps),
  );
  return report.ok && timestamps.ok ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2), (text) => console.log(text));
}
