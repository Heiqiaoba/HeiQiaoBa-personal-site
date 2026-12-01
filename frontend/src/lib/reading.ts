/**
 * 阅读时间与字数统计：从 Markdown 正文估算，供列表卡片与详情页复用。
 * 中文按 400 字/分钟、英文按 200 词/分钟的折中值估算，最少 1 分钟。
 */
export function wordCount(content: string): number {
  // 去掉 Markdown 标记与空白后按字符计，中文场景更贴近实际字数
  return content.replace(/[#*`>\[\]()!~_|-]/g, '').replace(/\s/g, '').length;
}

export function readMinutes(content: string): number {
  return Math.max(1, Math.ceil(wordCount(content) / 400));
}
