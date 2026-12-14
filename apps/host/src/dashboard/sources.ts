import { createHash } from "node:crypto";
import { closeSync, existsSync, lstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { isRecord, readJson, writePrivateJson } from "../state/files.ts";

export type DashboardSourceErrorCode = "EACCES" | "ENOENT" | "UNREGISTERED" | "INVALID_ROOT" | "INVALID_PATH";

export class DashboardSourceError extends Error {
  override readonly name = "DashboardSourceError";
  readonly code: DashboardSourceErrorCode;
  readonly sourceId: string | undefined;
  readonly targetPath: string | undefined;

  constructor(
    code: DashboardSourceErrorCode,
    message: string,
    options: { readonly sourceId?: string | undefined; readonly path?: string | undefined } = {},
  ) {
    super(message);
    this.code = code;
    this.sourceId = options.sourceId;
    this.targetPath = options.path;
  }
}

export interface RegisteredSource {
  readonly id: string;
  readonly rootDir: string;
  readonly canonicalRoot: string;
  readonly label?: string;
}

export interface RegisterSourceInput {
  readonly id: string;
  readonly rootDir: string;
  readonly label?: string;
}

export type SourceLookupResult =
  | { readonly ok: true; readonly source: RegisteredSource }
  | { readonly ok: false; readonly refused: true; readonly reason: "unregistered"; readonly code: "UNREGISTERED" };

export interface CanonicalPathCheck {
  readonly canonicalPath: string;
  readonly relativePath: string;
}

const WINDOWS = process.platform === "win32";
const SOURCES_FILE = "dashboard-sources.json";
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

function realpathNative(target: string): string {
  return typeof realpathSync.native === "function" ? realpathSync.native(target) : realpathSync(target);
}

function stripTrailingSep(value: string): string {
  if (value.length <= 1) return value;
  if (WINDOWS && /^[A-Za-z]:\\$/u.test(value)) return value;
  return value.endsWith(sep) ? value.slice(0, -1) : value;
}

export function normalizeComparePath(value: string): string {
  const normalized = stripTrailingSep(normalize(value));
  return WINDOWS ? normalized.toLowerCase() : normalized;
}

export function isContainedPath(canonicalRoot: string, canonicalCandidate: string): boolean {
  const rootCmp = normalizeComparePath(canonicalRoot);
  const candCmp = normalizeComparePath(canonicalCandidate);
  if (candCmp === rootCmp) return true;
  const prefix = rootCmp.endsWith(sep) ? rootCmp : `${rootCmp}${sep}`;
  return candCmp.startsWith(prefix);
}

function rejectControlPath(candidate: string, sourceId?: string): void {
  if (candidate === "" || candidate.includes("\0")) {
    throw new DashboardSourceError("INVALID_PATH", "refused: path is empty or contains null byte", {
      sourceId,
      path: candidate,
    });
  }
}

/**
 * Resolves `candidatePath` inside `canonicalRoot`, walking every segment for symlinks or Windows junctions before
 * reading any file bytes. Any escape outside `canonicalRoot` throws `EACCES`.
 */
export function assertContainedTarget(
  canonicalRoot: string,
  candidatePath: string,
  sourceId?: string,
): CanonicalPathCheck {
  rejectControlPath(candidatePath, sourceId);
  const resolved = isAbsolute(candidatePath) ? resolve(candidatePath) : resolve(canonicalRoot, candidatePath);
  if (!isContainedPath(canonicalRoot, resolved)) {
    throw new DashboardSourceError("EACCES", `refused: path escapes registered OmO root (${candidatePath})`, {
      sourceId,
      path: candidatePath,
    });
  }
  const relLexical = relative(canonicalRoot, resolved);
  const segments = relLexical === "" ? [] : relLexical.split(sep).filter((part) => part !== "" && part !== ".");
  let current = canonicalRoot;
  for (const segment of segments) {
    if (segment === "..") {
      throw new DashboardSourceError("EACCES", `refused: parent traversal escapes OmO root (${candidatePath})`, {
        sourceId,
        path: candidatePath,
      });
    }
    current = join(current, segment);
    const lstat = lstatSync(current, { throwIfNoEntry: false });
    if (lstat === undefined) {
      throw new DashboardSourceError("ENOENT", `path does not exist inside OmO root (${candidatePath})`, {
        sourceId,
        path: candidatePath,
      });
    }
    if (lstat.isSymbolicLink()) {
      const realSeg = realpathNative(current);
      if (!isContainedPath(canonicalRoot, realSeg)) {
        throw new DashboardSourceError(
          "EACCES",
          `refused: symlink or junction escapes registered OmO root (${candidatePath})`,
          { sourceId, path: candidatePath },
        );
      }
    }
  }
  const canonicalPath = realpathNative(resolved);
  if (!isContainedPath(canonicalRoot, canonicalPath)) {
    throw new DashboardSourceError(
      "EACCES",
      `refused: canonical target escapes registered OmO root (${candidatePath})`,
      {
        sourceId,
        path: candidatePath,
      },
    );
  }
  return {
    canonicalPath,
    relativePath: relative(canonicalRoot, canonicalPath).replace(/\\/gu, "/"),
  };
}

function existingRealAncestor(candidate: string): string {
  let cur = resolve(candidate);
  while (!existsSync(cur)) {
    const parent = dirname(cur);
    if (parent === cur) return cur;
    cur = parent;
  }
  return realpathNative(cur);
}

/**
 * Explicit read-only OmO source-root registry (`K-2`). Never discovers or reads `~/.omo/` automatically and never
 * writes into any registered OmO source directory.
 */
export class OmOSourceRegistry {
  readonly #sources = new Map<string, RegisteredSource>();
  readonly #stateFile: string | null;

  constructor(options: { readonly stateDir?: string } = {}) {
    this.#stateFile = options.stateDir === undefined ? null : join(options.stateDir, SOURCES_FILE);
    if (this.#stateFile !== null) this.#loadFromState();
  }

  #loadFromState(): void {
    if (this.#stateFile === null) return;
    const raw = readJson(this.#stateFile);
    if (!Array.isArray(raw)) return;
    for (const item of raw) {
      if (!isRecord(item)) continue;
      const id = typeof item["id"] === "string" ? item["id"] : "";
      const rootDir = typeof item["rootDir"] === "string" ? item["rootDir"] : "";
      const label = typeof item["label"] === "string" ? item["label"] : undefined;
      if (id === "" || rootDir === "" || !existsSync(rootDir)) continue;
      try {
        this.register({ id, rootDir, ...(label === undefined ? {} : { label }) }, false);
      } catch {
        continue;
      }
    }
  }

  #persist(): void {
    if (this.#stateFile === null) return;
    const records = this.list().map(({ id, rootDir, label }) =>
      label === undefined ? { id, rootDir } : { id, rootDir, label },
    );
    writePrivateJson(this.#stateFile, records);
  }

  register(input: RegisterSourceInput, persist = true): RegisteredSource {
    if (input.id.trim() === "" || input.rootDir.trim() === "") {
      throw new DashboardSourceError("INVALID_ROOT", "refused: source id and rootDir must be non-empty");
    }
    const resolved = resolve(input.rootDir);
    if (!existsSync(resolved)) {
      throw new DashboardSourceError("INVALID_ROOT", `refused: OmO root does not exist (${input.rootDir})`, {
        sourceId: input.id,
        path: input.rootDir,
      });
    }
    const stat = statSync(resolved);
    if (!stat.isDirectory()) {
      throw new DashboardSourceError("INVALID_ROOT", `refused: OmO root is not a directory (${input.rootDir})`, {
        sourceId: input.id,
        path: input.rootDir,
      });
    }
    const canonicalRoot = realpathNative(resolved);
    const entry: RegisteredSource = {
      id: input.id,
      rootDir: resolved,
      canonicalRoot,
      ...(input.label === undefined ? {} : { label: input.label }),
    };
    this.#sources.set(input.id, entry);
    if (persist) this.#persist();
    return entry;
  }

  registerOrReuse(input: { readonly preferredId: string; readonly rootDir: string; readonly label?: string }): RegisteredSource {
    if (input.preferredId.trim() === "" || input.rootDir.trim() === "") {
      throw new DashboardSourceError("INVALID_ROOT", "refused: source id and rootDir must be non-empty");
    }
    const resolved = resolve(input.rootDir);
    if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
      throw new DashboardSourceError("INVALID_ROOT", `refused: OmO root does not exist or is not a directory (${input.rootDir})`, {
        sourceId: input.preferredId,
        path: input.rootDir,
      });
    }
    const canonical = realpathNative(resolved);
    for (const existing of this.#sources.values()) {
      if (normalizeComparePath(existing.canonicalRoot) === normalizeComparePath(canonical)) return existing;
    }
    const existingPreferred = this.#sources.get(input.preferredId);
    const id =
      existingPreferred === undefined
        ? input.preferredId
        : `${input.preferredId}-${createHash("sha256").update(canonical).digest("hex").slice(0, 8)}`;
    return this.register({ id, rootDir: resolved, ...(input.label === undefined ? {} : { label: input.label }) });
  }

  unregister(sourceId: string): boolean {
    const removed = this.#sources.delete(sourceId);
    if (removed) this.#persist();
    return removed;
  }

  list(): readonly RegisteredSource[] {
    return [...this.#sources.values()];
  }

  get(sourceId: string): SourceLookupResult {
    const source = this.#sources.get(sourceId);
    if (source === undefined) {
      return { ok: false, refused: true, reason: "unregistered", code: "UNREGISTERED" };
    }
    return { ok: true, source };
  }

  requireSource(sourceId: string): RegisteredSource {
    const found = this.#sources.get(sourceId);
    if (found === undefined) {
      throw new DashboardSourceError("UNREGISTERED", `refused: unregistered OmO source root (${sourceId})`, {
        sourceId,
      });
    }
    return found;
  }

  resolveWithin(sourceId: string, relOrSubPath: string): CanonicalPathCheck {
    const source = this.requireSource(sourceId);
    return assertContainedTarget(source.canonicalRoot, relOrSubPath, sourceId);
  }

  readBytes(sourceId: string, relPath: string, maxBytes = DEFAULT_MAX_BYTES): Uint8Array {
    const { canonicalPath } = this.resolveWithin(sourceId, relPath);
    const stat = statSync(canonicalPath);
    if (!stat.isFile()) {
      throw new DashboardSourceError("INVALID_PATH", `refused: target is not a regular file (${relPath})`, {
        sourceId,
        path: relPath,
      });
    }
    const limit = Math.min(stat.size, maxBytes);
    const fd = openSync(canonicalPath, "r");
    try {
      const buffer = Buffer.allocUnsafe(limit);
      let offset = 0;
      while (offset < limit) {
        const read = readSync(fd, buffer, offset, limit - offset, offset);
        if (read === 0) break;
        offset += read;
      }
      return buffer.subarray(0, offset);
    } finally {
      closeSync(fd);
    }
  }

  readText(sourceId: string, relPath: string, maxBytes = DEFAULT_MAX_BYTES): string {
    return Buffer.from(this.readBytes(sourceId, relPath, maxBytes)).toString("utf8");
  }

  containsPath(candidatePath: string): boolean {
    const real = existingRealAncestor(candidatePath);
    for (const source of this.#sources.values()) {
      if (isContainedPath(source.canonicalRoot, real)) return true;
    }
    return false;
  }
}
