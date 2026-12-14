<script setup>
import { computed } from 'vue'

const props = defineProps({
  seats: { type: Array, default: () => [] },
  selected: { type: String, default: '' },
  statusOf: { type: Function, required: true },
  // 列数由区域决定（调度台里的座位数各不相同），默认 6 列、中间留过道
  columns: { type: Number, default: 6 },
  // 座位号有重复时直接显示桌号，避免两个格子都写 01
  showCode: { type: Boolean, default: false },
})

const emit = defineEmits(['pick'])

/** 格子里显示的文本：正常用两位编号，编号冲突时用桌号。 */
function labelOf(seat) {
  if (props.showCode && seat.id) {
    return String(seat.id).replace(/\s+/g, '')
  }
  const no = Number(seat.no)
  if (!Number.isFinite(no)) return String(seat.id || '').replace(/\s+/g, '') || '–'
  return String(no).padStart(2, '0')
}

// 左半 + 过道 + 右半；列数为奇数时右边少一列
const left = computed(() => Math.ceil(props.columns / 2))
const right = computed(() => Math.max(1, props.columns - left.value))
const gridStyle = computed(() => ({
  gridTemplateColumns: `repeat(${left.value}, minmax(0, 1fr)) 16px repeat(${right.value}, minmax(0, 1fr))`,
}))

function isDisabled(seat) {
  return props.statusOf(seat) === 'busy'
}

function isAisle(index) {
  return (index + 1) % props.columns === left.value
}
</script>

<template>
  <div class="seat-grid" :style="gridStyle">
    <template v-for="(seat, index) in seats" :key="seat.id">
      <button
        type="button"
        class="seat"
        :class="[statusOf(seat), { selected: seat.id === selected, narrow: showCode }]"
        :disabled="isDisabled(seat)"
        :aria-label="`${seat.id} 号座${isDisabled(seat) ? '，已占用' : ''}`"
        :aria-pressed="seat.id === selected"
        :title="seat.id"
        @click="emit('pick', seat)"
      >
        <span class="seat-no">{{ labelOf(seat) }}</span>
        <i v-if="seat.power" class="power-dot" aria-hidden="true" />
      </button>
      <span v-if="isAisle(index)" class="aisle" aria-hidden="true" />
    </template>
  </div>
</template>

<style scoped>
.seat-grid {
  display: grid;
  gap: 8px;
  margin-top: 12px;
}

.seat {
  position: relative;
  display: grid;
  place-items: center;
  aspect-ratio: 1 / 0.92;
  font-size: 11px;
  font-weight: 600;
  color: #40524a;
  background: #f7faf8;
  border: 1px solid #dbe4de;
  border-radius: 10px;
  transition:
    transform 0.15s ease,
    background 0.15s ease,
    border-color 0.15s ease;
}

.seat::after {
  position: absolute;
  bottom: 4px;
  left: 50%;
  width: 10px;
  height: 3px;
  content: '';
  background: currentColor;
  border-radius: 2px;
  opacity: 0.22;
  transform: translateX(-50%);
}

.seat.free:active {
  transform: scale(0.95);
}

.seat.busy {
  color: #b3bdb7;
  cursor: not-allowed;
  background-color: #eef1ee;
  background-image: linear-gradient(
    135deg,
    rgba(0, 0, 0, 0.04) 25%,
    transparent 25%,
    transparent 50%,
    rgba(0, 0, 0, 0.04) 50%,
    rgba(0, 0, 0, 0.04) 75%,
    transparent 75%
  );
  background-size: 8px 8px;
  border-color: #e6eae6;
}

.seat.selected {
  color: #fff;
  background: var(--primary);
  border-color: var(--primary);
  box-shadow: 0 6px 14px rgba(15, 118, 110, 0.28);
}

.seat.selected::after {
  opacity: 0.4;
}

/* 编号冲突时格子里显示桌号，字号缩小以免溢出 */
.seat.narrow .seat-no {
  font-size: 9px;
  line-height: 1.1;
  word-break: break-all;
  padding: 0 2px;
}

.power-dot {
  position: absolute;
  top: 5px;
  right: 6px;
  width: 5px;
  height: 5px;
  background: var(--accent);
  border-radius: 50%;
}

.seat.selected .power-dot {
  background: #ffe1a3;
}

.aisle {
  pointer-events: none;
}
</style>
