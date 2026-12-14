<script setup>
import { toastState } from '../lib/toast'
</script>

<template>
  <Transition name="toast">
    <div v-if="toastState.visible" class="toast-host" role="status">
      {{ toastState.message }}
    </div>
  </Transition>
</template>
