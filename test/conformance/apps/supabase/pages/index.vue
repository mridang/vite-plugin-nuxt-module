<script setup lang="ts">
const user = useSupabaseUser();
</script>

<template>
  <h1>supabase {{ user ? 'in' : 'out' }}</h1>
</template>
