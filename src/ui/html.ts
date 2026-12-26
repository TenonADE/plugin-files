import { extension, IMAGE_TYPES } from "../messages.ts";
import { h } from "./dom.ts";
import { resolveLink } from "./markdown.ts";

const policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";

/** 在无浏览上下文的文档里准备静态副本。原文件不进入插件 DOM，也拿不到面板桥。 */
export function renderHtml(text: string, path: string, image: (target: string) => Promise<string>, signal: AbortSignal) {
  const frame = h("iframe", { class: "html-preview", title: path, sandbox: "", referrerpolicy: "no-referrer" });
  const doc = document.implementation.createHTMLDocument("");
  doc.documentElement.innerHTML = text;
  for (const node of doc.querySelectorAll("script,base,meta,link,iframe,frame,object,embed,template,source,animate,set")) node.remove();
  for (const node of doc.querySelectorAll("*")) {
    // attributes 随移除实时变化。
    for (let index = node.attributes.length - 1; index >= 0; index--) {
      const attr = node.attributes[index]!;
      if (attr.localName.startsWith("on") || ["srcset", "ping", "target", "action", "formaction", "autofocus"].includes(attr.localName) ||
          (attr.localName === "href" && !attr.value.startsWith("#"))) node.removeAttributeNode(attr);
    }
  }
  // srcdoc 的默认基准是外层插件地址，页内链接须明确留在预览中。
  for (const link of doc.querySelectorAll("a[href],area[href]")) {
    link.setAttribute("href", "about:srcdoc" + link.getAttribute("href"));
  }
  doc.head.prepend(h("meta", { "http-equiv": "Content-Security-Policy", content: policy }));
  const images = [...doc.images];
  const ready = images.map(async img => {
    const src = img.getAttribute("src")?.trim();
    if (!src || /^data:image\//i.test(src)) return;
    img.removeAttribute("src");
    const target = resolveLink(path, src);
    if (!target || !Object.hasOwn(IMAGE_TYPES, extension(target.path))) return;
    try { img.src = await image(target.path); } catch { /* 读不到的图片保留替代文字。 */ }
  });
  void Promise.all(ready).then(() => {
    if (signal.aborted) return;
    // 图集的按钮可用浏览器原生对话框放大，不执行文件附带的脚本。
    for (const img of images) {
      const button = img.parentElement;
      if (button?.localName !== "button" || !img.hasAttribute("src") || button.childElementCount !== 1) continue;
      const id = crypto.randomUUID();
      button.setAttribute("type", "button");
      button.setAttribute("commandfor", id);
      button.setAttribute("command", "show-modal");
      const close = h("button", { type: "button", commandfor: id, command: "close", style: "display:block;padding:0;border:0;background:none;cursor:zoom-out" },
        h("img", { src: img.getAttribute("src")!, alt: img.alt, style: "display:block;width:auto;height:auto;max-width:96vw;max-height:95vh;object-fit:contain" }));
      doc.body.append(h("dialog", { id, style: "padding:0;border:0;background:transparent;max-width:98vw;max-height:97vh" }, close));
    }
    frame.srcdoc = "<!doctype html>" + doc.documentElement.outerHTML;
  });
  return frame;
}
