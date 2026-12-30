<script setup lang="ts">
defineProps<{ title: string; about: string }>()
</script>
<template><section class="grp"><div><h2 class="h2">{{ title }}</h2><p class="mut" style="margin-top: 6px">{{ about }}</p></div><div class="panel"><slot /></div></section></template>
