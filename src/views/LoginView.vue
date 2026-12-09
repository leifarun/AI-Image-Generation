<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, type FormInstance } from 'element-plus'
import { Connection, Goods, Lock, MagicStick, User } from '@element-plus/icons-vue'
import { isSupabaseConfigured } from '@/api/supabase'
import { useAppStore } from '@/stores/app'
import { useUserStore } from '@/stores/user'

const route = useRoute()
const router = useRouter()
const appStore = useAppStore()
const userStore = useUserStore()
const loginPageRef = ref<HTMLElement>()
const formRef = ref<FormInstance>()
const loading = ref(false)
const form = reactive({
  loginId: '',
  password: ''
})

const rules = {
  loginId: [{ required: true, message: '请输入登录 ID', trigger: 'blur' }],
  password: [{ required: true, message: '请输入密码', trigger: 'blur' }]
}

const logoUrl = computed(
  () => appStore.siteLogoUrl || `${import.meta.env.BASE_URL}company-logo.png`
)
const currentYear = new Date().getFullYear()

function handlePointerMove(event: PointerEvent) {
  const page = loginPageRef.value
  if (!page) return
  const rect = page.getBoundingClientRect()
  const x = event.clientX - rect.left
  const y = event.clientY - rect.top
  const normalizedX = x / Math.max(rect.width, 1) - 0.5
  const normalizedY = y / Math.max(rect.height, 1) - 0.5
  page.style.setProperty('--pointer-x', `${x}px`)
  page.style.setProperty('--pointer-y', `${y}px`)
  page.style.setProperty('--scene-rotate-x', `${(-normalizedY * 2.2).toFixed(2)}deg`)
  page.style.setProperty('--scene-rotate-y', `${(normalizedX * 3.2).toFixed(2)}deg`)
}

function resetPointer() {
  const page = loginPageRef.value
  if (!page) return
  page.style.setProperty('--scene-rotate-x', '0deg')
  page.style.setProperty('--scene-rotate-y', '0deg')
}

