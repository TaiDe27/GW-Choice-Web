// app.js
const PAYWALL_NODE_INDEX = 4; // 前 3 次选择免费，需与后端一致
const GUEST_NODE_LIMIT = 2; // 访客只能做第 1 次选择，第 2 次选择前要登录，需与后端一致
const GUEST_KEY = 'gwGuestToken';
const REF_KEY = 'gwRef'; // 打开邀请链接（?ref=邀请码）时记下，访客开局时带给服务器

function storage(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch (err) {
    return null; // 无法使用 localStorage 时，只在这次打开页面期间有效
  }
  return null;
}

// ---- 访问统计（Google Analytics 4）：config.js 填了 GA_MEASUREMENT_ID 才加载；UTM 参数由 GA 自动识别 ----
(function loadAnalytics() {
  const id = window.APP_CONFIG.GA_MEASUREMENT_ID;
  if (!id) return;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () {
    window.dataLayer.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', id);
  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id);
  document.head.appendChild(script);
})();

// 只记行为，不发送姓名、邮箱、Google 账号 ID 或剧情内容
function track(name, params) {
  if (window.gtag) window.gtag('event', name, params || {});
}

(function rememberReferral() {
  const params = new URLSearchParams(location.search);
  const ref = params.get('ref');
  if (!ref) return;
  if (/^[a-z0-9]{8}$/.test(ref)) storage(REF_KEY, ref);
  params.delete('ref');
  history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash);
})();

const COUNTDOWN_SECONDS = 5; // 流式输出时文字约 3 秒开始出现，等待页随之关闭
const PHRASE_SECONDS = 2;


const state = {
  idToken: null,
  guestToken: storage(GUEST_KEY), // 访客试玩的身份，登录合并后清除
  lifeState: null,
  loading: false,
  pendingKey: '',
  account: null, // { credits, lifetime, subscription }，以服务器为准
  selected: '',
  renderedFor: null
};

const el = {
  welcomeScreen: document.getElementById('welcome-screen'),
  beginBtn: document.getElementById('begin-btn'),
  signinLink: document.getElementById('signin-link'),
  googleBox: document.getElementById('google-signin-box'),
  signinModal: document.getElementById('signin-modal'),
  signinClose: document.getElementById('signin-close'),
  signinModalBox: document.getElementById('signin-modal-box'),
  signinTip: document.getElementById('signin-tip'),
  feedback: document.getElementById('feedback'),
  lifeScreen: document.getElementById('life-screen'),
  welcomeTip: document.getElementById('welcome-tip'),
  introScreen: document.getElementById('intro-screen'),
  introTip: document.getElementById('intro-tip'),
  continueBtn: document.getElementById('continue-btn'),
  loadingMask: document.getElementById('loading-mask'),
  loadingTitle: document.getElementById('loading-title'),
  loadingCount: document.getElementById('loading-count'),
  loadingPhrase: document.getElementById('loading-phrase'),
  lifeTip: document.getElementById('life-tip'),
  nodeText: document.getElementById('node-text'),
  choiceA: document.getElementById('choice-a'),
  choiceB: document.getElementById('choice-b'),
  paywall: document.getElementById('paywall'),
  paywallClose: document.getElementById('paywall-close'),
  paywallTitle: document.getElementById('paywall-title'),
  storeBalance: document.getElementById('store-balance'),
  planList: document.getElementById('plan-list'),
  topupBox: document.getElementById('topup-box'),
  topupList: document.getElementById('topup-list'),
  subStatus: document.getElementById('sub-status'),
  cancelSubBtn: document.getElementById('cancel-sub-btn'),
  creditLine: document.getElementById('credit-line'),
  shareBtn: document.getElementById('share-btn'),
  shareModal: document.getElementById('share-modal'),
  shareClose: document.getElementById('share-close'),
  shareImage: document.getElementById('share-image'),
  shareDownload: document.getElementById('share-download'),
  shareCopy: document.getElementById('share-copy'),
  shareTip: document.getElementById('share-tip'),
  inviteBox: document.getElementById('invite-box'),
  inviteLink: document.getElementById('invite-link'),
  inviteCopy: document.getElementById('invite-copy'),
  inviteProgress: document.getElementById('invite-progress'),
  centerToast: document.getElementById('center-toast'),
  feedbackThread: document.getElementById('feedback-thread'),
  feedbackInput: document.getElementById('feedback-input'),
  feedbackCount: document.getElementById('feedback-count'),
  feedbackSend: document.getElementById('feedback-send'),
  feedbackTip: document.getElementById('feedback-tip'),
  paypalButtonContainer: document.getElementById('paypal-button-container'),
  restoreBtn: document.getElementById('restore-btn'),
  storeTip: document.getElementById('store-tip')
};

function setGuestToken(token) {
  state.guestToken = token;
  storage(GUEST_KEY, token);
}

// 已登录用 Google ID token；否则用访客 token；都没有时不带（访客开局）
function authHeaders() {
  if (state.idToken) return { Authorization: 'Bearer ' + state.idToken };
  if (state.guestToken) return { Authorization: 'Guest ' + state.guestToken };
  return {};
}

function api(path, options) {
  const opts = Object.assign({ headers: {} }, options || {});
  opts.headers = Object.assign({ 'Content-Type': 'application/json' }, authHeaders(), opts.headers);
  return fetch(window.APP_CONFIG.API_BASE_URL + path, opts).then(res => res.json());
}

// 开局 / 下一节点走流式接口：逐行读取 JSON，{ delta } 是模型新生成的文字，其他行是最终结果
function streamApi(path, body, onDelta) {
  return fetch(window.APP_CONFIG.LIFE_STREAM_URL + path, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
    body: JSON.stringify(body || {})
  }).then(async res => {
    if (!res.ok) {
      throw new Error('Connection error (HTTP ' + res.status + '), please try again');
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    let result = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        if (!line) continue;
        const data = JSON.parse(line);
        if ('delta' in data) {
          onDelta(data.delta);
        } else {
          result = data;
        }
      }
    }
    if (!result) {
      throw new Error('Connection lost, please try again');
    }
    return result;
  });
}

