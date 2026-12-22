<template>
  <div class="landing-page" id="top" @focusin="handleFormFocusIn" @focusout="handleFormFocusOut">
    <!-- 顶部通栏导航（保留登录态，绝不清除用户会话） -->
    <header class="site-header">
      <div class="container header-inner">
        <a href="#top" class="brand-link" @click.prevent="scrollToSection('top')">
          <span class="brand-helm" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="28" height="28" fill="none">
              <circle cx="16" cy="16" r="9.5" stroke="#D98A1A" stroke-width="2.6" />
              <circle cx="16" cy="16" r="3.6" fill="#168AC7" stroke="#E8A938" stroke-width="1.8" />
              <path
                d="M16 2.5v5M16 24.5v5M2.5 16h5M24.5 16h5M6.45 6.45l3.55 3.55M22 22l3.55 3.55M25.55 6.45L22 10M10 22l-3.55 3.55"
                stroke="#C97B12"
                stroke-width="2.2"
                stroke-linecap="round"
              />
            </svg>
          </span>
          <span class="brand-title">{{ displayBrandName }}</span>
        </a>

        <!-- PC 端快捷锚点导航 -->
        <nav class="desktop-nav" aria-label="页面导航">
          <a href="#top" class="desktop-nav-link" @click.prevent="scrollToSection('top')">首页</a>
          <a href="#register" class="desktop-nav-link" @click.prevent="scrollToSection('register')">快速注册</a>
          <a href="#benefits" class="desktop-nav-link" @click.prevent="scrollToSection('benefits')">会员福利</a>
          <a href="#features" class="desktop-nav-link" @click.prevent="scrollToSection('features')">版本特色</a>
          <a href="#contact" class="desktop-nav-link" @click.prevent="openContactCenter()">玩家服务</a>
        </nav>

        <div class="header-actions">
          <template v-if="isPlayerLoggedIn">
            <div class="logged-pill" :title="`当前登录账号：${loggedUsername}`">
              <span class="logged-dot" aria-hidden="true"></span>
              <span class="logged-name">{{ loggedUsername }}</span>
              <span class="logged-sep hide-xs" aria-hidden="true">·</span>
              <span class="logged-coins hide-xs">{{ formatCoins(loggedBalance) }} 币</span>
            </div>
            <NuxtLink to="/user/home" class="btn-nav-orange">
              <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor" aria-hidden="true">
                <path d="M10 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 7a7 7 0 0 1 14 0H3Z" />
              </svg>
              <span>会员中心</span>
            </NuxtLink>
          </template>
          <template v-else>
            <NuxtLink to="/user/login" class="btn-nav-orange">
              <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor" aria-hidden="true">
                <path d="M10 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 7a7 7 0 0 1 14 0H3Z" />
              </svg>
              <span>登录</span>
            </NuxtLink>
          </template>
        </div>
      </div>
    </header>

    <!-- 区块 1：主视觉（完整展示 16:9 宣传海报，不遮挡海报内 Logo 与标题） -->
    <section class="hero-band" aria-label="星石大版本主视觉">
      <div class="hero-card-shell">
        <div class="hero-frame">
          <img
            src="/images/landing/hero-main.jpg"
            :alt="`${displayBrandName} 2026年12月星石大版本主视觉`"
            class="hero-bg-img"
            width="1024"
            height="576"
            fetchpriority="high"
            decoding="async"
          />
        </div>

        <div class="hero-info-strip">
          <span class="hero-version-pill">
            <span class="pill-star" aria-hidden="true">✦</span>
            <span>2026年12月 · 星石大版本</span>
          </span>
          <h1 class="hero-headline">一折畅玩，热血再启航！</h1>
          <p class="hero-tagline">低门槛养成 · 高福利冒险</p>
        </div>
      </div>
    </section>

    <main class="container main-flow">
      <!-- 区块 2：首屏双按钮行动区 + 渠道状态条 -->
      <section class="cta-block" aria-label="核心操作入口">
        <div class="cta-twin-grid">
          <button type="button" class="cta-btn cta-btn-orange" @click="openDownloadDialog">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" />
            </svg>
            <span>下载游戏</span>
          </button>

          <NuxtLink
            v-if="isPlayerLoggedIn"
            to="/user/home"
            class="cta-btn cta-btn-navy"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0" />
            </svg>
            <span>会员中心</span>
          </NuxtLink>
          <button
            v-else
            type="button"
            class="cta-btn cta-btn-navy"
            @click="scrollToSection('register')"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M15 19a6 6 0 0 0-12 0M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm10-3v6m-3-3h6" />
            </svg>
            <span>注册账号</span>
          </button>
        </div>

        <!-- 专属推广渠道状态行 -->
        <div
          class="channel-bar"
          :class="{
            'is-valid': channelState.valid,
            'is-warn': !channelState.valid && !configLoading,
          }"
        >
          <span class="channel-divider" aria-hidden="true"></span>
          <div class="channel-center">
            <span class="channel-spark" aria-hidden="true">✦</span>
            <span v-if="configLoading" class="channel-label">正在校验专属推广渠道...</span>
            <template v-else-if="channelState.valid">
              <span class="channel-label">专属推广渠道 · 自动绑定</span>
              <span v-if="urlParams.channel_code" class="channel-code-tag">{{ urlParams.channel_code }}</span>
              <button type="button" class="channel-copy-btn" @click="copyShareLink">
                {{ shareCopied ? '已复制' : '分享' }}
              </button>
            </template>
            <span v-else class="channel-label channel-label-warn">
              {{ channelState.message || '当前链接未携带有效推广码，仍可浏览资讯或留言联系客服' }}
            </span>
            <span class="channel-spark" aria-hidden="true">✦</span>
          </div>
          <span class="channel-divider" aria-hidden="true"></span>
        </div>
      </section>

      <!-- 区块 3：6 项核心功能快捷入口（移动端 3×2，PC 端 6×1，统一 3D 航海道具图标） -->
      <section class="card-surface quick-grid-card" aria-label="快捷功能导航">
        <nav class="quick-grid">
          <button type="button" class="quick-cell" @click="goMemberRoute('/user/cashier')">
            <img
              src="/images/landing/icon-recharge.webp"
              alt=""
              class="quick-prop-icon"
              width="48"
              height="48"
              decoding="async"
            />
            <span class="quick-title">会员充值</span>
          </button>

          <NuxtLink to="/user/cdk-redeem" class="quick-cell">
            <img
              src="/images/landing/icon-cdk.webp"
              alt=""
              class="quick-prop-icon"
              width="48"
              height="48"
              decoding="async"
            />
            <span class="quick-title">CDK兑换</span>
          </NuxtLink>

          <button type="button" class="quick-cell" @click="goMemberRoute('/user/mall')">
            <img
              src="/images/landing/icon-mall.webp"
              alt=""
              class="quick-prop-icon"
              width="48"
              height="48"
              decoding="async"
            />
            <span class="quick-title">礼包商城</span>
          </button>

          <button
            type="button"
            class="quick-cell"
            @click="isPlayerLoggedIn ? router.push('/user/benefits') : scrollToSection('benefits')"
          >
            <img
              src="/images/landing/icon-card.webp"
              alt=""
              class="quick-prop-icon"
              width="48"
              height="48"
              decoding="async"
            />
            <span class="quick-title">月卡权益</span>
          </button>

          <button type="button" class="quick-cell" @click="openContactCenter()">
            <img
              src="/images/landing/icon-service.webp"
              alt=""
              class="quick-prop-icon"
              width="48"
              height="48"
              decoding="async"
            />
            <span class="quick-title">联系客服</span>
          </button>

          <button type="button" class="quick-cell" @click="scrollToSection('register')">
            <img
              src="/images/landing/icon-register.webp"
              alt=""
              class="quick-prop-icon"
              width="48"
              height="48"
              decoding="async"
            />
            <span class="quick-title">账号注册</span>
          </button>
        </nav>
      </section>

      <!-- 核心转化区（移动端垂直流，PC 端左注册 + 右福利与公告双栏均衡排布） -->
      <div class="core-conversion-layout">
        <!-- 区块 4：快速注册表单模块（移动端标准单列表单，标签在上、输入框 >= 16px 防 Safari 放大） -->
        <section id="register" class="card-surface register-card" aria-labelledby="register-heading">
          <div class="register-head">
            <div class="section-heading-group">
              <span class="section-icon-blue" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M15 19a6 6 0 0 0-12 0M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm10-3v6m-3-3h6" />
                </svg>
              </span>
              <h2 id="register-heading" class="section-title">快速注册</h2>
            </div>

            <!-- 右上角柔和海岸灯塔水彩装饰 SVG -->
            <svg class="register-coastal-decor" viewBox="0 0 140 44" width="140" height="44" aria-hidden="true">
              <path d="M0 38 Q30 24 62 32 T140 28 L140 44 L0 44 Z" fill="#E3F2FC" />
              <path d="M18 39 Q55 29 94 36 T140 34 L140 44 L18 44 Z" fill="#CFE7F8" opacity="0.7" />
              <path d="M110 30 L113 12 L119 12 L122 30 Z" fill="#B5D8F2" />
              <rect x="112" y="9" width="8" height="3.5" rx="1" fill="#7FB8E3" />
              <path d="M111 9 L116 4 L121 9 Z" fill="#5D9FD3" />
              <circle cx="116" cy="11" r="1.4" fill="#FFBE55" />
            </svg>
          </div>

          <!-- 已登录状态提示卡（绝不自动登出，保留完整自由度） -->
          <div v-if="isPlayerLoggedIn" class="logged-panel">
            <div class="logged-panel-top">
              <div class="logged-avatar">{{ loggedUsername.charAt(0).toUpperCase() || 'U' }}</div>
              <div class="logged-panel-meta">
                <p class="logged-panel-title">当前已登录：<strong>{{ loggedUsername }}</strong></p>
                <p class="logged-panel-sub">
                  平台币余额：<strong>{{ formatCoins(loggedBalance) }}</strong> · 登录状态已安全保留
                </p>
              </div>
            </div>
            <div class="logged-panel-actions">
              <NuxtLink to="/user/home" class="btn-solid-orange btn-md">进入会员中心</NuxtLink>
              <NuxtLink to="/user/cashier" class="btn-solid-navy btn-md">立即充值</NuxtLink>
              <button
                type="button"
                class="btn-outline-sea btn-md"
                @click="showRegisterWhileLoggedIn = !showRegisterWhileLoggedIn"
              >
                {{ showRegisterWhileLoggedIn ? '收起注册表单' : '注册其他账号' }}
              </button>
            </div>
          </div>

          <!-- 无效推广渠道提醒 -->
          <div
            v-if="(!isPlayerLoggedIn || showRegisterWhileLoggedIn) && !configLoading && !channelState.valid"
            class="alert-box alert-danger"
            role="alert"
          >
            <span>{{ channelState.message || '该推广链接无效或缺少代理码，暂时无法注册。如有需要请点击下方联系客服留言获取。' }}</span>
          </div>

          <!-- 语义化快速注册表单 -->
          <form
            v-if="!isPlayerLoggedIn || showRegisterWhileLoggedIn"
            class="reg-form"
            aria-labelledby="register-heading"
            novalidate
            @submit.prevent="handleRegister"
          >
            <div class="form-row">
              <label for="reg-username" class="form-label">用户名</label>
              <div class="input-box" :class="{ 'has-error': regFieldError === 'username' }">
                <input
                  id="reg-username"
                  ref="regUsernameRef"
                  v-model="regForm.username"
                  type="text"
                  class="form-input"
                  placeholder="请输入用户名（3-32位字母、数字或下划线）"
                  maxlength="32"
                  autocomplete="username"
                  autocorrect="off"
                  autocapitalize="none"
                  spellcheck="false"
                  enterkeyhint="next"
                  :aria-invalid="regFieldError === 'username' ? 'true' : undefined"
                  :disabled="regLoading || !channelState.valid"
                  required
                />
              </div>
            </div>

            <div class="form-row">
              <label for="reg-password" class="form-label">登录密码</label>
              <div class="input-box" :class="{ 'has-error': regFieldError === 'password' }">
                <input
                  id="reg-password"
                  ref="regPasswordRef"
                  v-model="regForm.password"
                  :type="showRegPwd ? 'text' : 'password'"
                  class="form-input"
                  placeholder="请输入登录密码（至少6位，建议字母+数字）"
                  maxlength="64"
                  autocomplete="new-password"
                  autocorrect="off"
                  autocapitalize="none"
                  spellcheck="false"
                  enterkeyhint="next"
                  :aria-invalid="regFieldError === 'password' ? 'true' : undefined"
                  :disabled="regLoading || !channelState.valid"
                  required
                />
                <button
                  type="button"
                  class="pwd-toggle-btn"
                  :aria-pressed="showRegPwd"
                  :aria-label="showRegPwd ? '隐藏登录密码' : '显示登录密码'"
                  @click="showRegPwd = !showRegPwd"
                >
                  <svg v-if="showRegPwd" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M2.2 12s3.8-6.5 9.8-6.5S21.8 12 21.8 12s-3.8 6.5-9.8 6.5S2.2 12 2.2 12Z" />
                    <circle cx="12" cy="12" r="2.8" />
                  </svg>
                  <svg v-else viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M3 3l18 18M10.6 10.6a2.5 2.5 0 0 0 3.5 3.5M9.4 5.5A10.2 10.2 0 0 1 12 5.2c6 0 9.8 6.8 9.8 6.8a18.2 18.2 0 0 1-3.4 4.1M6.3 6.9A18.4 18.4 0 0 0 2.2 12s3.8 6.8 9.8 6.8c1.5 0 2.9-.3 4.1-.9" />
                  </svg>
                </button>
              </div>
            </div>

            <div class="form-row">
              <label for="reg-confirm" class="form-label">确认密码</label>
              <div class="input-box" :class="{ 'has-error': regFieldError === 'confirm' || isConfirmMismatch }">
                <input
                  id="reg-confirm"
                  ref="regConfirmRef"
                  v-model="regForm.confirmPassword"
                  :type="showRegConfirmPwd ? 'text' : 'password'"
                  class="form-input"
                  placeholder="请再次输入登录密码"
                  maxlength="64"
                  autocomplete="new-password"
                  autocorrect="off"
                  autocapitalize="none"
                  spellcheck="false"
                  enterkeyhint="next"
                  :aria-invalid="regFieldError === 'confirm' || isConfirmMismatch ? 'true' : undefined"
                  :disabled="regLoading || !channelState.valid"
                  required
                />
                <button
                  type="button"
                  class="pwd-toggle-btn"
                  :aria-pressed="showRegConfirmPwd"
                  :aria-label="showRegConfirmPwd ? '隐藏确认密码' : '显示确认密码'"
                  @click="showRegConfirmPwd = !showRegConfirmPwd"
                >
                  <svg v-if="showRegConfirmPwd" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M2.2 12s3.8-6.5 9.8-6.5S21.8 12 21.8 12s-3.8 6.5-9.8 6.5S2.2 12 2.2 12Z" />
                    <circle cx="12" cy="12" r="2.8" />
                  </svg>
                  <svg v-else viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M3 3l18 18M10.6 10.6a2.5 2.5 0 0 0 3.5 3.5M9.4 5.5A10.2 10.2 0 0 1 12 5.2c6 0 9.8 6.8 9.8 6.8a18.2 18.2 0 0 1-3.4 4.1M6.3 6.9A18.4 18.4 0 0 0 2.2 12s3.8 6.8 9.8 6.8c1.5 0 2.9-.3 4.1-.9" />
                  </svg>
                </button>
              </div>
              <p v-if="isConfirmMismatch" class="inline-err-hint" role="alert">
                两次输入的密码不一致
              </p>
            </div>

            <div class="form-row">
              <label for="reg-captcha" class="form-label">图形验证码</label>
              <div class="captcha-inline">
                <div class="input-box captcha-field-box" :class="{ 'has-error': regFieldError === 'captcha' }">
                  <input
                    id="reg-captcha"
                    ref="regCaptchaRef"
                    v-model="regForm.captchaInput"
                    type="text"
                    class="form-input captcha-code-input"
                    placeholder="请输入右侧4位验证码"
                    maxlength="4"
                    autocomplete="off"
                    autocorrect="off"
                    autocapitalize="none"
                    spellcheck="false"
                    enterkeyhint="done"
                    :aria-invalid="regFieldError === 'captcha' ? 'true' : undefined"
                    :disabled="regLoading || !channelState.valid || regCaptcha.loading"
                    required
                  />
                </div>
                <button
                  type="button"
                  class="captcha-img-btn"
                  :title="regCaptcha.error ? '点击重试验证码' : '看不清？点击刷新验证码'"
                  aria-label="刷新注册图形验证码"
                  @click="fetchRegCaptcha"
                >
                  <img
                    v-if="regCaptcha.image"
                    :src="regCaptcha.image"
                    class="captcha-graphic"
                    alt="注册图形验证码"
                    draggable="false"
                  />
                  <span v-else class="captcha-fallback">
                    {{ regCaptcha.error ? '点击重试' : '加载中...' }}
                  </span>
                </button>
              </div>
            </div>

            <div class="form-row">
              <label for="reg-channel" class="form-label">推广渠道</label>
              <div class="input-box input-box-readonly">
                <input
                  id="reg-channel"
                  type="text"
                  class="form-input form-input-readonly"
                  :value="channelInputDisplay"
                  readonly
                  aria-readonly="true"
                />
                <span class="channel-badge-chip" :class="channelState.valid ? 'chip-ok' : 'chip-warn'">
                  {{ channelState.valid ? '自动绑定' : '需有效链接' }}
                </span>
              </div>
            </div>

            <div v-if="regErrorMsg" class="alert-box alert-danger" role="alert">
              <span>{{ regErrorMsg }}</span>
            </div>

            <button
              type="submit"
              class="btn-submit-orange"
              :disabled="regLoading || configLoading || !channelState.valid"
            >
              <span v-if="!regLoading">立即注册</span>
              <span v-else>正在提交注册...</span>
            </button>

            <div v-if="!isPlayerLoggedIn" class="reg-footer-hint">
              <span>已有账号？</span>
              <NuxtLink to="/user/login" class="inline-link">直接登录会员中心</NuxtLink>
            </div>
          </form>
        </section>

        <!-- 右侧堆栈（PC 端与快速注册并排；移动端紧跟在快速注册之后） -->
        <div class="side-conversion-stack">
          <!-- 区块 5：会员专属福利（畅玩月卡 + 荣耀终身卡，实时读取后端 benefits 接口数值） -->
          <section id="benefits" class="benefits-section" aria-label="会员专属福利">
            <div class="vip-cards-grid">
              <button
                type="button"
                class="vip-card vip-card-monthly"
                @click="isPlayerLoggedIn ? router.push('/user/benefits') : openBenefitsDialog()"
              >
                <img
                  src="/images/landing/vip-monthly.webp"
                  alt=""
                  class="vip-card-bg"
                  width="720"
                  height="405"
                  loading="lazy"
                  decoding="async"
                />
                <span class="vip-card-scrim vip-scrim-blue" aria-hidden="true"></span>
                <div class="vip-card-content">
                  <h2 class="vip-card-title">畅玩月卡</h2>
                  <p class="vip-card-desc">
                    每日领 <strong class="vip-num-blue">{{ benefits.monthly_card.daily_coins }}</strong> 平台币
                  </p>
                  <p class="vip-card-meta">连续 {{ benefits.monthly_card.days }} 天可领</p>
                  <span class="vip-price-pill">¥{{ benefits.monthly_card.price }}</span>
                </div>
              </button>

              <button
                type="button"
                class="vip-card vip-card-lifetime"
                @click="isPlayerLoggedIn ? router.push('/user/benefits') : openBenefitsDialog()"
              >
                <img
                  src="/images/landing/vip-lifetime.webp"
                  alt=""
                  class="vip-card-bg"
                  width="720"
                  height="405"
                  loading="lazy"
                  decoding="async"
                />
                <span class="vip-card-scrim vip-scrim-gold" aria-hidden="true"></span>
                <div class="vip-card-content">
                  <h2 class="vip-card-title vip-title-gold">荣耀终身卡</h2>
                  <p class="vip-card-desc">
                    每日领 <strong class="vip-num-gold">{{ benefits.lifetime_card.daily_coins }}</strong> 平台币
                  </p>
                  <p class="vip-card-meta">永久有效 · 每日可领</p>
                  <span class="vip-price-pill">¥{{ benefits.lifetime_card.price }}</span>
                </div>
              </button>
            </div>
          </section>

          <!-- 区块 6：最新公告（完全基于真实 landing-config 数据，不虚构假活动/假日期） -->
          <section id="notice" class="card-surface notice-card" aria-labelledby="notice-heading">
            <div class="notice-head">
              <div class="section-heading-group">
                <span class="notice-megaphone" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M3 11v2a2 2 0 0 0 2 2h2l5 4V5L7 9H5a2 2 0 0 0-2 2Zm13.5-2.5a5 5 0 0 1 0 7m2.8-9.5a8.5 8.5 0 0 1 0 12" />
                  </svg>
                </span>
                <h2 id="notice-heading" class="section-title-sm">最新公告</h2>
              </div>
              <button type="button" class="more-link-btn" @click="openNoticeDialog(0)">
                <span>查看更多</span>
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M6 3.5 10.5 8 6 12.5" />
                </svg>
              </button>
            </div>

            <ul class="notice-list">
              <li v-for="(item, idx) in realNoticeEntries" :key="item.key" class="notice-row">
                <button type="button" class="notice-row-btn" @click="openNoticeDialog(idx)">
                  <span class="notice-dot" aria-hidden="true"></span>
                  <span class="notice-row-title">{{ item.title }}</span>
                  <svg class="notice-chevron" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M6 3.5 10.5 8 6 12.5" />
                  </svg>
                </button>
              </li>
            </ul>
          </section>
        </div>
      </div>

      <!-- 区块 7：星石大版本 · 航海新篇章（6 张版本特色横向可滑动卡片轮播，带无障碍控制与指示点） -->
      <section
        id="features"
        class="features-section"
        role="region"
        aria-roledescription="carousel"
        aria-labelledby="features-heading"
      >
        <div class="features-head">
          <div class="section-heading-group">
            <span class="features-helm-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none">
                <circle cx="12" cy="12" r="7" stroke="#D98A1A" stroke-width="2.1" />
                <circle cx="12" cy="12" r="2.6" fill="#168AC7" stroke="#E8A938" stroke-width="1.4" />
                <path
                  d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22M4.9 4.9l2.5 2.5M16.6 16.6l2.5 2.5M19.1 4.9l-2.5 2.5M7.4 16.6l-2.5 2.5"
                  stroke="#C97B12"
                  stroke-width="1.8"
                  stroke-linecap="round"
                />
              </svg>
            </span>
            <h2 id="features-heading" class="section-title">星石大版本 · 航海新篇章</h2>
          </div>

          <div class="carousel-controls">
            <button
              type="button"
              class="carousel-arrow-btn"
              :disabled="activeFeatureIndex <= 0"
              aria-label="上一张版本特色"
              @click="stepFeatureSlide(-1)"
            >
              <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M10 3.5 5.5 8 10 12.5" />
              </svg>
            </button>
            <button
              type="button"
              class="carousel-arrow-btn"
              :disabled="activeFeatureIndex >= featureSlides.length - 1"
              aria-label="下一张版本特色"
              @click="stepFeatureSlide(1)"
            >
              <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M6 3.5 10.5 8 6 12.5" />
              </svg>
            </button>
          </div>
        </div>

        <p class="sr-only" role="status" aria-live="polite">
          当前展示第 {{ activeFeatureIndex + 1 }} 项，共 {{ featureSlides.length }} 项：{{ featureSlides[activeFeatureIndex]?.title }}
        </p>

        <div
          ref="featureTrackRef"
          class="feature-carousel-track"
          tabindex="0"
          aria-label="星石大版本核心特色列表，支持左右滑动浏览"
          @scroll.passive="onFeatureTrackScroll"
          @keydown.left.prevent="stepFeatureSlide(-1)"
          @keydown.right.prevent="stepFeatureSlide(1)"
        >
          <article
            v-for="(feat, idx) in featureSlides"
            :key="feat.id"
            class="feature-slide-card"
            role="group"
            aria-roledescription="slide"
            :aria-label="`${idx + 1} / ${featureSlides.length}：${feat.title}`"
          >
            <img
              :src="feat.image"
              :alt="`${feat.title}：${feat.highlight}`"
              class="feature-slide-img"
              width="960"
              height="540"
              :loading="idx === 0 ? 'eager' : 'lazy'"
              :fetchpriority="idx === 0 ? 'auto' : 'low'"
              decoding="async"
            />
            <div class="feature-slide-scrim" aria-hidden="true"></div>
            <div class="feature-slide-copy">
              <span class="feature-tag">{{ feat.tag }}</span>
              <h3 class="feature-title">{{ feat.title }}</h3>
              <p class="feature-highlight">{{ feat.highlight }}</p>
              <p class="feature-desc">{{ feat.desc }}</p>
            </div>
          </article>
        </div>

        <!-- 指示点（支持点击跳转，当前态用宽度 + 颜色双重标识） -->
        <div class="carousel-dots" aria-label="选择版本特色卡片">
          <button
            v-for="(feat, idx) in featureSlides"
            :key="feat.id"
            type="button"
            class="carousel-dot-hit"
            :aria-label="`切换到第 ${idx + 1} 项：${feat.title}`"
            :aria-current="activeFeatureIndex === idx ? 'true' : undefined"
            @click="scrollToFeatureSlide(idx)"
          >
            <span class="carousel-dot-bar" :class="{ active: activeFeatureIndex === idx }"></span>
          </button>
        </div>
      </section>

      <!-- 区块 8：玩家服务中心 & 留言板（移动端默认折叠为精简入口条，点击平滑展开完整客服表单） -->
      <section id="contact" class="card-surface service-section" aria-labelledby="contact-heading">
        <button
          type="button"
          class="service-summary-bar"
          :aria-expanded="contactExpanded"
          aria-controls="contact-panel"
          @click="contactExpanded = !contactExpanded"
        >
          <div class="service-summary-left">
            <span class="service-headset-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4 14v-2a8 8 0 1 1 16 0v2" />
                <rect x="2" y="13" width="4" height="6" rx="1.5" />
                <rect x="18" y="13" width="4" height="6" rx="1.5" />
                <path d="M18 19a3 3 0 0 1-3 3h-3" />
              </svg>
            </span>
            <div class="service-summary-text">
              <h2 id="contact-heading" class="service-title">玩家服务中心</h2>
              <p class="service-hint">如在游戏中遇到问题，欢迎随时联系我们！</p>
            </div>
          </div>
          <span class="service-toggle-chevron" :class="{ rotated: contactExpanded }" aria-hidden="true">
            <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M6 3.5 10.5 8 6 12.5" />
            </svg>
          </span>
        </button>

        <!-- 展开后的完整官方留言与客服面板 -->
        <div v-show="contactExpanded" id="contact-panel" class="service-panel">
          <div class="contact-grid">
            <aside class="contact-aside">
              <div class="aside-card aside-card-blue">
                <h3 class="aside-title">官方直连保障</h3>
                <ul class="aside-points">
                  <li>留言直达官方运营后台，无需排队等待</li>
                  <li><strong>隐私保护：</strong>您的联系方式仅官方客服回访可见，绝不对外公开</li>
                  <li>支持安装包获取、账号找回、充值核查与代理合作咨询</li>
                </ul>
              </div>

              <!-- 仅展示真实后台配置的 kefu_line，绝不编造虚假电话或邮箱 -->
              <div v-if="contactInfo.kefu_line" class="aside-card aside-card-gold">
                <h3 class="aside-title">在线客服快捷通道</h3>
                <p class="aside-kefu-text">{{ contactInfo.kefu_line }}</p>
                <div class="aside-kefu-actions">
                  <a
                    v-if="isHttpUrl(contactInfo.kefu_line)"
                    :href="contactInfo.kefu_line"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="btn-solid-orange btn-sm"
                  >
                    直接打开客服
                  </a>
                  <button
                    type="button"
                    class="btn-outline-sea btn-sm"
                    @click="copyKefuContact"
                  >
                    {{ kefuCopied ? '已复制 ✓' : '复制联系方式' }}
                  </button>
                </div>
              </div>

              <div class="aside-card">
                <h3 class="aside-title">常见问题一键选择</h3>
                <div class="quick-topic-list">
                  <button
                    type="button"
                    class="quick-topic-btn"
                    @click="prefillFeedbackTopic('download', '你好，我需要获取最新游戏安装包及安装指导。')"
                  >
                    获取最新安装包
                  </button>
                  <button
                    type="button"
                    class="quick-topic-btn"
                    @click="prefillFeedbackTopic('payment', '你好，想咨询首充返利、月卡或终身卡福利详情。')"
                  >
                    咨询充值与福利
                  </button>
                  <button
                    type="button"
                    class="quick-topic-btn"
                    @click="prefillFeedbackTopic('agent', '你好，我想咨询游戏推广代理合作政策。')"
                  >
                    代理合作咨询
                  </button>
                </div>
              </div>
            </aside>

            <div class="contact-form-wrap">
              <!-- 提交成功回执卡 -->
              <div v-if="fbSuccessTicket" class="feedback-success-card" role="status" aria-live="polite">
                <div class="success-badge-circle" aria-hidden="true">✓</div>
                <h3 class="success-heading">留言已收到，我们将尽快联系您！</h3>
                <p class="success-sub">
                  您的反馈已加密直达官方运营团队，请留意您留下的联系方式好友申请或回访。
                </p>
                <div class="ticket-pill">
                  <span class="ticket-label">回执单号</span>
                  <code class="ticket-code">{{ fbSuccessTicket }}</code>
                  <button type="button" class="channel-copy-btn" @click="copyTicketNo">
                    {{ ticketCopied ? '已复制 ✓' : '复制' }}
                  </button>
                </div>
                <button type="button" class="btn-solid-navy btn-md" @click="resetFeedbackForm">
                  继续提交新留言
                </button>
              </div>

              <!-- 玩家留言表单 -->
              <form v-else class="reg-form" novalidate @submit.prevent="handleFeedbackSubmit">
                <div class="form-row">
                  <span id="fb-category-label" class="form-label">咨询分类</span>
                  <div class="pill-radio-group" role="radiogroup" aria-labelledby="fb-category-label">
                    <button
                      v-for="cat in feedbackCategories"
                      :key="cat.value"
                      type="button"
                      role="radio"
                      :aria-checked="fbForm.category === cat.value"
                      class="pill-choice"
                      :class="{ active: fbForm.category === cat.value }"
                      @click="fbForm.category = cat.value"
                    >
                      {{ cat.label }}
                    </button>
                  </div>
                </div>

                <div class="contact-split-row">
                  <div class="form-row contact-type-col">
                    <label for="fb-contact-type" class="form-label">联系方式</label>
                    <div class="input-box">
                      <select
                        id="fb-contact-type"
                        v-model="fbForm.contact_type"
                        class="form-input form-select"
                        :disabled="fbLoading"
                      >
                        <option v-for="ct in contactTypes" :key="ct.value" :value="ct.value">
                          {{ ct.label }}
                        </option>
                      </select>
                    </div>
                  </div>

                  <div class="form-row contact-val-col">
                    <label for="fb-contact-val" class="form-label">联系号码</label>
                    <div class="input-box">
                      <input
                        id="fb-contact-val"
                        v-model="fbForm.contact_value"
                        type="text"
                        :inputmode="fbForm.contact_type === 'phone' || fbForm.contact_type === 'qq' ? 'tel' : 'text'"
                        class="form-input"
                        :placeholder="currentContactPlaceholder"
                        maxlength="100"
                        :disabled="fbLoading"
                        required
                      />
                    </div>
                  </div>
                </div>

                <div class="form-row">
                  <label for="fb-account-hint" class="form-label">
                    游戏账号 / 角色名 <span class="opt-hint">（选填）</span>
                  </label>
                  <div class="input-box">
                    <input
                      id="fb-account-hint"
                      v-model="fbForm.account_hint"
                      type="text"
                      class="form-input"
                      placeholder="如已有账号可填写，方便客服更快核对信息"
                      maxlength="100"
                      :disabled="fbLoading"
                    />
                  </div>
                </div>

                <div class="form-row">
                  <div class="label-split">
                    <label for="fb-content" class="form-label">留言内容</label>
                    <span class="char-counter">{{ fbForm.content.trim().length }} / 500</span>
                  </div>
                  <div class="textarea-box">
                    <textarea
                      id="fb-content"
                      v-model="fbForm.content"
                      class="form-textarea"
                      rows="4"
                      maxlength="500"
                      placeholder="请简要描述您遇到的问题或需求（至少 5 个字）..."
                      :disabled="fbLoading"
                      required
                    ></textarea>
                  </div>
                </div>

                <div class="form-row">
                  <label for="fb-captcha" class="form-label">图形验证码</label>
                  <div class="captcha-inline">
                    <div class="input-box captcha-field-box">
                      <input
                        id="fb-captcha"
                        v-model="fbForm.captchaInput"
                        type="text"
                        class="form-input captcha-code-input"
                        placeholder="请输入右侧4位验证码"
                        maxlength="4"
                        autocomplete="off"
                        autocorrect="off"
                        autocapitalize="none"
                        spellcheck="false"
                        :disabled="fbLoading || fbCaptcha.loading"
                        required
                      />
                    </div>
                    <button
                      type="button"
                      class="captcha-img-btn"
                      :title="fbCaptcha.error ? '点击重试' : '点击刷新验证码'"
                      aria-label="刷新留言验证码"
                      @click="fetchFbCaptcha"
                    >
                      <img
                        v-if="fbCaptcha.image"
                        :src="fbCaptcha.image"
                        class="captcha-graphic"
                        alt="留言图形验证码"
                        draggable="false"
                      />
                      <span v-else class="captcha-fallback">
                        {{ fbCaptcha.error ? '点击重试' : '加载中...' }}
                      </span>
                    </button>
                  </div>
                </div>

                <div v-if="fbErrorMsg" class="alert-box alert-danger" role="alert">
                  <span>{{ fbErrorMsg }}</span>
                </div>

                <button
                  type="submit"
                  class="btn-submit-orange"
                  :disabled="fbLoading"
                >
                  <span v-if="!fbLoading">提交留言，等待官方回访</span>
                  <span v-else>正在提交留言...</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      </section>
    </main>

    <!-- 轻量化页脚 -->
    <footer class="site-footer">
      <div class="container footer-inner">
        <p class="footer-copy">{{ displayBrandName }} · 官方推广与会员服务中心</p>
        <div class="footer-links">
          <button type="button" class="footer-link-btn" @click="scrollToSection('top')">回到顶部</button>
          <NuxtLink to="/user/login" class="footer-link-btn">会员登录</NuxtLink>
          <NuxtLink to="/user/cdk-redeem" class="footer-link-btn">CDK兑换</NuxtLink>
          <button type="button" class="footer-link-btn" @click="openContactCenter()">联系客服</button>
        </div>
      </div>
    </footer>

    <!-- 移动端底部固定行动栏（PC 端自动隐藏，输入聚焦时自动退让不遮挡键盘） -->
    <nav
      class="mobile-bottom-bar"
      :class="{ 'bar-hidden-on-input': isInputFocused }"
      aria-label="移动端快捷操作栏"
    >
      <button type="button" class="mbar-item" @click="scrollToSection('top')">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
          <path d="M12 3.2 3 10.6h2.4V20h5v-5.5h3.2V20h5v-9.4H21L12 3.2Z" />
        </svg>
        <span>首页</span>
      </button>

      <button type="button" class="mbar-download-btn" @click="openDownloadDialog">
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" />
        </svg>
        <span>下载游戏</span>
      </button>

      <button type="button" class="mbar-item" @click="openContactCenter()">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 14v-2a8 8 0 1 1 16 0v2" />
          <rect x="2" y="13" width="4" height="6" rx="1.5" />
          <rect x="18" y="13" width="4" height="6" rx="1.5" />
          <path d="M18 19a3 3 0 0 1-3 3h-3" />
        </svg>
        <span>联系客服</span>
      </button>
    </nav>

    <!-- 原生 Dialog 1：客户端下载弹窗（直接读取后台 Games 表配置） -->
    <dialog
      ref="downloadDialogRef"
      class="native-dialog"
      aria-labelledby="download-dialog-title"
      @click="handleDialogBackdropClick($event, downloadDialogRef)"
    >
      <div class="dialog-panel">
        <div class="dialog-head">
          <h3 id="download-dialog-title" class="dialog-title">下载 {{ displayBrandName }} 客户端</h3>
          <button type="button" class="dialog-close-btn" aria-label="关闭弹窗" @click="closeDialog(downloadDialogRef)">
            ✕
          </button>
        </div>

        <p class="dialog-lead">
          请选择您的设备系统直接下载或安装客户端，安装后使用本页注册的账号密码即可登录游戏。
        </p>

        <div v-if="clientEnv.isWeChatOrQQ" class="dialog-tip dialog-tip-warn" role="status">
          检测到当前在微信 / QQ 内置浏览器中打开，系统会拦截直接下载与安装。请点击右上角「⋯」选择在
          <strong>{{ clientEnv.isIos ? 'Safari 浏览器' : '系统浏览器' }}</strong>中打开本页后再点下载。
        </div>

        <div class="download-options">
          <div class="download-row" :class="{ 'download-row-recommended': clientEnv.isAndroid }">
            <div class="download-row-meta">
              <span class="dl-badge dl-badge-android" aria-hidden="true">APK</span>
              <div>
                <p class="dl-title">
                  Android 安卓版
                  <span v-if="clientEnv.isAndroid" class="dl-rec-tag">当前设备</span>
                </p>
                <p class="dl-sub">
                  {{
                    safeAndroidDownloadUrl
                      ? (isDirectDownloadUrl(safeAndroidDownloadUrl) ? '点击直接下载最新安卓 APK 安装包' : '官方最新安卓安装包')
                      : '暂未配置公开直链'
                  }}
                </p>
              </div>
            </div>
            <div class="download-row-actions">
              <a
                v-if="safeAndroidDownloadUrl"
                :href="safeAndroidDownloadUrl"
                :target="isDirectDownloadUrl(safeAndroidDownloadUrl) ? undefined : '_blank'"
                rel="noopener noreferrer"
                class="btn-solid-orange btn-sm"
                @click="handleDownloadClick($event, 'android')"
              >
                立即下载
              </a>
              <button
                v-if="safeAndroidDownloadUrl"
                type="button"
                class="btn-outline-sea btn-sm"
                @click="copyDownloadUrl(safeAndroidDownloadUrl, 'android')"
              >
                {{ copiedDl === 'android' ? '已复制 ✓' : '复制' }}
              </button>
              <button
                v-else
                type="button"
                class="btn-outline-sea btn-sm"
                @click="goAskDownload('Android 安卓客户端')"
              >
                留言获取
              </button>
            </div>
          </div>

          <div class="download-row" :class="{ 'download-row-recommended': clientEnv.isIos }">
            <div class="download-row-meta">
              <span class="dl-badge dl-badge-ios" aria-hidden="true">iOS</span>
              <div>
                <p class="dl-title">
                  iOS 苹果版
                  <span v-if="clientEnv.isIos" class="dl-rec-tag">当前设备</span>
                </p>
                <p class="dl-sub">
                  {{
                    safeIosDownloadUrl
                      ? (isIosManifestUrl(safeIosDownloadUrl) ? 'Safari 点击直接弹出系统安装，不跳转网页' : '官方最新 iOS 安装入口')
                      : '暂未配置公开直链'
                  }}
                </p>
              </div>
            </div>
            <div class="download-row-actions">
              <a
                v-if="safeIosDownloadUrl"
                :href="safeIosDownloadUrl"
                :target="isDirectDownloadUrl(safeIosDownloadUrl) ? undefined : '_blank'"
                :rel="isIosManifestUrl(safeIosDownloadUrl) ? undefined : 'noopener noreferrer'"
                class="btn-solid-orange btn-sm"
                @click="handleDownloadClick($event, 'ios')"
              >
                {{ isIosManifestUrl(safeIosDownloadUrl) ? '立即安装' : '立即下载' }}
              </a>
              <button
                v-if="safeIosDownloadUrl"
                type="button"
                class="btn-outline-sea btn-sm"
                @click="copyDownloadUrl(safeIosDownloadUrl, 'ios')"
              >
                {{ copiedDl === 'ios' ? '已复制 ✓' : '复制' }}
              </button>
              <button
                v-else
                type="button"
                class="btn-outline-sea btn-sm"
                @click="goAskDownload('iOS 苹果客户端')"
              >
                留言获取
              </button>
            </div>
          </div>
        </div>

        <div
          v-if="downloadFeedback"
          class="dialog-tip"
          :class="{ 'dialog-tip-info': downloadFeedback.tone === 'info', 'dialog-tip-warn': downloadFeedback.tone === 'warn' }"
          role="status"
        >
          {{ downloadFeedback.text }}
        </div>

        <div v-if="!safeAndroidDownloadUrl && !safeIosDownloadUrl" class="dialog-tip">
          提示：当前未在后台配置公开直链，点击上方「留言获取」即可快速联系官方客服获取最新安装包。
        </div>
      </div>
    </dialog>

    <!-- 原生 Dialog 2：注册成功双 CTA 引导弹窗 -->
    <dialog
      ref="regSuccessDialogRef"
      class="native-dialog"
      aria-labelledby="reg-success-title"
      @click="handleDialogBackdropClick($event, regSuccessDialogRef)"
    >
      <div class="dialog-panel dialog-center">
        <div class="success-badge-circle success-badge-lg" aria-hidden="true">✓</div>
        <h3 id="reg-success-title" class="dialog-title">账号注册成功！</h3>
        <p class="dialog-lead">
          恭喜您成功创建账号 <strong>{{ lastRegisteredUsername }}</strong>！<br />
          请下载游戏客户端登录，或前往会员中心查看月卡与直充福利。
        </p>
        <div class="dialog-cta-stack">
          <button
            type="button"
            class="btn-submit-orange"
            @click="switchSuccessToDownload"
          >
            立即下载客户端
          </button>
          <button
            type="button"
            class="btn-solid-navy btn-block"
            @click="goToLoginAfterRegister"
          >
            前往会员中心登录
          </button>
          <button
            type="button"
            class="btn-ghost-plain"
            @click="closeDialog(regSuccessDialogRef)"
          >
            留在本页继续浏览
          </button>
        </div>
      </div>
    </dialog>

    <!-- 原生 Dialog 3：会员福利与权益详情弹窗 -->
    <dialog
      ref="benefitsDialogRef"
      class="native-dialog"
      aria-labelledby="benefits-dialog-title"
      @click="handleDialogBackdropClick($event, benefitsDialogRef)"
    >
      <div class="dialog-panel">
        <div class="dialog-head">
          <h3 id="benefits-dialog-title" class="dialog-title">会员福利与充值说明</h3>
          <button type="button" class="dialog-close-btn" aria-label="关闭弹窗" @click="closeDialog(benefitsDialogRef)">
            ✕
          </button>
        </div>
        <div class="benefits-modal-body">
          <div class="benefit-summary-item">
            <strong>充值比例：</strong>1 元人民币 = {{ benefits.ptb_exchange_rate }} 平台币（实时自动到账）
          </div>
          <div class="benefit-summary-item">
            <strong>畅玩月卡（¥{{ benefits.monthly_card.price }}）：</strong>激活后每日领取 {{ benefits.monthly_card.daily_coins }} 平台币，连续 {{ benefits.monthly_card.days }} 天
          </div>
          <div class="benefit-summary-item">
            <strong>荣耀终身卡（¥{{ benefits.lifetime_card.price }}）：</strong>激活后永久每日领取 {{ benefits.lifetime_card.daily_coins }} 平台币
          </div>
          <p v-if="benefits.payment_message" class="benefit-extra-note">
            {{ benefits.payment_message }}
          </p>
        </div>
        <div class="dialog-cta-row">
          <button
            type="button"
            class="btn-solid-orange btn-md"
            @click="closeDialog(benefitsDialogRef); scrollToSection('register')"
          >
            先去注册账号
          </button>
          <NuxtLink to="/user/login" class="btn-solid-navy btn-md" @click="closeDialog(benefitsDialogRef)">
            已有账号去登录
          </NuxtLink>
        </div>
      </div>
    </dialog>

    <!-- 原生 Dialog 4：官方公告与游戏说明弹窗（严格展示后端真实数据） -->
    <dialog
      ref="noticeDialogRef"
      class="native-dialog"
      aria-labelledby="notice-dialog-title"
      @click="handleDialogBackdropClick($event, noticeDialogRef)"
    >
      <div class="dialog-panel">
        <div class="dialog-head">
          <h3 id="notice-dialog-title" class="dialog-title">官方公告与说明</h3>
          <button type="button" class="dialog-close-btn" aria-label="关闭弹窗" @click="closeDialog(noticeDialogRef)">
            ✕
          </button>
        </div>
        <div class="notice-modal-body">
          <div class="notice-modal-section" :class="{ highlighted: activeNoticeTab === 0 }">
            <h4 class="notice-modal-heading">最新官方公告</h4>
            <p class="notice-modal-text">{{ landing.notice }}</p>
          </div>
          <div class="notice-modal-section" :class="{ highlighted: activeNoticeTab === 1 }">
            <h4 class="notice-modal-heading">游戏简介</h4>
            <p class="notice-modal-text">{{ landing.intro }}</p>
          </div>
          <div class="notice-modal-section" :class="{ highlighted: activeNoticeTab === 2 }">
            <h4 class="notice-modal-heading">平台核心福利</h4>
            <ul class="notice-highlights-list">
              <li v-for="(line, i) in landing.highlights" :key="i">{{ line }}</li>
            </ul>
          </div>
        </div>
        <div class="dialog-cta-row">
          <button
            type="button"
            class="btn-solid-orange btn-md"
            @click="closeDialog(noticeDialogRef); openDownloadDialog()"
          >
            下载游戏
          </button>
          <button
            type="button"
            class="btn-outline-sea btn-md"
            @click="closeDialog(noticeDialogRef)"
          >
            我知道了
          </button>
        </div>
      </div>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '~/store/auth';
