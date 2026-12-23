// 只用于测试。列表项带文件链接，点击后和对话里的文件走同一个入口。
import { createInterface } from "node:readline";

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  const link = (title, path, line) => ({ id: title, title, link: { type: "file", path, line } });
  const result = method !== "view.get" ? null : { content: { type: "list", items: [
    link("line", params.context.cwd + "/src/deep/long.ts", 2500), link("readme", "README.md", 80), link("outside", "/etc/hosts"), link("gone", "nothing.ts"),
  ] } };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}
