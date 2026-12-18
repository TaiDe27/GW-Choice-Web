// backend/src/paypal/catalog.js
// 商品目录：一次性商品（在售）+ 自动续费套餐（代码保留，PayPal 开通订阅前不配置计划 ID 即不可用）。买到的节点都永久有效
// 套餐的 PayPal 计划 ID 由部署参数传入（Sandbox 与 Live 不同），用 backend/scripts/create-paypal-plans.js 创建

// 计划 ID 为空或 "none" 表示没有配置（部署参数不允许空值，切到 Live 时传 none）
const planIdOf = value => (value && value !== 'none' ? value : undefined);

const PLANS = {
  weekly: { name: 'Weekly', price: '4.66', nodes: 16, interval: { unit: 'WEEK', count: 1 }, planId: planIdOf(process.env.PAYPAL_PLAN_WEEKLY) },
  monthly: { name: 'Monthly', price: '14.90', nodes: 80, interval: { unit: 'DAY', count: 30 }, planId: planIdOf(process.env.PAYPAL_PLAN_MONTHLY) },
  yearly: { name: 'Yearly', price: '44.60', nodes: 300, interval: { unit: 'DAY', count: 365 }, planId: planIdOf(process.env.PAYPAL_PLAN_YEARLY) }
};

// once：每个账号只能买一次；subscriberOnly：只有订阅生效中或买过 Lifetime 的用户能买（目前没有这类商品）；
// retired：已停售，不能再下单，保留只为补发停售前的订单
// 目前在售的都是一次性商品（PayPal 账户暂未开通订阅）；1 Week / 1 Month / 1 Year 可以重复购买；Lifetime 已停售
const ONE_TIME = {
  week: { name: '1 Week', price: '4.66', nodes: 16 },
  month: { name: '1 Month', price: '14.90', nodes: 80 },
  year: { name: '1 Year', price: '44.60', nodes: 300 },
  lifetime: { name: 'Lifetime', price: '199.00', nodes: 350, once: true, retired: true }
};

const CURRENCY = 'USD';

function planByPaypalId(planId) {
  return Object.keys(PLANS).find(key => PLANS[key].planId && PLANS[key].planId === planId) || null;
}

module.exports = { PLANS, ONE_TIME, CURRENCY, planByPaypalId };