import {
  sanitizeDownloadUrl,
  isIosManifestUrl,
  isDirectDownloadUrl,
  detectClientEnv,
} from '~/utils/landingDownload';

definePageMeta({
  layout: 'auth',
});

interface BannerItem {
  image: string;
  title: string;
  subtitle: string;
}

interface FeatureSlide {
  id: string;
  tag: string;
  title: string;
  highlight: string;
  desc: string;
  image: string;
}

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();

// ---- 保留登录状态检查（绝不破坏当前玩家登录态） ----
const isPlayerLoggedIn = computed(() => Boolean(authStore.isLoggedIn && authStore.isUser));
const loggedUsername = computed(() => authStore.userInfo?.username || authStore.name || '玩家');
const loggedBalance = computed(() => Number(authStore.platformCoins || 0));
const showRegisterWhileLoggedIn = ref(false);

const formatCoins = (val: number) => Math.floor(Number(val || 0)).toString();

// ---- URL 参数 ----
const urlParams = reactive({
  channel_code: '',
  game_code: 'op',
  thirdparty_uid: '',
  extra_params: {} as Record<string, any>,
});

// ---- 落地页动态数据 ----
const configLoading = ref(true);

const gameInfo = reactive({
  game_code: 'op',
  game_name: '启航',
  icon_url: '/images/game-icon-op.png',
  supported_devices: 'All',
  android_download_url: '',
  ios_download_url: '',
  description: '',
});

