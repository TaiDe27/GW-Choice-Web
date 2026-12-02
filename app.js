// app.js
const FULL_HISTORY_LIMIT = 40;

const state = {
  idToken: null,
  lifeState: null,
  loading: false,
  pendingKey: ''
};

const el = {
  welcomeScreen: document.getElementById('welcome-screen'),
  lifeScreen: document.getElementById('life-screen'),
  welcomeTip: document.getElementById('welcome-tip'),
  continueBtn: document.getElementById('continue-btn'),
  loadingMask: document.getElementById('loading-mask'),
  lifeTip: document.getElementById('life-tip'),
  universeId: document.getElementById('universe-id'),
  nodeIndex: document.getElementById('node-index'),
  footerNodeIndex: document.getElementById('footer-node-index'),
  nodeTitle: document.getElementById('node-title'),
  metaAge: document.getElementById('meta-age'),
  metaTime: document.getElementById('meta-time'),
  metaLocation: document.getElementById('meta-location'),
  nodeStory: document.getElementById('node-story'),
  resourcesBody: document.getElementById('resources-body'),
  cumulativeYears: document.getElementById('cumulative-years'),
  choiceA: document.getElementById('choice-a'),
  choiceB: document.getElementById('choice-b'),
  choiceATitle: document.getElementById('choice-a-title'),
  choiceADesc: document.getElementById('choice-a-desc'),
  choiceBTitle: document.getElementById('choice-b-title'),
  choiceBDesc: document.getElementById('choice-b-desc')
};

function api(path, options) {
  const opts = Object.assign({ headers: {} }, options || {});
  opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers);
  if (state.idToken) {
    opts.headers.Authorization = 'Bearer ' + state.idToken;
  }
  return fetch(window.APP_CONFIG.API_BASE_URL + path, opts).then(res => res.json());
}

// Google Identity Services 登录成功的回调（在 index.html 里通过 data-callback 绑定）
function onGoogleSignIn(response) {
  state.idToken = response.credential;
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
    shape: 'pill'
  });
}

function showWelcomeTip(msg) {
  el.welcomeTip.textContent = msg;
  el.welcomeTip.hidden = !msg;
}

function checkArchive() {
  api('/archive', { method: 'GET' })
    .then(result => {
      if (result.ok && result.exists && result.archive) {
        state.lifeState = result.archive;
        showLifeScreen();
        renderState(state.lifeState);
        return;
      }
      el.continueBtn.hidden = false;
    })
    .catch(err => {
      console.error(err);
      showWelcomeTip('Failed to load archive: ' + err.message);
    });
}

function showLifeScreen() {
  el.welcomeScreen.hidden = true;
  el.lifeScreen.hidden = false;
}

function saveArchive() {
  api('/archive', { method: 'POST', body: JSON.stringify({ archive: state.lifeState }) }).catch(err =>
    console.error('Failed to save archive', err)
  );
}

el.continueBtn.addEventListener('click', () => {
  if (state.loading) return;
  state.loading = true;
  el.continueBtn.hidden = true;
  showWelcomeTip('');

  api('/start', { method: 'POST' })
    .then(result => {
      if (!result.ok) {
        throw new Error(result.message || 'Birth failed, please try again');
      }

      state.lifeState = {
        universeId: result.universeId,
        nodeIndex: result.node.nodeIndex,
        node: result.node,
        hiddenState: result.hiddenState || {},
        history: [
          {
            nodeIndex: result.node.nodeIndex,
            title: result.node.title,
            story: result.node.story,
            choiceMade: null
          }
        ],
        memorySummary: '',
        usingSummary: false
      };

      saveArchive();
      showLifeScreen();
      renderState(state.lifeState);
    })
    .catch(err => {
      console.error(err);
      el.continueBtn.hidden = false;
      showWelcomeTip(err.message || 'Connection error, please check your configuration and try again');
    })
    .finally(() => {
      state.loading = false;
    });
});

