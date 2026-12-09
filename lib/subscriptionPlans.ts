export const subscriptionPlans = {
  monthly: { amount: 19_900, totalCount: 120 },
  yearly: { amount: 149_900, totalCount: 10 },
} as const;

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2,
});

export function formatPlanPrice(interval: keyof typeof subscriptionPlans) {
  return rupees.format(subscriptionPlans[interval].amount / 100);
}
