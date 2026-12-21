const appConfig = {
  appName: "Collato.io",
  appDescription:
    "Speak. Done. Collato helps teams gathering data from the field turn casual voice updates into shared knowledge, with a vision for automatic reports, answers, and progress.",
  domainName: "collato.io",
  brand: {
    tagline: "Speak. Done.",
    heroKicker: "Our goal for field operations",
    heroHeadline: "Cut your operational expenses by 90%.",
    heroBody:
      "For teams constantly gathering data from the field. Speak an update; build shared knowledge today and a foundation for automatic reports, answers, and progress.",
  },
  resend: {
    fromNoReply: "Collato.io <hello@resend.collato.io>",
    replyTo: "support@collato.io",
  },
  lemonsqueezy: {
    storeId: 91773,
    productId: "",
    webhookPath: "/api/webhook/lemonsqueezy",
    plans: {
      monthly: {
        key: "monthly",
        name: "Monthly",
        interval: "month",
        variantId: 1498029,
      },
      annual: {
        key: "annual",
        name: "Annual",
        interval: "year",
        variantId: 1498033,
      },
    },
  },
  pricing: {
    currency: "USD",
    plans: [
      {
        key: "monthly",
        name: "Monthly",
        interval: "month",
        price: 19.99,
        priceLabel: "$19.99",
        unitLabel: "per member / month",
        variantId: 1498029,
      },
      {
        key: "annual",
        name: "Annual",
        interval: "year",
        price: 199.99,
        priceLabel: "$199.99",
        unitLabel: "per member / year",
        monthlyEquivalentLabel: "$16.67 per member / month",
        variantId: 1498033,
      },
    ],
  },
  auth: {
    loginUrl: "/api/auth/signin",
    callbackUrl: "/dashboard",
  },
};

export default appConfig;
