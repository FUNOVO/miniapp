<script setup>
import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from '../components/AppIcon.vue'
import { claim, isLoggedIn, login, register } from '../stores/booking'
import { getToken } from '../lib/api'
import { showToast } from '../lib/toast'

const route = useRoute()
const router = useRouter()

// tab: login 登录 / register 注册 / claim 老账号首次设置密码
const tab = ref('login')
const busy = ref(false)

const form = reactive({
  cardNo: '',
  name: '',
  phone: '',
  password: '',
  password2: '',
})

const redirect = computed(() => String(route.query.redirect || '/'))

// 构建时间：显示在页面底部，方便确认学生用的是不是最新版本
const buildTime = typeof __BUILD_TIME__ === 'undefined' ? 'dev' : __BUILD_TIME__

const CARD_RE = /^[0-9A-Za-z_-]{4,24}$/

// 常驻错误提示：toast 只闪 2 秒，学生容易以为"点了没反应"
const errorText = ref('')

function fail(message) {
  errorText.value = message
  showToast(message)
  return false
}

function switchTab(next) {
  tab.value = next
  errorText.value = ''
  form.password = ''
  form.password2 = ''
}

function validateCard(cardNo) {
  if (!cardNo) return fail('请输入学号')
  if (!CARD_RE.test(cardNo)) {
    return fail('学号应为 4~24 位字母、数字（不含空格和中文）')
  }
  return true
}

async function submit() {
  if (busy.value) return
  errorText.value = ''
  const cardNo = form.cardNo.trim()
  if (!validateCard(cardNo)) return

  if (tab.value === 'login') {
    if (!form.password) {
      fail('请输入密码')
      return
    }
  } else {
    if (!form.name.trim()) {
      fail('请输入姓名')
      return
    }
    if (form.password.length < 6) {
      fail('密码至少 6 位')
      return
    }
    if (form.password !== form.password2) {
      fail('两次输入的密码不一致')
      return
    }
    if (tab.value === 'register' && form.phone && !/^1\d{10}$/.test(form.phone.trim())) {
      fail('手机号格式不正确')
      return
    }
  }

  busy.value = true
  try {
    if (tab.value === 'login') {
      await login({ cardNo, password: form.password })
    } else if (tab.value === 'register') {
      await register({
        cardNo, name: form.name.trim(), phone: form.phone.trim(), password: form.password,
      })
    } else {
      await claim({ cardNo, name: form.name.trim(), password: form.password })
    }

    // 登录成功后必须已经拿到令牌；拿不到就是浏览器不让存，必须明确告诉用户，
    // 否则会表现为"点了没反应、还在登录页"。
    if (!getToken()) {
      fail('浏览器没能保存登录状态，请退出无痕模式或允许本站保存数据后重试')
      return
    }

    showToast(tab.value === 'login' ? '登录成功' : '已登录')
    const target = redirect.value && redirect.value !== '/' ? redirect.value : '/'
    try {
      await router.replace(target)
    } catch (error) {
      /* 路由被拦下也继续走下面的兜底跳转 */
    }
    // 兜底：如果还停在登录页，直接改 hash（绕过守卫）并强制刷新一次，
    // 确保不会出现"登录成功却卡在登录页"
    if (router.currentRoute.value.name === 'login') {
      window.location.hash = '#' + target
      window.location.reload()
    }
  } catch (error) {
    const message = error.message || '操作失败'
    fail(message)
    // 老账号没设密码时，直接引导到「首次设置密码」
    if (tab.value === 'login' && message.indexOf('还没设置密码') >= 0) {
      tab.value = 'claim'
    }
    if (tab.value === 'register' && message.indexOf('已注册') >= 0) {
      tab.value = 'login'
    }
  } finally {
    busy.value = false
  }
}

function goBrowse() {
  router.replace('/')
}
</script>

