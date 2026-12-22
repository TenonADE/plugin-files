// 用户关闭标签后，桌面端不再保存面板状态。这里按任务目录记住最后的样子，重新打开时还原。
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

/** 进程的当前目录就是插件的数据目录。 */
const FILE = "places.json";
/** 只留最近用过的这么多个目录。 */
const LIMIT = 50;

const read = (): Record<string, unknown> => existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};

export const recall = (cwd: string) => read()[cwd] ?? null;

export function remember(cwd: string, state: unknown) {
  const { [cwd]: _, ...others } = read();
  writeFileSync(FILE + ".tmp", JSON.stringify(Object.fromEntries([...Object.entries(others), [cwd, state]].slice(-LIMIT))), { mode: 0o600 });
  renameSync(FILE + ".tmp", FILE);
}
