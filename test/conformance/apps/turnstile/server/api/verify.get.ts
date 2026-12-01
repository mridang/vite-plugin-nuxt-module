export default defineEventHandler(async () => {
  const res = await verifyTurnstileToken('XXXX.DUMMY.TOKEN.XXXX');
  return { success: res.success };
});
