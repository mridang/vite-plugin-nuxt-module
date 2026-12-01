export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  modules: ['@nuxtjs/mdc'],
  mdc: { highlight: { server: true, langs: ['ts'] } },
});
