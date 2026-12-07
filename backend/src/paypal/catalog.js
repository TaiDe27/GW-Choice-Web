// backend/src/paypal/catalog.js
// 商品目录：3 个自动续费套餐 + Lifetime + 2 个加购包。买到的节点都永久有效
// 套餐的 PayPal 计划 ID 由部署参数传入（Sandbox 与 Live 不同），用 backend/scripts/create-paypal-plans.js 创建

const PLANS = {
  weekly: { name: 'Weekly', price: '9.99', nodes: 10, interval: { unit: 'WEEK', count: 1 }, planId: process.env.PAYPAL_PLAN_WEEKLY },
  monthly: { name: 'Monthly', price: '19.99', nodes: 23, interval: { unit: 'DAY', count: 30 }, planId: process.env.PAYPAL_PLAN_MONTHLY },
  yearly: { name: 'Yearly', price: '99.99', nodes: 126, interval: { unit: 'DAY', count: 365 }, planId: process.env.PAYPAL_PLAN_YEARLY }
};

// subscriberOnly：只有自动续费订阅生效中、或买过 Lifetime 的用户能买；once：每个账号只能买一次
const ONE_TIME = {
  lifetime: { name: 'Lifetime', price: '199.00', nodes: 350, once: true },
  topup10: { name: '10 nodes', price: '9.99', nodes: 10, subscriberOnly: true },
  topup20: { name: '20 nodes', price: '19.99', nodes: 20, subscriberOnly: true }
};

const CURRENCY = 'USD';

function planByPaypalId(planId) {
  return Object.keys(PLANS).find(key => PLANS[key].planId && PLANS[key].planId === planId) || null;
}

module.exports = { PLANS, ONE_TIME, CURRENCY, planByPaypalId };