async function handleLogin() {
  const valid = await formRef.value?.validate().catch(() => false)
  if (!valid) return
  loading.value = true
  try {
    await userStore.login(form.loginId, form.password)
    ElMessage.success('登录成功')
    appStore.applyTabTitle('登录')
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/'
    await router.push(redirect)
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '登录失败')
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div
    ref="loginPageRef"
    class="login-page"
    @pointermove="handlePointerMove"
    @pointerleave="resetPointer"
  >
    <div class="ambient ambient-one" />
    <div class="ambient ambient-two" />
    <div class="ambient ambient-three" />
    <div class="grid-field" />

    <header class="login-header">
      <div class="brand">
        <span class="brand-logo">
          <img :src="logoUrl" :alt="appStore.siteName" />
        </span>
        <span class="brand-copy">
          <strong>{{ appStore.siteName }}</strong>
          <small>GLOBAL CREATIVE WORKSPACE</small>
        </span>
      </div>
      <div class="secure-status">
        <span class="status-dot" />
        安全连接
      </div>
    </header>

    <main class="login-stage">
      <section class="hero-panel">
        <div class="hero-eyebrow">
          <span>AI COMMERCE STUDIO</span>
          <span class="eyebrow-line" />
          <span>2026</span>
        </div>

        <h1>
          让每一次
          <br />
          <span>跨境创意</span>都先被看见。
        </h1>

        <p class="hero-lead">
          面向亚马逊运营团队的 AI 商品视觉工作台。从竞品洞察、卖点提炼到营销图生成，
          在一个空间里完成创意生产与团队协作。
        </p>

        <div class="hero-metrics">
          <div>
            <strong>11</strong>
            <span>Amazon 站点</span>
          </div>
          <div>
            <strong>AI</strong>
            <span>视觉生成</span>
          </div>
          <div>
            <strong>1</strong>
            <span>统一创意中台</span>
          </div>
        </div>

        <div class="visual-scene">
          <div class="scene-glow" />
          <div class="orbit orbit-one" />
          <div class="orbit orbit-two" />
          <div class="globe-grid" />

          <div class="product-stage">
            <div class="product-shine" />
            <div class="product-topline">
              <span>NEW VISUAL</span>
              <span>01 / 04</span>
            </div>
            <div class="product-mark">
              <img :src="logoUrl" :alt="appStore.siteName" />
            </div>
            <div class="product-caption">
              <span>AI PRODUCT VISUAL</span>
              <strong>为全球货架而生</strong>
            </div>
          </div>

          <div class="floating-card card-ai">
            <span class="floating-icon">
              <el-icon><MagicStick /></el-icon>
            </span>
            <span>
              <small>CREATIVE ENGINE</small>
              <strong>AI 卖点图生成</strong>
            </span>
          </div>

          <div class="floating-card card-global">
            <span class="floating-icon">
              <el-icon><Connection /></el-icon>
            </span>
            <span>
              <small>GLOBAL NETWORK</small>
              <strong>跨境团队协同</strong>
            </span>
          </div>

          <div class="floating-card card-product">
            <span class="floating-icon">
              <el-icon><Goods /></el-icon>
            </span>
            <span>
              <small>COMMERCE READY</small>
              <strong>商品视觉资产</strong>
            </span>
          </div>
        </div>
      </section>

      <section class="auth-panel">
        <div class="auth-card">
          <div class="auth-kicker">TEAM ACCESS</div>
          <h2>欢迎回来</h2>
          <p class="auth-subtitle">登录你的跨境创意工作台</p>

          <el-form
            ref="formRef"
            :model="form"
            :rules="rules"
            label-position="top"
            size="large"
            @keyup.enter="handleLogin"
          >
            <el-form-item label="登录 ID" prop="loginId">
              <el-input v-model="form.loginId" placeholder="请输入登录 ID" autocomplete="username">
                <template #prefix>
                  <el-icon><User /></el-icon>
                </template>
              </el-input>
            </el-form-item>
            <el-form-item label="密码" prop="password">
              <el-input
                v-model="form.password"
                type="password"
                show-password
                placeholder="请输入密码"
                autocomplete="current-password"
              >
                <template #prefix>
                  <el-icon><Lock /></el-icon>
                </template>
              </el-input>
            </el-form-item>

            <el-button
              type="primary"
              class="login-button"
              :loading="loading"
              :disabled="!isSupabaseConfigured"
              @click="handleLogin"
            >
              登录工作台
            </el-button>
          </el-form>

          <div class="auth-divider">
            <span />
            <small>INTERNAL INVITATION ONLY</small>
            <span />
          </div>

          <p class="auth-note">
            账号由管理员统一创建。如忘记密码，请联系团队负责人或管理员重置。
          </p>
        </div>

        <p class="auth-footer">
          {{ appStore.siteName }} · 内部系统 · 未开放注册
        </p>
      </section>
    </main>

    <footer class="page-footer">
      <span>© {{ currentYear }} {{ appStore.siteName }}</span>
      <span>BUILT FOR GLOBAL COMMERCE TEAMS</span>
    </footer>

    <div v-if="!isSupabaseConfigured" class="config-warning">
      登录服务尚未配置，请检查前端 Supabase 连接。
    </div>
  </div>
</template>

<style lang="scss" scoped>
.login-page {
  --pointer-x: 72%;
  --pointer-y: 24%;
  --scene-rotate-x: 0deg;
  --scene-rotate-y: 0deg;
  position: relative;
  min-height: 100vh;
  overflow: hidden;
  padding: 28px clamp(28px, 5vw, 76px) 22px;
  background:
    radial-gradient(circle at 10% 8%, rgba(168, 210, 255, 0.58), transparent 30%),
    radial-gradient(circle at 92% 0%, rgba(255, 214, 229, 0.5), transparent 27%),
    linear-gradient(135deg, #f5f8fc 0%, #eef3f9 48%, #f8f6f2 100%);
  color: #102033;
  font-family:
    -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI",
    "PingFang SC", "Microsoft YaHei", sans-serif;
  isolation: isolate;

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -4;
    background:
      radial-gradient(
        420px circle at var(--pointer-x) var(--pointer-y),
        rgba(255, 255, 255, 0.7),
        transparent 65%
      );
    pointer-events: none;
  }
}

.ambient {
  position: absolute;
  z-index: -3;
  border-radius: 999px;
  filter: blur(12px);
  pointer-events: none;
  will-change: transform;
}

.ambient-one {
  width: 480px;
  height: 480px;
  left: -160px;
  bottom: -160px;
  background: radial-gradient(circle at 40% 40%, rgba(58, 124, 255, 0.3), transparent 67%);
  animation: ambient-float 14s ease-in-out infinite;
}

.ambient-two {
  width: 520px;
  height: 520px;
  right: -190px;
  top: 100px;
  background: radial-gradient(circle at center, rgba(255, 160, 200, 0.24), transparent 68%);
  animation: ambient-float 17s ease-in-out -5s infinite reverse;
}

.ambient-three {
  width: 360px;
  height: 360px;
  left: 42%;
  top: 58%;
  background: radial-gradient(circle, rgba(99, 224, 207, 0.2), transparent 68%);
  animation: ambient-float 12s ease-in-out -3s infinite;
}

.grid-field {
  position: absolute;
  inset: 0;
  z-index: -2;
  opacity: 0.34;
  background-image:
    linear-gradient(rgba(18, 45, 76, 0.055) 1px, transparent 1px),
    linear-gradient(90deg, rgba(18, 45, 76, 0.055) 1px, transparent 1px);
  background-size: 64px 64px;
  mask-image: radial-gradient(circle at 55% 45%, #000 0%, transparent 68%);
  pointer-events: none;
}

.login-header {
  position: relative;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
}

.brand-logo {
  display: flex;
  width: 42px;
  height: 42px;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.78);
  border-radius: 13px;
  background: rgba(255, 255, 255, 0.68);
  box-shadow:
    0 8px 26px rgba(39, 72, 110, 0.14),
    inset 0 1px 0 rgba(255, 255, 255, 0.8);
  backdrop-filter: blur(18px);

  img {
    width: 32px;
    height: 32px;
    object-fit: contain;
  }
}

.brand-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;

  strong {
    font-size: 14px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }

  small {
    color: #64748b;
    font-size: 8px;
    font-weight: 600;
    letter-spacing: 0.2em;
  }
}