function renderState(life) {
  const node = life.node;
  el.universeId.textContent = '∞ ' + life.universeId;
  el.nodeIndex.textContent = node.nodeIndex;
  el.footerNodeIndex.textContent = node.nodeIndex;
  el.nodeTitle.textContent = node.title;

  const body = node.age && node.age.body;
  const mind = node.age && node.age.mind;
  el.metaAge.textContent = body + ' yrs' + (mind && mind !== body ? ` (mind age ${mind})` : '');
  el.metaTime.textContent = node.time;
  el.metaLocation.textContent = node.location;
  el.nodeStory.textContent = node.story;

  el.resourcesBody.innerHTML = '';
  (node.resources || []).forEach(r => {
    const tr = document.createElement('tr');
    const tdAsset = document.createElement('td');
    tdAsset.textContent = r.asset;
    const tdStatus = document.createElement('td');
    tdStatus.textContent = r.status;
    tr.appendChild(tdAsset);
    tr.appendChild(tdStatus);
    el.resourcesBody.appendChild(tr);
  });

  el.cumulativeYears.textContent = Math.max(0, (body || 7) - 7);

  el.choiceATitle.textContent = node.choices[0].title;
  el.choiceADesc.textContent = node.choices[0].desc;
  el.choiceBTitle.textContent = node.choices[1].title;
  el.choiceBDesc.textContent = node.choices[1].desc;

  el.lifeTip.hidden = true;
  window.scrollTo(0, 0); // Scroll back to the top after rendering a new node
}

function setChoicesDisabled(disabled) {
  el.choiceA.classList.toggle('disabled', disabled);
  el.choiceB.classList.toggle('disabled', disabled);
}

function requestNextNode(key) {
  const life = state.lifeState;
  const node = life.node;
  const idx = key === 'A' ? 0 : 1;
  const chosen = node.choices[idx];

  const lastEntry = life.history[life.history.length - 1];
  if (lastEntry && lastEntry.nodeIndex === node.nodeIndex) {
    lastEntry.choiceMade = `${key} · ${chosen.title}`;
  }

  const fromFullHistoryBoundary = node.nodeIndex === FULL_HISTORY_LIMIT && !life.usingSummary;

  const payload = {
    fromNodeIndex: node.nodeIndex,
    choiceKey: key,
    choiceTitle: chosen.title,
    choiceDesc: chosen.desc,
    hiddenState: life.hiddenState || {},
    usingSummary: life.usingSummary,
    shouldSummarize: fromFullHistoryBoundary
  };

  if (life.usingSummary) {
    payload.memorySummary = life.memorySummary;
    payload.lastNode = { title: node.title, story: node.story };
  } else {
    payload.history = life.history;
  }

  state.loading = true;
  state.pendingKey = key;
  el.loadingMask.hidden = false;
  el.lifeTip.hidden = true;
  setChoicesDisabled(true);

  api('/next', { method: 'POST', body: JSON.stringify(payload) })
    .then(result => {
      if (!result.ok) {
        throw new Error(result.message || 'Failed to generate the next node, please try again');
      }

      const newNode = result.node;

      if (fromFullHistoryBoundary && result.memorySummary) {
        life.usingSummary = true;
        life.memorySummary = result.memorySummary;
        life.history = [];
      } else if (life.usingSummary && result.memorySummary) {
        life.memorySummary = result.memorySummary;
      }

      if (!life.usingSummary) {
        life.history.push({
          nodeIndex: newNode.nodeIndex,
          title: newNode.title,
          story: newNode.story,
          choiceMade: null
        });
      }

      life.node = newNode;
      life.nodeIndex = newNode.nodeIndex;
      life.hiddenState = result.hiddenState || life.hiddenState;

      saveArchive();
      el.loadingMask.hidden = true;
      setChoicesDisabled(false);
      renderState(life);
    })
    .catch(err => {
      console.error(err);
      el.loadingMask.hidden = true;
      setChoicesDisabled(false);
      el.lifeTip.textContent = err.message || 'Connection error, please try again';
      el.lifeTip.hidden = false;
    })
    .finally(() => {
      state.loading = false;
    });
}

el.choiceA.addEventListener('click', () => {
  if (state.loading) return;
  requestNextNode('A');
});
el.choiceB.addEventListener('click', () => {
  if (state.loading) return;
  requestNextNode('B');
});

renderGoogleButton();
