import { reactive } from 'vue'

export const toastState = reactive({ message: '', visible: false })

let timer = null

export function showToast(message, duration = 2200) {
  toastState.message = message
  toastState.visible = true
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    toastState.visible = false
  }, duration)
}