.secure-status {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid rgba(255, 255, 255, 0.72);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.52);
  color: #526276;
  font-size: 11px;
  backdrop-filter: blur(16px);
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #24b47e;
  box-shadow: 0 0 0 4px rgba(36, 180, 126, 0.12);
}

.login-stage {
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-columns: minmax(0, 1.24fr) minmax(340px, 0.76fr);
  gap: clamp(36px, 6vw, 104px);
  align-items: center;
  width: min(1320px, 100%);
  min-height: calc(100vh - 142px);
  margin: 0 auto;
  padding: 32px 0;
}

.hero-panel {
  min-width: 0;
  animation: reveal-up 0.9s cubic-bezier(0.22, 0.78, 0.3, 1) both;
}

.hero-eyebrow {
  display: flex;
  align-items: center;
  gap: 12px;
  color: #54708d;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.24em;
}

.eyebrow-line {
  width: 42px;
  height: 1px;
  background: rgba(84, 112, 141, 0.38);
}

h1 {
  max-width: 760px;
  margin: 20px 0 20px;
  color: #0c1a2b;
  font-size: clamp(44px, 5vw, 76px);
  font-weight: 650;
  letter-spacing: -0.065em;
  line-height: 1.02;

  span {
    color: transparent;
    background: linear-gradient(92deg, #0b4fd8 4%, #1c83e8 48%, #00a4a2 96%);
    background-clip: text;
    -webkit-background-clip: text;
  }
}

.hero-lead {
  max-width: 650px;
  margin: 0;
  color: #5c6b7c;
  font-size: 14px;
  line-height: 1.9;
}

.hero-metrics {
  display: flex;
  gap: 34px;
  margin-top: 26px;

  > div {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  strong {
    color: #10243a;
    font-size: 22px;
    font-weight: 650;
    letter-spacing: -0.04em;
  }

  span {
    color: #778596;
    font-size: 10px;
  }
}

.visual-scene {
  position: relative;
  width: min(680px, 100%);
  height: clamp(250px, 31vh, 340px);
  margin-top: 32px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.26);
  border-radius: 36px;
  background:
    radial-gradient(circle at 68% 16%, rgba(81, 168, 255, 0.5), transparent 32%),
    radial-gradient(circle at 24% 84%, rgba(0, 214, 190, 0.18), transparent 36%),
    linear-gradient(145deg, #081426 0%, #102846 56%, #07111f 100%);
  box-shadow:
    0 36px 70px rgba(30, 58, 92, 0.25),
    inset 0 1px 0 rgba(255, 255, 255, 0.16);
  transform:
    perspective(1100px)
    rotateX(var(--scene-rotate-x))
    rotateY(var(--scene-rotate-y));
  transition: transform 0.35s ease;
  will-change: transform;
}

.scene-glow {
  position: absolute;
  width: 330px;
  height: 330px;
  top: -130px;
  right: 30px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(80, 180, 255, 0.46), transparent 68%);
  filter: blur(4px);
}

.orbit {
  position: absolute;
  border: 1px solid rgba(137, 191, 255, 0.14);
  border-radius: 50%;
  pointer-events: none;
}

.orbit-one {
  width: 440px;
  height: 440px;
  right: -130px;
  top: -160px;
  animation: orbit-spin 24s linear infinite;

  &::after {
    content: '';
    position: absolute;
    width: 7px;
    height: 7px;
    left: 64px;
    bottom: 74px;
    border-radius: 50%;
    background: #4ca7ff;
    box-shadow: 0 0 16px #4ca7ff;
  }
}

.orbit-two {
  width: 300px;
  height: 300px;
  left: -130px;
  bottom: -170px;
  animation: orbit-spin 19s linear -8s infinite reverse;
}

.globe-grid {
  position: absolute;
  width: 280px;
  height: 280px;
  right: 52px;
  bottom: -170px;
  border-radius: 50%;
  opacity: 0.42;
  background:
    repeating-radial-gradient(circle, transparent 0 22px, rgba(100, 175, 255, 0.18) 23px 24px),
    linear-gradient(90deg, transparent 49.5%, rgba(100, 175, 255, 0.2) 50%, transparent 50.5%);
}

.product-stage {
  position: absolute;
  width: 238px;
  height: 244px;
  left: 16%;
  top: 44px;
  overflow: hidden;
  padding: 18px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 29px;
  background:
    radial-gradient(circle at 24% 20%, rgba(255, 255, 255, 0.26), transparent 24%),
    linear-gradient(150deg, rgba(255, 255, 255, 0.16), rgba(255, 255, 255, 0.035));
  box-shadow:
    0 30px 56px rgba(1, 8, 20, 0.38),
    inset 0 1px 0 rgba(255, 255, 255, 0.22);
  backdrop-filter: blur(18px);
  animation: card-float 7s ease-in-out infinite;
}

.product-shine {
  position: absolute;
  inset: -30%;
  background: conic-gradient(
    from 120deg,
    transparent 0deg,
    rgba(255, 255, 255, 0.16) 58deg,
    transparent 110deg
  );
  animation: shine-turn 12s linear infinite;
}

.product-topline {
  position: relative;
  display: flex;
  justify-content: space-between;
  color: rgba(220, 236, 255, 0.56);
  font-size: 8px;
  letter-spacing: 0.15em;
}

.product-mark {
  position: relative;
  display: flex;
  width: 88px;
  height: 88px;
  align-items: center;
  justify-content: center;
  margin: 26px auto 18px;
  border-radius: 25px;
  background: rgba(255, 255, 255, 0.92);
  box-shadow:
    0 18px 42px rgba(0, 0, 0, 0.26),
    0 0 40px rgba(82, 177, 255, 0.2);

  img {
    width: 66px;
    height: 66px;
    object-fit: contain;
  }
}

.product-caption {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;

  span {
    color: rgba(194, 222, 250, 0.54);
    font-size: 8px;
    letter-spacing: 0.17em;
  }

  strong {
    color: #fff;
    font-size: 14px;
    font-weight: 550;
    letter-spacing: -0.02em;
  }
}

.floating-card {
  position: absolute;
  display: flex;
  min-width: 178px;
  align-items: center;
  gap: 11px;
  padding: 12px 14px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 17px;
  background: rgba(11, 29, 52, 0.62);
  color: white;
  box-shadow:
    0 18px 36px rgba(0, 4, 12, 0.25),
    inset 0 1px 0 rgba(255, 255, 255, 0.12);
  backdrop-filter: blur(18px);
  animation: card-float 7s ease-in-out infinite;

  small,
  strong {
    display: block;
  }

  small {
    margin-bottom: 3px;
    color: rgba(164, 202, 239, 0.58);
    font-size: 7px;
    letter-spacing: 0.16em;
  }

  strong {
    font-size: 11px;
    font-weight: 520;
  }
}

.floating-icon {
  display: flex;
  width: 31px;
  height: 31px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  background: rgba(82, 167, 255, 0.2);
  color: #84c5ff;
}

.card-ai {
  right: 72px;
  top: 54px;
  animation-delay: -2.5s;
}

.card-global {
  right: 38px;
  top: 142px;
  animation-delay: -4.5s;
}

.card-product {
  right: 106px;
  bottom: 28px;
  animation-delay: -1.2s;
}

.auth-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  animation: reveal-up 0.9s cubic-bezier(0.22, 0.78, 0.3, 1) 0.1s both;
}

