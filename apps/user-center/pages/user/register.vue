<template>
  <div class="landing-page" id="top">
    <!-- 顶部通栏导航（保留登录态，绝不清除用户会话） -->
    <header class="site-header">
      <div class="container header-inner">
        <a href="#top" class="brand-link" @click.prevent="scrollToSection('top')">
          <img
            :src="gameInfo.icon_url || '/images/game-icon-op.png'"
            :alt="`${gameInfo.game_name} 图标`"
            class="brand-icon"
            width="36"
            height="36"
          />
          <div class="brand-text">
            <span class="brand-title">{{ gameInfo.game_name }}</span>
            <span class="brand-badge">官方推广页</span>
          </div>
        </a>

        <div class="header-actions">
          <template v-if="isPlayerLoggedIn">
            <div class="logged-pill" :title="`当前登录账号：${loggedUsername}`">
              <span class="logged-dot" aria-hidden="true"></span>
              <span class="logged-name">{{ loggedUsername }}</span>
              <span class="logged-sep" aria-hidden="true">·</span>
              <span class="logged-coins">{{ formatCoins(loggedBalance) }} 币</span>
            </div>
            <NuxtLink to="/user/cashier" class="btn btn-soft btn-sm hide-xs">直充</NuxtLink>
            <NuxtLink to="/user/home" class="btn btn-primary btn-sm">进入会员中心</NuxtLink>
          </template>
          <template v-else>
            <NuxtLink to="/user/login" class="btn btn-ghost btn-sm">登录</NuxtLink>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              @click="scrollToSection('register')"
            >
              立即注册
            </button>
          </template>
        </div>
      </div>
    </header>

    <main class="container main-stack">
      <!-- 区块 1：头部双宣传图（PC 并排双图，移动端横向 snap 轮播） -->
      <section class="hero-section" aria-label="游戏精彩宣传图">
        <div
          ref="heroTrackRef"
          class="hero-rail"
          @scroll.passive="handleHeroScroll"
        >
          <article
            v-for="(banner, idx) in landing.banners"
            :key="`${banner.image}-${idx}`"
            class="hero-card"
          >
            <button
              type="button"
              class="hero-card-trigger"
              :aria-label="`查看大图：${banner.title || `${gameInfo.game_name} 宣传图 ${idx + 1}`}`"
              @click="openLightbox(idx)"
            >
              <img
                :src="banner.image"
                :alt="banner.title || `${gameInfo.game_name} 宣传图 ${idx + 1}`"
                class="hero-img"
                width="1080"
                height="608"
                :fetchpriority="idx === 0 ? 'high' : 'auto'"
                decoding="async"
                @error="handleBannerError($event, idx)"
              />
              <div class="hero-scrim" aria-hidden="true"></div>
              <div v-if="banner.title || banner.subtitle" class="hero-caption">
                <span class="hero-kicker">精选展示 {{ idx + 1 }}/{{ landing.banners.length }}</span>
                <h2 v-if="banner.title" class="hero-title">{{ banner.title }}</h2>
                <p v-if="banner.subtitle" class="hero-subtitle">{{ banner.subtitle }}</p>
              </div>
              <span class="hero-zoom-badge" aria-hidden="true">查看大图</span>
            </button>
          </article>
        </div>

        <!-- 移动端轮播圆点 -->
        <div
          v-if="landing.banners.length > 1"
          class="hero-dots"
          role="tablist"
          aria-label="切换宣传图"
        >
          <button
            v-for="(_, idx) in landing.banners"
            :key="idx"
            type="button"
            class="hero-dot"
            :class="{ active: activeBannerIndex === idx }"
            :aria-label="`第 ${idx + 1} 张宣传图`"
            :aria-selected="activeBannerIndex === idx"
            @click="scrollToBanner(idx)"
          ></button>
        </div>
      </section>

      <!-- 区块 2：App 头部信息卡 + 专属邀请条 + 6 宫格快捷导航 -->
      <section class="surface-card app-hero-card">
        <div class="app-header-row">
          <div class="app-identity">
            <img
              :src="gameInfo.icon_url || '/images/game-icon-op.png'"
              :alt="`${gameInfo.game_name} 图标`"
              class="app-icon"
              width="72"
              height="72"
            />
            <div class="app-meta">
              <div class="app-title-line">
                <h1 class="app-name">{{ gameInfo.game_name }}</h1>
                <span class="device-pill">{{ deviceBadgeText }}</span>
              </div>
              <p class="app-subtitle">{{ landing.subtitle }}</p>
              <div class="tag-list">
                <span v-for="tag in landing.tags" :key="tag" class="tag-chip">{{ tag }}</span>
              </div>
            </div>
          </div>

          <div class="app-cta-group">
            <button type="button" class="btn btn-primary btn-lg" @click="openDownloadDialog">
              <span aria-hidden="true">⬇️</span>
              <span>游戏下载</span>
            </button>
            <NuxtLink
              v-if="isPlayerLoggedIn"
              to="/user/home"
              class="btn btn-secondary btn-lg"
            >
              <span aria-hidden="true">⚓</span>
              <span>会员中心</span>
            </NuxtLink>
            <button
              v-else
              type="button"
              class="btn btn-secondary btn-lg"
              @click="scrollToSection('register')"
            >
              <span aria-hidden="true">✨</span>
              <span>注册账号</span>
            </button>
          </div>
        </div>

        <!-- 专属推广渠道条 -->
        <div
          class="channel-strip"
          :class="{
            'channel-ok': channelState.valid,
            'channel-warn': !channelState.valid && !configLoading,
          }"
        >
          <div class="channel-strip-left">
            <span class="channel-badge">{{ channelState.valid ? '专属邀请' : '提示' }}</span>
            <span v-if="configLoading" class="channel-text">正在加载推广渠道与游戏配置...</span>
            <span v-else-if="channelState.valid" class="channel-text">
              代理码 <strong>{{ urlParams.channel_code }}</strong> · {{ channelState.message }}
            </span>
            <span v-else class="channel-text">
              {{ channelState.message || '当前链接未携带有效代理码，您仍可浏览游戏资讯或在下方联系我们留言。' }}
            </span>
          </div>
          <button
            v-if="channelState.valid"
            type="button"
            class="copy-chip"
            @click="copyShareLink"
          >
            {{ shareCopied ? '已复制链接 ✓' : '复制分享链接' }}
          </button>
        </div>

        <!-- 6 宫格功能导航（对标竞品直达结构，全部绑定真实路由或页面锚点） -->
        <nav class="quick-grid" aria-label="快捷功能导航">
          <button type="button" class="quick-item" @click="goMemberRoute('/user/cashier')">
            <span class="quick-icon qi-orange" aria-hidden="true">💳</span>
            <span class="quick-label">会员充值</span>
            <span class="quick-desc">1元={{ benefits.ptb_exchange_rate }}币</span>
          </button>
          <button type="button" class="quick-item" @click="scrollToSection('register')">
            <span class="quick-icon qi-coral" aria-hidden="true">📝</span>
            <span class="quick-label">账号注册</span>
            <span class="quick-desc">{{ isPlayerLoggedIn ? '已登录' : '极速开号' }}</span>
          </button>
          <NuxtLink to="/user/cdk-redeem" class="quick-item">
            <span class="quick-icon qi-gold" aria-hidden="true">🎟️</span>
            <span class="quick-label">CDK 兑换</span>
            <span class="quick-desc">礼包码直领</span>
          </NuxtLink>
          <button
            type="button"
            class="quick-item"
            @click="isPlayerLoggedIn ? router.push('/user/benefits') : scrollToSection('benefits')"
          >
            <span class="quick-icon qi-teal" aria-hidden="true">⭐</span>
            <span class="quick-label">月卡权益</span>
            <span class="quick-desc">每日648币</span>
          </button>
          <button type="button" class="quick-item" @click="goMemberRoute('/user/mall')">
            <span class="quick-icon qi-rose" aria-hidden="true">🎁</span>
            <span class="quick-label">礼包商城</span>
            <span class="quick-desc">超值直购</span>
          </button>
          <button type="button" class="quick-item quick-item-highlight" @click="scrollToSection('contact')">
            <span class="quick-badge">直达</span>
            <span class="quick-icon qi-mint" aria-hidden="true">💬</span>
            <span class="quick-label">联系我们</span>
            <span class="quick-desc">在线留言</span>
          </button>
        </nav>
      </section>

      <!-- 区块 3：双栏信息区（游戏介绍 + 最新公告） -->
      <section class="two-col-grid" aria-label="游戏介绍与公告">
        <article id="intro" class="surface-card info-card">
          <div class="card-head">
            <span class="card-icon" aria-hidden="true">🧭</span>
            <h2 class="card-title">游戏介绍</h2>
          </div>
          <p class="info-paragraph">{{ landing.intro }}</p>
        </article>

        <article id="notice" class="surface-card info-card notice-card">
          <div class="card-head">
            <span class="card-icon" aria-hidden="true">📢</span>
            <h2 class="card-title">最新公告</h2>
          </div>
          <p class="info-paragraph">{{ landing.notice }}</p>
        </article>
      </section>

      <!-- 区块 4：核心转化区（左：福利与新手指引；右：账号注册） -->
      <section class="two-col-grid core-grid">
        <!-- 左栏：福利预览 + 3 步指引 -->
        <div class="left-stack">
          <article id="benefits" class="surface-card info-card">
            <div class="card-head-split">
              <div class="card-head">
                <span class="card-icon" aria-hidden="true">👑</span>
                <h2 class="card-title">会员福利与权益</h2>
              </div>
              <button
                type="button"
                class="text-action-btn"
                @click="isPlayerLoggedIn ? router.push('/user/benefits') : openBenefitsDialog()"
              >
                {{ isPlayerLoggedIn ? '前往权益中心 →' : '查看详情 →' }}
              </button>
            </div>

            <div class="benefit-cards-row">
              <div class="mini-benefit">
                <span class="mini-benefit-tag">畅玩月卡</span>
                <div class="mini-benefit-val">
                  <strong>{{ benefits.monthly_card.daily_coins }}</strong>
                  <span>平台币 / 天</span>
                </div>
                <p class="mini-benefit-sub">连续 {{ benefits.monthly_card.days }} 天可领 · 仅 ¥{{ benefits.monthly_card.price }}</p>
              </div>
              <div class="mini-benefit mini-benefit-teal">
                <span class="mini-benefit-tag">荣耀终身卡</span>
                <div class="mini-benefit-val">
                  <strong>{{ benefits.lifetime_card.daily_coins }}</strong>
                  <span>平台币 / 天</span>
                </div>
                <p class="mini-benefit-sub">永久有效每日领取 · ¥{{ benefits.lifetime_card.price }}</p>
              </div>
            </div>

            <ul class="highlight-list">
              <li v-for="(line, idx) in landing.highlights" :key="idx" class="highlight-item">
                <span class="highlight-check" aria-hidden="true">✓</span>
                <span>{{ line }}</span>
              </li>
            </ul>
          </article>

          <article class="surface-card info-card">
            <div class="card-head">
              <span class="card-icon" aria-hidden="true">🗺️</span>
              <h2 class="card-title">3 步快速开始游戏</h2>
            </div>
            <ol class="steps-list">
              <li class="step-item">
                <span class="step-num">1</span>
                <div class="step-body">
                  <h3>创建专属游戏账号</h3>
                  <p>在右侧填写用户名和密码，自动绑定推广福利渠道。</p>
                </div>
              </li>
              <li class="step-item">
                <span class="step-num">2</span>
                <div class="step-body">
                  <h3>下载配套客户端登录</h3>
                  <p>点击「游戏下载」安装 Android / iOS 客户端，使用同一账号密码登录。</p>
                </div>
              </li>
              <li class="step-item">
                <span class="step-num">3</span>
                <div class="step-body">
                  <h3>登录会员中心领福利</h3>
                  <p>支持支付宝/微信自助充值、月卡每日领币与 CDK 礼包兑换。</p>
                </div>
              </li>
            </ol>
          </article>
        </div>

        <!-- 右栏：注册卡片（保留登录状态，支持已登录玩家直接进中心或展开注册新号） -->
        <section id="register" class="surface-card register-card" aria-labelledby="register-heading">
          <div class="card-head-split">
            <div class="card-head">
              <span class="card-icon" aria-hidden="true">⚓</span>
              <div>
                <h2 id="register-heading" class="card-title">注册游戏账号</h2>
                <p class="card-sub">注册后自动同步客户端与会员中心</p>
              </div>
            </div>
            <NuxtLink v-if="!isPlayerLoggedIn" to="/user/login" class="text-action-btn">
              已有账号？登录
            </NuxtLink>
          </div>

          <!-- 已登录状态提示卡（不踢下线，保留全部操作自由） -->
          <div v-if="isPlayerLoggedIn" class="logged-panel">
            <div class="logged-panel-top">
              <div class="logged-avatar">{{ loggedUsername.charAt(0).toUpperCase() || 'U' }}</div>
              <div class="logged-panel-meta">
                <p class="logged-panel-title">当前已登录：<strong>{{ loggedUsername }}</strong></p>
                <p class="logged-panel-sub">平台币余额：<strong>{{ formatCoins(loggedBalance) }}</strong> · 您的登录状态已安全保留</p>
              </div>
            </div>
            <div class="logged-panel-actions">
              <NuxtLink to="/user/home" class="btn btn-primary btn-md">进入会员中心</NuxtLink>
              <NuxtLink to="/user/cashier" class="btn btn-secondary btn-md">立即充值</NuxtLink>
              <button
                type="button"
                class="btn btn-ghost btn-md"
                @click="showRegisterWhileLoggedIn = !showRegisterWhileLoggedIn"
              >
                {{ showRegisterWhileLoggedIn ? '收起注册表单' : '注册其他账号' }}
              </button>
            </div>
          </div>

          <!-- 代理状态提示 -->
          <div
            v-if="(!isPlayerLoggedIn || showRegisterWhileLoggedIn) && !configLoading && !channelState.valid"
            class="alert-banner alert-error"
            role="alert"
          >
            <span aria-hidden="true">⚠️</span>
            <span>{{ channelState.message || '该推广链接无效或缺少代理码，暂时无法注册。如有需要请直接下方留言获取链接。' }}</span>
          </div>

          <!-- 语义化注册表单 -->
          <form
            v-if="!isPlayerLoggedIn || showRegisterWhileLoggedIn"
            class="form-stack"
            novalidate
            @submit.prevent="handleRegister"
          >
            <div class="form-field">
              <label for="reg-channel" class="field-label">代理推广码</label>
              <div class="input-shell input-readonly">
                <span class="input-prefix" aria-hidden="true">🏷️</span>
                <input
                  id="reg-channel"
                  type="text"
                  class="field-input"
                  :value="urlParams.channel_code || '未携带推广码'"
                  readonly
                  aria-readonly="true"
                />
                <span class="readonly-hint">{{ channelState.valid ? '自动绑定' : '需有效链接' }}</span>
              </div>
            </div>

            <div class="form-field">
              <label for="reg-username" class="field-label">用户名 <span class="req">*</span></label>
              <div class="input-shell">
                <span class="input-prefix" aria-hidden="true">👤</span>
                <input
                  id="reg-username"
                  v-model="regForm.username"
                  type="text"
                  class="field-input"
                  placeholder="请输入 3-32 位字母/数字用户名"
                  maxlength="32"
                  autocomplete="username"
                  :disabled="regLoading || !channelState.valid"
                  required
                />
              </div>
            </div>

            <div class="form-field">
              <label for="reg-password" class="field-label">登录密码 <span class="req">*</span></label>
              <div class="input-shell">
                <span class="input-prefix" aria-hidden="true">🔒</span>
                <input
                  id="reg-password"
                  v-model="regForm.password"
                  :type="showRegPwd ? 'text' : 'password'"
                  class="field-input"
                  placeholder="请输入登录密码（至少 6 位）"
                  maxlength="64"
                  autocomplete="new-password"
                  :disabled="regLoading || !channelState.valid"
                  required
                />
                <button
                  type="button"
                  class="eye-btn"
                  :aria-label="showRegPwd ? '隐藏密码' : '显示密码'"
                  @click="showRegPwd = !showRegPwd"
                >
                  {{ showRegPwd ? '隐藏' : '显示' }}
                </button>
              </div>
            </div>

            <div class="form-field">
              <label for="reg-confirm" class="field-label">确认密码 <span class="req">*</span></label>
              <div class="input-shell">
                <span class="input-prefix" aria-hidden="true">🔒</span>
                <input
                  id="reg-confirm"
                  v-model="regForm.confirmPassword"
                  :type="showRegPwd ? 'text' : 'password'"
                  class="field-input"
                  placeholder="请再次输入登录密码"
                  maxlength="64"
                  autocomplete="new-password"
                  :disabled="regLoading || !channelState.valid"
                  required
                />
              </div>
              <p
                v-if="regForm.confirmPassword && regForm.password !== regForm.confirmPassword"
                class="field-hint field-hint-error"
              >
                两次输入的密码不一致
              </p>
            </div>

            <div class="form-field">
              <label for="reg-captcha" class="field-label">图形验证码 <span class="req">*</span></label>
              <div class="captcha-row">
                <div class="input-shell captcha-input-shell">
                  <span class="input-prefix" aria-hidden="true">🔑</span>
                  <input
                    id="reg-captcha"
                    v-model="regForm.captchaInput"
                    type="text"
                    class="field-input captcha-text-input"
                    placeholder="4位验证码"
                    maxlength="4"
                    autocomplete="off"
                    :disabled="regLoading || !channelState.valid || regCaptcha.loading"
                    required
                  />
                </div>
                <button
                  type="button"
                  class="captcha-box"
                  :title="regCaptcha.error ? '点击重试' : '点击刷新验证码'"
                  aria-label="刷新注册验证码"
                  @click="fetchRegCaptcha"
                >
                  <img
                    v-if="regCaptcha.image"
                    :src="regCaptcha.image"
                    class="captcha-img"
                    alt="注册图形验证码"
                    draggable="false"
                  />
                  <span v-else class="captcha-placeholder">
                    {{ regCaptcha.error ? '点击重试' : '加载中...' }}
                  </span>
                </button>
              </div>
            </div>

            <div v-if="regErrorMsg" class="alert-banner alert-error" role="alert">
              <span aria-hidden="true">⚠️</span>
              <span>{{ regErrorMsg }}</span>
            </div>

            <button
              type="submit"
              class="btn btn-primary btn-block btn-lg"
              :disabled="!isRegFormValid || regLoading || configLoading"
            >
              <span v-if="!regLoading">立即创建游戏账号</span>
              <span v-else>正在提交注册...</span>
            </button>
          </form>
        </section>
      </section>

      <!-- 区块 5：通栏「联系我们 & 玩家留言板」（只写不公开列表，仅超管后台可见） -->
      <section id="contact" class="surface-card contact-section" aria-labelledby="contact-heading">
        <div class="contact-header">
          <span class="contact-eyebrow">CONTACT US · 官方直连</span>
          <h2 id="contact-heading" class="contact-title">联系我们 · 玩家留言板</h2>
          <p class="contact-subtitle">
            下载安装遇到问题、咨询首充月卡福利、或洽谈代理合作？留下您的联系方式，官方运营客服第一时间主动回访。
          </p>
        </div>

        <div class="contact-grid">
          <!-- 左侧：官方客服与隐私承诺 -->
          <aside class="contact-aside">
            <div class="aside-box aside-box-warm">
              <h3 class="aside-title">官方直连保障</h3>
              <ul class="aside-points">
                <li>
                  <span class="aside-dot" aria-hidden="true">⚡</span>
                  <span>留言直达官方运营后台，无需排队等待</span>
                </li>
                <li>
                  <span class="aside-dot" aria-hidden="true">🔐</span>
                  <span><strong>隐私保护：</strong>您的联系方式仅官方客服回访可见，绝不对外公开</span>
                </li>
                <li>
                  <span class="aside-dot" aria-hidden="true">🎁</span>
                  <span>支持安装包获取、账号找回、充值核查与代理合作</span>
                </li>
              </ul>
            </div>

            <!-- 若后台配置了 kefu_line 则展示直达客服 -->
            <div v-if="contactInfo.kefu_line" class="aside-box aside-box-teal">
              <h3 class="aside-title">在线客服快捷通道</h3>
              <p class="aside-kefu-text">{{ contactInfo.kefu_line }}</p>
              <div class="aside-kefu-actions">
                <a
                  v-if="isHttpUrl(contactInfo.kefu_line)"
                  :href="contactInfo.kefu_line"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="btn btn-primary btn-sm"
                >
                  直接打开客服
                </a>
                <button
                  type="button"
                  class="btn btn-soft btn-sm"
                  @click="copyKefuContact"
                >
                  {{ kefuCopied ? '已复制 ✓' : '复制联系方式' }}
                </button>
              </div>
            </div>

            <!-- 快捷咨询场景点击填充 -->
            <div class="aside-box">
              <h3 class="aside-title">常见问题一键选择</h3>
              <div class="quick-topic-list">
                <button
                  type="button"
                  class="quick-topic-btn"
                  @click="prefillFeedbackTopic('download', '你好，我需要获取最新游戏安装包及安装指导。')"
                >
                  📲 获取最新安装包
                </button>
                <button
                  type="button"
                  class="quick-topic-btn"
                  @click="prefillFeedbackTopic('payment', '你好，想咨询首充返利、月卡或终身卡福利详情。')"
                >
                  💎 咨询充值与福利
                </button>
                <button
                  type="button"
                  class="quick-topic-btn"
                  @click="prefillFeedbackTopic('agent', '你好，我想咨询游戏推广代理合作政策。')"
                >
                  🤝 代理合作咨询
                </button>
              </div>
            </div>
          </aside>

          <!-- 右侧：玩家留言表单 -->
          <div class="contact-form-wrap">
            <!-- 提交成功回执卡 -->
            <div v-if="fbSuccessTicket" class="feedback-success-card" role="status" aria-live="polite">
              <div class="success-icon-circle" aria-hidden="true">✓</div>
              <h3 class="success-title">留言已收到，我们将尽快联系您！</h3>
              <p class="success-desc">
                您的反馈已加密直达官方运营团队，请留意您留下的联系方式好友申请或来电。
              </p>
              <div class="ticket-pill">
                <span class="ticket-label">回执单号</span>
                <code class="ticket-code">{{ fbSuccessTicket }}</code>
                <button type="button" class="copy-chip" @click="copyTicketNo">
                  {{ ticketCopied ? '已复制 ✓' : '复制' }}
                </button>
              </div>
              <button type="button" class="btn btn-secondary btn-md" @click="resetFeedbackForm">
                继续提交新留言
              </button>
            </div>

            <!-- 留言表单 -->
            <form v-else class="form-stack" novalidate @submit.prevent="handleFeedbackSubmit">
              <div class="form-field">
                <span id="fb-category-label" class="field-label">咨询分类 <span class="req">*</span></span>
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

              <div class="contact-input-row">
                <div class="form-field contact-type-field">
                  <label for="fb-contact-type" class="field-label">联系方式类型 <span class="req">*</span></label>
                  <div class="input-shell">
                    <select
                      id="fb-contact-type"
                      v-model="fbForm.contact_type"
                      class="field-input field-select"
                      :disabled="fbLoading"
                    >
                      <option v-for="ct in contactTypes" :key="ct.value" :value="ct.value">
                        {{ ct.label }}
                      </option>
                    </select>
                  </div>
                </div>

                <div class="form-field contact-val-field">
                  <label for="fb-contact-val" class="field-label">联系号码 <span class="req">*</span></label>
                  <div class="input-shell">
                    <input
                      id="fb-contact-val"
                      v-model="fbForm.contact_value"
                      type="text"
                      :inputmode="fbForm.contact_type === 'phone' || fbForm.contact_type === 'qq' ? 'tel' : 'text'"
                      class="field-input field-input-plain"
                      :placeholder="currentContactPlaceholder"
                      maxlength="100"
                      :disabled="fbLoading"
                      required
                    />
                  </div>
                </div>
              </div>

              <div class="form-field">
                <label for="fb-account-hint" class="field-label">
                  游戏账号 / 角色名 <span class="opt-tag">（选填）</span>
                </label>
                <div class="input-shell">
                  <span class="input-prefix" aria-hidden="true">🎮</span>
                  <input
                    id="fb-account-hint"
                    v-model="fbForm.account_hint"
                    type="text"
                    class="field-input"
                    placeholder="如已有账号可填写，方便客服更快核对信息"
                    maxlength="100"
                    :disabled="fbLoading"
                  />
                </div>
              </div>

              <div class="form-field">
                <div class="label-row">
                  <label for="fb-content" class="field-label">留言内容 <span class="req">*</span></label>
                  <span class="char-counter">{{ fbForm.content.trim().length }} / 500</span>
                </div>
                <div class="textarea-shell">
                  <textarea
                    id="fb-content"
                    v-model="fbForm.content"
                    class="field-textarea"
                    rows="4"
                    maxlength="500"
                    placeholder="请简要描述您遇到的问题或需求（至少 5 个字）..."
                    :disabled="fbLoading"
                    required
                  ></textarea>
                </div>
              </div>

              <div class="form-field">
                <label for="fb-captcha" class="field-label">图形验证码 <span class="req">*</span></label>
                <div class="captcha-row">
                  <div class="input-shell captcha-input-shell">
                    <span class="input-prefix" aria-hidden="true">🔑</span>
                    <input
                      id="fb-captcha"
                      v-model="fbForm.captchaInput"
                      type="text"
                      class="field-input captcha-text-input"
                      placeholder="4位验证码"
                      maxlength="4"
                      autocomplete="off"
                      :disabled="fbLoading || fbCaptcha.loading"
                      required
                    />
                  </div>
                  <button
                    type="button"
                    class="captcha-box"
                    :title="fbCaptcha.error ? '点击重试' : '点击刷新验证码'"
                    aria-label="刷新留言验证码"
                    @click="fetchFbCaptcha"
                  >
                    <img
                      v-if="fbCaptcha.image"
                      :src="fbCaptcha.image"
                      class="captcha-img"
                      alt="留言图形验证码"
                      draggable="false"
                    />
                    <span v-else class="captcha-placeholder">
                      {{ fbCaptcha.error ? '点击重试' : '加载中...' }}
                    </span>
                  </button>
                </div>
              </div>

              <div v-if="fbErrorMsg" class="alert-banner alert-error" role="alert">
                <span aria-hidden="true">⚠️</span>
                <span>{{ fbErrorMsg }}</span>
              </div>

              <button
                type="submit"
                class="btn btn-primary btn-block btn-lg"
                :disabled="!isFbFormValid || fbLoading"
              >
                <span v-if="!fbLoading">提交留言，等待官方回访</span>
                <span v-else>正在提交留言...</span>
              </button>
            </form>
          </div>
        </div>
      </section>
    </main>

    <!-- 页脚 -->
    <footer class="site-footer">
      <div class="container footer-inner">
        <p class="footer-copy">{{ gameInfo.game_name }} · 官方会员服务与推广中心</p>
        <div class="footer-links">
          <button type="button" class="footer-link-btn" @click="scrollToSection('top')">回到顶部</button>
          <NuxtLink to="/user/login" class="footer-link-btn">会员登录</NuxtLink>
          <NuxtLink to="/user/cdk-redeem" class="footer-link-btn">CDK兑换</NuxtLink>
          <button type="button" class="footer-link-btn" @click="scrollToSection('contact')">联系我们</button>
        </div>
      </div>
    </footer>

    <!-- 原生 Dialog 1：客户端下载弹窗（直接读取后台 Games 表配置） -->
    <dialog
      ref="downloadDialogRef"
      class="native-dialog"
      aria-labelledby="download-dialog-title"
      @click="handleDialogBackdropClick($event, downloadDialogRef)"
    >
      <div class="dialog-panel">
        <div class="dialog-head">
          <h3 id="download-dialog-title" class="dialog-title">下载 {{ gameInfo.game_name }} 客户端</h3>
          <button type="button" class="dialog-close-btn" aria-label="关闭弹窗" @click="closeDialog(downloadDialogRef)">
            ✕
          </button>
        </div>

        <p class="dialog-lead">
          请选择您的设备系统下载配套客户端，安装后使用本页注册的账号密码即可直接登录游戏。
        </p>

        <div class="download-options">
          <div class="download-row">
            <div class="download-row-meta">
              <span class="dl-icon" aria-hidden="true">🤖</span>
              <div>
                <p class="dl-title">Android 安卓版</p>
                <p class="dl-sub">
                  {{ gameInfo.android_download_url ? '官方最新安卓安装包' : '暂未配置公开直链' }}
                </p>
              </div>
            </div>
            <div class="download-row-actions">
              <a
                v-if="gameInfo.android_download_url"
                :href="gameInfo.android_download_url"
                target="_blank"
                rel="noopener noreferrer"
                class="btn btn-primary btn-sm"
              >
                立即下载
              </a>
              <button
                v-if="gameInfo.android_download_url"
                type="button"
                class="btn btn-soft btn-sm"
                @click="copyDownloadUrl(gameInfo.android_download_url, 'android')"
              >
                {{ copiedDl === 'android' ? '已复制 ✓' : '复制' }}
              </button>
              <button
                v-else
                type="button"
                class="btn btn-soft btn-sm"
                @click="goAskDownload('Android 安卓客户端')"
              >
                留言获取
              </button>
            </div>
          </div>

          <div class="download-row">
            <div class="download-row-meta">
              <span class="dl-icon" aria-hidden="true">🍎</span>
              <div>
                <p class="dl-title">iOS 苹果版</p>
                <p class="dl-sub">
                  {{ gameInfo.ios_download_url ? '官方最新 iOS 安装入口' : '暂未配置公开直链' }}
                </p>
              </div>
            </div>
            <div class="download-row-actions">
              <a
                v-if="gameInfo.ios_download_url"
                :href="gameInfo.ios_download_url"
                target="_blank"
                rel="noopener noreferrer"
                class="btn btn-primary btn-sm"
              >
                立即下载
              </a>
              <button
                v-if="gameInfo.ios_download_url"
                type="button"
                class="btn btn-soft btn-sm"
                @click="copyDownloadUrl(gameInfo.ios_download_url, 'ios')"
              >
                {{ copiedDl === 'ios' ? '已复制 ✓' : '复制' }}
              </button>
              <button
                v-else
                type="button"
                class="btn btn-soft btn-sm"
                @click="goAskDownload('iOS 苹果客户端')"
              >
                留言获取
              </button>
            </div>
          </div>
        </div>

        <div v-if="!gameInfo.android_download_url && !gameInfo.ios_download_url" class="dialog-tip">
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
        <div class="success-icon-circle success-icon-lg" aria-hidden="true">✓</div>
        <h3 id="reg-success-title" class="dialog-title">账号注册成功！</h3>
        <p class="dialog-lead">
          恭喜您成功创建账号 <strong>{{ lastRegisteredUsername }}</strong>！<br />
          请下载游戏客户端登录，或前往会员中心查看月卡与直充福利。
        </p>
        <div class="dialog-cta-stack">
          <button
            type="button"
            class="btn btn-primary btn-block btn-lg"
            @click="switchSuccessToDownload"
          >
            ⬇️ 立即下载客户端
          </button>
          <button
            type="button"
            class="btn btn-secondary btn-block btn-lg"
            @click="goToLoginAfterRegister"
          >
            前往会员中心登录
          </button>
          <button
            type="button"
            class="btn btn-ghost btn-block btn-sm"
            @click="closeDialog(regSuccessDialogRef)"
          >
            留在本页继续浏览
          </button>
        </div>
      </div>
    </dialog>

    <!-- 原生 Dialog 3：福利详情弹窗 -->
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
            class="btn btn-primary btn-md"
            @click="closeDialog(benefitsDialogRef); scrollToSection('register')"
          >
            先去注册账号
          </button>
          <NuxtLink to="/user/login" class="btn btn-secondary btn-md" @click="closeDialog(benefitsDialogRef)">
            已有账号去登录
          </NuxtLink>
        </div>
      </div>
    </dialog>

    <!-- 原生 Dialog 4：宣传图灯箱预览 -->
    <dialog
      ref="lightboxDialogRef"
      class="native-dialog lightbox-dialog"
      aria-labelledby="lightbox-title"
      @click="handleDialogBackdropClick($event, lightboxDialogRef)"
    >
      <div class="lightbox-panel" v-if="currentLightboxBanner">
        <button type="button" class="lightbox-close" aria-label="关闭大图" @click="closeDialog(lightboxDialogRef)">
          ✕
        </button>
        <img
          :src="currentLightboxBanner.image"
          :alt="currentLightboxBanner.title || '宣传图预览'"
          class="lightbox-img"
        />
        <div class="lightbox-footer">
          <div>
            <h3 id="lightbox-title" class="lightbox-title">{{ currentLightboxBanner.title || gameInfo.game_name }}</h3>
            <p v-if="currentLightboxBanner.subtitle" class="lightbox-sub">{{ currentLightboxBanner.subtitle }}</p>
          </div>
          <div v-if="landing.banners.length > 1" class="lightbox-nav">
            <button type="button" class="btn btn-soft btn-sm" @click="stepLightbox(-1)">上一张</button>
            <button type="button" class="btn btn-soft btn-sm" @click="stepLightbox(1)">下一张</button>
          </div>
        </div>
      </div>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '~/store/auth';

