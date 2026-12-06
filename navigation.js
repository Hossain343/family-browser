function resolveInput(input) {
  const text = input.trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) { try { return new URL(text).href; } catch { return null; } }
  if (/^(localhost|(?:[a-z0-9-]+\.)+[a-z]{2,})(:\d+)?(?:[/?#]|$)/i.test(text)) { try { return new URL('https://' + text).href; } catch { return null; } }
  return 'https://www.google.com/search?q=' + encodeURIComponent(text);
}
module.exports = { resolveInput };
