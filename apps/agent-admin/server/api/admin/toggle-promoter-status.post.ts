import { defineEventHandler, getQuery, getRequestURL, readBody } from 'h3';
import { togglePromoterStatus } from '../../controller/admin';
import { verifyApiSignature } from '../../utils/apiSign';

export default defineEventHandler(async (event) => {
  await verifyApiSignature(event, getRequestURL(event).pathname, 'POST', getQuery(event), await readBody(event));
  return togglePromoterStatus(event);
});
