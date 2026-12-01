export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  modules: ['@nuxtjs/html-validator'],
  nitro: { prerender: { routes: ['/'] } },
  htmlValidator: { failOnError: false },
});