definePageMeta({
  layout: 'auth',
});

interface BannerItem {
  image: string;
  title: string;
  subtitle: string;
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

const channelState = reactive({
  valid: false,
  is_active: false,
  message: '',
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
  subtitle: '集结伙伴，开启你的航海冒险',
  tags: ['伙伴养成', '航海冒险', '专属邀请'],
  intro:
    '创建专属航海账号，与伙伴一起踏上伟大航路。注册后使用同一账号密码登录配套游戏客户端，即可同步享受会员中心直充、月卡每日领币与专属客服服务。',
  notice:
    '请使用启航配套客户端登录。如遇下载安装、账号注册或充值福利问题，欢迎直接在下方「联系我们」留言，运营团队将第一时间主动联系您。',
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

const deviceBadgeText = computed(() => {
  const d = String(gameInfo.supported_devices || 'All').toLowerCase();
  if (d === 'android') return 'Android';
  if (d === 'ios') return 'iOS';
  return 'Android / iOS';
});

// ---- 宣传图轮播 & 灯箱 ----
const heroTrackRef = ref<HTMLElement | null>(null);
const activeBannerIndex = ref(0);
const lightboxIndex = ref(0);

const currentLightboxBanner = computed(() => landing.banners[lightboxIndex.value] || landing.banners[0]);

function handleHeroScroll() {
  const el = heroTrackRef.value;
  if (!el || el.clientWidth <= 0) return;
  const idx = Math.round(el.scrollLeft / (el.clientWidth * 0.88));
  activeBannerIndex.value = Math.max(0, Math.min(landing.banners.length - 1, idx));
}

function scrollToBanner(idx: number) {
  const el = heroTrackRef.value;
  if (!el) return;
  activeBannerIndex.value = idx;
  const cards = el.querySelectorAll<HTMLElement>('.hero-card');
  cards[idx]?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' });
}

function handleBannerError(e: Event, idx: number) {
  const img = e.target as HTMLImageElement | null;
  if (!img || img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  img.src = idx % 2 === 0 ? '/images/hero-banner-1.jpg' : '/images/hero-banner-2.jpg';
}

// ---- 原生 Dialog 管理 ----
const downloadDialogRef = ref<HTMLDialogElement | null>(null);
const regSuccessDialogRef = ref<HTMLDialogElement | null>(null);
const benefitsDialogRef = ref<HTMLDialogElement | null>(null);
const lightboxDialogRef = ref<HTMLDialogElement | null>(null);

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
  openDialog(downloadDialogRef.value);
}

function openBenefitsDialog() {
  openDialog(benefitsDialogRef.value);
}

function openLightbox(idx: number) {
  lightboxIndex.value = idx;
  openDialog(lightboxDialogRef.value);
}

function stepLightbox(delta: number) {
  const len = landing.banners.length;
  if (len <= 1) return;
  lightboxIndex.value = (lightboxIndex.value + delta + len) % len;
}

// ---- 平滑滚动与导航 ----
function scrollToSection(id: string) {
  if (!process.client) return;
  const target = document.getElementById(id);
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
const regForm = reactive({
  username: '',
  password: '',
  confirmPassword: '',
  captchaInput: '',
});
const showRegPwd = ref(false);
const regLoading = ref(false);
const regErrorMsg = ref('');
const lastRegisteredUsername = ref('');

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

const isRegFormValid = computed(() => {
  return (
    channelState.valid &&
    regForm.username.trim().length >= 3 &&
    regForm.password.length >= 6 &&
    regForm.password === regForm.confirmPassword &&
    regForm.captchaInput.trim().length === 4 &&
    Boolean(regCaptcha.token)
  );
});

async function handleRegister() {
  regErrorMsg.value = '';
  if (!channelState.valid || !urlParams.channel_code) {
    regErrorMsg.value = channelState.message || '缺少有效的代理推广码，无法注册';
    return;
  }
  if (regForm.username.trim().length < 3) {
    regErrorMsg.value = '用户名至少需要 3 个字符';
    return;
  }
  if (regForm.password.length < 6) {
    regErrorMsg.value = '登录密码至少需要 6 位';
    return;
  }
  if (regForm.password !== regForm.confirmPassword) {
    regErrorMsg.value = '两次输入的密码不一致';
    return;
  }
  if (regForm.captchaInput.trim().length !== 4) {
    regErrorMsg.value = '请输入 4 位图形验证码';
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

const isFbFormValid = computed(() => {
  return (
    fbForm.contact_value.trim().length >= 3 &&
    fbForm.content.trim().length >= 5 &&
    fbForm.captchaInput.trim().length === 4 &&
    Boolean(fbCaptcha.token)
  );
});

function prefillFeedbackTopic(category: string, templateText: string) {
  fbSuccessTicket.value = '';
  fbForm.category = category;
  if (!fbForm.content.trim()) {
    fbForm.content = templateText;
  }
  scrollToSection('contact');
}

function goAskDownload(platformName: string) {
  closeDialog(downloadDialogRef.value);
  fbSuccessTicket.value = '';
  fbForm.category = 'download';
  fbForm.content = `你好，我需要获取「${gameInfo.game_name}」最新的 ${platformName} 下载链接与安装指引。`;
  scrollToSection('contact');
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
  if (fbForm.captchaInput.trim().length !== 4) {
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
      // 回退为旧 check-channel 校验，避免配置接口偶发波动阻塞注册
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

  // 并行加载：恢复已有登录态、获取落地页配置、拉取两个独立验证码
  await Promise.all([
    restoreExistingUserSession(),
    loadLandingConfig(),
    fetchRegCaptcha(),
    fetchFbCaptcha(),
  ]);

  // 支持 URL hash 直达（如 /user/register#contact）
  if (process.client && route.hash) {
    const id = route.hash.replace(/^#/, '');
    if (id) {
      setTimeout(() => scrollToSection(id), 120);
    }
  }
});

useHead(() => ({
  title: `${gameInfo.game_name} - 官方推广与会员中心`,
}));
</script>

<style scoped>
/* ============ 基础容器与视觉变量 ============ */
.landing-page {
  min-height: 100dvh;
  background:
    radial-gradient(circle at 12% 0%, rgba(168, 50, 6, 0.08), transparent 36%),
    radial-gradient(circle at 92% 14%, rgba(127, 230, 219, 0.16), transparent 34%),
    var(--surface);
  color: var(--on-surface);
  font-family: var(--font-family);
}

.container {
  width: 100%;
  max-width: 1120px;
  margin-inline: auto;
  padding-inline: 18px;
  box-sizing: border-box;
}

.main-stack {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding-top: 18px;
  padding-bottom: 48px;
}

/* ============ 顶部导航栏 ============ */
.site-header {
  position: sticky;
  top: 0;
  z-index: 40;
  background: rgba(255, 244, 243, 0.84);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  box-shadow: 0 1px 0 rgba(78, 33, 32, 0.08);
}

.header-inner {
  min-height: 62px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.brand-link {
  display: flex;
  align-items: center;
  gap: 10px;
  text-decoration: none;
  color: inherit;
  min-inline-size: 0;
}

.brand-icon {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  object-fit: contain;
  padding: 2px;
  background: var(--surface-container-low);
  flex-shrink: 0;
  box-shadow: 0 4px 12px rgba(168, 50, 6, 0.14);
}

.brand-text {
  display: flex;
  align-items: center;
  gap: 8px;
  min-inline-size: 0;
}

.brand-title {
  font-size: 17px;
  font-weight: 800;
  color: var(--on-surface);
  letter-spacing: -0.01em;
}

.brand-badge {
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--primary-container);
  color: var(--primary);
  white-space: nowrap;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.logged-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--surface-container-lowest);
  box-shadow: inset 0 0 0 1px rgba(168, 50, 6, 0.14);
  font-size: 12.5px;
  color: var(--on-surface);
  max-width: 240px;
}

.logged-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #16a34a;
  flex-shrink: 0;
}

.logged-name {
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.logged-sep {
  opacity: 0.4;
}

.logged-coins {
  font-weight: 700;
  color: var(--primary);
  white-space: nowrap;
}

/* ============ 通用按钮与卡片 ============ */
.surface-card {
  background: var(--surface-container-lowest);
  border-radius: 24px;
  padding: 24px;
  box-shadow: 0 18px 42px -12px rgba(78, 33, 32, 0.09);
  min-inline-size: 0;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: none;
  border-radius: 999px;
  font-family: var(--font-family);
  font-weight: 700;
  cursor: pointer;
  text-decoration: none;
  white-space: nowrap;
  transition: transform 0.18s ease, box-shadow 0.18s ease, background-color 0.18s ease, opacity 0.18s ease;
}

.btn:focus-visible,
.quick-item:focus-visible,
.pill-choice:focus-visible,
.hero-card-trigger:focus-visible,
.copy-chip:focus-visible,
.captcha-box:focus-visible {
  outline: 3px solid var(--secondary-dim);
  outline-offset: 2px;
}

.btn-sm {
  padding: 7px 14px;
  font-size: 13px;
}

.btn-md {
  padding: 10px 18px;
  font-size: 14px;
}

.btn-lg {
  padding: 13px 22px;
  font-size: 15px;
}

.btn-block {
  width: 100%;
}

.btn-primary {
  background: linear-gradient(135deg, #c4400c, var(--primary));
  color: var(--on-primary);
  box-shadow: 0 8px 22px -4px rgba(168, 50, 6, 0.36);
}

.btn-primary:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: 0 12px 26px -4px rgba(168, 50, 6, 0.45);
}

.btn-primary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
  box-shadow: none;
}

.btn-secondary {
  background: linear-gradient(135deg, var(--secondary-fixed), var(--secondary));
  color: var(--on-secondary);
  box-shadow: 0 6px 18px -4px rgba(93, 212, 200, 0.4);
}

.btn-secondary:hover:not(:disabled) {
  transform: translateY(-1px);
}

.btn-soft {
  background: var(--surface-container);
  color: var(--on-surface);
}

.btn-soft:hover:not(:disabled) {
  background: var(--surface-container-high);
}

.btn-ghost {
  background: transparent;
  color: var(--on-surface);
  box-shadow: inset 0 0 0 1.5px rgba(78, 33, 32, 0.16);
}

.btn-ghost:hover {
  background: var(--surface-container-low);
}

/* ============ 区块 1：头部双宣传图 ============ */
.hero-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.hero-rail {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.hero-card {
  position: relative;
  border-radius: 22px;
  overflow: hidden;
  background: #2b1817;
  box-shadow: 0 20px 44px -14px rgba(78, 33, 32, 0.28);
  aspect-ratio: 16 / 9;
  min-inline-size: 0;
}

.hero-card-trigger {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  text-align: left;
  color: #ffffff;
}

.hero-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform 0.45s cubic-bezier(0.22, 1, 0.36, 1);
}

.hero-card-trigger:hover .hero-img {
  transform: scale(1.035);
}

.hero-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    to top,
    rgba(28, 12, 10, 0.84) 0%,
    rgba(28, 12, 10, 0.24) 44%,
    rgba(28, 12, 10, 0.04) 100%
  );
  pointer-events: none;
}

.hero-caption {
  position: absolute;
  left: 18px;
  right: 18px;
  bottom: 16px;
  pointer-events: none;
}

.hero-kicker {
  display: inline-block;
  font-size: 11px;
  font-weight: 700;
  padding: 2px 9px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.18);
  backdrop-filter: blur(8px);
  color: #fff6f4;
  margin-bottom: 6px;
}

.hero-title {
  margin: 0 0 3px;
  font-size: clamp(16px, 2vw, 22px);
  font-weight: 800;
  line-height: 1.25;
  color: #ffffff;
  text-shadow: 0 2px 12px rgba(0, 0, 0, 0.45);
}

.hero-subtitle {
  margin: 0;
  font-size: 12.5px;
  color: rgba(255, 245, 242, 0.9);
  line-height: 1.4;
}

.hero-zoom-badge {
  position: absolute;
  top: 12px;
  right: 12px;
  font-size: 11px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(20, 10, 8, 0.52);
  color: #ffffff;
  opacity: 0;
  transition: opacity 0.2s ease;
  pointer-events: none;
}

.hero-card-trigger:hover .hero-zoom-badge {
  opacity: 1;
}

.hero-dots {
  display: none;
  justify-content: center;
  gap: 8px;
}

.hero-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  border: none;
  padding: 0;
  background: rgba(168, 50, 6, 0.24);
  cursor: pointer;
  transition: width 0.2s ease, background-color 0.2s ease;
}

.hero-dot.active {
  width: 24px;
  background: var(--primary);
}

/* ============ 区块 2：App 信息头卡 + 渠道条 + 6 宫格 ============ */
.app-hero-card {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.app-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  flex-wrap: wrap;
}

.app-identity {
  display: flex;
  align-items: center;
  gap: 16px;
  min-inline-size: 0;
  flex: 1 1 320px;
}

.app-icon {
  width: 76px;
  height: 76px;
  border-radius: 18px;
  object-fit: contain;
  padding: 5px;
  box-sizing: border-box;
  flex-shrink: 0;
  background: linear-gradient(145deg, #ffffff, var(--surface-container-low));
  box-shadow: 0 10px 24px rgba(168, 50, 6, 0.16);
}

.app-meta {
  min-inline-size: 0;
}

.app-title-line {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.app-name {
  margin: 0;
  font-size: 26px;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: var(--on-surface);
  line-height: 1.2;
}

.device-pill {
  font-size: 11.5px;
  font-weight: 700;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--surface-container);
  color: var(--on-surface-variant);
}

.app-subtitle {
  margin: 4px 0 8px;
  font-size: 14px;
  color: var(--on-surface-variant);
}

.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tag-chip {
  font-size: 12px;
  font-weight: 600;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--surface-container-low);
  color: var(--primary);
}

.app-cta-group {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.channel-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 11px 16px;
  border-radius: 14px;
  background: var(--surface-container-low);
  font-size: 13px;
}

.channel-strip.channel-ok {
  background: linear-gradient(90deg, rgba(127, 230, 219, 0.26), rgba(255, 237, 235, 0.7));
}

.channel-strip.channel-warn {
  background: rgba(186, 26, 26, 0.08);
  color: var(--error);
}

.channel-strip-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-inline-size: 0;
}