// 生成中的文字：第一段到达时关掉等待页并调用 onFirst，之后每帧最多渲染一次；结束或出错时先 stop()
function liveText(onFirst) {
  let text = '';
  let frame = 0;
  return {
    onDelta(delta) {
      if (!text) {
        hideLoading();
        onFirst();
      }
      text += delta;
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          el.nodeText.innerHTML = renderMarkdown(text);
        });
      }
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };
}

// ---- 等待页 ----
let loadingTimer = null;
let phraseQueue = [];

// 洗牌后依次取用，一轮 100 条内不重复
function nextPhrase() {
  if (!phraseQueue.length) {
    phraseQueue = (window.LOADING_PHRASES || []).slice();
    for (let i = phraseQueue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [phraseQueue[i], phraseQueue[j]] = [phraseQueue[j], phraseQueue[i]];
    }
  }
  return phraseQueue.pop() || '';
}

function showPhrase(text, keep) {
  el.loadingPhrase.textContent = text;
  el.loadingPhrase.classList.remove('fade');
  void el.loadingPhrase.offsetWidth; // 重新触发淡入动画
  if (!keep) el.loadingPhrase.classList.add('fade');
}

// generating 为 true 时显示倒计时和轮换文案；读取存档时只显示标题
function showLoading(generating) {
  clearInterval(loadingTimer);
  el.loadingTitle.textContent = generating ? 'Your fate is being written…' : 'Finding your life…';
  el.loadingCount.textContent = generating ? COUNTDOWN_SECONDS : '';
  el.loadingPhrase.textContent = '';
  el.loadingMask.hidden = false;
  if (!generating) return;

  showPhrase(nextPhrase());
  let elapsed = 0;
  loadingTimer = setInterval(() => {
    elapsed += 1;
    const left = COUNTDOWN_SECONDS - elapsed;
    el.loadingCount.textContent = left > 0 ? left : '';
    if (left === 0) {
      showPhrase('This life is taking a little longer.', true);
    } else if (left > 0 && elapsed % PHRASE_SECONDS === 0) {
      showPhrase(nextPhrase());
    }
  }, 1000);
}

function hideLoading() {
  clearInterval(loadingTimer);
  el.loadingMask.hidden = true;
}

// Google Identity Services 登录成功的回调（在 index.html 里通过 data-callback 绑定）
function onGoogleSignIn(response) {
  state.idToken = response.credential;
  track('login', { method: 'Google' });
  el.googleBox.hidden = true;
  el.beginBtn.hidden = true;
  el.signinLink.hidden = true;
  showWelcomeTip('');
  el.feedback.hidden = false;
  // 有访客试玩时先把它转到账号下；否则读取账号的存档
  if (state.guestToken) claimGuest();
  else checkArchive();
  // 余额只用于显示和提前判断是否弹收费框，失败不影响进入故事
  fetchAccount().catch(err => console.error(err));
  loadFeedback();
}

function flashCenterToast(msg) {
  showCenterToast(msg);
  setTimeout(() => {
    if (el.centerToast.textContent === msg) showCenterToast('');
  }, 3000);
}

// 登录后合并访客试玩：账号下已有人生时保留原来的，丢掉访客这段
function claimGuest() {
  showLoading(false);
  streamApi('/claim', { guestToken: state.guestToken }, () => {})
    .then(result => {
      hideLoading();
      if (!result.ok) throw new Error(result.message || 'Could not save your life, please try again.');
      setGuestToken(null);
      el.signinModal.hidden = true;
      if (!result.life) {
        checkArchive();
        return;
      }
      state.lifeState = result.life;
      showLifeScreen();
      renderState(state.lifeState);
      const key = state.pendingKey;
      state.pendingKey = '';
      if (result.kept === 'account') {
        flashCenterToast('Welcome back — continuing your saved life.');
      } else if (key) {
        choose(key); // 继续登录前点的选项
      }
    })
    .catch(err => {
      hideLoading();
      console.error(err);
      if (!el.signinModal.hidden) showSigninTip(err.message);
      else showWelcomeTip(err.message);
    });
}

// 打开页面时，有访客 token 就接着访客的人生；档案已过期或 token 无效时清除
function resumeGuest() {
  if (!state.guestToken) return;
  showLoading(false);
  api('/archive', { method: 'GET' })
    .then(result => {
      if (result.ok && result.exists && result.archive) {
        state.lifeState = result.archive;
        showLifeScreen();
        renderState(state.lifeState);
      } else if (result.code === 'AUTH_REQUIRED' || result.ok) {
        setGuestToken(null);
      }
    })
    .catch(err => console.error(err))
    .finally(() => hideLoading());
}

function showSigninTip(msg) {
  el.signinTip.textContent = msg;
  el.signinTip.hidden = !msg;
}

function openSignin(key) {
  track('sign_in_prompt');
  state.pendingKey = key || '';
  showSigninTip('');
  el.signinModal.hidden = false;
  drawGoogleButton(el.signinModalBox);
}

el.signinClose.addEventListener('click', () => {
  el.signinModal.hidden = true;
});

// 已试玩过的设备或网络：只能登录后开始
function showTrialUsed(msg) {
  track('trial_blocked');
  el.welcomeScreen.hidden = false;
  el.introScreen.hidden = true;
  el.beginBtn.hidden = true;
  el.signinLink.hidden = true;
  showGoogleBox();
  showWelcomeTip(msg || 'You have already tried GW: Choice on this device or network. Sign in to begin.');
}

el.signinLink.addEventListener('click', () => {
  el.signinLink.hidden = true;
  showGoogleBox();
});

