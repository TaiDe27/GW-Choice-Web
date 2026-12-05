// app.js
const PAYWALL_NODE_INDEX = 11; // 前 10 次选择免费，需与后端一致

const COUNTDOWN_SECONDS = 5; // 流式输出时文字约 3 秒开始出现，等待页随之关闭
const PHRASE_SECONDS = 2;

const state = {
  idToken: null,
  lifeState: null,
  loading: false,
  pendingKey: '',
  owned: false
};

const el = {
  welcomeScreen: document.getElementById('welcome-screen'),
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
  paypalButtonContainer: document.getElementById('paypal-button-container'),
  restoreBtn: document.getElementById('restore-btn'),
  storeTip: document.getElementById('store-tip')
};

function api(path, options) {
  const opts = Object.assign({ headers: {} }, options || {});
  opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers);
  if (state.idToken) {
    opts.headers.Authorization = 'Bearer ' + state.idToken;
  }
  return fetch(window.APP_CONFIG.API_BASE_URL + path, opts).then(res => res.json());
}

// 开局 / 下一节点走流式接口：逐行读取 JSON，{ delta } 是模型新生成的文字，其他行是最终结果
function streamApi(path, body, onDelta) {
  return fetch(window.APP_CONFIG.LIFE_STREAM_URL + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.idToken },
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
    phraseQueue = window.LOADING_PHRASES.slice();
    for (let i = phraseQueue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [phraseQueue[i], phraseQueue[j]] = [phraseQueue[j], phraseQueue[i]];
    }
  }
  return phraseQueue.pop();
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
  document.getElementById('google-signin-box').hidden = true;
  showWelcomeTip('');
  checkArchive();
}
window.onGoogleSignIn = onGoogleSignIn;

function renderGoogleButton() {
  if (!window.google || !window.google.accounts) {
    setTimeout(renderGoogleButton, 200);
    return;
  }
  window.google.accounts.id.initialize({
    client_id: window.APP_CONFIG.GOOGLE_CLIENT_ID,
    callback: onGoogleSignIn
  });
  window.google.accounts.id.renderButton(document.getElementById('google-signin-box'), {
    theme: 'outline',
    size: 'large',
    shape: 'pill',
    locale: 'en'
  });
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
      document.getElementById('google-signin-box').hidden = false;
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
  streamApi('/start', {}, live.onDelta)
    .then(result => {
      live.stop();
      if (!result.ok) {
        throw new Error(result.message || 'Birth failed, please try again');
      }

      state.lifeState = result.life;
      showLifeScreen();
      renderState(state.lifeState, false);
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
      if (result.code === 'PAYMENT_REQUIRED') {
        state.owned = false;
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
      finish();
      renderState(state.lifeState, false);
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

function choose(key) {
  if (state.loading) return;
  if (state.lifeState.nodeIndex < PAYWALL_NODE_INDEX || state.owned) {
    requestNextNode(key);
    return;
  }

  state.loading = true;
  showLifeTip('');
  fetchOwned()
    .then(owned => {
      state.loading = false;
      if (owned) {
        requestNextNode(key);
      } else {
        openPaywall(key);
      }
    })
    .catch(err => {
      state.loading = false;
      console.error(err);
      showLifeTip(err.message);
    });
}

el.choiceA.addEventListener('click', () => choose('A'));
el.choiceB.addEventListener('click', () => choose('B'));

// ---- Fate Token paywall (one-time PayPal purchase + restore) ----

function showStoreTip(msg) {
  el.storeTip.textContent = msg;
  el.storeTip.hidden = !msg;
}

function fetchOwned() {
  return api('/entitlements', { method: 'GET' }).then(result => {
    if (!result.ok) {
      // 接口失败（多半是 Google 登录凭证过期）不能当作“未购买”
      throw new Error('Could not check purchase status. Please refresh the page and sign in again.');
    }
    state.owned = result.owned;
    return result.owned;
  });
}

function openPaywall(key) {
  state.pendingKey = key;
  showStoreTip('');
  el.paywall.hidden = false;
  renderPaypalButtons();
}

// 付款或恢复成功后，继续用户刚才点的选项
function unlockAndContinue() {
  state.owned = true;
  if (el.paywall.hidden) return; // 用户已关闭弹窗，不替他做选择
  el.paywall.hidden = true;
  requestNextNode(state.pendingKey);
}

el.paywallClose.addEventListener('click', () => {
  el.paywall.hidden = true;
});

function loadPaypalSdk() {
  return new Promise((resolve, reject) => {
    if (!window.APP_CONFIG.PAYPAL_CLIENT_ID) {
      reject(new Error('PayPal is not configured yet'));
      return;
    }
    if (window.paypal) {
      resolve(window.paypal);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://www.paypal.com/sdk/js?client-id=' + encodeURIComponent(window.APP_CONFIG.PAYPAL_CLIENT_ID) + '&currency=USD&intent=capture';
    script.onload = () => resolve(window.paypal);
    script.onerror = () => reject(new Error('Failed to load PayPal'));
    document.head.appendChild(script);
  });
}

function renderPaypalButtons() {
  el.paypalButtonContainer.innerHTML = '';
  loadPaypalSdk()
    .then(paypal => {
      el.paypalButtonContainer.innerHTML = '';
      return paypal
        .Buttons({
          createOrder: () =>
            api('/paypal/create-order', { method: 'POST' }).then(result => {
              if (!result.ok) {
                throw new Error(result.message || 'Failed to create order');
              }
              return result.orderId;
            }),
          onApprove: data =>
            api('/paypal/capture-order', { method: 'POST', body: JSON.stringify({ orderId: data.orderID }) }).then(result => {
              if (!result.ok) {
                throw new Error(result.message || 'Payment was not completed');
              }
              unlockAndContinue();
            }).catch(err => {
              console.error(err);
              showStoreTip('We could not confirm your payment. If you were charged, tap Restore Purchase. Please do not pay again.');
            }),
          onError: err => {
            console.error(err);
            showStoreTip('Payment failed, please try again.');
          }
        })
        .render(el.paypalButtonContainer);
    })
    .catch(err => {
      console.error(err);
      showStoreTip('Payments are not available yet. Please check back later.');
    });
}

el.restoreBtn.addEventListener('click', () => {
  showStoreTip('');
  fetchOwned()
    .then(owned => {
      if (owned) {
        unlockAndContinue();
      } else {
        showStoreTip('No previous purchase found for this account.');
      }
    })
    .catch(err => {
      console.error(err);
      showStoreTip(err.message);
    });
});

renderGoogleButton();
