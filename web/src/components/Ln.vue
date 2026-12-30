<script setup lang="ts">
defineProps<{ label: string; about?: string }>()
</script>
<template><div class="ln"><div><span style="display: block; font-weight: 650">{{ label }}</span><span class="sm mut" style="display: block; margin-top: 2px"><slot name="about">{{ about }}</slot></span></div><slot /></div></template>