const displayBrandName = computed(() => {
  const raw = String(gameInfo.game_name || '').trim();
  const isOp = !urlParams.game_code || urlParams.game_code.toLowerCase() === 'op';
  if (isOp && (!raw || raw === '启航')) {
    return '航海王启航1折BT版';
  }
  return raw || '航海王启航1折BT版';
});

const channelState = reactive({
  valid: false,
  is_active: false,
  message: '',
});

const channelInputDisplay = computed(() => {
  if (configLoading.value) return '正在校验专属推广渠道...';
  if (channelState.valid && urlParams.channel_code) {
    return `专属推广渠道 · ${urlParams.channel_code}`;
  }
  if (urlParams.channel_code) {
    return `渠道码 ${urlParams.channel_code}（未生效）`;
  }
  return '未携带推广渠道码';
});

const landing = reactive({
  banners: [
    {
      image: '/images/hero-banner-1.jpg',
      title: '伙伴集结 · 启航新世界',
      subtitle: '专属推广渠道注册，畅享福利与会员直充',
    },
    {
      image: '/images/hero-banner-2.jpg',
      title: '巅峰海战 · 强者对决',
      subtitle: '月卡每日领 648 平台币，终身卡永久畅享',
    },
  ] as BannerItem[],
  subtitle: '低门槛养成 · 高福利冒险',
  tags: ['伙伴养成', '航海冒险', '专属邀请'],
  intro:
    '创建专属航海账号，与伙伴一起踏上伟大航路。注册后使用同一账号密码登录配套游戏客户端，即可同步享受会员中心直充、月卡每日领币与专属客服服务。',
  notice:
    '请使用配套客户端登录。如遇下载安装、账号注册或充值福利问题，欢迎直接在下方「玩家服务中心」留言，运营团队将第一时间主动联系您。',
  highlights: [
    '月卡权益：每日可领 648 平台币，30 天超值续航',
    '终身卡权益：每日可领 500 平台币，永久有效',
    '直充便捷：支持支付宝 / 微信快速充值，自动秒到账',
    '专属客服：留言直达运营后台，一对一快速跟进',
  ],
});

