// 本地 WebView 和沙箱 iframe 共用。网页不选择插件、会话或通道。
import type { PluginFileLink } from "@tenonade/protocol";
import type { JsonValue, PanelEnvironment, PanelFromPage, PanelToPage, TenonPanel } from "@tenonade/protocol/panel";
import type { ToPage, ToProcess } from "../messages.ts";
import type { TextKey } from "./text.ts";

const wording: Partial<Record<TextKey, [string, string]>> = {
  outsideDesc: ["请从当前目录选择文件，或确认工作树仍登记在这个项目中。", "Choose a file in this folder or check the project's worktree registration."],
  denied: ["没有读取权限，请在电脑上检查文件权限。", "Check the file's read permissions on the computer."],
  failed: ["读取失败，请返回文件列表重试。", "Couldn't read this file. Go back to the list and try again."],
  disconnected: ["无法读取，请检查连接后重试。", "Check your connection and try again."],
  directory: ["这是文件夹，请在文件列表里展开。", "Expand this folder in the file list."],
  special: ["这种文件请在电脑上查看。", "View this file type on the computer."],
  binary: ["二进制文件请在电脑上查看。", "View this binary file on the computer."],
  large: ["文件太大，请在电脑上查看。", "This file is too large. View it on the computer."],
  badImage: ["无法显示图片，请在电脑上检查文件。", "Can't display this image. Check it on the computer."],
};

type Init = { type: "init"; environment: PanelEnvironment; target?: PluginFileLink; state?: JsonValue };
type Incoming = PanelToPage | Init | { type: "back" };

declare global {
  interface Window {
    TenonPanel?: { postMessage(message: string): void };
    panelReceive(message: Incoming): void;
    mobileFiles?: { copy(text: string): Promise<void>; lineHeight: number; text(key: TextKey): string | undefined };
  }
}

function post(message: PanelFromPage | { type: "loaded" | "ready" | "close" | "failed" } | { type: "copy"; text: string; id: number }) {
  const data = JSON.stringify(message);
  if (window.TenonPanel) window.TenonPanel.postMessage(data);
  else window.parent.postMessage(data, "*");
}

let environment: PanelEnvironment;
let onEnvironment: Parameters<TenonPanel["onEnvironment"]>[0];
let onMessage: Parameters<TenonPanel["onMessage"]>[0];
let nextId = 0;
const waiting = new Map<number, PromiseWithResolvers<void>>();
// 电脑收到消息不代表已经读到数据。目录按路径、查找和文件按各自的编号等到最后一块。
const reads = new Map<string, number>();
function watch(key: string, done = false) {
  clearTimeout(reads.get(key));
  if (done) reads.delete(key);
  else reads.set(key, window.setTimeout(() => post({ type: "failed" }), 60_000));
}

function send(message: { type: "send"; payload: JsonValue } | { type: "copy"; text: string }) {
  const id = ++nextId;
  const pending = Promise.withResolvers<void>();
  waiting.set(id, pending);
  if (message.type === "send") {
    const request = message.payload as object as ToProcess;
    // 发送失败时列表还没有数据，交给宿主显示重试，不能一直停在读取中。
    if (request.type === "list" || request.type === "find") pending.promise.catch(() => post({ type: "failed" }));
    if (request.type === "open" || request.type === "image") pending.promise.catch(() => watch("file:" + request.id, true));
    switch (request.type) {
      case "list": watch("dir:" + request.path); break;
      case "collapse":
        for (const key of reads.keys()) {
          const dir = "dir:" + request.path;
          if (key === dir || key.startsWith(dir + "/")) watch(key, true);
        }
        break;
      case "open": case "image": watch("file:" + request.id); break;
      case "find": watch("find:" + request.id); break;
    }
  }
  post({ ...message, id });
  return pending.promise;
}

function apply(env: PanelEnvironment) {
  environment = env;
  const root = document.documentElement;
  root.lang = env.locale;
  root.style.colorScheme = env.appearance;
  for (const [key, value] of Object.entries(env.theme)) root.style.setProperty(key, value);
  const height = parseFloat(env.theme["--tn-type-code"]!) * Number(env.theme["--tn-type-code-line"]);
  window.mobileFiles!.lineHeight = height;
  root.style.setProperty("--file-line", height + "px");
  onEnvironment?.(env);
}

async function install({ environment: env, target, state }: Init) {
  if (window.tenonPanel) return;
  // 旧 WebKit 没有 Promise.withResolvers。
  Promise.withResolvers ??= function<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  window.mobileFiles = {
    copy: text => send({ type: "copy", text }),
    lineHeight: 0,
    text: key => wording[key]?.[environment.locale === "zh" ? 0 : 1],
  };
  apply(env);
  window.tenonPanel = {
    ready: Promise.resolve({ context: {}, state }),
    get environment() { return environment; },
    send: payload => send({ type: "send", payload }),
    onMessage(listener) { onMessage = listener; post({ type: "ready" }); },
    onEnvironment(listener) { onEnvironment = listener; },
    onOpen(listener) { if (target && !state) listener(target); },
    update(change) { post({ type: "update", change }); },
    open(link) {
      if (link.type === "artifactFile") post({ type: "open", link });
    },
  };
  // 面板初始化时就会请求根目录，先装好接收器再发 ready。
  await import("./panel.ts");
}

window.panelReceive = message => {
  switch (message.type) {
    case "init": return void install(message).catch(() => post({ type: "failed" }));
    case "environment": return apply(message.environment);
    case "back":
      if (document.body.dataset.view === "file" && !document.querySelector("nav")?.clientWidth) {
        document.querySelector<HTMLButtonElement>(".back")!.click();
      } else post({ type: "close" });
      break;
    case "sent": {
      const pending = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) pending?.reject();
      else pending?.resolve();
      break;
    }
    case "message": {
      const data = message.payload as object as ToPage;
      switch (data.type) {
        case "dir": case "dirFailed":
          if (data.type === "dirFailed" && data.path === "") return post({ type: "failed" });
          if (reads.has("dir:" + data.path)) watch("dir:" + data.path, data.type === "dirFailed" || data.last);
          break;
        case "found": watch("find:" + data.id, true); break;
        case "file": watch("file:" + data.id, data.kind === "large" || data.kind === "binary"); break;
        case "chunk": case "fileFailed": watch("file:" + data.id, data.type === "fileFailed" || data.last); break;
      }
      onMessage(message.payload);
      post({ type: "received" });
      break;
    }
  }
};
if (window.parent !== window) window.addEventListener("message", event => {
  if (event.source === window.parent && typeof event.data === "string") window.panelReceive(JSON.parse(event.data) as Incoming);
});
post({ type: "loaded" });
