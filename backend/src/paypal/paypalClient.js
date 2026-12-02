// backend/src/paypal/paypalClient.js
// 封装对 PayPal REST API 的调用（获取 access token、创建订单、确认扣款）
const https = require('https');

const PAYPAL_API_BASE = process.env.PAYPAL_API_BASE || 'https://api-m.sandbox.paypal.com';
const PAYPAL_CLIENT_ID = process.env.PAYPAL_CLIENT_ID;
const PAYPAL_CLIENT_SECRET = process.env.PAYPAL_CLIENT_SECRET;

function request(method, path, { auth, body, accessToken } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(PAYPAL_API_BASE + path);
    const payload = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (accessToken) {
      headers.Authorization = 'Bearer ' + accessToken;
    } else if (auth) {
      headers.Authorization = 'Basic ' + Buffer.from(auth).toString('base64');
    }
    if (payload) {
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = https.request(
      {
        hostname: url.hostname,
        path: url.pathname + url.search,
        method,
        headers,
        timeout: 15000
      },
      res => {
        let raw = '';
        res.on('data', chunk => (raw += chunk));
        res.on('end', () => {
          let parsed = {};
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch (e) {
            reject(new Error('PayPal response is not valid JSON'));
            return;
          }
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(parsed);
          } else {
            const error = new Error('PayPal API error (' + res.statusCode + '): ' + (parsed.message || raw));
            error.statusCode = res.statusCode;
            reject(error);
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('PayPal request timed out'));
    });
    req.on('error', reject);
    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

// oauth2/token 接口要求 x-www-form-urlencoded body，和其余走 JSON 的接口分开实现
function getAccessTokenForm() {
  return new Promise((resolve, reject) => {
    if (!PAYPAL_CLIENT_ID || !PAYPAL_CLIENT_SECRET) {
      reject(new Error('Missing environment variable PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET'));
      return;
    }
    const url = new URL(PAYPAL_API_BASE + '/v1/oauth2/token');
    const payload = 'grant_type=client_credentials';
    const req = https.request(
      {
        hostname: url.hostname,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: 'Basic ' + Buffer.from(PAYPAL_CLIENT_ID + ':' + PAYPAL_CLIENT_SECRET).toString('base64'),
          'Content-Length': Buffer.byteLength(payload)
        },
        timeout: 15000
      },
      res => {
        let raw = '';
        res.on('data', chunk => (raw += chunk));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(raw);
            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve(parsed.access_token);
            } else {
              reject(new Error('Failed to get PayPal access token: ' + raw));
            }
          } catch (e) {
            reject(new Error('PayPal token response is not valid JSON'));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('PayPal token request timed out')));
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function createOrder({ amount, currency, description, customId }) {
  const accessToken = await getAccessTokenForm();
  return request('POST', '/v2/checkout/orders', {
    accessToken,
    body: {
      intent: 'CAPTURE',
      purchase_units: [
        {
          description,
          custom_id: customId,
          amount: { currency_code: currency, value: amount }
        }
      ]
    }
  });
}

async function getOrder(orderId) {
  const accessToken = await getAccessTokenForm();
  return request('GET', '/v2/checkout/orders/' + encodeURIComponent(orderId), { accessToken });
}

async function captureOrder(orderId) {
  const accessToken = await getAccessTokenForm();
  return request('POST', '/v2/checkout/orders/' + encodeURIComponent(orderId) + '/capture', {
    accessToken,
    body: {}
  });
}

module.exports = { createOrder, getOrder, captureOrder };
