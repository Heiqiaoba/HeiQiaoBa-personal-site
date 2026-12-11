/**
 * 联系方式：邮箱分段保存、运行时拼接，避免明文全串出现在静态源码 / HTML，
 * 降低被垃圾邮件机器人抓取的风险。点击时打开 mailto。
 */
const MAIL_USER = 'a634086776';
const MAIL_DOMAIN = 'gmail';
const MAIL_TLD = 'com';

export function getEmail(): string {
  return `${MAIL_USER}@${MAIL_DOMAIN}.${MAIL_TLD}`;
}

export function openMail(): void {
  window.location.href = `mailto:${getEmail()}`;
}
