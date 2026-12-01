<script setup lang="ts">
const md = '```ts\nconst a: number = 1\n```\n\n::alert\nhi\n::';
const { data } = await useAsyncData('ast', () =>
  parseMarkdown('# Title\n\nSome *text*'),
);
</script>

<template>
  <div>
    <MDC :value="md" />
    <pre>{{ JSON.stringify(data?.body?.children?.length) }}</pre>
  </div>
</template>
