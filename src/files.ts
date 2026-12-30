// 读目录和文件。所有路径先解析真实位置，目录树限于任务目录，文件还可来自同仓库的工作树。
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { open, readdir, realpath, stat, type FileHandle } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { extension, IMAGE_TYPES, isHtml, type Entry, type Failure } from "./messages.ts";

const HTML_LIMIT = 8 * 1024 * 1024;
const TEXT_LIMIT = 2 * 1024 * 1024;
const IMAGE_LIMIT = 20 * 1024 * 1024;

export class FileError extends Error {
  readonly reason: Failure;
  constructor(reason: Failure) {
    super(reason);
    this.reason = reason;
  }
}

export function failure(error: unknown): Failure {
  if (error instanceof FileError) return error.reason;
  switch ((error as NodeJS.ErrnoException).code) {
    case "ENOENT": case "ENOTDIR": return "missing";
    case "EACCES": case "EPERM": return "denied";
    default: return "failed";
  }
}

export function inside(root: string, path: string) {
  const rest = relative(root, path);
  return rest !== ".." && !rest.startsWith(".." + sep) && !isAbsolute(rest);
}

export interface Root {
  /** 宿主给的目录，可能经过链接。 */
  cwd: string;
  real: string;
}

async function worktrees(directory: string) {
  const fields = await git(directory, ["worktree", "list", "--porcelain", "-z"]);
  // 裸仓库也在清单里，但它不是工作树。
  return fields?.filter((field, at) => field.startsWith("worktree ") && fields[at + 1] !== "bare").map(field => resolve(field.slice(9))) ?? [];
}

/** 目标仓库只提供线索。回到项目里的仓库核对双方的登记，不能信任目标自己写的 .git。 */
async function registered(root: string, wanted: string, real: string) {
  const candidates = await worktrees(dirname(real));
  const tree = candidates.find(path => inside(path, wanted) && inside(path, real));
  if (!tree) return false;
  for (const repo of candidates) {
    if (!inside(root, repo) || await realpath(repo).catch(() => undefined) !== repo) continue;
    const trees = await worktrees(repo);
    if (trees.includes(repo) && trees.includes(tree)) return true;
  }
  return false;
}

/** 任务目录内返回用 / 分隔的相对路径，其他工作树保留绝对路径，刷新时重新校验。 */
export async function locate({ cwd, real: root }: Root, path: string, allowWorktree = true) {
  const wanted = resolve(root, isAbsolute(path) && inside(cwd, path) ? relative(cwd, path) : path);
  const literal = inside(root, wanted);
  const real = await realpath(wanted).catch(error => {
    // 目录外的路径不透露是否存在。
    throw literal ? error : new FileError("outside");
  });
  if (inside(root, real)) return { real, path: relative(root, literal ? wanted : real).replaceAll(sep, "/") };
  if (allowWorktree && !literal && isAbsolute(path) && await registered(root, wanted, real)) return { real, path: wanted };
  throw new FileError("outside");
}

/** 和对话里的路径缩写一致，只把 <项目>-tasks/<任务>/ 后面的部分作为候选。
 * 这里只检查当前项目中有没有这个文件，不能凭目录名授权读取原工作树。 */
export async function currentProjectFile(root: Root, path: string) {
  if (!isAbsolute(path) || path.split(/[\\/]/).some(part => part === "." || part === "..")) return;
  const tasks = [root.cwd, root.real].map(dir => resolve(dir) + "-tasks").find(dir => inside(dir, path));
  if (!tasks) return;
  const [, ...parts] = relative(tasks, path).split(sep);
  const candidate = parts.join("/");
  if (!candidate || candidate.startsWith("~") || /[:\\\0]/.test(candidate)) return;
  try {
    const local = await locate(root, candidate, false);
    if ((await stat(local.real)).isFile()) return local.path;
  } catch {
    // 没有可确认的项目内文件，只显示原来的错误。
  }
}

/** 运行 git 并返回以 NUL 分隔的结果。不是仓库或没装 git 时返回 undefined。 */
export function git(cwd: string, args: string[], input?: string) {
  return new Promise<string[] | undefined>(done => {
    // 仓库自己的配置可以让 fsmonitor 运行任意程序，只浏览文件时不能触发。
    const child = spawn("git", ["-c", "core.fsmonitor=false", ...args], {
      cwd, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    });
    const output: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
    // git 提前退出时管道会断，结果以退出码为准。
    child.stdin.on("error", () => {});
    child.once("error", () => done(undefined));
    // check-ignore 没有匹配时退出码是 1。
    child.once("close", code => done(code === 0 || code === 1 ? Buffer.concat(output).toString().split("\0").filter(Boolean) : undefined));
    child.stdin.end(input);
  });
}

const order = new Intl.Collator("en", { numeric: true });

export async function list(root: Root, directory: string): Promise<Entry[]> {
  const dirents = await readdir(directory, { withFileTypes: true });
  // 在目录自己的位置运行，嵌套的仓库按各自的规则处理。加 ./ 是因为冒号开头的名字会被 git 当成特殊语法。
  const matched = await git(directory, ["check-ignore", "-z", "--stdin"], dirents.map(({ name }) => `./${name}\0`).join(""));
  const ignored = new Set(matched?.map(name => name.slice(2)));
  ignored.add(".git");
  const entries = await Promise.all(dirents.map(async (dirent): Promise<Entry> => {
    const { name } = dirent;
    const link = dirent.isSymbolicLink();
    let target: { isDirectory(): boolean; isFile(): boolean } | undefined = dirent;
    if (link) {
      const real = await realpath(join(directory, name)).catch(() => undefined);
      target = real && inside(root.real, real) ? await stat(real).catch(() => undefined) : undefined;
    }
    return {
      name,
      kind: !target ? "outside" : target.isDirectory() ? "dir" : target.isFile() ? "file" : "other",
      ...(link && { link }), ...(ignored.has(name) && { ignored: true }),
    };
  }));
  return entries.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || order.compare(a.name, b.name));
}

export interface Opened {
  handle: FileHandle;
  kind: "text" | "image" | "binary" | "large";
  size: number;
  stamp: string;
}

export const stampOf = ({ ino, size, mtimeMs }: { ino: number; size: number; mtimeMs: number }) => `${ino} ${size} ${mtimeMs}`;

/** 打开文件并判断怎么预览。用完要关闭 handle。 */
export async function openFile(real: string): Promise<Opened> {
  // 打开管道会一直等待，O_NONBLOCK 让它立即返回，再由类型检查拒绝。
  const handle = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (info.isDirectory()) throw new FileError("directory");
    if (!info.isFile()) throw new FileError("special");
    const { size } = info;
    const image = extension(real) in IMAGE_TYPES;
    let kind: Opened["kind"] = image ? "image" : "text";
    if (!image) {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(8192), 0, 8192, 0);
      if (buffer.subarray(0, bytesRead).includes(0)) kind = "binary";
    }
    const limit = image ? IMAGE_LIMIT : isHtml(real) ? HTML_LIMIT : TEXT_LIMIT;
    if (kind !== "binary" && size > limit) kind = "large";
    return { handle, kind, size, stamp: stampOf(info) };
  } catch (error) {
    await handle.close();
    throw error;
  }
}
