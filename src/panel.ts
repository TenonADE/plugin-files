// 一次打开的面板：回答网页的请求，关注已展开的目录和正在预览的文件。
import { watch, type FSWatcher } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";
import { currentProjectFile, failure, list, locate, openFile, stampOf, type Root } from "./files.ts";
import { find, index } from "./find.ts";
import type { ToPage, ToProcess } from "./messages.ts";
import { recall, remember } from "./places.ts";

/** Base64 加外壳后不超过 1 MiB 的帧上限。 */
const CHUNK = 512 * 1024;
const ENTRIES = 2000;
const SETTLE_MS = 120;
const INDEX_MS = 10_000;

const under = (parent: string, path: string) => parent === "" || path === parent || path.startsWith(parent + "/");
const parentOf = (path: string) => isAbsolute(path) || path.includes("/") ? dirname(path) : "";

export class Panel {
  private readonly root: Root;
  private readonly push: (message: ToPage) => Promise<unknown>;
  private readonly log: (message: string) => void;
  private readonly watchers = new Map<string, FSWatcher>();
  /** 已展开的目录和上次发出的内容，没有变化就不重发。 */
  private readonly listed = new Map<string, string>();
  private readonly indexes = new Map<boolean, { at: number; files: Promise<string[]> }>();
  private file?: { path: string; stamp?: string };
  private sending: Promise<unknown> = Promise.resolve();
  private readonly dirty = new Set<string>();
  private fileDirty = false;
  private timer?: NodeJS.Timeout;
  private closed = false;
  private state?: unknown;

  constructor(root: Root, push: (message: ToPage) => Promise<unknown>, log: (message: string) => void) {
    this.root = root;
    this.push = push;
    this.log = log;
  }

  async receive(message: ToProcess) {
    switch (message.type) {
      case "list": return this.list(message.path, true);
      case "collapse": return this.collapse(message.path);
      case "open": case "image": return this.read(message);
      case "remember":
        this.state = message.state;
        return;
      case "recall": return this.send({ type: "recalled", state: recall(this.root.cwd) });
      case "find": {
        const { id, query, all } = message;
        return this.send({ type: "found", id, ...await find(this.root.real, await this.index(all), query) });
      }
    }
  }

  close(reason: "closed" | "detached") {
    // 断开时桌面端自己留着状态，只有关闭标签才需要另存。
    if (reason === "closed" && this.state) remember(this.root.cwd, this.state);
    this.closed = true;
    clearTimeout(this.timer);
    for (const watcher of this.watchers.values()) watcher.close();
  }

  /** 逐条发送，等上一条被收下。排队的消息有上限，同时读很多图片时不能一起发。 */
  private send(message: ToPage) {
    const sent = this.sending.then(() => this.closed ? undefined : this.push(message));
    this.sending = sent.catch(() => {});
    return sent;
  }

  private index(all: boolean) {
    let cached = this.indexes.get(all);
    if (!cached || Date.now() - cached.at > INDEX_MS) {
      cached = { at: Date.now(), files: index(this.root.real, all) };
      this.indexes.set(all, cached);
    }
    return cached.files;
  }

  private async list(path: string, always: boolean) {
    if (always) this.listed.set(path, "");
    try {
      const { real } = await locate(this.root, path, false);
      // 先关注再读，读的过程中发生的变化不会漏掉。
      if (this.listed.has(path)) this.watch(path, real);
      const entries = await list(this.root, real);
      const content = JSON.stringify(entries);
      // 读的时候可能已经收起。
      if (!this.listed.has(path) || !always && this.listed.get(path) === content) return;
      this.listed.set(path, content);
      for (let at = 0; at === 0 || at < entries.length; at += ENTRIES) {
        await this.send({ type: "dir", path, entries: entries.slice(at, at + ENTRIES), first: at === 0, last: at + ENTRIES >= entries.length });
      }
    } catch (error) {
      if (!this.listed.delete(path)) return;
      this.unwatch(path);
      await this.send({ type: "dirFailed", path, reason: failure(error) });
    }
  }

  private collapse(path: string) {
    for (const key of this.listed.keys()) {
      if (!under(path, key)) continue;
      this.listed.delete(key);
      this.unwatch(key);
    }
  }

