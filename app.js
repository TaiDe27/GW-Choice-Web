// app.js
const PAYWALL_NODE_INDEX = 4; // 前 3 次选择免费，需与后端一致
const GUEST_KEY = 'gwGuestToken';
const SESSION_KEY = 'gwSession'; // Google / Apple 登录后服务器签发的会话 token（30 天）
const LAST_SIGNIN_KEY = 'gwLastSignin'; // 上次用哪种方式登录（google / apple），显示在登录按钮下方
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

// 用户属性：所有报告都能按登录方式、是否付费、是否 Lifetime 分组
function setUserProperties() {
  if (!window.gtag) return;
  const account = state.account || {};
  window.gtag('set', 'user_properties', {
    signin_method: state.sessionToken ? (storage(LAST_SIGNIN_KEY) === 'apple' ? 'apple' : 'google') : 'guest',
    is_paying: account.paid ? 'yes' : 'no',
    lifetime_owner: account.lifetime ? 'yes' : 'no'
  });
}

// 新账号第一次登录（区别于老用户的 login），每次打开页面最多记一次
let signUpTracked = false;
function trackSignUp() {
  if (signUpTracked) return;
  signUpTracked = true;
  track('sign_up', { method: storage(LAST_SIGNIN_KEY) === 'apple' ? 'Apple' : 'Google' });
}

// 玩到第几个节点：3 是免费的最后一步，之后是付费后继续玩的深度
const MILESTONES = [3, 5, 10, 20, 50];
function trackMilestone(nodeIndex) {
  if (MILESTONES.includes(nodeIndex)) track('milestone_node_' + nodeIndex);
}

// 阅读深度：在一个节点停留超过 30 秒，或读到 A/B 选项附近（至少停留 5 秒），记一次 node_read
const NODE_READ_SECONDS = 30;
const nodeView = { index: null, start: 0, read: false, timer: 0 };

function secondsOnNode() {
  return nodeView.start ? Math.round((Date.now() - nodeView.start) / 1000) : 0;
}

function markNodeRead(trigger) {
  if (nodeView.read || nodeView.index == null) return;
  nodeView.read = true;
  track('node_read', { node_index: nodeView.index, trigger, seconds: secondsOnNode() });
}

function startNodeView(nodeIndex) {
  if (nodeView.index === nodeIndex) return;
  clearTimeout(nodeView.timer);
  Object.assign(nodeView, { index: nodeIndex, start: Date.now(), read: false });
  nodeView.timer = setTimeout(() => markNodeRead('time'), NODE_READ_SECONDS * 1000);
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
  guestToken: storage(GUEST_KEY), // 访客试玩的身份，登录合并后清除
  sessionToken: storage(SESSION_KEY), // Google 或 Apple 登录后服务器签发的 30 天会话
  lifeState: null,
  loading: false,
  pendingKey: '',
  account: null, // { credits, lifetime, paid, subscription }，以服务器为准；访客也有（访客可以付款）
  signinMode: '', // 登录窗口的用途：'purchase' 是访客付款后的提示（可以不登录）
  selected: '',
  renderedFor: null
};

