// Launch switches for The Bad Money Club app. Everything Plus stays hidden while plusLive is false.
// To launch Plus: fill the three values below, set plusLive to true, and set the PLUS_TOPIC_PREFIX
// GitHub secret to the same topicPrefix (see club/LAUNCH.md).
window.BMC_CONFIG = {
  plusLive: false,
  // Gumroad membership product for Plus: its page URL and its product ID
  // (Gumroad: Product → Content → "License key" module shows the product_id).
  plusUrl: '',
  gumroadProductId: '',
  // Start of each service's alert topic on ntfy.sh, e.g. 'bmcplus-7k2q9x'. Use a long random word:
  // anyone who knows a topic name can subscribe to it.
  topicPrefix: '',
  // Shown under "Join Plus". Decided 2 Jan 2027: monthly + yearly (Gumroad has no weekly billing).
  priceLine: 'A$5.99 a month, or A$49 a year (save 32%). Cancel anytime.',
};
