export default {
  entry: ['test/conformance/*.conformance.ts'],
  ignore: ['test/contract/fixtures/**', 'test/conformance/apps/**'],
  ignoreDependencies: [
    /^@semantic-release\//u,
    '@arethetypeswrong/cli',
    // Its `nuxt-module-build prepare` is what test/cli.test.ts compares the command with.
    '@nuxt/module-builder',
    'vue-router',
    'vue-sfc-transformer',
  ],
};
