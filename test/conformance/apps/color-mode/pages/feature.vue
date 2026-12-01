<script setup lang="ts">
const colorMode = useColorMode();
</script>

<template>
  <div>
    <h1>feature {{ colorMode.preference }} {{ colorMode.value }}</h1>
    <ColorScheme />
  </div>
</template>