el.beginBtn.addEventListener('click', () => {
  if (state.loading) return;
  track('begin_click');
  state.loading = true;
  showWelcomeTip('');
  showCenterToast('One moment…');
  window
    .getFingerprint()
    .then(fingerprint => streamApi('/trial', { fingerprint }, () => {}))
    .then(result => {
      if (result.ok && result.eligible) showIntroScreen();
      else showTrialUsed(result.message);
    })
    .catch(err => {
      console.error(err);
      showWelcomeTip(err.message || 'Connection error, please try again');
    })
    .finally(() => {
      showCenterToast('');
      state.loading = false;
    });
});
window.onGoogleSignIn = onGoogleSignIn;

// Google 登录按钮在容器显示出来之后再画，隐藏时画出的按钮宽度可能为 0
let googleReady = false;
const googleQueue = [];

function renderGoogleButton() {
  if (!window.google || !window.google.accounts) {
    setTimeout(renderGoogleButton, 200);
    return;
  }
  window.google.accounts.id.initialize({
    client_id: window.APP_CONFIG.GOOGLE_CLIENT_ID,
    callback: onGoogleSignIn
  });
  googleReady = true;
  googleQueue.splice(0).forEach(drawGoogleButton);
}

function drawGoogleButton(box) {
  if (box.dataset.rendered) return;
  if (!googleReady) {
    googleQueue.push(box);
    return;
  }
  box.dataset.rendered = '1';
  window.google.accounts.id.renderButton(box, { theme: 'outline', size: 'large', shape: 'pill', locale: 'en' });
}

function showGoogleBox() {
  el.googleBox.hidden = false;
  drawGoogleButton(el.googleBox);
}

function showWelcomeTip(msg) {
  el.welcomeTip.textContent = msg;
  el.welcomeTip.hidden = !msg;
}

function checkArchive() {
  showLoading(false);
  api('/archive', { method: 'GET' })
    .then(result => {
      if (result.ok && result.exists && result.archive) {
        state.lifeState = result.archive;
        showLifeScreen();
        renderState(state.lifeState);
        return;
      }
      showIntroScreen();
    })
    .catch(err => {
      console.error(err);
      showGoogleBox();
      showWelcomeTip('Failed to load archive: ' + err.message);
    })
    .finally(() => {
      hideLoading();
    });
}

function showIntroScreen() {
  el.welcomeScreen.hidden = true;
  el.introScreen.hidden = false;
  window.scrollTo(0, 0);
}

function showIntroTip(msg) {
  el.introTip.textContent = msg;
  el.introTip.hidden = !msg;
}

function showLifeScreen() {
  el.welcomeScreen.hidden = true;
  el.introScreen.hidden = true;
  el.lifeScreen.hidden = false;
}

el.continueBtn.addEventListener('click', () => {
  if (state.loading) return;
  state.loading = true;
  el.continueBtn.hidden = true;
  showIntroTip('');
  showLoading(true);

  const live = liveText(() => {
    showLifeScreen();
    setChoicesDisabled(true);
    window.scrollTo(0, 0);
  });
  // 没登录也没有访客身份时是访客开局，要带上指纹
  const guestStart = !state.idToken && !state.guestToken;
  Promise.resolve(guestStart ? window.getFingerprint() : null)
    .then(fingerprint => streamApi('/start', guestStart ? { fingerprint, ref: storage(REF_KEY) } : {}, live.onDelta))
    .then(result => {
      live.stop();
      if (result.code === 'TRIAL_USED') {
        el.lifeScreen.hidden = true;
        el.nodeText.innerHTML = '';
        if (!state.idToken) setGuestToken(null);
        showTrialUsed(result.message);
        return;
      }
      if (!result.ok) {
        throw new Error(result.message || 'Birth failed, please try again');
      }
      if (result.guestToken) {
        track('trial_start');
        setGuestToken(result.guestToken);
        storage(REF_KEY, null);
      }

      state.lifeState = result.life;
      showLifeScreen();
      renderState(state.lifeState, false);
      loadFeedback(); // 团队在 GitHub 上的新回复随新节点一起显示
    })
    .catch(err => {
      live.stop();
      console.error(err);
      // 生成到一半出错时没有保存任何进度，回到开局页
      el.lifeScreen.hidden = true;
      el.nodeText.innerHTML = '';
      showIntroScreen();
      showIntroTip(err.message || 'Connection error, please try again');
    })
    .finally(() => {
      hideLoading();
      setChoicesDisabled(false);
      el.continueBtn.hidden = false;
      state.loading = false;
    });
});

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function renderInline(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
}

const TABLE_ROW = /^\|.*\|$/;
const TABLE_DIVIDER = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;
const LIST_ITEM = /^([-*+]|\d+[.)])\s+(.*)$/;

function tableCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
}