const benefits = reactive({
  ptb_exchange_rate: 10,
  monthly_card: { price: 328, daily_coins: 648, days: 30 },
  lifetime_card: { price: 980, daily_coins: 500 },
  payment_message: '',
});

const contactInfo = reactive({
  kefu_line: '',
});

// ---- 公告精简列表（严格基于真实后端字段，绝不编造虚假日期或活动） ----
const realNoticeEntries = computed(() => {
  const shortNotice = landing.notice.length > 34 ? `${landing.notice.slice(0, 34)}…` : landing.notice;
  const shortIntro = landing.intro.length > 34 ? `${landing.intro.slice(0, 34)}…` : landing.intro;
  const firstHighlight =
    landing.highlights[0] ||
    `充值比例 1元 = ${benefits.ptb_exchange_rate} 平台币，会员福利自动同步`;
  return [
    { key: 'notice', title: `官方公告：${shortNotice}` },
    { key: 'intro', title: `游戏指引：${shortIntro}` },
    { key: 'perks', title: firstHighlight },
  ];
});

// ---- 星石大版本 · 6 张版本特色横向轮播 ----
const featureSlides: FeatureSlide[] = [
  {
    id: 'partners',
    tag: '巅峰阵容',
    title: '顶级伙伴集结',
    highlight: '五档路飞 · 四皇红发 · 五老星萨坦圣',
    desc: '巅峰阵容集结，开启全新战力时代',
    image: '/images/landing/feat-1.jpg',
  },
  {
    id: 'content',
    tag: '内容大扩容',
    title: '海量内容升级',
    highlight: '26位新增伙伴 · 92项新增功能入口',
    desc: '全新玩法全面拓展，更多养成体验',
    image: '/images/landing/feat-2.webp',
  },
  {
    id: 'starstone',
    tag: '核心系统',
    title: '全新养成系统',
    highlight: '魂玉 · 星石双核驱动',
    desc: '解锁核心养成体系，突破战力极限',
    image: '/images/landing/feat-3.webp',
  },
  {
    id: 'naval-war',
    tag: '热血对抗',
    title: '跨服海战',
    highlight: '跨服竞技 · 舰队争锋',
    desc: '跨服海域实时对抗，争夺海上霸主',
    image: '/images/landing/feat-4.webp',
  },
  {
    id: 'value-shop',
    tag: '一折特惠',
    title: '超值消费体验',
    highlight: 'UR/SSS直购 · 折扣商城',
    desc: '稀有伙伴直购，超值礼包随心挑选',
    image: '/images/landing/feat-5.webp',
  },
  {
    id: 'idle-growth',
    tag: '减负护肝',
    title: '轻松挂机养成',
    highlight: '挂机收益 · 一键扫荡',
    desc: '告别繁琐日常，轻松积累核心资源',
    image: '/images/landing/feat-6.webp',
  },
];

const featureTrackRef = ref<HTMLElement | null>(null);
const activeFeatureIndex = ref(0);
let featureScrollRaf = 0;
let featureScrollTimer: ReturnType<typeof setTimeout> | null = null;

function syncFeatureActiveIndex() {
  const track = featureTrackRef.value;
  if (!track) return;
  const cards = Array.from(track.querySelectorAll<HTMLElement>('.feature-slide-card'));
  if (!cards.length) return;

  const currentLeft = track.scrollLeft;
  let closestIdx = 0;
  let minDiff = Number.POSITIVE_INFINITY;
  cards.forEach((card, idx) => {
    const diff = Math.abs(card.offsetLeft - currentLeft);
    if (diff < minDiff) {
      minDiff = diff;
      closestIdx = idx;
    }
  });
  activeFeatureIndex.value = closestIdx;
}

function onFeatureTrackScroll() {
  if (featureScrollRaf) cancelAnimationFrame(featureScrollRaf);
  featureScrollRaf = requestAnimationFrame(() => {
    syncFeatureActiveIndex();
  });
  if (featureScrollTimer) clearTimeout(featureScrollTimer);
  featureScrollTimer = setTimeout(syncFeatureActiveIndex, 130);
}

function scrollToFeatureSlide(idx: number) {
  const track = featureTrackRef.value;
  if (!track) return;
  const clamped = Math.max(0, Math.min(featureSlides.length - 1, idx));
  activeFeatureIndex.value = clamped;
  const cards = track.querySelectorAll<HTMLElement>('.feature-slide-card');
  const target = cards[clamped];
  if (target) {
    const prefersReduced =
      process.client && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    track.scrollTo({
      left: target.offsetLeft,
      behavior: prefersReduced ? 'auto' : 'smooth',
    });
  }
}

function stepFeatureSlide(delta: number) {
  scrollToFeatureSlide(activeFeatureIndex.value + delta);
}

// ---- 移动端输入聚焦时退让底部栏 ----
const isInputFocused = ref(false);
let blurTimer: ReturnType<typeof setTimeout> | null = null;

function handleFormFocusIn(e: FocusEvent) {
  const el = e.target as HTMLElement | null;
  if (!el) return;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    if (blurTimer) clearTimeout(blurTimer);
    isInputFocused.value = true;
  }
}

function handleFormFocusOut() {
  if (blurTimer) clearTimeout(blurTimer);
  blurTimer = setTimeout(() => {
    if (!process.client) return;
    const active = document.activeElement?.tagName;
    isInputFocused.value = active === 'INPUT' || active === 'TEXTAREA' || active === 'SELECT';
  }, 120);
}

