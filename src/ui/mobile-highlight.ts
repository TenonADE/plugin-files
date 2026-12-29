// 只装一次核心和常用语法。没有语法包的文件仍按行显示和定位。
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import dart from "highlight.js/lib/languages/dart";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { extension } from "../messages.ts";
import type { Block } from "./highlight.ts";

const languages = { bash, css, dart, diff, go, java, json, kotlin, markdown, python, rust, swift, typescript, xml, yaml };
for (const [name, grammar] of Object.entries(languages)) hljs.registerLanguage(name, grammar);
hljs.registerAliases(["js", "javascript", "jsx", "mjs", "cjs", "mts", "cts"], { languageName: "typescript" });
hljs.registerAliases(["svg"], { languageName: "xml" });

export const language = (name: string) => hljs.getLanguage(name) ? name : undefined;
export const languageOf = (path: string) => language(extension(path));

export async function highlight(blocks: Block[], lang: string, signal: AbortSignal) {
  let started = performance.now();
  for (const { code, text } of blocks) {
    if (performance.now() - started > 12) {
      await new Promise(next => setTimeout(next));
      started = performance.now();
    }
    if (signal.aborted) return;
    if (code.childElementCount || text.length > 512 * 1024 || text.split("\n").some(line => line.length > 2000)) continue;
    // highlight.js 先转义源码，再用 span 标注 token。只复制文本和语法类别。
    const tokens = document.createElement("template");
    tokens.innerHTML = hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
    code.replaceChildren(tokens.content);
  }
}