.auth-card {
  width: 100%;
  max-width: 430px;
  padding: 36px;
  border: 1px solid rgba(255, 255, 255, 0.86);
  border-radius: 30px;
  background: rgba(255, 255, 255, 0.69);
  box-shadow:
    0 34px 80px rgba(45, 68, 98, 0.14),
    inset 0 1px 0 #fff;
  backdrop-filter: blur(28px) saturate(135%);
}

.auth-kicker {
  color: #4780bd;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.22em;
}

.auth-card h2 {
  margin: 12px 0 5px;
  color: #0c1c2e;
  font-size: 31px;
  font-weight: 650;
  letter-spacing: -0.045em;
}

.auth-subtitle {
  margin: 0 0 28px;
  color: #7a8796;
  font-size: 12px;
}

.auth-card :deep(.el-form-item) {
  margin-bottom: 20px;
}

.auth-card :deep(.el-form-item__label) {
  padding-bottom: 7px;
  color: #34465a;
  font-size: 11px;
  font-weight: 600;
}

.auth-card :deep(.el-input__wrapper) {
  min-height: 48px;
  padding: 0 14px;
  border: 1px solid rgba(142, 161, 181, 0.28);
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.78);
  box-shadow: none;
  transition:
    border-color 0.2s ease,
    box-shadow 0.2s ease,
    background 0.2s ease;
}

