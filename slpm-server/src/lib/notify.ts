import { prisma } from './prisma.js';
import { emitToUser } from './ws.js';

/**
 * P1-4 通知系统（站内信）—— 发送助手。
 *
 * 通知由两条业务事件触发：
 *   1. 评论 @某人：TaskComment.mentions 已存了用户名，这里按姓名在工作区内解析为 userId。
 *   2. 任务指派变更：assigneeId 从 A 改为 B（或从无到有）时，给新负责人发通知。
 *
 * 所有发送函数均吞掉错误（.catch 仅记日志）：通知是"尽力而为"的增强，
 * 主流程（评论/编辑）已成功，绝不能因通知写库失败而 500。
 *
 * P1-6：通知创建后同步 emit WebSocket 事件（在线收，离线下次打开页面拉取）。
 */

// 不打扰自己：给自己评论、把任务指派给自己，都不发通知
const SELF_FILTER = (actorId: string, recipientId: string) => actorId !== recipientId;

/**
 * 评论提及：给被 @ 的成员发通知。
 *
 * @param taskId       任务 id（点击跳转目标）
 * @param workspaceId  工作区 id（限制成员解析范围）
 * @param actorId      评论作者
 * @param mentions     评论正文中解析出的 @姓名 数组
 * @param snippet      评论正文片段（作为通知 body 摘要）
 */
export async function notifyMentions(
  taskId: string,
  workspaceId: string,
  actorId: string,
  mentions: string[],
  snippet: string,
): Promise<void> {
  if (mentions.length === 0) return;

  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    select: { name: true },
  });

  // 工作区内按姓名匹配成员（mentions 是姓名，非 id）。
  // 用 link表 → user，拿到候选收件人。同名匹配多个时给每个人都发。
  const memberships = await prisma.workspaceMember.findMany({
    where: { workspaceId, user: { name: { in: mentions } } },
    select: { userId: true },
  });

  // 去重 + 排除作者自己
  const recipientIds = [...new Set(memberships.map((m) => m.userId))].filter((uid) =>
    SELF_FILTER(actorId, uid),
  );
  if (recipientIds.length === 0) return;

  // P4-2：按收件人通知偏好过滤（关闭 @提及 的成员不打扰）
  const enabledIds = await filterBySetting(recipientIds, 'notifyMention');
  if (enabledIds.length === 0) return;

  const title = `${actor?.name ?? '有人'} 在任务中提到了你`;
  await prisma.notification
    .createMany({
      data: enabledIds.map((userId) => ({
        userId,
        workspaceId,
        type: 'mention',
        title,
        body: snippet.slice(0, 200),
        taskId,
      })),
    })
    .catch((e) => console.error('[notifyMentions] 写通知失败:', e));

  // P1-6：WS 实时推送（online 收，offline 下次页面拉取）
  for (const userId of enabledIds) {
    emitToUser(userId, 'notification', { type: 'mention', taskId, snippet: snippet.slice(0, 200) });
  }
}

/**
 * 任务指派变更：当 assigneeId 变化（含从无到有）时，给新负责人发通知。
 * 不打扰自己（指派给自己不发）、也不在"无→无"时误发。
 *
 * @param taskId
 * @param workspaceId
 * @param actorId     操作者（改指派的人）
 * @param oldAssignee 原负责人 id（null 表示原本无人）
 * @param newAssignee 新负责人 id（null 表示已取消指派，不发通知）
 */
export async function notifyAssignment(
  taskId: string,
  workspaceId: string,
  actorId: string,
  oldAssignee: string | null,
  newAssignee: string | null,
): Promise<void> {
  if (!newAssignee) return; // 取消指派不打扰
  if (oldAssignee === newAssignee) return; // 没变化

  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    select: { name: true },
  });

  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { title: true, number: true },
  });

  if (!SELF_FILTER(actorId, newAssignee)) return;

  // P4-2：收件人关闭了「任务指派」通知则跳过
  const enabled = await filterBySetting([newAssignee], 'notifyAssign');
  if (enabled.length === 0) return;

  // R1.3：通知里统一展示业务编号 T-xxxx（可读标识，替代 cuid）
  const taskLabel = task?.number ? `[T-${task.number}] ${task.title}` : task?.title ?? '';

  await prisma.notification
    .create({
      data: {
        userId: newAssignee,
        workspaceId,
        type: 'assign',
        title: `${actor?.name ?? '有人'} 把任务指派给了你`,
        body: taskLabel,
        taskId,
      },
    })
    .catch((e) => console.error('[notifyAssignment] 写通知失败:', e));

  // P1-6：WS 实时推送
  emitToUser(newAssignee, 'notification', { type: 'assign', taskId, title: taskLabel });
}

