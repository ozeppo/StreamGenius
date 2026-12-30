<script setup lang="ts"></script>
<template>
  <div class="gate"><main><span class="logo" style="padding: 0">StreamGenius</span><div class="in"><slot /></div></main>
    <div class="wall" aria-hidden="true"><i v-for="n in 34" :key="n" :style="{ height: 14 + 70 * Math.abs(Math.sin(n * 0.47) * Math.cos(n * 0.19 + 1)) + '%', animationDelay: `-${(n * 0.37) % 2.6}s` }" /></div></div>
</template>
<style scoped>
.gate { min-height: 100dvh; display: grid; grid-template-columns: 1fr 1fr } main { padding: 48px 56px; display: flex; flex-direction: column; min-width: 0 } .in { width: 100%; max-width: 420px; margin: auto; padding: 32px 0 }
.wall { position: sticky; top: 0; height: 100dvh; display: flex; align-items: center; justify-content: space-between; padding: 0 48px; background: linear-gradient(120deg, #15382a, #121b17 70%) }
.wall i { width: 6px; border-radius: 3px; background: linear-gradient(180deg, #38d489, #1d6a48); animation: eq 2.6s ease-in-out infinite alternate }
@media (max-width: 900px) { .gate { grid-template-columns: 3fr 2fr } main { padding: 40px } } @media (max-width: 640px) { .gate { grid-template-columns: 1fr } main { padding: 26px 22px } .wall { display: none } }
</style>
