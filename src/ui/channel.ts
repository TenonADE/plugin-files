// 与插件进程通信：发请求，把分段到达的文件拼好。
import type { Failure, ToPage, ToProcess } from "../messages.ts";

type FileMessage = Extract<ToPage, { type: "file" | "chunk" | "fileFailed" }>;

export interface Loaded {
  path: string;
  kind: "text" | "image" | "binary" | "large";
  size: number;
  data: Uint8Array<ArrayBuffer>[];
}

export class LoadError extends Error {
  readonly reason: Failure | "disconnected";
  readonly path: string;
  readonly currentPath?: string;
  constructor(reason: Failure | "disconnected", path: string, currentPath?: string) {
    super(reason);
    this.reason = reason;
    this.path = path;
    this.currentPath = currentPath;
  }
}

const loads = new Map<number, PromiseWithResolvers<Loaded> & { file?: Loaded }>();
let nextId = 0;

export const send = (message: ToProcess) => window.tenonPanel.send(message as object as Record<string, never>);

export function load(type: "open" | "image", path: string) {
  const id = ++nextId;
  const pending = Promise.withResolvers<Loaded>();
  loads.set(id, pending);
  send({ type, id, path }).catch(() => {
    loads.delete(id);
    pending.reject(new LoadError("disconnected", path));
  });
  return pending.promise;
}

export function receiveFile(message: FileMessage) {
  const pending = loads.get(message.id);
  if (!pending) return;
  if (message.type === "fileFailed") pending.reject(new LoadError(message.reason, message.path, message.currentPath));
  else if (message.type === "file") {
    const { path, kind, size } = message;
    pending.file = { path, kind, size, data: [] };
    if (kind === "text" || kind === "image") return;
    pending.resolve(pending.file);
  } else {
    pending.file!.data.push(Uint8Array.from(atob(message.data), char => char.charCodeAt(0)));
    if (!message.last) return;
    pending.resolve(pending.file!);
  }
  loads.delete(message.id);
}
