// 界面文字。
const zh = {
  tree: "文件列表", results: "查找结果", find: "按文件名查找", clear: "清除", showAll: "显示已忽略的文件", collapseAll: "全部收起",
  back: "返回文件列表", copyPath: "复制路径", copyContent: "复制内容", copied: "已复制", preview: "预览", source: "源码", run: "运行", refreshHtml: "文件已更新，刷新预览",
  loading: "正在读取…", searching: "正在查找…", noResults: "没有找到文件", moreResults: "只显示前 100 个，多输入几个字可以缩小范围",
  emptyFolder: "空文件夹", allHidden: "这里的文件都已忽略", pick: "选择一个文件查看内容", emptyFile: "空文件",
  binary: "无法预览这种文件", large: "文件太大，无法预览", badImage: "图片无法显示", size: "大小：",
  missing: "找不到这个文件", missingDesc: "它可能已被删除或移动。", outside: "这个文件不在当前对话的目录里", outsideDesc: "这里只能查看对话目录里的文件。",
  worktreeUnavailable: "无法打开工作树中的原文件", currentDiffers: "当前项目中的内容可能与原文件不同。", openCurrent: "查看当前项目版本",
  directory: "这是一个文件夹", special: "无法预览这种文件", denied: "没有读取权限", failed: "读取失败", unreadable: "无法读取这个文件夹",
  outsideLink: "链接指向对话目录以外，或目标已不存在", disconnected: "连接已断开",
};
const en: Record<keyof typeof zh, string> = {
  tree: "Files", results: "Results", find: "Find by file name", clear: "Clear", showAll: "Show ignored files", collapseAll: "Collapse all",
  back: "Back to files", copyPath: "Copy path", copyContent: "Copy contents", copied: "Copied", preview: "Preview", source: "Source", run: "Run", refreshHtml: "File updated. Refresh preview",
  loading: "Loading…", searching: "Searching…", noResults: "No files found", moreResults: "Showing the first 100. Type more to narrow it down",
  emptyFolder: "Empty folder", allHidden: "Everything here is ignored", pick: "Select a file to view it", emptyFile: "Empty file",
  binary: "This type of file can't be previewed", large: "This file is too large to preview", badImage: "This image can't be displayed", size: "Size: ",
  missing: "File not found", missingDesc: "It may have been deleted or moved.", outside: "This file is outside the chat's folder", outsideDesc: "Only files in the chat's folder can be viewed here.",
  worktreeUnavailable: "Can’t open the original worktree file", currentDiffers: "The current project version may differ from the original.", openCurrent: "View current project version",
  directory: "This is a folder", special: "This type of file can't be previewed", denied: "You don't have permission to read this", failed: "Couldn't read this file", unreadable: "Couldn't read this folder",
  outsideLink: "This link points outside the chat's folder, or its target is gone", disconnected: "Disconnected",
};
export type TextKey = keyof typeof zh;
export const t = (key: TextKey) => window.mobileFiles?.text(key) ?? (window.tenonPanel.environment.locale === "zh" ? zh : en)[key];

export function bytes(size: number) {
  if (size < 1024) return size + " B";
  const unit = size < 1024 ** 2 ? 1 : size < 1024 ** 3 ? 2 : 3;
  return (size / 1024 ** unit).toFixed(1) + " " + ["", "KB", "MB", "GB"][unit];
}
