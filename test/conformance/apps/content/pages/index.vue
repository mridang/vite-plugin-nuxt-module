<script setup lang="ts">
const { data } = await useAsyncData('hello', () =>
  queryCollection('content').path('/hello').first(),
);
</script>

<template>
  <ContentRenderer v-if="data" :value="data" />
</template>