.channel-badge {
  font-size: 11px;
  font-weight: 800;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--primary);
  color: #ffffff;
  flex-shrink: 0;
}

.channel-warn .channel-badge {
  background: var(--error);
}

.channel-text {
  line-height: 1.45;
}

.copy-chip {
  border: none;
  background: var(--surface-container-lowest);
  color: var(--primary);
  font-size: 12px;
  font-weight: 700;
  padding: 5px 12px;
  border-radius: 999px;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(78, 33, 32, 0.08);
  font-family: var(--font-family);
  white-space: nowrap;
}

.copy-chip:hover {
  background: var(--primary-container);
}

/* 6 宫格导航 */
.quick-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 12px;
}

.quick-item {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 14px 8px;
  border-radius: 18px;
  border: none;
  background: var(--surface-container-low);
  color: var(--on-surface);
  text-decoration: none;
  cursor: pointer;
  font-family: var(--font-family);
  transition: transform 0.18s ease, background-color 0.18s ease, box-shadow 0.18s ease;
}

.quick-item:hover {
  transform: translateY(-2px);
  background: var(--surface-container);
  box-shadow: 0 10px 20px -10px rgba(168, 50, 6, 0.22);
}

.quick-item-highlight {
  background: linear-gradient(145deg, rgba(127, 230, 219, 0.28), var(--surface-container-low));
}

