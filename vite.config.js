import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// 开发时把 /api 转发到调度台，避免跨域；生产构建用 VITE_API_BASE 指定基地址。
const API_TARGET = process.env.VITE_API_TARGET || 'http://127.0.0.1:9000'

export default defineConfig({
  base: './',
  plugins: [vue()],
  define: {
    // 构建时间戳：登录页会显示，用来确认学生用的是不是最新版本
    __BUILD_TIME__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ')),
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    open: false,
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: true },
    },
  },
})
