<script setup lang="ts">
const v = ref('');
</script>

<template>
  <div>
    <el-button type="primary">Hi</el-button>
    <el-input v-model="v" placeholder="type" />
    <ElTag>tag</ElTag>
  </div>
</template>