.quick-badge {
  position: absolute;
  top: 7px;
  right: 7px;
  font-size: 10px;
  font-weight: 800;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--primary);
  color: #ffffff;
}

.quick-icon {
  width: 42px;
  height: 42px;
  border-radius: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
}

.qi-orange { background: rgba(168, 50, 6, 0.14); }
.qi-coral  { background: rgba(234, 88, 12, 0.14); }
.qi-gold   { background: rgba(217, 119, 6, 0.15); }
.qi-teal   { background: rgba(13, 148, 136, 0.14); }
.qi-rose   { background: rgba(225, 29, 72, 0.12); }
.qi-mint   { background: rgba(20, 184, 166, 0.22); }

.quick-label {
  font-size: 13.5px;
  font-weight: 700;
}

.quick-desc {
  font-size: 11px;
  color: var(--on-surface-variant);
}

/* ============ 双栏网格 ============ */
.two-col-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
  align-items: start;
}

.left-stack {
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-inline-size: 0;
}

.card-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.card-head-split {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}

.card-icon {
  width: 36px;
  height: 36px;
  border-radius: 12px;
  background: var(--surface-container);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  flex-shrink: 0;
}

.card-title {
  margin: 0;
  font-size: 18px;
  font-weight: 800;
  color: var(--on-surface);
}