// ---- 玩家服务中心展开/收起（移动端默认精简收起，PC 端默认展开） ----
const contactExpanded = ref(false);

function openContactCenter() {
  contactExpanded.value = true;
  if (!process.client) return;
  setTimeout(() => scrollToSection('contact'), 50);
}

// ---- 原生 Dialog 管理 ----
const downloadDialogRef = ref<HTMLDialogElement | null>(null);
const regSuccessDialogRef = ref<HTMLDialogElement | null>(null);
const benefitsDialogRef = ref<HTMLDialogElement | null>(null);
const noticeDialogRef = ref<HTMLDialogElement | null>(null);
const activeNoticeTab = ref(0);

function openDialog(el: HTMLDialogElement | null) {
  if (el && !el.open) el.showModal();
}

function closeDialog(el: HTMLDialogElement | null) {
  if (el && el.open) el.close();
}

function handleDialogBackdropClick(e: MouseEvent, el: HTMLDialogElement | null) {
  if (e.target === el) closeDialog(el);
}

function openDownloadDialog() {
  downloadFeedback.value = null;
  openDialog(downloadDialogRef.value);
}

function openBenefitsDialog() {
  openDialog(benefitsDialogRef.value);
}

function openNoticeDialog(tabIdx = 0) {
  activeNoticeTab.value = tabIdx;
  openDialog(noticeDialogRef.value);
}

// ---- 平滑滚动与导航 ----
function scrollToSection(id: string) {
  if (!process.client) return;
  const target = document.getElementById(id);
  if (target) {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' });
  }
}

function goMemberRoute(path: string) {
  if (isPlayerLoggedIn.value) {
    router.push(path);
  } else {
    router.push({ path: '/user/login', query: { redirect: path } });
  }
}

// ---- 复制辅助 ----
const shareCopied = ref(false);
const kefuCopied = ref(false);
const ticketCopied = ref(false);
const copiedDl = ref('');

async function copyText(text: string): Promise<boolean> {
  if (!process.client || !text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  }
}

async function copyShareLink() {
  if (!process.client) return;
  if (await copyText(window.location.href)) {
    shareCopied.value = true;
    setTimeout(() => { shareCopied.value = false; }, 2000);
  }
}

async function copyKefuContact() {
  if (await copyText(contactInfo.kefu_line)) {
    kefuCopied.value = true;
    setTimeout(() => { kefuCopied.value = false; }, 2000);
  }
}

async function copyDownloadUrl(url: string, key: string) {
  if (await copyText(url)) {
    copiedDl.value = key;
    setTimeout(() => { if (copiedDl.value === key) copiedDl.value = ''; }, 2000);
  }
}

const clientEnv = ref({ isIos: false, isAndroid: false, isWeChatOrQQ: false });
const safeAndroidDownloadUrl = computed(() => sanitizeDownloadUrl(gameInfo.android_download_url));
const safeIosDownloadUrl = computed(() => sanitizeDownloadUrl(gameInfo.ios_download_url));
const downloadFeedback = ref<{ tone: 'info' | 'warn'; text: string } | null>(null);

function handleDownloadClick(e: MouseEvent, platform: 'android' | 'ios') {
  if (!process.client) return;
  const url = platform === 'android' ? safeAndroidDownloadUrl.value : safeIosDownloadUrl.value;
  if (!url) {
    e.preventDefault();
    return;
  }

  if (clientEnv.value.isWeChatOrQQ && isDirectDownloadUrl(url)) {
    e.preventDefault();
    downloadFeedback.value = {
      tone: 'warn',
      text: clientEnv.value.isIos
        ? '微信 / QQ 内无法直接发起 iOS 安装，请点击右上角「⋯」选择「在 Safari 中打开」后再点立即安装。'
        : '微信 / QQ 内会拦截 APK 安装包下载，请点击右上角「⋯」选择「在浏览器中打开」后再点立即下载。',
    };
    return;
  }

  // 使用原生 <a> 导航直接唤起 itms-services:// 或下载直链，不因 UA 检测偏差拦截用户
  if (isIosManifestUrl(url)) {
    downloadFeedback.value = clientEnv.value.isIos
      ? {
          tone: 'info',
          text: '已唤起系统安装：请在弹窗中点击「安装」后返回手机桌面查看下载进度；首次打开若提示「未受信任的企业级开发者」，请前往 设置 → 通用 → VPN与设备管理 信任证书。',
        }
      : {
          tone: 'warn',
          text: '已尝试唤起 iOS 安装协议。若当前为非苹果设备不会弹出安装窗，请用苹果手机 / iPad 的 Safari 浏览器打开本页点击「立即安装」。',
        };
    return;
  }

  if (isDirectDownloadUrl(url)) {
    downloadFeedback.value = {
      tone: 'info',
      text: '已开始下载安装包，请在浏览器下载列表中查看进度，下载完成后直接安装即可。',
    };
  }
}

async function copyTicketNo() {
  if (await copyText(fbSuccessTicket.value)) {
    ticketCopied.value = true;
    setTimeout(() => { ticketCopied.value = false; }, 2000);
  }
}

function isHttpUrl(val: string): boolean {
  return /^https?:\/\//i.test(String(val || '').trim());
}

// ---- 注册表单与独立图形验证码 ----
const regUsernameRef = ref<HTMLInputElement | null>(null);
const regPasswordRef = ref<HTMLInputElement | null>(null);
const regConfirmRef = ref<HTMLInputElement | null>(null);
const regCaptchaRef = ref<HTMLInputElement | null>(null);

const regForm = reactive({
  username: '',
  password: '',
  confirmPassword: '',
  captchaInput: '',
});
const showRegPwd = ref(false);
const showRegConfirmPwd = ref(false);
const regLoading = ref(false);
const regErrorMsg = ref('');
const regFieldError = ref('');
const lastRegisteredUsername = ref('');

const isConfirmMismatch = computed(() =>
  Boolean(regForm.confirmPassword && regForm.password !== regForm.confirmPassword)
);

const regCaptcha = reactive({
  token: '',
  image: '',
  loading: false,
  error: false,
});

async function fetchWithTimeout(input: string, init: RequestInit = {}, timeoutMs = 10000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRegCaptcha() {
  regCaptcha.loading = true;
  regCaptcha.error = false;
  regCaptcha.image = '';
  regForm.captchaInput = '';
  try {
    const res = await fetchWithTimeout('/api/user/captcha', {}, 10000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data?.token || !data?.image) throw new Error('验证码异常');
    regCaptcha.token = data.token;
    regCaptcha.image = data.image;
  } catch {
    regCaptcha.token = '';
    regCaptcha.error = true;
  } finally {
    regCaptcha.loading = false;
  }
}

async function handleRegister() {
  regErrorMsg.value = '';
  regFieldError.value = '';

  if (!channelState.valid || !urlParams.channel_code) {
    regErrorMsg.value = channelState.message || '缺少有效的代理推广码，无法注册';
    return;
  }
  if (regForm.username.trim().length < 3) {
    regFieldError.value = 'username';
    regErrorMsg.value = '用户名至少需要 3 个字符';
    regUsernameRef.value?.focus();
    return;
  }
  if (regForm.password.length < 6) {
    regFieldError.value = 'password';
    regErrorMsg.value = '登录密码至少需要 6 位';
    regPasswordRef.value?.focus();
    return;
  }
  if (regForm.password !== regForm.confirmPassword) {
    regFieldError.value = 'confirm';
    regErrorMsg.value = '两次输入的密码不一致';
    regConfirmRef.value?.focus();
    return;
  }
  if (regForm.captchaInput.trim().length !== 4 || !regCaptcha.token) {
    regFieldError.value = 'captcha';
    regErrorMsg.value = '请输入 4 位图形验证码';
    regCaptchaRef.value?.focus();
    return;
  }

  regLoading.value = true;
  try {
    const registerData = {
      username: regForm.username.trim(),
      password: regForm.password,
      channel_code: urlParams.channel_code,
      game_code: urlParams.game_code || gameInfo.game_code || 'op',
      thirdparty_uid: urlParams.thirdparty_uid || `user_${Date.now()}`,
      iphone: '',
      uid: '',
      captcha_token: regCaptcha.token,
      captcha_input: regForm.captchaInput.trim(),
      ...urlParams.extra_params,
    };

    const response = await fetch('/api/user/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(registerData),
    });
    const result = await response.json().catch(() => ({}));

    if (response.ok && result.status === 'success') {
      lastRegisteredUsername.value = regForm.username.trim();
      regForm.username = '';
      regForm.password = '';
      regForm.confirmPassword = '';
      regForm.captchaInput = '';
      fetchRegCaptcha();
      openDialog(regSuccessDialogRef.value);
    } else {
      fetchRegCaptcha();
      const rawMsg = String(result.message || result.statusMessage || '');
      if (rawMsg.includes('Duplicate')) {
        regFieldError.value = 'username';
        if (rawMsg.includes('username')) {
          regErrorMsg.value = '该用户名已被占用，请更换其他用户名';
        } else {
          regErrorMsg.value = '该账号已存在，请直接登录或更换用户名';
        }
      } else {
        regErrorMsg.value = rawMsg || '注册失败，请检查填写信息后重试';
      }
    }
  } catch {
    regErrorMsg.value = '网络连接异常，请稍后重试';
  } finally {
    regLoading.value = false;
  }
}

function switchSuccessToDownload() {
  closeDialog(regSuccessDialogRef.value);
  openDownloadDialog();
}

function goToLoginAfterRegister() {
  closeDialog(regSuccessDialogRef.value);
  router.push('/user/login');
}

// ---- 联系我们 & 玩家留言板（独立图形验证码，只写不公开） ----
const feedbackCategories = [
  { value: 'download', label: '下载安装' },
  { value: 'account', label: '账号问题' },
  { value: 'payment', label: '充值与福利' },
  { value: 'agent', label: '代理合作' },
  { value: 'bug', label: '游戏反馈' },
  { value: 'other', label: '其他咨询' },
] as const;

const contactTypes = [
  { value: 'wechat', label: '微信号', placeholder: '请输入您的微信号（仅客服回访）' },
  { value: 'qq', label: 'QQ号', placeholder: '请输入您的 QQ 号码' },
  { value: 'phone', label: '手机号', placeholder: '请输入您的手机号码' },
  { value: 'telegram', label: 'Telegram', placeholder: '请输入您的 @username 或手机号' },
  { value: 'line', label: 'LINE', placeholder: '请输入您的 LINE ID' },
] as const;

const fbForm = reactive({
  category: 'download',
  contact_type: 'wechat',
  contact_value: '',
  account_hint: '',
  content: '',
  captchaInput: '',
});

const fbLoading = ref(false);
const fbErrorMsg = ref('');
const fbSuccessTicket = ref('');

const fbCaptcha = reactive({
  token: '',
  image: '',
  loading: false,
  error: false,
});

const currentContactPlaceholder = computed(() => {
  const found = contactTypes.find((c) => c.value === fbForm.contact_type);
  return found ? found.placeholder : '请输入您的联系方式';
});

async function fetchFbCaptcha() {
  fbCaptcha.loading = true;
  fbCaptcha.error = false;
  fbCaptcha.image = '';
  fbForm.captchaInput = '';
  try {
    const res = await fetchWithTimeout('/api/user/captcha', {}, 10000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data?.token || !data?.image) throw new Error('验证码异常');
    fbCaptcha.token = data.token;
    fbCaptcha.image = data.image;
  } catch {
    fbCaptcha.token = '';
    fbCaptcha.error = true;
  } finally {
    fbCaptcha.loading = false;
  }
}

function prefillFeedbackTopic(category: string, templateText: string) {
  fbSuccessTicket.value = '';
  fbForm.category = category;
  if (!fbForm.content.trim()) {
    fbForm.content = templateText;
  }
  openContactCenter();
}

function goAskDownload(platformName: string) {
  closeDialog(downloadDialogRef.value);
  fbSuccessTicket.value = '';
  fbForm.category = 'download';
  fbForm.content = `你好，我需要获取「${displayBrandName.value}」最新的 ${platformName} 下载链接与安装指引。`;
  openContactCenter();
}

function resetFeedbackForm() {
  fbSuccessTicket.value = '';
  fbErrorMsg.value = '';
  fbForm.content = '';
  fbForm.captchaInput = '';
  fetchFbCaptcha();
}

async function handleFeedbackSubmit() {
  fbErrorMsg.value = '';
  if (fbForm.contact_value.trim().length < 3) {
    fbErrorMsg.value = '请填写有效的联系方式（至少 3 个字符）';
    return;
  }
  if (fbForm.content.trim().length < 5) {
    fbErrorMsg.value = '请填写至少 5 个字的留言内容，方便客服快速了解需求';
    return;
  }
  if (fbForm.captchaInput.trim().length !== 4 || !fbCaptcha.token) {
    fbErrorMsg.value = '请输入 4 位图形验证码';
    return;
  }

  fbLoading.value = true;
  try {
    const res = await fetch('/api/user/feedback', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: fbForm.category,
        contact_type: fbForm.contact_type,
        contact_value: fbForm.contact_value.trim(),
        account_hint: fbForm.account_hint.trim(),
        content: fbForm.content.trim(),
        channel_code: urlParams.channel_code,
        game_code: urlParams.game_code || gameInfo.game_code || 'op',
        source_url: process.client ? window.location.href : '',
        captcha_token: fbCaptcha.token,
        captcha_input: fbForm.captchaInput.trim(),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.code === 200 && data?.data?.ticket_no) {
      fbSuccessTicket.value = data.data.ticket_no;
      fbForm.captchaInput = '';
    } else {
      fetchFbCaptcha();
      fbErrorMsg.value = data?.message || data?.statusMessage || '提交失败，请检查填写内容后重试';
    }
  } catch {
    fbErrorMsg.value = '网络连接异常，请稍后再试';
  } finally {
    fbLoading.value = false;
  }
}