// 模型原文按 Markdown 渲染：标题、表格、列表、分隔线、引用、粗体/斜体；先转义再加标签，模型输出里的 HTML 不会生效
function renderMarkdown(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const html = [];
  let para = [];
  const flush = () => {
    if (para.length) html.push('<p>' + para.map(renderInline).join('<br>') + '</p>');
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    let m;
    if (!line) {
      flush();
    } else if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1].trim())) {
      flush();
      const head = tableCells(line);
      const rows = [];
      i++;
      while (i + 1 < lines.length && TABLE_ROW.test(lines[i + 1].trim())) rows.push(tableCells(lines[++i]));
      html.push(
        '<table><thead><tr>' +
          head.map(c => '<th>' + renderInline(c) + '</th>').join('') +
          '</tr></thead><tbody>' +
          rows.map(r => '<tr>' + r.map(c => '<td>' + renderInline(c) + '</td>').join('') + '</tr>').join('') +
          '</tbody></table>'
      );
    } else if ((m = line.match(/^(#{1,6})\s+(.*)$/))) {
      flush();
      html.push(`<h${m[1].length}>${renderInline(m[2])}</h${m[1].length}>`);
    } else if (/^(-{3,}|\*{3,}|_{3,}|—{2,})$/.test(line)) {
      flush();
      html.push('<hr>');
    } else if ((m = line.match(/^>\s?(.*)$/))) {
      flush();
      html.push('<blockquote>' + renderInline(m[1]) + '</blockquote>');
    } else if (LIST_ITEM.test(line)) {
      flush();
      const tag = /^\d/.test(line) ? 'ol' : 'ul';
      const items = [line.match(LIST_ITEM)[2]];
      while (i + 1 < lines.length && LIST_ITEM.test(lines[i + 1].trim())) items.push(lines[++i].trim().match(LIST_ITEM)[2]);
      html.push(`<${tag}>` + items.map(it => '<li>' + renderInline(it) + '</li>').join('') + `</${tag}>`);
    } else {
      para.push(line);
    }
  }
  flush();
  return html.join('');
}

// scrollTop 为 false 时保持当前滚动位置（流式生成结束时用户可能正在往下读）
function renderState(life, scrollTop) {
  el.nodeText.innerHTML = renderMarkdown(life.text);
  el.lifeTip.hidden = true;
  renderCreditLine();
  if (scrollTop !== false) window.scrollTo(0, 0); // Scroll back to the top after rendering a new node
}

function setChoicesDisabled(disabled) {
  el.choiceA.classList.toggle('disabled', disabled);
  el.choiceB.classList.toggle('disabled', disabled);
}

function requestNextNode(key) {
  state.loading = true;
  state.pendingKey = key;
  showLoading(true);
  el.lifeTip.hidden = true;
  setChoicesDisabled(true);

  const finish = () => {
    hideLoading();
    setChoicesDisabled(false);
  };

  const live = liveText(() => {
    el.lifeTip.hidden = true;
    window.scrollTo(0, 0);
  });

  // 只传当前节点号和选项，剧情历史由服务器保存
  streamApi('/next', { nodeIndex: state.lifeState.nodeIndex, choiceKey: key }, live.onDelta)
    .then(result => {
      live.stop();
      if (result.code === 'SIGN_IN_REQUIRED') {
        finish();
        openSignin(key);
        return;
      }
      if (result.code === 'PAYMENT_REQUIRED') {
        if (state.account) state.account.credits = 0;
        finish();
        openPaywall(key);
        return;
      }
      if (result.code === 'STALE') {
        finish();
        state.lifeState = result.life;
        renderState(state.lifeState);
        showLifeTip(result.message);
        return;
      }
      if (!result.ok) {
        throw new Error(result.message || 'Failed to generate the next node, please try again');
      }

      state.lifeState = result.life;
      track('node_generated', { node_index: result.life.nodeIndex });
      if (state.account && result.credits != null) state.account.credits = result.credits;
      finish();
      renderState(state.lifeState, false);
      loadFeedback(); // 团队在 GitHub 上的新回复随新节点一起显示
    })
    .catch(err => {
      live.stop();
      console.error(err);
      finish();
      // 生成到一半出错时进度没有推进，恢复显示当前节点
      renderState(state.lifeState);
      showLifeTip(err.message || 'Connection error, please try again');
    })
    .finally(() => {
      state.loading = false;
    });
}

function showLifeTip(msg) {
  el.lifeTip.textContent = msg;
  el.lifeTip.hidden = !msg;
}

// 固定在屏幕正中，传空字符串时隐藏
function showCenterToast(msg) {
  el.centerToast.textContent = msg;
  el.centerToast.hidden = !msg;
}

function choose(key) {
  if (state.loading) return;
  if (!state.idToken && state.lifeState.nodeIndex >= GUEST_NODE_LIMIT) {
    openSignin(key);
    return;
  }
  if (state.lifeState.nodeIndex < PAYWALL_NODE_INDEX || (state.account && state.account.credits > 0)) {
    requestNextNode(key);
    return;
  }

  // 查余额时后端要向 PayPal 核对订阅续费，可能要几秒，先给提示
  state.loading = true;
  setChoicesDisabled(true);
  showLifeTip('');
  showCenterToast('Checking your nodes…');
  fetchAccount()
    .then(account => {
      state.loading = false;
      setChoicesDisabled(false);
      showCenterToast('');
      if (account.credits > 0) {
        requestNextNode(key);
      } else {
        openPaywall(key, true);
      }
    })
    .catch(err => {
      state.loading = false;
      setChoicesDisabled(false);
      showCenterToast('');
      console.error(err);
      showLifeTip(err.message);
    });
}

el.choiceA.addEventListener('click', () => choose('A'));
el.choiceB.addEventListener('click', () => choose('B'));

// ---- 收费框：自动续费套餐、Lifetime、加购包（仅订阅用户）；买到的节点永久有效 ----
// 价格和节点数只用于展示，以服务器为准（backend/src/paypal/catalog.js）
const PRODUCTS = {
  weekly: { kind: 'plan', name: 'Weekly', price: '$9.99', detail: '10 nodes · renews every week' },
  monthly: { kind: 'plan', name: 'Monthly', price: '$19.99', detail: '23 nodes · renews every 30 days', save: 'Save 10%' },
  yearly: { kind: 'plan', name: 'Yearly', price: '$99.99', detail: '126 nodes · renews every 365 days', save: 'Save 20%' },
  lifetime: { kind: 'once', name: 'Lifetime', price: '$199.00', detail: '350 nodes · one-time payment', save: 'Save 43%' },
  topup10: { kind: 'once', name: '10 nodes', price: '$9.99', detail: 'One-time', topup: true },
  topup20: { kind: 'once', name: '20 nodes', price: '$19.99', detail: 'One-time', topup: true }
};
const ACTIVATION_RETRIES = 10;

function showStoreTip(msg) {
  el.storeTip.textContent = msg;
  el.storeTip.hidden = !msg;
}

function applyAccount(result) {
  if (!result.ok) {
    // 接口失败（多半是 Google 登录凭证过期）不能当作“没有余额”
    throw new Error(result.message || 'Could not check your nodes. Please refresh the page and sign in again.');
  }
  state.account = { credits: result.credits, lifetime: result.lifetime, subscription: result.subscription };
  renderCreditLine();
  if (!el.paywall.hidden) renderStore();
  return state.account;
}

function fetchAccount() {
  return api('/entitlements', { method: 'GET' }).then(applyAccount);
}

function postStore(path, body) {
  return api(path, { method: 'POST', body: JSON.stringify(body || {}) });
}

function renderCreditLine() {
  const life = state.lifeState;
  if (!life || !state.account) {
    el.creditLine.hidden = true;
    return;
  }
  const free = PAYWALL_NODE_INDEX - life.nodeIndex;
  const credits = state.account.credits;
  el.creditLine.innerHTML = '';
  el.creditLine.append(
    (free > 0 ? free + (free === 1 ? ' free choice' : ' free choices') : credits + (credits === 1 ? ' node' : ' nodes')) + ' · '
  );
  const manage = document.createElement('span');
  manage.className = 'credit-manage';
  manage.textContent = 'Manage Subscription';
  el.creditLine.append(manage);
  el.creditLine.hidden = false;
}

// 加购包只对订阅生效中或买过 Lifetime 的用户开放
function canBuyExtra() {
  const account = state.account;
  return !!account && (account.lifetime || !!(account.subscription && account.subscription.status === 'ACTIVE'));
}

// 当前账号不能选这个商品时返回原因（卡片置灰）
function unavailableReason(key) {
  const account = state.account || {};
  if (account.subscription && account.subscription.plan === key) return 'Current plan';
  if (key === 'lifetime' && account.lifetime) return 'Owned';
  return '';
}

// 已有订阅时选了别的套餐：新套餐开始后自动取消原订阅
function switchNotice(key) {
  const sub = state.account && state.account.subscription;
  if (PRODUCTS[key].kind !== 'plan' || !sub) return '';
  return 'Your ' + PRODUCTS[sub.plan].name + ' subscription will be cancelled automatically after ' +
    PRODUCTS[key].name + ' starts. Nodes you already have are kept.';
}

// Weekly 一行的最右边放邀请好友按钮（不能嵌在卡片按钮里，所以叠在卡片上面）
function productCard(key) {
  const product = PRODUCTS[key];
  const reason = unavailableReason(key);
  const withInvite = key === 'weekly' && !!state.idToken;
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'product' + (state.selected === key ? ' selected' : '') + (withInvite ? ' with-invite' : '');
  card.disabled = !!reason;
  card.innerHTML =
    '<span class="product-head"><span class="product-name">' + product.name + '</span>' +
    (product.save ? '<span class="product-save">' + product.save + '</span>' : '') +
    '<span class="product-price">' + product.price + '</span></span>' +
    '<span class="product-detail">' + (reason || product.detail) + '</span>';
  card.addEventListener('click', () => {
    track('select_item', { items: [{ item_id: key, item_name: product.name }] });
    state.selected = key;
    showStoreTip('');
    renderStore();
  });
  if (!withInvite) return card;

  const wrap = document.createElement('div');
  wrap.className = 'product-wrap';
  const invite = document.createElement('button');
  invite.type = 'button';
  invite.className = 'invite-btn';
  invite.innerHTML = '<span>Invite 4 friends</span><span>Get 10 nodes</span>';
  invite.addEventListener('click', () => {
    el.inviteBox.hidden = false;
    el.inviteBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    track('invite_open');
  });
  wrap.append(card, invite);
  return wrap;
}

function renderStore() {
  const account = state.account;
  const credits = account ? account.credits : 0;
  el.storeBalance.textContent = account
    ? 'You have ' + credits + (credits === 1 ? ' node' : ' nodes') + ' left. Each new node uses 1.'
    : '';

  if (state.selected && unavailableReason(state.selected)) state.selected = '';
  if (state.selected && PRODUCTS[state.selected].topup && !canBuyExtra()) state.selected = '';

  el.planList.innerHTML = '';
  ['weekly', 'monthly', 'yearly', 'lifetime'].forEach(key => el.planList.appendChild(productCard(key)));
  el.topupBox.hidden = !canBuyExtra();
  el.topupList.innerHTML = '';
  if (canBuyExtra()) ['topup10', 'topup20'].forEach(key => el.topupList.appendChild(productCard(key)));

  const sub = account && account.subscription;
  el.cancelSubBtn.hidden = !sub || sub.status === 'APPROVED';
  el.subStatus.hidden = !sub;
  if (sub) {
    const next = sub.nextBillingTime ? new Date(sub.nextBillingTime).toLocaleDateString() : '';
    el.subStatus.textContent =
      PRODUCTS[sub.plan].name + ' plan · ' + (sub.status === 'ACTIVE' ? (next ? 'renews ' + next : 'active') : sub.status.toLowerCase());
  }
  renderPaypalButtons();
}

// fresh 为 true 表示刚查过余额，不再重复查询
function openPaywall(key, fresh) {
  track('paywall_open', { reason: key ? 'no_nodes' : 'manage' });
  state.pendingKey = key || '';
  el.paywallTitle.textContent = key ? 'Your story continues' : 'Manage Subscription';
  showStoreTip('');
  el.paywall.hidden = false;
  el.inviteBox.hidden = true;
  renderStore();
  loadReferral();
  if (fresh) return;
  fetchAccount().catch(err => {
    console.error(err);
    showStoreTip(err.message);
  });
}

// 付款或恢复后：有余额且是选择时弹出的，就继续用户刚才点的选项
function unlockAndContinue() {
  if (el.paywall.hidden || !state.pendingKey || !(state.account && state.account.credits > 0)) {
    if (!el.paywall.hidden) showStoreTip(state.account && state.account.credits > 0 ? 'Thank you! Your nodes are ready.' : '');
    return;
  }
  el.paywall.hidden = true;
  requestNextNode(state.pendingKey);
}

// ---- 邀请好友：凑满 4 个有效好友得 10 个节点，最多 5 次（以服务器为准） ----
function renderReferral(r) {
  state.referralCode = r.code;
  el.inviteLink.value = location.origin + '/?ref=' + r.code;
  el.inviteProgress.textContent =
    r.rewards >= r.maxRewards
      ? 'You have earned all ' + r.maxRewards + ' rewards (' + r.maxRewards * r.nodesPerReward + ' nodes). Thank you!'
      : (r.friends % r.friendsPerReward) + ' / ' + r.friendsPerReward + ' friends joined · ' + r.rewards + ' / ' + r.maxRewards + ' rewards earned';
}

function loadReferral() {
  if (!state.idToken) return;
  streamApi('/referral', {}, () => {})
    .then(result => {
      if (result.ok) renderReferral(result);
    })
    .catch(err => console.error(err));
}

el.inviteCopy.addEventListener('click', () => {
  const link = el.inviteLink.value;
  if (!link) return;
  track('invite_copy');
  const done = () => {
    el.inviteCopy.textContent = 'Copied';
    setTimeout(() => (el.inviteCopy.textContent = 'Copy'), 2000);
  };
  if (navigator.clipboard) {
    navigator.clipboard.writeText(link).then(done, () => {
      el.inviteLink.select();
    });
  } else {
    el.inviteLink.select();
    document.execCommand('copy');
    done();
  }
});

el.paywallClose.addEventListener('click', () => {
  el.paywall.hidden = true;
});

el.creditLine.addEventListener('click', () => {
  if (!state.loading) openPaywall('');
});

// 一次性付款和订阅要求不同的 SDK 参数，分别以不同的命名空间加载
const sdkLoads = {};
function loadPaypalSdk(kind) {
  if (!window.APP_CONFIG.PAYPAL_CLIENT_ID) return Promise.reject(new Error('PayPal is not configured yet'));
  const namespace = kind === 'plan' ? 'paypalSubscription' : 'paypalOnce';
  if (!sdkLoads[kind]) {
    sdkLoads[kind] = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://www.paypal.com/sdk/js?client-id=' + encodeURIComponent(window.APP_CONFIG.PAYPAL_CLIENT_ID) +
        '&currency=USD' + (kind === 'plan' ? '&vault=true&intent=subscription' : '&intent=capture');
      script.dataset.namespace = namespace;
      script.onload = () => resolve(window[namespace]);
      script.onerror = () => {
        delete sdkLoads[kind];
        reject(new Error('Failed to load PayPal'));
      };
      document.head.appendChild(script);
    });
  }
  return sdkLoads[kind];
}

