// Markdown 渲染。结果先解析成不会运行的文档，再按名单重建，名单外的标签和属性都不会进入页面。
import { marked } from "marked";
import { h } from "./dom.ts";
import { highlight, language } from "./highlight.ts";

const KEEP = new Set(("p br hr h1 h2 h3 h4 h5 h6 ul ol li strong b em i del s code pre blockquote table thead tbody tr th td a img " +
  "details summary kbd sub sup div span input dl dt dd").split(" "));
/** 连同内容一起去掉。其他不认识的标签只留下内容。 */
const DROP = new Set("script style iframe object embed svg math template title noscript textarea select button form video audio".split(" "));

export interface Links {
  file(path: string, line?: number): void;
  url(url: string): void;
  image(path: string): Promise<string>;
}

/** 相对 from 所在的目录解析链接，返回相对任务目录的路径。 */
export function resolveLink(from: string, href: string) {
  const directory = from.split("/").slice(0, -1).map(encodeURIComponent).join("/");
  const base = "file:///" + (directory && directory + "/");
  try {
    const url = new URL(href, base);
    if (url.protocol !== "file:" || url.host) return;
    const line = /^#L(\d+)/.exec(url.hash)?.[1];
    return { path: decodeURIComponent(url.pathname.slice(1)), line: line ? Number(line) : undefined };
  } catch {
    return;
  }
}

export const slug = (text: string) => text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

export function renderMarkdown(text: string, path: string, links: Links, signal: AbortSignal): DocumentFragment {
  const source = text.replace(/^---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/, "```yaml\n$1\n```");
  const parsed = new DOMParser().parseFromString(marked.parse(source, { gfm: true, async: false }), "text/html");
  const headings = new Map<string, HTMLElement>();

  function image(from: Element) {
    const src = from.getAttribute("src") ?? "";
    const alt = from.getAttribute("alt") || src.slice(src.lastIndexOf("/") + 1);
    const target = resolveLink(path, src);
    const placeholder = h("span", { class: "no-image", title: src.slice(0, 200) }, alt);
    if (!target) return placeholder;
    const element = h("img", { alt });
    for (const name of ["width", "height"] as const) {
      const value = from.getAttribute(name);
      if (value && /^\d+$/.test(value)) element.setAttribute(name, value);
    }
    element.addEventListener("error", () => element.replaceWith(placeholder));
    links.image(target.path).then(url => { element.src = url; }, () => element.replaceWith(placeholder));
    return element;
  }

  function link(from: Element, element: HTMLElement) {
    const href = from.getAttribute("href");
    if (!href) return;
    let open: () => void;
    if (/^https?:/i.test(href)) {
      if (window.mobileFiles) return;
      open = () => links.url(href);
    }
    else if (href.startsWith("#")) open = () => {
      let name = href.slice(1);
      try { name = decodeURIComponent(name); } catch { /* 不是合法的编码，按原文找。 */ }
      headings.get(name)?.scrollIntoView();
    };
    else {
      const target = resolveLink(path, href);
      if (!target) return;
      open = () => links.file(target.path, target.line);
    }
    element.setAttribute("href", "#");
    element.title = href;
    element.addEventListener("click", event => {
      event.preventDefault();
      open();
    });
  }

  function copy(from: Node, to: Node) {
    for (const node of from.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) to.appendChild(document.createTextNode(node.textContent!));
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const element = node as Element;
      const tag = element.localName;
      if (DROP.has(tag)) continue;
      if (!KEEP.has(tag)) {
        copy(element, to);
        continue;
      }
      if (tag === "img") {
        to.appendChild(image(element));
        continue;
      }
      if (tag === "input") {
        // 只有任务列表会用到。
        to.appendChild(h("input", { type: "checkbox", disabled: "", ...(element.hasAttribute("checked") && { checked: "" }) }));
        continue;
      }
      const created = document.createElement(tag);
      const align = element.getAttribute("align");
      if (align === "center" || align === "right") created.style.textAlign = align;
      if (tag === "ol" && element.hasAttribute("start")) created.setAttribute("start", element.getAttribute("start")!);
      if (tag === "a") link(element, created);
      copy(element, created);
      if (/^h\d$/.test(tag)) {
        const base = slug(created.textContent);
        let name = base;
        for (let n = 1; headings.has(name); n++) name = `${base}-${n}`;
        headings.set(name, created);
      }
      if (tag === "pre") {
        const lang = language(/language-(\S+)/.exec(element.firstElementChild?.className ?? "")?.[1] ?? "");
        const code = created.querySelector("code");
        if (lang && code) void highlight([{ text: code.textContent.replace(/\n$/, ""), code }], lang, signal);
      }
      to.appendChild(tag === "table" ? h("div", { class: "table" }, created) : created);
    }
  }

  const result = document.createDocumentFragment();
  copy(parsed.body, result);
  return result;
}
