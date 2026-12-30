// The Merkle tree of RFC 6962 section 2.1 over the entry hashes of a
// checkpoint's range (SPEC.md section 10.1): a receipt then proves an entry's
// place with a path of about log2(n) hashes rather than the whole range.
import { isHexDigest, sha256Hex } from './hash.js';

const bytes = (digest: string): Buffer => {
  if (!isHexDigest(digest)) {
    throw new TypeError('a Merkle leaf or node is a SHA-256 hex digest');
  }
  return Buffer.from(digest, 'hex');
};

const hashLeaf = (leaf: string): string =>
  sha256Hex(Buffer.concat([Buffer.from([0]), bytes(leaf)]));

const hashNode = (left: string, right: string): string =>
  sha256Hex(Buffer.concat([Buffer.from([1]), bytes(left), bytes(right)]));

/** The largest power of two strictly below `size`, where the RFC splits a tree. */
const split = (size: number): number => 2 ** (31 - Math.clz32(size - 1));

// The recursion walks index bounds over one array; nothing is copied per level
function rootOf(leaves: readonly string[], from: number, to: number): string {
  const size = to - from;
  if (size === 0) {
    return sha256Hex('');
  }
  if (size === 1) {
    return hashLeaf(leaves[from] as string);
  }
  const at = from + split(size);
  return hashNode(rootOf(leaves, from, at), rootOf(leaves, at, to));
}

function pathOf(leaves: readonly string[], from: number, to: number, index: number): string[] {
  const size = to - from;
  if (size === 1) {
    return [];
  }
  const at = from + split(size);
  return index < at
    ? [...pathOf(leaves, from, at, index), rootOf(leaves, at, to)]
    : [...pathOf(leaves, at, to, index), rootOf(leaves, from, at)];
}

/** The Merkle tree hash of the leaves in order; the hash of nothing for an empty range. */
export const merkleRoot = (leaves: readonly string[]): string => rootOf(leaves, 0, leaves.length);

/** The sibling hashes from the leaf at `index` up to the root, leaf end first. */
export function auditPath(leaves: readonly string[], index: number): string[] {
  if (!Number.isInteger(index) || index < 0 || index >= leaves.length) {
    throw new RangeError(`no leaf at ${index} in a range of ${leaves.length}`);
  }
  return pathOf(leaves, 0, leaves.length, index);
}

function rootFrom(
  hash: string,
  index: number,
  size: number,
  path: readonly string[],
): string | null {
  if (size === 1) {
    return path.length === 0 ? hash : null;
  }
  const sibling = path.at(-1);
  if (sibling === undefined) {
    return null;
  }
  const rest = path.slice(0, -1);
  const at = split(size);
  if (index < at) {
    const inner = rootFrom(hash, index, at, rest);
    return inner === null ? null : hashNode(inner, sibling);
  }
  const inner = rootFrom(hash, index - at, size - at, rest);
  return inner === null ? null : hashNode(sibling, inner);
}

/** Whether `leaf` sits at `index` in a range of `size` leaves whose root is `root`, given its audit path. */
export function verifyAuditPath(
  leaf: string,
  index: number,
  size: number,
  path: readonly string[],
  root: string,
): boolean {
  if (
    !Number.isInteger(index) ||
    !Number.isInteger(size) ||
    size < 1 ||
    index < 0 ||
    index >= size
  ) {
    return false;
  }
  try {
    return rootFrom(hashLeaf(leaf), index, size, path) === root;
  } catch {
    return false;
  }
}