function storeRequest(path, body) {
  return postStore(path, body).then(result => {
    if (!result.ok) throw new Error(result.message || 'Something went wrong, please try again');
    return result;
  });
}

// 订阅批准后第一期扣款可能要几秒才到账，到账前反复查询
function waitForActivation(subscriptionId, creditsBefore) {
  let tries = 0;
  const check = result => {
    applyAccount(result);
    if (state.account.credits > creditsBefore) return unlockAndContinue();
    if (++tries >= ACTIVATION_RETRIES) {
      showStoreTip('Your subscription is active. Your nodes may take a few minutes to arrive; tap Restore Purchase to check.');
      return;
    }
    return new Promise(r => setTimeout(r, 3000)).then(() => storeRequest('/paypal/activate-subscription', { subscriptionId })).then(check);
  };
  return storeRequest('/paypal/activate-subscription', { subscriptionId }).then(check);
}

function trackPurchase(key, transactionId) {
  const product = PRODUCTS[key];
  track('purchase', {
    transaction_id: transactionId,
    value: parseFloat(product.price.replace('$', '')),
    currency: 'USD',
    items: [{ item_id: key, item_name: product.name }]
  });
}

function paypalOptions(key) {
  const product = PRODUCTS[key];
  const onError = err => {
    console.error(err);
    showStoreTip(err.message || 'Payment failed, please try again.');
  };
  if (product.kind === 'plan') {
    return {
      style: { label: 'subscribe' },
      createSubscription: () => storeRequest('/paypal/create-subscription', { plan: key }).then(r => r.subscriptionId),
      onApprove: data => {
        showStoreTip('Activating your subscription…');
        trackPurchase(key, data.subscriptionID);
        return waitForActivation(data.subscriptionID, state.account ? state.account.credits : 0).catch(err => {
          console.error(err);
          showStoreTip('We could not confirm your subscription yet. Tap Restore Purchase in a minute. Please do not subscribe again.');
        });
      },
      onError
    };
  }
  return {
    createOrder: () => storeRequest('/paypal/create-order', { product: key }).then(r => r.orderId),
    onApprove: data =>
      storeRequest('/paypal/capture-order', { orderId: data.orderID })
        .then(result => {
          applyAccount(result);
          trackPurchase(key, data.orderID);
          unlockAndContinue();
        })
        .catch(err => {
          console.error(err);
          showStoreTip('We could not confirm your payment. If you were charged, tap Restore Purchase. Please do not pay again.');
        }),
    onError
  };
}

