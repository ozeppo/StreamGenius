<script setup lang="ts"></script>
<template><section class="top"><h1 class="h1">Server</h1><nav aria-label="Server sections" class="tabs" style="margin-top: 12px"><RouterLink v-for="[to, l] in [['/server', 'Overview'], ['/server/users', 'Users'], ['/server/settings', 'Settings']]" :key="to" :to="to" exact-active-class="active">{{ l }}</RouterLink></nav></section></template>