// ---- 拉取公开落地页聚合配置 ----
async function loadLandingConfig() {
  configLoading.value = true;
  try {
    const params = new URLSearchParams();
    if (urlParams.channel_code) params.set('c', urlParams.channel_code);
    if (urlParams.game_code) params.set('g', urlParams.game_code);
    const res = await fetchWithTimeout(`/api/user/landing-config?${params.toString()}`, {}, 10000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    const d = payload?.data;
    if (d) {
      if (d.game) {
        Object.assign(gameInfo, d.game);
        if (!urlParams.game_code && d.game.game_code) {
          urlParams.game_code = d.game.game_code;
        }
      }
      if (d.channel) {
        channelState.valid = Boolean(d.channel.valid && d.channel.is_active);
        channelState.is_active = Boolean(d.channel.is_active);
        channelState.message = d.channel.message || '';
      }
      if (d.landing) {
        if (Array.isArray(d.landing.banners) && d.landing.banners.length > 0) {
          landing.banners = d.landing.banners;
        }
        if (d.landing.subtitle) landing.subtitle = d.landing.subtitle;
        if (Array.isArray(d.landing.tags) && d.landing.tags.length > 0) landing.tags = d.landing.tags;
        if (d.landing.intro) landing.intro = d.landing.intro;
        if (d.landing.notice) landing.notice = d.landing.notice;
        if (Array.isArray(d.landing.highlights) && d.landing.highlights.length > 0) {
          landing.highlights = d.landing.highlights;
        }
      }
      if (d.benefits) {
        benefits.ptb_exchange_rate = d.benefits.ptb_exchange_rate || 10;
        if (d.benefits.monthly_card) benefits.monthly_card = d.benefits.monthly_card;
        if (d.benefits.lifetime_card) benefits.lifetime_card = d.benefits.lifetime_card;
        benefits.payment_message = d.benefits.payment_message || '';
      }
      if (d.contact) {
        contactInfo.kefu_line = d.contact.kefu_line || '';
      }
    }
  } catch (err) {
    console.error('加载落地页配置失败:', err);
    if (urlParams.channel_code) {
      try {
        const res = await fetch(`/api/user/check-channel?channel_code=${encodeURIComponent(urlParams.channel_code)}`);
        const check = await res.json();
        channelState.valid = Boolean(check?.valid && check?.is_active);
        channelState.is_active = Boolean(check?.is_active);
        channelState.message = check?.message || '';
      } catch {
        channelState.valid = true;
      }
    }
  } finally {
    configLoading.value = false;
  }
}

// ---- 静默恢复已有登录态（过期时仅静默清理，绝不跳走） ----
async function restoreExistingUserSession() {
  if (!process.client) return;
  const cachedLoggedIn = localStorage.getItem('auth_isLoggedIn') === 'true';
  const cachedIsUser = localStorage.getItem('auth_isUser') === 'true';
  if (!cachedLoggedIn || !cachedIsUser) return;

  const loginTime = Number(localStorage.getItem('auth_loginTime')) || 0;
  const expired = loginTime > 0 && Date.now() - loginTime > 15 * 60 * 1000;
  if (expired) {
    authStore.clearAuthState();
    return;
  }

  authStore.init();
  const stillValid = await authStore.validateUserSession();
  if (stillValid && !fbForm.account_hint && authStore.userInfo?.username) {
    fbForm.account_hint = authStore.userInfo.username;
  }
}

onMounted(async () => {
  const query = route.query;
  urlParams.channel_code = String(query.c || query.channel_code || '').trim();
  urlParams.game_code = String(query.g || query.game_code || 'op').trim() || 'op';
  urlParams.thirdparty_uid = String(query.thirdparty_uid || '').trim();

  Object.keys(query).forEach((key) => {
    if (!['c', 'g', 'channel_code', 'game_code', 'thirdparty_uid'].includes(key)) {
      urlParams.extra_params[key] = query[key];
    }
  });

  // 在客户端挂载后检测设备环境，避免 SSR 水合不一致及桌面 Mac 误判为 iPadOS
  if (process.client) {
    const isCoarsePointer = typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;
    clientEnv.value = detectClientEnv(
      navigator.userAgent || '',
      navigator.maxTouchPoints || 0,
      isCoarsePointer,
    );
  }

  // PC 端默认展开玩家服务中心，移动端默认折叠保持首屏与主链路紧凑
  if (process.client && window.innerWidth >= 960) {
    contactExpanded.value = true;
  }

  if (featureTrackRef.value) {
    featureTrackRef.value.addEventListener('scrollend', syncFeatureActiveIndex, { passive: true });
  }

  await Promise.all([
    restoreExistingUserSession(),
    loadLandingConfig(),
    fetchRegCaptcha(),
    fetchFbCaptcha(),
  ]);

  if (process.client && route.hash) {
    const id = route.hash.replace(/^#/, '');
    if (id === 'contact') {
      openContactCenter();
    } else if (id) {
      setTimeout(() => scrollToSection(id), 120);
    }
  }
});

onBeforeUnmount(() => {
  if (featureTrackRef.value) {
    featureTrackRef.value.removeEventListener('scrollend', syncFeatureActiveIndex);
  }
  if (featureScrollRaf) cancelAnimationFrame(featureScrollRaf);
  if (featureScrollTimer) clearTimeout(featureScrollTimer);
  if (blurTimer) clearTimeout(blurTimer);
});

useHead(() => ({
  title: `${displayBrandName.value} - 官方推广与会员中心`,
  bodyAttrs: {
    class: 'op-nautical-landing',
  },
}));
</script>

<style scoped>
/* ============================================================
   航海王启航1折BT版 · 手机端优先清爽航海冒险主题
   ============================================================ */
:global(body.op-nautical-landing),
:global(body.op-nautical-landing #__nuxt),
:global(body.op-nautical-landing .auth-layout) {
  background: #f0f7fc !important;
  color: #123d63;
  scroll-padding-top: 64px;
  scroll-padding-bottom: 92px;
}

.landing-page {
  --sea-navy: #123d63;
  --sea-navy-deep: #0e3256;
  --sea-azure: #168ac7;
  --sea-bg: #f0f7fc;
  --sea-surface: #ffffff;
  --sea-border: #dcebf7;
  --sea-muted: #5a7894;
  --orange-start: #ffa53b;
  --orange-end: #f47418;
  --gold-accent: #f1c66a;

  min-height: 100dvh;
  width: 100%;
  overflow-x: clip;
  background: linear-gradient(180deg, #e7f3fc 0%, #f0f7fc 300px, #ecf5fc 100%);
  color: var(--sea-navy);
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, sans-serif;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.container {
  width: 100%;
  max-width: 1120px;
  margin-inline: auto;
  padding-inline: 14px;
  box-sizing: border-box;
}

.card-surface {
  background: var(--sea-surface);
  border-radius: 14px;
  border: 1px solid rgba(22, 138, 199, 0.11);
  box-shadow: 0 6px 20px rgba(18, 61, 99, 0.065);
}

/* ============ 1. 顶部导航栏 ============ */
.site-header {
  position: sticky;
  top: 0;
  z-index: 40;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border-bottom: 1px solid rgba(18, 61, 99, 0.08);
}

.header-inner {
  height: 52px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.brand-link {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  text-decoration: none;
  color: var(--sea-navy);
  min-width: 0;
}

.brand-helm {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.brand-title {
  font-size: 17px;
  font-weight: 800;
  letter-spacing: -0.01em;
  color: var(--sea-navy-deep);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.desktop-nav {
  display: none;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.btn-nav-orange {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 32px;
  padding: 0 13px;
  border-radius: 8px;
  background: linear-gradient(180deg, var(--orange-start) 0%, var(--orange-end) 100%);
  color: #ffffff;
  font-size: 13.5px;
  font-weight: 700;
  text-decoration: none;
  box-shadow: 0 3px 10px rgba(244, 116, 24, 0.28);
  transition: transform 0.16s ease, filter 0.16s ease;
}

.btn-nav-orange:hover {
  filter: brightness(1.04);
  transform: translateY(-1px);
}

.btn-nav-orange:focus-visible {
  outline: 2px solid var(--sea-azure);
  outline-offset: 2px;
}

.logged-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 999px;
  background: #edf6fd;
  border: 1px solid #cce3f5;
  font-size: 12px;
  font-weight: 600;
  color: var(--sea-navy);
  max-width: 150px;
}

.logged-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #18a957;
  flex-shrink: 0;
}

.logged-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.logged-coins {
  color: #e66a12;
  font-weight: 700;
  white-space: nowrap;
}

.hide-xs {
  display: none;
}

/* ============ 2. Hero 主视觉（完整 16:9 展示，零遮挡、零裁切） ============ */
.hero-band {
  width: 100%;
}

.hero-card-shell {
  width: 100%;
  display: flex;
  flex-direction: column;
  background: linear-gradient(180deg, #102b4b 0%, #143d66 100%);
}

.hero-frame {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: #0e1624;
}

.hero-bg-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center center;
  display: block;
}

.hero-info-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px 10px;
  padding: 9px 14px 11px;
  background: linear-gradient(90deg, #0d3257 0%, #154e82 52%, #0e3760 100%);
  border-top: 1px solid rgba(241, 198, 106, 0.28);
  text-align: center;
}

.hero-version-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 10px;
  border-radius: 999px;
  background: rgba(8, 32, 60, 0.65);
  border: 1px solid rgba(241, 198, 106, 0.78);
  color: #fff3cf;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.pill-star {
  color: var(--gold-accent);
  font-size: 10px;
}

.hero-headline {
  margin: 0;
  font-size: clamp(16px, 4.4vw, 22px);
  line-height: 1.25;
  font-weight: 900;
  color: #ffffff;
  letter-spacing: -0.01em;
}

.hero-tagline {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: #cbe6fb;
}

/* ============ 主内容垂直节奏 ============ */
.main-flow {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-top: 8px;
  padding-bottom: 24px;
}

/* ============ 3. 双按钮行动区 + 渠道条 ============ */
.cta-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.cta-twin-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 11px;
}

.cta-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 49px;
  padding: 0 14px;
  border-radius: 13px;
  border: none;
  font-size: 16px;
  font-weight: 800;
  color: #ffffff;
  text-decoration: none;
  cursor: pointer;
  touch-action: manipulation;
  transition: transform 0.16s ease, filter 0.16s ease, box-shadow 0.16s ease;
}

.cta-btn:active {
  transform: scale(0.985);
}

.cta-btn:focus-visible {
  outline: 2.5px solid var(--sea-azure);
  outline-offset: 2px;
}

.cta-btn-orange {
  background: linear-gradient(180deg, #ffa940 0%, #f57a1a 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.45),
    0 6px 16px rgba(245, 122, 26, 0.34);
}

.cta-btn-orange:hover {
  filter: brightness(1.04);
}

.cta-btn-navy {
  background: linear-gradient(180deg, #1f5a90 0%, #0d335c 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.25),
    0 6px 16px rgba(15, 51, 92, 0.28);
}

.cta-btn-navy:hover {
  filter: brightness(1.07);
}

.channel-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 2px 4px;
}

.channel-divider {
  flex: 1;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(22, 138, 199, 0.26), transparent);
}

.channel-center {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--sea-navy);
}

.channel-spark {
  color: #e4a632;
  font-size: 11px;
}

.channel-label-warn {
  color: #b45309;
  font-weight: 600;
}

.channel-code-tag {
  padding: 1px 7px;
  border-radius: 999px;
  background: #e1f1fc;
  color: #0e588a;
  font-size: 11.5px;
  font-weight: 700;
}

.channel-copy-btn {
  border: 1px solid #b8d8f0;
  background: #ffffff;
  color: #136094;
  font-size: 11.5px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  cursor: pointer;
}

.channel-copy-btn:hover {
  background: #ebf6fe;
}

/* ============ 4. 6 项核心功能快捷入口（3×2 手机 / 6×1 PC） ============ */
.quick-grid-card {
  padding: 6px 4px;
  overflow: hidden;
}

.quick-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.quick-cell {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 86px;
  padding: 10px 6px;
  background: transparent;
  border: none;
  text-decoration: none;
  color: var(--sea-navy-deep);
  cursor: pointer;
  touch-action: manipulation;
  transition: background-color 0.16s ease, transform 0.16s ease;
}

.quick-cell:hover {
  background-color: #f4faff;
}

.quick-cell:active {
  transform: scale(0.97);
}

.quick-cell:focus-visible {
  outline: 2px solid var(--sea-azure);
  outline-offset: -3px;
  border-radius: 10px;
}

/* 3×2 精致内部发丝分隔线 */
.quick-cell:not(:nth-child(3n))::after {
  content: '';
  position: absolute;
  top: 18%;
  bottom: 18%;
  right: 0;
  width: 1px;
  background: #edf4fa;
}

.quick-cell:nth-child(-n + 3)::before {
  content: '';
  position: absolute;
  left: 14%;
  right: 14%;
  bottom: 0;
  height: 1px;
  background: #edf4fa;
}

.quick-prop-icon {
  width: 46px;
  height: 46px;
  object-fit: contain;
  display: block;
  filter: drop-shadow(0 3px 5px rgba(18, 61, 99, 0.14));
  transition: transform 0.18s ease;
}

.quick-cell:hover .quick-prop-icon {
  transform: translateY(-2px);
}

.quick-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--sea-navy-deep);
  line-height: 1.2;
}

/* ============ 5. 核心转化区容器 ============ */
.core-conversion-layout {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.side-conversion-stack {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* ============ 5A. 快速注册卡片 ============ */
.register-card {
  position: relative;
  padding: 16px 15px 18px;
  overflow: hidden;
}

.register-head {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
  min-height: 30px;
}

.section-heading-group {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  position: relative;
  z-index: 2;
}

.section-icon-blue {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--sea-navy);
}

.section-title {
  margin: 0;
  font-size: 17.5px;
  font-weight: 800;
  color: var(--sea-navy-deep);
  letter-spacing: -0.01em;
}

.section-title-sm {
  margin: 0;
  font-size: 16px;
  font-weight: 800;
  color: var(--sea-navy-deep);
}

.register-coastal-decor {
  position: absolute;
  top: -12px;
  right: -14px;
  pointer-events: none;
  opacity: 0.92;
}

/* 已登录保留面板 */
.logged-panel {
  padding: 14px;
  border-radius: 12px;
  background: linear-gradient(135deg, #edf7fe 0%, #f7fbff 100%);
  border: 1px solid #cce3f6;
  margin-bottom: 14px;
}

.logged-panel-top {
  display: flex;
  align-items: center;
  gap: 11px;
  margin-bottom: 12px;
}

.logged-avatar {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  background: linear-gradient(135deg, #168ac7, #0e3256);
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  font-weight: 800;
  flex-shrink: 0;
}

.logged-panel-title {
  margin: 0 0 3px;
  font-size: 14.5px;
  color: var(--sea-navy-deep);
}

.logged-panel-sub {
  margin: 0;
  font-size: 12.5px;
  color: var(--sea-muted);
}

.logged-panel-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

/* 表单字段：移动端标准单列，标签在上、输入框 >= 16px 防 iOS 缩放 */
.reg-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.form-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.form-label {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--sea-navy-deep);
}

.opt-hint {
  font-weight: 500;
  color: var(--sea-muted);
  font-size: 12px;
}

.input-box {
  display: flex;
  align-items: center;
  min-height: 46px;
  background: #ffffff;
  border: 1.5px solid #d4e4f2;
  border-radius: 10px;
  padding: 0 12px;
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
}

.input-box:focus-within {
  border-color: var(--sea-azure);
  box-shadow: 0 0 0 3px rgba(22, 138, 199, 0.14);
}

.input-box.has-error {
  border-color: #d93829;
  box-shadow: 0 0 0 3px rgba(217, 56, 41, 0.12);
}

.input-box-readonly {
  background: #f1f6fb;
  border-color: #ddeaf5;
  justify-content: space-between;
  gap: 8px;
}

.form-input {
  width: 100%;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--sea-navy-deep);
  font-size: max(1rem, 16px);
  line-height: 1.4;
  padding: 9px 0;
}

.form-input::placeholder {
  color: #8ca4ba;
  font-size: 14px;
}

.form-input:disabled {
  color: #8ba0b4;
  cursor: not-allowed;
}

.form-input-readonly {
  font-size: 14px;
  font-weight: 600;
  color: #4b6c88;
}

.form-select {
  cursor: pointer;
}

.pwd-toggle-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  margin-right: -4px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: #6b88a3;
  cursor: pointer;
  flex-shrink: 0;
}

.pwd-toggle-btn:hover {
  color: var(--sea-navy);
  background: #eef6fd;
}

.pwd-toggle-btn:focus-visible {
  outline: 2px solid var(--sea-azure);
}

.inline-err-hint {
  margin: 2px 0 0;
  font-size: 12.5px;
  font-weight: 600;
  color: #c93022;
}

.captcha-inline {
  display: flex;
  align-items: stretch;
  gap: 9px;
}

.captcha-field-box {
  flex: 1;
  min-width: 0;
}

.captcha-code-input {
  letter-spacing: 0.14em;
  font-weight: 700;
}

.captcha-img-btn {
  width: 112px;
  min-height: 46px;
  padding: 0;
  border: 1.5px solid #cfe3f4;
  border-radius: 10px;
  background: #eef6fd;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}

.captcha-img-btn:hover {
  border-color: var(--sea-azure);
}

.captcha-graphic {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.captcha-fallback {
  font-size: 12.5px;
  font-weight: 700;
  color: #2c6591;
}

.channel-badge-chip {
  font-size: 11.5px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 999px;
  white-space: nowrap;
  flex-shrink: 0;
}

.chip-ok {
  background: #dcf4e7;
  color: #157347;
}

.chip-warn {
  background: #fef1d8;
  color: #b45309;
}

.alert-box {
  padding: 10px 12px;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.45;
}

.alert-danger {
  background: #fef1ef;
  border: 1px solid #f7c7c1;
  color: #b42318;
}

.btn-submit-orange {
  width: 100%;
  min-height: 48px;
  border: none;
  border-radius: 11px;
  background: linear-gradient(180deg, #ffa438 0%, #f47418 100%);
  color: #ffffff;
  font-size: 16.5px;
  font-weight: 800;
  letter-spacing: 0.04em;
  cursor: pointer;
  touch-action: manipulation;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.4),
    0 6px 16px rgba(244, 116, 24, 0.3);
  transition: transform 0.16s ease, filter 0.16s ease;
}

.btn-submit-orange:hover:not(:disabled) {
  filter: brightness(1.04);
}

.btn-submit-orange:active:not(:disabled) {
  transform: scale(0.99);
}

.btn-submit-orange:disabled {
  opacity: 0.56;
  cursor: not-allowed;
  box-shadow: none;
}

.reg-footer-hint {
  text-align: center;
  font-size: 13px;
  color: var(--sea-muted);
  margin-top: 2px;
}

.inline-link {
  color: var(--sea-azure);
  font-weight: 700;
  text-decoration: none;
  margin-left: 4px;
}

.inline-link:hover {
  text-decoration: underline;
}

/* ============ 5B. 会员专属福利（双卡并排图卡） ============ */
.vip-cards-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.vip-card {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  text-align: left;
  min-height: 126px;
  padding: 12px 11px;
  border-radius: 13px;
  border: 1.5px solid rgba(255, 255, 255, 0.9);
  overflow: hidden;
  cursor: pointer;
  touch-action: manipulation;
  box-shadow: 0 6px 18px rgba(18, 61, 99, 0.09);
  transition: transform 0.18s ease, box-shadow 0.18s ease;
}

.vip-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 10px 22px rgba(18, 61, 99, 0.14);
}

.vip-card:focus-visible {
  outline: 2.5px solid var(--sea-azure);
  outline-offset: 2px;
}

.vip-card-monthly {
  background: #e3f2fd;
  border-color: #c5e2f8;
}

.vip-card-lifetime {
  background: #fdf6e7;
  border-color: #f3dfb6;
}

.vip-card-bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: right bottom;
  pointer-events: none;
}

.vip-card-scrim {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.vip-scrim-blue {
  background: linear-gradient(
    118deg,
    rgba(242, 249, 255, 0.96) 0%,
    rgba(235, 247, 255, 0.88) 54%,
    rgba(235, 247, 255, 0.14) 80%
  );
}

.vip-scrim-gold {
  background: linear-gradient(
    118deg,
    rgba(255, 251, 241, 0.96) 0%,
    rgba(253, 245, 224, 0.88) 54%,
    rgba(253, 245, 224, 0.14) 80%
  );
}

.vip-card-content {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  max-width: 100%;
}

.vip-card-title {
  margin: 0;
  font-size: 16.5px;
  font-weight: 900;
  color: var(--sea-navy-deep);
  line-height: 1.2;
}

.vip-title-gold {
  color: #5b340a;
}

.vip-card-desc {
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  color: #1f4566;
  line-height: 1.35;
  white-space: nowrap;
}

.vip-num-blue {
  font-size: 14.5px;
  font-weight: 900;
  color: #e66a12;
}

.vip-num-gold {
  font-size: 14.5px;
  font-weight: 900;
  color: #d9640b;
}

.vip-card-meta {
  margin: 0 0 8px;
  font-size: 11.5px;
  font-weight: 600;
  color: #3b5b78;
}

.vip-price-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 72px;
  height: 27px;
  padding: 0 12px;
  border-radius: 999px;
  background: linear-gradient(180deg, #ffa438 0%, #f47418 100%);
  color: #ffffff;
  font-size: 14px;
  font-weight: 800;
  box-shadow: 0 3px 10px rgba(244, 116, 24, 0.34);
}

/* ============ 5C. 最新公告卡片 ============ */
.notice-card {
  padding: 13px 14px 10px;
}

.notice-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 8px;
  border-bottom: 1px solid #eef5fb;
}

.notice-megaphone {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 7px;
  background: #fff1e2;
  color: #f47418;
}

.more-link-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border: none;
  background: transparent;
  color: var(--sea-muted);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  padding: 4px 2px;
}