// 只在选中的商品变化时重新渲染 PayPal 按钮
function renderPaypalButtons() {
  const key = state.selected;
  const notice = key && switchNotice(key);
  if (state.renderedFor === key + notice) return;
  state.renderedFor = key + notice;
  el.paypalButtonContainer.innerHTML = '';
  if (!key || notice) {
    const hint = document.createElement('p');
    hint.className = 'store-hint';
    hint.textContent = notice || 'Choose an option above.';
    el.paypalButtonContainer.appendChild(hint);
    if (!key) return;
  }
  const rendered = state.renderedFor;
  const buttons = document.createElement('div');
  el.paypalButtonContainer.appendChild(buttons);
  loadPaypalSdk(PRODUCTS[key].kind)
    .then(sdk => {
      if (state.renderedFor !== rendered) return; // 等 SDK 加载时用户已换了选项
      return sdk.Buttons(paypalOptions(key)).render(buttons);
    })
    .catch(err => {
      console.error(err);
      state.renderedFor = null;
      showStoreTip('Payments are not available right now. Please try again later.');
    });
}

el.cancelSubBtn.addEventListener('click', () => {
  if (!window.confirm('Cancel your subscription? It will not renew. Nodes you already have are kept.')) return;
  showStoreTip('');
  storeRequest('/paypal/cancel-subscription')
    .then(result => {
      applyAccount(result);
      showStoreTip('Your subscription has been cancelled. Your nodes are kept.');
    })
    .catch(err => {
      console.error(err);
      showStoreTip(err.message);
    });
});

