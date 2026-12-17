// itch.js：itch.io 精简版。和网站共用后端和访客试玩规则（每个设备 / 网络只能试玩一次）；
// 访客可以做前 3 次免费选择，之后要付费：把访客 token 和选项放在链接的 # 后面，带到网站付费后继续
const API_BASE_URL = 'https://rlxhfrduag.execute-api.ap-southeast-2.amazonaws.com';
const LIFE_STREAM_URL = 'https://t6cyhqnfma46p3qb5whwzvcnxa0xytoe.lambda-url.ap-southeast-2.on.aws';
const SITE = 'https://gw.starseateam.com/';
const SITE_PARAMS = '?utm_source=itch&utm_medium=game';
const PAYWALL_NODE_INDEX = 4; // 前 3 次选择免费，需与后端一致
const GUEST_KEY = 'gwItchGuest';

const $ = id => document.getElementById(id);
const state = { guestToken: null, life: null, busy: false };

function storage(value) {
  try {
    if (value === undefined) return localStorage.getItem(GUEST_KEY);
    if (value) localStorage.setItem(GUEST_KEY, value);
    else localStorage.removeItem(GUEST_KEY);
  } catch (err) {
    // itch.io 的 iframe 可能不允许 localStorage，只在这次打开期间有效
  }
  return null;
}
state.guestToken = storage();

function authHeaders() {
  return state.guestToken ? { Authorization: 'Guest ' + state.guestToken } : {};
}

// 流式接口：逐行 JSON，{ delta } 是新生成的文字，其他行是最终结果
async function streamApi(path, body, onDelta) {
  const res = await fetch(LIFE_STREAM_URL + path, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
    body: JSON.stringify(body || {})
  });
  if (!res.ok) throw new Error('Connection error (HTTP ' + res.status + '), please try again');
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
      if ('delta' in data) onDelta(data.delta);
      else result = data;
    }
  }
  if (!result) throw new Error('Connection lost, please try again');
  return result;
}

function siteLink(withLife, choice) {
  if (!withLife || !state.guestToken) return SITE + SITE_PARAMS;
  return SITE + SITE_PARAMS + '#guest=' + encodeURIComponent(state.guestToken) + (choice ? '&choice=' + choice : '');
}

function showTip(id, msg) {
  $(id).textContent = msg;
  $(id).hidden = !msg;
}

function setChoicesDisabled(disabled) {
  document.querySelectorAll('.choice').forEach(b => (b.disabled = disabled));
}

function showLife() {
  $('welcome').hidden = true;
  $('life').hidden = false;
}

function render(text) {
  $('node').innerHTML = renderNode(text);
}

// 生成中的文字：第一段到达时关掉等待页，之后每帧最多渲染一次；结束时先 stop()，避免旧的一帧覆盖最终内容
function liveText() {
  let text = '';
  let frame = 0;
  return {
    onDelta(delta) {
      if (!text) {
        $('loading').hidden = true;
        showLife();
        $('app').scrollTop = 0;
      }
      text += delta;
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(text); });
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };
}

function trialUsed() {
  storage(null);
  state.guestToken = null;
  $('begin').hidden = true;
  $('welcome').hidden = false;
  $('life').hidden = true;
  // 服务器的提示是给网站用的（"Sign in to begin"），itch.io 里改成引导去网站
  showTip('welcome-tip', 'You have already tried GW: Choice on this device or network. Tap the button below to sign in and begin your life on our website.');
  $('welcome-site').href = siteLink(false);
  $('welcome-site').hidden = false;
}

function handoff(choice) {
  $('handoff-link').href = siteLink(true, choice);
  $('handoff').hidden = false;
}

// 指纹拿不到（fingerprint.js 被隐私拦截插件拦下，或计算出错）时为 null，服务器改为只按网络限制试玩
function fingerprintOrNull() {
  if (typeof window.getFingerprint !== 'function') return Promise.resolve(null);
  return Promise.resolve()
    .then(() => window.getFingerprint())
    .catch(() => null);
}

async function begin() {
  if (state.busy) return;
  state.busy = true;
  showTip('welcome-tip', '');
  $('loading').hidden = false;
  try {
    const fingerprint = await fingerprintOrNull();
    const trial = await streamApi('/trial', { fingerprint }, () => {});
    if (!(trial.ok && trial.eligible)) return trialUsed();
    const live = liveText();
    const result = await streamApi('/start', { fingerprint, ref: null }, live.onDelta).finally(live.stop);
    if (result.code === 'TRIAL_USED') return trialUsed();
    if (!result.ok) throw new Error(result.message || 'Birth failed, please try again');
    // 已有访客身份时服务器直接返回那段人生，不会再发新的身份，这时保留原来的
    if (result.guestToken) {
      state.guestToken = result.guestToken;
      storage(result.guestToken);
    }
    state.life = result.life;
    showLife();
    render(state.life.text);
  } catch (err) {
    console.error(err);
    $('welcome').hidden = false;
    $('life').hidden = true;
    showTip('welcome-tip', err.message || 'Connection error, please try again');
  } finally {
    $('loading').hidden = true;
    state.busy = false;
  }
}

async function choose(choice) {
  if (state.busy || !state.life) return;
  if (state.life.nodeIndex >= PAYWALL_NODE_INDEX) return handoff(choice);
  state.busy = true;
  setChoicesDisabled(true);
  showTip('life-tip', '');
  $('loading').hidden = false;
  try {
    const live = liveText();
    const result = await streamApi('/next', { nodeIndex: state.life.nodeIndex, choiceKey: choice }, live.onDelta).finally(live.stop);
    if (result.code === 'PAYMENT_REQUIRED' || result.code === 'SIGN_IN_REQUIRED') return handoff(choice);
    if (result.code === 'STALE' && result.life) {
      state.life = result.life;
      render(state.life.text);
      return;
    }
    if (!result.ok) throw new Error(result.message || 'Failed to generate the next node, please try again');
    state.life = result.life;
    render(state.life.text);
    $('app').scrollTop = 0;
  } catch (err) {
    console.error(err);
    if (state.life) render(state.life.text);
    showTip('life-tip', err.message || 'Connection error, please try again');
  } finally {
    $('loading').hidden = true;
    setChoicesDisabled(false);
    state.busy = false;
  }
}

// 再次打开时接着访客试玩；档案过期或 token 无效时清除。查完之前 Begin 不能点，避免带着旧身份重复开局
async function resume() {
  if (!state.guestToken) return;
  $('begin').disabled = true;
  try {
    const res = await fetch(API_BASE_URL + '/archive', { headers: authHeaders() });
    const result = await res.json();
    if (result.ok && result.exists && result.archive) {
      state.life = result.archive;
      showLife();
      render(state.life.text);
    } else {
      storage(null);
      state.guestToken = null;
    }
  } catch (err) {
    console.error(err);
  } finally {
    $('begin').disabled = false;
  }
}

$('begin').addEventListener('click', begin);
document.querySelectorAll('.choice').forEach(b => b.addEventListener('click', () => choose(b.dataset.choice)));
resume();