  private async read({ type, id, path: wanted }: Extract<ToProcess, { type: "open" | "image" }>) {
    let path = wanted;
    const preview = type === "open";
    const previous = this.file;
    try {
      const located = await locate(this.root, wanted);
      path = located.path;
      if (preview) {
        this.file = { path };
        await this.watchFile(located);
      }
      const { handle, kind, size, stamp } = await openFile(located.real);
      try {
        if (preview && this.file?.path === path) this.file.stamp = stamp;
        await this.send({ type: "file", id, path, kind, size });
        if (kind === "binary" || kind === "large") return;
        for (let offset = 0, last = false; !last;) {
          const { buffer, bytesRead } = await handle.read(Buffer.alloc(Math.min(CHUNK, size - offset)), 0, undefined, offset);
          offset += bytesRead;
          // 读的时候文件变短也要结束，随后会收到变化通知。
          last = offset >= size || bytesRead === 0;
          await this.send({ type: "chunk", id, data: buffer.toString("base64", 0, bytesRead), last });
        }
      } finally {
        await handle.close();
      }
    } catch (error) {
      const reason = failure(error);
      // 预览中的文件被删掉后继续关注，恢复时重新显示。
      if (preview && reason === "missing") this.file = { path };
      const currentPath = preview && reason === "outside" ? await currentProjectFile(this.root, wanted) : undefined;
      await this.send({ type: "fileFailed", id, path, reason, currentPath });
    } finally {
      if (preview && previous) this.unwatch(parentOf(previous.path));
    }
  }

  private async watchFile({ path, real }: { path: string; real: string }) {
    const parent = parentOf(path);
    // 其他工作树的文件已经核对过真实位置，目录本身不开放浏览。
    this.watch(parent, isAbsolute(path) ? dirname(real) : (await locate(this.root, parent, false)).real);
  }

  private watch(path: string, real: string) {
    if (this.closed || this.watchers.has(path)) return;
    try {
      const watcher = watch(real, (event, name) => this.changed(path, event, name));
      watcher.on("error", () => this.drop(path));
      this.watchers.set(path, watcher);
    } catch (error) {
      this.log("Could not watch a folder: " + (error as NodeJS.ErrnoException).code);
    }
  }

  private drop(path: string) {
    this.watchers.get(path)?.close();
    this.watchers.delete(path);
  }

  /** 不再有人需要时才停止关注。 */
  private unwatch(path: string) {
    if (!this.listed.has(path) && !(this.file && parentOf(this.file.path) === path)) this.drop(path);
  }

  private changed(directory: string, event: string, name: string | null) {
    if (name === null || name === ".gitignore") {
      for (const path of this.listed.keys()) this.dirty.add(path);
    } else if (event === "rename") {
      this.dirty.add(directory);
      const path = directory ? directory + "/" + name : name;
      // 目录被删掉重建后，旧的关注已经失效。
      for (const watched of this.watchers.keys()) {
        if (watched === "" || !under(path, watched)) continue;
        this.drop(watched);
        this.dirty.add(watched);
      }
    }
    if (this.file && (name === null || under(directory ? directory + "/" + name : name, this.file.path))) this.fileDirty = true;
    if (!this.dirty.size && !this.fileDirty) return;
    this.timer ??= setTimeout(() => void this.refresh(), SETTLE_MS);
  }

  private async refresh() {
    const paths = [...this.dirty].filter(path => this.listed.has(path));
    this.dirty.clear();
    const { file } = this;
    const check = this.fileDirty && file;
    this.fileDirty = false;
    try {
      await Promise.all(paths.map(path => this.list(path, false)));
      if (check) {
        const located = await locate(this.root, file.path).catch(() => undefined);
        const found = located && await stat(located.real).catch(() => undefined);
        if (found) await this.watchFile(located);
        if (this.file === file && file.stamp !== (found && stampOf(found))) await this.send({ type: "changed", path: file.path });
      }
    } catch (error) {
      if (!this.closed) this.log("Could not refresh: " + (error as Error).message);
    } finally {
      this.timer = undefined;
      if (!this.closed && (this.dirty.size || this.fileDirty)) this.timer = setTimeout(() => void this.refresh(), SETTLE_MS);
    }
  }
}