.auth-card :deep(.el-input__wrapper:hover) {
  border-color: rgba(64, 126, 210, 0.48);
  background: rgba(255, 255, 255, 0.92);
}

.auth-card :deep(.el-input__wrapper.is-focus) {
  border-color: #287bd8;
  background: #fff;
  box-shadow: 0 0 0 4px rgba(40, 123, 216, 0.1);
}

.auth-card :deep(.el-input__inner) {
  color: #182a3d;
  font-size: 13px;
}

.auth-card :deep(.el-input__prefix-inner) {
  color: #8294a8;
  font-size: 16px;
}

.login-button {
  width: 100%;
  height: 48px;
  margin-top: 7px;
  border: 0;
  border-radius: 14px;
  background: linear-gradient(92deg, #0b52c7, #1e83e7 56%, #13a7af);
  box-shadow:
    0 14px 30px rgba(23, 101, 203, 0.26),
    inset 0 1px 0 rgba(255, 255, 255, 0.22);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.02em;
  transition:
    transform 0.2s ease,
    box-shadow 0.2s ease;
}

.login-button:hover {
  transform: translateY(-1px);
  box-shadow:
    0 18px 38px rgba(23, 101, 203, 0.32),
    inset 0 1px 0 rgba(255, 255, 255, 0.24);
}

.login-button:active {
  transform: translateY(0);
}

.auth-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 27px 0 14px;

  span {
    height: 1px;
    flex: 1;
    background: rgba(123, 143, 162, 0.2);
  }

  small {
    color: #98a5b3;
    font-size: 7px;
    letter-spacing: 0.14em;
  }
}