/**
 * R2.0：关注动态 —— 给任务的所有关注者发通知（状态变更/评论等）。
 *
 * 与 mention/assign 的差异：收件人是「主动订阅者」，通过 TaskWatcher 反查；
 * excludeUserIds 用于去重 —— 已经由更具体的通道通知过的人（如被 @ 者、新负责人）不再重复打扰。
 *
 * @param taskId
 * @param workspaceId
 * @param actorId        操作者（不给其本人发）
 * @param title          通知标题（如「张三 更新了任务」）
 * @param body           正文摘要（如变更详情 / 评论片段）
 * @param excludeUserIds 额外排除的收件人（已被其他通道通知）
 */
export async function notifyWatchers(
  taskId: string,
  workspaceId: string,
  actorId: string,
  title: string,
  body?: string,
  excludeUserIds: string[] = [],
): Promise<void> {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { number: true, title: true },
  });
  if (!task) return;

  const watchers = await prisma.taskWatcher.findMany({
    where: { taskId },
    select: { userId: true },
  });

  const excluded = new Set([actorId, ...excludeUserIds]);
  const recipientIds = watchers.map((w) => w.userId).filter((uid) => !excluded.has(uid));
  if (recipientIds.length === 0) return;

  // R2.0：按收件人「关注动态」偏好过滤
  const enabledIds = await filterBySetting(recipientIds, 'notifyWatch');
  if (enabledIds.length === 0) return;

  // 通知正文统一带业务编号（R1.3 惯例）
  const taskLabel = task.number ? `[T-${task.number}] ${task.title}` : task.title;
  const fullTitle = `${title} · ${taskLabel}`;

  await prisma.notification
    .createMany({
      data: enabledIds.map((userId) => ({
        userId,
        workspaceId,
        type: 'watch',
        title: fullTitle,
        body: body?.slice(0, 200),
        taskId,
      })),
    })
    .catch((e) => console.error('[notifyWatchers] 写通知失败:', e));

  for (const userId of enabledIds) {
    emitToUser(userId, 'notification', { type: 'watch', taskId, title: fullTitle });
  }
}

/**
 * R2.2：项目阶段流转 —— 通知工作区全体现存成员（操作者除外）。
 * 「关闭」态额外提示只读归档。
 */
export async function notifyWorkspaceStageChanged(
  workspaceId: string,
  workspaceName: string,
  fromStage: string,
  toStage: string,
  actorId: string,
): Promise<void> {
  const memberships = await prisma.workspaceMember.findMany({
    where: { workspaceId },
    select: { userId: true },
  });
  const recipientIds = memberships.map((m) => m.userId).filter((uid) => uid !== actorId);
  if (recipientIds.length === 0) return;

  const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { name: true } });
  const title = `${actor?.name ?? '有人'} 将项目「${workspaceName}」阶段推进为「${toStage}」`;
  const body =
    toStage === '关闭'
      ? `阶段：${fromStage} → ${toStage}。项目进入只读归档，如需恢复请联系管理员先流转阶段。`
      : `阶段：${fromStage} → ${toStage}`;

  await prisma.notification
    .createMany({
      data: recipientIds.map((userId) => ({
        userId,
        workspaceId,
        type: 'system',
        title,
        body,
      })),
    })
    .catch((e) => console.error('[notifyWorkspaceStageChanged] 写通知失败:', e));

  for (const userId of recipientIds) {
    emitToUser(userId, 'notification', { type: 'system', title });
  }
}

/**
 * P4-2：按收件人的 UserSettings 过滤通知类型。
 * 记录缺失视为开启（默认值），静默失败不影响主流程。
 */
async function filterBySetting(
  userIds: string[],
  field: 'notifyMention' | 'notifyAssign' | 'notifyDeadline' | 'notifyWatch',
): Promise<string[]> {
  try {
    const settings = await prisma.userSettings.findMany({
      where: { userId: { in: userIds } },
      select: { userId: true, notifyMention: true, notifyAssign: true, notifyDeadline: true, notifyWatch: true },
    });
    const disabled = new Set(settings.filter((s) => s[field] === false).map((s) => s.userId));
    return userIds.filter((uid) => !disabled.has(uid));
  } catch (e) {
    console.error('[filterBySetting] 查询失败，按全部开启处理:', e);
    return userIds;
  }
}