el.restoreBtn.addEventListener('click', () => {
  showStoreTip('');
  const before = state.account ? state.account.credits : 0;
  storeRequest('/paypal/restore')
    .then(result => {
      applyAccount(result);
      if (state.account.credits > before) {
        unlockAndContinue();
      } else {
        showStoreTip(state.account.credits > 0 ? 'Your purchases are up to date.' : 'No purchases found for this account.');
      }
    })
    .catch(err => {
      console.error(err);
      showStoreTip(err.message);
    });
});

// ---- 用户意见：每条最多 1000 字，每天最多 10 条（以服务器为准） ----
const FEEDBACK_MAX = 1000;

function showFeedbackTip(msg) {
  el.feedbackTip.textContent = msg;
  el.feedbackTip.hidden = !msg;
}

// 内容一律按纯文本显示
function renderFeedback(messages) {
  el.feedbackThread.innerHTML = '';
  messages.forEach(m => {
    const item = document.createElement('div');
    item.className = 'feedback-msg ' + (m.from === 'team' ? 'from-team' : 'from-user');
    const meta = document.createElement('span');
    meta.className = 'feedback-meta';
    meta.textContent = (m.from === 'team' ? 'GW: Choice team' : 'You') + ' · ' + new Date(m.at).toLocaleString();
    const text = document.createElement('p');
    text.className = 'feedback-text';
    text.textContent = m.text;
    item.append(meta, text);
    el.feedbackThread.appendChild(item);
  });
}

function loadFeedback() {
  if (!state.idToken) return; // 访客看不到意见框
  api('/feedback', { method: 'GET' })
    .then(result => {
      if (result.ok) renderFeedback(result.messages);
    })
    .catch(err => console.error(err));
}

function updateFeedbackCount() {
  el.feedbackCount.textContent = [...el.feedbackInput.value].length + ' / ' + FEEDBACK_MAX;
}

el.feedbackInput.addEventListener('input', updateFeedbackCount);

el.feedbackSend.addEventListener('click', () => {
  const text = el.feedbackInput.value.trim();
  if (!text || el.feedbackSend.disabled) return;
  if ([...text].length > FEEDBACK_MAX) {
    showFeedbackTip('Please keep it under ' + FEEDBACK_MAX + ' characters.');
    return;
  }
  el.feedbackSend.disabled = true;
  showFeedbackTip('');
  api('/feedback', {
    method: 'POST',
    body: JSON.stringify({ text, nodeIndex: state.lifeState ? state.lifeState.nodeIndex : null })
  })
    .then(result => {
      if (!result.ok) throw new Error(result.message || 'Could not send, please try again.');
      track('feedback_send');
      el.feedbackInput.value = '';
      updateFeedbackCount();
      renderFeedback(result.messages);
      showFeedbackTip('Thank you. We will reply here.');
    })
    .catch(err => {
      console.error(err);
      showFeedbackTip(err.message || 'Could not send, please try again.');
    })
    .finally(() => {
      el.feedbackSend.disabled = false;
    });
});

// ---- 分享：把当前节点画成 1080×1350 的图片（标题、地点、剧情片段、网站），链接带上自己的邀请码 ----
const SHARE_W = 1080;
const SHARE_H = 1350;
const SHARE_FONT = '"Cormorant Garamond", Georgia, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", serif';

