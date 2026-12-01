export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  modules: ['@nuxt/content', 'nuxt-llms'],
  content: { experimental: { sqliteConnector: 'native' } },
  llms: {
    domain: 'https://example.test',
    title: 'Trial',
    description: 'Trial app',
  },
});