.card-sub {
  margin: 2px 0 0;
  font-size: 12.5px;
  color: var(--on-surface-variant);
}

.text-action-btn {
  border: none;
  background: transparent;
  color: var(--primary);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  text-decoration: none;
  font-family: var(--font-family);
  white-space: nowrap;
}

.text-action-btn:hover {
  text-decoration: underline;
}

.info-card .card-head {
  margin-bottom: 14px;
}

.info-card .card-head-split .card-head {
  margin-bottom: 0;
}

.info-paragraph {
  margin: 0;
  font-size: 14px;
  line-height: 1.75;
  color: var(--on-surface-variant);
  white-space: pre-line;
}

.notice-card {
  background: linear-gradient(155deg, var(--surface-container-lowest), #fff0ed);
}

/* ============ 福利卡与 3 步指引 ============ */
.benefit-cards-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}

.mini-benefit {
  padding: 14px 16px;
  border-radius: 16px;
  background: linear-gradient(135deg, #fff1ee, #ffe0da);
}

.mini-benefit-teal {
  background: linear-gradient(135deg, #e8fbf8, #ccf4ee);
}

.mini-benefit-tag {
  display: inline-block;
  font-size: 11px;
  font-weight: 800;
  color: var(--primary);
  margin-bottom: 4px;
}

.mini-benefit-teal .mini-benefit-tag {
  color: var(--on-secondary);
}

.mini-benefit-val {
  display: flex;
  align-items: baseline;
  gap: 4px;
}

.mini-benefit-val strong {
  font-size: 24px;
  font-weight: 800;
  color: var(--on-surface);
}

.mini-benefit-val span {
  font-size: 12px;
  color: var(--on-surface-variant);
}

.mini-benefit-sub {
  margin: 4px 0 0;
  font-size: 11.5px;
  color: var(--on-surface-variant);
}

.highlight-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.highlight-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 13.5px;
  color: var(--on-surface);
  line-height: 1.5;
}

.highlight-check {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--secondary);
  color: var(--on-secondary);
  font-size: 11px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 2px;
}