function cleanLine(line) {
  return line.replace(/^#+\s*|^>\s*|\*\*|__|`/g, '').trim();
}

// 从节点原文里取出：第一行（宇宙编号 · 节点）、标题、地点、最长的一段剧情
function nodeSummary(text) {
  const lines = text.split('\n').map(cleanLine).filter(Boolean);
  const headerAt = Math.max(0, lines.findIndex(l => l.includes('∞')));
  const header = lines[headerAt] || 'GW: Choice';
  const title = (lines[headerAt + 1] || '').replace(/^(本节点的剧情标题|title)[:：]\s*/i, '');
  const placeLine = lines.find(l => /^(地点|location|place)\s*[:：]/i.test(l));
  const tableAt = lines.findIndex(l => l.startsWith('|'));
  const pool = lines.slice(headerAt + 2, tableAt > 0 ? tableAt : lines.length);
  const story = pool
    .map(l => l.replace(/^(剧情正文|story( text)?)\s*[:：]\s*/i, ''))
    .reduce((a, b) => (b.length > a.length ? b : a), '');
  return { header, title, place: placeLine ? placeLine.replace(/^[^:：]+[:：]\s*/, '') : '', story };
}

// 按宽度换行：英文按单词，中文按字；超过 maxLines 时截断，最后一行加省略号
function wrapText(ctx, text, width, maxLines) {
  const tokens = text.match(/[\u3000-\u9fff\uff00-\uffef]|[^\s\u3000-\u9fff\uff00-\uffef]+\s*|\s+/g) || [];
  const lines = [];
  let line = '';
  for (const token of tokens) {
    if (line && ctx.measureText(line + token).width > width) {
      lines.push(line.trim());
      line = token.trimStart();
      if (lines.length === maxLines) break; // 后面还有内容
    } else {
      line += token;
    }
  }
  if (lines.length < maxLines) {
    if (line.trim()) lines.push(line.trim());
    return lines;
  }
  let last = lines[maxLines - 1];
  while (last && ctx.measureText(last + '…').width > width) last = last.slice(0, -1);
  // 英文不把单词切断：退到最后一个空格
  if (/[a-z]$/i.test(last) && last.includes(' ')) last = last.slice(0, last.lastIndexOf(' '));
  lines[maxLines - 1] = last.replace(/[\s,.;:，。；：、]+$/, '') + '…';
  return lines;
}

async function drawShareImage(life) {
  await document.fonts.load('48px "Cormorant Garamond"').catch(() => {});
  const { header, title, place, story } = nodeSummary(life.text);
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_W;
  canvas.height = SHARE_H;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, SHARE_W, SHARE_H);
  bg.addColorStop(0, '#070716');
  bg.addColorStop(0.6, '#14123a');
  bg.addColorStop(1, '#241a46');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, SHARE_W, SHARE_H);
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = 'rgba(233, 237, 247, ' + (0.15 + Math.random() * 0.6) + ')';
    ctx.beginPath();
    ctx.arc(Math.random() * SHARE_W, Math.random() * SHARE_H, Math.random() * 1.8 + 0.3, 0, Math.PI * 2);
    ctx.fill();
  }

  const x = 96;
  const width = SHARE_W - x * 2;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#d9c58f';
  ctx.font = '150px ' + SHARE_FONT;
  ctx.fillText('∞', SHARE_W / 2, 230);

  ctx.font = '500 34px ' + SHARE_FONT;
  ctx.fillStyle = 'rgba(233, 237, 247, 0.75)';
  wrapText(ctx, header.replace(/^∞\s*/, ''), width, 1).forEach((l, i) => ctx.fillText(l, SHARE_W / 2, 310 + i * 44));

  ctx.fillStyle = '#e9edf7';
  ctx.font = '500 62px ' + SHARE_FONT;
  let y = 410;
  wrapText(ctx, title, width, 2).forEach(l => {
    ctx.fillText(l, SHARE_W / 2, y);
    y += 74;
  });
  if (place) {
    ctx.font = 'italic 32px ' + SHARE_FONT;
    ctx.fillStyle = 'rgba(217, 197, 143, 0.9)';
    wrapText(ctx, place, width, 2).forEach(l => {
      ctx.fillText(l, SHARE_W / 2, y + 6);
      y += 42;
    });
  }

  ctx.textAlign = 'left';
  ctx.font = '38px ' + SHARE_FONT;
  ctx.fillStyle = 'rgba(233, 237, 247, 0.92)';
  y += 50;
  const maxLines = Math.max(3, Math.floor((SHARE_H - 260 - y) / 54));
  wrapText(ctx, story, width, maxLines).forEach(l => {
    ctx.fillText(l, x, y);
    y += 54;
  });

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(217, 197, 143, 0.5)';
  ctx.fillRect(SHARE_W / 2 - 60, SHARE_H - 190, 120, 2);
  ctx.fillStyle = '#e9edf7';
  ctx.font = '500 44px ' + SHARE_FONT;
  ctx.fillText('GW: Choice', SHARE_W / 2, SHARE_H - 120);
  ctx.font = '30px ' + SHARE_FONT;
  ctx.fillStyle = 'rgba(233, 237, 247, 0.7)';
  ctx.fillText('What life would you live?  ·  gw.starseateam.com', SHARE_W / 2, SHARE_H - 72);

  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}

// 已登录时带上自己的邀请码，好友通过分享来也算邀请
async function shareLink() {
  if (state.idToken && !state.referralCode) {
    const result = await streamApi('/referral', {}, () => {}).catch(() => null);
    if (result && result.ok) state.referralCode = result.code;
  }
  const params = new URLSearchParams({ utm_source: 'share', utm_medium: 'social' });
  if (state.referralCode) params.set('ref', state.referralCode);
  return location.origin + '/?' + params;
}

function showShareTip(msg) {
  el.shareTip.textContent = msg;
  el.shareTip.hidden = !msg;
}

el.shareBtn.addEventListener('click', async () => {
  if (!state.lifeState || el.shareBtn.disabled) return;
  el.shareBtn.disabled = true;
  try {
    const [blob, url] = await Promise.all([drawShareImage(state.lifeState), shareLink()]);
    const file = new File([blob], 'gw-choice-life.png', { type: 'image/png' });
    const text = 'I just lived another life in GW: Choice. What life would you live?';
    // 手机等支持分享文件的浏览器直接调用系统分享
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], text: text + ' ' + url });
        track('share', { method: 'system' });
      } catch (err) {
        if (err.name !== 'AbortError') throw err;
      }
      return;
    }
    if (el.shareImage.src) URL.revokeObjectURL(el.shareImage.src);
    const objectUrl = URL.createObjectURL(blob);
    el.shareImage.src = objectUrl;
    el.shareDownload.href = objectUrl;
    el.shareCopy.dataset.link = text + ' ' + url;
    showShareTip('');
    el.shareModal.hidden = false;
    track('share', { method: 'preview' });
  } catch (err) {
    console.error(err);
    showLifeTip('Could not create the image, please try again.');
  } finally {
    el.shareBtn.disabled = false;
  }
});

el.shareClose.addEventListener('click', () => {
  el.shareModal.hidden = true;
});

el.shareDownload.addEventListener('click', () => track('share', { method: 'download' }));

el.shareCopy.addEventListener('click', () => {
  const link = el.shareCopy.dataset.link || '';
  const done = () => showShareTip('Link copied. Paste it with the image anywhere you like.');
  if (navigator.clipboard) navigator.clipboard.writeText(link).then(done, () => showShareTip(link));
  else showShareTip(link);
  track('share', { method: 'copy_link' });
});

renderGoogleButton();
resumeGuest();
