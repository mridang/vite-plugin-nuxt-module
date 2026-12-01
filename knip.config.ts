export default {
  entry: ['test/conformance/*.conformance.ts'],
  ignore: ['test/contract/fixtures/**', 'test/conformance/apps/**'],
  ignoreDependencies: [
    /^@semantic-release\//u,
    '@arethetypeswrong/cli',
    'vue-router',
    'vue-sfc-transformer',
  ],
};
