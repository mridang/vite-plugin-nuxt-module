export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  modules: ['@nuxtjs/supabase'],
  supabase: {
    url: 'http://127.0.0.1:54321',
    key: 'test-anon-key',
    redirect: false,
  },
});
