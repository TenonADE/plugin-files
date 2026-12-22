// 文件树的数据：哪些目录展开了，各自有什么。
import type { Entry, ToPage } from "../messages.ts";
import { send } from "./channel.ts";
import type { Row } from "./list.ts";
import type { TextKey } from "./text.ts";

export interface TreeRow extends Row {
  depth: number;
  entry?: Entry;
  open?: boolean;
  note?: TextKey;
}

const under = (parent: string, path: string) => path === parent || path.startsWith(parent + "/");

export class Tree {
  /** 按展开的先后排列。 */
  expanded = new Set<string>();
  all = false;
  private readonly children = new Map<string, Entry[]>();
  private readonly incoming = new Map<string, Entry[]>();
  private readonly failed = new Set<string>();
  private readonly loading = new Set<string>();

  /** 展开的目录都读完了。 */
  get settled() { return this.loading.size === 0; }

  /** 当前要显示的行。展开了但还没内容的目录同时发出读取请求。 */
  rows() {
    const rows: TreeRow[] = [];
    const add = (path: string, depth: number) => {
      const entries = this.children.get(path);
      const note = (text: TextKey) => rows.push({ key: path + "/", depth, note: text });
      if (!entries) {
        if (this.failed.has(path)) return void note("unreadable");
        this.request(path);
        return void note("loading");
      }
      const visible = this.all ? entries : entries.filter(entry => !entry.ignored);
      if (!visible.length) note(entries.length ? "allHidden" : "emptyFolder");
      for (const entry of visible) {
        const key = path ? path + "/" + entry.name : entry.name;
        const open = entry.kind === "dir" ? this.expanded.has(key) : undefined;
        rows.push({ key, depth, entry, open });
        if (open) add(key, depth + 1);
      }
    };
    add("", 0);
    return rows;
  }

  private request(path: string) {
    if (this.loading.has(path)) return;
    this.loading.add(path);
    send({ type: "list", path }).catch(() => {
      this.loading.delete(path);
      this.failed.add(path);
    });
  }

  /** 返回内容是否有变化。 */
  receive(message: Extract<ToPage, { type: "dir" | "dirFailed" }>) {
    const { path } = message;
    // 已经收起。
    if (path && !this.expanded.has(path)) {
      this.loading.delete(path);
      return false;
    }
    if (message.type === "dirFailed") {
      this.loading.delete(path);
      this.children.delete(path);
      this.failed.add(path);
      return true;
    }
    const entries = message.first ? [] : this.incoming.get(path) ?? [];
    for (const entry of message.entries) entries.push(entry);
    this.incoming.set(path, entries);
    if (!message.last) return false;
    this.incoming.delete(path);
    this.loading.delete(path);
    this.children.set(path, entries);
    // 上级有变化，之前读不到的下级可以再试。
    for (const failed of this.failed) if (path === "" || under(path, failed)) this.failed.delete(failed);
    return true;
  }

  toggle(path: string) {
    if (!this.expanded.delete(path)) this.expanded.add(path);
    else this.forget(path);
  }

  /** 展开一个文件的所有上级目录。 */
  expandTo(path: string) {
    for (let at = path.indexOf("/"); at > 0; at = path.indexOf("/", at + 1)) this.expanded.add(path.slice(0, at));
  }

  collapseAll() {
    for (const path of this.expanded) this.forget(path);
    this.expanded.clear();
  }

  private forget(path: string) {
    void send({ type: "collapse", path }).catch(() => {});
    for (const known of [this.children, this.failed, this.loading, this.incoming]) {
      for (const key of known.keys()) if (under(path, key)) known.delete(key);
    }
  }
}
