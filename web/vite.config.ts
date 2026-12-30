import ui from '@nuxt/ui/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    vue(),
    ui({
      colorMode: false,
      autoImport: false,
      ui: {
        colors: { primary: 'brand', neutral: 'neutral' },
        input: { slots: { root: 'w-full', base: 'h-12 rounded-xl px-3.5 text-base bg-[#0E1210] ring-white/30' } },
        select: { slots: { base: 'min-h-11 rounded-xl px-3.5 text-[15px] bg-[#0E1210] ring-white/30' } },
        switch: { slots: { base: 'data-[state=unchecked]:bg-[#58635D] data-[state=checked]:bg-[#239A60]', thumb: 'bg-white' } },
        slideover: { slots: { content: 'bg-[#161C19] divide-line', title: 'text-[23px] font-extrabold wide', overlay: 'bg-black/60' } },
        modal: { slots: { content: 'bg-[#161C19] divide-line', title: 'text-xl font-extrabold wide', overlay: 'bg-black/60' } },
      },
    }),
  ],
  server: { port: 5173, proxy: { '/api': 'http://localhost:8420' } },
  build: { target: 'es2022', chunkSizeWarningLimit: 700 },
})
