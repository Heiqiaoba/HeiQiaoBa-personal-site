/**
 * 只读体验账号初始化脚本：创建一个 role=viewer 的账号，供访客登录工作台浏览。
 *
 * 用法：pnpm create-viewer <email> <name> <password>
 *
 * 与 create-admin 同样直接写 user + account 两张表（Better Auth 的凭证存于
 * account.password，用 better-auth/crypto 的 hashPassword 生成，与登录校验兼容）。
 * 幂等：邮箱已存在时把它改成 viewer 并更新密码，不重复建号。
 */
import 'dotenv/config';
import { hashPassword } from 'better-auth/crypto';
import { eq } from 'drizzle-orm';
import { db } from './index.js';
import { accounts, users } from './schema.js';

function makeId() {
  return crypto.randomUUID();
}

async function main() {
  const [email, name, password] = process.argv.slice(2);
  if (!email || !name || !password) {
    console.error('用法: pnpm create-viewer <email> <name> <password>');
    process.exit(1);
  }
  if (password.length < 8) {
    console.error('密码长度至少 8 位');
    process.exit(1);
  }

  const hashed = await hashPassword(password);
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  let userId: string;
  const existingUser = existing[0];
  if (existingUser) {
    userId = existingUser.id;
    await db
      .update(users)
      .set({ name, role: 'viewer', banned: false, banReason: null, banExpires: null })
      .where(eq(users.id, userId));
    const cred = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.userId, userId))
      .limit(1);
    const existingCred = cred[0];
    if (existingCred) {
      await db
        .update(accounts)
        .set({ accountId: userId, password: hashed })
        .where(eq(accounts.id, existingCred.id));
    } else {
      await db.insert(accounts).values({
        id: makeId(),
        userId,
        accountId: userId,
        providerId: 'credential',
        password: hashed,
      });
    }
    console.log(`已更新只读账号: ${email} (role=viewer)`);
  } else {
    userId = makeId();
    const now = new Date();
    await db.insert(users).values({
      id: userId,
      name,
      email,
      emailVerified: true,
      role: 'viewer',
      banned: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(accounts).values({
      id: makeId(),
      userId,
      accountId: userId,
      providerId: 'credential',
      password: hashed,
    });
    console.log(`已创建只读账号: ${email} (role=viewer)`);
  }

  console.log(`VIEWER_USER_ID=${userId}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
