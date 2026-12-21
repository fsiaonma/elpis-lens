import * as fs from 'fs';
import * as path from 'path';
import { redactText } from '../security/redact';
import { L, settings } from '../settings';

/**
 * 只读访问用户提供的本地源码目录。
 * 目录必须位于 LENS_ALLOWED_LOCAL_ROOTS 之内；不跟随指向目录之外的符号链接；
 * 不读取密钥类文件；返回内容先脱敏。
 */

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.nuxt', 'coverage', '.cache', 'vendor', '.idea', '.vscode']);
const TEXT_EXT = new Set(['.js', '.jsx', '.ts', '.tsx', '.vue', '.svelte', '.html', '.htm', '.css', '.scss', '.less', '.json', '.md', '.mjs', '.cjs', '.py', '.go', '.java', '.php', '.rb', '.yml', '.yaml']);
const SECRET_FILE = /(^\.env|\.pem$|\.key$|\.p12$|\.pfx$|id_rsa|id_ed25519|credentials|secrets?\.)/i;
const MAX_FILES = 4000;
const MAX_FILE_BYTES = 400 * 1024;

export class SourceAccessError extends Error {}

function realpathOrNull(target: string): string | null {
  try {
    return fs.realpathSync(target);
  } catch {
    return null;
  }
}

function inside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** 校验并返回源码根目录的真实路径。 */
export function resolveSourceRoot(sourcePath: string | undefined): string {
  if (!sourcePath) throw new SourceAccessError(L('这次体验没有提供本地源码路径', 'No local source path was provided for this session'));
  const roots = settings()
    .security.allowedLocalRoots.map((root) => realpathOrNull(path.resolve(root)))
    .filter((root): root is string => !!root);
  if (roots.length === 0) {
    throw new SourceAccessError(L('服务端没有配置 LENS_ALLOWED_LOCAL_ROOTS，不能读取本地源码', 'LENS_ALLOWED_LOCAL_ROOTS is not configured on the server; local source cannot be read'));
  }
  const real = realpathOrNull(path.resolve(sourcePath));
  if (!real || !fs.statSync(real).isDirectory()) throw new SourceAccessError(L('源码路径不存在或不是目录', 'The source path does not exist or is not a directory'));
  if (!roots.some((root) => inside(real, root))) {
    throw new SourceAccessError(L('源码路径不在允许的目录范围（LENS_ALLOWED_LOCAL_ROOTS）内', 'The source path is outside LENS_ALLOWED_LOCAL_ROOTS'));
  }
  return real;
}

function walk(root: string): string[] {
  const files: string[] = [];
  const stack = [root];
  while (stack.length && files.length < MAX_FILES) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) stack.push(full);
      } else if (entry.isFile() && TEXT_EXT.has(path.extname(entry.name).toLowerCase()) && !SECRET_FILE.test(entry.name)) {
        files.push(full);
        if (files.length >= MAX_FILES) break;
      }
    }
  }
  return files;
}

export interface SourceHit {
  file: string;
  line: number;
  text: string;
}

/** 在源码里按字面量搜索（不区分大小写）。 */
export function searchSource(root: string, query: string, maxHits = 30): { hits: SourceHit[]; filesScanned: number; truncated: boolean } {
  const needle = query.toLowerCase();
  const hits: SourceHit[] = [];
  const files = walk(root);
  let truncated = false;
  for (const file of files) {
    let content: string;
    try {
      if (fs.statSync(file).size > MAX_FILE_BYTES) continue;
      content = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    if (!content.toLowerCase().includes(needle)) continue;
    const lines = content.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      if (!lines[index]!.toLowerCase().includes(needle)) continue;
      if (hits.length >= maxHits) {
        truncated = true;
        break;
      }
      hits.push({ file: path.relative(root, file), line: index + 1, text: redactText(lines[index]!.trim().slice(0, 200)) });
    }
    if (truncated) break;
  }
  return { hits, filesScanned: files.length, truncated };
}

/** 读取源码文件的一段，带行号。 */
export function readSource(root: string, relativePath: string, startLine = 1, maxLines = 120): { file: string; from: number; to: number; total: number; content: string } {
  const target = realpathOrNull(path.resolve(root, relativePath));
  if (!target || !inside(target, root)) throw new SourceAccessError(L('文件不在源码目录内', 'The file is outside the source directory'));
  const name = path.basename(target);
  if (SECRET_FILE.test(name) || !TEXT_EXT.has(path.extname(name).toLowerCase())) {
    throw new SourceAccessError(L('不读取这类文件', 'This kind of file is not readable'));
  }
  const stat = fs.statSync(target);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new SourceAccessError(L('文件不存在或过大', 'The file does not exist or is too large'));
  const lines = fs.readFileSync(target, 'utf8').split('\n');
  const from = Math.max(1, Math.min(Math.floor(startLine) || 1, lines.length));
  const to = Math.min(lines.length, from + Math.max(1, Math.min(maxLines, 200)) - 1);
  const content = lines
    .slice(from - 1, to)
    .map((line, index) => `${from + index}| ${line.slice(0, 240)}`)
    .join('\n');
  return { file: path.relative(root, target), from, to, total: lines.length, content: redactText(content) };
}