const el = {
  welcomeScreen: document.getElementById('welcome-screen'),
  beginBtn: document.getElementById('begin-btn'),
  signinLink: document.getElementById('signin-link'),
  googleBox: document.getElementById('google-signin-box'),
  signinOptions: document.getElementById('signin-options'),
  signinModal: document.getElementById('signin-modal'),
  signinClose: document.getElementById('signin-close'),
  signinModalBox: document.getElementById('signin-modal-box'),
  signinTip: document.getElementById('signin-tip'),
  signinTitle: document.getElementById('signin-title'),
  signinDesc: document.getElementById('signin-desc'),
  signinSkip: document.getElementById('signin-skip'),
  signinWarning: document.getElementById('signin-warning'),
  signinContinue: document.getElementById('signin-continue'),
  signinRemind: document.getElementById('signin-remind'),
  storeSigninHint: document.getElementById('store-signin-hint'),
  storeSignin: document.getElementById('store-signin'),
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
  inviteShare: document.getElementById('invite-share'),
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

function isSignedIn() {
  return !!state.sessionToken;
}

function setSession(token) {
  state.sessionToken = token;
  storage(SESSION_KEY, token);
}

// 会话失效：清除登录状态，回到首页显示登录按钮
function signedOut(msg) {
  setSession(null);
  state.account = null;
  state.lifeState = null;
  el.lifeScreen.hidden = true;
  el.introScreen.hidden = true;
  el.welcomeScreen.hidden = false;
  el.signinModal.hidden = true;
  el.paywall.hidden = true;
  el.beginBtn.hidden = false;
  showGoogleBox();
  showWelcomeTip(msg);
}

// 已登录用会话 token（Google / Apple 登录换来的）；否则用访客 token；都没有时不带（访客开局）
function authHeaders() {
  if (state.sessionToken) return { Authorization: 'Session ' + state.sessionToken };
  if (state.guestToken) return { Authorization: 'Guest ' + state.guestToken };
  return {};
}

function api(path, options) {
  const opts = Object.assign({ headers: {} }, options || {});
  opts.headers = Object.assign({ 'Content-Type': 'application/json' }, authHeaders(), opts.headers);
  return fetch(window.APP_CONFIG.API_BASE_URL + path, opts).then(async res => {
    const data = await res.json();
    if (res.status === 401 || data.code === 'AUTH_REQUIRED') sessionExpired();
    return data;
  });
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
    if (result.code === 'AUTH_REQUIRED') sessionExpired();
    return result;
  });
}

