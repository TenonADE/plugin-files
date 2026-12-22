// 按文件名查找。
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { git } from "./files.ts";

/** 包含忽略内容或不是仓库时逐个目录读，最多收这么多。 */
const WALK_LIMIT = 200_000;
const RESULTS = 100;

async function walk(root: string) {
  const files: string[] = [];
  const directories = [""];
  for (let directory = directories.pop(); directory !== undefined && files.length < WALK_LIMIT; directory = directories.pop()) {
    // 没有权限或刚被删掉的目录跳过。链接不跟进，避免绕圈和离开任务目录。
    for (const entry of await readdir(join(root, directory), { withFileTypes: true }).catch(() => [])) {
      const path = directory ? directory + "/" + entry.name : entry.name;
      if (entry.isDirectory()) directories.push(path);
      else files.push(path);
    }
  }
  return files;
}

async function tracked(root: string): Promise<string[] | undefined> {
  const [index, others] = await Promise.all([
    git(root, ["ls-files", "-z", "--stage"]),
    git(root, ["ls-files", "-z", "--others", "--exclude-standard"]),
  ]);
  if (!index || !others) return;
  const nested: string[] = [];
  const files = new Set<string>();
  // 每行是“模式 摘要 序号\t路径”，160000 是子模块。
  for (const line of index) {
    const path = line.slice(line.indexOf("\t") + 1);
    if (line.startsWith("160000")) nested.push(path);
    else files.add(path);
  }
  // 未加入的嵌套仓库只给出以 / 结尾的目录。
  for (const path of others) {
    if (path.endsWith("/")) nested.push(path.slice(0, -1));
    else files.add(path);
  }
  for (const directory of nested) {
    for (const path of await tracked(join(root, directory)) ?? []) files.add(directory + "/" + path);
  }
  return [...files];
}

export const index = async (root: string, all: boolean) => (all ? undefined : await tracked(root)) ?? await walk(root);

function score(path: string, words: string[]) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  let total = 0;
  for (const word of words) {
    if (name === word) continue;
    if (name.startsWith(word)) total += 1;
    else if (name.includes(word)) total += 2;
    else if (path.includes(word)) total += 4;
    else return;
  }
  return total;
}

export async function find(root: string, files: string[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = files.flatMap(path => {
    const rank = score(path.toLowerCase(), words);
    return rank === undefined ? [] : [{ path, rank }];
  }).sort((a, b) => a.rank - b.rank || a.path.length - b.path.length || (a.path < b.path ? -1 : 1));
  const paths: string[] = [];
  let at = 0;
  // 索引里可能有工作目录已经删掉的文件。
  for (; at < matches.length && paths.length < RESULTS; at++) {
    const { path } = matches[at]!;
    if (await lstat(join(root, path)).catch(() => undefined)) paths.push(path);
  }
  return { paths, more: at < matches.length };
}