.steps-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.step-item {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.step-num {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: linear-gradient(135deg, #c4400c, var(--primary));
  color: #ffffff;
  font-size: 13px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.step-body h3 {
  margin: 0 0 2px;
  font-size: 14.5px;
  font-weight: 700;
  color: var(--on-surface);
}

.step-body p {
  margin: 0;
  font-size: 13px;
  color: var(--on-surface-variant);
  line-height: 1.5;
}

/* ============ 注册卡与已登录状态面板 ============ */
.register-card {
  scroll-margin-top: 76px;
}

.logged-panel {
  padding: 16px;
  border-radius: 18px;
  background: linear-gradient(135deg, rgba(127, 230, 219, 0.25), var(--surface-container-low));
  margin-bottom: 16px;
}

.logged-panel-top {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
}

.logged-avatar {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: linear-gradient(135deg, #c4400c, var(--primary));
  color: #ffffff;
  font-size: 18px;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.logged-panel-title {
  margin: 0 0 3px;
  font-size: 14.5px;
  color: var(--on-surface);
}

.logged-panel-sub {
  margin: 0;
  font-size: 12.5px;
  color: var(--on-surface-variant);
}

.logged-panel-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

/* ============ 表单控件 ============ */
.form-stack {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.form-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-inline-size: 0;
}

.label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.field-label {
  font-size: 13px;
  font-weight: 700;
  color: var(--on-surface);
}

.req {
  color: var(--error);
}

.opt-tag {
  font-weight: 500;
  color: var(--on-surface-variant);
}

.char-counter {
  font-size: 12px;
  color: var(--on-surface-variant);
}

.input-shell {
  display: flex;
  align-items: center;
  background: var(--surface-container-low);
  border-radius: 14px;
  box-shadow: inset 0 0 0 1.5px rgba(78, 33, 32, 0.08);
  transition: box-shadow 0.18s ease, background-color 0.18s ease;
  overflow: hidden;
}

.input-shell:focus-within {
  background: #ffffff;
  box-shadow: inset 0 0 0 2px var(--secondary-dim);
}

.input-readonly {
  background: var(--surface-container);
}

.input-prefix {
  padding-inline: 12px 6px;
  font-size: 15px;
  flex-shrink: 0;
}

.field-input {
  flex: 1;
  min-inline-size: 0;
  padding: 12px 12px 12px 4px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--on-surface);
  font-size: 14.5px;
  font-family: var(--font-family);
}

.field-input-plain {
  padding-left: 14px;
}

.field-select {
  padding-left: 12px;
  cursor: pointer;
}

.field-input::placeholder,
.field-textarea::placeholder {
  color: var(--on-surface-variant);
  opacity: 0.6;
}

.field-input:disabled,
.field-textarea:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.readonly-hint {
  font-size: 11.5px;
  font-weight: 700;
  padding: 3px 9px;
  margin-right: 10px;
  border-radius: 999px;
  background: var(--surface-container-lowest);
  color: var(--primary);
  flex-shrink: 0;
}

.eye-btn {
  border: none;
  background: transparent;
  color: var(--on-surface-variant);
  font-size: 12px;
  font-weight: 600;
  padding: 0 12px;
  cursor: pointer;
  font-family: var(--font-family);
}

.textarea-shell {
  background: var(--surface-container-low);
  border-radius: 14px;
  box-shadow: inset 0 0 0 1.5px rgba(78, 33, 32, 0.08);
  transition: box-shadow 0.18s ease, background-color 0.18s ease;
}

.textarea-shell:focus-within {
  background: #ffffff;
  box-shadow: inset 0 0 0 2px var(--secondary-dim);
}

.field-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 12px 14px;
  border: none;
  outline: none;
  resize: vertical;
  min-height: 98px;
  background: transparent;
  color: var(--on-surface);
  font-size: 14.5px;
  line-height: 1.55;
  font-family: var(--font-family);
}

.field-hint {
  margin: 0;
  font-size: 12px;
}

.field-hint-error {
  color: var(--error);
}

/* 图形验证码 */
.captcha-row {
  display: flex;
  gap: 10px;
  align-items: stretch;
}

.captcha-input-shell {
  flex: 1;
}

.captcha-text-input {
  text-transform: uppercase;
  letter-spacing: 3px;
  font-weight: 700;
}

.captcha-box {
  flex-shrink: 0;
  width: 132px;
  height: 46px;
  padding: 0;
  border: none;
  border-radius: 12px;
  overflow: hidden;
  background: var(--surface-container);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}

.captcha-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.captcha-placeholder {
  font-size: 12px;
  font-weight: 600;
  color: var(--on-surface-variant);
}

.alert-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 11px 14px;
  border-radius: 12px;
  font-size: 13px;
  line-height: 1.5;
  margin-bottom: 12px;
}

.alert-error {
  background: var(--error-container);
  color: var(--error);
}

/* ============ 区块 5：联系我们与玩家留言板 ============ */
.contact-section {
  scroll-margin-top: 76px;
  background: linear-gradient(180deg, var(--surface-container-lowest), #fff5f3);
}

.contact-header {
  margin-bottom: 22px;
}

.contact-eyebrow {
  display: inline-block;
  font-size: 11.5px;
  font-weight: 800;
  letter-spacing: 0.06em;
  color: var(--primary);
  background: var(--primary-container);
  padding: 4px 10px;
  border-radius: 999px;
  margin-bottom: 8px;
}

.contact-title {
  margin: 0 0 6px;
  font-size: 24px;
  font-weight: 800;
  color: var(--on-surface);
}

.contact-subtitle {
  margin: 0;
  font-size: 14px;
  color: var(--on-surface-variant);
  line-height: 1.6;
}

.contact-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.55fr);
  gap: 22px;
  align-items: start;
}

.contact-aside {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.aside-box {
  padding: 18px;
  border-radius: 18px;
  background: var(--surface-container-low);
}

.aside-box-warm {
  background: linear-gradient(145deg, #fff1ee, #ffe5e0);
}

.aside-box-teal {
  background: linear-gradient(145deg, #ebfbf9, #d2f6f0);
}

.aside-title {
  margin: 0 0 10px;
  font-size: 15px;
  font-weight: 800;
  color: var(--on-surface);
}

.aside-points {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
  font-size: 13.5px;
  color: var(--on-surface-variant);
  line-height: 1.55;
}

.aside-points li {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.aside-dot {
  flex-shrink: 0;
}

.aside-kefu-text {
  margin: 0 0 12px;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--on-surface);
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
  gap: 8px;
}

.quick-topic-btn {
  border: none;
  padding: 7px 12px;
  border-radius: 999px;
  background: var(--surface-container-lowest);
  color: var(--on-surface);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  font-family: var(--font-family);
  box-shadow: 0 2px 8px rgba(78, 33, 32, 0.06);
  transition: background-color 0.16s ease, transform 0.16s ease;
}

.quick-topic-btn:hover {
  background: var(--primary-container);
  color: var(--primary);
  transform: translateY(-1px);
}

.contact-form-wrap {
  padding: 20px;
  border-radius: 20px;
  background: #ffffff;
  box-shadow: 0 10px 30px -12px rgba(78, 33, 32, 0.1);
}

.pill-radio-group {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.pill-choice {
  border: none;
  padding: 7px 14px;
  border-radius: 999px;
  background: var(--surface-container-low);
  color: var(--on-surface-variant);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  font-family: var(--font-family);
  transition: all 0.16s ease;
}

.pill-choice:hover {
  background: var(--surface-container);
  color: var(--on-surface);
}

.pill-choice.active {
  background: var(--primary);
  color: #ffffff;
  box-shadow: 0 6px 14px -4px rgba(168, 50, 6, 0.4);
}

.contact-input-row {
  display: grid;
  grid-template-columns: 150px minmax(0, 1fr);
  gap: 12px;
}

.feedback-success-card {
  text-align: center;
  padding: 24px 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.success-icon-circle {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: linear-gradient(135deg, var(--secondary), var(--secondary-dim));
  color: var(--on-secondary);
  font-size: 28px;
  font-weight: 900;
  display: flex;
  align-items: center;
  justify-content: center;
}

.success-icon-lg {
  margin-inline: auto;
  margin-bottom: 8px;
}

.success-title {
  margin: 0;
  font-size: 19px;
  font-weight: 800;
  color: var(--on-surface);
}

.success-desc {
  margin: 0;
  font-size: 13.5px;
  color: var(--on-surface-variant);
  max-width: 420px;
  line-height: 1.6;
}

.ticket-pill {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 8px 14px;
  border-radius: 999px;
  background: var(--surface-container-low);
  flex-wrap: wrap;
  justify-content: center;
}

.ticket-label {
  font-size: 12px;
  color: var(--on-surface-variant);
}

.ticket-code {
  font-size: 15px;
  font-weight: 800;
  color: var(--primary);
  letter-spacing: 0.04em;
}

/* ============ 页脚 ============ */
.site-footer {
  border-top: 1px solid rgba(78, 33, 32, 0.08);
  padding: 22px 0 32px;
}

.footer-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.footer-copy {
  margin: 0;
  font-size: 12.5px;
  color: var(--on-surface-variant);
}

.footer-links {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}

.footer-link-btn {
  border: none;
  background: transparent;
  padding: 0;
  color: var(--on-surface-variant);
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  font-family: var(--font-family);
}

.footer-link-btn:hover {
  color: var(--primary);
}

/* ============ 原生 Dialog 弹窗 ============ */
.native-dialog {
  border: none;
  padding: 0;
  margin: auto;
  max-width: min(480px, calc(100% - 28px));
  width: 100%;
  border-radius: 24px;
  background: transparent;
  overscroll-behavior: contain;
}

.native-dialog::backdrop {
  background: rgba(46, 18, 16, 0.52);
  backdrop-filter: blur(5px);
}

.dialog-panel {
  background: var(--surface-container-lowest);
  color: var(--on-surface);
  border-radius: 24px;
  padding: 24px;
  box-shadow: 0 32px 64px -12px rgba(46, 18, 16, 0.35);
}

.dialog-center {
  text-align: center;
}

.dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.dialog-title {
  margin: 0;
  font-size: 19px;
  font-weight: 800;
}

.dialog-close-btn {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: none;
  background: var(--surface-container);
  color: var(--on-surface);
  cursor: pointer;
  font-size: 14px;
  flex-shrink: 0;
}

.dialog-lead {
  margin: 0 0 18px;
  font-size: 13.5px;
  color: var(--on-surface-variant);
  line-height: 1.6;
}

.download-options {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.download-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px;
  border-radius: 16px;
  background: var(--surface-container-low);
  flex-wrap: wrap;
}

.download-row-meta {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dl-icon {
  font-size: 24px;
}

.dl-title {
  margin: 0 0 2px;
  font-size: 14.5px;
  font-weight: 700;
}

.dl-sub {
  margin: 0;
  font-size: 12px;
  color: var(--on-surface-variant);
}

.download-row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.dialog-tip {
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--surface-container);
  font-size: 12.5px;
  color: var(--on-surface-variant);
  line-height: 1.5;
}

.dialog-cta-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dialog-cta-row {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 18px;
  flex-wrap: wrap;
}

.benefits-modal-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 13.5px;
  line-height: 1.6;
}

.benefit-summary-item {
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--surface-container-low);
}

.benefit-extra-note {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--on-surface-variant);
  white-space: pre-line;
}

/* 灯箱弹窗 */
.lightbox-dialog {
  max-width: min(920px, calc(100% - 24px));
}

.lightbox-panel {
  position: relative;
  background: #1a1010;
  border-radius: 22px;
  overflow: hidden;
  color: #ffffff;
}

.lightbox-close {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 2;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: none;
  background: rgba(0, 0, 0, 0.55);
  color: #ffffff;
  font-size: 15px;
  cursor: pointer;
}

.lightbox-img {
  width: 100%;
  max-height: 70dvh;
  object-fit: contain;
  display: block;
  background: #120a0a;
}

.lightbox-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
  flex-wrap: wrap;
}

.lightbox-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}

.lightbox-sub {
  margin: 3px 0 0;
  font-size: 12.5px;
  color: rgba(255, 255, 255, 0.75);
}

.lightbox-nav {
  display: flex;
  gap: 8px;
}

/* ============ 响应式适配 ============ */
@media (max-width: 900px) {
  .quick-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .two-col-grid,
  .contact-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 768px) {
  .container {
    padding-inline: 14px;
  }
  .surface-card {
    padding: 18px;
    border-radius: 20px;
  }
  .hero-rail {
    display: flex;
    overflow-x: auto;
    scroll-snap-type: x mandatory;
    scroll-behavior: smooth;
    gap: 12px;
    scrollbar-width: none;
  }
  .hero-rail::-webkit-scrollbar {
    display: none;
  }
  .hero-card {
    flex: 0 0 88%;
    scroll-snap-align: start;
    border-radius: 18px;
  }
  .hero-dots {
    display: flex;
  }
  .hero-zoom-badge {
    display: none;
  }
  .app-icon {
    width: 60px;
    height: 60px;
  }
  .app-name {
    font-size: 22px;
  }
  .app-cta-group {
    width: 100%;
  }
  .app-cta-group .btn {
    flex: 1;
  }
  .contact-input-row {
    grid-template-columns: minmax(0, 1fr);
  }
  .contact-form-wrap {
    padding: 16px;
  }
}

@media (max-width: 520px) {
  .hide-xs,
  .brand-badge {
    display: none;
  }
  .logged-pill {
    max-width: 155px;
    padding: 5px 9px;
    font-size: 11.5px;
  }
  .logged-sep,
  .logged-coins {
    display: none;
  }
  .benefit-cards-row {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
