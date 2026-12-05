import { createError, defineEventHandler, getQuery, readBody } from 'h3';
import { createPromoter } from '../../controller/admin';
import { verifyApiSignature } from '../../utils/apiSign';

export default defineEventHandler(async (event) => {
  const actorId = event.context.adminId;
  if (!Number.isSafeInteger(actorId) || actorId <= 0) {
    throw createError({ statusCode: 401, message: '需要有效的代理会话' });
  }
  const query = getQuery(event);
  for (const claimed of [query.admin_id, query.adminId]) {
    if (claimed !== undefined && claimed !== String(actorId)) {
      throw createError({ statusCode: 403, message: '操作者与登录账号不一致' });
    }
  }
  await verifyApiSignature(event, '/api/admin/create-promoter', 'POST', query, await readBody(event));
  return createPromoter(event);
});