.more-link-btn:hover {
  color: var(--sea-azure);
}

.notice-list {
  list-style: none;
  margin: 4px 0 0;
  padding: 0;
}

.notice-row + .notice-row {
  border-top: 1px dashed #edf4fa;
}

.notice-row-btn {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 2px;
  border: none;
  background: transparent;
  color: var(--sea-navy);
  text-align: left;
  cursor: pointer;
  font-size: 13.5px;
  font-weight: 600;
}

.notice-row-btn:hover .notice-row-title {
  color: var(--sea-azure);
}

.notice-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--sea-azure);
  flex-shrink: 0;
}

.notice-row-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notice-chevron {
  color: #93acc2;
  flex-shrink: 0;
}

/* ============ 6. 星石大版本 · 6 项横向可滑动轮播 ============ */
.features-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.features-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.features-helm-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.carousel-controls {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.carousel-arrow-btn {
  width: 32px;
  height: 32px;
  border-radius: 999px;
  border: 1px solid #cce1f2;
  background: #ffffff;
  color: var(--sea-navy);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  touch-action: manipulation;
  transition: background-color 0.16s ease, border-color 0.16s ease;
}

.carousel-arrow-btn:hover:not(:disabled) {
  background: #e9f5fe;
  border-color: var(--sea-azure);
}

.carousel-arrow-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.carousel-arrow-btn:focus-visible {
  outline: 2px solid var(--sea-azure);
  outline-offset: 2px;
}

.feature-carousel-track {
  display: flex;
  gap: 12px;
  overflow-x: auto;
  scroll-snap-type: x mandatory;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  padding: 2px 2px 6px;
}

.feature-carousel-track::-webkit-scrollbar {
  display: none;
}

.feature-carousel-track:focus-visible {
  outline: 2px solid var(--sea-azure);
  outline-offset: 2px;
  border-radius: 14px;
}

@media (prefers-reduced-motion: no-preference) {
  .feature-carousel-track {
    scroll-behavior: smooth;
  }
}

.feature-slide-card {
  position: relative;
  flex: 0 0 84%;
  scroll-snap-align: start;
  aspect-ratio: 16 / 9;
  min-height: 158px;
  border-radius: 14px;
  overflow: hidden;
  border: 1.5px solid #ffffff;
  background: #e6f3fd;
  box-shadow: 0 6px 18px rgba(18, 61, 99, 0.085);
}

.feature-slide-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: right center;
  display: block;
}

.feature-slide-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    96deg,
    rgba(241, 249, 255, 0.96) 0%,
    rgba(235, 247, 255, 0.9) 44%,
    rgba(235, 247, 255, 0.18) 65%,
    rgba(235, 247, 255, 0) 80%
  );
  pointer-events: none;
}

.feature-slide-copy {
  position: relative;
  z-index: 2;
  height: 100%;
  max-width: 56%;
  padding: 14px 12px 14px 15px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 5px;
  box-sizing: border-box;
}

.feature-tag {
  align-self: flex-start;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(22, 138, 199, 0.13);
  color: #0e679b;
  font-size: 11px;
  font-weight: 800;
}

.feature-title {
  margin: 0;
  font-size: 18px;
  font-weight: 900;
  color: var(--sea-navy-deep);
  line-height: 1.2;
}

.feature-highlight {
  margin: 0;
  font-size: 12.5px;
  font-weight: 800;
  color: #1672ab;
  line-height: 1.35;
}

.feature-desc {
  margin: 0;
  font-size: 12px;
  font-weight: 500;
  color: #466581;
  line-height: 1.4;
}

.carousel-dots {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
}

.carousel-dot-hit {
  min-width: 24px;
  min-height: 24px;
  border: none;
  background: transparent;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  touch-action: manipulation;
}

.carousel-dot-hit:focus-visible {
  outline: 2px solid var(--sea-azure);
  border-radius: 999px;
}

.carousel-dot-bar {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #bfd8ec;
  transition: width 0.2s ease, background-color 0.2s ease;
}

.carousel-dot-bar.active {
  width: 22px;
  background: var(--sea-navy);
}

/* ============ 7. 玩家服务中心（折叠条 + 完整客服留言板） ============ */
.service-section {
  overflow: hidden;
}

.service-summary-bar {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 13px 15px;
  border: none;
  background: #ffffff;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
}

.service-summary-bar:hover {
  background: #f6fbff;
}

.service-summary-bar:focus-visible {
  outline: 2px solid var(--sea-azure);
  outline-offset: -2px;
}

.service-summary-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.service-headset-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: #eaf5fe;
  color: var(--sea-navy);
  flex-shrink: 0;
}

.service-summary-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.service-title {
  margin: 0;
  font-size: 15.5px;
  font-weight: 800;
  color: var(--sea-navy-deep);
}