// 登录失效（会话过期或已在服务器上删除）：清除登录状态；在人生页面时直接弹出登录窗口，登录后接着刚才的选择
function sessionExpired() {
  if (!isSignedIn()) return;
  setSession(null);
  state.account = null;
  renderCreditLine();
  if (!el.lifeScreen.hidden && state.lifeState) {
    el.paywall.hidden = true;
    openSignin(state.pendingKey);
    showSigninTip('Your sign-in has expired. Please sign in again to keep going.');
  } else {
    signedOut('Please sign in again.');
  }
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
          el.nodeText.innerHTML = renderNode(text);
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
// 登录按钮下方提示上次用的登录方式，避免用另一种方式登录后看到一个新账号
function renderLastSignin() {
  const last = storage(LAST_SIGNIN_KEY);
  const text = last === 'apple' || last === 'google'
    ? 'Last time you signed in with ' + (last === 'apple' ? 'Apple' : 'Google') + '.'
    : '';
  document.querySelectorAll('[data-signin-last]').forEach(p => {
    p.textContent = text;
    p.hidden = !text;
  });
}

// Google 登录：用 Google 的 ID token（1 小时有效）向服务器换 30 天会话
function onGoogleSignIn(response) {
  streamApi('/auth/google', { idToken: response.credential }, () => {})
    .then(result => {
      if (!result.ok) throw new Error(result.message || 'Google sign-in failed. Please try again.');
      setSession(result.sessionToken);
      storage(LAST_SIGNIN_KEY, 'google');
      track('login', { method: 'Google' });
      onSignedIn();
    })
    .catch(err => {
      console.error(err);
      showSigninError(err.message || 'Google sign-in failed. Please try again.');
    });
}

// Google 或 Apple 登录成功后（Apple 用户再次打开页面时也会调用）
function onSignedIn() {
  setUserProperties();
  el.signinOptions.hidden = true;
  el.beginBtn.hidden = true;
  el.signinLink.hidden = true;
  showWelcomeTip('');
  el.feedback.hidden = false;
  // 有访客试玩时先把它（连同意见记录）转到账号下；否则读取账号的存档
  if (state.guestToken) {
    claimGuest();
  } else {
    checkArchive();
    loadFeedback();
  }
  // 余额只用于显示和提前判断是否弹收费框，失败不影响进入故事
  fetchAccount().catch(err => console.error(err));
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
      if (result.code === 'AUTH_REQUIRED') return; // 登录失效，已由 sessionExpired() 处理
      if (!result.ok) throw new Error(result.message || 'Could not save your life, please try again.');
      setGuestToken(null);
      el.signinModal.hidden = true;
      loadFeedback(); // 访客发过的意见已转到账号下
      fetchAccount().catch(err => console.error(err)); // 访客买的节点已转到账号下
      if (!result.life) {
        checkArchive();
        return;
      }
      state.lifeState = result.life;
      showLifeScreen();
      renderState(state.lifeState);
      const key = state.pendingKey;
      state.pendingKey = '';
      if (result.kept === 'guest') trackSignUp(); // 访客的人生转到了一个还没有人生的账号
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
        fetchAccount().catch(err => console.error(err)); // 访客也可能买过节点
        // 从 itch.io 带来的选项：接着执行（没有余额时会弹出收费框）
        if (state.handoffChoice) {
          const key = state.handoffChoice;
          state.handoffChoice = '';
          choose(key);
        }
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

// mode 为 'purchase' 时是访客付款后的提示：可以选择不登录，不登录前先警告会找不到付费记录
function openSignin(key, mode) {
  track('sign_in_prompt', { reason: mode || 'default' });
  state.pendingKey = key || '';
  state.signinMode = mode || '';
  const purchase = state.signinMode === 'purchase';
  el.signinTitle.textContent = purchase ? 'Thank you! Save your purchase' : 'Save your life';
  el.signinDesc.textContent = purchase
    ? 'Sign in with Google or Apple so you can find your nodes and your life on any browser or device.'
    : 'Sign in to keep your life and purchases on any browser or device.';
  el.signinSkip.hidden = !purchase;
  el.signinWarning.hidden = true;
  showSigninTip('');
  el.signinModal.hidden = false;
  renderLastSignin();
  drawGoogleButton(el.signinModalBox);
}

// 付款后的提示里点「暂不登录」或关闭：先警告，用户确认后才继续
function showSkipWarning() {
  if (!el.signinWarning.hidden) return;
  track('signin_skip_warning');
  el.signinSkip.hidden = true;
  el.signinWarning.hidden = false;
}

el.signinClose.addEventListener('click', () => {
  if (state.signinMode === 'purchase') {
    showSkipWarning();
    return;
  }
  el.signinModal.hidden = true;
});

el.signinSkip.addEventListener('click', showSkipWarning);

// 确认不登录：关掉登录窗口，接着付款前点的选项
el.signinContinue.addEventListener('click', () => {
  track('skip_signin_after_purchase');
  el.signinModal.hidden = true;
  state.signinMode = '';
  const key = state.pendingKey;
  state.pendingKey = '';
  if (key && state.account && state.account.credits > 0) requestNextNode(key);
});

el.signinRemind.addEventListener('click', () => {
  if (!state.loading) openSignin('');
});

// 收费框里的「先登录」：关掉收费框去登录，登录后接着刚才的选项（没有余额时会再弹出收费框）
el.storeSignin.addEventListener('click', () => {
  track('store_signin_click');
  el.paywall.hidden = true;
  openSignin(state.pendingKey);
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

// 指纹拿不到（fingerprint.js 被隐私拦截插件拦下，或计算出错）时为 null，服务器改为只按网络限制试玩
function fingerprintOrNull() {
  if (typeof window.getFingerprint !== 'function') return Promise.resolve(null);
  return Promise.resolve()
    .then(() => window.getFingerprint())
    .catch(() => null);
}

el.beginBtn.addEventListener('click', () => {
  if (state.loading) return;
  track('begin_click');
  state.loading = true;
  showWelcomeTip('');
  showCenterToast('One moment…');
  fingerprintOrNull()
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
  renderLastSignin();
  el.signinOptions.hidden = false;
  drawGoogleButton(el.googleBox);
}

// ---- Sign in with Apple（弹窗）：拿到 Apple 的凭证后换成服务器签发的 30 天会话 token ----
let appleReady = false;

function initApple() {
  if (!window.AppleID) {
    setTimeout(initApple, 300);
    return;
  }
  window.AppleID.auth.init({
    clientId: window.APP_CONFIG.APPLE_CLIENT_ID,
    scope: '',
    redirectURI: location.origin + '/',
    usePopup: true
  });
  appleReady = true;
}

function showSigninError(msg) {
  if (!el.signinModal.hidden) showSigninTip(msg);
  else showWelcomeTip(msg);
}

function signInWithApple() {
  if (!appleReady) {
    showSigninError('Apple sign-in is still loading, please try again in a moment.');
    return;
  }
  showSigninError('');
  window.AppleID.auth
    .signIn()
    .then(res => streamApi('/auth/apple', { idToken: res.authorization.id_token }, () => {}))
    .then(result => {
      if (!result.ok) throw new Error(result.message || 'Apple sign-in failed. Please try again.');
      setSession(result.sessionToken);
      storage(LAST_SIGNIN_KEY, 'apple');
      track('login', { method: 'Apple' });
      onSignedIn();
    })
    .catch(err => {
      if (err && (err.error === 'popup_closed_by_user' || err.error === 'user_cancelled_authorize')) return;
      console.error(err);
      showSigninError((err && err.message) || 'Apple sign-in failed. Please try again.');
    });
}

document.querySelectorAll('[data-apple-signin]').forEach(btn => btn.addEventListener('click', signInWithApple));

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
        // 登录失效后重新登录：接着做刚才的选择
        if (state.pendingKey) {
          const key = state.pendingKey;
          state.pendingKey = '';
          el.signinModal.hidden = true;
          choose(key);
        }
        return;
      }
      if (result.code === 'AUTH_REQUIRED') return; // 登录失效，已由 sessionExpired() 处理
      if (result.ok && isSignedIn()) trackSignUp(); // 已登录但还没有人生：新账号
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
  const guestStart = !isSignedIn() && !state.guestToken;
  (guestStart ? fingerprintOrNull() : Promise.resolve(null))
    .then(fingerprint => streamApi('/start', guestStart ? { fingerprint, ref: storage(REF_KEY) } : {}, live.onDelta))
    .then(result => {
      live.stop();
      if (result.code === 'TRIAL_USED') {
        el.lifeScreen.hidden = true;
        el.nodeText.innerHTML = '';
        if (!isSignedIn()) setGuestToken(null);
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
        fetchAccount().catch(err => console.error(err));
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

// scrollTop 为 false 时保持当前滚动位置（流式生成结束时用户可能正在往下读）
function renderState(life, scrollTop) {
  el.nodeText.innerHTML = renderNode(life.text);
  el.lifeTip.hidden = true;
  startNodeView(life.nodeIndex);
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
      if (result.code === 'AUTH_REQUIRED') {
        finish(); // 已弹出登录窗口，登录后自动接着这个选择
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
      trackMilestone(result.life.nodeIndex);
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
  track('choice_made', { node_index: state.lifeState.nodeIndex, choice: key, seconds: secondsOnNode() });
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

// ---- 收费框：4 个一次性商品（1 Week / 1 Month / 1 Year / Lifetime）；买到的节点永久有效 ----
// 价格和节点数只用于展示，以服务器为准（backend/src/paypal/catalog.js）
const PRODUCTS = {
  week: { name: '1 Week', price: '$9.99', detail: '10 nodes · one-time payment' },
  month: { name: '1 Month', price: '$19.99', detail: '23 nodes · one-time payment', save: 'Save 10%' },
  year: { name: '1 Year', price: '$99.99', detail: '126 nodes · one-time payment', save: 'Save 20%' },
  lifetime: { name: 'Lifetime', price: '$199.00', detail: '350 nodes · one-time payment', save: 'Save 43%' }
};

function showStoreTip(msg) {
  el.storeTip.textContent = msg;
  el.storeTip.hidden = !msg;
}

function applyAccount(result) {
  if (!result.ok) {
    // 接口失败（多半是 Google 登录凭证过期）不能当作“没有余额”
    throw new Error(result.message || 'Could not check your nodes. Please refresh the page and sign in again.');
  }
  state.account = { credits: result.credits, lifetime: result.lifetime, paid: result.paid, subscription: result.subscription };
  setUserProperties();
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
  el.signinRemind.hidden = !(life && state.account && state.account.paid && !isSignedIn());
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

// 当前账号不能选这个商品时返回原因（卡片置灰）
function unavailableReason(key) {
  return key === 'lifetime' && state.account && state.account.lifetime ? 'Owned' : '';
}

// 1 Week 一行的最右边放邀请好友按钮（不能嵌在卡片按钮里，所以叠在卡片上面）
function productCard(key) {
  const product = PRODUCTS[key];
  const reason = unavailableReason(key);
  const withInvite = key === 'week' && isSignedIn();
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
  // 邀请进度：0 人时是邀请说明，1–3 人显示 "N of 4"，满 4 人变成领取按钮，5 次领完后显示已领完
  const r = state.referral;
  const canClaim = !!r && r.claimable > 0;
  const lines = !r || (r.progress === 0 && r.rewards < r.maxRewards)
    ? ['Invite friends\u00a0›', 'Get 1 week free']
    : canClaim
      ? ['Claim free week\u00a0›', '4 of 4 friends']
      : r.rewards >= r.maxRewards
        ? ['All rewards', 'claimed']
        : [r.progress + ' of ' + r.friendsPerReward + '\u00a0›', 'friends joined'];
  invite.innerHTML = '';
  lines.forEach(text => {
    const span = document.createElement('span');
    span.textContent = text;
    invite.appendChild(span);
  });
  if (canClaim) invite.classList.add('claim');
  invite.addEventListener('click', () => {
    if (canClaim) {
      claimReferral(invite);
      return;
    }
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

  el.storeSigninHint.hidden = isSignedIn();

  if (state.selected && unavailableReason(state.selected)) state.selected = '';

  el.planList.innerHTML = '';
  Object.keys(PRODUCTS).forEach(key => el.planList.appendChild(productCard(key)));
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

// 付款或恢复后：有余额且是选择时弹出的，就继续用户刚才点的选项。
// 访客先弹出登录提示（可以不登录），登录或确认不登录后再继续
function unlockAndContinue() {
  if (!isSignedIn() && !el.paywall.hidden && state.account && state.account.credits > 0) {
    el.paywall.hidden = true;
    openSignin(state.pendingKey, 'purchase');
    return;
  }
  if (el.paywall.hidden || !state.pendingKey || !(state.account && state.account.credits > 0)) {
    if (!el.paywall.hidden) showStoreTip(state.account && state.account.credits > 0 ? 'Thank you! Your nodes are ready.' : '');
    return;
  }
  el.paywall.hidden = true;
  requestNextNode(state.pendingKey);
}

// ---- 邀请好友：凑满 4 个有效好友得 10 个节点，最多 5 次（以服务器为准） ----
function renderReferral(r) {
  state.referral = r;
  state.referralCode = r.code;
  el.inviteLink.value = location.origin + '/?ref=' + r.code;
  el.inviteProgress.textContent =
    r.rewards >= r.maxRewards
      ? 'You have claimed all ' + r.maxRewards + ' rewards (' + r.maxRewards * r.nodesPerReward + ' nodes). Thank you!'
      : r.claimable > 0
        ? '4 of 4 friends joined. Tap Claim free week on the 1 Week row to get 10 nodes.'
        : r.progress + ' of ' + r.friendsPerReward + ' friends joined · ' + r.rewards + ' of ' + r.maxRewards + ' rewards claimed';
  if (!el.paywall.hidden) renderStore(); // 更新 1 Week 一行的邀请按钮
}

// 领取 10 个节点；成功后更新余额和邀请进度
function claimReferral(button) {
  button.disabled = true;
  streamApi('/referral/claim', {}, () => {})
    .then(result => {
      if (result.code) renderReferral(result); // 没有可领取的（例如在别的设备上刚领过）
      if (!result.ok) throw new Error(result.message || 'Could not claim, please try again.');
      track('invite_claim', { value: result.claimed });
      renderReferral(result);
      if (result.claimed && state.account) {
        state.account.credits += result.claimed;
        renderCreditLine();
        renderStore();
      }
      showStoreTip(result.claimed ? 'Your free week is here: 10 nodes added. Thank you for inviting your friends!' : '');
      fetchAccount().catch(err => console.error(err)); // 以服务器余额为准
    })
    .catch(err => {
      console.error(err);
      showStoreTip(err.message);
      button.disabled = false;
    });
}

function loadReferral() {
  if (!isSignedIn()) return;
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
  // 没付款就关掉收费框：衡量价格的阻力（付款成功后收费框会自动关闭，不会走到这里）
  track('paywall_closed', { reason: state.pendingKey ? 'no_nodes' : 'manage', selected: state.selected || 'none' });
  el.paywall.hidden = true;
});

el.creditLine.addEventListener('click', () => {
  if (!state.loading) openPaywall('');
});

// PayPal SDK 只加载一次（一次性付款）
let sdkLoad = null;
function loadPaypalSdk() {
  if (!window.APP_CONFIG.PAYPAL_CLIENT_ID) return Promise.reject(new Error('PayPal is not configured yet'));
  if (!sdkLoad) {
    sdkLoad = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://www.paypal.com/sdk/js?client-id=' + encodeURIComponent(window.APP_CONFIG.PAYPAL_CLIENT_ID) + '&currency=USD&intent=capture';
      script.onload = () => resolve(window.paypal);
      script.onerror = () => {
        sdkLoad = null;
        reject(new Error('Failed to load PayPal'));
      };
      document.head.appendChild(script);
    });
  }
  return sdkLoad;
}

function storeRequest(path, body) {
  return postStore(path, body).then(result => {
    if (!result.ok) throw new Error(result.message || 'Something went wrong, please try again');
    return result;
  });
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
  const onError = err => {
    console.error(err);
    track('purchase_failed', { item_id: key, reason: 'paypal_error' });
    showStoreTip(err.message || 'Payment failed, please try again.');
  };
  return {
    createOrder: () => {
      const product = PRODUCTS[key];
      track('begin_checkout', {
        value: parseFloat(product.price.replace('$', '')),
        currency: 'USD',
        items: [{ item_id: key, item_name: product.name }]
      });
      return storeRequest('/paypal/create-order', { product: key }).then(r => r.orderId);
    },
    onApprove: data =>
      storeRequest('/paypal/capture-order', { orderId: data.orderID })
        .then(result => {
          applyAccount(result);
          trackPurchase(key, data.orderID);
          unlockAndContinue();
        })
        .catch(err => {
          console.error(err);
          track('purchase_failed', { item_id: key, reason: 'capture_failed' });
          showStoreTip('We could not confirm your payment. If you were charged, tap Restore Purchase. Please do not pay again.');
        }),
    onError
  };
}

// 只在选中的商品变化时重新渲染 PayPal 按钮
function renderPaypalButtons() {
  const key = state.selected;
  if (state.renderedFor === key) return;
  state.renderedFor = key;
  el.paypalButtonContainer.innerHTML = '';
  if (!key) {
    const hint = document.createElement('p');
    hint.className = 'store-hint';
    hint.textContent = 'Choose an option above.';
    el.paypalButtonContainer.appendChild(hint);
    return;
  }
  const buttons = document.createElement('div');
  el.paypalButtonContainer.appendChild(buttons);
  loadPaypalSdk()
    .then(sdk => {
      if (state.renderedFor !== key) return; // 等 SDK 加载时用户已换了选项
      return sdk.Buttons(paypalOptions(key)).render(buttons);
    })
    .catch(err => {
      console.error(err);
      state.renderedFor = null;
      showStoreTip('Payments are not available right now. Please try again later.');
    });
}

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
  if (!isSignedIn() && !state.guestToken) return; // 还没有身份（访客开局前）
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

// ---- 分享：把当前节点画成图片（share-card.js），链接带上自己的邀请码 ----
// 已登录时带上自己的邀请码，好友通过分享来也算邀请
// source 区分统计来源：share 是随图片一起发的文字链接，share_qr 是图片上的二维码
async function shareLink(source) {
  if (isSignedIn() && !state.referralCode) {
    const result = await streamApi('/referral', {}, () => {}).catch(() => null);
    if (result && result.ok) state.referralCode = result.code;
  }
  const params = new URLSearchParams({ utm_source: source || 'share', utm_medium: 'social' });
  if (state.referralCode) params.set('ref', state.referralCode);
  return location.origin + '/?' + params;
}

function showShareTip(msg) {
  el.shareTip.textContent = msg;
  el.shareTip.hidden = !msg;
}

// 分享当前节点：带二维码（邀请链接）的图片 + 文字链接。节点页的 Share 和邀请区的 Easy Share to Friend 共用
async function shareCurrentNode(button, from) {
  if (!state.lifeState || button.disabled) return;
  button.disabled = true;
  const showError = msg => (el.paywall.hidden ? showLifeTip(msg) : showStoreTip(msg));
  try {
    const [url, qrUrl] = await Promise.all([shareLink('share'), shareLink('share_qr')]);
    const blob = await drawShareImage(state.lifeState, qrUrl);
    const file = new File([blob], 'gw-choice-life.png', { type: 'image/png' });
    const text = 'I just lived another life in GW: Choice. What life would you live?';
    // 手机等支持分享文件的浏览器直接调用系统分享
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], text: text + ' ' + url });
        track('share', { method: 'system', from });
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
    track('share', { method: 'preview', from });
  } catch (err) {
    console.error(err);
    showError('Could not create the image, please try again.');
  } finally {
    button.disabled = false;
  }
}

el.shareBtn.addEventListener('click', () => shareCurrentNode(el.shareBtn, 'node'));
el.inviteShare.addEventListener('click', () => shareCurrentNode(el.inviteShare, 'invite'));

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

// 读到 A/B 选项附近（至少在这个节点停留 5 秒，避免短节点一打开就算读过）
if ('IntersectionObserver' in window) {
  new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting) && secondsOnNode() >= 5) markNodeRead('scroll');
  }, { threshold: 0.5 }).observe(el.choiceA);
}

renderGoogleButton();
initApple();
// 从 itch.io 精简版跳过来：链接 # 后面带着访客 token 和玩家刚点的选项（不会发给服务器，也不进统计），读完从地址栏清掉
(function receiveItchHandoff() {
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get('guest');
  if (!token) return;
  setGuestToken(token);
  const choice = params.get('choice');
  state.handoffChoice = choice === 'A' || choice === 'B' ? choice : '';
  state.pendingKey = state.handoffChoice; // 已登录时合并后直接执行这个选项
  history.replaceState(null, '', location.pathname + location.search);
  track('itch_handoff');
})();

// Apple 登录过的用户直接进入自己的人生；否则接着访客试玩（如果有）
if (state.sessionToken) onSignedIn();
else resumeGuest();
