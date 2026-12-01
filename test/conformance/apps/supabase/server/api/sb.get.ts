import { serverSupabaseClient, serverSupabaseUser } from '#supabase/server';

export default defineEventHandler(async (event) => {
  const client = await serverSupabaseClient(event);
  const user = await serverSupabaseUser(event).catch(
    (e: Error) => `err:${e.message}`,
  );
  return { client: typeof client.from, user };
});
