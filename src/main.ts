// 插件进程入口：stdio JSON-RPC。
import { realpath } from "node:fs/promises";
import { createInterface } from "node:readline";
import type { HostPanelMessage, PanelOpen, PluginRpcId, PluginRpcMessage } from "@tenonade/protocol/plugin-rpc";
import type { ToProcess } from "./messages.ts";
import { Panel } from "./panel.ts";

const write = (message: PluginRpcMessage) => process.stdout.write(JSON.stringify(message) + "\n");
const log = (message: string) => write({ jsonrpc: "2.0", method: "log", params: { level: "warn", message } });

const waiting = new Map<PluginRpcId, PromiseWithResolvers<void>>();
let nextId = 0;

function push(streamId: string, payload: HostPanelMessage["params"]["payload"]) {
  const id = ++nextId;
  const reply = Promise.withResolvers<void>();
  waiting.set(id, reply);
  write({ jsonrpc: "2.0", id, method: "host.panelMessage", params: { streamId, payload } });
  return reply.promise;
}

const panels = new Map<string, Panel>();

async function open({ streamId, context }: PanelOpen["params"]) {
  const { cwd } = context;
  // 清单要求 project，宿主会先拒绝没有目录的任务。
  const real = await realpath(cwd!);
  panels.set(streamId, new Panel({ cwd: cwd!, real }, message => push(streamId, message as object as Record<string, never>), log));
}

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line) as PluginRpcMessage;
  if (!("method" in message)) {
    const reply = waiting.get(message.id!);
    waiting.delete(message.id!);
    if ("error" in message) reply?.reject(new Error(message.error.message));
    else reply?.resolve();
    continue;
  }
  switch (message.method) {
    case "initialize": case "shutdown":
      write({ jsonrpc: "2.0", id: message.id, result: null });
      break;
    case "panel.open":
      open(message.params).then(
        () => write({ jsonrpc: "2.0", id: message.id, result: null }),
        (error: Error) => write({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: error.message } }),
      );
      break;
    case "panel.message": {
      const { streamId, payload } = message.params;
      // 面板关闭后发送会失败，不用处理。
      panels.get(streamId)?.receive(payload as object as ToProcess).catch((error: Error) => {
        if (panels.has(streamId)) log(error.message);
      });
      break;
    }
    case "panel.close":
      panels.get(message.params.streamId)?.close(message.params.reason);
      panels.delete(message.params.streamId);
      break;
    default:
      if ("id" in message) write({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Unknown method" } });
  }
}

// 宿主断开后，文件关注仍会让进程活着。
process.exit();