.service-hint {
  margin: 0;
  font-size: 12.5px;
  color: var(--sea-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.service-toggle-chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #6b89a4;
  flex-shrink: 0;
  transition: transform 0.2s ease;
}

.service-toggle-chevron.rotated {
  transform: rotate(90deg);
}

.service-panel {
  border-top: 1px solid #ebf4fb;
  padding: 16px 15px 18px;
  background: #fbfdff;
}

.contact-grid {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.contact-aside {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.aside-card {
  padding: 13px;
  border-radius: 12px;
  background: #ffffff;
  border: 1px solid #e1eff9;
}

.aside-card-blue {
  background: #eff7fe;
  border-color: #d0e7f8;
}

.aside-card-gold {
  background: #fffaf0;
  border-color: #f3dfba;
}

.aside-title {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 800;
  color: var(--sea-navy-deep);
}

.aside-points {
  margin: 0;
  padding-left: 17px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12.5px;
  line-height: 1.5;
  color: #365674;
}

.aside-kefu-text {
  margin: 0 0 10px;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--sea-navy-deep);
  word-break: break-all;
}

.aside-kefu-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.quick-topic-list {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.quick-topic-btn {
  border: 1px solid #cbe2f4;
  background: #f4faff;
  color: var(--sea-navy);
  font-size: 12.5px;
  font-weight: 700;
  padding: 7px 11px;
  border-radius: 999px;
  cursor: pointer;
}

.quick-topic-btn:hover {
  background: #e4f3fe;
  border-color: var(--sea-azure);
}

.pill-radio-group {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.pill-choice {
  padding: 7px 12px;
  border-radius: 999px;
  border: 1.5px solid #d2e4f3;
  background: #ffffff;
  color: #355876;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}

.pill-choice.active {
  background: var(--sea-navy);
  border-color: var(--sea-navy);
  color: #ffffff;
}

.contact-split-row {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr);
  gap: 9px;
}

.label-split {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.char-counter {
  font-size: 12px;
  color: var(--sea-muted);
}

.textarea-box {
  background: #ffffff;
  border: 1.5px solid #d4e4f2;
  border-radius: 10px;
  padding: 8px 12px;
}

.textarea-box:focus-within {
  border-color: var(--sea-azure);
  box-shadow: 0 0 0 3px rgba(22, 138, 199, 0.14);
}

.form-textarea {
  width: 100%;
  border: none;
  outline: none;
  resize: vertical;
  background: transparent;
  font-family: inherit;
  font-size: max(1rem, 16px);
  line-height: 1.5;
  color: var(--sea-navy-deep);
}

.feedback-success-card {
  padding: 24px 16px;
  border-radius: 12px;
  background: #ffffff;
  border: 1px solid #cce7d9;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.success-badge-circle {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: linear-gradient(135deg, #22b568, #148a4c);
  color: #ffffff;
  font-size: 24px;
  font-weight: 900;
  display: flex;
  align-items: center;
  justify-content: center;
}

.success-badge-lg {
  width: 58px;
  height: 58px;
  font-size: 28px;
  margin: 0 auto 8px;
}

.success-heading {
  margin: 0;
  font-size: 16.5px;
  font-weight: 800;
  color: var(--sea-navy-deep);
}

.success-sub {
  margin: 0;
  font-size: 13px;
  color: var(--sea-muted);
  line-height: 1.55;
}

.ticket-pill {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  background: #edf6fd;
  border: 1px solid #c9e1f4;
}

.ticket-label {
  font-size: 12px;
  color: var(--sea-muted);
}

.ticket-code {
  font-size: 13.5px;
  font-weight: 800;
  color: var(--sea-navy-deep);
}

/* ============ 8. 页脚 ============ */
.site-footer {
  padding: 14px 0 calc(84px + env(safe-area-inset-bottom));
  border-top: 1px solid rgba(18, 61, 99, 0.08);
  text-align: center;
}

.footer-inner {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.footer-copy {
  margin: 0;
  font-size: 12.5px;
  color: #6a86a0;
}

.footer-links {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 14px;
}

.footer-link-btn {
  border: none;
  background: transparent;
  color: #4f708e;
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  padding: 2px 4px;
}

.footer-link-btn:hover {
  color: var(--sea-azure);
}

/* ============ 9. 移动端底部固定行动栏 ============ */
.mobile-bottom-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 50;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  min-height: 58px;
  padding: 6px 12px calc(6px + env(safe-area-inset-bottom));
  background: linear-gradient(180deg, #133f6b 0%, #0b2948 100%);
  border-top: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 -6px 20px rgba(8, 28, 52, 0.24);
  transition: transform 0.2s ease, opacity 0.2s ease;
}

.mobile-bottom-bar.bar-hidden-on-input {
  transform: translateY(120%);
  opacity: 0;
  pointer-events: none;
}

.mbar-item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  border: none;
  background: transparent;
  color: #e6f2fc;
  font-size: 14.5px;
  font-weight: 700;
  cursor: pointer;
  touch-action: manipulation;
}

.mbar-item:active {
  opacity: 0.8;
}

.mbar-download-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 148px;
  height: 48px;
  margin-top: -12px;
  padding: 0 20px;
  border-radius: 13px;
  border: 2px solid rgba(255, 255, 255, 0.32);
  background: linear-gradient(180deg, #ffa940 0%, #f47418 100%);
  color: #ffffff;
  font-size: 16px;
  font-weight: 800;
  cursor: pointer;
  touch-action: manipulation;
  box-shadow: 0 6px 16px rgba(244, 116, 24, 0.42);
}

.mbar-download-btn:active {
  transform: scale(0.97);
}

/* ============ 通用次级按钮 ============ */
.btn-solid-orange,
.btn-solid-navy,
.btn-outline-sea,
.btn-ghost-plain {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 10px;
  font-weight: 700;
  text-decoration: none;
  cursor: pointer;
  transition: filter 0.16s ease, background-color 0.16s ease;
}

.btn-solid-orange {
  border: none;
  background: linear-gradient(180deg, #ffa438 0%, #f47418 100%);
  color: #ffffff;
}

.btn-solid-navy {
  border: none;
  background: linear-gradient(180deg, #1d578c 0%, #0e345c 100%);
  color: #ffffff;
}

.btn-outline-sea {
  border: 1.5px solid #bdd9f0;
  background: #ffffff;
  color: var(--sea-navy);
}

.btn-outline-sea:hover {
  background: #eff7fe;
}

.btn-ghost-plain {
  border: none;
  background: transparent;
  color: var(--sea-muted);
  font-size: 13.5px;
  padding: 8px 12px;
}

.btn-sm {
  height: 34px;
  padding: 0 13px;
  font-size: 13px;
}

.btn-md {
  height: 40px;
  padding: 0 16px;
  font-size: 14px;
}

.btn-block {
  width: 100%;
  min-height: 46px;
  font-size: 15.5px;
}

/* ============ 原生 Dialog 弹窗 ============ */
.native-dialog {
  border: none;
  padding: 0;
  margin: auto;
  width: min(92vw, 460px);
  max-height: 86dvh;
  border-radius: 16px;
  background: transparent;
  overflow: visible;
}

.native-dialog:modal {
  overscroll-behavior: contain;
}

.native-dialog::backdrop {
  background: rgba(9, 30, 56, 0.56);
  backdrop-filter: blur(4px);
  overflow: hidden;
  overscroll-behavior: contain;
}

.dialog-panel {
  background: #ffffff;
  border-radius: 16px;
  padding: 20px 18px;
  color: var(--sea-navy-deep);
  box-shadow: 0 22px 48px rgba(8, 30, 56, 0.28);
  max-height: 86dvh;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.dialog-center {
  text-align: center;
}

.dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}

.dialog-title {
  margin: 0;
  font-size: 17.5px;
  font-weight: 800;
  color: var(--sea-navy-deep);
}

.dialog-close-btn {
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 999px;
  background: #edf5fc;
  color: var(--sea-navy);
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}

.dialog-lead {
  margin: 0 0 14px;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--sea-muted);
}

.download-options {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.download-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px;
  border-radius: 12px;
  background: #f3f9fe;
  border: 1px solid #d8eaf8;
}

.download-row-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.dl-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 900;
  flex-shrink: 0;
}

.dl-badge-android {
  background: #dff4e8;
  color: #157347;
}

.dl-badge-ios {
  background: #e1effc;
  color: #0e588a;
}

.dl-title {
  margin: 0 0 2px;
  font-size: 14px;
  font-weight: 800;
  color: var(--sea-navy-deep);
}

.dl-sub {
  margin: 0;
  font-size: 12px;
  color: var(--sea-muted);
}

.download-row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.download-row-recommended {
  border-color: #f3a447;
  background: #fff9f0;
}

.dl-rec-tag {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  background: #ffedd5;
  color: #b45309;
  font-size: 11px;
  font-weight: 700;
  vertical-align: middle;
}

.dialog-tip {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #fff8eb;
  border: 1px solid #f4dfb6;
  font-size: 12.5px;
  color: #8a5308;
  line-height: 1.5;
}

.dialog-tip-info {
  background: #eef7ff;
  border-color: #bfdefa;
  color: #0e4f7d;
}

.dialog-tip-warn {
  background: #fff4e6;
  border-color: #f5c28b;
  color: #9a4706;
}

.dialog-cta-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 14px;
}

.dialog-cta-row {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}

.benefits-modal-body,
.notice-modal-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.benefit-summary-item,
.notice-modal-section {
  padding: 11px 12px;
  border-radius: 10px;
  background: #f3f9fe;
  border: 1px solid #dcecf8;
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--sea-navy);
}

.notice-modal-section.highlighted {
  background: #eaf5fe;
  border-color: #9acbef;
}

.notice-modal-heading {
  margin: 0 0 5px;
  font-size: 14px;
  font-weight: 800;
  color: var(--sea-navy-deep);
}

.notice-modal-text {
  margin: 0;
  font-size: 13px;
  color: #365674;
  line-height: 1.6;
}

.notice-highlights-list {
  margin: 0;
  padding-left: 18px;
  font-size: 13px;
  color: #365674;
  line-height: 1.65;
}

.benefit-extra-note {
  margin: 0;
  font-size: 12.5px;
  color: var(--sea-muted);
  line-height: 1.5;
}

/* ============ 超窄屏适配（<= 350px） ============ */
@media (max-width: 350px) {
  .vip-cards-grid {
    grid-template-columns: 1fr;
  }

  .contact-split-row {
    grid-template-columns: 1fr;
  }

  .brand-title {
    font-size: 15.5px;
  }

  .mbar-download-btn {
    min-width: 126px;
    padding: 0 14px;
    font-size: 14.5px;
  }
}

/* ============ 平板端适配（>= 640px） ============ */
@media (min-width: 640px) {
  .container {
    padding-inline: 20px;
  }

  .hide-xs {
    display: inline;
  }

  .hero-frame {
    aspect-ratio: 16 / 9;
  }

  .hero-info-strip {
    padding: 12px 24px;
    gap: 8px 14px;
  }

  .feature-slide-card {
    flex: 0 0 48%;
  }

  .vip-card {
    min-height: 144px;
    padding: 16px 16px;
  }

  .vip-card-title {
    font-size: 19px;
  }

  .vip-card-desc {
    font-size: 13px;
  }
}

/* ============ 桌面端响应式扩展（>= 960px） ============ */
@media (min-width: 960px) {
  .header-inner {
    height: 60px;
  }

  .brand-title {
    font-size: 19px;
  }

  .desktop-nav {
    display: flex;
    align-items: center;
    gap: 24px;
  }

  .desktop-nav-link {
    font-size: 14.5px;
    font-weight: 700;
    color: #325777;
    text-decoration: none;
    transition: color 0.16s ease;
  }

  .desktop-nav-link:hover {
    color: var(--sea-azure);
  }

  .hero-band {
    max-width: 1120px;
    margin: 16px auto 0;
    padding-inline: 20px;
    box-sizing: border-box;
  }

  .hero-card-shell {
    display: grid;
    grid-template-columns: minmax(300px, 370px) minmax(0, 1fr);
    border-radius: 20px;
    overflow: hidden;
    box-shadow: 0 16px 36px rgba(14, 50, 86, 0.16);
    background: linear-gradient(135deg, #0d3258 0%, #154d80 100%);
  }

  .hero-frame {
    order: 2;
    aspect-ratio: 16 / 9;
    height: 100%;
  }

  .hero-info-strip {
    order: 1;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    text-align: left;
    padding: 32px 28px;
    gap: 12px;
    border-top: none;
    border-right: 1px solid rgba(241, 198, 106, 0.22);
    background: linear-gradient(160deg, #0b2d50 0%, #165187 100%);
  }

  .hero-version-pill {
    font-size: 13px;
    padding: 5px 14px;
  }

  .hero-headline {
    font-size: 32px;
    line-height: 1.2;
  }

  .hero-tagline {
    font-size: 15px;
  }

  .main-flow {
    gap: 20px;
    padding-top: 18px;
    padding-bottom: 42px;
  }

  .cta-twin-grid {
    max-width: 620px;
    margin-inline: auto;
    width: 100%;
    gap: 16px;
  }

  .cta-btn {
    min-height: 54px;
    font-size: 17px;
  }

  .quick-grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }

  .quick-cell {
    min-height: 98px;
  }

  .quick-cell::before {
    display: none;
  }

  .quick-cell:not(:nth-child(3n))::after {
    display: none;
  }

  .quick-cell:not(:last-child)::after {
    content: '';
    display: block;
    position: absolute;
    top: 20%;
    bottom: 20%;
    right: 0;
    width: 1px;
    background: #edf4fa;
  }

  .quick-prop-icon {
    width: 52px;
    height: 52px;
  }

  .quick-title {
    font-size: 14px;
  }

  .core-conversion-layout {
    display: grid;
    grid-template-columns: minmax(0, 1.06fr) minmax(0, 0.94fr);
    align-items: start;
    gap: 18px;
  }

  .register-card {
    padding: 22px 24px 24px;
  }

  .vip-cards-grid {
    gap: 14px;
  }

  .vip-card {
    min-height: 168px;
    padding: 18px 18px;
  }

  .notice-card {
    padding: 18px 20px 14px;
  }

  .feature-slide-card {
    flex: 0 0 calc((100% - 24px) / 3);
    min-height: 196px;
  }

  .feature-slide-copy {
    max-width: 61%;
  }

  .contact-grid {
    display: grid;
    grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.15fr);
    gap: 22px;
    align-items: start;
  }

  .service-panel {
    padding: 20px 24px 24px;
  }

  .site-footer {
    padding: 22px 0 32px;
  }

  .footer-inner {
    flex-direction: row;
    justify-content: space-between;
  }

  .mobile-bottom-bar {
    display: none;
  }
}
</style>
