// Shop details shown to customers, read once from the environment (.env).

function cleanUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function shopSettings(env = process.env) {
  return {
    shopName: (env.SHOP_NAME || 'Retro Byte Meister').trim(),
    shopUrl: cleanUrl(env.SHOP_URL),
    contactEmail: (env.SHOP_EMAIL || '').trim() || null,
    baseUrl: cleanUrl(env.BASE_URL),
  };
}

module.exports = { shopSettings, cleanUrl };
