<template>
  <ul>
    <li v-for="item of items" :key="item.id" @click="count = 1; add()">{{ item.name }}</li>
    <Link to="/">home</Link>
  </ul>
</template>

<script setup lang="ts">
const items: string[] = [];
function add(): void {}
const clear = () => {};
</script>

<style scoped>
.a { color: red }
</style>
