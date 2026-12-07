// backend/scripts/create-paypal-plans.js
// 在 PayPal 创建订阅商品和 Weekly / Monthly / Yearly 三个计划，打印计划 ID（作为部署参数 PaypalPlanWeekly 等传入）。
// Sandbox 和 Live 各运行一次：
//   PAYPAL_CLIENT_ID=... PAYPAL_CLIENT_SECRET=... PAYPAL_API_BASE=https://api-m.sandbox.paypal.com node scripts/create-paypal-plans.js
const { call } = require('../src/paypal/paypalClient');
const { PLANS, CURRENCY } = require('../src/paypal/catalog');

(async () => {
  const product = await call('POST', '/v1/catalogs/products', {
    name: 'GW: Choice',
    type: 'DIGITAL',
    category: 'SOFTWARE',
    description: 'Node credits for GW: Choice'
  });
  for (const [key, plan] of Object.entries(PLANS)) {
    const created = await call('POST', '/v1/billing/plans', {
      product_id: product.id,
      name: 'GW: Choice ' + plan.name + ' (' + plan.nodes + ' nodes)',
      status: 'ACTIVE',
      billing_cycles: [
        {
          frequency: { interval_unit: plan.interval.unit, interval_count: plan.interval.count },
          tenure_type: 'REGULAR',
          sequence: 1,
          total_cycles: 0,
          pricing_scheme: { fixed_price: { value: plan.price, currency_code: CURRENCY } }
        }
      ],
      payment_preferences: { auto_bill_outstanding: true, payment_failure_threshold: 3 }
    });
    console.log(key + ': ' + created.id);
  }
})().catch(err => {
  console.error(err.message);
  process.exit(1);
});
