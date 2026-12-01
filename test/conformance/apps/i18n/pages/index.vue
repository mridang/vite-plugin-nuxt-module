<script setup lang="ts">
const { locale, locales } = useI18n();
</script>

<template>
  <div>
    <h1>home {{ locale }}</h1>
    <p>{{ locales.length }}</p>
  </div>
</template>