<template>
  <div class="page login">
    <div class="brand">
      <div class="logo">
        <AppIcon name="book" :size="26" />
      </div>
      <h1>图书馆座位预约</h1>
      <p>用学号和密码登录，预约座位、查看凭证</p>
    </div>

    <div class="card">
      <div class="tabs">
        <button
          type="button"
          class="tab"
          :class="{ active: tab !== 'register' }"
          @click="switchTab('login')"
        >登录</button>
        <button
          type="button"
          class="tab"
          :class="{ active: tab === 'register' }"
          @click="switchTab('register')"
        >注册</button>
      </div>

      <form class="form" @submit.prevent="submit">
        <label class="field">
          <span>学号</span>
          <input
            v-model="form.cardNo"
            maxlength="24"
            autocomplete="username"
            placeholder="请输入学号"
          />
        </label>

        <template v-if="tab !== 'login'">
          <label class="field">
            <span>姓名</span>
            <input v-model="form.name" maxlength="20" placeholder="请输入真实姓名" />
          </label>
          <label v-if="tab === 'register'" class="field">
            <span>手机号（选填）</span>
            <input
              v-model="form.phone"
              inputmode="tel"
              maxlength="11"
              placeholder="用于接收预约提醒"
            />
          </label>
        </template>

        <label class="field">
          <span>{{ tab === 'login' ? '密码' : '设置密码' }}</span>
          <input
            v-model="form.password"
            type="password"
            maxlength="32"
            :autocomplete="tab === 'login' ? 'current-password' : 'new-password'"
            :placeholder="tab === 'login' ? '请输入密码' : '至少 6 位'"
          />
        </label>

        <label v-if="tab !== 'login'" class="field">
          <span>确认密码</span>
          <input
            v-model="form.password2"
            type="password"
            maxlength="32"
            autocomplete="new-password"
            placeholder="再输一次"
          />
        </label>

        <p v-if="errorText" class="err-line" role="alert">{{ errorText }}</p>

        <button class="btn btn-primary btn-block submit" type="submit" :disabled="busy">
          {{ busy ? '请稍候…'
            : tab === 'login' ? '登录'
            : tab === 'register' ? '注册并登录' : '设置密码并登录' }}
        </button>
      </form>

      <p v-if="tab === 'login'" class="hint">
        之前只用姓名预约过？<button type="button" class="link" @click="switchTab('claim')">
          首次设置密码
        </button>
      </p>
      <p v-else-if="tab === 'claim'" class="hint">
        用注册时填的学号和姓名设置密码，之后就用密码登录。
        <button type="button" class="link" @click="switchTab('login')">返回登录</button>
      </p>
      <p v-else class="hint">
        注册时需要填写真实姓名，预约凭证上会显示。
      </p>
    </div>

    <button type="button" class="browse" @click="goBrowse">先随便看看座位</button>
    <p class="build">版本 {{ buildTime }}</p>
  </div>
</template>

<style scoped>
.login {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  padding: 32px 20px 28px;
  gap: 22px;
}

.brand {
  text-align: center;
  padding: 12px 0 4px;
}

.logo {
  width: 54px;
  height: 54px;
  margin: 0 auto 14px;
  display: grid;
  place-items: center;
  color: var(--primary);
  background: var(--primary-soft);
  border-radius: 16px;
}

.brand h1 {
  margin: 0;
  font-size: 20px;
  letter-spacing: 0.5px;
}

.brand p {
  margin: 8px 0 0;
  font-size: 13px;
  color: var(--muted);
}

.card {
  padding: 18px 16px 20px;
  background: var(--surface);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.tabs {
  display: flex;
  gap: 6px;
  padding: 4px;
  margin-bottom: 18px;
  background: var(--bg);
  border-radius: 12px;
}

.tab {
  flex: 1;
  height: 36px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--muted);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.tab.active {
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 2px 8px rgba(20, 42, 35, 0.08);
}

.form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field > span {
  font-size: 13px;
  color: var(--ink-2);
}

.field input {
  height: 44px;
  padding: 0 12px;
  font-size: 15px;
  color: var(--ink);
  background: #fbfcfb;
  border: 1px solid var(--line);
  border-radius: 10px;
}

.field input:focus {
  outline: none;
  border-color: var(--primary);
  background: #fff;
}

.submit {
  margin-top: 6px;
  height: 46px;
}

.err-line {
  margin: 0;
  padding: 9px 12px;
  font-size: 13px;
  color: var(--danger);
  background: #fdf2f1;
  border: 1px solid #f4d6d3;
  border-radius: 10px;
}

.hint {
  margin: 14px 0 0;
  font-size: 12.5px;
  color: var(--muted);
  text-align: center;
}

.link {
  padding: 0 2px;
  border: 0;
  background: none;
  color: var(--primary);
  font-size: 12.5px;
  cursor: pointer;
}

.browse {
  margin-top: auto;
  border: 0;
  background: none;
  color: var(--muted);
  font-size: 13px;
  cursor: pointer;
}

.build {
  margin: 6px 0 0;
  text-align: center;
  font-size: 11px;
  color: #a9b4ae;
}
</style>