.auth-note {
  margin: 0;
  color: #8b97a4;
  font-size: 10px;
  line-height: 1.7;
  text-align: center;
}

.auth-footer {
  margin: 0;
  color: #8290a0;
  font-size: 9px;
  letter-spacing: 0.04em;
}

.page-footer {
  position: absolute;
  right: clamp(28px, 5vw, 76px);
  bottom: 20px;
  left: clamp(28px, 5vw, 76px);
  z-index: 3;
  display: flex;
  justify-content: space-between;
  color: rgba(83, 105, 128, 0.62);
  font-size: 8px;
  letter-spacing: 0.14em;
}

.config-warning {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 10;
  padding: 10px 14px;
  border: 1px solid rgba(230, 162, 60, 0.3);
  border-radius: 10px;
  background: rgba(255, 248, 232, 0.94);
  color: #9b6b19;
  font-size: 11px;
}

@keyframes reveal-up {
  from {
    opacity: 0;
    transform: translateY(18px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes ambient-float {
  0%,
  100% {
    transform: translate3d(0, 0, 0) scale(1);
  }
  50% {
    transform: translate3d(24px, -18px, 0) scale(1.06);
  }
}

@keyframes card-float {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-7px);
  }
}

@keyframes orbit-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes shine-turn {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 1060px) {
  .login-page {
    overflow-y: auto;
  }

  .login-stage {
    grid-template-columns: 1fr;
    gap: 34px;
    min-height: auto;
    padding: 56px 0 70px;
  }

  .hero-panel {
    max-width: 760px;
    margin: 0 auto;
  }

  .visual-scene {
    margin-right: auto;
    margin-left: auto;
  }

  .auth-panel {
    padding-bottom: 18px;
  }

  .page-footer {
    position: relative;
    right: auto;
    bottom: auto;
    left: auto;
    margin-top: 8px;
  }
}

@media (max-width: 680px) {
  .login-page {
    padding: 20px 18px;
  }

  .secure-status {
    display: none;
  }

  .brand-copy small {
    display: none;
  }

  .login-stage {
    padding-top: 38px;
  }

  h1 {
    font-size: 42px;
  }

  .hero-metrics {
    gap: 22px;
  }

  .visual-scene {
    height: 270px;
    border-radius: 28px;
  }

  .product-stage {
    left: 24px;
    width: 196px;
    height: 210px;
  }

  .product-mark {
    width: 74px;
    height: 74px;
    margin-top: 20px;

    img {
      width: 56px;
      height: 56px;
    }
  }

  .floating-card {
    min-width: 148px;
    padding: 9px 10px;
  }

  .card-ai {
    right: 16px;
    top: 26px;
  }

  .card-global {
    right: 10px;
    top: 112px;
  }

  .card-product {
    display: none;
  }

  .auth-card {
    padding: 28px 22px;
    border-radius: 24px;
  }

  .page-footer {
    align-items: flex-start;
    flex-direction: column;
    gap: 6px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ambient,
  .orbit,
  .product-stage,
  .floating-card,
  .product-shine,
  .hero-panel,
  .auth-panel {
    animation: none !important;
  }

  .visual-scene,
  .login-button {
    transition: none;
  }
}
</style>
