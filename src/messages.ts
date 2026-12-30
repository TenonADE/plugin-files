// 网页和插件进程之间的消息。路径都相对任务目录，用 / 分隔，根目录是空字符串。

export interface Entry {
  name: string;
  /** outside 是指向目录外或已失效的链接，other 是管道、套接字等，都不能打开。 */
  kind: "dir" | "file" | "outside" | "other";
  link?: true;
  /** .git 或被 .gitignore 忽略。 */
  ignored?: true;
}

export type Failure = "missing" | "outside" | "directory" | "special" | "denied" | "failed";

export type ToProcess =
  | { type: "list"; path: string }
  /** 收起后不再关注这个目录和它下面的变化。 */
  | { type: "collapse"; path: string }
  /** 打开预览，之后这个文件变化时会收到 changed。 */
  | { type: "open"; id: number; path: string }
  /** Markdown 里引用的图片。 */
  | { type: "image"; id: number; path: string }
  | { type: "find"; id: number; query: string; all: boolean }
  /** 网页当前的样子，关闭标签时保存。 */
  | { type: "remember"; state: unknown }
  | { type: "recall" };

export type ToPage =
  /** 大目录分几条发，first 和 last 标出头尾。 */
  | { type: "dir"; path: string; entries: Entry[]; first: boolean; last: boolean }
  | { type: "dirFailed"; path: string; reason: Failure }
  | { type: "file"; id: number; path: string; kind: "text" | "image" | "binary" | "large"; size: number }
  /** 内容是 Base64。 */
  | { type: "chunk"; id: number; data: string; last: boolean }
  | { type: "fileFailed"; id: number; path: string; reason: Failure; currentPath?: string }
  | { type: "changed"; path: string }
  | { type: "found"; id: number; paths: string[]; more: boolean }
  | { type: "recalled"; state: unknown };

export const IMAGE_TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  avif: "image/avif", bmp: "image/bmp", ico: "image/x-icon", svg: "image/svg+xml",
};

export const isHtml = (path: string) => /\.html?$/i.test(path);
export const extension = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
