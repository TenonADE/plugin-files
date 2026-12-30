import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginLink } from "@tenonade/protocol/panel";
import { receiveFile } from "../src/ui/channel.ts";
import { Preview } from "../src/ui/preview.ts";

// 只模拟预览用到的 DOM 操作，点击和文件分块走面板实际的事件处理。
class ElementStub extends EventTarget {
  children: ElementStub[] = [];
  parentElement?: ElementStub;
  textContent = "";
  hidden = false;
  classList = new Set<string>();
  style = { setProperty() {} };
  setAttribute(name: string, value: string) {
    if (name === "class") this.classList = new Set(value.split(" "));
  }
  append(...children: (ElementStub | string)[]) {
    for (const child of children) {
      if (typeof child === "string") this.textContent += child;
      else {
        child.parentElement = this;
        this.children.push(child);
      }
    }
  }
  replaceChildren(...children: ElementStub[]) {
    this.children = [];
    this.append(...children);
  }
}

function setup(mobile: boolean) {
  const opened: PluginLink[] = [];
  const source = "<script>run()</script>";
  Object.assign(globalThis, {
    ResizeObserver: class { observe() {} },
    document: {
      createElement: () => new ElementStub(),
      createElementNS: () => new ElementStub(),
      implementation: { createHTMLDocument: () => ({
        documentElement: {}, querySelectorAll: () => [], head: { prepend() {} }, images: [],
      }) },
    },
    window: {
      mobileFiles: mobile ? { text: () => undefined } : undefined,
      tenonPanel: {
        environment: { locale: mobile ? "en" : "zh" },
        open: (link: PluginLink) => opened.push(link),
        async send({ id, path }: { id: number; path: string }) {
          receiveFile({ type: "file", id, path, kind: "text", size: source.length });
          receiveFile({ type: "chunk", id, data: btoa(source), last: true });
        },
      },
    },
  });
  const preview = new Preview({ back() {}, open() {}, changed() {} });
  const [header, , body] = (preview.element as unknown as ElementStub).children;
  const run = [...header!.children].find(child => child.textContent === (mobile ? "Run" : "运行"));
  assert.ok(run instanceof ElementStub);
  return { preview, opened, run, body: body!, header: header! };
}

test("桌面 HTML 保留静态预览，点击运行才打开当前文件，切换到普通文本后隐藏", async () => {
  const { preview, opened, run, body } = setup(false);
  await preview.open("index.html");
  assert.ok(body.children[0]!.classList.has("html-preview"));
  assert.equal(run.hidden, false);
  assert.deepEqual(opened, []);
  run.dispatchEvent(new Event("click"));
  assert.deepEqual(opened, [{ type: "artifactFile", path: "index.html" }]);
  await preview.open("index.html.txt");
  assert.equal(run.hidden, true);
});

test("手机 HTM 只显示源码，运行交给宿主", async () => {
  const { preview, opened, run, header, body } = setup(true);
  await preview.open("pages/demo.HTM");
  assert.equal([...header.children].find(child => child.classList.has("mode"))?.hidden, true);
  assert.ok(body.children[0]!.classList.has("code"));
  assert.equal(run.hidden, false);
  run.dispatchEvent(new Event("click"));
  assert.deepEqual(opened, [{ type: "artifactFile", path: "pages/demo.HTM" }]);
  assert.ok(body.children[0]!.classList.has("code"));
});
