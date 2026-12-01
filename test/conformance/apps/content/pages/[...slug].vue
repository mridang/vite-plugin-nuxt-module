<script setup lang="ts">
const route = useRoute();
const { data } = await useAsyncData(route.path, () =>
  queryCollection('content').path(route.path).first(),
);
</script>

<template>
  <ContentRenderer v-if="data" :value="data" />
  <p v-else>missing</p>
</template>
